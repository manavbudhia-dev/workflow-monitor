// Alert channels set from the dashboard: .env as default, override, encrypted secrets, live apply, restart.
// Mock Telegram and Resend servers stand in for the real ones. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 4327, MOCK = 4328;
const APP = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-alerts-'));
const GOOD = `12345678:${'A'.repeat(35)}`, BAD = `99999999:${'B'.repeat(35)}`, KEY = 're_dashboardkey_123456';
const AIKEY = 'sk-ai-key-from-dashboard-123';
const mails = [], messages = [], ai = [];
let hub, cookie = '';

const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const out = (code, j) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(j));
    if (req.url === '/emails') { mails.push({ key: req.headers.authorization, ...JSON.parse(raw) }); return out(200, { id: 'm1' }); }
    if (req.url === '/v1/models') return req.headers.authorization === `Bearer ${AIKEY}` ? out(200, { data: [{ id: 'z/two' }, { id: 'a/one' }] }) : out(401, { error: { message: 'bad key' } });
    if (req.url === '/v1/chat/completions') {
      const b = JSON.parse(raw);
      ai.push({ key: req.headers.authorization, ...b });
      if ('temperature' in b) return out(400, { error: { message: "Unsupported value: 'temperature'" } });
      if ('max_tokens' in b) return out(400, { error: { message: "Unsupported parameter: 'max_tokens', use 'max_completion_tokens'" } });
      return out(200, { choices: [{ message: { content: '- port refused' } }] });
    }
    const [, token, method] = req.url.match(/^\/bot([^/]+)\/(\w+)/) || [];
    if (token !== GOOD) return out(401, { ok: false, error_code: 401, description: 'Unauthorized' });
    if (method === 'getMe') return out(200, { ok: true, result: { id: 1, is_bot: true, username: 'demo_bot' } });
    if (method === 'getUpdates') {
      if (raw) return setTimeout(() => out(200, { ok: true, result: [] }), 300); // the bot's own long poll
      return out(200, { ok: true, result: [{ update_id: 1, message: { message_id: 1, date: 1, text: 'hi', chat: { id: 555111, first_name: 'Manav', type: 'private' } } }] });
    }
    if (method === 'sendMessage') {
      const b = Object.fromEntries(new URLSearchParams(raw));
      if (String(b.chat_id) === '404404') return out(400, { ok: false, error_code: 400, description: 'Bad Request: chat not found' });
      messages.push(b); return out(200, { ok: true, result: { message_id: 2, date: 1, chat: { id: b.chat_id, type: 'private' } } });
    }
    return out(200, { ok: true, result: true });
  });
});
const call = async (method, p, body, headers = {}) => {
  const r = await fetch(APP + p, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, text, json: JSON.parse(text || 'null') };
};
async function start() {
  hub = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, WM_NO_LOOPS: '1', PORT: String(PORT), BIND_HOST: '127.0.0.1', DB_PATH: path.join(dir, 'm.db'), PASSWORD: 'correct-horse-battery', SESSION_SECRET: 'x'.repeat(40), SECURITY_ENABLED: 'false', SETTINGS_KEY: '',
      TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_IDS: '', TELEGRAM_API_ROOT: `http://127.0.0.1:${MOCK}`,
      RESEND_API_KEY: 're_fromenv_12345678', RESEND_BASE_URL: `http://127.0.0.1:${MOCK}`, ALERT_EMAIL_TO: 'env@example.com', ALERT_EMAIL_FROM: 'Pulse <alerts@example.com>', ALERT_EMAIL_TYPES: '', AI_PROVIDER: '', AI_API_KEY: '', OPENAI_API_KEY: '', AI_BASE_URL: '', AI_MODEL: '' },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  for (let i = 0; i < 80; i++) { if (await fetch(`${APP}/healthz`).then((r) => r.ok).catch(() => false)) break; await new Promise((r) => setTimeout(r, 100)); }
  const r = await fetch(`${APP}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'correct-horse-battery' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
}
const stop = () => new Promise((r) => { hub.once('exit', r); hub.kill(); });
before(async () => { await new Promise((r) => mock.listen(MOCK, r)); await start(); });
after(() => { hub?.kill(); mock.closeAllConnections(); mock.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('needs a login and refuses other sites', async () => {
  assert.equal((await fetch(`${APP}/api/alert-settings`)).status, 401);
  assert.equal((await call('POST', '/api/alert-settings', { email_to: 'evil@example.com' }, { origin: 'https://evil.example' })).status, 403);
});

test('email: .env is the default, the dashboard overrides it at once, blank goes back', async () => {
  let s = (await call('GET', '/api/alert-settings')).json;
  assert.deepEqual(s.email_to, { value: 'env@example.com', source: 'env' });
  assert.equal(s.resend_key.source, 'env');

  const r = await call('POST', '/api/alert-settings', { email_to: 'me@example.com, two@example.com', resend_key: KEY, email_from: 'Pulse <alerts@example.com>' });
  assert.equal(r.status, 200);
  assert.ok(!r.text.includes(KEY), 'the key never comes back');
  assert.equal(r.json.settings.email_from.source, 'env', 'an unchanged value stays in .env');
  assert.equal((await call('POST', '/api/selftest/email', {})).json.sent, true);
  assert.deepEqual(mails.at(-1).to, ['me@example.com', 'two@example.com']);
  assert.equal(mails.at(-1).key, `Bearer ${KEY}`);

  s = (await call('POST', '/api/alert-settings', { email_to: '', resend_key: '' })).json.settings;
  assert.equal(s.email_to.value, 'env@example.com');
  assert.equal(s.resend_key.source, 'app', 'a blank secret keeps the saved one');
});

test('bad input is refused and nothing is half-saved', async () => {
  const r = await call('POST', '/api/alert-settings', { telegram_chats: '777888', email_to: 'not-an-email' });
  assert.equal(r.status, 400);
  assert.equal((await call('GET', '/api/alert-settings')).json.telegram_chats.value, '');
  for (const b of [{ email_from: 'x@example.com\r\nBcc: y@example.com' }, { telegram_chats: 'abc' }, { resend_key: 'nope' }, { telegram_token: BAD }]) {
    assert.equal((await call('POST', '/api/alert-settings', b)).status, 400, JSON.stringify(b));
  }
});

test('telegram: token, find chat, send; one wrong chat does not block the rest', async () => {
  const r = await call('POST', '/api/alert-settings', { telegram_token: GOOD });
  assert.equal(r.json.bot, 'demo_bot');
  assert.ok(!r.text.includes(GOOD));
  assert.deepEqual((await call('POST', '/api/alert-settings/telegram-chats', {})).json.chats, [{ id: '555111', name: 'Manav', type: 'private' }]);
  await call('POST', '/api/alert-settings', { telegram_chats: '404404, 555111' });
  const t = (await call('POST', '/api/selftest/telegram', {})).json;
  assert.equal(t.sent, true);
  assert.match(t.note, /404404.*chat not found/);
  assert.equal(String(messages.at(-1).chat_id), '555111');
});

test('switches: off stops real alerts but not the test button; on brings them back', async () => {
  const add = async (name) => (await call('POST', '/api/monitors', { name, type: 'port', check: false, config: { port: '1' } })).json.id;
  const fail = async (name) => { await call('POST', `/api/monitors/${await add(name)}/check`, {}); };
  assert.equal((await call('POST', '/api/alert-settings', { email_on: 'no' })).status, 400);
  const s = (await call('POST', '/api/alert-settings', { telegram_on: false, email_on: false })).json.settings;
  assert.deepEqual([s.telegram_on.value, s.email_on.value, s.telegram_token.set], [false, false, true]);
  const n = [messages.length, mails.length];
  await fail('quiet');
  assert.deepEqual([messages.length, mails.length], n);
  assert.ok((await call('GET', '/api/incidents')).text.includes('quiet'), 'still recorded');
  assert.equal((await call('POST', '/api/selftest/telegram', {})).json.sent, true);
  assert.equal((await call('POST', '/api/selftest/email', {})).json.sent, true);
  await call('POST', '/api/alert-settings', { telegram_on: true });
  await fail('loud');
  assert.match(messages.at(-1).text, /loud/);
  assert.ok(!mails.some((x) => x.subject.includes('loud')), 'email is still off by itself');
  await call('POST', '/api/alert-settings', { email_on: true });
  await fail('both');
  assert.match(mails.at(-1).subject, /both/);
  await call('POST', '/api/alert-settings', { email_on: false });
});

test('ai: base URL, key, model list, self test, and a saved key never follows a new address', async () => {
  const base = `http://127.0.0.1:${MOCK}/v1`;
  assert.equal((await call('POST', '/api/selftest/ai', {})).status, 400, 'off by default');
  assert.equal((await call('POST', '/api/alert-settings/ai-models', { ai_provider: 'openai', ai_base_url: base, ai_key: 'wrong-key-123' })).status, 400);
  assert.deepEqual((await call('POST', '/api/alert-settings/ai-models', { ai_provider: 'openai', ai_base_url: base, ai_key: AIKEY })).json.models, ['a/one', 'z/two']);
  const r = await call('POST', '/api/alert-settings', { ai_provider: 'openai', ai_base_url: `${base}/chat/completions`, ai_key: AIKEY, ai_model: 'a/one', ai_language: 'Hinglish', ai_daily_limit: '20' });
  assert.equal(r.status, 200, r.text);
  assert.ok(!r.text.includes(AIKEY));
  assert.equal(r.json.settings.ai_base_url.value, base, 'a pasted endpoint is trimmed to the base');
  const t = (await call('POST', '/api/selftest/ai', {})).json;
  assert.deepEqual([t.sent, t.reply], [true, '- port refused'], 'refused parameters are dropped');
  assert.equal(ai.at(-1).key, `Bearer ${AIKEY}`);

  const before = ai.length;
  for (const b of [{ ai_base_url: 'https://evil.example/v1' }, { ai_provider: 'anthropic' }, { ai_base_url: 'http://evil.example/v1' }, { ai_base_url: 'https://u:p@x.example/v1' }, { ai_base_url: '' }]) {
    assert.equal((await call('POST', '/api/alert-settings', b)).status, 400, JSON.stringify(b));
  }
  const m = await call('POST', '/api/alert-settings/ai-models', { ai_provider: 'openai', ai_base_url: 'https://evil.example/v1' });
  assert.match(m.json.error, /Enter the API key/);
  assert.equal(ai.length, before);
  assert.equal((await call('GET', '/api/alert-settings')).json.ai_base_url.value, base);
  assert.equal((await call('POST', '/api/alert-settings', { ai_provider: 'none' })).status, 200, 'can be switched off');
  await call('POST', '/api/alert-settings', { ai_provider: 'none', ai_base_url: 'https://evil.example/v1' });
  assert.equal((await call('POST', '/api/alert-settings', { ai_provider: 'openai' })).status, 400, 'switching off first is no way around it');
  await call('POST', '/api/alert-settings', { ai_provider: 'none', ai_base_url: base });
  assert.equal((await call('POST', '/api/alert-settings', { ai_provider: 'openai' })).status, 200);
});

