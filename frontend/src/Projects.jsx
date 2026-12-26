import { useState } from 'react';
import { api, useData } from './api.js';

export default function Projects({ user, onOpen, onLogout }) {
  const { data: projects } = useData('/projects');
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function create(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try { onOpen(await api('/projects', { method: 'POST', body: Object.fromEntries(new FormData(event.target)) })); }
    catch (e) { setError(e.message); setBusy(false); }
  }

  return (
    <main className="front">
      <section className="card wide">
        <header className="row"><h1>Choose a project</h1><button className="link" onClick={onLogout}>Log out {user.name}</button></header>
        <ul className="projects">
          {projects?.map((project) => (
            <li key={project.id}><button onClick={() => onOpen(project)}>
              <b>{project.name}</b><span>{project.description || 'No description'}</span>
              <small>{project.open_tasks} open tasks, you are {project.role}</small>
            </button></li>
          ))}
        </ul>
        {projects?.length === 0 && <p>You have no projects yet. Create the first one below.</p>}
        {!adding ? <button className="primary" onClick={() => setAdding(true)}>New project</button> : (
          <form onSubmit={create}>
            <label>Name<input name="name" required /></label>
            <label>Short key, used in task names like SHOP-2<input name="key" required pattern="[A-Z][A-Z0-9]{1,9}" placeholder="SHOP" /></label>
            <label>GitHub repository to clone (optional)<input name="githubRepo" placeholder="owner/name" /></label>
            <label>GitHub access token (only for private repositories)<input name="githubToken" type="password" autoComplete="off" /></label>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="primary" disabled={busy}>{busy ? 'Creating…' : 'Create project'}</button>
          </form>
        )}
      </section>
    </main>
  );
}
