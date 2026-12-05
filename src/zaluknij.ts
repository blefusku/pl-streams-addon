import type { Title } from './tmdb.ts';
import type { Link, Source } from './source.ts';

const BASE = 'https://zaluknij.cc';
/** Same-name series whose pages are fetched to read the year. */
const MAX_SERIES_CANDIDATES = 5;
export const norm = (s: string) => s.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** Search tiles: `<a href=".../film/{slug}-{year}" title="PL / Original" class="clearfix item">`; series URLs `/serial-online/{id}/{slug}` carry no year. */
function parseSearch(html: string) {
  return [...html.matchAll(/<a href="([^"]+\/(film|serial-online)\/[^"]+)" title="([^"]*)" class="clearfix item">/g)].map(([, url, kind, title]) => ({
    url,
    type: kind === 'film' ? 'movie' : 'series',
    year: Number(url.match(/-(\d{4})$/)?.[1]) || 0,
    names: title.split(' / ').map(norm),
  }));
}

/** `#link-list` rows: label, hosting (`data-iframe` = base64 JSON `{src}`), version, quality, … */
export function parseLinks(html: string): Link[] {
  const table = html.match(/<div id="link-list"[\s\S]*?<\/table>/)?.[0] ?? '';
  return [...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].flatMap(([, row]) => {
    const frame = row.match(/data-iframe="([^"]+)"/)?.[1];
    const tds = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]));
    if (!frame || tds.length < 4) return [];
    try {
      const embedUrl = String(JSON.parse(Buffer.from(frame, 'base64').toString()).src);
      return [{ embedUrl, hosting: new URL(embedUrl).hostname.replace(/^www\./, ''), version: tds[2], quality: tds[3], service: 'zaluknij' }];
    } catch {
      return [];
    }
  });
}

/**
 * zaluknij page of a TMDB title: search by PL title, then original; same type and name, year ±1, nearest year
 * wins (no year: first name match). Series pages are fetched to read the year; `html` is the chosen page if fetched.
 */
export async function findPage(get: (url: string) => Promise<string>, t: Title): Promise<{ url: string; html?: string } | undefined> {
  const wanted = new Set([norm(t.title), norm(t.original)]);
  for (const q of new Set([t.title, t.original])) {
    const tiles = parseSearch(await get(`${BASE}/wyszukiwarka?phrase=${encodeURIComponent(q)}`)).filter(
      (x) => x.type === t.type && x.names.some((n) => wanted.has(n)),
    );
    if (!t.year) {
      if (tiles[0]) return { url: tiles[0].url };
      continue;
    }
    const found: { url: string; year: number; html?: string }[] =
      t.type === 'series'
        ? await Promise.all(
            tiles.slice(0, MAX_SERIES_CANDIDATES).map(async (x) => {
              const html = await get(x.url);
              return { url: x.url, html, year: Number(html.match(/Rok Produkcji:<\/li>\s*<li>(\d{4})/)?.[1]) || 0 };
            }),
          )
        : tiles;
    const best = found.filter((x) => Math.abs(x.year - t.year) <= 1).sort((a, b) => Math.abs(a.year - t.year) - Math.abs(b.year - t.year))[0];
    if (best) return { url: best.url, html: best.html };
  }
}

/** `#episode-list` link labelled `[sNNeNN]` for the given season and episode. */
export function episodeUrl(seriesHtml: string, season: number, episode: number): string | undefined {
  const list = seriesHtml.match(/id="episode-list"[\s\S]*/)?.[0] ?? '';
  return [...list.matchAll(/<a href="([^"]+)">\[s(\d+)e(\d+)\]/g)].find(([, , s, e]) => Number(s) === season && Number(e) === episode)?.[1];
}

/** zaluknij.cc as a source; `request` is the Cloudflare client (the site sits behind a challenge). */
export function zaluknij(request: (url: string, init: { signal?: AbortSignal }) => Promise<Response>): Source {
  return {
    name: 'zaluknij',
    async links({ title, season, episode }, { signal, log, cached, time }) {
      const fetchPage = async (url: string) => {
        const res = await request(url, { signal });
        if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
        return res.text();
      };
      const page = await cached(`page:${title.imdb}`, 'page', async () => {
        const found = await time('search', () => findPage(fetchPage, title));
        if (!found) log({ msg: 'zaluknij: no match', title: title.title, original: title.original, year: title.year });
        return found;
      });
      if (!page) return [];
      const fresh = page.html; // series page HTML when the search just fetched it; used once,
      delete page.html; // then dropped so the 30-day cache keeps the URL only
      const linksUrl =
        season === undefined
          ? page.url
          : await cached(`episode:${page.url}:${season}:${episode}`, 'links', async () => {
              const url = episodeUrl(fresh ?? (await time('links', () => fetchPage(page.url))), season, episode!) ?? '';
              if (!url) log({ msg: 'zaluknij: no such episode', page: page.url });
              return url;
            });
      if (!linksUrl) return [];
      return cached(`links:${linksUrl}`, 'links', async () => {
        const links = parseLinks(await time('links', () => fetchPage(linksUrl)));
        if (!links.length) log({ msg: 'zaluknij: no links on page (HTML changed?)', page: linksUrl });
        return links;
      });
    },
  };
}
