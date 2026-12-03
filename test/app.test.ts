import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp, type Env } from '../src/app.ts';

const fx = (p: string) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), 'utf8');

type Route = (url: URL, init: RequestInit) => Response | Promise<Response> | undefined;

const env = (): Env => ({
  SECRET_KEY: 'test-secret',
  TMDB_API_KEY: 'tmdb-key',
  MEDIAFLOW_URL: 'http://mediaflow:8888',
  MEDIAFLOW_PUBLIC_URL: 'https://mf.example',
  MEDIAFLOW_PASSWORD: 'mf-pass',
  BYPARR_URL: 'http://byparr:8191',
  DATA_DIR: mkdtempSync(join(tmpdir(), 'pls-')),
});

async function start(route: Route = () => undefined, opts: { env?: Env; extractTimeoutMs?: number } = {}) {
  const calls: URL[] = [];
  const logs: unknown[] = [];
  const fakeFetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push(url);
    const res = await route(url, init);
    if (!res) throw new Error(`unrouted fetch ${url}`);
    return res;
  };
  const app = createApp({ env: opts.env ?? env(), fetch: fakeFetch as typeof fetch, log: (e) => logs.push(e), extractTimeoutMs: opts.extractTimeoutMs });
  const server = createServer(app).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  test.after(() => server.close());
  return { base, calls, logs, get: (path: string) => fetch(base + path) };
}

async function configUrl(base: string, sources = ['zaluknij']) {
  const html = await (await fetch(`${base}/configure?${sources.map((s) => `sources=${s}`).join('&')}`)).text();
  const url = html.match(/(http:\/\/[^"<\s]+\/manifest\.json)/)?.[1];
  assert.ok(url, 'configure page shows a manifest URL');
  return url.replace(/\/manifest\.json$/, '');
}

test('configure page generates a manifest URL that serves a valid manifest', async () => {
  const { base } = await start();
  const page = await fetch(`${base}/configure`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<form/);
  const cfg = await configUrl(base);
  assert.doesNotMatch(cfg, /zaluknij/, 'config is encrypted, not readable');
  const res = await fetch(`${cfg}/manifest.json`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  const m = await res.json();
  assert.deepEqual(m.resources, ['stream']);
  assert.deepEqual(m.types, ['movie', 'series']);
  assert.deepEqual(m.idPrefixes, ['tt']);
  assert.deepEqual(m.catalogs, []);
  assert.ok(m.id && m.name && m.version);
});

test('a broken or tampered config gives a readable 400, not a crash', async () => {
  const { base, get } = await start();
  for (const bad of ['garbage', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']) {
    const res = await get(`/${bad}/manifest.json`);
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /config/i);
  }
  const cfg = await configUrl(base);
  const token = cfg.split('/').pop()!;
  const flipped = token.slice(0, -2) + (token.at(-2) === 'A' ? 'B' : 'A') + token.at(-1);
  assert.equal((await get(`/${flipped}/stream/movie/tt1375666.json`)).status, 400);
  // the same token under another SECRET_KEY is invalid too
  const other = await start(undefined, { env: { ...env(), SECRET_KEY: 'other' } });
  assert.equal((await other.get(`/${token}/manifest.json`)).status, 400);
});

test('unknown path is 404', async () => {
  const { get } = await start();
  assert.equal((await get('/nope')).status, 404);
});
