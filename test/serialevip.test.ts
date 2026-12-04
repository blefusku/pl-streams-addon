import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findPage, pageQuality, serialevip } from '../src/serialevip.ts';
import { directFor } from '../src/direct.ts';
import type { Ctx, Query } from '../src/source.ts';

const fx = (p: string) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), 'utf8');
const html = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });

/** PL titles searched with `titleonly=3` (`full_search=1`), original titles with the plain full-text search. */
const TITLEONLY: Record<string, string> = {
  Diuna: 'search-diuna-titleonly', 'Patrz jak kręcą': 'search-patrz-jak-kreca-titleonly', 'Wiedźmin': 'search-wiedzmin-titleonly',
  'Opowieść podręcznej': 'search-opowiesc-podrecznej-titleonly', 'Pewnego razu… w Hollywood': 'search-pewnego-razu-titleonly',
  Incepcja: 'search-incepcja-titleonly', 'See How They Run': 'search-see-how-they-run-titleonly',
};
const PLAIN: Record<string, string> = { 'The Witcher': 'search-the-witcher', Inception: 'search-inception' };
const PAGES: Record<string, string> = { '/films/57966-see-how-they-run-2022-online.html': 'title-patrz-jak-kreca-2022', '/films/1448-diuna-2021.html': 'title-diuna-2021' };
const PLAYLISTS: Record<string, string> = {
  1448: 'playlist-1448-diuna', 57966: 'playlist-57966-patrz-jak-kreca', 1804: 'playlist-1804-pewnego-razu-w-hollywood',
  30078: 'playlist-30078-wiedzmin', 31633: 'playlist-31633-handmaids-tale', 31643: 'playlist-31643-scream-7-lektor-ai',
  1189: 'playlist-1189-kapitan-ameryka-2xdubbing',
};

/** Recorded seriale.vip (2026-12-04): plain responses, no cookies or challenge. */
function site(override: (url: URL) => Response | undefined = () => undefined) {
  const calls: string[] = [];
  const f = async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(decodeURIComponent(url.pathname + url.search));
    const o = override(url);
    if (o) return o;
    assert.equal(url.hostname, 'seriale.vip');
    const p = url.searchParams;
    if (p.get('do') === 'search') {
      const titleonly = p.get('titleonly') === '3' && p.get('full_search') === '1';
      const name = (titleonly ? TITLEONLY : PLAIN)[p.get('story')!] ?? 'search-inception';
      return html(fx(`serialevip/${name}.html`));
    }
    if (url.pathname === '/engine/ajax/controller.php' && p.get('mod') === 'playlists' && p.get('xfield') === 'pl') {
      const name = PLAYLISTS[p.get('news_id')!];
      return name ? new Response(fx(`serialevip/${name}.json`), { headers: { 'content-type': 'application/json' } }) : html('{"success":false}');
    }
    return PAGES[url.pathname] ? html(fx(`serialevip/${PAGES[url.pathname]}.html`)) : html('not found', 404);
  };
  return { calls, fetch: f as typeof fetch };
}

function ctx() {
  const logs: Record<string, unknown>[] = [];
  const c: Ctx = { signal: new AbortController().signal, log: (e) => logs.push(e), cached: (_k, _t, fn) => fn(), time: (_s, fn) => fn(), usable: () => true };
  return { logs, c };
}

const movie = (title: string, original: string, year: number, imdb: string, tmdb: number): Query => ({ title: { type: 'movie', title, original, year, imdb, tmdb } });
const series = (title: string, original: string, year: number, tmdb: number, season: number, episode: number): Query => ({
  title: { type: 'series', title, original, year, imdb: 'tt1', tmdb },
  season,
  episode,
});
const brief = (links: { embedUrl: string; version: string; quality: string }[]) => links.map((l) => `${l.embedUrl} ${l.version}`);

