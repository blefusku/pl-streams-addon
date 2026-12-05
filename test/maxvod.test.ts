import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { maxvod } from '../src/maxvod.ts';
import type { Ctx, Query } from '../src/source.ts';

const fx = (p: string) => readFileSync(new URL(`./fixtures/maxvod/${p}`, import.meta.url), 'utf8');
const html = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
const LOCATIONS: Record<string, string> = JSON.parse(fx('play-locations.json'));
const SEARCH: Record<string, string> = { Diuna: 'search-diuna', Dune: 'search-dune', 'Diuna: Proroctwo': 'search-diuna-proroctwo' };
const PAGES: Record<string, string> = {
  '/movie/diuna-dune-1984': 'movie-diuna-dune-1984',
  '/player/diuna-dune-1984': 'player-diuna-dune-1984',
  '/player/series/diuna-proroctwo-dune-prophecy?sezon=1&odcinek=2': 'player-diuna-proroctwo-s1e2',
};

/** Recorded maxvod.tv (2026-12-05): without a maxvod Referer the player and its redirects send to /login. */
function site(override: (url: URL) => Response | undefined = () => undefined) {
  const calls: string[] = [];
  const f = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = decodeURIComponent(url.pathname + url.search);
    calls.push(path);
    assert.equal(url.hostname, 'maxvod.tv');
    assert.equal(init?.redirect, 'manual');
    const o = override(url);
    if (o) return o;
    if (!(init?.headers as Record<string, string>).referer?.startsWith('https://maxvod.tv/')) return new Response(null, { status: 302, headers: { location: 'http://maxvod.tv/login' } });
    if (url.pathname === '/search') return html(fx(`${SEARCH[url.searchParams.get('q')!] ?? 'search-no-results'}.html`));
    if (url.pathname.startsWith('/player/play/')) return new Response(null, { status: 302, headers: { location: LOCATIONS[url.pathname + url.search] } });
    if (PAGES[path]) return html(fx(`${PAGES[path]}.html`));
    // an episode the series lacks: the player serves S01E01
    if (url.pathname.startsWith('/player/series/diuna-proroctwo-dune-prophecy')) return html(fx('player-diuna-proroctwo-s9e9.html'));
    return html('not found', 404);
  };
  return { calls, fetch: f as typeof fetch };
}

function ctx() {
  const logs: Record<string, unknown>[] = [];
  const c: Ctx = { signal: new AbortController().signal, log: (e) => logs.push(e), cached: (_k, _t, fn) => fn(), time: (_s, fn) => fn(), usable: () => true };
  return { logs, c };
}

const diuna = (year: number, imdb = 'tt1160419'): Query => ({ title: { type: 'movie', title: 'Diuna', original: 'Dune', year, imdb, tmdb: 438631 } });
const prophecy = (season: number, episode: number): Query => ({
  title: { type: 'series', title: 'Diuna: Proroctwo', original: 'Dune: Prophecy', year: 2024, imdb: 'tt10466872', tmdb: 90228 },
  season,
  episode,
});
const brief = (links: { embedUrl: string; hosting: string; version: string; quality: string }[]) => links.map((l) => `${l.embedUrl} ${l.version} ${l.quality}`);

test('movie: card matched by name and card year (the slug says 1984), IMDb id confirmed on its page; embeds without the md5 query', async () => {
  const s = site();
  const { c } = ctx();
  const links = await maxvod(s.fetch).links(diuna(2021), c);
  assert.deepEqual(brief(links), [
    'https://voe.sx/e/wri9r261xwoo Lektor PL 720p',
    'https://streamlyplayero.online/e/w6f4i262zf2z/dune-part-one-2021-multi-1080p-bluray-x264-dsite Lektor PL 1080p',
    'https://bysezoxexe.com/e/fj1g52yrzdjf Lektor PL 720p',
    'https://doodstream.com/e/zw1shz3ss5nr Lektor PL 720p',
    'https://vidmoly.net/e/vve2k77a00bi Lektor PL 720p',
    'https://lulustream.com/e/rush406qnshp Lektor PL 720p',
    'https://vidara.to/e/vkggQl1Knb0J Lektor PL 1080p',
  ]);
  assert.ok(links.every((l) => l.service === 'maxvod' && l.hosting === new URL(l.embedUrl).hostname));
  assert.deepEqual(s.calls.slice(0, 3), ['/search?q=Diuna', '/movie/diuna-dune-1984', '/player/diuna-dune-1984']);
  assert.equal(s.calls.filter((p) => p.startsWith('/player/play/')).length, 7, 'one redirect per iframe source; the 2 own-CDN `video` sources are skipped');
});

for (const status of [404, 500]) test(`a dead or broken source (${status} on its redirect) drops only its own link`, async () => {
  const s = site((u) => (u.pathname === '/player/play/fc2842c2-c05d-44cc-a837-b860f1ba1a0c' ? html('error', status) : undefined));
  const links = await maxvod(s.fetch).links(diuna(2021), ctx().c);
  assert.equal(links.length, 6);
  assert.ok(!links.some((l) => l.hosting === 'doodstream.com'));
});

