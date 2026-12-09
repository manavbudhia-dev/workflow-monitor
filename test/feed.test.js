// Notification bell: an outage lands in the feed, the unread count shows in /summary, reading clears it.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 4297;
const APP = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-feed-'));
let hub, cookie = '';
const call = async (method, p, body) => {
  const r = await fetch(APP + p, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const until = async (fn, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out: ${what}`);
};

before(async () => {
  hub = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, WM_NO_LOOPS: '1', PORT: String(PORT), BIND_HOST: '127.0.0.1', DB_PATH: path.join(dir, 'm.db'), PASSWORD: 'correct-horse-battery', SESSION_SECRET: 'x'.repeat(40), TELEGRAM_BOT_TOKEN: '', SECURITY_ENABLED: 'false' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await until(() => fetch(`${APP}/healthz`).then((r) => r.ok).catch(() => false), 'hub start');
  const r = await fetch(`${APP}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct-horse-battery' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => { hub?.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

test('bell: down notification, unread count, mark read', async () => {
  assert.equal((await call('GET', '/api/notifications')).json.unread, 0);
  const m = (await call('POST', '/api/monitors', { name: 'Clinic API', type: 'port', config: { host: '127.0.0.1', port: '4998' }, check: false })).json;
  await call('POST', `/api/monitors/${m.id}/check`);
  const feed = await until(async () => { const j = (await call('GET', '/api/notifications')).json; return j.unread ? j : null; }, 'notification');
  assert.equal(feed.items[0].title, 'Down: Clinic API');
  assert.equal(feed.items[0].level, 'bad');
  assert.equal(feed.items[0].unread, true);
  assert.equal((await call('GET', '/api/summary')).json.counts.unread, 1);

  // A second failing check of the same outage is not a new notification.
  await call('POST', `/api/monitors/${m.id}/check`);
  assert.equal((await call('GET', '/api/notifications')).json.unread, 1);

  const read = (await call('POST', '/api/notifications/read', {})).json;
  assert.equal(read.unread, 0);
  const after = (await call('GET', '/api/notifications')).json;
  assert.equal(after.unread, 0);
  assert.equal(after.items[0].unread, false);
  assert.equal((await call('GET', '/api/summary')).json.counts.unread, 0);
});
