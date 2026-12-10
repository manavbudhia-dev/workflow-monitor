// Runs before the stylesheet paints (plain script, not a module) so a light-theme user never sees a dark flash.
(function () {
  var t = null;
  try { t = localStorage.getItem('wm-theme'); } catch (e) { /* private mode */ }
  if (t !== 'light' && t !== 'dark') t = window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  var m = document.querySelector('meta[name=theme-color]');
  if (m) m.content = t === 'light' ? '#f4f6fb' : '#0b1220';
})();
