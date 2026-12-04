import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { obejrzyj } from '../src/obejrzyj.ts';
import type { Ctx, Query } from '../src/source.ts';
import type { Title } from '../src/tmdb.ts';

const fx = (p: string) => readFileSync(new URL(`./fixtures/obejrzyj/${p}`, import.meta.url), 'utf8');
const json = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'application/json' } });

const SEARCH: Record<string, string> = {
  Diuna: 'search-diuna', Odyseja: 'search-odyseja', 'The Odyssey': 'search-the-odyssey', Oppenheimer: 'search-oppenheimer',
  'Kulawe konie': 'search-kulawe-konie', 'Projekt Hail Mary': 'search-projekt-hail-mary',
};
const TITLES: Record<string, string> = {
  '/api/v1/titles/58039': 'title-58039-odyseja', '/api/v1/titles/57459': 'title-57459-projekt-hail-mary', '/api/v1/titles/57488': 'title-57488-diuna',
  '/api/v1/titles/55145/seasons/1/episodes/1': 'episode-55145-s01e01',
};

/** Recorded obejrzyj.to: `/sanctum/csrf-cookie` opens session n, the API answers only with session headers. */
function site(override: (url: URL) => Response | undefined = () => undefined) {
  const calls: string[] = [];
  let sessions = 0;
  const f = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push(url.pathname + url.search);
    if (url.pathname === '/sanctum/csrf-cookie') {
      sessions++;
      const headers = new Headers([['set-cookie', `XSRF-TOKEN=x${sessions}%3D; expires=Fri, 04 Dec 2026 11:01:55 GMT; Max-Age=7200; path=/; secure; samesite=lax`], ['set-cookie', `obejrzyjto_session=s${sessions}; path=/; httponly`]]);
      return new Response(null, { status: 204, headers });
    }
    const h = new Headers(init.headers);
    assert.equal(h.get('referer'), 'https://obejrzyj.to/');
    assert.equal(h.get('accept'), 'application/json');
    assert.equal(h.get('x-xsrf-token'), `x${sessions}=`, 'XSRF header is the urldecoded cookie');
    assert.equal(h.get('cookie'), `XSRF-TOKEN=x${sessions}%3D; obejrzyjto_session=s${sessions}`);
    const o = override(url);
    if (o) return o;
    const q = url.pathname.match(/^\/api\/v1\/search\/(.+)$/)?.[1];
    if (q) return json(fx(`${SEARCH[decodeURIComponent(q)] ?? 'search-oppenheimer'}.json`));
    return TITLES[url.pathname] ? json(fx(`${TITLES[url.pathname]}.json`)) : json(fx('episode-404.json'), 404);
  };
  return { calls, fetch: f as typeof fetch };
}

function ctx() {
  const logs: Record<string, unknown>[] = [];
  const c: Ctx = { signal: new AbortController().signal, log: (e) => logs.push(e), cached: (_k, _t, fn) => fn(), time: (_s, fn) => fn() };
  return { logs, c };
}

const movie = (title: string, original: string, year: number, imdb: string): Query => ({ title: { type: 'movie', title, original, year, imdb, tmdb: 1 } as Title });
const brief = (links: { hosting: string; version: string; quality: string }[]) => links.map((l) => `${l.hosting} ${l.version} ${l.quality}`);

test('movie: PL title search, imdb match, vidneo links with version and quality', async () => {
  const s = site();
  const { c } = ctx();
  const links = await obejrzyj(s.fetch).links(movie('Odyseja', 'The Odyssey', 2026, 'tt33764258'), c);
  assert.deepEqual(brief(links), ['vidneo.cc Lektor PL 1080p', 'vidneo.cc Lektor PL AI 720p', 'vidneo.cc Napisy PL AI 1080p', 'vidneo.cc PL cam']);
  assert.ok(links.every((l) => l.service === 'obejrzyj' && /^https:\/\/vidneo\.cc\/e\/\w+$/.test(l.embedUrl)));
  assert.deepEqual(s.calls.filter((p) => p.startsWith('/api')), ['/api/v1/search/Odyseja?loader=searchAutocomplete', '/api/v1/titles/58039?loader=titlePage'], 'no original-title search after a match');
});

test('movie: vidara and Byse links come out as recorded, the app decides what to skip', async () => {
  const { c } = ctx();
  const links = await obejrzyj(site().fetch).links(movie('Projekt Hail Mary', 'Project Hail Mary', 2026, 'tt12042730'), c);
  assert.deepEqual(brief(links), ['streamlyplayero.online Lektor PL 1080p', 'streamlyplayero.online Lektor PL AI 1080p', 'vidara.to Lektor PL AI 1080p', 'vidara.to Napisy PL 1080p']);
  assert.match(links[2].embedUrl, /^https:\/\/vidara\.to\/e\/\w+$/);
});

