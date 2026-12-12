import type {
  AiAnalysisResult,
  CandleBar,
  DataStatus,
  MtfRow,
  ProviderId,
  ScannerMatch,
  SymbolSpec,
  Timeframe,
  TrendClassification,
} from '../types/trading.ts';
import {
  calcADX,
  calcATRValues,
  calcEMAValues,
  calcMACD,
  calcRSIValues,
  calcSMAValues,
  calcStdDevValues,
} from './indicators.ts';

/**
 * Exclude the active unclosed candle when closed-candle confirmation is required
 * so MTF and Signal evaluations do not repaint on intra-bar fluctuations.
 */
export function getClosedCandles(candles: CandleBar[]): CandleBar[] {
  if (candles.length <= 1) return candles;
  const last = candles[candles.length - 1];
  if (last.closed === false) return candles.slice(0, -1);
  return candles;
}

export function classifyTrendFromScore(score: number): TrendClassification {
  if (score >= 55) return 'Strong Bullish';
  if (score >= 18) return 'Bullish';
  if (score <= -55) return 'Strong Bearish';
  if (score <= -18) return 'Bearish';
  return 'Neutral';
}

export function analyzeSingleTimeframe(
  candlesInput: CandleBar[],
  timeframe: Timeframe,
  dataStatus: DataStatus
): MtfRow {
  const candles = getClosedCandles(candlesInput);
  if (candles.length < 35 || dataStatus === 'NOT_CONFIGURED' || dataStatus === 'DISCONNECTED') {
    return {
      timeframe,
      trend: 'Neutral',
      score: 0,
      emaAlignment: 'Insufficient Bars',
      emaSlope: 'Flat',
      adx: null,
      rsi: null,
      macdHist: null,
      atr: null,
      closedBars: candles.length,
      dataStatus,
    };
  }

  const closes = candles.map((c) => c.close);
  const ema8 = calcEMAValues(closes, 8);
  const ema13 = calcEMAValues(closes, 13);
  const ema21 = calcEMAValues(closes, 21);
  const ema50 = calcEMAValues(closes, 50);
  const ema200 = calcEMAValues(closes, 200);
  const rsiArr = calcRSIValues(closes, 14);
  const atrArr = calcATRValues(candles, 14);
  const { adx: adxArr, plusDI, minusDI } = calcADX(candles, 14);
  const macd = calcMACD(candles, 12, 26, 9);

  const i = candles.length - 1;
  const price = closes[i];
  const e8 = ema8[i] ?? price;
  const e13 = ema13[i] ?? price;
  const e21 = ema21[i] ?? price;
  const e50 = ema50[i] ?? e21;
  const e200 = ema200[i] ?? e50;

  const prevE21 = ema21[Math.max(0, i - 3)] ?? e21;
  const slopePct = prevE21 !== 0 ? ((e21 - prevE21) / prevE21) * 100 : 0;
  const emaSlope: 'Rising' | 'Flat' | 'Falling' =
    slopePct > 0.03 ? 'Rising' : slopePct < -0.03 ? 'Falling' : 'Flat';

  let stackScore = 0;
  if (price > e8) stackScore += 10;
  else stackScore -= 10;
  if (e8 > e13) stackScore += 10;
  else stackScore -= 10;
  if (e13 > e21) stackScore += 10;
  else stackScore -= 10;
  if (e21 > e50) stackScore += 10;
  else stackScore -= 10;
  if (ema200[i] !== null) {
    stackScore += price > e200 ? 15 : -15;
  }

  const rsi = rsiArr[i];
  let rsiScore = 0;
  if (rsi !== null) {
    if (rsi > 60) rsiScore = 15;
    else if (rsi > 52) rsiScore = 8;
    else if (rsi < 40) rsiScore = -15;
    else if (rsi < 48) rsiScore = -8;
  }

  const lastHist = macd.histogram.length > 0 ? macd.histogram[macd.histogram.length - 1].value : null;
  let macdScore = 0;
  if (lastHist !== null) {
    macdScore = lastHist > 0 ? 15 : lastHist < 0 ? -15 : 0;
  }

  const adx = adxArr[i];
  const pdi = plusDI[i];
  const mdi = minusDI[i];
  let adxScore = 0;
  if (adx !== null && pdi !== null && mdi !== null && adx >= 18) {
    adxScore = pdi > mdi ? 15 : -15;
  }

  const totalScore = Math.max(-100, Math.min(100, stackScore + rsiScore + macdScore + adxScore));
  const emaAlignment =
    e8 > e13 && e13 > e21 && e21 > e50
      ? 'Bullish Stack (8>13>21>50)'
      : e8 < e13 && e13 < e21 && e21 < e50
        ? 'Bearish Stack (8<13<21<50)'
        : 'Mixed / Transition';

  return {
    timeframe,
    trend: classifyTrendFromScore(totalScore),
    score: Math.round(totalScore),
    emaAlignment,
    emaSlope,
    adx: adx !== null ? Number(adx.toFixed(1)) : null,
    rsi: rsi !== null ? Number(rsi.toFixed(1)) : null,
    macdHist: lastHist !== null ? Number(lastHist.toFixed(5)) : null,
    atr: atrArr[i] !== null ? Number((atrArr[i] as number).toFixed(5)) : null,
    closedBars: candles.length,
    dataStatus,
  };
}

