// Hostings whose stream URL plays from any IP with no headers: resolved here, no MediaFlow (PLS-6).
import { subtle } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { cdaStream } from './cda.ts';
import { hostOf, UA } from './source.ts';
export { UA }; // sources import it from here; cda.ts takes it from source.ts (direct.ts imports cda.ts)

export type Subtitle = { id: string; url: string; lang: string };
/** A stream URL, with what only the hosting knows: quality (KVS labels), subtitles (vidneo, vidara: not in the HLS playlist). */
export type Resolved = string | { url: string; quality?: string; subtitles?: Subtitle[] };
// Stremio wants ISO 639-2: vidneo says `pol` (older uploads `pl`), vidara says `Polish`
const LANGS: Record<string, string> = { pl: 'pol', Polish: 'pol', English: 'eng' };
const lang = (s: string) => LANGS[s] ?? s;
type Extractor = (f: typeof fetch, embedUrl: string, signal?: AbortSignal) => Promise<Resolved>;
const code = (embedUrl: string) => new URL(embedUrl).pathname.split('/').filter(Boolean).pop()!;

async function post(f: typeof fetch, url: string, type: string, body: string, signal?: AbortSignal) {
  const res = await f(url, { method: 'POST', headers: { 'content-type': type, 'user-agent': UA }, body, signal });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
}

/** Byse rotates its domains (bysezoxexe.com, bysekoze.com, …); streamlyplayero.online wraps the player in an iframe. */
const BYSE = /^byse[a-z]+\.com$/;
const WRAPPER = 'streamlyplayero.online';
// mfw09.org: ekino links (play.ekino.link) end there (PLS-8 triage); serves the Byse API itself (checked live 2026-12-04)
// filemoon.sx/.to: Byse frontend (vestroiakr), the same API end to end (PLS-15, 6/6 links live 2026-12-04)
const BYSE_HOSTS = ['mfw09.org', 'filemoon.sx', 'filemoon.to', WRAPPER];
/** Streamtape mirrors (same video ids, same embed page): one hosting name, the one filman and zaluknij show. */
const STREAMTAPE = /^(streamtape\.(com|net|to|xyz|cc|site)|strtape\.(cloud|tech)|streamta\.pe|strcloud\.link|stape\.fun|shavetape\.cash)$/;
/**
 * Mirrors serving the same video ids as the main domain, whose extractor takes them only under that name (dood ids checked
 * live on doodstream.com 2026-12-05; dsvplay.com itself is dead; vidmoly.net redirects to vidmoly.biz).
 */
const MIRRORS: Record<string, string> = {
  'myvidplay.com': 'doodstream.com', 'd000d.com': 'doodstream.com', 'dsvplay.com': 'doodstream.com', 'playmogo.com': 'doodstream.com',
  'do7go.com': 'doodstream.com', 'dood.li': 'doodstream.com', 'vidmoly.biz': 'vidmoly.net',
};
/** Hosting family of an embed hostname: `byse` for every Byse domain, `streamtape.com` for its mirrors, the main domain of a MIRRORS one, else the hostname. */
export const family = (hostname: string) =>
  BYSE.test(hostname) || BYSE_HOSTS.includes(hostname) ? 'byse' : STREAMTAPE.test(hostname) ? 'streamtape.com' : (MIRRORS[hostname] ?? hostname);
/** An embed URL of a MIRRORS hostname moved to the main domain; any other URL as it is. */
export function unmirror(url: string) {
  const main = MIRRORS[hostOf(url)];
  if (!main) return url;
  const u = new URL(url);
  u.hostname = main;
  return u.href;
}
/** Byse video code: the segment after `/e/` or `/d/` (wrapper URLs too). */
export const byseCode = (url: string) => new URL(url).pathname.match(/^\/[ed]\/(\w+)/)?.[1];

