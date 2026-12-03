import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Log } from './app.ts';

export class ChallengeError extends Error {}

type Clearance = { cookie: string; userAgent: string };

/**
 * The one HTTP client for Cloudflare-protected sites: plain fetch with the cf_clearance cookie and the
 * User-Agent Byparr solved with (both bound to our egress IP). On a challenge it throws ChallengeError at
 * once and starts a single background Byparr solve (~1 min, longer than the AIOStreams timeout).
 */
export function cloudflareClient(opts: { fetch: typeof fetch; byparrUrl: string; dataDir: string; log: Log; siteUrl: string }) {
  const file = join(opts.dataDir, 'cf.json');
  let clearance: Clearance | null = null;
  try {
    clearance = JSON.parse(readFileSync(file, 'utf8'));
  } catch {}
  let solving: Promise<void> | null = null;

  async function solve() {
    const started = Date.now();
    const res = await opts.fetch(`${opts.byparrUrl}/v1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cmd: 'request.get', url: opts.siteUrl, maxTimeout: 120000 }),
      signal: AbortSignal.timeout(130000),
    });
    if (!res.ok) throw new Error(`Byparr: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    const j = await res.json();
    const cf = j.solution?.cookies?.find((c: { name: string }) => c.name === 'cf_clearance');
    if (!cf || !j.solution.userAgent) throw new Error(`Byparr: HTTP ${res.status} ${j.message ?? ''}`);
    clearance = { cookie: `cf_clearance=${cf.value}`, userAgent: j.solution.userAgent };
    mkdirSync(opts.dataDir, { recursive: true });
    writeFileSync(file, JSON.stringify(clearance));
    opts.log({ msg: 'cloudflare solved', ms: Date.now() - started });
  }

  function startSolve() {
    solving ??= solve()
      .catch((e) => opts.log({ msg: 'cloudflare solve failed', error: String(e) }))
      .finally(() => (solving = null));
  }

  return async function get(url: string, signal?: AbortSignal): Promise<string> {
    const headers: Record<string, string> = clearance ? { cookie: clearance.cookie, 'user-agent': clearance.userAgent } : {};
    const res = await opts.fetch(url, { headers, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000) });
    const body = await res.text();
    if (res.headers.get('cf-mitigated') === 'challenge' || /<title>Just a moment\.\.\.<\/title>/.test(body)) {
      startSolve();
      throw new ChallengeError(`Cloudflare challenge on ${url}`);
    }
    if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
    return body;
  };
}
