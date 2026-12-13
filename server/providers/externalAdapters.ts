import type {
  CandleBar,
  MarketQuote,
  ProviderId,
  SymbolSpec,
  Timeframe,
} from '../../src/types/trading.ts';
import { loadVaultSecrets } from '../cryptoVault.ts';
import { getState, recordProviderUsage } from '../store.ts';
import { normalizeAndValidateCandles } from './qualityNormalizer.ts';

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
  latencyMs: number;
}

const cache = new Map<string, CacheEntry<unknown>>();

export function getProviderCredential(
  provider: Exclude<ProviderId, 'binance' | 'yahoo'>
): { key: string | null; accountId?: string | null; source: 'env' | 'vault' | 'none' } {
  const vault = loadVaultSecrets();
  if (provider === 'twelvedata') {
    if (process.env.TWELVE_DATA_API_KEY) return { key: process.env.TWELVE_DATA_API_KEY, source: 'env' };
    if (vault.twelvedataApiKey) return { key: vault.twelvedataApiKey, source: 'vault' };
  }
  if (provider === 'alphavantage') {
    if (process.env.ALPHA_VANTAGE_API_KEY) return { key: process.env.ALPHA_VANTAGE_API_KEY, source: 'env' };
    if (vault.alphavantageApiKey) return { key: vault.alphavantageApiKey, source: 'vault' };
  }
  if (provider === 'finnhub') {
    if (process.env.FINNHUB_API_KEY) return { key: process.env.FINNHUB_API_KEY, source: 'env' };
    if (vault.finnhubApiKey) return { key: vault.finnhubApiKey, source: 'vault' };
  }
  if (provider === 'oanda') {
    const key = process.env.OANDA_API_KEY || vault.oandaApiKey || null;
    const accountId = process.env.OANDA_ACCOUNT_ID || vault.oandaAccountId || null;
    if (key) {
      return {
        key,
        accountId,
        source: process.env.OANDA_API_KEY ? 'env' : 'vault',
      };
    }
  }
  if (provider === 'apify') {
    if (process.env.APIFY_TOKEN) return { key: process.env.APIFY_TOKEN, source: 'env' };
    if (vault.apifyToken) return { key: vault.apifyToken, source: 'vault' };
  }
  return { key: null, source: 'none' };
}

async function fetchJsonWithRetry(
  url: string,
  headers: Record<string, string> = {},
  retries = 2
): Promise<{ json: Record<string, unknown>; latencyMs: number }> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const start = Date.now();
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 9000);
      const res = await fetch(url, { headers, signal: controller.signal });
      clearTimeout(t);
      if (res.status === 429 || res.status >= 500) {
        throw new Error(`HTTP ${res.status}`);
      }
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`HTTP ${res.status}: ${body.slice(0, 120)}`);
      }
      const json = (await res.json()) as Record<string, unknown>;
      return { json, latencyMs: Date.now() - start };
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Upstream request failed');
}

const TWELVEDATA_TF: Partial<Record<Timeframe, string>> = {
  M1: '1min',
  M5: '5min',
  M15: '15min',
  M30: '30min',
  H1: '1h',
  H2: '2h',
  H4: '4h',
  H8: '8h',
  D1: '1day',
  W1: '1week',
  MN1: '1month',
};

