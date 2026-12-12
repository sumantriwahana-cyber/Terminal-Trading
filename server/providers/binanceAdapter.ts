import WebSocket from 'ws';
import type {
  CandleBar,
  MarketQuote,
  OrderBookSnapshot,
  RecentTrade,
  Timeframe,
} from '../../src/types/trading.ts';
import { getState, recordProviderUsage } from '../store.ts';
import { normalizeAndValidateCandles } from './qualityNormalizer.ts';

const REST_BASES = [
  'https://data-api.binance.vision/api/v3',
  'https://api.binance.com/api/v3',
];

const WS_BASES = [
  'wss://data-stream.binance.vision/ws',
  'wss://stream.binance.com:9443/ws',
];

export const BINANCE_TIMEFRAME_MAP: Partial<Record<Timeframe, string>> = {
  M1: '1m',
  M3: '3m',
  M5: '5m',
  M15: '15m',
  M30: '30m',
  H1: '1h',
  H2: '2h',
  H4: '4h',
  H6: '6h',
  H8: '8h',
  D1: '1d',
  W1: '1w',
  MN1: '1M',
};

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
  latencyMs: number;
}

const klineCache = new Map<string, CacheEntry<CandleBar[]>>();
const quoteCache = new Map<string, MarketQuote>();

async function fetchWithFailover(pathAndQuery: string): Promise<{ json: unknown; latencyMs: number }> {
  const start = Date.now();
  let lastErr: unknown;
  for (const base of REST_BASES) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(`${base}${pathAndQuery}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timeout);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} from ${base}`);
      }
      const json = await res.json();
      const latencyMs = Date.now() - start;
      recordProviderUsage('binance', latencyMs, 'CONNECTED');
      return { json, latencyMs };
    } catch (err) {
      lastErr = err;
    }
  }
  const msg = lastErr instanceof Error ? lastErr.message : 'Binance REST unreachable';
  recordProviderUsage('binance', null, 'DISCONNECTED', msg);
  throw new Error(msg);
}

export async function testBinanceConnection(): Promise<{ ok: boolean; latencyMs: number | null; message: string }> {
  try {
    const { latencyMs } = await fetchWithFailover('/ping');
    return { ok: true, latencyMs, message: `Binance Public API reachable (${latencyMs}ms)` };
  } catch (err) {
    return {
      ok: false,
      latencyMs: null,
      message: err instanceof Error ? err.message : 'Binance ping failed',
    };
  }
}

export async function fetchBinanceCandles(
  binanceSymbol: string,
  timeframe: Timeframe,
  limit = 300
): Promise<{ candles: CandleBar[]; latencyMs: number; sourceTimestamp: number | null }> {
  const interval = BINANCE_TIMEFRAME_MAP[timeframe] ?? '15m';
  const key = `${binanceSymbol}:${interval}:${limit}`;
  const cached = klineCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      candles: cached.data,
      latencyMs: cached.latencyMs,
      sourceTimestamp:
        cached.data.length > 0 ? cached.data[cached.data.length - 1].time * 1000 : null,
    };
  }

  const { json, latencyMs } = await fetchWithFailover(
    `/klines?symbol=${encodeURIComponent(binanceSymbol)}&interval=${interval}&limit=${limit}`
  );
  const rows = Array.isArray(json) ? (json as Array<Array<string | number>>) : [];
  const rawBars: CandleBar[] = rows.map((r, idx) => ({
    time: Math.floor(Number(r[0]) / 1000),
    open: Number(r[1]),
    high: Number(r[2]),
    low: Number(r[3]),
    close: Number(r[4]),
    volume: Number(r[5]),
    closed: idx < rows.length - 1 || Date.now() >= Number(r[6]),
  }));

  const { candles } = normalizeAndValidateCandles(rawBars, timeframe);
  const ttl = timeframe === 'M1' ? 5000 : timeframe === 'M5' ? 12000 : 25000;
  klineCache.set(key, { data: candles, expiresAt: Date.now() + ttl, latencyMs });

  return {
    candles,
    latencyMs,
    sourceTimestamp: candles.length > 0 ? candles[candles.length - 1].time * 1000 : null,
  };
}

