/**
 * The built-in AI. One completion function for both providers, a daily call budget, and two kinds
 * of answer for a problem: a technical root cause for whoever fixes it, and one or two plain
 * sentences for a non-technical person (shown on Home, in the bell and the problem view).
 * AI runs only when a problem opens, when someone presses the button, and once a week.
 */
import { cfg } from '../config.js';
import { aiTarget } from '../alertSettings.js';
import { db, run, incident, get, setting, setSetting } from '../db.js';

for (const col of ['ai_simple']) {
  if (!db.prepare('PRAGMA table_info(incidents)').all().some((c) => c.name === col)) db.exec(`ALTER TABLE incidents ADD COLUMN ${col} TEXT`);
}

export const aiReady = () => cfg.aiProvider !== 'none' && !!cfg.apiKey;

const day = () => new Date().toISOString().slice(0, 10);
export const aiCallsToday = () => Number(setting(`ai_calls:${day()}`, 0)) || 0;
/** Reserve one call from today's budget; false when it is spent. */
function spend() {
  if (cfg.aiDailyLimit && aiCallsToday() >= cfg.aiDailyLimit) return false;
  setSetting(`ai_calls:${day()}`, aiCallsToday() + 1);
  return true;
}

/** One chat completion. Returns the text, or throws with a readable reason. */
export async function complete({ system, user, maxTokens = 500 }) {
  if (!aiReady()) throw new Error('AI is off — set it up under Integrations');
  if (!spend()) throw new Error(`AI daily limit reached (${cfg.aiDailyLimit} calls) — it resets at midnight UTC`);
  if (cfg.aiProvider.startsWith('anthropic')) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: cfg.aiModel, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }),
      signal: AbortSignal.timeout(60000),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || `HTTP ${r.status}`);
    return (j.content || []).map((p) => p.text || '').join('').trim();
  }
  const body = { model: cfg.aiModel, temperature: 0.2, max_tokens: maxTokens, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
  for (;;) {
    const r = await fetch(`${aiTarget(cfg.aiProvider, cfg.aiBaseUrl)}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    const j = await r.json().catch(() => null);
    if (r.ok && j) return (j.choices?.[0]?.message?.content || '').trim();
    const why = j?.error?.message || (typeof j?.error === 'string' ? j.error : '') || (r.ok ? 'the address did not answer like an AI API — check the base URL' : `HTTP ${r.status}`);
    // Reasoning models refuse these two; drop what was refused and ask once more.
    if (r.status === 400 && 'temperature' in body && /temperature/i.test(why)) { delete body.temperature; continue; }
    if (r.status === 400 && 'max_tokens' in body && /max_tokens/i.test(why)) { delete body.max_tokens; body.max_completion_tokens = maxTokens * 4; continue; }
    throw new Error(why);
  }
}

/** Model names the provider offers for this key, for the picker in the dashboard. */
export async function listModels(provider, base, key) {
  const headers = provider === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { authorization: `Bearer ${key}` };
  let r;
  try { r = await fetch(`${aiTarget(provider, base)}/models${provider === 'anthropic' ? '?limit=100' : ''}`, { headers, signal: AbortSignal.timeout(15000) }); }
  catch { throw new Error("Can't reach that address — check the base URL"); }
  const j = await r.json().catch(() => null);
  if (r.status === 401 || r.status === 403) throw new Error('The provider rejected this API key');
  if (!r.ok || !Array.isArray(j?.data)) throw new Error('No model list at that address. Type the model name yourself, and check the base URL (it usually ends in /v1)');
  return j.data.map((m) => String(m.id || '')).filter(Boolean).sort().slice(0, 1000);
}

const SYS = 'You are a Linux / n8n / Node.js SRE assistant. From the incident and log excerpt, answer in at most 5 short bullet lines: probable root cause, the log evidence for it, the exact command(s) to fix it, and what to verify next. Be concrete. No preamble, no disclaimers.';
const incidentText = ({ title, detail, logs }) =>
  `Incident: ${title}\nDetector said: ${detail}\nLast log lines:\n---\n${String(logs || '(no logs captured)').slice(-6000)}\n---`;

/** Technical root cause only (log viewer, self test). Null when AI is off; "[AI error] …" on failure. */
export async function explain(ctx) {
  if (!aiReady()) return null;
  try { return await complete({ system: SYS, user: incidentText(ctx) }); } catch (e) { return `[AI error] ${e.message}`; }
}

const BOTH = () => `You help a small business keep its websites, automations and servers running.
From the incident and log excerpt reply with JSON only, no code fence:
{"simple": "...", "technical": "..."}
- simple: 1-2 short sentences in ${cfg.aiLanguage} for a NON-technical person: what is broken, in everyday words, and whether they should wait, retry, or call the developer. No jargon, no commands, no error codes.
- technical: at most 5 short bullet lines in English for the developer: probable root cause, the log evidence, the exact command(s) to fix it, what to verify next.`;

/** Pull {"simple","technical"} out of a model reply, tolerating a code fence or chatter around it. */
export function parseBoth(text) {
  const raw = String(text || '');
  const a = raw.indexOf('{'), b = raw.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try {
      const j = JSON.parse(raw.slice(a, b + 1));
      if (j.simple || j.technical) return { simple: String(j.simple || '').trim() || null, technical: String(j.technical || '').trim() || null };
    } catch { /* fall through */ }
  }
  return { simple: null, technical: raw.trim() || null };
}

/** One call, both answers. { simple, technical } or { error }. */
export async function explainBoth(ctx) {
  if (!aiReady()) return { error: 'AI is off — set it up under Integrations' };
  try { return parseBoth(await complete({ system: BOTH(), user: incidentText(ctx), maxTokens: 650 })); } catch (e) { return { error: e.message }; }
}

/** Store both answers on the incident and put the plain one into the bell's "Down: …" entry. */
async function save(id, out) {
  if (out.error) { run('UPDATE incidents SET ai=? WHERE id=?', `[AI error] ${out.error}`, id); return out; }
  run('UPDATE incidents SET ai=?, ai_simple=? WHERE id=?', out.technical, out.simple, id);
  const inc = incident(id);
  const m = inc?.monitor_id ? get('SELECT name FROM monitors WHERE id=?', inc.monitor_id) : null;
  if (out.simple && m) {
    run(`UPDATE notifications SET body=? WHERE id=(SELECT id FROM notifications WHERE title=? AND created_at>=? ORDER BY id DESC LIMIT 1)`,
      out.simple.slice(0, 400), `Down: ${m.name}`, inc.started_at - 60e3);
  }
  return out;
}

export async function explainAndSave(id, ctx) {
  if (!aiReady()) return null;
  return save(id, await explainBoth(ctx));
}

/** Re-run the model for a stored incident, using whatever logs it already has. */
export async function explainIncident(id) {
  const inc = incident(id);
  if (!inc) return { error: 'incident not found', status: 404 };
  if (!aiReady()) return { error: 'AI is off — set it up under Integrations', status: 400 };
  const m = get('SELECT * FROM monitors WHERE id=?', inc.monitor_id);
  const out = await save(id, await explainBoth({ title: inc.title + (m ? ` (${m.type})` : ''), detail: inc.detail, logs: inc.logs }));
  if (out.error) return { error: out.error, status: 502 };
  return { ok: true, ai: out.technical, ai_simple: out.simple };
}
