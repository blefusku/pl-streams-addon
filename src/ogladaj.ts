import type { Title } from './tmdb.ts';
import { hostOf, type Link, type Source } from './source.ts';
import { UA } from './direct.ts';

const BASE = 'https://ogladaj.cc';
/** Search hits whose page is read: an id search matches substrings (`tt626385` finds tt6263850), so hits are checked. */
const MAX_CANDIDATES = 3;

/** DLE full-text search: it also covers hidden fields that hold the IMDb and TMDB ids. */
const searchUrl = (q: string) => `${BASE}/index.php?do=search&subaction=search&story=${encodeURIComponent(q)}`;
const cardUrls = (html: string) => [...html.matchAll(/class="movie-title" href="([^"]+)"/g)].map(([, url]) => url);
/** The only id a film page shows: the English `autoembed.pro` tab names the IMDb id (sometimes the TMDB id, rarely junk). */
const pageId = (html: string) => html.match(/autoembed\.pro\/embed\/movie\/([^"/]+)/)?.[1] ?? '';

/** Film page of a TMDB movie: IMDb id search, then TMDB id search; a hit counts only if its page names the same id. */
export async function findPage(get: (url: string) => Promise<string>, t: Title): Promise<{ url: string; html: string }> {
  const ids = [t.imdb, String(t.tmdb)];
  for (const q of ids.filter(Boolean)) {
    const urls = cardUrls(await get(searchUrl(q))).slice(0, MAX_CANDIDATES);
    const pages = await Promise.all(urls.map(get));
    const i = pages.findIndex((html) => ids.includes(pageId(html)));
    if (i >= 0) return { url: urls[i], html: pages[i] };
  }
  return { url: '', html: '' };
}

/**
 * Player tabs (`<span>` labels) pair with the `iframe`s in order. Tab names say little (`Mono` is often a dub, `Vito` a
 * dead own player), so the version comes from the page's `lek` field; only a `Dubbing` tab is sure. `EN` is dropped.
 */
function parseLinks(html: string): Link[] {
  const tabs = [...(html.match(/tabs-block__select[\s\S]*?page__complaint/)?.[0] ?? '').matchAll(/<span>([^<]*)<\/span>/g)].map(([, l]) => l.trim());
  const lek = html.match(/class="Dubling">(.*)<\/span>/)?.[1].replace(/<[^>]+>/g, '') ?? '';
  const labels = `${lek} ${html.match(/class="hd">(.*)<\/span>/)?.[1].replace(/<[^>]+>/g, '') ?? ''}`;
  const version = /lektor[ -]?ai/i.test(lek) ? 'Lektor PL AI' : /lektor|ivo/i.test(lek) ? 'Lektor PL' : /dubbing/i.test(lek) ? 'Dubbing PL' : 'PL';
  const quality = /\bcam\b|\bts\b|kino/i.test(labels) ? 'cam' : '';
  return [...html.matchAll(/tabs-block__content[^>]*>\s*<iframe src="([^"]+)"/g)].flatMap(([, src], i) => {
    if (tabs[i] === 'EN') return [];
    // csst.online and fsst.online 301 to the same KVS (incvideo1.online); secvideo1.online serves the same ids without the hop
    const kvs = src.match(/^https:\/\/[cf]sst\.online\/embed\/(\d+)\//)?.[1];
    const embedUrl = kvs ? `https://secvideo1.online/embed/${kvs}/` : src;
    const hosting = hostOf(embedUrl);
    return hosting ? [{ embedUrl, hosting, version: tabs[i] === 'Dubbing' ? 'Dubbing PL' : version, quality, service: 'ogladaj' }] : [];
  });
}

/** ogladaj.cc (DLE, movies only; its series menu links to seriale.vip): plain requests, no cookies or challenge (2026-12-05). */
export function ogladaj(f: typeof fetch): Source {
  async function get(url: string, signal: AbortSignal) {
    const res = await f(url, { headers: { 'user-agent': UA }, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
    if (!res.ok) throw new Error(`ogladaj ${new URL(url).pathname}: HTTP ${res.status}`);
    return res.text();
  }

  return {
    name: 'ogladaj',
    async links({ title }, { signal, log, cached, time }) {
      if (title.type !== 'movie') return [];
      let html = ''; // the lookup already read the page: a links cache miss right after it needs no second request
      const page = await cached(`page:${title.imdb}`, 'page', async () => {
        const found = await time('search', () => findPage((url) => get(url, signal), title));
        if (!found.url) log({ msg: 'ogladaj: no match', title: title.title, imdb: title.imdb, tmdb: title.tmdb });
        html = found.html;
        return found.url;
      });
      if (!page) return [];
      return cached(`links:${page}`, 'links', async () => parseLinks(html || (await time('links', () => get(page, signal)))));
    },
  };
}
