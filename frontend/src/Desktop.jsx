// Desktop.jsx: the workspace. It owns the windows, the active task and the saved layout.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, connectEvents, useData } from './api.js';
import Window from './Window.jsx';
import SearchPalette from './SearchPalette.jsx';
import Context from './apps/Context.jsx';
import Ide from './apps/Ide.jsx';
import GitHub from './apps/GitHub.jsx';
import Terminal from './apps/Terminal.jsx';
import Tasks from './apps/Tasks.jsx';
import Docs from './apps/Docs.jsx';
import Monitoring from './apps/Monitoring.jsx';
import Approvals from './apps/Approvals.jsx';

export const APPS = {
  context: { title: 'Context', color: '#2446d8', Body: Context },
  ide: { title: 'IDE', color: '#0f7a6c', Body: Ide },
  terminal: { title: 'Terminal', color: '#3b4754', Body: Terminal },
  github: { title: 'GitHub', color: '#7a3fb0', Body: GitHub },
  tasks: { title: 'Tasks', color: '#b3541e', Body: Tasks },
  docs: { title: 'Docs', color: '#8a6d00', Body: Docs },
  monitoring: { title: 'Monitoring', color: '#b4233c', Body: Monitoring },
  approvals: { title: 'Approvals', color: '#5b6470', Body: Approvals },
};

// Positions are percentages, so a saved layout also fits a different screen.
const FIRST_LAYOUT = {
  windows: {
    context: { x: 1, y: 2, w: 25, h: 95, z: 1, open: true },
    ide: { x: 27, y: 2, w: 72, h: 56, z: 2, open: true },
    terminal: { x: 27, y: 60, w: 72, h: 37, z: 3, open: true },
    github: { x: 30, y: 6, w: 60, h: 76, z: 0, open: false },
    tasks: { x: 28, y: 5, w: 64, h: 72, z: 0, open: false },
    docs: { x: 34, y: 8, w: 54, h: 74, z: 0, open: false },
    monitoring: { x: 30, y: 7, w: 62, h: 78, z: 0, open: false },
    approvals: { x: 40, y: 10, w: 44, h: 64, z: 0, open: false },
  },
  tools: {}, // what each tool remembers: open files, chosen doc, terminal ids...
};

