/**
 * Read-only MCP server over Streamable HTTP (POST /mcp, JSON responses, no streaming needed).
 * Claude Code connects with:
 *   claude mcp add --transport http workflow-monitor https://<hub>/mcp --header "Authorization: Bearer wm_…"
 * Read tools: status, monitors, problems, logs, history, servers, notifications.
 * Action tools (tokens with scope "act" only): check now, check everything, pause (optionally for N
 * minutes), resume, mark a problem fixed. Each action lands in the notification bell as
 * "Claude …" so a person can see what was done. Nothing restarts, edits or deletes.
 * Secrets in monitor configs and ping URLs are never returned.
 */
import { cfg } from './config.js';
import { q, get, run, now, monitors, monitor, incident, openIncidents, serverName, setSetting } from './db.js';
import { runMonitor } from './collectors/checks.js';
import { note } from './feed.js';
import { decorate } from './routes/monitors.js';
import { getLastLogs, scrub } from './ai/logs.js';
import { monitorConfig } from './db.js';
import { feedFor } from './feed.js';
import { restartsFor } from './collectors/restart.js';
import { lastDigest, weekStats } from './ai/digest.js';

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const silence = () => Math.max(cfg.metricsIntervalSec * 4, 120) * 1000;
const iso = (t) => (t ? new Date(t).toISOString() : null);
const stateOf = (m) => (!m.enabled ? 'paused' : m.ok === null ? 'waiting' : m.ok ? 'working' : 'down');

/** A monitor as Claude should see it: no secrets, no ping URL, plain status word. */
const pub = (row) => {
  const m = decorate(row);
  delete m.ping_url;
  delete m.secrets_set;
  return { id: m.id, name: m.name, type: m.type, status: stateOf(m), detail: m.detail, server: serverName(m.server_id),
    last_check: iso(m.last_check), down_since: iso(m.down_since), uptime_24h_pct: m.uptime, latency_ms: m.ms, config: m.config, n8n_link: m.link };
};

const servers = () => q(`SELECT s.id, s.name, s.is_local, s.last_seen, m.cpu, m.mem, m.disk, m.load FROM servers s
  LEFT JOIN metrics m ON m.id = (SELECT id FROM metrics WHERE server_id = s.id ORDER BY id DESC LIMIT 1) ORDER BY s.id`)
  .map((s) => ({ id: s.id, name: s.name, role: s.is_local ? 'hub' : 'agent', online: !!s.last_seen && now() - s.last_seen <= silence(),
    last_seen: iso(s.last_seen), cpu_pct: s.cpu, mem_pct: s.mem, disk_pct: s.disk, load: s.load }));

const findMonitor = (a) => {
  if (a.monitor_id) return monitor(a.monitor_id);
  if (a.name) {
    const n = String(a.name).toLowerCase();
    return monitors().find((m) => m.name.toLowerCase() === n) || monitors().find((m) => m.name.toLowerCase().includes(n));
  }
  return null;
};

/** Every action is visible to people: the bell shows who did what. */
const audit = (ctx, title, body = '', link = '#/monitors') =>
  note({ kind: 'mcp', level: 'info', title: `Claude ${title}`, body: `${body}${body ? ' · ' : ''}via token “${ctx.token?.name || '?'}”`, link });

const needMonitor = (a) => {
  const m = findMonitor(a);
  if (!m) throw new Error('monitor not found — call list_monitors for ids');
  return m;
};
const ACT_ID = { type: 'object', properties: { monitor_id: { type: 'integer' }, name: { type: 'string', description: 'monitor name, if you do not know the id' } } };

