import type { IncomingMessage, ServerResponse } from 'node:http';
import { decryptConfig, encryptConfig, SOURCES } from './config.ts';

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

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function createApp(deps: Deps) {
  const { env } = deps;

  function configurePage(req: IncomingMessage, url: URL) {
    const chosen = url.searchParams.getAll('sources');
    const proto = req.headers['x-forwarded-proto'] ?? 'http';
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
    return send(200, { streams: [] });
  }

  return (req: IncomingMessage, res: ServerResponse) => {
    route(req, res).catch((err) => {
      deps.log({ msg: 'request failed', url: req.url, error: String(err) });
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"streams":[]}');
    });
  };
}
