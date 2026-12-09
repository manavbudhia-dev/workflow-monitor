/**
 * First-run guided tour: a spotlight that moves from one part of the screen to the next with a
 * short plain-language card. Steps whose target is not on screen (phone vs desktop, simple view)
 * are skipped, so one list works everywhere. Help → "Take the tour" replays it.
 */
import { icon } from './icons.js';
import { el, esc } from './util.js';
import { setTourDone } from './prefs.js';

const STEPS = [
  { title: 'Welcome 👋', text: 'This app keeps an eye on your websites, n8n automations, backups and servers — and tells you the moment something breaks. Here is a 30-second tour.' },
  { sel: ['#healthHero'], title: 'Start here every day', text: 'Green means everything is working. Red lists what is broken, with one-tap “Check again” and “Why?” buttons.' },
  { sel: ['#addBtn'], title: 'Watch something new', text: 'Tap here, pick what to watch (a website, an n8n workflow, a backup…) and fill one or two boxes. That is it.' },
  { sel: ['#monPanel tbody tr .acts', '#monPanel'], title: 'One-tap actions', text: '↻ checks it right now. ⏸ pauses it (no alerts while paused). ⋯ has edit, logs and delete.' },
  { sel: ['#nav a[data-r=incidents]', '#tabbar a[data-r=incidents]'], title: 'Problems', text: 'What is still broken, with the reason. This number only goes down when the problem is fixed (or you tap “Mark fixed”).' },
  { sel: ['#bellBtn'], title: 'Notifications', text: 'Everything that happened — went down, came back, restarted, security alerts. The number is what you have not seen yet; opening the bell clears it.' },
  { sel: ['#refreshBtn'], title: 'Check everything', text: 'Runs every check at once — handy after you fixed something.' },
  { sel: ['#themeBtn'], title: 'Light or dark', text: 'Switch the look any time. Your choice is remembered on this device.' },
  { sel: ['#helpBtn'], title: 'Stuck? Tap Help', text: 'Answers to common questions, what the colours mean, and this tour again.' },
];

const visible = (n) => {
  if (!n) return false;
  const r = n.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(n).visibility !== 'hidden';
};
const target = (step) => (step.sel || []).map((s) => document.querySelector(s)).find(visible) || null;

let active = null;

export function startTour() {
  if (active) return;
  const steps = STEPS.filter((s) => !s.sel || target(s));
  const root = el(`<div class="tour" role="dialog" aria-modal="true" aria-label="Guided tour">
    <div class="tour-block"></div><div class="tour-hole center"></div>
    <div class="tour-tip"><h4 data-f="title"></h4><p data-f="text"></p>
      <div class="foot"><span class="tour-dots">${steps.map(() => '<i></i>').join('')}</span>
        <button class="btn ghost sm" data-f="skip">Skip</button>
        <button class="btn sm" data-f="back">${icon('chevron', 13)} Back</button>
        <button class="btn primary sm" data-f="next"></button></div></div>
  </div>`);
  root.querySelector('[data-f=back] svg').style.transform = 'rotate(90deg)';
  document.body.append(root);
  const hole = root.querySelector('.tour-hole');
  const tip = root.querySelector('.tour-tip');
  let i = 0;

  const place = () => {
    const step = steps[i];
    const t = target(step);
    tip.querySelector('[data-f=title]').innerHTML = esc(step.title);
    tip.querySelector('[data-f=text]').textContent = step.text;
    tip.querySelectorAll('.tour-dots i').forEach((d, n) => d.classList.toggle('on', n === i));
    tip.querySelector('[data-f=back]').hidden = i === 0;
    tip.querySelector('[data-f=next]').innerHTML = i === steps.length - 1 ? `${icon('check', 14)} Got it` : `Next ${icon('arrow', 13)}`;
    tip.style.animation = 'none'; void tip.offsetWidth; tip.style.animation = '';
    if (!t) {
      hole.classList.add('center');
      Object.assign(hole.style, { top: `${innerHeight / 2}px`, left: `${innerWidth / 2}px`, width: '0px', height: '0px' });
      Object.assign(tip.style, { top: `${Math.max(12, innerHeight / 2 - 90)}px`, left: `${Math.max(12, innerWidth / 2 - 170)}px` });
      return;
    }
    hole.classList.remove('center');
    t.scrollIntoView({ block: 'center', behavior: 'smooth' });
    // Let the smooth scroll settle before measuring.
    setTimeout(() => {
      const r = t.getBoundingClientRect();
      const pad = 6;
      Object.assign(hole.style, { top: `${r.top - pad}px`, left: `${r.left - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
      const w = Math.min(340, innerWidth - 24);
      const below = r.bottom + 14 + 190 < innerHeight;
      const top = below ? r.bottom + 14 : Math.max(12, r.top - 14 - tip.offsetHeight);
      const left = Math.min(Math.max(12, r.left + r.width / 2 - w / 2), innerWidth - w - 12);
      Object.assign(tip.style, { top: `${top}px`, left: `${left}px` });
    }, 280);
  };

  const end = () => {
    setTourDone();
    root.remove();
    removeEventListener('resize', place);
    document.removeEventListener('keydown', keys);
    active = null;
  };
  const go = (d) => { i += d; if (i >= steps.length) return end(); i = Math.max(0, i); place(); };
  const keys = (e) => {
    if (e.key === 'Escape') end();
    else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); go(1); }
    else if (e.key === 'ArrowLeft') go(-1);
  };
  root.querySelector('[data-f=next]').onclick = () => go(1);
  root.querySelector('[data-f=back]').onclick = () => go(-1);
  root.querySelector('[data-f=skip]').onclick = end;
  addEventListener('resize', place);
  document.addEventListener('keydown', keys);
  active = { end };
  place();
  root.querySelector('[data-f=next]').focus();
}
