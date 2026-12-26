// contextEngine.js: the heart of FlowOS.
// Input: one task. Output: the files, commits, pull requests, docs and logs that belong to it,
// each with a score and the reasons why it was chosen.
import fs from 'node:fs/promises';
import { query } from '../db.js';
import * as git from './git.js';
import { safePath } from './files.js';

const STOP_WORDS = new Set(('the a an and or but if is are was were be been to of in on for with from by at as it its this that ' +
  'when then than not no we you they should must can will would add fix use new get set into has have after before all any task bug').split(' '));

// "Checkout crashes without a coupon" -> ["checkout", "crash", "without", "coupon"]
export function keywords(text) {
  const words = text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z][a-z0-9]{2,}/g) || [];
  return [...new Set(words.filter((w) => !STOP_WORDS.has(w)).map(stem))];
}
const stem = (word) => (word.length > 4 ? word.replace(/(es|s|ed|ing)$/, '') : word);

export function mentionsKey(text, taskKey) {
  return new RegExp(`(^|[^A-Za-z0-9])${taskKey}(?![0-9])`, 'i').test(text);
}

// Finds "src/cart.js:12" inside a stack trace, for files that exist in the project.
export function stackFrames(stack, files) {
  const frames = [];
  for (const match of stack.matchAll(/([\w@./\\-]+\.\w+):(\d+)/g)) {
    const seen = match[1].replaceAll('\\', '/');
    const path = files.find((file) => seen === file || seen.endsWith(`/${file}`));
    if (path) frames.push({ path, line: Number(match[2]) });
  }
  return frames;
}

// A small notebook that adds up points and remembers the reasons.
class ScoreBoard {
  constructor() { this.items = new Map(); }
  add(id, points, reason) {
    const item = this.items.get(id) || { score: 0, reasons: [] };
    item.score += points;
    if (!item.reasons.includes(reason)) item.reasons.push(reason);
    this.items.set(id, item);
  }
  top(limit, minimum = 3) {
    return [...this.items].filter(([, item]) => item.score >= minimum)
      .sort((a, b) => b[1].score - a[1].score).slice(0, limit)
      .map(([id, item]) => ({ id, score: Math.round(item.score * 10) / 10, reasons: item.reasons.slice(0, 4) }));
  }
}

