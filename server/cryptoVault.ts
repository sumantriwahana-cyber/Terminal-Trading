import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const VAULT_FILE = path.join(DATA_DIR, 'vault.enc.json');

export interface VaultSecrets {
  twelvedataApiKey?: string;
  alphavantageApiKey?: string;
  finnhubApiKey?: string;
  oandaApiKey?: string;
  oandaAccountId?: string;
  apifyToken?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  discordWebhookUrl?: string;
}

const EPHEMERAL_FALLBACK = crypto.randomBytes(32);

function getVaultKey(): Buffer {
  const envSecret = process.env.VAULT_SECRET;
  if (envSecret && envSecret.trim().length >= 8) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  const keyFile = path.join(DATA_DIR, '.vault.key');
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, generated.toString('hex'), { mode: 0o600 });
    return generated;
  } catch {
    return EPHEMERAL_FALLBACK;
  }
}

export function maskSecret(value: string | undefined): string | null {
  if (!value || value.trim().length === 0) return null;
  const trimmed = value.trim();
  if (trimmed.length <= 6) return '••••••';
  return `••••${trimmed.slice(-4)}`;
}

export function loadVaultSecrets(): VaultSecrets {
  try {
    if (!fs.existsSync(VAULT_FILE)) return {};
    const raw = fs.readFileSync(VAULT_FILE, 'utf8');
    const payload = JSON.parse(raw) as { iv: string; tag: string; data: string };
    const key = getVaultKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(payload.iv, 'hex')
    );
    decipher.setAuthTag(Buffer.from(payload.tag, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(payload.data, 'hex')),
      decipher.final(),
    ]).toString('utf8');
    return JSON.parse(decrypted) as VaultSecrets;
  } catch {
    return {};
  }
}

export function saveVaultSecrets(update: Partial<VaultSecrets>): VaultSecrets {
  const current = loadVaultSecrets();
  const next: VaultSecrets = { ...current };
  for (const [k, v] of Object.entries(update)) {
    const key = k as keyof VaultSecrets;
    if (v === undefined) continue;
    if (v === '') {
      delete next[key];
    } else {
      next[key] = v.trim();
    }
  }
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const key = getVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(next), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  fs.writeFileSync(
    VAULT_FILE,
    JSON.stringify({
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      data: encrypted.toString('hex'),
    }),
    { mode: 0o600 }
  );
  return next;
}
