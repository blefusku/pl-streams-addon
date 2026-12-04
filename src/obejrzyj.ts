import { hostOf, type Link, type Source } from './source.ts';

const BASE = 'https://obejrzyj.to';
/** `language_type` → addon version; a `_ai` suffix (AI lektor / subtitles / dubbing) appends ` AI`; the rest is `PL`. */
const VERSIONS: Record<string, string> = { lektor_pl_napisy_pl: 'Lektor PL', lektor_pl: 'Lektor PL', dubbing_pl: 'Dubbing PL', napisy_pl: 'Napisy PL' };
const versionOf = (type: string) => (VERSIONS[type.replace(/_ai$/, '')] ?? 'PL') + (type.endsWith('_ai') ? ' AI' : '');

type Video = { src: string; quality: string | null; language_type: string | null };

/** obejrzyj.to (Vebto MTDb): JSON API searched by title, matched by `imdb_id`. */
export function obejrzyj(f: typeof fetch): Source {
  /** GET an API path; null on 404. `Referer` alone opens the API (no Sanctum session needed, checked 2026-12-04); without it: 401. */
  async function api(path: string, signal: AbortSignal): Promise<any> {
    const headers = { referer: `${BASE}/`, accept: 'application/json' };
    const res = await f(`${BASE}/api/v1/${path}`, { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
    if (res.status === 404) return (await res.body?.cancel(), null);
    if (!res.ok) throw new Error(`obejrzyj ${path}: HTTP ${res.status}`);
    return res.json();
  }

  return {
    name: 'obejrzyj',
    async links({ title, season, episode }, { signal, log, cached, time }) {
      const id = await cached(`page:${title.imdb}`, 'page', async () => {
        for (const q of new Set([title.title, title.original])) {
          const found = await time('search', () => api(`search/${encodeURIComponent(q)}?loader=searchAutocomplete`, signal));
          const hit = found?.results?.find((r: { imdb_id?: string }) => r.imdb_id === title.imdb);
          if (hit) return Number(hit.id);
        }
        log({ msg: 'obejrzyj: no match', title: title.title, original: title.original, imdb: title.imdb });
        return 0;
      });
      if (!id) return [];
      const path = season === undefined ? `titles/${id}?loader=titlePage` : `titles/${id}/seasons/${season}/episodes/${episode}?loader=episodePage`;
      return cached(`links:${path}`, 'links', async () => {
        const page = await time('links', () => api(path, signal));
        if (!page) log({ msg: 'obejrzyj: not found', path });
        const videos: Video[] = (season === undefined ? page?.title : page?.episode)?.videos ?? [];
        return videos.flatMap((v): Link[] => {
          const hosting = hostOf(v.src);
          const quality = v.language_type === 'cam' ? 'cam' : (v.quality ?? '');
          return hosting ? [{ embedUrl: v.src, hosting, version: versionOf(v.language_type ?? ''), quality, service: 'obejrzyj' }] : [];
        });
      });
    },
  };
}