test('secrets are encrypted on disk and survive a restart; a lost key falls back to .env', async () => {
  await stop();
  const disk = fs.readdirSync(dir).filter((f) => f.startsWith('m.db')).map((f) => fs.readFileSync(path.join(dir, f), 'latin1')).join('');
  assert.ok(!disk.includes(KEY) && !disk.includes(AIKEY) && !disk.includes(GOOD));
  assert.equal(fs.statSync(path.join(dir, '.settings.key')).mode & 0o777, 0o600);
  await start();
  let s = (await call('GET', '/api/alert-settings')).json;
  assert.equal(s.telegram_token.source, 'app');
  assert.equal(s.email_on.value, false, 'the switch survives a restart');
  assert.equal((await call('POST', '/api/selftest/email', {})).json.sent, true);
  assert.equal(mails.at(-1).key, `Bearer ${KEY}`);

  await stop();
  fs.rmSync(path.join(dir, '.settings.key'));
  await start();
  s = (await call('GET', '/api/alert-settings')).json;
  assert.equal(s.resend_key.unreadable, true);
  assert.equal(s.resend_key.source, 'env');
  s = (await call('POST', '/api/alert-settings', { clear: ['resend_key', 'telegram_token'] })).json.settings;
  assert.equal(s.resend_key.unreadable, false);
  assert.equal(s.telegram_token.set, false);
});
