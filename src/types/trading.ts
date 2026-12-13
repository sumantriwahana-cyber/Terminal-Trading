export type MarketCategory = 'METALS' | 'FOREX' | 'CRYPTO' | 'INDICES' | 'ENERGY' | 'STOCKS';

export type ProviderId =
  | 'binance'
  | 'yahoo'
  | 'twelvedata'
  | 'alphavantage'
  | 'finnhub'
  | 'oanda'
  | 'apify';

export type DataStatus =
  | 'LIVE'
  | 'DELAYED'
  | 'STALE'
  | 'DISCONNECTED'
  | 'NOT_CONFIGURED';

export type Timeframe =
  | 'M1'
  | 'M2'
  | 'M3'
  | 'M5'
  | 'M10'
  | 'M15'
  | 'M30'
  | 'H1'
  | 'H2'
  | 'H4'
  | 'H6'
  | 'H8'
  | 'D1'
  | 'W1'
  | 'MN1';

export type ChartType =
  | 'candlestick'
  | 'hollow'
  | 'bar'
  | 'line'
  | 'area'
  | 'baseline'
  | 'heikin_ashi';

export type TradingMode = 'ANALYSIS' | 'DEMO' | 'LIVE_GATEWAY';

export interface SymbolSpec {
  id: string; // Canonical symbol, e.g., XAUUSD, BTCUSDT, EURUSD
  displayName: string;
  category: MarketCategory;
  baseCurrency: string;
  quoteCurrency: string;
  digits: number;
  pipSize: number;
  contractSize: number; // Units per 1.00 standard lot (e.g. 100 for XAUUSD, 100000 for Forex, 1 for BTCUSDT)
  minLot: number;
  lotStep: number;
  defaultLeverage: number;
  commissionPerLot: number; // USD per round lot
  swapLong: number;
  swapShort: number;
  providers: {
    binance?: string;
    yahoo?: string;
    twelvedata?: string;
    alphavantage?: { from: string; to: string; fn?: string };
    finnhub?: string;
    oanda?: string;
    apify?: string;
  };
}

export interface CandleBar {
  time: number; // UTC unix timestamp in seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closed?: boolean;
}

export interface DataQualityReport {
  duplicatesRemoved: number;
  invalidOhlcFixed: number;
  missingBarsDetected: number;
  outliersFlagged: number;
  verifiedAt: number;
}

export interface MarketQuote {
  symbol: string;
  provider: ProviderId | null;
  sourceSymbol?: string;
  price: number | null;
  bid: number | null;
  ask: number | null;
  spread: number | null;
  change24h: number | null;
  changePercent24h: number | null;
  high24h: number | null;
  low24h: number | null;
  volume24h: number | null;
  volatilityPct: number | null;
  sourceTimestamp: number | null;
  receiveTimestamp: number;
  latencyMs: number | null;
  dataStatus: DataStatus;
  error?: string;
}

export interface OrderBookLevel {
  price: number;
  quantity: number;
  total: number;
}

export interface OrderBookSnapshot {
  symbol: string;
  provider: ProviderId;
  timestamp: number;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
}

export interface RecentTrade {
  id: string;
  price: number;
  quantity: number;
  time: number;
  isBuyerMaker: boolean;
}

export interface CandleFeedResponse {
  symbol: string;
  timeframe: Timeframe;
  provider: ProviderId | null;
  sourceSymbol?: string;
  candles: CandleBar[];
  dataStatus: DataStatus;
  latencyMs: number | null;
  sourceTimestamp: number | null;
  receiveTimestamp: number;
  quality: DataQualityReport;
  error?: string;
}

export interface ProviderStatusInfo {
  id: ProviderId;
  name: string;
  website: string;
  enabled: boolean;
  requiresKey: boolean;
  requiresSecret: boolean;
  configured: boolean;
  keySource: 'public' | 'env' | 'vault' | 'none';
  maskedKey: string | null;
  hasSecret: boolean;
  connectionStatus: 'CONNECTED' | 'DEGRADED' | 'DISCONNECTED' | 'NOT_CONFIGURED';
  dataStatus: DataStatus;
  rateLimit: {
    usedMinute: number;
    limitMinute: number;
    usedDay: number;
    limitDay: number;
  };
  lastUpdate: number | null;
  latencyMs: number | null;
  supportedCategories: MarketCategory[];
  supportedTimeframes: Timeframe[];
  errorLogs: Array<{ timestamp: number; message: string }>;
}

export interface ProviderRoutingConfig {
  primaryByCategory: Record<MarketCategory, ProviderId>;
  secondaryByCategory: Record<MarketCategory, ProviderId | null>;
  autoFailover: boolean;
  manualSymbolOverride: Record<string, ProviderId>;
}

export type IndicatorType =
  | 'EMA'
  | 'SMA'
  | 'WMA'
  | 'HMA'
  | 'VWAP'
  | 'PSAR'
  | 'ICHIMOKU'
  | 'SUPERTREND'
  | 'BB'
  | 'KC'
  | 'RSI'
  | 'MACD'
  | 'STOCH'
  | 'CCI'
  | 'WILLR'
  | 'ROC'
  | 'ATR'
  | 'STDDEV'
  | 'VOLUME'
  | 'OBV'
  | 'MFI';

