import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Radar } from 'lucide-react';
import type { ScannerMatch } from '../types/trading.ts';

interface ScannerViewProps {
  onOpenChart: (symbol: string) => void;
}

const SCANNER_FILTERS = [
  'Bullish trend',
  'Bearish trend',
  'EMA crossover',
  'EMA slope',
  'RSI overbought',
  'RSI oversold',
  'MACD crossover',
  'ATR expansion',
  'High volatility',
  'Breakout',
  'Reversal',
  'Volume spike',
];

export const ScannerView: React.FC<ScannerViewProps> = ({ onOpenChart }) => {
  const [matches, setMatches] = useState<ScannerMatch[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedFilters, setSelectedFilters] = useState<string[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  const fetchScan = async (forceRun = false) => {
    setLoading(true);
    try {
      const res = await fetch(forceRun ? '/api/scanner/run' : '/api/scanner', {
        method: forceRun ? 'POST' : 'GET',
      });
      if (res.ok) {
        const data = (await res.json()) as { results: ScannerMatch[] };
        setMatches(data.results || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchScan(false);
  }, []);

  const toggleFilter = (f: string) => {
    setSelectedFilters((prev) =>
      prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f]
    );
  };

  const filtered = useMemo(() => {
    return matches.filter((m) => {
      if (categoryFilter !== 'ALL' && m.category !== categoryFilter) return false;
      if (selectedFilters.length > 0) {
        return selectedFilters.every((f) => m.signals.includes(f));
      }
      return true;
    });
  }, [matches, selectedFilters, categoryFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17]">
        <div>
          <div className="flex items-center gap-2">
            <Radar className="w-4 h-4 text-sky-500" />
            <h1 className="text-base font-semibold text-slate-900 dark:text-white">
              Multi-Market Technical Scanner
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Monitors configured instruments on H1 closed candles using cached batches to respect provider rate limits.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200"
          >
            <option value="ALL">All Categories</option>
            <option value="METALS">Metals</option>
            <option value="FOREX">Forex</option>
            <option value="CRYPTO">Crypto</option>
            <option value="INDICES">Indices</option>
            <option value="ENERGY">Energy</option>
            <option value="STOCKS">Stocks</option>
          </select>
          <button
            onClick={() => void fetchScan(true)}
            disabled={loading}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-sky-500 text-white hover:bg-sky-600 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Scanning...' : 'Rescan Markets'}</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-1.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17]">
        {SCANNER_FILTERS.map((f) => {
          const active = selectedFilters.includes(f);
          return (
            <button
              key={f}
              onClick={() => toggleFilter(f)}
              className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                active
                  ? 'bg-sky-500 text-white border-sky-500'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-sky-500/50'
              }`}
            >
              {f}
            </button>
          );
        })}
        {selectedFilters.length > 0 && (
          <button
            onClick={() => setSelectedFilters([])}
            className="px-2.5 py-1 text-xs text-rose-500 hover:underline"
          >
            Clear Filters
          </button>
        )}
      </div>

      {/* Results Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500 dark:text-slate-400">
              <th className="px-4 py-2.5 font-medium">Instrument</th>
              <th className="px-4 py-2.5 font-medium">Provider / Status</th>
              <th className="px-4 py-2.5 font-medium text-right">Price</th>
              <th className="px-4 py-2.5 font-medium text-right">24h %</th>
              <th className="px-4 py-2.5 font-medium text-right">RSI (14)</th>
              <th className="px-4 py-2.5 font-medium text-right">ADX (14)</th>
              <th className="px-4 py-2.5 font-medium text-right">ATR %</th>
              <th className="px-4 py-2.5 font-medium text-right">Vol Ratio</th>
              <th className="px-4 py-2.5 font-medium">Trend</th>
              <th className="px-4 py-2.5 font-medium">Detected Triggers</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-mono tabular-nums">
            {filtered.map((m) => (
              <tr
                key={m.symbol}
                onClick={() => onOpenChart(m.symbol)}
                className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
              >
                <td className="px-4 py-2.5 font-sans">
                  <div className="font-semibold text-slate-900 dark:text-white">{m.symbol}</div>
                  <div className="text-[11px] text-slate-400">{m.category}</div>
                </td>
                <td className="px-4 py-2.5 text-[11px]">
                  <span
                    className={
                      m.dataStatus === 'LIVE'
                        ? 'text-emerald-500'
                        : m.dataStatus === 'NOT_CONFIGURED'
                          ? 'text-slate-400'
                          : 'text-amber-500'
                    }
                  >
                    {m.dataStatus.replace('_', ' ')}
                  </span>
                  {m.provider && <span className="text-slate-400"> · {m.provider.toUpperCase()}</span>}
                </td>
                <td className="px-4 py-2.5 text-right text-slate-900 dark:text-white">
                  {m.price !== null ? m.price.toFixed(4) : '--'}
                </td>
                <td
                  className={`px-4 py-2.5 text-right ${
                    (m.changePercent24h ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'
                  }`}
                >
                  {m.changePercent24h !== null
                    ? `${m.changePercent24h >= 0 ? '+' : ''}${m.changePercent24h.toFixed(2)}%`
                    : '--'}
                </td>
                <td className="px-4 py-2.5 text-right text-slate-700 dark:text-slate-300">
                  {m.rsi14 !== null ? m.rsi14.toFixed(1) : '--'}
                </td>
                <td className="px-4 py-2.5 text-right text-slate-700 dark:text-slate-300">
                  {m.adx14 !== null ? m.adx14.toFixed(1) : '--'}
                </td>
                <td className="px-4 py-2.5 text-right text-slate-700 dark:text-slate-300">
                  {m.atrPct !== null ? `${m.atrPct.toFixed(2)}%` : '--'}
                </td>
                <td className="px-4 py-2.5 text-right text-slate-700 dark:text-slate-300">
                  {m.volumeRatio !== null ? `${m.volumeRatio.toFixed(2)}x` : '--'}
                </td>
                <td
                  className={`px-4 py-2.5 font-sans font-medium ${
                    m.trend.includes('Bullish')
                      ? 'text-emerald-500'
                      : m.trend.includes('Bearish')
                        ? 'text-rose-500'
                        : 'text-slate-400'
                  }`}
                >
                  {m.trend}
                </td>
                <td className="px-4 py-2.5 font-sans text-[11px] text-slate-600 dark:text-slate-300">
                  {m.signals.length > 0 ? m.signals.join(' · ') : 'No active trigger'}
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center font-sans text-slate-400">
                  {loading ? 'Scanning active instruments...' : 'No instruments match the selected scanner filters.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
