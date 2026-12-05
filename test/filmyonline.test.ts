import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloudflareClient, ChallengeError } from '../src/cloudflare.ts';
import { filmyonline } from '../src/filmyonline.ts';
import type { Ctx, Query } from '../src/source.ts';
import type { Title } from '../src/tmdb.ts';

const fx = (p: string) => readFileSync(new URL(`./fixtures/filmyonline/${p}`, import.meta.url), 'utf8');
const json = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'application/json' } });
const UA = 'Mozilla/5.0 Firefox/146.0';

const SEARCH: Record<string, string> = { Kiler: 'search-kiler', Diuna: 'search-diuna', 'Breaking Bad': 'search-breaking-bad', Oppenheimer: 'search-oppenheimer' };
/** Titles recorded without their search: a one-result search names them. */
const BY_TITLE: Record<string, [number, string]> = { Minecraft: [12517, 'tt3566834'], 'Gladiator II': [580, 'tt9218128'] };
const PAGES: Record<string, string> = {
  '/api/v1/titles/26125': 'title-26125-kiler', '/api/v1/titles/272': 'title-272-diuna-czesc-druga', '/api/v1/titles/271': 'title-271-diuna-1984',
  '/api/v1/titles/12517': 'title-12517-minecraft', '/api/v1/titles/580': 'title-580-gladiator-2', '/api/v1/titles/1164/seasons/1/episodes/1': 'episode-1164-s01e01',
};

/** Recorded filmyonline.cc behind Cloudflare: challenge without the solved cookie + UA, 401 without `Referer`; Byparr never answers. */
function site(opts: { solved?: boolean; override?: (url: URL) => Response | undefined } = {}) {
  const calls: string[] = [];
  let solves = 0;
  const f = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.origin === 'http://byparr:8191') return (solves++, new Promise<Response>(() => {}));
    calls.push(url.pathname + url.search);
    const h = new Headers(init.headers);
    if (h.get('cookie') !== 'cf_clearance=ok' || h.get('user-agent') !== UA) return new Response(fx('cf-challenge.html'), { status: 403, headers: { 'cf-mitigated': 'challenge' } });
    if (h.get('referer') !== 'https://filmyonline.cc/') return json(fx('unauthorized-401.json'), 401);
    assert.equal(h.get('accept'), 'application/json');
    assert.equal(h.get('x-xsrf-token'), null, 'no XSRF');
    const o = opts.override?.(url);
    if (o) return o;
    const q = url.pathname.match(/^\/api\/v1\/search\/(.+)$/)?.[1];
    if (q) {
      const name = decodeURIComponent(q);
      if (SEARCH[name]) return json(fx(`${SEARCH[name]}.json`));
      const [id, imdb] = BY_TITLE[name] ?? [];
      return id ? json(JSON.stringify({ results: [{ id, imdb_id: imdb, name }] })) : json(fx('search-no-results.json'));
    }
    return PAGES[url.pathname] ? json(fx(`${PAGES[url.pathname]}.json`)) : json(fx('title-404.json'), 404);
  };
  const dataDir = mkdtempSync(join(tmpdir(), 'pls-fo-'));
  if (opts.solved !== false) writeFileSync(join(dataDir, 'cf-filmyonline.cc.json'), JSON.stringify({ cookie: 'cf_clearance=ok', userAgent: UA }));
  const logs: Record<string, unknown>[] = [];
  const request = cloudflareClient({ fetch: f as typeof fetch, byparrUrl: 'http://byparr:8191', dataDir, log: (e) => logs.push(e), siteUrl: 'https://filmyonline.cc/' });
  return { calls, logs, solves: () => solves, source: filmyonline(request) };
}

function ctx() {
  const logs: Record<string, unknown>[] = [];
  const c: Ctx = { signal: new AbortController().signal, log: (e) => logs.push(e), cached: (_k, _t, fn) => fn(), time: (_s, fn) => fn(), usable: () => true };
  return { logs, c };
}

const movie = (title: string, original: string, year: number, imdb: string): Query => ({ title: { type: 'movie', title, original, year, imdb, tmdb: 1 } as Title });
const brief = (links: { embedUrl: string; version: string; quality: string }[]) => links.map((l) => `${l.embedUrl} ${l.version} ${l.quality}`);

test('movie: imdb match is the last search result; full videos with version PL and 720p, the trailer skipped', async () => {
  const s = site();
  const links = await s.source.links(movie('Kiler', 'Kiler', 1997, 'tt0127626'), ctx().c);
  assert.deepEqual(brief(links), ['https://myvidplay.com/e/9sdp3p8lbmei PL 720p', 'https://streamtape.com/e/qZ3aqGL2P6fzzXk PL 720p']);
  assert.ok(links.every((l) => l.service === 'filmyonline' && l.hosting === new URL(l.embedUrl).hostname));
  assert.deepEqual(s.calls, ['/api/v1/search/Kiler?loader=searchAutocomplete', '/api/v1/titles/26125?loader=titlePage']);
});

