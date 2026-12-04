# Test fixtures

Recorded on 2026-12-03 from `docker-host` (home IP) during the PLS-2 spike (`spike/`).
zaluknij pages were fetched with Node `fetch` + `cf_clearance` and the User-Agent from Byparr.
Secrets are scrubbed: `api_password` → `REDACTED`, the client IP prefix (`i=`) and ASN (`asn=`)
in hoster URLs → `0`. TMDB request URLs below omit `api_key`.

## zaluknij/

| File | Request | What it shows |
|---|---|---|
| `search-incepcja.html` | `GET https://zaluknij.cc/wyszukiwarka?phrase=Incepcja` | hit, PL title ≠ original (`Incepcja` / Inception, tt1375666) |
| `search-kiler.html` | `GET https://zaluknij.cc/wyszukiwarka?phrase=Kiler` | Polish production (tt0127626), 4 tiles, `Kiler` 1997 among them |
| `search-diuna.html` | `GET https://zaluknij.cc/wyszukiwarka?phrase=Diuna` | same name, different years: `/film/diuna-1984` and `/film/diuna-dune-2021`, plus the series `Diuna` (2000) |
| `search-krol-lew.html` | `GET https://zaluknij.cc/wyszukiwarka?phrase=Kr%C3%B3l%20Lew` | same name: `/film/krol-lew-1994` and `/film/krol-lew-2019` |
| `search-wiedzmin.html` | `GET https://zaluknij.cc/wyszukiwarka?phrase=Wied%C5%BAmin` | series with the same name: `/serial-online/1028/wiedzmin` (2002) and `/serial-online/1029/wiedzmin-the-witcher` (2019); series tiles have no year |
| `search-mis.html` | `GET https://zaluknij.cc/wyszukiwarka?phrase=Mi%C5%9B` | no match: 170 unrelated tiles (`Misja…`, `Komisarz…`), `Miś` (1981, tt0082755) is not on the site |
| `search-empty.html` | `GET https://zaluknij.cc/wyszukiwarka?phrase=qzxwvbnmjk` | no results at all (`Brak danych do wyświetlenia` in both sections) |
| `movie-incepcja-2010.html` | `GET https://zaluknij.cc/film/incepcja-2010` | movie page, 10 links (voe ×3, doodstream ×2, lulustream, vidmoly, vidoza, savefiles, veev) |
| `movie-kiler-1997.html` | `GET https://zaluknij.cc/film/kiler-1997` | Polish movie page, version `Polski` |
| `movie-diuna-dune-2021.html` | `GET https://zaluknij.cc/film/diuna-dune-2021` | movie page, includes `bysezoxexe.com` and `vidara.to` (no extractor) |
| `movie-diuna-1984.html` | `GET https://zaluknij.cc/film/diuna-1984` | the older same-name movie |
| `series-wiedzmin-the-witcher.html` | `GET https://zaluknij.cc/serial-online/1029/wiedzmin-the-witcher` | series page with `#episode-list`, year in `Rok Produkcji` (2019) |
| `series-wiedzmin.html` | `GET https://zaluknij.cc/serial-online/1028/wiedzmin` | the 2002 series with the same name |
| `episode-wiedzmin-the-witcher-s01e01.html` | `GET https://zaluknij.cc/serial-online/wiedzmin-the-witcher/16029/odcinek-1` | episode page: `<h3>[s01e01] …</h3>`, link table with 12 links |
| `cf-challenge.html` | `GET https://zaluknij.cc/wyszukiwarka?phrase=Incepcja` without `cf_clearance` | Cloudflare challenge: HTTP 403, header `cf-mitigated: challenge`, `<title>Just a moment...` |

## tmdb/

`GET https://api.themoviedb.org/3/find/{imdb}?external_source=imdb_id&language=pl-PL` (v3, `api_key` query param).

| File | IMDb id | What it shows |
|---|---|---|
| `find-tt1375666.json` | tt1375666 | `movie_results`: `Incepcja` / original `Inception`, 2010 |
| `find-tt0127626.json` | tt0127626 | Polish production: `Kiler` = original, 1997 |
| `find-tt5180504.json` | tt5180504 | `tv_results`: `Wiedźmin` / `The Witcher`, first air 2019 |
| `find-tt1160419.json` | tt1160419 | `Diuna` / `Dune`, 2021 |
| `find-tt0087182.json` | tt0087182 | `Diuna` / `Dune`, 1984 |
| `find-empty.json` | tt0000000 | all result arrays empty |

## mediaflow/

`GET {MEDIAFLOW}/extractor/video?host={Host}&d={embed url}&redirect_stream=false&api_password=…`
(MediaFlow Proxy, full Python image). The embed URLs are links from `movie-incepcja-2010.html`.

