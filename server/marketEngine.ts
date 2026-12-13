import { CORE_SYMBOLS, createDynamicCryptoSpec } from '../src/data/symbols.ts';
import type {
  CandleFeedResponse,
  MarketQuote,
  ProviderId,
  ProviderStatusInfo,
  ScannerMatch,
  SymbolSpec,
  Timeframe,
} from '../src/types/trading.ts';
import { evaluateScannerSignals } from '../src/lib/analysisEngine.ts';
import { maskSecret } from './cryptoVault.ts';
import { getState, recordProviderUsage } from './store.ts';
import {
  BINANCE_TIMEFRAME_MAP,
  fetchBinanceBatchQuotes,
  fetchBinanceCandles,
} from './providers/binanceAdapter.ts';
import {
  fetchAlphaVantageCandles,
  fetchFinnhubCandles,
  fetchOandaCandles,
  fetchTwelveDataCandles,
  fetchTwelveDataQuote,
  getProviderCredential,
} from './providers/externalAdapters.ts';
import {
  fetchApifyYahooCandles,
  getApifyCredential,
} from './providers/apifyAdapter.ts';
import {
  fetchYahooCandles,
  fetchYahooQuote,
} from './providers/yahooAdapter.ts';
import { normalizeAndValidateCandles } from './providers/qualityNormalizer.ts';

const liveQuotes = new Map<string, MarketQuote>();
const latestScanner = new Map<string, ScannerMatch>();

export function resolveSymbolSpec(symbolId: string): SymbolSpec {
  const clean = symbolId.toUpperCase().trim();
  const found = CORE_SYMBOLS.find((s) => s.id === clean);
  if (found) return found;
  return createDynamicCryptoSpec(clean);
}

export function getProviderStatuses(): ProviderStatusInfo[] {
  const st = getState();
  const tdCred = getProviderCredential('twelvedata');
  const avCred = getProviderCredential('alphavantage');
  const fhCred = getProviderCredential('finnhub');
  const oaCred = getProviderCredential('oanda');
  const apCred = getApifyCredential();

  const build = (
    id: ProviderId,
    name: string,
    website: string,
    requiresKey: boolean,
    requiresSecret: boolean,
    cred: { key: string | null; accountId?: string | null; source: 'public' | 'env' | 'vault' | 'none' },
    limitMinute: number,
    limitDay: number,
    supportedCategories: ProviderStatusInfo['supportedCategories'],
    supportedTimeframes: Timeframe[]
  ): ProviderStatusInfo => {
    const rec = st.providerRecords[id];
    const configured = !requiresKey || Boolean(cred.key);
    return {
      id,
      name,
      website,
      enabled: rec.enabled,
      requiresKey,
      requiresSecret,
      configured,
      keySource: cred.source,
      maskedKey: maskSecret(cred.key ?? undefined),
      hasSecret: Boolean(cred.accountId),
      connectionStatus: !configured ? 'NOT_CONFIGURED' : rec.connectionStatus,
      dataStatus: !configured
        ? 'NOT_CONFIGURED'
        : rec.connectionStatus === 'CONNECTED'
          ? 'LIVE'
          : rec.connectionStatus === 'DEGRADED'
            ? 'DELAYED'
            : 'DISCONNECTED',
      rateLimit: {
        usedMinute: rec.usedMinute,
        limitMinute,
        usedDay: rec.usedDay,
        limitDay,
      },
      lastUpdate: rec.lastUpdate,
      latencyMs: rec.latencyMs,
      supportedCategories,
      supportedTimeframes,
      errorLogs: rec.errorLogs,
    };
  };

  return [
    build(
      'binance',
      'Binance Spot Market Data',
      'https://developers.binance.com/docs/binance-spot-api-docs',
      false,
      false,
      { key: null, source: 'public' },
      1200,
      100000,
      ['CRYPTO'],
      Object.keys(BINANCE_TIMEFRAME_MAP) as Timeframe[]
    ),
    build(
      'yahoo',
      'Yahoo Finance (Public Chart API)',
      'https://finance.yahoo.com/',
      false,
      false,
      { key: null, source: 'public' },
      60,
      10000,
      ['METALS', 'FOREX', 'CRYPTO', 'INDICES', 'ENERGY', 'STOCKS'],
      ['M1', 'M2', 'M3', 'M5', 'M10', 'M15', 'M30', 'H1', 'H2', 'H4', 'H6', 'H8', 'D1', 'W1', 'MN1']
    ),
    build(
      'twelvedata',
      'Twelve Data',
      'https://twelvedata.com/',
      true,
      false,
      tdCred,
      8,
      800,
      ['METALS', 'FOREX', 'CRYPTO', 'INDICES', 'ENERGY'],
      ['M1', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'H8', 'D1', 'W1', 'MN1']
    ),
    build(
      'alphavantage',
      'Alpha Vantage',
      'https://www.alphavantage.co/',
      true,
      false,
      avCred,
      5,
      25,
      ['METALS', 'FOREX', 'CRYPTO', 'ENERGY'],
      ['M1', 'M5', 'M15', 'M30', 'H1', 'D1', 'W1', 'MN1']
    ),
    build(
      'finnhub',
      'Finnhub Market Data',
      'https://finnhub.io/',
      true,
      false,
      fhCred,
      60,
      50000,
      ['METALS', 'FOREX', 'CRYPTO', 'INDICES', 'ENERGY'],
      ['M1', 'M5', 'M15', 'M30', 'H1', 'D1', 'W1', 'MN1']
    ),
    build(
      'oanda',
      'OANDA v20 (Read-Only)',
      'https://developer.oanda.com/',
      true,
      true,
      oaCred,
      120,
      100000,
      ['METALS', 'FOREX', 'INDICES', 'ENERGY'],
      ['M1', 'M2', 'M5', 'M10', 'M15', 'M30', 'H1', 'H2', 'H4', 'H6', 'H8', 'D1', 'W1', 'MN1']
    ),
    build(
      'apify',
      'Apify (Yahoo Finance)',
      'https://apify.com/canadesk/yahoo-finance',
      true,
      false,
      apCred,
      30,
      1000,
      ['STOCKS', 'INDICES', 'METALS', 'FOREX', 'CRYPTO', 'ENERGY'],
      ['M1', 'M2', 'M5', 'M15', 'M30', 'H1', 'D1', 'W1', 'MN1']
    ),
  ];
}

