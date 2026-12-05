import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChallengeError, cloudflareClient } from '../src/cloudflare.ts';

const fx = (p: string) => readFileSync(new URL(`fixtures/${p}`, import.meta.url), 'utf8');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:159.0) Gecko/20100101 Firefox/159.0';
const SITE = 'https://filmyonline.cc';
const SEARCH = `${SITE}/api/v1/search/Kiler?loader=searchAutocomplete`;

/** Byparr plus a filmyonline.cc that behaves as recorded on 2026-12-05: challenge without the solved cookie + UA, 401 without its Referer. */
function world() {
  const calls: { url: string; headers: Headers }[] = [];
  let solves = 0;
  const fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const headers = new Headers(init.headers);
    calls.push({ url: url.href, headers });
    if (url.origin === 'http://byparr:8191') {
      solves++;
      const cookies = [{ name: 'XSRF-TOKEN', value: 'x' }, { name: 'cf_clearance', value: 'ok' }];
      return Response.json({ status: 'ok', solution: { userAgent: UA, cookies } });
    }
    if (headers.get('cookie') !== 'cf_clearance=ok' || headers.get('user-agent') !== UA)
      return new Response(fx('filmyonline/cf-challenge.html'), { status: 403, headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' } });
    if (headers.get('referer') !== `${SITE}/`) return new Response(fx('filmyonline/unauthorized-401.json'), { status: 401 });
    if (url.pathname === '/api/v1/titles/99999999') return new Response(fx('filmyonline/title-404.json'), { status: 404 });
    return new Response(fx('filmyonline/search-kiler.json'), { headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch, calls, solves: () => solves };
}

const client = (w: ReturnType<typeof world>, dataDir: string, siteUrl = `${SITE}/`) =>
  cloudflareClient({ fetch: w.fetch, byparrUrl: 'http://byparr:8191', dataDir, log: () => {}, siteUrl });
const settle = () => new Promise((r) => setTimeout(r, 10));
const api = { referer: `${SITE}/`, accept: 'application/json' };

test('challenge: ChallengeError at once, one background solve for concurrent calls, then the request passes', async () => {
  const w = world();
  const request = client(w, mkdtempSync(join(tmpdir(), 'cf-')));
  const results = await Promise.allSettled([request(SEARCH, { headers: api }), request(SEARCH, { headers: api })]);
  for (const r of results) assert.ok(r.status === 'rejected' && r.reason instanceof ChallengeError);
  await settle();
  assert.equal(w.solves(), 1);
  const res = await request(SEARCH, { headers: api });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).results.length, 4);
});

test('clearance file per site: a second site in the same DATA_DIR keeps its own and the first one survives a restart', async () => {
  const w = world();
  const dir = mkdtempSync(join(tmpdir(), 'cf-'));
  await assert.rejects(client(w, dir)(SEARCH, { headers: api }), ChallengeError);
  await settle();
  assert.ok(existsSync(join(dir, 'cf-filmyonline.cc.json')));
  assert.ok(!existsSync(join(dir, 'cf.json')));
  await assert.rejects(client(w, dir, 'https://zaluknij.cc/')('https://zaluknij.cc/', {}), ChallengeError, 'zaluknij does not reuse the filmyonline cookie');
  await settle();
  assert.ok(existsSync(join(dir, 'cf-zaluknij.cc.json')));
  assert.equal((await client(w, dir)(SEARCH, { headers: api })).status, 200, 'restarted filmyonline client reads its own file');
  assert.equal(w.solves(), 2);
});

test('caller headers go out with the cookie and UA; non-2xx statuses come back to the caller', async () => {
  const w = world();
  const request = client(w, mkdtempSync(join(tmpdir(), 'cf-')));
  await assert.rejects(request(SEARCH), ChallengeError);
  await settle();
  const ok = await request(SEARCH, { headers: api });
  assert.equal(ok.status, 200);
  const sent = w.calls.at(-1)!.headers;
  assert.equal(sent.get('referer'), `${SITE}/`);
  assert.equal(sent.get('accept'), 'application/json');
  assert.equal(sent.get('cookie'), 'cf_clearance=ok');
  assert.equal(sent.get('user-agent'), UA);
  const missing = await request(`${SITE}/api/v1/titles/99999999?loader=titlePage`, { headers: api });
  assert.equal(missing.status, 404);
  assert.match((await missing.json()).message, /No query results/);
  assert.equal((await request(SEARCH)).status, 401, 'no Referer: 401 is the caller’s to handle, no new solve');
  assert.equal(w.solves(), 1);
});
