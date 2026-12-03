import type { Title } from './tmdb.ts';

export type Link = { embedUrl: string; hosting: string; version: string; quality: string; service: string };

const BASE = 'https://zaluknij.cc';
const norm = (s: string) => s.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** Search tiles: `<a href=".../film/{slug}-{year}" title="PL / Original" class="clearfix item">`. */
function parseSearch(html: string) {
  return [...html.matchAll(/<a href="([^"]+\/film\/[^"]+-(\d{4}))" title="([^"]*)" class="clearfix item">/g)].map(([, url, year, title]) => ({
    url,
    year: Number(year),
    names: title.split(' / ').map(norm),
  }));
}

/** `#link-list` rows: label, hosting (`data-iframe` = base64 JSON `{src}`), version, quality, … */
function parseLinks(html: string): Link[] {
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

/** Movie links for a TMDB title: search by PL title, then original; same name, year ±1, nearest year wins (no year: first name match). */
export async function zaluknijMovieLinks(get: (url: string) => Promise<string>, t: Title): Promise<{ page?: string; links: Link[] }> {
  const wanted = new Set([norm(t.title), norm(t.original)]);
  for (const q of new Set([t.title, t.original])) {
    const tiles = parseSearch(await get(`${BASE}/wyszukiwarka?phrase=${encodeURIComponent(q)}`));
    const best = tiles
      .filter((x) => x.names.some((n) => wanted.has(n)) && (!t.year || Math.abs(x.year - t.year) <= 1))
      .sort((a, b) => Math.abs(a.year - t.year) - Math.abs(b.year - t.year))[0];
    if (best) return { page: best.url, links: parseLinks(await get(best.url)) };
  }
  return { links: [] };
}
