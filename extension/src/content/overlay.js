// Shadow-DOM overlay: styles, toasts, modals, the composer picker, message toolbar, find bar, badges, audio.
(() => {
  const CS = globalThis.CS;
  if (!CS.platform) return;
  const P = CS.platform;
  const U = CS.util;

  // Page-level styles (things that must apply to the host page's own nodes).
  const pageStyle = document.createElement('style');
  pageStyle.id = 'threadkeeper-page-style';
  pageStyle.textContent = `
    .tk-collapsed{max-height:5.2em!important;overflow:hidden!important;position:relative;
      -webkit-mask-image:linear-gradient(#000 55%,transparent);mask-image:linear-gradient(#000 55%,transparent);cursor:pointer}
    ::highlight(tk-find){background:#ffe066;color:#111}
    ::highlight(tk-find-current){background:#ff9f1c;color:#111}
    .tk-flash{outline:2px solid #ff9f1c!important;outline-offset:4px;transition:outline-color 1.2s}`;
  (document.head || document.documentElement).appendChild(pageStyle);

  const host = document.createElement('div');
  host.id = 'threadkeeper-root';
  host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
  const root = host.attachShadow({ mode: 'open' });
  document.documentElement.appendChild(host);

  root.innerHTML = `<style>${CSS_TEXT()}</style>
    <div class="tk" id="tk">
      <div id="tk-toasts"></div>
      <div id="tk-picker" class="tk-card tk-picker" hidden></div>
      <div id="tk-msgbar" class="tk-msgbar" hidden>
        <button data-mb="bookmark" title="Bookmark this message">★</button>
        <button data-mb="copy" title="Copy">⧉</button>
        <button data-mb="collapse" title="Collapse / expand">↕</button>
        <button data-mb="speak" title="Read aloud">🔊</button>
      </div>
      <div id="tk-find" class="tk-card tk-find" hidden>
        <input id="tk-find-input" placeholder="Find in chat…" />
        <span id="tk-find-count">0/0</span>
        <button data-find="prev" title="Previous (Shift+Enter)">↑</button>
        <button data-find="next" title="Next (Enter)">↓</button>
        <button data-find="close" title="Close (Esc)">✕</button>
      </div>
      <div id="tk-badge" class="tk-badge" hidden></div>
      <div id="tk-modal-wrap" class="tk-modal-wrap" hidden></div>
    </div>`;
  const $ = (s) => root.querySelector(s);

  const overlay = (CS.overlay = { host, root, $ });

  // ---------- theme ----------
  overlay.applyTheme = (settings) => {
    const tk = $('#tk');
    tk.style.setProperty('--accent', settings?.accent || '#7c5cff');
    const bg = getComputedStyle(document.body || document.documentElement).backgroundColor;
    let lum = U.luminance(bg);
    if (lum === null) lum = U.luminance(getComputedStyle(document.documentElement).backgroundColor);
    const dark = lum === null ? matchMedia('(prefers-color-scheme: dark)').matches : lum < 0.5;
    tk.dataset.theme = dark ? 'dark' : 'light';
  };

  // ---------- toasts ----------
  overlay.toast = (msg, { actions = [], timeout = 3500 } = {}) => {
    const el = document.createElement('div');
    el.className = 'tk-toast';
    el.innerHTML = `<span>${U.esc(msg)}</span>`;
    for (const a of actions) {
      const b = document.createElement('button');
      b.textContent = a.label;
      b.onclick = () => {
        a.onClick();
        if (!a.keepOpen) el.remove();
      };
      el.appendChild(b);
    }
    $('#tk-toasts').appendChild(el);
    if (timeout) setTimeout(() => el.remove(), timeout);
    return el;
  };

  // ---------- modal ----------
  overlay.modal = ({ title, body, submitLabel = 'Save', onSubmit, wide = false }) => {
    const wrap = $('#tk-modal-wrap');
    wrap.hidden = false;
    wrap.innerHTML = `<form class="tk-card tk-modal ${wide ? 'wide' : ''}">
        <div class="tk-modal-head"><b>${U.esc(title)}</b><button type="button" data-close>✕</button></div>
        <div class="tk-modal-body">${body}</div>
        <div class="tk-modal-foot"><button type="button" class="ghost" data-close>Cancel</button>
        ${onSubmit ? `<button type="submit" class="primary">${U.esc(submitLabel)}</button>` : ''}</div></form>`;
    const form = wrap.querySelector('form');
    const close = () => {
      wrap.hidden = true;
      wrap.innerHTML = '';
    };
    form.querySelectorAll('[data-close]').forEach((b) => (b.onclick = close));
    wrap.onmousedown = (e) => e.target === wrap && close();
    form.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') close();
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form).entries());
      if ((await onSubmit?.(data, form)) !== false) close();
    };
    setTimeout(() => form.querySelector('input,textarea,select')?.focus(), 30);
    return { form, close };
  };

  // Ask for values of {{placeholders}}. Resolves to filled text, or null if cancelled.
  overlay.fillPlaceholders = (body, title = 'Fill in the prompt') => {
    const vars = U.placeholders(body);
    if (!vars.length) return Promise.resolve(body);
    return new Promise((resolve) => {
      let done = false;
      const fields = vars
        .map(
          (v, i) => `<label>${U.esc(v.name.replace(/_/g, ' '))}
          <textarea name="v${i}" rows="${/text|code|notes|data|error|schema|tasks|description/i.test(v.name) ? 4 : 1}">${U.esc(v.def)}</textarea></label>`
        )
        .join('');
      const m = overlay.modal({
        title,
        body: fields + `<p class="muted">Ctrl/⌘+Enter to insert</p>`,
        submitLabel: 'Insert',
        onSubmit: (data) => {
          done = true;
          const vals = {};
          vars.forEach((v, i) => (vals[v.name] = data[`v${i}`]));
          resolve(U.fill(body, vals));
        },
      });
      m.form.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) m.form.requestSubmit();
      });
      const obs = new MutationObserver(() => {
        if (!m.form.isConnected) {
          obs.disconnect();
          if (!done) resolve(null);
        }
      });
      obs.observe(root, { childList: true, subtree: true });
    });
  };

  // ---------- composer picker (// prompts, .. chains, @@ mentions) ----------
  const picker = { open: false, items: [], idx: 0, onPick: null };
  overlay.openPicker = ({ title, items, onPick, empty = 'No matches' }) => {
    const el = $('#tk-picker');
    picker.open = true;
    picker.items = items;
    picker.idx = 0;
    picker.onPick = onPick;
    el.hidden = false;
    const render = () => {
      el.innerHTML =
        `<div class="tk-picker-head">${U.esc(title)} <span class="muted">↑↓ · Enter · Esc</span></div>` +
        (items.length
          ? items
              .slice(0, 50)
              .map(
                (it, i) =>
                  `<div class="tk-picker-item ${i === picker.idx ? 'sel' : ''}" data-i="${i}"><div>${U.esc(it.label)}</div>${
                    it.sub ? `<div class="muted small">${U.esc(it.sub)}</div>` : ''
                  }</div>`
              )
              .join('')
          : `<div class="tk-picker-empty muted">${U.esc(empty)}</div>`);
      el.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
    };
    picker.render = render;
    render();
    el.onmousedown = (e) => {
      const it = e.target.closest('[data-i]');
      if (!it) return;
      e.preventDefault();
      pick(Number(it.dataset.i));
    };
    const c = P.composer();
    if (c) {
      const r = c.getBoundingClientRect();
      el.style.left = `${Math.max(8, r.left)}px`;
      el.style.width = `${Math.min(520, Math.max(320, r.width))}px`;
      el.style.bottom = `${Math.max(8, innerHeight - r.top + 8)}px`;
    }
  };
  overlay.closePicker = () => {
    picker.open = false;
    $('#tk-picker').hidden = true;
  };
  const pick = (i) => {
    const it = picker.items[i];
    overlay.closePicker();
    if (it) picker.onPick(it);
  };
  window.addEventListener(
    'keydown',
    (e) => {
      if (!picker.open) return;
      const n = Math.min(picker.items.length, 50);
      const keys = { ArrowDown: 1, ArrowUp: -1 };
      if (e.key in keys && n) picker.idx = (picker.idx + keys[e.key] + n) % n;
      else if ((e.key === 'Enter' || e.key === 'Tab') && n && !e.shiftKey) pick(picker.idx);
      else if (e.key === 'Escape') overlay.closePicker();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (picker.open) picker.render();
    },
    true
  );

  // ---------- message hover toolbar ----------
  let hoverMsg = null;
  const msgbar = $('#tk-msgbar');
  const placeMsgbar = U.debounce(() => {
    if (!hoverMsg || !hoverMsg.el.isConnected) return (msgbar.hidden = true);
    const r = hoverMsg.el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) return (msgbar.hidden = true);
    msgbar.hidden = false;
    msgbar.style.top = `${Math.max(6, r.top + 2)}px`;
    msgbar.style.left = `${Math.min(innerWidth - 150, r.right - 140)}px`;
    msgbar.querySelector('[data-mb="bookmark"]').hidden = hoverMsg.role !== 'assistant' && hoverMsg.role !== 'user';
  }, 40);
  document.addEventListener(
    'mouseover',
    (e) => {
      if (e.composedPath().includes(host)) return;
      const nodes = P.messageNodes();
      const found = nodes.find((m) => m.el.contains(e.target));
      if (found) {
        hoverMsg = { ...found, index: nodes.indexOf(found) };
        placeMsgbar();
      }
    },
    { passive: true }
  );
  addEventListener('scroll', () => (msgbar.hidden = true), { capture: true, passive: true });
  msgbar.onclick = async (e) => {
    const act = e.target.closest('[data-mb]')?.dataset.mb;
    if (!act || !hoverMsg) return;
    const text = P.textOf(hoverMsg.el);
    if (act === 'copy') {
      await navigator.clipboard.writeText(text);
      overlay.toast('Copied');
    } else if (act === 'collapse') hoverMsg.el.classList.toggle('tk-collapsed');
    else if (act === 'speak') overlay.speak(text);
    else if (act === 'bookmark') overlay.addBookmark(hoverMsg, text);
  };
  document.addEventListener(
    'click',
    (e) => {
      const c = e.target.closest?.('.tk-collapsed');
      if (c) {
        c.classList.remove('tk-collapsed');
        e.preventDefault();
      }
    },
    true
  );

  overlay.addBookmark = async (msg, text) => {
    const key = CS.chat.key();
    if (!key) return overlay.toast('Send a message first so this chat has a permanent link.');
    const bm = {
      id: U.uid(),
      chatKey: key,
      platform: P.id,
      title: P.title(),
      url: P.url(),
      role: msg.role,
      text: text.slice(0, 4000),
      msgIndex: msg.index,
      color: CS.BOOKMARK_COLORS[0],
      note: '',
      createdAt: Date.now(),
    };
    await CS.store.update('bookmarks', (b) => [bm, ...b]);
    overlay.toast('Message bookmarked', { actions: [{ label: 'Add note', onClick: () => CS.panel.editBookmark(bm.id) }] });
  };

  overlay.collapseAll = () => {
    const nodes = P.messageNodes();
    const anyOpen = nodes.some((m) => !m.el.classList.contains('tk-collapsed'));
    nodes.forEach((m) => m.el.classList.toggle('tk-collapsed', anyOpen));
    overlay.toast(anyOpen ? 'Collapsed all messages' : 'Expanded all messages');
  };

  overlay.scrollToMessage = (index) => {
    const m = P.messageNodes()[index];
    if (!m) return false;
    m.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    m.el.classList.add('tk-flash');
    setTimeout(() => m.el.classList.remove('tk-flash'), 1600);
    return true;
  };

  // ---------- find in chat (CSS Custom Highlight API; no DOM changes) ----------
  const find = { ranges: [], idx: 0 };
  const findBox = $('#tk-find');
  const findInput = $('#tk-find-input');
  const runFind = () => {
    const q = findInput.value.trim().toLowerCase();
    find.ranges = [];
    find.idx = 0;
    if (q.length >= 1) {
      for (const { el } of P.messageNodes()) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const t = node.nodeValue.toLowerCase();
          let i = t.indexOf(q);
          while (i !== -1) {
            const r = new Range();
            r.setStart(node, i);
            r.setEnd(node, i + q.length);
            find.ranges.push(r);
            i = t.indexOf(q, i + q.length);
          }
        }
      }
    }
    paintFind();
  };
  const paintFind = () => {
    if (!globalThis.CSS?.highlights) return;
    CSS.highlights.set('tk-find', new Highlight(...find.ranges));
    const cur = find.ranges[find.idx];
    CSS.highlights.set('tk-find-current', cur ? new Highlight(cur) : new Highlight());
    $('#tk-find-count').textContent = `${find.ranges.length ? find.idx + 1 : 0}/${find.ranges.length}`;
    if (cur) {
      const r = cur.getBoundingClientRect();
      if (r.top < 80 || r.bottom > innerHeight - 120) {
        const sc = cur.startContainer.parentElement;
        sc?.scrollIntoView({ block: 'center' });
      }
    }
  };
  const stepFind = (d) => {
    if (!find.ranges.length) return;
    find.idx = (find.idx + d + find.ranges.length) % find.ranges.length;
    paintFind();
  };
  overlay.openFind = () => {
    findBox.hidden = false;
    const sel = String(getSelection() || '').trim();
    if (sel && sel.length < 80) findInput.value = sel;
    findInput.focus();
    findInput.select();
    runFind();
  };
  overlay.closeFind = () => {
    findBox.hidden = true;
    CSS.highlights?.delete('tk-find');
    CSS.highlights?.delete('tk-find-current');
  };
  findInput.addEventListener('input', U.debounce(runFind, 120));
  findInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') stepFind(e.shiftKey ? -1 : 1);
    if (e.key === 'Escape') overlay.closeFind();
  });
  findBox.onclick = (e) => {
    const a = e.target.closest('[data-find]')?.dataset.find;
    if (a === 'next') stepFind(1);
    if (a === 'prev') stepFind(-1);
    if (a === 'close') overlay.closeFind();
  };

  // ---------- composer badge: word counter + context meter ----------
  overlay.updateBadge = (settings) => {
    const badge = $('#tk-badge');
    const c = P.composer();
    if (!c || picker.open || (!settings.wordCounter && !settings.contextMeter)) return (badge.hidden = true);
    const r = c.getBoundingClientRect();
    if (!r.width) return (badge.hidden = true);
    const text = P.getComposerText();
    const parts = [];
    if (settings.wordCounter) {
      const words = (text.match(/\S+/g) || []).length;
      parts.push(`${words} words · ${text.length} chars`);
    }
    if (settings.contextMeter) {
      const chatChars = P.messageNodes().reduce((n, m) => n + (m.el.innerText || '').length, 0);
      const used = U.estTokens(' '.repeat(chatChars)) + U.estTokens(text);
      const max = settings.contextWindows[P.id] || 128000;
      const pct = Math.min(100, Math.round((used / max) * 100));
      const lvl = pct > 85 ? 'hi' : pct > 60 ? 'mid' : 'lo';
      parts.push(
        `<span class="meter ${lvl}" title="Rough estimate: ~${used.toLocaleString()} of ${max.toLocaleString()} tokens. Set the window size in Settings."><i style="width:${pct}%"></i></span> ~${pct}% context`
      );
    }
    badge.innerHTML = parts.join(' <span class="sep">|</span> ');
    badge.hidden = false;
    badge.style.left = `${r.left + 4}px`;
    badge.style.top = `${Math.max(4, r.top - 26)}px`;
  };

  // ---------- audio ----------
  let actx;
  overlay.chime = (type = 'chime') => {
    try {
      actx ||= new AudioContext();
      const seq = { chime: [880, 1320], ping: [1200], soft: [520, 660], triple: [700, 900, 1100] }[type] || [880, 1320];
      seq.forEach((f, i) => {
        const o = actx.createOscillator();
        const g = actx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        const t = actx.currentTime + i * 0.13;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
        o.connect(g).connect(actx.destination);
        o.start(t);
        o.stop(t + 0.4);
      });
    } catch {}
  };

  overlay.speak = async (text) => {
    if (speechSynthesis.speaking) {
      speechSynthesis.cancel();
      return overlay.toast('Stopped reading');
    }
    const s = await CS.store.get('settings');
    const u = new SpeechSynthesisUtterance(text.slice(0, 30000));
    const voice = speechSynthesis.getVoices().find((v) => v.name === s.voice);
    if (voice) u.voice = voice;
    u.rate = Number(s.speechRate) || 1;
    speechSynthesis.speak(u);
    overlay.toast('Reading aloud… run again to stop');
  };

  overlay.speakLast = () => {
    const last = P.messageNodes().filter((m) => m.role === 'assistant').at(-1);
    if (!last) return overlay.toast('No reply to read yet.');
    overlay.speak(P.textOf(last.el));
  };

  function CSS_TEXT() {
    return `
:host{all:initial}
.tk{--accent:#7c5cff;--bg:#ffffff;--bg2:#f5f5f7;--fg:#18181b;--muted:#71717a;--line:#e4e4e7;--shadow:0 12px 40px rgba(0,0,0,.18);
  font:13px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg)}
.tk[data-theme=dark]{--bg:#1f1f23;--bg2:#2a2a30;--fg:#ececf1;--muted:#a1a1aa;--line:#3a3a42;--shadow:0 12px 40px rgba(0,0,0,.5)}
.tk *{box-sizing:border-box}
.tk [hidden]{display:none!important}
.tk button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
.tk input,.tk textarea,.tk select{font:inherit;color:var(--fg);background:var(--bg2);border:1px solid var(--line);border-radius:8px;padding:6px 8px;width:100%;outline:none}
.tk input:focus,.tk textarea:focus,.tk select:focus{border-color:var(--accent)}
.tk textarea{resize:vertical}
.tk input[type=checkbox]{width:auto}
.muted{color:var(--muted)}.small{font-size:11.5px}
mark{background:color-mix(in srgb,var(--accent) 35%,transparent);color:inherit;border-radius:2px}
.tk-card{pointer-events:auto;background:var(--bg);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow)}
.primary{background:var(--accent)!important;color:#fff!important;border-radius:8px;padding:6px 12px;font-weight:600}
.ghost{border:1px solid var(--line)!important;border-radius:8px;padding:6px 12px}
#tk-toasts{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);display:flex;flex-direction:column;gap:8px;align-items:center}
.tk-toast{pointer-events:auto;background:#18181b;color:#fff;padding:8px 14px;border-radius:10px;box-shadow:var(--shadow);display:flex;gap:10px;align-items:center;max-width:520px}
.tk-toast button{color:var(--accent);font-weight:600;filter:brightness(1.4)}
.tk-picker{position:fixed;max-height:320px;overflow:auto;padding:4px}
.tk-picker-head{padding:6px 10px;font-weight:600;display:flex;justify-content:space-between;font-size:12px}
.tk-picker-item{padding:7px 10px;border-radius:8px;cursor:pointer}
.tk-picker-item.sel,.tk-picker-item:hover{background:color-mix(in srgb,var(--accent) 16%,transparent)}
.tk-picker-empty{padding:10px}
.tk-msgbar{position:fixed;pointer-events:auto;display:flex;gap:2px;background:var(--bg);border:1px solid var(--line);border-radius:8px;box-shadow:var(--shadow);padding:2px}
.tk-msgbar button{width:30px;height:26px;border-radius:6px;font-size:13px}
.tk-msgbar button:hover{background:var(--bg2)}
.tk-find{position:fixed;top:14px;right:18px;display:flex;align-items:center;gap:6px;padding:6px 8px;width:340px}
.tk-find span{color:var(--muted);font-size:12px;min-width:44px;text-align:center}
.tk-find button{width:26px;height:26px;border-radius:6px}.tk-find button:hover{background:var(--bg2)}
.tk-badge{position:fixed;pointer-events:none;font-size:11px;color:var(--muted);background:var(--bg);border:1px solid var(--line);border-radius:999px;padding:2px 10px;display:flex;align-items:center;gap:6px;opacity:.92}
.tk-badge .sep{opacity:.4}
.meter{display:inline-block;width:46px;height:5px;border-radius:9px;background:var(--line);overflow:hidden;vertical-align:middle}
.meter i{display:block;height:100%;background:#22c55e}.meter.mid i{background:#f59e0b}.meter.hi i{background:#e5484d}
.tk-modal-wrap{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;pointer-events:auto}
.tk-modal{width:440px;max-width:calc(100vw - 32px);max-height:calc(100vh - 60px);display:flex;flex-direction:column}
.tk-modal.wide{width:640px}
.tk-modal-head{display:flex;justify-content:space-between;align-items:center;padding:12px 14px;border-bottom:1px solid var(--line)}
.tk-modal-body{padding:12px 14px;overflow:auto;display:flex;flex-direction:column;gap:10px}
.tk-modal-body label{display:flex;flex-direction:column;gap:4px;font-weight:500}
.tk-modal-foot{display:flex;justify-content:flex-end;gap:8px;padding:10px 14px;border-top:1px solid var(--line)}
.swatches{display:flex;gap:6px;flex-wrap:wrap}
.swatches label{flex-direction:row!important}
.swatches input{display:none}
.swatches span{width:22px;height:22px;border-radius:50%;display:block;border:2px solid transparent;cursor:pointer}
.swatches input:checked+span{border-color:var(--fg)}
${CS.PANEL_CSS || ''}`;
  }
})();