export function detectSupportResistanceLevels(candles: CandleBar[], maxLevels = 3): {
  support: number[];
  resistance: number[];
} {
  if (candles.length < 20) return { support: [], resistance: [] };
  const lastPrice = candles[candles.length - 1].close;
  const swingHighs: number[] = [];
  const swingLows: number[] = [];
  const window = 3;

  for (let i = window; i < candles.length - window; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - window; j <= i + window; j++) {
      if (j === i) continue;
      if (candles[j].high >= candles[i].high) isHigh = false;
      if (candles[j].low <= candles[i].low) isLow = false;
    }
    if (isHigh) swingHighs.push(candles[i].high);
    if (isLow) swingLows.push(candles[i].low);
  }

  const cluster = (levels: number[], tol: number) => {
    const sorted = [...levels].sort((a, b) => a - b);
    const groups: number[][] = [];
    for (const lv of sorted) {
      const g = groups[groups.length - 1];
      if (!g || Math.abs(lv - g[0]) > tol) groups.push([lv]);
      else g.push(lv);
    }
    return groups
      .sort((a, b) => b.length - a.length)
      .map((g) => g.reduce((s, x) => s + x, 0) / g.length);
  };

  const tol = lastPrice * 0.0025;
  const resClusters = cluster(
    swingHighs.filter((h) => h > lastPrice * 0.999),
    tol
  )
    .sort((a, b) => a - b)
    .slice(0, maxLevels);
  const supClusters = cluster(
    swingLows.filter((l) => l < lastPrice * 1.001),
    tol
  )
    .sort((a, b) => b - a)
    .slice(0, maxLevels);

  return { support: supClusters, resistance: resClusters };
}

/**
 * Evaluates historical hit-rate of simple trend-momentum alignment on closed bars
 * to calibrate confidence realistically (never promising guaranteed returns).
 */
function runHistoricalCalibration(candles: CandleBar[]): number | null {
  if (candles.length < 80) return null;
  const closes = candles.map((c) => c.close);
  const ema21 = calcEMAValues(closes, 21);
  const ema50 = calcEMAValues(closes, 50);
  const rsi = calcRSIValues(closes, 14);
  const atr = calcATRValues(candles, 14);

  let wins = 0;
  let total = 0;
  const lookahead = 8;

  for (let i = 52; i < candles.length - lookahead; i += 3) {
    const e21 = ema21[i];
    const e50 = ema50[i];
    const r = rsi[i];
    const a = atr[i];
    if (e21 === null || e50 === null || r === null || a === null || a <= 0) continue;

    let dir: 1 | -1 | 0 = 0;
    if (closes[i] > e21 && e21 > e50 && r > 52 && r < 72) dir = 1;
    else if (closes[i] < e21 && e21 < e50 && r < 48 && r > 28) dir = -1;
    if (dir === 0) continue;

    total++;
    const entry = closes[i];
    const slDist = a * 1.5;
    const tpDist = a * 2.25;
    for (let k = i + 1; k <= i + lookahead; k++) {
      if (dir === 1) {
        if (candles[k].low <= entry - slDist) break;
        if (candles[k].high >= entry + tpDist) {
          wins++;
          break;
        }
      } else {
        if (candles[k].high >= entry + slDist) break;
        if (candles[k].low <= entry - tpDist) {
          wins++;
          break;
        }
      }
    }
  }

  if (total < 4) return null;
  return Number(((wins / total) * 100).toFixed(1));
}

