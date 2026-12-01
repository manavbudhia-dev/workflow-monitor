(async () => {
  const CS = globalThis.CS;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  let settings = await CS.store.get('settings');

  const flash = () => {
    $('#saved').classList.add('show');
    clearTimeout(flash.t);
    flash.t = setTimeout(() => $('#saved').classList.remove('show'), 900);
  };
  const save = async (fn) => {
    settings = await CS.store.update('settings', (s) => (fn(s), s));
    flash();
  };

  // General toggles
  const toggles = [
    ['launcher', 'Show the floating launcher button'],
    ['wordCounter', 'Word and character counter above the chat box'],
    ['contextMeter', 'Context window meter'],
    ['sound', 'Play a sound when a reply finishes'],
    ['smartTags', 'Smart tags (auto-categorize chats)'],
    ['indexChats', 'Index chats locally for search and @@ mentions'],
  ];
  $('#general').innerHTML =
    toggles.map(([k, l]) => `<label class="opt"><span>${l}</span><input type="checkbox" class="switch" data-k="${k}" ${settings[k] ? 'checked' : ''}></label>`).join('') +
    Object.entries(CS.PLATFORMS)
      .map(([id, p]) => `<label class="opt"><span><span class="dot" style="background:${p.color}"></span>Enable on ${p.name}</span><input type="checkbox" class="switch" data-p="${id}" ${settings.platforms[id] !== false ? 'checked' : ''}></label>`)
      .join('') +
    `<div class="opt"><span>Max characters inserted by @@ mention</span><input type="number" min="500" step="500" data-n="mentionMaxChars" value="${settings.mentionMaxChars}"></div>
     <div class="opt"><span>Max characters in "continue on another AI"</span><input type="number" min="1000" step="1000" data-n="handoffMaxChars" value="${settings.handoffMaxChars}"></div>`;
  $('#general').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.k) save((s) => (s[t.dataset.k] = t.checked));
    if (t.dataset.p) save((s) => (s.platforms[t.dataset.p] = t.checked));
    if (t.dataset.n) save((s) => (s[t.dataset.n] = Math.max(500, Number(t.value) || 0)));
  });

  // Accent
  for (const c of CS.ACCENTS) {
    const b = document.createElement('button');
    b.className = 'sw' + (c === settings.accent ? ' on' : '');
    b.style.background = c;
    b.onclick = () => {
      save((s) => (s.accent = c));
      document.querySelectorAll('#accents .sw').forEach((x) => x.classList.toggle('on', x === b));
    };
    $('#accents').appendChild(b);
  }

  // Context windows
  $('#ctx').innerHTML = Object.entries(CS.PLATFORMS)
    .map(([id, p]) => `<div class="opt"><span>${p.name}</span><input type="number" min="1000" step="1000" data-c="${id}" value="${settings.contextWindows[id]}"></div>`)
    .join('');
  $('#ctx').addEventListener('change', (e) => save((s) => (s.contextWindows[e.target.dataset.c] = Math.max(1000, Number(e.target.value) || 128000))));

  // Voice
  const fillVoices = () => {
    const voices = speechSynthesis.getVoices();
    $('#voice').innerHTML = `<option value="">System default</option>` + voices.map((v) => `<option ${v.name === settings.voice ? 'selected' : ''}>${esc(v.name)}</option>`).join('');
  };
  fillVoices();
  speechSynthesis.onvoiceschanged = fillVoices;
  $('#voice').onchange = (e) => save((s) => (s.voice = e.target.value));
  $('#rate').value = settings.speechRate;
  $('#rate').onchange = (e) => save((s) => (s.speechRate = Number(e.target.value)));
  $('#soundType').value = settings.soundType;
  $('#soundType').onchange = (e) => save((s) => (s.soundType = e.target.value));
  $('#testSound').onclick = () => {
    const ctx = new AudioContext();
    const seq = { chime: [880, 1320], ping: [1200], soft: [520, 660], triple: [700, 900, 1100] }[$('#soundType').value];
    seq.forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      const t = ctx.currentTime + i * 0.13;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.4);
    });
  };

  // Smart tag rules
  let rules = await CS.store.get('tagRules');
  const drawRules = () => {
    $('#rules').innerHTML =
      `<div class="rule muted small"><span>Tag</span><span>Keywords (comma separated)</span><span>Min hits</span><span></span></div>` +
      rules
        .map(
          (r, i) => `<div class="rule" data-i="${i}"><input data-f="tag" value="${esc(r.tag)}"><input data-f="keywords" value="${esc(r.keywords.join(', '))}">
          <input data-f="minHits" type="number" min="1" value="${r.minHits || 2}"><button class="btn" data-del="${i}">✕</button></div>`
        )
        .join('');
  };
  const saveRules = async () => {
    await CS.store.set('tagRules', rules);
    flash();
  };
  drawRules();
  $('#rules').addEventListener('change', (e) => {
    const i = Number(e.target.closest('.rule').dataset.i);
    const f = e.target.dataset.f;
    if (f === 'keywords') rules[i].keywords = e.target.value.split(',').map((k) => k.trim().toLowerCase()).filter(Boolean);
    else if (f === 'minHits') rules[i].minHits = Math.max(1, Number(e.target.value) || 2);
    else rules[i].tag = e.target.value.trim().toLowerCase();
    saveRules();
  });
  $('#rules').addEventListener('click', (e) => {
    if (e.target.dataset.del === undefined) return;
    rules.splice(Number(e.target.dataset.del), 1);
    drawRules();
    saveRules();
  });
  $('#addRule').onclick = () => {
    rules.push({ id: Math.random().toString(36).slice(2), tag: 'new tag', keywords: [], minHits: 2 });
    drawRules();
  };

  // Backup
  const usage = async () => {
    const bytes = await chrome.storage.local.getBytesInUse(null);
    const all = await chrome.storage.local.get(null);
    const n = Object.keys(all).filter((k) => k.startsWith('content:')).length;
    $('#usage').textContent = `${n} chats in the search index · ${(bytes / 1024 / 1024).toFixed(2)} MB used`;
  };
  usage();
  const doExport = async (withContent) => {
    const all = await chrome.storage.local.get(null);
    const data = Object.fromEntries(Object.entries(all).filter(([k]) => (withContent || !k.startsWith('content:')) && !['handoff', 'printJob', 'pendingJump'].includes(k)));
    const blob = new Blob([JSON.stringify({ app: 'threadkeeper', version: 1, exportedAt: new Date().toISOString(), data }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `threadkeeper-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  $('#export').onclick = () => doExport(true);
  $('#exportLite').onclick = () => doExport(false);
  $('#import').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      if (json.app !== 'threadkeeper' || typeof json.data !== 'object') throw new Error('Not a Threadkeeper backup file.');
      if (!confirm('Replace all current Threadkeeper data with this backup?')) return;
      await chrome.storage.local.clear();
      await chrome.storage.local.set(json.data);
      alert('Backup imported.');
      location.reload();
    } catch (err) {
      alert(`Import failed: ${err.message}`);
    }
  };
  $('#clearIndex').onclick = async () => {
    if (!confirm('Delete the local search index? Folders, prompts and bookmarks are kept.')) return;
    const all = await chrome.storage.local.get(null);
    await chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('content:')));
    usage();
  };
  $('#reset').onclick = async () => {
    if (!confirm('Delete ALL Threadkeeper data (folders, prompts, bookmarks, settings, index)? This cannot be undone.')) return;
    await chrome.storage.local.clear();
    location.reload();
  };
})();
