import type { Title } from './tmdb.ts';
import { hostOf, type Link, type Source } from './source.ts';
import { UA } from './direct.ts';
import { norm } from './zaluknij.ts';

const FEED = 'https://vestroiakr.blogspot.com/feeds/posts';

type Entry = { id: { $t: string }; title: { $t: string } };

/** Post ids whose title `Name (year)` names the TMDB title (PL or original), year ±1; the exact year first. */
function candidates(entries: Entry[], t: Title): string[] {
  const names = [t.title, t.original].map(norm).filter(Boolean);
  const hits = entries.flatMap((e) => {
    const [, name, year] = e.title.$t.match(/^(.*?) \((\d{4})\)/) ?? [];
    const off = t.year ? Math.abs(Number(year) - t.year) : 0;
    // shortcut: exact name only, the author's typos miss; add fuzzy matching if misses show in `no match` logs
    return name && names.includes(norm(name)) && off <= 1 ? [{ id: e.id.$t.match(/post-(\d+)/)?.[1] ?? '', off }] : [];
  });
  return hits.sort((a, b) => a.off - b.off).map((h) => h.id).filter(Boolean);
}

/** Post HTML as plain text with hosting links as ` @url ` (blogger image links dropped). */
const flat = (html: string) =>
  html
    .replace(/<a [^>]*href="([^"]+)"[^>]*>/g, (_, url: string) => (/blogger/.test(hostOf(url)) ? ' ' : ` @${url.replace(/&amp;/g, '&')} `))
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');
const isSeries = (text: string) => /\bSEZON \d+/.test(text);
const urls = (text: string) => [...text.matchAll(/ @(\S+) /g)].map((m) => m[1]);

/**
 * Links of episode `e` in the first `SEZON s` block: rows `ODCINEK k…`, k runs on across seasons (S03 starts at 41) or
 * restarts, so e is the block's first k + e − 1; segments 1A/1B/1C are one episode; rows like `ODCINEK POMINIĘTY` are skipped.
 */
function episodeUrls(text: string, s: number, e: number): string[] {
  const block = text.split(/(?=\bSEZON \d+)/).find((b) => b.startsWith(`SEZON ${s} `)) ?? '';
  const rows = block.split(/(?=\bODCINEK )/).flatMap((r) => {
    const k = r.match(/^ODCINEK (\d+)/)?.[1];
    return k ? [{ k: Number(k), r }] : [];
  });
  return rows.filter((x) => x.k === rows[0].k + e - 1).flatMap((x) => urls(x.r));
}

/** vestroiakr.blogspot.com: cartoons with PL dubbing; Blogger JSON feed search → post → `SEZON`/`ODCINEK` rows; no cookies or challenge (2026-12-04). */
export function vestroiakr(f: typeof fetch): Source {
  /** Feed JSON by path; null on 404. */
  async function get(path: string, signal: AbortSignal) {
    const res = await f(`${FEED}${path}`, { headers: { 'user-agent': UA }, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
    if (res.status === 404) return (await res.body?.cancel(), null);
    if (!res.ok) throw new Error(`vestroiakr ${path}: HTTP ${res.status}`);
    return res.json();
  }

  return {
    name: 'vestroiakr',
    async links({ title, season, episode }, { signal, log, cached, time }) {
      // the post read for the kind check is the one read for links: once per request
      const posts = new Map<string, Promise<string | null>>();
      const post = (id: string) => {
        if (!posts.has(id)) posts.set(id, get(`/default/${id}?alt=json`, signal).then((j) => (j ? flat(j.entry.content.$t) : null)));
        return posts.get(id)!;
      };
      const id = await cached(`page:${title.imdb}`, 'page', async () => {
        for (const q of new Set([title.title, title.original].filter(Boolean))) {
          const found = await time('search', () => get(`/summary?${new URLSearchParams({ alt: 'json', 'max-results': '10', q })}`, signal));
          for (const c of candidates(found?.feed?.entry ?? [], title)) {
            const text = await post(c);
            if (text !== null && isSeries(text) === (title.type === 'series')) return c;
          }
        }
        log({ msg: 'vestroiakr: no match', title: title.title, original: title.original, year: title.year });
        return '';
      });
      if (!id) return [];
      return cached(`links:${id}:${season ?? ''}:${episode ?? ''}`, 'links', async () => {
        const text = await time('links', () => post(id));
        if (text === null) return (log({ msg: 'vestroiakr: not found', post: id }), []);
        const found = season === undefined ? urls(text) : episodeUrls(text, season, episode!);
        if (!found.length) log(season === undefined ? { msg: 'vestroiakr: no links', post: id } : { msg: 'vestroiakr: no episode', post: id, season, episode });
        // the site names no version or quality: every post is PL dubbing; some file names carry the resolution (`_-_576p.avi`)
        return found.map((url): Link => ({ embedUrl: url, hosting: hostOf(url), version: 'Dubbing PL', quality: url.match(/(?<!\d)(\d{3,4}p)\.\w+$/)?.[1] ?? '', service: 'vestroiakr' }));
      });
    },
  };
}
