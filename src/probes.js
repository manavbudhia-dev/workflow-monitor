/**
 * Local probes: checks, log reads and restarts that only make sense on the machine they run on.
 * Pure — no config, no database — so the hub (for its own box) and agent/agent.js (for remote
 * boxes) run the exact same code. Every program is started without a shell (see shell.js).
 */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { cap, sys } from './shell.js';

const isLinux = process.platform === 'linux';
const now = () => Date.now();
const truthy = (v, d = true) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));
export const LOG_LINES = 50;

async function out(bin, args, ms) {
  try { return { code: 0, out: await cap(bin, args, ms) }; } catch (e) {
    if (e.code === 'ENOENT') throw new Error(`${bin} unavailable (ENOENT)`);
    return { code: typeof e.code === 'number' ? e.code : 1, out: `${e.stdout || ''}${e.stderr || ''}`.trim() || e.message };
  }
}

export async function probeSystemd(c) {
  if (!c.unit) return { ok: false, detail: 'no unit configured' };
  if (!isLinux) return { skip: `systemd checks need Linux (running on ${process.platform})` };
  const t0 = now();
  const r = await out('systemctl', ['show', c.unit, '--no-pager', '-p', 'ActiveState', '-p', 'SubState', '-p', 'MainPID', '-p', 'ExecMainStartTimestamp'], 8000);
  const p = Object.fromEntries(r.out.split('\n').filter(Boolean).map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
  const ok = p.ActiveState === 'active' && (!c.expect_sub || p.SubState === c.expect_sub);
  return { ok, detail: `${c.unit}: ${p.ActiveState}/${p.SubState} pid=${p.MainPID || '-'} since ${p.ExecMainStartTimestamp || '-'}`, ms: now() - t0 };
}

let pm2ok;
const hasPm2 = async () => (pm2ok ??= await out('pm2', ['-v'], 5000).then((r) => r.code === 0, () => false));

export async function probePm2(c) {
  if (!(await hasPm2())) return { skip: 'pm2 binary not found on this host' };
  if (!c.name) return { ok: false, detail: 'no pm2 app name configured' };
  const t0 = now();
  const r = await out('pm2', ['jlist'], 12000);
  let list;
  try { list = JSON.parse(r.out || '[]'); } catch { return { ok: false, detail: `cannot parse pm2 jlist (${r.code})` }; }
  const app = list.find((a) => a.name === c.name);
  if (!app) return { ok: false, detail: `pm2 app "${c.name}" not found` };
  const e = app.pm2_env || {};
  const ok = e.status === 'online' && (+c.max_restarts ? (e.restart_time || 0) <= +c.max_restarts : true);
  const up = e.pm_uptime ? Math.floor((now() - e.pm_uptime) / 60000) : null;
  return { ok, detail: `${c.name}: ${e.status}, restarts=${e.restart_time ?? '?'}, mem=${Math.round((app.monits?.memory?.heap ?? e.memory ?? 0) / 1048576)}MB${up !== null ? `, up ${up}m` : ''}`, ms: now() - t0, extra: { rate: null, pid: e.pid } };
}

/** A Docker container: running, and healthy when the image defines a HEALTHCHECK. */
export async function probeDocker(c) {
  if (!c.container) return { ok: false, detail: 'no container configured' };
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(c.container)) return { ok: false, detail: 'invalid container name' };
  const t0 = now();
  let r;
  try { r = await out('docker', ['inspect', '-f', '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}|{{.RestartCount}}|{{.State.StartedAt}}', c.container], 10000); }
  catch { return { skip: 'docker binary not found on this host' }; }
  if (r.code !== 0) {
    if (/permission denied/i.test(r.out)) return { ok: false, detail: 'no permission to talk to Docker — add the service user to the docker group' };
    return { ok: false, detail: /no such object/i.test(r.out) ? `container "${c.container}" not found` : r.out.slice(0, 200), ms: now() - t0 };
  }
  const [status, health, restarts, started] = r.out.trim().split('|');
  const ok = status === 'running' && (!health || health === 'healthy' || health === 'starting');
  const up = started && !started.startsWith('0001') ? Math.floor((now() - new Date(started).getTime()) / 60000) : null;
  return { ok, detail: `${c.container}: ${status}${health ? ` (${health})` : ''}, restarts=${restarts}${up !== null && status === 'running' ? `, up ${up}m` : ''}`, ms: now() - t0 };
}

