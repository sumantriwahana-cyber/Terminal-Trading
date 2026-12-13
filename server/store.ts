import fs from 'node:fs';
import path from 'node:path';
import type {
  ChartDrawing,
  DemoAccountState,
  PriceAlert,
  ProviderId,
  ProviderRoutingConfig,
} from '../src/types/trading.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'terminal-state.json');

export interface NotificationChannelConfig {
  telegramEnabled: boolean;
  discordEnabled: boolean;
  notifyOnPriceAlerts: boolean;
  notifyOnAiSignals: boolean;
  minAiConfidence: number;
}

export interface NotificationDispatchLog {
  id: string;
  channel: 'TELEGRAM' | 'DISCORD';
  eventType: 'PRICE_ALERT' | 'AI_SIGNAL' | 'TEST';
  symbol: string;
  message: string;
  status: 'DELIVERED' | 'FAILED' | 'QUEUED';
  attempts: number;
  error?: string;
  timestamp: number;
}

export interface ProviderRuntimeRecord {
  enabled: boolean;
  usedMinute: number;
  minuteWindowStart: number;
  usedDay: number;
  dayKey: string;
  lastUpdate: number | null;
  latencyMs: number | null;
  connectionStatus: 'CONNECTED' | 'DEGRADED' | 'DISCONNECTED' | 'NOT_CONFIGURED';
  errorLogs: Array<{ timestamp: number; message: string }>;
}

export interface TerminalPersistedState {
  watchlist: string[];
  favorites: string[];
  alerts: PriceAlert[];
  drawings: ChartDrawing[];
  routing: ProviderRoutingConfig;
  providerRecords: Record<ProviderId, ProviderRuntimeRecord>;
  demoAccount: DemoAccountState;
  notificationConfig: NotificationChannelConfig;
  notificationLogs: NotificationDispatchLog[];
  liveGatewayEnabled: boolean;
}

const todayKey = () => new Date().toISOString().slice(0, 10);

function createDefaultState(): TerminalPersistedState {
  const nowMin = Date.now();
  const day = todayKey();
  return {
    watchlist: [
      'XAUUSD',
      'XAGUSD',
      'BTCUSDT',
      'ETHUSDT',
      'BNBUSDT',
      'SOLUSDT',
      'XRPUSDT',
      'DOGEUSDT',
      'ADAUSDT',
      'EURUSD',
      'GBPUSD',
      'USDJPY',
      'AUDUSD',
      'NZDUSD',
      'USDCAD',
      'USDCHF',
      'EURJPY',
      'GBPJPY',
      'EURGBP',
      'NAS100',
      'US30',
      'US500',
      'GER40',
      'UK100',
      'USOIL',
      'UKOIL',
      'NATGAS',
      'MSFT',
      'AMZN',
      'AAPL',
      'NVDA',
    ],
    favorites: ['XAUUSD', 'BTCUSDT', 'ETHUSDT', 'EURUSD', 'MSFT', 'AMZN'],
    alerts: [],
    drawings: [],
    routing: {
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
    },
    providerRecords: {
      binance: {
        enabled: true,
        usedMinute: 0,
        minuteWindowStart: nowMin,
        usedDay: 0,
        dayKey: day,
        lastUpdate: null,
        latencyMs: null,
        connectionStatus: 'DISCONNECTED',
        errorLogs: [],
      },
      yahoo: {
        enabled: true,
        usedMinute: 0,
        minuteWindowStart: nowMin,
        usedDay: 0,
        dayKey: day,
        lastUpdate: null,
        latencyMs: null,
        connectionStatus: 'CONNECTED',
        errorLogs: [],
      },
      twelvedata: {
        enabled: true,
        usedMinute: 0,
        minuteWindowStart: nowMin,
        usedDay: 0,
        dayKey: day,
        lastUpdate: null,
        latencyMs: null,
        connectionStatus: 'NOT_CONFIGURED',
        errorLogs: [],
      },
      alphavantage: {
        enabled: true,
        usedMinute: 0,
        minuteWindowStart: nowMin,
        usedDay: 0,
        dayKey: day,
        lastUpdate: null,
        latencyMs: null,
        connectionStatus: 'NOT_CONFIGURED',
        errorLogs: [],
      },
      finnhub: {
        enabled: true,
        usedMinute: 0,
        minuteWindowStart: nowMin,
        usedDay: 0,
        dayKey: day,
        lastUpdate: null,
        latencyMs: null,
        connectionStatus: 'NOT_CONFIGURED',
        errorLogs: [],
      },
      oanda: {
        enabled: true,
        usedMinute: 0,
        minuteWindowStart: nowMin,
        usedDay: 0,
        dayKey: day,
        lastUpdate: null,
        latencyMs: null,
        connectionStatus: 'NOT_CONFIGURED',
        errorLogs: [],
      },
      apify: {
        enabled: true,
        usedMinute: 0,
        minuteWindowStart: nowMin,
        usedDay: 0,
        dayKey: day,
        lastUpdate: null,
        latencyMs: null,
        connectionStatus: 'NOT_CONFIGURED',
        errorLogs: [],
      },
    },
    demoAccount: {
      accountCurrency: 'USD',
      initialBalance: 10000,
      balance: 10000,
      leverage: 100,
      positions: [],
      orders: [],
      history: [],
      simSpreadEnabled: true,
      simSlippagePips: 0.2,
    },
    notificationConfig: {
      telegramEnabled: false,
      discordEnabled: false,
      notifyOnPriceAlerts: true,
      notifyOnAiSignals: true,
      minAiConfidence: 65,
    },
    notificationLogs: [],
    liveGatewayEnabled: false,
  };
}

