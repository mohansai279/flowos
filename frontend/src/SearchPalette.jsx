import { useEffect, useState } from 'react';
import { api } from './api.js';

export default function SearchPalette({ base, onClose, onPick }) {
  const [text, setText] = useState('');
  const [results, setResults] = useState(null);
  const [error, setError] = useState('');
  const [at, setAt] = useState(0);

  useEffect(() => {
    if (text.trim().length < 2) return setResults(null);
    let current = true; // ignore a slow, old answer that arrives after a newer one
    const timer = setTimeout(() => {
      api(`${base}/search?q=${encodeURIComponent(text)}`)
        .then((found) => { if (current) { setResults(found); setAt(0); setError(''); } }, (e) => current && setError(e.message));
    }, 200);
    return () => { current = false; clearTimeout(timer); };
  }, [text, base]);

  function onKeyDown(event) {
    if (event.key === 'Escape') onClose();
    if (!results?.length) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); setAt((at + 1) % results.length); }
    if (event.key === 'ArrowUp') { event.preventDefault(); setAt((at - 1 + results.length) % results.length); }
    if (event.key === 'Enter') onPick(results[at].target);
  }

  return (
    <div className="veil" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label="Search everything">
        <input autoFocus value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} placeholder="Search code, commits, pull requests, tasks, docs and logs" />
        {error && <p className="error">{error}</p>}
        {results?.length === 0 && <p className="empty">Nothing matches "{text}".</p>}
        <ul>{results?.map((r, i) => (
          <li key={i}><button className={i === at ? 'on' : ''} ref={(el) => i === at && el?.scrollIntoView({ block: 'nearest' })} onClick={() => onPick(r.target)}>
            <em>{r.source}</em><b>{r.title}</b><span>{r.snippet}</span>
          </button></li>
        ))}</ul>
      </div>
    </div>
  );
}
