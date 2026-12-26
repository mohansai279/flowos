// Terminal.jsx: a real terminal. Keys go to the server, output comes back, over a WebSocket.
import { useEffect, useRef, useState } from 'react';
import { Terminal as Xterm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { socketUrl } from '../api.js';

export default function Terminal({ project, canEdit, memory, remember }) {
  const box = useRef(null);
  const [round, setRound] = useState(0);   // add 1 to start again
  const [ended, setEnded] = useState('');
  const [fontReady, setFontReady] = useState(false);

  // xterm measures letters once, so the font must be loaded before we start.
  useEffect(() => { document.fonts.load('15px "IBM Plex Mono"').finally(() => setFontReady(true)); }, []);

  useEffect(() => {
    if (!canEdit || !fontReady) return;
    setEnded('');
    const screen = new Xterm({ fontFamily: 'IBM Plex Mono', fontSize: 15, cursorBlink: true, theme: { background: '#17212b', foreground: '#e6ebef', cursor: '#ffffff', blue: '#7fb0ff', brightBlack: '#94a3b0', green: '#6fd39a', red: '#ff8b98' } });
    const fit = new FitAddon();
    screen.loadAddon(fit);
    screen.open(box.current);

    // The saved id lets us return to the same shell after a refresh.
    const socket = new WebSocket(socketUrl(`/ws/terminal?project=${project.id}&id=${memory.id || ''}`));
    const send = (message) => socket.readyState === 1 && socket.send(JSON.stringify(message));
    let stopped = false, failure = '';
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.type === 'ready') { remember({ id: message.id }); screen.write(message.history); fit.fit(); send({ type: 'resize', cols: screen.cols, rows: screen.rows }); }
      if (message.type === 'output') screen.write(message.data);
      if (message.type === 'error') failure = message.message;
    };
    socket.onclose = () => { if (!stopped) setEnded(failure || 'The terminal closed.'); };
    screen.onData((data) => send({ type: 'input', data }));
    screen.onResize(({ cols, rows }) => send({ type: 'resize', cols, rows }));
    const observer = new ResizeObserver(() => { if (box.current?.clientWidth) fit.fit(); });
    observer.observe(box.current);
    return () => { stopped = true; observer.disconnect(); socket.close(); screen.dispose(); };
  }, [project.id, canEdit, fontReady, round]);

  if (!canEdit) return <p className="pad">Viewers cannot use the terminal.</p>;
  return (
    <div className="terminal"><div ref={box} />
      {ended && <p>{ended} <button onClick={() => { remember({ id: '' }); setRound(round + 1); }}>Start a new one</button></p>}
    </div>
  );
}
