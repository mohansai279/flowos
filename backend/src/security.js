// security.js: passwords, login tokens, encryption, roles.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { one } from './db.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'flowos_session';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// --- Passwords: we store a salted hash, never the password itself. ---
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}
export async function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  return crypto.timingSafeEqual(hash, await scrypt(password, salt, 64));
}

// --- Encryption for GitHub tokens (AES-256-GCM). ---
const encryptionKey = crypto.scryptSync(config.secret, 'flowos-token-encryption', 32);
export function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}
export function decrypt(encoded) {
  const raw = Buffer.from(encoded, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return decipher.update(raw.subarray(28), undefined, 'utf8') + decipher.final('utf8');
}
export const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

// --- Login session: a signed token in a cookie that JavaScript cannot read. ---
export function setSession(res, userId) {
  const token = jwt.sign({ sub: String(userId) }, config.secret, { expiresIn: '7d', algorithm: 'HS256' });
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'strict', secure: config.secureCookies, maxAge: 7 * 24 * 3600 * 1000,
  });
}
export const clearSession = (res) => res.clearCookie(COOKIE);

export async function userFromCookie(cookieHeader = '') {
  const pair = cookieHeader.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`));
  if (!pair) return null;
  try {
    const { sub } = jwt.verify(pair.slice(COOKIE.length + 1), config.secret, { algorithms: ['HS256'] });
    return await one('SELECT id, email, name FROM users WHERE id = $1', [Number(sub)]);
  } catch {
    return null;
  }
}

// --- Middleware: who are you? ---
export async function requireUser(req, res, next) {
  req.user = await userFromCookie(req.headers.cookie);
  if (!req.user) throw new HttpError(401, 'Please log in.');
  next();
}

// --- Middleware: are you allowed to do this in this project? ---
const RANK = { viewer: 1, developer: 2, owner: 3 };
export async function membership(userId, projectId) {
  return one(
    `SELECT p.*, m.role FROM projects p JOIN members m ON m.project_id = p.id
     WHERE p.id = $1 AND m.user_id = $2`, [projectId, userId]);
}
export function requireRole(minimum) {
  return async (req, res, next) => {
    const id = Number(req.params.projectId);
    const project = Number.isSafeInteger(id) ? await membership(req.user.id, id) : null;
    if (!project) throw new HttpError(404, 'Project not found.');
    if (RANK[project.role] < RANK[minimum]) throw new HttpError(403, `This needs the ${minimum} role.`);
    req.project = project;
    next();
  };
}
export const hasRole = (role, minimum) => RANK[role] >= RANK[minimum];

// --- Browser requests that change data must come from our own site. ---
export function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // not a browser (curl, tests)
  if (config.appOrigin) return origin === config.appOrigin;
  try {
    const url = new URL(origin);
    return url.host === req.headers.host || (!config.production && ['localhost', '127.0.0.1'].includes(url.hostname));
  } catch { return false; }
}
