import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cda, cdaStream, matches } from '../src/cda.ts';
import { directFor } from '../src/direct.ts';
import type { Ctx } from '../src/source.ts';
import type { Title } from '../src/tmdb.ts';

const fx = (p: string) => readFileSync(new URL(`./fixtures/cda/${p}`, import.meta.url), 'utf8');
const SEARCH: Record<string, string> = {
  'Sami swoi 1967': fx('search-sami-swoi-1967.json'),
  'Seksmisja 1984': fx('search-seksmisja-1984.json'),
  'Kiler 1997': fx('search-kiler-1997.json'),
  'Ranczo Leny S01E02': fx('search-ranczo-leny-s01e02.json'),
};
const EMPTY = '{"data":[],"paginator":{"total_count":0}}';

/** Recorded api.cda.pl: 401 without the `Accept` header, like the live API; stream hosts answer 206. */
function site(search: Record<string, string> = SEARCH) {
  const calls: string[] = [];
  const f = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.cda.pl') return (calls.push(`stream ${url.hostname}`), new Response('#', { status: 206 }));
    if (new Headers(init.headers).get('accept') !== 'application/vnd.cda.public+json') return new Response('{"error":"unauthorized"}', { status: 401 });
    if (url.pathname === '/video/search') {
      const q = url.searchParams.get('query')!;
      calls.push(`search ${q}`);
      return new Response(search[q] ?? EMPTY);
    }
    const id = url.pathname.split('/').pop();
    calls.push(`video ${id}`);
    const file = ['14672518e7-200', '212658219a-200', '247605896-200'].find((n) => n.startsWith(`${id}-`));
    return file ? new Response(fx(`video-${file}.json`)) : new Response(fx('video-999999999zz-404.json'), { status: 404 });
  };
  return { calls, fetch: f as typeof fetch };
}

function ctx(usable = true) {
  const logs: Record<string, unknown>[] = [];
  const c: Ctx = { signal: new AbortController().signal, log: (e) => logs.push(e), cached: (_k, _t, fn) => fn(), time: (_s, fn) => fn(), usable: () => usable };
  return { logs, c };
}

const title = (type: Title['type'], title: string, original: string, year: number): Title => ({ type, title, original, year, imdb: 'tt1', tmdb: 1 });
const link = (id: string, quality: string, version = 'PL') => ({ embedUrl: `https://www.cda.pl/video/${id}`, hosting: 'cda.pl', version, quality, service: 'cda' });

test('movie: one search by title and year, the top 3 matching free uploads by quality', async () => {
  const s = site();
  const { c } = ctx();
  const links = await cda(s.fetch).links({ title: title('movie', 'Sami swoi', 'Sami swoi', 1967) }, c);
  // left out: "Sami. Swoi. 1967" (480p, 4th), "…-film fabularny-(wersja oryginalna…)" (extra words), "Ojce idą #SHORTS", premium films
  assert.deepEqual(links, [link('14672518e7', '1080p'), link('22486835bb', '720p'), link('3176827429', '720p')]);
  assert.deepEqual(s.calls, ['search Sami swoi 1967']);
});

test('trailers, parodies, other titles and other years are rejected; no match is logged', async () => {
  const { c, logs } = ctx();
  // Seksmisja: only "Seksmisja 2020 (parodia)" (4 min) and a premium-free film with another title
  assert.deepEqual(await cda(site().fetch).links({ title: title('movie', 'Seksmisja', 'Seksmisja', 1984) }, c), []);
  // Kiler (1997) is not on cda as a free upload: "Killer per caso", "Serial Killer Wives - S01E04", …
  assert.deepEqual(await cda(site().fetch).links({ title: title('movie', 'Kiler', 'Kiler', 1997) }, c), []);
  assert.equal(logs.length, 2);
  assert.equal(logs[1].msg, 'cda: no match');
});