function isProviderConfigured(provider: ProviderId): boolean {
  const rec = getState().providerRecords[provider];
  if (!rec || !rec.enabled) return false;
  if (provider === 'binance' || provider === 'yahoo') return true;
  if (provider === 'apify') return Boolean(getApifyCredential().key);
  return Boolean(getProviderCredential(provider).key);
}

function getCandidateProviders(spec: SymbolSpec): ProviderId[] {
  const st = getState();
  const manual = st.routing.manualSymbolOverride[spec.id];
  const primary = st.routing.primaryByCategory[spec.category];
  const secondary = st.routing.secondaryByCategory[spec.category];
  const allPossible: ProviderId[] = [];
  if (spec.providers.binance) allPossible.push('binance');
  if (spec.providers.twelvedata) allPossible.push('twelvedata');
  if (spec.providers.oanda) allPossible.push('oanda');
  if (spec.providers.yahoo) allPossible.push('yahoo');
  if (spec.providers.apify) allPossible.push('apify');
  if (spec.providers.alphavantage) allPossible.push('alphavantage');
  if (spec.providers.finnhub) allPossible.push('finnhub');

  const ordered: ProviderId[] = [];
  const pushIfValid = (p: ProviderId | null | undefined) => {
    if (p && allPossible.includes(p) && !ordered.includes(p)) ordered.push(p);
  };
  pushIfValid(manual);
  pushIfValid(primary);
  if (st.routing.autoFailover) {
    pushIfValid(secondary);
    for (const p of allPossible) pushIfValid(p);
  }
  return ordered;
}

