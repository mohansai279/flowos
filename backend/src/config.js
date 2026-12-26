// config.js: every setting comes from environment variables, in one place.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const production = env.NODE_ENV === 'production';

export const config = {
  production,
  port: Number(env.PORT || 4000),
  dataDir: path.resolve(env.DATA_DIR || path.join(here, '../../data')),
  databaseUrl: env.DATABASE_URL || '',          // empty = built-in PostgreSQL (PGlite)
  secret: env.APP_SECRET || (production ? '' : 'dev-only-secret-change-me-please-32chars'),
  appOrigin: env.APP_ORIGIN || '',              // e.g. https://flowos.example.com
  secureCookies: env.SECURE_COOKIES ? env.SECURE_COOKIES === 'true' : production,
  allowSignup: env.ALLOW_SIGNUP ? env.ALLOW_SIGNUP === 'true' : !production,
  terminalMode: env.TERMINAL_MODE || (production ? 'off' : 'process'), // docker | process | off
  terminalImage: env.TERMINAL_IMAGE || 'node:22-bookworm',
  sandboxUidBase: Number(env.SANDBOX_UID_BASE || 0), // project N runs as Linux user base + N
  frontendDir: path.resolve(env.FRONTEND_DIR || path.join(here, '../../frontend/dist')),
};

if (config.secret.length < 32) {
  throw new Error('APP_SECRET must be at least 32 characters. Create one with: openssl rand -hex 32');
}
if (production && config.terminalMode === 'process' && !config.sandboxUidBase) {
  throw new Error('TERMINAL_MODE=process in production needs SANDBOX_UID_BASE, so shells are isolated.');
}
