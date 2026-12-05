import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Account } from './source.ts';

/** `hostsOff` lists disabled hostings, so a hosting added later is on in old URLs too. `accounts`: source name → login.
 * `cam` / `ai`: opt-in to CAM links and AI versions (AI lektor, subtitles, dubbing); off in old URLs.
 * `timeoutMs`: response time limit, only when not the default (old URLs keep it). */
export type Config = { sources: string[]; hostsOff: string[]; accounts?: Record<string, Account>; cam?: boolean; ai?: boolean; timeoutMs?: number };

/** Response time limit; the default needs the AIOStreams addon timeout raised (AIOStreams and plain Stremio give up at about 5 s). */
/** `step`: the form's arrows go 1000, 1500, 2000…; typed values are rounded to it. */
export const TIMEOUT = { min: 1000, max: 12000, def: 5500, step: 500 };
const validTimeout = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= TIMEOUT.min && (v as number) <= TIMEOUT.max;

const key = (secret: string) => createHash('sha256').update(secret).digest();

/** base64url(iv[12] | tag[16] | AES-256-GCM ciphertext of the text) */
export function encrypt(text: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(secret), iv);
  const data = Buffer.concat([c.update(text), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64url');
}

/** Throws on anything that was not made by `encrypt` with this secret. */
export function decrypt(token: string, secret: string): string {
  const buf = Buffer.from(token, 'base64url');
  const d = createDecipheriv('aes-256-gcm', key(secret), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString();
}

export const encryptConfig = (cfg: Config, secret: string) => encrypt(JSON.stringify(cfg), secret);

/** Returns null for anything that does not decrypt to a valid config. */
export function decryptConfig(token: string, secret: string): Config | null {
  try {
    const cfg = JSON.parse(decrypt(token, secret));
    const strings = (a: unknown) => (Array.isArray(a) ? a.filter((s) => typeof s === 'string') : []);
    const filled = (s: unknown) => typeof s === 'string' && s !== '';
    const accounts = Object.fromEntries(
      Object.entries<Partial<Account>>(cfg?.accounts ?? {}).flatMap(([k, a]) => (filled(a?.login) && filled(a?.password) ? [[k, { login: a.login!, password: a.password! }]] : [])),
    );
    return Array.isArray(cfg?.sources) ? { sources: strings(cfg.sources), hostsOff: strings(cfg.hostsOff), accounts, cam: cfg.cam === true, ai: cfg.ai === true, ...(validTimeout(cfg.timeoutMs) && { timeoutMs: cfg.timeoutMs }) } : null;
  } catch {
    return null;
  }
}