export async function fetchTwelveDataCandles(
  spec: SymbolSpec,
  timeframe: Timeframe,
  outputsize = 240
): Promise<{ candles: CandleBar[]; latencyMs: number; sourceSymbol: string }> {
  const cred = getProviderCredential('twelvedata');
  if (!cred.key) throw new Error('NOT_CONFIGURED');
  const rec = getState().providerRecords.twelvedata;
  if (rec.usedMinute >= 8) {
    throw new Error('Twelve Data minute rate limit (8 credits/min) reached');
  }
  const sourceSymbol = spec.providers.twelvedata;
  if (!sourceSymbol) throw new Error(`Symbol ${spec.id} unsupported on Twelve Data`);
  const interval = TWELVEDATA_TF[timeframe] ?? '15min';
  const cacheKey = `td:candles:${sourceSymbol}:${interval}`;
  const hit = cache.get(cacheKey) as CacheEntry<CandleBar[]> | undefined;
  if (hit && hit.expiresAt > Date.now()) {
    return { candles: hit.data, latencyMs: hit.latencyMs, sourceSymbol };
  }

  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(
    sourceSymbol
  )}&interval=${interval}&outputsize=${outputsize}&timezone=UTC&apikey=${encodeURIComponent(cred.key)}`;
  const { json, latencyMs } = await fetchJsonWithRetry(url);
  if (json.status === 'error') {
    const msg = String(json.message || 'Twelve Data API error');
    recordProviderUsage('twelvedata', latencyMs, 'DEGRADED', msg);
    throw new Error(msg);
  }
  const values = Array.isArray(json.values) ? (json.values as Array<Record<string, string>>) : [];
  const raw: CandleBar[] = values.map((v) => ({
    time: Math.floor(new Date(v.datetime.replace(' ', 'T') + 'Z').getTime() / 1000),
    open: Number(v.open),
    high: Number(v.high),
    low: Number(v.low),
    close: Number(v.close),
    volume: Number(v.volume || 0),
    closed: true,
  }));
  const { candles } = normalizeAndValidateCandles(raw, timeframe);
  recordProviderUsage('twelvedata', latencyMs, 'CONNECTED');
  cache.set(cacheKey, { data: candles, expiresAt: Date.now() + 30_000, latencyMs });
  return { candles, latencyMs, sourceSymbol };
}

export async function fetchTwelveDataQuote(spec: SymbolSpec): Promise<MarketQuote> {
  const cred = getProviderCredential('twelvedata');
  const sourceSymbol = spec.providers.twelvedata;
  if (!cred.key || !sourceSymbol) {
    return {
      symbol: spec.id,
      provider: 'twelvedata',
      price: null,
      bid: null,
      ask: null,
      spread: null,
      change24h: null,
      changePercent24h: null,
      high24h: null,
      low24h: null,
      volume24h: null,
      volatilityPct: null,
      sourceTimestamp: null,
      receiveTimestamp: Date.now(),
      latencyMs: null,
      dataStatus: 'NOT_CONFIGURED',
    };
  }

  const cacheKey = `td:quote:${sourceSymbol}`;
  const hit = cache.get(cacheKey) as CacheEntry<MarketQuote> | undefined;
  if (hit && hit.expiresAt > Date.now()) return hit.data;

  const url = `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(
    sourceSymbol
  )}&apikey=${encodeURIComponent(cred.key)}`;
  const { json, latencyMs } = await fetchJsonWithRetry(url);
  if (json.status === 'error') {
    const msg = String(json.message || 'Twelve Data quote error');
    recordProviderUsage('twelvedata', latencyMs, 'DEGRADED', msg);
    throw new Error(msg);
  }
  const price = Number(json.close);
  const high = Number(json.high);
  const low = Number(json.low);
  const now = Date.now();
  const quote: MarketQuote = {
    symbol: spec.id,
    provider: 'twelvedata',
    sourceSymbol,
    price,
    bid: price,
    ask: price,
    spread: 0,
    change24h: Number(json.change || 0),
    changePercent24h: Number(json.percent_change || 0),
    high24h: Number.isFinite(high) ? high : null,
    low24h: Number.isFinite(low) ? low : null,
    volume24h: Number(json.volume || 0),
    volatilityPct: price > 0 && Number.isFinite(high - low) ? Number((((high - low) / price) * 100).toFixed(2)) : null,
    sourceTimestamp: Number(json.timestamp ? Number(json.timestamp) * 1000 : now),
    receiveTimestamp: now,
    latencyMs,
    dataStatus: 'LIVE',
  };
  recordProviderUsage('twelvedata', latencyMs, 'CONNECTED');
  cache.set(cacheKey, { data: quote, expiresAt: Date.now() + 20_000, latencyMs });
  return quote;
}

export async function fetchAlphaVantageCandles(
  spec: SymbolSpec,
  timeframe: Timeframe
): Promise<{ candles: CandleBar[]; latencyMs: number; sourceSymbol: string }> {
  const cred = getProviderCredential('alphavantage');
  if (!cred.key) throw new Error('NOT_CONFIGURED');
  const av = spec.providers.alphavantage;
  if (!av) throw new Error(`Symbol ${spec.id} unsupported on Alpha Vantage`);

  const cacheKey = `av:candles:${spec.id}:${timeframe}`;
  const hit = cache.get(cacheKey) as CacheEntry<CandleBar[]> | undefined;
  if (hit && hit.expiresAt > Date.now()) {
    return { candles: hit.data, latencyMs: hit.latencyMs, sourceSymbol: `${av.from}/${av.to}` };
  }

  let url = '';
  if (spec.category === 'FOREX' || spec.category === 'METALS') {
    const interval = timeframe === 'M1' ? '1min' : timeframe === 'M5' ? '5min' : timeframe === 'M30' ? '30min' : timeframe === 'H1' ? '60min' : '15min';
    if (timeframe === 'D1' || timeframe === 'W1' || timeframe === 'MN1') {
      url = `https://www.alphavantage.co/query?function=FX_DAILY&from_symbol=${av.from}&to_symbol=${av.to}&outputsize=compact&apikey=${encodeURIComponent(cred.key)}`;
    } else {
      url = `https://www.alphavantage.co/query?function=FX_INTRADAY&from_symbol=${av.from}&to_symbol=${av.to}&interval=${interval}&outputsize=compact&apikey=${encodeURIComponent(cred.key)}`;
    }
  } else if (spec.category === 'CRYPTO') {
    url = `https://www.alphavantage.co/query?function=DIGITAL_CURRENCY_DAILY&symbol=${av.from}&market=USD&apikey=${encodeURIComponent(cred.key)}`;
  } else {
    url = `https://www.alphavantage.co/query?function=${av.fn || 'WTI'}&interval=daily&apikey=${encodeURIComponent(cred.key)}`;
  }

  const { json, latencyMs } = await fetchJsonWithRetry(url);
  if (json['Error Message'] || json['Note'] || json['Information']) {
    const msg = String(json['Error Message'] || json['Note'] || json['Information']);
    recordProviderUsage('alphavantage', latencyMs, 'DEGRADED', msg);
    throw new Error(msg);
  }

  const tsKey = Object.keys(json).find((k) => k.startsWith('Time Series'));
  const raw: CandleBar[] = [];
  if (tsKey && typeof json[tsKey] === 'object' && json[tsKey] !== null) {
    const entries = Object.entries(json[tsKey] as Record<string, Record<string, string>>);
    for (const [dt, bar] of entries) {
      raw.push({
        time: Math.floor(new Date(dt.includes(' ') ? dt.replace(' ', 'T') + 'Z' : dt + 'T00:00:00Z').getTime() / 1000),
        open: Number(bar['1. open'] ?? bar['1a. open (USD)']),
        high: Number(bar['2. high'] ?? bar['2a. high (USD)']),
        low: Number(bar['3. low'] ?? bar['3a. low (USD)']),
        close: Number(bar['4. close'] ?? bar['4a. close (USD)']),
        volume: Number(bar['5. volume'] ?? 0),
        closed: true,
      });
    }
  }

  const { candles } = normalizeAndValidateCandles(raw, timeframe);
  recordProviderUsage('alphavantage', latencyMs, 'CONNECTED');
  cache.set(cacheKey, { data: candles, expiresAt: Date.now() + 60_000, latencyMs });
  return { candles, latencyMs, sourceSymbol: `${av.from}/${av.to}` };
}

