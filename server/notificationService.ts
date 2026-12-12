import { loadVaultSecrets } from './cryptoVault.ts';
import { getState, persistState, type NotificationDispatchLog } from './store.ts';

const ALLOWED_DISCORD_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'ptb.discord.com',
  'canary.discord.com',
]);

export function validateDiscordWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (!ALLOWED_DISCORD_HOSTS.has(parsed.hostname)) return false;
    if (!parsed.pathname.startsWith('/api/webhooks/')) return false;
    return true;
  } catch {
    return false;
  }
}

export function getNotificationCredentials(): {
  telegramBotToken: string | null;
  telegramChatId: string | null;
  discordWebhookUrl: string | null;
} {
  const vault = loadVaultSecrets();
  return {
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || vault.telegramBotToken || null,
    telegramChatId: process.env.TELEGRAM_CHAT_ID || vault.telegramChatId || null,
    discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || vault.discordWebhookUrl || null,
  };
}

async function sendTelegramMessage(token: string, chatId: string, text: string): Promise<void> {
  const url = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Telegram HTTP ${res.status}: ${body.slice(0, 140)}`);
  }
}

async function sendDiscordMessage(webhookUrl: string, title: string, message: string): Promise<void> {
  if (!validateDiscordWebhookUrl(webhookUrl)) {
    throw new Error('Invalid Discord webhook URL (must be https://discord.com/api/webhooks/...)');
  }
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'QUANTUM AI Terminal',
      embeds: [
        {
          title,
          description: message,
          color: 0x0ea5e9,
          timestamp: new Date().toISOString(),
        },
      ],
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Discord HTTP ${res.status}: ${body.slice(0, 140)}`);
  }
}

interface QueueJob {
  id: string;
  channel: 'TELEGRAM' | 'DISCORD';
  eventType: NotificationDispatchLog['eventType'];
  symbol: string;
  title: string;
  message: string;
  attempts: number;
}

const dispatchQueue: QueueJob[] = [];
let workerBusy = false;

async function processQueue(): Promise<void> {
  if (workerBusy || dispatchQueue.length === 0) return;
  workerBusy = true;
  const st = getState();

  while (dispatchQueue.length > 0) {
    const job = dispatchQueue.shift()!;
    job.attempts += 1;
    const creds = getNotificationCredentials();
    let ok = false;
    let errorMsg: string | undefined;

    try {
      if (job.channel === 'TELEGRAM') {
        if (!creds.telegramBotToken || !creds.telegramChatId) {
          throw new Error('Telegram Bot Token or Chat ID not configured');
        }
        await sendTelegramMessage(
          creds.telegramBotToken,
          creds.telegramChatId,
          `<b>${job.title}</b>\n${job.message}`
        );
        ok = true;
      } else {
        if (!creds.discordWebhookUrl) {
          throw new Error('Discord Webhook URL not configured');
        }
        await sendDiscordMessage(creds.discordWebhookUrl, job.title, job.message);
        ok = true;
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Delivery failed';
    }

    if (!ok && job.attempts < 3) {
      setTimeout(() => {
        dispatchQueue.push(job);
        void processQueue();
      }, 1500 * job.attempts);
    } else {
      const log: NotificationDispatchLog = {
        id: job.id,
        channel: job.channel,
        eventType: job.eventType,
        symbol: job.symbol,
        message: job.message,
        status: ok ? 'DELIVERED' : 'FAILED',
        attempts: job.attempts,
        error: errorMsg,
        timestamp: Date.now(),
      };
      st.notificationLogs = [log, ...st.notificationLogs].slice(0, 50);
      persistState();
    }
  }

  workerBusy = false;
}

export async function dispatchNotification(params: {
  eventType: NotificationDispatchLog['eventType'];
  symbol: string;
  title: string;
  message: string;
  channels?: Array<'TELEGRAM' | 'DISCORD'>;
}): Promise<{ queued: number; results?: NotificationDispatchLog[] }> {
  const st = getState();
  const cfg = st.notificationConfig;
  const targets =
    params.channels ??
    ([
      cfg.telegramEnabled ? 'TELEGRAM' : null,
      cfg.discordEnabled ? 'DISCORD' : null,
    ].filter(Boolean) as Array<'TELEGRAM' | 'DISCORD'>);

  if (targets.length === 0) {
    return { queued: 0 };
  }

  for (const channel of targets) {
    dispatchQueue.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      channel,
      eventType: params.eventType,
      symbol: params.symbol,
      title: params.title,
      message: params.message,
      attempts: 0,
    });
  }

  if (params.eventType === 'TEST') {
    await processQueue();
    return { queued: targets.length, results: st.notificationLogs.slice(0, targets.length) };
  }

  void processQueue();
  return { queued: targets.length };
}