test('movie: same name, another year: no candidate, no page read, logged', async () => {
  const s = site();
  const { c, logs } = ctx();
  assert.deepEqual(await maxvod(s.fetch).links(diuna(1984, 'tt0087182'), c), []);
  assert.deepEqual(s.calls, ['/search?q=Diuna', '/search?q=Dune']);
  assert.deepEqual(logs, [{ msg: 'maxvod: no match', title: 'Diuna', original: 'Dune', year: 1984 }]);
});

test('movie: name and year match but the page names another IMDb id: no match', async () => {
  const s = site();
  const { c } = ctx();
  assert.deepEqual(await maxvod(s.fetch).links(diuna(2021, 'tt0000001'), c), []);
  assert.ok(s.calls.includes('/movie/diuna-dune-1984'));
  assert.ok(!s.calls.some((p) => p.startsWith('/player/')));
});

test('episode: series player with sezon/odcinek; myvidplay.com named doodstream.com; own-CDN sources skipped', async () => {
  const s = site();
  const { c } = ctx();
  const links = await maxvod(s.fetch).links(prophecy(1, 2), c);
  assert.deepEqual(s.calls.slice(0, 2), ['/search?q=Diuna: Proroctwo', '/player/series/diuna-proroctwo-dune-prophecy?sezon=1&odcinek=2']);
  assert.equal(links.length, 15);
  assert.deepEqual(brief(links).slice(0, 2), ['https://voe.sx/e/4bj0lv4bzfzq Lektor PL 720p', 'https://voe.sx/e/rxoz08xtakgl Lektor PL 720p']);
  assert.ok(brief(links).includes('https://voe.sx/e/qltahco8tjnn Napisy PL 720p'));
  assert.ok(brief(links).includes('https://doodstream.com/e/mzw59tdkqmn6 Lektor PL 720p'), 'myvidplay.com alias');
  assert.ok(brief(links).includes('https://vidmoly.net/embed-nk3fqeigofu5.html Lektor PL Wysoka'));
  assert.ok(!links.some((l) => l.hosting === 'myvidplay.com'));
});

test('episode the series lacks: the player serves S01E01, so no links, logged', async () => {
  const s = site();
  const { c, logs } = ctx();
  assert.deepEqual(await maxvod(s.fetch).links(prophecy(9, 9), c), []);
  assert.ok(!s.calls.some((p) => p.startsWith('/player/play/')));
  assert.deepEqual(logs, [{ msg: 'maxvod: no such episode', page: 'series/diuna-proroctwo-dune-prophecy', season: 9, episode: 9 }]);
});

test('title not on the site: PL then original title searched; empty list, logged', async () => {
  const s = site();
  const { c, logs } = ctx();
  const q: Query = { title: { type: 'movie', title: 'Qwxzv', original: 'Plorkt', year: 2020, imdb: 'tt1', tmdb: 1 } };
  assert.deepEqual(await maxvod(s.fetch).links(q, c), []);
  assert.deepEqual(s.calls, ['/search?q=Qwxzv', '/search?q=Plorkt']);
  assert.equal(logs[0].msg, 'maxvod: no match');
});

test('throttle page (429, or 200 with the message) throws instead of caching a miss; a throttled redirect too', async () => {
  const throttled = (status: number) => (u: URL) => (u.pathname === '/search' ? html(fx('throttle-429.html'), status) : undefined);
  await assert.rejects(maxvod(site(throttled(429)).fetch).links(diuna(2021), ctx().c), /maxvod \/search: HTTP 429/);
  await assert.rejects(maxvod(site(throttled(200)).fetch).links(diuna(2021), ctx().c), /maxvod \/search: HTTP 200/);
  const play = site((u) => (u.pathname.startsWith('/player/play/') ? html(fx('throttle-429.html'), 429) : undefined));
  await assert.rejects(maxvod(play.fetch).links(diuna(2021), ctx().c), /maxvod \/player\/play\/.+: HTTP 429/);
  const login = site((u) => (u.pathname.startsWith('/player/play/') ? new Response(null, { status: 302, headers: { location: '/login' } }) : undefined));
  await assert.rejects(maxvod(login.fetch).links(diuna(2021), ctx().c), /HTTP 302 \/login/, 'a refused Referer is no link to maxvod.tv');
});

test('a candidate movie page that is gone (404) is skipped, not an error', async () => {
  const s = site((u) => (u.pathname === '/movie/diuna-dune-1984' ? html('not found', 404) : undefined));
  const { c, logs } = ctx();
  assert.deepEqual(await maxvod(s.fetch).links(diuna(2021), c), []);
  assert.equal(logs[0].msg, 'maxvod: no match');
});
