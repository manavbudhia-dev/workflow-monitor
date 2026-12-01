// Bootstrap: settings, shortcuts, SPA navigation, indexing, reply-finished detection.
(async () => {
  const CS = globalThis.CS;
  if (!CS.platform || window.__threadkeeper) return;
  window.__threadkeeper = true;
  const P = CS.platform;
  const O = CS.overlay;

  let settings = await CS.store.get('settings');
  const enabled = () => settings.platforms[P.id] !== false;

  function applySettings() {
    O.host.style.display = enabled() ? '' : 'none';
    O.applyTheme(settings);
    CS.panel.setLauncher(settings.launcher);
  }
  applySettings();

  CS.store.onChange(async (changes) => {
    if (changes.settings) {
      settings = await CS.store.get('settings');
      applySettings();
    }
    if (['folders', 'chats', 'prompts', 'chains', 'bookmarks', 'stats', 'tagRules'].some((k) => changes[k])) CS.panel.refresh();
  });

  // ---------- keyboard shortcuts ----------
  window.addEventListener(
    'keydown',
    (e) => {
      if (!enabled()) return;
      const mod = e.ctrlKey || e.metaKey;
      let handled = true;
      if (e.altKey && e.shiftKey && !mod && e.code === 'KeyF') O.openFind();
      else if (e.altKey && e.shiftKey && !mod && e.code === 'KeyT') CS.panel.toggle();
      else if (mod && e.shiftKey && e.code === 'KeyE') O.collapseAll();
      else if (mod && e.shiftKey && e.code === 'KeyL') O.speakLast();
      else if (mod && e.shiftKey && e.code === 'KeyK') CS.composer.openPalette();
      else if (mod && e.shiftKey && e.code === 'Period') CS.panel.open('search');
      else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true
  );

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== 'command' || !enabled()) return;
    if (msg.cmd === 'open-panel') CS.panel.toggle();
    if (msg.cmd === 'open-search') CS.panel.open('search');
  });

  // ---------- indexing + navigation ----------
  const indexSoon = CS.util.debounce(() => enabled() && CS.chat.index().catch(() => {}), 1500);
  new MutationObserver(indexSoon).observe(document.body, { childList: true, subtree: true, characterData: true });

  let lastUrl = location.href;
  async function onNavigate() {
    CS.chat._lastHash = '';
    O.closeFind();
    O.closePicker();
    indexSoon();
    CS.panel.refresh();
    const { pendingJump } = await chrome.storage.local.get('pendingJump');
    if (pendingJump && pendingJump.url === P.url() && Date.now() - pendingJump.createdAt < 60000) {
      await chrome.storage.local.remove('pendingJump');
      for (let i = 0; i < 40; i++) {
        if (O.scrollToMessage(pendingJump.msgIndex)) break;
        await CS.util.sleep(300);
      }
    }
  }

  // ---------- periodic: URL changes, generation state, composer badge, theme ----------
  let wasGenerating = false;
  let tick = 0;
  setInterval(() => {
    if (!enabled()) return;
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      onNavigate();
    }
    const gen = P.isGenerating();
    if (gen && !wasGenerating) CS.chat.bumpStat('prompts');
    if (!gen && wasGenerating) {
      CS.chat.bumpStat('replies');
      if (settings.sound) O.chime(settings.soundType);
      indexSoon();
    }
    wasGenerating = gen;
    O.updateBadge(settings);
    if (++tick % 10 === 0) O.applyTheme(settings);
  }, 700);

  onNavigate();
  CS.chat.consumeHandoff();
})();
