// terminal.js: real shells, kept alive on the server so a page refresh does not kill them.
import crypto from 'node:crypto';
import pty from '@lydell/node-pty';
import { config } from '../config.js';
import { HttpError } from '../security.js';
import { projectRoot, sandboxUser } from './files.js';

const sessions = new Map();
const HISTORY = 100_000;             // characters of output we remember
const IDLE_LIMIT = 30 * 60 * 1000;   // close a shell nobody has watched for 30 minutes
const MAX_PER_USER = 4;

function startShell(projectId, cols, rows) {
  const cwd = projectRoot(projectId);
  const size = { name: 'xterm-256color', cols, rows };
  if (config.terminalMode === 'docker') {
    // A locked-down container: no network, limited memory, limited processes, no special powers.
    return pty.spawn('docker', ['run', '--rm', '-it', '--network', 'none', '--memory', '512m', '--cpus', '1',
      '--pids-limit', '200', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--user', `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`, '-e', 'HOME=/tmp',
      '-v', `${cwd}:/workspace`, '-w', '/workspace', config.terminalImage, 'bash'], { ...size, env: process.env });
  }
  if (config.terminalMode === 'process') {
    // A clean environment: the shell never sees our database password or secrets.
    const env = { PATH: process.env.PATH, HOME: cwd, TERM: 'xterm-256color', LANG: 'C.UTF-8', PS1: '\\[\\e[36m\\]\\W\\[\\e[0m\\] $ ' };
    const windows = process.platform === 'win32';
    return pty.spawn(windows ? 'powershell.exe' : 'bash', windows ? [] : ['--norc', '--noprofile'],
      { ...size, cwd, env: windows ? process.env : env, ...sandboxUser(projectId) });
  }
  throw new HttpError(403, 'The terminal is turned off on this server.');
}

export function openTerminal({ id, userId, projectId, cols = 80, rows = 24 }) {
  const existing = sessions.get(id);
  if (existing) {
    if (existing.userId !== userId || existing.projectId !== projectId) throw new HttpError(403, 'Not your terminal.');
    return existing;
  }
  if ([...sessions.values()].filter((s) => s.userId === userId).length >= MAX_PER_USER) {
    throw new HttpError(429, `You can have ${MAX_PER_USER} terminals open.`);
  }
  const session = { id: crypto.randomUUID(), userId, projectId, history: '', sockets: new Set(), lastSeen: Date.now() };
  session.shell = startShell(projectId, cols, rows);
  session.shell.onData((data) => {
    session.history = (session.history + data).slice(-HISTORY);
    for (const socket of session.sockets) socket.send(JSON.stringify({ type: 'output', data }));
  });
  session.shell.onExit(() => {
    for (const socket of session.sockets) { socket.send(JSON.stringify({ type: 'exit' })); socket.close(); }
    sessions.delete(session.id);
  });
  sessions.set(session.id, session);
  return session;
}

// Connects one browser window to one shell, in both directions.
export function attach(session, socket) {
  session.sockets.add(socket);
  socket.send(JSON.stringify({ type: 'ready', id: session.id, history: session.history }));
  socket.on('message', (raw) => {
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    session.lastSeen = Date.now();
    if (message.type === 'input' && typeof message.data === 'string') session.shell.write(message.data);
    if (message.type === 'resize' && message.cols > 1 && message.rows > 1) session.shell.resize(Math.min(message.cols | 0, 500), Math.min(message.rows | 0, 200));
    if (message.type === 'close') session.shell.kill();
  });
  socket.on('close', () => { session.sockets.delete(socket); session.lastSeen = Date.now(); });
}

export function closeAllTerminals() { for (const s of sessions.values()) s.shell.kill(); }
export const terminalCount = () => sessions.size;

setInterval(() => {
  for (const s of sessions.values()) if (!s.sockets.size && Date.now() - s.lastSeen > IDLE_LIMIT) s.shell.kill();
}, 60_000).unref();
