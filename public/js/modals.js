import { api, store, logSourceFor } from './api.js';
import { icon } from './icons.js';
import { esc, el, ago, dur, copy } from './util.js';
import { toast } from './actions.js';

const host = el(`<div class="modal" hidden><div class="modal-box">
  <div class="modal-head"><h3 data-slot=title></h3><button class="icon-btn" data-slot=x>${icon('x', 16)}</button></div>
  <div class="modal-body" data-slot=body></div>
  <div class="modal-foot"><span class="msg" data-slot=msg></span><span class="spacer"></span><span data-slot=foot></span></div>
</div></div>`);

export function mountModal(root = document.body) { root.append(host); }

export function closeModal() { host.hidden = true; host.querySelector('[data-slot=body]').innerHTML = ''; }

export function openModal({ title, body, foot = '', onMount }) {
  host.querySelector('[data-slot=title]').textContent = title;
  host.querySelector('[data-slot=msg]').textContent = '';
  host.querySelector('[data-slot=msg]').className = 'msg';
  const b = host.querySelector('[data-slot=body]');
  b.innerHTML = '';
  b.append(body);
  host.querySelector('[data-slot=foot]').innerHTML = foot;
  host.hidden = false;
  onMount?.(host);
  return host;
}
host.querySelector('[data-slot=x]').onclick = closeModal;
host.onclick = (e) => { if (e.target === host) closeModal(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !host.hidden) closeModal(); });

const say = (text, ok = false) => {
  const m = host.querySelector('[data-slot=msg]');
  m.textContent = text;
  m.className = `msg ${ok ? 'ok' : ''}`;
};

/* ---------- monitor form (schema driven, same endpoints as before) ---------- */

/** Plain-language names for monitor types: what a non-technical person is actually asking. */
export const TYPE_INFO = {
  http: ['globe', 'Website or API', 'Is my site or link answering?'],
  n8n: ['branch', 'n8n workflow', 'Are my automations failing?'],
  cron_heartbeat: ['clock', 'Scheduled job', 'Did my cron job run on time?'],
  docker: ['box', 'Docker app', 'Is my container running?'],
  backup: ['database', 'Backup', 'Is the newest backup fresh?'],
  port: ['wifi', 'Port or database', 'Is this port open? (Postgres, Redis…)'],
  systemd: ['server', 'Linux service', 'Is a systemd service running?'],
  pm2: ['play', 'PM2 app', 'Is my Node app online in PM2?'],
};
const info = (t) => TYPE_INFO[t] || ['dot', t, ''];
/** The fields shown up front for each type; everything else waits under "More options". */
const BASIC = {
  http: ['url', 'keyword'], port: ['host', 'port'], systemd: ['unit'], pm2: ['name'], docker: ['container'],
  cron_heartbeat: ['interval_min', 'grace_min'], backup: ['path', 'pattern', 'max_age_hours'],
};
const MACHINE = ['systemd', 'pm2', 'docker', 'backup'];
/** Friendlier labels and examples for the up-front fields. */
const PLAIN = {
  url: ['Web address', 'https://yoursite.com'], keyword: ['Page must contain (optional)', 'e.g. Welcome'],
  host: ['Host', '127.0.0.1'], port: ['Port number', '5432'], unit: ['Service name', 'n8n.service'],
  name: ['App name in PM2', 'api'], container: ['Container name', 'n8n'],
  interval_min: ['The job runs every (minutes)', '1440 = once a day'], grace_min: ['Allow it to be late by (minutes)', '30'],
  path: ['Backup folder', '/var/backups/app'], pattern: ['File name pattern (optional)', 'backup-*.tar.gz'], max_age_hours: ['Alert if older than (hours)', '26'],
};

