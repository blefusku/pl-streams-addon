import { createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Title } from './tmdb.ts';
import type { Account, Link, Source } from './source.ts';
import { norm } from './zaluknij.ts';

const BASE = 'https://filman.cc';
/** TV User-Agent: the site skips reCAPTCHA on login for TV apps (PLS-8). */
const UA = 'Kodi/21.0';
/** Parallel `/link/token` calls (robots asks for Crawl-delay 10). */
const TOKENS_AT_ONCE = 4;
/** A wrong password is not tried again for this long: no login loop. */
const FAILED_LOGIN_MS = 10 * 60_000;
/** The token phase runs on its own timeout, not the request's: an episode with 18 rows took 13.8 s live (2026-12-05),
 * so it finishes in the background and the next request gets the list from the cache. */
const TOKENS_MS = 30_000;

class LoginError extends Error {}

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');

/** Search tiles (movies `/m/`, series `/s/`): `data-title="PL / Original"`, year in `.film_year`. */
function parseSearch(html: string) {
  return html.split('class="poster"').slice(1).flatMap((tile) => {
    const m = tile.match(/<a href="(https:\/\/filman\.cc\/([ms])\/[^"]+)"[^>]*data-title="([^"]*)"/);
    if (!m) return [];
    return [{ url: m[1], type: m[2] === 'm' ? 'movie' : 'series', year: Number(tile.match(/film_year">(\d{4})/)?.[1]) || 0, names: decode(m[3]).split(' / ').map(norm) }];
  });
}

/** filman page of a TMDB title: search by PL title, then original; same type and name, year ±1, nearest year wins (no year: first match). */
export async function findPage(get: (url: string) => Promise<string>, t: Title): Promise<string | undefined> {
  const wanted = new Set([norm(t.title), norm(t.original)]);
  for (const q of new Set([t.title, t.original])) {
    const tiles = parseSearch(await get(`${BASE}/search?phrase=${encodeURIComponent(q)}`)).filter((x) => x.type === t.type && x.names.some((n) => wanted.has(n)));
    const best = t.year ? tiles.filter((x) => Math.abs(x.year - t.year) <= 1).sort((a, b) => Math.abs(a.year - t.year) - Math.abs(b.year - t.year))[0] : tiles[0];
    if (best) return best.url;
  }
}

/** Series page link `[sNNeNN]`; the trailing account id (`/e/{serial}/{id}/{slug}/{user}`) is dropped, the page works without it. */
export function episodeUrl(seriesHtml: string, season: number, episode: number): string | undefined {
  const url = [...seriesHtml.matchAll(/<a href="([^"]+\/e\/[^"]+)">\s*\[s(\d+)e(\d+)\]/g)].find(([, , s, e]) => Number(s) === season && Number(e) === episode)?.[1];
  return url?.replace(/^(.*\/e\/[^/]+\/\d+\/[^/]+)\/\d+$/, '$1');
}

/** `td.link-to-video` rows: link id, hosting (favicon `alt`), version, quality. */
export function parseLinks(html: string) {
  return [...html.matchAll(/class="link-to-video">([\s\S]*?)<\/tr>/g)].flatMap(([, row]) => {
    const id = row.match(/data-id="(\d+)"/)?.[1];
    const hosting = row.match(/alt="([^"]+)"/)?.[1];
    const [version, quality = ''] = [...row.matchAll(/<td>([^<]*)<\/td>/g)].map((m) => m[1].trim());
    return id && hosting && version ? [{ id, hosting: hosting.toLowerCase().replace(/^www\./, ''), version, quality }] : [];
  });
}

/** tmp-url.pro player page: the hosting URL is `atob(_e)` XOR `_a + _b + _c`. */
export function decodeEmbed(html: string): string {
  const v = (name: string) => html.match(new RegExp(`var ${name}\\s*=\\s*'([^']*)'`))?.[1] ?? '';
  const key = v('_a') + v('_b') + v('_c');
  const url = key && Buffer.from(v('_e'), 'base64').map((b, i) => b ^ key.charCodeAt(i % key.length)).toString();
  if (!url || !/^https:\/\/[^\s"'<>]+$/.test(url)) throw new Error('filman: no hosting URL in the embed page (decoder changed?)');
  return url;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const cookieOf = (res: Response, name: string) => res.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith(`${name}=`));

/**
 * filman.cc as a source; needs a free account from the config. The `BKD_REMEMBER` cookie of each account is kept
 * in `dataDir` (file name: HMAC of login and password, so another password never reuses it).
 */
export function filman(opts: { fetch: typeof fetch; dataDir: string; secret: string }): Source {
  const f = opts.fetch;
  const jar = new Map<string, string>();
  const logins = new Map<string, Promise<string>>();
  const failedUntil = new Map<string, number>();
  const keyOf = (a: Account) => createHmac('sha256', opts.secret).update(`${a.login}\0${a.password}`).digest('hex').slice(0, 32);

  /** Own timeout, not the request's signal: waiting requests of the same account share this login. */
  async function login(a: Account, key: string): Promise<string> {
    const signal = AbortSignal.timeout(5000);
    if ((failedUntil.get(key) ?? 0) > Date.now()) throw new LoginError('login failed recently, not retrying yet');
    const form = await f(`${BASE}/logowanie`, { headers: { 'user-agent': UA }, signal });
    const csrf = (await form.text()).match(/name="_csrf" value="([^"]+)"/)?.[1];
    const session = cookieOf(form, 'PHPSESSID');
    if (!csrf || !session) throw new Error(`filman: no login form (HTTP ${form.status}, HTML changed?)`);
    // `submit` is required: without it the form comes back with no error
    const body = new URLSearchParams({ _csrf: csrf, login: a.login, password: a.password, remember: 'on', submit: '' });
    const res = await f(`${BASE}/logowanie`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'user-agent': UA, cookie: session, 'content-type': 'application/x-www-form-urlencoded' },
      body: String(body),
      signal,
    });
    await res.body?.cancel();
    const remember = cookieOf(res, 'BKD_REMEMBER');
    if (res.status === 200) {
      // the form again: wrong login or password
      failedUntil.set(key, Date.now() + FAILED_LOGIN_MS);
      throw new LoginError('login failed: wrong login or password?');
    }
    if (res.status !== 302 || !remember) throw new Error(`filman: login answered HTTP ${res.status}`); // site trouble: try again next request
    return remember;
  }

  /** Cookie of the account; `stale` is the cookie the site just rejected: log in again, once for all waiting requests. */
  async function session(a: Account, stale?: string): Promise<string> {
    const key = keyOf(a);
    const file = join(opts.dataDir, `filman-${key}.cookie`);
    if (!jar.has(key))
      try {
        jar.set(key, readFileSync(file, 'utf8'));
      } catch {}
    const cookie = jar.get(key);
    if (cookie && cookie !== stale) return cookie;
    let p = logins.get(key);
    if (!p) {
      p = login(a, key)
        .then((c) => {
          jar.set(key, c);
          mkdirSync(opts.dataDir, { recursive: true });
          writeFileSync(file, c, { mode: 0o600 });
          return c;
        })
        .finally(() => logins.delete(key));
      logins.set(key, p);
    }
    return p;
  }

  /** Content page with the account cookie; `302 /logowanie` (cookie expired) → one new login and one retry. */
  async function page(a: Account, url: string, signal: AbortSignal): Promise<string> {
    let cookie = await session(a);
    for (let retry = false; ; retry = true) {
      const res = await f(url, { headers: { 'user-agent': UA, cookie }, redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
      if (res.status === 302 && res.headers.get('location')?.endsWith('/logowanie') && !retry) {
        await res.body?.cancel();
        cookie = await session(a, cookie);
        continue;
      }
      if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
      const body = await res.text();
      // live: a few quick searches get 200 with no body for ~30 s; an error is not cached as "no match"
      if (!body) throw new Error(`GET ${url}: empty page (throttled?)`);
      return body;
    }
  }

  /** `/link/token` (no cookie needed) → tmp-url.pro embed (expires in ~1 h) → hosting URL (does not expire). */
  async function hostingUrl(id: string, signal: AbortSignal): Promise<string> {
    const res = await f(`${BASE}/link/token?link_id=${id}`, { headers: { 'user-agent': UA, 'x-requested-with': 'XMLHttpRequest' }, signal });
    const j = await res.json().catch(() => ({ error: 'not JSON (throttled?)' })); // live: an HTML page in quick bursts
    if (!j.ok) throw new Error(`link ${id}: HTTP ${res.status} ${j.error ?? ''}`);
    const embedUrl = Buffer.from(j.url, 'base64').toString();
    if (new URL(embedUrl).hostname !== 'embed.tmp-url.pro') throw new Error(`link ${id}: unexpected embed host`); // no fetch of arbitrary URLs
    const embed = await f(embedUrl, { headers: { 'user-agent': UA }, signal });
    return decodeEmbed(await embed.text());
  }

  return {
    name: 'filman',
    async links({ title, season, episode }, { signal, log, cached, time, account, usable }) {
      if (!account) {
        log({ msg: 'filman: no login and password in the config, skipped' });
        return [];
      }
      const get = (url: string) => page(account, url, signal);
      try {
        await session(account); // logs in before the shared cache: a wrong password never gets cached links
        const url = await cached(`page:${title.imdb}`, 'page', async () => {
          const found = await time('search', () => findPage(get, title));
          if (!found) log({ msg: 'filman: no match', title: title.title, original: title.original, year: title.year });
          return found ?? '';
        });
        if (!url) return [];
        const linksUrl =
          season === undefined
            ? url
            : await cached(`episode:${url}:${season}:${episode}`, 'links', async () => {
                const ep = episodeUrl(await time('links', () => get(url)), season, episode!) ?? '';
                if (!ep) log({ msg: 'filman: no such episode', page: url });
                return ep;
              });
        if (!linksUrl) return [];
        // cached are hosting URLs, not the tmp-url.pro embeds (those expire in ~1 h)
        return await cached(`links:${linksUrl}`, 'links', async () => {
          const rows = parseLinks(await time('links', () => get(linksUrl)));
          if (!rows.length) log({ msg: 'filman: no links on page (HTML changed?)', page: linksUrl });
          const wanted = rows.filter((r) => usable(r.hosting));
          const own = AbortSignal.timeout(TOKENS_MS);
          const links = await time('links', () =>
            mapLimit(wanted, TOKENS_AT_ONCE, async (r): Promise<Link[]> => {
              try {
                return [{ embedUrl: await hostingUrl(r.id, own), hosting: r.hosting, version: r.version, quality: r.quality, service: 'filman' }];
              } catch (e) {
                if (own.aborted) throw e; // out of time: no cut list in the cache
                log({ msg: 'filman: link failed', hosting: r.hosting, error: String(e) });
                return [];
              }
            }),
          );
          // all failed (throttled, budget ran out): an error is not cached, the next request tries again
          if (wanted.length && !links.flat().length) throw new Error(`filman: all ${wanted.length} links failed`);
          return links.flat();
        });
      } catch (e) {
        if (!(e instanceof LoginError)) throw e;
        log({ msg: 'filman: login failed', account: keyOf(account), error: e.message });
        return [];
      }
    },
  };
}
