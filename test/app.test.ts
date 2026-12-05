import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp, type Env } from '../src/app.ts';
import { decryptConfig, encrypt, encryptConfig } from '../src/config.ts';
import { filmanWeb, PASSWORD } from './filman-web.ts';
import type { Link, Source } from '../src/source.ts';
import type { Subtitle } from '../src/direct.ts';

const fx = (p: string) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), 'utf8');

type Route = (url: URL, init: RequestInit) => Response | undefined | Promise<Response | undefined>;

const env = (): Env => ({
  SECRET_KEY: 'test-secret',
  TMDB_API_KEY: 'tmdb-key',
  MEDIAFLOW_URL: 'http://mediaflow:8888',
  MEDIAFLOW_PUBLIC_URL: 'https://mf.example',
  MEDIAFLOW_PASSWORD: 'mf-pass',
  BYPARR_URL: 'http://byparr:8191',
  DATA_DIR: mkdtempSync(join(tmpdir(), 'pls-')),
});

async function start(route: Route = () => undefined, opts: { env?: Env; extractTimeoutMs?: number; budgetMs?: number; sources?: Source[] } = {}) {
  const calls: URL[] = [];
  const logs: unknown[] = [];
  const fakeFetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push(url);
    const res = await route(url, init);
    if (!res) throw new Error(`unrouted fetch ${url}`);
    return res;
  };
  const app = createApp({ env: opts.env ?? env(), fetch: fakeFetch as typeof fetch, log: (e) => logs.push(e), extractTimeoutMs: opts.extractTimeoutMs, budgetMs: opts.budgetMs, sources: opts.sources });
  const server = createServer(app).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  test.after(() => server.close());
  return { base, calls, logs, get: (path: string) => fetch(base + path) };
}

/** `extra`: more form fields, e.g. `&cam=1`. */
async function configUrl(base: string, sources = ['zaluknij'], extra = '') {
  const html = await (await fetch(`${base}/configure?${sources.map((s) => `sources=${s}`).join('&')}${extra}`)).text();
  const url = html.match(/(http:\/\/[^"<\s]+\/manifest\.json)/)?.[1];
  assert.ok(url, 'configure page shows a manifest URL');
  return url.replace(/\/manifest\.json$/, '').replace(/^http:\/\/[^/]+/, base); // ADDON_PUBLIC_URL may name another host
}

test('configure page generates a manifest URL that serves a valid manifest', async () => {
  const { base } = await start();
  const page = await fetch(`${base}/configure`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<form/);
  const cfg = await configUrl(base);
  assert.doesNotMatch(cfg, /zaluknij/, 'config is encrypted, not readable');
  const res = await fetch(`${cfg}/manifest.json`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  const m = await res.json();
  assert.deepEqual(m.resources, ['stream']);
  assert.deepEqual(m.types, ['movie', 'series']);
  assert.deepEqual(m.idPrefixes, ['tt']);
  assert.deepEqual(m.catalogs, []);
  assert.ok(m.id && m.name && m.version);
});

test('a broken or tampered config gives a readable 400, not a crash', async () => {
  const { base, get } = await start();
  for (const bad of ['garbage', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']) {
    const res = await get(`/${bad}/manifest.json`);
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /config/i);
  }
  const cfg = await configUrl(base);
  const token = cfg.split('/').pop()!;
  const flipped = token.slice(0, -2) + (token.at(-2) === 'A' ? 'B' : 'A') + token.at(-1);
  assert.equal((await get(`/${flipped}/stream/movie/tt1375666.json`)).status, 400);
  // the same token under another SECRET_KEY is invalid too
  const other = await start(undefined, { env: { ...env(), SECRET_KEY: 'other' } });
  assert.equal((await other.get(`/${token}/manifest.json`)).status, 400);
});

test('unknown path is 404', async () => {
  const { get } = await start();
  assert.equal((await get('/nope')).status, 404);
});

// ---- movie streams ----

const UA = 'Mozilla/5.0 Firefox/159.0';
const html = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html', ...headers } });
const json = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'application/json' } });
const challenge = () => html(fx('zaluknij/cf-challenge.html'), 403, { 'cf-mitigated': 'challenge' });

const SEARCH: Record<string, string> = {
  Incepcja: 'search-incepcja', Inception: 'search-empty', Kiler: 'search-kiler', Diuna: 'search-diuna', Dune: 'search-empty',
  'Miś': 'search-mis', Mis: 'search-empty', 'Wiedźmin': 'search-wiedzmin', 'The Witcher': 'search-empty',
};
const SERIES_PAGES: Record<string, string> = {
  '/serial-online/1029/wiedzmin-the-witcher': 'series-wiedzmin-the-witcher',
  '/serial-online/1028/wiedzmin': 'series-wiedzmin',
  '/serial-online/wiedzmin-the-witcher/16029/odcinek-1': 'episode-wiedzmin-the-witcher-s01e01',
};
const EXTRACT: Record<string, string> = {
  Voe: 'extractor-voe-light-200', Doodstream: 'extractor-doodstream-light-200', FileLions: 'extractor-lulustream-200',
  Vidmoly: 'extractor-vidmoly-200', Vidoza: 'extractor-vidoza-404', Streamtape: 'extractor-vidoza-404',
};

/** Recorded web: TMDB, zaluknij (needs the solved cookie + UA), MediaFlow. */
function web(overrides: Route = () => undefined): Route {
  return async (url, init) => {
    const o = await overrides(url, init);
    if (o) return o;
    const h = new Headers(init.headers);
    if (url.hostname === 'api.themoviedb.org') {
      assert.equal(url.searchParams.get('api_key'), 'tmdb-key');
      const id = url.pathname.split('/').pop();
      try { return json(fx(`tmdb/find-${id}.json`)); } catch { return json(fx('tmdb/find-empty.json')); }
    }
    if (url.hostname === 'zaluknij.cc') {
      if (!h.get('cookie')?.includes('cf_clearance=ok') || h.get('user-agent') !== UA) return challenge();
      if (url.pathname === '/wyszukiwarka') return html(fx(`zaluknij/${SEARCH[url.searchParams.get('phrase')!] ?? 'search-empty'}.html`));
      if (SERIES_PAGES[url.pathname]) return html(fx(`zaluknij/${SERIES_PAGES[url.pathname]}.html`));
      const page = url.pathname.match(/^\/film\/(.+)$/)?.[1];
      try { return html(fx(`zaluknij/movie-${page}.html`)); } catch { return html('not found', 404); }
    }
    if (url.origin === 'http://mediaflow:8888' && url.pathname === '/extractor/video') {
      assert.equal(url.searchParams.get('api_password'), 'mf-pass', 'light takes the password only in the query');
      assert.equal(url.searchParams.get('redirect_stream'), 'false');
      const f = EXTRACT[url.searchParams.get('host')!];
      return f ? json(fx(`mediaflow/${f}.json`), Number(f.slice(-3))) : json(fx('mediaflow/extractor-savefiles-500.json'), 500);
    }
    if (url.href === 'https://savefiles.com/dl') {
      assert.equal(init.method, 'POST');
      assert.match(h.get('user-agent')!, /Chrome/);
      const form = new URLSearchParams(String(init.body));
      assert.equal(form.get('op'), 'embed');
      assert.match(form.get('file_code')!, /^\w{12}$/);
      return html(fx('direct/savefiles-dl-200.html'));
    }
    if (url.href === 'https://vidara.to/api/stream') {
      assert.equal(h.get('content-type'), 'application/json');
      assert.match(JSON.parse(String(init.body)).filecode, /^\w{12,13}$/);
      return json(fx('direct/vidara-stream-200.json'));
    }
    if (url.hostname === 'obejrzyj.to') {
      if (h.get('referer') !== 'https://obejrzyj.to/') return json('{"message":""}', 401);
      if (url.pathname === '/api/v1/search/Diuna') return json(fx('obejrzyj/search-diuna.json'));
      if (url.pathname === '/api/v1/titles/57488') return json(fx('obejrzyj/title-57488-diuna.json'));
      return json(fx('obejrzyj/search-oppenheimer.json'));
    }
    if (url.hostname === 'vidneo.cc' && url.pathname.startsWith('/e/')) return html(fx('direct/vidneo-embed-200.html'));
    if (url.pathname.endsWith('/master.m3u8')) return new Response('#EXTM3U', { status: 200 }); // direct hostings' playlist probe
    if (url.origin === 'http://mediaflow:8888' && url.pathname === '/proxy/stream') {
      assert.equal(h.get('range'), 'bytes=0-0');
      return new Response('x', { status: 206 });
    }
  };
}

function solvedEnv(): Env {
  const e = env();
  writeFileSync(join(e.DATA_DIR, 'cf-zaluknij.cc.json'), JSON.stringify({ cookie: 'cf_clearance=ok', userAgent: UA }));
  return e;
}

async function streams(s: Awaited<ReturnType<typeof start>>, id: string, type = 'movie', sources?: string[], extra = '') {
  const res = await fetch(`${await configUrl(s.base, sources, extra)}/stream/${type}/${id}.json`);
  assert.equal(res.status, 200);
  return (await res.json()).streams as { name: string; description: string; url: string; behaviorHints: Record<string, unknown> }[];
}

/** Follows one addon `/play/` redirect and returns its target. */
async function target(url: string, headers: Record<string, string> = {}) {
  const res = await fetch(url, { redirect: 'manual', headers });
  assert.equal(res.status, 302);
  return new URL(res.headers.get('location')!);
}

test('movie with PL title different from original: playable MediaFlow streams with labels', async () => {
  const s = await start(web(), { env: solvedEnv() });
  const list = await streams(s, 'tt1375666');
  // Incepcja: voe x2 (one row duplicated), doodstream x2, vidmoly, savefiles (direct); vidoza is dead (404), lulustream skipped
  assert.equal(list.length, 6);
  const voe = list.find((x) => x.description.includes('voe.sx'))!;
  assert.match(voe.name, /PL Streams/);
  assert.match(voe.name, /720p/);
  assert.match(voe.description, /Lektor/);
  assert.match(voe.description, /720p/);
  assert.match(voe.description, /zaluknij\.cc · voe\.sx/);
  // torrent-like filename so AIOStreams parses title, year, resolution, language and PL regex
  assert.equal(voe.behaviorHints.filename, 'Inception.2010.720p.WEB-DL.PL.LEKTOR.mp4');
  assert.equal(voe.behaviorHints.indexer, 'zaluknij.cc · voe.sx');
  // AIOStreams marks URLs ending in .m3u8 as live, so players get an addon redirect instead; the ISM
  // suffix tells ExoPlayer it is HLS (WuPlay error 3003 without it), and AIOStreams' regex misses it
  assert.match(voe.url, new RegExp(`^${s.base}/play/[\\w-]+\\.ism/manifest\\(format=m3u8-aapl\\)$`));
  const doodS = list.find((x) => x.description.includes("doodstream"))!;
  assert.match(doodS.url, new RegExp(`^${s.base}/play/[\\w-]+$`), 'progressive streams get no HLS hint');
  assert.equal((await target(doodS.url)).pathname, '/proxy/stream');
  assert.ok(!voe.url.includes('mf-pass'), 'MediaFlow password hidden from AIOStreams');
  const u = await target(voe.url);
  assert.equal(u.origin + u.pathname, 'https://mf.example/proxy/hls/manifest.m3u8');
  assert.equal(u.searchParams.get('api_password'), 'mf-pass');
  assert.match(u.searchParams.get('d')!, /^https:\/\/ugc-cdn-caching/);
  assert.equal(u.searchParams.get('h_referer'), 'https://loritrainingstate.com/e/dszdvbrerfbk');
  assert.ok(u.searchParams.get('h_user-agent'));
  const dood = await target(list.find((x) => x.description.includes('doodstream'))!.url);
  assert.equal(dood.pathname, '/proxy/stream');
  assert.ok(voe.behaviorHints.bingeGroup);
});

test('hostings without a MediaFlow extractor are skipped and logged, never sent to MediaFlow', async () => {
  const s = await start(web(), { env: solvedEnv() });
  const list = await streams(s, 'tt1375666');
  assert.ok(!list.some((x) => /lulustream|veev/.test(x.description)));
  const hosts = s.calls.filter((c) => c.pathname === '/extractor/video').map((c) => c.searchParams.get('d'));
  assert.ok(!hosts.some((d) => /lulustream|veev/.test(d!)));
  assert.ok(s.logs.some((l) => JSON.stringify(l).includes('lulustream.com')));
});

test('Polish production (PL title = original) uses version "Polski"', async () => {
  const s = await start(web(), { env: solvedEnv() });
  const list = await streams(s, 'tt0127626');
  assert.ok(list.length > 0);
  assert.ok(list.every((x) => /\bPL\b/.test(x.description)));
  assert.ok(s.calls.some((c) => c.pathname === '/film/kiler-1997'));
});

test('filename: Napisy has no PL audio token; one title when original equals PL title or folds to nothing', async () => {
  const napisy = (u: URL) => (u.pathname === '/film/incepcja-2010' ? html(fx('zaluknij/movie-incepcja-2010.html').replace(/<td>Lektor<\/td>/g, '<td>Napisy</td>')) : undefined);
  const s = await start(web(napisy), { env: solvedEnv() });
  assert.equal((await streams(s, 'tt1375666'))[0].behaviorHints.filename, 'Inception.2010.720p.WEB-DL.WERSJA.NAPISY.mp4');
  const s2 = await start(web(), { env: solvedEnv() });
  assert.match(String((await streams(s2, 'tt0127626'))[0].behaviorHints.filename), /^Kiler\.1997\./);
  const kanji = (u: URL) => (u.hostname === 'api.themoviedb.org' ? json(fx('tmdb/find-tt1375666.json').replace(/"Inception"/g, '"インセプション"')) : undefined);
  const s3 = await start(web(kanji), { env: solvedEnv() });
  assert.match(String((await streams(s3, 'tt1375666'))[0].behaviorHints.filename), /^Incepcja\.2010\./);
});

test('same title from different years picks the right movie', async () => {
  for (const [id, page] of [['tt1160419', '/film/diuna-dune-2021'], ['tt0087182', '/film/diuna-1984']]) {
    const s = await start(web(), { env: solvedEnv() });
    assert.ok((await streams(s, id)).length > 0);
    const pages = s.calls.filter((c) => c.pathname.startsWith('/film/')).map((c) => c.pathname);
    assert.deepEqual(pages, [page]);
  }
});

test('title missing on zaluknij: tries PL then original title, empty list, logged', async () => {
  // TMDB answer rewritten to Miś / Mis: the Miś search gives 170 unrelated tiles, Mis gives nothing
  const s2 = await start(web((u) => (u.hostname === 'api.themoviedb.org' ? json(fx('tmdb/find-tt1375666.json').replace(/"Incepcja"/g, '"Miś"').replace(/"Inception"/g, '"Mis"')) : undefined)), { env: solvedEnv() });
  assert.deepEqual(await streams(s2, 'tt0082755'), []);
  const phrases = s2.calls.filter((c) => c.pathname === '/wyszukiwarka').map((c) => c.searchParams.get('phrase'));
  assert.deepEqual(phrases, ['Miś', 'Mis']);
  assert.ok(s2.logs.length > 0);
});

test('unknown IMDb id at TMDB gives an empty list', async () => {
  const s = await start(web(), { env: solvedEnv() });
  assert.deepEqual(await streams(s, 'tt0000000'), []);
});

test('MediaFlow timeout or error on one link does not block the others', async () => {
  const hang: Route = (u, init) =>
    u.searchParams.get('host') === 'Vidmoly'
      ? new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))
      : u.searchParams.get('host') === 'Doodstream' ? json(fx('mediaflow/extractor-savefiles-500.json'), 500) : undefined;
  const s = await start(web(hang), { env: solvedEnv(), extractTimeoutMs: 50 });
  const list = await streams(s, 'tt1375666');
  assert.deepEqual(list.map((x) => x.description.split(' · ').at(-1)).sort(), ['savefiles.com', 'voe.sx', 'voe.sx']);
});