export async function probePort(c) {
  const host = c.host || '127.0.0.1', port = Number(c.port);
  if (!port) return { ok: false, detail: 'no port configured' };
  const ms = +c.timeout_ms || 5000;
  const t0 = now();
  await new Promise((resolve, reject) => {
    const s = net.connect({ host, port });
    s.setTimeout(ms);
    s.on('connect', () => { s.destroy(); resolve(); });
    s.on('timeout', () => { s.destroy(); reject(new Error(`connect timeout after ${ms}ms`)); });
    s.on('error', (e) => { s.destroy(); reject(new Error(`${e.code || 'error'} ${e.message}`)); });
  });
  return { ok: true, detail: `${host}:${port} accepting connections`, ms: now() - t0 };
}

/** Plain HTTP status/keyword check (no certificate warning: the hub does that for public URLs). */
export async function probeHttp(c) {
  if (!c.url) return { ok: false, detail: 'no url configured' };
  const t0 = now();
  const headers = { 'user-agent': 'workflow-monitor/1.0', ...(c.headers || {}) };
  if (c.bearer) headers.authorization = `Bearer ${c.bearer}`;
  const res = await fetch(c.url, { method: c.method || 'GET', headers, redirect: truthy(c.follow) ? 'follow' : 'manual', signal: AbortSignal.timeout(+c.timeout_ms || 10000) });
  let ok, detail = `${res.status} ${res.statusText || ''}`.trim();
  if (c.expect_status) ok = String(c.expect_status).split(/[,\s]+/).map(Number).includes(res.status);
  else ok = res.status >= 200 && res.status < 400;
  if (ok && c.keyword) {
    const body = await res.text().catch(() => '');
    if (!body.includes(c.keyword)) { ok = false; detail = `keyword "${c.keyword}" missing in body`; }
  }
  return { ok, detail, ms: now() - t0 };
}

/** Tiny glob: only * and ?, everything else is escaped, so a pattern can never break out. */
const globRe = (g) => new RegExp(`^${String(g || '*').split('').map((ch) =>
  (ch === '*' ? '.*' : ch === '?' ? '.' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('')}$`, 'i');

/** The newest two backup files for a backup monitor's path/pattern, or { error }. Grading happens on the hub. */
export function inspectBackup(c) {
  if (!c.path) return { error: 'no backup path configured' };
  let root;
  try { root = fs.statSync(c.path); } catch { return { error: `${c.path} does not exist (wrong path or volume not mounted?)` }; }
  const dir = root.isDirectory() ? c.path : path.dirname(c.path);
  const glob = root.isDirectory() ? (c.pattern || '*') : path.basename(c.path);
  let files;
  try {
    files = fs.readdirSync(dir)
      .map((name) => {
        try { const s = fs.statSync(path.join(dir, name)); return s.isFile() ? { name, size: s.size, mtime: Math.round(s.mtimeMs) } : null; }
        catch { return null; }
      })
      .filter(Boolean)
      .filter((f) => globRe(glob).test(f.name))
      .sort((a, b) => b.mtime - a.mtime);
  } catch (e) { return { error: `cannot read ${dir} (${e.code || e.message})` }; }
  if (!files.length) return { error: `no file matching "${glob}" in ${dir}` };
  return { dir, glob, files: files.slice(0, 2) };
}

export function tailFile(file, lines = LOG_LINES) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, 96 * 1024);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, Math.max(0, size - len));
    return buf.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-lines).join('\n');
  } finally { fs.closeSync(fd); }
}