// Byse PoW hash (ported from walterwhite-69/Anivexa-API extractors/byse.js): not SHA-256 despite `algorithm`, the server rejects SHA-256
const rot = (v: number, s: number) => ((v << s) | (v >>> (32 - s))) >>> 0;
function mix(s: Uint32Array) {
  s[0] += s[1]; s[3] = rot(s[3] ^ s[0], 16);
  s[2] += s[3]; s[1] = rot(s[1] ^ s[2], 12);
  s[0] += s[1]; s[3] = rot(s[3] ^ s[0], 8);
  s[2] += s[3]; s[1] = rot(s[1] ^ s[2], 7);
}
function powHash(text: string) {
  const s = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762]);
  for (let i = 0; i < text.length; i++) {
    s[0] = rot((s[0] + (text.charCodeAt(i) & 255)) >>> 0, 7);
    mix(s);
  }
  for (let i = 0; i < 8; i++) mix(s);
  const t = new Uint32Array(512);
  for (let i = 0; i < 512; i++) (mix(s), (t[i] = s[0] ^ s[2]));
  for (let r = 0; r < 2; r++)
    for (let i = 0; i < 512; i++) {
      t[i] = rot((t[i] + t[t[i] & 511]) >>> 0, 13) ^ Math.imul(t[(i + 1) & 511], 2654435761);
      s[0] ^= t[i];
      mix(s);
    }
  const out = new Uint32Array(8);
  for (let i = 0; i < 8; i++) {
    mix(s);
    let v = s[0];
    for (let j = i * 64; j < i * 64 + 64; j++) v = rot((v + t[j]) >>> 0, 5) ^ Math.imul(t[j], 2246822519);
    out[i] = v ^ s[2];
  }
  return out;
}
const zeroBits = (h: Uint32Array) => {
  let n = 0;
  for (const w of h) if (w) return n + Math.clz32(w); else n += 32;
  return n;
};
/** `{nonce}:{n}` whose hash starts with `difficulty` zero bits; yields to the event loop (16 bits ≈ 65k hashes). */
async function pow(nonce: string, difficulty: number, signal?: AbortSignal) {
  const cap = 2 ** 22;
  if (2 ** difficulty > cap) throw new Error(`byse: PoW difficulty ${difficulty} over the cap`);
  for (let n = 0; n < cap; n++) {
    if (zeroBits(powHash(`${nonce}:${n}`)) >= difficulty) return String(n);
    if (n % 512 === 511) (await new Promise(setImmediate), signal?.throwIfAborted());
  }
  throw new Error('byse: PoW over the cap');
}
/** One PoW at a time: they share the one JS thread, run together they would all end late (network steps stay parallel). */
let powQueue: Promise<unknown> = Promise.resolve();
function solvePow(nonce: string, difficulty: number, signal?: AbortSignal) {
  const run = powQueue.then(() => pow(nonce, difficulty, signal));
  powQueue = run.catch(() => {});
  return run;
}

const b64u = (s: string) => Buffer.from(s, 'base64url');

