import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bajeczki, findPage } from '../src/bajeczki.ts';
import type { Ctx, Query } from '../src/source.ts';
import type { Title } from '../src/tmdb.ts';

const fx = (p: string) => readFileSync(new URL(`./fixtures/bajeczki/${p}`, import.meta.url), 'utf8');
const KEY = fx('Search.C60eD4CL.js').match(/Bearer ([0-9a-f]+)/)![1];

const PAGES: Record<string, string> = {
  '/glowna/': 'home-glowna.html', '/_assets/Search.C60eD4CL.js': 'Search.C60eD4CL.js',
  '/filmy/obyczajowe/znachor/': 'movie-znachor.html',
  '/bajki/wodogrzmoty-male/': 'series-wodogrzmoty-male.html', '/bajki/wodogrzmoty-male/1/1/': 'episode-wodogrzmoty-male-1-1.html',
  '/seriale/dexter/': 'series-dexter.html', '/seriale/dexter/1/1/': 'episode-dexter-1-1.html',
};
const SEARCH: Record<string, string> = { Znachor: 'search-znachor.json', 'Wodogrzmoty Małe': 'search-wodogrzmoty-male.json', Dexter: 'search-dexter.json' };

/** The older same-title page of `search-znachor-two.json`: another TMDB id and Byse code. */
const ZNACHOR_1982 = () => fx('movie-znachor.html').replaceAll('movie/1081676', 'movie/81708').replaceAll('2ot66w047b9d', 'old1982code');

/** Recorded bajeczki24.pl: Meilisearch answers `denied` (403) to any key but the one in the Search bundle. */
function site(o: { search?: Record<string, string>; bundles?: string[]; denied?: number } = {}) {
  const calls: string[] = [];
  const bundles = [...(o.bundles ?? [])];
  const f = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push(url.hostname === 'api.bajeczki24.pl' ? `search ${JSON.parse(String(init.body)).queries[0].q}` : url.pathname);
    if (url.hostname === 'api.bajeczki24.pl') {
      assert.equal(url.pathname, '/radar/v1/multi-search');
      const body = JSON.parse(String(init.body));
      assert.deepEqual(body.queries.map((q: { indexUid: string }) => q.indexUid), ['movies-v2', 'tv-shows-v2']);
      if (new Headers(init.headers).get('authorization') !== `Bearer ${KEY}`) return new Response('{"code":"invalid_api_key"}', { status: o.denied ?? 403 });
      const file = { ...SEARCH, ...o.search }[body.queries[0].q];
      return new Response(file ? fx(file) : '{"hits":[]}', { headers: { 'content-type': 'application/json' } });
    }
    assert.equal(url.hostname, 'bajeczki24.pl');
    if (url.pathname.startsWith('/_assets/') && bundles.length) return new Response(bundles.shift());
    if (url.pathname === '/filmy/obyczajowe/znachor-1982/') return new Response(ZNACHOR_1982());
    return PAGES[url.pathname] ? new Response(fx(PAGES[url.pathname])) : new Response('not found', { status: 404 });
  };
  return { calls, fetch: f as typeof fetch };
}

function ctx() {
  const logs: Record<string, unknown>[] = [];
  const c: Ctx = { signal: new AbortController().signal, log: (e) => logs.push(e), cached: (_k, _t, fn) => fn(), time: (_s, fn) => fn(), usable: () => true };
  return { logs, c };
}

const title = (type: Title['type'], title: string, original: string, year: number, tmdb: number): Title => ({ type, title, original, year, imdb: 'tt1', tmdb });
const ZNACHOR = title('movie', 'Znachor', 'Znachor', 2023, 1081676);

test('movie: search by PL title, TMDB id from JSON-LD, the page iframe is a Byse link', async () => {
  const s = site();
  const { c } = ctx();
  const links = await bajeczki(s.fetch).links({ title: ZNACHOR }, c);
  assert.deepEqual(links, [{ embedUrl: 'https://bysesukior.com/e/2ot66w047b9d', hosting: 'bysesukior.com', version: 'PL', quality: '', service: 'bajeczki' }]);
  // Uległość (2024, near year) is not read: a hit with the same name exists
  assert.deepEqual(s.calls, ['/glowna/', '/_assets/Search.C60eD4CL.js', 'search Znachor', '/filmy/obyczajowe/znachor/']);
});

test('two hits with the same title: the TMDB id in JSON-LD picks the page, not the search rank', async () => {
  const { c } = ctx();
  const links = await bajeczki(site({ search: { Znachor: 'search-znachor-two.json' } }).fetch).links({ title: ZNACHOR }, c);
  assert.deepEqual(links.map((l) => l.embedUrl), ['https://bysesukior.com/e/2ot66w047b9d']);
  const old = await bajeczki(site({ search: { Znachor: 'search-znachor-two.json' } }).fetch).links({ title: { ...ZNACHOR, year: 1982, tmdb: 81708 } }, c);
  assert.deepEqual(old.map((l) => l.embedUrl), ['https://bysesukior.com/e/old1982code']);
});

test('a series request skips movie pages (paths under /filmy/)', async () => {
  const { c, logs } = ctx();
  const links = await bajeczki(site().fetch).links({ title: { ...ZNACHOR, type: 'series' } }, c);
  assert.deepEqual(links, []);
  assert.equal(logs[0].msg, 'bajeczki: no match');
});