export async function fetchCandlesForSymbol(
  symbolId: string,
  timeframe: Timeframe,
  limit = 260
): Promise<CandleFeedResponse> {
  const spec = resolveSymbolSpec(symbolId);
  const candidates = getCandidateProviders(spec);
  const configuredCandidates = candidates.filter(isProviderConfigured);
  const now = Date.now();

  if (configuredCandidates.length === 0) {
    return {
      symbol: spec.id,
      timeframe,
      provider: null,
      candles: [],
      dataStatus: 'NOT_CONFIGURED',
      latencyMs: null,
      sourceTimestamp: null,
      receiveTimestamp: now,
      quality: {
        duplicatesRemoved: 0,
        invalidOhlcFixed: 0,
        missingBarsDetected: 0,
        outliersFlagged: 0,
        verifiedAt: now,
      },
      error: `No configured data provider active for ${spec.id} (${spec.category}). Configure ${candidates.join(', ')} in Provider Manager.`,
    };
  }

  let lastError = 'Provider unavailable';
  for (const provider of configuredCandidates) {
    try {
      if (provider === 'binance' && spec.providers.binance) {
        const res = await fetchBinanceCandles(spec.providers.binance, timeframe, limit);
        const norm = normalizeAndValidateCandles(res.candles, timeframe);
        return {
          symbol: spec.id,
          timeframe,
          provider: 'binance',
          sourceSymbol: spec.providers.binance,
          candles: norm.candles,
          dataStatus: 'LIVE',
          latencyMs: res.latencyMs,
          sourceTimestamp: res.sourceTimestamp,
          receiveTimestamp: Date.now(),
          quality: norm.quality,
        };
      }
      if (provider === 'twelvedata') {
        const res = await fetchTwelveDataCandles(spec, timeframe, Math.min(limit, 300));
        const norm = normalizeAndValidateCandles(res.candles, timeframe);
        return {
          symbol: spec.id,
          timeframe,
          provider: 'twelvedata',
          sourceSymbol: res.sourceSymbol,
          candles: norm.candles,
          dataStatus: 'LIVE',
          latencyMs: res.latencyMs,
          sourceTimestamp: norm.candles.length > 0 ? norm.candles[norm.candles.length - 1].time * 1000 : now,
          receiveTimestamp: Date.now(),
          quality: norm.quality,
        };
      }
      if (provider === 'alphavantage') {
        const res = await fetchAlphaVantageCandles(spec, timeframe);
        const norm = normalizeAndValidateCandles(res.candles, timeframe);
        return {
          symbol: spec.id,
          timeframe,
          provider: 'alphavantage',
          sourceSymbol: res.sourceSymbol,
          candles: norm.candles,
          dataStatus: 'DELAYED',
          latencyMs: res.latencyMs,
          sourceTimestamp: norm.candles.length > 0 ? norm.candles[norm.candles.length - 1].time * 1000 : now,
          receiveTimestamp: Date.now(),
          quality: norm.quality,
        };
      }
      if (provider === 'finnhub') {
        const res = await fetchFinnhubCandles(spec, timeframe);
        const norm = normalizeAndValidateCandles(res.candles, timeframe);
        return {
          symbol: spec.id,
          timeframe,
          provider: 'finnhub',
          sourceSymbol: res.sourceSymbol,
          candles: norm.candles,
          dataStatus: 'LIVE',
          latencyMs: res.latencyMs,
          sourceTimestamp: norm.candles.length > 0 ? norm.candles[norm.candles.length - 1].time * 1000 : now,
          receiveTimestamp: Date.now(),
          quality: norm.quality,
        };
      }
      if (provider === 'oanda') {
        const res = await fetchOandaCandles(spec, timeframe);
        const norm = normalizeAndValidateCandles(res.candles, timeframe);
        return {
          symbol: spec.id,
          timeframe,
          provider: 'oanda',
          sourceSymbol: res.sourceSymbol,
          candles: norm.candles,
          dataStatus: 'LIVE',
          latencyMs: res.latencyMs,
          sourceTimestamp: norm.candles.length > 0 ? norm.candles[norm.candles.length - 1].time * 1000 : now,
          receiveTimestamp: Date.now(),
          quality: norm.quality,
        };
      }
      if (provider === 'yahoo') {
        const res = await fetchYahooCandles(spec, timeframe, limit);
        const norm = normalizeAndValidateCandles(res.candles, timeframe);
        return {
          symbol: spec.id,
          timeframe,
          provider: 'yahoo',
          sourceSymbol: res.sourceSymbol,
          candles: norm.candles,
          dataStatus: res.dataStatus,
          latencyMs: res.latencyMs,
          sourceTimestamp: norm.candles.length > 0 ? norm.candles[norm.candles.length - 1].time * 1000 : now,
          receiveTimestamp: Date.now(),
          quality: norm.quality,
        };
      }
      if (provider === 'apify') {
        const res = await fetchApifyYahooCandles(spec, timeframe);
        const norm = normalizeAndValidateCandles(res.candles, timeframe);
        return {
          symbol: spec.id,
          timeframe,
          provider: 'apify',
          sourceSymbol: res.sourceSymbol,
          candles: norm.candles,
          dataStatus: 'DELAYED',
          latencyMs: res.latencyMs,
          sourceTimestamp: norm.candles.length > 0 ? norm.candles[norm.candles.length - 1].time * 1000 : now,
          receiveTimestamp: Date.now(),
          quality: norm.quality,
        };
      }
    } catch (err) {
      lastError = `${provider}: ${err instanceof Error ? err.message : 'failed'}`;
      recordProviderUsage(provider, null, 'DEGRADED', lastError);
    }
  }

  return {
    symbol: spec.id,
    timeframe,
    provider: configuredCandidates[0],
    candles: [],
    dataStatus: 'DISCONNECTED',
    latencyMs: null,
    sourceTimestamp: null,
    receiveTimestamp: Date.now(),
    quality: {
      duplicatesRemoved: 0,
      invalidOhlcFixed: 0,
      missingBarsDetected: 0,
      outliersFlagged: 0,
      verifiedAt: Date.now(),
    },
    error: lastError,
  };
}

