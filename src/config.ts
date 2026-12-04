import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/** `hostsOff` lists disabled hostings, so a hosting added later is on in old URLs too. */
export type Config = { sources: string[]; hostsOff: string[] };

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
    return Array.isArray(cfg?.sources) ? { sources: strings(cfg.sources), hostsOff: strings(cfg.hostsOff) } : null;
  } catch {
    return null;
  }
}
