// Context.jsx: shows what the context engine found for the active task, and why.
import { useState } from 'react';
import { api, useData } from '../api.js';

const GROUPS = [['files', 'Files'], ['commits', 'Commits'], ['pulls', 'Pull requests'], ['docs', 'Docs'], ['logs', 'Logs']];

export default function Context({ base, project, task, tasks, canEdit, open, switchTask, notify }) {
  const { data, error, reload } = useData(task && `${base}/tasks/${task.id}/context`, 'git docs logs tasks');
  const [summary, setSummary] = useState('');

  const run = async (work) => { try { await work(); } catch (e) { notify(e.message); } };
  const pin = (item) => run(async () => {
    await api(`${base}/tasks/${task.id}/pins`, { method: 'POST', body: { kind: item.kind, ref: item.ref, pinned: !item.pinned } });
    reload();
  });
  const propose = (want) => run(async () => {
    await api(`${base}/automation/propose`, { method: 'POST', body: { want, taskId: task.id } });
    open({ app: 'approvals' });
  });

  if (!task) return (
    <div className="pad"><p>Choose a task. FlowOS then collects the files, commits, docs and logs that belong to it.</p>
      <ul className="list">{tasks?.filter((t) => t.status !== 'done').map((t) => (
        <li key={t.id}><button onClick={() => switchTask(t.id)}><b>{project.key}-{t.number}</b><span>{t.title}</span></button></li>
      ))}</ul>
    </div>
  );
  return (
    <div className="pad">
      <h2>{project.key}-{task.number} {task.title}</h2>
      <p>{task.description}</p>
      <div className="actions">
        <button onClick={() => run(async () => setSummary((await api(`${base}/automation/summary/${task.id}`)).text))}>Summarize</button>
        {canEdit && <button onClick={() => propose('branch_for_task')}>Propose branch</button>}
      </div>
      {summary && <div className="summary"><pre>{summary}</pre><div className="actions">
        {canEdit && <button onClick={() => propose('summary_doc')}>Propose saving as doc</button>}<button onClick={() => setSummary('')}>Close</button></div></div>}
      {error && <p className="error">{error}</p>}
      {data && GROUPS.map(([name, label]) => (
        <section key={name} className="group"><h3>{label}</h3>
          {data[name].length === 0 && <p className="empty">Nothing found yet.</p>}
          <ul className="list">{data[name].map((item) => (
            <li key={item.ref}>
              <button onClick={() => open(item.target)}><b>{item.title}</b><small>{item.reasons.join('. ')}</small></button>
              {canEdit && <button className="pin" aria-pressed={item.pinned} onClick={() => pin(item)}>{item.pinned ? 'Unpin' : 'Pin'}</button>}
            </li>
          ))}</ul>
        </section>
      ))}
    </div>
  );
}
