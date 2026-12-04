import type { Title } from './tmdb.ts';
import { hostOf, type Link, type Source } from './source.ts';
import { UA } from './direct.ts';
import { norm } from './zaluknij.ts';

const BASE = 'https://bajeczki24.pl';
const API = 'https://api.bajeczki24.pl/radar/v1/multi-search';
/** Search hits whose title page is read for the TMDB link. */
const MAX_CANDIDATES = 3;
const PATHS = { movie: /^\/filmy\//, series: /^\/(seriale|bajki)\// };

type Hit = { title?: string; releaseYear?: number; path?: string };

/** The Movie / TVSeries JSON-LD of a title page: `sameAs` names TMDB (`movie/1081676`, `tv/40075`), `alternateName` the original title. */
function titleLd(html: string): { tmdb: string; original: string } {
  for (const [, body] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try {
      const ld = JSON.parse(body);
      if (ld['@type'] !== 'Movie' && ld['@type'] !== 'TVSeries') continue;
      const tmdb = [ld.sameAs ?? []].flat().map((u: string) => String(u).match(/themoviedb\.org\/((?:movie|tv)\/\d+)/)?.[1]).find(Boolean) ?? '';
      return { tmdb, original: String(ld.alternateName ?? '') };
    } catch {}
  }
  return { tmdb: '', original: '' };
}

/**
 * Title page path of a TMDB title: PL title, then the original. Hits of the right kind with the same name are read, else
 * those with a year ±1 (Meilisearch is fuzzy): the TMDB link in JSON-LD wins; a page without one passes on name and year.
 * A page that fails or is gone counts as no match. '' when nothing matches.
 */
export async function findPage(search: (q: string) => Promise<Hit[]>, get: (path: string) => Promise<string | null>, t: Title): Promise<string> {
  const names = [t.title, t.original].map(norm).filter(Boolean); // a non-Latin original folds to ''
  const near = (y?: number) => !t.year || !y || Math.abs(y - t.year) <= 1;
  const want = `${t.type === 'movie' ? 'movie' : 'tv'}/${t.tmdb}`;
  for (const q of new Set([t.title, t.original])) {
    const kind = (await search(q)).filter((h) => PATHS[t.type].test(h.path ?? ''));
    const named = kind.filter((h) => names.includes(norm(h.title ?? '')));
    const hits = (named.length ? named : kind.filter((h) => near(h.releaseYear))).slice(0, MAX_CANDIDATES);
    const lds = await Promise.all(hits.map((h) => get(h.path!).then((html) => (html === null ? null : titleLd(html)), () => null)));
    const hit =
      hits.find((_, i) => lds[i]?.tmdb === want) ??
      hits.find((h, i) => lds[i]?.tmdb === '' && near(h.releaseYear) && [h.title ?? '', lds[i]!.original].some((n) => names.includes(norm(n))));
    if (hit) return hit.path!;
  }
  return '';
}

/** bajeczki24.pl (Astro): Meilisearch search → title page → one Byse iframe per film or episode; no cookies or challenge (2026-12-04). */
export function bajeczki(f: typeof fetch): Source {
  const timeout = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  /** A page by path; null on 404. */
  async function get(path: string, signal: AbortSignal) {
    const res = await f(BASE + path, { headers: { 'user-agent': UA }, signal: timeout(signal) });
    if (res.status === 404) return (await res.body?.cancel(), null);
    if (!res.ok) throw new Error(`bajeczki ${path}: HTTP ${res.status}`);
    return res.text();
  }

  /** The public search key sits in the Search bundle, whose name changes with each site build. */
  async function readKey(signal: AbortSignal) {
    const bundle = (await get('/glowna/', signal))?.match(/\/_assets\/Search\.[\w-]+\.js/)?.[0];
    const key = bundle && (await get(bundle, signal))?.match(/Bearer ([0-9a-f]+)/)?.[1];
    if (!key) throw new Error('bajeczki: no search key in the Search bundle');
    return key;
  }
  let key: Promise<string> | undefined;

  async function search(q: string, signal: AbortSignal): Promise<Hit[]> {
    for (let retried = false; ; retried = true) {
      const k = (key ??= readKey(signal).catch((e) => ((key = undefined), Promise.reject(e))));
      const body = JSON.stringify({ queries: ['movies-v2', 'tv-shows-v2'].map((indexUid) => ({ indexUid, q })), federation: { offset: 0, limit: 15 } });
      const headers = { authorization: `Bearer ${await k}`, 'content-type': 'application/json', 'user-agent': UA };
      const res = await f(API, { method: 'POST', headers, body, signal: timeout(signal) });
      // the key changed with a site build: read it once more
      if ((res.status === 401 || res.status === 403) && !retried) {
        await res.body?.cancel();
        if (key === k) key = undefined;
        continue;
      }
      if (!res.ok) throw new Error(`bajeczki search: HTTP ${res.status}`);
      return (await res.json()).hits ?? [];
    }
  }

  return {
    name: 'bajeczki',
    async links({ title, season, episode }, { signal, log, cached, time }) {
      // a movie's title page is also its player page: read it once per request
      const pages = new Map<string, Promise<string | null>>();
      const page = (path: string) => {
        if (!pages.has(path)) pages.set(path, get(path, signal));
        return pages.get(path)!;
      };
      const path = await cached(`page:${title.imdb}`, 'page', async () => {
        const found = await time('search', () => findPage((q) => search(q, signal), page, title));
        if (!found) log({ msg: 'bajeczki: no match', title: title.title, original: title.original, year: title.year });
        return found;
      });
      if (!path) return [];
      const target = season === undefined ? path : `${path.replace(/\/?$/, '/')}${season}/${episode}/`;
      return cached(`links:${target}`, 'links', async () => {
        const html = await time('links', () => page(target));
        const src = html?.match(/<iframe[^>]+src="([^"]+)"/)?.[1] ?? '';
        if (!hostOf(src)) return (log(html === null ? { msg: 'bajeczki: not found', path: target } : { msg: 'bajeczki: no player', path: target }), []);
        // audio tracks are picked in the Byse player: the page names no version; owner: label it FHD (mostly good quality)
        return [{ embedUrl: src, hosting: hostOf(src), version: 'PL', quality: '1080p', service: 'bajeczki' } satisfies Link];
      });
    },
  };
}
