import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Moon, Sun, Wifi, WifiOff } from 'lucide-react';
import { CORE_SYMBOLS, createDynamicCryptoSpec } from './data/symbols.ts';
import type {
  AiAnalysisResult,
  CandleBar,
  ChartDrawing,
  ChartType,
  DataQualityReport,
  DataStatus,
  DemoAccountState,
  IndicatorConfig,
  MarketQuote,
  MtfRow,
  OrderSide,
  OrderType,
  PriceAlert,
  ProviderId,
  ProviderRoutingConfig,
  ProviderStatusInfo,
  Timeframe,
  TradingMode,
} from './types/trading.ts';
import {
  analyzeSingleTimeframe,
  buildQuantitativeAiAnalysis,
} from './lib/analysisEngine.ts';
import {
  DEFAULT_INDICATORS,
  QuantumChart,
  type TradeOverlayLevels,
} from './components/QuantumChart.tsx';
import { WatchlistPanel } from './components/WatchlistPanel.tsx';
import { AiAndMtfPanel } from './components/AiAndMtfPanel.tsx';
import { TradingBottomPanel } from './components/TradingBottomPanel.tsx';
import { ScannerView } from './components/ScannerView.tsx';
import { MultiChartView } from './components/MultiChartView.tsx';
import { RiskAndBacktestView } from './components/RiskAndBacktestView.tsx';
import { ProvidersAndAlertsView } from './components/ProvidersAndAlertsView.tsx';

type WorkspaceView = 'TERMINAL' | 'SCANNER' | 'MULTICHART' | 'RISK' | 'PROVIDERS';