test('several results: the one with the requested imdb_id wins', async () => {
  const s = site();
  const { c } = ctx();
  const links = await obejrzyj(s.fetch).links(movie('Diuna', 'Dune', 2021, 'tt1160419'), c);
  assert.ok(s.calls.includes('/api/v1/titles/57488?loader=titlePage'));
  assert.deepEqual(brief(links), ['streamlyplayero.online Lektor PL 1080p', 'vidara.to Lektor PL 1080p']);
});

test('no imdb match for the PL title: searches the original title', async () => {
  const s = site((u) => (u.pathname === '/api/v1/search/Odyseja' ? json(fx('search-oppenheimer.json')) : undefined));
  const { c } = ctx();
  const links = await obejrzyj(s.fetch).links(movie('Odyseja', 'The Odyssey', 2026, 'tt33764258'), c);
  assert.equal(links.length, 4);
  assert.ok(s.calls.includes('/api/v1/search/The%20Odyssey?loader=searchAutocomplete'));
});

test('title not on the site: empty list, logged, one search when PL title = original', async () => {
  const s = site();
  const { c, logs } = ctx();
  assert.deepEqual(await obejrzyj(s.fetch).links(movie('Oppenheimer', 'Oppenheimer', 2023, 'tt15398776'), c), []);
  assert.equal(s.calls.filter((p) => p.startsWith('/api/v1/search')).length, 1);
  assert.deepEqual(logs, [{ msg: 'obejrzyj: no match', title: 'Oppenheimer', original: 'Oppenheimer', imdb: 'tt15398776' }]);
});

test('episode: links from episodePage for tt…:S:E', async () => {
  const s = site();
  const { c } = ctx();
  const q: Query = { title: { type: 'series', title: 'Kulawe konie', original: 'Slow Horses', year: 2022, imdb: 'tt5875444', tmdb: 1 }, season: 1, episode: 1 };
  const links = await obejrzyj(s.fetch).links(q, c);
  assert.deepEqual(brief(links), ['vidneo.cc Lektor PL 1080p', 'vidneo.cc Lektor PL AI 1080p']);
  assert.ok(s.calls.includes('/api/v1/titles/55145/seasons/1/episodes/1?loader=episodePage'));
});

test('episode missing on the site (404): empty list, logged', async () => {
  const { c, logs } = ctx();
  const q: Query = { title: { type: 'series', title: 'Kulawe konie', original: 'Slow Horses', year: 2022, imdb: 'tt5875444', tmdb: 1 }, season: 1, episode: 99 };
  assert.deepEqual(await obejrzyj(site().fetch).links(q, c), []);
  assert.equal(logs[0].msg, 'obejrzyj: not found');
});

test('session is opened once and reused', async () => {
  const s = site();
  const src = obejrzyj(s.fetch);
  await src.links(movie('Odyseja', 'The Odyssey', 2026, 'tt33764258'), ctx().c);
  await src.links(movie('Diuna', 'Dune', 2021, 'tt1160419'), ctx().c);
  assert.equal(s.calls.filter((p) => p === '/sanctum/csrf-cookie').length, 1);
});

for (const status of [419, 401]) {
  test(`expired session (${status}): one new session and one retry`, async () => {
    let failed = 0;
    const s = site((u) => (u.pathname === '/api/v1/titles/58039' && !failed++ ? json('{"message":"CSRF token mismatch."}', status) : undefined));
    const links = await obejrzyj(s.fetch).links(movie('Odyseja', 'The Odyssey', 2026, 'tt33764258'), ctx().c);
    assert.equal(links.length, 4);
    assert.equal(s.calls.filter((p) => p === '/sanctum/csrf-cookie').length, 2);
    assert.equal(s.calls.filter((p) => p.startsWith('/api/v1/titles/58039')).length, 2);
  });
}

test('session still rejected after the retry: the error goes up, no loop', async () => {
  const s = site((u) => (u.pathname.startsWith('/api/v1/titles') ? json('{"message":""}', 401) : undefined));
  await assert.rejects(obejrzyj(s.fetch).links(movie('Odyseja', 'The Odyssey', 2026, 'tt33764258'), ctx().c), /401/);
  assert.equal(s.calls.filter((p) => p === '/sanctum/csrf-cookie').length, 2);
});
