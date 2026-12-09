/**
 * Weekly summary: the numbers of the last 7 days, written up by the AI in a few plain lines with
 * one or two suggestions (or a plain template when AI is off). The operator gets it in the bell
 * and on Telegram; each client's weekly report gets one about their own monitors.
 */
import { cfg } from '../config.js';
import { q, now, monitors, setting, setSetting } from '../db.js';
import { aiReady, complete } from './explain.js';
import { note } from '../feed.js';
import { send } from '../alerts/telegram.js';

const WEEK = 7 * 864e5;
const mins = (ms) => Math.round(ms / 6e4);
const human = (m) => (m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`);

/** Numbers for the last 7 days, for every monitor or only the given ids. */
export function weekStats(ids = null) {
  const since = now() - WEEK;
  const mons = monitors().filter((m) => !ids || ids.includes(m.id));
  const set = new Set(mons.map((m) => m.id));
  const incs = q('SELECT * FROM incidents WHERE started_at > ? OR state = ?', since, 'open').filter((i) => !ids || set.has(i.monitor_id));
  const per = new Map();
  for (const i of incs) {
    const name = mons.find((m) => m.id === i.monitor_id)?.name || i.title;
    const down = mins((i.resolved_at || now()) - Math.max(i.started_at, since));
    const r = per.get(name) || { name, problems: 0, downtime_min: 0, still_open: false };
    r.problems++; r.downtime_min += down; r.still_open ||= i.state === 'open';
    per.set(name, r);
  }
  const checks = mons.length ? q(`SELECT COUNT(*) n, SUM(ok) g FROM checks WHERE created_at > ? AND monitor_id IN (${mons.map(() => '?').join(',')})`, since, ...mons.map((m) => m.id))[0] : { n: 0, g: 0 };
  const restarts = q("SELECT result FROM restart_log WHERE started_at > ? AND result NOT IN ('blocked','breaker')", since);
  return {
    period: { from: new Date(since).toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10) },
    monitors: mons.length,
    down_now: mons.filter((m) => m.enabled && m.last_ok === 0).map((m) => m.name),
    uptime_pct: checks.n ? Math.round((checks.g / checks.n) * 1000) / 10 : null,
    problems: incs.length,
    total_downtime_min: [...per.values()].reduce((a, r) => a + r.downtime_min, 0),
    worst: [...per.values()].sort((a, b) => b.downtime_min - a.downtime_min).slice(0, 5),
    auto_restarts: ids ? undefined : { worked: restarts.filter((r) => r.result === 'recovered').length, failed: restarts.filter((r) => r.result !== 'recovered').length },
  };
}

/** Plain-words fallback when AI is off or fails. */
export function templateText(s, who = 'your systems') {
  const lines = [];
  lines.push(s.problems ? `This week ${who} had ${s.problems} problem${s.problems === 1 ? '' : 's'}, about ${human(s.total_downtime_min)} of downtime in total.` : `This week ${who} ran without a single problem.`);
  if (s.uptime_pct !== null) lines.push(`Overall uptime: ${s.uptime_pct}%.`);
  if (s.worst.length) lines.push(`Most trouble: ${s.worst.slice(0, 3).map((w) => `${w.name} (${w.problems}×, ${human(w.downtime_min)})`).join(', ')}.`);
  if (s.down_now.length) lines.push(`Still down right now: ${s.down_now.join(', ')}.`);
  if (s.auto_restarts && (s.auto_restarts.worked || s.auto_restarts.failed)) lines.push(`Auto-restart fixed ${s.auto_restarts.worked} time${s.auto_restarts.worked === 1 ? '' : 's'}${s.auto_restarts.failed ? `, failed ${s.auto_restarts.failed}` : ''}.`);
  return lines.join('\n');
}

const SYS = () => `You write a short weekly health summary of websites, automations and servers for a NON-technical business owner, in ${cfg.aiLanguage}.
From the JSON numbers: 3-5 short lines in everyday words (what went well, what broke and for how long, anything still broken), then one line starting "Suggestion:" with the single most useful next step. No markdown headings, no jargon, no invented numbers. If there were no problems, say so warmly in 2 lines.`;

/** The text for a set of numbers: AI when possible, the template otherwise. */
export async function digestText(stats, who) {
  if (aiReady()) {
    try { return { text: await complete({ system: SYS(), user: JSON.stringify({ who, ...stats }), maxTokens: 400 }), ai: true }; } catch (e) { console.error('[digest]', e.message); }
  }
  return { text: templateText(stats, who), ai: false };
}

export const lastDigest = () => { try { return JSON.parse(setting('digest_last', '') || 'null'); } catch { return null; } };

/** Build, store and deliver the operator's weekly summary. */
export async function weeklyDigest({ deliver = true } = {}) {
  const stats = weekStats();
  const { text, ai } = await digestText(stats, 'your systems');
  const d = { at: now(), ai, text, stats };
  setSetting('digest_last', JSON.stringify(d));
  if (deliver) {
    note({ kind: 'digest', level: 'info', title: 'Your weekly summary', body: text.slice(0, 400), link: '#/overview' });
    send(`📊 *Weekly summary*\n${text}`).catch(() => {});
  }
  return d;
}

/** Called every minute by the scheduler: once on WEEKLY_REPORT_DAY at SUMMARY_HOUR. */
export function maybeWeeklyDigest() {
  if (!cfg.weeklyDigest) return;
  const d = new Date();
  if (d.getDay() !== cfg.weeklyReportDay || d.getHours() !== cfg.summaryHour) return;
  const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  if (setting('digest_sent', '') === key) return;
  setSetting('digest_sent', key);
  weeklyDigest().catch((e) => console.error('[digest]', e.message));
}
