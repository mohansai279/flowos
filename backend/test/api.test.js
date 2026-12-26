// Starts the real server with a temporary database and checks the important behaviour.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import WebSocket from 'ws';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowos-test-'));
process.env.DATA_DIR = dir;
if (process.env.TEST_SANDBOX) process.env.SANDBOX_UID_BASE = '20000';
const { initDb, closeDb, query } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { closeAllTerminals } = await import('../src/services/terminal.js');
const { projectRoot } = await import('../src/services/files.js');

let base, server;
const people = {};
async function call(who, method, url, body, headers = {}) {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie: people[who] || '', ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') };
}
async function join(name) {
  const res = await call(null, 'POST', '/api/auth/signup', { email: `${name}@test.dev`, name, password: 'a-long-password' });
  people[name] = res.cookie.split(';')[0];
  return res;
}
let P; // address of the test project

before(async () => {
  await fs.chmod(dir, 0o711);
  await fs.mkdir(path.join(dir, 'private'), { mode: 0o700 }); // the isolated terminal must not open this
  await initDb();
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await join('owner'); await join('viewer'); await join('stranger');
  const made = await call('owner', 'POST', '/api/projects', { name: 'Demo', key: 'DEMO' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  P = `/api/projects/${made.body.id}`;
  await call('owner', 'PUT', `${P}/members`, { email: 'viewer@test.dev', role: 'viewer' });
});
after(async () => { closeAllTerminals(); server.closeAllConnections(); server.close(); await closeDb(); await fs.rm(dir, { recursive: true, force: true }); });

test('login: wrong password is refused, cookie is protected', async () => {
  assert.equal((await call(null, 'POST', '/api/auth/login', { email: 'owner@test.dev', password: 'nope' })).status, 401);
  const ok = await call(null, 'POST', '/api/auth/login', { email: 'OWNER@test.dev', password: 'a-long-password' });
  assert.equal(ok.status, 200);
  assert.match(ok.cookie, /HttpOnly.*SameSite=Strict/i);
  assert.equal((await call(null, 'GET', '/api/projects')).status, 401);
});

test('roles: strangers see nothing, viewers cannot change anything', async () => {
  assert.equal((await call('stranger', 'GET', P)).status, 404);
  assert.equal((await call('stranger', 'GET', `${P}/files`)).status, 404);
  assert.equal((await call('viewer', 'GET', `${P}/files`)).status, 200);
  assert.equal((await call('viewer', 'PUT', `${P}/file`, { path: 'x', content: 'x' })).status, 403);
  assert.equal((await call('viewer', 'POST', `${P}/tasks`, { title: 'x' })).status, 403);
  assert.equal((await call('owner', 'POST', `${P}/tasks`, { title: 'x' }, { origin: 'https://evil.example' })).status, 403);
});

test('files: save, conflict, and no escaping the project folder', async () => {
  const root = projectRoot(P.split('/').at(-1));
  const saved = await call('owner', 'PUT', `${P}/file`, { path: 'src/coupon.js', content: 'export const coupon = 1;\n' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal((await call('owner', 'PUT', `${P}/file`, { path: 'src/coupon.js', content: 'b', baseHash: 'old' })).status, 409);
  for (const bad of ['../../secret', '/etc/passwd', '.git/config', 'src/../../x']) {
    assert.equal((await call('owner', 'GET', `${P}/file?path=${encodeURIComponent(bad)}`)).status, 400, bad);
  }
  await fs.symlink('/etc', path.join(root, 'link'));
  assert.equal((await call('owner', 'GET', `${P}/file?path=link/passwd`)).status, 400);
  await fs.unlink(path.join(root, 'link'));
});

test('context, automation and approval work together', async () => {
  const task = (await call('owner', 'POST', `${P}/tasks`, { title: 'Checkout crashes without coupon', type: 'bug' })).body;
  await call('owner', 'POST', `${P}/docs`, { title: 'Coupon rules', body: 'Coupons are optional at checkout.' });
  assert.equal((await call('owner', 'POST', `${P}/git/commit`, { message: `Fixes DEMO-${task.number}: guard coupon` })).status, 201);

  const context = (await call('owner', 'GET', `${P}/tasks/${task.id}/context`)).body;
  assert.equal(context.files[0].title, 'src/coupon.js');
  assert.ok(context.commits[0].reasons.includes(`Mentions DEMO-${task.number}`));
  assert.equal(context.docs[0].title, 'Coupon rules');

  // The commit created a proposal, but the task has NOT moved yet.
  const status = async () => (await call('owner', 'GET', `${P}/tasks`)).body.find((t) => t.id === task.id).status;
  const pending = (await call('owner', 'GET', `${P}/approvals`)).body.find((a) => a.status === 'pending');
  assert.equal(await status(), 'todo');
  assert.equal((await call('viewer', 'POST', `${P}/approvals/${pending.id}`, { approve: true })).status, 403);
  assert.equal((await call('owner', 'POST', `${P}/approvals/${pending.id}`, { approve: true })).body.status, 'approved');
  assert.equal(await status(), 'done');
  assert.equal((await call('owner', 'POST', `${P}/approvals/${pending.id}`, { approve: true })).status, 409);
  assert.match((await call('owner', 'GET', `${P}/automation/summary/${task.id}`)).body.text, /src\/coupon\.js/);
});

test('logs: ingest key, investigation, search across sources', async () => {
  const { key } = (await call('owner', 'POST', `${P}/ingest-key`)).body;
  const entry = { level: 'error', message: 'coupon exploded', stack: 'Error\n at x (/app/src/coupon.js:1:5)' };
  assert.equal((await call(null, 'POST', '/api/ingest/logs', entry, { authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await call(null, 'POST', '/api/ingest/logs', entry, { authorization: `Bearer ${key}` })).status, 201);
  const [log] = (await call('viewer', 'GET', `${P}/logs`)).body;
  const found = (await call('viewer', 'GET', `${P}/automation/investigate/${log.id}`)).body;
  assert.equal(found.frames[0].path, 'src/coupon.js');
  assert.match(found.frames[0].commit.subject, /guard coupon/);
  const sources = new Set((await call('viewer', 'GET', `${P}/search?q=coupon`)).body.map((r) => r.source));
  for (const source of ['Task', 'File', 'Code', 'Doc', 'Commit', 'Log']) assert.ok(sources.has(source), source);
});

test('workspace is saved per task', async () => {
  await call('owner', 'PUT', `${P}/workspace`, { taskId: 0, state: { files: ['a'] } });
  await call('owner', 'PUT', `${P}/workspace`, { taskId: 7, state: { files: ['b'] } });
  assert.deepEqual((await call('owner', 'GET', `${P}/workspace`)).body, { taskId: 7, state: { files: ['b'] } });
  assert.deepEqual((await call('owner', 'GET', `${P}/workspace?task=0`)).body.state, { files: ['a'] });
  assert.equal((await call('viewer', 'GET', `${P}/workspace`)).body, null);
});

function terminal(who, id = '') {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws/terminal?project=${P.split('/').at(-1)}&id=${id}`, { headers: { cookie: people[who] || '', origin: base } });
  const t = { ws, text: '', id: null };
  t.ready = new Promise((resolve, reject) => {
    ws.on('error', reject);
    ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.type === 'ready') { t.id = m.id; t.text += m.history; resolve(); } if (m.data) t.text += m.data; });
  });
  t.until = async (pattern) => { for (let i = 0; i < 100; i++) { if (pattern.test(t.text)) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(`never saw ${pattern}: ${t.text}`); };
  return t;
}
test('terminal: runs commands, hides secrets, survives a refresh', async () => {
  await assert.rejects(terminal('viewer').ready);
  await assert.rejects(terminal('stranger').ready);
  const first = terminal('owner');
  await first.ready;
  first.ws.send(JSON.stringify({ type: 'input', data: 'echo sum-$((40+2)); echo "[$DATA_DIR]"; id -u; ls ../../private 2>&1\n' }));
  await first.until(/sum-42/);
  await first.until(/\[\]/);
  if (process.env.TEST_SANDBOX) await first.until(/2000\d[\s\S]*Permission denied/);
  first.ws.close();
  const second = terminal('owner', first.id);
  await second.ready;
  assert.match(second.text, /sum-42/);
  assert.equal(second.id, first.id);
  second.ws.send(JSON.stringify({ type: 'close' }));
});
