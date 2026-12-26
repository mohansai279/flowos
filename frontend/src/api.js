// api.js: the only file that talks to the backend.
import { useCallback, useEffect, useState } from 'react';

export async function api(url, { method = 'GET', body } = {}) {
  const response = await fetch(`/api${url}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `The server answered ${response.status}.`);
  return data;
}

export const socketUrl = (path) => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;

// Live updates: the server sends { topic: "tasks" } and every screen that shows tasks reloads.
const bus = new EventTarget();
export function connectEvents(projectId) {
  let socket, timer, stopped = false;
  const connect = () => {
    socket = new WebSocket(socketUrl(`/ws/events?project=${projectId}`));
    socket.onmessage = (event) => bus.dispatchEvent(new Event(JSON.parse(event.data).topic));
    socket.onclose = () => { if (!stopped) timer = setTimeout(connect, 2000); };
  };
  connect();
  return () => { stopped = true; clearTimeout(timer); socket.close(); };
}

// Loads data, remembers it, and reloads it when one of the topics changes.
export function useData(url, topics = '') {
  const [state, setState] = useState({ data: null, error: '' });
  const reload = useCallback(async () => {
    if (!url) return setState({ data: null, error: '' });
    try { const data = await api(url); setState({ data, error: '' }); }
    catch (error) { setState((old) => ({ ...old, error: error.message })); }
  }, [url]);
  useEffect(() => {
    let current = true;
    setState({ data: null, error: '' });
    if (url) api(url).then((data) => current && setState({ data, error: '' }), (e) => current && setState({ data: null, error: e.message }));
    const list = topics ? topics.split(' ') : [];
    list.forEach((topic) => bus.addEventListener(topic, reload));
    return () => { current = false; list.forEach((topic) => bus.removeEventListener(topic, reload)); };
  }, [url, topics, reload]);
  return { ...state, reload };
}
