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
| `find-tt5834204.json` | tt5834204 | both a bogus `movie_results` entry (1820724 `O Conto da Aia`) and the series in `tv_results` (`Opowieść podręcznej` / The Handmaid's Tale, 69478); recorded 2026-12-04 |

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
| `vidara-stream-subtitles-200.json` | same, filecode `hdYlDm8NPQwk` (Projekt Hail Mary, Napisy PL), recorded from home | `subtitles`: `[{id, file_path, language: "Polish"}, {…, "English"}]` (VTT, CORS `*`) |
| `vidneo-embed-200.html` | `GET https://vidneo.cc/e/7urSq3rR2zH` (Kulawe konie S01E01) | Next.js player page; RSC payload has `\"src\":\"/hls/{id}/master.m3u8\"` |
| `vidneo-embed-subtitles-200.html` | `GET https://vidneo.cc/e/IMNlfDqXVvs` (Odyseja, Lektor PL + napisy), recorded from home | `subtitleTracks`: `Polski (forced)` then `Polski`, `languageCode` `pol`, `vttPath` (the VTT is at `/api{vttPath}`); the older `vidneo-embed-200.html` has one track with `pl` |
| `kvs-embed-fsst-1010570.html` | `GET https://fsst.online/embed/1010570/` (seriale.vip, Diuna 2021), 301 → `https://incvideo1.online/embed/1010570/` | KVS player, 4 identical `new Playerjs({… file:"[360p]…,[720p]…"})` blocks; `get_file` URLs |
| `kvs-embed-fsst-1084779-nolabel.html` | `GET https://fsst.online/embed/1084779/` (Patrz jak kręcą), 301 → incvideo1.online | `file:` is one URL without a `[label]` (`…_360p.mp4/`) |
| `kvs-embed-secvideo1-1099721.html` | `GET https://secvideo1.online/embed/1099721/` (The Handmaid's Tale S01E01), 200 without a redirect | `[360p]`, `[720p]`, `[1080p]` (the 1080p file has no suffix: `{id}.mp4`) |
| `streamtape-embed-200.html` | `GET https://streamtape.com/e/DMVMLDzWxmSkeKv` (filman, Zupa nic 2021), recorded 2026-12-05 | decoy `#ideoolink`/`#botlink`/`#robotlink` in the HTML, then the scripts that set them: `'//streamtape.com/get_video?id=' + ('xyza{id}&expires=…&ip=…&token=…').substring(4)`; the `ip=` value → `0` |

## obejrzyj/

Recorded on 2026-12-04 from this Mac with curl, headers `Referer: https://obejrzyj.to/` and `Accept: application/json`
(the recording also sent a Sanctum session; the API answers the same without one). Trimmed by hand: `seo` and `credits` dropped,
and from `title` / `episode` also `images`, `keywords`, `genres`, `production_countries`, `primary_video`, `trailer_video`.
No cookies or IPs in the bodies.

| File | Request | What it shows |
|---|---|---|
| `search-diuna.json` | `GET /api/v1/search/Diuna?loader=searchAutocomplete` | two results: `Diuna: Część druga` (tt15239678) first, `Diuna` 2021 (tt1160419, id 57488) second |
| `search-odyseja.json` | `GET /api/v1/search/Odyseja?loader=searchAutocomplete` | one hit: `Odyseja` / The Odyssey 2026 (tt33764258, id 58039) |
| `search-the-odyssey.json` | `GET /api/v1/search/The%20Odyssey?loader=searchAutocomplete` | the same title found by the original title |
| `search-oppenheimer.json` | `GET /api/v1/search/Oppenheimer?loader=searchAutocomplete` | no results (`results: []`), title not on the site |
| `search-kulawe-konie.json` | `GET /api/v1/search/Kulawe%20konie?loader=searchAutocomplete` | series `Kulawe konie` / Slow Horses (tt5875444, id 55145) |
| `search-projekt-hail-mary.json` | `GET /api/v1/search/Projekt%20Hail%20Mary?loader=searchAutocomplete` | `Projekt Hail Mary` (tt12042730, id 57459) |
| `title-58039-odyseja.json` | `GET /api/v1/titles/58039?loader=titlePage` | 4 vidneo videos: `lektor_pl_napisy_pl` 1080p, `lektor_pl_ai` 720p, `napisy_pl_ai` 1080p, `cam` |
| `title-57459-projekt-hail-mary.json` | `GET /api/v1/titles/57459?loader=titlePage` | `streamlyplayero.online` (Byse) ×2 and `vidara.to` ×2 (`lektor_pl_ai`, `napisy_pl`) |
| `title-57488-diuna.json` | `GET /api/v1/titles/57488?loader=titlePage` | `streamlyplayero.online` + `vidara.to`, both `lektor_pl_napisy_pl` 1080p |
| `episode-55145-s01e01.json` | `GET /api/v1/titles/55145/seasons/1/episodes/1?loader=episodePage` | `episode.videos[]`: vidneo `lektor_pl_napisy_pl` and `lektor_pl_ai` |
| `episode-404.json` | `GET /api/v1/titles/55145/seasons/1/episodes/99?loader=episodePage` | HTTP 404 `No query results for model [App\Models\Episode].` |

Without `Referer` the title API answers 401 `{"message":""}`.

## serialevip/

Recorded on 2026-12-04 from this Mac with curl (desktop Chrome User-Agent, no cookies; the site answers plain 200, no challenge).
Search and title pages are trimmed to the `#dle-content` block (search: up to `</main>`; title page: `<h1>` to the
`playlists-ajax` div). Search URL: `GET https://seriale.vip/index.php?do=search&subaction=search&story={q}`, title-only mode
adds `&full_search=1&titleonly=3`. Playlist: `GET /engine/ajax/controller.php?mod=playlists&news_id={id}&xfield=pl`.

| File | Request | What it shows |
|---|---|---|
| `search-diuna-titleonly.html` | title-only `story=Diuna` | 3 film cards; Diuna 2021 has poster `438631_poster_*.jpg` (TMDB movie id), news_id 1448 |
| `search-patrz-jak-kreca-titleonly.html` | title-only `story=Patrz jak kręcą` | 1 card with a hotlinked `image.tmdb.org` poster: no TMDB id |
| `search-pewnego-razu-titleonly.html` | title-only `story=Pewnego razu… w Hollywood` (U+2026, as TMDB spells it) | 1 card, news_id 1804 |
| `search-wiedzmin-titleonly.html` | title-only `story=Wiedźmin` | 4 cards: 2 `/animation/` (no type label), 1 film, the series `30078` (poster `71912` = TMDB tv id, label `Serial`) |
| `search-opowiesc-podrecznej-titleonly.html` | title-only `story=Opowieść podręcznej` | the series (31633, tv 69478) and a 1990 film of the same name |
| `search-incepcja-titleonly.html` | title-only `story=Incepcja` | no results (title not on the site) |
| `search-see-how-they-run-titleonly.html` | title-only `story=See How They Run` | no results: title-only mode does not search original titles |
| `search-the-witcher.html` | full text `story=The Witcher` | the same 4 cards as `Wiedźmin` (full text covers the original title) |
| `search-inception.html` | full text `story=Inception` | no results |
| `title-patrz-jak-kreca-2022.html` | `GET /films/57966-see-how-they-run-2022-online.html` | `Original:See How They Run`, year `(2022) , / 1h 38m- Minut`, no TMDB id on the page |
| `title-the-odyssey-2026.html` | `GET /films/5732-the-odyssey-2026.html` | quality `jakości:<div>CAM/Kino</div>` (cinema recording; the KVS file is labelled `[1080p]`) |
| `title-diuna-2021.html` | `GET /films/1448-diuna-2021.html` | quality `jakości:<div>HD</div>` (vague: the KVS label stays) |
| `playlist-1448-diuna.json` | news_id=1448 | movie: `Stream-VIP` › fsst.online `LEKTOR`, `Stream-Vidara` › vidara.so `LEKTOR` |
| `playlist-57966-patrz-jak-kreca.json` | news_id=57966 | movie, one fsst.online link |
| `playlist-1804-pewnego-razu-w-hollywood.json` | news_id=1804 | `LEKTOR` and `LEKTOR [Źródło 2]` under Stream-Vidara |
| `playlist-31643-scream-7-lektor-ai.json` | news_id=31643 | `LEKTOR-AI` and `Napisy` |
| `playlist-1189-kapitan-ameryka-2xdubbing.json` | news_id=1189 | `Dubbing` twice under one source |
| `playlist-30078-wiedzmin.json` | news_id=30078 | series with mixed depth: `N Sezon` › strmup.to episodes, and `Stream-VEEV` › `LEKTOR` › `Sezon N` › veev.to episodes |
| `playlist-31633-handmaids-tale.json` | news_id=31633 | series: `Stream-Vip` › `LEKTOR` › `Sezon 1..6` › secvideo1.online episodes |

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

## byse/

Recorded on 2026-12-04 from this Mac (home IP). The wrapper page with curl and a desktop Chrome User-Agent; the API with
the addon's own extractor (`src/direct.ts`) through a logging `fetch`, link `https://bysezoxexe.com/d/fj1g52yrzdjf`.
Scrubbed: `asn=` in the stream URL → `0`; the AES-GCM payload is re-encrypted with the recorded key and IV after that edit,
so it still decrypts (no client IP anywhere). `challenge`, `attest`, `captcha`, `verify` come from one run, the two
playbacks from two runs.

| File | Request | What it shows |
|---|---|---|
| `streamlyplayero-wrapper-9mykkatswdzr.html` | `GET https://streamlyplayero.online/e/9mykkatswdzr/project-hail-mary-2026-…` (obejrzyj.to link) | wrapper page: `<iframe src="https://bysekoze.com/e/9mykkatswdzr/project-hail-mary">`; its `/api/…` answers HTML |
| `details-fj1g52yrzdjf.json` | `GET https://bysezoxexe.com/api/videos/fj1g52yrzdjf/embed/details` | `embed_frame_url` on a random domain (`https://fpgvjbo5k8c8rd.org/s4h1z/fj1g52yrzdjf`) |
| `challenge.json` | `POST {frame origin}/api/videos/access/challenge` | `nonce`, `challenge_id` |
| `attest.json` | `POST {frame origin}/api/videos/access/attest` (fresh ECDSA P-256 key, signed nonce) | `token`, `viewer_id`, `device_id`, `confidence` 0.43 |
| `captcha.json` | `POST {frame origin}/api/videos/fj1g52yrzdjf/embed/captcha` | plain PoW: `pow_nonce`, `pow_difficulty` 16, `algorithm` `sha256-leading-zero-bits` (the hash is not SHA-256) |
| `verify.json` | `POST {frame origin}/api/videos/fj1g52yrzdjf/embed/captcha/verify` | `status: ok` + captcha `token`; a wrong solution is HTTP 200 `{"status":"error","reason":"pow_failed"}` |
| `playback-straight.json` | `POST {frame origin}/api/videos/fj1g52yrzdjf/embed/playback` | `version` 3: 16-byte `key_parts` at 2 and 27, key = straight order |
| `playback-reversed.json` | same, another run | `version` 19: 16-byte parts at 11 and 18, key = reversed order |

## bajeczki/

Recorded 2026-12-04 from the Mac on the home network (plain curl, Chrome UA). Search requests:
`POST https://api.bajeczki24.pl/radar/v1/multi-search` with the Bearer key from the Search bundle,
a wrong key gives 403; body `{"queries":[{"indexUid":"movies-v2","q":…},{"indexUid":"tv-shows-v2","q":…}],"federation":{"offset":0,"limit":15}}`.

| File | Request | What it shows |
|---|---|---|
| `home-glowna.html` | `GET https://bajeczki24.pl/glowna/` | `component-url="/_assets/Search.C60eD4CL.js"` (the bundle name changes with each build) |
| `Search.C60eD4CL.js` | `GET /_assets/Search.C60eD4CL.js` | public Meilisearch key (`Authorization: Bearer …`), indexes `movies-v2`, `tv-shows-v2` |
| `search-znachor.json` | search `Znachor` | `Znachor` 2023 `/filmy/obyczajowe/znachor/`, then a fuzzy `Uległość` 2024 |
| `search-diuna.json` | search `Diuna` | same title twice: `Diuna` 2021 `/filmy/sci-fi/diuna/`, then `Diuna` 1984 `/filmy/przygodowe/diuna-1984/` |
| `search-wodogrzmoty-male.json` | search `Wodogrzmoty` | one `tv-shows-v2` hit: `Wodogrzmoty Małe` 2012 `/bajki/wodogrzmoty-male/` |
| `search-dexter.json` | search `Dexter` | `tv-shows-v2` hits `Dexter` 2006 `/seriale/dexter/` and two spin-offs, then fuzzy movies |
| `movie-znachor.html` | `GET /filmy/obyczajowe/znachor/` | JSON-LD `Movie`: `alternateName` `Forgotten Love`, `sameAs` TMDB `movie/1081676`; iframe `bysesukior.com/e/2ot66w047b9d` |
| `movie-diuna.html` | `GET /filmy/sci-fi/diuna/` | TMDB `movie/438631`, iframe `bysesukior.com/e/d85cn46mrq07` |
| `movie-diuna-1984.html` | `GET /filmy/przygodowe/diuna-1984/` | TMDB `movie/841`, iframe `bysesukior.com/e/r8i25v0gkfel` |
| `series-wodogrzmoty-male.html` | `GET /bajki/wodogrzmoty-male/` | JSON-LD `TVSeries`, `sameAs` TMDB `tv/40075` (cartoon) |
| `episode-wodogrzmoty-male-1-1.html` | `GET /bajki/wodogrzmoty-male/1/1/` | `TVEpisode` without a TMDB link; iframe `bysesukior.com/e/38h0krrff44k` |
| `series-dexter.html` | `GET /seriale/dexter/` | JSON-LD `TVSeries`, `sameAs` TMDB `tv/1405` |
| `episode-dexter-1-1.html` | `GET /seriale/dexter/1/1/` | iframe `bysesukior.com/e/wewhpxkxt9qf` |

## cda/

Recorded 2026-12-05 from this Mac with Python `urllib` (desktop Chrome UA, header `Accept: application/vnd.cda.public+json`:
without it the API answers 401). Search: `GET https://api.cda.pl/video/search?query={q}&page=1&limit=40`; video:
`GET https://api.cda.pl/video/{id}`. Trimmed: search hits lose `thumb`; videos lose `description`, `actors`, `author`,
thumbnails, `tags`, `markers`, `ads`, `imdb`, `parental_guide` and `view` (a view-tracking `ts`/`key`). Scrubbed: the
secure-link token and expiry in stream URLs → `REDACTED/0`.

| File | Request | What it shows |
|---|---|---|
| `search-sami-swoi-1967.json` | search `Sami swoi 1967` | 5 free full uploads (480p–1080p, titles like `Sami. Swoi. 1967`, `Sami Swoi (1967) [Film PL]`, `Sami swoi-1967-film fabularny-(wersja oryginalna czarno-biała)`), a 36 s `#SHORTS`, premium films (`premium: true`, `premium_free: false`) |
| `search-seksmisja-1984.json` | search `Seksmisja 1984` | no match: `Seksmisja 2020 (parodia)` (237 s) and a `premium_free` film with another title |
| `search-kiler-1997.json` | search `Kiler 1997` | no match: Kiler (1997) is not a free upload; `Killer per caso … (1997)- lektor`, `Serial Killer Wives - S01E04`, premium films |
| `search-ranczo-leny-s01e02.json` | search `Ranczo Leny S01E02` | one hit `Ranczo leny (S1E2) - Nie oddam mistrala` (the API matches `S01E02` to `S1E2`) |
| `video-14672518e7-200.json` | video `14672518e7` (Sami swoi) | free upload: `qualities[].file` empty, `quality_adaptive.manifest_h264_hls` = HLS master with 360p–1080p |
| `video-247605896-200.json` | video `247605896` (Pod dnem) | `premium: true`, `premium_free: true`: HLS master and mp4 `qualities[].file` both open |
| `video-212658219a-200.json` | video `212658219a` (Dzień sąsiada) | premium only: `quality_adaptive: null`, every `qualities[].file` empty |
| `video-999999999zz-404.json` | video `999999999zz` | HTTP 404 `{"error":"video_not_found","error_code":9040}` |

## ogladaj/

Recorded 2026-12-05 from the Mac with curl (desktop Chrome User-Agent, no cookies; plain 200, no challenge). Search:
`GET https://ogladaj.cc/index.php?do=search&subaction=search&story={q}` (DLE; matches substrings, also in hidden fields that
hold the IMDb and TMDB ids). Search pages are trimmed to `#dle-content` up to `<footer`, film pages from `full-k1no_title` to
`page__player-bottom`. No personal data in the bodies.

| File | Request | What it shows |
|---|---|---|
| `search-tt15239678.html` | `story=tt15239678` | one card: `Diuna  Część druga` `/film/542-diuna-cz-druga.html`, year tag `2024` |
| `search-tt6263850.html` | `story=tt6263850` | one card: Deadpool & Wolverine `/film/239-…` |
| `search-tt31227572.html` | `story=tt31227572` | one card: Predator: Strefa zagrożenia `/film/2316-…` |
| `search-1276722.html` | `story=1276722` (TMDB id) | one card `/film/3301-…`, whose page names the TMDB id, not an IMDb id |
| `search-27205.html` | `story=27205` (TMDB id of Inception) | substring hit in a hidden field: Pszczelarz (another film) |
| `search-9360.html` | `story=9360` (TMDB id of Anaconda 1997) | 6 unrelated cards (substring hits, e.g. `tt31939360`) |
| `search-empty.html` | `story=tt1375666` (Inception, not on the site) | no cards |
| `film-542-diuna-czesc-druga.html` | `GET /film/542-diuna-cz-druga.html` | tabs `Mono`, `Dubbing`, `EN`: two `csst.online/embed/{id}/` and `autoembed.pro/embed/movie/tt15239678`; `lek` Lektor, Dubbing |
| `film-239-deadpool-wolverine.html` | `GET /film/239-deadpool-wolverine.html` | tabs `Vito` (`player.xn--ogldaj-y0a.com`, DNS does not resolve), `Mono` csst.online, `Dubbing` fsst.online, `EN` |
| `film-2316-predator-strefa-zagrozenia.html` | `GET /film/2316-predator-strefa-zagroenia.html` | `lek` `Lektor AI cam`, no `hd` field |
| `film-3301-posluchaj-co-chce-ci-powiedziec.html` | `GET /film/3301-posuchaj-co-chc-ci-powiedzie.html` | `autoembed.pro/embed/movie/1276722` (TMDB id), Polish film |
| `film-487-pszczelarz.html` | `GET /film/487-pszczelarz.html` | `autoembed` names tt15314262 |
| `film-3408-bordo.html`, `film-3164-stan-wyjatkowy.html`, `film-3111-droga-mleczna.html` | the first three `story=9360` hits | each names another IMDb id |

## maxvod/

Recorded on 2026-12-05 from this Mac with Node `fetch` (desktop Chrome User-Agent, `Referer: https://maxvod.tv/`, no
cookies, `redirect: 'manual'`). Pages are kept whole (no session data in them: `LOGGED_IN = false`). Without a maxvod
Referer `/player/…` and `/player/play/…` answer 302 to `/login`.

| File | Request | What it shows |
|---|---|---|
| `search-diuna.html` | `GET /search?q=Diuna` | 4 movie and 2 series cards; `/movie/diuna-dune-1984` is the 2021 film (card year `2021`, the slug lies), `Diuna 3D / Dune 3D` 1984 |
| `search-dune.html` | `GET /search?q=Dune` | substring search: the same Diuna cards plus `Ładunek…` titles |
| `search-diuna-proroctwo.html` | `GET /search?q=Diuna%3A%20Proroctwo` | one series card `Diuna: Proroctwo` (no original title in `alt`), year 2024 |
| `search-no-results.html` | `GET /search?q=Qwxzv%20Plorkt` | `Brak wyników`, no cards |
| `movie-diuna-dune-1984.html` | `GET /movie/diuna-dune-1984` | movie page: `imdb.com/title/tt1160419`, year `bi-calendar3` 2021 (series pages name no IMDb id) |
| `player-diuna-dune-1984.html` | `GET /player/diuna-dune-1984` | `const SOURCES` with 2 `video` (own CDN) and 7 `iframe` sources, `langKey` `polski`/`lektor`, quality `1080p`/`HD` |
| `player-diuna-proroctwo-s1e2.html` | `GET /player/series/diuna-proroctwo-dune-prophecy?sezon=1&odcinek=2` | `EP_SEZON = 1; EP_ODCINEK = 2`, 15 iframe sources (`variant: original` among them), `lektor`/`napisy`, quality `720p`/`Wysoka` |
| `player-diuna-proroctwo-s9e9.html` | same with `sezon=9&odcinek=9` | an episode the series lacks: the page serves S01E01 (`EP_SEZON = 1; EP_ODCINEK = 1`) |
| `play-locations.json` | `GET /player/play/{uuid}[?original=1]` for every iframe source of the two player pages | path → 302 `Location`: voe.sx, streamlyplayero.online, bysezoxexe.com, doodstream.com, myvidplay.com, vidmoly.net, lulustream.com, luluvdo.com, vidara.to, savefiles.com, veev.to, each with maxvod's `md5`/`expires` query |
| `throttle-429.html` | ~50 `/player/play/…` requests in 3 s | throttle page `Zbyt wiele żądań`: HTTP 429, `Retry-After: 10` (lifted after 10 s) |

## filmyonline/

Recorded on 2026-12-05 from the server (home IP) with Node `fetch`: one Byparr solve of `https://filmyonline.cc/`
(~77 s, Firefox/Windows User-Agent), then every request with that User-Agent, `cf_clearance` only,
`Referer: https://filmyonline.cc/` and `Accept: application/json`. The API answers the same without `XSRF-TOKEN`, without the
session cookie, with a stale one, without `X-XSRF-TOKEN` and without `Accept`; a missing or foreign `Referer` gives 401.
Every response sets fresh `XSRF-TOKEN` and session cookies (2 h); `cf_clearance` lasts a year. Trimmed like `obejrzyj/`:
`seo` and `credits` dropped, and from `title` / `episode` also `images`, `keywords`, `genres`, `production_countries`,
`primary_video`. No cookies, tokens or IPs in the files.

| File | Request | What it shows |
|---|---|---|
| `search-kiler.json` | `GET /api/v1/search/Kiler?loader=searchAutocomplete` | 4 movies; `Kiler` 1997 (tt0127626, id 26125) is the last, after `Kiler-ów 2-óch` |
| `search-diuna.json` | `GET /api/v1/search/Diuna?loader=searchAutocomplete` | `Diuna` 2021 (id 270) and 1984 (id 271), `Diuna: Część druga` (id 272), series `Diuna: Proroctwo` and `Diuna` 2000 (`is_series: true`) |
| `search-oppenheimer.json` | `GET /api/v1/search/Oppenheimer?loader=searchAutocomplete` | `Oppenheimer` 2023 (tt15398776, id 1637) second, behind a documentary; people mixed in (`model_type: person`, `imdb_id` `nm…` or null, no `year`) |
| `search-breaking-bad.json` | `GET /api/v1/search/Breaking%20Bad?loader=searchAutocomplete` | series `Breaking Bad` (tt0903747, id 1164) and two El Camino movies |
| `search-no-results.json` | `GET /api/v1/search/Qwxzv%20Plorkt?loader=searchAutocomplete` | `results: []` |
| `title-26125-kiler.json` | `GET /api/v1/titles/26125?loader=titlePage` | `full` `hd` `pl` videos on `myvidplay.com` and `streamtape.com` (name `Kiler PL`), one youtube `trailer` |
| `title-272-diuna-czesc-druga.json` | `GET /api/v1/titles/272?loader=titlePage` | `filemoon.sx` ×2 and `dood.li`; version only in `name`: `… LektorPL`, `HD DUBBING PL`, `HD ENG` (filemoon ids are dead: Byse 404) |
| `title-580-gladiator-2.json` | `GET /api/v1/titles/580?loader=titlePage` | `listeamed.net` (VidGuard, not dood) and `do7go.com`, both `Gladiator II LektorPL`; trailers and featurettes |
| `title-12517-minecraft.json` | `GET /api/v1/titles/12517?loader=titlePage` | `dsvplay.com` `DubbingPL`, `vidara.to` `ENG/NapisyPL/DubbingPL`, `anonmp4.help` `ENG/DubbingPL` |
| `title-271-diuna-1984.json` | `GET /api/v1/titles/271?loader=titlePage` | no `full` video, only `trailer`, `clip`, `teaser` and `behind the scenes` |
| `title-404.json` | `GET /api/v1/titles/99999999?loader=titlePage` | HTTP 404 `No query results for model [App\Models\Title] 99999999` |
| `episode-1164-s01e01.json` | `GET /api/v1/titles/1164/seasons/1/episodes/1?loader=episodePage` | `episode.videos[]`: one `dsvplay.com` video, name `Odcinek 1` (no version) |
| `episode-404.json` | `GET /api/v1/titles/1164/seasons/1/episodes/99?loader=episodePage` | HTTP 404 `… [App\Models\Episode].` |
| `season-404.json` | `GET /api/v1/titles/1164/seasons/9/episodes/9?loader=episodePage` | HTTP 404 `… [App\Models\Season].` |
| `unauthorized-401.json` | the Kiler search without `Referer` (same cookie and UA) | HTTP 401 `{ "message": "" }` |
| `cf-challenge.html` | the Kiler search without `cf_clearance` (or with another User-Agent) | HTTP 403, `cf-mitigated: challenge`, `<title>Just a moment...`; cut after `</head>` (the challenge script and its tokens dropped) |

## premiumsmart/

Recorded on 2026-12-05 from this Mac with curl, headers `Referer: https://premiumsmart.eu/` and `Accept: application/json`,
logged in with a free test account (only the `remember_web_*` cookie sent: alone it opens the API). No cookie values,
e-mail, password or user data are stored. Trimmed by script: `seo`, `credits`, `episodes` dropped, from `title` / `episode`
also `images`, `keywords`, `genres`, `production_countries`, `primary_video`, `description`; `user_id` of videos → `null`;
`description` of search results dropped. `title-1195487-projekt-hail-mary.json` keeps the 2 `full` videos and one of each other
category (the recording had 89 videos, nearly all YouTube clips).

| File | Request | What it shows |
|---|---|---|
| `login-wrong-password-422.json` | `POST /auth/login` JSON `{email, password, remember: true}` with a wrong password | HTTP 422 `Te dane logowania nie pasują do żadnego konta.` A good password: HTTP 200 (`bootstrapData` with the user, ~200 KB, not stored) and `Set-Cookie: remember_web_59ba36addc2b2f9401580f014c7f58ea4e30989d=…` (30 days) next to `XSRF-TOKEN` and `premiumsmart_session`; `GET /login` before it sets those two |
| `login-csrf-419.json` | `POST /auth/login` without the `X-XSRF-TOKEN` header and cookies | HTTP 419 `CSRF token mismatch.` |
| `search-diuna.json` | `GET /api/v1/search/Diuna?loader=searchPage` | three titles: `Diuna` 2021 (tt1160419, id 1196496), `Diuna: Część druga`, series `Diuna: Proroctwo` |
| `search-diuna-proroctwo.json` | `GET /api/v1/search/Diuna%3A%20Proroctwo?loader=searchPage` | series `Diuna: Proroctwo` (tt10466872, id 1196498) |
| `search-wicked-na-dobre.json` | `GET /api/v1/search/Wicked%3A%20na%20dobre?loader=searchPage` | `Wicked: na dobre` (tt19847976, id 1195858) |
| `search-oppenheimer.json` | `GET /api/v1/search/Oppenheimer?loader=searchPage` | title not on the site: only `person` results |
| `title-1196496-diuna.json` | `GET /api/v1/titles/1196496?loader=titlePage` (logged in) | 2 `trailer` (YouTube) and 6 `full` `Lektor PL` 1080p: `bysetayico.com` (Byse), `peeplayer.com`, `vids.st`, `vidaraa.cc`, `player.abyssplayer.com`, `streamtape.com` |
| `title-1196496-guest.json` | the same without a cookie (a bogus remember cookie answers the same) | HTTP 200, `requires_auth: true`, only the 2 trailers |
| `title-1195858-wicked-na-dobre.json` | `GET /api/v1/titles/1195858?loader=titlePage` | `Dubbing`: Byse 1080p, `vidaraa.cc` 720p; a trailer |
| `title-1195487-projekt-hail-mary.json` | `GET /api/v1/titles/1195487?loader=titlePage` (trimmed, see above) | `trailer`, `behind the scenes`, `featurette`, `teaser`, `clip` and 2 `full` (Byse, `anonmp4.art`) |
| `episode-1196498-s01e01.json` | `GET /api/v1/titles/1196498/seasons/1/episodes/1?loader=episodePage` | `episode.videos[]`: Byse, peeplayer, vids.st, `vidaraa.cc` 720p, streamtape, all `Lektor PL` |
| `episode-404.json` | `GET /api/v1/titles/1196498/seasons/1/episodes/99?loader=episodePage` | HTTP 404 `No query results for model [App\Models\Episode].` |

Without `Referer` the API answers 401 `{"message":""}`. Language types seen live: `Lektor PL`, `PL`, `Dubbing` (`Lektor AI` and
`CAM` come from the ticket, no title with them found; the test uses made-up videos for those).
