// routes/tools.js: files, git, GitHub, search, automation.
import { Router } from 'express';
import { z } from 'zod';
import { broadcast } from '../events.js';
import { one, query } from '../db.js';
import { HttpError, requireRole } from '../security.js';
import * as automation from '../services/automation.js';
import { readFile, writeFile } from '../services/files.js';
import * as git from '../services/git.js';
import { syncPullRequests } from '../services/github.js';
import { searchEverything } from '../services/search.js';

export const toolRoutes = Router({ mergeParams: true });
const viewer = requireRole('viewer'), developer = requireRole('developer');
const filePath = z.string().min(1).max(500);

// --- IDE ---
toolRoutes.get('/files', viewer, async (req, res) => res.json(await git.listFiles(req.project.id)));
toolRoutes.get('/file', viewer, async (req, res) => res.json(await readFile(req.project.id, filePath.parse(req.query.path))));
toolRoutes.put('/file', developer, async (req, res) => {
  const body = z.object({ path: filePath, content: z.string().max(1_000_000), baseHash: z.string().default('') }).parse(req.body);
  const saved = await writeFile(req.project.id, body.path, body.content, body.baseHash);
  broadcast(req.project.id, 'git');
  res.json(saved);
});

// --- Git and GitHub ---
toolRoutes.get('/git', viewer, async (req, res) => {
  const id = req.project.id;
  const [commits, branches, changes, pulls] = await Promise.all([
    git.log(id, 50), git.branches(id), git.status(id),
    query('SELECT * FROM pull_requests WHERE project_id = $1 ORDER BY number DESC', [id]),
  ]);
  res.json({ commits, branches, changes, pulls, repo: req.project.github_repo });
});
toolRoutes.get('/git/commits/:sha', viewer, async (req, res) => res.json({ patch: await git.showCommit(req.project.id, req.params.sha) }));
toolRoutes.post('/git/commit', developer, async (req, res) => {
  const { message } = z.object({ message: z.string().trim().min(1).max(2000) }).parse(req.body);
  const sha = await git.commitAll(req.project.id, message, req.user);
  await automation.scanActivity(req.project); // a commit may finish a task
  broadcast(req.project.id, 'git');
  res.status(201).json({ sha });
});
toolRoutes.post('/git/branch', developer, async (req, res) => {
  const { name, create } = z.object({ name: z.string(), create: z.boolean().default(false) }).parse(req.body);
  if (create) await git.createBranch(req.project.id, name);
  await git.switchBranch(req.project.id, name);
  broadcast(req.project.id, 'git');
  res.json({ ok: true });
});
toolRoutes.post('/github/sync', developer, async (req, res) => {
  const count = await syncPullRequests(req.project);
  const proposals = await automation.scanActivity(req.project);
  broadcast(req.project.id, 'git');
  res.json({ pullRequests: count, proposals: proposals.length });
});

// --- Search ---
toolRoutes.get('/search', viewer, async (req, res) => {
  const text = z.string().trim().min(2).max(100).parse(req.query.q);
  res.json(await searchEverything(req.project, text));
});

// --- Automation ---
async function taskById(req, id) {
  const task = await one('SELECT * FROM tasks WHERE id = $1 AND project_id = $2', [id, req.project.id]);
  if (!task) throw new HttpError(404, 'Task not found.');
  return task;
}
toolRoutes.post('/automation/scan', developer, async (req, res) => res.json(await automation.scanActivity(req.project)));
toolRoutes.get('/automation/summary/:taskId', viewer, async (req, res) => {
  res.json({ text: await automation.summarizeTask(req.project, await taskById(req, z.coerce.number().int().parse(req.params.taskId))) });
});
toolRoutes.get('/automation/investigate/:logId', viewer, async (req, res) => {
  res.json(await automation.investigate(req.project, z.coerce.number().int().parse(req.params.logId)));
});
// Proposals from the screen. The server builds the payload; the browser only says what it wants.
toolRoutes.post('/automation/propose', developer, async (req, res) => {
  const body = z.discriminatedUnion('want', [
    z.object({ want: z.literal('task_from_log'), logId: z.number().int() }),
    z.object({ want: z.literal('branch_for_task'), taskId: z.number().int() }),
    z.object({ want: z.literal('summary_doc'), taskId: z.number().int() }),
  ]).parse(req.body);
  let proposal;
  if (body.want === 'task_from_log') {
    const found = await automation.investigate(req.project, body.logId);
    const where = found.frames[0] ? `\n\nPoints at ${found.frames[0].path}, line ${found.frames[0].line}.` : '';
    proposal = {
      action: 'create_task', title: `Create a bug for "${found.log.message.slice(0, 80)}"`, reason: `Seen ${found.occurrences} time(s) in the logs`,
      payload: { type: 'bug', title: found.log.message.slice(0, 200), description: `Found by FlowOS in the ${found.log.source} logs.${where}\n\n${found.log.stack}`.slice(0, 9000) },
      dedupeKey: `bug:${found.log.message.slice(0, 200)}`,
    };
  } else {
    const task = await taskById(req, body.taskId);
    const key = `${req.project.key}-${task.number}`;
    if (body.want === 'branch_for_task') {
      const slug = task.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
      proposal = { action: 'create_branch', title: `Create a branch for ${key}`, reason: 'You asked for a working branch', payload: { name: `${key}-${slug}`.replace(/-$/, '') }, dedupeKey: `branch:${task.id}` };
    } else {
      proposal = { action: 'save_doc', title: `Save the summary of ${key} as a doc`, reason: 'You asked to keep this summary', payload: { title: `Summary: ${key}`, body: await automation.summarizeTask(req.project, task) }, dedupeKey: `summary:${task.id}:${Date.now()}` };
    }
  }
  const row = await automation.propose(req.project.id, proposal);
  if (!row) throw new HttpError(409, 'This was already proposed. Look in Approvals.');
  res.status(201).json(row);
});
toolRoutes.get('/approvals', viewer, async (req, res) => {
  res.json(await query(`SELECT a.*, u.name AS decided_by_name FROM approvals a LEFT JOIN users u ON u.id = a.decided_by
    WHERE a.project_id = $1 ORDER BY (a.status = 'pending') DESC, a.id DESC LIMIT 100`, [req.project.id]));
});
toolRoutes.post('/approvals/:approvalId', developer, async (req, res) => {
  const { approve } = z.object({ approve: z.boolean() }).parse(req.body);
  res.json(await automation.decide(req.project.id, z.coerce.number().int().parse(req.params.approvalId), req.user.id, approve));
});