export async function fetchBinanceBatchQuotes(
  symbolPairs: Array<{ canonical: string; binance: string }>
): Promise<Map<string, MarketQuote>> {
  const result = new Map<string, MarketQuote>();
  if (symbolPairs.length === 0) return result;

  try {
    const symbolsParam = JSON.stringify(symbolPairs.map((s) => s.binance));
    const [{ json: tickersJson, latencyMs }, { json: booksJson }] = await Promise.all([
      fetchWithFailover(`/ticker/24hr?symbols=${encodeURIComponent(symbolsParam)}`),
      fetchWithFailover(`/ticker/bookTicker?symbols=${encodeURIComponent(symbolsParam)}`),
    ]);

    const tickers = Array.isArray(tickersJson)
      ? (tickersJson as Array<Record<string, string>>)
      : [];
    const books = Array.isArray(booksJson)
      ? (booksJson as Array<Record<string, string>>)
      : [];
    const bookMap = new Map<string, Record<string, string>>();
    for (const b of books) bookMap.set(b.symbol, b);

    const now = Date.now();
    for (const pair of symbolPairs) {
      const t = tickers.find((row) => row.symbol === pair.binance);
      if (!t) continue;
      const b = bookMap.get(pair.binance);
      const price = Number(t.lastPrice);
      const bid = b ? Number(b.bidPrice) : price;
      const ask = b ? Number(b.askPrice) : price;
      const high = Number(t.highPrice);
      const low = Number(t.lowPrice);
      const volatilityPct = price > 0 ? ((high - low) / price) * 100 : null;

      const quote: MarketQuote = {
        symbol: pair.canonical,
        provider: 'binance',
        sourceSymbol: pair.binance,
        price,
        bid,
        ask,
        spread: Number((ask - bid).toFixed(6)),
        change24h: Number(t.priceChange),
        changePercent24h: Number(t.priceChangePercent),
        high24h: high,
        low24h: low,
        volume24h: Number(t.quoteVolume || t.volume),
        volatilityPct: volatilityPct !== null ? Number(volatilityPct.toFixed(2)) : null,
        sourceTimestamp: Number(t.closeTime || now),
        receiveTimestamp: now,
        latencyMs,
        dataStatus: 'LIVE',
      };
      quoteCache.set(pair.canonical, quote);
      result.set(pair.canonical, quote);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Batch quote fetch failed';
    for (const pair of symbolPairs) {
      const prev = quoteCache.get(pair.canonical);
      if (prev) {
        result.set(pair.canonical, { ...prev, dataStatus: 'STALE', error: msg });
      }
    }
  }
  return result;
}

export async function fetchBinanceOrderBook(
  canonicalSymbol: string,
  binanceSymbol: string,
  limit = 15
): Promise<OrderBookSnapshot | null> {
  try {
    const { json } = await fetchWithFailover(
      `/depth?symbol=${encodeURIComponent(binanceSymbol)}&limit=${limit}`
    );
    const data = json as { bids?: Array<[string, string]>; asks?: Array<[string, string]> };
    let bidTotal = 0;
    const bids = (data.bids ?? []).map(([p, q]) => {
      const qty = Number(q);
      bidTotal += qty;
      return { price: Number(p), quantity: qty, total: bidTotal };
    });
    let askTotal = 0;
    const asks = (data.asks ?? []).map(([p, q]) => {
      const qty = Number(q);
      askTotal += qty;
      return { price: Number(p), quantity: qty, total: askTotal };
    });
    return {
      symbol: canonicalSymbol,
      provider: 'binance',
      timestamp: Date.now(),
      bids,
      asks,
    };
  } catch {
    return null;
  }
}

export async function fetchBinanceRecentTrades(
  binanceSymbol: string,
  limit = 20
): Promise<RecentTrade[]> {
  try {
    const { json } = await fetchWithFailover(
      `/trades?symbol=${encodeURIComponent(binanceSymbol)}&limit=${limit}`
    );
    const rows = Array.isArray(json) ? (json as Array<Record<string, unknown>>) : [];
    return rows.map((r) => ({
      id: String(r.id),
      price: Number(r.price),
      quantity: Number(r.qty),
      time: Number(r.time),
      isBuyerMaker: Boolean(r.isBuyerMaker),
    }));
  } catch {
    return [];
  }
}

export async function searchBinancePairs(query: string): Promise<Array<{ symbol: string; base: string; quote: string }>> {
  const { json } = await fetchWithFailover('/exchangeInfo?permissions=SPOT');
  const info = json as { symbols?: Array<{ symbol: string; baseAsset: string; quoteAsset: string; status: string }> };
  const q = query.trim().toUpperCase();
  return (info.symbols ?? [])
    .filter((s) => s.status === 'TRADING' && s.symbol.includes(q))
    .slice(0, 25)
    .map((s) => ({ symbol: s.symbol, base: s.baseAsset, quote: s.quoteAsset }));
}

export interface LiveStreamTick {
  type: 'TICK' | 'KLINE';
  provider: 'binance';
  canonicalSymbol: string;
  timeframe?: Timeframe;
  price: number;
  bid?: number;
  ask?: number;
  candle?: CandleBar;
  sourceTimestamp: number;
  receiveTimestamp: number;
}

/**
 * Persistent WebSocket stream manager connecting to Binance combined streams
 * and forwarding normalized ticks/klines to local terminal WebSocket clients.
 */
export class BinanceStreamManager {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private baseIdx = 0;
  private stopped = false;
  private subscribedSymbols = new Map<string, string>(); // binanceLower -> canonical
  private onTick: (tick: LiveStreamTick) => void;

  constructor(initialPairs: Array<{ canonical: string; binance: string }>, onTick: (tick: LiveStreamTick) => void) {
    this.onTick = onTick;
    for (const p of initialPairs) {
      this.subscribedSymbols.set(p.binance.toLowerCase(), p.canonical);
    }
  }

  public start(): void {
    this.stopped = false;
    this.connect();
  }

  public stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  public addSymbol(canonical: string, binanceSymbol: string): void {
    const key = binanceSymbol.toLowerCase();
    if (this.subscribedSymbols.has(key)) return;
    this.subscribedSymbols.set(key, canonical);
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          method: 'SUBSCRIBE',
          params: [`${key}@bookTicker`, `${key}@kline_1m`],
          id: Date.now(),
        })
      );
    }
  }

  private connect(): void {
    if (this.stopped || !getState().providerRecords.binance.enabled) return;

    const base = WS_BASES[this.baseIdx % WS_BASES.length];
    const streams: string[] = [];
    for (const key of this.subscribedSymbols.keys()) {
      streams.push(`${key}@bookTicker`, `${key}@kline_1m`);
    }
    const streamUrl = `${base.replace(/\/ws$/, '')}/stream?streams=${streams.join('/')}`;

    try {
      const ws = new WebSocket(streamUrl);
      this.ws = ws;

      ws.on('open', () => {
        recordProviderUsage('binance', null, 'CONNECTED');
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { stream?: string; data?: Record<string, unknown> };
          const d = msg.data;
          if (!d) return;
          const now = Date.now();
          if (msg.stream?.endsWith('@bookTicker')) {
            const sym = String(d.s || '').toLowerCase();
            const canonical = this.subscribedSymbols.get(sym);
            if (!canonical) return;
            const bid = Number(d.b);
            const ask = Number(d.a);
            if (!Number.isFinite(bid) || !Number.isFinite(ask)) return;
            this.onTick({
              type: 'TICK',
              provider: 'binance',
              canonicalSymbol: canonical,
              price: (bid + ask) / 2,
              bid,
              ask,
              sourceTimestamp: now,
              receiveTimestamp: now,
            });
          } else if (msg.stream?.includes('@kline_')) {
            const k = d.k as Record<string, unknown> | undefined;
            if (!k) return;
            const sym = String(k.s || '').toLowerCase();
            const canonical = this.subscribedSymbols.get(sym);
            if (!canonical) return;
            const bar: CandleBar = {
              time: Math.floor(Number(k.t) / 1000),
              open: Number(k.o),
              high: Number(k.h),
              low: Number(k.l),
              close: Number(k.c),
              volume: Number(k.v),
              closed: Boolean(k.x),
            };
            this.onTick({
              type: 'KLINE',
              provider: 'binance',
              canonicalSymbol: canonical,
              timeframe: 'M1',
              price: bar.close,
              candle: bar,
              sourceTimestamp: Number(d.E || now),
              receiveTimestamp: now,
            });
          }
        } catch {
          // ignore malformed frames
        }
      });

      ws.on('error', (err) => {
        recordProviderUsage('binance', null, 'DEGRADED', `WS error: ${err.message}`);
      });

      ws.on('close', () => {
        this.ws = null;
        if (!this.stopped) {
          this.baseIdx++;
          recordProviderUsage('binance', null, 'DISCONNECTED', 'WebSocket disconnected, reconnecting...');
          this.reconnectTimer = setTimeout(() => this.connect(), 3500);
        }
      });
    } catch (err) {
      recordProviderUsage(
        'binance',
        null,
        'DISCONNECTED',
        err instanceof Error ? err.message : 'WS init failed'
      );
      this.reconnectTimer = setTimeout(() => this.connect(), 5000);
    }
  }
}