test('PL title and original title are searched in parallel; the version comes from the upload title', async () => {
  const hit = (id: string, t: string) => ({ id, title: t, duration: 6000, quality: '720p', premium: false, premium_free: false });
  const found = JSON.stringify({ data: [hit('a1', 'Miś Brigsby (2017) Lektor PL'), hit('a2', 'Brigsby Bear 2017 dub.pl'), hit('a3', 'Brigsby Bear (2017) napisy')] });
  const s = site({ 'Brigsby Bear 2017': found });
  const { c } = ctx();
  const links = await cda(s.fetch).links({ title: title('movie', 'Miś Brigsby', 'Brigsby Bear', 2017) }, c);
  assert.deepEqual(links.map((l) => l.version), ['Lektor PL', 'Dubbing PL', 'Napisy PL']);
  assert.deepEqual(s.calls, ['search Miś Brigsby 2017', 'search Brigsby Bear 2017']);
});

test('episode: searched as SxxEyy, the series name must come before the marker', async () => {
  const s = site();
  const { c } = ctx();
  const links = await cda(s.fetch).links({ title: title('series', 'Ranczo Leny', 'Lenas Ranch', 2006), season: 1, episode: 2 }, c);
  assert.deepEqual(links, [link('246184172d', '1080p')]);
  assert.deepEqual(s.calls, ['search Ranczo Leny S01E02', 'search Lenas Ranch S01E02']);
});

test('matches: titles as users write them', () => {
  const kiler = title('movie', 'Kiler', 'Kiler', 1997);
  assert.equal(matches('Kiler (1997) Lektor PL', kiler), true);
  assert.equal(matches('Kiler-ów 2-óch/Kiler 2 (1999)', kiler), false, 'sequel, other year');
  assert.equal(matches('Kiler (2005)', kiler), false, 'other year');
  assert.equal(matches('Kiler Wymiatacz (lektor PL)', kiler), false, 'other title');
  assert.equal(matches('Kiler - zwiastun', kiler), false);
  assert.equal(matches('Brigsby. Bear. Miś. Brigsby. 2017. Lektor.pl', title('movie', 'Miś Brigsby', 'Brigsby Bear', 2017)), true);
  assert.equal(matches('Ostatnie takie ranczo / Miastowy - Horse Sense (1999) Lektor', title('movie', 'Ostatnie takie ranczo', 'Horse Sense', 1999)), true);
  assert.equal(matches('Rejs (1970) [1080p] [BDRip]', title('movie', 'Rejs', 'Rejs', 1970)), true);
  assert.equal(matches('Blade Runner 2049 (2017) Lektor PL', title('movie', 'Blade Runner 2049', 'Blade Runner 2049', 2017)), true, "the title's own number is no year");
  const lena = title('series', 'Ranczo Leny', 'Lenas Ranch', 2006);
  assert.equal(matches('Ranczo leny (S1E2) - Nie oddam mistrala', lena, 1, 2), true);
  assert.equal(matches('Ranczo leny (S1E2) - Nie oddam mistrala', lena, 1, 12), false);
  assert.equal(matches('Ranczo leny (S1E2) - Nie oddam mistrala', title('series', 'Ranczo', 'Ranczo', 2006), 1, 2), false, 'another series');
  assert.equal(matches('Ranczo Leny odcinek 2', lena, 1, 2), false, 'no SxxEyy');
});

test('no search when this server cannot play cda.pl', async () => {
  const s = site();
  assert.deepEqual(await cda(s.fetch).links({ title: title('movie', 'Sami swoi', 'Sami swoi', 1967) }, ctx(false).c), []);
  assert.deepEqual(s.calls, []);
});

test('extractor: the HLS master with every free quality; premium-free too; premium only and deleted videos fail', async () => {
  const { fetch: f, calls } = site();
  const resolve = directFor({ hosting: 'cda.pl' })!;
  assert.equal(await resolve(f, 'https://www.cda.pl/video/14672518e7'), 'https://vcze406.cda.pl/REDACTED/0/16na/bbb53af968d/33/14672518raw/14672518.m3u8');
  assert.deepEqual(calls, ['video 14672518e7', 'stream vcze406.cda.pl'], 'probed');
  assert.match(await cdaStream(f, 'https://www.cda.pl/video/247605896'), /\/2476058raw\/2476058\.m3u8$/);
  await assert.rejects(cdaStream(f, 'https://www.cda.pl/video/212658219a'), /premium only/);
  await assert.rejects(cdaStream(f, 'https://www.cda.pl/video/999999999zz'), /not found/);
});
