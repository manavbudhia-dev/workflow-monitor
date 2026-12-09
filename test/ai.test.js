// Built-in AI: plain + technical explanation per problem, bell text, daily budget, weekly summary.
// A mock OpenAI-compatible server stands in for the provider. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 4317, LLM = 4318;
const APP = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-ai-'));
const asked = [];
let hub, cookie = '';

const llm = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = JSON.parse(raw);
    const sys = body.messages[0].content;
    asked.push(sys);
    const content = sys.includes('"simple"')
      ? '```json\n{"simple": "Clinic ka app abhi band hai. Developer ko bataiye.", "technical": "- port 4995 refused\\n- systemctl restart clinic"}\n```'
      : 'This week one app was down for a few minutes.\nSuggestion: add a health check.';
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
});
const call = async (method, p, body) => {
  const r = await fetch(APP + p, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const until = async (fn, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out: ${what}`);
};

before(async () => {
  await new Promise((r) => llm.listen(LLM, r));
  hub = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, WM_NO_LOOPS: '1', PORT: String(PORT), BIND_HOST: '127.0.0.1', DB_PATH: path.join(dir, 'm.db'), PASSWORD: 'correct-horse-battery', SESSION_SECRET: 'x'.repeat(40), TELEGRAM_BOT_TOKEN: '', SECURITY_ENABLED: 'false',
      AI_PROVIDER: 'openai', AI_API_KEY: 'sk-test-0000', AI_BASE_URL: `http://127.0.0.1:${LLM}/v1`, AI_LANGUAGE: 'Hinglish', AI_DAILY_LIMIT: '3' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await until(() => fetch(`${APP}/healthz`).then((r) => r.ok).catch(() => false), 'hub start');
  const r = await fetch(`${APP}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct-horse-battery' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => { hub?.kill(); llm.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('ai: plain + technical explanation, bell text, weekly summary, daily limit', async () => {
  const m = (await call('POST', '/api/monitors', { name: 'Clinic API', type: 'port', config: { host: '127.0.0.1', port: '4995' }, check: false })).json;
  await call('POST', `/api/monitors/${m.id}/check`);
  const inc = await until(async () => { const l = (await call('GET', '/api/incidents?state=open')).json; return l[0]?.ai_simple ? l[0] : null; }, 'AI explanation saved');
  assert.equal(inc.ai_simple, 'Clinic ka app abhi band hai. Developer ko bataiye.');
  assert.match(asked[0], /Hinglish/);
  const full = (await call('GET', `/api/incidents/${inc.id}`)).json;
  assert.match(full.ai, /systemctl restart clinic/);
  const bell = (await call('GET', '/api/notifications')).json.items.find((n) => n.title === 'Down: Clinic API');
  assert.equal(bell.body, inc.ai_simple, 'the bell shows the plain explanation');

  const digest = (await call('POST', '/api/digest', {})).json.last;
  assert.equal(digest.ai, true);
  assert.match(digest.text, /Suggestion:/);
  assert.equal(digest.stats.problems, 1);
  const live = (await call('GET', '/api/digest')).json;
  assert.equal(live.last.text, digest.text);
  assert.equal(live.ai_calls_today, 2);

  // Third call allowed, fourth refused by AI_DAILY_LIMIT=3; the weekly summary falls back to plain numbers.
  assert.equal((await call('POST', `/api/incidents/${inc.id}/explain`, {})).json.ok, true);
  const refused = await call('POST', `/api/incidents/${inc.id}/explain`, {});
  assert.equal(refused.status, 502);
  assert.match(refused.json.error, /daily limit/);
  const plain = (await call('POST', '/api/digest', {})).json.last;
  assert.equal(plain.ai, false);
  assert.match(plain.text, /1 problem/);
});
