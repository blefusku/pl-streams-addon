<div align="center">

<img src="static/logo.png" width="112" alt="PL Streams">

# PL Streams

**Addon do Stremio i AIOStreams ze streamami z polskich serwisów: lektor, dubbing, napisy PL.**

**Polski** · [English](README.en.md)

</div>

> [!CAUTION]
> **Nie wystawiaj addonu do internetu.** Addon nie ma logowania. Każdy, kto otworzy `/configure`,
> wygeneruje własny URL i użyje Twojego serwera, Twojego IP i Twojego łącza, a z MediaFlow także
> Twojego uploadu na cały ruch wideo. PL Streams jest dla self-hosterów, na własne potrzeby: uruchamiaj
> go tylko w swojej sieci domowej albo w swojej sieci VPN.

## 📑 Spis treści

- [📺 Co to jest](#-co-to-jest)
- [✅ Zgodność](#-zgodność)
- [🌐 Obsługiwane serwisy](#-obsługiwane-serwisy)
- [🎬 Hostingi wideo](#-hostingi-wideo)
- [🔄 Jak to działa](#-jak-to-działa)
- [🧭 Konfigurator](#-konfigurator)
- [🧩 Elementy wdrożenia](#-elementy-wdrożenia)
- [🔒 Bezpieczeństwo i sieć](#-bezpieczeństwo-i-sieć)
- [🏡 Gdzie hostować](#-gdzie-hostować)
- [🚀 Wdrożenie z Docker Compose](#-wdrożenie-z-docker-compose)
- [🔧 Zmienne w `.env`](#-zmienne-w-env)
- [📲 Instalacja w Stremio i AIOStreams](#-instalacja-w-stremio-i-aiostreams)
- [💻 Rozwój](#-rozwój)
- [📜 Zastrzeżenia](#-zastrzeżenia)

## 📺 Co to jest

PL Streams to addon do [Stremio](https://www.stremio.com/), który dodaje streamy z polskich serwisów
z filmami i serialami.

- Dla IMDb id pobiera z TMDB polski tytuł i rok, szuka go w wybranych serwisach i zbiera linki do
  hostingów wideo.
- Rozwiązuje linki do bezpośrednich adresów streamów, bez reklam i bez stron pośrednich.
- Opisuje streamy w formacie nazw podobnym do torrentów (wersja, jakość), więc
  [AIOStreams](https://github.com/Viren070/AIOStreams) poprawnie je filtruje i sortuje.
  Jakość (720p, 1080p itd.) pochodzi z opisu na stronie serwisu (jeśli podaje takie informacje),
  więc nie zawsze odpowiada rzeczywistej rozdzielczości wideo.
- Ma konfigurator w przeglądarce (PL/EN): wybór serwisów i hostingów, wersje CAM i AI, limit czasu.
  Ustawienia trafiają zaszyfrowane do URL-a manifestu, więc serwer nie przechowuje kont użytkowników.

## ✅ Zgodność

| Klient | Stan |
|---|---|
| AIOStreams: desktop i Android TV | ✅ przetestowane |
| WuPlay | ✅ przetestowane |
| Nuvio | 🟡 częściowo przetestowane w aplikacji desktop na macOS: streamy z niektórych hostingów (np. Byse, vidara) startują bardzo wolno, nawet ok. minuty; przyczyna nieznana |
| Stremio (bez AIOStreams) | ✅ przetestowane w web.stremio.com |

## 🌐 Obsługiwane serwisy

| Serwis | Uwagi |
|---|---|
| bajeczki24.pl | |
| cda.pl | tylko darmowe filmy (bez premium); dopasowanie po tytule wgranego pliku |
| filman.cc | wymaga darmowego konta, podanego w konfiguratorze |
| filmyonline.cc | za Cloudflare: addon używa Byparr |
| maxvod.tv | własne pliki serwisu pominięte (wymagają nagłówka Referer) |
| obejrzyj.to | |
| ogladaj.cc | tylko filmy; te same pliki co seriale.vip |
| premiumsmart.eu | wymaga darmowego konta (e-mail i hasło), podanego w konfiguratorze |
| seriale.vip | |
| vestroiakr.blogspot.com | |
| zaluknij.cc | za Cloudflare: addon używa Byparr |

Serwisy za Cloudflare (filmyonline.cc, zaluknij.cc) przez ok. minutę po starcie addonu (albo po wygaśnięciu cookie) nie dają
streamów, bo Byparr w tym czasie rozwiązuje challenge.

## 🎬 Hostingi wideo

Serwis daje tylko link do hostingu. Addon sam zamienia ten link na adres streamu albo przekazuje go do
MediaFlow Proxy.

| Tryb | Hostingi | Co jest potrzebne |
|---|---|---|
| **Bezpośrednio** (extractor w addonie) | Byse (z FileMoon), cda.pl, savefiles, Streamtape, vidara, vidneo, KVS (fsst.online, secvideo1.online) | sam addon |
| **Przez MediaFlow** | Voe, Doodstream, Vidmoly, Vidoza | addon + MediaFlow Proxy |

Byse, KVS i Streamtape wiążą adres streamu z IP, z którego addon go pobrał. W sieci domowej player gra taki stream
bezpośrednio. Poza domem (np. na LTE) addon kieruje go przez MediaFlow (zmienna `HOME_NETS`).

## 🔄 Jak to działa

<p align="center"><img src="docs/diagrams/pl-flow.svg" alt="Jak to działa: player, addon, TMDB, serwisy, hostingi, MediaFlow"></p>

1. Player pyta addon o streamy dla IMDb id.
2. Addon pobiera z TMDB polski tytuł i rok.
3. Addon szuka tytułu w wybranych serwisach. Dla serwisów za Cloudflare Byparr rozwiązuje challenge i
   oddaje cookie.
4. Addon zamienia linki do hostingów na adresy streamów: (4a) sam albo (4b) przez MediaFlow.
5. Addon zwraca listę streamów w limicie czasu (domyślnie 5,5 s). Wolne linki, np. Byse, kończą się w
   tle i są gotowe przy następnym otwarciu.
6. Player gra stream (6a) z hostingu bezpośrednio albo (6b) przez MediaFlow, który przekazuje cały
   ruch wideo.

## 🧭 Konfigurator

Konfigurator jest pod `/configure`. Prowadzi przez trzy kroki: źródła, hostingi, instalacja.

| 1. Źródła | 2. Hostingi i opcje | 3. Instalacja |
|:---:|:---:|:---:|
| <img src="docs/screenshots/pl-1-sources.png" alt="Krok 1: źródła"> | <img src="docs/screenshots/pl-2-hostings.png" alt="Krok 2: hostingi i opcje"> | <img src="docs/screenshots/pl-3-install.png" alt="Krok 3: instalacja"> |

## 🧩 Elementy wdrożenia

| Element | Obraz | Do czego służy | Wymagany |
|---|---|---|---|
| **addon** | budowany z tego repo (`Dockerfile`, Node 22) | API Stremio, konfigurator, wyszukiwanie w serwisach, extractory, przekierowania `/play` | tak |
| **Byparr** | `ghcr.io/thephaseless/byparr` | rozwiązuje challenge Cloudflare (filmyonline.cc, zaluknij.cc) i oddaje cookie do addonu | tak |
| **MediaFlow Proxy** | `ghcr.io/mhdzumair/mediaflow-proxy-light` | extractory hostingów, których addon nie obsługuje sam; proxy wideo dla streamów związanych z IP | nie, ale daje więcej hostingów |
| **reverse proxy** | własne (Caddy, Nginx Proxy Manager, Traefik, …) | HTTPS dla addonu i MediaFlow w sieci domowej (domena wskazuje prywatny IP) | dla Stremio |

Wolumen `addon-data` (`/data`) przechowuje cookie Cloudflare (osobne dla każdego serwisu) i sesje filman.cc oraz premiumsmart.eu między restartami.

## 🔒 Bezpieczeństwo i sieć

> [!WARNING]
> **Nie rób port forwardingu do addonu ani do MediaFlow.** Konfigurator jest publiczny dla każdego, kto
> zna adres. Nie ma kont, haseł ani limitów. Obcy użytkownik dostaje pełny dostęp do Twojego addonu i
> Twojego MediaFlow.

- Każdy URL manifestu zawiera kompletną konfigurację. Kto ma URL, ten używa addonu.
- URL-e streamów MediaFlow zawierają `MEDIAFLOW_PASSWORD`. Kto ma URL manifestu, używa także Twojego
  MediaFlow. Nie udostępniaj URL-a manifestu.
- Stremio wymaga HTTPS. Do tego nie potrzebujesz dostępu z internetu: użyj domeny, która wskazuje
  prywatny IP serwera, i certyfikatu Let's Encrypt z weryfikacją DNS (DNS-01).

### 🏠 Scenariusz A: jedna sieć domowa (zalecane)

<p align="center"><img src="docs/diagrams/pl-lan.svg" alt="Scenariusz A: wszystko w jednej sieci domowej"></p>

- Player, AIOStreams (jeśli go używasz), reverse proxy i stos PL Streams działają w jednej sieci.
- Z internetem łączą się tylko połączenia wychodzące: do serwisów, hostingów i TMDB.
- Wideo przez MediaFlow płynie tylko w sieci lokalnej i nie zużywa uploadu.

### 🛰️ Scenariusz B: AIOStreams na VPS + VPN

<p align="center"><img src="docs/diagrams/pl-vpn.svg" alt="Scenariusz B: AIOStreams na VPS połączony z domem przez VPN"></p>

Jeśli AIOStreams działa na VPS, połącz VPS z siecią domową przez VPN (np. WireGuard, Tailscale). Addon
dalej nie jest wystawiony do internetu. Sprawdź, którędy płynie ruch:

- **Listy streamów:** AIOStreams pyta addon przez tunel VPN. To mały ruch.
- **Wideo idzie do playera, nie przez AIOStreams.** Player dostaje z AIOStreams adresy hostingów,
  `ADDON_PUBLIC_URL` (`/play`) i `MEDIAFLOW_PUBLIC_URL`. Player musi mieć dostęp do tych adresów: w
  domu przez LAN, poza domem przez VPN.
- **Poza domem:** hostingi przez MediaFlow oraz Byse, KVS i Streamtape (związane z domowym IP) idą z hostingu do
  MediaFlow w domu, a potem przez VPN do telefonu. Ten ruch zużywa Twój upload.
- **Proxy w AIOStreams:** jeśli je włączysz, wideo idzie też przez VPS. Ruch płynie wtedy przez tunel
  do VPS i z VPS do playera.
- **`HOME_NETS`:** wpisz tylko sieć LAN. Klient VPN pobiera stream z własnego IP, jeśli nie cały jego
  ruch idzie przez tunel do domu.

## 🏡 Gdzie hostować

> [!IMPORTANT]
> **Wdrażaj w homelabie z domowym (residential) IP.** Serwisy i hostingi blokują adresy IP centrów
> danych: VPS-y i chmura dostają częściej challenge Cloudflare, błędy 403 i puste wyniki.

- Addon i MediaFlow wysyłają zapytania z IP serwera. Dla serwisów i hostingów ruch wygląda jak ruch
  zwykłego domowego użytkownika.
- Z MediaFlow wideo przechodzi przez serwer. Gdy player jest poza domem, jeden stream 1080p zużywa
  kilka Mb/s uploadu.

## 🚀 Wdrożenie z Docker Compose

**Wymagania:** Docker z Compose v2, darmowy [klucz API TMDB](https://www.themoviedb.org/settings/api)
(v3), a dla Stremio także domena z certyfikatem HTTPS.

**1. Pobierz repo i przygotuj `.env`:**

```sh
git clone https://github.com/blefusku/pl-streams-addon.git
cd pl-streams-addon
cp .env.example .env
openssl rand -hex 32   # wynik wpisz jako SECRET_KEY
```

**2. Uzupełnij `.env`.** Minimum:

```ini
SECRET_KEY=<wynik openssl rand -hex 32>
TMDB_API_KEY=<klucz API TMDB v3>
LAN_IP=192.168.1.15                         # IP serwera, na którym addon wystawia porty
ADDON_PUBLIC_URL=https://pls.home.example   # adres, pod którym player widzi addon (w LAN lub VPN)
```

Z MediaFlow dodaj:

```ini
MEDIAFLOW_PASSWORD=<długie losowe hasło>
MEDIAFLOW_PUBLIC_URL=https://pls.home.example/mf
MEDIAFLOW_PATH=/mf                          # tylko gdy MediaFlow działa pod podścieżką
HOME_NETS=192.168.1.0/24                    # sieć domowa: tu streamy związane z IP grają bezpośrednio
```

**3. Uruchom.** Polecenia wykonaj w katalogu repo.

```sh
# tylko hostingi bezpośrednie: addon + Byparr
docker compose -f deploy/compose.yml --env-file .env up -d --build

# z MediaFlow: addon + Byparr + MediaFlow Proxy
docker compose -f deploy/compose.yml -f deploy/compose.mediaflow.yml --env-file .env up -d --build
```

| Usługa | Port na `LAN_IP` |
|---|---|
| addon | `7000` |
| MediaFlow Proxy | `8889` |

**4. Sprawdź:**

```sh
curl -s http://192.168.1.15:7000/manifest.json   # odpowiedź: JSON z "name": "PL Streams"
```

Otwórz `http://192.168.1.15:7000/configure`. Plakietka w nagłówku pokazuje, czy addon widzi MediaFlow.

**5. HTTPS w reverse proxy (tylko dla Stremio), tylko w sieci domowej:**

> [!NOTE]
> AIOStreams, Nuvio i WuPlay nie wymagają HTTPS. W tych aplikacjach dodaj adres `http` z lokalnym IP,
> np. `http://192.168.1.15:7000/…/manifest.json`. Wtedy w `.env` ustaw
> `ADDON_PUBLIC_URL=http://192.168.1.15:7000` i `MEDIAFLOW_PUBLIC_URL=http://192.168.1.15:8889`, a ten
> krok pomiń.


- Ustaw rekord DNS domeny na prywatny IP reverse proxy, np. `pls.home.example` → `192.168.1.20`.
- Pobierz certyfikat Let's Encrypt z weryfikacją DNS (DNS-01). Nie otwieraj portów na routerze.
- `https://pls.home.example` → `http://LAN_IP:7000`
- MediaFlow pod podścieżką: `https://pls.home.example/mf` → `http://LAN_IP:8889`. Proxy musi usunąć
  prefiks `/mf`, a `MEDIAFLOW_PATH` musi mieć tę samą wartość. Zamiast podścieżki możesz dać
  MediaFlow osobną domenę. Wtedy zostaw `MEDIAFLOW_PATH` puste.
- Przekaż nagłówek `X-Real-IP`. Bez niego `HOME_NETS` nie rozpozna klientów z sieci domowej.

**Aktualizacja:**

```sh
git pull
docker compose -f deploy/compose.yml -f deploy/compose.mediaflow.yml --env-file .env up -d --build
```

## 🔧 Zmienne w `.env`

| Zmienna | Wymagana | Opis |
|---|---|---|
| `SECRET_KEY` | tak | Klucz, którym addon szyfruje konfigurację w URL-u manifestu (także konta filman.cc i premiumsmart.eu) i tokeny `/play`. Zmiana klucza unieważnia zainstalowane URL-e. |
| `TMDB_API_KEY` | tak | Klucz API TMDB v3: polski tytuł i rok dla IMDb id. |
| `LAN_IP` | tak | IP hosta, na którym Compose wystawia porty. |
| `ADDON_PUBLIC_URL` | zalecana | Adres addonu, który widzi player, używany w URL-ach manifestu i `/play`. Pusta: adres z zapytania. |
| `MEDIAFLOW_PASSWORD` | z MediaFlow | Hasło API MediaFlow. |
| `MEDIAFLOW_PUBLIC_URL` | z MediaFlow | Adres MediaFlow, który widzi player. |
| `MEDIAFLOW_PATH` | nie | Podścieżka MediaFlow za reverse proxy, np. `/mf`. Musi pasować do `MEDIAFLOW_PUBLIC_URL`. |
| `EXTRACT_MODE` | nie | `lazy`: MediaFlow rozwiązuje link dopiero przy odtwarzaniu, nie przy liście streamów. |
| `HOME_NETS` | nie | Sieci domowe (CIDR, po przecinku). Tu streamy związane z IP grają bezpośrednio, poza nimi przez MediaFlow. Pusta: zawsze MediaFlow. |

## 📲 Instalacja w Stremio i AIOStreams

1. Otwórz `https://pls.home.example/configure`.
2. Wybierz serwisy. Dla filman.cc podaj login i hasło darmowego konta, dla premiumsmart.eu e-mail i hasło.
3. Wybierz hostingi i opcje: wersje CAM, wersje AI, limit czasu odpowiedzi.
4. Kliknij **Generuj URL**.
5. Kliknij **Zainstaluj w Stremio** albo skopiuj URL manifestu.

> [!TIP]
> W AIOStreams dodaj własny addon (custom addon) i wklej URL manifestu. Ustaw tam Timeout addonu co
> najmniej 500 ms powyżej limitu czasu z konfiguratora. Bez tego AIOStreams przerwie zapytanie i nie
> pokaże streamów PL Streams. Stremio bez AIOStreams czeka ok. 5 s: tam ustaw limit 4500 ms.

> [!WARNING]
> **Streamy PL Streams pojawiają się dopiero po odświeżeniu.** Przyczyna: w AIOStreams strategia
> pobierania addonów (Addon Fetching Strategy) to **Dynamic** z warunkiem wyjścia krótszym niż czas
> odpowiedzi PL Streams, np. `totalTimeTaken > 3500`. AIOStreams sprawdza warunek po odpowiedzi
> każdego addonu. Gdy warunek jest spełniony, AIOStreams od razu wysyła listę i pomija addony, które
> jeszcze nie odpowiedziały. Wynik PL Streams trafia do cache AIOStreams, więc następne odświeżenie go
> pokazuje. Timeout addonu tu nie pomaga: warunek wyjścia kończy zapytanie wcześniej.
>
> Rozwiązania (od zalecanego):
>
> 1. Dodaj PL Streams do warunku wyjścia, np. `totalTimeTaken > 3500 and 'PL Streams' in queriedAddons`.
>    Wpisz nazwę addonu taką, jaką ma w AIOStreams.
> 2. Wybierz strategię, która czeka na wszystkie addony. Każde zapytanie trwa wtedy tyle, ile
>    najwolniejszy addon (najwyżej jego Timeout).
> 3. Ustaw w konfiguratorze limit czasu poniżej progu z warunku wyjścia. Wolne serwisy (np. filman.cc)
>    nie zdążą wtedy oddać streamów.

Stremio instaluje addony spoza `localhost` tylko z adresu HTTPS. AIOStreams, Nuvio i WuPlay przyjmują
adres `http` z lokalnym IP, np. `http://LAN_IP:7000`.

## 💻 Rozwój

```sh
npm test            # testy, Node 22.18+, bez sieci (nagrane odpowiedzi w test/fixtures)
npm run typecheck   # TypeScript
cp .env.example .env && docker compose up --build   # lokalny stos z MediaFlow: http://localhost:7000/configure
```

## 📜 Zastrzeżenia

PL Streams nie hostuje ani nie przechowuje żadnych treści. Addon wyszukuje linki, które serwisy
publikują same, i przekazuje je do playera. Odpowiadasz za to, z jakich serwisów korzystasz i czy to
zgodne z prawem w Twoim kraju. Projekt jest przeznaczony do prywatnego użytku.
