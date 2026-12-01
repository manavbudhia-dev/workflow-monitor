// Chat-box integrations: // saved prompts, .. prompt chains, @@ context mentions, chain runner, command palette.
(() => {
  const CS = globalThis.CS;
  if (!CS.platform) return;
  const P = CS.platform;
  const U = CS.util;
  const O = CS.overlay;

  let suppress = false; // ignore input events we cause ourselves
  let chainRun = null;

  const composer = (CS.composer = {
    // Insert a prompt body (asking for {{variables}} first). Replaces `base` text, or appends to the composer.
    async insertPrompt(body, { base = null, replace = true, title } = {}) {
      const filled = await O.fillPlaceholders(body, title);
      if (filled == null) return;
      suppress = true;
      if (base !== null) P.setComposerText(base + filled);
      else if (replace) P.setComposerText(filled);
      else {
        const cur = P.getComposerText();
        P.setComposerText(cur ? `${cur}${/\s$/.test(cur) ? '' : '\n\n'}${filled}` : filled);
      }
      setTimeout(() => (suppress = false), 50);
      if (!P.composer()) {
        await navigator.clipboard.writeText(filled);
        O.toast('Chat box not found. Prompt copied to clipboard.');
      }
    },

    async runChain(chain) {
      if (chainRun) return O.toast('A chain is already running.');
      // Ask for all variables across all steps once.
      const joined = chain.steps.join('\n␞\n');
      const filled = await O.fillPlaceholders(joined, `Run chain: ${chain.title}`);
      if (filled == null) return;
      const steps = filled.split('\n␞\n');
      chainRun = { stop: false };
      const t = O.toast('', { timeout: 0, actions: [{ label: 'Stop', keepOpen: true, onClick: () => (chainRun.stop = true) }] });
      const label = t.querySelector('span');
      try {
        for (let i = 0; i < steps.length; i++) {
          if (chainRun.stop) break;
          label.textContent = `Chain "${chain.title}": step ${i + 1}/${steps.length}`;
          while (P.isGenerating() && !chainRun.stop) await U.sleep(400);
          suppress = true;
          P.setComposerText(steps[i]);
          suppress = false;
          await U.sleep(350);
          if (!(await P.send())) throw new Error('Could not find the send button.');
          await P.waitForReply();
        }
        O.toast(chainRun.stop ? 'Chain stopped' : `Chain "${chain.title}" finished`);
      } catch (err) {
        O.toast(`Chain stopped: ${err.message}`);
      } finally {
        t.remove();
        chainRun = null;
      }
    },

    async openPalette() {
      const s = await CS.store.get('settings');
      const prompts = await CS.store.get('prompts');
      const chains = await CS.store.get('chains');
      const others = Object.keys(CS.PLATFORMS).filter((p) => p !== P.id);
      const cmds = [
        { label: 'Open panel: Chats & folders', run: () => CS.panel.open('chats') },
        { label: 'Search all chats', run: () => CS.panel.open('search') },
        { label: 'Open prompts', run: () => CS.panel.open('prompts') },
        { label: 'Open bookmarks', run: () => CS.panel.open('bookmarks') },
        { label: 'Find in this chat', run: () => O.openFind() },
        { label: 'Collapse / expand all messages', run: () => O.collapseAll() },
        { label: 'Read last reply aloud', run: () => O.speakLast() },
        ...['md', 'txt', 'json', 'html', 'pdf'].map((f) => ({ label: `Export this chat as ${f.toUpperCase()}`, run: () => CS.chat.exportChat(f) })),
        ...others.map((p) => ({ label: `Continue this chat on ${CS.PLATFORMS[p].name}`, run: () => CS.chat.handoff(p) })),
        { label: 'Pin / unpin this chat', run: () => togglePin() },
        { label: `Toggle sound when replies finish (now ${s.sound ? 'on' : 'off'})`, run: () => CS.store.update('settings', (x) => ((x.sound = !x.sound), x)) },
        { label: 'Open settings', run: () => chrome.runtime.sendMessage({ type: 'openTab', url: 'options/options.html' }) },
        ...prompts.map((p) => ({ label: `Prompt: ${p.title}`, sub: p.body.slice(0, 90), run: () => composer.insertPrompt(p.body, { replace: false }) })),
        ...chains.map((c) => ({ label: `Run chain: ${c.title}`, sub: `${c.steps.length} steps`, run: () => composer.runChain(c) })),
      ];
      O.modal({ title: 'Command palette', body: `<input id="tk-pal" placeholder="Type a command…" autocomplete="off"><div id="tk-pal-list"></div>` });
      const input = O.$('#tk-pal');
      const list = O.$('#tk-pal-list');
      let idx = 0;
      let shown = cmds;
      const draw = () => {
        list.innerHTML = shown
          .slice(0, 40)
          .map((c, i) => `<div class="tk-picker-item ${i === idx ? 'sel' : ''}" data-i="${i}"><div>${U.esc(c.label)}</div>${c.sub ? `<div class="muted small">${U.esc(c.sub)}</div>` : ''}</div>`)
          .join('') || '<div class="muted" style="padding:8px">No matching command</div>';
        list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
      };
      const exec = (c) => {
        O.$('#tk-modal-wrap').hidden = true;
        O.$('#tk-modal-wrap').innerHTML = '';
        c?.run();
      };
      input.oninput = () => {
        const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
        shown = cmds.filter((c) => words.every((w) => (c.label + ' ' + (c.sub || '')).toLowerCase().includes(w)));
        idx = 0;
        draw();
      };
      input.onkeydown = (e) => {
        if (e.key === 'ArrowDown') idx = Math.min(idx + 1, Math.min(shown.length, 40) - 1);
        else if (e.key === 'ArrowUp') idx = Math.max(idx - 1, 0);
        else if (e.key === 'Enter') return e.preventDefault(), exec(shown[idx]);
        else return;
        e.preventDefault();
        draw();
      };
      list.onclick = (e) => {
        const it = e.target.closest('[data-i]');
        if (it) exec(shown[Number(it.dataset.i)]);
      };
      draw();
      input.focus();
    },
  });

  async function togglePin() {
    const key = CS.chat.key();
    if (!key) return O.toast('Open a saved chat first.');
    await CS.store.update('chats', (chats) => {
      chats[key] ||= { key, platform: P.id, title: P.title(), url: P.url(), tags: [], autoTags: [], folderId: null, pinned: false, createdAt: Date.now(), updatedAt: Date.now() };
      chats[key].pinned = !chats[key].pinned;
      O.toast(chats[key].pinned ? 'Pinned' : 'Unpinned');
      return chats;
    });
    CS.panel.refresh();
  }

  // ---------- trigger detection ----------
  const onInput = U.debounce(async () => {
    if (suppress) return;
    const text = P.getComposerText();
    let m;
    if ((m = text.match(/(^|\s)\/\/([^\s/]*)$/))) return showPrompts(text, m);
    if ((m = text.match(/^\.\.([^\s.]*)$/))) return showChains(m[1]);
    if ((m = text.match(/(^|\s)@@([^\n@]{0,40})$/))) return showMentions(text, m);
    O.closePicker();
  }, 60);

  document.addEventListener(
    'input',
    (e) => {
      const c = P.composer();
      if (c && (c === e.target || c.contains(e.target))) onInput();
    },
    true
  );

  const baseOf = (text, m) => text.slice(0, m.index) + m[1];

  async function showPrompts(text, m) {
    const q = m[2].toLowerCase();
    const prompts = await CS.store.get('prompts');
    const lib = CS.LIBRARY.map((l) => ({ ...l, lib: true }));
    const items = [...prompts, ...lib]
      .filter((p) => !q || (p.title + ' ' + (p.tags || []).join(' ') + ' ' + (p.cat || '')).toLowerCase().includes(q))
      .map((p) => ({ label: p.title, sub: (p.lib ? `Library · ${p.cat} · ` : '') + p.body.replace(/\s+/g, ' ').slice(0, 90), p }));
    O.openPicker({
      title: 'Insert prompt',
      items,
      empty: 'No prompt matches. Add prompts in the Threadkeeper panel.',
      onPick: (it) => composer.insertPrompt(it.p.body, { base: baseOf(text, m), title: it.p.title }),
    });
  }

  async function showChains(q) {
    const chains = await CS.store.get('chains');
    const items = chains
      .filter((c) => !q || c.title.toLowerCase().includes(q.toLowerCase()))
      .map((c) => ({ label: c.title, sub: `${c.steps.length} steps · ${c.steps[0].slice(0, 70)}`, c }));
    O.openPicker({
      title: 'Run prompt chain',
      items,
      empty: 'No chains yet. Create one in the Prompts tab.',
      onPick: (it) => {
        suppress = true;
        P.setComposerText('');
        suppress = false;
        composer.runChain(it.c);
      },
    });
  }

  async function showMentions(text, m) {
    const q = m[2].trim().toLowerCase();
    const chats = Object.values(await CS.store.get('chats'));
    const curKey = CS.chat.key();
    const items = chats
      .filter((c) => c.key !== curKey && (!q || (c.title || '').toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((c) => ({ label: c.title || 'Untitled', sub: `${CS.PLATFORMS[c.platform]?.name} · ${U.ago(c.updatedAt)}`, c }));
    O.openPicker({
      title: 'Mention a past chat',
      items,
      empty: 'No other indexed chats match.',
      onPick: async (it) => {
        const snap = await CS.chat.content(it.c.key);
        if (!snap) return O.toast('That chat has no cached text yet. Open it once to index it.');
        const s = await CS.store.get('settings');
        const ctx = `Context from my earlier conversation "${snap.title}" (${CS.PLATFORMS[snap.platform].name}):\n"""\n${CS.chat.transcript(snap, s.mentionMaxChars)}\n"""\n\n`;
        suppress = true;
        P.setComposerText(baseOf(text, m) + ctx);
        setTimeout(() => (suppress = false), 50);
      },
    });
  }
})();