test('movie: PL title-only search, card picked by the TMDB id in the poster, fsst and vidara.so links', async () => {
  const s = site();
  const { c } = ctx();
  const links = await serialevip(s.fetch).links(movie('Diuna', 'Dune', 2021, 'tt1160419', 438631), c);
  assert.deepEqual(brief(links), ['https://fsst.online/embed/1010570/ Lektor PL', 'https://vidara.so/e/forn5aRxeAfz Lektor PL']);
  assert.deepEqual(links.map((l) => [l.hosting, l.service, l.quality]), [['fsst.online', 'serialevip', ''], ['vidara.so', 'serialevip', '']]);
  assert.deepEqual(s.calls, [
    '/index.php?do=search&subaction=search&full_search=1&titleonly=3&story=Diuna',
    '/engine/ajax/controller.php?mod=playlists&news_id=1448&xfield=pl',
    '/films/1448-diuna-2021.html',
  ]);
});

test('movie: card without a TMDB id in the poster matched by original title and year from its page', async () => {
  const s = site();
  const { c } = ctx();
  const links = await serialevip(s.fetch).links(movie('Patrz jak kręcą', 'See How They Run', 2022, 'tt13640696', 766475), c);
  assert.deepEqual(brief(links), ['https://fsst.online/embed/1084779/ Lektor PL']);
  assert.ok(s.calls.includes('/films/57966-see-how-they-run-2022-online.html'), 'title page read');
});

test('movie: a posterless card is not taken when its page names another original title, or its slug another year', async () => {
  const s = site();
  const { c, logs } = ctx();
  assert.deepEqual(await serialevip(s.fetch).links(movie('Patrz jak kręcą', 'Watch Them Shoot', 2022, 'tt1', 1), c), []);
  assert.ok(s.calls.includes('/films/57966-see-how-they-run-2022-online.html'), 'title page read');
  const s2 = site();
  assert.deepEqual(await serialevip(s2.fetch).links(movie('Patrz jak kręcą', 'See How They Run', 1999, 'tt1', 1), c), []);
  assert.ok(!s2.calls.some((p) => p.startsWith('/films/')), 'slug year 2022 too far from 1999: no page read');
  assert.deepEqual(logs.map((l) => l.msg), ['serialevip: no match', 'serialevip: no match']);
});

test('movie: `LEKTOR [Źródło 2]` is Lektor PL; TMDB title with `…` searched as is', async () => {
  const { c } = ctx();
  const links = await serialevip(site().fetch).links(movie('Pewnego razu… w Hollywood', 'Once Upon a Time... in Hollywood', 2019, 'tt7131622', 466272), c);
  assert.deepEqual(brief(links), [
    'https://fsst.online/embed/1011704/ Lektor PL',
    'https://vidara.so/e/2MCyiTNyAwHT Lektor PL',
    'https://vidara.so/e/djdk7ne1CG8i Lektor PL',
  ]);
});

test('versions: LEKTOR-AI, Napisy, Dubbing mapped like the other sources', async () => {
  const card = (id: number, tmdb: number) =>
    html(`<div id="dle-content"><a class="poster grid-item d-flex fd-column has-overlay" href="https://seriale.vip/films/${id}-x-2026.html">
      <div class="poster__img"><img src="/uploads/posts/2026-01/${tmdb}_poster_1.jpg"></div><h3 class="poster__title"> X </h3></a></div>`);
  const versions = async (id: number) => {
    const s = site((u) => (u.searchParams.get('do') === 'search' ? card(id, 7) : undefined));
    return (await serialevip(s.fetch).links(movie('X', 'X', 2026, 'tt1', 7), ctx().c)).map((l) => `${l.hosting} ${l.version}`);
  };
  assert.deepEqual(await versions(31643), ['fsst.online Lektor PL AI', 'fsst.online Napisy PL', 'veev.to Lektor PL AI']);
  assert.deepEqual(await versions(1189), ['fsst.online Lektor PL', 'fsst.online Dubbing PL', 'fsst.online Dubbing PL', 'vidara.so Lektor PL']);
});

