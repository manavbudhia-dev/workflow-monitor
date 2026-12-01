// Per-site adapters. All DOM selectors live here: when a site changes its markup, fix it in this file.
(() => {
  const CS = (globalThis.CS = globalThis.CS || {});
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const first = (sels) => {
    for (const s of sels) {
      const el = $(s);
      if (el) return el;
    }
    return null;
  };
  // Drop matches nested inside another match of the same selector.
  const outermost = (els, sel) => els.filter((el) => !el.parentElement?.closest(sel));

  const base = {
    titleSelectors: [],
    titleSuffix: /\s*[-|–]\s*(ChatGPT|Claude|Gemini|Grok)\s*$/i,
    genericTitles: /^(ChatGPT|Claude|Gemini|Google Gemini|Grok|New chat|X)$/i,
    composerSelectors: ['div[contenteditable="true"]', 'textarea'],
    sendSelectors: ['button[type="submit"]', 'button[aria-label*="Send" i]'],
    stopSelectors: ['button[aria-label*="Stop" i]'],

    composer() {
      return first(this.composerSelectors);
    },
    sendButton() {
      return first(this.sendSelectors);
    },
    isGenerating() {
      return !!first(this.stopSelectors);
    },
    textOf(el) {
      return (el.innerText || el.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
    },
    title() {
      for (const s of this.titleSelectors) {
        const t = $(s)?.innerText?.trim();
        if (t) return t.slice(0, 200);
      }
      const dt = document.title.replace(this.titleSuffix, '').trim();
      if (dt && !this.genericTitles.test(dt)) return dt.slice(0, 200);
      const firstUser = this.messageNodes().find((m) => m.role === 'user');
      if (firstUser) return this.textOf(firstUser.el).split('\n')[0].slice(0, 80);
      return 'Untitled chat';
    },
    url() {
      return location.href.split('#')[0];
    },

    getComposerText() {
      const c = this.composer();
      if (!c) return '';
      if (c.tagName === 'TEXTAREA') return c.value;
      return (c.innerText || '').replace(/\n+$/, '');
    },
    setComposerText(text, { append = false } = {}) {
      const c = this.composer();
      if (!c) return false;
      c.focus();
      if (c.tagName === 'TEXTAREA') {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
        setter.call(c, append ? c.value + text : text);
        c.dispatchEvent(new Event('input', { bubbles: true }));
        c.setSelectionRange(c.value.length, c.value.length);
        return true;
      }
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(c);
      if (append) range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
      let ok = false;
      if (!text && !append) ok = document.execCommand('delete', false);
      else ok = document.execCommand('insertText', false, text);
      if (!ok) {
        // Fallback for editors that ignore execCommand.
        if (append) c.innerText += text;
        else c.innerText = text;
        c.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      }
      return true;
    },
    async send() {
      for (let i = 0; i < 25; i++) {
        const b = this.sendButton();
        if (b && !b.disabled && b.getAttribute('aria-disabled') !== 'true') {
          b.click();
          return true;
        }
        await CS.util.sleep(150);
      }
      const c = this.composer();
      if (!c) return false;
      c.focus();
      c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      return true;
    },
    async waitForReply({ startTimeout = 10000 } = {}) {
      const t0 = Date.now();
      while (!this.isGenerating() && Date.now() - t0 < startTimeout) await CS.util.sleep(250);
      while (this.isGenerating()) await CS.util.sleep(400);
      await CS.util.sleep(900);
    },
  };

  const adapters = {
    chatgpt: {
      match: () => /(^|\.)chatgpt\.com$|^chat\.openai\.com$/.test(location.hostname),
      chatId: () => location.pathname.match(/\/c\/([\w-]+)/)?.[1] || null,
      titleSelectors: ['nav a[aria-current="page"]', 'nav a.bg-token-sidebar-surface-secondary'],
      composerSelectors: ['#prompt-textarea', 'div.ProseMirror[contenteditable="true"]', 'form textarea'],
      sendSelectors: ['[data-testid="send-button"]', '#composer-submit-button', 'button[aria-label*="Send" i]'],
      stopSelectors: ['[data-testid="stop-button"]', 'button[aria-label*="Stop" i]'],
      messageNodes() {
        return $$('[data-message-author-role]').map((el) => ({
          el,
          role: el.getAttribute('data-message-author-role') === 'user' ? 'user' : 'assistant',
        }));
      },
      sidebarChats() {
        return $$('nav a[href*="/c/"]').map((a) => ({ id: a.getAttribute('href').match(/\/c\/([\w-]+)/)?.[1], title: a.innerText.trim(), url: a.href }));
      },
    },

    claude: {
      match: () => location.hostname === 'claude.ai',
      chatId: () => location.pathname.match(/\/chat\/([\w-]+)/)?.[1] || null,
      titleSelectors: ['[data-testid="chat-menu-trigger"]', 'button[data-testid="chat-title-button"]'],
      composerSelectors: ['div.ProseMirror[contenteditable="true"]', 'div[contenteditable="true"]', 'textarea'],
      sendSelectors: ['button[aria-label="Send message"]', 'button[aria-label*="Send" i]'],
      stopSelectors: ['button[aria-label="Stop response"]', 'button[aria-label*="Stop" i]', '[data-is-streaming="true"]'],
      messageNodes() {
        const sel = '[data-testid="user-message"], .font-claude-response, .font-claude-message';
        return outermost($$(sel), sel).map((el) => ({
          el,
          role: el.matches('[data-testid="user-message"]') ? 'user' : 'assistant',
        }));
      },
      sidebarChats() {
        return $$('a[href^="/chat/"]').map((a) => ({ id: a.getAttribute('href').split('/chat/')[1], title: a.innerText.trim(), url: a.href }));
      },
    },

    gemini: {
      match: () => location.hostname === 'gemini.google.com',
      chatId: () => location.pathname.match(/\/app\/([\w-]+)/)?.[1] || null,
      titleSelectors: ['.conversation.selected .conversation-title', '[data-test-id="conversation-title"]'],
      composerSelectors: ['rich-textarea .ql-editor[contenteditable="true"]', '.ql-editor[contenteditable="true"]', 'div[contenteditable="true"]'],
      sendSelectors: ['button.send-button', 'button[aria-label*="Send" i]'],
      stopSelectors: ['button[aria-label*="Stop" i]', 'button.stop'],
      messageNodes() {
        return $$('user-query, model-response').map((el) => ({
          el,
          role: el.tagName.toLowerCase() === 'user-query' ? 'user' : 'assistant',
        }));
      },
      sidebarChats() {
        return $$('a[href*="/app/"]').map((a) => ({ id: a.getAttribute('href').split('/app/')[1], title: a.innerText.trim(), url: a.href }));
      },
    },

    grok: {
      match: () => location.hostname === 'grok.com' || (location.hostname === 'x.com' && location.pathname.startsWith('/i/grok')),
      chatId() {
        const m = location.pathname.match(/\/chat\/([\w-]+)/);
        if (m) return m[1];
        return new URLSearchParams(location.search).get('conversation');
      },
      composerSelectors: ['form textarea', 'textarea', 'div[contenteditable="true"]'],
      sendSelectors: ['button[type="submit"]', 'button[aria-label*="Submit" i]', 'button[aria-label*="Send" i]'],
      stopSelectors: ['button[aria-label*="Stop" i]'],
      messageNodes() {
        const sel = '.message-bubble, [data-testid="message"]';
        return outermost($$(sel), sel).map((el) => ({
          el,
          role: el.closest('.items-end, [data-role="user"]') ? 'user' : 'assistant',
        }));
      },
      sidebarChats() {
        return $$('a[href^="/chat/"]').map((a) => ({ id: a.getAttribute('href').split('/chat/')[1], title: a.innerText.trim(), url: a.href }));
      },
    },
  };

  const id = Object.keys(adapters).find((k) => adapters[k].match());
  if (!id) return;
  CS.platform = Object.assign(Object.create(base), adapters[id], { id, name: CS.PLATFORMS[id].name });
})();
