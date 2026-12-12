import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CandleBar, Timeframe } from '../src/types/trading.ts';
import { calcATRValues, calcEMAValues, calcMACD, calcRSIValues, calcSupertrend } from '../src/lib/indicators.ts';
import { fetchCandlesForSymbol, resolveSymbolSpec } from './marketEngine.ts';

const execFileAsync = promisify(execFile);

export type BacktestStrategy =
  | 'EMA_CROSS_RSI'
  | 'SUPERTREND_ATR'
  | 'MACD_TREND'
  | 'AI_HYBRID_SIGNAL';

export interface BacktestTrade {
  entryTime: number;
  exitTime: number;
  side: 'BUY' | 'SELL';
  entryPrice: number;
  exitPrice: number;
  pnlUsd: number;
  returnPct: number;
  reason: 'TP' | 'SL' | 'SIGNAL_EXIT';
}

export interface BacktestResult {
  symbol: string;
  timeframe: Timeframe;
  strategy: BacktestStrategy;
  provider: string | null;
  engineUsed: 'python-pandas' | 'node-quant';
  initialCapital: number;
  finalEquity: number;
  totalReturnPct: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  expectancyUsd: number;
  equityCurve: Array<{ time: number; equity: number }>;
  trades: BacktestTrade[];
  barsEvaluated: number;
}

function runNodeBacktest(
  symbol: string,
  timeframe: Timeframe,
  strategy: BacktestStrategy,
  provider: string | null,
  candles: CandleBar[],
  initialCapital: number,
  riskPerTradePct: number
): BacktestResult {
  const closes = candles.map((c) => c.close);
  const ema8 = calcEMAValues(closes, 8);
  const ema21 = calcEMAValues(closes, 21);
  const ema50 = calcEMAValues(closes, 50);
  const rsi = calcRSIValues(closes, 14);
  const atr = calcATRValues(candles, 14);
  const st = calcSupertrend(candles, 10, 3);
  const macd = calcMACD(candles, 12, 26, 9);

  const macdHistByTime = new Map<number, number>();
  for (const h of macd.histogram) macdHistByTime.set(h.time, h.value);

  let equity = initialCapital;
  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;
  const equityCurve: Array<{ time: number; equity: number }> = [];
  const trades: BacktestTrade[] = [];

  let openTrade: {
    side: 'BUY' | 'SELL';
    entryPrice: number;
    entryTime: number;
    sl: number;
    tp: number;
    units: number;
  } | null = null;

  for (let i = 52; i < candles.length; i++) {
    const bar = candles[i];
    const a = atr[i] ?? bar.close * 0.005;

    if (openTrade) {
      let exitPrice: number | null = null;
      let reason: BacktestTrade['reason'] | null = null;

      if (openTrade.side === 'BUY') {
        if (bar.low <= openTrade.sl) {
          exitPrice = openTrade.sl;
          reason = 'SL';
        } else if (bar.high >= openTrade.tp) {
          exitPrice = openTrade.tp;
          reason = 'TP';
        }
      } else {
        if (bar.high >= openTrade.sl) {
          exitPrice = openTrade.sl;
          reason = 'SL';
        } else if (bar.low <= openTrade.tp) {
          exitPrice = openTrade.tp;
          reason = 'TP';
        }
      }

      if (exitPrice !== null && reason !== null) {
        const diff =
          openTrade.side === 'BUY'
            ? exitPrice - openTrade.entryPrice
            : openTrade.entryPrice - exitPrice;
        const pnlUsd = diff * openTrade.units;
        equity += pnlUsd;
        trades.push({
          entryTime: openTrade.entryTime,
          exitTime: bar.time,
          side: openTrade.side,
          entryPrice: Number(openTrade.entryPrice.toFixed(5)),
          exitPrice: Number(exitPrice.toFixed(5)),
          pnlUsd: Number(pnlUsd.toFixed(2)),
          returnPct: Number(((pnlUsd / initialCapital) * 100).toFixed(2)),
          reason,
        });
        openTrade = null;
      }
    }

    if (!openTrade) {
      let signal: 'BUY' | 'SELL' | null = null;
      const e8 = ema8[i];
      const e21 = ema21[i];
      const e50 = ema50[i];
      const r = rsi[i];

      if (strategy === 'EMA_CROSS_RSI' && e8 !== null && e21 !== null && r !== null) {
        const prevE8 = ema8[i - 1];
        const prevE21 = ema21[i - 1];
        if (prevE8 !== null && prevE21 !== null) {
          if (prevE8 <= prevE21 && e8 > e21 && r > 50 && r < 72) signal = 'BUY';
          if (prevE8 >= prevE21 && e8 < e21 && r < 50 && r > 28) signal = 'SELL';
        }
      } else if (strategy === 'SUPERTREND_ATR') {
        const tNow = st.trend[i];
        const tPrev = st.trend[i - 1];
        if (tPrev === -1 && tNow === 1) signal = 'BUY';
        if (tPrev === 1 && tNow === -1) signal = 'SELL';
      } else if (strategy === 'MACD_TREND' && e50 !== null) {
        const hNow = macdHistByTime.get(bar.time);
        const hPrev = macdHistByTime.get(candles[i - 1].time);
        if (hNow !== undefined && hPrev !== undefined) {
          if (hPrev <= 0 && hNow > 0 && bar.close > e50) signal = 'BUY';
          if (hPrev >= 0 && hNow < 0 && bar.close < e50) signal = 'SELL';
        }
      } else if (strategy === 'AI_HYBRID_SIGNAL' && e8 !== null && e21 !== null && e50 !== null && r !== null) {
        if (bar.close > e8 && e8 > e21 && e21 > e50 && r > 53 && r < 70) signal = 'BUY';
        else if (bar.close < e8 && e8 < e21 && e21 < e50 && r < 47 && r > 30) signal = 'SELL';
      }

      if (signal) {
        const slDist = Math.max(a * 1.5, bar.close * 0.001);
        const tpDist = slDist * 2.0;
        const riskUsd = Math.max(10, equity * (riskPerTradePct / 100));
        const units = riskUsd / slDist;
        openTrade = {
          side: signal,
          entryPrice: bar.close,
          entryTime: bar.time,
          sl: signal === 'BUY' ? bar.close - slDist : bar.close + slDist,
          tp: signal === 'BUY' ? bar.close + tpDist : bar.close - tpDist,
          units,
        };
      }
    }

    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;
    equityCurve.push({ time: bar.time, equity: Number(equity.toFixed(2)) });
  }

  const wins = trades.filter((t) => t.pnlUsd > 0);
  const losses = trades.filter((t) => t.pnlUsd <= 0);
  const grossProfit = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));
  const profitFactor = grossLoss === 0 ? (grossProfit > 0 ? 99 : 0) : grossProfit / grossLoss;
  const winRatePct = trades.length > 0 ? (wins.length / trades.length) * 100 : 0;

  const returns = trades.map((t) => t.returnPct);
  const avgRet = returns.length > 0 ? returns.reduce((s, x) => s + x, 0) / returns.length : 0;
  const stdRet =
    returns.length > 1
      ? Math.sqrt(returns.reduce((s, x) => s + (x - avgRet) ** 2, 0) / returns.length)
      : 0;
  const sharpeRatio = stdRet > 0 ? (avgRet / stdRet) * Math.sqrt(trades.length) : 0;
  const expectancyUsd =
    trades.length > 0 ? trades.reduce((s, t) => s + t.pnlUsd, 0) / trades.length : 0;

  return {
    symbol,
    timeframe,
    strategy,
    provider,
    engineUsed: 'node-quant',
    initialCapital,
    finalEquity: Number(equity.toFixed(2)),
    totalReturnPct: Number((((equity - initialCapital) / initialCapital) * 100).toFixed(2)),
    totalTrades: trades.length,
    winningTrades: wins.length,
    losingTrades: losses.length,
    winRatePct: Number(winRatePct.toFixed(1)),
    profitFactor: Number(profitFactor.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    expectancyUsd: Number(expectancyUsd.toFixed(2)),
    equityCurve,
    trades: trades.slice(-40).reverse(),
    barsEvaluated: candles.length,
  };
}

