// Live check of the filman source (PLS-14): 3 movies + 1 episode, then the direct extractors (no MediaFlow).
// Run: FILMAN_LOGIN=… FILMAN_PASSWORD=… node test/filman-live.ts   (not part of `npm test`; hits filman.cc)
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { directFor, family } from '../src/direct.ts';
import { filman } from '../src/filman.ts';
import type { Query } from '../src/source.ts';

const { FILMAN_LOGIN: login, FILMAN_PASSWORD: password } = process.env;
if (!login || !password) throw new Error('set FILMAN_LOGIN and FILMAN_PASSWORD');

const QUERIES: Query[] = [
  { title: { type: 'movie', title: 'Incepcja', original: 'Inception', year: 2010, imdb: 'tt1375666', tmdb: 27205 } },
  { title: { type: 'movie', title: 'Kiler', original: 'Kiler', year: 1997, imdb: 'tt0127626', tmdb: 9729 } },
  { title: { type: 'movie', title: 'Zupa nic', original: 'Zupa nic', year: 2021, imdb: 'zupa-nic', tmdb: 0 } },
  { title: { type: 'series', title: 'Wiedźmin', original: 'The Witcher', year: 2019, imdb: 'tt5180504', tmdb: 71912 }, season: 1, episode: 1 },
];

let tokens = 0;
const counting = ((input: string | URL | Request, init?: RequestInit) => {
  if (String(input).includes('/link/token')) tokens++;
  return fetch(input, init);
}) as typeof fetch;
const source = filman({ fetch: counting, dataDir: mkdtempSync(join(tmpdir(), 'pls-filman-live-')), secret: 'live' });

for (const q of QUERIES) {
  tokens = 0;
  const t0 = Date.now();
  const name = `${q.title.title}${q.season ? ` S${q.season}E${q.episode}` : ''}`;
  try {
    const links = await source.links(q, {
      signal: AbortSignal.timeout(60_000),
      log: (e) => console.log('  log', JSON.stringify(e)),
      cached: (_k, _t, fn) => fn(),
      time: (_s, fn) => fn(),
      account: { login, password },
      usable: () => true, // every row: see what the site has, not only what this server plays
    });
    const per: Record<string, string[]> = {};
    for (const l of links) {
      const extract = directFor(l);
      const r = extract ? await extract(fetch, l.embedUrl, AbortSignal.timeout(15_000)).then(() => 'ok', (e) => `fail ${String(e).slice(0, 80)}`) : 'MediaFlow only';
      (per[family(l.hosting)] ??= []).push(`${new URL(l.embedUrl).hostname} ${l.version}: ${r}`);
    }
    const ok = Object.values(per).flat().filter((s) => s.endsWith(': ok')).length;
    console.log(`${name}: ${tokens} rows tokenized, ${links.length} decoded, ${ok} resolved direct (${Date.now() - t0} ms)`);
    for (const [h, list] of Object.entries(per)) console.log(`  ${h}\n    ${list.join('\n    ')}`);
  } catch (e) {
    console.log(`${name}: failed ${e}`);
  }
  await new Promise((r) => setTimeout(r, 10_000)); // robots.txt Crawl-delay 10
}
