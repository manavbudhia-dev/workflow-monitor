/**
 * Encryption for secrets saved from the dashboard (AES-256-GCM). The key comes from SETTINGS_KEY, or from
 * a 0600 file beside the database, so a copied database file alone does not reveal them.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cfg } from './config.js';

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

/** `field` is bound to the value, so a sealed secret can't be moved to another row. */
export function seal(text, field) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', cryptoKey(), iv);
  c.setAAD(Buffer.from(field));
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return `v1.${Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url')}`;
}
export function unseal(sealed, field) {
  const b = Buffer.from(sealed.slice(3), 'base64url');
  const d = crypto.createDecipheriv('aes-256-gcm', cryptoKey(), b.subarray(0, 12));
  d.setAAD(Buffer.from(field));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
