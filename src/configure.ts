import { DIRECT_HOSTS, IP_BOUND } from './direct.ts';
import { MEDIAFLOW_HOSTS } from './mediaflow.ts';
import { SITES, type Account } from './source.ts';
import { TIMEOUT } from './config.ts';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Sources that need an account (fields `{source}_login`, `{source}_password`): off until the user picks them. */
export const ACCOUNTS = ['filman', 'premiumsmart'] as const;

const T = {
  pl: {
    other: 'English', steps: ['Źródła', 'Hostingi', 'Instalacja'], s1h: 'Wybierz źródła', s1p: 'Kolejne serwisy pojawią się tutaj, gdy będą gotowe.',
    pick: 'Wybierz co najmniej jedno źródło.', s2h: 'Hostingi wideo', s2p: 'Odznacz hostingi, z których addon ma nie zwracać linków.', use: 'Używaj', on: 'MediaFlow dostępny: wszystkie hostingi działają.',
    off: 'Ten serwer działa bez MediaFlow. Obsługiwane będą tylko hostingi bezpośrednie: ', host: 'Hosting', mode: 'Tryb', status: 'Status',
    direct: 'bezpośrednio', proxy: 'przez MediaFlow', ok: 'działa', no: 'wymaga MediaFlow', ipNo: 'może nie działać poza siecią, w której działa addon (np. na LTE); z MediaFlow działa wszędzie', ipMf: 'poza siecią addonu stream idzie przez MediaFlow', s3h: 'Gotowe', s3p: 'Skopiuj URL albo zainstaluj jednym kliknięciem.',
    s3none: 'Najpierw wybierz źródła i wygeneruj URL.', copy: 'Kopiuj', stremio: 'Zainstaluj w Stremio', aio: 'Dodaj do AIOStreams',
    aioHint: 'W AIOStreams dodaj własny addon i wklej skopiowany URL manifestu.', back: 'Wstecz', next: 'Dalej', gen: 'Generuj URL',
    mfY: 'MediaFlow: tak', mfN: 'MediaFlow: brak', films: 'filmy i seriale', url: 'URL manifestu',
    account: 'darmowe konto', login: { filman: 'Login do filman.cc', premiumsmart: 'E-mail do premiumsmart.eu' }, pass: 'Hasło', acct: 'Dane konta trafiają zaszyfrowane do URL-a manifestu.', noAcct: 'wymaga loginu i hasła.',
    opts: 'Wersje i jakość', cam: 'nagrania z kina, słaba jakość', ai: 'Wersje AI', aiP: 'lektor, napisy, dubbing generowane przez AI',
    limit: 'Limit czasu odpowiedzi (ms)',
    limitP: `Ile addon czeka na serwisy i hostingi, zanim odpowie (domyślnie ${TIMEOUT.def} ms). Linki, które nie zdążą, pominie w tej odpowiedzi i spróbuje ich znowu przy następnym otwarciu (Byse kończy się w tle). Dłuższy limit = więcej streamów, ale wolniejsza lista. W AIOStreams ustaw Timeout dodatku PL Streams co najmniej 500 ms większy od tej wartości, inaczej AIOStreams przerwie żądanie i nie pokaże żadnego streamu z PL Streams. Stremio bez AIOStreams czeka ok. 5 s, więc tam ustaw 4500.`,
  },
  en: {
    other: 'Polski', steps: ['Sources', 'Hostings', 'Install'], s1h: 'Choose sources', s1p: 'New services will show up here when they are ready.',
    pick: 'Choose at least one source.', s2h: 'Video hostings', s2p: 'Uncheck the hostings you do not want links from.', use: 'Use', on: 'MediaFlow available: every hosting works.',
    off: 'This server runs without MediaFlow. Only direct hostings will work: ', host: 'Hosting', mode: 'Mode', status: 'Status',
    direct: 'direct', proxy: 'via MediaFlow', ok: 'works', no: 'needs MediaFlow', ipNo: "may not play outside the addon's network (e.g. on LTE); with MediaFlow it works everywhere", ipMf: "outside the addon's network the stream goes through MediaFlow", s3h: 'Done', s3p: 'Copy the URL or install with one click.',
    s3none: 'Choose sources and generate the URL first.', copy: 'Copy', stremio: 'Install in Stremio', aio: 'Add to AIOStreams',
    aioHint: 'In AIOStreams add a custom addon and paste the copied manifest URL.', back: 'Back', next: 'Next', gen: 'Generate URL',
    mfY: 'MediaFlow: yes', mfN: 'MediaFlow: none', films: 'movies and series', url: 'Manifest URL',
    account: 'free account', login: { filman: 'filman.cc login', premiumsmart: 'premiumsmart.eu e-mail' }, pass: 'Password', acct: 'The account goes encrypted into the manifest URL.', noAcct: 'needs a login and password.',
    opts: 'Versions and quality', cam: 'cinema recordings, poor quality', ai: 'AI versions', aiP: 'voice-over, subtitles, dubbing made by AI',
    limit: 'Response time limit (ms)',
    limitP: `How long the addon waits for sites and hostings before it answers (default ${TIMEOUT.def} ms). Links that are not ready are left out of this answer and retried on the next open (Byse finishes in the background). A longer limit gives more streams but a slower list. In AIOStreams set the PL Streams addon Timeout at least 500 ms above this value, or AIOStreams cuts the request and shows no PL Streams stream. Plain Stremio waits about 5 s: set 4500 there.`,
  },
};

