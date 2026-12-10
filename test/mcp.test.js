// MCP endpoint for Claude Code: token auth, protocol handshake, read-only tools, no secret leaks.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 4307;
const APP = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-mcp-'));
let hub, cookie = '', token = '';
const call = async (method, p, body) => {
  const r = await fetch(APP + p, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
let rid = 0;
const rpc = async (method, params, tok = token) => {
  const r = await fetch(`${APP}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(tok ? { authorization: `Bearer ${tok}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method, params }) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const tool = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).json.result;
const until = async (fn, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out: ${what}`);
};

before(async () => {
  hub = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, WM_NO_LOOPS: '1', PORT: String(PORT), BIND_HOST: '127.0.0.1', DB_PATH: path.join(dir, 'm.db'), PASSWORD: 'correct-horse-battery', SESSION_SECRET: 'x'.repeat(40), TELEGRAM_BOT_TOKEN: '', SECURITY_ENABLED: 'false', PUBLIC_URL: 'https://monitor.example.com' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await until(() => fetch(`${APP}/healthz`).then((r) => r.ok).catch(() => false), 'hub start');
  const r = await fetch(`${APP}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct-horse-battery' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => { hub?.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

test('mcp: token, handshake, tools, no secrets, revoke', async () => {
  assert.equal((await rpc('initialize', {}, '')).status, 401);
  assert.equal((await call('POST', '/api/tokens', { name: '' })).status, 400);
  const created = (await call('POST', '/api/tokens', { name: 'Claude Code on my PC' })).json;
  assert.match(created.token, /^wm_/);
  assert.equal(created.mcp_url, 'https://monitor.example.com/mcp');
  token = created.token;
  const listed = (await call('GET', '/api/tokens')).json.tokens;
  assert.equal(listed.length, 1);
  assert.ok(!JSON.stringify(listed).includes(token), 'the token itself is never listed again');

  // A token opens /mcp only, not the dashboard API.
  const r = await fetch(`${APP}/api/summary`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(r.status, 401);

  const init = (await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).json.result;
  assert.equal(init.protocolVersion, '2025-06-18');
  assert.ok(init.capabilities.tools);
  const note = await fetch(`${APP}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  assert.equal(note.status, 202);

  const tools = (await rpc('tools/list', {})).json.result.tools.map((t) => t.name);
  for (const t of ['get_status', 'list_monitors', 'list_problems', 'get_problem', 'get_logs', 'get_history', 'list_servers', 'list_notifications']) assert.ok(tools.includes(t), t);

  await call('POST', '/api/monitors', { name: 'Clinic API', type: 'port', config: { host: '127.0.0.1', port: '4996' }, check: false });
  const secretMon = (await call('POST', '/api/monitors', { name: 'Private API', type: 'http', config: { url: `${APP}/healthz`, bearer: 'super-secret-bearer-123' }, check: false })).json;
  await call('POST', '/api/monitors/1/check');
  await call('POST', `/api/monitors/${secretMon.id}/check`);

  const status = await until(async () => { const s = (await tool('get_status')).structuredContent; return s.counts.down ? s : null; }, 'down shows up');
  assert.equal(status.down[0].name, 'Clinic API');
  assert.equal(status.counts.open_problems, 1);

  const mons = await tool('list_monitors');
  assert.ok(!mons.content[0].text.includes('super-secret-bearer-123'), 'bearer secret never returned');
  assert.equal((await tool('list_monitors', { status: 'down' })).structuredContent.count, 1);

  const probs = (await tool('list_problems')).structuredContent.problems;
  assert.equal(probs[0].monitor, 'Clinic API');
  const prob = (await tool('get_problem', { id: probs[0].id })).structuredContent;
  assert.match(prob.detail, /ECONNREFUSED/);
  assert.equal((await tool('get_problem', { id: 999 })).isError, true);

  const hist = (await tool('get_history', { name: 'clinic' })).structuredContent;
  assert.equal(hist.failed, 1);
  assert.ok((await tool('get_logs', { name: 'Clinic API' })).content[0].text.length > 0);
  assert.equal((await tool('list_notifications')).structuredContent.notifications[0].title, 'Down: Clinic API');
  assert.equal((await rpc('tools/call', { name: 'restart_everything' })).json.error.code, -32602);

  await call('DELETE', `/api/tokens/${listed[0].id}`);
  assert.equal((await rpc('tools/list', {})).status, 401);
});

test('mcp: safe actions need an "act" token and are audited', async () => {
  const read = (await call('POST', '/api/tokens', { name: 'reader' })).json.token;
  const act = (await call('POST', '/api/tokens', { name: 'doer', scope: 'act' })).json.token;
  assert.equal((await call('GET', '/api/tokens')).json.tokens.find((t) => t.name === 'doer').scope, 'act');

  const readTools = (await rpc('tools/list', {}, read)).json.result.tools.map((t) => t.name);
  assert.ok(!readTools.includes('check_now'), 'read tokens do not see actions');
  const denied = (await rpc('tools/call', { name: 'pause_monitor', arguments: { name: 'Clinic API' } }, read)).json.result;
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /safe actions/);

  const actTools = (await rpc('tools/list', {}, act)).json.result.tools;
  for (const t of ['check_now', 'check_all', 'pause_monitor', 'resume_monitor', 'mark_fixed']) assert.ok(actTools.some((x) => x.name === t), t);
  assert.ok(!actTools.some((x) => /restart|delete|edit/.test(x.name)), 'no destructive tools');
  const doit = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args }, act)).json.result.structuredContent;

  assert.equal((await doit('check_now', { name: 'Clinic API' })).result, 'down');
  const paused = await doit('pause_monitor', { name: 'Clinic API', minutes: 30 });
  assert.equal(paused.paused, true);
  assert.ok(paused.resumes_at);
  assert.equal((await call('GET', '/api/monitors')).json.find((m) => m.name === 'Clinic API').enabled, false);
  assert.equal((await doit('resume_monitor', { name: 'Clinic API' })).result, 'down');

  const open = (await doit('list_problems')).problems.find((p) => p.monitor === 'Clinic API');
  const fixed = await doit('mark_fixed', { id: open.id, note: 'false alarm during deploy' });
  assert.equal(fixed.fixed, true);
  assert.match(fixed.warning, /still failing/);
  assert.equal((await doit('mark_fixed', { id: open.id })).already_fixed, true);

  const all = await doit('check_all');
  assert.ok(all.checked >= 2);

  const feed = (await call('GET', '/api/notifications?limit=20')).json.items.map((i) => i.title);
  assert.ok(feed.some((t) => t === 'Claude paused “Clinic API”'), feed.join(' | '));
  assert.ok(feed.some((t) => t.startsWith(`Claude marked #${open.id} fixed`)));
});
