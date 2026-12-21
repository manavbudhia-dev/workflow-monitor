/**
 * Alert channels (Telegram, Resend email) and the AI provider, set from the dashboard.
 *
 * .env stays the default: a value saved here overrides it, and clearing the value goes back to .env.
 * Everything else in the app keeps reading `cfg`, so a change applies at once, without a restart.
 *
 * Bot token, Resend key and AI key are write-only for the browser and stored encrypted (AES-256-GCM). The
 * key is not in the database: it comes from SETTINGS_KEY, or from a 0600 file beside the database.
 * That protects a copied or leaked database file; someone with full access to the box can still read both.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cfg } from './config.js';
import { setting, setSetting, run } from './db.js';

const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const CHAT = /^-?\d{3,20}$/;
const TYPES = ['http', 'n8n', 'cron_heartbeat', 'docker', 'backup', 'port', 'systemd', 'pm2', 'system'];
const split = (v) => [...new Set((Array.isArray(v) ? v.join(',') : String(v ?? '')).split(/[,;\s]+/).filter(Boolean))];

const listOf = (what, ok, max = 10) => (v) => {
  const items = split(v);
  const bad = items.find((x) => !ok(x));
  if (bad) throw new Error(`${what}: "${bad.slice(0, 60)}" is not valid`);
  if (items.length > max) throw new Error(`${what}: at most ${max}`);
  return items;
};
const from = (v) => {
  const s = String(v ?? '').trim();
  const addr = s.match(/^[^<>\r\n]{0,80}<([^<>\s]+)>$/)?.[1] || s;
  if (/[\r\n]/.test(s) || !EMAIL.test(addr)) throw new Error('From: use you@yourdomain.com or Name <you@yourdomain.com>');
  return s;
};
const pattern = (what, re) => (v) => {
  const s = String(v ?? '').trim();
  if (!re.test(s)) throw new Error(`${what} does not look right — copy it again`);
  return s;
};

const oneOf = (what, items) => (v) => {
  const s = String(v ?? '').trim().toLowerCase();
  if (!items.includes(s)) throw new Error(`${what}: choose ${items.join(', ')}`);
  return s;
};
const line = (what, max) => (v) => {
  const s = String(v ?? '').trim();
  if (s.length > max || /[\r\n]/.test(s)) throw new Error(`${what} is too long`);
  return s;
};
const PRIVATE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])/;
/** The key and log excerpts go to this address, so plain http is only for a model on your own network. */
function baseUrl(v) {
  let u;
  try { u = new URL(String(v).trim()); } catch { throw new Error('Base URL: use the full address, e.g. https://api.openai.com/v1'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && PRIVATE.test(u.hostname))) throw new Error('Base URL must start with https://');
  if (u.username || u.password || u.search || u.hash) throw new Error('Base URL: only the address, without a login, ? or #');
  return `${u.origin}${u.pathname}`.replace(/\/+$/, '').replace(/\/(chat\/completions|models|responses)$/, '');
}
const wholeNumber = (what, max) => (v) => {
  if (!/^\d+$/.test(String(v).trim()) || +v > max) throw new Error(`${what}: a whole number up to ${max}`);
  return +v;
};

/** field -> which cfg entry it overrides, and how its value is checked. */
const FIELDS = {
  telegram_token: { cfg: 'telegramToken', secret: true, parse: pattern('Bot token', /^\d{5,20}:[A-Za-z0-9_-]{30,80}$/) },
  telegram_chats: { cfg: 'telegramChats', parse: listOf('Chat ID', (x) => CHAT.test(x)) },
  telegram_owners: { cfg: 'telegramOwners', parse: listOf('Owner ID', (x) => CHAT.test(x)) },
  resend_key: { cfg: 'resendKey', secret: true, parse: pattern('Resend API key', /^re_[A-Za-z0-9_-]{8,200}$/) },
  email_to: { cfg: 'emailTo', parse: listOf('Alert email', (x) => EMAIL.test(x)) },
  email_from: { cfg: 'emailFrom', parse: from },
  email_types: { cfg: 'emailTypes', parse: (v) => listOf('Monitor type', (x) => TYPES.includes(x), TYPES.length)(String(v ?? '').toLowerCase()) },
  ai_provider: { cfg: 'aiProvider', parse: oneOf('AI provider', ['none', 'openai', 'anthropic']) },
  ai_key: { cfg: 'apiKey', secret: true, parse: pattern('AI API key', /^[\x21-\x7e]{8,400}$/) },
  ai_base_url: { cfg: 'aiBaseUrl', parse: baseUrl },
  ai_model: { cfg: 'aiModel', parse: pattern('Model name', /^[\w./:@+-]{1,120}$/) },
  ai_language: { cfg: 'aiLanguage', parse: line('Language', 60) },
  ai_daily_limit: { cfg: 'aiDailyLimit', parse: wholeNumber('Daily limit', 10000) },
};