export async function fetchFinnhubCandles(
  spec: SymbolSpec,
  timeframe: Timeframe
): Promise<{ candles: CandleBar[]; latencyMs: number; sourceSymbol: string }> {
  const cred = getProviderCredential('finnhub');
  if (!cred.key) throw new Error('NOT_CONFIGURED');
  const fhSymbol = spec.providers.finnhub;
  if (!fhSymbol) throw new Error(`Symbol ${spec.id} unsupported on Finnhub`);

  const resMap: Partial<Record<Timeframe, string>> = {
    M1: '1',
    M5: '5',
    M15: '15',
    M30: '30',
    H1: '60',
    D1: 'D',
    W1: 'W',
    MN1: 'M',
  };
  const resolution = resMap[timeframe] ?? '15';
  const to = Math.floor(Date.now() / 1000);
  const from = to - (resolution === 'D' ? 86400 * 220 : 60 * Number(resolution) * 220);

  const endpoint =
    spec.category === 'CRYPTO'
      ? 'https://finnhub.io/api/v1/crypto/candle'
      : spec.category === 'STOCKS'
        ? 'https://finnhub.io/api/v1/stock/candle'
        : 'https://finnhub.io/api/v1/forex/candle';

  const url = `${endpoint}?symbol=${encodeURIComponent(fhSymbol)}&resolution=${resolution}&from=${from}&to=${to}&token=${encodeURIComponent(cred.key)}`;
  const { json, latencyMs } = await fetchJsonWithRetry(url);
  if (json.s !== 'ok') {
    const msg = String(json.error || `Finnhub status: ${String(json.s)}`);
    recordProviderUsage('finnhub', latencyMs, 'DEGRADED', msg);
    throw new Error(msg);
  }
  const tArr = json.t as number[];
  const oArr = json.o as number[];
  const hArr = json.h as number[];
  const lArr = json.l as number[];
  const cArr = json.c as number[];
  const vArr = (json.v as number[]) ?? [];
  const raw: CandleBar[] = tArr.map((t, idx) => ({
    time: t,
    open: oArr[idx],
    high: hArr[idx],
    low: lArr[idx],
    close: cArr[idx],
    volume: vArr[idx] ?? 0,
    closed: true,
  }));
  const { candles } = normalizeAndValidateCandles(raw, timeframe);
  recordProviderUsage('finnhub', latencyMs, 'CONNECTED');
  return { candles, latencyMs, sourceSymbol: fhSymbol };
}

