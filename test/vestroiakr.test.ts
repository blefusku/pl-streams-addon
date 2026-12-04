import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { vestroiakr } from '../src/vestroiakr.ts';
import type { Ctx, Link, Query } from '../src/source.ts';
import type { Title } from '../src/tmdb.ts';

const fx = (p: string) => readFileSync(new URL(`./fixtures/vestroiakr/${p}`, import.meta.url), 'utf8');
const SEARCH: Record<string, string> = {
  'Miasteczko Halloween': 'search-miasteczko-halloween.json', 'Danny Phantom': 'search-danny-phantom.json',
  'Laboratorium Dextera': 'search-laboratorium-dextera.json', Atomówki: 'search-atomowki.json',
  'Transformers Rescue Bots': 'search-transformers-rescue-bots.json', 'Miś Yogi': 'search-mis-yogi.json',
};
const POSTS: Record<string, string> = {
  '175580736475947061': 'post-miasteczko-halloween.json', '8175692140660266748': 'post-danny-phantom.json',
  '2169601674639709530': 'post-laboratorium-dextera.json', '3616833780688572435': 'post-atomowki-1998.json',
  '1051682689919571592': 'post-transformers-rescue-bots.json', '6636248685669160934': 'post-mis-yogi.json',
};

/** Recorded Blogger feeds of vestroiakr.blogspot.com: summary search by `q`, full post by id; any other post is 404. */
function site() {
  const calls: string[] = [];
  const f = async (input: string | URL | Request) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, 'vestroiakr.blogspot.com');
    assert.equal(url.searchParams.get('alt'), 'json');
    if (url.pathname === '/feeds/posts/summary') {
      const q = url.searchParams.get('q')!;
      calls.push(`search ${q}`);
      return new Response(SEARCH[q] ? fx(SEARCH[q]) : '{"feed":{}}');
    }
    const id = url.pathname.match(/^\/feeds\/posts\/default\/(\d+)$/)![1];
    calls.push(`post ${id}`);
    return POSTS[id] ? new Response(fx(POSTS[id])) : new Response('Post not found', { status: 404 });
  };
  return { calls, fetch: f as typeof fetch };
}

function ctx() {
  const logs: Record<string, unknown>[] = [];
  const c: Ctx = { signal: new AbortController().signal, log: (e) => logs.push(e), cached: (_k, _t, fn) => fn(), time: (_s, fn) => fn(), usable: () => true };
  return { logs, c };
}

const title = (type: Title['type'], title: string, original: string, year: number): Title => ({ type, title, original, year, imdb: 'tt1', tmdb: 1 });
const link = (embedUrl: string): Link => ({ embedUrl, hosting: new URL(embedUrl).hostname, version: 'Dubbing PL', quality: '720p', service: 'vestroiakr' });
const run = async (q: Query) => {
  const s = site();
  const { logs, c } = ctx();
  return { links: await vestroiakr(s.fetch).links(q, c), calls: s.calls, logs };
};

test('movie: feed search by PL title, post title `Name (year)` matches name and year, the post link is the stream', async () => {
  const r = await run({ title: title('movie', 'Miasteczko Halloween', 'The Nightmare Before Christmas', 1993) });
  assert.deepEqual(r.links, [link('https://filemoon.to/d/g8yrxywxv1ah/Miasteczko_Halloween__1993_.mp4')]);
  assert.deepEqual(r.calls, ['search Miasteczko Halloween', 'post 175580736475947061']);
});

test('series: episode e of season s is ODCINEK (first number of the SEZON block + e − 1); numbering runs on across seasons', async () => {
  const danny = title('series', 'Danny Phantom', 'Danny Phantom', 2004);
  assert.deepEqual((await run({ title: danny, season: 1, episode: 1 })).links, [link('https://filemoon.to/d/3ew373y8ckaj/Danny_Phantom_S01E01_-_Tajemnica_mi_sa.avi')]);
  assert.deepEqual((await run({ title: danny, season: 3, episode: 1 })).links, [link('https://filemoon.to/d/h13qssv0h655/Danny_Phantom_S03E41_-_Oko_za_oko.avi')]);
  const none = await run({ title: danny, season: 9, episode: 1 });
  assert.deepEqual(none.links, []);
  assert.deepEqual(none.logs, [{ msg: 'vestroiakr: no episode', post: '8175692140660266748', season: 9, episode: 1 }]);
});

