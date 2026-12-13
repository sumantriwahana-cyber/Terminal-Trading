import type {
  CandleBar,
  DataStatus,
  MarketQuote,
  SymbolSpec,
  Timeframe,
} from '../../src/types/trading.ts';
import { TIMEFRAME_SECONDS } from '../../src/data/symbols.ts';
import { recordProviderUsage } from '../store.ts';
import { normalizeAndValidateCandles } from './qualityNormalizer.ts';

interface YahooChartSpec {
  interval: string;
  range: string;
  aggregateToSec?: number;
}

const YAHOO_TF_CONFIG: Record<Timeframe, YahooChartSpec> = {
  M1: { interval: '1m', range: '5d' },
  M2: { interval: '2m', range: '5d' },
  M3: { interval: '1m', range: '5d', aggregateToSec: 180 },
  M5: { interval: '5m', range: '1mo' },
  M10: { interval: '5m', range: '1mo', aggregateToSec: 600 },
  M15: { interval: '15m', range: '1mo' },
  M30: { interval: '30m', range: '1mo' },
  H1: { interval: '1h', range: '3mo' },
  H2: { interval: '1h', range: '6mo', aggregateToSec: 7200 },
  H4: { interval: '1h', range: '6mo', aggregateToSec: 14400 },
  H6: { interval: '1h', range: '1y', aggregateToSec: 21600 },
  H8: { interval: '1h', range: '1y', aggregateToSec: 28800 },
  D1: { interval: '1d', range: '2y' },
  W1: { interval: '1wk', range: '5y' },
  MN1: { interval: '1mo', range: '10y' },
};

interface CachedYahooChart {
  candles: CandleBar[];
  latencyMs: number;
  sourceSymbol: string;
  regularMarketPrice: number | null;
  previousClose: number | null;
  regularMarketTimeMs: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  dayVolume: number | null;
  expiresAt: number;
}

const chartCache = new Map<string, CachedYahooChart>();
const inFlight = new Map<string, Promise<CachedYahooChart>>();

async function fetchYahooChartJson(
  yahooSymbol: string,
  interval: string,
  range: string
): Promise<{ json: Record<string, unknown>; latencyMs: number }> {
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
  let lastErr: Error = new Error('Yahoo Finance request failed');

  for (let i = 0; i < hosts.length; i++) {
    const url = `https://${hosts[i]}/v8/finance/chart/${encodeURIComponent(
      yahooSymbol
    )}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}&includePrePost=true`;
    const start = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; QuantumTerminal/1.0)',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      const latencyMs = Date.now() - start;
      if (!res.ok) {
        const body = await res.text();
        lastErr = new Error(`Yahoo HTTP ${res.status}: ${body.slice(0, 120)}`);
        continue;
      }
      const json = (await res.json()) as Record<string, unknown>;
      return { json, latencyMs };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err instanceof Error ? err : new Error('Yahoo fetch failed');
    }
  }
  throw lastErr;
}

