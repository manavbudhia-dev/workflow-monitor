/**
 * Auto-restart. A command only ever runs when it is listed verbatim in RESTART_ALLOW,
 * its first word is an allowed binary and its second an allowed verb; it is then handed
 * to execFile, so shell metacharacters in a monitor config can never be interpreted.
 */
import { cfg } from '../config.js';
import { q, get, run, now, monitorConfig, addCheck, updateMonitorAfterCheck } from '../db.js';
import { send } from '../alerts/telegram.js';
import { cooldownOk } from '../notify.js';
import { note } from '../feed.js';
import { vetCommand, runRestart as runLocalRestart } from '../probes.js';
import { isRemote, agentCall } from '../agentJobs.js';

const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const truthy = (v) => /^(1|true|yes|on)$/i.test(String(v ?? ''));
const num = (v, d) => { const n = +v; return Number.isFinite(n) && n >= 0 ? n : d; };

/** Resolve a monitor-supplied command against the .env whitelist. */
export const checkCommand = (cmd) => vetCommand(cmd, { allow: cfg.restartAllow, bins: cfg.restartBins, verbs: cfg.restartVerbs });

function settings(m) {
  const c = monitorConfig(m);
  const max = num(c.max_retries, cfg.restartRetries);
  return {
    on: truthy(c.auto_restart),
    cmd: norm(c.restart_command),
    max: Math.min(Math.max(max || 1, 1), 10),
    cooldownMin: Math.min(num(c.cooldown_minutes, cfg.restartCooldownMin), 1440),
  };
}

/** Consecutive failures ending with the check we just recorded. */
const failedTwice = (id) => {
  const rows = q('SELECT ok FROM checks WHERE monitor_id=? ORDER BY id DESC LIMIT 2', id);
  return rows.length >= 2 && rows.every((r) => !r.ok);
};

const logRow = (m, r) => run(
  'INSERT INTO restart_log(monitor_id, incident_id, command, attempt, ok, exit_code, output, result, started_at, finished_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
  m.id, r.incident_id ?? null, r.command ?? '', r.attempt ?? 0, r.ok ? 1 : 0, r.exit_code ?? null,
  String(r.output || '').slice(0, 2000), r.result, r.started_at ?? now(), r.finished_at ?? now(),
);

const busy = new Set();
/**
 * Restarts started but not yet logged. The scheduler checks every monitor in parallel, and a restart is
 * only written to restart_log after it ran and was re-checked (25 s + RESTART_WAIT_SEC later), so in a
 * mass outage every failing monitor read the same "used" count and all passed the breaker at once.
 */
let inFlight = 0;

/**
 * Run a vetted restart where the service lives: on the hub's box directly, or on the monitor's
 * server through its agent, which checks the command against its own RESTART_ALLOW once more.
 */
export const runRestart = (bin, args, ms = 25000, m = null) => (isRemote(m)
  ? agentCall(m.server_id, { kind: 'restart', cmd: [bin, ...args].join(' ') }, ms + 10000).then((r) => String(r?.output ?? ''))
  : runLocalRestart(bin, args, ms));

/** Restarts that really ran (not refused) in the last hour, across every monitor. */
export const restartsLastHour = () =>
  get("SELECT COUNT(*) n FROM restart_log WHERE started_at>? AND result<>'blocked' AND result<>'breaker'", now() - 36e5).n;

/**
 * Called by runMonitor after a failing check has been recorded.
 * `recheck` re-runs the raw check function so we can grade the restart without recursing.
 */