test('MediaFlow response without a known endpoint skips the link and logs it', async () => {
  const odd: Route = (u) => (u.searchParams.get('host') === 'Doodstream' ? json(JSON.stringify({ destination_url: 'https://x.example/v.mp4', mediaflow_endpoint: 'new_endpoint' })) : undefined);
  const s = await start(web(odd), { env: solvedEnv() });
  const list = await streams(s, 'tt1375666');
  assert.equal(list.length, 4);
  assert.ok(s.logs.some((l) => JSON.stringify(l).includes('unknown endpoint new_endpoint')));
});

test('changed zaluknij HTML gives an empty list, not 500', async () => {
  const s = await start(web((u) => (u.hostname === 'zaluknij.cc' ? html('<html>redesigned</html>') : undefined)), { env: solvedEnv() });
  assert.deepEqual(await streams(s, 'tt1375666'), []);
});

test('disabled source returns no streams and fetches nothing', async () => {
  const s = await start(web(), { env: solvedEnv() });
  const res = await fetch(`${await configUrl(s.base, ['none'])}/stream/movie/tt1375666.json`);
  assert.deepEqual(await res.json(), { streams: [] });
  assert.equal(s.calls.length, 0);
});

test('Cloudflare challenge: empty list now, one background Byparr solve, persisted, then streams', async () => {
  let solves = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const byparr: Route = async (u, init) => {
    if (u.origin !== 'http://byparr:8191') return;
    solves++;
    assert.equal(JSON.parse(String(init.body)).cmd, 'request.get');
    await gate;
    return json(JSON.stringify({ status: 'ok', solution: { userAgent: UA, cookies: [{ name: 'other', value: 'x' }, { name: 'cf_clearance', value: 'ok' }] } }));
  };
  const e = env();
  const s = await start(web(byparr), { env: e });
  assert.deepEqual(await streams(s, 'tt1375666'), []);
  assert.deepEqual(await streams(s, 'tt0127626'), []);
  assert.equal(solves, 1, 'single-flight');
  assert.ok(s.logs.some((l) => /challenge/i.test(JSON.stringify(l))));
  release();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await streams(s, 'tt1375666')).length, 6);
  // a restarted app reuses the persisted cookie without solving again
  const restarted = await start(web(byparr), { env: e });
  assert.equal((await streams(restarted, 'tt1375666')).length, 6);
  assert.equal(solves, 1);
});

test('movie request with only a TV result at TMDB gives an empty list and no zaluknij call', async () => {
  const s = await start(web(), { env: solvedEnv() });
  assert.deepEqual(await streams(s, 'tt5180504'), []);
  assert.ok(!s.calls.some((c) => c.hostname === 'zaluknij.cc'));
  assert.ok(s.logs.some((l) => /type/i.test(JSON.stringify(l))));
});

test('unknown release year at TMDB matches by title only and logs it', async () => {
  const noYear = (u: URL) => (u.hostname === 'api.themoviedb.org' ? json(fx('tmdb/find-tt1375666.json').replace(/"release_date":"[^"]*"/, '"release_date":""')) : undefined);
  const s = await start(web(noYear), { env: solvedEnv() });
  assert.equal((await streams(s, 'tt1375666')).length, 6);
  assert.ok(s.logs.some((l) => /year/i.test(JSON.stringify(l))));
});

test('MediaFlow non-JSON error keeps the HTTP status in the log', async () => {
  const bad: Route = (u) => (u.searchParams.get('host') === 'Voe' ? html('<html>Bad Gateway</html>', 502) : undefined);
  const s = await start(web(bad), { env: solvedEnv() });
  await streams(s, 'tt1375666');
  assert.ok(s.logs.some((l) => JSON.stringify(l).includes('502')));
});

test('configure page uses the first x-forwarded-proto value', async () => {
  const { base } = await start();
  const page = await (await fetch(`${base}/configure?sources=zaluknij`, { headers: { 'x-forwarded-proto': 'https, http' } })).text();
  assert.match(page, /https:\/\/127\.0\.0\.1:\d+\/[^/]+\/manifest\.json/);
});

// ---- series, cache, logs, lazy mode ----

test('series episode: TMDB → series page (nearest year) → episode page → streams', async () => {
  const s = await start(web(), { env: solvedEnv() });
  const list = await streams(s, 'tt5180504:1:1', 'series');
  // episode: voe, doodstream, vidmoly x2 each; vidoza dead, savefiles x2 direct, lulustream skipped
  assert.equal(list.length, 8);
  const voe = list.find((x) => x.description.includes('voe.sx'))!;
  assert.match(String(voe.behaviorHints.filename), /^The\.Witcher\.S01E01\.720p\.WEB-DL\.PL\.(DUBBING|LEKTOR)\.mp4$/);
  const tokens = new Set(list.map((x) => String(x.behaviorHints.filename).match(/\.PL\.(\w+)\.mp4$/)?.[1]));
  assert.deepEqual([...tokens].sort(), ['DUBBING', 'LEKTOR']);
  const pages = s.calls.filter((c) => c.pathname.startsWith('/serial-online/')).map((c) => c.pathname);
  assert.ok(pages.includes('/serial-online/wiedzmin-the-witcher/16029/odcinek-1'));
  assert.equal(pages.filter((p) => p === '/serial-online/1029/wiedzmin-the-witcher').length, 1, 'series page fetched once');
});

test('missing season or episode, or a bad series id, gives an empty list', async () => {
  const s = await start(web(), { env: solvedEnv() });
  assert.deepEqual(await streams(s, 'tt5180504:9:9', 'series'), []);
  assert.deepEqual(await streams(s, 'tt5180504:1:99', 'series'), []);
  assert.deepEqual(await streams(s, 'tt5180504', 'series'), []);
  assert.deepEqual(await streams(s, 'tt1375666:1:1', 'series'), [], 'a movie id asked as series');
});

test('second request for the same title makes no TMDB or zaluknij request', async () => {
  const s = await start(web(), { env: solvedEnv() });
  assert.equal((await streams(s, 'tt1375666')).length, 6);
  assert.equal((await streams(s, 'tt5180504:1:1', 'series')).length, 8);
  const before = s.calls.length;
  assert.equal((await streams(s, 'tt1375666')).length, 6);
  assert.equal((await streams(s, 'tt5180504:1:1', 'series')).length, 8);
  const again = s.calls.slice(before);
  assert.ok(!again.some((c) => c.hostname === 'api.themoviedb.org' || c.hostname === 'zaluknij.cc'));
  assert.ok(!again.some((c) => c.pathname === '/extractor/video'), 'extraction results cached too');
  // another episode of a cached series: no TMDB, no search
  await streams(s, 'tt5180504:9:9', 'series');
  assert.ok(!s.calls.slice(before).some((c) => c.hostname === 'api.themoviedb.org' || c.pathname === '/wyszukiwarka'));
});

test('empty results are cached too', async () => {
  const s = await start(web(), { env: solvedEnv() });
  await streams(s, 'tt0000000');
  const before = s.calls.length;
  await streams(s, 'tt0000000');
  assert.equal(s.calls.length, before);
});

test('each /stream request logs stage timings', async () => {
  const s = await start(web(), { env: solvedEnv() });
  await streams(s, 'tt1375666');
  const t = s.logs.find((l) => (l as { msg?: string }).msg === 'stream') as { ms: Record<string, number>; id: string; streams: number };
  assert.equal(t.id, 'tt1375666');
  assert.equal(t.streams, 6);
  for (const k of ['tmdb', 'search', 'links', 'extract']) assert.equal(typeof t.ms[k], 'number', k);
});

test('hostings without an extractor are logged with an occurrence counter', async () => {
  const s = await start(web(), { env: solvedEnv() });
  await streams(s, 'tt1375666');
  await streams(s, 'tt5180504:1:1', 'series');
  const last = s.logs.filter((l) => (l as { msg?: string }).msg === 'no extractor, skipped').at(-1) as { counts: Record<string, number> };
  assert.equal(last.counts['lulustream.com'], 3); // 1 on the movie page + 2 on the episode page
});

test('lazy mode: MediaFlow redirect URLs, no extraction inside /stream', async () => {
  const s = await start(web(), { env: { ...solvedEnv(), EXTRACT_MODE: 'lazy' } });
  const list = await streams(s, 'tt1375666');
  assert.equal(list.length, 7, 'every MediaFlow link unchecked (voe x2, dood x2, vidmoly, vidoza) + savefiles resolved directly');
  assert.ok(!s.calls.some((c) => c.pathname === '/extractor/video'));
  const u = await target(list.find((x) => x.description.includes('vidoza'))!.url);
  assert.equal(u.origin + u.pathname, 'https://mf.example/extractor/video');
  assert.equal(u.searchParams.get('host'), 'Vidoza');
  assert.equal(u.searchParams.get('redirect_stream'), 'true');
  assert.equal(u.searchParams.get('api_password'), 'mf-pass');
});

// ---- review fixes ----

test('request budget: a hanging site gives an empty list in time, logged, never 500', async () => {
  const hang: Route = (u, init) =>
    u.hostname === 'zaluknij.cc' ? new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))) : undefined;
  const s = await start(web(hang), { env: solvedEnv(), budgetMs: 50 });
  const t0 = Date.now();
  assert.deepEqual(await streams(s, 'tt1375666'), []);
  assert.ok(Date.now() - t0 < 1000);
  assert.ok(s.logs.some((l) => /budget|timeout|abort/i.test(JSON.stringify(l))));
});

test('budget holds even when a stage ignores the abort signal', async () => {
  const never: Route = (u) => (u.hostname === 'zaluknij.cc' ? new Promise(() => {}) : undefined);
  const s = await start(web(never), { env: solvedEnv(), budgetMs: 50 });
  assert.deepEqual(await streams(s, 'tt1375666'), []);
});