let cachedState: TerminalPersistedState | null = null;

export function getState(): TerminalPersistedState {
  if (cachedState) return cachedState;
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as Partial<TerminalPersistedState>;
      const def = createDefaultState();
      cachedState = {
        ...def,
        ...parsed,
        routing: {
          ...def.routing,
          ...(parsed.routing ?? {}),
          primaryByCategory: {
            ...def.routing.primaryByCategory,
            ...(parsed.routing?.primaryByCategory ?? {}),
          },
          secondaryByCategory: {
            ...def.routing.secondaryByCategory,
            ...(parsed.routing?.secondaryByCategory ?? {}),
          },
        },
        providerRecords: { ...def.providerRecords, ...(parsed.providerRecords ?? {}) },
        demoAccount: { ...def.demoAccount, ...(parsed.demoAccount ?? {}) },
        notificationConfig: { ...def.notificationConfig, ...(parsed.notificationConfig ?? {}) },
      };
      return cachedState;
    }
  } catch {
    // fallback to default
  }
  cachedState = createDefaultState();
  persistState();
  return cachedState;
}

export function persistState(): void {
  if (!cachedState) return;
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cachedState, null, 2));
    fs.renameSync(tmp, STATE_FILE);
  } catch {
    // ignore disk errors in read-only environments
  }
}

export function recordProviderUsage(
  provider: ProviderId,
  latencyMs: number | null,
  status: ProviderRuntimeRecord['connectionStatus'],
  errorMessage?: string
): void {
  const st = getState();
  const rec = st.providerRecords[provider];
  const now = Date.now();
  const day = todayKey();
  if (now - rec.minuteWindowStart >= 60_000) {
    rec.minuteWindowStart = now;
    rec.usedMinute = 0;
  }
  if (rec.dayKey !== day) {
    rec.dayKey = day;
    rec.usedDay = 0;
  }
  rec.usedMinute += 1;
  rec.usedDay += 1;
  rec.lastUpdate = now;
  if (latencyMs !== null) rec.latencyMs = latencyMs;
  rec.connectionStatus = status;
  if (errorMessage) {
    rec.errorLogs = [{ timestamp: now, message: errorMessage }, ...rec.errorLogs].slice(0, 25);
  }
}
