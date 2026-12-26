// automation.js: suggests work, writes summaries, investigates errors.
// Golden rule: automation may only PROPOSE a change. A person must approve it.
import { one, query } from '../db.js';
import { HttpError } from '../security.js';
import { broadcast } from '../events.js';
import * as git from './git.js';
import { readFile } from './files.js';
import { keywords, mentionsKey, stackFrames } from './contextEngine.js';

// Puts a suggestion in the approvals table. The dedupe key stops the same suggestion coming twice.
export async function propose(projectId, { action, payload, title, reason, dedupeKey }) {
  const row = await one(
    `INSERT INTO approvals (project_id, action, payload, title, reason, dedupe_key)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (project_id, dedupe_key) DO NOTHING RETURNING *`,
    [projectId, action, JSON.stringify(payload), title, reason, dedupeKey]);
  if (row) broadcast(projectId, 'approvals');
  return row;
}

// Reads new commits and pull requests, and compares them with the task board.
export async function scanActivity(project) {
  const [tasks, commits, pulls] = await Promise.all([
    query(`SELECT * FROM tasks WHERE project_id = $1 AND status <> 'done'`, [project.id]),
    git.log(project.id, 100),
    query('SELECT * FROM pull_requests WHERE project_id = $1', [project.id]),
  ]);
  const created = [];
  for (const task of tasks) {
    const key = `${project.key}-${task.number}`;
    const closes = new RegExp(`\\b(fix(es|ed)?|close[sd]?|resolve[sd]?)\\s+${key}(?![0-9])`, 'i');
    const mine = pulls.filter((pr) => mentionsKey(`${pr.title}\n${pr.body}\n${pr.branch}`, key));
    const closing = commits.find((c) => closes.test(`${c.subject}\n${c.body}`));
    const merged = mine.find((pr) => pr.state === 'merged');
    const open = mine.find((pr) => pr.state === 'open');

    let move;
    if (closing) move = { to: 'done', why: `Commit ${closing.sha.slice(0, 7)} says "${closing.subject}"`, ref: closing.sha };
    else if (merged) move = { to: 'done', why: `Pull request #${merged.number} was merged`, ref: `pr${merged.number}` };
    else if (open && task.status !== 'review') move = { to: 'review', why: `Pull request #${open.number} is open`, ref: `pr${open.number}` };
    if (!move) continue;

    const row = await propose(project.id, {
      action: 'set_task_status', payload: { taskId: task.id, status: move.to },
      title: `Move ${key} to ${move.to}`, reason: move.why, dedupeKey: `status:${task.id}:${move.to}:${move.ref}`,
    });
    if (row) created.push(row);
  }
  return created;
}

// Builds a written summary of a task from its real commits and pull requests.
export async function summarizeTask(project, task) {
  const key = `${project.key}-${task.number}`;
  const commits = (await git.log(project.id)).filter((c) => mentionsKey(`${c.subject}\n${c.body}`, key));
  const pulls = (await query('SELECT * FROM pull_requests WHERE project_id = $1', [project.id]))
    .filter((pr) => mentionsKey(`${pr.title}\n${pr.body}\n${pr.branch}`, key));
  const files = [...new Set(commits.flatMap((c) => c.files))];
  const people = [...new Set(commits.map((c) => c.author))];
  const list = (items) => (items.length ? items.map((x) => `- ${x}`).join('\n') : '- None yet');
  return [
    `# ${key}: ${task.title}`, '', `Status: ${task.status}. Priority: ${task.priority}.`, '',
    `## Commits (${commits.length})`, list(commits.map((c) => `${c.sha.slice(0, 7)} ${c.subject} (${c.author})`)), '',
    `## Pull requests (${pulls.length})`, list(pulls.map((p) => `#${p.number} ${p.title} [${p.state}]`)), '',
    `## Files changed (${files.length})`, list(files), '',
    `People: ${people.join(', ') || 'nobody yet'}`,
  ].join('\n');
}

