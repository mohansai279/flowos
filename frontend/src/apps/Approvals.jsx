// Approvals.jsx: automation asks here. Nothing changes until a person says yes.
import { useState } from 'react';
import { api, useData } from '../api.js';

export default function Approvals({ base, canEdit, notify }) {
  const { data, reload } = useData(`${base}/approvals`, 'approvals');
  const [busy, setBusy] = useState(false);
  async function run(work) {
    setBusy(true);
    try { await work(); reload(); } catch (e) { notify(e.message); } finally { setBusy(false); }
  }
  const decide = (item, approve) => run(async () => {
    const done = await api(`${base}/approvals/${item.id}`, { method: 'POST', body: { approve } });
    if (done.status === 'failed') notify(done.result);
  });
  const scan = () => run(async () => {
    const found = await api(`${base}/automation/scan`, { method: 'POST' });
    notify(found.length ? `${found.length} new suggestion${found.length === 1 ? '' : 's'}.` : 'Nothing new to suggest.');
  });

  return (
    <div className="pad">
      {canEdit && <button disabled={busy} onClick={scan}>Check for new activity</button>}
      {data?.length === 0 && <p className="empty">No requests yet. Suggestions appear here after commits and pull requests.</p>}
      {data?.map((item) => (
        <article key={item.id} className="approval">
          <b>{item.title}</b><p>{item.reason}</p>
          {item.status === 'pending' ? canEdit && <div className="actions">
            <button className="primary" disabled={busy} onClick={() => decide(item, true)}>Approve</button>
            <button disabled={busy} onClick={() => decide(item, false)}>Reject</button>
          </div> : <small>{item.status}{item.decided_by_name && ` by ${item.decided_by_name}`}{item.result && `. ${item.result}`}</small>}
        </article>
      ))}
    </div>
  );
}