function aggregateCandles(bars: CandleBar[], bucketSec: number): CandleBar[] {
  if (bars.length === 0) return [];
  const buckets = new Map<number, CandleBar>();
  for (const bar of bars) {
    const bucketTime = Math.floor(bar.time / bucketSec) * bucketSec;
    const existing = buckets.get(bucketTime);
    if (!existing) {
      buckets.set(bucketTime, {
        time: bucketTime,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
        closed: bar.closed,
      });
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume += bar.volume;
      existing.closed = bar.closed;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

async function fetchYahooChartInternal(
  yahooSymbol: string,
  timeframe: Timeframe
): Promise<CachedYahooChart> {
  const cfg = YAHOO_TF_CONFIG[timeframe] ?? { interval: '15m', range: '1mo' };
  const cacheKey = `${yahooSymbol}:${timeframe}`;
  const hit = chartCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return hit;
  }

  const pending = inFlight.get(cacheKey);
  if (pending) return pending;

  const task = (async () => {
    try {
      const { json, latencyMs } = await fetchYahooChartJson(yahooSymbol, cfg.interval, cfg.range);
      const chartRoot = json.chart as
        | {
            result?: Array<{
              meta?: {
                regularMarketPrice?: number;
                chartPreviousClose?: number;
                previousClose?: number;
                regularMarketTime?: number;
                regularMarketDayHigh?: number;
                regularMarketDayLow?: number;
                regularMarketVolume?: number;
              };
              timestamp?: number[];
              indicators?: {
                quote?: Array<{
                  open?: Array<number | null>;
                  high?: Array<number | null>;
                  low?: Array<number | null>;
                  close?: Array<number | null>;
                  volume?: Array<number | null>;
                }>;
              };
            }>;
            error?: { code?: string; description?: string };
          }
        | undefined;

      if (chartRoot?.error) {
        throw new Error(chartRoot.error.description || chartRoot.error.code || 'Yahoo symbol error');
      }

      const res0 = chartRoot?.result?.[0];
      if (!res0 || !Array.isArray(res0.timestamp) || !res0.indicators?.quote?.[0]) {
        throw new Error(`No OHLCV data returned for ${yahooSymbol}`);
      }

      const tsArr = res0.timestamp;
      const q = res0.indicators.quote[0];
      const opens = q.open ?? [];
      const highs = q.high ?? [];
      const lows = q.low ?? [];
      const closes = q.close ?? [];
      const vols = q.volume ?? [];

      const rawBars: CandleBar[] = [];
      for (let i = 0; i < tsArr.length; i++) {
        const t = tsArr[i];
        const o = opens[i];
        const h = highs[i];
        const l = lows[i];
        const c = closes[i];
        const v = vols[i] ?? 0;
        if (
          typeof t !== 'number' ||
          typeof o !== 'number' ||
          typeof h !== 'number' ||
          typeof l !== 'number' ||
          typeof c !== 'number' ||
          !Number.isFinite(o) ||
          !Number.isFinite(h) ||
          !Number.isFinite(l) ||
          !Number.isFinite(c) ||
          c <= 0
        ) {
          continue;
        }
        rawBars.push({
          time: t,
          open: o,
          high: h,
          low: l,
          close: c,
          volume: typeof v === 'number' && Number.isFinite(v) ? v : 0,
          closed: i < tsArr.length - 1,
        });
      }

      const processed = cfg.aggregateToSec
        ? aggregateCandles(rawBars, cfg.aggregateToSec)
        : rawBars;
      const { candles } = normalizeAndValidateCandles(processed, timeframe);
      const meta = res0.meta ?? {};
      const ttlMs = TIMEFRAME_SECONDS[timeframe] <= 3600 ? 15_000 : 60_000;

      const entry: CachedYahooChart = {
        candles,
        latencyMs,
        sourceSymbol: yahooSymbol,
        regularMarketPrice:
          typeof meta.regularMarketPrice === 'number' ? meta.regularMarketPrice : null,
        previousClose:
          typeof meta.chartPreviousClose === 'number'
            ? meta.chartPreviousClose
            : typeof meta.previousClose === 'number'
              ? meta.previousClose
              : null,
        regularMarketTimeMs:
          typeof meta.regularMarketTime === 'number' ? meta.regularMarketTime * 1000 : null,
        dayHigh: typeof meta.regularMarketDayHigh === 'number' ? meta.regularMarketDayHigh : null,
        dayLow: typeof meta.regularMarketDayLow === 'number' ? meta.regularMarketDayLow : null,
        dayVolume: typeof meta.regularMarketVolume === 'number' ? meta.regularMarketVolume : null,
        expiresAt: Date.now() + ttlMs,
      };
      chartCache.set(cacheKey, entry);
      recordProviderUsage('yahoo', latencyMs, 'CONNECTED');
      return entry;
    } finally {
      inFlight.delete(cacheKey);
    }
  })();

  inFlight.set(cacheKey, task);
  return task;
}

export async function fetchYahooCandles(
  spec: SymbolSpec,
  timeframe: Timeframe,
  limit = 260
): Promise<{
  candles: CandleBar[];
  latencyMs: number;
  sourceSymbol: string;
  dataStatus: DataStatus;
}> {
  const yahooSym = spec.providers.yahoo;
  if (!yahooSym) {
    throw new Error(`Symbol ${spec.id} unsupported on Yahoo Finance`);
  }

  const data = await fetchYahooChartInternal(yahooSym, timeframe);
  const sliced = data.candles.slice(-limit);
  const lastTs =
    data.regularMarketTimeMs ??
    (sliced.length > 0 ? sliced[sliced.length - 1].time * 1000 : Date.now());
  const ageMs = Math.max(0, Date.now() - lastTs);
  const dataStatus: DataStatus = ageMs < 15 * 60_000 ? 'LIVE' : 'DELAYED';

  return {
    candles: sliced,
    latencyMs: data.latencyMs,
    sourceSymbol: yahooSym,
    dataStatus,
  };
}

export async function fetchYahooQuote(spec: SymbolSpec): Promise<MarketQuote> {
  const yahooSym = spec.providers.yahoo;
  if (!yahooSym) {
    throw new Error(`Symbol ${spec.id} unsupported on Yahoo Finance`);
  }

  const data = await fetchYahooChartInternal(yahooSym, 'M15');
  const bars = data.candles;
  const lastBar = bars.length > 0 ? bars[bars.length - 1] : null;
  const price = data.regularMarketPrice ?? lastBar?.close ?? null;
  if (price === null) {
    throw new Error(`No quote price for ${yahooSym}`);
  }

  const prevClose = data.previousClose ?? (bars.length > 1 ? bars[0].close : price);
  const chg = price - prevClose;
  const chgPct = prevClose > 0 ? (chg / prevClose) * 100 : 0;
  const high24h =
    data.dayHigh ?? (bars.length > 0 ? Math.max(...bars.slice(-24).map((b) => b.high)) : price);
  const low24h =
    data.dayLow ?? (bars.length > 0 ? Math.min(...bars.slice(-24).map((b) => b.low)) : price);
  const vol24h =
    data.dayVolume ?? (bars.length > 0 ? bars.slice(-24).reduce((s, b) => s + b.volume, 0) : 0);
  const sourceTs =
    data.regularMarketTimeMs ?? (lastBar ? lastBar.time * 1000 : Date.now());

  return {
    symbol: spec.id,
    provider: 'yahoo',
    sourceSymbol: yahooSym,
    price: Number(price.toFixed(spec.digits)),
    bid: Number(price.toFixed(spec.digits)),
    ask: Number(price.toFixed(spec.digits)),
    spread: 0,
    change24h: Number(chg.toFixed(spec.digits)),
    changePercent24h: Number(chgPct.toFixed(2)),
    high24h,
    low24h,
    volume24h: vol24h,
    volatilityPct: price > 0 ? Number((((high24h - low24h) / price) * 100).toFixed(2)) : null,
    sourceTimestamp: sourceTs,
    receiveTimestamp: Date.now(),
    latencyMs: data.latencyMs,
    dataStatus: Date.now() - sourceTs < 15 * 60_000 ? 'LIVE' : 'DELAYED',
  };
}

export async function testYahooConnection(): Promise<{
  ok: boolean;
  latencyMs: number | null;
  message: string;
}> {
  try {
    const data = await fetchYahooChartInternal('GC=F', 'M5');
    const px =
      data.regularMarketPrice ??
      (data.candles.length > 0 ? data.candles[data.candles.length - 1].close : null);
    return {
      ok: true,
      latencyMs: data.latencyMs,
      message: `Yahoo Finance connected (GC=F Gold ${px ? `$${px.toFixed(2)}` : 'OK'}, ${data.latencyMs}ms)`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Yahoo Finance connection failed';
    recordProviderUsage('yahoo', null, 'DISCONNECTED', msg);
    return { ok: false, latencyMs: null, message: msg };
  }
}
