// routes/projects.js: projects, people, tasks, docs, logs and saved workspaces.
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { broadcast } from '../events.js';
import { one, query } from '../db.js';
import { encrypt, HttpError, requireRole, sha256 } from '../security.js';
import { createTask } from '../services/automation.js';
import { buildContext } from '../services/contextEngine.js';
import { cloneRepo, initRepo } from '../services/git.js';

export const projectRoutes = Router();
const viewer = requireRole('viewer'), developer = requireRole('developer'), owner = requireRole('owner');
const repoName = z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'Use owner/name');
const visible = ({ github_token_enc, ingest_key_hash, ...project }) => ({ ...project, hasGithubToken: !!github_token_enc, hasIngestKey: !!ingest_key_hash });

projectRoutes.get('/', async (req, res) => {
  const rows = await query(
    `SELECT p.*, m.role, (SELECT count(*)::int FROM tasks t WHERE t.project_id = p.id AND t.status <> 'done') AS open_tasks
     FROM projects p JOIN members m ON m.project_id = p.id WHERE m.user_id = $1 ORDER BY p.id`, [req.user.id]);
  res.json(rows.map(visible));
});

projectRoutes.post('/', async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(1).max(80), key: z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Use 2 to 10 capital letters'),
    description: z.string().max(500).default(''), githubRepo: repoName.or(z.literal('')).default(''), githubToken: z.string().max(300).default(''),
  }).parse(req.body);
  const project = await one('INSERT INTO projects (name, key, description, github_repo, github_token_enc) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [body.name, body.key, body.description, body.githubRepo, body.githubToken ? encrypt(body.githubToken) : '']);
  try {
    if (body.githubRepo) await cloneRepo(project.id, body.githubRepo, body.githubToken);
    else await initRepo(project.id, body.name);
  } catch (error) {
    await query('DELETE FROM projects WHERE id = $1', [project.id]);
    throw error;
  }
  await query(`INSERT INTO members (project_id, user_id, role) VALUES ($1,$2,'owner')`, [project.id, req.user.id]);
  res.status(201).json(visible({ ...project, role: 'owner' }));
});

projectRoutes.get('/:projectId', viewer, (req, res) => res.json(visible(req.project)));

projectRoutes.put('/:projectId/github', owner, async (req, res) => {
  const body = z.object({ repo: repoName, token: z.string().max(300).default('') }).parse(req.body);
  await query('UPDATE projects SET github_repo = $1, github_token_enc = $2 WHERE id = $3', [body.repo, body.token ? encrypt(body.token) : '', req.project.id]);
  res.json({ ok: true });
});

// --- People ---
projectRoutes.get('/:projectId/members', viewer, async (req, res) => {
  res.json(await query('SELECT u.id, u.name, u.email, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.project_id = $1 ORDER BY u.id', [req.project.id]));
});
projectRoutes.put('/:projectId/members', owner, async (req, res) => {
  const body = z.object({ email: z.email().toLowerCase(), role: z.enum(['developer', 'viewer']) }).parse(req.body);
  const user = await one('SELECT id FROM users WHERE email = $1', [body.email]);
  if (!user) throw new HttpError(404, 'No account has that email.');
  if (user.id === req.user.id) throw new HttpError(400, 'You cannot change your own role.');
  await query('INSERT INTO members (project_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (project_id, user_id) DO UPDATE SET role = $3', [req.project.id, user.id, body.role]);
  res.json({ ok: true });
});

// --- Tasks ---
async function findTask(req) {
  const task = await one('SELECT * FROM tasks WHERE id = $1 AND project_id = $2', [z.coerce.number().int().parse(req.params.taskId), req.project.id]);
  if (!task) throw new HttpError(404, 'Task not found.');
  return task;
}
const taskFields = {
  title: z.string().trim().min(1).max(200), description: z.string().max(10_000),
  type: z.enum(['task', 'bug']), priority: z.enum(['low', 'medium', 'high']), status: z.enum(['todo', 'in_progress', 'review', 'done']),
};
projectRoutes.get('/:projectId/tasks', viewer, async (req, res) => {
  res.json(await query('SELECT * FROM tasks WHERE project_id = $1 ORDER BY number', [req.project.id]));
});
projectRoutes.post('/:projectId/tasks', developer, async (req, res) => {
  const body = z.object({ title: taskFields.title, description: taskFields.description.optional(), type: taskFields.type.optional(), priority: taskFields.priority.optional() }).parse(req.body);
  res.status(201).json(await createTask(req.project.id, body));
});
projectRoutes.patch('/:projectId/tasks/:taskId', developer, async (req, res) => {
  const task = { ...(await findTask(req)), ...z.object(taskFields).partial().parse(req.body) };
  const saved = await one('UPDATE tasks SET title=$1, description=$2, type=$3, priority=$4, status=$5, updated_at=now() WHERE id=$6 RETURNING *',
    [task.title, task.description, task.type, task.priority, task.status, task.id]);
  broadcast(req.project.id, 'tasks');
  res.json(saved);
});

