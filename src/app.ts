import type { IncomingMessage, ServerResponse } from 'node:http';
import { decryptConfig, encryptConfig, SOURCES } from './config.ts';
import { cloudflareClient } from './cloudflare.ts';
import { findTitle } from './tmdb.ts';
import { zaluknijMovieLinks, type Link } from './zaluknij.ts';
import { extract, extractorFor } from './mediaflow.ts';

export type Env = {
  SECRET_KEY: string;
  TMDB_API_KEY: string;
  MEDIAFLOW_URL: string;
  /** Base URL players use to reach MediaFlow; defaults to MEDIAFLOW_URL. */
  MEDIAFLOW_PUBLIC_URL?: string;
  MEDIAFLOW_PASSWORD: string;
  BYPARR_URL: string;
  DATA_DIR: string;
};
export type Log = (entry: Record<string, unknown>) => void;
export type Deps = { env: Env; fetch: typeof fetch; log: Log; extractTimeoutMs?: number };

const MANIFEST = {
  id: 'pl.streams',
  version: '0.1.0',
  name: 'PL Streams',
  description: 'Streams from Polish sites (zaluknij.cc) through MediaFlow Proxy',
  resources: ['stream'],
  types: ['movie', 'series'],
  idPrefixes: ['tt'],
  catalogs: [],
  behaviorHints: { configurable: true },
};

const VERSIONS: Record<string, string> = { Lektor: 'Lektor PL', Polski: 'PL', Dubbing: 'Dubbing PL', Napisy: 'Napisy PL' };
const QUALITIES: Record<string, string> = { wysoka: '720p', 'średnia': '720p', niska: 'CAM' };

function toStream(l: Link, url: string) {
  const version = VERSIONS[l.version] ?? l.version;
  const quality = QUALITIES[l.quality.toLowerCase()] ?? 'SD';
  return {
    name: `PL Streams\n${quality}`,
    description: [version, quality, l.service, l.hosting].join(' · '),
    url,
    behaviorHints: { bingeGroup: `plstreams-${l.service}-${version}-${l.hosting}` },
  };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function createApp(deps: Deps) {
  const { env, log } = deps;
  const zget = cloudflareClient({ fetch: deps.fetch, byparrUrl: env.BYPARR_URL, dataDir: env.DATA_DIR, log, siteUrl: 'https://zaluknij.cc/' });
  const mf = {
    fetch: deps.fetch,
    url: env.MEDIAFLOW_URL,
    publicUrl: env.MEDIAFLOW_PUBLIC_URL || env.MEDIAFLOW_URL,
    password: env.MEDIAFLOW_PASSWORD,
    timeoutMs: deps.extractTimeoutMs ?? 3000,
  };

  async function movieStreams(imdb: string) {
    const title = await findTitle(deps.fetch, env.TMDB_API_KEY, imdb);
    if (!title) return log({ msg: 'tmdb: unknown id', imdb }), [];
    if (title.type !== 'movie') return log({ msg: 'tmdb: type mismatch', imdb, requested: 'movie', found: title.type }), [];
    if (!title.year) log({ msg: 'tmdb: unknown year, matching by title only', imdb });
    const { page, links } = await zaluknijMovieLinks(zget, title);
    if (!page) return log({ msg: 'zaluknij: no match', imdb, title: title.title, original: title.original, year: title.year }), [];
    if (!links.length) log({ msg: 'zaluknij: no links on page (HTML changed?)', imdb, page });
    const unique = [...new Map(links.map((l) => [l.embedUrl, l])).values()];
    const skipped = unique.filter((l) => !extractorFor(l)).map((l) => l.hosting);
    if (skipped.length) log({ msg: 'no extractor, skipped', imdb, hostings: skipped });
    const results = await Promise.allSettled(unique.filter(extractorFor).map(async (l) => toStream(l, await extract(mf, l))));
    for (const r of results) if (r.status === 'rejected') log({ msg: 'extract failed', imdb, error: String(r.reason) });
    return results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  }

  async function streams(type: string, id: string, sources: string[]) {
    // shortcut: series (tt…:S:E) come in PLS-4
    if (type !== 'movie' || !sources.includes('zaluknij') || !/^tt\d+$/.test(id)) return [];
    try {
      return await movieStreams(id);
    } catch (e) {
      log({ msg: 'stream lookup failed', id, error: String(e) });
      return [];
    }
  }

  function configurePage(req: IncomingMessage, url: URL) {
    const chosen = url.searchParams.getAll('sources');
    const proto = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0].trim();
    const manifest = chosen.length
      ? `${proto}://${req.headers.host}/${encryptConfig({ sources: chosen.filter((s) => SOURCES.includes(s)) }, env.SECRET_KEY)}/manifest.json`
      : '';
    const boxes = SOURCES.map((s) => `<label><input type="checkbox" name="sources" value="${s}" checked> ${s}</label>`).join('<br>');
    return `<!DOCTYPE html><html lang="pl"><meta charset="utf-8"><title>PL Streams</title>
<h1>PL Streams</h1><form method="get" action="/configure">${boxes}<br><button>Generuj URL</button></form>
${manifest ? `<p>URL manifestu:</p><p><code>${esc(manifest)}</code></p><p><a href="${esc(manifest.replace(/^https?/, 'stremio'))}">Zainstaluj w Stremio</a></p>` : ''}</html>`;
  }

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    const send = (status: number, body: unknown, type = 'application/json') => {
      res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'access-control-allow-origin': '*' });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    if (url.pathname === '/' || url.pathname === '/configure' || /^\/[^/]+\/configure$/.test(url.pathname))
      return send(200, configurePage(req, url), 'text/html');
    if (url.pathname === '/manifest.json') return send(200, MANIFEST);
    const m = url.pathname.match(/^\/([^/]+)\/(manifest\.json|stream\/(movie|series)\/([^/]+)\.json)$/);
    if (!m) return send(404, { error: 'Not found' });
    const cfg = decryptConfig(m[1], env.SECRET_KEY);
    if (!cfg) return send(400, { error: 'Invalid or corrupted config in the URL. Generate a new one at /configure.' });
    if (m[2] === 'manifest.json') return send(200, MANIFEST);
    return send(200, { streams: await streams(m[3], decodeURIComponent(m[4]), cfg.sources) });
  }

  return (req: IncomingMessage, res: ServerResponse) => {
    route(req, res).catch((err) => {
      deps.log({ msg: 'request failed', url: req.url, error: String(err) });
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"streams":[]}');
    });
  };
}
