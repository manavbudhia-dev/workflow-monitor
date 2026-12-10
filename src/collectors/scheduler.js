import { cfg } from '../config.js';
import { now, monitorConfig, monitors, servers, run, q, setSetting } from '../db.js';
import { note } from '../feed.js';
import { edge } from '../notify.js';
import { runMonitor } from './checks.js';
import { scanSecurity } from './security.js';
import { maybeDailySummary, startBot } from '../alerts/telegram.js';
import { maybeWeeklyReports } from '../clients.js';
import { maybeWeeklyDigest } from '../ai/digest.js';

const lastEval = new Map();

/**
 * Spread checks over their interval instead of firing them all on the same tick: each monitor gets a
 * fixed offset from its id, so 300 monitors at 60 s become ~5 checks a second, not 300 at once.
 * The offset is capped at 2 minutes so a fresh start never waits long for its first results.
 */
const phase = (id, intervalMs) => {
  if (!cfg.checkJitter) return 0;
  const span = Math.min(intervalMs, 120e3);
  return ((Number(id) * 2654435761) >>> 0) % span;
};

/** Backup monitors that name an hour run once then wait for the next occurrence of it. */
function due(m, c) {
  const at = Number(c.at_hour);
  if (m.type === 'backup' && c.at_hour !== undefined && c.at_hour !== '' && Number.isInteger(at) && at >= 0 && at <= 23) {
    if (new Date().getHours() !== at) return false;
    return !lastEval.has(m.id) || now() - lastEval.get(m.id) > 36e5;
  }
  const every = (+c.interval_sec || cfg.checkIntervalSec) * 1000;
  // First sight of a monitor: pretend it last ran at a point that makes its first run land on its phase.
  if (!lastEval.has(m.id)) lastEval.set(m.id, now() - every + phase(m.id, every));
  return now() - lastEval.get(m.id) >= every;
}

/** At most CHECK_CONCURRENCY checks run at once; the rest wait their turn within the same tick. */
let running = 0;
const waiting = [];
async function limited(fn) {
  const cap = Math.max(1, cfg.checkConcurrency);
  if (running >= cap) await new Promise((r) => waiting.push(r));
  running++;
  try { return await fn(); } finally { running--; waiting.shift()?.(); }
}

/**
 * Due monitors run side by side (up to CHECK_CONCURRENCY at a time), not one after another: a single slow check (an HTTP timeout,
 * or an auto-restart that waits RESTART_WAIT_SEC) used to hold every other monitor back for
 * that long. runMonitor() itself guarantees one check per monitor at a time, so a check that
 * outlives its interval is simply joined, never doubled.
 */
/** Pauses with an end time ("pause for 30 minutes") switch themselves back on. */
function autoResume() {
  for (const r of q("SELECT key, value FROM settings WHERE key LIKE 'resume_at:%' AND value <> ''")) {
    if (+r.value > now()) continue;
    const id = Number(r.key.slice(10));
    setSetting(r.key, '');
    const m = q('SELECT name, enabled FROM monitors WHERE id=?', id)[0];
    if (!m || m.enabled) continue;
    run('UPDATE monitors SET enabled=1 WHERE id=?', id);
    note({ kind: 'mcp', level: 'info', title: `Resumed “${m.name}”`, body: 'The planned pause ended.', link: '#/monitors' });
  }
}

export async function tickChecks() {
  autoResume();
  const jobs = [];
  for (const m of monitors(true)) {
    const c = monitorConfig(m);
    if (!due(m, c)) continue;
    lastEval.set(m.id, now());
    jobs.push(limited(() => runMonitor(m)).catch((e) => console.error(`[check ${m.id}]`, e.message)));
  }
  await Promise.all(jobs);
}

/** Run fn on an interval, but never start a round while the previous one is still going. */
function every(ms, label, fn) {
  let busy = false;
  return setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await fn(); } catch (e) { console.error(`[${label}]`, e.message); } finally { busy = false; }
  }, ms);
}

/** A remote agent that stops pushing is itself an outage (a new one that has not reported yet is not). */
async function checkAgents() {
  const silence = Math.max(cfg.metricsIntervalSec * 4, 120) * 1000;
  for (const s of servers()) {
    if (s.is_local || !s.last_seen) continue;
    const late = now() - s.last_seen;
    await edge({
      key: `agent:${s.id}`, ok: late <= silence, serverId: s.id, kind: 'agent', title: `Agent silent: ${s.name}`,
      detail: late <= silence ? 'agent resumed' : `no metrics pushed for ${Math.round(late / 60000)}m`,
    });
  }
}

export function startScheduler() {
  // A short tick keeps each monitor close to its own phase; a tick only reads the monitors table.
  const fast = Math.min(cfg.checkJitter ? 5 : 30, cfg.checkIntervalSec) * 1000;
  // Not wrapped in every(): overlapping ticks are safe (lastEval is set before any await and
  // runMonitor joins a check already in flight), and one long restart must not stall the rest.
  const a = setInterval(() => tickChecks().catch((e) => console.error('[checks]', e.message)), fast);
  const b = every(60e3, 'agents', checkAgents);
  const c = setInterval(() => { maybeDailySummary(); maybeWeeklyReports(); maybeWeeklyDigest(); }, 60e3);
  const d = cfg.securityEnabled ? every(Math.max(cfg.securityIntervalSec, 15) * 1000, 'security', scanSecurity) : null;
  [a, b, c, d].forEach((h) => h && h.unref());
  startBot();
  setTimeout(() => tickChecks().catch(() => {}), 2500).unref();
  if (d) setTimeout(() => scanSecurity().catch((e) => console.error('[security]', e.message)), 6000).unref();
  return { a, b, c, d };
}
