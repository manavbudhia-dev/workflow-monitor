#!/usr/bin/env node
// Runs on any extra server: pushes metrics to the workflow-monitor hub and runs the hub's jobs for
// this box (systemd / pm2 / docker / localhost checks, backup folders, failure logs, restarts).
//   HUB_URL=https://your-hub:4180 HUB_KEY=<api key from the dashboard> node agent/agent.js
// Restarts only run when the exact command is in THIS box's RESTART_ALLOW as well as the hub's.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import si from 'systeminformation';
import { PROBES, inspectBackup, readLogs, vetCommand, runRestart } from '../src/probes.js';

const env = (k, d) => process.env[k] || d;
for (const f of [path.resolve(process.cwd(), '.env'), path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '.env')]) {
  if (!fs.existsSync(f)) continue;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/i);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
}

const hub = env('HUB_URL', '').replace(/\/+$/, '');
const key = env('HUB_KEY', env('AGENT_API_KEY', ''));
const name = env('SERVER_NAME', os.hostname());
const every = Math.max(10, +env('INTERVAL_SEC', '30')) * 1000;

if (!hub || !key) {
  console.error('agent needs HUB_URL and HUB_KEY (set in .env or environment)');
  process.exit(2);
}

const pct = (v) => Math.round(v * 10) / 10;

async function payload() {
  const [load, mem, mounts, nets, cpu] = await Promise.all([
    si.currentLoad(), si.mem(), si.fsSize(), si.networkStats(), si.cpu(),
  ]);
  const root = mounts.filter((m) => !/proc|sys|dev|run|boot\/efi/i.test(m.mount)).sort((a, b) => b.use - a.use)[0] || { use: 0 };
  return {
    name,
    cpu: pct(load.currentLoad),
    mem: pct((mem.active / mem.total) * 100),
    disk: pct(root.use),
    load: pct(os.loadavg()[0]),
    uptime: Math.round(os.uptime()),
    net_in: pct((nets.reduce((s, n) => s + (n.rx_sec || 0), 0) / 1048576) * 8),
    net_out: pct((nets.reduce((s, n) => s + (n.tx_sec || 0), 0) / 1048576) * 8),
    cores: cpu.cores,
  };
}

async function tick() {
  try {
    const body = await payload();
    const r = await fetch(`${hub}/api/agent/metrics`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-agent-key': key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) console.error(`hub replied ${r.status}: ${(await r.text()).slice(0, 160)}`);
    else console.log(`sent ${name}: cpu ${body.cpu}% ram ${body.mem}% disk ${body.disk}%`);
  } catch (e) { console.error('push failed:', e.message); }
}

/* ---------- jobs from the hub ---------- */

const listEnv = (k, d) => { const v = (process.env[k] || '').split(/[,\s]+/).filter(Boolean); return v.length ? v : d; };
const restartRules = {
  allow: (process.env.RESTART_ALLOW || '').split(';').map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean),
  bins: listEnv('RESTART_ALLOW_BINS', ['systemctl', 'service', 'pm2', 'docker']),
  verbs: listEnv('RESTART_ALLOW_VERBS', ['restart', 'start', 'reload', 'reload-or-restart', 'try-restart']),
};
const jobsOn = !/^(0|false|no|off)$/i.test(env('AGENT_JOBS', 'true'));
const allowLogCmd = /^(1|true|yes|on)$/i.test(env('AGENT_ALLOW_LOG_CMD', 'false'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function handle(job) {
  if (job.kind === 'check') {
    const probe = PROBES[job.type];
    if (!probe) throw new Error(`this agent cannot run "${job.type}" checks — update agent/agent.js`);
    return probe(job.config || {});
  }
  if (job.kind === 'backup') return inspectBackup(job.config || {});
  if (job.kind === 'logs') return readLogs(job.spec || {}, { allowCmd: allowLogCmd });
  if (job.kind === 'restart') {
    const v = vetCommand(job.cmd, restartRules);
    if (!v.ok) throw new Error(`refused by the agent on ${name}: ${v.why} (set RESTART_ALLOW in this box's .env)`);
    return { output: await runRestart(v.bin, v.args, Math.max(5000, (+job.timeout_ms || 35000) - 10000)) };
  }
  throw new Error(`unknown job kind "${job.kind}"`);
}

async function answer(job) {
  let body;
  try { body = { result: await handle(job) }; } catch (e) { body = { error: `${e.name === 'Error' ? '' : `${e.name}: `}${e.message}` }; }
  try {
    await fetch(`${hub}/api/agent/jobs/${encodeURIComponent(job.id)}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-agent-key': key },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
    });
  } catch (e) { console.error(`job ${job.kind} answer failed:`, e.message); }
}

async function jobLoop() {
  for (;;) {
    try {
      const r = await fetch(`${hub}/api/agent/jobs?wait=25`, { headers: { 'x-agent-key': key }, signal: AbortSignal.timeout(40000) });
      if (r.status === 404) { console.error('hub has no job endpoint (older hub) — jobs off, metrics still pushed'); return; }
      if (!r.ok) { console.error(`jobs: hub replied ${r.status}`); await sleep(5000); continue; }
      const { jobs = [] } = await r.json();
      for (const job of jobs) answer(job); // side by side; each answers on its own
    } catch (e) { console.error('jobs poll failed:', e.message); await sleep(5000); }
  }
}

console.log(`workflow-monitor agent -> ${hub} every ${every / 1000}s as "${name}"${jobsOn ? ', taking jobs' : ''}`);
tick();
setInterval(tick, every);
if (jobsOn) jobLoop();
