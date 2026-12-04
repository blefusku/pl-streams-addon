# PL Streams

Private Stremio addon: streams from Polish sites (zaluknij.cc, obejrzyj.to, seriale.vip, bajeczki24.pl, vestroiakr.blogspot.com; filman.cc with the user's free account from the configure page). Hostings in `src/direct.ts` (savefiles, vidara, vidneo, KVS fsst.online / secvideo1.online, byse) are resolved by the addon itself; the rest through MediaFlow Proxy, only when `MEDIAFLOW_URL` is set.

Spec: ticket PLS-1.

## Run

- Tests: `npm test` (Node 22.18+, no network); types: `npm run typecheck`.
- Local stack: `cp .env.example .env`, fill it, `docker compose up --build`, open `http://localhost:7000/configure`.
- `MEDIAFLOW_IMAGE` picks the MediaFlow image (default `ghcr.io/mhdzumair/mediaflow-proxy-light`; the full `mhdzumair/mediaflow-proxy` has the same API).
- Server (docker-host): `deploy/compose.yml` runs the addon with direct hostings only; add `-f deploy/compose.mediaflow.yml` for MediaFlow (commands in the file headers).
