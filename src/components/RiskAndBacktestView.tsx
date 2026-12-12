import React, { useMemo, useState } from 'react';
import { Calculator, Play, TrendingUp } from 'lucide-react';
import { CORE_SYMBOLS, createDynamicCryptoSpec } from '../data/symbols.ts';
import type { MarketQuote, Timeframe } from '../types/trading.ts';

interface BacktestResponse {
  symbol: string;
  timeframe: Timeframe;
  strategy: string;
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
  trades: Array<{
    entryTime: number;
    exitTime: number;
    side: 'BUY' | 'SELL';
    entryPrice: number;
    exitPrice: number;
    pnlUsd: number;
    returnPct: number;
    reason: string;
  }>;
  barsEvaluated: number;
}

interface RiskAndBacktestViewProps {
  watchlist: string[];
  quotes: MarketQuote[];
  activeSymbol: string;
}

export const RiskAndBacktestView: React.FC<RiskAndBacktestViewProps> = ({
  watchlist,
  quotes,
  activeSymbol,
}) => {
  const [subTab, setSubTab] = useState<'RISK' | 'BACKTEST'>('RISK');

  // Risk Management Calculator state (Defaults: USD 10,000 | 1% | 1:2)
  const [calcSymbol, setCalcSymbol] = useState(activeSymbol || 'XAUUSD');
  const [accountCurrency, setAccountCurrency] = useState<'USD' | 'EUR' | 'GBP' | 'JPY' | 'IDR'>('USD');
  const [capital, setCapital] = useState('10000');
  const [riskPct, setRiskPct] = useState('1');
  const [rrRatio, setRrRatio] = useState('2');
  const [stopLossPips, setStopLossPips] = useState('250');

  const spec = useMemo(
    () => CORE_SYMBOLS.find((s) => s.id === calcSymbol) ?? createDynamicCryptoSpec(calcSymbol),
    [calcSymbol]
  );

  const [contractSize, setContractSize] = useState(String(spec.contractSize));
  const [pipSize, setPipSize] = useState(String(spec.pipSize));
  const [leverage, setLeverage] = useState(String(spec.defaultLeverage));

  const liveQuote = quotes.find((q) => q.symbol === calcSymbol);
  const entryRefPrice = liveQuote?.price ?? (calcSymbol === 'XAUUSD' ? 2650 : calcSymbol === 'EURUSD' ? 1.08 : 100);

  const calcResult = useMemo(() => {
    const cap = Math.max(0, Number(capital) || 0);
    const rPct = Math.max(0, Number(riskPct) || 0);
    const rr = Math.max(0.1, Number(rrRatio) || 2);
    const slPips = Math.max(0.1, Number(stopLossPips) || 1);
    const cSize = Math.max(0.0001, Number(contractSize) || spec.contractSize);
    const pSize = Math.max(0.000001, Number(pipSize) || spec.pipSize);
    const lev = Math.max(1, Number(leverage) || 100);

    const riskAmount = cap * (rPct / 100);
    const rewardAmount = riskAmount * rr;
    const pipValuePerStdLot = pSize * cSize;
    const lotSize = pipValuePerStdLot > 0 ? riskAmount / (slPips * pipValuePerStdLot) : 0;
    const units = lotSize * cSize;
    const notionalValue = units * entryRefPrice;
    const requiredMargin = notionalValue / lev;
    const slDistancePrice = slPips * pSize;
    const tpDistancePrice = slDistancePrice * rr;

    return {
      riskAmount,
      rewardAmount,
      pipValuePerStdLot,
      pointValuePerLot: (pSize / 10) * cSize,
      lotSize,
      units,
      requiredMargin,
      slDistancePrice,
      tpDistancePrice,
      buySlPrice: entryRefPrice - slDistancePrice,
      buyTpPrice: entryRefPrice + tpDistancePrice,
      consecutiveLoss5DrawdownPct: (1 - Math.pow(1 - rPct / 100, 5)) * 100,
      consecutiveLoss10DrawdownPct: (1 - Math.pow(1 - rPct / 100, 10)) * 100,
    };
  }, [capital, riskPct, rrRatio, stopLossPips, contractSize, pipSize, leverage, spec.contractSize, spec.pipSize, entryRefPrice]);

  // Backtesting Engine state
  const [btSymbol, setBtSymbol] = useState('BTCUSDT');
  const [btTimeframe, setBtTimeframe] = useState<Timeframe>('H1');
  const [btStrategy, setBtStrategy] = useState('EMA_CROSS_RSI');
  const [btCapital, setBtCapital] = useState('10000');
  const [btRisk, setBtRisk] = useState('1.0');
  const [btLoading, setBtLoading] = useState(false);
  const [btError, setBtError] = useState<string | null>(null);
  const [btResult, setBtResult] = useState<BacktestResponse | null>(null);

  const runBacktest = async () => {
    setBtLoading(true);
    setBtError(null);
    try {
      const res = await fetch('/api/backtest/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: btSymbol,
          timeframe: btTimeframe,
          strategy: btStrategy,
          initialCapital: Number(btCapital),
          riskPerTradePct: Number(btRisk),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Backtest failed');
      setBtResult(data);
    } catch (err) {
      setBtError(err instanceof Error ? err.message : 'Backtest failed');
    } finally {
      setBtLoading(false);
    }
  };

  // Equity curve SVG path helper
  const equitySvg = useMemo(() => {
    if (!btResult || btResult.equityCurve.length < 2) return null;
    const pts = btResult.equityCurve;
    const minEq = Math.min(...pts.map((p) => p.equity));
    const maxEq = Math.max(...pts.map((p) => p.equity));
    const span = Math.max(1, maxEq - minEq);
    const w = 680;
    const h = 150;
    const path = pts
      .map((p, idx) => {
        const x = (idx / (pts.length - 1)) * w;
        const y = h - ((p.equity - minEq) / span) * (h - 16) - 8;
        return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return { path, w, h, minEq, maxEq };
  }, [btResult]);

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="flex items-center justify-between px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17]">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900">
          <button
            onClick={() => setSubTab('RISK')}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md ${
              subTab === 'RISK'
                ? 'bg-white dark:bg-sky-500/20 text-slate-900 dark:text-sky-300'
                : 'text-slate-500'
            }`}
          >
            <Calculator className="w-3.5 h-3.5" />
            <span>Risk & Position Calculator</span>
          </button>
          <button
            onClick={() => setSubTab('BACKTEST')}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md ${
              subTab === 'BACKTEST'
                ? 'bg-white dark:bg-sky-500/20 text-slate-900 dark:text-sky-300'
                : 'text-slate-500'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Historical Backtester (Pandas / Quant)</span>
          </button>
        </div>
      </div>

      {subTab === 'RISK' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Inputs */}
          <div className="lg:col-span-5 p-4 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] space-y-3 text-xs">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Account & Contract Parameters
            </h2>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-slate-500">Instrument</span>
                <select
                  value={calcSymbol}
                  onChange={(e) => {
                    const sym = e.target.value;
                    setCalcSymbol(sym);
                    const nextSpec =
                      CORE_SYMBOLS.find((s) => s.id === sym) ?? createDynamicCryptoSpec(sym);
                    setContractSize(String(nextSpec.contractSize));
                    setPipSize(String(nextSpec.pipSize));
                    setLeverage(String(nextSpec.defaultLeverage));
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-slate-900 dark:text-white"
                >
                  {watchlist.map((sym) => (
                    <option key={sym} value={sym}>
                      {sym}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Account Currency</span>
                <select
                  value={accountCurrency}
                  onChange={(e) => setAccountCurrency(e.target.value as typeof accountCurrency)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-slate-900 dark:text-white"
                >
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="GBP">GBP</option>
                  <option value="JPY">JPY</option>
                  <option value="IDR">IDR</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-slate-500">Capital ({accountCurrency})</span>
                <input
                  type="number"
                  value={capital}
                  onChange={(e) => setCapital(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Risk per Trade (%)</span>
                <input
                  type="number"
                  step="0.1"
                  value={riskPct}
                  onChange={(e) => setRiskPct(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-slate-500">Stop Loss Distance (Pips)</span>
                <input
                  type="number"
                  value={stopLossPips}
                  onChange={(e) => setStopLossPips(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">Risk : Reward (1 : X)</span>
                <input
                  type="number"
                  step="0.1"
                  value={rrRatio}
                  onChange={(e) => setRrRatio(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                />
              </label>
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800/70 space-y-2">
              <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                Broker Contract Specifications (Customizable)
              </div>
              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500">Contract Size</span>
                  <input
                    type="number"
                    value={contractSize}
                    onChange={(e) => setContractSize(e.target.value)}
                    className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500">Pip Size</span>
                  <input
                    type="number"
                    step="any"
                    value={pipSize}
                    onChange={(e) => setPipSize(e.target.value)}
                    className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500">Leverage (1:X)</span>
                  <input
                    type="number"
                    value={leverage}
                    onChange={(e) => setLeverage(e.target.value)}
                    className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                  />
                </label>
              </div>
              <p className="text-[10px] text-slate-400">
                Contract size, pip value, and margin vary across brokers (e.g. XAUUSD 100 oz vs mini contracts). Verify against your broker specification.
              </p>
            </div>
          </div>

          {/* Outputs */}
          <div className="lg:col-span-7 p-4 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Calculated Position & Risk Metrics ({calcSymbol})
            </h2>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 font-mono tabular-nums">
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/70">
                <div className="text-[11px] font-sans text-slate-500">Recommended Lot Size</div>
                <div className="text-xl font-bold text-sky-500 mt-0.5">
                  {calcResult.lotSize.toFixed(2)} lots
                </div>
              </div>
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/70">
                <div className="text-[11px] font-sans text-slate-500">Position Units</div>
                <div className="text-xl font-bold text-slate-900 dark:text-white mt-0.5">
                  {calcResult.units.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                </div>
              </div>
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/70">
                <div className="text-[11px] font-sans text-slate-500">Required Margin</div>
                <div className="text-xl font-bold text-slate-900 dark:text-white mt-0.5">
                  {accountCurrency} {calcResult.requiredMargin.toFixed(2)}
                </div>
              </div>
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/70">
                <div className="text-[11px] font-sans text-slate-500">Max Risk Amount</div>
                <div className="text-base font-semibold text-rose-500 mt-0.5">
                  -{accountCurrency} {calcResult.riskAmount.toFixed(2)}
                </div>
              </div>
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/70">
                <div className="text-[11px] font-sans text-slate-500">Target Profit (1:{rrRatio})</div>
                <div className="text-base font-semibold text-emerald-500 mt-0.5">
                  +{accountCurrency} {calcResult.rewardAmount.toFixed(2)}
                </div>
              </div>
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800/70">
                <div className="text-[11px] font-sans text-slate-500">Pip Value / 1.0 Lot</div>
                <div className="text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                  ${calcResult.pipValuePerStdLot.toFixed(2)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-mono tabular-nums pt-1">
              <div className="space-y-1.5">
                <div className="font-sans font-medium text-slate-700 dark:text-slate-300">
                  SL / TP Reference (from {entryRefPrice.toFixed(spec.digits)})
                </div>
                <div className="flex justify-between text-slate-500">
                  <span>SL Price (Long):</span>
                  <span className="text-rose-500">{calcResult.buySlPrice.toFixed(spec.digits)}</span>
                </div>
                <div className="flex justify-between text-slate-500">
                  <span>TP Price (Long):</span>
                  <span className="text-emerald-500">{calcResult.buyTpPrice.toFixed(spec.digits)}</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="font-sans font-medium text-slate-700 dark:text-slate-300">
                  Drawdown Stress Projection
                </div>
                <div className="flex justify-between text-slate-500">
                  <span>5 Consecutive Losses:</span>
                  <span className="text-amber-500">-{calcResult.consecutiveLoss5DrawdownPct.toFixed(2)}%</span>
                </div>
                <div className="flex justify-between text-slate-500">
                  <span>10 Consecutive Losses:</span>
                  <span className="text-rose-500">-{calcResult.consecutiveLoss10DrawdownPct.toFixed(2)}%</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* HISTORICAL BACKTESTER */
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] text-xs">
            <label className="space-y-1">
              <span className="text-slate-500">Symbol</span>
              <select
                value={btSymbol}
                onChange={(e) => setBtSymbol(e.target.value)}
                className="block px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              >
                {watchlist.map((sym) => (
                  <option key={sym} value={sym}>{sym}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">Timeframe</span>
              <select
                value={btTimeframe}
                onChange={(e) => setBtTimeframe(e.target.value as Timeframe)}
                className="block px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              >
                {(['M15', 'M30', 'H1', 'H4', 'D1'] as Timeframe[]).map((tf) => (
                  <option key={tf} value={tf}>{tf}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">Strategy Model</span>
              <select
                value={btStrategy}
                onChange={(e) => setBtStrategy(e.target.value)}
                className="block px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              >
                <option value="EMA_CROSS_RSI">EMA (8/21) Cross + RSI Filter</option>
                <option value="SUPERTREND_ATR">Supertrend (10, 3) ATR Flip</option>
                <option value="MACD_TREND">MACD Zero-Cross + EMA50</option>
                <option value="AI_HYBRID_SIGNAL">AI Multi-Factor Trend Stack</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">Initial Capital ($)</span>
              <input
                type="number"
                value={btCapital}
                onChange={(e) => setBtCapital(e.target.value)}
                className="block w-28 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">Risk / Trade (%)</span>
              <input
                type="number"
                step="0.25"
                value={btRisk}
                onChange={(e) => setBtRisk(e.target.value)}
                className="block w-24 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
            </label>
            <button
              onClick={() => void runBacktest()}
              disabled={btLoading}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-500 text-white font-medium hover:bg-sky-600 disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{btLoading ? 'Evaluating...' : 'Run Backtest'}</span>
            </button>
          </div>

          {btError && (
            <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-500">
              {btError}
            </div>
          )}

          {btResult && (
            <div className="space-y-4">
              {/* Metrics Row */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] font-mono tabular-nums">
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Win Rate</div>
                  <div className="text-lg font-bold text-slate-900 dark:text-white">{btResult.winRatePct}%</div>
                  <div className="text-[10px] text-slate-400">{btResult.winningTrades}W / {btResult.losingTrades}L</div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Profit Factor</div>
                  <div className={`text-lg font-bold ${btResult.profitFactor >= 1.2 ? 'text-emerald-500' : 'text-amber-500'}`}>
                    {btResult.profitFactor}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Max Drawdown</div>
                  <div className="text-lg font-bold text-rose-500">-{btResult.maxDrawdownPct}%</div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Total Return</div>
                  <div className={`text-lg font-bold ${btResult.totalReturnPct >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                    {btResult.totalReturnPct >= 0 ? '+' : ''}{btResult.totalReturnPct}%
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Sharpe Ratio</div>
                  <div className="text-lg font-bold text-slate-900 dark:text-white">{btResult.sharpeRatio}</div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Final Equity</div>
                  <div className="text-lg font-bold text-sky-500">${btResult.finalEquity.toLocaleString()}</div>
                  <div className="text-[10px] text-slate-400">{btResult.engineUsed} · {btResult.barsEvaluated} bars</div>
                </div>
              </div>

              {/* Equity Curve SVG */}
              {equitySvg && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17]">
                  <div className="flex items-center justify-between text-xs mb-2">
                    <span className="font-semibold text-slate-900 dark:text-white">Simulated Historical Equity Curve</span>
                    <span className="font-mono text-[11px] text-slate-400">
                      Range: ${equitySvg.minEq.toLocaleString()} – ${equitySvg.maxEq.toLocaleString()}
                    </span>
                  </div>
                  <svg viewBox={`0 0 ${equitySvg.w} ${equitySvg.h}`} className="w-full h-36 overflow-visible">
                    <path d={equitySvg.path} fill="none" stroke="#0ea5e9" strokeWidth={2} />
                  </svg>
                </div>
              )}

              {/* Trade Ledger */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] overflow-x-auto">
                <table className="w-full text-xs font-mono tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-400 font-sans">
                      <th className="px-4 py-2 font-medium">Entry (UTC)</th>
                      <th className="px-4 py-2 font-medium">Side</th>
                      <th className="px-4 py-2 text-right font-medium">Entry</th>
                      <th className="px-4 py-2 text-right font-medium">Exit</th>
                      <th className="px-4 py-2 font-medium">Exit Reason</th>
                      <th className="px-4 py-2 text-right font-medium">P/L (USD)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {btResult.trades.map((tr, idx) => (
                      <tr key={idx}>
                        <td className="px-4 py-2 text-slate-500">
                          {new Date(tr.entryTime * 1000).toISOString().slice(0, 16).replace('T', ' ')}
                        </td>
                        <td className={`px-4 py-2 font-semibold ${tr.side === 'BUY' ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {tr.side}
                        </td>
                        <td className="px-4 py-2 text-right">{tr.entryPrice}</td>
                        <td className="px-4 py-2 text-right">{tr.exitPrice}</td>
                        <td className="px-4 py-2 text-[11px] text-slate-400">{tr.reason}</td>
                        <td className={`px-4 py-2 text-right font-semibold ${tr.pnlUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {tr.pnlUsd >= 0 ? '+' : ''}${tr.pnlUsd.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
