import { cfg } from '../config.js';
import { q, monitors, monitorConfig } from '../db.js';
import { readLogs, logSpecFor, LOG_LINES } from '../probes.js';
import { isRemote, agentCall } from '../agentJobs.js';
import { n8nAuth, n8nGet } from '../n8n.js';
import { n8nConnectionKeys } from '../n8nConnections.js';

export { tailFile } from '../probes.js';

/** Never let configured secrets leak into log payloads that go off-box. */
export function scrub(text) {
  let out = maskSecrets(text);
  const own = monitors().flatMap((m) => { const c = monitorConfig(m); return [c.api_key, c.bearer]; });
  for (const s of [cfg.n8nKey, cfg.apiKey, cfg.telegramToken, cfg.password, cfg.sessionSecret, cfg.resendKey, cfg.googleClientSecret, ...n8nConnectionKeys(), ...own]) {
    if (s && s.length > 4) out = out.split(s).join('***');
  }
  return out;
}

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

/**
 * Shape-based secret masking for anything shown in the browser or sent to the AI:
 * key=value pairs whose key smells secret, bearer/basic tokens, credentials in URLs
 * and well-known token prefixes. Values are replaced, never reordered.
 */
export function maskSecrets(text) {
  return String(text || '')
    .replace(ANSI, '')
    .replace(/(["']?[A-Za-z0-9_]*(?:token|key|secret|password|passwd|pwd|passphrase|api[-_]?key|access[-_]?key|private[-_]?key|credential|authorization|auth)[A-Za-z0-9_]*["']?\s*[:=]\s*)(?:"[^"\s]{4,}"|'[^'\s]{4,}'|[^\s"',;}&]{4,})/gi, '$1***')
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***')
    .replace(/([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^:@/\s]+):([^@/\s]+)@/g, '$1$2:***@')
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr|github_pat|sk|sk-proj|xoxb|xoxp|xoxa|AKIA|ASIA|ya29|\+sa)[A-Za-z0-9_-]{10,}/g, '***');
}

function history(m) {
  return q('SELECT ok, detail, created_at FROM checks WHERE monitor_id=? ORDER BY id DESC LIMIT 10', m.id)
    .reverse().map((c) => `${new Date(c.created_at).toISOString()} ${c.ok ? 'OK ' : 'ERR'} ${c.detail}`)
    .join('\n') || '(no previous checks)';
}

/** Best-effort "last 50 log lines" for a failing monitor, for the AI root-cause step. */
export async function getLastLogs(m, c = {}) {
  const spec = logSpecFor(m.type, c);
  try {
    if (spec) {
      // The logs live on the monitor's server: read them there through its agent.
      const text = isRemote(m)
        ? await agentCall(m.server_id, { kind: 'logs', spec: { ...spec, lines: spec.lines || LOG_LINES } }, 20000)
        : await readLogs(spec);
      if (text !== null && text !== undefined) return scrub(String(text));
    }
    if (m.type === 'n8n') {
      const { base, key } = n8nAuth(c);
      let ids = [];
      try { ids = JSON.parse(q('SELECT detail FROM checks WHERE monitor_id=? ORDER BY id DESC LIMIT 1', m.id)[0]?.detail || '{}').ids || []; } catch { ids = []; }
      ids = ids.slice(0, 2);
      if (base && key && ids.length) {
        const parts = [];
        for (const id of ids) {
          const j = await n8nGet(base, key, `/executions/${encodeURIComponent(id)}?includeData=true`, 12000).catch(() => null);
          if (j?.data ?? j) parts.push(JSON.stringify((j?.data ?? j)?.data ?? j, null, 1).slice(0, 4000));
        }
        if (parts.length) return scrub(`${history(m)}\n\nFailed execution payloads:\n${parts.join('\n---\n')}`);
      }
    }
  } catch (e) { return scrub(`[log capture failed: ${e.message}]\n\n${history(m)}`); }
  return scrub(history(m));
}
