import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { directFor, family } from '../src/direct.ts';
import { decodeEmbed, episodeUrl, filman, findPage, parseLinks } from '../src/filman.ts';
import type { Ctx, Query } from '../src/source.ts';
import type { Title } from '../src/tmdb.ts';
import { filmanWeb, PASSWORD } from './filman-web.ts';

const fx = (p: string) => readFileSync(new URL(`./fixtures/filman/${p}`, import.meta.url), 'utf8');
const html = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html' } });

test('tmp-url.pro embed: atob(_e) XOR (_a+_b+_c) gives the hosting URL', () => {
  assert.equal(decodeEmbed(fx('embed-6863338.html')), 'https://voe.sx/e/s7qividxwlwf');
  assert.equal(decodeEmbed(fx('embed-6863332.html')), 'https://myvidplay.com/e/4xhw6rvaf9ew');
  assert.throws(() => decodeEmbed('<html>changed</html>'), /no hosting URL/);
});

// ---- source end to end on recorded pages ----

const INCEPCJA: Title = { type: 'movie', title: 'Incepcja', original: 'Inception', year: 2010, imdb: 'tt1375666', tmdb: 27205 };
const WITCHER: Title = { type: 'series', title: 'Wiedźmin', original: 'The Witcher', year: 2019, imdb: 'tt5180504', tmdb: 71912 };
const account = { login: 'testuser', password: PASSWORD };

function setup(dataDir = mkdtempSync(join(tmpdir(), 'pls-filman-'))) {
  const web = filmanWeb();
  const calls: string[] = [];
  const logs: Record<string, unknown>[] = [];
  const fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    init?.signal?.throwIfAborted(); // as real fetch
    const res = web.route(url, init);
    if (!res) throw new Error(`unrouted fetch ${url}`);
    return res;
  }) as typeof globalThis.fetch;
  const source = filman({ fetch, dataDir, secret: 'test-secret' });
  const ctx = (over: Partial<Ctx> = {}): Ctx => ({
    signal: AbortSignal.timeout(5000),
    log: (e) => logs.push(e),
    cached: (_key, _ttl, fn) => fn(),
    time: (_stage, fn) => fn(),
    account,
    usable: (h) => h !== 'luluvdo.com',
    ...over,
  });
  const links = (q: Query, over?: Partial<Ctx>) => source.links(q, ctx(over));
  return { web, calls, logs, links, dataDir };
}

test('movie: Kodi login with _csrf, search by PL title, link rows → tokens → hosting URLs', async () => {
  const s = setup();
  const links = await s.links({ title: INCEPCJA });
  assert.deepEqual(
    links.map((l) => [l.hosting, l.embedUrl, l.version, l.quality, l.service]),
    [
      ['voe.sx', 'https://voe.sx/e/s7qividxwlwf', 'Lektor', '720p', 'filman'],
      ['vidmoly.me', 'https://vidmoly.biz/embed-k2lld1h5ulli.html', 'Lektor', '720p', 'filman'],
      ['doodstream.com', 'https://myvidplay.com/e/4xhw6rvaf9ew', 'Lektor', '720p', 'filman'],
      ['savefiles.com', 'https://savefiles.com/e/cps65luaieiz', 'Lektor', '720p', 'filman'],
    ],
  );
  assert.equal(s.web.state.logins, 1);
  assert.ok(!s.web.state.tokens.includes('6861714'), 'no token for a hosting this server cannot play (luluvdo)');
  assert.deepEqual(s.calls.slice(0, 4), ['GET /logowanie', 'POST /logowanie', 'GET /search', 'GET /m/paM9ZmVlDC1OxNnhHoPUzYIiQ']);
});

test('the cookie is kept in DATA_DIR: a restarted addon does not log in again; the file name hides login and password', async () => {
  const first = setup();
  await first.links({ title: INCEPCJA });
  const files = readdirSync(first.dataDir);
  assert.equal(files.length, 1);
  assert.doesNotMatch(files[0], /testuser|secret/);
  const again = setup(first.dataDir);
  again.web.state.valid.add('BKD_REMEMBER=bkd1');
  assert.equal((await again.links({ title: INCEPCJA })).length, 4);
  assert.equal(again.web.state.logins, 0);
});

test('wrong password: empty list, logged without the password, no second login attempt', async () => {
  const s = setup();
  const wrong = { login: 'testuser', password: 'bad-password-9' };
  assert.deepEqual(await s.links({ title: INCEPCJA }, { account: wrong }), []);
  assert.deepEqual(await s.links({ title: INCEPCJA }, { account: wrong }), []);
  assert.equal(s.web.state.logins, 1);
  assert.equal(s.logs.filter((l) => l.msg === 'filman: login failed').length, 2);
  assert.doesNotMatch(JSON.stringify(s.logs), /bad-password-9/);
  // the right password is not blocked by the failure of another one
  assert.equal((await s.links({ title: INCEPCJA })).length, 4);
});

