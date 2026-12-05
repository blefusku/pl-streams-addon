import type { Embed, Link } from './source.ts';

/** Embed hostname → MediaFlow extractor (from the PLS-2 spike). Hostings not listed have no working extractor. */
const EXTRACTORS: Record<string, string> = {
  'voe.sx': 'Voe',
  'doodstream.com': 'Doodstream',
  // lulustream.com: skipped until PLS-6. FileLions extracts, but the CDN answers 403 to MediaFlow light
  // (with any Referer) while plain curl with the same UA gets 200.
  'vidmoly.net': 'Vidmoly',
  'vidmoly.me': 'Vidmoly',
  'vidoza.net': 'Vidoza',
  // streamtape.com: a direct extractor in direct.ts (direct wins over MediaFlow, a second row would only show twice on /configure)
};
export const MEDIAFLOW_HOSTS = Object.keys(EXTRACTORS);
export const extractorFor = (l: Pick<Link, 'hosting'>) => EXTRACTORS[l.hosting];

/** mediaflow-proxy-light names the endpoint instead of returning `mediaflow_proxy_url`. */
const ENDPOINTS: Record<string, string> = { hls_manifest_proxy: '/proxy/hls/manifest.m3u8', proxy_stream_endpoint: '/proxy/stream' };

type Opts = { fetch: typeof fetch; url: string; publicUrl: string; password: string; timeoutMs: number };

/**
 * Resolves an embed to a playable MediaFlow proxy URL. The password goes as the `api_password` query parameter:
 * mediaflow-proxy-light accepts no header, and the player URL must carry it the same way.
 */
export async function extract(o: Opts, l: Embed, signal?: AbortSignal): Promise<string> {
  const q = new URLSearchParams({ host: extractorFor(l), d: l.embedUrl, redirect_stream: 'false', api_password: o.password });
  // one per-link budget for extraction and the liveness probe
  const budget = signal ? AbortSignal.any([signal, AbortSignal.timeout(o.timeoutMs)]) : AbortSignal.timeout(o.timeoutMs);
  const res = await o.fetch(`${o.url}/extractor/video?${q}`, { signal: budget });
  if (!res.ok) throw new Error(`MediaFlow ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  const path = j.mediaflow_proxy_url ? new URL(j.mediaflow_proxy_url).pathname : ENDPOINTS[j.mediaflow_endpoint];
  if (!path) throw new Error(`MediaFlow: unknown endpoint ${j.mediaflow_endpoint}`);
  const out = new URL(path, o.url);
  out.searchParams.set('api_password', o.password);
  out.searchParams.set('d', j.destination_url);
  for (const [k, v] of Object.entries(j.request_headers ?? {})) out.searchParams.set(`h_${k}`, String(v));
  if (path === '/proxy/stream') {
    // some doodstream links hang or hit Turnstile: drop them unless the first byte comes in time
    const probe = await o.fetch(out, { headers: { range: 'bytes=0-0' }, signal: budget });
    await probe.body?.cancel();
    if (!probe.ok) throw new Error(`MediaFlow probe ${probe.status}`);
  }
  return o.publicUrl.replace(/\/$/, '') + out.pathname + out.search; // concatenated: publicUrl may carry a subpath (/mf)
}

/** Lazy mode: the player hits MediaFlow, which extracts on play and redirects to the stream. */
export function lazyUrl(o: Opts, l: Link): string {
  return `${o.publicUrl}/extractor/video?${new URLSearchParams({ host: extractorFor(l), d: l.embedUrl, redirect_stream: 'true', api_password: o.password })}`;
}

/** Player URL that streams `url` through MediaFlow, so it is fetched from MediaFlow's IP; HLS (`.m3u8`) via the manifest proxy, else Range passes through. */
export function proxyUrl(o: Opts, url: string): string {
  const path = new URL(url).pathname.endsWith('.m3u8') ? ENDPOINTS.hls_manifest_proxy : ENDPOINTS.proxy_stream_endpoint;
  return `${o.publicUrl}${path}?${new URLSearchParams({ d: url, api_password: o.password })}`;
}
