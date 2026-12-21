/**
 * Alert channels (Telegram, Resend email) that can be set from the dashboard.
 *
 * .env stays the default: a value saved here overrides it, and clearing the value goes back to .env.
 * Everything else in the app keeps reading `cfg`, so a change applies at once, without a restart.
 *
 * Bot token and Resend key are write-only for the browser and stored encrypted (AES-256-GCM). The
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

/** field -> which cfg entry it overrides, and how its value is checked. */
const FIELDS = {
  telegram_token: { cfg: 'telegramToken', secret: true, parse: pattern('Bot token', /^\d{5,20}:[A-Za-z0-9_-]{30,80}$/) },
  telegram_chats: { cfg: 'telegramChats', parse: listOf('Chat ID', (x) => CHAT.test(x)) },
  telegram_owners: { cfg: 'telegramOwners', parse: listOf('Owner ID', (x) => CHAT.test(x)) },
  resend_key: { cfg: 'resendKey', secret: true, parse: pattern('Resend API key', /^re_[A-Za-z0-9_-]{8,200}$/) },
  email_to: { cfg: 'emailTo', parse: listOf('Alert email', (x) => EMAIL.test(x)) },
  email_from: { cfg: 'emailFrom', parse: from },
  email_types: { cfg: 'emailTypes', parse: (v) => listOf('Monitor type', (x) => TYPES.includes(x), TYPES.length)(String(v ?? '').toLowerCase()) },
};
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
  for (const [k, v] of writes) {
    if (v === null) run('DELETE FROM settings WHERE key=?', row(k)); else setSetting(row(k), v);
    apply(k);
  }
  return writes.map(([k]) => k);
}
