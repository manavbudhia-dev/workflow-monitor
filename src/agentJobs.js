/**
 * Jobs for remote agents. The hub often cannot reach an agent's box (NAT, firewall), so agents
 * long-poll GET /api/agent/jobs and answer with POST /api/agent/jobs/:id. The hub keeps all the
 * logic (alerts, restart budget, AI); an agent only runs probes, log reads and whitelisted restarts
 * on its own machine. Everything lives in memory: a job that outlives a hub restart just times out.
 */
import crypto from 'node:crypto';
import { localServerId } from './db.js';

const POLL_FRESH_MS = 75e3; // an agent that long-polls every ≤25 s has always polled within this window
const queues = new Map(); // serverId → { jobs: [], waiters: Set<fn>, polledAt }
const pending = new Map(); // jobId → { resolve, reject, timer, serverId }

const queue = (sid) => {
  let q = queues.get(sid);
  if (!q) queues.set(sid, (q = { jobs: [], waiters: new Set(), polledAt: 0 }));
  return q;
};

export class AgentOffline extends Error {}

/** A monitor runs through an agent when it belongs to a server other than the hub's own. */
export const isRemote = (m) => !!m?.server_id && Number(m.server_id) !== localServerId;

/** True when this server's agent has asked for jobs recently (older agents only push metrics). */
export const agentConnected = (sid) => now() - (queues.get(Number(sid))?.polledAt || 0) < POLL_FRESH_MS;
const now = () => Date.now();

/** Send a job to a server's agent and wait for its answer. */
export function agentCall(serverId, job, ms = 30000) {
  const sid = Number(serverId);
  if (!agentConnected(sid)) {
    return Promise.reject(new AgentOffline('the agent on that server is not connected (update and restart agent/agent.js)'));
  }
  const id = crypto.randomBytes(9).toString('base64url');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      const q = queue(sid);
      q.jobs = q.jobs.filter((j) => j.id !== id);
      reject(new Error(`the agent did not answer in ${Math.round(ms / 1000)}s`));
    }, ms);
    timer.unref?.();
    pending.set(id, { resolve, reject, timer, serverId: sid });
    const q = queue(sid);
    q.jobs.push({ id, ...job, timeout_ms: ms });
    for (const wake of q.waiters) wake();
  });
}

/** Long-poll: hand over queued jobs at once, or wait up to waitMs for one. */
export function takeJobs(serverId, waitMs = 25000) {
  const q = queue(Number(serverId));
  q.polledAt = now();
  const drain = () => { const out = q.jobs; q.jobs = []; return out; };
  if (q.jobs.length || waitMs <= 0) return Promise.resolve(drain());
  return new Promise((resolve) => {
    const done = () => { clearTimeout(t); q.waiters.delete(done); q.polledAt = now(); resolve(drain()); };
    const t = setTimeout(done, waitMs);
    q.waiters.add(done);
  });
}

/** Jobs taken by a poll whose connection dropped go back to the front of the queue (unless they already timed out). */
export function requeueJobs(serverId, jobs) {
  const q = queue(Number(serverId));
  q.jobs = [...jobs.filter((j) => pending.has(j.id)), ...q.jobs];
}

/** An agent's answer to one job. Answers from the wrong server or for unknown jobs are ignored. */
export function finishJob(serverId, id, body = {}) {
  const p = pending.get(id);
  if (!p || p.serverId !== Number(serverId)) return false;
  pending.delete(id);
  clearTimeout(p.timer);
  if (body.error) p.reject(new Error(String(body.error).slice(0, 500)));
  else p.resolve(body.result ?? null);
  return true;
}

export const agentStats = () => Object.fromEntries([...queues].map(([sid, q]) => [sid, { connected: agentConnected(sid), queued: q.jobs.length }]));
