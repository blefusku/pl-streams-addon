import { mtdb } from './mtdb.ts';
import type { Source } from './source.ts';

const BASE = 'https://filmyonline.cc';
/** Without `Referer` the API answers 401; XSRF token and session cookie change nothing (checked 2026-12-05). */
const HEADERS = { referer: `${BASE}/`, accept: 'application/json' };

/** The version lives in the video `name` only, if at all; English audio with no Polish word is dropped (null). */
function versionOf(name: string) {
  if (/dubbing/i.test(name)) return 'Dubbing PL';
  if (/lektor/i.test(name)) return 'Lektor PL';
  if (/napisy/i.test(name)) return 'Napisy PL';
  return /\beng\b/i.test(name) && !/pl\b/i.test(name) ? null : 'PL';
}

/** filmyonline.cc (MTDb, the obejrzyj.to script), no account; `request` is the Cloudflare client (Turnstile on the whole domain). */
export function filmyonline(request: (url: string, init: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>): Source {
  return mtdb({
    name: 'filmyonline',
    searchLoader: 'searchAutocomplete',
    async api(path, { signal }) {
      const res = await request(`${BASE}/api/v1/${path}`, { signal, headers: HEADERS });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`filmyonline ${path}: HTTP ${res.status}`);
      return res.json();
    },
    link(v) {
      const version = versionOf(v.name ?? '');
      return version && { version, quality: v.quality === 'hd' ? '720p' : '' };
    },
  });
}
