// events.js: tells every open browser "something changed, please refresh".
const listeners = new Map(); // project id -> set of WebSocket connections

export function subscribe(projectId, socket) {
  if (!listeners.has(projectId)) listeners.set(projectId, new Set());
  listeners.get(projectId).add(socket);
  socket.on('close', () => listeners.get(projectId)?.delete(socket));
}
export function broadcast(projectId, topic) {
  for (const socket of listeners.get(projectId) || []) {
    if (socket.readyState === 1) socket.send(JSON.stringify({ topic }));
  }
}
