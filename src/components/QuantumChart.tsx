import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  BarSeries,
  BaselineSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type SeriesType,
  type Time,
} from 'lightweight-charts';
import {
  Activity,
  Crosshair,
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  Minus,
  PenTool,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import type {
  CandleBar,
  ChartDrawing,
  ChartType,
  DataQualityReport,
  DataStatus,
  DrawingToolType,
  IndicatorConfig,
  IndicatorType,
  PriceAlert,
  ProviderId,
  SymbolSpec,
  Timeframe,
} from '../types/trading.ts';
import { ALL_TIMEFRAMES } from '../data/symbols.ts';
import {
  calcATRValues,
  calcBollingerBands,
  calcCCI,
  calcEMAValues,
  calcHMAValues,
  calcIchimoku,
  calcKeltnerChannels,
  calcMACD,
  calcMFI,
  calcOBV,
  calcParabolicSAR,
  calcROC,
  calcRSIValues,
  calcSMAValues,
  calcStdDevValues,
  calcStochastic,
  calcSupertrend,
  calcVWAP,
  calcWMAValues,
  calcWilliamsR,
  mapSeriesToLinePoints,
  transformHeikinAshi,
} from '../lib/indicators.ts';

export const DEFAULT_INDICATORS: IndicatorConfig[] = [
  {
    id: 'ema-21',
    type: 'EMA',
    label: 'EMA 21',
    pane: 'overlay',
    visible: true,
    color: '#38bdf8',
    lineWidth: 2,
    params: { period: 21 },
  },
  {
    id: 'ema-50',
    type: 'EMA',
    label: 'EMA 50',
    pane: 'overlay',
    visible: true,
    color: '#f59e0b',
    lineWidth: 2,
    params: { period: 50 },
  },
  {
    id: 'vol-main',
    type: 'VOLUME',
    label: 'Volume',
    pane: 'separate',
    visible: true,
    color: '#10b981',
    secondaryColor: '#ef4444',
    lineWidth: 1,
    params: {},
  },
  {
    id: 'rsi-14',
    type: 'RSI',
    label: 'RSI 14',
    pane: 'separate',
    visible: false,
    color: '#a78bfa',
    lineWidth: 2,
    params: { period: 14 },
  },
];

const INDICATOR_CATALOG: Array<{
  type: IndicatorType;
  name: string;
  group: 'Trend' | 'Momentum' | 'Volatility' | 'Volume';
  pane: 'overlay' | 'separate';
  defaultColor: string;
  secondaryColor?: string;
  params: Record<string, number>;
}> = [
  { type: 'EMA', name: 'EMA (Exponential MA)', group: 'Trend', pane: 'overlay', defaultColor: '#38bdf8', params: { period: 21 } },
  { type: 'SMA', name: 'SMA (Simple MA)', group: 'Trend', pane: 'overlay', defaultColor: '#eab308', params: { period: 50 } },
  { type: 'WMA', name: 'WMA (Weighted MA)', group: 'Trend', pane: 'overlay', defaultColor: '#ec4899', params: { period: 20 } },
  { type: 'HMA', name: 'HMA (Hull MA)', group: 'Trend', pane: 'overlay', defaultColor: '#2dd4bf', params: { period: 21 } },
  { type: 'VWAP', name: 'VWAP (Session)', group: 'Trend', pane: 'overlay', defaultColor: '#f97316', params: {} },
  { type: 'PSAR', name: 'Parabolic SAR', group: 'Trend', pane: 'overlay', defaultColor: '#a855f7', params: { step: 0.02, max: 0.2 } },
  { type: 'ICHIMOKU', name: 'Ichimoku Cloud', group: 'Trend', pane: 'overlay', defaultColor: '#0ea5e9', secondaryColor: '#f43f5e', params: { tenkan: 9, kijun: 26, senkouB: 52 } },
  { type: 'SUPERTREND', name: 'Supertrend', group: 'Trend', pane: 'overlay', defaultColor: '#10b981', params: { period: 10, mult: 3 } },
  { type: 'BB', name: 'Bollinger Bands', group: 'Volatility', pane: 'overlay', defaultColor: '#6366f1', params: { period: 20, mult: 2 } },
  { type: 'KC', name: 'Keltner Channels', group: 'Volatility', pane: 'overlay', defaultColor: '#14b8a6', params: { emaPeriod: 20, atrPeriod: 10, mult: 2 } },
  { type: 'ATR', name: 'ATR (Average True Range)', group: 'Volatility', pane: 'separate', defaultColor: '#f59e0b', params: { period: 14 } },
  { type: 'STDDEV', name: 'Standard Deviation', group: 'Volatility', pane: 'separate', defaultColor: '#64748b', params: { period: 20 } },
  { type: 'RSI', name: 'RSI', group: 'Momentum', pane: 'separate', defaultColor: '#a78bfa', params: { period: 14 } },
  { type: 'MACD', name: 'MACD (12, 26, 9)', group: 'Momentum', pane: 'separate', defaultColor: '#38bdf8', secondaryColor: '#f97316', params: { fast: 12, slow: 26, signal: 9 } },
  { type: 'STOCH', name: 'Stochastic (%K, %D)', group: 'Momentum', pane: 'separate', defaultColor: '#0ea5e9', secondaryColor: '#f43f5e', params: { k: 14, d: 3 } },
  { type: 'CCI', name: 'CCI (Commodity Channel)', group: 'Momentum', pane: 'separate', defaultColor: '#eab308', params: { period: 20 } },
  { type: 'WILLR', name: 'Williams %R', group: 'Momentum', pane: 'separate', defaultColor: '#ec4899', params: { period: 14 } },
  { type: 'ROC', name: 'Rate of Change (ROC)', group: 'Momentum', pane: 'separate', defaultColor: '#22c55e', params: { period: 12 } },
  { type: 'VOLUME', name: 'Volume Histogram', group: 'Volume', pane: 'separate', defaultColor: '#10b981', secondaryColor: '#ef4444', params: {} },
  { type: 'OBV', name: 'On-Balance Volume (OBV)', group: 'Volume', pane: 'separate', defaultColor: '#38bdf8', params: {} },
  { type: 'MFI', name: 'Money Flow Index (MFI)', group: 'Volume', pane: 'separate', defaultColor: '#f59e0b', params: { period: 14 } },
];

export interface TradeOverlayLevels {
  entry?: number | null;
  stopLoss?: number | null;
  takeProfit?: number | null;
}

interface QuantumChartProps {
  symbolSpec: SymbolSpec;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  chartType: ChartType;
  onChartTypeChange: (ct: ChartType) => void;
  candles: CandleBar[];
  provider: ProviderId | null;
  dataStatus: DataStatus;
  latencyMs: number | null;
  sourceTimestamp: number | null;
  quality?: DataQualityReport;
  errorMsg?: string;
  loading: boolean;
  darkMode: boolean;
  indicators: IndicatorConfig[];
  onIndicatorsChange: (next: IndicatorConfig[]) => void;
  drawings: ChartDrawing[];
  onSaveDrawing: (d: ChartDrawing) => void;
  onDeleteDrawing: (id: string) => void;
  onCreateAlertAtPrice?: (price: number) => void;
  alerts: PriceAlert[];
  tradeLevels?: TradeOverlayLevels;
  onOpenProviders?: () => void;
  compact?: boolean;
  heightClass?: string;
}

export const QuantumChart: React.FC<QuantumChartProps> = ({
  symbolSpec,
  timeframe,
  onTimeframeChange,
  chartType,
  onChartTypeChange,
  candles,
  provider,
  dataStatus,
  latencyMs,
  sourceTimestamp,
  quality,
  errorMsg,
  loading,
  darkMode,
  indicators,
  onIndicatorsChange,
  drawings,
  onSaveDrawing,
  onDeleteDrawing,
  onCreateAlertAtPrice,
  alerts,
  tradeLevels,
  onOpenProviders,
  compact = false,
  heightClass = 'h-[470px] lg:h-[520px]',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<SeriesType, Time> | null>(null);
  const indicatorSeriesRef = useRef<Array<ISeriesApi<SeriesType, Time>>>([]);
  const priceLinesRef = useRef<Array<ReturnType<ISeriesApi<SeriesType, Time>['createPriceLine']>>>([]);

  const [activeTool, setActiveTool] = useState<DrawingToolType>('cursor');
  const [draftPoint, setDraftPoint] = useState<{ time: number; price: number } | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    time: string;
  } | null>(null);
  const [showIndicatorModal, setShowIndicatorModal] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [overlayTick, setOverlayTick] = useState(0);

  const displayedCandles = useMemo(() => {
    if (chartType === 'heikin_ashi') return transformHeikinAshi(candles);
    return candles;
  }, [candles, chartType]);

  const displayedCandlesRef = useRef(displayedCandles);
  displayedCandlesRef.current = displayedCandles;

  const hasSvgDrawings = useMemo(
    () => drawings.some((d) => d.symbol === symbolSpec.id && d.type !== 'hline' && Boolean(d.p2)),
    [drawings, symbolSpec.id]
  );
  const hasSvgDrawingsRef = useRef(hasSvgDrawings);
  hasSvgDrawingsRef.current = hasSvgDrawings;

  const hoverTimeRef = useRef<string | null>(null);
  const hasCandles = displayedCandles.length > 0;

  // Create & configure Lightweight Charts instance
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: darkMode ? '#0B0F17' : '#FFFFFF' },
        textColor: darkMode ? '#94A3B8' : '#475569',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: darkMode ? 'rgba(148, 163, 184, 0.06)' : 'rgba(15, 23, 42, 0.05)' },
        horzLines: { color: darkMode ? 'rgba(148, 163, 184, 0.06)' : 'rgba(15, 23, 42, 0.05)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: darkMode ? 'rgba(56, 189, 248, 0.35)' : 'rgba(14, 165, 233, 0.35)' },
        horzLine: { color: darkMode ? 'rgba(56, 189, 248, 0.35)' : 'rgba(14, 165, 233, 0.35)' },
      },
      rightPriceScale: {
        borderColor: darkMode ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.12)',
        scaleMargins: { top: 0.08, bottom: 0.12 },
      },
      timeScale: {
        borderColor: darkMode ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.12)',
        timeVisible: true,
        secondsVisible: timeframe === 'M1' || timeframe === 'M2' || timeframe === 'M3',
      },
      autoSize: true,
    });

    chartRef.current = chart;

    let rafId: number | null = null;
    const triggerOverlaySync = () => {
      if (!hasSvgDrawingsRef.current || rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        setOverlayTick((n) => n + 1);
      });
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(triggerOverlaySync);

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !mainSeriesRef.current) {
        if (hoverTimeRef.current !== null) {
          hoverTimeRef.current = null;
          setHoverInfo(null);
        }
        return;
      }
      const d = param.seriesData.get(mainSeriesRef.current) as
        | { open?: number; high?: number; low?: number; close?: number; value?: number }
        | undefined;
      if (!d) return;
      const tNum = Number(param.time);
      const matched = displayedCandlesRef.current.find((c) => c.time === tNum);
      const dt = new Date(tNum * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
      hoverTimeRef.current = dt;
      if (d.open !== undefined && d.close !== undefined) {
        setHoverInfo({
          open: d.open,
          high: d.high ?? d.open,
          low: d.low ?? d.open,
          close: d.close,
          volume: matched?.volume ?? 0,
          time: dt,
        });
      } else if (d.value !== undefined) {
        setHoverInfo({
          open: matched?.open ?? d.value,
          high: matched?.high ?? d.value,
          low: matched?.low ?? d.value,
          close: d.value,
          volume: matched?.volume ?? 0,
          time: dt,
        });
      }
    });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(triggerOverlaySync);
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      indicatorSeriesRef.current = [];
      priceLinesRef.current = [];
    };
  }, [darkMode, timeframe]);

  // Rebuild series when chartType, indicators config, or symbol changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    // Remove previous main & indicator series cleanly
    if (mainSeriesRef.current) {
      try {
        chart.removeSeries(mainSeriesRef.current);
      } catch {
        // ignore
      }
      mainSeriesRef.current = null;
    }
    for (const s of indicatorSeriesRef.current) {
      try {
        chart.removeSeries(s);
      } catch {
        // ignore
      }
    }
    indicatorSeriesRef.current = [];
    priceLinesRef.current = [];

    // Add main series
    const priceFormat = {
      type: 'price' as const,
      precision: symbolSpec.digits,
      minMove: Math.pow(10, -symbolSpec.digits),
    };

    let mainSeries: ISeriesApi<SeriesType, Time>;
    if (chartType === 'candlestick' || chartType === 'heikin_ashi') {
      mainSeries = chart.addSeries(CandlestickSeries, {
        upColor: '#10b981',
        downColor: '#ef4444',
        borderUpColor: '#10b981',
        borderDownColor: '#ef4444',
        wickUpColor: '#10b981',
        wickDownColor: '#ef4444',
        priceFormat,
      });
    } else if (chartType === 'hollow') {
      mainSeries = chart.addSeries(CandlestickSeries, {
        upColor: 'transparent',
        downColor: '#ef4444',
        borderUpColor: '#10b981',
        borderDownColor: '#ef4444',
        wickUpColor: '#10b981',
        wickDownColor: '#ef4444',
        priceFormat,
      });
    } else if (chartType === 'bar') {
      mainSeries = chart.addSeries(BarSeries, {
        upColor: '#10b981',
        downColor: '#ef4444',
        priceFormat,
      });
    } else if (chartType === 'line') {
      mainSeries = chart.addSeries(LineSeries, {
        color: '#38bdf8',
        lineWidth: 2,
        priceFormat,
      });
    } else if (chartType === 'area') {
      mainSeries = chart.addSeries(AreaSeries, {
        lineColor: '#38bdf8',
        topColor: 'rgba(56, 189, 248, 0.28)',
        bottomColor: 'rgba(56, 189, 248, 0.02)',
        lineWidth: 2,
        priceFormat,
      });
    } else {
      const baseVal = displayedCandles.length > 0 ? displayedCandles[0].close : 0;
      mainSeries = chart.addSeries(BaselineSeries, {
        baseValue: { type: 'price', price: baseVal },
        topLineColor: '#10b981',
        topFillColor1: 'rgba(16, 185, 129, 0.25)',
        topFillColor2: 'rgba(16, 185, 129, 0.02)',
        bottomLineColor: '#ef4444',
        bottomFillColor1: 'rgba(239, 68, 68, 0.02)',
        bottomFillColor2: 'rgba(239, 68, 68, 0.25)',
        priceFormat,
      });
    }
    mainSeriesRef.current = mainSeries;

    if (displayedCandles.length > 0) {
      if (
        chartType === 'line' ||
        chartType === 'area' ||
        chartType === 'baseline'
      ) {
        mainSeries.setData(
          displayedCandles.map((c) => ({ time: c.time as Time, value: c.close }))
        );
      } else {
        mainSeries.setData(
          displayedCandles.map((c) => ({
            time: c.time as Time,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          }))
        );
      }
    }

    // Add Technical Indicators
    const closes = displayedCandles.map((c) => c.close);
    let nextSubPane = 1;
    const toLwcLine = (pts: Array<{ time: number; value: number }>) =>
      pts.map((p) => ({ time: p.time as Time, value: p.value }));

    for (const ind of indicators) {
      if (!ind.visible || displayedCandles.length === 0) continue;
      const paneIdx = ind.pane === 'overlay' ? 0 : nextSubPane++;
      const lw = (ind.lineWidth || 2) as 1 | 2 | 3 | 4;

      if (ind.type === 'EMA') {
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(mapSeriesToLinePoints(displayedCandles, calcEMAValues(closes, ind.params.period || 21))));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'SMA') {
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(mapSeriesToLinePoints(displayedCandles, calcSMAValues(closes, ind.params.period || 50))));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'WMA') {
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(mapSeriesToLinePoints(displayedCandles, calcWMAValues(closes, ind.params.period || 20))));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'HMA') {
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(mapSeriesToLinePoints(displayedCandles, calcHMAValues(closes, ind.params.period || 21))));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'VWAP') {
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(calcVWAP(displayedCandles)));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'PSAR') {
        const s = chart.addSeries(
          LineSeries,
          { color: ind.color, lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 2, priceLineVisible: false },
          paneIdx
        );
        s.setData(toLwcLine(calcParabolicSAR(displayedCandles, ind.params.step || 0.02, ind.params.max || 0.2)));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'SUPERTREND') {
        const st = calcSupertrend(displayedCandles, ind.params.period || 10, ind.params.mult || 3);
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(st.line));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'ICHIMOKU') {
        const ich = calcIchimoku(displayedCandles, ind.params.tenkan || 9, ind.params.kijun || 26, ind.params.senkouB || 52);
        const t = chart.addSeries(LineSeries, { color: ind.color, lineWidth: 1, priceLineVisible: false }, paneIdx);
        const k = chart.addSeries(LineSeries, { color: ind.secondaryColor || '#f43f5e', lineWidth: 1, priceLineVisible: false }, paneIdx);
        const a = chart.addSeries(LineSeries, { color: 'rgba(16,185,129,0.55)', lineWidth: 1, priceLineVisible: false }, paneIdx);
        const b = chart.addSeries(LineSeries, { color: 'rgba(239,68,68,0.55)', lineWidth: 1, priceLineVisible: false }, paneIdx);
        t.setData(toLwcLine(ich.tenkan));
        k.setData(toLwcLine(ich.kijun));
        a.setData(toLwcLine(ich.senkouA));
        b.setData(toLwcLine(ich.senkouB));
        indicatorSeriesRef.current.push(t, k, a, b);
      } else if (ind.type === 'BB') {
        const bb = calcBollingerBands(displayedCandles, ind.params.period || 20, ind.params.mult || 2);
        const u = chart.addSeries(LineSeries, { color: ind.color, lineWidth: 1, priceLineVisible: false }, paneIdx);
        const m = chart.addSeries(LineSeries, { color: ind.color, lineWidth: 1, lineStyle: 2, priceLineVisible: false }, paneIdx);
        const l = chart.addSeries(LineSeries, { color: ind.color, lineWidth: 1, priceLineVisible: false }, paneIdx);
        u.setData(toLwcLine(bb.upper));
        m.setData(toLwcLine(bb.middle));
        l.setData(toLwcLine(bb.lower));
        indicatorSeriesRef.current.push(u, m, l);
      } else if (ind.type === 'KC') {
        const kc = calcKeltnerChannels(displayedCandles, ind.params.emaPeriod || 20, ind.params.atrPeriod || 10, ind.params.mult || 2);
        const u = chart.addSeries(LineSeries, { color: ind.color, lineWidth: 1, priceLineVisible: false }, paneIdx);
        const l = chart.addSeries(LineSeries, { color: ind.color, lineWidth: 1, priceLineVisible: false }, paneIdx);
        u.setData(toLwcLine(kc.upper));
        l.setData(toLwcLine(kc.lower));
        indicatorSeriesRef.current.push(u, l);
      } else if (ind.type === 'VOLUME') {
        const s = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false }, paneIdx);
        s.setData(
          displayedCandles.map((c) => ({
            time: c.time as Time,
            value: c.volume,
            color: c.close >= c.open ? 'rgba(16, 185, 129, 0.55)' : 'rgba(239, 68, 68, 0.55)',
          }))
        );
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'RSI') {
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(mapSeriesToLinePoints(displayedCandles, calcRSIValues(closes, ind.params.period || 14))));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'MACD') {
        const macd = calcMACD(displayedCandles, ind.params.fast || 12, ind.params.slow || 26, ind.params.signal || 9);
        const h = chart.addSeries(HistogramSeries, { priceLineVisible: false }, paneIdx);
        const m = chart.addSeries(LineSeries, { color: ind.color, lineWidth: 2, priceLineVisible: false }, paneIdx);
        const sg = chart.addSeries(LineSeries, { color: ind.secondaryColor || '#f97316', lineWidth: 1, priceLineVisible: false }, paneIdx);
        h.setData(macd.histogram.map((x) => ({ ...x, time: x.time as Time })));
        m.setData(toLwcLine(macd.macd));
        sg.setData(toLwcLine(macd.signal));
        indicatorSeriesRef.current.push(h, m, sg);
      } else if (ind.type === 'STOCH') {
        const st = calcStochastic(displayedCandles, ind.params.k || 14, ind.params.d || 3);
        const k = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        const d = chart.addSeries(LineSeries, { color: ind.secondaryColor || '#f43f5e', lineWidth: 1, priceLineVisible: false }, paneIdx);
        k.setData(toLwcLine(st.k));
        d.setData(toLwcLine(st.d));
        indicatorSeriesRef.current.push(k, d);
      } else if (ind.type === 'CCI') {
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(calcCCI(displayedCandles, ind.params.period || 20)));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'WILLR') {
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(calcWilliamsR(displayedCandles, ind.params.period || 14)));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'ROC') {
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(calcROC(displayedCandles, ind.params.period || 12)));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'ATR') {
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(mapSeriesToLinePoints(displayedCandles, calcATRValues(displayedCandles, ind.params.period || 14))));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'STDDEV') {
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(mapSeriesToLinePoints(displayedCandles, calcStdDevValues(closes, ind.params.period || 20))));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'OBV') {
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(calcOBV(displayedCandles)));
        indicatorSeriesRef.current.push(s);
      } else if (ind.type === 'MFI') {
        const s = chart.addSeries(LineSeries, { color: ind.color, lineWidth: lw, priceLineVisible: false }, paneIdx);
        s.setData(toLwcLine(calcMFI(displayedCandles, ind.params.period || 14)));
        indicatorSeriesRef.current.push(s);
      }
    }

    // Price lines: Entry, SL, TP, Alerts, Horizontal Drawings
    const addPL = (price: number, color: string, title: string, lineStyle: 0 | 2 = 2) => {
      const pl = mainSeries.createPriceLine({
        price,
        color,
        lineWidth: 1,
        lineStyle,
        axisLabelVisible: true,
        title,
      });
      priceLinesRef.current.push(pl);
    };

    if (tradeLevels?.entry) addPL(tradeLevels.entry, '#38bdf8', 'ENTRY', 0);
    if (tradeLevels?.stopLoss) addPL(tradeLevels.stopLoss, '#ef4444', 'SL', 2);
    if (tradeLevels?.takeProfit) addPL(tradeLevels.takeProfit, '#10b981', 'TP', 2);

    for (const al of alerts) {
      if (al.symbol === symbolSpec.id && al.active) {
        addPL(al.targetPrice, '#f59e0b', `ALERT ${al.condition === 'ABOVE' ? '▲' : '▼'}`, 2);
      }
    }
    for (const dr of drawings) {
      if (dr.symbol === symbolSpec.id && dr.type === 'hline') {
        addPL(dr.p1.price, dr.color, dr.label || 'H-LINE', 0);
      }
    }

    chart.timeScale().fitContent();

    let rafId: number | null = null;
    if (hasSvgDrawingsRef.current) {
      rafId = window.requestAnimationFrame(() => {
        setOverlayTick((n) => n + 1);
      });
    }
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbolSpec.id, symbolSpec.digits, chartType, indicators, hasCandles, alerts, drawings, tradeLevels, darkMode, timeframe]);

  // Incremental candle updates without reloading chart
  useEffect(() => {
    const series = mainSeriesRef.current;
    if (!series || displayedCandles.length === 0) return;
    const last = displayedCandles[displayedCandles.length - 1];
    try {
      if (chartType === 'line' || chartType === 'area' || chartType === 'baseline') {
        series.update({ time: last.time as Time, value: last.close });
      } else {
        series.update({
          time: last.time as Time,
          open: last.open,
          high: last.high,
          low: last.low,
          close: last.close,
        });
      }
    } catch {
      // Fallback full data set if timeframe rolled or history replaced
      if (chartType === 'line' || chartType === 'area' || chartType === 'baseline') {
        series.setData(displayedCandles.map((c) => ({ time: c.time as Time, value: c.close })));
      } else {
        series.setData(
          displayedCandles.map((c) => ({
            time: c.time as Time,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          }))
        );
      }
    }

    let rafId: number | null = null;
    if (hasSvgDrawingsRef.current) {
      rafId = window.requestAnimationFrame(() => {
        setOverlayTick((n) => n + 1);
      });
    }
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [displayedCandles, chartType]);

  const handleSvgDrawClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool === 'cursor' || !chartRef.current || !mainSeriesRef.current || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const price = mainSeriesRef.current.coordinateToPrice(y);
    const timeCoord = chartRef.current.timeScale().coordinateToTime(x);
    const time =
      timeCoord !== null
        ? Number(timeCoord)
        : displayedCandles.length > 0
          ? displayedCandles[displayedCandles.length - 1].time
          : Math.floor(Date.now() / 1000);

    if (price === null || !Number.isFinite(price)) return;
    const roundedPrice = Number(price.toFixed(symbolSpec.digits));

    if (activeTool === 'alert') {
      onCreateAlertAtPrice?.(roundedPrice);
      setActiveTool('cursor');
      return;
    }

    if (activeTool === 'hline') {
      onSaveDrawing({
        id: `dr-${Date.now()}`,
        symbol: symbolSpec.id,
        type: 'hline',
        color: '#38bdf8',
        p1: { time, price: roundedPrice },
      });
      setActiveTool('cursor');
      return;
    }

    if (!draftPoint) {
      setDraftPoint({ time, price: roundedPrice });
    } else {
      onSaveDrawing({
        id: `dr-${Date.now()}`,
        symbol: symbolSpec.id,
        type: activeTool,
        color: activeTool === 'fib' ? '#f59e0b' : activeTool === 'rectangle' ? '#8b5cf6' : '#38bdf8',
        p1: draftPoint,
        p2: { time, price: roundedPrice },
      });
      setDraftPoint(null);
      setActiveTool('cursor');
    }
  };

  // Compute SVG geometries for Trendline, Rectangle, Fibonacci
  const svgDrawings = useMemo(() => {
    void overlayTick;
    const chart = chartRef.current;
    const series = mainSeriesRef.current;
    if (!chart || !series) return [];
    const ts = chart.timeScale();

    return drawings
      .filter((d) => d.symbol === symbolSpec.id && d.type !== 'hline' && d.p2)
      .map((d) => {
        const x1 = ts.timeToCoordinate(d.p1.time as Time);
        const y1 = series.priceToCoordinate(d.p1.price);
        const x2 = ts.timeToCoordinate((d.p2!.time) as Time);
        const y2 = series.priceToCoordinate(d.p2!.price);
        if (x1 === null || y1 === null || x2 === null || y2 === null) return null;
        return { d, x1, y1, x2, y2 };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [drawings, symbolSpec.id, overlayTick]);

  const dataAgeSec = sourceTimestamp ? Math.max(0, Math.round((Date.now() - sourceTimestamp) / 1000)) : null;

  const statusColor =
    dataStatus === 'LIVE'
      ? 'text-emerald-500'
      : dataStatus === 'DELAYED'
        ? 'text-amber-500'
        : 'text-rose-500';

  return (
    <div
      className={`flex flex-col border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] rounded-xl overflow-hidden ${
        isFullscreen ? 'fixed inset-3 z-50 shadow-2xl' : ''
      }`}
    >
      {/* Chart Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800/80 bg-slate-50/70 dark:bg-[#0E131E]">
        {/* Left: Symbol + Feed Metadata */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-baseline gap-2">
            <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
              {symbolSpec.id}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline truncate max-w-[140px]">
              {symbolSpec.displayName}
            </span>
          </div>
          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
          <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums whitespace-nowrap">
            {dataStatus === 'LIVE' && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
            )}
            <span className={`font-semibold ${statusColor}`}>{dataStatus.replace('_', ' ')}</span>
            {provider && (
              <>
                <span className="text-slate-400">/</span>
                <span className="text-slate-600 dark:text-slate-300 uppercase">{provider}</span>
              </>
            )}
            {latencyMs !== null && (
              <>
                <span className="text-slate-400">·</span>
                <span className="text-slate-500">{latencyMs}ms</span>
              </>
            )}
            {dataAgeSec !== null && !compact && (
              <>
                <span className="text-slate-400">·</span>
                <span className="text-slate-500">age {dataAgeSec}s</span>
              </>
            )}
          </div>
        </div>

        {/* Center/Right: Timeframes + Chart Type + Tools */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center bg-slate-200/70 dark:bg-slate-900 rounded-lg p-0.5 overflow-x-auto max-w-[340px] sm:max-w-none">
            {(compact ? (['M5', 'M15', 'H1', 'H4', 'D1'] as Timeframe[]) : ALL_TIMEFRAMES).map((tf) => (
              <button
                key={tf}
                onClick={() => onTimeframeChange(tf)}
                className={`px-2 py-1 text-[11px] font-mono font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  timeframe === tf
                    ? 'bg-white dark:bg-sky-500/20 text-slate-900 dark:text-sky-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <select
            aria-label="Chart Type"
            value={chartType}
            onChange={(e) => onChartTypeChange(e.target.value as ChartType)}
            className="px-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500"
          >
            <option value="candlestick">Candlestick</option>
            <option value="hollow">Hollow Candle</option>
            <option value="bar">OHLC Bar</option>
            <option value="line">Line</option>
            <option value="area">Area</option>
            <option value="baseline">Baseline</option>
            <option value="heikin_ashi">Heikin Ashi</option>
          </select>

          {!compact && (
            <>
              <button
                onClick={() => setShowIndicatorModal((v) => !v)}
                className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-sky-500/60 transition-colors whitespace-nowrap shrink-0"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Indicators ({indicators.filter((i) => i.visible).length})</span>
              </button>

              <button
                onClick={() => chartRef.current?.timeScale().fitContent()}
                title="Auto-Fit Chart"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-sky-500 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => setIsFullscreen((f) => !f)}
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-sky-500 transition-colors"
              >
                {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Drawing Tools Strip + OHLCV Crosshair Readout */}
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-200/70 dark:border-slate-800/60 bg-white dark:bg-[#0B0F17] text-[11px]">
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'cursor', label: 'Crosshair', icon: Crosshair },
                { id: 'hline', label: 'H-Line', icon: Minus },
                { id: 'trendline', label: 'Trendline', icon: TrendingUp },
                { id: 'rectangle', label: 'Zone', icon: Square },
                { id: 'fib', label: 'Fibonacci', icon: PenTool },
                { id: 'alert', label: 'Alert Line', icon: Activity },
              ] as const
            ).map((tool) => {
              const Icon = tool.icon;
              return (
                <button
                  key={tool.id}
                  onClick={() => {
                    setActiveTool(tool.id);
                    setDraftPoint(null);
                  }}
                  className={`flex items-center gap-1 px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                    activeTool === tool.id
                      ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 font-medium'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  <span>{tool.label}</span>
                </button>
              );
            })}
            {drawings.some((d) => d.symbol === symbolSpec.id) && (
              <button
                onClick={() => onDeleteDrawing('all')}
                className="flex items-center gap-1 px-2 py-1 rounded-md text-rose-500 hover:bg-rose-500/10 transition-colors ml-1"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>
            )}
            {activeTool !== 'cursor' && (
              <span className="ml-2 text-sky-500 font-medium">
                {draftPoint ? 'Click second point on chart' : 'Click chart to place'}
              </span>
            )}
          </div>

          {/* OHLCV Readout */}
          <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300 flex items-center gap-2.5 overflow-x-auto">
            {hoverInfo ? (
              <>
                <span className="text-slate-400">{hoverInfo.time}</span>
                <span>O {hoverInfo.open.toFixed(symbolSpec.digits)}</span>
                <span>H {hoverInfo.high.toFixed(symbolSpec.digits)}</span>
                <span>L {hoverInfo.low.toFixed(symbolSpec.digits)}</span>
                <span className={hoverInfo.close >= hoverInfo.open ? 'text-emerald-500' : 'text-rose-500'}>
                  C {hoverInfo.close.toFixed(symbolSpec.digits)}
                </span>
                <span className="text-slate-400">V {hoverInfo.volume.toFixed(2)}</span>
              </>
            ) : quality ? (
              <span className="text-slate-400">
                QA: {candles.length} bars · {quality.duplicatesRemoved} dedup · {quality.invalidOhlcFixed} repaired
              </span>
            ) : null}
          </div>
        </div>
      )}

      {/* Main Chart Viewport */}
      <div className={`relative w-full ${isFullscreen ? 'flex-1 min-h-0' : heightClass}`}>
        <div ref={containerRef} className="w-full h-full" />

        {/* Interactive SVG Overlay for Trendlines, Zones & Fibonacci */}
        <div
          onClick={handleSvgDrawClick}
          className={`absolute inset-0 ${activeTool === 'cursor' ? 'pointer-events-none' : 'cursor-crosshair z-10'}`}
        >
          <svg className="w-full h-full overflow-visible pointer-events-none">
            {svgDrawings.map(({ d, x1, y1, x2, y2 }) => {
              if (d.type === 'trendline') {
                return (
                  <g key={d.id}>
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={d.color} strokeWidth={2} />
                    <circle cx={x1} cy={y1} r={3} fill={d.color} />
                    <circle cx={x2} cy={y2} r={3} fill={d.color} />
                  </g>
                );
              }
              if (d.type === 'rectangle') {
                const rx = Math.min(x1, x2);
                const ry = Math.min(y1, y2);
                const rw = Math.abs(x2 - x1);
                const rh = Math.abs(y2 - y1);
                return (
                  <rect
                    key={d.id}
                    x={rx}
                    y={ry}
                    width={rw}
                    height={rh}
                    fill="rgba(139, 92, 246, 0.14)"
                    stroke={d.color}
                    strokeWidth={1.5}
                  />
                );
              }
              if (d.type === 'fib') {
                const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
                const leftX = Math.min(x1, x2);
                const rightX = Math.max(x1, x2, leftX + 120);
                return (
                  <g key={d.id}>
                    {levels.map((lv) => {
                      const ly = y1 + (y2 - y1) * lv;
                      const priceAtLv = d.p1.price + (d.p2!.price - d.p1.price) * lv;
                      return (
                        <g key={lv}>
                          <line
                            x1={leftX}
                            y1={ly}
                            x2={rightX}
                            y2={ly}
                            stroke={lv === 0.618 || lv === 0.5 ? '#f59e0b' : 'rgba(245, 158, 11, 0.55)'}
                            strokeWidth={1}
                            strokeDasharray="4 3"
                          />
                          <text
                            x={leftX + 4}
                            y={ly - 3}
                            fill="#f59e0b"
                            fontSize={10}
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {(lv * 100).toFixed(1)}% ({priceAtLv.toFixed(symbolSpec.digits)})
                          </text>
                        </g>
                      );
                    })}
                  </g>
                );
              }
              return null;
            })}
          </svg>
        </div>

        {/* Loading Overlay */}
        {loading && candles.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center bg-white/75 dark:bg-[#0B0F17]/80 z-20">
            <div className="text-xs font-mono text-slate-500">Loading {symbolSpec.id} {timeframe} historical feed...</div>
          </div>
        )}

        {/* Honest NOT CONFIGURED / DISCONNECTED State (Never fake prices!) */}
        {!loading && candles.length === 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-50/95 dark:bg-[#0B0F17]/95 z-20">
            <div className="max-w-md space-y-3">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                {symbolSpec.id} · {dataStatus === 'NOT_CONFIGURED' ? 'Provider Not Configured' : 'Feed Disconnected'}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {errorMsg ||
                  `Live market data for ${symbolSpec.id} (${symbolSpec.category}) uses Yahoo Finance public charts or configured provider keys (Twelve Data, Alpha Vantage, Finnhub, OANDA). Simulated prices are disabled.`}
              </p>
              {onOpenProviders && (
                <button
                  onClick={onOpenProviders}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-sky-500 text-white hover:bg-sky-600 transition-colors"
                >
                  Configure Data Provider
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Indicators Manager Modal */}
      {showIndicatorModal && (
        <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0E131E] p-3 max-h-72 overflow-y-auto">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-900 dark:text-white">
              Active & Available Technical Indicators
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => onIndicatorsChange(DEFAULT_INDICATORS)}
                className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                Reset Defaults
              </button>
              <button
                onClick={() => setShowIndicatorModal(false)}
                className="text-[11px] px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                Done
              </button>
            </div>
          </div>

          {/* Active Indicators */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mb-3">
            {indicators.map((ind) => (
              <div
                key={ind.id}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="color"
                    value={ind.color}
                    onChange={(e) =>
                      onIndicatorsChange(
                        indicators.map((x) => (x.id === ind.id ? { ...x, color: e.target.value } : x))
                      )
                    }
                    className="w-5 h-5 rounded border-0 bg-transparent cursor-pointer"
                  />
                  <span className="font-medium text-slate-800 dark:text-slate-100 truncate">{ind.label}</span>
                  <span className="text-[10px] text-slate-400">{ind.pane}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {Object.entries(ind.params).map(([pk, pv]) => (
                    <label key={pk} className="flex items-center gap-1 text-[10px] text-slate-500">
                      <span>{pk}:</span>
                      <input
                        type="number"
                        value={pv}
                        step={pk === 'step' || pk === 'max' ? 0.01 : 1}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (!Number.isFinite(val) || val <= 0) return;
                          onIndicatorsChange(
                            indicators.map((x) =>
                              x.id === ind.id ? { ...x, params: { ...x.params, [pk]: val } } : x
                            )
                          );
                        }}
                        className="w-12 px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-[11px] text-slate-800 dark:text-slate-200"
                      />
                    </label>
                  ))}
                  <button
                    onClick={() =>
                      onIndicatorsChange(
                        indicators.map((x) => (x.id === ind.id ? { ...x, visible: !x.visible } : x))
                      )
                    }
                    className="p-1 text-slate-500 hover:text-sky-500"
                    title="Toggle visibility"
                  >
                    {ind.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    onClick={() => onIndicatorsChange(indicators.filter((x) => x.id !== ind.id))}
                    className="p-1 text-slate-400 hover:text-rose-500"
                    title="Remove indicator"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Add Indicator Catalog */}
          <div className="flex flex-wrap gap-1.5">
            {INDICATOR_CATALOG.map((item) => (
              <button
                key={item.type}
                onClick={() => {
                  const id = `${item.type.toLowerCase()}-${Date.now().toString(36)}`;
                  const firstParam = Object.values(item.params)[0];
                  onIndicatorsChange([
                    ...indicators,
                    {
                      id,
                      type: item.type,
                      label: firstParam ? `${item.type} ${firstParam}` : item.type,
                      pane: item.pane,
                      visible: true,
                      color: item.defaultColor,
                      secondaryColor: item.secondaryColor,
                      lineWidth: 2,
                      params: { ...item.params },
                    },
                  ]);
                }}
                className="flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-sky-500/60 transition-colors"
              >
                <Plus className="w-3 h-3 text-sky-500" />
                <span>{item.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