test('unknown year keeps the first name match in search order', async () => {
  const noYear = (u: URL) => (u.hostname === 'api.themoviedb.org' ? json(fx('tmdb/find-tt1160419.json').replace(/"release_date":"[^"]*"/, '"release_date":""')) : undefined);
  const s = await start(web(noYear), { env: solvedEnv() });
  await streams(s, 'tt1160419');
  assert.deepEqual(s.calls.filter((c) => c.pathname.startsWith('/film/')).map((c) => c.pathname), ['/film/diuna-dune-2021']);
});

test('a failed extraction is retried after its short TTL expires', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const s = await start(web(), { env: solvedEnv() });
  const vidoza = () => s.calls.filter((c) => c.searchParams.get('host') === 'Vidoza').length;
  await streams(s, 'tt1375666');
  await streams(s, 'tt1375666');
  assert.equal(vidoza(), 1);
  now += 2 * 60_000 + 1;
  await streams(s, 'tt1375666');
  assert.equal(vidoza(), 2);
});

test('configure with no source checked asks for one', async () => {
  const { base } = await start();
  const page = await (await fetch(`${base}/configure?submitted=1&lang=pl`)).text();
  assert.match(page, /Wybierz co najmniej jedno źródło\./);
  assert.doesNotMatch(await (await fetch(`${base}/configure?lang=pl`)).text(), /Wybierz co najmniej/);
});

test('Byparr non-JSON error is logged with its HTTP status', async () => {
  const byparr: Route = (u) => (u.origin === 'http://byparr:8191' ? html('<html>Bad Gateway</html>', 502) : undefined);
  const s = await start(web(byparr));
  await streams(s, 'tt1375666');
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(s.logs.some((l) => /solve failed.*502/.test(JSON.stringify(l))));
});

// ---- playback fixes ----

test('a forged or broken /play token is a 400, never a redirect or 500', async () => {
  const s = await start(web(), { env: solvedEnv() });
  const good = (await streams(s, 'tt1375666'))[0].url;
  const token = good.split('/').pop()!;
  const flipped = token.slice(0, -2) + (token.at(-2) === 'A' ? 'B' : 'A') + token.at(-1);
  for (const bad of ['garbage', flipped, '']) assert.equal((await fetch(`${s.base}/play/${bad}`, { redirect: 'manual' })).status, 400);
});

test('ADDON_PUBLIC_URL sets the base of /play URLs', async () => {
  const s = await start(web(), { env: { ...solvedEnv(), ADDON_PUBLIC_URL: 'http://addon.lan:7000' } });
  assert.match((await streams(s, 'tt1375666'))[0].url, /^http:\/\/addon\.lan:7000\/play\//);
  const page = await fetch(`${s.base}/configure?sources=zaluknij&lang=en`);
  assert.equal(page.headers.get('vary'), 'Accept-Language');
  const html = await page.text();
  assert.match(html, /value="http:\/\/addon\.lan:7000\/[\w-]+\/manifest\.json"/, 'step 3: install URL on the public base');
  assert.match(html, /href="stremio:\/\/addon\.lan:7000\/[\w-]+\/manifest\.json"/);
});

test('a /proxy/stream link whose first byte does not come is dropped', async () => {
  const dead: Route = (u) => (u.pathname === '/proxy/stream' ? new Response('', { status: 502 }) : undefined);
  const s = await start(web(dead), { env: solvedEnv() });
  const list = await streams(s, 'tt1375666');
  assert.ok(!list.some((x) => x.description.includes('doodstream')));
  assert.equal(list.length, 4);
  const probe = s.calls.find((c) => c.pathname === '/proxy/stream')!;
  assert.equal(probe.origin, 'http://mediaflow:8888', 'probe goes to the internal MediaFlow URL');
});

test('a /proxy/stream link whose probe answers 403 is dropped', async () => {
  const s = await start(web((u) => (u.pathname === '/proxy/stream' ? new Response('', { status: 403 }) : undefined)), { env: solvedEnv() });
  assert.ok(!(await streams(s, 'tt1375666')).some((x) => x.description.includes('doodstream')));
});

// ---- direct hostings (PLS-6) ----

const errors = (s: Awaited<ReturnType<typeof start>>) => s.logs.filter((l) => (l as { msg?: string }).msg === 'extract failed').map((l) => (l as { error: string }).error);

function noMediaflowEnv(): Env {
  const { MEDIAFLOW_URL, MEDIAFLOW_PUBLIC_URL, MEDIAFLOW_PASSWORD, ...rest } = solvedEnv();
  return rest;
}

test('without MediaFlow: only direct hostings, played straight from the hosting, no MediaFlow call', async () => {
  const s = await start(web(), { env: noMediaflowEnv() });
  const list = await streams(s, 'tt1160419'); // Diuna 2021: savefiles + vidara
  assert.deepEqual(list.map((x) => x.description.split(' · ').at(-1)).sort(), ['savefiles.com', 'vidara.to']);
  assert.ok(!s.calls.some((c) => c.hostname === 'mediaflow'));
  const sf = await target(list.find((x) => x.description.includes('savefiles'))!.url);
  assert.match(sf.href, /^https:\/\/s4\.savefiles\.com\/hls2\/.+\/master\.m3u8\?t=/);
  const vd = await target(list.find((x) => x.description.includes('vidara'))!.url);
  assert.match(vd.pathname, /\/master\.m3u8$/);
  const skipped = s.logs.find((l) => (l as { msg?: string }).msg === 'no extractor, skipped') as { hostings: string[] };
  assert.ok(skipped.hostings.includes('voe.sx'), 'MediaFlow hostings count as skipped without MediaFlow');
});

test('without MediaFlow, lazy mode still resolves direct links in /stream', async () => {
  const s = await start(web(), { env: { ...noMediaflowEnv(), EXTRACT_MODE: 'lazy' } });
  const list = await streams(s, 'tt1375666');
  assert.equal(list.length, 1);
  assert.equal((await target(list[0].url)).hostname, 's4.savefiles.com');
});

test('with MediaFlow: direct and MediaFlow links side by side', async () => {
  const s = await start(web(), { env: solvedEnv() });
  const list = await streams(s, 'tt1160419');
  const hosts = list.map((x) => x.description.split(' · ').at(-1));
  for (const h of ['savefiles.com', 'vidara.to', 'voe.sx', 'vidmoly.net']) assert.ok(hosts.includes(h), h);
  const sent = s.calls.filter((c) => c.pathname === '/extractor/video').map((c) => c.searchParams.get('d'));
  assert.ok(!sent.some((d) => /savefiles|vidara/.test(d!)), 'direct hostings never go to MediaFlow');
});

test('direct hosting error or a page without a stream URL drops the link and logs it', async () => {
  const broken: Route = (u) =>
    u.hostname === 'savefiles.com' ? html('<html>File was deleted</html>') : u.hostname === 'vidara.to' ? json('{"error":"x"}', 404) : undefined;
  const s = await start(web(broken), { env: noMediaflowEnv() });
  assert.deepEqual(await streams(s, 'tt1160419'), []);
  assert.ok(errors(s).some((e) => /savefiles: no sources/.test(e)));
  assert.ok(errors(s).some((e) => /vidara\.to 404/.test(e)));
});

test('a direct stream URL that answers 404 (deleted file, API still gives a URL) is dropped', async () => {
  const dead: Route = (u) => (u.hostname.endsWith('s1q2105.com') ? html('<h1>404 Not Found</h1>', 404) : undefined);
  const s = await start(web(dead), { env: noMediaflowEnv() });
  assert.deepEqual((await streams(s, 'tt1160419')).map((x) => x.description.split(' · ').at(-1)), ['savefiles.com']);
  assert.ok(errors(s).some((e) => /vidara\.to: stream 404/.test(e)), errors(s).join());
});

test('vidara on an s*-s1001604 server (Range from offset 0, players fail) is dropped, never probed', async () => {
  const broken: Route = (u) =>
    u.href === 'https://vidara.to/api/stream' ? json(fx('direct/vidara-stream-200.json').replace('s8-s251300.s1q2105.com', 's12-s1001604.97bf1.com')) : undefined;
  const s = await start(web(broken), { env: noMediaflowEnv() });
  assert.deepEqual((await streams(s, 'tt1160419')).map((x) => x.description.split(' · ').at(-1)), ['savefiles.com']);
  assert.ok(errors(s).some((e) => /vidara: broken server s12-s1001604\.97bf1\.com/.test(e)), errors(s).join());
  assert.ok(!s.calls.some((c) => c.hostname.endsWith('97bf1.com')));
});

test('MEDIAFLOW_PUBLIC_URL with a subpath (reverse proxy) keeps the subpath in player URLs', async () => {
  const s = await start(web(), { env: { ...solvedEnv(), MEDIAFLOW_PUBLIC_URL: 'https://addon.example/mf' } });
  const list = await streams(s, 'tt1375666');
  const voe = await target(list.find((x) => x.description.includes('voe.sx'))!.url);
  assert.equal(voe.origin + voe.pathname, 'https://addon.example/mf/proxy/hls/manifest.m3u8');
  const dood = await target(list.find((x) => x.description.includes('doodstream'))!.url);
  assert.equal(dood.origin + dood.pathname, 'https://addon.example/mf/proxy/stream');
});

// ---- configure UI, logo ----

const page = (base: string, q = '', headers: Record<string, string> = {}) => fetch(`${base}/configure${q}`, { headers }).then((r) => r.text());

test('configure page language: ?lang wins, else Accept-Language', async () => {
  const { base } = await start();
  assert.match(await page(base, '', { 'accept-language': 'pl-PL,pl;q=0.9' }), /<html lang="pl"[\s\S]*Wybierz źródła/);
  assert.match(await page(base, '', { 'accept-language': 'de,en;q=0.5' }), /<html lang="en"[\s\S]*Choose sources/);
  const en = await page(base, '?lang=en&sources=zaluknij', { 'accept-language': 'pl' });
  assert.match(en, /<html lang="en"/);
  assert.match(en, /href="\/configure\?lang=pl&#38;sources=zaluknij"/, 'switch keeps other params');
  assert.match(en, /Generate URL/);
});

test('configure page lists hostings from code, with MediaFlow', async () => {
  const { base } = await start();
  const html = await page(base, '?lang=en');
  assert.match(html, /MediaFlow: yes/);
  assert.match(html, /every hosting works/);
  assert.match(html, /voe\.sx<\/td><td>via MediaFlow<\/td><td><span class="ok">works/);
  assert.match(html, /savefiles\.com<\/td><td>direct/);
  assert.doesNotMatch(html, /lulustream\.com/);
  // IP-bound hostings (Byse, KVS): MediaFlow carries them outside the addon's network
  for (const h of ['byse', 'fsst\\.online', 'secvideo1\\.online']) assert.match(html, new RegExp(`${h}</td><td>direct</td><td><span class="ok">works</span> <small>outside the addon's network the stream goes through MediaFlow</small>`));
  assert.match(html, /savefiles\.com<\/td><td>direct<\/td><td><span class="ok">works<\/span><\/td>/);
});

test('configure page: CAM and AI versions unchecked by default, kept checked after submit, in the config', async () => {
  const { base } = await start();
  const pl = await page(base, '?lang=pl');
  assert.match(pl, /Wersje i jakość[\s\S]*<input type="checkbox" name="cam" value="1"><b>CAM<\/b>[\s\S]*<input type="checkbox" name="ai" value="1"><b>Wersje AI<\/b><small>lektor, napisy, dubbing/);
  assert.match(await page(base, '?lang=en'), /Versions and quality[\s\S]*name="cam" value="1"><b>CAM[\s\S]*name="ai" value="1"><b>AI versions<\/b><small>voice-over, subtitles, dubbing/);
  const body = new URLSearchParams('submitted=1&lang=en&sources=zaluknij&cam=1&ai=1');
  const res = await (await fetch(`${base}/configure`, { method: 'POST', body })).text();
  assert.match(res, /name="cam" value="1" checked>[\s\S]*name="ai" value="1" checked>/);
  const token = res.match(/http:\/\/[^"<\s]+\/([^/]+)\/manifest\.json/)![1];
  const cfg = decryptConfig(token, 'test-secret')!;
  assert.deepEqual([cfg.cam, cfg.ai], [true, true]);
  body.delete('ai');
  const camOnly = await (await fetch(`${base}/configure`, { method: 'POST', body })).text();
  assert.match(camOnly, /name="cam" value="1" checked>[\s\S]*name="ai" value="1">/);
});

test('configure page: response time limit field shows 5500 by default, hint about AIOStreams; 8000 goes into the config, 7800 is rounded to 8000 (step 500), 20000 is clamped, 5500 and garbage are not stored', async () => {
  const { base } = await start();
  assert.match(await page(base, '?lang=pl'), /<label>Limit czasu odpowiedzi \(ms\)<input type="number" name="timeoutMs" min="1000" max="12000" step="500" value="5500"><\/label><p>[^<]*AIOStreams[^<]*<\/p>/);
  assert.match(await page(base, '?lang=en'), /<label>Response time limit \(ms\)<input type="number" name="timeoutMs"[^>]*value="5500"><\/label><p>[^<]*AIOStreams[^<]*<\/p>/);
  const post = async (timeout: string) => {
    const res = await (await fetch(`${base}/configure`, { method: 'POST', body: new URLSearchParams(`submitted=1&lang=en&sources=zaluknij&timeoutMs=${timeout}`) })).text();
    return { res, cfg: decryptConfig(res.match(/http:\/\/[^"<\s]+\/([^/]+)\/manifest\.json/)![1], 'test-secret')! };
  };
  const eight = await post('8000');
  assert.match(eight.res, /name="timeoutMs"[^>]*value="8000">/);
  assert.equal(eight.cfg.timeoutMs, 8000);
  assert.equal((await post('7800')).cfg.timeoutMs, 8000);
  assert.equal((await post('20000')).cfg.timeoutMs, 12000);
  assert.equal((await post('200')).cfg.timeoutMs, 1000);
  assert.ok(!('timeoutMs' in (await post('5500')).cfg), 'the default is not stored');
  const junk = await post('abc');
  assert.ok(!('timeoutMs' in junk.cfg));
  assert.match(junk.res, /name="timeoutMs"[^>]*value="5500">/);
});

test('configure page without MediaFlow: only direct hostings work', async () => {
  const { MEDIAFLOW_URL, ...noMf } = env();
  const { base } = await start(undefined, { env: noMf });
  const html = await page(base, '?lang=en');
  assert.match(html, /MediaFlow: none/);
  assert.match(html, /Only direct hostings will work: savefiles\.com, vidara\.to, vidneo\.cc, fsst\.online, byse, cda\.pl, streamtape\.com, secvideo1\.online, vidara\.so, vidaraa\.cc\./);
  assert.match(html, /voe\.sx<\/td><td>via MediaFlow<\/td><td><span class="no">needs MediaFlow/);
  assert.match(html, /vidara\.to<\/td><td>direct<\/td><td><span class="ok">works<\/span><\/td>/);
  // IP-bound hostings work here, but may fail away from the addon's network (LTE); MediaFlow fixes that
  assert.match(html, /byse<\/td><td>direct<\/td><td><span class="ok">works<\/span> <small>may not play outside the addon's network \(e\.g\. on LTE\); with MediaFlow it works everywhere<\/small>/);
  const pl = await page(base, '?lang=pl');
  assert.match(pl, /MediaFlow: brak/);
  assert.match(pl, /fsst\.online<\/td><td>bezpośrednio<\/td><td><span class="ok">działa<\/span> <small>może nie działać poza siecią, w której działa addon \(np\. na LTE\); z MediaFlow działa wszędzie<\/small>/);
});

test('logo is served and manifest.logo is absolute', async () => {
  const { base } = await start();
  const res = await fetch(`${base}/logo.png`);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.match(res.headers.get('cache-control') ?? '', /max-age/);
  assert.ok((await res.arrayBuffer()).byteLength > 100);
  assert.equal((await fetch(`${base}/favicon.png`)).status, 200);
  assert.equal((await (await fetch(`${base}/manifest.json`)).json()).logo, `${base}/logo.png`);
  const cfg = await configUrl(base);
  assert.equal((await (await fetch(`${cfg}/manifest.json`)).json()).logo, `${base}/logo.png`);
});

// ---- PLS-9: many sources, hosting choice ----

const vidaraLink = (service: string): Link => ({ embedUrl: `https://vidara.to/e/${service.padEnd(13, 'x')}`, hosting: 'vidara.to', version: 'Lektor', quality: 'wysoka', service });
const source = (name: string, links: Source['links']): Source => ({ name, links });

test('sources run in parallel: one failing and one hanging source do not stop the others, both logged', async () => {
  let seen: unknown;
  const sources = [
    source('other', async (q) => ((seen = q), [vidaraLink('other')])),
    source('broken', async () => { throw new Error('boom'); }),
    source('hang', () => new Promise(() => {})),
  ];
  const s = await start(web(), { env: solvedEnv(), budgetMs: 300, sources });
  const list = await streams(s, 'tt1375666', 'movie', ['other', 'broken', 'hang']);
  assert.deepEqual(list.map((x) => x.description), ['Lektor PL · 720p · other · vidara.to']);
  const failed = s.logs.filter((l) => (l as { msg?: string }).msg === 'source failed') as { source: string; error: string }[];
  assert.deepEqual(failed.map((l) => l.source).sort(), ['broken', 'hang']);
  assert.match(failed.find((l) => l.source === 'broken')!.error, /boom/);
  assert.match(failed.find((l) => l.source === 'hang')!.error, /budget/);
  assert.deepEqual((seen as { title: { imdb: string; tmdb: number } }).title.imdb, 'tt1375666');
  assert.equal((seen as { title: { tmdb: number } }).title.tmdb, 27205);
});

/** Real clock plus `skew` ms: strikes need elapsed time, the 2 min skip needs a jump. */
function skewedClock(t: { mock: { method: (o: DateConstructor, m: 'now', f: () => number) => unknown } }) {
  const real = Date.now.bind(Date);
  const clock = { skew: 0 };
  t.mock.method(Date, 'now', () => real() + clock.skew);
  return clock;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const timeout = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');

test('a source that times out twice in a row is skipped for 2 min, then needs 2 strikes again; one failure, a plain error or an empty result is not', async (t) => {
  const clock = skewedClock(t);
  const calls: Record<string, number> = {};
  const counted = (name: string, links: Source['links']) => source(name, (q, ctx) => ((calls[name] = (calls[name] ?? 0) + 1), links(q, ctx)));
  const sources = [
    counted('ok', async () => [vidaraLink('ok')]),
    counted('down', async () => { await sleep(200); throw timeout(); }),
    counted('hang', () => new Promise(() => {})),
    counted('flaky', async () => { if (calls.flaky % 2 === 0) return new Promise(() => {}); return []; }), // answers, hangs, answers…: success resets
    counted('broken', async () => { throw new Error('HTML changed'); }),
    counted('empty', async () => []),
  ];
  const names = sources.map((x) => x.name);
  const s = await start(web(), { env: solvedEnv(), budgetMs: 300, sources });
  const round = async () => ((clock.skew += 10_000), streams(s, 'tt1375666', 'movie', names));
  await round();
  await round();
  assert.deepEqual(calls, { ok: 2, down: 2, hang: 2, flaky: 2, broken: 2, empty: 2 }, 'one strike: still tried');
  const t0 = performance.now();
  const list = await round();
  assert.ok(performance.now() - t0 < 250, 'no wait for the skipped hanging source');
  assert.deepEqual(list.map((x) => x.description), ['Lektor PL · 720p · ok · vidara.to']);
  assert.deepEqual(calls, { ok: 3, down: 2, hang: 2, flaky: 3, broken: 3, empty: 3 }, 'two strikes in a row: skipped');
  const skipped = s.logs.filter((l) => (l as { msg?: string }).msg === 'source skipped') as { source: string }[];
  assert.deepEqual(skipped.map((l) => l.source).sort(), ['down', 'hang']);
  clock.skew += 2 * 60_000;
  await round();
  await round();
  assert.deepEqual(calls, { ok: 5, down: 4, hang: 4, flaky: 5, broken: 5, empty: 5 }, 'after 2 min: tried, and one strike is not enough again');
});

test('breaker strikes: not when TMDB ate the budget, once for concurrent requests, a plain error keeps the count', async (t) => {
  const clock = skewedClock(t);
  const calls: Record<string, number> = {};
  const counted = (name: string, links: Source['links']) => source(name, (q, ctx) => ((calls[name] = (calls[name] ?? 0) + 1), links(q, ctx)));
  let slowTmdb = true;
  const tmdb: Route = async (u) => (u.hostname === 'api.themoviedb.org' && slowTmdb ? (await sleep(220), json(fx('tmdb/find-tt1375666.json'))) : undefined);
  // hangs, but call 5 is a plain error between two strikes
  const sources = [counted('hang', () => (calls.hang === 5 ? Promise.reject(new Error('HTML changed')) : new Promise(() => {})))];
  const s = await start(web(tmdb), { env: solvedEnv(), budgetMs: 300, sources });
  const ask = (id: string) => ((clock.skew += 10_000), streams(s, id, 'movie', ['hang']));
  await ask('tt1'); // the source had ~80 ms of 300: no strike
  await ask('tt2');
  slowTmdb = false;
  assert.equal(calls.hang, 2);
  clock.skew += 10_000;
  await Promise.all([streams(s, 'tt1375666', 'movie', ['hang']), streams(s, 'tt1375666', 'movie', ['hang'])]); // one hiccup: one strike
  await ask('tt1375666'); // plain error: the count stays 1
  await ask('tt1375666'); // second strike
  assert.equal(calls.hang, 6);
  await ask('tt1375666');
  assert.equal(calls.hang, 6, 'skipped');
});

test('episode request passes season and episode to the source', async () => {
  let seen: { season?: number; episode?: number } = {};
  const s = await start(web(), { env: solvedEnv(), sources: [source('other', async (q) => ((seen = q), []))] });
  await streams(s, 'tt5180504:2:3', 'series', ['other']);
  assert.equal(seen.season, 2);
  assert.equal(seen.episode, 3);
});

test('cache keys and logs are per source: the same key in two sources does not collide', async () => {
  const sources = ['a', 'b'].map((name) =>
    source(name, async (_q, ctx) => {
      const svc = await ctx.cached('links:x', 'links', async () => name);
      ctx.log({ msg: 'hello' });
      return [vidaraLink(svc)];
    }),
  );
  const s = await start(web(), { env: solvedEnv(), sources });
  const list = await streams(s, 'tt1375666', 'movie', ['a', 'b']);
  assert.deepEqual(list.map((x) => x.description).sort(), ['Lektor PL · 720p · a · vidara.to', 'Lektor PL · 720p · b · vidara.to']);
  const hello = s.logs.filter((l) => (l as { msg?: string }).msg === 'hello') as { source: string; id: string }[];
  assert.deepEqual(hello.map((l) => l.source).sort(), ['a', 'b']);
  assert.ok(hello.every((l) => l.id === 'tt1375666'));
  const stream = s.logs.find((l) => (l as { msg?: string }).msg === 'stream') as { sources: Record<string, number> };
  assert.deepEqual(stream.sources, { a: 1, b: 1 });
});

test('a disabled hosting is neither extracted nor returned', async () => {
  const s = await start(web(), { env: solvedEnv() });
  const cfg = encryptConfig({ sources: ['zaluknij'], hostsOff: ['voe.sx', 'savefiles.com'] }, 'test-secret');
  const list = (await (await fetch(`${s.base}/${cfg}/stream/movie/tt1375666.json`)).json()).streams as { description: string }[];
  assert.equal(list.length, 3); // doodstream x2, vidmoly
  assert.ok(!list.some((x) => /voe\.sx|savefiles/.test(x.description)));
  assert.ok(!s.calls.some((c) => c.searchParams.get('host') === 'Voe' || c.hostname === 'savefiles.com'));
});

test('an old config URL with sources only keeps every hosting on', async () => {
  const s = await start(web(), { env: solvedEnv() });
  const cfg = encryptConfig({ sources: ['zaluknij'] } as never, 'test-secret');
  const res = await fetch(`${s.base}/${cfg}/stream/movie/tt1375666.json`);
  assert.equal((await res.json()).streams.length, 6);
});

test('configure: unchecked hostings go to the config as off; MediaFlow hostings only with MediaFlow', async () => {
  const s = await start(web(), { env: solvedEnv() });
  const html = await page(s.base, '?lang=en');
  assert.match(html, /<input type="checkbox" name="hosts" value="voe\.sx" checked/);
  assert.match(html, /<input type="checkbox" name="hosts" value="savefiles\.com" checked/);
  const on = ['savefiles.com', 'vidara.to', 'doodstream.com', 'vidmoly.net', 'vidmoly.me', 'vidoza.net', 'streamtape.com'];
  const form = await page(s.base, `?submitted=1&lang=en&sources=zaluknij&${on.map((h) => `hosts=${h}`).join('&')}`);
  assert.match(form, /value="voe\.sx" aria-label/, 'unchecked hosting stays unchecked');
  const cfg = form.match(/http:\/\/[^"<\s]+\/([^/]+)\/manifest\.json/)![1];
  const list = (await (await fetch(`${s.base}/${cfg}/stream/movie/tt1375666.json`)).json()).streams as { description: string }[];
  assert.equal(list.length, 4);
  assert.ok(!list.some((x) => /voe\.sx/.test(x.description)));
  const { MEDIAFLOW_URL, ...noMf } = env();
  const bare = await start(undefined, { env: noMf });
  const noMfHtml = await page(bare.base, '?lang=pl');
  assert.match(noMfHtml, /value="voe\.sx" disabled/);
  assert.match(noMfHtml, /Odznacz/);
});

// ---- PLS-10: obejrzyj.to, vidneo ----

const vidneoLink = (code: string, version: string, quality: string): Link => ({ embedUrl: `https://vidneo.cc/e/${code}`, hosting: 'vidneo.cc', version, quality, service: 'obejrzyj' });

test('vidneo: embed page → HLS master straight from vidneo; AI versions (opted in) marked in description and filename', async () => {
  const links = [vidneoLink('7urSq3rR2zH', 'Lektor PL', '1080p'), vidneoLink('PkuoiG6jqiv', 'Lektor PL AI', '4k'), vidneoLink('a', 'Napisy PL AI', '720p')];
  const s = await start(web(), { env: noMediaflowEnv(), sources: [source('obejrzyj', async () => links)] });
  const list = await streams(s, 'tt1375666', 'movie', ['obejrzyj'], '&ai=1');
  assert.deepEqual(list.map((x) => x.description), [
    'Lektor PL · 1080p · obejrzyj.to · vidneo.cc',
    'Lektor PL AI · 2160p · obejrzyj.to · vidneo.cc',
    'Napisy PL AI · 720p · obejrzyj.to · vidneo.cc',
  ]);
  assert.deepEqual(list.map((x) => x.behaviorHints.filename), [
    'Inception.2010.1080p.WEB-DL.PL.LEKTOR.mp4',
    'Inception.2010.2160p.WEB-DL.PL.LEKTOR.AI.mp4',
    'Inception.2010.720p.WEB-DL.WERSJA.NAPISY.AI.mp4',
  ]);
  assert.equal((await target(list[0].url)).href, 'https://vidneo.cc/hls/cmwaqpnc40mknqj0i188h0ivi/master.m3u8');
  assert.ok(s.calls.some((c) => c.href === 'https://vidneo.cc/hls/cmwaqpnc40mknqj0i188h0ivi/master.m3u8'), 'playlist probed');
});

test('vidneo: dead master playlist or an embed page without one drops the link, logged', async () => {
  const dead: Route = (u) => (u.pathname.startsWith('/hls/') ? html('not found', 404) : u.pathname === '/e/gone' ? html('<html>404</html>') : undefined);
  const s = await start(web(dead), { env: noMediaflowEnv(), sources: [source('obejrzyj', async () => [vidneoLink('7urSq3rR2zH', 'PL', '1080p'), vidneoLink('gone', 'PL', '1080p')])] });
  assert.deepEqual(await streams(s, 'tt1375666', 'movie', ['obejrzyj']), []);
  assert.ok(errors(s).some((e) => /vidneo\.cc: stream 404/.test(e)), errors(s).join());
  assert.ok(errors(s).some((e) => /vidneo: no master playlist/.test(e)), errors(s).join());
});

// ---- PLS-16: subtitles from vidneo and vidara ----

const subs = (x: object) => (x as { subtitles?: Subtitle[] }).subtitles;

test('vidneo: subtitleTracks from the embed page become stream subtitles (URL under /api, ISO 639-2, full track before forced)', async () => {
  const embed: Route = (u) => (u.pathname === '/e/IMNlfDqXVvs' ? html(fx('direct/vidneo-embed-subtitles-200.html')) : undefined);
  const s = await start(web(embed), { env: noMediaflowEnv(), sources: [source('obejrzyj', async () => [vidneoLink('IMNlfDqXVvs', 'Lektor PL', '1080p'), vidneoLink('7urSq3rR2zH', 'Napisy PL', '1080p')])] });
  const [odyseja, kulawe] = await streams(s, 'tt1375666', 'movie', ['obejrzyj']);
  assert.deepEqual(subs(odyseja), [
    { id: 'cmwlbsh2w07rpqj0j8qkvxf3v', url: 'https://vidneo.cc/api/videos/public/IMNlfDqXVvs/subtitles/cmwlbsh2w07rpqj0j8qkvxf3v/vtt', lang: 'pol' },
    { id: 'cmwlbsh2w07roqj0jtz0sksnf', url: 'https://vidneo.cc/api/videos/public/IMNlfDqXVvs/subtitles/cmwlbsh2w07roqj0jtz0sksnf/vtt', lang: 'pol' },
  ]);
  assert.equal((await target(odyseja.url)).href, 'https://vidneo.cc/hls/cmwlab2ls07q0qj0jv8svddmb/master.m3u8');
  // an older upload says `pl`
  assert.deepEqual(subs(kulawe), [{ id: 'cmwaqpt7g0mksqj0iciih3lj1', url: 'https://vidneo.cc/api/videos/public/7urSq3rR2zH/subtitles/cmwaqpt7g0mksqj0iciih3lj1/vtt', lang: 'pol' }]);
});

test('vidara: non-empty `subtitles` in /api/stream become stream subtitles', async () => {
  const api: Route = (u) => (u.href === 'https://vidara.to/api/stream' ? json(fx('direct/vidara-stream-subtitles-200.json')) : undefined);
  const s = await start(web(api), { env: noMediaflowEnv(), sources: [source('obejrzyj', async () => [{ ...vidaraLink('obejrzyj'), version: 'Napisy PL' }])] });
  const [stream] = await streams(s, 'tt1375666', 'movie', ['obejrzyj']);
  assert.deepEqual(subs(stream), [
    { id: '802101', url: 'https://m696yefd.s1q2105.com/subtitles/bcKNmpWhIA/Pc0xCFyBExMl3oh_subtitle_0.vtt', lang: 'pol' },
    { id: '802102', url: 'https://m696yefd.s1q2105.com/subtitles/N5KDGT9ch0/LXMGNGVkn8Jierg_subtitle_1.vtt', lang: 'eng' },
  ]);
});

test('vidneo embed with no subtitleTracks and vidara `subtitles: null` give streams without a subtitles field', async () => {
  const bare: Route = (u) => (u.pathname === '/e/bare' ? html(fx('direct/vidneo-embed-200.html').replace(/subtitleTracks\\":\[.*?\}\]/, 'subtitleTracks\\":[]')) : undefined);
  const s = await start(web(bare), { env: noMediaflowEnv(), sources: [source('obejrzyj', async () => [vidneoLink('bare', 'Napisy PL', '1080p'), vidaraLink('obejrzyj')])] });
  const list = await streams(s, 'tt1375666', 'movie', ['obejrzyj']);
  assert.equal(list.length, 2);
  for (const x of list) assert.ok(!('subtitles' in x), x.description);
});

test('unparsable vidneo subtitleTracks or vidara `subtitles` of another shape keep the stream, without subtitles', async () => {
  const odd: Route = (u) =>
    u.pathname === '/e/odd' ? html(fx('direct/vidneo-embed-200.html').replace(/subtitleTracks\\":\[/, 'subtitleTracks\\":[\\x')) :
    u.href === 'https://vidara.to/api/stream' ? json(fx('direct/vidara-stream-200.json').replace('"subtitles":null', '"subtitles":{}')) : undefined;
  const s = await start(web(odd), { env: noMediaflowEnv(), sources: [source('obejrzyj', async () => [vidneoLink('odd', 'Napisy PL', '1080p'), vidaraLink('obejrzyj')])] });
  const list = await streams(s, 'tt1375666', 'movie', ['obejrzyj']);
  assert.equal(list.length, 2, errors(s).join());
  for (const x of list) assert.ok(!('subtitles' in x), x.description);
});

test('obejrzyj is a default source: configure checkbox, streams by imdb match', async () => {
  const s = await start(web(), { env: noMediaflowEnv() });
  assert.match(await page(s.base, '?lang=pl'), /value="obejrzyj" checked><b>obejrzyj\.to/);
  const list = await streams(s, 'tt1160419', 'movie', ['obejrzyj']);
  assert.deepEqual(list.map((x) => x.description), ['Lektor PL · 1080p · obejrzyj.to · vidara.to']); // the Byse link fails: no Byse in web()
  assert.ok(!s.calls.some((c) => c.hostname === 'zaluknij.cc'), 'only the chosen source runs');
});

test('CAM links (obejrzyj `cam`, zaluknij `niska`) are dropped before extraction, logged', async () => {
  const links = [vidneoLink('b', 'PL', 'cam'), { ...vidaraLink('zaluknij'), quality: 'niska' }, vidneoLink('7urSq3rR2zH', 'Lektor PL', '1080p')];
  const s = await start(web(), { env: noMediaflowEnv(), sources: [source('obejrzyj', async () => links)] });
  assert.deepEqual((await streams(s, 'tt1375666', 'movie', ['obejrzyj'])).map((x) => x.description), ['Lektor PL · 1080p · obejrzyj.to · vidneo.cc']);
  assert.ok(!s.calls.some((c) => c.pathname === '/e/b' || c.hostname === 'vidara.to'), 'no extraction for CAM links');
  assert.ok(s.logs.some((l) => (l as { msg?: string }).msg === 'CAM/AI links dropped' && (l as { cam?: number }).cam === 2));
  const opted = await streams(s, 'tt1375666', 'movie', ['obejrzyj'], '&cam=1');
  assert.deepEqual(opted.map((x) => x.description).sort(), ['Lektor PL · 1080p · obejrzyj.to · vidneo.cc', 'Lektor PL · CAM · zaluknij.cc · vidara.to', 'PL · CAM · obejrzyj.to · vidneo.cc']);
});

test('AI versions (lektor, subtitles, dubbing) are dropped before extraction unless opted in, logged', async () => {
  const links = [vidneoLink('ai1', 'Lektor PL AI', '1080p'), vidneoLink('ai2', 'Dubbing PL AI', '1080p'), { ...vidneoLink('ai3', 'Lektor_AI', '1080p'), service: 'zaluknij' }, vidneoLink('7urSq3rR2zH', 'Lektor PL', '1080p')];
  const s = await start(web(), { env: noMediaflowEnv(), sources: [source('obejrzyj', async () => links)] });
  assert.deepEqual((await streams(s, 'tt1375666', 'movie', ['obejrzyj'])).map((x) => x.description), ['Lektor PL · 1080p · obejrzyj.to · vidneo.cc']);
  assert.ok(!s.calls.some((c) => /^\/e\/ai/.test(c.pathname)), 'no extraction for AI versions');
  assert.ok(s.logs.some((l) => (l as { msg?: string }).msg === 'CAM/AI links dropped' && (l as { ai?: number }).ai === 3));
  assert.equal((await streams(s, 'tt1375666', 'movie', ['obejrzyj'], '&ai=1')).length, 4);
});

// ---- PLS-11: seriale.vip, KVS ----

/** Recorded seriale.vip (Diuna 2021) and its KVS embed; fsst.online 301s to incvideo1.online. */
const serialeVip: Route = (u, init) => {
  if (u.hostname === 'seriale.vip' && u.searchParams.get('do') === 'search') return html(fx('serialevip/search-diuna-titleonly.html'));
  if (u.hostname === 'seriale.vip' && u.searchParams.get('news_id') === '1448') return json(fx('serialevip/playlist-1448-diuna.json'));
  if (u.href === 'https://seriale.vip/films/1448-diuna-2021.html') return html(fx('serialevip/title-diuna-2021.html'));
  if (u.href === 'https://fsst.online/embed/1010570/') return html(fx('direct/kvs-embed-fsst-1010570.html')); // fake fetch: no redirect hop
  if (u.pathname.includes('/get_file/')) {
    assert.equal(new Headers(init.headers).get('range'), 'bytes=0-0', 'probe asks for one byte, no full download');
    return new Response('x', { status: 206, headers: { 'content-type': 'video/mp4' } });
  }
};

test('seriale.vip is a default source: KVS mp4 with the quality from the embed label, vidara.so through the vidara API', async () => {
  const s = await start(web(serialeVip), { env: noMediaflowEnv() });
  assert.match(await page(s.base, '?lang=pl'), /value="serialevip" checked><b>seriale\.vip/);
  const list = await streams(s, 'tt1160419', 'movie', ['serialevip']);
  assert.deepEqual(list.map((x) => x.description), ['Lektor PL · 720p · seriale.vip · fsst.online', 'Lektor PL · SD · seriale.vip · vidara.so']);
  assert.equal(list[0].behaviorHints.filename, 'Dune.2021.720p.WEB-DL.PL.LEKTOR.mp4');
  assert.equal(
    (await target(list[0].url)).href,
    'https://www.incvideo1.online/get_file/18/bdeb7ac87b961be5dd2289d33a0d22cb926894fe58/1010000/1010570/1010570_720p.mp4/',
    'mp4 handed out as is, no HLS hint',
  );
  assert.ok(s.calls.some((c) => c.href === 'https://vidara.to/api/stream'), 'vidara.so filecode resolved on vidara.to');
});

test('seriale.vip title page quality wins over the KVS label: CAM (opted in) is CAM in labels and filename, 1080p beats the 720p label', async () => {
  const withPage = (body: string): Route => (u, init) => (u.pathname === '/films/1448-diuna-2021.html' ? html(body) : serialeVip(u, init));
  const cam = await start(web(withPage(fx('serialevip/title-the-odyssey-2026.html'))), { env: noMediaflowEnv() });
  assert.deepEqual(await streams(cam, 'tt1160419', 'movie', ['serialevip']), [], 'CAM dropped without the opt-in');
  const list = await streams(cam, 'tt1160419', 'movie', ['serialevip'], '&cam=1');
  assert.deepEqual(list.map((x) => [x.name, x.description]), [
    ['PL Streams\nCAM', 'Lektor PL · CAM · seriale.vip · fsst.online'],
    ['PL Streams\nCAM', 'Lektor PL · CAM · seriale.vip · vidara.so'],
  ]);
  assert.equal(list[0].behaviorHints.filename, 'Dune.2021.CAM.PL.LEKTOR.mp4');
  const fhd = await start(web(withPage(fx('serialevip/title-diuna-2021.html').replace('<div>HD</div>', '<div>1080p</div>'))), { env: noMediaflowEnv() });
  assert.deepEqual((await streams(fhd, 'tt1160419', 'movie', ['serialevip'])).map((x) => x.description), [
    'Lektor PL · 1080p · seriale.vip · fsst.online',
    'Lektor PL · 1080p · seriale.vip · vidara.so',
  ]);
});

// KVS links are bound to the IP that extracted them: outside home they go through MediaFlow (home IP)
const KVS_MP4 = 'https://www.incvideo1.online/get_file/18/bdeb7ac87b961be5dd2289d33a0d22cb926894fe58/1010000/1010570/1010570_720p.mp4/';

test('KVS /play: home LAN client gets the KVS URL, a VPN client (NPM X-Real-IP 10.8.0.1) the MediaFlow proxy; other hostings unchanged', async () => {
  const s = await start(web(serialeVip), { env: { ...solvedEnv(), HOME_NETS: '192.168.1.0/24' } });
  const [kvs, vidara] = await streams(s, 'tt1160419', 'movie', ['serialevip']);
  assert.equal((await target(kvs.url, { 'x-real-ip': '192.168.1.123' })).href, KVS_MP4);
  const mf = await target(kvs.url, { 'x-real-ip': '10.8.0.1' });
  assert.equal(mf.origin + mf.pathname, 'https://mf.example/proxy/stream');
  assert.equal(mf.searchParams.get('d'), KVS_MP4);
  assert.equal(mf.searchParams.get('api_password'), 'mf-pass');
  assert.match((await target(vidara.url, { 'x-real-ip': '10.8.0.1' })).pathname, /\/master\.m3u8$/, 'vidara is not IP-bound: direct from anywhere');
});

test('KVS /play: HOME_NETS unset means nobody is home (MediaFlow); without NPM the socket address counts; no MediaFlow: always direct', async () => {
  const unset = await start(web(serialeVip), { env: solvedEnv() });
  const kvs = (await streams(unset, 'tt1160419', 'movie', ['serialevip']))[0];
  assert.equal((await target(kvs.url, { 'x-real-ip': '192.168.1.123' })).hostname, 'mf.example');
  const lanPort = await start(web(serialeVip), { env: { ...solvedEnv(), HOME_NETS: '10.0.0.0/8, 127.0.0.0/8' } }); // socket: ::ffff:127.0.0.1
  assert.equal((await target((await streams(lanPort, 'tt1160419', 'movie', ['serialevip']))[0].url)).href, KVS_MP4);
  const noMf = await start(web(serialeVip), { env: { ...noMediaflowEnv(), HOME_NETS: '192.168.1.0/24' } });
  assert.equal((await target((await streams(noMf, 'tt1160419', 'movie', ['serialevip']))[0].url, { 'x-real-ip': '10.8.0.1' })).href, KVS_MP4);
});

test('KVS /play: an old token (plain KVS URL, cached by AIOStreams or Stremio) from a VPN client goes through MediaFlow', async () => {
  const s = await start(web(), { env: { ...solvedEnv(), HOME_NETS: '192.168.1.0/24' } });
  const mf = await target(`${s.base}/play/${encrypt(KVS_MP4, 'test-secret')}`, { 'x-real-ip': '10.8.0.1' });
  assert.equal(mf.origin + mf.pathname, 'https://mf.example/proxy/stream');
  assert.equal(mf.searchParams.get('d'), KVS_MP4);
});

test('Streamtape /play: get_video is signed for the extracting IP (`ip=`): home gets it as is, outside the MediaFlow proxy', async () => {
  const gv = 'https://streamtape.com/get_video?id=DMVMLDzWxmSkeKv&expires=1796529784&ip=0&token=EGr1pmOCZg1x&stream=1';
  const s = await start(web(), { env: { ...solvedEnv(), HOME_NETS: '192.168.1.0/24' } });
  const play = (ip: string) => target(`${s.base}/play/${encrypt(gv, 'test-secret')}`, { 'x-real-ip': ip });
  assert.equal((await play('192.168.1.123')).href, gv);
  const mf = await play('10.8.0.1');
  assert.equal(mf.origin + mf.pathname, 'https://mf.example/proxy/stream');
  assert.equal(mf.searchParams.get('d'), gv);
});

test('Byse /play: bound to the extracting network (`asn=`): home gets the CDN URL, outside the MediaFlow HLS proxy; vidneo, savefiles direct', async () => {
  const s = await start(web(), { env: { ...solvedEnv(), HOME_NETS: '192.168.1.0/24' } });
  const play = (url: string, ip: string) => target(`${s.base}/play/${encrypt(url, 'test-secret')}`, { 'x-real-ip': ip });
  assert.equal((await play(BYSE_STRAIGHT, '192.168.1.123')).href, BYSE_STRAIGHT);
  const mf = await play(BYSE_STRAIGHT, '10.8.0.1');
  assert.equal(mf.origin + mf.pathname, 'https://mf.example/proxy/hls/manifest.m3u8');
  assert.equal(mf.searchParams.get('d'), BYSE_STRAIGHT);
  assert.equal(mf.searchParams.get('api_password'), 'mf-pass');
  assert.ok(s.logs.some((l) => (l as { msg?: string; via?: string }).msg === 'play ip-bound' && (l as { via?: string }).via === 'mediaflow'));
  for (const url of ['https://vidneo.cc/hls/cmwaqpnc40mknqj0i188h0ivi/master.m3u8', 'https://s4.savefiles.com/hls2/01/x/master.m3u8?t=abc&s=1&e=10800']) {
    assert.equal((await play(url, '10.8.0.1')).href, url);
  }
  const noMf = await start(web(), { env: { ...noMediaflowEnv(), HOME_NETS: '192.168.1.0/24' } });
  assert.equal((await target(`${noMf.base}/play/${encrypt(BYSE_STRAIGHT, 'test-secret')}`, { 'x-real-ip': '10.8.0.1' })).href, BYSE_STRAIGHT);
});

test('a bad HOME_NETS entry fails at start, not on the first play', () => {
  assert.throws(() => createApp({ env: { ...env(), HOME_NETS: '192.168.1.0' }, fetch, log: () => {} }));
});

// ---- review fixes: /stream per source, TMDB type preference, qualities ----

/** Minimal TMDB find answer for titles without a recorded fixture. */
const tmdbFind = (kind: 'movie' | 'tv', id: number, title: string, original: string, date: string) =>
  json(JSON.stringify(kind === 'movie'
    ? { movie_results: [{ id, title, original_title: original, release_date: date }], tv_results: [] }
    : { movie_results: [], tv_results: [{ id, name: title, original_name: original, first_air_date: date }] }));

/** Recorded obejrzyj titles beyond Diuna: Odyseja (movie, vidneo) and Kulawe konie S01E01 (vidneo). */
const obejrzyjMore: Route = (u, init) => {
  if (u.pathname.endsWith('/find/tt33764258')) return tmdbFind('movie', 1, 'Odyseja', 'The Odyssey', '2026-07-17');
  if (u.pathname.endsWith('/find/tt5875444')) return tmdbFind('tv', 2, 'Kulawe konie', 'Slow Horses', '2022-04-01');
  if (u.hostname !== 'obejrzyj.to' || new Headers(init.headers).get('referer') !== 'https://obejrzyj.to/') return;
  const file: Record<string, string> = {
    '/api/v1/search/Odyseja': 'search-odyseja', '/api/v1/titles/58039': 'title-58039-odyseja',
    '/api/v1/search/Kulawe konie': 'search-kulawe-konie', '/api/v1/titles/55145/seasons/1/episodes/1': 'episode-55145-s01e01',
  };
  const f = file[decodeURIComponent(u.pathname)];
  if (f) return json(fx(`obejrzyj/${f}.json`));
};

test('obejrzyj /stream: movie and episode give vidneo streams (CAM dropped), AI version marked when opted in', async () => {
  const s = await start(web(obejrzyjMore), { env: noMediaflowEnv() });
  assert.deepEqual((await streams(s, 'tt33764258', 'movie', ['obejrzyj'], '&ai=1')).map((x) => x.description), [
    'Lektor PL · 1080p · obejrzyj.to · vidneo.cc',
    'Lektor PL AI · 720p · obejrzyj.to · vidneo.cc',
    'Napisy PL AI · 1080p · obejrzyj.to · vidneo.cc',
  ]);
  const ep = await streams(s, 'tt5875444:1:1', 'series', ['obejrzyj'], '&ai=1');
  assert.deepEqual(ep.map((x) => x.behaviorHints.filename), [
    'Slow.Horses.S01E01.1080p.WEB-DL.PL.LEKTOR.mp4',
    'Slow.Horses.S01E01.1080p.WEB-DL.PL.LEKTOR.AI.mp4',
  ]);
});

test('seriale.vip /stream episode: IMDb id with a bogus TMDB movie result resolves to the series, KVS 1080p', async () => {
  const kvsSeries: Route = (u, init) => {
    if (u.hostname === 'seriale.vip' && u.searchParams.get('do') === 'search') return html(fx('serialevip/search-opowiesc-podrecznej-titleonly.html'));
    if (u.hostname === 'seriale.vip' && u.searchParams.get('news_id') === '31633') return json(fx('serialevip/playlist-31633-handmaids-tale.json'));
    if (u.href === 'https://secvideo1.online/embed/1099721/') return html(fx('direct/kvs-embed-secvideo1-1099721.html'));
    return serialeVip(u, init);
  };
  const s = await start(web(kvsSeries), { env: noMediaflowEnv() });
  const list = await streams(s, 'tt5834204:1:1', 'series', ['serialevip']);
  assert.deepEqual(list.map((x) => x.behaviorHints.filename), ['The.Handmaid.s.Tale.S01E01.1080p.WEB-DL.PL.LEKTOR.mp4']);
  assert.ok(!s.logs.some((l) => (l as { msg?: string }).msg === 'tmdb: type mismatch'));
});

test('TMDB title cache is per requested type', async () => {
  const s = await start(web(), { env: noMediaflowEnv(), sources: [source('other', async () => [])] });
  await streams(s, 'tt5834204:1:1', 'series', ['other']);
  await streams(s, 'tt5834204', 'movie', ['other']);
  assert.ok(!s.logs.some((l) => (l as { msg?: string }).msg === 'tmdb: type mismatch'), 'movie request gets the movie result, series the tv one');
});

test('qualities: 360p, 480p, 2160p pass through; zaluknij words and 4k still map', async () => {
  const q = (quality: string) => ({ ...vidneoLink('7urSq3rR2zH', 'Lektor PL', quality), embedUrl: `https://vidneo.cc/e/${quality}` });
  const s = await start(web(), { env: noMediaflowEnv(), sources: [source('obejrzyj', async () => ['360p', '480p', '2160p', '4k', 'wysoka', 'dziwna'].map(q))] });
  const list = await streams(s, 'tt1375666', 'movie', ['obejrzyj']);
  assert.deepEqual(list.map((x) => x.name.split('\n')[1]), ['360p', '480p', '2160p', '2160p', '720p', 'SD']);
});

test('AI marker in the filename for any AI version', async () => {
  const s = await start(web(), { env: noMediaflowEnv(), sources: [source('obejrzyj', async () => [vidneoLink('7urSq3rR2zH', 'Dubbing PL AI', '1080p')])] });
  assert.deepEqual((await streams(s, 'tt1375666', 'movie', ['obejrzyj'], '&ai=1')).map((x) => x.behaviorHints.filename), ['Inception.2010.1080p.WEB-DL.PL.DUBBING.AI.mp4']);
});

// ---- PLS-14: filman.cc with an account from the config ----

const filmanConfig = (accounts?: Record<string, unknown>) => encryptConfig({ sources: ['filman'], hostsOff: [], ...(accounts && { accounts }) } as never, 'test-secret');

test('configure: filman.cc with login and password fields shown only when checked; POST keeps the password out of URLs', async () => {
  const s = await start(web(), { env: solvedEnv() });
  for (const [lang, login, pass] of [['en', 'filman.cc login', 'Password'], ['pl', 'Login do filman.cc', 'Hasło']]) {
    const html = await page(s.base, `?lang=${lang}`);
    assert.match(html, /<form method="post"/);
    assert.match(html, /<input type="checkbox" name="sources" value="filman">/, 'off by default');
    assert.match(html, new RegExp(`${login}<input name="filman_login"`));
    assert.match(html, new RegExp(`${pass}<input type="password" name="filman_password"`));
    assert.match(html, /form:has\(input\[value="filman"\]:checked\) #acct-filman[,{]/);
  }
  const body = new URLSearchParams({ submitted: '1', lang: 'en', sources: 'filman', filman_login: 'testuser', filman_password: PASSWORD });
  const res = await (await fetch(`${s.base}/configure`, { method: 'POST', body })).text();
  assert.match(res, /value="filman" checked/);
  assert.doesNotMatch(res.match(/<a class="lang"[^>]*>/)![0], /filman_|testuser/, 'the language link carries no credentials');
  const token = res.match(/http:\/\/[^"<\s]+\/([^/]+)\/manifest\.json/)![1];
  assert.deepEqual(decryptConfig(token, 'test-secret')!.accounts, { filman: { login: 'testuser', password: PASSWORD } });
  body.delete('filman_password');
  const missing = await (await fetch(`${s.base}/configure`, { method: 'POST', body })).text();
  assert.match(missing, /filman\.cc needs a login and password/);
  assert.doesNotMatch(missing, /manifest\.json/, 'no manifest without the account');
});

// ---- PLS-21: premiumsmart.eu with an account from the config ----

test('configure: premiumsmart.eu with e-mail and password fields shown only when checked; both account sources at once', async () => {
  const s = await start(web(), { env: solvedEnv() });
  for (const [lang, email] of [['en', 'premiumsmart.eu e-mail'], ['pl', 'E-mail do premiumsmart.eu']]) {
    const html = await page(s.base, `?lang=${lang}`);
    assert.match(html, /<input type="checkbox" name="sources" value="premiumsmart">/, 'off by default');
    assert.match(html, new RegExp(`${email}<input name="premiumsmart_login"`));
    assert.match(html, /<input type="password" name="premiumsmart_password"/);
    assert.match(html, /form:has\(input\[value="premiumsmart"\]:checked\) #acct-premiumsmart[,{]/);
    assert.match(html, /<div class="acct" id="acct-premiumsmart">/);
  }
  const body = new URLSearchParams({ submitted: '1', lang: 'en', premiumsmart_login: 'user@example.com', premiumsmart_password: PASSWORD, filman_login: 'testuser', filman_password: 'filman-pass' });
  body.append('sources', 'premiumsmart');
  body.append('sources', 'filman');
  const res = await (await fetch(`${s.base}/configure`, { method: 'POST', body })).text();
  assert.doesNotMatch(res.match(/<a class="lang"[^>]*>/)![0], /premiumsmart_|filman_|example/, 'the language link carries no credentials');
  const token = res.match(/http:\/\/[^"<\s]+\/([^/]+)\/manifest\.json/)![1];
  assert.deepEqual(decryptConfig(token, 'test-secret')!.accounts, { premiumsmart: { login: 'user@example.com', password: PASSWORD }, filman: { login: 'testuser', password: 'filman-pass' } });
  body.delete('premiumsmart_password');
  const missing = await (await fetch(`${s.base}/configure`, { method: 'POST', body })).text();
  assert.match(missing, /premiumsmart\.eu needs a login and password/);
  assert.doesNotMatch(missing, /filman\.cc needs/);
  assert.doesNotMatch(missing, /manifest\.json/, 'no manifest without the account');
  assert.ok(!s.logs.some((l) => JSON.stringify(l).includes(PASSWORD)), 'the password never reaches the logs');
});

test('premiumsmart without an account in the config: empty list, clear log entry, no premiumsmart call', async () => {
  const s = await start(web(), { env: solvedEnv() });
  const cfg = encryptConfig({ sources: ['premiumsmart'], hostsOff: [] }, 'test-secret');
  assert.deepEqual((await (await fetch(`${s.base}/${cfg}/stream/movie/tt1375666.json`)).json()).streams, []);
  assert.ok(s.logs.some((l) => (l as { source?: string; msg?: string }).source === 'premiumsmart' && /no e-mail and password/.test((l as { msg: string }).msg)));
  assert.ok(!s.calls.some((c) => c.hostname === 'premiumsmart.eu'));
});

test('config: accounts are validated; an old config has none', () => {
  const bad = encryptConfig({ sources: ['filman'], hostsOff: [], accounts: { filman: { login: 'x' }, other: 'y', ok: { login: 'a', password: 'b', extra: 1 } } } as never, 'k');
  assert.deepEqual(decryptConfig(bad, 'k')!.accounts, { ok: { login: 'a', password: 'b' } });
  assert.deepEqual(decryptConfig(encryptConfig({ sources: ['zaluknij'] } as never, 'k'), 'k')!.accounts, {});
});

test('config: CAM and AI opt-ins survive the round trip; an old config or a non-boolean has both off', () => {
  const flags = (cfg: object) => {
    const c = decryptConfig(encryptConfig(cfg as never, 'k'), 'k')!;
    return [c.cam, c.ai];
  };
  assert.deepEqual(flags({ sources: ['zaluknij'], hostsOff: [], cam: true, ai: true }), [true, true]);
  assert.deepEqual(flags({ sources: ['zaluknij'] }), [false, false]);
  assert.deepEqual(flags({ sources: ['zaluknij'], hostsOff: [], cam: 'yes', ai: 1 }), [false, false]);
});

test('config: response time limit survives the round trip; an old config or a value out of range has none', () => {
  const timeout = (cfg: object) => decryptConfig(encryptConfig(cfg as never, 'k'), 'k')!.timeoutMs;
  assert.equal(timeout({ sources: ['zaluknij'], hostsOff: [], timeoutMs: 12000 }), 12000);
  assert.equal(timeout({ sources: ['zaluknij'] }), undefined);
  assert.equal(timeout({ sources: ['zaluknij'], hostsOff: [], timeoutMs: 60000 }), undefined);
  assert.equal(timeout({ sources: ['zaluknij'], hostsOff: [], timeoutMs: '8000' }), undefined);
});

test('filman without an account in the config: empty list, clear log entry, no filman call', async () => {
  const s = await start(web(), { env: solvedEnv() });
  const res = await fetch(`${s.base}/${filmanConfig()}/stream/movie/tt1375666.json`);
  assert.deepEqual((await res.json()).streams, []);
  assert.ok(s.logs.some((l) => (l as { source?: string; msg?: string }).source === 'filman' && /no login and password/.test((l as { msg: string }).msg)));
  assert.ok(!s.calls.some((c) => c.hostname === 'filman.cc'));
});

test('filman streams: labels with filman.cc and 720p; a dead savefiles link is dropped by the probe; the password never reaches the logs', async () => {
  const fw = filmanWeb();
  const expired: Route = (u) => (u.href === 'https://savefiles.com/dl' ? html('<html>File is expired</html>') : undefined);
  const s = await start(web((u, init) => expired(u, init) ?? fw.route(u, init)), { env: solvedEnv() });
  const res = await fetch(`${s.base}/${filmanConfig({ filman: { login: 'testuser', password: PASSWORD } })}/stream/movie/tt1375666.json`);
  assert.equal(res.status, 200);
  const list = (await res.json()).streams as { description: string }[];
  assert.deepEqual(list.map((x) => x.description), ['Lektor PL · 720p · filman.cc · voe.sx', 'Lektor PL · 720p · filman.cc · vidmoly.me', 'Lektor PL · 720p · filman.cc · doodstream.com']);
  assert.ok(!fw.state.tokens.includes('6861714'), 'luluvdo has no extractor: no token asked');
  assert.ok(s.logs.some((l) => /savefiles: no sources/.test(String((l as { error?: string }).error))));
  const wrong = await fetch(`${s.base}/${filmanConfig({ filman: { login: 'testuser', password: 'wrong-pass-77' } })}/stream/movie/tt1375666.json`);
  assert.deepEqual((await wrong.json()).streams, []);
  assert.ok(s.logs.some((l) => (l as { msg?: string }).msg === 'filman: login failed'));
  assert.doesNotMatch(JSON.stringify(s.logs), new RegExp(`${PASSWORD}|wrong-pass-77`));
});

test('filman versions and qualities in stream labels: PL, Napisy_Tansl, Lektor_AI, 1080p; CAM dropped', async () => {
  const link = (version: string, quality: string): Link => ({ ...vidaraLink('filman'), version, quality });
  const links = [link('PL', '720p'), { ...link('Napisy_Tansl', '1080p'), embedUrl: 'https://vidara.to/e/abcdefghijklm' }, { ...link('Lektor_AI', '720p'), embedUrl: 'https://vidara.to/e/abcdefghijkl' }, { ...link('Lektor', 'CAM'), embedUrl: 'https://vidara.to/e/camcamcamcam' }];
  const s = await start(web(), { env: solvedEnv(), sources: [source('filman', async () => links)] });
  const cfg = encryptConfig({ sources: ['filman'], hostsOff: [], ai: true }, 'test-secret');
  const list = (await (await fetch(`${s.base}/${cfg}/stream/movie/tt1375666.json`)).json()).streams as { description: string; behaviorHints: Record<string, unknown> }[];
  assert.deepEqual(list.map((x) => x.description), ['PL · 720p · filman.cc · vidara.to', 'Napisy PL (auto) · 1080p · filman.cc · vidara.to', 'Lektor PL AI · 720p · filman.cc · vidara.to']);
  assert.match(list[1].behaviorHints.filename as string, /1080p\.WEB-DL\.WERSJA\.NAPISY\.mp4$/);
  assert.match(list[2].behaviorHints.filename as string, /720p\.WEB-DL\.PL\.LEKTOR\.AI\.mp4$/);
});

// ---- PLS-12: Byse ----

const BYSE_STRAIGHT = 'https://edge1-moscow-sprintcdn.owphbf24.com/hls2/04/11860/fj1g52yrzdjf_x/master.m3u8?t=4m7go5VeOG71Jw2FirCXpstQ4j9KKQHowAWl2BQvSmo&s=1796383123&e=10800&f=59304232&srv=1050&asn=0&sp=5500&p=0';
const BYSE_REVERSED = 'https://edge1-moscow-sprintcdn.owphbf24.com/hls2/04/11860/fj1g52yrzdjf_x/master.m3u8?t=Trl297yA--91d_88_yy7Vrl-Wc3LFV4ZA7RbBbiyhWY&s=1796383132&e=10800&f=59304232&srv=1050&asn=0&sp=5500&p=0';
const byseLink = (embedUrl: string, service = 'zaluknij'): Link => ({ embedUrl, hosting: new URL(embedUrl).hostname, version: 'Lektor', quality: 'wysoka', service });

/**
 * Recorded Byse API (bysezoxexe.com/d/fj1g52yrzdjf): details on any Byse domain, the rest on the frame host; any
 * streamlyplayero.online page is the recorded wrapper. The fake server does not check the PoW; `difficulty` overrides
 * the recorded 16 to keep tests fast.
 */
const byseWeb = (o: { playback?: 'straight' | 'reversed'; difficulty?: number } = {}): Route => (u) => {
  if (u.hostname === 'streamlyplayero.online') return html(fx('byse/streamlyplayero-wrapper-9mykkatswdzr.html'));
  if (/^(byse[a-z]+\.com|filemoon\.(sx|to))$/.test(u.hostname) && u.pathname.endsWith('/embed/details')) return json(fx('byse/details-fj1g52yrzdjf.json'));
  if (u.hostname !== 'fpgvjbo5k8c8rd.org') return;
  const step = u.pathname.split('/').pop()!;
  if (step === 'playback') return json(fx(`byse/playback-${o.playback ?? 'straight'}.json`));
  if (step === 'captcha') return json(JSON.stringify({ ...JSON.parse(fx('byse/captcha.json')), pow_difficulty: o.difficulty ?? 4 }));
  return json(fx(`byse/${step}.json`));
};
const byseSlow = { extractTimeoutMs: 10_000, budgetMs: 15_000 }; // real PoW (difficulty 16) takes ~1.5 s

test('Byse: recorded playback decrypts with the straight and the reversed key order; any byse*.com domain; probed; labelled byse', async () => {
  for (const [playback, embed, url] of [['straight', 'https://bysezoxexe.com/d/fj1g52yrzdjf', BYSE_STRAIGHT], ['reversed', 'https://bysenowa.com/e/fj1g52yrzdjf', BYSE_REVERSED]] as const) {
    const s = await start(web(byseWeb({ playback, difficulty: 16 })), { env: noMediaflowEnv(), sources: [source('zaluknij', async () => [byseLink(embed)])], ...byseSlow });
    const list = await streams(s, 'tt1375666');
    assert.deepEqual(list.map((x) => x.description), ['Lektor PL · 720p · zaluknij.cc · byse'], playback);
    assert.equal(list[0].behaviorHints.bingeGroup, 'plstreams-zaluknij-Lektor PL-byse');
    assert.equal((await target(list[0].url)).href, url);
    assert.ok(s.calls.some((c) => c.href === `https://${new URL(embed).hostname}/api/videos/fj1g52yrzdjf/embed/details`));
    assert.ok(s.calls.some((c) => c.href === url), 'master playlist probed');
  }
});

test('FileMoon (filemoon.sx, filemoon.to) is a Byse frontend: its links resolve through the Byse extractor, labelled byse (PLS-15)', async () => {
  const links = [byseLink('https://filemoon.sx/d/fj1g52yrzdjf'), byseLink('https://filemoon.to/d/fj1g52yrzdjf', 'obejrzyj')];
  const s = await start(web(byseWeb()), { env: noMediaflowEnv(), sources: [source('zaluknij', async () => [links[0]]), source('obejrzyj', async () => [links[1]])], ...byseSlow });
  const list = await streams(s, 'tt1375666', 'movie', ['zaluknij', 'obejrzyj']);
  assert.deepEqual(list.map((x) => x.description).sort(), ['Lektor PL · 720p · obejrzyj.to · byse', 'Lektor PL · 720p · zaluknij.cc · byse']);
  assert.equal((await target(list[0].url)).href, BYSE_STRAIGHT);
});

test('Byse: 428 on playback, an image captcha, a PoW over the cap or a dead master drop the link, logged, 200', async () => {
  const broken: Route = (u) => {
    if (u.pathname === '/api/videos/gone/embed/playback') return json('{"error":"attestation required"}', 428);
    if (u.pathname === '/api/videos/img/embed/captcha') return json('{"type":"image","images":["a","b"],"captcha_token":"x"}');
    if (u.pathname === '/api/videos/hard/embed/captcha') return json(JSON.stringify({ ...JSON.parse(fx('byse/captcha.json')), pow_difficulty: 40 }));
    if (u.hostname.endsWith('owphbf24.com')) return html('not found', 404);
  };
  const links = ['gone', 'img', 'hard', 'dead'].map((c) => byseLink(`https://bysezoxexe.com/d/${c}`));
  const s = await start(web((u, i) => broken(u, i) ?? byseWeb()(u, i)), { env: noMediaflowEnv(), sources: [source('zaluknij', async () => [...links, vidaraLink('zaluknij')])] });
  assert.deepEqual((await streams(s, 'tt1375666')).map((x) => x.description), ['Lektor PL · 720p · zaluknij.cc · vidara.to']);
  const e = errors(s);
  assert.equal(e.length, 4, e.join());
  assert.ok(e.some((x) => /byse \/api\/videos\/gone\/embed\/playback 428/.test(x)), e.join());
  assert.ok(e.some((x) => /byse: not a PoW captcha/.test(x)), e.join());
  assert.ok(e.some((x) => /byse: PoW difficulty 40 over the cap/.test(x)), e.join());
  assert.ok(e.some((x) => /byse: stream 404/.test(x)), e.join());
});

test('Byse: a 502 from the origin is retried', async () => {
  let n = 0;
  const flaky: Route = (u) => (u.pathname.endsWith('/embed/details') && n++ === 0 ? html('<title>502 Bad Gateway</title>', 502) : undefined);
  const s = await start(web((u, i) => flaky(u, i) ?? byseWeb()(u, i)), { env: noMediaflowEnv(), sources: [source('zaluknij', async () => [byseLink('https://bysezoxexe.com/d/fj1g52yrzdjf')])], ...byseSlow });
  assert.equal((await streams(s, 'tt1375666')).length, 1);
  assert.equal(n, 2);
});

test('obejrzyj.to Byse wrapper: the iframe names the Byse domain; a wrapper page without one drops the link, logged', async () => {
  const hailMary: Route = (u, init) => {
    if (u.pathname.endsWith('/find/tt12042730')) return tmdbFind('movie', 3, 'Projekt Hail Mary', 'Project Hail Mary', '2026-03-20');
    if (u.hostname !== 'obejrzyj.to' || new Headers(init.headers).get('referer') !== 'https://obejrzyj.to/') return;
    if (decodeURIComponent(u.pathname) === '/api/v1/search/Projekt Hail Mary') return json(fx('obejrzyj/search-projekt-hail-mary.json'));
    if (u.pathname === '/api/v1/titles/57459') return json(fx('obejrzyj/title-57459-projekt-hail-mary.json'));
  };
  const s = await start(web((u, i) => hailMary(u, i) ?? byseWeb()(u, i)), { env: noMediaflowEnv(), ...byseSlow });
  const list = await streams(s, 'tt12042730', 'movie', ['obejrzyj']);
  assert.deepEqual(list.map((x) => x.description), ['Lektor PL · 1080p · obejrzyj.to · byse', 'Napisy PL · 1080p · obejrzyj.to · vidara.to']);
  assert.equal((await target(list[0].url)).href, BYSE_STRAIGHT);
  assert.ok(s.calls.some((c) => c.href === 'https://bysekoze.com/api/videos/9mykkatswdzr/embed/details'));
  assert.ok(!s.calls.some((c) => c.hostname === 'streamlyplayero.online' && c.pathname.startsWith('/api/')), 'the wrapper host has no API');

  const bare = await start(web((u) => (u.hostname === 'streamlyplayero.online' ? html('<html><body>File not found</body></html>') : undefined)), {
    env: noMediaflowEnv(), sources: [source('obejrzyj', async () => [byseLink('https://streamlyplayero.online/e/abc/x', 'obejrzyj')])],
  });
  assert.deepEqual(await streams(bare, 'tt1375666', 'movie', ['obejrzyj']), []);
  assert.ok(errors(bare).some((x) => /byse: no iframe in the wrapper page/.test(x)), errors(bare).join());
});

test('configure lists byse once; byse unchecked drops Byse links of every domain before extraction', async () => {
  const links = [byseLink('https://bysezoxexe.com/d/fj1g52yrzdjf'), byseLink('https://streamlyplayero.online/e/9mykkatswdzr/x'), vidaraLink('zaluknij')];
  const s = await start(web(byseWeb()), { env: noMediaflowEnv(), sources: [source('zaluknij', async () => links)] });
  const html = await page(s.base, '?lang=en');
  assert.equal(html.match(/value="byse"/g)?.length, 1);
  const form = await page(s.base, '?submitted=1&lang=en&sources=zaluknij&hosts=vidara.to');
  const cfg = form.match(/http:\/\/[^"<\s]+\/([^/]+)\/manifest\.json/)![1];
  assert.ok(decryptConfig(cfg, 'test-secret')!.hostsOff.includes('byse'));
  const list = (await (await fetch(`${s.base}/${cfg}/stream/movie/tt1375666.json`)).json()).streams as { description: string }[];
  assert.deepEqual(list.map((x) => x.description), ['Lektor PL · 720p · zaluknij.cc · vidara.to']);
  assert.ok(!s.calls.some((c) => /byse|streamlyplayero/.test(c.hostname)));
});

test('a slow Byse extraction keeps the source in time: a lazy /play stream waits for it (PLS-17), the next request gets it from the cache', async () => {
  const slow: Route = async (u) => {
    if (u.pathname.endsWith('/embed/details')) return sleep(1500).then(() => undefined);
  };
  const links = [byseLink('https://bysezoxexe.com/d/fj1g52yrzdjf'), vidaraLink('zaluknij')];
  // per-link cap (3 s default) longer than the whole budget: the Byse wait must end before the source deadline
  const s = await start(web(async (u, i) => (await slow(u, i)) ?? byseWeb()(u, i)), { env: noMediaflowEnv(), budgetMs: 1000, sources: [source('zaluknij', async () => links)] });
  const first = await streams(s, 'tt1375666');
  assert.deepEqual(first.map((x) => x.description), ['Lektor PL · 720p · zaluknij.cc · byse', 'Lektor PL · 720p · zaluknij.cc · vidara.to']);
  assert.ok(!s.logs.some((l) => (l as { msg?: string }).msg === 'source failed'));
  assert.ok(first[0].url.endsWith('.ism/manifest(format=m3u8-aapl)'), 'HLS hint: Byse is always HLS');
  assert.ok(!s.calls.some((c) => c.hostname.endsWith('owphbf24.com')), 'not resolved yet when /stream answers');
  assert.equal((await target(first[0].url)).href, BYSE_STRAIGHT); // /play waits for the running extraction
  const again = await streams(s, 'tt1375666');
  assert.equal((await target(again[0].url)).href, BYSE_STRAIGHT);
  assert.equal(s.calls.filter((c) => c.pathname.endsWith('/embed/details')).length, 1, 'one extraction');
});

test('a slow Byse failure: lazy stream first, its /play answers 502, then the cached failure gives no Byse stream', async () => {
  const slow428: Route = async (u) => {
    if (u.pathname.endsWith('/embed/details')) return sleep(1500).then(() => undefined);
    if (u.pathname.endsWith('/embed/playback')) return json('{"error":"x"}', 428);
  };
  const links = [byseLink('https://bysezoxexe.com/d/fj1g52yrzdjf'), vidaraLink('zaluknij')];
  const s = await start(web(async (u, i) => (await slow428(u, i)) ?? byseWeb()(u, i)), { env: noMediaflowEnv(), budgetMs: 1000, sources: [source('zaluknij', async () => links)] });
  const [lazy] = await streams(s, 'tt1375666');
  assert.equal(lazy.description, 'Lektor PL · 720p · zaluknij.cc · byse');
  assert.equal((await fetch(lazy.url, { redirect: 'manual' })).status, 502);
  assert.deepEqual((await streams(s, 'tt1375666')).map((x) => x.description), ['Lektor PL · 720p · zaluknij.cc · vidara.to']);
  assert.equal(s.calls.filter((c) => c.pathname.endsWith('/embed/details')).length, 1, 'the failure is cached');
});

test('lazy Byse /play: a token whose extraction fails answers 502, no redirect; a forged token is refused', async () => {
  const s = await start(web(), { env: noMediaflowEnv() }); // no Byse in web(): the extraction fails
  const res = await fetch(`${s.base}/play/${encrypt('byse:https://bysezoxexe.com/d/gone', 'test-secret')}.ism/manifest(format=m3u8-aapl)`, { redirect: 'manual' });
  assert.equal(res.status, 502);
  assert.equal(res.headers.get('location'), null);
  assert.ok(errors(s).length, 'extraction failure logged');
  assert.equal((await fetch(`${s.base}/play/byse:https%3A%2F%2Fbysezoxexe.com%2Fd%2Fx`, { redirect: 'manual' })).status, 400);
});

test('Byse links with one code share one extraction, whatever the domain or wrapper', async () => {
  const links = [byseLink('https://bysezoxexe.com/d/fj1g52yrzdjf'), byseLink('https://streamlyplayero.online/e/fj1g52yrzdjf/dune-2021')];
  const s = await start(web(byseWeb()), { env: noMediaflowEnv(), sources: [source('zaluknij', async () => links)], ...byseSlow });
  assert.equal((await streams(s, 'tt1375666')).length, 2);
  assert.equal(s.calls.filter((c) => c.pathname.endsWith('/embed/details')).length, 1);
  assert.ok(!s.calls.some((c) => c.hostname === 'streamlyplayero.online'));
});

test('response time limit: 8000 ms in the config lets a slow link through that the default (old config without the field) drops; deps scale with it', async () => {
  // vidara answers after 400 ms, or fails when the per-link cap aborts it
  const slow: Route = (u, init) =>
    u.href === 'https://vidara.to/api/stream'
      ? new Promise((resolve, reject) => {
          const t = setTimeout(() => resolve(undefined), 400);
          init.signal?.addEventListener('abort', () => (clearTimeout(t), reject(init.signal!.reason)));
        })
      : undefined;
  // short deps: 450 ms budget, 300 ms per link; 8000 scales them by 8000/5500 → 655 ms, 436 ms
  const run = async (extra: string) => {
    const s = await start(web(slow), { env: noMediaflowEnv(), budgetMs: 450, extractTimeoutMs: 300, sources: [source('zaluknij', async () => [vidaraLink('zaluknij')])] });
    return (await streams(s, 'tt1375666', 'movie', undefined, extra)).length;
  };
  assert.equal(await run(''), 0);
  assert.equal(await run('&timeoutMs=8000'), 1);
});

test('response time limit: a link that timed out under a short limit is extracted again by the next request with a longer one', async () => {
  let n = 0;
  const slow: Route = (u, init) =>
    u.href === 'https://vidara.to/api/stream'
      ? new Promise((resolve, reject) => {
          n++;
          const t = setTimeout(() => resolve(undefined), 400);
          init.signal?.addEventListener('abort', () => (clearTimeout(t), reject(init.signal!.reason)));
        })
      : undefined;
  const s = await start(web(slow), { env: noMediaflowEnv(), budgetMs: 450, extractTimeoutMs: 300, sources: [source('zaluknij', async () => [vidaraLink('zaluknij')])] });
  assert.equal((await streams(s, 'tt1375666')).length, 0);
  assert.equal((await streams(s, 'tt1375666', 'movie', undefined, '&timeoutMs=8000')).length, 1);
  assert.equal(n, 2, 'the timeout was not cached');
});

test('breaker strikes: not from a request whose limit is below the default', async (t) => {
  const clock = skewedClock(t);
  let calls = 0;
  const s = await start(web(), { env: solvedEnv(), budgetMs: 300, sources: [source('hang', () => (calls++, new Promise(() => {})))] });
  const ask = (extra: string) => ((clock.skew += 10_000), streams(s, 'tt1375666', 'movie', ['hang'], extra));
  await ask('&timeoutMs=2000');
  await ask('&timeoutMs=2000');
  await ask('');
  assert.equal(calls, 3, 'short limits gave no strikes');
  await ask('');
  await ask('');
  assert.equal(calls, 4, 'the default limit still strikes: skipped');
});

// ---- PLS-13: bajeczki24.pl ----

const bajeczkiWeb: Route = (u, i) => {
  if (u.pathname.endsWith('/find/tt26596953')) return tmdbFind('movie', 1081676, 'Znachor', 'Znachor', '2023-09-22');
  if (u.pathname.endsWith('/find/tt1865718')) return tmdbFind('tv', 40075, 'Wodogrzmoty Małe', 'Gravity Falls', '2012-06-15');
  if (u.hostname === 'api.bajeczki24.pl') return json(fx(/Wodogrzmoty/.test(String(i.body)) ? 'bajeczki/search-wodogrzmoty-male.json' : 'bajeczki/search-znachor.json'));
  if (u.hostname !== 'bajeczki24.pl') return;
  const file = {
    '/glowna/': 'home-glowna.html', '/_assets/Search.C60eD4CL.js': 'Search.C60eD4CL.js', '/filmy/obyczajowe/znachor/': 'movie-znachor.html',
    '/bajki/wodogrzmoty-male/': 'series-wodogrzmoty-male.html', '/bajki/wodogrzmoty-male/1/1/': 'episode-wodogrzmoty-male-1-1.html',
  }[u.pathname];
  return file ? html(fx(`bajeczki/${file}`)) : html('not found', 404);
};

test('bajeczki24.pl: Znachor (2023) → title page iframe → Byse stream; Byse down → empty list, logged, 200', async () => {
  const s = await start(web((u, i) => bajeczkiWeb(u, i) ?? byseWeb()(u, i)), { env: noMediaflowEnv(), ...byseSlow });
  const list = await streams(s, 'tt26596953', 'movie', ['bajeczki']);
  assert.deepEqual(list.map((x) => x.description), ['PL · 1080p · bajeczki24.pl · byse']);
  assert.equal((await target(list[0].url)).href, BYSE_STRAIGHT);
  assert.ok(s.calls.some((c) => c.href === 'https://bysesukior.com/api/videos/2ot66w047b9d/embed/details'));

  const down = await start(web((u, i) => (/byse/.test(u.hostname) ? html('<title>502 Bad Gateway</title>', 502) : bajeczkiWeb(u, i))), { env: noMediaflowEnv(), ...byseSlow });
  const res = await down.get(`${(await configUrl(down.base, ['bajeczki'])).replace(down.base, '')}/stream/movie/tt26596953.json`);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).streams, []);
  assert.ok(errors(down).some((x) => /byse \/api\/videos\/2ot66w047b9d\/embed\/details 502/.test(x)), errors(down).join());
});

test('bajeczki24.pl cartoon episode: tt…:1:1 → series page by TMDB tv id → episode iframe → Byse stream', async () => {
  const s = await start(web((u, i) => bajeczkiWeb(u, i) ?? byseWeb()(u, i)), { env: noMediaflowEnv(), ...byseSlow });
  const list = await streams(s, 'tt1865718:1:1', 'series', ['bajeczki']);
  assert.deepEqual(list.map((x) => x.description), ['PL · 1080p · bajeczki24.pl · byse']);
  assert.ok(s.calls.some((c) => c.href === 'https://bysesukior.com/api/videos/38h0krrff44k/embed/details'));
});

// ---- PLS-15: vestroiakr.blogspot.com ----

test('vestroiakr: Miasteczko Halloween (1993) → feed search → post → FileMoon link → Byse stream', async () => {
  const vestroiakrWeb: Route = (u) => {
    if (u.pathname.endsWith('/find/tt0107688')) return tmdbFind('movie', 9479, 'Miasteczko Halloween', 'The Nightmare Before Christmas', '1993-10-09');
    if (u.hostname !== 'vestroiakr.blogspot.com') return;
    if (u.pathname === '/feeds/posts/summary' && u.searchParams.get('q') === 'Miasteczko Halloween') return json(fx('vestroiakr/search-miasteczko-halloween.json'));
    if (u.pathname === '/feeds/posts/default/175580736475947061') return json(fx('vestroiakr/post-miasteczko-halloween.json'));
  };
  const s = await start(web((u, i) => vestroiakrWeb(u, i) ?? byseWeb()(u, i)), { env: noMediaflowEnv(), ...byseSlow });
  const list = await streams(s, 'tt0107688', 'movie', ['vestroiakr']);
  assert.deepEqual(list.map((x) => x.description), ['Dubbing PL · 720p · vestroiakr.blogspot.com · byse']);
  assert.equal(list[0].behaviorHints.filename, 'The.Nightmare.Before.Christmas.1993.720p.WEB-DL.PL.DUBBING.mp4');
  assert.equal((await target(list[0].url)).href, BYSE_STRAIGHT);
  assert.ok(s.calls.some((c) => c.href === 'https://filemoon.to/api/videos/g8yrxywxv1ah/embed/details'));
});

// ---- PLS-22: dood mirrors ----

test('dood mirror embeds are renamed to doodstream.com before extraction: hosting matched, MediaFlow Doodstream extractor found', async () => {
  const mirrors = ['myvidplay.com', 'd000d.com', 'dsvplay.com', 'playmogo.com', 'do7go.com', 'dood.li', 'www.dood.li'];
  const links = mirrors.map((h, i): Link => ({ embedUrl: `https://${h}/e/dood${i}`, hosting: h.replace(/^www\./, ''), version: 'Lektor', quality: 'wysoka', service: 'other' }));
  const s = await start(web(), { env: solvedEnv(), sources: [source('other', async () => links)] });
  const list = await streams(s, 'tt1375666', 'movie', ['other']);
  assert.equal(list.length, mirrors.length);
  assert.ok(list.every((x) => x.description === 'Lektor PL · 720p · other · doodstream.com'), list.map((x) => x.description).join());
  const sent = s.calls.filter((c) => c.pathname === '/extractor/video').map((c) => [c.searchParams.get('host'), c.searchParams.get('d')]);
  assert.deepEqual(sent.sort(), mirrors.map((_, i) => ['Doodstream', `https://doodstream.com/e/dood${i}`]));
});

// ---- PLS-22: filmyonline.cc ----

/** filmyonline.cc behind the same Cloudflare gate as zaluknij (cookie + UA), 401 without `Referer`. */
const filmyonlineWeb: Route = (u, init) => {
  if (u.hostname !== 'filmyonline.cc') return;
  const h = new Headers(init.headers);
  if (!h.get('cookie')?.includes('cf_clearance=ok') || h.get('user-agent') !== UA) return challenge();
  if (h.get('referer') !== 'https://filmyonline.cc/') return json('{"message":""}', 401);
  if (u.pathname === '/api/v1/search/Kiler') return json(fx('filmyonline/search-kiler.json'));
  if (u.pathname === '/api/v1/titles/26125') return json(fx('filmyonline/title-26125-kiler.json'));
  return json(fx('filmyonline/title-404.json'), 404);
};

test('filmyonline is a default source behind Cloudflare: empty list and no cache during the solve, then a myvidplay link as doodstream.com', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const byparr: Route = async (u, init) => {
    if (u.origin !== 'http://byparr:8191') return;
    assert.equal(JSON.parse(String(init.body)).url, 'https://filmyonline.cc/');
    await gate;
    return json(JSON.stringify({ status: 'ok', solution: { userAgent: UA, cookies: [{ name: 'cf_clearance', value: 'ok' }] } }));
  };
  const e = env();
  const s = await start(web((u, i) => filmyonlineWeb(u, i) ?? byparr(u, i)), { env: e });
  assert.match(await page(s.base, '?lang=pl'), /value="filmyonline" checked><b>filmyonline\.cc/);
  assert.deepEqual(await streams(s, 'tt0127626', 'movie', ['filmyonline']), []);
  assert.ok(s.logs.some((l) => (l as { source?: string; msg?: string }).source === 'filmyonline' && (l as { msg: string }).msg === 'source failed'));
  release();
  await new Promise((r) => setTimeout(r, 20));
  const list = await streams(s, 'tt0127626', 'movie', ['filmyonline']);
  assert.deepEqual(list.map((x) => x.description), ['PL · 720p · filmyonline.cc · doodstream.com']); // streamtape is not routed in web(): extraction fails
  assert.ok(s.calls.some((c) => c.searchParams.get('d') === 'https://doodstream.com/e/9sdp3p8lbmei'));
  assert.ok(existsSync(join(e.DATA_DIR, 'cf-filmyonline.cc.json')), 'own clearance file');
});
