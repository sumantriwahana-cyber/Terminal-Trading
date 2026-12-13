import React, { useEffect, useState } from 'react';
import { CORE_SYMBOLS, createDynamicCryptoSpec } from '../data/symbols.ts';
import type {
  CandleBar,
  ChartDrawing,
  ChartType,
  DataStatus,
  PriceAlert,
  ProviderId,
  Timeframe,
} from '../types/trading.ts';
import { DEFAULT_INDICATORS, QuantumChart } from './QuantumChart.tsx';

const EMPTY_DRAWINGS: ChartDrawing[] = [];
const NOOP = () => {};

interface MultiChartSlot {
  id: string;
  symbol: string;
  timeframe: Timeframe;
  chartType: ChartType;
  candles: CandleBar[];
  provider: ProviderId | null;
  dataStatus: DataStatus;
  latencyMs: number | null;
  sourceTimestamp: number | null;
  loading: boolean;
  error?: string;
}

interface MultiChartViewProps {
  watchlist: string[];
  darkMode: boolean;
  alerts: PriceAlert[];
  onOpenProviders: () => void;
}

export const MultiChartView: React.FC<MultiChartViewProps> = ({
  watchlist,
  darkMode,
  alerts,
  onOpenProviders,
}) => {
  const [layout, setLayout] = useState<'2x1' | '2x2'>('2x2');
  const [slots, setSlots] = useState<MultiChartSlot[]>([
    { id: 's1', symbol: 'BTCUSDT', timeframe: 'M15', chartType: 'candlestick', candles: [], provider: null, dataStatus: 'DISCONNECTED', latencyMs: null, sourceTimestamp: null, loading: true },
    { id: 's2', symbol: 'ETHUSDT', timeframe: 'H1', chartType: 'candlestick', candles: [], provider: null, dataStatus: 'DISCONNECTED', latencyMs: null, sourceTimestamp: null, loading: true },
    { id: 's3', symbol: 'SOLUSDT', timeframe: 'H4', chartType: 'candlestick', candles: [], provider: null, dataStatus: 'DISCONNECTED', latencyMs: null, sourceTimestamp: null, loading: true },
    { id: 's4', symbol: 'XAUUSD', timeframe: 'H1', chartType: 'candlestick', candles: [], provider: null, dataStatus: 'NOT_CONFIGURED', latencyMs: null, sourceTimestamp: null, loading: true },
  ]);

  const loadSlot = async (slotId: string, symbol: string, timeframe: Timeframe) => {
    setSlots((prev) => prev.map((s) => (s.id === slotId ? { ...s, loading: true } : s)));
    try {
      const res = await fetch(`/api/market/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${timeframe}&limit=180`);
      const data = await res.json();
      setSlots((prev) =>
        prev.map((s) =>
          s.id === slotId
            ? {
                ...s,
                candles: data.candles || [],
                provider: data.provider || null,
                dataStatus: data.dataStatus || 'DISCONNECTED',
                latencyMs: data.latencyMs ?? null,
                sourceTimestamp: data.sourceTimestamp ?? null,
                error: data.error,
                loading: false,
              }
            : s
        )
      );
    } catch {
      setSlots((prev) => prev.map((s) => (s.id === slotId ? { ...s, loading: false } : s)));
    }
  };

  useEffect(() => {
    for (const sl of slots) {
      void loadSlot(sl.id, sl.symbol, sl.timeframe);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visibleSlots = layout === '2x1' ? slots.slice(0, 2) : slots;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17]">
        <div>
          <h1 className="text-sm font-semibold text-slate-900 dark:text-white">
            Multi-Chart Terminal Workspace
          </h1>
          <p className="text-[11px] text-slate-500">
            Independent Lightweight Charts panes with per-slot symbol and timeframe sync.
          </p>
        </div>
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900">
          <button
            onClick={() => setLayout('2x1')}
            className={`px-3 py-1 text-xs rounded-md ${
              layout === '2x1'
                ? 'bg-white dark:bg-sky-500/20 text-slate-900 dark:text-sky-300 font-medium'
                : 'text-slate-500'
            }`}
          >
            2-Split
          </button>
          <button
            onClick={() => setLayout('2x2')}
            className={`px-3 py-1 text-xs rounded-md ${
              layout === '2x2'
                ? 'bg-white dark:bg-sky-500/20 text-slate-900 dark:text-sky-300 font-medium'
                : 'text-slate-500'
            }`}
          >
            2×2 Grid
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {visibleSlots.map((slot) => {
          const spec =
            CORE_SYMBOLS.find((c) => c.id === slot.symbol) ??
            createDynamicCryptoSpec(slot.symbol);
          return (
            <div key={slot.id} className="space-y-1.5">
              <div className="flex items-center justify-between px-2">
                <select
                  value={slot.symbol}
                  onChange={(e) => {
                    const nextSym = e.target.value;
                    setSlots((prev) =>
                      prev.map((s) => (s.id === slot.id ? { ...s, symbol: nextSym } : s))
                    );
                    void loadSlot(slot.id, nextSym, slot.timeframe);
                  }}
                  className="px-2.5 py-1 text-xs font-mono font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                >
                  {watchlist.map((sym) => (
                    <option key={sym} value={sym}>
                      {sym}
                    </option>
                  ))}
                </select>
                <span className="text-[11px] font-mono text-slate-400">
                  Pane {slot.id.toUpperCase()}
                </span>
              </div>

              <QuantumChart
                symbolSpec={spec}
                timeframe={slot.timeframe}
                onTimeframeChange={(tf) => {
                  setSlots((prev) =>
                    prev.map((s) => (s.id === slot.id ? { ...s, timeframe: tf } : s))
                  );
                  void loadSlot(slot.id, slot.symbol, tf);
                }}
                chartType={slot.chartType}
                onChartTypeChange={(ct) =>
                  setSlots((prev) =>
                    prev.map((s) => (s.id === slot.id ? { ...s, chartType: ct } : s))
                  )
                }
                candles={slot.candles}
                provider={slot.provider}
                dataStatus={slot.dataStatus}
                latencyMs={slot.latencyMs}
                sourceTimestamp={slot.sourceTimestamp}
                errorMsg={slot.error}
                loading={slot.loading}
                darkMode={darkMode}
                indicators={DEFAULT_INDICATORS}
                onIndicatorsChange={NOOP}
                drawings={EMPTY_DRAWINGS}
                onSaveDrawing={NOOP}
                onDeleteDrawing={NOOP}
                alerts={alerts}
                onOpenProviders={onOpenProviders}
                compact
                heightClass="h-[340px]"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};
