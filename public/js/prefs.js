/** Per-browser preferences: theme, simple/advanced view, tour progress. Storage can throw (private mode), so every access is guarded. */
const get = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* not saved, still applied */ } };
const listeners = new Set();
export const onPrefs = (fn) => listeners.add(fn);
const emit = (what) => listeners.forEach((fn) => fn(what));

export const theme = () => document.documentElement.dataset.theme || 'dark';
export function setTheme(t) {
  document.body.classList.add('theme-swap');
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = t === 'light' ? '#f4f6fb' : '#0b1220';
  set('wm-theme', t);
  setTimeout(() => document.body.classList.remove('theme-swap'), 400);
  emit('theme');
}
export const toggleTheme = () => setTheme(theme() === 'light' ? 'dark' : 'light');

/** Simple view (default) hides the expert pages and panels until asked for. */
export const simple = () => get('wm-view', 'simple') === 'simple';
export function setSimple(on, quiet = false) { set('wm-view', on ? 'simple' : 'advanced'); if (!quiet) emit('view'); }

export const tourDone = () => get('wm-tour', '') === 'done';
export const setTourDone = () => set('wm-tour', 'done');

/** A CSS variable's current value, for Chart.js which cannot read var(). */
export const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
