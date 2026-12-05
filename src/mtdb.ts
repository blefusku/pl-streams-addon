import { hostOf, type Ctx, type Link, type Query } from './source.ts';

export type Video = { src: string; quality: string | null; language_type?: string | null; category?: string; name?: string | null };

/**
 * A site on the MTDb script (Vebto, Laravel): JSON API searched by PL then original title, matched by `imdb_id`;
 * `videos[]` of `titlePage` / `episodePage` become links. `api` GETs a path under `/api/v1/` (null on 404, throws otherwise):
 * each site opens the API its own way. `link` maps a video to the addon's version and quality, or null to drop it.
 */
export function mtdb<C extends Ctx = Ctx>(site: {
  name: string;
  searchLoader: string;
  api: (path: string, ctx: C) => Promise<any>;
  link: (v: Video) => Pick<Link, 'version' | 'quality'> | null;
}): { name: string; links: (q: Query, ctx: C) => Promise<Link[]> } {
  const { name, api } = site;
  return {
    name,
    async links({ title, season, episode }, ctx) {
      const { log, cached, time } = ctx;
      const id = await cached(`page:${title.imdb}`, 'page', async () => {
        for (const q of new Set([title.title, title.original])) {
          const found = await time('search', () => api(`search/${encodeURIComponent(q)}?loader=${site.searchLoader}`, ctx));
          const hit = found?.results?.find((r: { imdb_id?: string }) => r.imdb_id === title.imdb);
          if (hit) return Number(hit.id);
        }
        log({ msg: `${name}: no match`, title: title.title, original: title.original, imdb: title.imdb });
        return 0;
      });
      if (!id) return [];
      const path = season === undefined ? `titles/${id}?loader=titlePage` : `titles/${id}/seasons/${season}/episodes/${episode}?loader=episodePage`;
      return cached(`links:${path}`, 'links', async () => {
        const page = await time('links', () => api(path, ctx));
        if (!page) log({ msg: `${name}: not found`, path });
        const videos: Video[] = (season === undefined ? page?.title : page?.episode)?.videos ?? [];
        return videos.flatMap((v): Link[] => {
          const hosting = hostOf(v.src);
          // trailers, clips, featurettes out; a video without `category` counts as full
          const l = hosting && (v.category ?? 'full') === 'full' && site.link(v);
          return l ? [{ embedUrl: v.src, hosting, ...l, service: name }] : [];
        });
      });
    },
  };
}