export async function maybeRestart(m, out, recheck) {
  if (!cfg.restartEnabled || !out || out.ok || busy.has(m.id)) return null;
  const s = settings(m);
  if (!s.on || !s.cmd) return null;
  if (!failedTwice(m.id)) return null;

  const since = m.down_since || now();
  const prev = get("SELECT output FROM restart_log WHERE monitor_id=? AND started_at>=? AND result='gave_up' LIMIT 1", m.id, since);
  if (prev) return { skipped: 'gave_up' };
  const last = get('SELECT finished_at FROM restart_log WHERE monitor_id=? AND started_at>=? ORDER BY id DESC LIMIT 1', m.id, since);
  if (last && now() - last.finished_at < s.cooldownMin * 6e4) return { skipped: 'cooldown' };

  busy.add(m.id);
  let release = () => {};
  try {
    const attempts = get("SELECT COUNT(*) n FROM restart_log WHERE monitor_id=? AND started_at>=? AND result NOT IN ('blocked','breaker')", m.id, since).n;
    const inc = get('SELECT id, ai FROM incidents WHERE monitor_id=? AND state=? ORDER BY id DESC LIMIT 1', m.id, 'open');
    const v = checkCommand(s.cmd);
    if (!v.ok) {
      const already = get("SELECT id FROM restart_log WHERE monitor_id=? AND started_at>=? AND result='blocked' LIMIT 1", m.id, since);
      if (already) return { blocked: v.why, notified: false };
      logRow(m, { incident_id: inc?.id, command: s.cmd, attempt: attempts + 1, ok: false, result: 'blocked', output: `refused: ${v.why}`, started_at: now() });
      note({ kind: 'restart', level: 'warn', title: `Auto-restart refused: ${m.name}`, body: v.why, link: '#/security' });
      await send(`⛔ *AUTO-RESTART REFUSED* ${m.name}\n${v.why}\n\nAllowed commands (RESTART_ALLOW):\n${cfg.restartAllow.map((x) => `  ${x}`).join('\n') || '  (none)'}`);
      return { blocked: v.why };
    }

    // Circuit breaker: something that makes many services fall over at once (disk full, OOM, a bad
    // deploy) must not turn into a restart storm. Refuse once the hourly budget is spent, tell once.
    // Check and reserve with no await in between, so concurrent callers can't both take the last slot.
    const used = restartsLastHour() + inFlight;
    if (used >= cfg.restartMaxPerHour) {
      logRow(m, { incident_id: inc?.id, command: v.cmd, attempt: attempts + 1, ok: false, result: 'breaker', output: `refused: ${used} restarts in the last hour (RESTART_MAX_PER_HOUR=${cfg.restartMaxPerHour})`, started_at: now() });
      if (cooldownOk('restart:breaker', 60)) note({ kind: 'restart', level: 'warn', title: 'Auto-restarts paused', body: `${used} restarts in the last hour — something bigger may be wrong (disk, memory, a bad deploy).`, link: '#/security' });
      if (cooldownOk('restart:breaker', 60)) await send(`🧯 *AUTO-RESTART PAUSED*
${used} restarts in the last hour hit RESTART_MAX_PER_HOUR=${cfg.restartMaxPerHour}.
${m.name} was not restarted — something bigger may be wrong (disk, memory, a bad deploy).`);
      return { blocked: 'restart circuit breaker' };
    }

    inFlight++;
    let reserved = true;
    release = () => { if (reserved) { reserved = false; inFlight--; } };
    const started = now();
    let code = null, text = '';
    try { text = await runRestart(v.bin, v.args, 25000, m); code = 0; } catch (e) {
      code = typeof e.code === 'number' ? e.code : null;
      text = `${e.stdout || ''}${e.stderr || ''}`.trim() || e.message;
    }
    await sleep(cfg.restartWaitSec * 1000);
    const re = await recheck().catch((e) => ({ ok: false, detail: `${e.name}: ${e.message}` }));
    const recovered = !!re.ok && !re.skip;
    addCheck(m.id, recovered, re.ms ?? 0, `re-check after restart: ${re.detail}`);
    updateMonitorAfterCheck(m, recovered, re.ms ?? 0, `after restart #${attempts + 1}: ${re.detail}`, true);

    const attempt = attempts + 1;
    const output = `${text ? `${text}\n` : ''}re-check: ${re.detail}`;
    // The restart_log row written next takes over this reservation in restartsLastHour().
    release();
    if (recovered) {
      logRow(m, { incident_id: inc?.id, command: v.cmd, attempt, ok: true, exit_code: code, result: 'recovered', output, started_at: started, finished_at: now() });
      note({ kind: 'restart', level: 'good', title: `Restarted and working: ${m.name}`, body: `Ran “${v.cmd}” — back up after attempt ${attempt}.`, link: '#/monitors' });
      await send(`🔁 *RESTARTED OK* ${m.name}\nRan: ${v.cmd}\nBack up after attempt ${attempt}\n${re.detail}`);
      return { recovered: true, attempt };
    }
    const gaveUp = attempt >= s.max;
    logRow(m, { incident_id: inc?.id, command: v.cmd, attempt, ok: false, exit_code: code, result: gaveUp ? 'gave_up' : 'still_down', output, started_at: started, finished_at: now() });
    if (!gaveUp) return { recovered: false, attempt, nextRetryInMin: s.cooldownMin };
    const ai = inc?.ai ? `\n\nAI: ${inc.ai}` : '\n\nAI root cause not available yet.';
    note({ kind: 'restart', level: 'bad', title: `Needs a manual fix: ${m.name}`, body: `Still down after ${attempt} restart attempt${attempt === 1 ? '' : 's'}.`, link: '#/incidents' });
    await send(`🛠 *NEEDS MANUAL FIX* ${m.name}\n${v.cmd}\nStill down after ${attempt} restart attempt${attempt === 1 ? '' : 's'}.\n${re.detail}${ai}`);
    return { recovered: false, attempt, gaveUp: true };
  } finally {
    release(); // no-op once released; covers any throw after the reservation
    busy.delete(m.id);
  }
}

export const restartsFor = (monitorId, limit = 20) =>
  q('SELECT * FROM restart_log WHERE monitor_id=? ORDER BY id DESC LIMIT ?', Number(monitorId), Math.min(+limit || 20, 100));

export const recentRestarts = (limit = 50) =>
  q(`SELECT r.*, m.name AS monitor FROM restart_log r LEFT JOIN monitors m ON m.id = r.monitor_id ORDER BY r.id DESC LIMIT ?`, Math.min(+limit || 50, 200));

export const whitelistInfo = () => ({
  enabled: cfg.restartEnabled,
  allow: cfg.restartAllow,
  bins: cfg.restartBins,
  verbs: cfg.restartVerbs,
  wait_sec: cfg.restartWaitSec,
  defaults: { max_retries: cfg.restartRetries, cooldown_minutes: cfg.restartCooldownMin },
});
