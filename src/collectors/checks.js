import tls from 'node:tls';
import { cfg } from '../config.js';
import { monitorConfig, now, monitors, monitor, setting, addCheck, updateMonitorAfterCheck } from '../db.js';
import { edge } from '../notify.js';
import { send } from '../alerts/telegram.js';
import { getLastLogs } from '../ai/logs.js';
import { explainAndSave } from '../ai/explain.js';
import { maybeRestart } from './restart.js';
import { checkBackup } from './backup.js';
import { n8nAuth, n8nGet, n8nWorkflowId } from '../n8n.js';
import { PROBES } from '../probes.js';
import { note } from '../feed.js';
import { isRemote, agentCall, AgentOffline } from '../agentJobs.js';

const truthy = (v, d = true) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));


async function certDays(host, port = 443) {
  return new Promise((resolve, reject) => {
    const s = tls.connect({ host, port, servername: host, timeout: 8000, rejectUnauthorized: false }, () => {
      const c = s.getPeerCertificate();
      s.destroy();
      if (!c || !c.valid_to) return reject(new Error('no certificate'));
      resolve({ days: Math.floor((new Date(c.valid_to).getTime() - now()) / 864e5), issuer: c.issuer?.O || c.issuer?.CN || '' });
    });
    s.on('error', reject);
    s.on('timeout', () => { s.destroy(); reject(new Error('tls timeout')); });
  });
}

/** Types that inspect the machine itself always run on the monitor's server; http/port only when asked to. */
const MACHINE_TYPES = new Set(['systemd', 'pm2', 'docker']);
export const runsOnAgent = (m, c = monitorConfig(m)) =>
  isRemote(m) && (MACHINE_TYPES.has(m.type) || (['http', 'port'].includes(m.type) && truthy(c.via_agent, false)));

/** Run a probe on the monitor's server through its agent. A disconnected agent is already its own alert. */
async function remoteCheck(m, c) {
  const { api_key: _k, ...config } = c;
  try {
    return await agentCall(m.server_id, { kind: 'check', type: m.type, config }, (+c.timeout_ms || 15000) + 10000);
  } catch (e) {
    if (e instanceof AgentOffline) return { skip: e.message };
    throw e;
  }
}

/** Local probe on the hub's own box, or the same probe on the monitor's server. */
const local = (type, hubFn = PROBES[type]) => (c, m) => (runsOnAgent(m, c) ? remoteCheck(m, c) : hubFn(c, m));

async function checkHttp(c) {
  if (!c.url) return { ok: false, detail: 'no url configured' };
  const ms = +c.timeout_ms || 10000;
  const t0 = now();
  const headers = { 'user-agent': 'workflow-monitor/1.0', ...(c.headers || {}) };
  if (c.bearer) headers.authorization = `Bearer ${c.bearer}`;
  const res = await fetch(c.url, {
    method: c.method || 'GET', headers, redirect: truthy(c.follow) ? 'follow' : 'manual',
    signal: AbortSignal.timeout(ms),
  });
  let ok, detail = `${res.status} ${res.statusText || ''}`.trim();
  if (c.expect_status) ok = String(c.expect_status).split(/[,\s]+/).map(Number).includes(res.status);
  else ok = res.status >= 200 && res.status < 400;
  if (ok && c.keyword) {
    const body = await res.text().catch(() => '');
    if (!body.includes(c.keyword)) { ok = false; detail = `keyword "${c.keyword}" missing in body`; }
  }
  let ssl = null;
  const u = new URL(c.url);
  if (u.protocol === 'https:' && truthy(c.ssl)) {
    ssl = await certDays(u.hostname, +u.port || 443).catch((e) => ({ days: null, err: e.message }));
    if (ssl && ssl.days !== null) {
      detail += ` · cert ${ssl.days < 0 ? 'EXPIRED' : `${ssl.days}d left`}`;
      if (ssl.days < 0) ok = false;
      else if (ssl.days <= cfg.sslWarnDays && ok) {
        note({ kind: 'ssl', level: 'warn', title: `Certificate expiring: ${u.hostname}`, body: `Expires in ${ssl.days} days — renew it before visitors see a warning.`, link: '#/monitors', onceHours: 24 });
        send(`⚠️ *SSL EXPIRING* ${u.hostname}\nCertificate expires in ${ssl.days} days\nIssuer: ${ssl.issuer}`).catch(() => {});
      }
    }
  }
  return { ok, detail, ms: now() - t0 };
}