test('request budget runs out during the tokens: the token calls go on and the full list is cached for the next request', async () => {
  const s = setup();
  const ac = new AbortController();
  const route = s.web.route;
  s.web.route = (url, init) => {
    if (url.pathname.startsWith('/6863332/')) ac.abort(); // third embed
    return route(url, init);
  };
  let stored = 0;
  const links = await s.links({ title: INCEPCJA }, { signal: ac.signal, cached: async (k, _t, fn) => { const v = await fn(); if (k.startsWith('links:')) stored = (v as unknown[]).length; return v; } });
  assert.equal(links.length, 4);
  assert.equal(stored, 4);
});

test('a login answer other than the form or 302 (site trouble) is not taken as a wrong password', async () => {
  const s = setup();
  const route = s.web.route;
  s.web.route = (url, init) => (url.pathname === '/logowanie' && init?.method === 'POST' ? html('<h1>502 Bad Gateway</h1>', 502) : route(url, init));
  await assert.rejects(s.links({ title: INCEPCJA }), /login answered HTTP 502/);
  s.web.route = route;
  assert.equal((await s.links({ title: INCEPCJA })).length, 4, 'next request logs in at once');
});

test('302 /logowanie mid-way (cookie expired): one new login, one retry of the request', async () => {
  const s = setup();
  await s.links({ title: INCEPCJA });
  s.web.state.valid.clear(); // the site dropped the session
  const n = s.calls.length;
  assert.equal((await s.links({ title: INCEPCJA })).length, 4);
  assert.deepEqual(s.calls.slice(n, n + 5), ['GET /search', 'GET /logowanie', 'POST /logowanie', 'GET /search', 'GET /m/paM9ZmVlDC1OxNnhHoPUzYIiQ']);
  assert.equal(s.web.state.logins, 2);
});

test('still 302 after a new login: the request fails once, no login loop', async () => {
  const s = setup();
  await s.links({ title: INCEPCJA });
  const route = s.web.route;
  s.web.route = (url, init) => (url.pathname === '/search' ? new Response(null, { status: 302, headers: { location: 'https://filman.cc/logowanie' } }) : route(url, init));
  await assert.rejects(s.links({ title: INCEPCJA }), /HTTP 302/);
  assert.equal(s.web.state.logins, 2);
});

test('no account in the config: skipped with a log entry, nothing fetched', async () => {
  const s = setup();
  assert.deepEqual(await s.links({ title: INCEPCJA }, { account: undefined }), []);
  assert.deepEqual(s.calls, []);
  assert.match(String(s.logs[0].msg), /no login and password in the config/);
});

test('series episode: search → series page → [s01e01] (account id dropped from the URL) → episode links', async () => {
  const s = setup();
  const links = await s.links({ title: WITCHER, season: 1, episode: 1 }, { usable: (h) => h === 'voe.sx' });
  assert.ok(s.calls.includes('GET /e/wiedzmin-the-witcher/30494/poczatek-konca'));
  assert.deepEqual(links.map((l) => `${l.hosting} ${l.version} ${l.quality}`).sort(), ['voe.sx Dubbing 720p', 'voe.sx Lektor 720p', 'voe.sx Napisy 720p']);
  assert.deepEqual(await s.links({ title: WITCHER, season: 9, episode: 1 }), []);
  assert.ok(s.logs.some((l) => l.msg === 'filman: no such episode'));
});

test('a dead link id (token 404) or embed is dropped and logged, the rest stay', async () => {
  const s = setup();
  const route = s.web.route;
  s.web.route = (url, init) => {
    if (url.searchParams.get('link_id') === '6861715') url.searchParams.set('link_id', '404');
    return url.pathname === '/6863332/1796378635/0/' ? new Response('gone', { status: 404 }) : route(url, init);
  };
  const links = await s.links({ title: INCEPCJA });
  assert.deepEqual(links.map((l) => l.hosting), ['voe.sx', 'savefiles.com']);
  assert.match(String(s.logs.filter((l) => l.msg === 'filman: link failed')[1]?.error), /no hosting URL/);
  assert.match(String(s.logs.find((l) => l.msg === 'filman: link failed')?.error), /404 Link nie istnieje/);
  s.web.route = (url, init) => (url.pathname === '/link/token' ? html('<!doctype html><title>Too many</title>', 200) : route(url, init));
  await assert.rejects(s.links({ title: INCEPCJA }), /all 4 links failed/, 'not cached as an empty list');
  assert.match(String(s.logs.at(-1)?.error), /HTTP 200 not JSON/);
});

