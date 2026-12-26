// GitHub.jsx: commits, branches, changes and pull requests.
import { useState } from 'react';
import { api, useData } from '../api.js';

export default function GitHub({ base, project, task, canEdit, memory, remember, notify }) {
  const { data, error, reload } = useData(`${base}/git`, 'git');
  const { data: commit } = useData(memory.sha && `${base}/git/commits/${memory.sha}`);
  const [message, setMessage] = useState(task ? `Fixes ${project.key}-${task.number}: ` : '');
  const [busy, setBusy] = useState(false);

  async function run(work) {
    setBusy(true);
    try { await work(); reload(); } catch (e) { notify(e.message); } finally { setBusy(false); }
  }
  const sync = () => run(async () => {
    const result = await api(`${base}/github/sync`, { method: 'POST' });
    notify(`Copied ${result.pullRequests} pull requests. ${result.proposals} new suggestions.`);
  });
  const connect = (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.target));
    run(async () => { await api(`${base}/github`, { method: 'PUT', body }); project.github_repo = body.repo; await sync(); });
  };

  if (error) return <p className="error pad">{error}</p>;
  if (!data) return null;
  return (
    <div className="split">
      <div className="pad">
        <section className="group"><h3>Changes to commit</h3>
          {data.changes.length === 0 && <p className="empty">No changed files.</p>}
          <ul className="plain">{data.changes.map((c) => <li key={c.path}><code>{c.code === '??' ? 'new' : c.code}</code> {c.path}</li>)}</ul>
          {canEdit && data.changes.length > 0 && (
            <form onSubmit={(e) => { e.preventDefault(); run(async () => { await api(`${base}/git/commit`, { method: 'POST', body: { message } }); setMessage(''); }); }}>
              <input aria-label="Commit message" value={message} onChange={(e) => setMessage(e.target.value)} required />
              <button className="primary" disabled={busy}>Commit all</button>
            </form>
          )}
        </section>
        <section className="group"><h3>Branches</h3>
          <ul className="plain">{data.branches.map((b) => (
            <li key={b.name}><code>{b.name}</code> {b.current ? 'current' : canEdit && <button disabled={busy} onClick={() => run(() => api(`${base}/git/branch`, { method: 'POST', body: { name: b.name } }))}>Switch</button>}</li>
          ))}</ul>
        </section>
        <section className="group"><h3>Pull requests</h3>
          <ul className="plain">{data.pulls.map((p) => (
            <li key={p.number} className={memory.pr === p.number ? 'chosen' : ''}>
              <b>#{p.number}</b> {p.url ? <a href={p.url} target="_blank" rel="noreferrer">{p.title}</a> : p.title} <span className={`status ${p.state}`}>{p.state}</span>
            </li>
          ))}</ul>
          {project.github_repo ? canEdit && <button disabled={busy} onClick={sync}>Sync from {project.github_repo}</button>
            : project.role === 'owner' && (
              <form onSubmit={connect}>
                <input name="repo" aria-label="GitHub repository" placeholder="owner/name" required />
                <input name="token" aria-label="Access token" type="password" placeholder="Token, for private repositories" autoComplete="off" />
                <button disabled={busy}>Connect GitHub</button>
              </form>
            )}
        </section>
        <section className="group"><h3>Commits</h3>
          <ul className="list">{data.commits.map((c) => (
            <li key={c.sha}><button className={memory.sha === c.sha ? 'on' : ''} onClick={() => remember({ sha: c.sha })}>
              <b>{c.subject}</b><small>{c.author}, {new Date(c.date).toLocaleDateString()}, {c.sha.slice(0, 7)}</small>
            </button></li>
          ))}</ul>
        </section>
      </div>
      <pre className="diff">{commit ? commit.patch.split('\n').map((line, i) => (
        <span key={i} className={/^(\+\+\+|---|diff|index)/.test(line) ? 'meta' : line[0] === '+' ? 'plus' : line[0] === '-' ? 'minus' : line[0] === '@' ? 'meta' : ''}>{line}{'\n'}</span>
      )) : 'Choose a commit to see what changed.'}</pre>
    </div>
  );
}
