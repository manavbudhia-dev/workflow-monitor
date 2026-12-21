/**
 * Saved n8n instances: address + API key entered once, then picked from a dropdown on every monitor.
 * A monitor stores only `conn_id`. Keys are encrypted at rest and never sent back to the browser.
 */
import { db, q, get, run, now, monitorConfig } from './db.js';
import { seal, unseal } from './vault.js';

const FIELD = 'n8n_connection';
const cache = new Map(); // sealed text -> key, so checks don't decrypt every time

/** The API key, or '' when it can't be decrypted (key file lost or changed). */
function keyOf(row) {
  if (!cache.has(row.api_key)) {
    try { cache.set(row.api_key, unseal(row.api_key, FIELD)); }
    catch { console.error(`[n8n] the key saved for "${row.name}" can't be decrypted — enter it again under Integrations`); cache.set(row.api_key, ''); }
  }
  return cache.get(row.api_key);
}

const rows = () => q('SELECT * FROM n8n_connections ORDER BY name');
const usedBy = (id) => q("SELECT * FROM monitors WHERE type='n8n'").filter((m) => Number(monitorConfig(m).conn_id) === id);

export const n8nConnection = (id) => {
  const row = id ? get('SELECT * FROM n8n_connections WHERE id=?', Number(id)) : null;
  return row ? { id: row.id, name: row.name, url: row.url, key: keyOf(row) } : null;
};
export const n8nConnectionKeys = () => rows().map(keyOf).filter(Boolean);
/** What the browser may see. */
export const listN8nConnections = () => rows().map((r) => ({ id: r.id, name: r.name, url: r.url, readable: !!keyOf(r), used_by: usedBy(r.id).length }));

const nameTaken = (name, id = 0) => !!get('SELECT id FROM n8n_connections WHERE name=? AND id<>?', name, id);
function freeName(want) {
  let name = want;
  for (let i = 2; nameTaken(name); i++) name = `${want} (${i})`;
  return name;
}
const hostOf = (url) => { try { return new URL(url).host; } catch { return url; } };

/** Add (no id) or change a saved n8n. A blank name becomes the address's host. */
export function saveN8nConnection({ id = 0, name, url, key }) {
  const want = String(name || '').trim().slice(0, 80);
  if (want && nameTaken(want, id)) throw new Error(`An n8n named "${want}" is already saved`);
  if (id) {
    run('UPDATE n8n_connections SET name=COALESCE(?, name), url=?, api_key=? WHERE id=?', want || null, url, seal(key, FIELD), id);
    return id;
  }
  return Number(run('INSERT INTO n8n_connections(name, url, api_key, created_at) VALUES(?,?,?,?)', want || freeName(hostOf(url)), url, seal(key, FIELD), now()).lastInsertRowid);
}

export function removeN8nConnection(id) {
  const used = usedBy(id);
  if (used.length) throw new Error(`Still used by ${used.map((m) => m.name).join(', ')} — change or delete ${used.length === 1 ? 'that monitor' : 'those monitors'} first`);
  run('DELETE FROM n8n_connections WHERE id=?', id);
}

/** Monitors that carry their own address + key become saved connections, so the key is typed only once. */
export function adoptMonitorKeys() {
  db.transaction(() => {
    for (const m of q("SELECT * FROM monitors WHERE type='n8n'")) {
      const { url, api_key, ...rest } = monitorConfig(m);
      if (!url || !api_key || rest.conn_id) continue;
      const same = rows().find((r) => r.url === url && keyOf(r) === api_key);
      const conn_id = same?.id || saveN8nConnection({ url, key: api_key });
      run('UPDATE monitors SET config=? WHERE id=?', JSON.stringify({ ...rest, conn_id }), m.id);
    }
  })();
}
