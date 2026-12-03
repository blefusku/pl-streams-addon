import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export type Config = { sources: string[] };
export const SOURCES = ['zaluknij'];

const key = (secret: string) => createHash('sha256').update(secret).digest();

/** base64url(iv[12] | tag[16] | AES-256-GCM ciphertext of the JSON config) */
export function encryptConfig(cfg: Config, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(secret), iv);
  const data = Buffer.concat([c.update(JSON.stringify(cfg)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64url');
}

/** Returns null for anything that does not decrypt to a valid config. */
export function decryptConfig(token: string, secret: string): Config | null {
  try {
    const buf = Buffer.from(token, 'base64url');
    const d = createDecipheriv('aes-256-gcm', key(secret), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    const cfg = JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString());
    return Array.isArray(cfg?.sources) ? { sources: cfg.sources.filter((s: unknown) => SOURCES.includes(s as string)) } : null;
  } catch {
    return null;
  }
}
