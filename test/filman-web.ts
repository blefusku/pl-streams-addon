import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** Recorded filman.cc (+ tmp-url.pro embeds) as a fake fetch route; shared by filman.test.ts and app.test.ts. */
const fx = (p: string) => readFileSync(new URL(`./fixtures/filman/${p}`, import.meta.url), 'utf8');
const html = (body: string, status = 200, headers: Record<string, string> = {}) => new Response(body, { status, headers: { 'content-type': 'text/html', ...headers } });
const toLogin = () => new Response(null, { status: 302, headers: { location: 'https://filman.cc/logowanie' } });

const SEARCH: Record<string, string> = { Incepcja: 'search-incepcja', 'Wiedźmin': 'search-wiedzmin', Diuna: 'search-diuna' };
const PAGES: Record<string, string> = {
  '/m/paM9ZmVlDC1OxNnhHoPUzYIiQ': 'movie-incepcja',
  '/s/1643/wiedzmin-the-witcher': 'series-wiedzmin-the-witcher',
  '/e/wiedzmin-the-witcher/30494/poczatek-konca': 'episode-wiedzmin-the-witcher-s01e01',
};
/** Link ids with a recorded tmp-url.pro page (Incepcja: voe, vidmoly, doodstream, savefiles). */
const EMBEDS = ['6863338', '6861715', '6863332', '6861711'];

export const PASSWORD = 'secret-pass-123';

/**
 * `valid`: BKD_REMEMBER values the site accepts (a login adds a new one). Without a valid cookie every page is
 * `302 /logowanie`, as on the live site.
 */
export function filmanWeb() {
  const state = { logins: 0, valid: new Set<string>(), tokens: [] as string[] };
  const route = (url: URL, init: RequestInit = {}): Response | undefined => {
    const h = new Headers(init.headers);
    if (url.hostname === 'embed.tmp-url.pro') {
      const id = url.pathname.split('/')[1];
      return html(fx(`embed-${EMBEDS.includes(id) ? id : '6863338'}.html`)); // other ids: the voe recording again
    }
    if (url.hostname !== 'filman.cc') return undefined;
    assert.equal(h.get('user-agent'), 'Kodi/21.0', 'TV User-Agent: no reCAPTCHA');
    if (url.pathname === '/logowanie' && init.method !== 'POST') return html(fx('login-form.html'), 200, { 'set-cookie': 'PHPSESSID=sess1; path=/' });
    if (url.pathname === '/logowanie') {
      state.logins++;
      assert.equal(init.redirect, 'manual');
      assert.equal(h.get('cookie'), 'PHPSESSID=sess1');
      const form = new URLSearchParams(String(init.body));
      assert.equal(form.get('_csrf'), 'CSRF');
      assert.equal(form.get('remember'), 'on');
      if (form.get('password') !== PASSWORD || form.get('submit') === null) return html(fx('login-wrong-password.html'));
      const cookie = `BKD_REMEMBER=bkd${state.logins}`;
      state.valid.add(cookie);
      return new Response(null, { status: 302, headers: [['location', 'https://filman.cc/'], ['set-cookie', 'PHPSESSID=sess2; path=/'], ['set-cookie', `${cookie}; expires=Sun, 03-Jan-2027 09:03:26 GMT; Max-Age=2592000`]] });
    }
    if (url.pathname === '/link/token') {
      assert.equal(h.get('x-requested-with'), 'XMLHttpRequest');
      const id = url.searchParams.get('link_id')!;
      state.tokens.push(id);
      if (id === '6863338') return new Response(fx('token-6863338.json'));
      if (id === '404') return new Response(fx('token-404.json'), { status: 404 });
      return new Response(JSON.stringify({ ok: true, url: btoa(`https://embed.tmp-url.pro/${id}/1796378635/0/`) }));
    }
    if (!state.valid.has(h.get('cookie') ?? '')) return toLogin();
    if (url.pathname === '/search') return html(fx(`${SEARCH[url.searchParams.get('phrase')!] ?? 'search-diuna'}.html`));
    return PAGES[url.pathname] ? html(fx(`${PAGES[url.pathname]}.html`)) : html('not found', 404);
  };
  return { state, route };
}