export async function buildContext(project, task) {
  const taskKey = `${project.key}-${task.number}`;
  const words = keywords(`${task.title} ${task.description}`);
  const taskText = `${task.title}\n${task.description}`;

  // 1. Collect everything we know about the project, at the same time.
  const [files, commits, pulls, docs, logs, pins] = await Promise.all([
    git.listFiles(project.id),
    git.log(project.id),
    query('SELECT * FROM pull_requests WHERE project_id = $1 ORDER BY updated_at DESC LIMIT 100', [project.id]),
    query('SELECT * FROM docs WHERE project_id = $1', [project.id]),
    query('SELECT * FROM logs WHERE project_id = $1 ORDER BY created_at DESC LIMIT 200', [project.id]),
    query('SELECT kind, ref FROM task_pins WHERE task_id = $1', [task.id]),
  ]);
  const boards = { file: new ScoreBoard(), commit: new ScoreBoard(), pr: new ScoreBoard(), doc: new ScoreBoard(), log: new ScoreBoard() };
  const matching = (text) => { const found = new Set(keywords(text)); return words.filter((w) => found.has(w)); };

  // 2. Strongest signal: a person pinned it.
  for (const pin of pins) boards[pin.kind].add(pin.ref, 100, 'Pinned by you');

  // 3. The task key in a commit message, and the files that commit changed.
  for (const commit of commits) {
    const text = `${commit.subject}\n${commit.body}`;
    if (mentionsKey(text, taskKey)) {
      boards.commit.add(commit.sha, 10, `Mentions ${taskKey}`);
      for (const file of commit.files) if (files.includes(file)) boards.file.add(file, 5, `Changed in a ${taskKey} commit`);
    } else {
      const shared = matching(text);
      if (shared.length >= 2) boards.commit.add(commit.sha, shared.length * 1.5, `Shares words: ${shared.slice(0, 3).join(', ')}`);
    }
  }

  // 4. Pull requests, by title, text or branch name.
  for (const pr of pulls) {
    if (mentionsKey(`${pr.title}\n${pr.body}\n${pr.branch}`, taskKey)) boards.pr.add(String(pr.number), 10, `Mentions ${taskKey}`);
    const shared = matching(pr.title);
    if (shared.length >= 2) boards.pr.add(String(pr.number), shared.length * 1.5, `Shares words: ${shared.slice(0, 3).join(', ')}`);
  }

  // 5. Error logs. A stack trace points straight at source files.
  for (const entry of logs) {
    const shared = matching(entry.message);
    const direct = mentionsKey(entry.message, taskKey);
    if (direct) boards.log.add(String(entry.id), 10, `Mentions ${taskKey}`);
    if (shared.length >= 2) boards.log.add(String(entry.id), shared.length * 1.5, `Shares words: ${shared.slice(0, 3).join(', ')}`);
    if (entry.level === 'error' && (direct || shared.length >= 2)) {
      for (const frame of stackFrames(entry.stack, files)) boards.file.add(frame.path, 4, 'Appears in a related error');
    }
  }

  // 6. File names and file contents. Rare words are worth more than common ones.
  const contents = await readSmallFiles(project.id, files);
  const weight = Object.fromEntries(words.map((word) => {
    const usedIn = [...contents.values()].filter((set) => set.has(word)).length;
    return [word, usedIn ? Math.log(1 + contents.size / usedIn) : 0];
  }));
  for (const file of files) {
    if (taskText.includes(file)) boards.file.add(file, 8, 'Named in the task');
    const inName = matching(file);
    if (inName.length) boards.file.add(file, 3 * inName.length, `File name has: ${inName.join(', ')}`);
    const inside = words.filter((word) => contents.get(file)?.has(word));
    if (inside.length >= 2) {
      boards.file.add(file, Math.min(4, inside.reduce((sum, w) => sum + weight[w], 0) / 2), `Contains: ${inside.slice(0, 3).join(', ')}`);
    }
  }

  // 7. Documentation: by key, by shared words, and by naming one of the top files.
  const topFiles = boards.file.top(5).map((item) => item.id);
  for (const doc of docs) {
    const id = String(doc.id);
    if (mentionsKey(`${doc.title}\n${doc.body}`, taskKey)) boards.doc.add(id, 10, `Mentions ${taskKey}`);
    const inTitle = matching(doc.title);
    if (inTitle.length) boards.doc.add(id, 3 * inTitle.length, `Title has: ${inTitle.join(', ')}`);
    const inBody = matching(doc.body);
    if (inBody.length >= 2) boards.doc.add(id, inBody.length, `Text shares: ${inBody.slice(0, 3).join(', ')}`);
    const named = topFiles.find((file) => doc.body.includes(file));
    if (named) boards.doc.add(id, 3, `Describes ${named}`);
  }

  // 8. Turn ids back into full items the screen can show and open.
  const pinned = new Set(pins.map((pin) => `${pin.kind}:${pin.ref}`));
  const present = (kind, limit, find) => boards[kind].top(limit).flatMap((item) => {
    const found = find(item.id);
    return found ? [{ kind, ref: item.id, score: item.score, reasons: item.reasons, pinned: pinned.has(`${kind}:${item.id}`), ...found }] : [];
  });
  return {
    taskKey,
    files: present('file', 8, (id) => files.includes(id) && { title: id, target: { app: 'ide', path: id } }),
    commits: present('commit', 8, (id) => { const c = commits.find((x) => x.sha === id); return c && { title: c.subject, detail: `${c.author}, ${id.slice(0, 7)}`, target: { app: 'github', sha: id } }; }),
    pulls: present('pr', 5, (id) => { const p = pulls.find((x) => String(x.number) === id); return p && { title: `#${p.number} ${p.title}`, detail: p.state, target: { app: 'github', pr: p.number } }; }),
    docs: present('doc', 5, (id) => { const d = docs.find((x) => String(x.id) === id); return d && { title: d.title, target: { app: 'docs', id: d.id } }; }),
    logs: present('log', 5, (id) => { const l = logs.find((x) => String(x.id) === id); return l && { title: l.message, detail: l.level, target: { app: 'monitoring', id: l.id } }; }),
  };
}

async function readSmallFiles(projectId, files) {
  const result = new Map();
  await Promise.all(files.slice(0, 500).map(async (file) => {
    try {
      const full = await safePath(projectId, file);
      if ((await fs.stat(full)).size > 200_000) return;
      result.set(file, new Set(keywords(await fs.readFile(full, 'utf8'))));
    } catch { /* deleted, or not readable: skip it */ }
  }));
  return result;
}
