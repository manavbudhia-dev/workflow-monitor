// Saved n8n instances: test-before-save, dropdown data, monitors by conn_id, encryption, moving old monitors over.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const PORT = 4337, MOCK = 4338, ENVN8N = 4339;
const APP = `http://127.0.0.1:${PORT}`, N8N = `http://127.0.0.1:${MOCK}`;
const KEY = 'n8n-key-one-123456', KEY2 = 'n8n-key-two-654321', ENVKEY = 'n8n-env-key-000000';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-n8n-'));
const seen = [];
let hub, cookie = '', valid = [KEY];

const mock = http.createServer((req, res) => {
  const key = req.headers['x-n8n-api-key'];
  seen.push(key);
  const out = (code, j) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(j));
  if (!valid.includes(key)) return out(401, { message: 'unauthorized' });
  if (req.url.startsWith('/api/v1/workflows')) return out(200, { data: [{ id: 'w1', name: 'Leads', active: true }, { id: 'w2', name: 'Old', active: false }] });
  return out(200, { data: [] });
});
const envMock = http.createServer((req, res) => res.writeHead(503).end());
const call = async (method, p, body) => {
  const r = await fetch(`${APP}/api${p}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, text, json: JSON.parse(text || 'null') };
};
async function start() {
  hub = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, WM_NO_LOOPS: '1', PORT: String(PORT), BIND_HOST: '127.0.0.1', DB_PATH: path.join(dir, 'm.db'), PASSWORD: 'correct-horse-battery', SESSION_SECRET: 'x'.repeat(40), SECURITY_ENABLED: 'false', SETTINGS_KEY: '',
      TELEGRAM_BOT_TOKEN: '', RESEND_API_KEY: '', AI_PROVIDER: '', N8N_URL: `http://127.0.0.1:${ENVN8N}`, N8N_API_KEY: ENVKEY },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  for (let i = 0; i < 80; i++) { if (await fetch(`${APP}/healthz`).then((r) => r.ok).catch(() => false)) break; await new Promise((r) => setTimeout(r, 100)); }
  const r = await fetch(`${APP}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct-horse-battery' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
}
const stop = () => new Promise((r) => { hub.once('exit', r); hub.kill(); });
const inDb = (fn) => { const d = new Database(path.join(dir, 'm.db')); try { return fn(d); } finally { d.close(); } };
before(async () => { await new Promise((r) => mock.listen(MOCK, r)); await new Promise((r) => envMock.listen(ENVN8N, r)); await start(); });
after(() => { hub?.kill(); for (const s of [mock, envMock]) { s.closeAllConnections(); s.close(); } fs.rmSync(dir, { recursive: true, force: true }); });

let id, mon;
test('a wrong key is not saved; a working one is, and never comes back', async () => {
  assert.equal((await fetch(`${APP}/api/n8n/connections`)).status, 401, 'needs a login');
  assert.equal((await call('POST', '/n8n/connections', { url: N8N, api_key: 'wrong' })).status, 400);
  assert.equal((await call('POST', '/n8n/connections', { url: '', api_key: KEY })).status, 400);
  assert.deepEqual((await call('GET', '/n8n/connections')).json, []);
  const r = await call('POST', '/n8n/connections', { url: `${N8N}/workflow/w1`, api_key: KEY });
  assert.equal(r.status, 200, r.text);
  assert.ok(!r.text.includes(KEY));
  assert.deepEqual(r.json.connections, [{ id: r.json.id, name: `127.0.0.1:${MOCK}`, url: N8N, readable: true, used_by: 0 }]);
  assert.equal(r.json.workflows.length, 2);
  id = r.json.id;
});

test('a monitor picks it by id: lists, checks and links use the saved address', async () => {
  assert.equal((await call('POST', '/n8n/workflows', { conn_id: id })).json.workflows.length, 2);
  assert.match((await call('POST', '/n8n/workflows', { server_default: true })).json.error, /503/);
  assert.equal((await call('POST', '/monitors', { name: 'x', type: 'n8n', config: { conn_id: 999 } })).status, 400);
  const r = await call('POST', '/monitors', { name: 'Leads', type: 'n8n', check: false, config: { conn_id: id, workflow_id: 'w1', api_key: 'ignored-key' } });
  mon = r.json;
  assert.deepEqual(mon.config, { conn_id: id, workflow_id: 'w1' });
  assert.equal(mon.link, `${N8N}/workflow/w1`);
  await call('POST', `/monitors/${mon.id}/check`, {});
  assert.equal((await call('GET', '/monitors')).json.find((m) => m.id === mon.id).ok, true);
  assert.equal((await call('GET', '/n8n/connections')).json[0].used_by, 1);
  assert.equal((await call('DELETE', `/n8n/connections/${id}`)).status, 409, 'in use');
});

test('editing: blank key is kept, a new address needs its own key, a new key reaches the monitor', async () => {
  assert.equal((await call('PUT', `/n8n/connections/${id}`, { name: 'Mine', url: N8N, api_key: '' })).json.connections[0].name, 'Mine');
  assert.match((await call('PUT', `/n8n/connections/${id}`, { url: `http://localhost:${MOCK}` })).json.error, /new address/);
  valid = [KEY2];
  assert.equal((await call('PUT', `/n8n/connections/${id}`, { url: N8N, api_key: KEY2 })).status, 200);
  await call('POST', `/monitors/${mon.id}/check`, {});
  assert.equal(seen.at(-1), KEY2);
  assert.equal((await call('POST', '/n8n/connections', { name: 'mine', url: N8N, api_key: KEY2 })).status, 400, 'names are unique');
});

test('old monitors with their own key move to one saved n8n; others are left alone', async () => {
  await stop();
  inDb((d) => {
    const add = d.prepare("INSERT INTO monitors(name, type, config, server_id) VALUES(?,'n8n',?,1)");
    add.run('old A', JSON.stringify({ url: 'https://client.example', api_key: 'client-key-777', workflow_id: '5' }));
    add.run('old B', JSON.stringify({ url: 'https://client.example', api_key: 'client-key-777' }));
    add.run('env', JSON.stringify({ min_rate: '90' }));
  });
  await start();
  const conns = (await call('GET', '/n8n/connections')).json;
  const c = conns.find((x) => x.name === 'client.example');
  assert.equal(conns.length, 2);
  assert.equal(c.used_by, 2);
  const ms = (await call('GET', '/monitors')).json;
  assert.deepEqual(ms.find((m) => m.name === 'old A').config, { workflow_id: '5', conn_id: c.id });
  assert.deepEqual(ms.find((m) => m.name === 'env').config, { min_rate: '90' });
  inDb((d) => {
    const all = JSON.stringify([d.prepare('SELECT * FROM n8n_connections').all(), d.prepare('SELECT * FROM monitors').all()]);
    assert.ok(!all.includes('client-key-777') && !all.includes(KEY2), 'no plain keys in the database');
  });
});

test('a lost encryption key never falls back to the .env key', async () => {
  await stop();
  fs.rmSync(path.join(dir, '.settings.key'));
  await start();
  assert.equal((await call('GET', '/n8n/connections')).json.find((c) => c.id === id).readable, false);
  const n = seen.length;
  await call('POST', `/monitors/${mon.id}/check`, {});
  assert.equal(seen.length, n, 'nothing was sent');
  assert.ok(!seen.includes(ENVKEY));
  assert.equal((await call('PUT', `/n8n/connections/${id}`, { url: N8N, api_key: KEY2 })).status, 200);
});

test('a monitor can switch to the server default, and an unused n8n can be removed', async () => {
  const r = await call('PUT', `/monitors/${mon.id}`, { config: { workflow_id: 'w1' }, clear_secrets: ['api_key'] });
  assert.deepEqual(r.json.config, { workflow_id: 'w1' });
  assert.ok(!(await call('DELETE', `/n8n/connections/${id}`)).json.connections.some((c) => c.id === id));
});