async function checkN8n(c) {
  const { base, key } = n8nAuth(c);
  const t0 = now();
  const winMin = +c.window_min || 60;
  const limit = Math.min(+c.limit || 100, 100);
  const wf = n8nWorkflowId(c.workflow_id);
  const data = await n8nGet(base, key, `/executions?limit=${limit}` + (wf ? `&workflowId=${encodeURIComponent(wf)}` : ''), +c.timeout_ms || 15000);
  const rows = data.data || data.executions || [];
  const cutoff = now() - winMin * 60000;
  const st = (r) => String(r.status || (r.finished ? 'success' : r.stoppedAt ? 'error' : 'running'));
  const recent = rows.filter((r) => new Date(r.startedAt || r.stoppedAt || 0).getTime() >= cutoff);
  const done = recent.filter((r) => st(r) !== 'running' && st(r) !== 'waiting');
  const bad = done.filter((r) => /error|failed|crashed|killed/.test(st(r)));
  const total = done.length;
  const rate = total ? Math.round(((total - bad.length) / total) * 1000) / 10 : 100;
  const minRate = c.min_rate !== undefined && c.min_rate !== '' ? +c.min_rate : 100;
  const ok = rate >= minRate;
  const last = bad[0] ? ` last failed #${bad[0].id} (${bad[0].mode || '?'})` : '';
  return { ok, detail: `${rate}% success, ${bad.length}/${total} failed in last ${winMin}m (min ${minRate}%).${last}`, ms: now() - t0, extra: { rate, failed: bad.length, total, ids: bad.slice(0, 5).map((r) => r.id), runs: bad.slice(0, 5).map((r) => ({ id: r.id, wf: r.workflowId })) } };
}

async function checkHeartbeat(c, m) {
  const interval = (+c.interval_min || 60) * 60000;
  const grace = (+c.grace_min || 15) * 60000;
  // A job that reported ?fail=1 stays down until it pings successfully again; its last_check is
  // fresh, so without this the next scheduled check would call it "on time" and close the incident.
  const failed = setting(`hb_fail:${m.id}`, '');
  if (failed) return { ok: false, detail: failed };
  if (!m.last_check) {
    // A brand-new heartbeat gets one full interval + grace before it may page anyone.
    const waited = now() - (m.created_at || now());
    if (waited <= interval + grace) return { skip: 'waiting for the first ping' };
    return { ok: false, detail: `no ping received in ${Math.round(waited / 60000)}m since the monitor was created` };
  }
  const since = now() - m.last_check;
  const late = since - interval;
  const ago = Math.round(since / 60000);
  return { ok: late <= grace, detail: `last ping ${ago}m ago, expected every ${Math.round(interval / 60000)}m (grace ${Math.round(grace / 60000)}m)` + (late > 0 ? ` — ${Math.round(late / 60000)}m overdue` : '') };
}

export const types = {
  http: local('http', checkHttp), port: local('port'), systemd: local('systemd'), pm2: local('pm2'), docker: local('docker'),
  n8n: checkN8n, cron_heartbeat: checkHeartbeat, backup: checkBackup,
};
export const monitorTypes = Object.keys(types);

const inflight = new Map();

/**
 * One check per monitor at a time: the scheduler, "check now", /check and monitor creation can
 * all ask for the same monitor at once. A second caller shares the running check instead of
 * starting a parallel one (which double-counted failures and could trip auto-restart on one blip).
 */
export function runMonitor(m) {
  const id = Number(m?.id);
  if (inflight.has(id)) return inflight.get(id);
  const p = runMonitorOnce(id).finally(() => inflight.delete(id));
  inflight.set(id, p);
  return p;
}

async function runMonitorOnce(id) {
  // Always work from the current row: the caller's copy may predate an edit, a disable, a delete
  // or a cron ping that landed while earlier monitors in the same tick were being checked.
  const m = monitor(id);
  if (!m) return { id, skip: 'monitor was deleted' };
  const c = monitorConfig(m);
  const fn = types[m.type];
  if (!fn) return { id: m.id, error: `unknown type ${m.type}` };
  let out;
  const started = now();
  try { out = await fn(c, m); } catch (e) {
    const cause = e?.cause?.code || e?.cause?.message || '';
    out = { ok: false, detail: `${e.name}: ${e.message}${cause ? ` (${cause})` : ''}`.slice(0, 300) };
  }
  if (out.skip) return { id: m.id, name: m.name, skip: out.skip };

  const firstFailure = !out.ok && m.last_ok !== 0;
  addCheck(m.id, out.ok, out.ms ?? now() - started, out.extra ? JSON.stringify(out.extra) : out.detail);
  updateMonitorAfterCheck(m, out.ok, out.ms ?? 0, out.detail, m.type !== 'cron_heartbeat');
  const logs = firstFailure ? await getLastLogs(m, c).catch((e) => `[log capture failed: ${e.message}]`) : '';
  const res = await edge({
    key: `mon:${m.id}`, ok: out.ok, monitorId: m.id, serverId: m.server_id,
    kind: 'monitor', title: m.name, detail: out.detail, logs,
  });
  if (res?.type === 'down' && res.id) explainAndSave(res.id, { title: `${m.name} (${m.type}) is down`, detail: out.detail, logs });
  const restart = await maybeRestart(m, out, () => fn(c, m)).catch((e) => ({ error: e.message }));
  return { id: m.id, name: m.name, ok: out.ok, detail: out.detail, ms: out.ms, restart };
}

export async function runAll() {
  const out = [];
  for (const m of monitors(true)) {
    try { out.push(await runMonitor(m)); } catch (e) { out.push({ id: m.id, name: m.name, error: e.message }); }
  }
  return out;
}