const TOOLS = [
  {
    name: 'get_status',
    description: 'Overall health right now: how many monitors are working/down/waiting/paused, what is down, open problems and server health. Start here.',
    inputSchema: { type: 'object', properties: {} },
    run: () => {
      const all = monitors().map(pub);
      const count = (s) => all.filter((m) => m.status === s).length;
      const open = openIncidents();
      return {
        summary: open.length || count('down') ? `${Math.max(open.length, count('down'))} thing(s) need attention` : 'Everything is working',
        counts: { working: count('working'), down: count('down'), waiting: count('waiting'), paused: count('paused'), open_problems: open.length },
        down: all.filter((m) => m.status === 'down').map(({ id, name, type, detail, server, down_since }) => ({ id, name, type, detail, server, down_since })),
        open_problems: open.slice(0, 20).map((i) => ({ id: i.id, title: i.title, kind: i.kind, started: iso(i.started_at), detail: scrub(String(i.detail || '')).slice(0, 300) })),
        servers: servers(),
        checked_at: iso(now()),
      };
    },
  },
  {
    name: 'list_monitors',
    description: 'Every monitor (website, n8n workflow, cron job, docker app, backup, port, service) with its status and last result. Filter by status, type or text.',
    inputSchema: { type: 'object', properties: {
      status: { type: 'string', enum: ['working', 'down', 'waiting', 'paused'] },
      type: { type: 'string', description: 'http, port, systemd, pm2, docker, n8n, cron_heartbeat, backup' },
      query: { type: 'string', description: 'text to match in the name or last result' },
    } },
    run: (a) => {
      let rows = monitors().map(pub);
      if (a.status) rows = rows.filter((m) => m.status === a.status);
      if (a.type) rows = rows.filter((m) => m.type === a.type);
      if (a.query) { const t = String(a.query).toLowerCase(); rows = rows.filter((m) => `${m.name} ${m.detail || ''}`.toLowerCase().includes(t)); }
      return { count: rows.length, monitors: rows };
    },
  },
  {
    name: 'list_problems',
    description: 'Problems (incidents): what broke, when, for how long and whether it is still open.',
    inputSchema: { type: 'object', properties: {
      state: { type: 'string', enum: ['open', 'resolved', 'all'], default: 'open' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
    } },
    run: (a) => {
      const state = a.state || 'open';
      const rows = q(`SELECT i.*, m.name AS monitor FROM incidents i LEFT JOIN monitors m ON m.id = i.monitor_id
        ${state === 'all' ? '' : 'WHERE i.state = ?'} ORDER BY i.id DESC LIMIT ?`, ...(state === 'all' ? [] : [state]), Math.min(+a.limit || 20, 100));
      return { problems: rows.map((i) => ({ id: i.id, title: i.title, monitor: i.monitor, monitor_id: i.monitor_id, kind: i.kind, state: i.state,
        started: iso(i.started_at), resolved: iso(i.resolved_at), minutes: Math.round(((i.resolved_at || now()) - i.started_at) / 6e4),
        detail: scrub(String(i.detail || '')).slice(0, 400), has_logs: !!i.logs, has_ai: !!i.ai })) };
    },
  },
  {
    name: 'get_problem',
    description: 'One problem in full: the error, the log lines captured when it failed, the AI root-cause note and any auto-restart attempts.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    run: (a) => {
      const i = incident(a.id);
      if (!i) throw new Error(`no problem #${a.id}`);
      const m = i.monitor_id ? monitor(i.monitor_id) : null;
      return {
        id: i.id, title: i.title, kind: i.kind, state: i.state, started: iso(i.started_at), resolved: iso(i.resolved_at),
        detail: scrub(String(i.detail || '')), logs: scrub(String(i.logs || '')).slice(-8000), ai_note: i.ai || null, plain_explanation: i.ai_simple || null,
        monitor: m ? pub(m) : null,
        restarts: m ? restartsFor(m.id, 10).map((r) => ({ at: iso(r.started_at), command: r.command, attempt: r.attempt, result: r.result, output: scrub(String(r.output || '')).slice(0, 600) })) : [],
      };
    },
  },
  {
    name: 'get_logs',
    description: 'Fresh log lines for a monitor (its journal / pm2 / docker / file log, or for n8n the failed executions). Read on the server it runs on, secrets masked.',
    inputSchema: { type: 'object', properties: { monitor_id: { type: 'integer' }, name: { type: 'string', description: 'monitor name, if you do not know the id' } } },
    run: async (a) => {
      const m = findMonitor(a);
      if (!m) throw new Error('monitor not found — call list_monitors for ids');
      return { monitor: m.name, type: m.type, logs: String(await getLastLogs(m, monitorConfig(m))).slice(-12000) };
    },
  },
  {
    name: 'get_history',
    description: 'Recent check results for one monitor (ok/failed, latency, detail) to see when and how often it failed.',
    inputSchema: { type: 'object', properties: {
      monitor_id: { type: 'integer' }, name: { type: 'string' },
      hours: { type: 'integer', minimum: 1, maximum: 168, default: 24 },
    } },
    run: (a) => {
      const m = findMonitor(a);
      if (!m) throw new Error('monitor not found — call list_monitors for ids');
      const since = now() - Math.min(+a.hours || 24, 168) * 36e5;
      const rows = q('SELECT ok, ms, detail, created_at FROM checks WHERE monitor_id=? AND created_at>? ORDER BY id DESC LIMIT 300', m.id, since);
      const fails = rows.filter((r) => !r.ok);
      return { monitor: m.name, checks: rows.length, failed: fails.length, uptime_pct: rows.length ? Math.round(((rows.length - fails.length) / rows.length) * 1000) / 10 : null,
        recent: rows.slice(0, 60).map((r) => ({ at: iso(r.created_at), ok: !!r.ok, ms: r.ms, detail: scrub(String(r.detail || '')).slice(0, 200) })) };
    },
  },
  {
    name: 'list_servers',
    description: 'The hub and every agent server: online or not, latest CPU, memory, disk and load.',
    inputSchema: { type: 'object', properties: {} },
    run: () => ({ servers: servers() }),
  },
  {
    name: 'list_notifications',
    description: 'The notification feed (went down, back up, restarts, security alerts), newest first.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 } } },
    run: (a) => {
      const f = feedFor('mcp', Math.min(+a.limit || 20, 100));
      return { notifications: f.items.map(({ id, level, title, body, created_at }) => ({ id, level, title, body, at: iso(created_at) })) };
    },
  },
  {
    name: 'get_weekly_summary',
    description: 'The last 7 days in numbers (problems, downtime, worst monitors, uptime, auto-restarts) plus the latest written weekly summary.',
    inputSchema: { type: 'object', properties: {} },
    run: () => { const d = lastDigest(); return { live: weekStats(), last_summary: d ? { at: iso(d.at), text: d.text, written_by_ai: d.ai } : null }; },
  },
  /* ---------- safe actions (scope "act") ---------- */
  {
    name: 'check_now', act: true,
    description: 'Run one monitor\'s check right now and return the fresh result (e.g. after a fix, to confirm it works). A passing check closes its open problem.',
    inputSchema: ACT_ID,
    run: async (a, ctx) => {
      const m = needMonitor(a);
      const r = await runMonitor(m);
      audit(ctx, `checked “${m.name}”`, r.skip ? `skipped: ${r.skip}` : r.ok ? 'working' : `down: ${String(r.detail || '').slice(0, 120)}`);
      return { monitor: m.name, result: r.skip ? 'skipped' : r.ok ? 'working' : 'down', detail: r.skip || r.detail, latency_ms: r.ms ?? null };
    },
  },
  {
    name: 'check_all', act: true,
    description: 'Run every enabled monitor\'s check now and report which are working and which are down.',
    inputSchema: { type: 'object', properties: {} },
    run: async (a, ctx) => {
      const rows = await Promise.all(monitors(true).map((m) => runMonitor(m).catch((e) => ({ id: m.id, name: m.name, ok: false, detail: e.message }))));
      const down = rows.filter((r) => r.ok === false);
      audit(ctx, 'checked everything', `${rows.length} checked, ${down.length} down`);
      return { checked: rows.length, working: rows.filter((r) => r.ok).length, down: down.map((r) => ({ name: r.name, detail: r.detail })), skipped: rows.filter((r) => r.skip).map((r) => r.name) };
    },
  },
  {
    name: 'pause_monitor', act: true,
    description: 'Pause a monitor so it sends no alerts (e.g. during a deploy or planned maintenance). Give minutes to resume it automatically.',
    inputSchema: { ...ACT_ID, properties: { ...ACT_ID.properties, minutes: { type: 'integer', minimum: 1, maximum: 1440, description: 'resume automatically after this many minutes' } } },
    run: (a, ctx) => {
      const m = needMonitor(a);
      run('UPDATE monitors SET enabled=0 WHERE id=?', m.id);
      const mins = Math.min(Math.max(+a.minutes || 0, 0), 1440);
      setSetting(`resume_at:${m.id}`, mins ? now() + mins * 6e4 : '');
      audit(ctx, `paused “${m.name}”`, mins ? `resumes in ${mins} min` : 'until resumed');
      return { monitor: m.name, paused: true, resumes_at: mins ? iso(now() + mins * 6e4) : null };
    },
  },
  {
    name: 'resume_monitor', act: true,
    description: 'Turn a paused monitor back on and check it straight away.',
    inputSchema: ACT_ID,
    run: async (a, ctx) => {
      const m = needMonitor(a);
      run('UPDATE monitors SET enabled=1 WHERE id=?', m.id);
      setSetting(`resume_at:${m.id}`, '');
      const r = await runMonitor(monitor(m.id)).catch((e) => ({ ok: false, detail: e.message }));
      audit(ctx, `resumed “${m.name}”`, r.skip ? '' : r.ok ? 'working' : 'still down');
      return { monitor: m.name, enabled: true, result: r.skip ? 'skipped' : r.ok ? 'working' : 'down', detail: r.skip || r.detail };
    },
  },
  {
    name: 'mark_fixed', act: true,
    description: 'Close an open problem by id (when it was fixed or was a false alarm). If its monitor is still failing you get a warning: it will not alert again until it recovers first.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'problem id from list_problems' }, note: { type: 'string', description: 'what was done, shown to people' } }, required: ['id'] },
    run: (a, ctx) => {
      const i = incident(a.id);
      if (!i) throw new Error(`no problem #${a.id}`);
      if (i.state === 'resolved') return { id: i.id, already_fixed: true };
      run('UPDATE incidents SET state=?, resolved_at=? WHERE id=?', 'resolved', now(), i.id);
      const m = i.monitor_id ? monitor(i.monitor_id) : null;
      const still = m && m.enabled && m.last_ok === 0;
      audit(ctx, `marked #${i.id} fixed`, String(a.note || i.title).slice(0, 200), '#/incidents');
      return { id: i.id, fixed: true, warning: still ? `“${m.name}” is still failing its check — run check_now; it will not alert again until it recovers.` : null };
    },
  },
];

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