export async function fetchOandaCandles(
  spec: SymbolSpec,
  timeframe: Timeframe
): Promise<{ candles: CandleBar[]; latencyMs: number; sourceSymbol: string }> {
  const cred = getProviderCredential('oanda');
  if (!cred.key) throw new Error('NOT_CONFIGURED');
  const instrument = spec.providers.oanda;
  if (!instrument) throw new Error(`Symbol ${spec.id} unsupported on OANDA`);

  const granMap: Partial<Record<Timeframe, string>> = {
    M1: 'M1',
    M2: 'M2',
    M5: 'M5',
    M10: 'M10',
    M15: 'M15',
    M30: 'M30',
    H1: 'H1',
    H2: 'H2',
    H4: 'H4',
    H6: 'H6',
    H8: 'H8',
    D1: 'D',
    W1: 'W',
    MN1: 'M',
  };
  const granularity = granMap[timeframe] ?? 'M15';
  const url = `https://api-fxpractice.oanda.com/v3/instruments/${encodeURIComponent(
    instrument
  )}/candles?count=240&granularity=${granularity}&price=M`;

  const { json, latencyMs } = await fetchJsonWithRetry(url, {
    Authorization: `Bearer ${cred.key}`,
  });
  const list = Array.isArray(json.candles) ? (json.candles as Array<Record<string, unknown>>) : [];
  const raw: CandleBar[] = list.map((c) => {
    const mid = c.mid as Record<string, string>;
    return {
      time: Math.floor(new Date(String(c.time)).getTime() / 1000),
      open: Number(mid.o),
      high: Number(mid.h),
      low: Number(mid.l),
      close: Number(mid.c),
      volume: Number(c.volume || 0),
      closed: Boolean(c.complete),
    };
  });
  const { candles } = normalizeAndValidateCandles(raw, timeframe);
  recordProviderUsage('oanda', latencyMs, 'CONNECTED');
  return { candles, latencyMs, sourceSymbol: instrument };
}

export async function testExternalProvider(
  provider: Exclude<ProviderId, 'binance' | 'yahoo'>
): Promise<{ ok: boolean; latencyMs: number | null; message: string }> {
  const cred = getProviderCredential(provider);
  if (!cred.key) {
    return { ok: false, latencyMs: null, message: 'API key not configured' };
  }
  try {
    if (provider === 'twelvedata') {
      const { json, latencyMs } = await fetchJsonWithRetry(
        `https://api.twelvedata.com/price?symbol=EUR/USD&apikey=${encodeURIComponent(cred.key)}`,
        {},
        0
      );
      if (json.status === 'error') throw new Error(String(json.message));
      recordProviderUsage('twelvedata', latencyMs, 'CONNECTED');
      return { ok: true, latencyMs, message: `Connected (EUR/USD: ${json.price})` };
    }
    if (provider === 'alphavantage') {
      const { json, latencyMs } = await fetchJsonWithRetry(
        `https://www.alphavantage.co/query?function=CURRENCY_EXCHANGE_RATE&from_currency=EUR&to_currency=USD&apikey=${encodeURIComponent(cred.key)}`,
        {},
        0
      );
      if (json['Error Message'] || json['Note']) throw new Error(String(json['Error Message'] || json['Note']));
      recordProviderUsage('alphavantage', latencyMs, 'CONNECTED');
      return { ok: true, latencyMs, message: 'Alpha Vantage endpoint verified' };
    }
    if (provider === 'finnhub') {
      const { json, latencyMs } = await fetchJsonWithRetry(
        `https://finnhub.io/api/v1/quote?symbol=AAPL&token=${encodeURIComponent(cred.key)}`,
        {},
        0
      );
      if (json.error) throw new Error(String(json.error));
      recordProviderUsage('finnhub', latencyMs, 'CONNECTED');
      return { ok: true, latencyMs, message: `Finnhub reachable (${latencyMs}ms)` };
    }
    if (provider === 'oanda') {
      const { json, latencyMs } = await fetchJsonWithRetry(
        'https://api-fxpractice.oanda.com/v3/accounts',
        { Authorization: `Bearer ${cred.key}` },
        0
      );
      if (json.errorMessage) throw new Error(String(json.errorMessage));
      recordProviderUsage('oanda', latencyMs, 'CONNECTED');
      return { ok: true, latencyMs, message: `OANDA Practice API connected (${latencyMs}ms)` };
    }
    return { ok: false, latencyMs: null, message: 'Unknown provider' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Connection failed';
    recordProviderUsage(provider, null, 'DEGRADED', msg);
    return { ok: false, latencyMs: null, message: msg };
  }
}