/**
 * Last log lines for one source: { kind: 'journal'|'pm2'|'docker'|'file'|'cmd', unit|name|container|path|cmd, lines }.
 * Returns null when the spec names no source. 'cmd' runs through sh, so callers decide whether to allow it.
 */
export async function readLogs(spec = {}, { allowCmd = true } = {}) {
  const n = String(Math.min(+spec.lines || LOG_LINES, 500));
  if (spec.kind === 'file' && spec.path) return tailFile(spec.path, +n);
  if (spec.kind === 'journal' && spec.unit) {
    if (!isLinux) throw new Error('journalctl needs Linux');
    return sys('journalctl', ['-n', n, '--no-pager', '-u', spec.unit]);
  }
  if (spec.kind === 'pm2' && spec.name) {
    const f = path.join(os.homedir(), '.pm2', 'logs', `${spec.name}-error.log`);
    if (fs.existsSync(f)) return tailFile(f, +n);
    return cap('pm2', ['logs', spec.name, '--lines', n, '--nostream', '--raw']);
  }
  if (spec.kind === 'docker' && spec.container) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(spec.container)) throw new Error('invalid container name');
    return cap('docker', ['logs', '--tail', n, spec.container]);
  }
  if (spec.kind === 'cmd' && spec.cmd) {
    if (!allowCmd) throw new Error('command log sources are disabled on this agent (AGENT_ALLOW_LOG_CMD)');
    if (!isLinux) throw new Error('command log sources need Linux');
    return cap('sh', ['-c', spec.cmd]);
  }
  return null;
}

/** The log source a monitor's config points at: an explicit one, else its own unit / app / container. */
export function logSpecFor(type, c = {}) {
  if (c.log && typeof c.log === 'object' && c.log.kind) return c.log;
  const kind = String(c.log_kind || '').trim().toLowerCase();
  const target = String(c.log_target || '').trim();
  if (kind && target) {
    if (kind === 'file') return { kind, path: target };
    if (kind === 'journal') return { kind, unit: target };
    if (kind === 'pm2') return { kind, name: target };
    if (kind === 'docker') return { kind, container: target };
  }
  if (type === 'systemd' && c.unit) return { kind: 'journal', unit: c.unit };
  if (type === 'pm2' && c.name) return { kind: 'pm2', name: c.name };
  if (type === 'docker' && c.container) return { kind: 'docker', container: c.container };
  return null;
}

/**
 * Restart whitelist: the exact command must be listed, its first word an allowed binary and its
 * second an allowed verb. Returns the argv to hand to execFile, never a shell string.
 */
export function vetCommand(cmd, { allow = [], bins = [], verbs = [] }) {
  const c = String(cmd || '').trim().replace(/\s+/g, ' ');
  if (!c) return { ok: false, why: 'no restart command set on the monitor' };
  if (/[$`|;&<>]/.test(c)) return { ok: false, why: 'command contains shell characters' };
  if (!allow.includes(c)) return { ok: false, why: 'command is not in RESTART_ALLOW' };
  const toks = c.split(' ');
  if (!bins.includes(toks[0])) return { ok: false, why: `${toks[0]} is not an allowed binary` };
  if (!verbs.includes(toks[1])) return { ok: false, why: `${toks[1]} is not an allowed verb` };
  return { ok: true, cmd: c, bin: toks[0], args: toks.slice(1) };
}

/**
 * pm2 and docker talk to the daemon of the user that runs them (sudo would reach root's PM2, and
 * docker access comes from the docker group); systemctl and service need root via sudo.
 */
export const runRestart = (bin, args, ms = 25000) => (['pm2', 'docker'].includes(bin) ? cap(bin, args, ms) : sys(bin, args, ms));

/** The probe for a check type, or undefined when that type is not a local one. */
export const PROBES = { systemd: probeSystemd, pm2: probePm2, docker: probeDocker, port: probePort, http: probeHttp };