export const pickLang = (q: string | null, acceptLanguage = '') => (q === 'pl' || q === 'en' ? q : /^\s*pl/i.test(acceptLanguage) ? 'pl' : 'en');

const CSS = `[hidden]{display:none!important}body{margin:0;background:#F8FAFC;font-family:Inter,system-ui,sans-serif;color:#0F172A}
a{color:#1D4ED8}button{font:inherit;cursor:pointer}
main{max-width:800px;margin:0 auto;padding:40px 24px;display:flex;flex-direction:column;gap:28px}
header,.nav{display:flex;justify-content:space-between;align-items:center;gap:16px}
.nav{margin-top:24px}#next{margin-left:auto}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:20px}.right{display:flex;gap:16px;align-items:center}
.badge,.ok,.no{font-size:13px;font-weight:600;padding:6px 12px;border-radius:999px}.ok,.no{font-size:12px;padding:4px 10px}
.yes,.ok{background:#DCFCE7;color:#166534}.none,.no{background:#FEF3C7;color:#92400E}
.lang{min-height:36px;padding:0 12px;border-radius:8px;border:1px solid #CBD5E1;background:#fff;font-weight:600;color:#0F172A;text-decoration:none;display:inline-flex;align-items:center}
ol{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
ol button{width:100%;min-height:48px;display:flex;align-items:center;gap:10px;padding:0 14px;border-radius:12px;font-weight:600;border:1px solid #E2E8F0;background:#fff;color:#334155}
ol span{width:24px;height:24px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;font-size:12px;background:#E2E8F0;color:#475569}
ol .done span{background:#0F172A;color:#fff}ol .cur{background:#0F172A;border-color:#0F172A;color:#fff}ol .cur span{background:#DC143C;color:#fff}
.card{background:#fff;border:1px solid #E2E8F0;border-radius:20px;padding:32px;display:flex;flex-direction:column;gap:20px}
section{display:flex;flex-direction:column;gap:20px}h2{margin:0;font-size:26px}h3{margin:0;font-size:18px}p{margin:0;color:#475569}.err{color:#B91C1C}
.srcs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.srcs label{display:flex;flex-direction:column;gap:6px;padding:16px;border-radius:14px;border:1px solid #DC143C;background:#fff}
.srcs input{width:18px;height:18px;accent-color:#DC143C}
.srcs b{font-size:16px}.srcs small{font-size:13px;color:#64748B}
.acct{display:none;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}${ACCOUNTS.map((s) => `form:has(input[value="${s}"]:checked) #acct-${s}`).join(',')}{display:grid}
.acct label,.limit label{display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600}.acct p{grid-column:1/-1;font-size:13px}
.limit{display:flex;flex-direction:column;gap:8px;max-width:420px}.limit p{font-size:13px}
.acct input,.limit input{min-height:44px;padding:0 12px;border:1px solid #CBD5E1;border-radius:10px;font:inherit}
table{width:100%;border-collapse:collapse;font-size:14px}th{text-align:left;color:#64748B;font-weight:600;padding:8px 0}
td{border-top:1px solid #F1F5F9;padding:10px 0;color:#475569}td:nth-child(2){font-weight:600;color:#0F172A}
td input{width:18px;height:18px;accent-color:#DC143C}tr:has(td input:enabled){cursor:pointer}tr:has(td input:enabled):hover td{background:#F8FAFC}
.url{display:flex;gap:8px}.url input{flex:1;min-height:48px;padding:0 14px;border:1px solid #CBD5E1;border-radius:10px;font-family:ui-monospace,monospace;font-size:13px;color:#334155;background:#F8FAFC}
.btn{min-height:48px;padding:0 20px;border-radius:12px;border:1px solid #CBD5E1;background:#fff;font-weight:600;color:#0F172A}
.go{border:0;background:#DC143C;color:#fff;padding:0 28px}.inst{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.inst>*{min-height:52px;border-radius:12px;display:flex;align-items:center;justify-content:center;text-align:center;font-weight:600}
.inst a{background:#0F172A;color:#fff;text-decoration:none}.inst p{border:1px solid #0F172A;color:#0F172A;padding:8px;font-size:13px}`;

// no JS: steps 1 and 2 stay visible with the submit button; JS turns them into a stepper starting at `step`
const JS = `const ss=[...document.querySelectorAll('section')],bs=[...document.querySelectorAll('ol button')],back=document.getElementById('back'),next=document.getElementById('next');
let step=+document.body.dataset.step;
function show(n){step=n;ss.forEach((s,i)=>s.hidden=i+1!==n);bs.forEach((b,i)=>{b.className=i+1===n?'cur':i+1<n?'done':'';b.setAttribute('aria-current',i+1===n?'step':'false')});
back.hidden=n===1;next.hidden=n===3;next.type=n===2?'submit':'button';next.textContent=n===2?next.dataset.gen:next.dataset.next}
bs.forEach((b,i)=>b.onclick=()=>show(i+1));back.onclick=()=>show(step-1);next.onclick=(e)=>{if(step===1){e.preventDefault();show(2)}};
document.querySelectorAll('tbody tr').forEach((r)=>{const c=r.querySelector('input');r.onclick=(e)=>{if(e.target!==c&&!c.disabled)c.click()}});
const c=document.getElementById('copy');if(c)c.onclick=()=>{const u=document.getElementById('url');u.select();navigator.clipboard?.writeText(u.value);};
show(step);`;

/** Hostings that can work on this server: the page offers only these, so the rest never land in `hostsOff`. */
const usable = (mediaflow: boolean) => [...DIRECT_HOSTS, ...(mediaflow ? MEDIAFLOW_HOSTS : [])];

/** Only the form names hostings; a link with sources only (no form) keeps every hosting on. */
export const hostsOff = (url: URL, mediaflow: boolean) =>
  url.searchParams.has('submitted') ? usable(mediaflow).filter((h) => !url.searchParams.getAll('hosts').includes(h)) : [];

/** Accounts of the chosen sources from the form; a source is left out unless both fields are filled. */
export function formAccounts(url: URL): Record<string, Account> {
  const chosen = url.searchParams.getAll('sources');
  return Object.fromEntries(
    ACCOUNTS.filter((s) => chosen.includes(s)).flatMap((s) => {
      const [login, password] = [url.searchParams.get(`${s}_login`)?.trim(), url.searchParams.get(`${s}_password`)];
      return login && password ? [[s, { login, password }]] : [];
    }),
  );
}

/** Response time limit from the form: clamped to the range; empty or not an integer gives the default. */
export function formTimeout(url: URL) {
  const ms = Number(url.searchParams.get('timeoutMs') || NaN);
  return Number.isInteger(ms) ? Math.min(TIMEOUT.max, Math.max(TIMEOUT.min, Math.round(ms / TIMEOUT.step) * TIMEOUT.step)) : TIMEOUT.def;
}

type Opts = { lang: 'pl' | 'en'; url: URL; mediaflow: boolean; manifest: string };

export function configurePage({ lang, url, mediaflow, manifest }: Opts) {
  const t = T[lang];
  const chosen = url.searchParams.getAll('sources');
  const submitted = url.searchParams.has('submitted');
  const on = url.searchParams.getAll('hosts');
  const step = manifest ? 3 : 1;
  const other = new URLSearchParams(url.searchParams);
  other.set('lang', lang === 'pl' ? 'en' : 'pl');
  for (const s of ACCOUNTS) ['login', 'password'].forEach((k) => other.delete(`${s}_${k}`));
  other.sort();
  const needsAccount = (s: string) => (ACCOUNTS as readonly string[]).includes(s);
  const checked = (s: string) => ((!submitted && !needsAccount(s)) || chosen.includes(s) ? ' checked' : '');
  const sources = Object.entries(SITES)
    .sort(([, a], [, b]) => a.localeCompare(b))
    .map(([v, n]) => `<label><input type="checkbox" name="sources" value="${v}"${checked(v)}><b>${n}</b><small>${t.films}${needsAccount(v) ? ` · ${t.account}` : ''}</small></label>`)
    .join('');
  const val = (k: string) => esc(url.searchParams.get(k) ?? '');
  const accounts = ACCOUNTS.map((s) => `<div class="acct" id="acct-${s}"><label>${t.login[s]}<input name="${s}_login" autocomplete="username" value="${val(`${s}_login`)}"></label>
<label>${t.pass}<input type="password" name="${s}_password" autocomplete="current-password" value="${val(`${s}_password`)}"></label><p>${t.acct}</p></div>`).join('');
  const given = formAccounts(url);
  const noAccount = submitted ? chosen.filter((s) => needsAccount(s) && !given[s]).map((s) => `<p class="err">${SITES[s]} ${t.noAcct}</p>`).join('') : '';
  const row = (h: string, direct: boolean) => {
    const ok = usable(mediaflow).includes(h);
    const box = `<input type="checkbox" name="hosts" value="${esc(h)}"${ok ? (!submitted || on.includes(h) ? ' checked' : '') : ' disabled'} aria-label="${esc(h)}">`;
    const note = IP_BOUND.includes(h) ? ` <small>${esc(mediaflow ? t.ipMf : t.ipNo)}</small>` : '';
    return `<tr><td>${box}</td><td>${esc(h)}</td><td>${direct ? t.direct : t.proxy}</td><td><span class="${ok ? 'ok' : 'no'}">${ok ? t.ok : t.no}</span>${note}</td></tr>`;
  };
  // opt-in: unchecked unless the form sent it
  const opt = (k: string, name: string, info: string) => `<label><input type="checkbox" name="${k}" value="1"${url.searchParams.has(k) ? ' checked' : ''}><b>${name}</b><small>${info}</small></label>`;
  const limit = `<div class="limit"><label>${t.limit}<input type="number" name="timeoutMs" min="${TIMEOUT.min}" max="${TIMEOUT.max}" step="${TIMEOUT.step}" value="${formTimeout(url)}"></label><p>${t.limitP}</p></div>`;
  const hosts = [...DIRECT_HOSTS.map((h) => row(h, true)), ...MEDIAFLOW_HOSTS.map((h) => row(h, false))].join('');
  const install = manifest
    ? `<p>${t.s3p}</p><div class="url"><input id="url" readonly aria-label="${t.url}" value="${esc(manifest)}"><button type="button" id="copy" class="btn">${t.copy}</button></div>
<div class="inst"><a href="${esc(manifest.replace(/^https?/, 'stremio'))}">${t.stremio}</a><p><span><b>${t.aio}</b><br>${t.aioHint}</span></p></div>`
    : `<p>${t.s3none}</p>`;
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PL Streams</title><link rel="icon" href="/favicon.png"><style>${CSS}</style></head>
<body data-step="${step}"><main>
<header><div class="brand"><img src="/logo.png" width="28" height="28" alt="">PL Streams</div>
<div class="right"><span class="badge ${mediaflow ? 'yes' : 'none'}">${mediaflow ? t.mfY : t.mfN}</span><a class="lang" href="/configure?${esc(String(other))}">${t.other}</a></div></header>
<ol>${t.steps.map((s, i) => `<li><button type="button"><span>${i + 1}</span>${s}</button></li>`).join('')}</ol>
<form method="post" action="/configure"><input type="hidden" name="submitted" value="1"><input type="hidden" name="lang" value="${lang}">
<div class="card">
<section><h2>${t.s1h}</h2><p>${t.s1p}</p>${submitted && !chosen.length ? `<p class="err">${t.pick}</p>` : ''}${noAccount}<div class="srcs">${sources}</div>${accounts}</section>
<section><h2>${t.s2h}</h2><p>${mediaflow ? t.on : `${t.off}${DIRECT_HOSTS.join(', ')}.`} ${t.s2p}</p>
<table><thead><tr><th>${t.use}</th><th>${t.host}</th><th>${t.mode}</th><th>${t.status}</th></tr></thead><tbody>${hosts}</tbody></table>
<h3>${t.opts}</h3><div class="srcs">${opt('cam', 'CAM', t.cam)}${opt('ai', t.ai, t.aiP)}</div>${limit}</section>
<section${manifest ? '' : ' hidden'}><h2>${t.s3h}</h2>${install}</section>
</div>
<div class="nav"><button type="button" id="back" class="btn" hidden>${t.back}</button><button id="next" class="btn go" data-next="${t.next}" data-gen="${t.gen}">${t.gen}</button></div>
</form></main><script>${JS}</script></body></html>`;
}