const allowed = (t, ctx) => !t.act || ctx.token?.scope === 'act';

async function one(msg, ctx) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(msg?.id, -32600, 'invalid request');
  const isNote = msg.id === undefined || msg.id === null;
  const p = msg.params || {};
  switch (msg.method) {
    case 'initialize':
      return ok(msg.id, {
        protocolVersion: PROTOCOLS.includes(p.protocolVersion) ? p.protocolVersion : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'workflow-monitor', version: '1.0.0' },
        instructions: ctx.token?.scope === 'act'
          ? 'Workflow Monitor hub. Call get_status first, then list_problems / get_problem / get_logs to investigate. Safe actions: check_now, check_all, pause_monitor (with minutes for maintenance), resume_monitor, mark_fixed. Confirm with the user before pausing or marking fixed. Nothing here restarts, edits or deletes.'
          : 'Read-only view of a Workflow Monitor hub. Call get_status first, then list_problems / get_problem / get_logs to investigate. Nothing here changes the servers.',
      });
    case 'ping':
      return ok(msg.id, {});
    case 'tools/list':
      return ok(msg.id, { tools: TOOLS.filter((t) => allowed(t, ctx)).map(({ name, description, inputSchema, act }) => ({
        name, description, inputSchema, annotations: act ? { readOnlyHint: false, destructiveHint: false, idempotentHint: false } : { readOnlyHint: true },
      })) });
    case 'tools/call': {
      const t = TOOLS.find((x) => x.name === p.name);
      if (!t) return fail(msg.id, -32602, `unknown tool ${p.name}`);
      if (!allowed(t, ctx)) return ok(msg.id, { content: [{ type: 'text', text: `${t.name} needs a token with actions allowed (Settings → Claude / MCP → "Read + safe actions").` }], isError: true });
      try {
        const out = await t.run(p.arguments || {}, ctx);
        return ok(msg.id, { content: [{ type: 'text', text: JSON.stringify(out, null, 1) }], structuredContent: out });
      } catch (e) {
        return ok(msg.id, { content: [{ type: 'text', text: e.message }], isError: true });
      }
    }
    default:
      if (isNote) return null; // notifications/initialized and friends need no answer
      return fail(msg.id, -32601, `method not found: ${msg.method}`);
  }
}

/** Express handler for POST /mcp. Single messages or batches; notifications-only posts get 202. */
export async function mcpHandler(req, res, token = null) {
  const body = req.body;
  const list = Array.isArray(body) ? body : [body];
  const ctx = { token };
  const out = (await Promise.all(list.map((m) => one(m, ctx)))).filter(Boolean);
  if (!out.length) return res.status(202).end();
  res.json(Array.isArray(body) ? out : out[0]);
}