export function updateQuoteFromTick(
  symbol: string,
  price: number,
  bid: number | undefined,
  ask: number | undefined,
  sourceTimestamp: number
): MarketQuote {
  const existing = liveQuotes.get(symbol);
  const now = Date.now();
  const nextBid = bid ?? existing?.bid ?? price;
  const nextAsk = ask ?? existing?.ask ?? price;
  const next: MarketQuote = {
    symbol,
    provider: 'binance',
    sourceSymbol: existing?.sourceSymbol ?? symbol,
    price,
    bid: nextBid,
    ask: nextAsk,
    spread: Number((nextAsk - nextBid).toFixed(6)),
    change24h: existing?.change24h ?? null,
    changePercent24h: existing?.changePercent24h ?? null,
    high24h: existing?.high24h ?? null,
    low24h: existing?.low24h ?? null,
    volume24h: existing?.volume24h ?? null,
    volatilityPct: existing?.volatilityPct ?? null,
    sourceTimestamp,
    receiveTimestamp: now,
    latencyMs: Math.max(0, now - sourceTimestamp),
    dataStatus: 'LIVE',
  };
  liveQuotes.set(symbol, next);
  return next;
}

export async function refreshWatchlistQuotes(): Promise<MarketQuote[]> {
  const st = getState();
  const specs = st.watchlist.map(resolveSymbolSpec);

  // Batch fetch Binance crypto quotes in 1 single API call
  const binancePairs = specs
    .filter((s) => s.providers.binance && isProviderConfigured('binance'))
    .map((s) => ({ canonical: s.id, binance: s.providers.binance as string }));

  if (binancePairs.length > 0) {
    const binanceMap = await fetchBinanceBatchQuotes(binancePairs);
    for (const [sym, q] of binanceMap.entries()) {
      liveQuotes.set(sym, q);
    }
  }

  // For non-Binance symbols (Metals, Forex, Indices, Energy, Stocks), refresh in concurrent batches
  const nonBinanceSpecs = specs.filter(
    (s) => !(s.providers.binance && isProviderConfigured('binance'))
  );

  const refreshSingleSpec = async (spec: SymbolSpec) => {
    const candidates = getCandidateProviders(spec).filter(isProviderConfigured);
    if (candidates.length === 0) {
      liveQuotes.set(spec.id, {
        symbol: spec.id,
        provider: null,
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
      });
      return;
    }

    const existing = liveQuotes.get(spec.id);
    // Respect external provider rate limits: refresh non-crypto quotes at most every 30s unless uninitialized
    if (
      existing &&
      existing.price !== null &&
      existing.dataStatus !== 'NOT_CONFIGURED' &&
      Date.now() - existing.receiveTimestamp < 30_000
    ) {
      return;
    }

    if (candidates[0] === 'twelvedata') {
      try {
        const q = await fetchTwelveDataQuote(spec);
        liveQuotes.set(spec.id, q);
        return;
      } catch {
        // fall through to next candidate
      }
    }

    if (candidates[0] === 'yahoo' || (candidates.includes('yahoo') && candidates[0] !== 'apify')) {
      try {
        const q = await fetchYahooQuote(spec);
        liveQuotes.set(spec.id, q);
        return;
      } catch {
        // fall through to candle close fallback
      }
    }

    // Only auto-refresh fast REST quote providers; Apify actor runs on-demand or chart open
    if (candidates[0] === 'apify') {
      return;
    }

    try {
      const feed = await fetchCandlesForSymbol(spec.id, 'H1', 60);
      if (feed.candles.length > 0) {
        const last = feed.candles[feed.candles.length - 1];
        const prev = feed.candles[Math.max(0, feed.candles.length - 25)];
        const chg = last.close - prev.close;
        const chgPct = prev.close > 0 ? (chg / prev.close) * 100 : 0;
        liveQuotes.set(spec.id, {
          symbol: spec.id,
          provider: feed.provider,
          sourceSymbol: feed.sourceSymbol,
          price: last.close,
          bid: last.close,
          ask: last.close,
          spread: 0,
          change24h: Number(chg.toFixed(spec.digits)),
          changePercent24h: Number(chgPct.toFixed(2)),
          high24h: Math.max(...feed.candles.slice(-24).map((c) => c.high)),
          low24h: Math.min(...feed.candles.slice(-24).map((c) => c.low)),
          volume24h: feed.candles.slice(-24).reduce((s, c) => s + c.volume, 0),
          volatilityPct: Number((((last.high - last.low) / last.close) * 100).toFixed(2)),
          sourceTimestamp: feed.sourceTimestamp,
          receiveTimestamp: Date.now(),
          latencyMs: feed.latencyMs,
          dataStatus: feed.dataStatus,
        });
      }
    } catch {
      // keep existing or mark disconnected
    }
  };

  for (let i = 0; i < nonBinanceSpecs.length; i += 5) {
    await Promise.all(nonBinanceSpecs.slice(i, i + 5).map(refreshSingleSpec));
  }

  return st.watchlist.map((id) => liveQuotes.get(id)).filter((q): q is MarketQuote => Boolean(q));
}

