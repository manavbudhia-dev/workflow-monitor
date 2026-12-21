import { store, api, loadSummary } from '../api.js';
import { icon } from '../icons.js';
import { toast } from '../actions.js';
import { openModal, closeModal, showN8nConnection } from '../modals.js';
import { el, esc, setText, setHTML, ago, copy } from '../util.js';

/** Small helper: a labelled row inside a dcard. */
const kv = (label, value) => `<div><span>${esc(label)}</span><span>${value}</span></div>`;

const SOURCE = { app: 'saved here', env: 'from .env', none: 'missing' };
const keyState = (s) => (s?.unreadable ? '<b class="t-red">enter it again</b>' : esc(SOURCE[s?.source] || '—'));

/** One form per channel. Secrets are never sent to the browser, so their boxes are always empty. */
function alertForm(channel, s, onSaved) {
  const text = (k, label, ph) => `<label class="fl">${label}<input data-k="${k}" autocomplete="off" placeholder="${esc(ph)}" value="${esc(s[k].value || '')}"></label>`;
  const secret = (k, label, ph) => `<label class="fl">${label}<input data-k="${k}" type="password" autocomplete="new-password" placeholder="${s[k].set ? 'Saved — leave blank to keep it' : esc(ph)}"></label>
    ${s[k].source === 'app' ? `<label class="chk"><input type="checkbox" data-clear="${k}"> Remove this saved key</label>` : ''}`;
  const tg = channel === 'telegram', ai = channel === 'ai';
  const provider = s.ai_provider.value === 'none' && s.ai_provider.source !== 'app' ? 'openai' : s.ai_provider.value;
  const opt = (v, t) => `<option value="${v}" ${provider === v ? 'selected' : ''}>${t}</option>`;
  const body = el(`<form autocomplete="off" style="display:grid;gap:12px">${ai ? `
      <label class="fl">Provider<select data-k=ai_provider>${opt('openai', 'OpenAI compatible (OpenAI, OpenRouter, AIRouter, Groq, Ollama…)')}${opt('anthropic', 'Anthropic (direct)')}${opt('none', 'Off')}</select></label>
      <div data-f=base>${text('ai_base_url', 'Base URL (usually ends in /v1)', 'https://api.openai.com/v1')}</div>
      ${secret('ai_key', 'API key', 'Key from this provider')}
      <label class="fl">Model<input data-k=ai_model list=ai-models autocomplete="off" placeholder="Load the list, then type to search" value="${esc(s.ai_model.value)}"></label><datalist id=ai-models></datalist>
      <div class="row"><button type="button" class="btn sm" data-f=models>Load models</button></div>
      ${text('ai_language', 'Language for the simple explanation', 'English, Hindi, Hinglish…')}
      ${text('ai_daily_limit', 'Most AI calls per day (0 = no limit)', '100')}
      <div class="note">When something breaks, the error and recent log lines go to this provider, with known secrets masked.</div>` : tg ? `
      <div class="note">1. Open <b>@BotFather</b> in Telegram, send <b>/newbot</b>, copy the token here and save.<br>2. Send any message to your new bot, then press <b>Find my chat ID</b>.</div>
      ${secret('telegram_token', 'Bot token', '123456789:AA…')}
      ${text('telegram_chats', 'Chat IDs (comma separated)', '123456789')}
      <div class="row"><button type="button" class="btn sm" data-f=find>Find my chat ID</button></div><div class="row" data-f=found style="flex-wrap:wrap"></div>
      ${text('telegram_owners', 'Who may use /restart (user IDs, blank = everyone in these chats)', '')}` : `
      ${text('email_to', 'Send alerts to (comma separated)', 'you@example.com')}
      ${secret('resend_key', 'Resend API key', 're_…')}
      ${text('email_from', 'From (domain verified in Resend)', 'Pulse Monitor <alerts@yourdomain.com>')}
      ${text('email_types', 'Only these monitor types (blank = all)', 'n8n, http')}`}
    <div class="note">Keys are stored encrypted and never shown again. A blank box goes back to the .env value.</div>
    <button type="submit" hidden></button></form>`);

  openModal({
    title: ai ? 'AI root cause' : tg ? 'Telegram alerts' : 'Email alerts', body,
    foot: '<button class="btn" data-f=cancel>Cancel</button> <button class="btn primary" data-f=save>Save</button>',
    onMount(host) {
      const msg = host.querySelector('[data-slot=msg]');
      const say = (t, ok) => { msg.textContent = t; msg.className = `msg ${ok ? 'ok' : ''}`; };
      const save = host.querySelector('[data-f=save]');
      async function submit(keepOpen) {
        const payload = { clear: [...body.querySelectorAll('[data-clear]:checked')].map((c) => c.dataset.clear) };
        body.querySelectorAll('[data-k]').forEach((i) => { payload[i.dataset.k] = i.value.trim(); });
        save.disabled = true;
        try {
          const r = await api('/alert-settings', { method: 'POST', body: payload });
          await onSaved(r.settings);
          if (keepOpen) return true;
          closeModal();
          toast(r.bot ? `Saved — connected to @${r.bot}` : 'Saved. Send a test to check it.');
          return true;
        } catch (e) { say(e.message); return false; } finally { save.disabled = false; }
      }
      host.querySelector('[data-f=cancel]').onclick = closeModal;
      save.onclick = () => submit(false);
      body.onsubmit = (e) => { e.preventDefault(); submit(false); };
      if (ai) {
        const val = (k) => body.querySelector(`[data-k=${k}]`).value.trim();
        const sel = body.querySelector('[data-k=ai_provider]');
        const show = () => { body.querySelector('[data-f=base]').hidden = sel.value !== 'openai'; };
        sel.onchange = show;
        show();
        body.querySelector('[data-f=models]').onclick = async (e) => {
          e.target.disabled = true;
          say('Loading…', true);
          try {
            const { models } = await api('/alert-settings/ai-models', { method: 'POST', body: { ai_provider: sel.value, ai_base_url: val('ai_base_url'), ai_key: val('ai_key') } });
            body.querySelector('datalist').replaceChildren(...models.map((m) => el(`<option value="${esc(m)}"></option>`)));
            const box = body.querySelector('[data-k=ai_model]');
            if (!models.includes(box.value)) box.value = '';
            say(`${models.length} models loaded. Type in the Model box to search.`, true);
            box.focus();
          } catch (err) { say(err.message); } finally { e.target.disabled = false; }
        };
      }
      if (!tg) return;
      body.querySelector('[data-f=find]').onclick = async () => {
        const token = body.querySelector('[data-k=telegram_token]');
        if (token.value.trim() && !(await submit(true))) return;
        token.value = '';
        say('Looking…', true);
        try {
          const { chats } = await api('/alert-settings/telegram-chats', { method: 'POST', body: {} });
          say(chats.length ? 'Tap your chat to add it, then Save.' : 'No messages yet. Send your bot a message and try again.', chats.length > 0);
          body.querySelector('[data-f=found]').replaceChildren(...chats.map((c) => {
            const b = el(`<button type="button" class="btn sm">${esc(c.name || c.type)} · ${esc(c.id)}</button>`);
            b.onclick = () => {
              const box = body.querySelector('[data-k=telegram_chats]');
              box.value = [...new Set([...box.value.split(/[,\s]+/).filter(Boolean), c.id])].join(', ');
            };
            return b;
          }));
        } catch (e) { say(e.message); }
      };
    },
  });
}

