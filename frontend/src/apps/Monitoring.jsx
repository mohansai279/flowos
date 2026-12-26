// Monitoring.jsx: logs from your applications, and the investigation of one error.
import { useState } from 'react';
import { api, useData } from '../api.js';

export default function Monitoring({ base, project, canEdit, memory, remember, open, notify }) {
  const [level, setLevel] = useState('');
  const [key, setKey] = useState('');
  const { data: logs } = useData(`${base}/logs${level && `?level=${level}`}`, 'logs');
  const { data: found, error } = useData(memory.id && `${base}/automation/investigate/${memory.id}`, 'git docs');
  const { data: server } = useData('/metrics');

  const run = async (work) => { try { await work(); } catch (e) { notify(e.message); } };
  const reportBug = () => run(async () => {
    await api(`${base}/automation/propose`, { method: 'POST', body: { want: 'task_from_log', logId: memory.id } });
    open({ app: 'approvals' });
  });

  return (
    <div className="split">
      <div className="pad">
        <div className="actions">
          <select aria-label="Level" value={level} onChange={(e) => setLevel(e.target.value)}>
            <option value="">All levels</option><option value="error">Errors</option><option value="warn">Warnings</option><option value="info">Info</option>
          </select>
          {project.role === 'owner' && <button onClick={() => run(async () => setKey((await api(`${base}/ingest-key`, { method: 'POST' })).key))}>New log key</button>}
        </div>
        {key && <p className="summary">Copy this key now. It is shown only once.<br /><code>{key}</code></p>}
        <ul className="list">{logs?.map((l) => (
          <li key={l.id}><button className={memory.id === l.id ? 'on' : ''} onClick={() => remember({ id: l.id })}>
            <b><span className={`status ${l.level}`}>{l.level}</span> {l.message}</b><small>{l.source}, {new Date(l.created_at).toLocaleString()}</small>
          </button></li>
        ))}</ul>
        {server && <p className="empty">FlowOS server: up {Math.round(server.uptimeSeconds / 60)} min, {server.requests} requests, {server.errors} errors, {server.memoryMb} MB memory</p>}
      </div>
      <div className="pad">
        {error && <p className="error">{error}</p>}
        {!found ? <p className="empty">Choose a log to investigate it.</p> : <>
          <h2>{found.log.message}</h2>
          <p>Seen {found.occurrences} time{found.occurrences === 1 ? '' : 's'}.</p>
          {canEdit && found.log.level === 'error' && <button onClick={reportBug}>Propose a bug task</button>}
          {found.frames.map((f, i) => (
            <section key={i} className="group"><h3>{f.path}, line {f.line}</h3>
              <pre className="snippet">{f.code.map((c) => <span key={c.number} className={c.number === f.line ? 'hit' : ''}>{String(c.number).padStart(4)}  {c.text}{'\n'}</span>)}</pre>
              <div className="actions"><button onClick={() => open({ app: 'ide', path: f.path, line: f.line })}>Open in IDE</button>
                {f.commit && <button onClick={() => open({ app: 'github', sha: f.commit.sha })}>Last changed by {f.commit.author}: {f.commit.subject}</button>}</div>
            </section>
          ))}
          {found.log.stack && found.frames.length === 0 && <pre className="snippet">{found.log.stack}</pre>}
          {found.docs.length > 0 && <section className="group"><h3>Docs that may help</h3>
            {found.docs.map((d) => <button key={d.id} onClick={() => open({ app: 'docs', id: d.id })}>{d.title}</button>)}</section>}
        </>}
      </div>
    </div>
  );
}
