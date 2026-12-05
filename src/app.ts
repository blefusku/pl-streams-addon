import type { IncomingMessage, ServerResponse } from 'node:http';
import { decrypt, decryptConfig, encrypt, encryptConfig, TIMEOUT, type Config } from './config.ts';
import { cloudflareClient } from './cloudflare.ts';
import { findTitle, type Title } from './tmdb.ts';
import { zaluknij } from './zaluknij.ts';
import { obejrzyj } from './obejrzyj.ts';
import { premiumsmart } from './premiumsmart.ts';
import { filmyonline } from './filmyonline.ts';
import { serialevip } from './serialevip.ts';
import { bajeczki } from './bajeczki.ts';
import { vestroiakr } from './vestroiakr.ts';
import { filman } from './filman.ts';
import { cda } from './cda.ts';
import { ogladaj } from './ogladaj.ts';
import { maxvod } from './maxvod.ts';
import { SITES, type Ctx, type Embed, type Link, type Query, type Source } from './source.ts';
import { extract, extractorFor, lazyUrl, proxyUrl } from './mediaflow.ts';
import { byseCode, directFor, family, unmirror, type Resolved, type Subtitle } from './direct.ts';
import { ACCOUNTS, configurePage, formAccounts, formTimeout, hostsOff, pickLang } from './configure.ts';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { BlockList, isIP } from 'node:net';

export type Env = {
  SECRET_KEY: string;
  TMDB_API_KEY: string;
  /** Unset: no MediaFlow, direct hostings only. */
  MEDIAFLOW_URL?: string;
  /** Base URL players use to reach MediaFlow; defaults to MEDIAFLOW_URL. */
  MEDIAFLOW_PUBLIC_URL?: string;
  MEDIAFLOW_PASSWORD?: string;
  BYPARR_URL: string;
  DATA_DIR: string;
  /** `lazy`: MediaFlow stream URLs point at MediaFlow `/extractor/video?redirect_stream=true`, no extraction in `/stream`. */
  EXTRACT_MODE?: string;
  /** Base URL players use to reach this addon (for `/play/` redirects); defaults to the request's own host. */
  ADDON_PUBLIC_URL?: string;
  /** Home LAN CIDRs, comma-separated (e.g. 192.168.1.0/24): IP-bound streams play direct there, through MediaFlow elsewhere. Unset: nobody is home. */
  HOME_NETS?: string;
};
export type Log = (entry: Record<string, unknown>) => void;
export type Deps = {
  env: Env;
  fetch: typeof fetch;
  log: Log;
  extractTimeoutMs?: number;
  /** whole /stream request; Stremio desktop and AIOStreams give up at about 5 s */
  budgetMs?: number;
  /** Defaults to every site the addon knows; tests inject their own. */
  sources?: Source[];
};

const manifest = (base: string) => ({
  id: 'pl.streams',
  version: '0.1.0',
  name: 'PL Streams',
  description: 'Streams from Polish sites (bajeczki24.pl, cda.pl, filman.cc, filmyonline.cc, maxvod.tv, obejrzyj.to, ogladaj.cc, premiumsmart.eu, seriale.vip, vestroiakr.blogspot.com, zaluknij.cc): direct hostings, more with MediaFlow Proxy',
  resources: ['stream'],
  types: ['movie', 'series'],
  idPrefixes: ['tt'],
  catalogs: [],
  logo: `${base}/logo.png`,
  behaviorHints: { configurable: true },
});

const PNG = Object.fromEntries(['logo', 'favicon'].map((n) => [`/${n}.png`, readFileSync(new URL(`../static/${n}.png`, import.meta.url))]));

const VERSIONS: Record<string, string> = { Lektor: 'Lektor PL', Polski: 'PL', Dubbing: 'Dubbing PL', Napisy: 'Napisy PL', Napisy_Tansl: 'Napisy PL (auto)', Lektor_AI: 'Lektor PL AI' };
/** zaluknij words, then obejrzyj values; `NNNp` passes through */
const QUALITIES: Record<string, string> = { wysoka: '720p', 'średnia': '720p', niska: 'CAM', '4k': '2160p', cam: 'CAM' };

