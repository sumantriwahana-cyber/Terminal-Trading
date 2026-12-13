import type {
  CandleBar,
  MarketQuote,
  SymbolSpec,
  Timeframe,
} from '../../src/types/trading.ts';
import { loadVaultSecrets } from '../cryptoVault.ts';
import { recordProviderUsage } from '../store.ts';
import { normalizeAndValidateCandles } from './qualityNormalizer.ts';

export interface ApifyYahooRunParams {
  process?: 'gh' | 'gd' | 'gt' | 'gs' | 'gf';
  tickers: string[];
  period?: string;
  interval?: string;
  rounding?: string;
  delay?: number;
}

export interface ApifyTickerSummary {
  ticker: string;
  barsCount: number;
  startDate: string | null;
  endDate: string | null;
  latestClose: number | null;
  periodChangePct: number | null;
  periodHigh: number | null;
  periodLow: number | null;
  avgVolume: number | null;
}

export interface ApifyYahooRunResult {
  runAt: number;
  latencyMs: number;
  tickersRequested: string[];
  totalItems: number;
  summaries: ApifyTickerSummary[];
  candlesByTicker: Record<string, CandleBar[]>;
  quotesByTicker: Record<string, MarketQuote>;
}

const APIFY_TIMEFRAME_INTERVAL: Partial<Record<Timeframe, string>> = {
  M1: '1m',
  M2: '2m',
  M5: '5m',
  M15: '15m',
  M30: '30m',
  H1: '1h',
  D1: '1d',
  W1: '1wk',
  MN1: '1mo',
};

const apifyCandleCache = new Map<
  string,
  { candles: CandleBar[]; expiresAt: number; latencyMs: number }
>();

export function getApifyCredential(): {
  key: string | null;
  source: 'env' | 'vault' | 'none';
} {
  if (process.env.APIFY_TOKEN && process.env.APIFY_TOKEN.trim().length > 0) {
    return { key: process.env.APIFY_TOKEN.trim(), source: 'env' };
  }
  const vault = loadVaultSecrets();
  if (vault.apifyToken && vault.apifyToken.trim().length > 0) {
    return { key: vault.apifyToken.trim(), source: 'vault' };
  }
  return { key: null, source: 'none' };
}

