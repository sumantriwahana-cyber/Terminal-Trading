import type { CandleBar } from '../types/trading.ts';

export interface LinePoint {
  time: number;
  value: number;
}

export function transformHeikinAshi(candles: CandleBar[]): CandleBar[] {
  if (candles.length === 0) return [];
  const result: CandleBar[] = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const haClose = (c.open + c.high + c.low + c.close) / 4;
    const prev = i > 0 ? result[i - 1] : null;
    const haOpen = prev ? (prev.open + prev.close) / 2 : (c.open + c.close) / 2;
    const haHigh = Math.max(c.high, haOpen, haClose);
    const haLow = Math.min(c.low, haOpen, haClose);
    result.push({
      time: c.time,
      open: haOpen,
      high: haHigh,
      low: haLow,
      close: haClose,
      volume: c.volume,
      closed: c.closed,
    });
  }
  return result;
}

export function calcSMAValues(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function calcEMAValues(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function calcWMAValues(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < values.length; i++) {
    let weighted = 0;
    for (let j = 0; j < period; j++) {
      weighted += values[i - period + 1 + j] * (j + 1);
    }
    out[i] = weighted / denom;
  }
  return out;
}

export function calcHMAValues(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period < 2 || values.length < period) return out;
  const halfPeriod = Math.max(1, Math.floor(period / 2));
  const sqrtPeriod = Math.max(1, Math.floor(Math.sqrt(period)));
  const wmaHalf = calcWMAValues(values, halfPeriod);
  const wmaFull = calcWMAValues(values, period);
  const diff: number[] = [];
  const diffIdx: number[] = [];
  for (let i = 0; i < values.length; i++) {
    if (wmaHalf[i] !== null && wmaFull[i] !== null) {
      diff.push(2 * (wmaHalf[i] as number) - (wmaFull[i] as number));
      diffIdx.push(i);
    }
  }
  const hmaRaw = calcWMAValues(diff, sqrtPeriod);
  for (let j = 0; j < hmaRaw.length; j++) {
    if (hmaRaw[j] !== null) {
      out[diffIdx[j]] = hmaRaw[j];
    }
  }
  return out;
}

export function calcVWAP(candles: CandleBar[]): LinePoint[] {
  let cumPV = 0;
  let cumV = 0;
  let lastDay = -1;
  const pts: LinePoint[] = [];
  for (const c of candles) {
    const day = Math.floor(c.time / 86400);
    if (day !== lastDay) {
      cumPV = 0;
      cumV = 0;
      lastDay = day;
    }
    const typical = (c.high + c.low + c.close) / 3;
    const vol = c.volume > 0 ? c.volume : 1;
    cumPV += typical * vol;
    cumV += vol;
    pts.push({ time: c.time, value: cumPV / cumV });
  }
  return pts;
}

export function calcStdDevValues(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 1 || values.length < period) return out;
  const sma = calcSMAValues(values, period);
  for (let i = period - 1; i < values.length; i++) {
    const mean = sma[i] as number;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = values[j] - mean;
      sq += d * d;
    }
    out[i] = Math.sqrt(sq / period);
  }
  return out;
}

export function calcBollingerBands(
  candles: CandleBar[],
  period = 20,
  mult = 2
): { upper: LinePoint[]; middle: LinePoint[]; lower: LinePoint[] } {
  const closes = candles.map((c) => c.close);
  const sma = calcSMAValues(closes, period);
  const std = calcStdDevValues(closes, period);
  const upper: LinePoint[] = [];
  const middle: LinePoint[] = [];
  const lower: LinePoint[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (sma[i] !== null && std[i] !== null) {
      const m = sma[i] as number;
      const s = (std[i] as number) * mult;
      middle.push({ time: candles[i].time, value: m });
      upper.push({ time: candles[i].time, value: m + s });
      lower.push({ time: candles[i].time, value: m - s });
    }
  }
  return { upper, middle, lower };
}

export function calcATRValues(candles: CandleBar[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length < period + 1) return out;
  const tr: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const prevClose = candles[i - 1].close;
    const h = candles[i].high;
    const l = candles[i].low;
    tr.push(Math.max(h - l, Math.abs(h - prevClose), Math.abs(l - prevClose)));
  }
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i];
  let atr = sum / period;
  out[period] = atr;
  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    out[i] = atr;
  }
  return out;
}