export function injectExternalQuotes(quotes: MarketQuote[]): void {
  for (const q of quotes) {
    liveQuotes.set(q.symbol, q);
  }
}

export function getCachedQuotes(): MarketQuote[] {
  const st = getState();
  return st.watchlist.map((id) => {
    const q = liveQuotes.get(id);
    if (q) return q;
    return {
      symbol: id,
      provider: null,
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
  });
}

export async function runMarketScannerBatch(): Promise<ScannerMatch[]> {
  const st = getState();
  const results: ScannerMatch[] = [];

  const scanOne = async (symId: string): Promise<ScannerMatch> => {
    const spec = resolveSymbolSpec(symId);
    const quote = liveQuotes.get(symId);
    const configured = getCandidateProviders(spec).filter(isProviderConfigured);
    if (configured.length === 0) {
      const m: ScannerMatch = {
        symbol: spec.id,
        category: spec.category,
        provider: null,
        dataStatus: 'NOT_CONFIGURED',
        price: null,
        changePercent24h: null,
        rsi14: null,
        adx14: null,
        atrPct: null,
        volumeRatio: null,
        trend: 'Neutral',
        signals: [],
        updatedAt: Date.now(),
      };
      latestScanner.set(spec.id, m);
      return m;
    }

    const feed = await fetchCandlesForSymbol(spec.id, 'H1', 120);
    const match = evaluateScannerSignals(
      spec,
      feed.candles,
      feed.provider,
      feed.dataStatus,
      quote?.changePercent24h ?? null
    );
    latestScanner.set(spec.id, match);
    return match;
  };

  for (let i = 0; i < st.watchlist.length; i += 4) {
    const chunk = await Promise.all(st.watchlist.slice(i, i + 4).map(scanOne));
    results.push(...chunk);
  }
  return results;
}

export function getCachedScannerResults(): ScannerMatch[] {
  const st = getState();
  return st.watchlist
    .map((id) => latestScanner.get(id))
    .filter((m): m is ScannerMatch => Boolean(m));
}
