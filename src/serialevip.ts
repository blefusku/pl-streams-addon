import type { Title } from './tmdb.ts';
import { hostOf, type Link, type Source } from './source.ts';
import { UA } from './direct.ts';
import { norm } from './zaluknij.ts';

const BASE = 'https://seriale.vip';
/** Cards without a TMDB id in the poster whose title page is read to compare the original title and year. */
const MAX_PAGE_CANDIDATES = 3;
/** Playlist version labels (lowercase, `[Źródło N]` cut) → addon version; the rest (and no label) is `PL`. */
const VERSIONS: Record<string, string> = { lektor: 'Lektor PL', 'lektor-ai': 'Lektor PL AI', dubbing: 'Dubbing PL', napisy: 'Napisy PL' };
const newsIdOf = (url: string) => Number(url.match(/\/(\d+)-[^/]*\.html$/)?.[1]) || 0;
export const decode = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');

/** Release quality the title page states: `cam` (CAM, TS, Kino), a resolution, or '' when vague (`HD`) or missing. */
export function pageQuality(html: string) {
  const label = decode(html.match(/pmovie__quality[^>]*>[^<]*<div>([^<]*)/)?.[1] ?? '');
  if (/\b(hd)?(cam|ts)\b|\bkino\b|telesync/i.test(label)) return 'cam';
  if (/\b(4k|uhd)\b/i.test(label)) return '2160p';
  return label.match(/\b\d{3,4}p\b/i)?.[0].toLowerCase() ?? '';
}

/** DLE full-text search; `titleonly=3` matches the PL title only (precise, but blind to original titles). */
const searchUrl = (q: string, titleonly: boolean) =>
  `${BASE}/index.php?do=search&subaction=search${titleonly ? '&full_search=1&titleonly=3' : ''}&story=${encodeURIComponent(q)}`;

/** Search cards: no year on the card (only in the URL slug); poster `{tmdbId}_poster_*` = TMDB movie or tv id by card type. */
function parseCards(html: string) {
  return html
    .split('<a class="poster grid-item')
    .slice(1)
    .map((chunk) => {
      const card = chunk.split('</a>')[0];
      const url = card.match(/href="([^"]+)"/)?.[1] ?? '';
      return {
        url,
        newsId: newsIdOf(url),
        year: Number(url.match(/-(\d{4})(?:-online)?\.html$/)?.[1]) || 0,
        type: /poster__series|<span>Serial</.test(card) ? 'series' : 'movie',
        tmdb: Number(card.match(/<img src="[^"]*\/(\d+)_poster_/)?.[1]) || 0,
      };
    });
}

/**
 * Title page URL of a TMDB title: PL title-only search, then the original title in full text (one page each, newest first).
 * A card of the same type with the TMDB id in its poster wins; cards without an id are checked on their title page
 * (`Original:` title and year ±1; a missing year passes). '' when nothing matches.
 */
export async function findPage(get: (url: string) => Promise<string>, t: Title): Promise<string> {
  const near = (y: number) => !t.year || !y || Math.abs(y - t.year) <= 1;
  const names = [t.title, t.original].map(norm).filter(Boolean); // a non-Latin original folds to ''
  for (const [q, titleonly] of [[t.title, true], [t.original, false]] as const) {
    const cards = parseCards(await get(searchUrl(q, titleonly))).filter((c) => c.type === t.type && c.newsId);
    const hit = cards.find((c) => c.tmdb === t.tmdb);
    if (hit) return hit.url;
    const candidates = cards.filter((c) => !c.tmdb && near(c.year)).slice(0, MAX_PAGE_CANDIDATES);
    const pages = await Promise.all(candidates.map((c) => get(c.url)));
    const match = candidates.find((_, i) => {
      const original = decode(pages[i].match(/pmovie__original-title">Original:\s*([^<]*)/)?.[1] ?? '');
      return names.includes(norm(original)) && near(Number(pages[i].match(/pmovie__year">\((\d{4})\)/)?.[1]) || 0);
    });
    if (match) return match.url;
  }
  return '';
}

/**
 * Playlist tree: groups `li[data-id="0_a_b"]` (id = path), leaves flat as `li[data-file][data-id=parent]`. Depth varies
 * (source › version › season › episode, or season › episode alone), so labels are classified, not counted.
 */
function parsePlaylist(html: string, season?: number, episode?: number): Link[] {
  const groups = new Map([...html.matchAll(/<li data-id="([\d_]+)">([^<]*)</g)].map(([, id, label]) => [id, label.trim()]));
  return [...html.matchAll(/<li data-file="([^"]+)" data-id="([\d_]+)">([^<]*)</g)].flatMap(([, embedUrl, id, leaf]) => {
    const path = id.split('_');
    const labels = [...path.slice(1).map((_, i) => groups.get(path.slice(0, i + 2).join('_')) ?? ''), leaf.trim()];
    if (season !== undefined) {
      const s = labels.find((l) => /sezon/i.test(l))?.match(/\d+/)?.[0];
      if (Number(s) !== season || Number(leaf.match(/^\s*(\d+) odcinek/)?.[1]) !== episode) return [];
    }
    const version = (labels.filter((l) => l && !/^stream-|sezon|odcinek/i.test(l)).pop() ?? '').replace(/\s*\[.*\]$/, '').toLowerCase();
    const hosting = hostOf(embedUrl);
    // CAM / TS label: quality `cam`, dropped by the app like other CAM links
    const quality = /^(cam|ts)$/.test(version) ? 'cam' : '';
    return hosting ? [{ embedUrl, hosting, version: VERSIONS[version] ?? 'PL', quality, service: 'serialevip' }] : [];
  });
}

/** seriale.vip (DLE): search page → news_id → playlist tree; plain requests, no cookies or challenge (2026-12-04). */
export function serialevip(f: typeof fetch): Source {
  async function get(url: string, signal: AbortSignal) {
    const res = await f(url, { headers: { 'user-agent': UA }, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
    if (!res.ok) throw new Error(`serialevip ${new URL(url).pathname}: HTTP ${res.status}`);
    return res.text();
  }

  return {
    name: 'serialevip',
    async links({ title, season, episode }, { signal, log, cached, time }) {
      const page = await cached(`page:${title.imdb}`, 'page', async () => {
        const found = await time('search', () => findPage((url) => get(url, signal), title));
        if (!found) log({ msg: 'serialevip: no match', title: title.title, original: title.original, year: title.year });
        return found;
      });
      const id = newsIdOf(page);
      if (!id) return [];
      // one playlist holds every episode: cached per title, parsed per request; the title page states the release quality
      const [tree, quality] = await Promise.all([
        cached(`links:${id}`, 'links', async () => {
          const body = await time('links', () => get(`${BASE}/engine/ajax/controller.php?mod=playlists&news_id=${id}&xfield=pl`, signal));
          return String(JSON.parse(body).response ?? '');
        }),
        // own 2 s: a hanging title page must not cost the links
        cached(`quality:${id}`, 'links', async () => pageQuality(await get(page, AbortSignal.any([signal, AbortSignal.timeout(2000)])))).catch(
          (e) => (log({ msg: 'serialevip: title page failed', page, error: String(e) }), ''),
        ),
      ]);
      // owner: a concrete page quality (CAM/TS/Kino, 720p…) beats the KVS file label; `HD` says nothing
      const links = parsePlaylist(tree, season, episode).map((l) => (quality && l.quality !== 'cam' ? { ...l, quality } : l));
      if (!links.length) log(season === undefined ? { msg: 'serialevip: empty playlist', news_id: id } : { msg: 'serialevip: no such episode', news_id: id, season, episode });
      return links;
    },
  };
}