test('version from the video name: LektorPL, HD DUBBING PL; HD ENG (no Polish) dropped', async () => {
  const links = await site().source.links(movie('Diuna: Część druga', 'Diuna', 2024, 'tt15239678'), ctx().c);
  assert.deepEqual(brief(links), ['https://filemoon.sx/e/wgq7enbmswey Lektor PL 720p', 'https://dood.li/e/8k1o8dbx2pnu Dubbing PL 720p']);
});

test('ENG/NapisyPL/DubbingPL and ENG/DubbingPL are Dubbing PL; LektorPL on both Gladiator mirrors', async () => {
  const minecraft = await site().source.links(movie('Minecraft', 'A Minecraft Movie', 2025, 'tt3566834'), ctx().c);
  assert.deepEqual(minecraft.map((l) => `${l.hosting} ${l.version}`), ['dsvplay.com Dubbing PL', 'vidara.to Dubbing PL', 'anonmp4.help Dubbing PL']);
  const gladiator = await site().source.links(movie('Gladiator II', 'Gladiator II', 2024, 'tt9218128'), ctx().c);
  assert.deepEqual(gladiator.map((l) => `${l.hosting} ${l.version}`), ['listeamed.net Lektor PL', 'do7go.com Lektor PL']);
});

test('napisy without dubbing or lektor is Napisy PL; a name with no version word is PL; sd and missing quality give no quality', async () => {
  const videos = [
    { name: 'Film NapisyPL', quality: 'sd' },
    { name: 'Odcinek 1', quality: null },
    { name: 'ENG', quality: 'hd' },
    { name: null, quality: 'hd' },
  ].map((v, i) => ({ ...v, src: `https://vidara.to/e/${i}`, category: 'full', language: 'pl' }));
  const s = site({ override: (u) => (u.pathname === '/api/v1/titles/26125' ? json(JSON.stringify({ title: { videos } })) : undefined) });
  const links = await s.source.links(movie('Kiler', 'Kiler', 1997, 'tt0127626'), ctx().c);
  assert.deepEqual(brief(links), ['https://vidara.to/e/0 Napisy PL ', 'https://vidara.to/e/1 PL ', 'https://vidara.to/e/3 PL 720p']);
});

test('a title with trailers, clips and teasers only gives no links', async () => {
  assert.deepEqual(await site().source.links(movie('Diuna', 'Dune', 1984, 'tt0087182'), ctx().c), []);
});

test('no result with the requested imdb_id (persons mixed in, empty search): empty list, logged', async () => {
  const s = site();
  const { c, logs } = ctx();
  assert.deepEqual(await s.source.links(movie('Oppenheimer', 'Qwxzv Plorkt', 2023, 'tt0000001'), c), []);
  assert.deepEqual(s.calls, ['/api/v1/search/Oppenheimer?loader=searchAutocomplete', '/api/v1/search/Qwxzv%20Plorkt?loader=searchAutocomplete']);
  assert.deepEqual(logs, [{ msg: 'filmyonline: no match', title: 'Oppenheimer', original: 'Qwxzv Plorkt', imdb: 'tt0000001' }]);
});

test('episode: episodePage of the matched series; a name without a version is PL', async () => {
  const s = site();
  const q: Query = { title: { type: 'series', title: 'Breaking Bad', original: 'Breaking Bad', year: 2008, imdb: 'tt0903747', tmdb: 1 }, season: 1, episode: 1 };
  assert.deepEqual(brief(await s.source.links(q, ctx().c)), ['https://dsvplay.com/e/6qbwcyb35zpd PL 720p']);
  assert.ok(s.calls.includes('/api/v1/titles/1164/seasons/1/episodes/1?loader=episodePage'));
});

test('episode missing on the site (404): empty list, logged', async () => {
  const { c, logs } = ctx();
  const q: Query = { title: { type: 'series', title: 'Breaking Bad', original: 'Breaking Bad', year: 2008, imdb: 'tt0903747', tmdb: 1 }, season: 1, episode: 99 };
  assert.deepEqual(await site().source.links(q, c), []);
  assert.equal(logs[0].msg, 'filmyonline: not found');
});

test('Cloudflare challenge: ChallengeError for the app to log (nothing returned to cache), one background Byparr solve', async () => {
  const s = site({ solved: false });
  await assert.rejects(s.source.links(movie('Kiler', 'Kiler', 1997, 'tt0127626'), ctx().c), ChallengeError);
  await assert.rejects(s.source.links(movie('Kiler', 'Kiler', 1997, 'tt0127626'), ctx().c), ChallengeError);
  assert.equal(s.solves(), 1);
});

test('a refusal (401) or a server error is thrown, no retry', async () => {
  for (const status of [401, 500]) {
    const s = site({ override: (u) => (u.pathname.startsWith('/api/v1/titles') ? json('{"message":""}', status) : undefined) });
    await assert.rejects(s.source.links(movie('Kiler', 'Kiler', 1997, 'tt0127626'), ctx().c), new RegExp(String(status)));
    assert.equal(s.calls.filter((p) => p.startsWith('/api/v1/titles')).length, 1);
  }
});
