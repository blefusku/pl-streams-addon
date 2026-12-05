import { createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Account, Ctx, Link } from './source.ts';

/** A wrong password (or an account the site keeps a guest) is not tried again for this long: no login loop. */
const FAILED_LOGIN_MS = 10 * 60_000;

/** Wrong login or password: the source logs it and returns no links. */
export class LoginError extends Error {}

/** First `Set-Cookie` pair (`name=value`) starting with `prefix`. */
export const cookieOf = (res: Response, prefix: string) => res.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith(prefix));

/**
 * Account cookies of a source: kept in `dataDir` (file `{name}-{HMAC of login and password}.cookie`, so another password never
 * reuses it), one login at a time per account, and after a `LoginError` no new login for `FAILED_LOGIN_MS`.
 * `login` has its own timeout, not a request's signal: waiting requests of the same account share it.
 */
export function accountSessions(opts: { name: string; user: 'login' | 'e-mail'; dataDir: string; secret: string; login: (a: Account) => Promise<string> }) {
  const jar = new Map<string, string>();
  const logins = new Map<string, Promise<string>>();
  const failedUntil = new Map<string, number>();
  const keyOf = (a: Account) => createHmac('sha256', opts.secret).update(`${a.login}\0${a.password}`).digest('hex').slice(0, 32);
  /** No new login of the account for `FAILED_LOGIN_MS`. */
  const cooldown = (a: Account) => failedUntil.set(keyOf(a), Date.now() + FAILED_LOGIN_MS);

  /** Cookie of the account; `stale` is the cookie the site just rejected: log in again, once for all waiting requests. */
  async function session(a: Account, stale?: string): Promise<string> {
    const key = keyOf(a);
    const file = join(opts.dataDir, `${opts.name}-${key}.cookie`);
    if (!jar.has(key))
      try {
        jar.set(key, readFileSync(file, 'utf8'));
      } catch {}
    const cookie = jar.get(key);
    if (cookie && cookie !== stale) return cookie;
    let p = logins.get(key);
    if (!p) {
      if ((failedUntil.get(key) ?? 0) > Date.now()) throw new LoginError('login failed recently, not retrying yet');
      p = opts
        .login(a)
        .then((c) => {
          jar.set(key, c);
          mkdirSync(opts.dataDir, { recursive: true });
          writeFileSync(file, c, { mode: 0o600 });
          return c;
        })
        .catch((e) => {
          if (e instanceof LoginError) cooldown(a);
          throw e;
        })
        .finally(() => logins.delete(key));
      logins.set(key, p);
    }
    return p;
  }

  /**
   * `body` with the account of `ctx`: none in the config → skipped; logs in first (before the shared cache: a wrong password
   * never gets cached links); a `LoginError` → logged, no links.
   */
  async function withAccount(ctx: Ctx, body: (a: Account) => Promise<Link[]>): Promise<Link[]> {
    const a = ctx.account;
    if (!a) {
      ctx.log({ msg: `${opts.name}: no ${opts.user} and password in the config, skipped` });
      return [];
    }
    try {
      await session(a);
      return await body(a);
    } catch (e) {
      if (!(e instanceof LoginError)) throw e;
      ctx.log({ msg: `${opts.name}: login failed`, account: keyOf(a), error: e.message });
      return [];
    }
  }

  return { session, cooldown, withAccount };
}