export function calcKeltnerChannels(
  candles: CandleBar[],
  emaPeriod = 20,
  atrPeriod = 10,
  mult = 2
): { upper: LinePoint[]; middle: LinePoint[]; lower: LinePoint[] } {
  const closes = candles.map((c) => c.close);
  const ema = calcEMAValues(closes, emaPeriod);
  const atr = calcATRValues(candles, atrPeriod);
  const upper: LinePoint[] = [];
  const middle: LinePoint[] = [];
  const lower: LinePoint[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (ema[i] !== null && atr[i] !== null) {
      const m = ema[i] as number;
      const band = (atr[i] as number) * mult;
      middle.push({ time: candles[i].time, value: m });
      upper.push({ time: candles[i].time, value: m + band });
      lower.push({ time: candles[i].time, value: m - band });
    }
  }
  return { upper, middle, lower };
}

export function calcSupertrend(
  candles: CandleBar[],
  atrPeriod = 10,
  mult = 3
): { line: LinePoint[]; trend: Array<1 | -1 | null> } {
  const atr = calcATRValues(candles, atrPeriod);
  const line: LinePoint[] = [];
  const trend: Array<1 | -1 | null> = new Array(candles.length).fill(null);
  if (candles.length < atrPeriod + 2) return { line, trend };

  let prevFinalUpper = 0;
  let prevFinalLower = 0;
  let prevTrend: 1 | -1 = 1;

  for (let i = 0; i < candles.length; i++) {
    const a = atr[i];
    if (a === null) continue;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + mult * a;
    const basicLower = hl2 - mult * a;

    const prevClose = i > 0 ? candles[i - 1].close : candles[i].close;
    const finalUpper =
      prevFinalUpper === 0 || basicUpper < prevFinalUpper || prevClose > prevFinalUpper
        ? basicUpper
        : prevFinalUpper;
    const finalLower =
      prevFinalLower === 0 || basicLower > prevFinalLower || prevClose < prevFinalLower
        ? basicLower
        : prevFinalLower;

    let currTrend: 1 | -1 = prevTrend;
    if (prevTrend === 1 && candles[i].close < finalLower) currTrend = -1;
    else if (prevTrend === -1 && candles[i].close > finalUpper) currTrend = 1;

    const stVal = currTrend === 1 ? finalLower : finalUpper;
    line.push({ time: candles[i].time, value: stVal });
    trend[i] = currTrend;

    prevFinalUpper = finalUpper;
    prevFinalLower = finalLower;
    prevTrend = currTrend;
  }

  return { line, trend };
}

export function calcParabolicSAR(
  candles: CandleBar[],
  step = 0.02,
  maxAf = 0.2
): LinePoint[] {
  if (candles.length < 3) return [];
  const pts: LinePoint[] = [];
  let isLong = candles[1].close >= candles[0].close;
  let af = step;
  let ep = isLong ? candles[0].high : candles[0].low;
  let sar = isLong ? candles[0].low : candles[0].high;

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    sar = sar + af * (ep - sar);
    if (isLong) {
      if (i >= 2) sar = Math.min(sar, candles[i - 1].low, candles[i - 2].low);
      if (c.low < sar) {
        isLong = false;
        sar = ep;
        ep = c.low;
        af = step;
      } else {
        if (c.high > ep) {
          ep = c.high;
          af = Math.min(maxAf, af + step);
        }
      }
    } else {
      if (i >= 2) sar = Math.max(sar, candles[i - 1].high, candles[i - 2].high);
      if (c.high > sar) {
        isLong = true;
        sar = ep;
        ep = c.high;
        af = step;
      } else {
        if (c.low < ep) {
          ep = c.low;
          af = Math.min(maxAf, af + step);
        }
      }
    }
    pts.push({ time: c.time, value: sar });
  }
  return pts;
}

