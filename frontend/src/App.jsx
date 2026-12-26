// App.jsx: decides which screen to show: login, project list, or the desktop.
import { useEffect, useState } from 'react';
import { api } from './api.js';
import Login from './Login.jsx';
import Projects from './Projects.jsx';
import Desktop from './Desktop.jsx';

export default function App() {
  const [user, setUser] = useState(undefined); // undefined = we do not know yet
  const [project, setProject] = useState(null);

  useEffect(() => { api('/auth/me').then(setUser, () => setUser(null)); }, []);

  // The address remembers the open project (#project-1), so a reload brings you back to it.
  useEffect(() => {
    const id = location.hash.match(/^#project-(\d+)$/)?.[1];
    if (user && id) api(`/projects/${id}`).then(setProject, () => openProject(null));
  }, [user]);
  function openProject(next) {
    location.hash = next ? `project-${next.id}` : '';
    setProject(next);
  }

  async function logout() {
    await api('/auth/logout', { method: 'POST' });
    openProject(null);
    setUser(null);
  }

  if (user === undefined) return null;
  if (!user) return <Login onDone={setUser} />;
  if (!project) return <Projects user={user} onOpen={openProject} onLogout={logout} />;
  return <Desktop key={project.id} user={user} project={project} onLeave={() => openProject(null)} />;
}
