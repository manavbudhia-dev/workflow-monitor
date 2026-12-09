// Agent jobs: checks, logs and restarts for a remote server run on that server's agent, not on the hub.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 4287, OPEN = 4288, CLOSED = 4289;
const APP = `http://127.0.0.1:${PORT}`;
const KEY = 'agent-test-key-0123456789';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-agent-'));
const logFile = path.join(dir, 'app.log');
fs.writeFileSync(logFile, 'boot ok\nERROR db connection refused\n');
let hub, agent, cookie = '';
const listener = net.createServer((s) => s.end());

async function call(method, p, body) {
  const r = await fetch(APP + p, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = null; }
  return { status: r.status, json, text };
}
const until = async (fn, what, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out: ${what}`);
};

before(async () => {
  await new Promise((r) => listener.listen(OPEN, '127.0.0.1', r));
  hub = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env, WM_NO_LOOPS: '1', PORT: String(PORT), BIND_HOST: '127.0.0.1', DB_PATH: path.join(dir, 'm.db'),
      PASSWORD: 'correct-horse-battery', SESSION_SECRET: 'x'.repeat(40), TELEGRAM_BOT_TOKEN: '', SECURITY_ENABLED: 'false',
      AGENT_API_KEYS: `box:${KEY}`, RESTART_ALLOW: 'systemctl restart demo', RESTART_WAIT_SEC: '0',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await until(() => fetch(`${APP}/healthz`).then((r) => r.ok).catch(() => false), 'hub start');
  const r = await fetch(`${APP}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct-horse-battery' }) });
  assert.equal(r.status, 200);
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => { agent?.kill(); hub?.kill(); listener.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('remote monitors run on the agent: checks, logs, restart whitelist, offline agent', async () => {
  const box = (await call('GET', '/api/servers')).json.find((s) => s.name === 'box');
  assert.ok(box, 'agent server registered from AGENT_API_KEYS');

  // No agent connected yet: a machine check on that server is skipped, not reported as down.
  const sys = (await call('POST', '/api/monitors', { name: 'svc', type: 'systemd', server_id: box.id, config: { unit: 'demo.service' }, check: false })).json;
  const skipped = (await call('POST', `/api/monitors/${sys.id}/check`)).json;
  assert.match(skipped.skip || '', /not connected/);

  agent = spawn(process.execPath, ['agent/agent.js'], {
    // RESTART_ALLOW is empty on the agent box, so it must refuse what the hub allows.
    env: { ...process.env, HUB_URL: APP, HUB_KEY: KEY, SERVER_NAME: 'box', INTERVAL_SEC: '60', RESTART_ALLOW: '' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  const up = (await call('POST', '/api/monitors', { name: 'local db', type: 'port', server_id: box.id, config: { host: '127.0.0.1', port: OPEN, via_agent: 1 }, check: false })).json;
  const ok = await until(async () => { const r = (await call('POST', `/api/monitors/${up.id}/check`)).json; return r.skip ? null : r; }, 'agent connects');
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.match(ok.detail, /accepting connections/);

  // A failing remote check pulls its logs from the agent and asks it to restart, which it refuses.
  const down = (await call('POST', '/api/monitors', {
    name: 'api', type: 'port', server_id: box.id, check: false,
    config: { host: '127.0.0.1', port: CLOSED, via_agent: 1, log_kind: 'file', log_target: logFile, auto_restart: 1, restart_command: 'systemctl restart demo', max_retries: 1 },
  })).json;
  const first = (await call('POST', `/api/monitors/${down.id}/check`)).json;
  assert.equal(first.ok, false);
  assert.match(first.detail, /ECONNREFUSED/);
  const inc = await until(async () => (await call('GET', '/api/incidents?limit=20')).json?.find?.((i) => i.monitor_id === down.id)
    || (await call('GET', '/api/incidents?limit=20')).json?.rows?.find?.((i) => i.monitor_id === down.id), 'incident opened');
  const full = (await call('GET', `/api/incidents/${inc.id}`)).json;
  assert.match(JSON.stringify(full), /db connection refused/, 'logs were read on the agent box');

  await call('POST', `/api/monitors/${down.id}/check`);
  const restarts = await until(async () => { const r = (await call('GET', `/api/restarts?monitor_id=${down.id}`)).json.rows; return r.length ? r : null; }, 'restart logged');
  assert.match(restarts[0].output, /refused by the agent on box/);
});
