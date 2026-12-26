import { useState } from 'react';
import Markdown from 'react-markdown';
import { api, useData } from '../api.js';

export default function Docs({ base, canEdit, memory, remember, notify }) {
  const { data: docs } = useData(`${base}/docs`, 'docs');
  const [draft, setDraft] = useState(null);
  const doc = docs?.find((d) => d.id === memory.id) || docs?.[0];

  async function save(event) {
    event.preventDefault();
    try {
      const saved = await api(`${base}/docs${draft.id ? `/${draft.id}` : ''}`, { method: draft.id ? 'PUT' : 'POST', body: { title: draft.title, body: draft.body } });
      remember({ id: saved.id });
      setDraft(null);
    } catch (e) { notify(e.message); }
  }
  return (
    <div className="split narrow">
      <div className="pad"><ul className="list">{docs?.map((d) => (
        <li key={d.id}><button className={d.id === doc?.id ? 'on' : ''} onClick={() => { setDraft(null); remember({ id: d.id }); }}><b>{d.title}</b></button></li>
      ))}</ul>{canEdit && <button onClick={() => setDraft({ title: '', body: '' })}>New doc</button>}</div>
      {draft ? (
        <form className="pad docform" onSubmit={save}>
          <input aria-label="Title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Title" required />
          <textarea aria-label="Text" value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} placeholder="Write in Markdown" />
          <div className="actions"><button className="primary">Save doc</button><button type="button" onClick={() => setDraft(null)}>Cancel</button></div>
        </form>
      ) : doc ? <article className="pad prose"><Markdown>{doc.body}</Markdown>{canEdit && <button onClick={() => setDraft(doc)}>Edit</button>}</article>
        : <p className="pad empty">No docs yet.</p>}
    </div>
  );
}
