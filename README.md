# PL Streams

Private Stremio addon: streams from Polish sites (MVP: zaluknij.cc) resolved through MediaFlow Proxy.

Spec: ticket PLS-1.

## Run

- Tests: `npm test` (Node 22.18+, no network); types: `npm run typecheck`.
- Local stack: `cp .env.example .env`, fill it, `docker compose up --build`, open `http://localhost:7000/configure`.
- `MEDIAFLOW_IMAGE` picks the MediaFlow image (default `ghcr.io/mhdzumair/mediaflow-proxy-light`; the full `mhdzumair/mediaflow-proxy` has the same API).
