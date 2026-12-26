// Tasks.jsx: the board. Four columns, one card per task.
import { api } from '../api.js';

const COLUMNS = [['todo', 'To do'], ['in_progress', 'In progress'], ['review', 'Review'], ['done', 'Done']];

export default function Tasks({ base, project, tasks, canEdit, memory, switchTask, notify }) {
  async function add(event) {
    event.preventDefault();
    const form = event.target;
    try { await api(`${base}/tasks`, { method: 'POST', body: Object.fromEntries(new FormData(form)) }); form.reset(); }
    catch (e) { notify(e.message); }
  }
  const move = (task, status) => api(`${base}/tasks/${task.id}`, { method: 'PATCH', body: { status } }).catch((e) => notify(e.message));

  return (
    <div className="pad">
      {canEdit && <form className="row" onSubmit={add}>
        <input name="title" aria-label="Task title" placeholder="What needs to be done?" required />
        <select name="type" aria-label="Type"><option value="task">Task</option><option value="bug">Bug</option></select>
        <select name="priority" aria-label="Priority" defaultValue="medium"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
        <button className="primary">Add</button>
      </form>}
      <div className="board">{COLUMNS.map(([status, label]) => (
        <section key={status}><h3>{label}</h3>
          {tasks?.filter((t) => t.status === status).map((t) => (
            <article key={t.id} className={memory.id === t.id ? 'chosen' : ''}>
              <small>{project.key}-{t.number}, {t.type}, {t.priority}</small>
              <b>{t.title}</b>
              <div className="actions">
                <button onClick={() => switchTask(t.id)}>Work on this</button>
                {canEdit && <select aria-label={`Status of ${t.title}`} value={t.status} onChange={(e) => move(t, e.target.value)}>
                  {COLUMNS.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                </select>}
              </div>
            </article>
          ))}
        </section>
      ))}</div>
    </div>
  );
}
