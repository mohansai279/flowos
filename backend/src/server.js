// server.js: the front door. Every request enters here.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { WebSocketServer } from 'ws';
import { z, ZodError } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { config } from './config.js';
import { closeDb, initDb, one, query } from './db.js';
import { broadcast, subscribe } from './events.js';
import { measure, snapshot } from './metrics.js';
import { authRoutes } from './routes/auth.js';
import { projectRoutes } from './routes/projects.js';
import { toolRoutes } from './routes/tools.js';
import { hasRole, HttpError, membership, requireUser, sameOrigin, sha256, userFromCookie } from './security.js';
import { attach, closeAllTerminals, openTerminal } from './services/terminal.js';

export function createServer() {
  const app = express();
  if (config.production) app.set('trust proxy', 1);

  // 1. Middleware: steps that run before every request.
  app.use(measure);
  app.use(helmet({ contentSecurityPolicy: { directives: {
    'script-src': ["'self'"], 'worker-src': ["'self'", 'blob:'], 'style-src': ["'self'", "'unsafe-inline'"],
    'font-src': ["'self'", 'data:'], 'connect-src': ["'self'", 'ws:', 'wss:'], 'upgrade-insecure-requests': config.secureCookies ? [] : null,
  } } }));
  app.use(express.json({ limit: '2mb' }));
  app.use((req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method) && !sameOrigin(req)) throw new HttpError(403, 'Request came from another site.');
    next();
  });

  // 2. Routes: which code answers which address.
  app.get('/api/health', async (req, res) => { await query('SELECT 1'); res.json({ ok: true }); });
  app.post('/api/ingest/logs', rateLimit({ windowMs: 60_000, limit: 300 }), ingestLog);
  app.use('/api/auth', authRoutes);
  app.get('/api/metrics', requireUser, (req, res) => res.json(snapshot()));
  app.use('/api/projects', requireUser, projectRoutes);
  app.use('/api/projects/:projectId', requireUser, toolRoutes);
  app.use('/api', () => { throw new HttpError(404, 'No such address.'); });

  // 3. In production the same server also sends the built frontend.
  if (fs.existsSync(config.frontendDir)) {
    app.use(express.static(config.frontendDir));
    app.get('/{*any}', (req, res) => res.sendFile(path.join(config.frontendDir, 'index.html')));
  }

  // 4. Errors: one place turns every error into a clean answer.
  app.use((error, req, res, next) => {
    if (error instanceof ZodError) return res.status(400).json({ error: error.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('. ') });
    const status = error.status || 500;
    if (status >= 500 && !(error instanceof HttpError)) console.error(error);
    res.status(status).json({ error: status === 500 ? 'Something went wrong on the server.' : error.message });
  });

  const server = http.createServer(app);
  addWebSockets(server);
  return server;
}

// Your own applications send their logs here, with the project's secret key.
async function ingestLog(req, res) {
  const key = req.headers.authorization?.replace(/^Bearer /, '') || '';
  const project = key && await one('SELECT id FROM projects WHERE ingest_key_hash = $1', [sha256(key)]);
  if (!project) throw new HttpError(401, 'Bad log key.');
  const body = z.object({ level: z.enum(['info', 'warn', 'error']), message: z.string().min(1).max(2000), source: z.string().max(80).default('app'), stack: z.string().max(20_000).default('') }).parse(req.body);
  await query('INSERT INTO logs (project_id, level, source, message, stack) VALUES ($1,$2,$3,$4,$5)', [project.id, body.level, body.source, body.message, body.stack]);
  broadcast(project.id, 'logs');
  res.status(201).json({ ok: true });
}

// WebSockets stay open in both directions. We use them for live updates and for the terminal.
function addWebSockets(server) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  server.on('upgrade', async (req, socket, head) => {
    const refuse = (status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    try {
      const url = new URL(req.url, 'http://localhost');
      const user = await userFromCookie(req.headers.cookie);
      if (!user || !req.headers.origin || !sameOrigin(req)) return refuse('401 Unauthorized');
      const project = await membership(user.id, Number(url.searchParams.get('project')) || 0);
      if (!project) return refuse('404 Not Found');

      if (url.pathname === '/ws/events') {
        sockets.handleUpgrade(req, socket, head, (ws) => subscribe(project.id, ws));
      } else if (url.pathname === '/ws/terminal' && hasRole(project.role, 'developer')) {
        sockets.handleUpgrade(req, socket, head, (ws) => {
          try {
            attach(openTerminal({ id: url.searchParams.get('id'), userId: user.id, projectId: project.id }), ws);
          } catch (error) {
            ws.send(JSON.stringify({ type: 'error', message: error.message }));
            ws.close();
          }
        });
      } else refuse('403 Forbidden');
    } catch (error) {
      console.error(error);
      refuse('500 Internal Server Error');
    }
  });
}

// Start listening only when this file is run directly (tests import it instead).
if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  await initDb();
  const server = createServer();
  server.listen(config.port, () => console.log(`FlowOS is running on http://localhost:${config.port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
    closeAllTerminals();
    server.closeAllConnections();
    server.close();
    await closeDb();
    process.exit(0);
  });
}
