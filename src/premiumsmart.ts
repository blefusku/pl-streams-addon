import { accountSessions, cookieOf, LoginError } from './account.ts';
import { mtdb } from './mtdb.ts';
import type { Account, Source } from './source.ts';

const BASE = 'https://premiumsmart.eu';
/** Without `Referer` the API answers 401. */
const HEADERS = { accept: 'application/json', referer: `${BASE}/` };
/** `language_type` → addon version; `CAM` is quality `cam`, as on obejrzyj. */
const VERSIONS: Record<string, string> = { 'Lektor AI': 'Lektor PL AI', Dubbing: 'Dubbing PL', CAM: 'PL' };

/**
 * premiumsmart.eu (MTDb 4.0.5, the obejrzyj.to script); needs a free account from the config: a guest sees trailers only.
 * The `remember_web_*` cookie (30 days, alone enough for the API) of each account is kept in `dataDir`.
 */
export function premiumsmart(opts: { fetch: typeof fetch; dataDir: string; secret: string }): Source {
  const f = opts.fetch;

  /** Laravel login: `GET /login` gives the XSRF and session cookies, `POST /auth/login` answers 422 for a wrong password. */
  async function login(a: Account): Promise<string> {
    const signal = AbortSignal.timeout(5000);
    const page = await f(`${BASE}/login`, { signal });
    await page.body?.cancel();
    const [xsrf, session] = [cookieOf(page, 'XSRF-TOKEN='), cookieOf(page, 'premiumsmart_session=')];
    if (!xsrf || !session) throw new Error(`premiumsmart: no XSRF cookie (HTTP ${page.status})`);
    const res = await f(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { ...HEADERS, 'content-type': 'application/json', 'x-xsrf-token': decodeURIComponent(xsrf.slice('XSRF-TOKEN='.length)), cookie: `${xsrf}; ${session}` },
      body: JSON.stringify({ email: a.login, password: a.password, remember: true }),
      signal,
    });
    await res.body?.cancel();
    if (res.status === 422) throw new LoginError('login failed: wrong e-mail or password?');
    const remember = cookieOf(res, 'remember_web_');
    if (!res.ok || !remember) throw new Error(`premiumsmart: login answered HTTP ${res.status}`); // site trouble: try again next request
    return remember;
  }

  const { keyOf, session } = accountSessions({ name: 'premiumsmart', dataDir: opts.dataDir, secret: opts.secret, login });

  const site = mtdb({
    name: 'premiumsmart',
    searchLoader: 'searchPage',
    /** A rejected cookie (401/419, or 200 as a guest with `requires_auth`: seen live 2026-12-05) → one new login and one retry. */
    async api(path, { account, signal }) {
      let cookie = await session(account!);
      for (let retry = false; ; retry = true) {
        const res = await f(`${BASE}/api/v1/${path}`, { headers: { ...HEADERS, cookie }, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
        if (res.status === 404) return (await res.body?.cancel(), null);
        const body = res.ok ? await res.json() : (await res.body?.cancel(), null);
        if (res.ok && !body?.requires_auth) return body;
        if (!res.ok && res.status !== 401 && res.status !== 419) throw new Error(`premiumsmart ${path}: HTTP ${res.status}`);
        if (retry) throw new Error(`premiumsmart ${path}: ${res.ok ? 'still a guest' : `HTTP ${res.status}`} after a new login`);
        cookie = await session(account!, cookie);
      }
    },
    link: (v) => ({ version: VERSIONS[v.language_type ?? ''] ?? v.language_type ?? 'PL', quality: v.language_type === 'CAM' ? 'cam' : (v.quality ?? '') }),
  });

  return {
    name: 'premiumsmart',
    async links(q, ctx) {
      if (!ctx.account) {
        ctx.log({ msg: 'premiumsmart: no e-mail and password in the config, skipped' });
        return [];
      }
      try {
        await session(ctx.account); // logs in before the shared cache: a wrong password never gets cached links
        return await site.links(q, ctx);
      } catch (e) {
        if (!(e instanceof LoginError)) throw e;
        ctx.log({ msg: 'premiumsmart: login failed', account: keyOf(ctx.account), error: e.message });
        return [];
      }
    },
  };
}
