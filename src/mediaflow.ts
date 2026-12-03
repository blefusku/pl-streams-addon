import type { Link } from './zaluknij.ts';

/** Embed hostname → MediaFlow extractor (from the PLS-2 spike). Hostings not listed have no working extractor. */
const EXTRACTORS: Record<string, string> = {
  'voe.sx': 'Voe',
  'doodstream.com': 'Doodstream',
  'lulustream.com': 'FileLions', // the LuluStream extractor fails on lplaygo.com pages
  'vidmoly.net': 'Vidmoly',
  'vidmoly.me': 'Vidmoly',
  'vidoza.net': 'Vidoza',
  'streamtape.com': 'Streamtape',
};
export const extractorFor = (l: Link) => EXTRACTORS[l.hosting];

/** mediaflow-proxy-light names the endpoint instead of returning `mediaflow_proxy_url`. */
const ENDPOINTS: Record<string, string> = { hls_manifest_proxy: '/proxy/hls/manifest.m3u8', proxy_stream_endpoint: '/proxy/stream' };

type Opts = { fetch: typeof fetch; url: string; publicUrl: string; password: string; timeoutMs: number };

/**
 * Resolves an embed to a playable MediaFlow proxy URL. The password goes to MediaFlow in a header (it logs
 * query strings); the player URL must carry it as `api_password`, as MediaFlow requires.
 */
export async function extract(o: Opts, l: Link, signal?: AbortSignal): Promise<string> {
  const q = new URLSearchParams({ host: extractorFor(l), d: l.embedUrl, redirect_stream: 'false' });
  const res = await o.fetch(`${o.url}/extractor/video?${q}`, { headers: { api_password: o.password }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(o.timeoutMs)]) : AbortSignal.timeout(o.timeoutMs) });
  if (!res.ok) throw new Error(`MediaFlow ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  const out = new URL(j.mediaflow_proxy_url ? new URL(j.mediaflow_proxy_url).pathname : ENDPOINTS[j.mediaflow_endpoint], o.publicUrl);
  out.searchParams.set('api_password', o.password);
  out.searchParams.set('d', j.destination_url);
  for (const [k, v] of Object.entries(j.request_headers ?? {})) out.searchParams.set(`h_${k}`, String(v));
  return out.href;
}

/** Lazy mode: the player hits MediaFlow, which extracts on play and redirects to the stream. */
export function lazyUrl(o: Opts, l: Link): string {
  return `${o.publicUrl}/extractor/video?${new URLSearchParams({ host: extractorFor(l), d: l.embedUrl, redirect_stream: 'true', api_password: o.password })}`;
}
