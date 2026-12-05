import type { Title } from './tmdb.ts';

/** Desktop Chrome User-Agent for sites and hostings. */
export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

/** Hosting name of an embed URL without `www.`; '' for a malformed URL. */
export const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : '');

/** Source name → site; the configure page lists them alphabetically by site. */
export const SITES: Record<string, string> = { zaluknij: 'zaluknij.cc', obejrzyj: 'obejrzyj.to', serialevip: 'seriale.vip', filman: 'filman.cc', bajeczki: 'bajeczki24.pl', vestroiakr: 'vestroiakr.blogspot.com', cda: 'cda.pl', ogladaj: 'ogladaj.cc', maxvod: 'maxvod.tv', premiumsmart: 'premiumsmart.eu', filmyonline: 'filmyonline.cc' };

/** One link to a hosting embed; `service` is the source name. */
export type Link = { embedUrl: string; hosting: string; version: string; quality: string; service: string };
/** What an extraction needs of a link. */
export type Embed = Pick<Link, 'embedUrl' | 'hosting'>;

/** What the app hands a source: cache keys and log entries are already scoped to the source and the request. */
export type Ctx = {
  signal: AbortSignal;
  log: (entry: Record<string, unknown>) => void;
  /** `page`: long TTL (page URLs rarely move), `links`: short TTL; empty results always get the short empty TTL. */
  cached: <T>(key: string, ttl: 'page' | 'links', fn: () => Promise<T>) => Promise<T>;
  /** Adds the run time of `fn` to the request's stage timings. */
  time: <T>(stage: string, fn: () => Promise<T>) => Promise<T>;
  /** The source's account from the config (filman.cc, premiumsmart.eu); undefined when the user gave none. */
  account?: Account;
  /** Whether this server can play links from a hosting: lets a source skip costly lookups for the rest. */
  usable: (hosting: string) => boolean;
};

export type Account = { login: string; password: string };

/** TMDB title; season and episode only for a series request. */
export type Query = { title: Title; season?: number; episode?: number };

/** A site with links (spec PLS-1, Q6): query → links. */
export type Source = { name: string; links: (q: Query, ctx: Ctx) => Promise<Link[]> };
