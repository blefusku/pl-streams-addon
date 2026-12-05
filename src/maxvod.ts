import { isIP } from 'node:net';
import type { Title } from './tmdb.ts';
import { hostOf, type Link, type Source } from './source.ts';
import { UA } from './direct.ts';
import { norm } from './zaluknij.ts';
import { decode } from './serialevip.ts';

const BASE = 'https://maxvod.tv';
/** Movie pages read for their IMDb id (same name, year ±1). */
const MAX_PAGE_CANDIDATES = 3;
/** `langKey` → addon version; the rest (`polski`) is `PL`; `oryginal` (original audio, no PL) is dropped. */
const VERSIONS: Record<string, string> = { lektor: 'Lektor PL', dubbing: 'Dubbing PL', napisy: 'Napisy PL' };
// mirrors serve the same video ids (myvidplay.com and doodstream.com both redirect to playmogo.com, vidmoly.net to vidmoly.biz; 2026-12-05)
const ALIASES: Record<string, string> = { 'myvidplay.com': 'doodstream.com', 'playmogo.com': 'doodstream.com', 'vidmoly.biz': 'vidmoly.net' };

type Src = { uuid: string; quality: string | null; mediaType: string; langKey: string; variant?: string };

/** Search cards: `<a href="/movie|series/{slug}">`, poster `alt="PL / Original"`, then the year in a `<span>`. */
function parseSearch(html: string) {
  return [...html.matchAll(/<a href="\/(movie|series)\/([\w-]+)"[\s\S]*?alt="([^"]*)"[\s\S]*?<\/a>/g)].map(([card, type, slug, alt]) => ({
    path: `${type}/${slug}`,
    type,
    year: Number(card.match(/>(\d{4})<\/span>/)?.[1]) || 0,
    names: decode(alt).split(' / ').map(norm),
  }));
}

/**
 * Page path (`movie/{slug}`, `series/{slug}`) of a TMDB title: search by PL title, then original; same type and name,
 * year ±1 (card year; slugs lie: `diuna-dune-1984` is the 2021 film), nearest first. A movie page must name the title's
 * IMDb id or none; series pages name no id. '' when nothing matches.
 * shortcut: first result page only (24 cards, substring search), enough for titles of a few words.
 */
async function findPage(get: (url: string) => Promise<string>, t: Title): Promise<string> {
  const wanted = new Set([t.title, t.original].map(norm).filter(Boolean));
  const near = (y: number) => !t.year || !y || Math.abs(y - t.year) <= 1;
  for (const q of new Set([t.title, t.original])) {
    const cards = parseSearch(await get(`${BASE}/search?q=${encodeURIComponent(q)}`))
      .filter((c) => c.type === t.type && c.names.some((n) => wanted.has(n)) && near(c.year))
      .sort((a, b) => Math.abs(a.year - t.year) - Math.abs(b.year - t.year));
    if (t.type === 'series') {
      if (cards[0]) return cards[0].path;
      continue;
    }
    const candidates = cards.slice(0, MAX_PAGE_CANDIDATES);
    const pages = await Promise.all(candidates.map((c) => get(`${BASE}/${c.path}`)));
    const ids = pages.map((p) => p.match(/imdb\.com\/title\/(tt\d+)/)?.[1]);
    const hit = candidates.find((_, i) => ids[i] === t.imdb) ?? candidates.find((_, i) => pages[i] && !ids[i]); // '' = page gone (404)
    if (hit) return hit.path;
  }
  return '';
}

/** maxvod.tv: HTML search, `const SOURCES` on the player page, embeds behind `/player/play/{uuid}` redirects. */
export function maxvod(f: typeof fetch): Source {
  // the player and its redirects answer 302 to /login without a maxvod Referer; throttle: 429 + Retry-After 10 after ~50 requests in 3 s
  const init = (signal: AbortSignal): RequestInit => ({
    headers: { 'user-agent': UA, referer: `${BASE}/` },
    redirect: 'manual',
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  /** Page HTML; '' on 404. */
  async function get(url: string, signal: AbortSignal) {
    const res = await f(url, init(signal));
    const body = await res.text();
    if (res.status === 404) return '';
    if (!res.ok || body.includes('Zbyt wiele żądań')) throw new Error(`maxvod ${new URL(url).pathname}: HTTP ${res.status}`);
    return body;
  }
  /** Hosting embed a source redirects to, without maxvod's `md5`/`expires` query; mirrors renamed. '' for a dead or broken source. */
  async function embed(s: Src, signal: AbortSignal) {
    const path = `/player/play/${s.uuid}${s.variant === 'original' ? '?original=1' : ''}`;
    const res = await f(BASE + path, init(signal));
    await res.body?.cancel();
    const location = res.headers.get('location');
    if (res.status === 404) return '';
    const url = new URL(location ?? '', BASE);
    // a redirect home (/login: Referer refused) or the throttle fails the whole list: thrown, not cached
    if (res.status === 429 || (res.status === 302 && url.hostname === 'maxvod.tv')) throw new Error(`maxvod ${path}: HTTP ${res.status} ${location ?? ''}`);
    if (res.status !== 302) return ''; // one broken source drops only its own link
    url.search = '';
    url.hostname = ALIASES[url.hostname] ?? url.hostname;
    return url.href;
  }

  return {
    name: 'maxvod',
    async links({ title, season, episode }, { signal, log, cached, time }) {
      const page = await cached(`page:${title.imdb}`, 'page', async () => {
        const found = await time('search', () => findPage((url) => get(url, signal), title));
        if (!found) log({ msg: 'maxvod: no match', title: title.title, original: title.original, year: title.year });
        return found;
      });
      if (!page) return [];
      // the series player takes the episode as a query; one it lacks it silently swaps for S01E01
      const player = season === undefined ? `/player/${page.slice('movie/'.length)}` : `/player/${page}?sezon=${season}&odcinek=${episode}`;
      return cached(`links:${player}`, 'links', async () => {
        const html = await time('links', () => get(BASE + player, signal));
        const served = html.match(/const EP_SEZON\s*=\s*(\d+);\s*const EP_ODCINEK\s*=\s*(\d+);/);
        if (season !== undefined && (Number(served?.[1]) !== season || Number(served?.[2]) !== episode)) {
          log({ msg: 'maxvod: no such episode', page, season, episode });
          return [];
        }
        const sources: Src[] = JSON.parse(html.match(/const SOURCES\s*=\s*(\[.*\]);/)?.[1] ?? '[]');
        // `video` sources are the site's own CDN: its mp4s answer 403 without a maxvod Referer, which players cannot send
        const embeds = sources.filter((s) => s.mediaType === 'iframe' && s.langKey !== 'oryginal');
        if (!sources.length) log({ msg: 'maxvod: no sources on page (HTML changed?)', page: player });
        const urls = await time('links', () => Promise.all(embeds.map((s) => embed(s, signal))));
        return embeds.flatMap((s, i): Link[] => {
          const hosting = hostOf(urls[i]);
          // an iframe straight to the CDN (bare IP) needs the Referer too
          if (!hosting || isIP(hosting)) return [];
          const quality = s.quality === 'HD' ? '720p' : (s.quality ?? ''); // Wysoka / Średnia / NNNp: the app maps them
          return [{ embedUrl: urls[i], hosting, version: VERSIONS[s.langKey] ?? 'PL', quality, service: 'maxvod' }];
        });
      });
    },
  };
}
