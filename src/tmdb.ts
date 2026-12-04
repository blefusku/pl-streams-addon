/** year is 0 when TMDB has no date. */
export type Title = { type: 'movie' | 'series'; title: string; original: string; year: number; imdb: string; tmdb: number };

/** IMDb id → PL title, original title and year (TMDB v3 find, pl-PL). Null when TMDB does not know it. */
export async function findTitle(fetch: typeof globalThis.fetch, apiKey: string, imdb: string, signal?: AbortSignal): Promise<Title | null> {
  const url = `https://api.themoviedb.org/3/find/${encodeURIComponent(imdb)}?external_source=imdb_id&language=pl-PL&api_key=${apiKey}`;
  const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(3000)]) : AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`TMDB find ${imdb}: HTTP ${res.status}`);
  const j = await res.json();
  const m = j.movie_results?.[0];
  const t = j.tv_results?.[0];
  if (m) return { type: 'movie', title: m.title, original: m.original_title, year: Number(m.release_date?.slice(0, 4)) || 0, imdb, tmdb: m.id };
  if (t) return { type: 'series', title: t.name, original: t.original_name, year: Number(t.first_air_date?.slice(0, 4)) || 0, imdb, tmdb: t.id };
  return null;
}
