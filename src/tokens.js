/**
 * API tokens for machine clients (the MCP endpoint used by Claude Code). Only a SHA-256 of each
 * token is stored; the token itself is shown once, at creation. Scopes:
 *   read — look only;
 *   act  — read plus safe actions (check now, pause/resume, mark fixed). Never restarts, edits or deletes.
 */
import crypto from 'node:crypto';
import { db, q, get, run, now } from './db.js';

db.exec('CREATE TABLE IF NOT EXISTS api_tokens(id INTEGER PRIMARY KEY, name TEXT NOT NULL, hash TEXT UNIQUE NOT NULL, prefix TEXT, scope TEXT DEFAULT \'read\', created_at INTEGER, last_used INTEGER)');

const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

export const SCOPES = ['read', 'act'];

export function createToken(name, scope = 'read') {
  if (!SCOPES.includes(scope)) scope = 'read';
  const token = `wm_${crypto.randomBytes(24).toString('base64url')}`;
  const r = run('INSERT INTO api_tokens(name, hash, prefix, scope, created_at) VALUES(?,?,?,?,?)',
    String(name || 'token').trim().slice(0, 60) || 'token', sha(token), token.slice(0, 7), scope, now());
  return { id: r.lastInsertRowid, token };
}

export const listTokens = () => q('SELECT id, name, prefix, scope, created_at, last_used FROM api_tokens ORDER BY id DESC');
export const deleteToken = (id) => run('DELETE FROM api_tokens WHERE id=?', Number(id)).changes > 0;

/** The token row for an "Authorization: Bearer wm_…" header, or null. Updates last_used at most once a minute. */
export function tokenFrom(req) {
  const m = /^Bearer\s+(wm_[A-Za-z0-9_-]{20,})\s*$/.exec(req.get('authorization') || '');
  if (!m) return null;
  const row = get('SELECT * FROM api_tokens WHERE hash=?', sha(m[1]));
  if (row && (!row.last_used || now() - row.last_used > 60e3)) run('UPDATE api_tokens SET last_used=? WHERE id=?', now(), row.id);
  return row || null;
}