// --- Context engine ---
projectRoutes.get('/:projectId/tasks/:taskId/context', viewer, async (req, res) => {
  res.json(await buildContext(req.project, await findTask(req)));
});
projectRoutes.post('/:projectId/tasks/:taskId/pins', developer, async (req, res) => {
  const task = await findTask(req);
  const body = z.object({ kind: z.enum(['file', 'commit', 'pr', 'doc', 'log']), ref: z.string().min(1).max(500), pinned: z.boolean() }).parse(req.body);
  if (body.pinned) await query('INSERT INTO task_pins VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [task.id, body.kind, body.ref]);
  else await query('DELETE FROM task_pins WHERE task_id=$1 AND kind=$2 AND ref=$3', [task.id, body.kind, body.ref]);
  res.json({ ok: true });
});

// --- Docs ---
const docBody = z.object({ title: z.string().trim().min(1).max(200), body: z.string().max(200_000) });
projectRoutes.get('/:projectId/docs', viewer, async (req, res) => {
  res.json(await query('SELECT * FROM docs WHERE project_id = $1 ORDER BY title', [req.project.id]));
});
projectRoutes.post('/:projectId/docs', developer, async (req, res) => {
  const { title, body } = docBody.parse(req.body);
  const doc = await one('INSERT INTO docs (project_id, title, body) VALUES ($1,$2,$3) RETURNING *', [req.project.id, title, body]);
  broadcast(req.project.id, 'docs');
  res.status(201).json(doc);
});
projectRoutes.put('/:projectId/docs/:docId', developer, async (req, res) => {
  const { title, body } = docBody.parse(req.body);
  const doc = await one('UPDATE docs SET title=$1, body=$2, updated_at=now() WHERE id=$3 AND project_id=$4 RETURNING *', [title, body, z.coerce.number().int().parse(req.params.docId), req.project.id]);
  if (!doc) throw new HttpError(404, 'Doc not found.');
  broadcast(req.project.id, 'docs');
  res.json(doc);
});

// --- Logs ---
projectRoutes.get('/:projectId/logs', viewer, async (req, res) => {
  const level = z.enum(['info', 'warn', 'error']).optional().parse(req.query.level);
  res.json(await query('SELECT * FROM logs WHERE project_id = $1 AND ($2::text IS NULL OR level = $2) ORDER BY created_at DESC, id DESC LIMIT 200', [req.project.id, level ?? null]));
});
projectRoutes.post('/:projectId/ingest-key', owner, async (req, res) => {
  const key = `flow_${req.project.id}_${crypto.randomBytes(24).toString('hex')}`;
  await query('UPDATE projects SET ingest_key_hash = $1 WHERE id = $2', [sha256(key), req.project.id]);
  res.json({ key }); // shown once; we only keep its fingerprint
});

// --- Persistent workspaces ---
projectRoutes.get('/:projectId/workspace', viewer, async (req, res) => {
  const wanted = req.query.task === undefined ? null : z.coerce.number().int().min(0).parse(req.query.task);
  const row = wanted === null
    ? await one('SELECT * FROM workspaces WHERE user_id=$1 AND project_id=$2 ORDER BY updated_at DESC LIMIT 1', [req.user.id, req.project.id])
    : await one('SELECT * FROM workspaces WHERE user_id=$1 AND project_id=$2 AND task_id=$3', [req.user.id, req.project.id, wanted]);
  res.json(row ? { taskId: row.task_id, state: row.state } : null);
});
projectRoutes.put('/:projectId/workspace', viewer, async (req, res) => {
  const body = z.object({ taskId: z.number().int().min(0), state: z.record(z.string(), z.unknown()) }).parse(req.body);
  await query(
    `INSERT INTO workspaces (user_id, project_id, task_id, state) VALUES ($1,$2,$3,$4)
     ON CONFLICT (user_id, project_id, task_id) DO UPDATE SET state = $4, updated_at = now()`,
    [req.user.id, req.project.id, body.taskId, JSON.stringify(body.state)]);
  res.json({ ok: true });
});