// Connects one error log to code, to the commit behind it, and to documentation.
export async function investigate(project, logId) {
  const entry = await one('SELECT * FROM logs WHERE id = $1 AND project_id = $2', [logId, project.id]);
  if (!entry) throw new HttpError(404, 'Log not found.');
  const files = await git.listFiles(project.id);
  const frames = [];
  for (const frame of stackFrames(entry.stack, files).slice(0, 5)) {
    const lines = (await readFile(project.id, frame.path)).content.split('\n');
    const from = Math.max(1, frame.line - 3);
    frames.push({
      ...frame,
      code: lines.slice(from - 1, frame.line + 3).map((text, i) => ({ number: from + i, text })),
      commit: frame.line <= lines.length ? await git.blame(project.id, frame.path, frame.line).catch(() => null) : null,
    });
  }
  const words = new Set(keywords(`${entry.message} ${frames.map((f) => f.path).join(' ')}`));
  const docs = (await query('SELECT id, title, body FROM docs WHERE project_id = $1', [project.id]))
    .map((d) => ({ id: d.id, title: d.title, matches: keywords(`${d.title} ${d.body}`).filter((w) => words.has(w)) }))
    .filter((d) => d.matches.length >= 2).sort((a, b) => b.matches.length - a.matches.length).slice(0, 3);
  const same = await one('SELECT count(*)::int AS n FROM logs WHERE project_id = $1 AND message = $2', [project.id, entry.message]);
  return { log: entry, frames, docs, occurrences: same.n };
}

// The only list of things automation can do, once a person says yes.
const ACTIONS = {
  async set_task_status(projectId, { taskId, status }) {
    const task = await one('UPDATE tasks SET status = $1, updated_at = now() WHERE id = $2 AND project_id = $3 RETURNING number', [status, taskId, projectId]);
    if (!task) throw new HttpError(404, 'The task no longer exists.');
    broadcast(projectId, 'tasks');
    return `Task moved to ${status}`;
  },
  async create_task(projectId, { title, description, type }) {
    const task = await createTask(projectId, { title, description, type, priority: 'high' });
    return `Created task number ${task.number}`;
  },
  async create_branch(projectId, { name }) {
    await git.createBranch(projectId, name);
    broadcast(projectId, 'git');
    return `Created branch ${name}`;
  },
  async save_doc(projectId, { title, body }) {
    await query('INSERT INTO docs (project_id, title, body) VALUES ($1,$2,$3)', [projectId, title, body]);
    broadcast(projectId, 'docs');
    return `Saved "${title}"`;
  },
};

export async function decide(projectId, approvalId, userId, approve) {
  // Changing the status inside the UPDATE means two people can never run the same action twice.
  const row = await one(
    `UPDATE approvals SET status = $1, decided_by = $2, decided_at = now()
     WHERE id = $3 AND project_id = $4 AND status = 'pending' RETURNING *`,
    [approve ? 'running' : 'rejected', userId, approvalId, projectId]);
  if (!row) throw new HttpError(409, 'This request was already decided.');
  if (approve) {
    try {
      row.result = await ACTIONS[row.action](projectId, row.payload);
      row.status = 'approved';
    } catch (error) {
      row.result = error.message;
      row.status = 'failed';
    }
    await query('UPDATE approvals SET status = $1, result = $2 WHERE id = $3', [row.status, row.result, row.id]);
  }
  broadcast(projectId, 'approvals');
  return row;
}

export async function createTask(projectId, { title, description = '', type = 'task', priority = 'medium' }) {
  // Reserve the next number in one step, so two new tasks never share it.
  const { number } = await one('UPDATE projects SET next_task_number = next_task_number + 1 WHERE id = $1 RETURNING next_task_number - 1 AS number', [projectId]);
  const task = await one(
    'INSERT INTO tasks (project_id, number, title, description, type, priority) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
    [projectId, number, title, description, type, priority]);
  broadcast(projectId, 'tasks');
  return task;
}