export function buildQuantitativeAiAnalysis(params: {
  symbol: SymbolSpec;
  timeframe: Timeframe;
  candles: CandleBar[];
  provider: ProviderId | null;
  dataStatus: DataStatus;
  mtfRows?: MtfRow[];
}): AiAnalysisResult {
  const { symbol, timeframe, candles: rawCandles, provider, dataStatus, mtfRows } = params;
  const now = Date.now();
  const candles = getClosedCandles(rawCandles);

  if (dataStatus === 'NOT_CONFIGURED' || dataStatus === 'DISCONNECTED' || dataStatus === 'STALE') {
    return {
      symbol: symbol.id,
      timeframe,
      provider,
      dataStatus,
      signal: 'WAIT',
      signalStrength: 'None',
      confidenceScore: 0,
      historicalCalibrationNote: 'Signal generation blocked until live/fresh data feed is available.',
      trendDirection: 'Neutral',
      marketRegime: 'Insufficient Data',
      momentumState: 'Unavailable',
      volatilityState: 'Unavailable',
      entryRef: null,
      slRef: null,
      tpRef: null,
      riskRewardRatio: null,
      invalidationLevel: null,
      supportLevels: [],
      resistanceLevels: [],
      supportingIndicators: [],
      mlFeatures: {
        zScore20: 0,
        atrPct: 0,
        rsi14: 50,
        adx14: 0,
        emaStackScore: 0,
        backtestSampleWinRate: null,
      },
      llmExplanation: null,
      llmProviderStatus: 'UNAVAILABLE',
      analysisTimestamp: now,
      blockedReason: `Feed status is ${dataStatus}. No trading signal emitted.`,
    };
  }

  if (candles.length < 55) {
    return {
      symbol: symbol.id,
      timeframe,
      provider,
      dataStatus,
      signal: 'WAIT',
      signalStrength: 'None',
      confidenceScore: 0,
      historicalCalibrationNote: `Need at least 55 closed candles for reliable indicator warm-up (received ${candles.length}).`,
      trendDirection: 'Neutral',
      marketRegime: 'Insufficient Data',
      momentumState: 'Warming up',
      volatilityState: 'Warming up',
      entryRef: null,
      slRef: null,
      tpRef: null,
      riskRewardRatio: null,
      invalidationLevel: null,
      supportLevels: [],
      resistanceLevels: [],
      supportingIndicators: [],
      mlFeatures: {
        zScore20: 0,
        atrPct: 0,
        rsi14: 50,
        adx14: 0,
        emaStackScore: 0,
        backtestSampleWinRate: null,
      },
      llmExplanation: null,
      llmProviderStatus: 'UNAVAILABLE',
      analysisTimestamp: now,
      blockedReason: `Insufficient closed candle history (${candles.length}/55).`,
    };
  }

  const closes = candles.map((c) => c.close);
  const i = candles.length - 1;
  const price = closes[i];

  const ema8 = calcEMAValues(closes, 8)[i] ?? price;
  const ema21 = calcEMAValues(closes, 21)[i] ?? price;
  const ema50 = calcEMAValues(closes, 50)[i] ?? price;
  const sma20 = calcSMAValues(closes, 20)[i] ?? price;
  const std20 = calcStdDevValues(closes, 20)[i] ?? 0;
  const zScore20 = std20 > 0 ? (price - sma20) / std20 : 0;

  const rsiArr = calcRSIValues(closes, 14);
  const rsi14 = rsiArr[i] ?? 50;
  const atrArr = calcATRValues(candles, 14);
  const atr14 = atrArr[i] ?? price * 0.005;
  const prevAtr = atrArr[Math.max(0, i - 10)] ?? atr14;
  const atrPct = price > 0 ? (atr14 / price) * 100 : 0;

  const { adx, plusDI, minusDI } = calcADX(candles, 14);
  const adx14 = adx[i] ?? 18;
  const pdi = plusDI[i] ?? 20;
  const mdi = minusDI[i] ?? 20;

  const macd = calcMACD(candles, 12, 26, 9);
  const macdHist = macd.histogram.length > 0 ? macd.histogram[macd.histogram.length - 1].value : 0;
  const prevHist = macd.histogram.length > 1 ? macd.histogram[macd.histogram.length - 2].value : 0;

  // Market Regime Detection
  let marketRegime: AiAnalysisResult['marketRegime'] = 'Ranging';
  if (atr14 > prevAtr * 1.35) marketRegime = 'High-Volatility Expansion';
  else if (atr14 < prevAtr * 0.72 && adx14 < 18) marketRegime = 'Compression';
  else if (adx14 >= 22 && ema21 > ema50 && price > ema21) marketRegime = 'Trending Bullish';
  else if (adx14 >= 22 && ema21 < ema50 && price < ema21) marketRegime = 'Trending Bearish';

  const tfScore = analyzeSingleTimeframe(candles, timeframe, dataStatus);
  const mtfAvg =
    mtfRows && mtfRows.length > 0
      ? mtfRows.reduce((s, r) => s + r.score, 0) / mtfRows.length
      : tfScore.score;

  // Hybrid linear feature score (-100 to +100)
  let rawComposite = tfScore.score * 0.6 + mtfAvg * 0.4;
  if (macdHist > 0 && macdHist > prevHist) rawComposite += 8;
  if (macdHist < 0 && macdHist < prevHist) rawComposite -= 8;
  if (zScore20 > 2.2) rawComposite -= 10; // Stretched mean-reversion risk
  if (zScore20 < -2.2) rawComposite += 10;

  const backtestWinRate = runHistoricalCalibration(candles);
  const supportingIndicators: AiAnalysisResult['supportingIndicators'] = [
    {
      name: 'EMA Stack (8/21/50)',
      value: `${ema8.toFixed(symbol.digits)} / ${ema21.toFixed(symbol.digits)} / ${ema50.toFixed(symbol.digits)}`,
      bias: ema8 > ema21 && ema21 > ema50 ? 'Bullish' : ema8 < ema21 && ema21 < ema50 ? 'Bearish' : 'Neutral',
    },
    {
      name: 'RSI (14)',
      value: rsi14.toFixed(1),
      bias: rsi14 > 55 && rsi14 < 75 ? 'Bullish' : rsi14 < 45 && rsi14 > 25 ? 'Bearish' : 'Neutral',
    },
    {
      name: 'ADX (14)',
      value: `${adx14.toFixed(1)} (+DI ${pdi.toFixed(0)} / -DI ${mdi.toFixed(0)})`,
      bias: adx14 >= 20 ? (pdi > mdi ? 'Bullish' : 'Bearish') : 'Neutral',
    },
    {
      name: 'MACD Histogram',
      value: macdHist.toFixed(symbol.digits + 1),
      bias: macdHist > 0 ? 'Bullish' : macdHist < 0 ? 'Bearish' : 'Neutral',
    },
    {
      name: 'Z-Score (20)',
      value: `${zScore20 >= 0 ? '+' : ''}${zScore20.toFixed(2)}σ`,
      bias: zScore20 > 0.4 && zScore20 < 2.0 ? 'Bullish' : zScore20 < -0.4 && zScore20 > -2.0 ? 'Bearish' : 'Neutral',
    },
    {
      name: 'ATR (14)',
      value: `${atr14.toFixed(symbol.digits)} (${atrPct.toFixed(2)}%)`,
      bias: 'Neutral',
    },
  ];

  const { support, resistance } = detectSupportResistanceLevels(candles, 3);

  let signal: AiAnalysisResult['signal'] = 'WAIT';
  if (rawComposite >= 24 && adx14 >= 16) signal = 'BUY';
  else if (rawComposite <= -24 && adx14 >= 16) signal = 'SELL';

  const absScore = Math.abs(rawComposite);
  const signalStrength: AiAnalysisResult['signalStrength'] =
    signal === 'WAIT' ? 'None' : absScore >= 60 ? 'Strong' : absScore >= 38 ? 'Moderate' : 'Weak';

  // Calibrate confidence conservatively using historical sample win-rate when available
  let calibratedConf = Math.min(88, Math.max(25, Math.round(35 + absScore * 0.52)));
  if (backtestWinRate !== null) {
    calibratedConf = Math.round(calibratedConf * 0.55 + backtestWinRate * 0.45);
  }
  if (signal === 'WAIT') calibratedConf = Math.min(48, calibratedConf);

  const slDist = atr14 * 1.5;
  const tpDist = atr14 * 3.0;
  const roundPrice = (v: number) => Number(v.toFixed(symbol.digits));

  const entryRef = signal !== 'WAIT' ? roundPrice(price) : null;
  const slRef =
    signal === 'BUY'
      ? roundPrice(price - slDist)
      : signal === 'SELL'
        ? roundPrice(price + slDist)
        : null;
  const tpRef =
    signal === 'BUY'
      ? roundPrice(price + tpDist)
      : signal === 'SELL'
        ? roundPrice(price - tpDist)
        : null;
  const invalidationLevel =
    signal === 'BUY'
      ? roundPrice(price - atr14 * 1.8)
      : signal === 'SELL'
        ? roundPrice(price + atr14 * 1.8)
        : null;

  return {
    symbol: symbol.id,
    timeframe,
    provider,
    dataStatus,
    signal,
    signalStrength,
    confidenceScore: calibratedConf,
    historicalCalibrationNote:
      backtestWinRate !== null
        ? `Calibrated against ${candles.length} closed bars (1:1.5R setup empirical hit rate: ${backtestWinRate}%). Not a guarantee of future returns.`
        : 'Calibrated on statistical regime & multi-indicator confluence. Not a guarantee of future returns.',
    trendDirection: tfScore.trend,
    marketRegime,
    momentumState:
      rsi14 >= 70
        ? 'Overbought Momentum'
        : rsi14 <= 30
          ? 'Oversold Momentum'
          : macdHist > 0
            ? 'Positive Momentum'
            : 'Negative Momentum',
    volatilityState:
      atr14 > prevAtr * 1.25
        ? `Expanding (${atrPct.toFixed(2)}% ATR)`
        : atr14 < prevAtr * 0.8
          ? `Contracting (${atrPct.toFixed(2)}% ATR)`
          : `Normal (${atrPct.toFixed(2)}% ATR)`,
    entryRef,
    slRef,
    tpRef,
    riskRewardRatio: signal !== 'WAIT' ? 2.0 : null,
    invalidationLevel,
    supportLevels: support.map(roundPrice),
    resistanceLevels: resistance.map(roundPrice),
    supportingIndicators,
    mlFeatures: {
      zScore20: Number(zScore20.toFixed(2)),
      atrPct: Number(atrPct.toFixed(3)),
      rsi14: Number(rsi14.toFixed(1)),
      adx14: Number(adx14.toFixed(1)),
      emaStackScore: tfScore.score,
      backtestSampleWinRate: backtestWinRate,
    },
    llmExplanation: null,
    llmProviderStatus: 'UNAVAILABLE',
    analysisTimestamp: now,
  };
}

