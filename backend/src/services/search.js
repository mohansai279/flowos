// search.js: one search box for code, commits, pull requests, tasks, docs and logs.
import { query } from '../db.js';
import * as git from './git.js';

export async function searchEverything(project, text) {
  const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`; // treat % and _ as normal characters
  const lower = text.toLowerCase();
  const id = project.id;

  // Ask every source at the same time, then wait for all the answers.
  const [files, code, commits, pulls, tasks, docs, logs] = await Promise.all([
    git.listFiles(id),
    git.grep(id, text),
    git.log(id),
    query('SELECT * FROM pull_requests WHERE project_id=$1 AND (title ILIKE $2 OR body ILIKE $2 OR branch ILIKE $2) LIMIT 10', [id, like]),
    query(`SELECT * FROM tasks WHERE project_id=$1 AND (title ILIKE $2 OR description ILIKE $2 OR ($3 || '-' || number) ILIKE $2) LIMIT 10`, [id, like, project.key]),
    query('SELECT * FROM docs WHERE project_id=$1 AND (title ILIKE $2 OR body ILIKE $2) LIMIT 10', [id, like]),
    query('SELECT * FROM logs WHERE project_id=$1 AND (message ILIKE $2 OR stack ILIKE $2) ORDER BY created_at DESC LIMIT 10', [id, like]),
  ]);

  // Every result has the same shape: where it came from, what to show, and where to go on click.
  return [
    ...tasks.map((t) => ({ source: 'Task', title: `${project.key}-${t.number} ${t.title}`, snippet: around(t.description, lower), target: { app: 'tasks', id: t.id } })),
    ...files.filter((f) => f.toLowerCase().includes(lower)).slice(0, 8)
      .map((f) => ({ source: 'File', title: f, snippet: 'File name match', target: { app: 'ide', path: f } })),
    ...code.slice(0, 15).map((c) => ({ source: 'Code', title: `${c.path}:${c.line}`, snippet: c.text, target: { app: 'ide', path: c.path, line: c.line } })),
    ...docs.map((d) => ({ source: 'Doc', title: d.title, snippet: around(d.body, lower), target: { app: 'docs', id: d.id } })),
    ...pulls.map((p) => ({ source: 'Pull request', title: `#${p.number} ${p.title}`, snippet: around(p.body, lower), target: { app: 'github', pr: p.number } })),
    ...commits.filter((c) => `${c.subject}\n${c.body}`.toLowerCase().includes(lower)).slice(0, 10)
      .map((c) => ({ source: 'Commit', title: c.subject, snippet: `${c.author}, ${c.sha.slice(0, 7)}`, target: { app: 'github', sha: c.sha } })),
    ...logs.map((l) => ({ source: 'Log', title: l.message, snippet: `${l.level} from ${l.source}`, target: { app: 'monitoring', id: l.id } })),
  ];
}

// Cuts out a short piece of text around the match.
function around(text, lower) {
  const at = Math.max(0, text.toLowerCase().indexOf(lower));
  const start = Math.max(0, at - 40);
  return (start ? '…' : '') + text.slice(start, at + 100).replace(/\s+/g, ' ').trim();
}