// Napisy: no PL token (AIOStreams would read Polish audio); WERSJA keeps the owner's PL regex (pol2) matching
// AI versions (`… AI`): AI lektor / subtitles / dubbing, marked in the name too
const RELEASE: Record<string, string> = { 'Lektor PL': 'PL.LEKTOR', PL: 'PL', 'Dubbing PL': 'PL.DUBBING', 'Napisy PL': 'WERSJA.NAPISY', 'Napisy PL (auto)': 'WERSJA.NAPISY' };
const isAi = (version: string) => version.endsWith(' AI');
const release = (version: string) => (RELEASE[version.replace(/ AI$/, '')] ?? 'PL') + (isAi(version) ? '.AI' : '');
const versionOf = (l: Link) => VERSIONS[l.version] ?? l.version;
const qualityOf = (l: Link) => {
  const q = l.quality.toLowerCase();
  return QUALITIES[q] ?? (/^\d{3,4}p$/.test(q) ? q : 'SD');
};
const dots = (s: string) => s.replace(/ł/g, 'l').replace(/Ł/g, 'L').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
const pad = (n: string) => n.padStart(2, '0');

/** Torrent-like name for AIOStreams' parser: original title (PL title when the original folds to nothing). */
function releaseName(t: Title, version: string, quality: string, id: string) {
  const [, season, episode] = id.split(':');
  const title = dots(t.original) || dots(t.title);
  const when = season ? `S${pad(season)}E${pad(episode)}` : t.year || '';
  return [title, when, quality === 'CAM' ? 'CAM' : `${quality}.WEB-DL`, release(version)].filter(Boolean).join('.') + '.mp4'; // no service: the description names the site
}

function toStream(t: Title, id: string, l: Link, url: string, subtitles?: Subtitle[]) {
  const version = versionOf(l);
  const quality = qualityOf(l);
  const source = `${SITES[l.service] ?? l.service} · ${l.hosting}`;
  return {
    name: `PL Streams\n${quality}`,
    description: [version, quality, source].join(' · '),
    url,
    ...(subtitles?.length ? { subtitles } : {}),
    // no notWebReady: MediaFlow and direct hosting URLs are HTTPS with CORS (savefiles, vidara, vidneo: checked 2026-12-04)
    behaviorHints: {
      bingeGroup: `plstreams-${l.service}-${version}-${l.hosting}`,
      filename: releaseName(t, version, quality, id),
      indexer: source,
    },
  };
}

async function formBody(req: IncomingMessage) {
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) if ((body += chunk).length > 10_000) break; // a form is a few hundred bytes
  return body;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
/** TTLs: page URLs rarely move; link lists change; extracted URLs live ≥4 h (PLS-2), keep well under; Byse URLs live 3 h (`e=10800`). */
const TTL = { page: 30 * 24 * HOUR, links: 3 * HOUR, extract: 30 * MIN, byse: 2 * HOUR, empty: 10 * MIN, failed: 2 * MIN };
/** A cold Byse extraction (~8 requests + PoW) outlasts the per-link cap: it runs detached from the request with this timeout. */
const BYSE_TIMEOUT_MS = 30_000;
/** Marks a Byse extraction still running when /stream answers: the stream becomes a lazy /play (PLS-17). */
const LATE = Symbol('late');
/** Plaintext prefix of a lazy /play token: the Byse embed URL follows. */
const LAZY = 'byse:';
/** ISM-style suffix: ExoPlayer reads the URL as HLS (see `hint`). */
const HLS = '.ism/manifest(format=m3u8-aapl)';
/** A site that is down (timeout, lost the request budget, connection error); a parse error or a bad status is not. */
/** How long every request skips a source after 2 strikes in a row. */
const SKIP_MS = 2 * MIN;
const isDown = (e: unknown) => e instanceof Error && (e.name === 'TimeoutError' || e.message === 'fetch failed');