export function calcIchimoku(
  candles: CandleBar[],
  tenkanPeriod = 9,
  kijunPeriod = 26,
  senkouBPeriod = 52
): {
  tenkan: LinePoint[];
  kijun: LinePoint[];
  senkouA: LinePoint[];
  senkouB: LinePoint[];
} {
  const mid = (start: number, len: number) => {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = start - len + 1; j <= start; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    return (hi + lo) / 2;
  };
  const tenkan: LinePoint[] = [];
  const kijun: LinePoint[] = [];
  const senkouA: LinePoint[] = [];
  const senkouB: LinePoint[] = [];

  for (let i = 0; i < candles.length; i++) {
    const tVal = i >= tenkanPeriod - 1 ? mid(i, tenkanPeriod) : null;
    const kVal = i >= kijunPeriod - 1 ? mid(i, kijunPeriod) : null;
    const bVal = i >= senkouBPeriod - 1 ? mid(i, senkouBPeriod) : null;
    if (tVal !== null) tenkan.push({ time: candles[i].time, value: tVal });
    if (kVal !== null) kijun.push({ time: candles[i].time, value: kVal });
    if (tVal !== null && kVal !== null) {
      senkouA.push({ time: candles[i].time, value: (tVal + kVal) / 2 });
    }
    if (bVal !== null) senkouB.push({ time: candles[i].time, value: bVal });
  }

  return { tenkan, kijun, senkouA, senkouB };
}

export function calcRSIValues(values: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length <= period) return out;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;

  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function calcMACD(
  candles: CandleBar[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9
): { macd: LinePoint[]; signal: LinePoint[]; histogram: Array<{ time: number; value: number; color: string }> } {
  const closes = candles.map((c) => c.close);
  const fast = calcEMAValues(closes, fastPeriod);
  const slow = calcEMAValues(closes, slowPeriod);
  const macdRaw: number[] = [];
  const macdIdx: number[] = [];

  for (let i = 0; i < candles.length; i++) {
    if (fast[i] !== null && slow[i] !== null) {
      macdRaw.push((fast[i] as number) - (slow[i] as number));
      macdIdx.push(i);
    }
  }

  const sigRaw = calcEMAValues(macdRaw, signalPeriod);
  const macd: LinePoint[] = [];
  const signal: LinePoint[] = [];
  const histogram: Array<{ time: number; value: number; color: string }> = [];

  for (let j = 0; j < macdRaw.length; j++) {
    const idx = macdIdx[j];
    const t = candles[idx].time;
    const m = macdRaw[j];
    macd.push({ time: t, value: m });
    if (sigRaw[j] !== null) {
      const s = sigRaw[j] as number;
      const h = m - s;
      signal.push({ time: t, value: s });
      histogram.push({
        time: t,
        value: h,
        color: h >= 0 ? 'rgba(16, 185, 129, 0.65)' : 'rgba(239, 68, 68, 0.65)',
      });
    }
  }
  return { macd, signal, histogram };
}

export function calcStochastic(
  candles: CandleBar[],
  kPeriod = 14,
  dPeriod = 3
): { k: LinePoint[]; d: LinePoint[] } {
  const kRaw: number[] = [];
  const kIdx: number[] = [];
  for (let i = kPeriod - 1; i < candles.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    const denom = hi - lo;
    const val = denom === 0 ? 50 : ((candles[i].close - lo) / denom) * 100;
    kRaw.push(val);
    kIdx.push(i);
  }
  const dRaw = calcSMAValues(kRaw, dPeriod);
  const k: LinePoint[] = [];
  const d: LinePoint[] = [];
  for (let j = 0; j < kRaw.length; j++) {
    const t = candles[kIdx[j]].time;
    k.push({ time: t, value: kRaw[j] });
    if (dRaw[j] !== null) d.push({ time: t, value: dRaw[j] as number });
  }
  return { k, d };
}

export function calcCCI(candles: CandleBar[], period = 20): LinePoint[] {
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  const sma = calcSMAValues(tp, period);
  const pts: LinePoint[] = [];
  for (let i = period - 1; i < candles.length; i++) {
    const m = sma[i] as number;
    let md = 0;
    for (let j = i - period + 1; j <= i; j++) md += Math.abs(tp[j] - m);
    md /= period;
    const cci = md === 0 ? 0 : (tp[i] - m) / (0.015 * md);
    pts.push({ time: candles[i].time, value: cci });
  }
  return pts;
}

export function calcWilliamsR(candles: CandleBar[], period = 14): LinePoint[] {
  const pts: LinePoint[] = [];
  for (let i = period - 1; i < candles.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    const denom = hi - lo;
    const wr = denom === 0 ? -50 : ((hi - candles[i].close) / denom) * -100;
    pts.push({ time: candles[i].time, value: wr });
  }
  return pts;
}

export function calcROC(candles: CandleBar[], period = 12): LinePoint[] {
  const pts: LinePoint[] = [];
  for (let i = period; i < candles.length; i++) {
    const prev = candles[i - period].close;
    const val = prev === 0 ? 0 : ((candles[i].close - prev) / prev) * 100;
    pts.push({ time: candles[i].time, value: val });
  }
  return pts;
}

export function calcOBV(candles: CandleBar[]): LinePoint[] {
  const pts: LinePoint[] = [];
  let obv = 0;
  for (let i = 0; i < candles.length; i++) {
    if (i > 0) {
      if (candles[i].close > candles[i - 1].close) obv += candles[i].volume;
      else if (candles[i].close < candles[i - 1].close) obv -= candles[i].volume;
    }
    pts.push({ time: candles[i].time, value: obv });
  }
  return pts;
}

export function calcMFI(candles: CandleBar[], period = 14): LinePoint[] {
  const pts: LinePoint[] = [];
  if (candles.length <= period) return pts;
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  const pos: number[] = new Array(candles.length).fill(0);
  const neg: number[] = new Array(candles.length).fill(0);
  for (let i = 1; i < candles.length; i++) {
    const mf = tp[i] * candles[i].volume;
    if (tp[i] > tp[i - 1]) pos[i] = mf;
    else if (tp[i] < tp[i - 1]) neg[i] = mf;
  }
  for (let i = period; i < candles.length; i++) {
    let pSum = 0;
    let nSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      pSum += pos[j];
      nSum += neg[j];
    }
    const val = nSum === 0 ? 100 : 100 - 100 / (1 + pSum / nSum);
    pts.push({ time: candles[i].time, value: val });
  }
  return pts;
}