/** Step 1 for a new monitor: pick what to watch from big plain-language cards. */
async function pickType() {
  const schema = store.schema || (await api('/schema'));
  store.schema = schema;
  const order = ['http', 'n8n', 'cron_heartbeat', 'docker', 'backup', 'port', 'systemd', 'pm2'].filter((t) => schema.types.includes(t));
  const body = el(`<div class="help-grid"><p class="muted" style="font-size:13px">What do you want to keep an eye on?</p>
    <div class="picker">${order.map((t) => { const [ic, title, desc] = info(t); return `<button type="button" class="pick" data-t="${t}"><span class="ic-wrap">${icon(ic, 19)}</span><b>${esc(title)}</b><small>${esc(desc)}</small></button>`; }).join('')}</div></div>`);
  openModal({ title: 'Watch something new', body, foot: '<button class="btn ghost" data-slot=cancel>Cancel</button>', onMount: (h) => { h.querySelector('[data-slot=cancel]').onclick = closeModal; } });
  body.querySelectorAll('.pick').forEach((b) => { b.onclick = () => showMonitorForm(null, b.dataset.t); });
}

export async function showMonitorForm(existing, presetType) {
  if (!existing && !presetType) return pickType();
  const schema = store.schema || (await api('/schema'));
  store.schema = schema;
  const servers = store.summary.servers;
  const m = existing ? { ...existing } : null;
  const cfg = m?.config || {};
  const saved = m?.secrets_set || [];
  const t0 = m?.type || presetType || 'http';
  const serverSel = `<label class="fl">Server<select id="f-server">${servers.map((s) => `<option value="${s.id}" ${s.id === (m?.server_id || store.serverId) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>`;
  const body = el(`<form id="monForm" style="display:grid;gap:12px">
    <div class="chosen" data-f="chosen"></div>
    <div class="form-grid">
      <label class="fl">Name<input id="f-name" type="text" placeholder="e.g. My website" value="${esc(m?.name || '')}"></label>
      <span data-f="server-basic" style="display:contents"></span>
    </div>
    <div class="form-grid" id="f-fields"></div>
    <details class="more" id="f-more"><summary>${icon('settings', 14)} More options ${icon('chevron', 14, 'chev')}</summary>
      <div class="form-grid">
        <label class="fl">Type<select id="f-type">${schema.types.map((t) => `<option value="${t}" ${t === t0 ? 'selected' : ''}>${esc(info(t)[1])}</option>`).join('')}</select></label>
        <label class="fl">Check every (sec)<input id="f-interval" type="number" min="10" step="10" placeholder="" value="${esc(cfg.interval_sec ?? '')}"></label>
        <label class="fl">Client<select id="f-client"><option value="">— mine (no client) —</option>${(store.summary.clients || []).map((c) => `<option value="${c.id}" ${c.id === m?.client_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <span data-f="server-adv" style="display:contents"></span>
      </div>
      <div class="form-grid" id="f-adv" style="margin-top:12px"></div>
      <label class="chk" style="margin-top:10px"><input type="checkbox" id="f-enabled" ${!m || m.enabled ? 'checked' : ''}> Watching is on (untick to pause)</label>
    </details>
    <div id="f-extra"></div>
  </form>`);

  const draw = () => {
    const t = body.querySelector('#f-type').value;
    const [ic, title, desc] = info(t);
    const chosen = body.querySelector('[data-f=chosen]');
    chosen.innerHTML = `<span class="ic-wrap">${icon(ic, 20)}</span><div><b>${esc(title)}</b><small>${esc(desc)}</small></div>${m ? '' : `<button type="button" class="btn ghost sm" data-f="change">Change</button>`}`;
    const change = chosen.querySelector('[data-f=change]');
    if (change) change.onclick = () => pickType();
    // The server matters up front only when the check runs on that machine and there is more than one.
    const srvWrap = body.querySelector('#f-server')?.closest('label');
    const target = body.querySelector(MACHINE.includes(t) && servers.length > 1 ? '[data-f=server-basic]' : '[data-f=server-adv]');
    if (srvWrap) target.append(srvWrap); else target.insertAdjacentHTML('beforeend', serverSel);

    const fields = schema.schema[t].filter((x) => x.k !== 'interval_sec');
    const basicSet = new Set([...(BASIC[t] || []), ...(schema.required?.[t] || [])]);
    body.querySelector('#f-interval').placeholder = schema.schema[t].find((x) => x.k === 'interval_sec')?.ph || '';
    const field = (x) => {
      const v = cfg[x.k];
      const req = (schema.required?.[t] || []).includes(x.k);
      const plain = basicSet.has(x.k) ? PLAIN[x.k] : null;
      const label = `<span>${esc(plain ? plain[0] : x.label.replace(/\s*\*$/, ''))}${req ? ' <b class="t-red">*</b>' : ''}</span>`;
      const ph = plain ? plain[1] : x.ph ?? '';
      if (x.kind === 'checkbox') return `<label class="chk" style="align-self:end"><input data-k="${x.k}" type="checkbox" ${v ? 'checked' : ''}> ${esc(x.label)}</label>`;
      if (x.kind === 'select') {
        const opts = x.opts || [];
        const cur = String(v ?? '');
        const off = cur && !opts.includes(cur) ? `<option value="${esc(cur)}" selected>${esc(cur)} — not in whitelist</option>` : '';
        return `<label class="fl">${esc(x.label)}<select data-k="${x.k}"><option value="">${opts.length ? '— none —' : '— RESTART_ALLOW is empty —'}</option>${off}${opts.map((o) => `<option value="${esc(o)}" ${o === cur ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
      }
      if (x.secret) return secretField(x.k, x.label, saved.includes(x.k), x.ph);
      return `<label class="fl">${label}<input data-k="${x.k}" type="text" value="${esc(v ?? '')}" placeholder="${esc(ph)}"></label>`;
    };
    const extra = body.querySelector('#f-extra');
    extra.innerHTML = '';
    body.querySelector('#f-adv').innerHTML = '';
    if (t === 'n8n') return drawN8n(body, schema, m, cfg, saved, fields.filter((x) => x.k.startsWith('restart') || ['auto_restart', 'max_retries', 'cooldown_minutes'].includes(x.k)).map(field).join(''));
    const basic = basicSet;
    body.querySelector('#f-fields').innerHTML = fields.filter((x) => basic.has(x.k)).map(field).join('');
    body.querySelector('#f-adv').innerHTML = fields.filter((x) => !basic.has(x.k)).map(field).join('');
    // A saved advanced value should be visible when editing, so open the drawer if any is set.
    if (m && fields.some((x) => !basic.has(x.k) && cfg[x.k] !== undefined && cfg[x.k] !== '')) body.querySelector('#f-more').open = true;
    if (t === 'cron_heartbeat' && m?.ping_url) {
      const p = el(`<div class="hint">Ping URL (keep it secret):<div class="copy-row" style="margin-top:6px"><input readonly value="${esc(m.ping_url)}"><button type="button" class="btn sm">${icon('copy', 13)} Copy</button></div>
        <p style="margin:8px 0 0">Cron: <code>curl -fsS -m 10 "${esc(m.ping_url)}" || true</code></p></div>`);
      p.querySelector('button').onclick = (e) => copy(m.ping_url, e.currentTarget);
      extra.append(p);
    }
    if (t === 'cron_heartbeat' && !m) extra.innerHTML = '<div class="hint" style="margin-top:10px">After saving you get a secret link. Add one line to the end of your job that opens it — if the job stops calling, you get an alert.</div>';
    if (['systemd', 'pm2', 'docker'].includes(t)) extra.innerHTML = '<div class="hint" style="margin-top:10px">On a remote server the check, its logs and any restart run through that server\'s agent.</div>';
    if (t === 'backup') extra.innerHTML = '<div class="hint" style="margin-top:10px">Alerts when the newest backup is too old, too small, or less than half the size of the one before.</div>';
  };
  body.querySelector('#f-type').onchange = draw;
  draw();

  /** A blank name gets a sensible one from the main field, so "Name" is never a blocker. */
  const autoName = (t, config) => {
    const v = config.url || config.container || config.unit || config.name || config.path || (config.port ? `${config.host || 'localhost'}:${config.port}` : '');
    if (!v) return info(t)[1];
    try { if (config.url) return new URL(config.url).host; } catch { /* not a URL */ }
    return String(v).split('/').filter(Boolean).pop() || String(v);
  };

  const save = async (btn) => {
    const config = {};
    const clear = [];
    for (const i of body.querySelectorAll('#f-fields input, #f-fields select, #f-adv input, #f-adv select')) {
      if (i.dataset.clear) { if (i.checked) clear.push(i.dataset.clear); continue; }
      if (!i.dataset.k) continue;
      if (i.type === 'checkbox') { if (i.checked) config[i.dataset.k] = 1; continue; }
      if (i.value.trim()) config[i.dataset.k] = i.value.trim();
    }
    const interval = body.querySelector('#f-interval').value.trim();
    if (interval) config.interval_sec = Number(interval);
    const type = body.querySelector('#f-type').value;
    btn?.classList.add('busy');
    if (btn) btn.disabled = true;
    const done = () => { btn?.classList.remove('busy'); if (btn) btn.disabled = false; };
    if (type === 'n8n') {
      try {
        if (!body.n8nConfig) throw new Error('Still loading — try again in a moment');
        const n = await body.n8nConfig();
        Object.assign(config, n.config);
        clear.push(...n.clear);
        // "Connect and save" may just have filled the workflow list and the name.
        config.workflow_name = body.querySelector('[data-k=workflow_name]').value;
      } catch (e) { say(e.message); return done(); }
    }
    const payload = {
      name: body.querySelector('#f-name').value.trim() || autoName(type, config),
      type,
      server_id: +body.querySelector('#f-server').value,
      client_id: +body.querySelector('#f-client').value || null,
      enabled: body.querySelector('#f-enabled').checked,
      config,
      clear_secrets: clear,
    };
    try {
      await api(m ? `/monitors/${m.id}` : '/monitors', { method: m ? 'PUT' : 'POST', body: payload });
      closeModal();
      toast(m ? `${payload.name} saved` : `Now watching ${payload.name}`);
      await store.afterSave?.();
    } catch (e) {
      say(e.message);
      // A missing required field is easy to miss: shake the form so the eye goes to the message.
      body.animate?.([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], { duration: 260 });
    } finally { done(); }
  };

  openModal({
    title: m ? `Edit ${m.name}` : 'Watch something new',
    body,
    foot: `<button class="btn ghost" data-slot=cancel>Cancel</button><button class="btn primary" data-slot=save>${icon('check', 15)} ${m ? 'Save changes' : 'Start watching'}</button>`,
    onMount: (h) => {
      h.querySelector('[data-slot=cancel]').onclick = closeModal;
      const sv = h.querySelector('[data-slot=save]');
      sv.onclick = (e) => { e.preventDefault(); save(sv); };
      body.onsubmit = (e) => { e.preventDefault(); save(sv); };
      (body.querySelector('#f-fields input[data-k]') || body.querySelector('#f-name')).focus();
    },
  });
}

/* ---------- n8n: guided setup (pick a saved n8n → pick workflow) ---------- */

const hostOf = (u) => { try { return new URL(u).host; } catch { return u; } };

const N8N_RATES = [['100', 'any run fails'], ['90', 'more than 10% of runs fail'], ['75', 'more than 25% of runs fail'], ['50', 'more than half of runs fail']];

/** Write-only input: a saved value is never sent to the browser, so blank means "keep it". */
function secretField(k, label, isSaved, ph = '', cls = 'fl', hint = '') {
  return `<label class="${cls}"><span>${label}</span>
    <input data-k="${k}" type="password" autocomplete="new-password" value="" placeholder="${esc(isSaved ? 'Saved — leave blank to keep it' : ph || '')}">
    ${hint}${isSaved ? `<span class="hint"><label class="chk" style="font-size:11.5px;font-weight:400"><input type="checkbox" data-clear="${k}"> Remove the saved value</label></span>` : ''}</label>`;
}

async function drawN8n(body, schema, m, cfg, saved, restartHTML) {
  const env = schema.n8n_defaults || {};
  const rate = String(cfg.min_rate ?? 100);
  const rates = N8N_RATES.some(([v]) => v === rate) ? N8N_RATES : [...N8N_RATES, [rate, `success drops below ${rate}%`]];
  const wf = cfg.workflow_id ? `<option value="${esc(cfg.workflow_id)}" selected>${esc(cfg.workflow_name || `Workflow ${cfg.workflow_id}`)}</option>` : '';
  const fields = body.querySelector('#f-fields');
  fields.innerHTML = '<span class="hint full">Loading your saved n8n…</span>';
  let conns;
  try { conns = await api('/n8n/connections'); } catch (e) { fields.innerHTML = `<span class="hint full">${esc(e.message)}</span>`; return; }
  if (body.querySelector('#f-type').value !== 'n8n') return; // the type was changed meanwhile

  // "own" keeps an older monitor that has only its own address working until another n8n is picked.
  const own = !!m && m.type === 'n8n' && !cfg.conn_id && !!cfg.url;
  const usesEnv = !!m && m.type === 'n8n' && !cfg.conn_id && !cfg.url;
  const first = cfg.conn_id || (own ? 'own' : usesEnv ? 'env' : conns[0]?.id || (env.url && env.has_key ? 'env' : 'new'));
  const options = () => conns.map((c) => `<option value="${c.id}">${esc(c.name)}${c.name === hostOf(c.url) ? '' : ` — ${esc(hostOf(c.url))}`}</option>`).join('')
    + (own ? `<option value="own">${esc(hostOf(cfg.url))} (this monitor only)</option>` : '')
    + (env.url || usesEnv ? `<option value="env">Server default${env.url ? ` — ${esc(hostOf(env.url))}` : ''}</option>` : '')
    + '<option value="new">+ Add another n8n…</option>';

  fields.innerHTML = `
    <label class="fl full"><span><b class="step">1</b> Which n8n?</span><select data-f="conn">${options()}</select></label>
    <div class="full n8n-new" data-f="new" hidden>
      <label class="fl">n8n address<input data-n="url" type="text" inputmode="url" autocomplete="off" placeholder="https://n8n.yourcompany.com">
        <span class="hint">Copy it from the address bar — any n8n page works.</span></label>
      <label class="fl">n8n API key<input data-n="api_key" type="password" autocomplete="new-password" placeholder="Paste the key here">
        <span class="hint">In n8n: <b>Settings → n8n API → Create an API key</b>.</span></label>
      <label class="fl">Name (optional)<input data-n="name" type="text" autocomplete="off" placeholder="e.g. My n8n, or the client's name"></label>
      <span class="hint">Saved once and encrypted. Next time you just pick it from the list.</span>
    </div>
    <div class="full n8n-connect"><button type="button" class="btn sm" data-f="connect"></button><span class="hint" data-f="status"></span></div>
    <label class="fl full"><span><b class="step">2</b> Workflow to watch</span>
      <select data-k="workflow_id" data-f="wf"><option value="">All workflows</option>${wf}</select>
      <input data-k="workflow_name" type="hidden" value="${esc(cfg.workflow_name || '')}">
      <span class="hint">Pick one workflow, or keep “All workflows” to watch everything.</span></label>
    <label class="fl full">Alert me when
      <select data-k="min_rate">${rates.map(([v, l]) => `<option value="${esc(v)}" ${v === rate ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    <details class="full adv"><summary>Advanced</summary><div class="form-grid" style="margin-top:12px">
      <label class="fl">Look at runs from the last (min)<input data-k="window_min" type="text" value="${esc(cfg.window_min ?? '')}" placeholder="60"></label>
      <label class="fl">Executions to scan<input data-k="limit" type="text" value="${esc(cfg.limit ?? '')}" placeholder="100"></label>
      ${restartHTML}</div></details>`;

  const q = (sel) => fields.querySelector(sel);
  const conn = q('[data-f=conn]');
  const status = (text, ok) => { const s = q('[data-f=status]'); s.textContent = text; s.style.color = ok === undefined ? '' : ok ? 'var(--green)' : 'var(--red)'; };
  const name = body.querySelector('#f-name');
  let autoName = !name.value.trim();
  name.addEventListener('input', () => { autoName = !name.value.trim(); });

  const sel = q('[data-f=wf]');
  sel.onchange = () => {
    const o = sel.selectedOptions[0];
    q('[data-k=workflow_name]').value = sel.value ? o.dataset.name || o.textContent : '';
    if (autoName) name.value = sel.value ? o.dataset.name || o.textContent : 'n8n — all workflows';
  };
  const showWorkflows = (list) => {
    const cur = sel.value;
    sel.innerHTML = '<option value="">All workflows</option>' + list.map((w) =>
      `<option value="${esc(w.id)}" data-name="${esc(w.name)}" ${w.id === cur ? 'selected' : ''}>${esc(w.name)}${w.active ? '' : ' (inactive)'}</option>`).join('');
    // Only the workflow this monitor was saved with is worth keeping when the list lacks it.
    if (cur && cur === cfg.workflow_id && conn.value === String(first) && !list.some((w) => w.id === cur)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(cur)}" data-name="${esc(cfg.workflow_name || '')}" selected>${esc(cfg.workflow_name || `Workflow ${cur}`)} — not found</option>`);
    status(`Connected — ${list.length} workflow${list.length === 1 ? '' : 's'} found`, true);
    sel.onchange();
  };

  let turn = 0; // a slow answer from an n8n picked earlier must not fill the list
  /** Load the workflows of the picked n8n, or save the new one first. Returns whether it worked. */
  const connect = async () => {
    const btn = q('[data-f=connect]');
    const mine = ++turn;
    btn.disabled = true;
    status('Connecting…');
    try {
      if (conn.value === 'new') {
        const val = (k) => q(`[data-n=${k}]`).value.trim();
        const r = await api('/n8n/connections', { method: 'POST', body: { url: val('url'), api_key: val('api_key'), name: val('name') } });
        conns = r.connections;
        conn.innerHTML = options();
        conn.value = String(r.id);
        fields.querySelectorAll('[data-n]').forEach((i) => { i.value = ''; });
        shape();
        showWorkflows(r.workflows);
      } else {
        const pick = conn.value === 'env' ? { server_default: true } : conn.value === 'own' ? { monitor_id: m.id } : { conn_id: +conn.value };
        const r = await api('/n8n/workflows', { method: 'POST', body: pick });
        if (mine === turn) showWorkflows(r.workflows);
      }
      return true;
    } catch (e) {
      if (mine === turn) status(e.message, false);
      return false;
    } finally { if (mine === turn) btn.disabled = false; }
  };
  const shape = () => {
    const adding = conn.value === 'new';
    q('[data-f=new]').hidden = !adding;
    q('[data-f=connect]').innerHTML = adding ? `${icon('plug', 14)} Connect and save` : `${icon('refresh', 14)} Reload workflows`;
  };
  conn.onchange = () => {
    turn++;
    shape();
    status('');
    q('[data-f=connect]').disabled = false;
    if (conn.value !== String(first)) { sel.innerHTML = '<option value="">All workflows</option>'; sel.onchange(); }
    if (conn.value === 'new') q('[data-n=url]').focus(); else connect();
  };
  q('[data-f=connect]').onclick = connect;

  /** Called by save(): which n8n this monitor uses. */
  body.n8nConfig = async () => {
    if (conn.value === 'new' && !(await connect())) throw new Error('Connect to your n8n first');
    if (conn.value === 'env') return { config: {}, clear: ['api_key'] };
    if (conn.value === 'own') return { config: { url: cfg.url }, clear: [] };
    return { config: { conn_id: +conn.value }, clear: [] };
  };
  conn.value = String(first);
  if (!conn.value) conn.value = 'new';
  shape();
  if (conn.value !== 'new') connect();
}

/** Add or change a saved n8n (Integrations page). The key is never shown again. */
export function showN8nConnection(c, onSaved) {
  const body = el(`<form autocomplete="off" style="display:grid;gap:12px">
    <label class="fl">Name (optional)<input data-n="name" type="text" value="${esc(c?.name || '')}" placeholder="e.g. My n8n, or the client's name"></label>
    <label class="fl">n8n address<input data-n="url" type="text" inputmode="url" value="${esc(c?.url || '')}" placeholder="https://n8n.yourcompany.com"></label>
    <label class="fl">n8n API key<input data-n="api_key" type="password" autocomplete="new-password" placeholder="${c ? 'Saved — leave blank to keep it' : 'Paste the key here'}">
      <span class="hint">In n8n: <b>Settings → n8n API → Create an API key</b>.</span></label>
    <div class="note">The connection is tested before saving. The key is stored encrypted.${c?.used_by ? ` This changes ${c.used_by} monitor${c.used_by === 1 ? '' : 's'}.` : ''}</div>
    <button type="submit" hidden></button></form>`);
  openModal({
    title: c ? `Edit ${c.name}` : 'Add n8n', body,
    foot: '<button class="btn ghost" data-slot=cancel>Cancel</button><button class="btn primary" data-slot=save>Connect and save</button>',
    onMount: (h) => {
      const btn = h.querySelector('[data-slot=save]');
      const save = async () => {
        if (btn.disabled) return;
        btn.disabled = true;
        say('Connecting…', true);
        try {
          const payload = Object.fromEntries([...body.querySelectorAll('[data-n]')].map((i) => [i.dataset.n, i.value.trim()]));
          const r = await api(c ? `/n8n/connections/${c.id}` : '/n8n/connections', { method: c ? 'PUT' : 'POST', body: payload });
          closeModal();
          toast(`Saved — ${r.workflows.length} workflow${r.workflows.length === 1 ? '' : 's'} found`);
          onSaved?.(r.connections);
        } catch (e) { say(e.message); } finally { btn.disabled = false; }
      };
      h.querySelector('[data-slot=cancel]').onclick = closeModal;
      btn.onclick = save;
      body.onsubmit = (e) => { e.preventDefault(); save(); };
    },
  });
}

/* ---------- incident detail + AI explain ---------- */

export async function showIncident(id) {
  const body = el('<div class="mono-block"><pre class="block" data-slot=logs>loading…</pre><div data-slot=restarts></div><div data-slot=aibox></div></div>');
  openModal({
    title: `Incident #${id}`,
    body,
    foot: `<button class="btn ghost" data-slot=close>Close</button><button class="btn primary" data-slot=ai>${icon('sparkles', 14)} Explain with AI</button>`,
    onMount: (h) => {
      h.querySelector('[data-slot=close]').onclick = closeModal;
      h.querySelector('[data-slot=ai]').onclick = () => runExplain(id, body, h);
    },
  });
  let i;
  try { i = await api(`/incidents/${id}`); } catch (e) { return say(e.message); }
  const modal = host;
  modal.querySelector('[data-slot=title]').textContent = `#${i.id} ${i.title || i.kind}`;
  const logs = i.logs || '';
  body.insertAdjacentHTML('afterbegin', `<div class="pill-row" style="margin-bottom:2px">
    <span class="badge ${i.state === 'open' ? 'blue' : ''}">${i.state}</span>
    <span class="muted">${esc(i.monitor?.name || (i.kind === 'monitor' ? 'monitor deleted' : i.kind === 'agent' ? 'agent heartbeat' : 'host resources'))} · started ${ago(i.started_at)} · ${dur((i.resolved_at || Date.now()) - i.started_at)}${logs ? ` · ${logs.length} chars of logs` : ''}</span></div>`);
  body.querySelector('[data-slot=logs]').textContent = logs || '(no logs captured)';
  const log = logSourceFor(i.monitor);
  if (log) {
    const link = el(`<a class="link" href="#/logs?src=${encodeURIComponent(log)}">${icon('logs', 13)} View ${esc(log)} logs</a>`);
    link.onclick = () => closeModal();
    body.querySelector('.pill-row').append(link);
  }
  if (i.restarts?.length) body.querySelector('[data-slot=restarts]').innerHTML = restartBlock(i.restarts);
  if (i.ai || i.ai_simple) body.querySelector('[data-slot=aibox]').innerHTML = aiBlock(i.ai, i.ai_simple);
  // Plain words first: whoever opens this may not be the one who fixes it.
  if (i.ai_simple) body.prepend(el(`<div class="plain-why">${icon('sparkles', 16)}<div><b>In simple words</b><p>${esc(i.ai_simple)}</p></div></div>`));
  if (i.state === 'open') {
    const btn = el('<button class="btn sm">Mark resolved</button>');
    btn.onclick = async () => { await api(`/incidents/${i.id}/resolve`, { method: 'POST', body: {} }); closeModal(); toast(`Incident #${i.id} resolved`); store.afterSave?.(); };
    modal.querySelector('[data-slot=foot]').prepend(btn);
  }
}

const aiBlock = (text, simple) => (text ? `<div class="hint"><b class="strong">For the developer (AI root cause)</b><pre class="block" style="margin-top:6px">${esc(text)}</pre></div>` : '');

const RESTART_LABEL = { recovered: 'recovered', gave_up: 'gave up — manual fix', still_down: 'still down', blocked: 'refused by whitelist' };

/** restart_log rows for one monitor — used by the incident modal and the Incidents page. */
export const restartBlock = (rows, heading = `Auto-restart attempts (${rows.length})`) => `<div class="hint">${heading ? `<b class="strong">${esc(heading)}</b>` : ''}
  <div class="tbl-wrap" style="margin-top:6px"><table class="tbl"><tbody>${rows.map((r) => `<tr class="${r.result === 'blocked' ? 'bad' : r.result === 'recovered' ? '' : 'warn'}">
      <td class="mon">#${r.attempt} · ${esc(r.command || '(no command)')}</td>
      <td class="detail">${esc(RESTART_LABEL[r.result] || r.result)}${r.exit_code === null || r.exit_code === undefined ? '' : ` · exit ${r.exit_code}`}</td>
      <td class="num">${ago(r.started_at)}</td></tr>`).join('')}</tbody></table></div>
  ${rows.some((r) => r.output) ? `<pre class="block" style="margin-top:6px">${esc(rows.map((r) => `#${r.attempt} ${r.result} → ${r.output || 'no output'}`).join('\n\n'))}</pre>` : ''}</div>`;

async function runExplain(id, body, hostEl) {
  const slot = body.querySelector('[data-slot=aibox]');
  const btn = hostEl.querySelector('[data-slot=ai]');
  btn.disabled = true;
  btn.innerHTML = `${icon('refresh', 14)} Thinking…`;
  slot.innerHTML = '';
  try {
    const r = await api(`/incidents/${id}/explain`, { method: 'POST', body: {} });
    slot.innerHTML = aiBlock(r.ai || r.error || 'no answer');
    if (r.ai_simple) {
      body.querySelector('.plain-why')?.remove();
      body.prepend(el(`<div class="plain-why">${icon('sparkles', 16)}<div><b>In simple words</b><p>${esc(r.ai_simple)}</p></div></div>`));
    }
  } catch (e) {
    slot.innerHTML = `<div class="hint"><pre class="block" style="border-color:rgba(239,68,68,.35)">${esc(e.message)}</pre></div>`;
  } finally {
    btn.disabled = false;
    btn.innerHTML = `${icon('sparkles', 14)} Re-run AI`;
  }
}