| File | host / d | What it shows |
|---|---|---|
| `extractor-voe-200.json` | `Voe` / `https://voe.sx/e/dszdvbrerfbk` | success, HLS: `mediaflow_proxy_url` = `/proxy/hls/manifest.m3u8` |
| `extractor-doodstream-200.json` | `Doodstream` / `https://doodstream.com/e/g5qorhawnrba` | success, MP4: `mediaflow_proxy_url` = `/proxy/stream` |
| `extractor-voe-light-200.json` | `extractor-voe-200.json` reshaped by hand to the light format (used by tests) | success, HLS: `mediaflow_endpoint` = `hls_manifest_proxy` |
| `extractor-doodstream-light-200.json` | same, mediaflow-proxy-light (used by tests) | success, MP4: no `mediaflow_proxy_url`, `mediaflow_endpoint` = `proxy_stream_endpoint` |
| `extractor-lulustream-200.json` | `FileLions` / `https://lulustream.com/e/npf6egmogmms` | success via the FileLions extractor (the LuluStream one fails) |
| `extractor-vidmoly-200.json` | `Vidmoly` / `https://vidmoly.net/embed-k2lld1h5ulli.html` | success, HLS, many `request_headers` incl. a cookie |
| `extractor-vidoza-404.json` | `Vidoza` / `https://vidoza.net/embed-tuwtbw8bj217.html` | HTTP 404, dead link: `{"detail":"HTTP error 404 while requesting …"}` |
| `extractor-veev-400.json` | `StreamWish` / `https://veev.to/e/d82vi5gis09b` | HTTP 400, extractor cannot parse the page |
| `extractor-savefiles-500.json` | `FileLions` / `https://savefiles.com/e/cps65luaieiz` | HTTP 500, `Extraction failed: Error in eval_solver` (hoster behind Cloudflare) |
| `extractor-auth-403.json` | any, wrong `api_password` | HTTP 403 `{"detail":"Could not validate credentials"}` |

## direct/

Recorded on 2026-12-04 with plain `fetch` (no cookies, desktop Chrome User-Agent). Client IP in the vidara token → `0.0.0.0`.

| File | Request | What it shows |
|---|---|---|
| `savefiles-dl-200.html` | `POST https://savefiles.com/dl` form `op=embed&file_code={code}&auto=1&referer=` | player page with `sources: [{file:"…/master.m3u8?…"}]` |
| `vidara-stream-200.json` | `POST https://vidara.to/api/stream` JSON `{"filecode":"{code}","device":"web","codecs":{}}` | `streaming_url` (HLS master) |

## filman/

Recorded on 2026-12-04 from a Mac (home IP) with curl, User-Agent `Kodi/21.0`, logged in with a free test account
(cookie `BKD_REMEMBER`). Scrubbed: the login → `testuser`, the account id in episode URLs → `0`, `_csrf` and
`csrf-token` values → `CSRF`, Cloudflare `__CF$cv$params` → `{}`; the user comments block is cut out of title pages
(`<!-- comments removed -->`). No cookie values are stored. `/link/token` and tmp-url.pro need no cookie.

| File | Request | What it shows |
|---|---|---|
| `login-form.html` | `GET https://filman.cc/logowanie` | login form with hidden `_csrf`, reCAPTCHA (skipped for TV UAs); sets `PHPSESSID` |
| `login-wrong-password.html` | `POST /logowanie` with a wrong password | HTTP 200, the form again with `alert-danger` „Podałeś nieprawidłowe lub nieaktywne dane”. Right password: `302 /` with `Set-Cookie: BKD_REMEMBER=…` (30 days); without the `submit` field the form comes back with no error |
| `search-incepcja.html` | `GET /search?phrase=Incepcja` | one movie tile `/m/paM9ZmVlDC1OxNnhHoPUzYIiQ`, `data-title="Incepcja / Inception"`, `.film_year` 2010; no series |
| `search-diuna.html` | `GET /search?phrase=Diuna` | same name, different years: `Diuna / Dune` 1984 and 2021, series `Diuna / Frank Herbert's Dune` (2000) |
| `search-wiedzmin.html` | `GET /search?phrase=Wied%C5%BAmin` | series `/s/1643/wiedzmin-the-witcher` (2019; series tiles have `data-title`, no `title`) and Witcher-named movies |
| `movie-incepcja.html` | `GET /m/paM9ZmVlDC1OxNnhHoPUzYIiQ` | `td.link-to-video` rows: voe.sx, vidmoly.me, doodstream.com, luluvdo.com, savefiles.com (Lektor 720p); a premium row without link id |
| `movie-kiler.html` | `GET /m/JdComV78NNobbQgPFSEa` | Polish movie (tt0127626), version `PL` |
| `movie-half-magic.html` | `GET /m/ileXDskN7gO8arSH6w4McmPWj` | version `Napisy_Tansl` (voe.sx 720p) |
| `series-wiedzmin-the-witcher.html` | `GET /s/1643/wiedzmin-the-witcher` | `Sezon N` lists with `[sNNeNN]` links `/e/{serial}/{id}/{slug}/{account id}` |
| `episode-wiedzmin-the-witcher-s01e01.html` | `GET /e/wiedzmin-the-witcher/30494/poczatek-konca` | 18 rows: Lektor, Napisy, Dubbing; vidara.to, streamtape.com, bysezoxexe.com among them |
| `token-6863338.json` | `GET /link/token?link_id=6863338` with `X-Requested-With: XMLHttpRequest` | `{"ok":true,"url":base64("https://embed.tmp-url.pro/{id}/{exp}/{hmac}/")}` |
| `token-404.json` | `GET /link/token?link_id=1` | HTTP 404 `{"ok":false,"error":"Link nie istnieje"}` |
| `embed-6863338.html` | the tmp-url.pro URL from the token | `_e`, `_a`, `_b`, `_c`: `atob(_e)` XOR `_a+_b+_c` = `https://voe.sx/e/s7qividxwlwf` |
| `embed-6861715.html`, `embed-6863332.html`, `embed-6861711.html` | same for the other Incepcja links | `vidmoly.biz/embed-…`, `myvidplay.com/e/…` (doodstream), `savefiles.com/e/…` |
