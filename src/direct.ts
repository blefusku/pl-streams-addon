/** Hostings whose stream URL plays from any IP with no headers: resolved here, no MediaFlow (PLS-6). */
export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

/** A stream URL, with its quality when only the hosting knows it (KVS labels). */
export type Resolved = string | { url: string; quality: string };
type Extractor = (f: typeof fetch, embedUrl: string, signal?: AbortSignal) => Promise<Resolved>;
const code = (embedUrl: string) => new URL(embedUrl).pathname.split('/').filter(Boolean).pop()!;

async function post(f: typeof fetch, url: string, type: string, body: string, signal?: AbortSignal) {
  const res = await f(url, { method: 'POST', headers: { 'content-type': type, 'user-agent': UA }, body, signal });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
}

const DIRECT: Record<string, Extractor> = {
  'savefiles.com': async (f, embedUrl, signal) => {
    const body = new URLSearchParams({ op: 'embed', file_code: code(embedUrl), auto: '1', referer: '' });
    const html = await (await post(f, 'https://savefiles.com/dl', 'application/x-www-form-urlencoded', String(body), signal)).text();
    const url = html.match(/sources:\s*\[\{file:"([^"]+)"/)?.[1];
    if (!url) throw new Error('savefiles: no sources in the player page');
    return url;
  },
  'vidara.to': async (f, embedUrl, signal) => {
    const body = JSON.stringify({ filecode: code(embedUrl), device: 'web', codecs: {} });
    const url = (await (await post(f, 'https://vidara.to/api/stream', 'application/json', body, signal)).json()).streaming_url;
    if (!url) throw new Error('vidara: no streaming_url');
    // owner: s*-s1001604 servers answer Range requests from offset 0, players fail ("Unexpected offset"), 2026-12-04
    const host = new URL(url).hostname;
    if (/-s1001604\./.test(host)) throw new Error(`vidara: broken server ${host}`);
    return url;
  },
  // Next.js player: the RSC payload in the embed page names the master playlist (no token, Referer or UA needed)
  'vidneo.cc': async (f, embedUrl, signal) => {
    const res = await f(embedUrl, { headers: { 'user-agent': UA }, signal });
    if (!res.ok) throw new Error(`vidneo.cc ${res.status}`);
    const path = (await res.text()).match(/\/hls\/[\w-]+\/master\.m3u8/)?.[0];
    if (!path) throw new Error('vidneo: no master playlist in the embed page');
    return new URL(path, embedUrl).href;
  },
  // KVS player (seriale.vip): `file:"[360p]url,[720p]url"`, sometimes one unlabelled `…_360p.mp4/`; get_file 302s to a signed mp4
  'fsst.online': async (f, embedUrl, signal) => {
    const res = await f(embedUrl, { headers: { 'user-agent': UA }, signal }); // fsst.online 301s to incvideo1.online
    if (!res.ok) throw new Error(`${new URL(embedUrl).hostname} ${res.status}`);
    const files = ((await res.text()).match(/file:"([^"]+)"/)?.[1] ?? '').split(',').flatMap((s) => {
      const [, label, url] = s.match(/^(?:\[([^\]]*)\])?(https:\/\/\S+)$/) ?? [];
      return url ? [{ url, quality: label || url.match(/_(\d+p)\.mp4/)?.[1] || '' }] : [];
    });
    if (!files.length) throw new Error('kvs: no file in the player page');
    return files.sort((a, b) => (parseInt(b.quality) || 0) - (parseInt(a.quality) || 0))[0];
  },
};
DIRECT['secvideo1.online'] = DIRECT['fsst.online'];
DIRECT['vidara.so'] = DIRECT['vidara.to']; // same API, vidara.so filecodes resolve on vidara.to
/** The probe drops deleted files: vidara's API still hands out a URL whose playlist answers 404. One byte: KVS mp4s are GBs. */
const probed =
  (hosting: string, extractor: Extractor): Extractor =>
  async (f, embedUrl, signal) => {
    const resolved = await extractor(f, embedUrl, signal);
    const url = typeof resolved === 'string' ? resolved : resolved.url;
    const res = await f(url, { headers: { 'user-agent': UA, range: 'bytes=0-0' }, signal }); // 200 or 206
    await res.body?.cancel();
    if (!res.ok) throw new Error(`${hosting}: stream ${res.status}`);
    return resolved;
  };
export const DIRECT_HOSTS = Object.keys(DIRECT);
/** Stream URLs bound to the IP that extracted them (KVS `get_file` answers 410 elsewhere): MediaFlow plays them outside home. */
export const IP_BOUND = new Set(['fsst.online', 'secvideo1.online']);
export const directFor = (l: { hosting: string }) => DIRECT[l.hosting] && probed(l.hosting, DIRECT[l.hosting]);
