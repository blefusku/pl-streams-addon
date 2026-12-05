// Live check of the premiumsmart source (PLS-21): 3 movies + 1 episode, then the direct extractors (no MediaFlow).
// Run: PREMIUMSMART_EMAIL=… PREMIUMSMART_PASSWORD=… node test/premiumsmart-live.ts   (not part of `npm test`; hits premiumsmart.eu)
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { directFor, family } from '../src/direct.ts';
import { premiumsmart } from '../src/premiumsmart.ts';
import type { Query } from '../src/source.ts';

const { PREMIUMSMART_EMAIL: login, PREMIUMSMART_PASSWORD: password } = process.env;
if (!login || !password) throw new Error('set PREMIUMSMART_EMAIL and PREMIUMSMART_PASSWORD');

const QUERIES: Query[] = [
  { title: { type: 'movie', title: 'Diuna', original: 'Dune', year: 2021, imdb: 'tt1160419', tmdb: 438631 } },
  { title: { type: 'movie', title: 'Wicked: na dobre', original: 'Wicked: For Good', year: 2025, imdb: 'tt19847976', tmdb: 967941 } },
  { title: { type: 'movie', title: 'Dobry chłopiec', original: 'Good Boy', year: 2025, imdb: 'tt34381258', tmdb: 0 } },
  { title: { type: 'series', title: 'Diuna: Proroctwo', original: 'Dune: Prophecy', year: 2024, imdb: 'tt10466872', tmdb: 90228 }, season: 1, episode: 1 },
];

const source = premiumsmart({ fetch, dataDir: mkdtempSync(join(tmpdir(), 'pls-premiumsmart-live-')), secret: 'live' });

for (const q of QUERIES) {
  const t0 = Date.now();
  const name = `${q.title.title} (${q.title.imdb})${q.season ? ` S${q.season}E${q.episode}` : ''}`;
  try {
    const links = await source.links(q, {
      signal: AbortSignal.timeout(60_000),
      log: (e) => console.log('  log', JSON.stringify(e)),
      cached: (_k, _t, fn) => fn(),
      time: (_s, fn) => fn(),
      account: { login, password },
      usable: () => true,
    });
    const per: Record<string, string[]> = {};
    for (const l of links) {
      const extract = directFor(l);
      const r = extract ? await extract(fetch, l.embedUrl, AbortSignal.timeout(20_000)).then(() => 'ok', (e) => `fail ${String(e).slice(0, 80)}`) : 'no extractor';
      (per[family(l.hosting)] ??= []).push(`${l.version} ${l.quality}: ${r}`);
    }
    console.log(`${name}: ${links.length} links (${Date.now() - t0} ms)`);
    for (const [h, list] of Object.entries(per)) console.log(`  ${h} ×${list.length}\n    ${list.join('\n    ')}`);
  } catch (e) {
    console.log(`${name}: failed ${e}`);
  }
}