/** Byse player API: attestation → PoW captcha → AES-GCM playback payload (flow checked live 2026-12-04). */
const byse: Extractor = async (f, embedUrl, signal) => {
  let page = embedUrl;
  if (new URL(page).hostname === WRAPPER) {
    // its /api answers HTML: the iframe names the current Byse domain
    const res = await f(page, { headers: { 'user-agent': UA }, signal });
    if (!res.ok) throw new Error(`${new URL(page).hostname} ${res.status}`);
    const src = (await res.text()).match(/<iframe[^>]+src="([^"]+)"/)?.[1];
    if (!src) throw new Error('byse: no iframe in the wrapper page');
    page = new URL(src, page).href;
  }
  const code = byseCode(page);
  if (!code) throw new Error(`byse: no code in ${page}`);
  const embed = { 'x-embed-origin': new URL(embedUrl).hostname, 'x-embed-referer': embedUrl, 'x-embed-parent': page };
  /** JSON from a Byse endpoint; a short retry on 502 (the origin is down ~20 s at times: then the link fails, cached 2 min) */
  async function api(url: string, headers: Record<string, string>, body?: object) {
    for (let tries = 3; ; ) {
      const init = { method: body ? 'POST' : 'GET', headers: { 'user-agent': UA, ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal };
      const res = await f(url, init);
      if (res.status === 502 && --tries) (await res.body?.cancel(), await sleep(1000, undefined, { signal }));
      else if (!res.ok) throw new Error(`byse ${new URL(url).pathname} ${res.status}: ${(await res.text()).slice(0, 200)}`);
      else return res.json();
    }
  }
  const details = await api(`${new URL(page).origin}/api/videos/${code}/embed/details`, { referer: page, ...embed });
  const frame = details.embed_frame_url || page;
  const origin = new URL(frame).origin;
  const h = { origin, referer: frame };
  const challenge = await api(`${origin}/api/videos/access/challenge`, h, {});
  const keys = (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, new TextEncoder().encode(challenge.nonce));
  const public_key = await subtle.exportKey('jwk', keys.publicKey);
  const att = await api(`${origin}/api/videos/access/attest`, h, { nonce: challenge.nonce, challenge_id: challenge.challenge_id, public_key, signature: Buffer.from(sig).toString('base64url') });
  const fingerprint = { token: att.token, viewer_id: att.viewer_id, device_id: att.device_id, confidence: att.confidence };
  const hc = { ...h, ...embed, cookie: `byse_viewer_id=${att.viewer_id}; byse_device_id=${att.device_id}` };
  const captcha = await api(`${origin}/api/videos/${code}/embed/captcha`, hc, { fingerprint });
  if (!captcha.pow_token || !captcha.pow_nonce || typeof captcha.pow_difficulty !== 'number') throw new Error(`byse: not a PoW captcha: ${JSON.stringify(captcha).slice(0, 200)}`);
  const solution = await solvePow(captcha.pow_nonce, captcha.pow_difficulty, signal);
  const ok = await api(`${origin}/api/videos/${code}/embed/captcha/verify`, hc, { pow_token: captcha.pow_token, solution, fingerprint });
  if (ok.status !== 'ok') throw new Error(`byse: captcha ${ok.status} ${ok.reason}`); // a failed PoW is 200 {"status":"error"}
  const { playback: p } = await api(`${origin}/api/videos/${code}/embed/playback`, { ...hc, 'x-captcha-token': ok.token }, { fingerprint });
  // the key is the two 16-byte parts among 24-byte decoys, in either order (no rule found in `version`): the GCM tag tells
  const parts: Buffer[] = p.key_parts.map(b64u).filter((k: Buffer) => k.length === 16);
  if (parts.length !== 2) throw new Error(`byse: ${parts.length} key parts of 16 bytes (version ${p.version})`);
  for (const raw of [Buffer.concat(parts), Buffer.concat(parts.toReversed())]) {
    const key = await subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv: b64u(p.iv) }, key, b64u(p.payload)).catch(() => null);
    if (plain) {
      const url = JSON.parse(Buffer.from(plain).toString()).sources?.[0]?.url;
      if (!url) throw new Error('byse: no sources');
      return url;
    }
  }
  throw new Error(`byse: payload does not decrypt (version ${p.version})`);
};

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
    const data = await (await post(f, 'https://vidara.to/api/stream', 'application/json', body, signal)).json();
    const url = data.streaming_url;
    if (!url) throw new Error('vidara: no streaming_url');
    // owner: s*-s1001604 servers answer Range requests from offset 0, players fail ("Unexpected offset"), 2026-12-04
    const host = new URL(url).hostname;
    if (/-s1001604\./.test(host)) throw new Error(`vidara: broken server ${host}`);
    const subtitles = (Array.isArray(data.subtitles) ? data.subtitles : []).map((s: { id: number; file_path: string; language: string }) => ({ id: String(s.id), url: s.file_path, lang: lang(s.language) }));
    return { url, subtitles };
  },
  // Next.js player: the RSC payload in the embed page names the master playlist (no token, Referer or UA needed)
  'vidneo.cc': async (f, embedUrl, signal) => {
    const res = await f(embedUrl, { headers: { 'user-agent': UA }, signal });
    if (!res.ok) throw new Error(`vidneo.cc ${res.status}`);
    const page = await res.text();
    const path = page.match(/\/hls\/[\w-]+\/master\.m3u8/)?.[0];
    if (!path) throw new Error('vidneo: no master playlist in the embed page');
    // `subtitleTracks` sits JSON-escaped in the RSC string: unescape once, then parse; the VTTs live under /api (without it: 404)
    const raw = page.match(/subtitleTracks\\":(\[\]|\[.*?\}\])/)?.[1];
    let tracks: { id: string; languageCode: string; label: string; vttPath: string }[] = [];
    try {
      if (raw) tracks = JSON.parse(JSON.parse(`"${raw}"`));
    } catch {} // subtitles are an extra: a format change must not drop a stream that plays
    const forced = (t: { label: string }) => Number(/forced/i.test(t.label)); // a player takes the first track of its language
    const subtitles = tracks.toSorted((a, b) => forced(a) - forced(b)).map((t) => ({ id: t.id, url: new URL(`/api${t.vttPath}`, embedUrl).href, lang: lang(t.languageCode) }));
    return { url: new URL(path, embedUrl).href, subtitles };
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
  byse,
  'cda.pl': cdaStream,
  // the player plays `#botlink` + `&stream=1`; the page fills it from a JS string whose junk prefix `.substring()` cuts (the static
  // HTML holds decoys); get_video (ip= in the signed query) 302s to the tapecontent.net mp4, no Referer or UA needed (2026-12-05)
  'streamtape.com': async (f, embedUrl, signal) => {
    const id = new URL(embedUrl).pathname.match(/^\/[ev]\/(\w+)/)?.[1]; // /v/ pages have no botlink
    if (!id) throw new Error(`streamtape: no video id in ${embedUrl}`);
    const res = await f(new URL(`/e/${id}`, embedUrl), { headers: { 'user-agent': UA }, signal });
    if (!res.ok) throw new Error(`streamtape ${res.status}`); // a deleted video is 404
    const m = (await res.text()).match(/'botlink'\)\.innerHTML = '([^']*)'\s*\+\s*\('([^']*)'\)((?:\.substring\(\d+\))*)/);
    if (!m) throw new Error('streamtape: no botlink in the embed page');
    const rest = [...m[3].matchAll(/\d+/g)].reduce((s, [n]) => s.substring(Number(n)), m[2]);
    return `https:${m[1]}${rest}&stream=1`;
  },
};
DIRECT['secvideo1.online'] = DIRECT['fsst.online']; // a new KVS alias also goes into IP_BOUND
DIRECT['vidara.so'] = DIRECT['vidara.to']; // same API, vidara.so filecodes resolve on vidara.to
DIRECT['vidaraa.cc'] = DIRECT['vidara.to']; // premiumsmart.eu: `vidaraa.cc/{filecode}` resolves on vidara.to too (2026-12-05)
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
/** Stream URL bound to the extracting network (KVS `get_file`, Byse `asn=`, Streamtape `get_video`): /play sends players away from home through MediaFlow. */
export const IP_BOUND = ['byse', 'fsst.online', 'secvideo1.online', 'streamtape.com'];
/** Takes a family (`byse`) or any of its domains. */
export const directFor = (l: { hosting: string }) => {
  const h = family(l.hosting);
  return DIRECT[h] && probed(h, DIRECT[h]);
};
