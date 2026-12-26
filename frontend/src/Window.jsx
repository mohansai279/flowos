// Window.jsx: one window you can drag, resize and close.
import { useRef } from 'react';

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

export default function Window({ title, color, box, onFocus, onMove, onClose, children }) {
  const element = useRef(null);

  // Follows the pointer from press to release. "apply" turns the distance into a new box.
  function track(event, apply) {
    if (event.target.closest('button')) return;
    event.preventDefault();
    const area = element.current.parentElement.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY, box };
    const move = (e) => onMove(apply(start.box, ((e.clientX - start.x) / area.width) * 100, ((e.clientY - start.y) / area.height) * 100));
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  }
  const drag = (b, dx, dy) => ({ x: clamp(b.x + dx, 5 - b.w, 95), y: clamp(b.y + dy, 0, 95) });
  const resize = (b, dx, dy) => ({ w: clamp(b.w + dx, 18, 100), h: clamp(b.h + dy, 18, 100) });

  return (
    <section ref={element} className="window" aria-label={title} onPointerDownCapture={onFocus}
      style={{ left: `${box.x}%`, top: `${box.y}%`, width: `${box.w}%`, height: `${box.h}%`, zIndex: box.z, '--tool': color }}>
      <header onPointerDown={(e) => track(e, drag)}><b>{title}</b><button aria-label={`Close ${title}`} onClick={onClose}>×</button></header>
      <div className="body">{children}</div>
      <span className="grip" onPointerDown={(e) => track(e, resize)} />
    </section>
  );
}
