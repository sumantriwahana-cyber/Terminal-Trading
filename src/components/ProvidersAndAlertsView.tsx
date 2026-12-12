import React, { useState } from 'react';
import { BellRing, CheckCircle2, KeyRound, Send, Server, ShieldCheck } from 'lucide-react';
import type {
  MarketCategory,
  ProviderId,
  ProviderRoutingConfig,
  ProviderStatusInfo,
} from '../types/trading.ts';

interface NotificationSummary {
  config: {
    telegramEnabled: boolean;
    discordEnabled: boolean;
    notifyOnPriceAlerts: boolean;
    notifyOnAiSignals: boolean;
    minAiConfidence: number;
  };
  telegramConfigured: boolean;
  discordConfigured: boolean;
  maskedTelegramToken: string | null;
  maskedDiscordUrl: string | null;
  logs: Array<{
    id: string;
    channel: 'TELEGRAM' | 'DISCORD';
    eventType: string;
    symbol: string;
    message: string;
    status: string;
    attempts: number;
    error?: string;
    timestamp: number;
  }>;
}

interface ProvidersAndAlertsViewProps {
  providers: ProviderStatusInfo[];
  routing: ProviderRoutingConfig;
  notifications: NotificationSummary;
  onUpdateProvider: (id: ProviderId, payload: { enabled?: boolean; apiKey?: string; apiSecret?: string }) => Promise<void>;
  onTestProvider: (id: ProviderId) => Promise<{ ok: boolean; message: string }>;
  onUpdateRouting: (routing: ProviderRoutingConfig) => Promise<void>;
  onUpdateNotifications: (payload: Record<string, unknown>) => Promise<void>;
  onTestNotification: (channel: 'TELEGRAM' | 'DISCORD') => Promise<void>;
}

const CATEGORIES: MarketCategory[] = ['METALS', 'FOREX', 'CRYPTO', 'INDICES', 'ENERGY'];