export async function testApifyConnection(): Promise<{
  ok: boolean;
  latencyMs: number | null;
  message: string;
}> {
  const cred = getApifyCredential();
  if (!cred.key) {
    return {
      ok: false,
      latencyMs: null,
      message: 'APIFY_TOKEN not configured (get one at console.apify.com/settings/integrations)',
    };
  }
  const start = Date.now();
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 8000);
    const res = await fetch('https://api.apify.com/v2/users/me', {
      headers: {
        Authorization: `Bearer ${cred.key}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(t);
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const msg = `Apify HTTP ${res.status}`;
      recordProviderUsage('apify', latencyMs, 'DEGRADED', msg);
      return { ok: false, latencyMs, message: msg };
    }
    const json = (await res.json()) as { data?: { username?: string } };
    const username = json.data?.username || 'verified';
    recordProviderUsage('apify', latencyMs, 'CONNECTED');
    return {
      ok: true,
      latencyMs,
      message: `Apify connected (@${username}, ${latencyMs}ms)`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Apify connection failed';
    recordProviderUsage('apify', null, 'DISCONNECTED', msg);
    return { ok: false, latencyMs: null, message: msg };
  }
}

function parseTimestampSec(rawDate: unknown): number | null {
  if (typeof rawDate === 'number' && Number.isFinite(rawDate)) {
    return rawDate > 1e11 ? Math.floor(rawDate / 1000) : Math.floor(rawDate);
  }
  if (typeof rawDate === 'string' && rawDate.trim().length > 0) {
    const ms = Date.parse(rawDate);
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  return null;
}

function extractOhlcRows(
  items: unknown[],
  fallbackTickers: string[]
): Map<string, CandleBar[]> {
  const byTicker = new Map<string, CandleBar[]>();

  const pushRow = (ticker: string, row: Record<string, unknown>) => {
    const t = parseTimestampSec(
      row.Date ?? row.date ?? row.Datetime ?? row.datetime ?? row.timestamp ?? row.time
    );
    const open = Number(row.Open ?? row.open);
    const high = Number(row.High ?? row.high);
    const low = Number(row.Low ?? row.low);
    const close = Number(row.Close ?? row.close ?? row['Adj Close'] ?? row.adjClose);
    const volume = Number(row.Volume ?? row.volume ?? 0);

    if (
      t === null ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      close <= 0
    ) {
      return;
    }

    const cleanSym = ticker.toUpperCase().trim();
    const arr = byTicker.get(cleanSym) ?? [];
    arr.push({ time: t, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0, closed: true });
    byTicker.set(cleanSym, arr);
  };

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const ticker = String(
      obj.ticker ?? obj.symbol ?? obj.Ticker ?? obj.Symbol ?? fallbackTickers[0] ?? 'UNKNOWN'
    ).toUpperCase();

    if (Array.isArray(obj.data)) {
      for (const sub of obj.data) {
        if (sub && typeof sub === 'object') pushRow(ticker, sub as Record<string, unknown>);
      }
      continue;
    }
    if (Array.isArray(obj.historical)) {
      for (const sub of obj.historical) {
        if (sub && typeof sub === 'object') pushRow(ticker, sub as Record<string, unknown>);
      }
      continue;
    }
    pushRow(ticker, obj);
  }

  return byTicker;
}

export async function runCanadeskYahooFinance(
  params: ApifyYahooRunParams
): Promise<ApifyYahooRunResult> {
  const cred = getApifyCredential();
  if (!cred.key) {
    throw new Error('NOT_CONFIGURED');
  }

  const tickers = params.tickers
    .map((t) => t.toUpperCase().trim().replace(/[^A-Z0-9.=^-]/g, ''))
    .filter(Boolean)
    .slice(0, 15);
  if (tickers.length === 0) {
    throw new Error('At least one valid ticker symbol is required.');
  }

  const period = params.period || '1y';
  const interval = params.interval || '1d';
  const proc = params.process || 'gh';

  const inputBody = {
    process: proc,
    tickers,
    period,
    interval,
    rounding: params.rounding || 'max',
    storecsv: 'no',
    delay: typeof params.delay === 'number' ? Math.max(0, Math.min(5, params.delay)) : 1,
    proxy: { useApifyProxy: true },
  };

  const start = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55_000);

  try {
    const res = await fetch(
      'https://api.apify.com/v2/acts/canadesk~yahoo-finance/run-sync-get-dataset-items',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cred.key}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(inputBody),
        signal: controller.signal,
      }
    );
    clearTimeout(timeout);
    const latencyMs = Date.now() - start;

    if (!res.ok) {
      const errText = await res.text();
      const msg = `Apify Actor HTTP ${res.status}: ${errText.slice(0, 140)}`;
      recordProviderUsage('apify', latencyMs, 'DEGRADED', msg);
      throw new Error(msg);
    }

    const items = (await res.json()) as unknown[];
    const rowsArray = Array.isArray(items) ? items : [];
    const grouped = extractOhlcRows(rowsArray, tickers);

    const tfForNorm: Timeframe =
      interval === '1m'
        ? 'M1'
        : interval === '5m'
          ? 'M5'
          : interval === '15m'
            ? 'M15'
            : interval === '30m'
              ? 'M30'
              : interval === '1h'
                ? 'H1'
                : interval === '1wk'
                  ? 'W1'
                  : interval === '1mo'
                    ? 'MN1'
                    : 'D1';

    const summaries: ApifyTickerSummary[] = [];
    const candlesByTicker: Record<string, CandleBar[]> = {};
    const quotesByTicker: Record<string, MarketQuote> = {};
    const now = Date.now();

    for (const ticker of tickers) {
      const raw = grouped.get(ticker) ?? [];
      const { candles } = normalizeAndValidateCandles(raw, tfForNorm);
      candlesByTicker[ticker] = candles;

      if (candles.length > 0) {
        apifyCandleCache.set(`${ticker}:${tfForNorm}`, {
          candles,
          expiresAt: now + 180_000,
          latencyMs,
        });

        const first = candles[0];
        const last = candles[candles.length - 1];
        const prev = candles[Math.max(0, candles.length - 2)];
        const periodHigh = Math.max(...candles.map((c) => c.high));
        const periodLow = Math.min(...candles.map((c) => c.low));
        const avgVol = candles.reduce((s, c) => s + c.volume, 0) / candles.length;
        const periodChangePct =
          first.close > 0 ? Number((((last.close - first.close) / first.close) * 100).toFixed(2)) : null;
        const dayChg = last.close - prev.close;
        const dayChgPct = prev.close > 0 ? (dayChg / prev.close) * 100 : 0;

        summaries.push({
          ticker,
          barsCount: candles.length,
          startDate: new Date(first.time * 1000).toISOString().slice(0, 10),
          endDate: new Date(last.time * 1000).toISOString().slice(0, 10),
          latestClose: Number(last.close.toFixed(2)),
          periodChangePct,
          periodHigh: Number(periodHigh.toFixed(2)),
          periodLow: Number(periodLow.toFixed(2)),
          avgVolume: Math.round(avgVol),
        });

        quotesByTicker[ticker] = {
          symbol: ticker,
          provider: 'apify',
          sourceSymbol: ticker,
          price: Number(last.close.toFixed(2)),
          bid: Number(last.close.toFixed(2)),
          ask: Number(last.close.toFixed(2)),
          spread: 0,
          change24h: Number(dayChg.toFixed(2)),
          changePercent24h: Number(dayChgPct.toFixed(2)),
          high24h: last.high,
          low24h: last.low,
          volume24h: last.volume,
          volatilityPct:
            last.close > 0 ? Number((((last.high - last.low) / last.close) * 100).toFixed(2)) : null,
          sourceTimestamp: last.time * 1000,
          receiveTimestamp: now,
          latencyMs,
          dataStatus: 'DELAYED',
        };
      } else {
        summaries.push({
          ticker,
          barsCount: 0,
          startDate: null,
          endDate: null,
          latestClose: null,
          periodChangePct: null,
          periodHigh: null,
          periodLow: null,
          avgVolume: null,
        });
      }
    }

    recordProviderUsage('apify', latencyMs, 'CONNECTED');
    return {
      runAt: now,
      latencyMs,
      tickersRequested: tickers,
      totalItems: rowsArray.length,
      summaries,
      candlesByTicker,
      quotesByTicker,
    };
  } catch (err) {
    clearTimeout(timeout);
    const msg = err instanceof Error ? err.message : 'Apify actor run failed';
    recordProviderUsage('apify', null, 'DEGRADED', msg);
    throw new Error(msg);
  }
}

export async function fetchApifyYahooCandles(
  spec: SymbolSpec,
  timeframe: Timeframe
): Promise<{ candles: CandleBar[]; latencyMs: number; sourceSymbol: string }> {
  const ticker = spec.providers.apify || spec.id;
  const interval = APIFY_TIMEFRAME_INTERVAL[timeframe] ?? '1d';
  const mappedTf: Timeframe = APIFY_TIMEFRAME_INTERVAL[timeframe] ? timeframe : 'D1';
  const cacheKey = `${ticker}:${mappedTf}`;
  const hit = apifyCandleCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return { candles: hit.candles, latencyMs: hit.latencyMs, sourceSymbol: ticker };
  }

  const period =
    interval === '1m'
      ? '5d'
      : interval === '5m' || interval === '15m' || interval === '30m'
        ? '1mo'
        : interval === '1h'
          ? '3mo'
          : '1y';

  const result = await runCanadeskYahooFinance({
    process: 'gh',
    tickers: [ticker],
    period,
    interval,
  });

  return {
    candles: result.candlesByTicker[ticker] ?? [],
    latencyMs: result.latencyMs,
    sourceSymbol: ticker,
  };
}