test('title not on the site: PL title-only search, then the original title; empty list, logged', async () => {
  const s = site();
  const { c, logs } = ctx();
  assert.deepEqual(await serialevip(s.fetch).links(movie('Incepcja', 'Inception', 2010, 'tt1375666', 27205), c), []);
  assert.deepEqual(s.calls, [
    '/index.php?do=search&subaction=search&full_search=1&titleonly=3&story=Incepcja',
    '/index.php?do=search&subaction=search&story=Inception',
  ]);
  assert.deepEqual(logs, [{ msg: 'serialevip: no match', title: 'Incepcja', original: 'Inception', year: 2010 }]);
});

test('episode: KVS series (source › version › season › episode)', async () => {
  const { c } = ctx();
  const links = await serialevip(site().fetch).links(series('Opowieść podręcznej', "The Handmaid's Tale", 2017, 69478, 1, 1), c);
  assert.deepEqual(brief(links), ['https://secvideo1.online/embed/1099721/ Lektor PL']);
});

test('episode: mixed tree depth (season › episode next to source › version › season › episode)', async () => {
  const { c } = ctx();
  const links = await serialevip(site().fetch).links(series('Wiedźmin', 'The Witcher', 2019, 71912, 2, 3), c);
  assert.deepEqual(brief(links), ['https://strmup.to/TJqVfs6Xx5Yjn PL', 'https://veev.to/e/r07wuqqajmhh Lektor PL']);
});

test('episode: the series card is matched by TMDB tv id, a same-name film card is not', async () => {
  const s = site((u) => (u.searchParams.get('titleonly') ? html(fx('serialevip/search-incepcja-titleonly.html')) : undefined));
  const { c } = ctx();
  const links = await serialevip(s.fetch).links(series('Wiedźmin', 'The Witcher', 2019, 71912, 1, 1), c);
  assert.equal(links.length, 2, 'found through the original-title search');
  assert.ok(s.calls.includes('/index.php?do=search&subaction=search&story=The Witcher'));
});

test('episode missing in the playlist: empty list, logged', async () => {
  const { c, logs } = ctx();
  assert.deepEqual(await serialevip(site().fetch).links(series('Wiedźmin', 'The Witcher', 2019, 71912, 9, 1), c), []);
  assert.deepEqual(logs.filter((l) => l.msg !== 'serialevip: title page failed'), [{ msg: 'serialevip: no such episode', news_id: 30078, season: 9, episode: 1 }]); // no recorded Wiedźmin page
});

// ---- KVS extractor (fsst.online, secvideo1.online) ----

/** Recorded KVS: fsst.online answers 301 to incvideo1.online; secvideo1.online serves the embed itself. */
const kvs = async (input: string | URL | Request) => {
  const url = new URL(String(input));
  if (url.href === 'https://fsst.online/embed/1010570/') return Response.redirect('https://incvideo1.online/embed/1010570/', 301);
  if (url.href === 'https://fsst.online/embed/1084779/') return Response.redirect('https://incvideo1.online/embed/1084779/', 301);
  if (url.href === 'https://incvideo1.online/embed/1010570/') return html(fx('direct/kvs-embed-fsst-1010570.html'));
  if (url.href === 'https://incvideo1.online/embed/1084779/') return html(fx('direct/kvs-embed-fsst-1084779-nolabel.html'));
  if (url.href === 'https://secvideo1.online/embed/1099721/') return html(fx('direct/kvs-embed-secvideo1-1099721.html'));
  if (url.pathname.includes('/get_file/')) return new Response('x', { status: 206 });
  return html('<html>Video not found</html>', 404);
};
/** `fetch` that follows redirects like the real one (Response.redirect only builds the 301). */
const follow = (async (input: string | URL | Request, init?: RequestInit) => {
  let res = await kvs(input);
  if (res.status === 301) res = await kvs(res.headers.get('location')!);
  return res;
}) as typeof fetch;