export default function Desktop({ user, project, onLeave }) {
  const base = `/projects/${project.id}`;
  const { data: tasks } = useData(`${base}/tasks`, 'tasks');
  const { data: approvals } = useData(`${base}/approvals`, 'approvals');
  const [taskId, setTaskId] = useState(0);
  const [layout, setLayout] = useState(null);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState('');
  const task = tasks?.find((t) => t.id === taskId) || null;
  const canEdit = project.role !== 'viewer';

  useEffect(() => connectEvents(project.id), [project.id]);

  // --- Persistent workspace: restore on open, save after every change. ---
  useEffect(() => {
    api(`${base}/workspace`).then((saved) => {
      setTaskId(saved?.taskId || 0);
      setLayout(saved?.state || FIRST_LAYOUT);
    }, (error) => { setNotice(error.message); setLayout(FIRST_LAYOUT); });
  }, [base]);

  const latest = useRef(null);
  latest.current = layout && { taskId, state: layout };
  const save = useCallback(() => api(`${base}/workspace`, { method: 'PUT', body: latest.current }).catch((e) => setNotice(`Workspace not saved: ${e.message}`)), [base]);
  useEffect(() => {
    if (!layout) return;
    const timer = setTimeout(save, 600); // wait until the person stops moving things
    return () => clearTimeout(timer);
  }, [layout, taskId, save]);

  // --- Windows ---
  const focus = (app) => setLayout((old) => {
    const top = Math.max(...Object.values(old.windows).map((w) => w.z));
    const win = old.windows[app];
    if (win.open && win.z === top) return old;
    return { ...old, windows: { ...old.windows, [app]: { ...win, open: true, z: top + 1 } } };
  });
  const moveWindow = (app, change) => setLayout((old) => ({ ...old, windows: { ...old.windows, [app]: { ...old.windows[app], ...change } } }));
  const setTool = useCallback((app, change) => setLayout((old) => {
    const before = old.tools[app] || {};
    return { ...old, tools: { ...old.tools, [app]: { ...before, ...(typeof change === 'function' ? change(before) : change) } } };
  }), []);

  // One function opens anything: a file and line, a commit, a doc, a log...
  // Search results, context items and error reports all use it.
  function open({ app, ...where }) {
    focus(app);
    if (app === 'ide') setTool('ide', (ide) => ({ files: [...new Set([...(ide.files || []), where.path])], active: where.path, goTo: where.line ? { line: where.line, at: Date.now() } : null }));
    else setTool(app, where);
  }

  // --- Switching tasks: save this desktop, then bring back the other one. ---
  async function switchTask(nextId) {
    if (nextId === taskId) return;
    await save();
    const saved = await api(`${base}/workspace?task=${nextId}`).catch(() => null);
    let next = saved?.state;
    if (!next) {
      // First time on this task: ask the context engine which files to open.
      const context = nextId ? await api(`${base}/tasks/${nextId}/context`).catch(() => null) : null;
      const files = (context?.files || []).slice(0, 3).map((f) => f.ref);
      next = { windows: layout.windows, tools: { terminal: layout.tools.terminal || {}, ide: { files, active: files[0] || null } } };
    }
    setTaskId(nextId);
    setLayout(next);
  }

  // Ctrl+K (or Cmd+K) opens search from anywhere.
  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); event.stopPropagation(); setSearching(true); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  if (!layout) return null;
  const waiting = approvals?.filter((a) => a.status === 'pending').length || 0;

  return (
    <div className="desktop">
      <header className="topbar">
        <button className="link" onClick={async () => { await save(); onLeave(); }}>FlowOS</button>
        <b>{project.name}</b>
        <label className="taskpick">Working on
          <select value={taskId} onChange={(e) => switchTask(Number(e.target.value))}>
            <option value={0}>No task</option>
            {tasks?.map((t) => <option key={t.id} value={t.id}>{project.key}-{t.number} {t.title}</option>)}
          </select>
        </label>
        {task && <span className={`status ${task.status}`}>{task.status.replace('_', ' ')}</span>}
        <button className="searchbox" onClick={() => setSearching(true)}>Search everything <kbd>Ctrl K</kbd></button>
        <span className="who">{user.name}</span>
      </header>
      <nav className="dock" aria-label="Tools">
        {Object.entries(APPS).map(([app, { title, color }]) => (
          <button key={app} style={{ '--tool': color }} className={layout.windows[app].open ? 'on' : ''} onClick={() => focus(app)}>
            {title}{app === 'approvals' && waiting > 0 && <i>{waiting}</i>}
          </button>
        ))}
      </nav>
      <main className="surface">
        {Object.entries(APPS).map(([app, { title, color, Body }]) => layout.windows[app].open && (
          <Window key={app} title={title} color={color} box={layout.windows[app]} onFocus={() => focus(app)}
            onMove={(change) => moveWindow(app, change)} onClose={() => moveWindow(app, { open: false })}>
            <Body key={app === 'terminal' ? 'terminal' : taskId} base={base} project={project} task={task} tasks={tasks} canEdit={canEdit}
              memory={layout.tools[app] || {}} remember={(change) => setTool(app, change)}
              open={open} switchTask={switchTask} notify={setNotice} />
          </Window>
        ))}
      </main>
      {searching && <SearchPalette base={base} onClose={() => setSearching(false)} onPick={(target) => { setSearching(false); open(target); }} />}
      {notice && <div className="notice" role="status">{notice}<button onClick={() => setNotice('')}>Close</button></div>}
    </div>
  );
}