export async function runHistoricalBacktest(params: {
  symbol: string;
  timeframe: Timeframe;
  strategy: BacktestStrategy;
  initialCapital: number;
  riskPerTradePct: number;
}): Promise<BacktestResult> {
  const spec = resolveSymbolSpec(params.symbol);
  const feed = await fetchCandlesForSymbol(spec.id, params.timeframe, 300);
  if (feed.candles.length < 65) {
    throw new Error(
      feed.error || `Not enough historical bars for ${spec.id} (${feed.candles.length}/65).`
    );
  }

  // Attempt Python Pandas backtester first if python3 + pandas are available on host
  try {
    const scriptPath = path.resolve(process.cwd(), 'backend_python/app/backtester.py');
    const payload = JSON.stringify({
      symbol: spec.id,
      timeframe: params.timeframe,
      strategy: params.strategy,
      provider: feed.provider,
      initialCapital: params.initialCapital,
      riskPerTradePct: params.riskPerTradePct,
      candles: feed.candles,
    });
    const { stdout } = await execFileAsync(
      'python3',
      [scriptPath, '--cli'],
      { timeout: 6000, maxBuffer: 2 * 1024 * 1024, input: payload } as unknown as Parameters<typeof execFileAsync>[2]
    );
    const parsed = JSON.parse(String(stdout)) as BacktestResult;
    if (parsed && typeof parsed.winRatePct === 'number') {
      return { ...parsed, engineUsed: 'python-pandas' };
    }
  } catch {
    // Fallback gracefully to identical deterministic Node quantitative engine
  }

  return runNodeBacktest(
    spec.id,
    params.timeframe,
    params.strategy,
    feed.provider,
    feed.candles,
    params.initialCapital,
    params.riskPerTradePct
  );
}