test('versions and qualities from the link rows: Lektor, PL, Napisy, Napisy_Tansl, Dubbing', () => {
  const rows = (f: string) => parseLinks(fx(f)).map((r) => `${r.hosting} ${r.version} ${r.quality}`);
  assert.deepEqual(rows('movie-half-magic.html'), ['voe.sx Napisy_Tansl 720p']);
  assert.deepEqual(new Set(rows('movie-kiler.html').map((r) => r.split(' ')[1])), new Set(['PL']));
  assert.equal(rows('episode-wiedzmin-the-witcher-s01e01.html').length, 18);
  assert.ok(rows('episode-wiedzmin-the-witcher-s01e01.html').includes('vidara.to Napisy 720p'));
  assert.deepEqual(parseLinks(fx('movie-incepcja.html')).map((r) => r.id), ['6863338', '6861715', '6863332', '6861714', '6861711'], 'the premium row has no link id');
});

test('search: same name from different years picks the nearest year; series tiles too; PL then original title', async () => {
  const searched: string[] = [];
  const get = async (url: string) => {
    const q = new URL(url).searchParams.get('phrase')!;
    searched.push(q);
    return fx(q === 'Diuna' ? 'search-diuna.html' : q === 'Wiedźmin' ? 'search-wiedzmin.html' : 'search-incepcja.html');
  };
  const dune = (year: number, type: Title['type'] = 'movie'): Title => ({ type, title: 'Diuna', original: 'Dune', year, imdb: 'tt', tmdb: 0 });
  assert.equal(await findPage(get, dune(2021)), 'https://filman.cc/m/jG8rb9XL7VZ4BeyFTDpKtzwlE');
  assert.equal(await findPage(get, dune(1984)), 'https://filman.cc/m/BwG6Oy1eI6QMCj1zmgPt');
  assert.equal(await findPage(get, { ...dune(2000, 'series'), original: "Frank Herbert's Dune" }), 'https://filman.cc/s/4642/diuna-frank-herberts-dune');
  assert.equal(await findPage(get, WITCHER), 'https://filman.cc/s/1643/wiedzmin-the-witcher');
  searched.length = 0;
  assert.equal(await findPage(get, dune(1950)), undefined);
  assert.deepEqual(searched, ['Diuna', 'Dune']);
});

test('episode list: [sNNeNN] links', () => {
  const html = fx('series-wiedzmin-the-witcher.html');
  assert.equal(episodeUrl(html, 4, 8), 'https://filman.cc/e/wiedzmin-the-witcher/264984/chrzest-ognia');
  assert.equal(episodeUrl(html, 5, 1), undefined);
});

test('throttled search (live: HTTP 200 with an empty body after a few quick searches) fails the request instead of a cached "no match"', async () => {
  const s = setup();
  const route = s.web.route;
  s.web.route = (url, init) => (url.pathname === '/search' ? new Response('', { status: 200 }) : route(url, init));
  await assert.rejects(s.links({ title: INCEPCJA }), /empty page/);
  assert.ok(!s.logs.some((l) => l.msg === 'filman: no match'));
});

// ---- streamtape (filman, zaluknij: favicon `alt="streamtape.com"`) ----

test('streamtape: the get_video link from the botlink script (not the decoy HTML), /v/ and mirror URLs read the /e/ page, probed', async () => {
  const fetched: string[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    fetched.push(url.href);
    if (url.pathname === '/e/DMVMLDzWxmSkeKv') return html(fx('../direct/streamtape-embed-200.html'));
    if (url.pathname === '/get_video') {
      assert.equal(new Headers(init?.headers).get('range'), 'bytes=0-0');
      return new Response('x', { status: 206 }); // live: 302 to a tapecontent.net mp4
    }
    return html('<h1 class="white">Video not found!</h1>', 404);
  }) as typeof fetch;
  const gv = 'https://streamtape.com/get_video?id=DMVMLDzWxmSkeKv&expires=1796529784&ip=0&token=EGr1pmOCZg1x&stream=1';
  assert.equal(await directFor({ hosting: 'streamtape.com' })!(f, 'https://streamtape.com/e/DMVMLDzWxmSkeKv'), gv);
  assert.equal(await directFor({ hosting: 'streamtape.net' })!(f, 'https://streamtape.net/v/DMVMLDzWxmSkeKv/Zupa.Nic.mp4'), gv);
  assert.equal(fetched[2], 'https://streamtape.net/e/DMVMLDzWxmSkeKv');
  await assert.rejects(directFor({ hosting: 'streamtape.com' })!(f, 'https://streamtape.com/e/rrvr8PDzygS8mr'), /streamtape 404/);
  assert.deepEqual(['strtape.cloud', 'streamta.pe', 'streamtape.to', 'notstreamtape.com'].map(family), ['streamtape.com', 'streamtape.com', 'streamtape.com', 'notstreamtape.com']);
});
