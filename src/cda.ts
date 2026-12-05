import type { Title } from './tmdb.ts';
import type { Link, Source } from './source.ts';
import { UA } from './direct.ts';
import { norm } from './zaluknij.ts';

const API = 'https://api.cda.pl';
/** Uploads offered per title: each one costs an API call at /stream time. */
const MAX_LINKS = 3;
/** Shorter uploads are trailers, reviews, clips. */
const MIN_MOVIE_SECONDS = 40 * 60;
const JUNK = /\b(zwiastun|trailer|teaser|recenzja|parodia|fan edit|making of)\b/;
/** Upload title words that say nothing about the title: version, quality, "cały film". */
const NOISE = /^(lektor|napisy|dubbing|dub|pl|polski|film|caly|cala|online|hd|fullhd|remaster(ed)?|original|oryginal|wersja|bdrip|\d{3,4}p)$/;
const YEAR = /^(19|20)\d{2}$/;

type Hit = { id: string; title: string; duration: number; quality: string; premium: boolean; premium_free: boolean };

/** GET from the mobile app API: `Accept` alone opens it (no token), without it 401 (checked 2026-12-05). */
async function api(f: typeof fetch, path: string, signal?: AbortSignal): Promise<any> {
  const headers = { accept: 'application/vnd.cda.public+json', 'user-agent': UA };
  const res = await f(API + path, { headers, signal: signal && AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
  if (res.status === 404) return (await res.body?.cancel(), null);
  if (!res.ok) throw new Error(`cda ${path.split('?')[0]}: HTTP ${res.status}`);
  return res.json();
}

const versionOf = (title: string) => {
  const t = norm(title);
  if (/\blektor\b/.test(t)) return 'Lektor PL';
  if (/\bdub(bing)?\b/.test(t)) return 'Dubbing PL';
  return /\bnapisy\b/.test(t) ? 'Napisy PL' : 'PL';
};

/**
 * Whether an upload title names the wanted title: user uploads, so a strict rule. Tags `[…]`, years and noise words go
 * (unless the title has them); what is left, or one part between `/`, ` - `, `|`, must equal the PL or original title or
 * both joined ("Brigsby Bear Miś Brigsby"). A movie with a stated year off by more than 1 is rejected; an episode needs
 * `SxxEyy` and the series name before it.
 */
export function matches(upload: string, t: Title, season?: number, episode?: number): boolean {
  const names = [...new Set([t.title, t.original].map(norm).filter(Boolean))];
  const own = new Set(names.join(' ').split(' '));
  const words = (s: string) => norm(s).split(' ').filter((w) => own.has(w) || !(NOISE.test(w) || YEAR.test(w)));
  let raw = upload.replace(/\[[^\]]*\]/g, ' ');
  if (JUNK.test(norm(raw))) return false;
  if (season === undefined) {
    const years = norm(raw).split(' ').filter((w) => YEAR.test(w) && !own.has(w)).map(Number);
    if (t.year && years.length && !years.some((y) => Math.abs(y - t.year) <= 1)) return false;
  } else {
    const at = raw.match(/\bS0*(\d+) ?E0*(\d+)\b/i);
    if (!at || Number(at[1]) !== season || Number(at[2]) !== episode) return false;
    raw = raw.slice(0, at.index);
  }
  const wanted = new Set([...names, ...(names.length === 2 ? [`${names[0]} ${names[1]}`, `${names[1]} ${names[0]}`] : [])]);
  return [raw, ...raw.split(/\/| - |\|/)].some((part) => wanted.has(words(part).join(' ')));
}

/** cda.pl: user uploads found by the app API search; a link is the stable video page, resolved at play time. */
export function cda(f: typeof fetch): Source {
  return {
    name: 'cda',
    async links({ title, season, episode }, { signal, log, cached, time, usable }) {
      if (!usable('cda.pl')) return [];
      const tag = season === undefined ? String(title.year || '') : `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
      return cached(`links:${title.imdb}:${tag}`, 'links', async () => {
        const queries = [...new Set([title.title, title.original].filter(Boolean))].map((n) => `${n} ${tag}`.trim());
        const found = await time('search', () => Promise.all(queries.map((q) => api(f, `/video/search?query=${encodeURIComponent(q)}&page=1&limit=40`, signal))));
        const hits = new Map<string, Hit>(found.flatMap((r) => r?.data ?? []).map((h: Hit) => [h.id, h]));
        const ok = [...hits.values()].filter(
          (h) => (!h.premium || h.premium_free) && (season !== undefined || h.duration >= MIN_MOVIE_SECONDS) && matches(h.title, title, season, episode),
        );
        if (!ok.length) log({ msg: 'cda: no match', title: title.title, original: title.original, year: title.year, tag, hits: hits.size });
        return ok
          .sort((a, b) => (parseInt(b.quality) || 0) - (parseInt(a.quality) || 0))
          .slice(0, MAX_LINKS)
          .map((h): Link => ({ embedUrl: `https://www.cda.pl/video/${h.id}`, hosting: 'cda.pl', version: versionOf(h.title), quality: h.quality ?? '', service: 'cda' }));
      });
    },
  };
}

/**
 * Video id → HLS master with every free quality (the player picks; free uploads reach 1080p). The URL carries a
 * secure-link token valid ~6 h; it plays from any IP and with any User-Agent but curl's, no Referer or cookie
 * (checked 2026-12-05). Premium-only videos have no manifest.
 */
export async function cdaStream(f: typeof fetch, embedUrl: string, signal?: AbortSignal): Promise<string> {
  const id = new URL(embedUrl).pathname.split('/').filter(Boolean).pop()!;
  const video = (await api(f, `/video/${id}`, signal))?.video;
  if (!video) throw new Error(`cda: video ${id} not found`);
  const url = video.quality_adaptive?.manifest_h264_hls || video.quality_adaptive?.manifest_apple;
  if (!url) throw new Error(video.premium && !video.premium_free ? `cda: video ${id} is premium only` : `cda: no stream for video ${id}`);
  return url;
}
