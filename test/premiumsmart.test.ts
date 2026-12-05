import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { directFor } from '../src/direct.ts';
import { premiumsmart } from '../src/premiumsmart.ts';
import type { Ctx, Query } from '../src/source.ts';
import type { Title } from '../src/tmdb.ts';

const fx = (p: string) => readFileSync(new URL(`./fixtures/premiumsmart/${p}`, import.meta.url), 'utf8');
const json = (body: string, status = 200, headers: [string, string][] = []) => new Response(body, { status, headers: [['content-type', 'application/json'], ...headers] });

const PASSWORD = 'secret-pass-123';
const account = { login: 'user@example.com', password: PASSWORD };
const REMEMBER = 'remember_web_59ba36addc2b2f9401580f014c7f58ea4e30989d';
const SEARCH: Record<string, string> = { Diuna: 'search-diuna', 'Diuna: Proroctwo': 'search-diuna-proroctwo', 'Wicked: na dobre': 'search-wicked-na-dobre' };
const PAGES: Record<string, string> = {
  '/api/v1/titles/1196496': 'title-1196496-diuna', '/api/v1/titles/1195858': 'title-1195858-wicked-na-dobre', '/api/v1/titles/1195487': 'title-1195487-projekt-hail-mary',
  '/api/v1/titles/1196498/seasons/1/episodes/1': 'episode-1196498-s01e01',
};

/**
 * Recorded premiumsmart.eu (MTDb 4.0.5): `GET /login` sets the XSRF and session cookies, `POST /auth/login` answers 422 for a
 * wrong password and sets `remember_web_*` for a good one. Every API call needs `Referer` (else 401); without a valid
 * remember cookie a title page answers 200 as a guest (`requires_auth`, trailers only), as live.
 */
function site() {
  const state = { logins: 0, valid: new Set<string>(), calls: [] as string[], override: (_url: URL): Response | undefined => undefined };
  const fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const h = new Headers(init.headers);
    state.calls.push(`${init.method ?? 'GET'} ${url.pathname}${url.search}`);
    assert.equal(url.hostname, 'premiumsmart.eu');
    const o = state.override(url);
    if (o) return o;
    if (url.pathname === '/login') return new Response('<html></html>', { headers: [['set-cookie', 'XSRF-TOKEN=xsrf%3D1; path=/'], ['set-cookie', 'premiumsmart_session=sess1; path=/; httponly']] });
    assert.equal(h.get('accept'), 'application/json');
    if (url.pathname === '/auth/login') {
      state.logins++;
      assert.equal(init.method, 'POST');
      if (h.get('x-xsrf-token') !== 'xsrf=1' || !h.get('cookie')?.includes('premiumsmart_session=sess1')) return json(fx('login-csrf-419.json'), 419);
      assert.equal(h.get('content-type'), 'application/json');
      const body = JSON.parse(String(init.body));
      assert.deepEqual([body.email, body.remember], [account.login, true]);
      if (body.password !== PASSWORD) return json(fx('login-wrong-password-422.json'), 422);
      const cookie = `${REMEMBER}=rw${state.logins}`;
      state.valid.add(cookie);
      return json('{"two_factor":false}', 200, [['set-cookie', 'XSRF-TOKEN=xsrf2; path=/'], ['set-cookie', 'premiumsmart_session=sess2; path=/'], ['set-cookie', `${cookie}; expires=Mon, 04 Jan 2027 10:00:00 GMT; path=/; httponly`]]);
    }
    if (h.get('referer') !== 'https://premiumsmart.eu/') return json('{"message":""}', 401);
    const q = url.pathname.match(/^\/api\/v1\/search\/(.+)$/)?.[1];
    if (q) return json(fx(`${SEARCH[decodeURIComponent(q)] ?? 'search-oppenheimer'}.json`));
    if (!PAGES[url.pathname]) return json(fx('episode-404.json'), 404);
    return json(fx(state.valid.has(h.get('cookie') ?? '') ? `${PAGES[url.pathname]}.json` : 'title-1196496-guest.json'));
  }) as typeof globalThis.fetch;
  return { state, fetch };
}

function setup(dataDir = mkdtempSync(join(tmpdir(), 'pls-premiumsmart-'))) {
  const s = site();
  const logs: Record<string, unknown>[] = [];
  const source = premiumsmart({ fetch: s.fetch, dataDir, secret: 'test-secret' });
  const ctx = (over: Partial<Ctx>): Ctx => ({ signal: AbortSignal.timeout(5000), log: (e) => logs.push(e), cached: (_k, _t, fn) => fn(), time: (_s, fn) => fn(), account, usable: () => true, ...over });
  const links = (q: Query, over: Partial<Ctx> = {}) => source.links(q, ctx(over));
  return { ...s, logs, links, dataDir };
}

