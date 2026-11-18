// Encrypted settings vault. Every user key (tokens, passwords, API keys) is stored with AES-256-GCM
// under a key derived from APP_SECRET. Only the last 4 characters are kept in clear, for display.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { Db } from '../store/db.js';

const VERSION = 'v1';
const CHECK_KEY = '__vault_check';
const CHECK_VALUE = 'vault-ok';
export const MIN_SECRET_LENGTH = 16;

export type SecretProblem = 'secret_missing' | 'secret_changed';

/** Thrown when a stored value cannot be decrypted with the current APP_SECRET. */
export class VaultKeyError extends Error {
  constructor() {
    super('The stored value cannot be read with the current APP_SECRET');
    this.name = 'VaultKeyError';
  }
}

export function deriveKey(appSecret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', appSecret, 'agency-automations', 'settings-vault-v1', 32));
}

export function encrypt(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64')}`;
}

export function decrypt(stored: string, key: Buffer): string {
  const [version, body] = stored.split(':', 2);
  if (version !== VERSION || !body) throw new VaultKeyError();
  const raw = Buffer.from(body, 'base64');
  if (raw.length < 28) throw new VaultKeyError();
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    throw new VaultKeyError();
  }
}

export const last4 = (value: string): string => (value.length <= 4 ? '' : value.slice(-4));

export interface Vault {
  set(key: string, value: string): Promise<void>;
  get(key: string): Promise<string | undefined>;
  /** Last 4 characters for display ("•••• 7f2a"), or undefined when not set. */
  hint(key: string): Promise<string | undefined>;
  delete(key: string): Promise<void>;
}

export function createVault(db: Db, appSecret: string, now: () => Date): Vault {
  const key = deriveKey(appSecret);
  return {
    set: async (k, value) => {
      await db.query(
        `INSERT INTO settings (key, value_encrypted, last4, updated_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (key) DO UPDATE SET value_encrypted = EXCLUDED.value_encrypted, last4 = EXCLUDED.last4,
           updated_at = EXCLUDED.updated_at`,
        [k, encrypt(value, key), last4(value), now().toISOString()],
      );
    },
    get: async (k) => {
      const row = (await db.query<{ value_encrypted: string }>(`SELECT value_encrypted FROM settings WHERE key = $1`, [k]))[0];
      return row ? decrypt(row.value_encrypted, key) : undefined;
    },
    hint: async (k) => (await db.query<{ last4: string }>(`SELECT last4 FROM settings WHERE key = $1`, [k]))[0]?.last4,
    delete: async (k) => {
      await db.query(`DELETE FROM settings WHERE key = $1`, [k]);
    },
  };
}

/**
 * Checks APP_SECRET before anything else runs. The first boot stores an encrypted check value;
 * later boots must be able to read it, or every saved key would be unreadable.
 */
export async function checkSecret(db: Db, appSecret: string | undefined, now: () => Date): Promise<SecretProblem | null> {
  if (!appSecret || appSecret.trim().length < MIN_SECRET_LENGTH) return 'secret_missing';
  const vault = createVault(db, appSecret, now);
  try {
    const stored = await vault.get(CHECK_KEY);
    if (stored === undefined) {
      await vault.set(CHECK_KEY, CHECK_VALUE);
      return null;
    }
    return stored === CHECK_VALUE ? null : 'secret_changed';
  } catch (err) {
    if (err instanceof VaultKeyError) return 'secret_changed';
    throw err;
  }
}
