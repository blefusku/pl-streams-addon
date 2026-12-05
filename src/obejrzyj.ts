import { mtdb } from './mtdb.ts';
import type { Source } from './source.ts';

const BASE = 'https://obejrzyj.to';
/** `language_type` → addon version; a `_ai` suffix (AI lektor / subtitles / dubbing) appends ` AI`; the rest is `PL`. */
const VERSIONS: Record<string, string> = { lektor_pl_napisy_pl: 'Lektor PL', lektor_pl: 'Lektor PL', dubbing_pl: 'Dubbing PL', napisy_pl: 'Napisy PL' };
const versionOf = (type: string) => (VERSIONS[type.replace(/_ai$/, '')] ?? 'PL') + (type.endsWith('_ai') ? ' AI' : '');

/** obejrzyj.to (Vebto MTDb). */
export function obejrzyj(f: typeof fetch): Source {
  return mtdb({
    name: 'obejrzyj',
    searchLoader: 'searchAutocomplete',
    /** `Referer` alone opens the API (no Sanctum session needed, checked 2026-12-04); without it: 401. */
    async api(path, { signal }) {
      const headers = { referer: `${BASE}/`, accept: 'application/json' };
      const res = await f(`${BASE}/api/v1/${path}`, { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
      if (res.status === 404) return (await res.body?.cancel(), null);
      if (!res.ok) throw new Error(`obejrzyj ${path}: HTTP ${res.status}`);
      return res.json();
    },
    link: (v) => ({ version: versionOf(v.language_type ?? ''), quality: v.language_type === 'cam' ? 'cam' : (v.quality ?? '') }),
  });
}