export interface IndicatorConfig {
  id: string;
  type: IndicatorType;
  label: string;
  pane: 'overlay' | 'separate';
  visible: boolean;
  color: string;
  secondaryColor?: string;
  tertiaryColor?: string;
  lineWidth: number;
  params: Record<string, number>;
}

export type DrawingToolType = 'cursor' | 'hline' | 'trendline' | 'rectangle' | 'fib' | 'alert';

export interface ChartDrawing {
  id: string;
  symbol: string;
  type: Exclude<DrawingToolType, 'cursor'>;
  color: string;
  label?: string;
  p1: { time: number; price: number };
  p2?: { time: number; price: number };
}

export type TrendClassification =
  | 'Strong Bullish'
  | 'Bullish'
  | 'Neutral'
  | 'Bearish'
  | 'Strong Bearish';

export interface MtfRow {
  timeframe: Timeframe;
  trend: TrendClassification;
  score: number; // -100 to +100
  emaAlignment: string;
  emaSlope: 'Rising' | 'Flat' | 'Falling';
  adx: number | null;
  rsi: number | null;
  macdHist: number | null;
  atr: number | null;
  closedBars: number;
  dataStatus: DataStatus;
}

export type SignalAction = 'BUY' | 'SELL' | 'WAIT';

export interface AiAnalysisResult {
  symbol: string;
  timeframe: Timeframe;
  provider: ProviderId | null;
  dataStatus: DataStatus;
  signal: SignalAction;
  signalStrength: 'Strong' | 'Moderate' | 'Weak' | 'None';
  confidenceScore: number; // 0-100 calibrated against backtest hit rate
  historicalCalibrationNote: string;
  trendDirection: TrendClassification;
  marketRegime:
    | 'Trending Bullish'
    | 'Trending Bearish'
    | 'Ranging'
    | 'High-Volatility Expansion'
    | 'Compression'
    | 'Insufficient Data';
  momentumState: string;
  volatilityState: string;
  entryRef: number | null;
  slRef: number | null;
  tpRef: number | null;
  riskRewardRatio: number | null;
  invalidationLevel: number | null;
  supportLevels: number[];
  resistanceLevels: number[];
  supportingIndicators: Array<{ name: string; value: string; bias: 'Bullish' | 'Bearish' | 'Neutral' }>;
  mlFeatures: {
    zScore20: number;
    atrPct: number;
    rsi14: number;
    adx14: number;
    emaStackScore: number;
    backtestSampleWinRate: number | null;
  };
  llmExplanation: string | null;
  llmProviderStatus: 'READY' | 'UNAVAILABLE' | 'LOADING' | 'ERROR';
  llmError?: string;
  analysisTimestamp: number;
  blockedReason?: string;
}

export interface ScannerMatch {
  symbol: string;
  category: MarketCategory;
  provider: ProviderId | null;
  dataStatus: DataStatus;
  price: number | null;
  changePercent24h: number | null;
  rsi14: number | null;
  adx14: number | null;
  atrPct: number | null;
  volumeRatio: number | null;
  trend: TrendClassification;
  signals: string[]; // e.g. ['Bullish Trend', 'EMA Cross', 'Volume Spike']
  updatedAt: number;
}

export interface PriceAlert {
  id: string;
  symbol: string;
  targetPrice: number;
  condition: 'ABOVE' | 'BELOW';
  active: boolean;
  triggeredAt: number | null;
  createdAt: number;
  note?: string;
}

export type OrderSide = 'BUY' | 'SELL';
export type OrderType = 'MARKET' | 'LIMIT' | 'STOP';

export interface DemoOrder {
  id: string;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  lots: number;
  requestedPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  status: 'PENDING' | 'FILLED' | 'CANCELLED';
  createdAt: number;
}

export interface DemoPosition {
  id: string;
  symbol: string;
  side: OrderSide;
  lots: number;
  openPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  commission: number;
  swap: number;
  slippageApplied: number;
  openedAt: number;
  provider: ProviderId | null;
}

export interface TradeHistoryRecord {
  id: string;
  symbol: string;
  side: OrderSide;
  lots: number;
  openPrice: number;
  closePrice: number;
  commission: number;
  swap: number;
  realizedPnl: number;
  closeReason: 'MANUAL' | 'STOP_LOSS' | 'TAKE_PROFIT' | 'MARGIN_CALL';
  openedAt: number;
  closedAt: number;
}

export interface DemoAccountState {
  accountCurrency: 'USD' | 'EUR' | 'GBP';
  initialBalance: number;
  balance: number;
  leverage: number;
  positions: DemoPosition[];
  orders: DemoOrder[];
  history: TradeHistoryRecord[];
  simSpreadEnabled: boolean;
  simSlippagePips: number;
}
