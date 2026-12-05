<div align="center">

<img src="static/logo.png" width="112" alt="PL Streams">

# PL Streams

**A Stremio and AIOStreams addon with streams from Polish sites: Polish voice-over, dubbing and subtitles.**

[Polski](README.md) · **English**

</div>

> [!CAUTION]
> **Do not expose the addon to the internet.** The addon has no login. Anyone who opens `/configure`
> can generate their own URL and use your server, your IP and your connection, and with MediaFlow also
> your upload for all the video traffic. PL Streams is for self-hosters, for their own use: run it only
> inside your home network or your own VPN.

## 📑 Contents

- [📺 What it is](#-what-it-is)
- [✅ Compatibility](#-compatibility)
- [🌐 Supported sites](#-supported-sites)
- [🎬 Video hostings](#-video-hostings)
- [🔄 How it works](#-how-it-works)
- [🧭 Configurator](#-configurator)
- [🧩 Deployment components](#-deployment-components)
- [🔒 Security and network](#-security-and-network)
- [🏡 Where to host](#-where-to-host)
- [🚀 Deploy with Docker Compose](#-deploy-with-docker-compose)
- [🔧 Variables in `.env`](#-variables-in-env)
- [📲 Install in Stremio and AIOStreams](#-install-in-stremio-and-aiostreams)
- [💻 Development](#-development)
- [📜 Disclaimer](#-disclaimer)

## 📺 What it is

PL Streams is a [Stremio](https://www.stremio.com/) addon that adds streams from Polish movie and TV
sites.

- For an IMDb id it gets the Polish title and year from TMDB, searches the chosen sites and collects
  links to video hostings.
- It resolves the links to direct stream URLs, with no ads and no intermediate pages.
- It names streams in a torrent-like format (version, quality), so
  [AIOStreams](https://github.com/Viren070/AIOStreams) filters and sorts them correctly.
  The quality (720p, 1080p, etc.) comes from the site's own label (if the site gives one), so it
  does not always match the real video resolution.
- It has a browser configurator (PL/EN): sites and hostings, CAM and AI versions, time limit. The
  settings go encrypted into the manifest URL, so the server keeps no user accounts.

## ✅ Compatibility

| Client | Status |
|---|---|
| AIOStreams: desktop and Android TV | ✅ tested |
| WuPlay | ✅ tested |
| Nuvio | 🟡 partly tested in the macOS desktop app: streams from some hostings (e.g. Byse, vidara) start very slowly, up to about a minute; cause unknown |
| Stremio (without AIOStreams) | ✅ tested in web.stremio.com |

## 🌐 Supported sites

| Site | Notes |
|---|---|
| bajeczki24.pl | |
| cda.pl | free movies only (no premium); matched by the upload title |
| filman.cc | needs a free account, entered in the configurator |
| filmyonline.cc | behind Cloudflare: the addon uses Byparr |
| maxvod.tv | the site's own files are skipped (they need a Referer header) |
| obejrzyj.to | |
| ogladaj.cc | movies only; the same files as seriale.vip |
| premiumsmart.eu | needs a free account (e-mail and password), entered in the configurator |
| seriale.vip | |
| vestroiakr.blogspot.com | |
| zaluknij.cc | behind Cloudflare: the addon uses Byparr |

Sites behind Cloudflare (filmyonline.cc, zaluknij.cc): the first requests after the addon starts (or after the cookie
expires) give no streams from them for about a minute, while Byparr solves the challenge.

## 🎬 Video hostings

A site gives only a link to a hosting. The addon turns that link into a stream URL itself, or hands it
to MediaFlow Proxy.

| Mode | Hostings | What you need |
|---|---|---|
| **Direct** (extractor in the addon) | Byse (incl. FileMoon), cda.pl, savefiles, Streamtape, vidara, vidneo, KVS (fsst.online, secvideo1.online) | the addon only |
| **Via MediaFlow** | Voe, Doodstream, Vidmoly, Vidoza | addon + MediaFlow Proxy |

Byse, KVS and Streamtape bind the stream URL to the IP that extracted it. On the home network the player plays such
a stream directly. Away from home (e.g. on LTE) the addon sends it through MediaFlow (variable
`HOME_NETS`).

## 🔄 How it works

<p align="center"><img src="docs/diagrams/en-flow.svg" alt="How it works: player, addon, TMDB, sites, hostings, MediaFlow"></p>

1. The player asks the addon for streams for an IMDb id.
2. The addon gets the Polish title and year from TMDB.
3. The addon searches the chosen sites. For sites behind Cloudflare, Byparr solves the challenge and
   returns a cookie.
4. The addon turns hosting links into stream URLs: (4a) itself or (4b) through MediaFlow.
5. The addon returns the stream list within the time limit (default 5.5 s). Slow links, e.g. Byse,
   finish in the background and are ready on the next open.
6. The player plays the stream (6a) from the hosting directly or (6b) through MediaFlow, which relays
   all the video traffic.

## 🧭 Configurator

The configurator is at `/configure`. It has three steps: sources, hostings, install.

| 1. Sources | 2. Hostings and options | 3. Install |
|:---:|:---:|:---:|
| <img src="docs/screenshots/en-1-sources.png" alt="Step 1: sources"> | <img src="docs/screenshots/en-2-hostings.png" alt="Step 2: hostings and options"> | <img src="docs/screenshots/en-3-install.png" alt="Step 3: install"> |

## 🧩 Deployment components

| Component | Image | Purpose | Required |
|---|---|---|---|
| **addon** | built from this repo (`Dockerfile`, Node 22) | Stremio API, configurator, site search, extractors, `/play` redirects | yes |
| **Byparr** | `ghcr.io/thephaseless/byparr` | solves the Cloudflare challenge (filmyonline.cc, zaluknij.cc) and hands the cookie to the addon | yes |
| **MediaFlow Proxy** | `ghcr.io/mhdzumair/mediaflow-proxy-light` | extractors for hostings the addon does not handle itself; video proxy for IP-bound streams | no, but gives more hostings |
| **reverse proxy** | your own (Caddy, Nginx Proxy Manager, Traefik, …) | HTTPS for the addon and MediaFlow inside the home network (the domain points to a private IP) | for Stremio |

The `addon-data` volume (`/data`) keeps the Cloudflare cookies (one per site) and the filman.cc and premiumsmart.eu sessions across restarts.

## 🔒 Security and network

> [!WARNING]
> **Do not port-forward to the addon or to MediaFlow.** The configurator is open to anyone who knows the
> address. There are no accounts, passwords or limits. A stranger gets full use of your addon and your
> MediaFlow.

- Each manifest URL contains the complete configuration. Whoever has the URL can use the addon.
- MediaFlow stream URLs contain `MEDIAFLOW_PASSWORD`. Whoever has the manifest URL can also use your
  MediaFlow. Do not share the manifest URL.
- Stremio needs HTTPS. That does not need access from the internet: use a domain that points to the
  server's private IP and a Let's Encrypt certificate with DNS validation (DNS-01).

### 🏠 Scenario A: one home network (recommended)

<p align="center"><img src="docs/diagrams/en-lan.svg" alt="Scenario A: everything in one home network"></p>

- The player, AIOStreams (if you use it), the reverse proxy and the PL Streams stack run in one network.
- Only outgoing connections reach the internet: to the sites, hostings and TMDB.
- Video through MediaFlow stays inside the local network and uses no upload.

### 🛰️ Scenario B: AIOStreams on a VPS + VPN

<p align="center"><img src="docs/diagrams/en-vpn.svg" alt="Scenario B: AIOStreams on a VPS connected to home through a VPN"></p>

If AIOStreams runs on a VPS, connect the VPS to your home network through a VPN (e.g. WireGuard,
Tailscale). The addon is still not exposed to the internet. Know where the traffic goes:

- **Stream lists:** AIOStreams asks the addon through the VPN tunnel. This is small traffic.
- **Video goes to the player, not through AIOStreams.** The player gets hosting URLs,
  `ADDON_PUBLIC_URL` (`/play`) and `MEDIAFLOW_PUBLIC_URL` from AIOStreams. The player must reach these
  addresses: at home through the LAN, away from home through the VPN.
- **Away from home:** hostings via MediaFlow, and Byse, KVS and Streamtape (bound to the home IP), go from the
  hosting to MediaFlow at home, then through the VPN to the phone. This traffic uses your upload.
- **Proxy in AIOStreams:** if you turn it on, the video also goes through the VPS. The traffic then
  flows through the tunnel to the VPS and from the VPS to the player.
- **`HOME_NETS`:** put only the LAN there. A VPN client fetches the stream from its own IP, unless all
  its traffic goes through the tunnel to your home.

## 🏡 Where to host

> [!IMPORTANT]
> **Deploy it in a homelab with a residential IP.** Sites and hostings block datacenter IPs: VPSes and
> cloud servers get more Cloudflare challenges, 403 errors and empty results.

- The addon and MediaFlow send requests from the server's IP. To the sites and hostings, the traffic
  looks like an ordinary home user.
- With MediaFlow, the video goes through the server. When the player is away from home, one 1080p
  stream takes a few Mb/s of upload.

## 🚀 Deploy with Docker Compose

**Requirements:** Docker with Compose v2, a free [TMDB API key](https://www.themoviedb.org/settings/api)
(v3), and for Stremio a domain with an HTTPS certificate.

**1. Get the repo and prepare `.env`:**

```sh
git clone https://github.com/blefusku/pl-streams-addon.git
cd pl-streams-addon
cp .env.example .env
openssl rand -hex 32   # put the output in SECRET_KEY
```

**2. Fill in `.env`.** Minimum:

```ini
SECRET_KEY=<output of openssl rand -hex 32>
TMDB_API_KEY=<TMDB API v3 key>
LAN_IP=192.168.1.15                         # server IP the ports are published on
ADDON_PUBLIC_URL=https://pls.home.example   # address the player uses to reach the addon (LAN or VPN)
```

With MediaFlow, add:

```ini
MEDIAFLOW_PASSWORD=<long random password>
MEDIAFLOW_PUBLIC_URL=https://pls.home.example/mf
MEDIAFLOW_PATH=/mf                          # only when MediaFlow runs under a subpath
HOME_NETS=192.168.1.0/24                    # home network: IP-bound streams play directly here
```

**3. Start it.** Run the commands in the repo folder.

```sh
# direct hostings only: addon + Byparr
docker compose -f deploy/compose.yml --env-file .env up -d --build

# with MediaFlow: addon + Byparr + MediaFlow Proxy
docker compose -f deploy/compose.yml -f deploy/compose.mediaflow.yml --env-file .env up -d --build
```

| Service | Port on `LAN_IP` |
|---|---|
| addon | `7000` |
| MediaFlow Proxy | `8889` |

**4. Check it:**

```sh
curl -s http://192.168.1.15:7000/manifest.json   # answer: JSON with "name": "PL Streams"
```

Open `http://192.168.1.15:7000/configure`. The badge in the header shows whether the addon sees MediaFlow.

**5. HTTPS in the reverse proxy (Stremio only), inside the home network only:**

> [!NOTE]
> AIOStreams, Nuvio and WuPlay do not need HTTPS. In these apps, add an `http` address with the local
> IP, e.g. `http://192.168.1.15:7000/…/manifest.json`. Then set `ADDON_PUBLIC_URL=http://192.168.1.15:7000`
> and `MEDIAFLOW_PUBLIC_URL=http://192.168.1.15:8889` in `.env`, and skip this step.


- Point the domain's DNS record to the reverse proxy's private IP, e.g. `pls.home.example` → `192.168.1.20`.
- Get a Let's Encrypt certificate with DNS validation (DNS-01). Do not open ports on the router.
- `https://pls.home.example` → `http://LAN_IP:7000`
- MediaFlow under a subpath: `https://pls.home.example/mf` → `http://LAN_IP:8889`. The proxy must strip
  the `/mf` prefix, and `MEDIAFLOW_PATH` must have the same value. Instead of a subpath you can give
  MediaFlow its own domain. Then leave `MEDIAFLOW_PATH` empty.
- Pass the `X-Real-IP` header. Without it, `HOME_NETS` cannot recognize clients on the home network.

**Update:**

```sh
git pull
docker compose -f deploy/compose.yml -f deploy/compose.mediaflow.yml --env-file .env up -d --build
```

## 🔧 Variables in `.env`

| Variable | Required | Description |
|---|---|---|
| `SECRET_KEY` | yes | Key the addon uses to encrypt the config in the manifest URL (incl. the filman.cc and premiumsmart.eu accounts) and `/play` tokens. A new key invalidates installed URLs. |
| `TMDB_API_KEY` | yes | TMDB API v3 key: Polish title and year for an IMDb id. |
| `LAN_IP` | yes | Host IP that Compose publishes the ports on. |
| `ADDON_PUBLIC_URL` | recommended | Addon address the player sees, used in manifest and `/play` URLs. Empty: the address from the request. |
| `MEDIAFLOW_PASSWORD` | with MediaFlow | MediaFlow API password. |
| `MEDIAFLOW_PUBLIC_URL` | with MediaFlow | MediaFlow address the player sees. |
| `MEDIAFLOW_PATH` | no | MediaFlow subpath behind a reverse proxy, e.g. `/mf`. Must match `MEDIAFLOW_PUBLIC_URL`. |
| `EXTRACT_MODE` | no | `lazy`: MediaFlow resolves a link only at playback, not when the stream list is built. |
| `HOME_NETS` | no | Home networks (CIDR, comma-separated). IP-bound streams play directly here, through MediaFlow elsewhere. Empty: always MediaFlow. |

## 📲 Install in Stremio and AIOStreams

1. Open `https://pls.home.example/configure`.
2. Choose the sites. For filman.cc enter the login and password of a free account, for premiumsmart.eu the e-mail and password.
3. Choose the hostings and options: CAM versions, AI versions, response time limit.
4. Click **Generate URL**.
5. Click **Install in Stremio**, or copy the manifest URL.

> [!TIP]
> In AIOStreams, add a custom addon and paste the manifest URL. Set its addon Timeout at least 500 ms
> above the time limit from the configurator. Otherwise AIOStreams cuts the request and shows no PL
> Streams streams. Plain Stremio waits about 5 s: set the limit to 4500 ms there.

> [!WARNING]
> **PL Streams streams show up only after a refresh.** Cause: the AIOStreams Addon Fetching Strategy is
> **Dynamic** with an exit condition shorter than the PL Streams response time, e.g.
> `totalTimeTaken > 3500`. AIOStreams checks the condition after each addon responds. When the
> condition is true, AIOStreams sends the list at once and skips the addons that did not respond yet.
> The PL Streams result goes into the AIOStreams cache, so the next refresh shows it. The addon Timeout
> does not help here: the exit condition ends the request earlier.
>
> Fixes (recommended first):
>
> 1. Add PL Streams to the exit condition, e.g. `totalTimeTaken > 3500 and 'PL Streams' in queriedAddons`.
>    Use the addon name that AIOStreams shows.
> 2. Choose a strategy that waits for all addons. Each request then takes as long as the slowest addon
>    (at most its Timeout).
> 3. Set the configurator time limit below the exit condition threshold. Slow sites (e.g. filman.cc)
>    then do not return their streams in time.

Stremio installs addons from outside `localhost` only from an HTTPS address. AIOStreams, Nuvio and
WuPlay accept an `http` address with the local IP, e.g. `http://LAN_IP:7000`.

## 💻 Development

```sh
npm test            # tests, Node 22.18+, no network (recorded answers in test/fixtures)
npm run typecheck   # TypeScript
cp .env.example .env && docker compose up --build   # local stack with MediaFlow: http://localhost:7000/configure
```

## 📜 Disclaimer

PL Streams does not host or store any content. The addon searches links that the sites publish
themselves and passes them to the player. You are responsible for which sites you use and whether that
is legal in your country. The project is meant for private use.
