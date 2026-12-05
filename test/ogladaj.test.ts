import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ogladaj } from '../src/ogladaj.ts';
import type { Ctx, Query } from '../src/source.ts';

const fx = (p: string) => readFileSync(new URL(`./fixtures/ogladaj/${p}.html`, import.meta.url), 'utf8');
const html = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });

/** Search `story` → fixture; any other query gets the recorded empty result. */
const SEARCHES: Record<string, string> = {
  tt15239678: 'search-tt15239678', tt6263850: 'search-tt6263850', tt31227572: 'search-tt31227572', 1276722: 'search-1276722', 27205: 'search-27205', 9360: 'search-9360',
};
const PAGES: Record<string, string> = {
  '542-diuna-cz-druga': 'film-542-diuna-czesc-druga', '239-deadpool-wolverine': 'film-239-deadpool-wolverine', '2316-predator-strefa-zagroenia': 'film-2316-predator-strefa-zagrozenia',
  '3301-posuchaj-co-chc-ci-powiedzie': 'film-3301-posluchaj-co-chce-ci-powiedziec', '487-pszczelarz': 'film-487-pszczelarz', '3408-bordo': 'film-3408-bordo',
  '3164-stan-wyjtkowy': 'film-3164-stan-wyjatkowy', '3111-droga-mleczna': 'film-3111-droga-mleczna',
};

/** Recorded ogladaj.cc (2026-12-05): plain responses, no cookies or challenge. */
function site(override: (url: URL) => Response | undefined = () => undefined) {
  const calls: string[] = [];
  const f = async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(decodeURIComponent(url.pathname + url.search));
    const o = override(url);
    if (o) return o;
    assert.equal(url.hostname, 'ogladaj.cc');
    if (url.searchParams.get('do') === 'search') return html(fx(SEARCHES[url.searchParams.get('story')!] ?? 'search-empty'));
    const page = PAGES[url.pathname.match(/\/film\/(.+)\.html$/)?.[1] ?? ''];
    return page ? html(fx(page)) : html('not found', 404);
  };
  return { calls, fetch: f as typeof fetch };
}

function ctx() {
  const logs: Record<string, unknown>[] = [];
  const c: Ctx = { signal: new AbortController().signal, log: (e) => logs.push(e), cached: (_k, _t, fn) => fn(), time: (_s, fn) => fn(), usable: () => true };
  return { logs, c };
}

const movie = (title: string, original: string, year: number, imdb: string, tmdb: number): Query => ({ title: { type: 'movie', title, original, year, imdb, tmdb } });
const brief = (links: { embedUrl: string; hosting: string; version: string; quality: string }[]) => links.map((l) => `${l.embedUrl} ${l.hosting} ${l.version} ${l.quality}`.trim());

test('movie: IMDb id search, page names the same id; csst.online tabs become secvideo1.online, EN tab dropped', async () => {
  const s = site();
  const links = await ogladaj(s.fetch).links(movie('Diuna: Część druga', 'Dune: Part Two', 2024, 'tt15239678', 693134), ctx().c);
  assert.deepEqual(brief(links), [
    'https://secvideo1.online/embed/875167/ secvideo1.online Lektor PL',
    'https://secvideo1.online/embed/875168/ secvideo1.online Dubbing PL',
  ]);
  assert.ok(links.every((l) => l.service === 'ogladaj'));
  assert.deepEqual(s.calls, ['/index.php?do=search&subaction=search&story=tt15239678', '/film/542-diuna-cz-druga.html'], 'the lookup page is not read again');
});

test('movie: own `Vito` player kept with its hosting, fsst.online rewritten to secvideo1.online', async () => {
  const links = await ogladaj(site().fetch).links(movie('Deadpool & Wolverine', 'Deadpool & Wolverine', 2024, 'tt6263850', 533535), ctx().c);
  assert.deepEqual(brief(links), [
    'https://player.xn--ogldaj-y0a.com/video/364 player.xn--ogldaj-y0a.com Lektor PL',
    'https://secvideo1.online/embed/870609/ secvideo1.online Lektor PL',
    'https://secvideo1.online/embed/951299/ secvideo1.online Dubbing PL',
  ]);
});

test('movie: `Lektor AI cam` page is Lektor PL AI with quality cam', async () => {
  const links = await ogladaj(site().fetch).links(movie('Predator: Strefa zagrożenia', 'Predator: Badlands', 2025, 'tt31227572', 1242898), ctx().c);
  assert.deepEqual(brief(links), ['https://secvideo1.online/embed/952554/ secvideo1.online Lektor PL AI cam']);
});

test('movie: page naming the TMDB id instead of an IMDb id, found by the TMDB id search', async () => {
  const s = site();
  const links = await ogladaj(s.fetch).links(movie('Posłuchaj, co chcę ci powiedzieć', 'Posłuchaj, co chcę ci powiedzieć', 2024, 'tt0000001', 1276722), ctx().c);
  assert.equal(links.length, 1);
  assert.deepEqual(s.calls.slice(0, 2), ['/index.php?do=search&subaction=search&story=tt0000001', '/index.php?do=search&subaction=search&story=1276722']);
});

test('not on the site: TMDB id search hits another film through a substring (Pszczelarz), its page id differs; logged', async () => {
  const s = site();
  const { c, logs } = ctx();
  assert.deepEqual(await ogladaj(s.fetch).links(movie('Incepcja', 'Inception', 2010, 'tt1375666', 27205), c), []);
  assert.ok(s.calls.includes('/film/487-pszczelarz.html'), 'candidate page read and rejected');
  assert.deepEqual(logs, [{ msg: 'ogladaj: no match', title: 'Incepcja', imdb: 'tt1375666', tmdb: 27205 }]);
});

test('same title, other year: Anakonda (1997) is not the Anakonda (2025) on the site, no title search; the TMDB id search reads at most 3 of 6 hits', async () => {
  const s = site();
  assert.deepEqual(await ogladaj(s.fetch).links(movie('Anakonda', 'Anaconda', 1997, 'tt0118615', 9360), ctx().c), []);
  assert.deepEqual(s.calls.filter((p) => p.startsWith('/film/')), ['/film/3408-bordo.html', '/film/3164-stan-wyjtkowy.html', '/film/3111-droga-mleczna.html']);
});

test('series: not on the site (its series menu links to seriale.vip), no request', async () => {
  const s = site();
  const q: Query = { title: { type: 'series', title: 'Wiedźmin', original: 'The Witcher', year: 2019, imdb: 'tt5180504', tmdb: 71912 }, season: 1, episode: 1 };
  assert.deepEqual(await ogladaj(s.fetch).links(q, ctx().c), []);
  assert.deepEqual(s.calls, []);
});

test('cached lookup: the page is read for the links; HTTP errors throw', async () => {
  const s = site();
  const pages = new Map<string, unknown>([['page:tt15239678', 'https://ogladaj.cc/film/542-diuna-cz-druga.html']]);
  const c: Ctx = { ...ctx().c, cached: async (k, _t, fn) => (pages.has(k) ? pages.get(k) : fn()) as never };
  assert.equal((await ogladaj(s.fetch).links(movie('Diuna: Część druga', 'Dune: Part Two', 2024, 'tt15239678', 693134), c)).length, 2);
  assert.deepEqual(s.calls, ['/film/542-diuna-cz-druga.html']);
  const down = site(() => html('error', 503));
  await assert.rejects(ogladaj(down.fetch).links(movie('X', 'X', 2024, 'tt1', 1), ctx().c), /ogladaj \/index\.php: HTTP 503/);
});
