// files.js: safe reading and writing inside one project's folder.
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { HttpError, sha256 } from '../security.js';

const MAX_BYTES = 1024 * 1024;

export const projectRoot = (projectId) => path.join(config.dataDir, 'workspaces', String(projectId));

// The parent folder can be passed through but not listed; each project folder is private.
export async function makeProjectFolder(projectId) {
  await fs.mkdir(path.join(config.dataDir, 'workspaces'), { recursive: true, mode: 0o711 });
  await fs.mkdir(projectRoot(projectId), { mode: 0o700 });
}

// In production each project gets its own Linux user, so one project cannot read another.
export function sandboxUser(projectId) {
  if (!config.sandboxUidBase) return {};
  const id = config.sandboxUidBase + projectId;
  return { uid: id, gid: id };
}

// Turns "src/cart.js" into a full path, and refuses anything that escapes the project folder.
export async function safePath(projectId, relative) {
  const root = await fs.realpath(projectRoot(projectId));
  const full = path.resolve(root, relative);
  const inside = (p) => p.startsWith(root + path.sep);
  if (!inside(full) || relative.split(/[\\/]/).includes('.git')) {
    throw new HttpError(400, 'That path is outside the project.');
  }
  // Follow symbolic links of the closest folder that exists, then check again.
  let existing = full;
  while (true) {
    try {
      const real = await fs.realpath(existing);
      if (real !== root && !inside(real)) throw new HttpError(400, 'That path is outside the project.');
      return full;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      existing = path.dirname(existing);
    }
  }
}

export async function readFile(projectId, relative) {
  const full = await safePath(projectId, relative);
  const stat = await fs.stat(full).catch(() => null);
  if (!stat?.isFile()) throw new HttpError(404, 'File not found.');
  if (stat.size > MAX_BYTES) throw new HttpError(413, 'File is larger than 1 MB.');
  const content = await fs.readFile(full, 'utf8');
  if (content.includes('\0')) throw new HttpError(415, 'This is a binary file.');
  return { path: relative, content, hash: sha256(content) };
}

// baseHash = fingerprint of the version the editor opened. If the file changed since, we stop.
export async function writeFile(projectId, relative, content, baseHash) {
  const full = await safePath(projectId, relative);
  const current = await readFile(projectId, relative).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
  if (current && current.hash !== baseHash) {
    throw new HttpError(409, 'This file changed on disk since you opened it. Reload it first.');
  }
  const { uid, gid } = sandboxUser(projectId);
  const made = await fs.mkdir(path.dirname(full), { recursive: true });
  const { O_WRONLY, O_CREAT, O_TRUNC, O_NOFOLLOW } = constants;
  const file = await fs.open(full, O_WRONLY | O_CREAT | O_TRUNC | (O_NOFOLLOW || 0), 0o644);
  try {
    await file.writeFile(content);
    if (uid) await file.chown(uid, gid);
  } finally { await file.close(); }
  if (uid && made) await fs.chown(made, uid, gid);
  return { path: relative, hash: sha256(content) };
}