const movie = (title: string, original: string, year: number, imdb: string): Query => ({ title: { type: 'movie', title, original, year, imdb, tmdb: 1 } as Title });
const DIUNA = movie('Diuna', 'Dune', 2021, 'tt1160419');
const brief = (links: { hosting: string; version: string; quality: string }[]) => links.map((l) => `${l.hosting} ${l.version} ${l.quality}`);

test('movie: XSRF login, search by PL title, imdb match, full videos only (trailers skipped)', async () => {
  const s = setup();
  const links = await s.links(DIUNA);
  assert.deepEqual(brief(links), [
    'bysetayico.com Lektor PL 1080p', 'peeplayer.com Lektor PL 1080p', 'vids.st Lektor PL 1080p',
    'vidaraa.cc Lektor PL 1080p', 'player.abyssplayer.com Lektor PL 1080p', 'streamtape.com Lektor PL 1080p',
  ]);
  assert.ok(links.every((l) => l.service === 'premiumsmart'));
  assert.equal(links[3].embedUrl, 'https://vidaraa.cc/f6245f2c8875');
  assert.deepEqual(s.state.calls, ['GET /login', 'POST /auth/login', 'GET /api/v1/search/Diuna?loader=searchPage', 'GET /api/v1/titles/1196496?loader=titlePage']);
});

test('clips, teasers, featurettes and behind the scenes are skipped; Dubbing → Dubbing PL', async () => {
  const s = setup();
  s.state.override = (u) => (u.pathname === '/api/v1/search/Projekt%20Hail%20Mary' ? json(JSON.stringify({ results: [{ id: 1195487, imdb_id: 'tt12042730' }] })) : undefined);
  assert.deepEqual(brief(await s.links(movie('Projekt Hail Mary', 'Project Hail Mary', 2026, 'tt12042730'))), ['bysetayico.com Lektor PL 1080p', 'anonmp4.art Lektor PL 1080p']);
  assert.deepEqual(brief(await s.links(movie('Wicked: na dobre', 'Wicked: For Good', 2025, 'tt19847976'))), ['bysetayico.com Dubbing PL 1080p', 'vidaraa.cc Dubbing PL 720p']);
});

test('language types: Lektor AI → Lektor PL AI, CAM → quality cam, PL and Dubbing', async () => {
  const s = setup();
  const videos = ['Lektor PL', 'Lektor AI', 'PL', 'Dubbing', 'CAM'].map((language_type, i) => ({ src: `https://vidaraa.cc/${i}`, quality: '720p', language_type, category: 'full' }));
  s.state.override = (u) => (u.pathname === '/api/v1/titles/1196496' ? json(JSON.stringify({ title: { videos } })) : undefined);
  assert.deepEqual(brief(await s.links(DIUNA)), ['vidaraa.cc Lektor PL 720p', 'vidaraa.cc Lektor PL AI 720p', 'vidaraa.cc PL 720p', 'vidaraa.cc Dubbing PL 720p', 'vidaraa.cc PL cam']);
});

test('episode: links from episodePage for tt…:S:E', async () => {
  const s = setup();
  const q: Query = { title: { type: 'series', title: 'Diuna: Proroctwo', original: 'Dune: Prophecy', year: 2024, imdb: 'tt10466872', tmdb: 1 }, season: 1, episode: 1 };
  assert.deepEqual(brief(await s.links(q)), ['bysetayico.com Lektor PL 1080p', 'peeplayer.com Lektor PL 1080p', 'vids.st Lektor PL 1080p', 'vidaraa.cc Lektor PL 720p', 'streamtape.com Lektor PL 1080p']);
  assert.ok(s.state.calls.includes('GET /api/v1/titles/1196498/seasons/1/episodes/1?loader=episodePage'));
  assert.deepEqual(await s.links({ ...q, episode: 99 }), []);
  assert.equal(s.logs.at(-1)?.msg, 'premiumsmart: not found');
});

test('no result with the imdb id (only people found): empty list, logged', async () => {
  const s = setup();
  assert.deepEqual(await s.links(movie('Oppenheimer', 'Oppenheimer', 2023, 'tt15398776')), []);
  assert.deepEqual(s.logs, [{ msg: 'premiumsmart: no match', title: 'Oppenheimer', original: 'Oppenheimer', imdb: 'tt15398776' }]);
});