test('episodes of a cartoon and of a series: series page by TMDB id, then /{s}/{e}/', async () => {
  for (const [q, want] of [
    [{ title: title('series', 'Wodogrzmoty Małe', 'Gravity Falls', 2012, 40075), season: 1, episode: 1 }, 'https://bysesukior.com/e/38h0krrff44k'],
    [{ title: title('series', 'Dexter', 'Dexter', 2006, 1405), season: 1, episode: 1 }, 'https://bysesukior.com/e/wewhpxkxt9qf'],
  ] as [Query, string][]) {
    const s = site();
    const { c } = ctx();
    assert.deepEqual((await bajeczki(s.fetch).links(q, c)).map((l) => l.embedUrl), [want]);
  }
});

test('a missing episode or no match gives an empty list, logged', async () => {
  const { c, logs } = ctx();
  const src = bajeczki(site().fetch);
  assert.deepEqual(await src.links({ title: title('series', 'Dexter', 'Dexter', 2006, 1405), season: 9, episode: 1 }, c), []);
  assert.deepEqual(logs.at(-1), { msg: 'bajeczki: not found', path: '/seriale/dexter/9/1/' });
  assert.deepEqual(await src.links({ title: title('movie', 'Miś', 'Miś', 1981, 1) }, c), []);
  assert.equal(logs.at(-1)!.msg, 'bajeczki: no match');
});

test('PL title not found: the original title is searched next', async () => {
  const s = site({ search: { 'Gravity Falls': 'search-wodogrzmoty-male.json', 'Wodogrzmoty Małe': '' } });
  const { c } = ctx();
  const links = await bajeczki(s.fetch).links({ title: title('series', 'Wodogrzmoty małe', 'Gravity Falls', 2012, 40075), season: 1, episode: 1 }, c);
  assert.equal(links.length, 1);
  assert.deepEqual(s.calls.filter((p) => p.startsWith('search')), ['search Wodogrzmoty małe', 'search Gravity Falls']);
});

test('the key is read once and kept; a 403 reads the bundle once more and retries once', async () => {
  const s = site();
  const { c } = ctx();
  const src = bajeczki(s.fetch);
  await src.links({ title: ZNACHOR }, c);
  await src.links({ title: ZNACHOR }, c);
  assert.equal(s.calls.filter((p) => p.startsWith('/_assets/')).length, 1, 'key kept between requests');

  const stale = site({ bundles: ['headers:{Authorization:`Bearer 0ld`}', fx('Search.C60eD4CL.js')], denied: 401 });
  assert.equal((await bajeczki(stale.fetch).links({ title: ZNACHOR }, c)).length, 1);
  assert.deepEqual(stale.calls.filter((p) => p.startsWith('/_assets/') || p.startsWith('search')), ['/_assets/Search.C60eD4CL.js', 'search Znachor', '/_assets/Search.C60eD4CL.js', 'search Znachor']);

  const dead = site({ bundles: ['Bearer 0ld', 'Bearer 0lder', fx('Search.C60eD4CL.js')] });
  await assert.rejects(bajeczki(dead.fetch).links({ title: ZNACHOR }, c), /bajeczki search: HTTP 403/);
  assert.equal(dead.calls.filter((p) => p.startsWith('search')).length, 2, 'one retry only');
});

test('findPage: a page without a TMDB link passes on name and year ±1; a failing candidate page counts as no match', async () => {
  const hit = (title: string, releaseYear: number, path: string) => ({ title, releaseYear, path });
  const page = (name: string, alternate = '') => `<script type="application/ld+json">${JSON.stringify({ '@type': 'TVSeries', name, alternateName: alternate || undefined, sameAs: ['https://www.filmweb.pl/serial/x'] })}</script>`;
  const pages: Record<string, string> = { '/bajki/smerfy/': page('Smerfy'), '/bajki/smerfy-2021/': page('Smerfy'), '/bajki/inna-bajka/': page('Inna bajka') };
  const get = async (p: string) => (p === '/bajki/zepsuta/' ? Promise.reject(new Error('HTTP 500')) : (pages[p] ?? null));
  const smerfy = title('series', 'Smerfy', 'The Smurfs', 2021, 1);
  const one = (...hits: ReturnType<typeof hit>[]) => async () => hits;
  assert.equal(await findPage(one(hit('Smerfy', 1981, '/bajki/smerfy/'), hit('Smerfy', 2021, '/bajki/smerfy-2021/')), get, smerfy), '/bajki/smerfy-2021/');
  assert.equal(await findPage(one(hit('Smerfy', 2019, '/bajki/smerfy/')), get, smerfy), '', 'year off by 2');
  assert.equal(await findPage(one(hit('Smerfy', 2021, '/bajki/zepsuta/'), hit('Smerfy', 2021, '/bajki/smerfy-2021/')), get, smerfy), '/bajki/smerfy-2021/');
  // a non-Latin original folds to '': it must not match a page with no alternateName
  assert.equal(await findPage(one(hit('Inna bajka', 2019, '/bajki/inna-bajka/')), get, title('series', 'Miecz zabójcy demonów', '鬼滅の刃', 2019, 2)), '');
});
