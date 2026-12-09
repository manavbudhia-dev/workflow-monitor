/**
 * The bell: one place for "what happened" (went down, back up, restarted, security alerts).
 * Its number is what you have not seen yet and drops to zero when you open it.
 * The red number on "Problems" is different: what is still broken, and it drops when it is fixed.
 */
import { api, store } from './api.js';
import { icon } from './icons.js';
import { el, esc, ago } from './util.js';

const LEVEL = { bad: ['alert', 'red'], good: ['check', 'green'], warn: ['shield', 'amber'], info: ['info', 'blue'] };
let btn, countEl, panel, last = null;

/** Phones and installed PWAs show the unread number on the app icon where supported. */
const appBadge = (n) => {
  try { if (n) navigator.setAppBadge?.(n); else navigator.clearAppBadge?.(); } catch { /* unsupported */ }
};

export function mountBell(button) {
  btn = button;
  btn.innerHTML = `${icon('bell', 17)}<em class="bell-count" hidden></em>`;
  countEl = btn.querySelector('.bell-count');
  btn.onclick = (e) => { e.stopPropagation(); panel ? closeBell() : openBell(); };
}

export function paintBell(n = store.summary?.counts?.unread ?? 0) {
  if (!countEl) return;
  countEl.hidden = !n;
  countEl.textContent = n > 99 ? '99+' : String(n);
  btn.title = n ? `${n} new notification${n === 1 ? '' : 's'}` : 'Notifications';
  btn.setAttribute('aria-label', btn.title);
  // Something new arrived since the last refresh: ring the bell once.
  if (last !== null && n > last) { btn.classList.remove('ring'); void btn.offsetWidth; btn.classList.add('ring'); }
  last = n;
  appBadge(n);
}

export function closeBell() {
  if (!panel) return;
  panel.classList.add('out');
  const p = panel;
  panel = null;
  setTimeout(() => p.remove(), 160);
  document.removeEventListener('pointerdown', outside);
}
const outside = (e) => { if (panel && !panel.contains(e.target) && !btn.contains(e.target)) closeBell(); };

async function openBell() {
  panel = el(`<div class="bell-panel" role="dialog" aria-label="Notifications">
    <div class="bell-head"><b>Notifications</b><span class="spacer"></span><button class="btn ghost sm" data-f="all">${icon('check', 13)} Mark all read</button></div>
    <div class="bell-list" data-f="list"><div class="empty">Loading…</div></div>
  </div>`);
  document.body.append(panel);
  const r = btn.getBoundingClientRect();
  if (innerWidth > 760) {
    panel.style.top = `${r.bottom + 8}px`;
    panel.style.right = `${Math.max(8, innerWidth - r.right)}px`;
  }
  setTimeout(() => document.addEventListener('pointerdown', outside), 0);
  const list = panel.querySelector('[data-f=list]');
  let data;
  try { data = await api('/notifications?limit=60'); } catch (e) { list.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if (!panel) return;
  if (!data.items.length) {
    list.innerHTML = `<div class="bell-empty">${icon('check', 26)}<b>You're all caught up</b><span>Alerts about your monitors will show up here.</span></div>`;
  } else {
    const newOnes = data.items.filter((i) => i.unread), old = data.items.filter((i) => !i.unread);
    const row = (i) => { const [ic, tone] = LEVEL[i.level] || LEVEL.info; return `<button class="bell-item ${i.unread ? 'unread' : ''}" data-link="${esc(i.link || '')}">
      <span class="tile ${tone}">${icon(ic, 15)}</span><span class="txt"><b>${esc(i.title)}</b>${i.body ? `<small>${esc(i.body)}</small>` : ''}<em>${esc(ago(i.created_at))}</em></span></button>`; };
    list.innerHTML = (newOnes.length ? `<div class="bell-sec">New</div>${newOnes.map(row).join('')}` : '') + (old.length ? `<div class="bell-sec">Earlier</div>${old.map(row).join('')}` : '');
    list.querySelectorAll('.bell-item').forEach((b) => { b.onclick = () => { closeBell(); if (b.dataset.link) location.hash = b.dataset.link; }; });
  }
  const read = async () => {
    const res = await api('/notifications/read', { method: 'POST', body: { upto: data.items[0]?.id } }).catch(() => null);
    if (res && store.summary) store.summary.counts.unread = res.unread;
    paintBell(res ? res.unread : 0);
  };
  panel.querySelector('[data-f=all]').onclick = () => { read(); panel?.querySelectorAll('.bell-item.unread').forEach((n) => n.classList.remove('unread')); };
  // Opening the bell is reading it: the count drops now, the "new" highlight fades a moment later.
  if (data.unread) {
    read();
    setTimeout(() => panel?.querySelectorAll('.bell-item.unread').forEach((n) => n.classList.add('seen')), 1600);
  }
}

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBell(); });