export function calcADX(candles: CandleBar[], period = 14): { adx: Array<number | null>; plusDI: Array<number | null>; minusDI: Array<number | null> } {
  const n = candles.length;
  const adx: Array<number | null> = new Array(n).fill(null);
  const plusDI: Array<number | null> = new Array(n).fill(null);
  const minusDI: Array<number | null> = new Array(n).fill(null);
  if (n < period * 2 + 1) return { adx, plusDI, minusDI };

  const tr: number[] = new Array(n).fill(0);
  const pdm: number[] = new Array(n).fill(0);
  const mdm: number[] = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const hDiff = candles[i].high - candles[i - 1].high;
    const lDiff = candles[i - 1].low - candles[i].low;
    pdm[i] = hDiff > lDiff && hDiff > 0 ? hDiff : 0;
    mdm[i] = lDiff > hDiff && lDiff > 0 ? lDiff : 0;
    tr[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
  }

  let smTr = 0;
  let smPdm = 0;
  let smMdm = 0;
  for (let i = 1; i <= period; i++) {
    smTr += tr[i];
    smPdm += pdm[i];
    smMdm += mdm[i];
  }

  const dxList: Array<{ idx: number; dx: number }> = [];
  for (let i = period; i < n; i++) {
    if (i > period) {
      smTr = smTr - smTr / period + tr[i];
      smPdm = smPdm - smPdm / period + pdm[i];
      smMdm = smMdm - smMdm / period + mdm[i];
    }
    const pdi = smTr === 0 ? 0 : (100 * smPdm) / smTr;
    const mdi = smTr === 0 ? 0 : (100 * smMdm) / smTr;
    plusDI[i] = pdi;
    minusDI[i] = mdi;
    const denom = pdi + mdi;
    dxList.push({ idx: i, dx: denom === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / denom });
  }

  if (dxList.length >= period) {
    let adxVal = 0;
    for (let j = 0; j < period; j++) adxVal += dxList[j].dx;
    adxVal /= period;
    adx[dxList[period - 1].idx] = adxVal;
    for (let j = period; j < dxList.length; j++) {
      adxVal = (adxVal * (period - 1) + dxList[j].dx) / period;
      adx[dxList[j].idx] = adxVal;
    }
  }
  return { adx, plusDI, minusDI };
}

export function mapSeriesToLinePoints(
  candles: CandleBar[],
  values: Array<number | null>
): LinePoint[] {
  const pts: LinePoint[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (values[i] !== null && Number.isFinite(values[i])) {
      pts.push({ time: candles[i].time, value: values[i] as number });
    }
  }
  return pts;
}
