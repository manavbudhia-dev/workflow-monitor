/**
 * The notification feed: one row per thing worth telling a person (went down, back up, restarted,
 * security alert…). Telegram/email/push are how it is delivered; this is what the bell in the
 * dashboard reads. "Read" is a per-user pointer — the newest id that user has seen — so opening
 * the bell brings the count to zero without touching the rows themselves.
 */
import { db, q, get, run, now, setting, setSetting } from './db.js';
import { cfg } from './config.js';

db.exec(`CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY, kind TEXT, level TEXT, title TEXT, body TEXT, link TEXT, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_notif ON notifications(created_at);`);

const LEVELS = new Set(['bad', 'good', 'warn', 'info']);

/**
 * Add one notification. `onceHours` skips it when the same title was already noted that recently,
 * for alerts that would otherwise repeat on every check (an expiring certificate).
 */
export function note({ kind = 'info', level = 'info', title, body = '', link = '', onceHours = 0 }) {
  try {
    if (!title) return null;
    if (onceHours && get('SELECT id FROM notifications WHERE title=? AND created_at>?', String(title), now() - onceHours * 36e5)) return null;
    const r = run('INSERT INTO notifications(kind, level, title, body, link, created_at) VALUES(?,?,?,?,?,?)',
      String(kind).slice(0, 40), LEVELS.has(level) ? level : 'info', String(title).slice(0, 200), String(body || '').slice(0, 400), String(link || '').slice(0, 200), now());
    return r.lastInsertRowid;
  } catch (e) { console.error('[feed]', e.message); return null; }
}

const key = (user) => `notif_read:${String(user || 'admin').toLowerCase()}`;
export const lastRead = (user) => Number(setting(key(user), 0)) || 0;
export const unreadCount = (user) => get('SELECT COUNT(*) n FROM notifications WHERE id>?', lastRead(user)).n;

export function feedFor(user, limit = 50) {
  const seen = lastRead(user);
  const rows = q('SELECT * FROM notifications ORDER BY id DESC LIMIT ?', Math.min(Math.max(+limit || 50, 1), 200));
  return { items: rows.map((r) => ({ ...r, unread: r.id > seen })), unread: unreadCount(user), last_read: seen };
}

/** Mark everything up to `upto` (default: the newest) as read for this user. Never moves backwards. */
export function markRead(user, upto) {
  const newest = get('SELECT MAX(id) id FROM notifications').id || 0;
  const to = Math.min(Number(upto) || newest, newest);
  if (to > lastRead(user)) setSetting(key(user), to);
  return { unread: unreadCount(user), last_read: lastRead(user) };
}

/** Keep the feed as long as the rest of the history. */
setInterval(() => run('DELETE FROM notifications WHERE created_at < ?', now() - Math.max(cfg.retentionDays, 7) * 864e5), 3600e3).unref();
