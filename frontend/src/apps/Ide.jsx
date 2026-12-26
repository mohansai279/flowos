// Ide.jsx: file list, tabs and the Monaco code editor (the same editor engine as VS Code).
import { useEffect, useRef, useState } from 'react';
import Editor, { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import TsWorker from 'monaco-editor/languages/features/typescript/ts.worker?worker';
import { api, useData } from '../api.js';

self.MonacoEnvironment = { getWorker: (_, label) => (['javascript', 'typescript'].includes(label) ? new TsWorker() : new EditorWorker()) };
loader.config({ monaco });

export default function Ide({ base, canEdit, memory, remember, notify }) {
  const { data: tree, reload } = useData(`${base}/files`, 'git');
  const [opened, setOpened] = useState({}); // path -> { content, hash } as it is on disk
  const editor = useRef(null);
  const { files = [], active = null, drafts = {}, goTo } = memory;

  // Load the active file if we do not have it yet.
  useEffect(() => {
    if (!active || opened[active]) return;
    let current = true;
    api(`${base}/file?path=${encodeURIComponent(active)}`)
      .then((file) => current && setOpened((old) => ({ ...old, [active]: file })), (e) => { if (current) { notify(`${active}: ${e.message}`); close(active); } });
    return () => { current = false; };
  }, [active, opened, base]);

  const jump = () => {
    if (!goTo || !editor.current) return;
    editor.current.revealLineInCenter(goTo.line);
    editor.current.setPosition({ lineNumber: goTo.line, column: 1 });
    editor.current.focus();
  };
  useEffect(jump, [goTo?.at, active, opened[active]]);

  // A draft is text you typed but did not save. Drafts are part of the saved workspace.
  const setDraft = (path, draft) => remember((old) => {
    const next = { ...old.drafts };
    if (draft) next[path] = draft; else delete next[path];
    return { drafts: next };
  });
  function edit(content) {
    const disk = opened[active];
    if (!disk || content === (drafts[active]?.content ?? disk.content)) return;
    setDraft(active, content === disk.content ? null : { content, baseHash: drafts[active]?.baseHash ?? disk.hash });
  }
  async function save() {
    const draft = drafts[active];
    if (!draft) return;
    try {
      const { hash } = await api(`${base}/file`, { method: 'PUT', body: { path: active, content: draft.content, baseHash: draft.baseHash } });
      setOpened((old) => ({ ...old, [active]: { content: draft.content, hash } }));
      setDraft(active, null);
    } catch (e) { notify(e.message); }
  }
  const saveRef = useRef(save);
  saveRef.current = save;

  function close(path) {
    if (drafts[path] && !window.confirm(`Throw away unsaved changes in ${path}?`)) return;
    remember((old) => {
      const left = (old.files || []).filter((f) => f !== path);
      const { [path]: _, ...rest } = old.drafts || {};
      return { files: left, drafts: rest, active: old.active === path ? left.at(-1) || null : old.active };
    });
    setOpened(({ [path]: _, ...rest }) => rest);
  }
  function reloadFile() {
    setDraft(active, null);
    setOpened(({ [active]: _, ...rest }) => rest);
  }
  async function newFile() {
    const path = window.prompt('Path of the new file, for example src/refund.js');
    if (!path) return;
    try { await api(`${base}/file`, { method: 'PUT', body: { path, content: '' } }); await reload(); show(path); }
    catch (e) { notify(e.message); }
  }
  const show = (path) => remember((old) => ({ files: [...new Set([...(old.files || []), path])], active: path, goTo: null }));

  const disk = opened[active];
  return (
    <div className="ide">
      <aside>
        <ul>{tree?.map((path) => <li key={path}><button className={path === active ? 'on' : ''} onClick={() => show(path)}>{path}</button></li>)}</ul>
        {canEdit && <button onClick={newFile}>New file</button>}
      </aside>
      <div className="code">
        <div className="tabs">
          {files.map((path) => (
            <span key={path} className={path === active ? 'on' : ''}>
              <button onClick={() => remember({ active: path, goTo: null })}>{drafts[path] ? '● ' : ''}{path.split('/').at(-1)}</button>
              <button aria-label={`Close ${path}`} onClick={() => close(path)}>×</button>
            </span>
          ))}
          {active && <button className="save" onClick={reloadFile}>Reload</button>}
          {active && canEdit && <button className="save" disabled={!drafts[active]} onClick={save}>Save</button>}
        </div>
        {disk ? (
          <Editor path={active} value={drafts[active]?.content ?? disk.content} onChange={edit} theme="vs"
            options={{ readOnly: !canEdit, minimap: { enabled: false }, fontFamily: 'IBM Plex Mono', fontSize: 15, scrollBeyondLastLine: false, automaticLayout: true }}
            onMount={(instance) => { editor.current = instance; instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current()); jump(); document.fonts.load('15px "IBM Plex Mono"').then(() => monaco.editor.remeasureFonts()); }} />
        ) : <p className="empty pad">{active ? 'Opening…' : 'Pick a file on the left.'}</p>}
      </div>
    </div>
  );
}