test('KVS: highest labelled quality from the Playerjs file list', async () => {
  const extract = directFor({ hosting: 'fsst.online' })!;
  assert.deepEqual(await extract(follow, 'https://fsst.online/embed/1010570/'), {
    url: 'https://www.incvideo1.online/get_file/18/bdeb7ac87b961be5dd2289d33a0d22cb926894fe58/1010000/1010570/1010570_720p.mp4/',
    quality: '720p',
  });
  assert.deepEqual(await directFor({ hosting: 'secvideo1.online' })!(follow, 'https://secvideo1.online/embed/1099721/'), {
    url: 'https://www.secvideo1.online/get_file/11/3638ac7b1eaaa7ebb89bee9b86487f2aa9f31a7650/1099000/1099721/1099721.mp4/',
    quality: '1080p',
  });
});

test('KVS: one unlabelled URL takes its quality from the file name', async () => {
  const r = await directFor({ hosting: 'fsst.online' })!(follow, 'https://fsst.online/embed/1084779/');
  assert.deepEqual(r, { url: 'https://www.incvideo1.online/get_file/18/03deccb41d3d489353a32effec74f6aa76950c24de/1084000/1084779/1084779_360p.mp4/', quality: '360p' });
});

test('KVS: deleted video (404 embed) is an error', async () => {
  await assert.rejects(directFor({ hosting: 'fsst.online' })!(follow, 'https://fsst.online/embed/1/'), /fsst\.online 404/);
});

test('KVS: an empty `[]` label falls back to the file name', async () => {
  const embed = html('<script>new Playerjs({id:"p", file:"[]https://www.incvideo1.online/get_file/1/ab/1000/1/1_480p.mp4/"});</script>');
  const f = (async (input: string | URL | Request) => (String(input).includes('/get_file/') ? new Response('x', { status: 206 }) : embed)) as typeof fetch;
  assert.deepEqual(await directFor({ hosting: 'fsst.online' })!(f, 'https://fsst.online/embed/1/'), {
    url: 'https://www.incvideo1.online/get_file/1/ab/1000/1/1_480p.mp4/',
    quality: '480p',
  });
});

test('version label CAM or TS: quality `cam`, so the app drops the link', async () => {
  const tree = html(
    JSON.stringify({ success: true, response: '<li data-id="0_0">Stream-VIP</li><li data-file="https://fsst.online/embed/1/" data-id="0_0">CAM</li><li data-file="https://fsst.online/embed/2/" data-id="0_0">ts</li><li data-file="https://fsst.online/embed/3/" data-id="0_0">LEKTOR</li>' }),
  );
  const s = site((u) => (u.searchParams.get('mod') === 'playlists' ? tree : undefined));
  const links = await serialevip(s.fetch).links(movie('Diuna', 'Dune', 2021, 'tt1160419', 438631), ctx().c);
  assert.deepEqual(links.map((l) => `${l.embedUrl} ${l.version} ${l.quality}`), [
    'https://fsst.online/embed/1/ PL cam',
    'https://fsst.online/embed/2/ PL cam',
    'https://fsst.online/embed/3/ Lektor PL ',
  ]);
});

test('title page quality: CAM/Kino or TS makes every link `cam`, a resolution is the link quality, `HD` or no page leaves it unset', async () => {
  const diuna = fx('serialevip/title-diuna-2021.html');
  const quality = async (page: Response | undefined) => {
    const s = site((u) => (u.pathname === '/films/1448-diuna-2021.html' ? page : undefined));
    return (await serialevip(s.fetch).links(movie('Diuna', 'Dune', 2021, 'tt1160419', 438631), ctx().c)).map((l) => l.quality);
  };
  assert.deepEqual(await quality(html(fx('serialevip/title-the-odyssey-2026.html'))), ['cam', 'cam']);
  assert.deepEqual(await quality(html(diuna.replace('<div>HD</div>', '<div>1080p</div>'))), ['1080p', '1080p']);
  assert.deepEqual(await quality(undefined), ['', ''], 'recorded Diuna page: HD');
  assert.deepEqual(await quality(html('not found', 404)), ['', ''], 'a failed title page does not cost the links');
});