/** Where the AI key is sent. A stored key must never follow a change of address by itself. */
export const aiTarget = (provider, base) => (String(provider).startsWith('anthropic') ? 'https://api.anthropic.com/v1' : String(base).replace(/\/+$/, ''));
/** The address the current key was entered for: remembered with a saved key, else the .env one. Survives switching AI off. */
const keyTarget = () => (setting(row('ai_key'), '') && setting('alert_ai_target', '')) || aiTarget(envValue.ai_provider, envValue.ai_base_url);
/** The stored key, only if `provider` + `base` is the address it was entered for. */
export const aiKeyFor = (provider, base) => (aiTarget(provider, base) === keyTarget() ? cfg.apiKey : '');
export const cleanBaseUrl = baseUrl;
const envValue = Object.fromEntries(Object.entries(FIELDS).map(([k, f]) => [k, cfg[f.cfg]]));
const row = (k) => `alert:${k}`;
const isEmpty = (v) => v === undefined || v === null || !String(v).trim();

/* ---------- encryption ---------- */
let cached = null;
function cryptoKey() {
  if (cached) return cached;
  let raw = process.env.SETTINGS_KEY || '';
  if (!raw) {
    const file = path.join(path.dirname(path.resolve(cfg.dbPath)), '.settings.key');
    try { raw = fs.readFileSync(file, 'utf8').trim(); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (!raw) {
      raw = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(file, raw, { mode: 0o600 });
    }
  }
  return (cached = crypto.createHash('sha256').update(raw).digest());
}
function seal(text, field) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', cryptoKey(), iv);
  c.setAAD(Buffer.from(field));
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return `v1.${Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url')}`;
}
function unseal(sealed, field) {
  const b = Buffer.from(sealed.slice(3), 'base64url');
  const d = crypto.createDecipheriv('aes-256-gcm', cryptoKey(), b.subarray(0, 12));
  d.setAAD(Buffer.from(field));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

/* ---------- load / read / save ---------- */
const unreadable = new Set();
function apply(k) {
  const f = FIELDS[k];
  const saved = setting(row(k), '');
  unreadable.delete(k);
  if (!saved) { cfg[f.cfg] = envValue[k]; return; }
  try { cfg[f.cfg] = f.secret ? unseal(saved, k) : JSON.parse(saved); }
  catch {
    // Key file lost or changed: fall back to .env and say so, instead of refusing to start.
    unreadable.add(k);
    cfg[f.cfg] = envValue[k];
    console.error(`[alert settings] saved ${k} can't be decrypted — enter it again under Integrations`);
  }
}
export function loadAlertSettings() { for (const k of Object.keys(FIELDS)) apply(k); }

/** What the browser may see: secrets only as set / not set. */
export function alertSettings() {
  const out = {};
  for (const [k, f] of Object.entries(FIELDS)) {
    const v = cfg[f.cfg];
    const set = Array.isArray(v) ? v.length > 0 : !!v;
    const source = setting(row(k), '') && !unreadable.has(k) ? 'app' : set ? 'env' : 'none';
    out[k] = f.secret ? { set, source, unreadable: unreadable.has(k) } : { value: Array.isArray(v) ? v.join(', ') : v, source };
  }
  return out;
}

/**
 * Save the fields present in `body`. Blank secret = keep it; blank anything else = back to .env.
 * `clear: ['resend_key']` removes a saved secret. All fields are checked before any is written.
 */
export function saveAlertSettings(body = {}) {
  const clear = Array.isArray(body.clear) ? body.clear : [];
  const writes = [];
  for (const [k, f] of Object.entries(FIELDS)) {
    if (f.secret && clear.includes(k)) { writes.push([k, null]); continue; }
    if (body[k] === undefined) continue;
    if (isEmpty(body[k])) { if (!f.secret) writes.push([k, null]); continue; }
    const v = f.parse(body[k]);
    // Unchanged .env values stay in .env, so editing that file later still works.
    if (!f.secret && !setting(row(k), '') && JSON.stringify(v) === JSON.stringify(envValue[k])) continue;
    writes.push([k, f.secret ? seal(v, k) : JSON.stringify(v)]);
  }
  const next = (k) => { const w = writes.find((x) => x[0] === k); return !w ? cfg[FIELDS[k].cfg] : w[1] === null ? envValue[k] : JSON.parse(w[1]); };
  const provider = next('ai_provider');
  const keepsKey = !writes.some(([k]) => k === 'ai_key');
  if (provider !== 'none' && cfg.apiKey && keepsKey && !aiKeyFor(provider, next('ai_base_url'))) {
    throw new Error('The AI address changed, so enter the API key for the new address too');
  }
  for (const [k, v] of writes) {
    if (v === null) run('DELETE FROM settings WHERE key=?', row(k)); else setSetting(row(k), v);
    apply(k);
  }
  if (writes.some(([k, v]) => k === 'ai_key' && v)) setSetting('alert_ai_target', aiTarget(cfg.aiProvider, cfg.aiBaseUrl));
  return writes.map(([k]) => k);
}
