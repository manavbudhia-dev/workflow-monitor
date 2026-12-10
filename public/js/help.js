/** Help sheet: replay the tour, colours explained, short answers, and the view/theme switches. */
import { icon } from './icons.js';
import { el } from './util.js';
import { openModal, closeModal } from './modals.js';
import { startTour } from './tour.js';
import { simple, setSimple, theme, setTheme } from './prefs.js';

const FAQ = [
  ['Bell number vs. the red number on Problems?', 'The bell 🔔 counts notifications you have not seen — open it and the number goes to zero. The red number on Problems counts things that are still broken — it goes down only when they are fixed.'],
  ['How do I watch something new?', 'Tap “Add monitor”, pick what you want to watch (website, n8n workflow, backup…), fill the box marked with a red star and tap “Start watching”. The name fills itself in if you leave it blank.'],
  ['Something is red. What do I do?', 'Tap “Why?” to see the reason and, if AI is set up, a suggested fix. Once it is fixed, tap “Check again” — it turns green and the problem closes on its own. You can also tap “Mark fixed”.'],
  ['I am fixing something and do not want alerts', 'Tap ⏸ on that monitor. It stays paused (no alerts) until you tap ▶ again.'],
  ['How does a client see their status?', 'Open Clients, add the client, then assign their monitors to them. They get a private status link, their own alerts and a weekly report — never your logs or other clients.'],
  ['Where are logs, servers and settings?', 'Tap “More tools” at the bottom of the menu (or switch to Advanced below). The simple view hides expert pages so the daily screen stays clean.'],
  ['What happens when a server restarts a service on its own?', 'If auto-restart is on for a monitor, the app restarts it (only with commands you allowed), checks again, and tells you whether it worked.'],
];

export function openHelp() {
  const body = el(`<div class="help-grid">
    <button class="btn primary" data-f="tour" style="justify-self:start">${icon('compass', 16)} Take the 30-second tour</button>
    <div class="section-title">What the colours mean</div>
    <div class="help-legend">
      <div><span class="dot up"></span><span><b>Working</b> — all good</span></div>
      <div><span class="dot down"></span><span><b>Down</b> — needs you now</span></div>
      <div><span class="dot degraded"></span><span><b>Unstable</b> — failed recently</span></div>
      <div><span class="dot pending"></span><span><b>Waiting / Paused</b> — not checked</span></div>
    </div>
    <div class="section-title">Quick answers</div>
    <div class="faq">${FAQ.map(([q, a]) => `<details><summary>${q}${icon('chevron', 14, 'chev')}</summary><p>${a}</p></details>`).join('')}</div>
    <div class="section-title">Your view</div>
    <div class="help-row">
      <div class="seg" data-f="view"><button data-v="simple">Simple</button><button data-v="advanced">Advanced</button></div>
      <div class="seg" data-f="theme"><button data-v="light">${icon('sun', 14)} Light</button><button data-v="dark">${icon('moon', 14)} Dark</button></div>
    </div>
    <p class="hint" style="word-break:normal">Shortcut: press <b>?</b> anywhere to open this help.</p>
  </div>`);
  const paint = () => {
    body.querySelectorAll('[data-f=view] button').forEach((b) => b.classList.toggle('on', (b.dataset.v === 'simple') === simple()));
    body.querySelectorAll('[data-f=theme] button').forEach((b) => b.classList.toggle('on', b.dataset.v === theme()));
  };
  body.querySelectorAll('[data-f=view] button').forEach((b) => { b.onclick = () => { setSimple(b.dataset.v === 'simple'); paint(); }; });
  body.querySelectorAll('[data-f=theme] button').forEach((b) => { b.onclick = () => { setTheme(b.dataset.v); paint(); }; });
  body.querySelector('[data-f=tour]').onclick = () => { closeModal(); location.hash = '#/overview'; setTimeout(startTour, 450); };
  paint();
  openModal({ title: 'Help', body, foot: '<button class="btn" data-slot=done>Close</button>', onMount: (h) => { h.querySelector('[data-slot=done]').onclick = closeModal; } });
}