test('series: a `Brak Linku` row has no links and still counts; `ODCINEK POMINIĘTY` is skipped; a later block with the same SEZON number is ignored', async () => {
  const bots = title('series', 'Transformers Rescue Bots', 'Transformers: Rescue Bots', 2012);
  // SEZON 3 starts at ODCINEK 53, which says `Brak Linku`
  const none = await run({ title: bots, season: 3, episode: 1 });
  assert.deepEqual(none.links, []);
  assert.deepEqual(none.logs, [{ msg: 'vestroiakr: no episode', post: '1051682689919571592', season: 3, episode: 1 }]);
  assert.match((await run({ title: bots, season: 3, episode: 3 })).links[0].embedUrl, /Transformers_Rescue_Bots_055_/);
  // ODCINEK 76 is followed by two `ODCINEK POMINIĘTY` rows and 77 by `Brak Linku`: episode 26 is still ODCINEK 78
  assert.match((await run({ title: bots, season: 3, episode: 26 })).links[0].embedUrl, /Transformers_Rescue_Bots_078_/);
  // the post has SEZON 1-4, then a second `SEZON 1` with S05 files: the first block wins
  const yogi = await run({ title: title('series', 'Miś Yogi', 'The Yogi Bear Show', 1958), season: 1, episode: 1 });
  assert.deepEqual(yogi.links, [link('https://filemoon.to/d/bz3m9afluenu/Mis_Yogi_S01E01.mkv')]);
});

test('series: segments 1A/1B/1C are one episode; quality is always 720p (owner: HD), not the file name\'s 576p', async () => {
  const r = await run({ title: title('series', 'Laboratorium Dextera', "Dexter's Laboratory", 1996), season: 1, episode: 1 });
  assert.deepEqual(r.links.map((l) => [l.embedUrl.match(/\/d\/(\w+)/)![1], l.quality]), [['wmfzsmhqos9r', '720p'], ['u8sjpzsbiunq', '720p'], ['80juyiluys6a', '720p']]);
});

test('two posts with one name (Atomówki 1998, 2016): the year picks the post; every hosting link of the row', async () => {
  const r = await run({ title: title('series', 'Atomówki', 'The Powerpuff Girls', 1998), season: 1, episode: 1 });
  assert.deepEqual(r.links, [
    link('https://filemoon.sx/d/rlwt7xixnepz/Atom_wki_-_01._Wygl_d_zewn_trzny__Dziewcz_cy_gang.avi'),
    link('https://veev.to/e/2GgkmyxgenrbnTnXv9J8dFyUrvTpYWFmv6ewAC1'),
  ]);
  assert.deepEqual(r.calls, ['search Atomówki', 'post 3616833780688572435']);
});

test('no match: PL title, then the original; a wrong year or a post of the other kind is no match, logged', async () => {
  const wrongYear = await run({ title: title('movie', 'Miasteczko Halloween', 'Danny Phantom', 1980) });
  assert.deepEqual(wrongYear.links, []);
  assert.deepEqual(wrongYear.calls, ['search Miasteczko Halloween', 'search Danny Phantom']);
  assert.equal(wrongYear.logs[0].msg, 'vestroiakr: no match');
  // Danny Phantom is a series post: a movie request does not take it
  const kind = await run({ title: title('movie', 'Danny Phantom', 'Danny Phantom', 2004) });
  assert.deepEqual(kind.links, []);
  assert.deepEqual(kind.calls, ['search Danny Phantom', 'post 8175692140660266748']);
});
