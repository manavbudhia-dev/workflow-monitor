(() => {
  const CS = (globalThis.CS = globalThis.CS || {});
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  CS.util = {
    uid: () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4),
    esc: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    debounce(fn, ms) {
      let t;
      return (...a) => {
        clearTimeout(t);
        t = setTimeout(() => fn(...a), ms);
      };
    },
    download(filename, content, mime = 'text/plain') {
      const blob = new Blob([content], { type: `${mime};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      document.documentElement.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    },
    slug: (s) => (s || 'chat').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'chat',
    estTokens: (s) => Math.ceil((s || '').length / 4),
    today: () => new Date().toISOString().slice(0, 10),
    ago(ts) {
      if (!ts) return '';
      const s = Math.round((Date.now() - ts) / 1000);
      if (s < 60) return 'just now';
      if (s < 3600) return `${Math.round(s / 60)}m ago`;
      if (s < 86400) return `${Math.round(s / 3600)}h ago`;
      if (s < 86400 * 30) return `${Math.round(s / 86400)}d ago`;
      return new Date(ts).toLocaleDateString();
    },
    // Find {{name}} / {{name:default}} placeholders in order of first appearance.
    placeholders(body) {
      const seen = new Map();
      for (const m of String(body).matchAll(/\{\{\s*([\w .-]+?)\s*(?::([^}]*))?\}\}/g)) {
        if (!seen.has(m[1])) seen.set(m[1], m[2] ?? '');
      }
      return [...seen].map(([name, def]) => ({ name, def }));
    },
    fill(body, values) {
      return String(body).replace(/\{\{\s*([\w .-]+?)\s*(?::([^}]*))?\}\}/g, (_, n, d) => values[n] ?? d ?? '');
    },
    highlight(text, terms) {
      let html = CS.util.esc(text);
      for (const t of terms) {
        if (!t) continue;
        const re = new RegExp(CS.util.esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
        html = html.replace(re, (m) => `<mark>${m}</mark>`);
      }
      return html;
    },
    luminance(color) {
      const m = String(color).match(/\d+(\.\d+)?/g);
      if (!m || m.length < 3) return 1;
      if (m.length >= 4 && Number(m[3]) === 0) return null; // transparent
      const [r, g, b] = m.slice(0, 3).map(Number);
      return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    },
  };
})();