export function build(root) {
  const grid = el('<div class="cards"></div>');
  const tg = el(`<div class="dcard"><header>${icon('send', 18)}<b>Telegram alerts</b><span class="badge" data-f=state></span></header>
    <label class="switch-row"><span data-f=ontext>Alerts are on</span><input type="checkbox" class="switch" role="switch" data-f=on aria-label="Telegram alerts"></label>
    <div class="kvs" data-f=kv></div>
    <div class="row"><button class="btn primary sm" data-f=test>${icon('send', 14)} Send test message</button><button class="btn sm" data-f=edit>${icon('settings', 14)} Set up</button><span class="spacer"></span><span class="stamp" data-f=out></span></div>
    <div class="note">Set it up here or in <span class="kv-code">.env</span>. What you save here wins. The bot token is stored encrypted and never shown again.</div></div>`);
  const mail = el(`<div class="dcard"><header>${icon('send', 18)}<b>Email alerts (Resend)</b><span class="badge" data-f=state></span></header>
    <label class="switch-row"><span data-f=ontext>Alerts are on</span><input type="checkbox" class="switch" role="switch" data-f=on aria-label="Email alerts (Resend)"></label>
    <div class="kvs" data-f=kv></div>
    <div class="row"><button class="btn primary sm" data-f=test>${icon('send', 14)} Send test email</button><button class="btn sm" data-f=edit>${icon('settings', 14)} Set up</button><span class="spacer"></span><span class="stamp" data-f=out></span></div>
    <div class="note">Set it up here or in <span class="kv-code">.env</span>. What you save here wins. The From address must be on a domain verified in Resend.</div></div>`);
  const ai = el(`<div class="dcard"><header>${icon('sparkles', 18)}<b>LLM root cause</b><span class="badge" data-f=state></span></header>
    <div class="kvs" data-f=kv></div>
    <div class="row"><button class="btn primary sm" data-f=test>${icon('zap', 14)} Run self test</button><button class="btn sm" data-f=edit>${icon('settings', 14)} Set up</button><span class="spacer"></span><span class="stamp" data-f=out></span></div>
    <div class="note">Set it up here or in <span class="kv-code">.env</span>. What you save here wins. Known secrets are masked in log text before it leaves the server.</div></div>`);
  const n8n = el(`<div class="dcard"><header>${icon('branch', 18)}<b>n8n</b><span class="badge" data-f=state></span></header>
    <div class="kvs" data-f=kv></div><div class="n8n-list" data-f=list></div>
    <div class="row"><button class="btn primary sm" data-f=add>${icon('plus', 14)} Add n8n</button></div>
    <div class="note">Save each n8n once, then pick it from the list when you add a monitor. Keys are stored encrypted and never shown again.</div></div>`);
  const ping = el(`<div class="dcard"><header>${icon('clock', 18)}<b>Cron heartbeat</b><span class="badge" data-f=state></span></header>
    <div class="kvs" data-f=kv></div><div class="kvs" data-f=list></div>
    <div class="note">Anyone holding a ping URL can mark that job healthy, so treat them like credentials and keep this page behind the login.</div></div>`);
  grid.append(tg, mail, ai, n8n, ping);

  const cardEl = el(`<div class="note">Everything saved here applies at once, without a restart.</div>`);
  root.append(grid, cardEl);

  const state = (node, ok, yes, no) => {
    const b = node.querySelector('[data-f=state]');
    setText(b, ok ? yes : no);
    b.className = `badge ${ok ? '' : 'plain'}`;
    b.style.color = ok ? 'var(--green)' : 'var(--dim)';
  };

  async function test(node, path, label) {
    const out = node.querySelector('[data-f=out]');
    const btn = node.querySelector('[data-f=test]');
    btn.disabled = true;
    setHTML(out, 'sending…');
    try {
      const r = await api(path, { method: 'POST', body: {} });
      const msg = r.reply ? String(r.reply).slice(0, 90) : r.sent ? 'delivered' : r.note || 'not sent';
      setHTML(out, `${r.sent === false ? '<b class="t-red">' : '<b class="t-green">'}${esc(label)}: ${esc(msg)}</b>`);
      toast(r.sent === false ? msg : `${label} ok`, r.sent === false ? 'err' : '');
    } catch (e) {
      setHTML(out, `<b class="t-red">${esc(label)}: ${esc(e.message)}</b>`);
      toast(e.message, 'err');
    } finally { btn.disabled = false; }
  }

  tg.querySelector('[data-f=test]').onclick = () => test(tg, '/selftest/telegram', 'Telegram');
  ai.querySelector('[data-f=test]').onclick = () => test(ai, '/selftest/ai', 'AI');
  mail.querySelector('[data-f=test]').onclick = () => test(mail, '/selftest/email', 'Email');

  let settings = null;
  const loadSettings = async () => { settings = await api('/alert-settings'); update(); };
  const edit = (channel) => async () => {
    try { if (!settings) await loadSettings(); } catch (e) { toast(e.message, 'err'); return; }
    alertForm(channel, settings, async (s) => { settings = s; await loadSummary(); update(); });
  };
  tg.querySelector('[data-f=edit]').onclick = edit('telegram');
  mail.querySelector('[data-f=edit]').onclick = edit('email');
  ai.querySelector('[data-f=edit]').onclick = edit('ai');

  let conns = [];
  const drawConns = (list) => {
    conns = list;
    n8n.querySelector('[data-f=list]').replaceChildren(...conns.map((c) => {
      const row = el(`<div class="n8n-row"><div><b>${esc(c.name)}</b><small>${esc(c.url)}</small><small>${c.readable ? `${c.used_by} monitor${c.used_by === 1 ? '' : 's'}` : '<b class="t-red">enter the key again</b>'}</small></div>
        <button class="btn sm" data-f=edit>Edit</button><button class="btn sm" data-f=del>Remove</button></div>`);
      row.querySelector('[data-f=edit]').onclick = () => showN8nConnection(c, drawConns);
      const del = row.querySelector('[data-f=del]');
      del.onclick = async () => {
        if (!del.dataset.sure) { del.dataset.sure = 1; del.textContent = 'Sure?'; setTimeout(() => { delete del.dataset.sure; del.textContent = 'Remove'; }, 4000); return; }
        try { drawConns((await api(`/n8n/connections/${c.id}`, { method: 'DELETE' })).connections); toast(`${c.name} removed`); } catch (e) { toast(e.message, 'err'); }
      };
      return row;
    }));
    update();
  };
  n8n.querySelector('[data-f=add]').onclick = () => showN8nConnection(null, drawConns);

  const flip = (node, key, label) => {
    const box = node.querySelector('[data-f=on]');
    box.onchange = async () => {
      const on = box.checked;
      box.disabled = true;
      try {
        settings = (await api('/alert-settings', { method: 'POST', body: { [key]: on } })).settings;
        await loadSummary();
        toast(`${label} alerts are ${on ? 'on' : 'off'}`);
      } catch (e) { toast(e.message, 'err'); } finally { box.disabled = false; update(); }
    };
  };
  flip(tg, 'telegram_on', 'Telegram');
  flip(mail, 'email_on', 'Email');
  /** The switch only pauses alerts; the setup and the test button keep working. */
  const drawSwitch = (node, info) => {
    const box = node.querySelector('[data-f=on]');
    if (!box.disabled) box.checked = info.on !== false;
    setText(node.querySelector('[data-f=ontext]'), info.on === false ? 'Alerts are off' : 'Alerts are on');
  };

  function update() {
    const s = store.summary;
    const mons = s.monitors;
    const e = s.email || {};
    drawSwitch(mail, e);
    drawSwitch(tg, s.telegram);
    state(mail, e.configured && e.on, 'configured', e.configured ? 'turned off' : 'not configured');
    setHTML(mail.querySelector('[data-f=kv]'),
      kv('API key', settings ? keyState(settings.resend_key) : '…') +
      kv('Send to', settings ? esc(settings.email_to.value || 'missing') : '…') +
      kv('From', esc(e.from || '')));

    state(tg, s.telegram.configured && s.telegram.on, 'configured', s.telegram.configured ? 'turned off' : 'not configured');
    setHTML(tg.querySelector('[data-f=kv]'),
      kv('Bot token', settings ? keyState(settings.telegram_token) : '…') +
      kv('Polling', s.telegram.polling ? 'running' : 'idle') +
      kv('Chat ids', String(s.telegram.chats)) +
      kv('Owner ids', s.telegram.owners ? String(s.telegram.owners) : 'everyone in the chat list'));

    state(ai, s.ai.ready, s.ai.provider, 'no key');
    setHTML(ai.querySelector('[data-f=kv]'),
      kv('Provider', esc(s.ai.provider)) +
      kv('API key', settings ? keyState(settings.ai_key) : '…') +
      kv('Model', settings && s.ai.ready ? esc(settings.ai_model.value) : '—') +
      kv('Trigger', 'on every monitor incident'));

    const n8ns = mons.filter((m) => m.type === 'n8n');
    state(n8n, conns.length > 0, `${conns.length} saved`, 'none saved');
    setHTML(n8n.querySelector('[data-f=kv]'),
      kv('Monitors', String(n8ns.length)) +
      kv('Using the .env default', String(n8ns.filter((m) => !m.config.conn_id && !m.config.url).length)));

    const pings = mons.filter((m) => m.type === 'cron_heartbeat');
    state(ping, pings.length > 0, `${pings.length} job${pings.length === 1 ? '' : 's'}`, 'unused');
    setHTML(ping.querySelector('[data-f=kv]'),
      kv('Heartbeat monitors', String(pings.length)) +
      kv('Missing a ping', pings.filter((m) => m.ok === false).length ? `<b class="t-red">${pings.filter((m) => m.ok === false).length}</b>` : 'none') +
      kv('Last check', pings.length ? ago(Math.max(...pings.map((m) => m.last_check || 0))) : '—'));
    const list = ping.querySelector('[data-f=list]');
    if (pings.length !== list.children.length) {
      list.replaceChildren(...pings.map((m) => el(`<div class="copy-row"><input readonly value="${esc(m.ping_url || '')}"><button type="button" class="btn sm">${icon('copy', 13)} Copy</button></div>`)));
      list.querySelectorAll('button').forEach((b, i) => { b.onclick = (e) => copy(pings[i].ping_url, e.currentTarget); });
    } else {
      list.querySelectorAll('input').forEach((inp, i) => { if (inp.value !== pings[i].ping_url) inp.value = pings[i].ping_url || ''; });
    }
  }

  update();
  loadSettings().catch((e) => toast(e.message, 'err'));
  api('/n8n/connections').then(drawConns).catch((e) => toast(e.message, 'err'));
  return { update };
}
