import type { CandleBar, DataQualityReport, Timeframe } from '../../src/types/trading.ts';
import { TIMEFRAME_SECONDS } from '../../src/data/symbols.ts';

export function normalizeAndValidateCandles(
  raw: CandleBar[],
  timeframe: Timeframe
): { candles: CandleBar[]; quality: DataQualityReport } {
  let duplicatesRemoved = 0;
  let invalidOhlcFixed = 0;
  let missingBarsDetected = 0;
  let outliersFlagged = 0;

  // Filter NaN / non-positive prices and deduplicate by UTC timestamp
  const byTime = new Map<number, CandleBar>();
  for (const bar of raw) {
    if (
      !Number.isFinite(bar.time) ||
      !Number.isFinite(bar.open) ||
      !Number.isFinite(bar.high) ||
      !Number.isFinite(bar.low) ||
      !Number.isFinite(bar.close) ||
      bar.open <= 0 ||
      bar.high <= 0 ||
      bar.low <= 0 ||
      bar.close <= 0
    ) {
      invalidOhlcFixed++;
      continue;
    }

    const t = Math.floor(bar.time);
    let { open, high, low, close, volume } = bar;
    const maxOC = Math.max(open, close);
    const minOC = Math.min(open, close);
    if (high < maxOC || low > minOC || high < low) {
      high = Math.max(high, maxOC);
      low = Math.min(low, minOC);
      invalidOhlcFixed++;
    }

    if (byTime.has(t)) {
      duplicatesRemoved++;
    }
    byTime.set(t, {
      time: t,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
      closed: bar.closed ?? true,
    });
  }

  const candles = Array.from(byTime.values()).sort((a, b) => a.time - b.time);

  // Detect missing gaps and statistical Z-score return outliers
  const expectedStep = TIMEFRAME_SECONDS[timeframe];
  const returns: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const dt = candles[i].time - candles[i - 1].time;
    if (dt > expectedStep * 1.5 && timeframe !== 'MN1' && timeframe !== 'W1') {
      missingBarsDetected += Math.max(0, Math.round(dt / expectedStep) - 1);
    }
    const ret = (candles[i].close - candles[i - 1].close) / candles[i - 1].close;
    returns.push(ret);
  }

  if (returns.length > 20) {
    const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
    const variance =
      returns.reduce((s, r) => s + (r - mean) * (r - mean), 0) / returns.length;
    const std = Math.sqrt(variance);
    if (std > 0) {
      for (const r of returns) {
        if (Math.abs((r - mean) / std) > 6.5) outliersFlagged++;
      }
    }
  }

  return {
    candles,
    quality: {
      duplicatesRemoved,
      invalidOhlcFixed,
      missingBarsDetected,
      outliersFlagged,
      verifiedAt: Date.now(),
    },
  };
}