test('no account in the config: skipped with a log entry, nothing fetched', async () => {
  const s = setup();
  assert.deepEqual(await s.links(DIUNA, { account: undefined }), []);
  assert.deepEqual(s.state.calls, []);
  assert.match(String(s.logs[0].msg), /premiumsmart: no e-mail and password in the config/);
});

test('wrong password: empty list, logged without the password, no second login attempt', async () => {
  const s = setup();
  const wrong = { ...account, password: 'bad-password-9' };
  assert.deepEqual(await s.links(DIUNA, { account: wrong }), []);
  assert.deepEqual(await s.links(DIUNA, { account: wrong }), []);
  assert.equal(s.state.logins, 1);
  assert.equal(s.logs.filter((l) => l.msg === 'premiumsmart: login failed').length, 2);
  assert.doesNotMatch(JSON.stringify(s.logs), /bad-password-9/);
  assert.equal((await s.links(DIUNA)).length, 6, 'the right password is not blocked');
});

test('the remember cookie is kept in DATA_DIR: a restarted addon does not log in again; the file name hides the account', async () => {
  const first = setup();
  await first.links(DIUNA);
  const files = readdirSync(first.dataDir);
  assert.equal(files.length, 1);
  assert.doesNotMatch(files[0], /user|example|secret/);
  assert.equal(readFileSync(join(first.dataDir, files[0]), 'utf8'), `${REMEMBER}=rw1`);
  const again = setup(first.dataDir);
  again.state.valid.add(`${REMEMBER}=rw1`);
  assert.equal((await again.links(DIUNA)).length, 6);
  assert.equal(again.state.logins, 0);
});

for (const [why, stale] of [
  ['guest answer (requires_auth)', () => undefined],
  ['401', () => json('{"message":""}', 401)],
  ['419', () => json(fx('login-csrf-419.json'), 419)],
] as const)
  test(`stale cookie mid-request (${why}): one new login, one retry of the call`, async () => {
    const s = setup();
    await s.links(DIUNA);
    s.state.valid.clear(); // the site dropped the cookie
    let once = true;
    s.state.override = (u) => (u.pathname.startsWith('/api/v1/titles/') && once ? ((once = false), stale()) : undefined);
    const n = s.state.calls.length;
    assert.equal((await s.links(DIUNA)).length, 6);
    assert.deepEqual(s.state.calls.slice(n), [
      'GET /api/v1/search/Diuna?loader=searchPage', 'GET /api/v1/titles/1196496?loader=titlePage',
      'GET /login', 'POST /auth/login', 'GET /api/v1/titles/1196496?loader=titlePage',
    ]);
    assert.equal(s.state.logins, 2);
  });

test('still a guest after a new login: empty list, logged, the account cools down (no login loop)', async () => {
  const s = setup();
  await s.links(DIUNA);
  s.state.override = (u) => (u.pathname.startsWith('/api/v1/titles/') ? json(fx('title-1196496-guest.json')) : undefined);
  assert.deepEqual(await s.links(DIUNA), []);
  assert.match(String(s.logs.find((l) => l.msg === 'premiumsmart: login failed')?.error), /still a guest after a new login/);
  assert.equal(s.state.logins, 2);
  assert.deepEqual(await s.links(DIUNA), []);
  assert.equal(s.state.logins, 2, 'no new login while the account cools down');
});

test('a login answer other than 422 (site trouble) is an error, not a wrong-password cooldown', async () => {
  const s = setup();
  s.state.override = (u) => (u.pathname === '/auth/login' ? json('<h1>502</h1>', 502) : undefined);
  await assert.rejects(s.links(DIUNA), /login answered HTTP 502/);
  s.state.override = () => undefined;
  assert.equal((await s.links(DIUNA)).length, 6, 'next request logs in at once');
});

test('vidaraa.cc links resolve through the vidara extractor (filecode = last path segment)', async () => {
  const calls: string[] = [];
  const f = (async (input: string | URL, init: RequestInit = {}) => {
    calls.push(`${init.method ?? 'GET'} ${input} ${init.body ?? ''}`.trim());
    return String(input) === 'https://vidara.to/api/stream' ? json(readFileSync(new URL('./fixtures/direct/vidara-stream-200.json', import.meta.url), 'utf8')) : new Response('x', { status: 206 });
  }) as typeof fetch;
  const resolved = await directFor({ hosting: 'vidaraa.cc' })!(f, 'https://vidaraa.cc/f6245f2c8875');
  assert.match(typeof resolved === 'string' ? resolved : resolved.url, /master\.m3u8/);
  assert.equal(calls[0], 'POST https://vidara.to/api/stream {"filecode":"f6245f2c8875","device":"web","codecs":{}}');
});