test('pageQuality: CAM, TS, Kino as words are `cam`; 4K/UHD 2160p; a resolution as is; vague or missing is empty', () => {
  const page = (label: string) => fx('serialevip/title-diuna-2021.html').replace('<div>HD</div>', `<div>${label}</div>`);
  const cases: Record<string, string> = {
    'CAM/Kino': 'cam', TS: 'cam', HDTS: 'cam', HDCAM: 'cam', Telesync: 'cam', 'kino': 'cam', 'Wersja kinowa': '', Shorts: '', HD: '', '4K': '2160p', UHD: '2160p', '720p': '720p', '1080P': '1080p',
  };
  for (const [label, want] of Object.entries(cases)) assert.equal(pageQuality(page(label)), want, label);
  assert.equal(pageQuality(fx('serialevip/title-the-odyssey-2026.html')), 'cam');
  assert.equal(pageQuality('<html>no quality block</html>'), '');
});

test('a posterless card with no year in its slug still gets its title page checked', async () => {
  const noYear = fx('serialevip/search-patrz-jak-kreca-titleonly.html').replaceAll('see-how-they-run-2022-online.html', 'see-how-they-run.html');
  const s = site((u) =>
    u.searchParams.get('do') === 'search' ? html(noYear) : u.pathname === '/films/57966-see-how-they-run.html' ? html(fx('serialevip/title-patrz-jak-kreca-2022.html')) : undefined,
  );
  const links = await serialevip(s.fetch).links(movie('Patrz jak kręcą', 'See How They Run', 2022, 'tt13640696', 766475), ctx().c);
  assert.deepEqual(brief(links), ['https://fsst.online/embed/1084779/ Lektor PL']);
});

test('posterless candidates: title pages read in parallel, the first match in card order wins', async () => {
  const card = (id: number) => `<a class="poster grid-item" href="https://seriale.vip/films/${id}-x-2022.html"><img src="https://image.tmdb.org/t/p/w500/a.jpg"></a>`;
  const page = fx('serialevip/title-patrz-jak-kreca-2022.html');
  let open = 0;
  let peak = 0;
  const s = site((u) => {
    if (u.searchParams.get('do') === 'search') return html(card(1) + card(2) + card(3));
    if (u.searchParams.get('mod') === 'playlists') return html(JSON.stringify({ response: `<li data-file="https://fsst.online/embed/${u.searchParams.get('news_id')}/" data-id="0_0">LEKTOR</li>` }));
    return undefined;
  });
  const slow = (async (input: string | URL | Request) => {
    const path = new URL(String(input)).pathname;
    if (!path.startsWith('/films/')) return s.fetch(input);
    peak = Math.max(peak, ++open);
    await new Promise((r) => setTimeout(r, path.startsWith('/films/1-') ? 30 : 5));
    open--;
    return html(path.startsWith('/films/1-') ? page.replace('See How They Run', 'Other') : page);
  }) as typeof fetch;
  const links = await serialevip(slow).links(movie('Patrz jak kręcą', 'See How They Run', 2022, 'tt1', 1), ctx().c);
  assert.equal(peak, 3, 'all three pages in flight together');
  assert.deepEqual(brief(links), ['https://fsst.online/embed/2/ Lektor PL'], 'card 2 (first match), not card 3 that answered earlier');
});

test('findPage: a non-Latin original title (folds to empty) does not match a posterless card whose page has no original title', async () => {
  const card = '<a class="poster grid-item" href="https://seriale.vip/films/7-inny-film-2019.html"><img src="https://image.tmdb.org/t/p/w500/a.jpg"></a>';
  const get = async (url: string) => (url.includes('do=search') ? card : '<div class="pmovie__year">(2019)</div>');
  assert.equal(await findPage(get, { type: 'movie', title: 'Miecz zabójcy demonów', original: '鬼滅の刃', year: 2019, imdb: 'tt1', tmdb: 2 }), '');
});