export function evaluateScannerSignals(
  symbol: SymbolSpec,
  candlesInput: CandleBar[],
  provider: ProviderId | null,
  dataStatus: DataStatus,
  changePercent24h: number | null
): ScannerMatch {
  const candles = getClosedCandles(candlesInput);
  if (candles.length < 35 || dataStatus === 'NOT_CONFIGURED' || dataStatus === 'DISCONNECTED') {
    return {
      symbol: symbol.id,
      category: symbol.category,
      provider,
      dataStatus,
      price: candles.length > 0 ? candles[candles.length - 1].close : null,
      changePercent24h,
      rsi14: null,
      adx14: null,
      atrPct: null,
      volumeRatio: null,
      trend: 'Neutral',
      signals: [],
      updatedAt: Date.now(),
    };
  }

  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);
  const i = candles.length - 1;

  const ema8 = calcEMAValues(closes, 8);
  const ema21 = calcEMAValues(closes, 21);
  const ema50 = calcEMAValues(closes, 50);
  const rsiArr = calcRSIValues(closes, 14);
  const atrArr = calcATRValues(candles, 14);
  const { adx } = calcADX(candles, 14);
  const macd = calcMACD(candles, 12, 26, 9);
  const volSma = calcSMAValues(volumes, 20);

  const tf = analyzeSingleTimeframe(candles, 'H1', dataStatus);
  const signals: string[] = [];

  if (tf.trend === 'Bullish' || tf.trend === 'Strong Bullish') signals.push('Bullish trend');
  if (tf.trend === 'Bearish' || tf.trend === 'Strong Bearish') signals.push('Bearish trend');

  const e8Now = ema8[i];
  const e21Now = ema21[i];
  const e8Prev = ema8[i - 1];
  const e21Prev = ema21[i - 1];
  if (
    e8Now !== null &&
    e21Now !== null &&
    e8Prev !== null &&
    e21Prev !== null &&
    ((e8Prev <= e21Prev && e8Now > e21Now) || (e8Prev >= e21Prev && e8Now < e21Now))
  ) {
    signals.push('EMA crossover');
  }
  if (tf.emaSlope !== 'Flat') signals.push('EMA slope');

  const rsi = rsiArr[i];
  if (rsi !== null && rsi >= 70) signals.push('RSI overbought');
  if (rsi !== null && rsi <= 30) signals.push('RSI oversold');

  const histLen = macd.histogram.length;
  if (histLen >= 2) {
    const hNow = macd.histogram[histLen - 1].value;
    const hPrev = macd.histogram[histLen - 2].value;
    if ((hPrev <= 0 && hNow > 0) || (hPrev >= 0 && hNow < 0)) {
      signals.push('MACD crossover');
    }
  }

  const atr = atrArr[i];
  const prevAtr = atrArr[Math.max(0, i - 10)];
  const atrPct = atr !== null && closes[i] > 0 ? (atr / closes[i]) * 100 : null;
  if (atr !== null && prevAtr !== null && atr > prevAtr * 1.25) signals.push('ATR expansion');
  if (atrPct !== null && atrPct > 0.85) signals.push('High volatility');

  // 20-bar Breakout check
  let hi20 = -Infinity;
  let lo20 = Infinity;
  for (let k = Math.max(0, i - 20); k < i; k++) {
    if (candles[k].high > hi20) hi20 = candles[k].high;
    if (candles[k].low < lo20) lo20 = candles[k].low;
  }
  if (closes[i] > hi20 || closes[i] < lo20) signals.push('Breakout');

  // Reversal candle check (RSI extreme + opposing close)
  if (rsi !== null && ((rsi > 68 && closes[i] < candles[i].open) || (rsi < 32 && closes[i] > candles[i].open))) {
    signals.push('Reversal');
  }

  const avgVol = volSma[i];
  const volumeRatio = avgVol && avgVol > 0 ? volumes[i] / avgVol : null;
  if (volumeRatio !== null && volumeRatio >= 1.8) signals.push('Volume spike');

  // Also check EMA50 alignment
  if (ema50[i] !== null && closes[i] > (ema50[i] as number) && !signals.includes('Bullish trend')) {
    // keep crisp signal list
  }

  return {
    symbol: symbol.id,
    category: symbol.category,
    provider,
    dataStatus,
    price: closes[i],
    changePercent24h,
    rsi14: rsi !== null ? Number(rsi.toFixed(1)) : null,
    adx14: adx[i] !== null ? Number((adx[i] as number).toFixed(1)) : null,
    atrPct: atrPct !== null ? Number(atrPct.toFixed(2)) : null,
    volumeRatio: volumeRatio !== null ? Number(volumeRatio.toFixed(2)) : null,
    trend: tf.trend,
    signals,
    updatedAt: Date.now(),
  };
}