/** In-process TTL cache of promises (concurrent callers share one fetch); rejections are not kept. */
function ttlCache() {
  const map = new Map<string, { exp: number; value: Promise<unknown> }>();
  return function cached<T>(key: string, ttl: (v: T) => number, fn: () => Promise<T>): Promise<T> {
    const hit = map.get(key);
    if (hit && hit.exp > Date.now()) return hit.value as Promise<T>;
    const value = fn();
    const now = Date.now();
    for (const [k, e] of map) if (e.exp <= now) map.delete(k);
    map.set(key, { exp: Infinity, value });
    value.then((v) => map.set(key, { exp: Date.now() + ttl(v), value }), () => map.delete(key));
    return value;
  };
}

export function createApp(deps: Deps) {
  const { env, log } = deps;
  const sources = deps.sources ?? [
    zaluknij(cloudflareClient({ fetch: deps.fetch, byparrUrl: env.BYPARR_URL, dataDir: env.DATA_DIR, log, siteUrl: 'https://zaluknij.cc/' })),
    obejrzyj(deps.fetch),
    serialevip(deps.fetch),
    filman({ fetch: deps.fetch, dataDir: env.DATA_DIR, secret: env.SECRET_KEY }),
    bajeczki(deps.fetch),
    vestroiakr(deps.fetch),
    cda(deps.fetch),
    ogladaj(deps.fetch),
    maxvod(deps.fetch),
    premiumsmart({ fetch: deps.fetch, dataDir: env.DATA_DIR, secret: env.SECRET_KEY }),
    filmyonline(cloudflareClient({ fetch: deps.fetch, byparrUrl: env.BYPARR_URL, dataDir: env.DATA_DIR, log, siteUrl: 'https://filmyonline.cc/' })),
  ];
  const mf = {
    fetch: deps.fetch,
    url: env.MEDIAFLOW_URL ?? '',
    publicUrl: env.MEDIAFLOW_PUBLIC_URL || env.MEDIAFLOW_URL || '',
    password: env.MEDIAFLOW_PASSWORD ?? '',
    timeoutMs: deps.extractTimeoutMs ?? Math.round((TIMEOUT.def * 2) / 3),
  };

  const homeNets = new BlockList();
  for (const net of (env.HOME_NETS ?? '').split(/[\s,]+/).filter(Boolean)) {
    const [addr, bits] = net.split('/');
    homeNets.addSubnet(addr, Number(bits), isIP(addr) === 6 ? 'ipv6' : 'ipv4'); // throws on a bad entry: fail at start
  }
  /** X-Real-IP from the reverse proxy, else the socket (direct LAN port). A forged header only gets the forger
   * the direct link, which the CDN refuses off the home IP: harmless. VPN clients have private IPs too, so home = HOME_NETS only. */
  const clientIp = (req: IncomingMessage) => String(req.headers['x-real-ip'] ?? req.socket.remoteAddress ?? '');
  const atHome = (ip: string) => isIP(ip) > 0 && homeNets.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');

  const cached = ttlCache();
  const noExtractor = new Map<string, number>();
  /** Source name → strikes in a row, skip end, last strike: a site that is down would eat the whole budget each time. */
  const health = new Map<string, { fails: number; until: number; last: number }>();
  /** Direct wins over MediaFlow; MediaFlow only when configured. */
  const usableLink = (l: Pick<Link, 'hosting'>) => Boolean(directFor(l) || (env.MEDIAFLOW_URL && extractorFor(l)));
  /** The user's limit scales the deps (default budget TIMEOUT.def, per-link cap 2/3 of it); tests inject small deps. */
  const scale = (cfg: Config) => (cfg.timeoutMs ?? TIMEOUT.def) / TIMEOUT.def;
  const resolve = (l: Embed, signal: AbortSignal, timeoutMs: number): Promise<Resolved> =>
    directFor(l)?.(deps.fetch, l.embedUrl, l.hosting === 'byse' ? AbortSignal.timeout(BYSE_TIMEOUT_MS) : AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])) ??
    extract({ ...mf, timeoutMs }, l, signal);
  /** One extraction per embed (Byse: per video code, whatever the domain or wrapper), shared by /stream and a lazy /play.
   * '' = failed, cached briefly; a site that is down is not cached: a longer limit (another user, AIOStreams vs Stremio) tries again.
   * Byse has its own fixed limit, so its timeout is cached too: else a hanging Byse hands out a lazy stream that fails after 30 s on every request. */
  const extraction = (l: Embed, signal: AbortSignal, cap: number, log: Log) => {
    const byse = l.hosting === 'byse';
    const code = byse && byseCode(l.embedUrl);
    const key = code ? `byse:${code}` : l.embedUrl;
    return cached(`extract:${key}`, (u) => (u ? (byse ? TTL.byse : TTL.extract) : TTL.failed), () =>
      resolve(l, signal, cap).catch((e) => {
        log({ msg: 'extract failed', hosting: l.hosting, error: String(e) });
        if (isDown(e) && !byse) throw e;
        return '' as const;
      }),
    ).catch(() => '' as const);
  };
  const orEmpty = (long: number) => (v: unknown) => (v && (!Array.isArray(v) || v.length) ? long : TTL.empty);

  /** One source end to end: links → hosting filter → extraction → streams. */
  async function sourceStreams(s: Source, q: Query, id: string, cfg: Config, ctx: Ctx, base: string, endsAt: number) {
    const t = q.title;
    const links = (await s.links(q, ctx)).map((l) => ({ ...l, embedUrl: unmirror(l.embedUrl), hosting: family(l.hosting) })); // byse*.com → byse, dood mirrors → doodstream.com
    // AIOStreams marks URLs ending in .m3u8 as live (no seeking): hand out an addon redirect, stream URL encrypted
    // HLS gets an ISM-style suffix: ExoPlayer reads it as HLS (WuPlay error 3003 and stutter without a hint),
    // AIOStreams' live check (path ends in .m3u8) misses it
    const hint = (url: string) => (new URL(url).pathname.endsWith('.m3u8') ? HLS : '');
    const play = (l: Link, url: string, subtitles?: Subtitle[]) => toStream(t, id, l, `${base}/play/${encrypt(url, env.SECRET_KEY)}${hint(url)}`, subtitles);
    const all = [...new Map(links.map((l) => [l.embedUrl, l])).values()];
    // owner: CAM quality and AI versions are opt-in (configure page)
    const dropCam = (l: Link) => !cfg.cam && qualityOf(l) === 'CAM';
    const dropAi = (l: Link) => !cfg.ai && isAi(versionOf(l));
    const unique = all.filter((l) => !dropCam(l) && !dropAi(l));
    if (unique.length < all.length) ctx.log({ msg: 'CAM/AI links dropped', cam: all.filter(dropCam).length, ai: all.filter(dropAi).length });
    const skipped = unique.filter((l) => !usableLink(l)).map((l) => l.hosting);
    for (const h of skipped) noExtractor.set(h, (noExtractor.get(h) ?? 0) + 1);
    if (skipped.length) ctx.log({ msg: 'no extractor, skipped', hostings: skipped, counts: Object.fromEntries(noExtractor) });
    const usable = unique.filter((l) => usableLink(l) && !cfg.hostsOff.includes(l.hosting));
    const cap = Math.round(mf.timeoutMs * scale(cfg));
    const lazy = env.EXTRACT_MODE === 'lazy'; // MediaFlow links only; direct links are always resolved here
    const urls = await ctx.time('extract', () =>
      Promise.all(
        usable.map((l) => {
          if (lazy && !directFor(l)) return lazyUrl(mf, l);
          const job = extraction(l, ctx.signal, cap, ctx.log);
          if (l.hosting !== 'byse') return job;
          // Byse: wait the per-link cap at most, ending before the source deadline; the job keeps filling the cache
          const wait = Math.min(cap, endsAt - Date.now() - 100);
          return Promise.race([job, sleep(wait, LATE, { ref: false })]);
        }),
      ),
    );
    return usable.flatMap((l, i) => {
      const r = urls[i];
      // Byse is always HLS: the suffix goes on without `hint`
      if (r === LATE) return [toStream(t, id, l, `${base}/play/${encrypt(LAZY + l.embedUrl, env.SECRET_KEY)}${HLS}`)];
      if (!r) return [];
      // KVS: the embed labels the file; a quality the site states (seriale.vip title page: CAM, 1080p) wins
      return typeof r === 'string' ? [play(l, r)] : [play({ ...l, quality: l.quality || r.quality || '' }, r.url, r.subtitles)];
    });
  }

  async function streams(type: string, id: string, cfg: Config, base: string) {
    const valid = type === 'movie' ? /^tt\d+$/ : /^tt\d+:\d+:\d+$/;
    const chosen = sources.filter((s) => cfg.sources.includes(s.name));
    if (!chosen.length || !valid.test(id)) return [];
    const ms: Record<string, number> = {};
    const time: Ctx['time'] = async (stage, fn) => {
      const t0 = Date.now();
      try {
        return await fn();
      } finally {
        ms[stage] = (ms[stage] ?? 0) + Date.now() - t0;
      }
    };
    const started = Date.now();
    const budget = Math.round((deps.budgetMs ?? TIMEOUT.def) * scale(cfg));
    const signal = AbortSignal.timeout(budget);
    const deadline = new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(new DOMException('request budget exceeded', 'TimeoutError')), { once: true }),
    );
    const [imdb, season, episode] = id.split(':');
    const logStream = (list: unknown[], sources = {}) =>
      log({ msg: 'stream', id, streams: list.length, sources, ms: { tmdb: 0, search: 0, links: 0, extract: 0, ...ms, total: Date.now() - started } });
    let title: Title | null;
    try {
      title = await Promise.race([
        cached(`title:${imdb}:${type}`, orEmpty(TTL.page), async () => {
          const t = await time('tmdb', () => findTitle(deps.fetch, env.TMDB_API_KEY, imdb, signal, type === 'series' ? 'series' : 'movie'));
          if (!t) log({ msg: 'tmdb: unknown id', imdb });
          else if (!t.year) log({ msg: 'tmdb: unknown year, matching by title only', imdb });
          return t;
        }),
        deadline,
      ]);
    } catch (e) {
      log({ msg: 'stream lookup failed', id, error: String(e), ms });
      return [];
    }
    if (title && title.type !== type) log({ msg: 'tmdb: type mismatch', imdb, requested: type, found: title.type });
    if (!title || title.type !== type) return logStream([]), [];
    const q: Query = season ? { title, season: Number(season), episode: Number(episode) } : { title };
    // each source races the budget alone: a slow or broken site drops only its own streams
    const per = await Promise.all(
      chosen.map((s) => {
        const ctx: Ctx = {
          signal,
          time,
          log: (e) => log({ source: s.name, id, ...e }),
          cached: (key, ttl, fn) => cached(`${s.name}:${key}`, orEmpty(TTL[ttl]), fn),
          account: cfg.accounts?.[s.name],
          usable: (hosting) => usableLink({ hosting: family(hosting) }), // mirrors too, not only Byse domains
        };
        const h = health.get(s.name) ?? { fails: 0, until: 0, last: 0 };
        health.set(s.name, h);
        if (h.until > Date.now()) return ctx.log({ msg: 'source skipped', until: new Date(h.until).toISOString() }), [];
        const t0 = Date.now();
        return Promise.race([sourceStreams(s, q, id, cfg, ctx, base, started + budget), deadline]).then(
          (list) => ((h.fails = 0), list),
          (e) => {
            ctx.log({ msg: 'source failed', error: String(e) });
            const now = Date.now();
            // a strike: down after a fair share of the budget (not starved by TMDB); concurrent requests on one hiccup count once;
            // a limit below the default must not skip a working source for everyone
            if (isDown(e) && scale(cfg) >= 1 && now - t0 > budget / 2 && now - h.last > 1000) {
              h.last = now;
              if (++h.fails >= 2) Object.assign(h, { fails: 0, until: now + SKIP_MS });
            }
            return [];
          },
        );
      }),
    );
    const list = per.flat();
    logStream(list, Object.fromEntries(chosen.map((s, i) => [s.name, per[i].length])));
    return list;
  }

  const ownBase = (req: IncomingMessage) => `${String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0].trim()}://${req.headers.host}`;

  const publicBase = (req: IncomingMessage) => env.ADDON_PUBLIC_URL || ownBase(req);

  function configure(req: IncomingMessage, url: URL) {
    const chosen = url.searchParams.getAll('sources');
    const has = (k: string) => url.searchParams.has(k);
    const off = hostsOff(url, Boolean(env.MEDIAFLOW_URL));
    const accounts = formAccounts(url);
    const timeoutMs = formTimeout(url);
    // a source without its account: the page asks for it
    const ready = chosen.length && ACCOUNTS.every((s) => !chosen.includes(s) || accounts[s]);
    const manifest = ready ? `${publicBase(req)}/${encryptConfig({ sources: chosen, hostsOff: off, ...(Object.keys(accounts).length && { accounts }), ...(has('cam') && { cam: true }), ...(has('ai') && { ai: true }), ...(timeoutMs !== TIMEOUT.def && { timeoutMs }) }, env.SECRET_KEY)}/manifest.json` : '';
    const lang = pickLang(url.searchParams.get('lang'), req.headers['accept-language']);
    return configurePage({ lang, url, mediaflow: Boolean(env.MEDIAFLOW_URL), manifest });
  }

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    const send = (status: number, body: unknown, type = 'application/json') => {
      // the HTML page picks its language from Accept-Language
      res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'access-control-allow-origin': '*', ...(type === 'text/html' && { vary: 'Accept-Language' }) });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    if (url.pathname === '/' || url.pathname === '/configure' || /^\/[^/]+\/configure$/.test(url.pathname)) {
      if (req.method === 'POST') url.search = await formBody(req); // POST: account passwords stay out of URLs and proxy logs
      return send(200, configure(req, url), 'text/html');
    }
    if (PNG[url.pathname]) {
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' });
      return res.end(PNG[url.pathname]);
    }
    if (url.pathname === '/manifest.json') return send(200, manifest(publicBase(req)));
    const play = url.pathname.match(/^\/play\/([^/]*?)(?:\.ism\/manifest\(format=m3u8-aapl\))?$/);
    if (play) {
      let target: string;
      try {
        target = decrypt(play[1], env.SECRET_KEY);
      } catch {
        return send(400, { error: 'Invalid play token' });
      }
      if (target.startsWith(LAZY)) {
        // lazy Byse stream (PLS-17): wait for the extraction /stream started, or start it again (restart, expired cache)
        const t0 = Date.now();
        const r = await extraction({ embedUrl: target.slice(LAZY.length), hosting: 'byse' }, AbortSignal.timeout(BYSE_TIMEOUT_MS), BYSE_TIMEOUT_MS, log);
        log({ msg: 'play lazy', ok: Boolean(r), ms: Date.now() - t0 });
        if (!r) return send(502, { error: 'Stream unavailable' });
        target = typeof r === 'string' ? r : r.url;
      }
      let location = target;
      // only /play sees the player's IP; KVS get_file links are bound to the IP that extracted them (old tokens too),
      // Byse master URLs (`asn=`) to its network (home-extracted URL: 404 from Oracle, 2026-12-04), Streamtape get_video to `ip=`
      const t = new URL(target);
      if (env.MEDIAFLOW_URL && (t.pathname.includes('/get_file/') || t.searchParams.has('asn') || t.pathname === '/get_video')) {
        const ip = clientIp(req);
        if (!atHome(ip)) location = proxyUrl(mf, target);
        log({ msg: 'play ip-bound', client: ip, via: location === target ? 'direct' : 'mediaflow' });
      }
      res.writeHead(302, { location, 'access-control-allow-origin': '*' });
      return res.end();
    }
    const m = url.pathname.match(/^\/([^/]+)\/(manifest\.json|stream\/(movie|series)\/([^/]+)\.json)$/);
    if (!m) return send(404, { error: 'Not found' });
    const cfg = decryptConfig(m[1], env.SECRET_KEY);
    if (!cfg) return send(400, { error: 'Invalid or corrupted config in the URL. Generate a new one at /configure.' });
    if (m[2] === 'manifest.json') return send(200, manifest(publicBase(req)));
    return send(200, { streams: await streams(m[3], decodeURIComponent(m[4]), cfg, publicBase(req)) });
  }

  return (req: IncomingMessage, res: ServerResponse) => {
    route(req, res).catch((err) => {
      // path only: a GET /configure query may carry an account password
      deps.log({ msg: 'request failed', url: req.url?.split('?')[0], error: String(err) });
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"streams":[]}');
    });
  };
}
