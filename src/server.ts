import { createServer } from 'node:http';
import { createApp, type Env } from './app.ts';

const REQUIRED = ['SECRET_KEY', 'TMDB_API_KEY', 'BYPARR_URL'] as const;
const missing: string[] = REQUIRED.filter((k) => !process.env[k]);
if (process.env.MEDIAFLOW_URL && !process.env.MEDIAFLOW_PASSWORD) missing.push('MEDIAFLOW_PASSWORD');
if (missing.length) {
  console.error(`Missing env: ${missing.join(', ')}`);
  process.exit(1);
}
const env = { DATA_DIR: './data', ...process.env } as unknown as Env;
const log = (e: Record<string, unknown>) => console.log(JSON.stringify({ t: new Date().toISOString(), ...e }));
const port = Number(process.env.PORT ?? 7000);
createServer(createApp({ env, fetch, log })).listen(port, () => log({ msg: 'listening', port, mediaflow: Boolean(env.MEDIAFLOW_URL) }));