export const ProvidersAndAlertsView: React.FC<ProvidersAndAlertsViewProps> = ({
  providers,
  routing,
  notifications,
  onUpdateProvider,
  onTestProvider,
  onUpdateRouting,
  onUpdateNotifications,
  onTestNotification,
}) => {
  const [keyDrafts, setKeyDrafts] = useState<Record<string, { apiKey: string; apiSecret: string }>>({});
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [testingId, setTestingId] = useState<string | null>(null);

  const [tgToken, setTgToken] = useState('');
  const [tgChatId, setTgChatId] = useState('');
  const [discordUrl, setDiscordUrl] = useState('');
  const [notifMsg, setNotifMsg] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      {/* Section 1: Multi-Provider Data Engine */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17]">
          <div>
            <div className="flex items-center gap-2">
              <Server className="w-4 h-4 text-sky-500" />
              <h1 className="text-base font-semibold text-slate-900 dark:text-white">
                Data Provider Manager & Failover Routing
              </h1>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Provider keys are AES-256-GCM encrypted at rest on the backend and never exposed to the browser.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={routing.autoFailover}
              onChange={(e) =>
                void onUpdateRouting({ ...routing, autoFailover: e.target.checked })
              }
              className="rounded border-slate-400"
            />
            <span>Automatic Secondary Failover</span>
          </label>
        </div>

        {/* Primary / Secondary Routing Matrix */}
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17]">
          <h2 className="text-xs font-semibold text-slate-900 dark:text-white mb-3">
            Category Provider Priority (Single-Source Candle Integrity)
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            {CATEGORIES.map((cat) => (
              <div key={cat} className="space-y-2 p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                <div className="font-mono font-semibold text-slate-900 dark:text-white">{cat}</div>
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-500">Primary</span>
                  <select
                    value={routing.primaryByCategory[cat]}
                    onChange={(e) =>
                      void onUpdateRouting({
                        ...routing,
                        primaryByCategory: {
                          ...routing.primaryByCategory,
                          [cat]: e.target.value as ProviderId,
                        },
                      })
                    }
                    className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-500">Secondary</span>
                  <select
                    value={routing.secondaryByCategory[cat] ?? ''}
                    onChange={(e) =>
                      void onUpdateRouting({
                        ...routing,
                        secondaryByCategory: {
                          ...routing.secondaryByCategory,
                          [cat]: (e.target.value || null) as ProviderId | null,
                        },
                      })
                    }
                    className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                  >
                    <option value="">None</option>
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </label>
              </div>
            ))}
          </div>
        </div>

        {/* Provider Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {providers.map((prov) => {
            const draft = keyDrafts[prov.id] ?? { apiKey: '', apiSecret: '' };
            const testRes = testResults[prov.id];
            return (
              <div
                key={prov.id}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] space-y-3 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        {prov.name}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        · {prov.connectionStatus}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {prov.supportedCategories.join(' / ')} · {prov.keySource === 'public' ? 'Public Market API' : prov.configured ? `Key stored (${prov.keySource}: ${prov.maskedKey})` : 'Not Configured'}
                    </div>
                  </div>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prov.enabled}
                      onChange={(e) => void onUpdateProvider(prov.id, { enabled: e.target.checked })}
                    />
                    <span className="text-[11px]">Enabled</span>
                  </label>
                </div>

                {/* Telemetry */}
                <div className="grid grid-cols-3 gap-2 py-2 border-y border-slate-100 dark:border-slate-800/70 font-mono tabular-nums text-[11px]">
                  <div>
                    <div className="text-slate-400 font-sans">Rate Usage</div>
                    <div className="text-slate-900 dark:text-white">
                      {prov.rateLimit.usedMinute}/{prov.rateLimit.limitMinute}m · {prov.rateLimit.usedDay}/{prov.rateLimit.limitDay}d
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 font-sans">Latency</div>
                    <div className="text-slate-900 dark:text-white">
                      {prov.latencyMs !== null ? `${prov.latencyMs} ms` : '--'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 font-sans">Last Update</div>
                    <div className="text-slate-900 dark:text-white">
                      {prov.lastUpdate ? new Date(prov.lastUpdate).toISOString().slice(11, 19) : '--'}
                    </div>
                  </div>
                </div>

                {/* API Key Input for Keyed Providers */}
                {prov.requiresKey && (
                  <div className="space-y-2">
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={draft.apiKey}
                        onChange={(e) =>
                          setKeyDrafts((prev) => ({
                            ...prev,
                            [prov.id]: { ...draft, apiKey: e.target.value },
                          }))
                        }
                        placeholder={prov.configured ? `Update key (${prov.maskedKey})` : 'Enter API Key'}
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                      />
                      {prov.requiresSecret && (
                        <input
                          type="text"
                          value={draft.apiSecret}
                          onChange={(e) =>
                            setKeyDrafts((prev) => ({
                              ...prev,
                              [prov.id]: { ...draft, apiSecret: e.target.value },
                            }))
                          }
                          placeholder="Account ID"
                          className="w-36 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                        />
                      )}
                      <button
                        onClick={async () => {
                          await onUpdateProvider(prov.id, {
                            apiKey: draft.apiKey || undefined,
                            apiSecret: draft.apiSecret || undefined,
                          });
                          setKeyDrafts((prev) => ({ ...prev, [prov.id]: { apiKey: '', apiSecret: '' } }));
                        }}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-sky-500 text-white font-medium"
                      >
                        <KeyRound className="w-3 h-3" />
                        <span>Save</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  <button
                    onClick={async () => {
                      setTestingId(prov.id);
                      const res = await onTestProvider(prov.id);
                      setTestResults((prev) => ({ ...prev, [prov.id]: res }));
                      setTestingId(null);
                    }}
                    disabled={testingId === prov.id}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-sky-500 text-slate-700 dark:text-slate-200 font-medium"
                  >
                    {testingId === prov.id ? 'Testing...' : 'Test Connection'}
                  </button>
                  {testRes && (
                    <span className={`font-mono text-[11px] ${testRes.ok ? 'text-emerald-500' : 'text-rose-500'}`}>
                      {testRes.message}
                    </span>
                  )}
                </div>

                {prov.errorLogs.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800/60 max-h-20 overflow-y-auto text-[10px] font-mono text-rose-400 space-y-0.5">
                    {prov.errorLogs.slice(0, 3).map((l, idx) => (
                      <div key={idx}>
                        [{new Date(l.timestamp).toISOString().slice(11, 19)}] {l.message}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Section 2: Telegram & Discord Signal Notification Dispatch */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17] space-y-4 text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BellRing className="w-4 h-4 text-sky-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Real-Time Alert Dispatch (Telegram Bot & Discord Webhook)
            </h2>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-emerald-500">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Background Retry Queue Active</span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Telegram */}
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900 dark:text-white">Telegram Bot Dispatch</span>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifications.config.telegramEnabled}
                  onChange={(e) =>
                    void onUpdateNotifications({ telegramEnabled: e.target.checked })
                  }
                />
                <span>Enabled</span>
              </label>
            </div>
            <input
              type="password"
              value={tgToken}
              onChange={(e) => setTgToken(e.target.value)}
              placeholder={
                notifications.telegramConfigured
                  ? `Bot Token stored (${notifications.maskedTelegramToken})`
                  : 'Telegram Bot Token (e.g. 123456:ABC-DEF...)'
              }
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={tgChatId}
                onChange={(e) => setTgChatId(e.target.value)}
                placeholder="Chat ID (e.g. -100123456789)"
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
              <button
                onClick={async () => {
                  await onUpdateNotifications({
                    telegramBotToken: tgToken || undefined,
                    telegramChatId: tgChatId || undefined,
                    telegramEnabled: true,
                  });
                  setTgToken('');
                  setNotifMsg('Telegram credentials saved securely.');
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-sky-500 text-white font-medium"
              >
                Save
              </button>
              <button
                onClick={() => void onTestNotification('TELEGRAM')}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-sky-500"
              >
                <Send className="w-3 h-3" />
                <span>Test</span>
              </button>
            </div>
          </div>

          {/* Discord */}
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900 dark:text-white">Discord Webhook Dispatch</span>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifications.config.discordEnabled}
                  onChange={(e) =>
                    void onUpdateNotifications({ discordEnabled: e.target.checked })
                  }
                />
                <span>Enabled</span>
              </label>
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={discordUrl}
                onChange={(e) => setDiscordUrl(e.target.value)}
                placeholder={
                  notifications.discordConfigured
                    ? `Webhook stored (${notifications.maskedDiscordUrl})`
                    : 'https://discord.com/api/webhooks/...'
                }
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
              <button
                onClick={async () => {
                  await onUpdateNotifications({
                    discordWebhookUrl: discordUrl || undefined,
                    discordEnabled: true,
                  });
                  setDiscordUrl('');
                  setNotifMsg('Discord webhook saved securely.');
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-sky-500 text-white font-medium"
              >
                Save
              </button>
              <button
                onClick={() => void onTestNotification('DISCORD')}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-sky-500"
              >
                <Send className="w-3 h-3" />
                <span>Test</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifications.config.notifyOnPriceAlerts}
                  onChange={(e) =>
                    void onUpdateNotifications({ notifyOnPriceAlerts: e.target.checked })
                  }
                />
                <span>Dispatch Price Alerts</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifications.config.notifyOnAiSignals}
                  onChange={(e) =>
                    void onUpdateNotifications({ notifyOnAiSignals: e.target.checked })
                  }
                />
                <span>Dispatch AI Signals (Min {notifications.config.minAiConfidence}% conf)</span>
              </label>
            </div>
          </div>
        </div>

        {notifMsg && (
          <div className="flex items-center gap-1.5 text-emerald-500 text-[11px]">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{notifMsg}</span>
          </div>
        )}

        {/* Dispatch Audit Log */}
        {notifications.logs.length > 0 && (
          <div className="border-t border-slate-100 dark:border-slate-800/70 pt-3">
            <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Recent Notification Delivery Logs
            </div>
            <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60 font-mono text-[11px]">
              {notifications.logs.slice(0, 12).map((l) => (
                <div key={l.id} className="flex items-center justify-between gap-2 py-1.5">
                  <div className="truncate">
                    <span className={l.status === 'DELIVERED' ? 'text-emerald-500' : 'text-rose-500'}>
                      [{l.status}]
                    </span>{' '}
                    <span className="text-slate-500">{l.channel}</span> · {l.symbol} · {l.error || l.message}
                  </div>
                  <span className="text-slate-400 shrink-0">
                    {new Date(l.timestamp).toISOString().slice(11, 19)} UTC
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