export default function App() {
  const [darkMode, setDarkMode] = useState(true);
  const [view, setView] = useState<WorkspaceView>('TERMINAL');
  const [tradingMode, setTradingMode] = useState<TradingMode>('DEMO');
  const [liveGatewayEnabled, setLiveGatewayEnabled] = useState(false);

  const [watchlist, setWatchlist] = useState<string[]>(CORE_SYMBOLS.map((s) => s.id));
  const [favorites, setFavorites] = useState<string[]>(['XAUUSD', 'BTCUSDT', 'ETHUSDT', 'EURUSD']);
  const [quotes, setQuotes] = useState<MarketQuote[]>([]);
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
  const [providers, setProviders] = useState<ProviderStatusInfo[]>([]);
  const [routing, setRouting] = useState<ProviderRoutingConfig>({
    primaryByCategory: {
      METALS: 'twelvedata',
      FOREX: 'twelvedata',
      CRYPTO: 'binance',
      INDICES: 'twelvedata',
      ENERGY: 'twelvedata',
      STOCKS: 'yahoo',
    },
    secondaryByCategory: {
      METALS: 'yahoo',
      FOREX: 'yahoo',
      CRYPTO: 'yahoo',
      INDICES: 'yahoo',
      ENERGY: 'yahoo',
      STOCKS: 'apify',
    },
    autoFailover: true,
    manualSymbolOverride: {},
  });
  const [demoAccount, setDemoAccount] = useState<DemoAccountState>({
    accountCurrency: 'USD',
    initialBalance: 10000,
    balance: 10000,
    leverage: 100,
    positions: [],
    orders: [],
    history: [],
    simSpreadEnabled: true,
    simSlippagePips: 0.2,
  });
  const [notifications, setNotifications] = useState({
    config: {
      telegramEnabled: false,
      discordEnabled: false,
      notifyOnPriceAlerts: true,
      notifyOnAiSignals: true,
      minAiConfidence: 65,
    },
    telegramConfigured: false,
    discordConfigured: false,
    maskedTelegramToken: null as string | null,
    maskedDiscordUrl: null as string | null,
    logs: [] as Array<{
      id: string;
      channel: 'TELEGRAM' | 'DISCORD';
      eventType: string;
      symbol: string;
      message: string;
      status: string;
      attempts: number;
      error?: string;
      timestamp: number;
    }>,
  });

  // Active Chart State
  const [activeSymbol, setActiveSymbol] = useState('XAUUSD');
  const [timeframe, setTimeframe] = useState<Timeframe>('M15');
  const [chartType, setChartType] = useState<ChartType>('candlestick');
  const [indicators, setIndicators] = useState<IndicatorConfig[]>(DEFAULT_INDICATORS);
  const [candles, setCandles] = useState<CandleBar[]>([]);
  const [chartMeta, setChartMeta] = useState<{
    provider: ProviderId | null;
    dataStatus: DataStatus;
    latencyMs: number | null;
    sourceTimestamp: number | null;
    quality?: DataQualityReport;
    error?: string;
  }>({
    provider: null,
    dataStatus: 'DISCONNECTED',
    latencyMs: null,
    sourceTimestamp: null,
  });
  const [chartLoading, setChartLoading] = useState(true);

  // AI & MTF State
  const [aiAnalysis, setAiAnalysis] = useState<AiAnalysisResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [mtfRows, setMtfRows] = useState<MtfRow[]>([]);
  const [mtfComposite, setMtfComposite] = useState(0);
  const [mtfLoading, setMtfLoading] = useState(false);

  // Chart & Ticket Sync
  const [tradeLevels, setTradeLevels] = useState<TradeOverlayLevels | undefined>(undefined);
  const [presetTicket, setPresetTicket] = useState<{
    side: OrderSide;
    sl: number | null;
    tp: number | null;
    seq: number;
  } | null>(null);

  // Live Clock & WebSocket status
  const [wsConnected, setWsConnected] = useState(false);
  const [utcNow, setUtcNow] = useState(() => new Date().toISOString().slice(11, 19));
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const activeSymbolRef = useRef(activeSymbol);
  const timeframeRef = useRef(timeframe);
  activeSymbolRef.current = activeSymbol;
  timeframeRef.current = timeframe;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    const t = setInterval(() => {
      setUtcNow(new Date().toISOString().slice(11, 19));
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((curr) => (curr === msg ? null : curr)), 4500);
  }, []);

  const activeSpec = useMemo(
    () => CORE_SYMBOLS.find((s) => s.id === activeSymbol) ?? createDynamicCryptoSpec(activeSymbol),
    [activeSymbol]
  );

  // Bootstrap initial state
  const loadBootstrap = useCallback(async () => {
    try {
      const res = await fetch('/api/bootstrap');
      if (!res.ok) return;
      const data = await res.json();
      setWatchlist(data.watchlist || []);
      setFavorites(data.favorites || []);
      setAlerts(data.alerts || []);
      setDrawings(data.drawings || []);
      setQuotes(data.quotes || []);
      setProviders(data.providers || []);
      if (data.routing) setRouting(data.routing);
      if (data.demoAccount) setDemoAccount(data.demoAccount);
      setLiveGatewayEnabled(Boolean(data.liveGatewayEnabled));
      if (data.notifications) setNotifications(data.notifications);
    } catch {
      // retry silently
    }
  }, []);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  // Fetch candles when symbol or timeframe changes
  const loadCandles = useCallback(async (sym: string, tf: Timeframe) => {
    setChartLoading(true);
    try {
      const res = await fetch(
        `/api/market/candles?symbol=${encodeURIComponent(sym)}&timeframe=${tf}&limit=260`
      );
      const data = await res.json();
      setCandles(data.candles || []);
      setChartMeta({
        provider: data.provider ?? null,
        dataStatus: data.dataStatus ?? 'DISCONNECTED',
        latencyMs: data.latencyMs ?? null,
        sourceTimestamp: data.sourceTimestamp ?? null,
        quality: data.quality,
        error: data.error,
      });

      const spec = CORE_SYMBOLS.find((s) => s.id === sym) ?? createDynamicCryptoSpec(sym);
      const quant = buildQuantitativeAiAnalysis({
        symbol: spec,
        timeframe: tf,
        candles: data.candles || [],
        provider: data.provider ?? null,
        dataStatus: data.dataStatus ?? 'DISCONNECTED',
      });
      setAiAnalysis(quant);
    } catch (err) {
      setCandles([]);
      setChartMeta({
        provider: null,
        dataStatus: 'DISCONNECTED',
        latencyMs: null,
        sourceTimestamp: null,
        error: err instanceof Error ? err.message : 'Failed to load candles',
      });
    } finally {
      setChartLoading(false);
    }
  }, []);

  const loadMtf = useCallback(async (sym: string) => {
    setMtfLoading(true);
    try {
      const res = await fetch(`/api/mtf?symbol=${encodeURIComponent(sym)}`);
      if (res.ok) {
        const data = await res.json();
        setMtfRows(data.rows || []);
        setMtfComposite(data.compositeScore || 0);
      }
    } finally {
      setMtfLoading(false);
    }
  }, []);

  useEffect(() => {
    setTradeLevels((curr) => (curr === undefined ? curr : undefined));
    void loadCandles(activeSymbol, timeframe);
    void loadMtf(activeSymbol);
  }, [activeSymbol, timeframe, loadCandles, loadMtf]);

  // WebSocket live connection to /ws/market
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws/market`);

      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) reconnectTimer = setTimeout(connect, 3000);
      };
      ws.onerror = () => {
        setWsConnected(false);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'INIT' && Array.isArray(msg.quotes)) {
            setQuotes(msg.quotes);
          } else if (msg.type === 'QUOTES_BATCH' && Array.isArray(msg.quotes)) {
            setQuotes(msg.quotes);
          } else if (msg.type === 'QUOTE' && msg.quote) {
            const q = msg.quote as MarketQuote;
            setQuotes((prev) => {
              const idx = prev.findIndex((p) => p.symbol === q.symbol);
              if (idx === -1) return [...prev, q];
              const curr = prev[idx];
              if (
                curr.price === q.price &&
                curr.sourceTimestamp === q.sourceTimestamp &&
                curr.dataStatus === q.dataStatus
              ) {
                return prev;
              }
              const copy = [...prev];
              copy[idx] = q;
              return copy;
            });

            // Accumulate tick into the active candle if same symbol
            if (q.symbol === activeSymbolRef.current && q.price !== null) {
              const nextTs = q.sourceTimestamp ?? Date.now();
              setChartMeta((prev) => {
                if (prev.sourceTimestamp === nextTs && prev.dataStatus === q.dataStatus) {
                  return prev;
                }
                return {
                  ...prev,
                  sourceTimestamp: nextTs,
                  dataStatus: q.dataStatus,
                };
              });
              setCandles((prev) => {
                if (prev.length === 0) return prev;
                const last = prev[prev.length - 1];
                const p = q.price!;
                const nextHigh = Math.max(last.high, p);
                const nextLow = Math.min(last.low, p);
                if (last.close === p && last.high === nextHigh && last.low === nextLow) {
                  return prev;
                }
                const updated: CandleBar = {
                  ...last,
                  close: p,
                  high: nextHigh,
                  low: nextLow,
                };
                return [...prev.slice(0, -1), updated];
              });
            }
          } else if (msg.type === 'KLINE' && msg.symbol === activeSymbolRef.current && timeframeRef.current === 'M1' && msg.candle) {
            const bar = msg.candle as CandleBar;
            setCandles((prev) => {
              if (prev.length === 0) return [bar];
              const last = prev[prev.length - 1];
              if (bar.time === last.time) return [...prev.slice(0, -1), bar];
              if (bar.time > last.time) return [...prev.slice(-299), bar];
              return prev;
            });
          } else if (msg.type === 'ALERT_TRIGGERED' && msg.alert) {
            showToast(`Alert triggered: ${msg.alert.symbol} @ ${msg.price}`);
            setAlerts((prev) =>
              prev.map((a) => (a.id === msg.alert.id ? msg.alert : a))
            );
          } else if (msg.type === 'DEMO_UPDATED' && msg.demoAccount) {
            setDemoAccount(msg.demoAccount);
          }
        } catch {
          // ignore parse errors
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [showToast]);

  // Market Overview Summary
  const marketOverview = useMemo(() => {
    const total = watchlist.length;
    const liveCount = quotes.filter((q) => q.dataStatus === 'LIVE').length;
    const bullish = quotes.filter((q) => (q.changePercent24h ?? 0) > 0.1).length;
    const bearish = quotes.filter((q) => (q.changePercent24h ?? 0) < -0.1).length;
    const highVol = quotes.filter((q) => (q.volatilityPct ?? 0) >= 3.0).length;
    const sentiment =
      bullish > bearish + 1 ? 'Risk-On / Bullish' : bearish > bullish + 1 ? 'Risk-Off / Bearish' : 'Balanced';
    return { total, liveCount, bullish, bearish, highVol, sentiment };
  }, [watchlist.length, quotes]);

  // Action handlers
  const handleRunAiAnalysis = async (includeLlm: boolean) => {
    setAiLoading(true);
    try {
      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: activeSymbol, timeframe, includeLlm }),
      });
      if (res.ok) {
        const data = (await res.json()) as AiAnalysisResult;
        setAiAnalysis(data);
      }
    } finally {
      setAiLoading(false);
    }
  };

  const handleWatchlistAction = async (
    action: 'add' | 'remove' | 'toggle_favorite',
    symbol: string
  ) => {
    const res = await fetch('/api/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, symbol }),
    });
    if (res.ok) {
      const data = await res.json();
      setWatchlist(data.watchlist);
      setFavorites(data.favorites);
    }
  };

  const handleCreateAlert = async (symbol: string, price: number) => {
    const currentQuote = quotes.find((q) => q.symbol === symbol);
    const condition =
      currentQuote?.price && price < currentQuote.price ? 'BELOW' : 'ABOVE';
    const res = await fetch('/api/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol, targetPrice: price, condition }),
    });
    if (res.ok) {
      const data = await res.json();
      setAlerts(data.alerts);
      showToast(`Price alert set: ${symbol} ${condition} ${price}`);
    }
  };

  const handleDeleteAlert = async (id: string) => {
    const res = await fetch(`/api/alerts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) {
      const data = await res.json();
      setAlerts(data.alerts);
    }
  };

  const handleSaveDrawing = async (drawing: ChartDrawing) => {
    const res = await fetch('/api/drawings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(drawing),
    });
    if (res.ok) {
      const data = await res.json();
      setDrawings(data.drawings);
    }
  };

  const handleDeleteDrawing = async (id: string) => {
    const url =
      id === 'all'
        ? `/api/drawings/all?symbol=${encodeURIComponent(activeSymbol)}`
        : `/api/drawings/${encodeURIComponent(id)}`;
    const res = await fetch(url, { method: 'DELETE' });
    if (res.ok) {
      const data = await res.json();
      setDrawings(data.drawings);
    }
  };

  const activeQuote = quotes.find((q) => q.symbol === activeSymbol);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#070A10] text-slate-900 dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-8 px-4 lg:px-6 py-3 border-b border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur-md">
        {/* Zone 1: Brand Wordmark */}
        <button
          onClick={() => setView('TERMINAL')}
          className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
        >
          QUANTUM
        </button>

        {/* Zone 2: Concise Navigation Links */}
        <nav className="flex items-center gap-5 overflow-x-auto text-xs font-medium text-slate-600 dark:text-slate-400">
          {(
            [
              { id: 'TERMINAL', label: 'Terminal' },
              { id: 'SCANNER', label: 'Scanner' },
              { id: 'MULTICHART', label: 'Multi-Chart' },
              { id: 'RISK', label: 'Risk & Backtest' },
              { id: 'PROVIDERS', label: 'Providers' },
            ] as const
          ).map((nav) => (
            <button
              key={nav.id}
              onClick={() => setView(nav.id)}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                view === nav.id
                  ? 'border-sky-500 text-slate-900 dark:text-white font-semibold'
                  : 'border-transparent hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {nav.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Single Primary Status / Theme Action */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden md:flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {wsConnected ? (
              <Wifi className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-rose-500" />
            )}
            <span>{wsConnected ? 'STREAM LIVE' : 'RECONNECTING'}</span>
            <span>·</span>
            <span>{utcNow} UTC</span>
          </div>
          <button
            onClick={() => setDarkMode((d) => !d)}
            aria-label="Toggle Dark or Light Mode"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-sky-500/60 transition-colors shrink-0"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Non-blocking Live Toast */}
      {toastMsg && (
        <div className="fixed bottom-4 right-4 z-50 px-4 py-2.5 rounded-lg border border-sky-500/40 bg-white dark:bg-[#0F1420] shadow-lg text-xs font-medium text-slate-900 dark:text-white">
          {toastMsg}
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 p-3 lg:p-4 max-w-[1680px] w-full mx-auto space-y-3">
        {view === 'TERMINAL' && (
          <>
            {/* Market Overview Strip */}
            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] text-xs">
              <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
                <div>
                  <span className="font-sans text-slate-500">Instruments </span>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {marketOverview.total}
                  </span>
                </div>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <div>
                  <span className="font-sans text-slate-500">Live Feeds </span>
                  <span className="font-semibold text-emerald-500">
                    {marketOverview.liveCount}
                  </span>
                </div>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <div>
                  <span className="font-sans text-slate-500">Bullish </span>
                  <span className="font-semibold text-emerald-500">
                    {marketOverview.bullish}
                  </span>
                </div>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <div>
                  <span className="font-sans text-slate-500">Bearish </span>
                  <span className="font-semibold text-rose-500">
                    {marketOverview.bearish}
                  </span>
                </div>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <div>
                  <span className="font-sans text-slate-500">High Volatility </span>
                  <span className="font-semibold text-amber-500">
                    {marketOverview.highVol}
                  </span>
                </div>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Sentiment: <span className="font-semibold text-slate-900 dark:text-white">{marketOverview.sentiment}</span>
              </div>
            </div>

            {/* 3-Column Trading Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
              <div className="lg:col-span-3">
                <WatchlistPanel
                  watchlist={watchlist}
                  favorites={favorites}
                  quotes={quotes}
                  activeSymbol={activeSymbol}
                  onSelectSymbol={setActiveSymbol}
                  onWatchlistAction={(a, s) => void handleWatchlistAction(a, s)}
                  onQuickAlert={(s, p) => void handleCreateAlert(s, p)}
                />
              </div>

              <div className="lg:col-span-6">
                <QuantumChart
                  symbolSpec={activeSpec}
                  timeframe={timeframe}
                  onTimeframeChange={setTimeframe}
                  chartType={chartType}
                  onChartTypeChange={setChartType}
                  candles={candles}
                  provider={chartMeta.provider}
                  dataStatus={chartMeta.dataStatus}
                  latencyMs={chartMeta.latencyMs}
                  sourceTimestamp={chartMeta.sourceTimestamp}
                  quality={chartMeta.quality}
                  errorMsg={chartMeta.error}
                  loading={chartLoading}
                  darkMode={darkMode}
                  indicators={indicators}
                  onIndicatorsChange={setIndicators}
                  drawings={drawings}
                  onSaveDrawing={(d) => void handleSaveDrawing(d)}
                  onDeleteDrawing={(id) => void handleDeleteDrawing(id)}
                  onCreateAlertAtPrice={(price) => void handleCreateAlert(activeSymbol, price)}
                  alerts={alerts}
                  tradeLevels={tradeLevels}
                  onOpenProviders={() => setView('PROVIDERS')}
                />
              </div>

              <div className="lg:col-span-3">
                <AiAndMtfPanel
                  symbolSpec={activeSpec}
                  timeframe={timeframe}
                  aiAnalysis={aiAnalysis}
                  aiLoading={aiLoading}
                  onRunAiAnalysis={(inc) => void handleRunAiAnalysis(inc)}
                  mtfRows={mtfRows}
                  mtfComposite={mtfComposite}
                  mtfLoading={mtfLoading}
                  onRefreshMtf={() => void loadMtf(activeSymbol)}
                  onPlotLevels={(entry, sl, tp) => {
                    setTradeLevels({ entry, stopLoss: sl, takeProfit: tp });
                    showToast(`Plotted Entry / SL / TP reference lines on ${activeSymbol}`);
                  }}
                  onSendToTicket={(side, sl, tp) => {
                    setTradingMode('DEMO');
                    setPresetTicket({ side, sl, tp, seq: Date.now() });
                    showToast(`Loaded ${side} setup into Demo Order Ticket`);
                  }}
                />
              </div>
            </div>

            {/* Bottom Trading & Telemetry Panel */}
            <TradingBottomPanel
              mode={tradingMode}
              onModeChange={setTradingMode}
              liveGatewayEnabled={liveGatewayEnabled}
              onToggleLiveGateway={async (enabled, confirmToken) => {
                const res = await fetch('/api/gateway/live-toggle', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ enabled, explicitConfirmation: confirmToken }),
                });
                if (res.ok) {
                  const data = await res.json();
                  setLiveGatewayEnabled(data.liveGatewayEnabled);
                }
              }}
              activeSpec={activeSpec}
              activeQuote={activeQuote}
              quotes={quotes}
              demoAccount={demoAccount}
              alerts={alerts}
              presetTicket={presetTicket}
              onPlaceDemoOrder={async (payload) => {
                const res = await fetch('/api/demo/order', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Order rejected');
                setDemoAccount(data.demoAccount);
                showToast(`Demo ${payload.type} ${payload.side} ${payload.lots} ${payload.symbol} submitted`);
              }}
              onClosePosition={async (id) => {
                const res = await fetch(`/api/demo/positions/${encodeURIComponent(id)}/close`, {
                  method: 'POST',
                });
                if (res.ok) {
                  const data = await res.json();
                  setDemoAccount(data.demoAccount);
                }
              }}
              onCancelOrder={async (id) => {
                const res = await fetch(`/api/demo/orders/${encodeURIComponent(id)}`, {
                  method: 'DELETE',
                });
                if (res.ok) {
                  const data = await res.json();
                  setDemoAccount(data.demoAccount);
                }
              }}
              onResetDemo={async () => {
                const res = await fetch('/api/demo/reset', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ initialBalance: 10000 }),
                });
                if (res.ok) {
                  const data = await res.json();
                  setDemoAccount(data.demoAccount);
                  showToast('Demo account reset to $10,000.00');
                }
              }}
              onDeleteAlert={handleDeleteAlert}
            />
          </>
        )}

        {view === 'SCANNER' && (
          <ScannerView
            onOpenChart={(sym) => {
              setActiveSymbol(sym);
              setView('TERMINAL');
            }}
          />
        )}

        {view === 'MULTICHART' && (
          <MultiChartView
            watchlist={watchlist}
            darkMode={darkMode}
            alerts={alerts}
            onOpenProviders={() => setView('PROVIDERS')}
          />
        )}

        {view === 'RISK' && (
          <RiskAndBacktestView
            watchlist={watchlist}
            quotes={quotes}
            activeSymbol={activeSymbol}
          />
        )}

        {view === 'PROVIDERS' && (
          <ProvidersAndAlertsView
            providers={providers}
            routing={routing}
            notifications={notifications}
            onUpdateProvider={async (id, payload) => {
              const res = await fetch(`/api/providers/${id}/config`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
              });
              if (res.ok) {
                const data = await res.json();
                setProviders(data.providers);
                void loadBootstrap();
              }
            }}
            onTestProvider={async (id) => {
              const res = await fetch(`/api/providers/${id}/test`, { method: 'POST' });
              const data = await res.json();
              if (data.providers) setProviders(data.providers);
              return { ok: Boolean(data.ok), message: String(data.message || '') };
            }}
            onUpdateRouting={async (nextRouting) => {
              setRouting(nextRouting);
              await fetch('/api/providers/routing', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(nextRouting),
              });
            }}
            onUpdateNotifications={async (payload) => {
              const res = await fetch('/api/notifications/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
              });
              if (res.ok) {
                const data = await res.json();
                setNotifications(data);
              } else {
                const err = await res.json();
                showToast(err.error || 'Failed to save notification settings');
              }
            }}
            onTestNotification={async (channel) => {
              const res = await fetch('/api/notifications/test', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ channel }),
              });
              const data = await res.json();
              if (data.logs) {
                setNotifications((prev) => ({ ...prev, logs: data.logs }));
              }
              showToast(`Dispatched ${channel} test message`);
            }}
            onApifySyncSuccess={(payload) => {
              if (payload.watchlist) setWatchlist(payload.watchlist);
              if (payload.quotes) setQuotes(payload.quotes);
              if (payload.providers) setProviders(payload.providers);
              showToast(
                `Synced ${payload.tickersRequested.join(', ')} from Apify Yahoo Finance`
              );
            }}
            onOpenSymbolChart={(sym, tf) => {
              setActiveSymbol(sym);
              if (tf) setTimeframe(tf);
              setView('TERMINAL');
            }}
          />
        )}
      </main>
    </div>
  );
}
