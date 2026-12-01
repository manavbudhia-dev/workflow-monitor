// Chat data: reading the open chat, indexing it locally, smart tags, search, export and handoff.
(() => {
  const CS = globalThis.CS;
  if (!CS.platform) return;
  const P = CS.platform;
  const U = CS.util;

  const roleName = (role, platform) => (role === 'user' ? 'You' : CS.PLATFORMS[platform]?.name || 'Assistant');

  CS.chat = {
    key() {
      const id = P.chatId();
      return id ? `${P.id}:${id}` : null;
    },
    messages() {
      return P.messageNodes()
        .map(({ el, role }) => ({ role, text: P.textOf(el) }))
        .filter((m) => m.text);
    },
    snapshot() {
      return { key: this.key(), platform: P.id, title: P.title(), url: P.url(), messages: this.messages(), updatedAt: Date.now() };
    },

    _lastHash: '',
    // Save the open chat's metadata and text locally so it can be searched, filed and mentioned later.
    async index() {
      const settings = await CS.store.get('settings');
      const key = this.key();
      if (!key || !settings.indexChats) return;
      const snap = this.snapshot();
      if (!snap.messages.length) return;
      const hash = `${key}|${snap.title}|${snap.messages.length}|${snap.messages.at(-1).text.length}`;
      if (hash === this._lastHash) return;
      this._lastHash = hash;

      const rules = settings.smartTags ? await CS.store.get('tagRules') : [];
      const autoTags = this.autoTags(snap, rules);
      await CS.store.update('chats', (chats) => {
        const prev = chats[key] || { key, platform: P.id, folderId: null, tags: [], pinned: false, createdAt: Date.now() };
        chats[key] = { ...prev, title: snap.title, url: snap.url, autoTags, updatedAt: Date.now(), messageCount: snap.messages.length };
        return chats;
      });
      await chrome.storage.local.set({ [`content:${key}`]: snap });
    },

    autoTags(snap, rules) {
      const hay = (snap.title + '\n' + snap.messages.filter((m) => m.role === 'user').map((m) => m.text).join('\n')).toLowerCase();
      const words = new Set(hay.match(/[a-z0-9#+.]+/g) || []);
      const tags = [];
      for (const r of rules) {
        const hits = r.keywords.filter((k) => (k.includes(' ') ? hay.includes(k.toLowerCase()) : words.has(k.toLowerCase()))).length;
        if (hits >= (r.minHits || 2)) tags.push(r.tag);
      }
      return tags;
    },

    async content(key) {
      if (key === this.key()) return this.snapshot();
      const r = await chrome.storage.local.get(`content:${key}`);
      return r[`content:${key}`] || null;
    },

    // Full-text search over every locally indexed chat, all platforms.
    async search({ q = '', platform = '', role = '', exact = false, exclude = '', days = 0, limit = 200 }) {
      const query = q.trim().toLowerCase();
      if (!query) return [];
      const terms = exact ? [query] : query.split(/\s+/).filter(Boolean);
      const ex = exclude.toLowerCase().split(/[\s,]+/).filter(Boolean);
      const since = days ? Date.now() - days * 86400000 : 0;
      const all = await chrome.storage.local.get(null);
      const results = [];
      for (const [k, c] of Object.entries(all)) {
        if (!k.startsWith('content:') || !c?.messages) continue;
        if (platform && c.platform !== platform) continue;
        if (since && c.updatedAt < since) continue;
        const titleL = (c.title || '').toLowerCase();
        const titleHit = terms.every((t) => titleL.includes(t)) && !ex.some((e) => titleL.includes(e));
        const hits = [];
        c.messages.forEach((m, i) => {
          if (role && m.role !== role) return;
          const tl = m.text.toLowerCase();
          if (!terms.every((t) => tl.includes(t)) || ex.some((e) => tl.includes(e))) return;
          const pos = tl.indexOf(terms[0]);
          const start = Math.max(0, pos - 80);
          hits.push({ i, role: m.role, snippet: (start ? '…' : '') + m.text.slice(start, pos + 160).replace(/\s+/g, ' ') + '…' });
        });
        if (!titleHit && !hits.length) continue;
        results.push({ key: c.key, platform: c.platform, title: c.title, url: c.url, updatedAt: c.updatedAt, hits, score: hits.length + (titleHit ? 5 : 0) });
      }
      results.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
      return results.slice(0, limit);
    },

    format(snap, fmt) {
      const meta = CS.PLATFORMS[snap.platform]?.name || snap.platform;
      const date = new Date(snap.updatedAt || Date.now()).toISOString();
      if (fmt === 'json') return JSON.stringify(snap, null, 2);
      if (fmt === 'md') {
        const fm = `---\ntitle: ${JSON.stringify(snap.title)}\nplatform: ${meta}\nurl: ${snap.url}\nexported: ${date}\nmessages: ${snap.messages.length}\n---\n\n`;
        return fm + `# ${snap.title}\n\n` + snap.messages.map((m) => `## ${roleName(m.role, snap.platform)}\n\n${m.text}\n`).join('\n');
      }
      if (fmt === 'html') {
        const body = snap.messages
          .map((m) => `<section class="${m.role}"><h3>${U.esc(roleName(m.role, snap.platform))}</h3><div>${U.esc(m.text).replace(/\n/g, '<br>')}</div></section>`)
          .join('');
        return `<!doctype html><html><head><meta charset="utf-8"><title>${U.esc(snap.title)}</title><style>
body{font:15px/1.6 system-ui,sans-serif;max-width:780px;margin:40px auto;padding:0 20px;color:#1a1a1a}
header{border-bottom:1px solid #ddd;margin-bottom:24px}header p{color:#666;font-size:13px}
section{margin:0 0 20px;padding:14px 16px;border-radius:10px;break-inside:avoid}
section.user{background:#f3f3f7}section.assistant{border:1px solid #e6e6e6}
h3{margin:0 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#555}
</style></head><body><header><h1>${U.esc(snap.title)}</h1><p>${U.esc(meta)} · ${U.esc(snap.url)} · ${U.esc(date)}</p></header>${body}</body></html>`;
      }
      return `${snap.title}\n${meta} · ${snap.url} · ${date}\n\n` + snap.messages.map((m) => `${roleName(m.role, snap.platform).toUpperCase()}:\n${m.text}\n`).join('\n');
    },

    async exportChat(fmt, snap = this.snapshot()) {
      if (!snap.messages.length) return CS.overlay.toast('No messages found in this chat.');
      const name = U.slug(snap.title);
      if (fmt === 'pdf') {
        await chrome.storage.local.set({ printJob: { html: this.format(snap, 'html'), createdAt: Date.now() } });
        chrome.runtime.sendMessage({ type: 'openTab', url: 'export/export.html' });
        return;
      }
      const mime = { json: 'application/json', md: 'text/markdown', html: 'text/html', txt: 'text/plain' }[fmt];
      U.download(`${name}.${fmt}`, this.format(snap, fmt), mime);
    },

    async exportMany(keys, fmt) {
      const snaps = (await Promise.all(keys.map((k) => this.content(k)))).filter(Boolean);
      if (!snaps.length) return CS.overlay.toast('Nothing cached yet for those chats. Open them once so they get indexed.');
      if (fmt === 'json') return U.download(`threadkeeper-${U.today()}.json`, JSON.stringify(snaps, null, 2), 'application/json');
      const sep = fmt === 'md' ? '\n\n---\n\n' : '\n\n========================================\n\n';
      U.download(`threadkeeper-${U.today()}.${fmt}`, snaps.map((s) => this.format(s, fmt)).join(sep), fmt === 'md' ? 'text/markdown' : 'text/plain');
    },

    transcript(snap, maxChars) {
      const lines = snap.messages.map((m) => `[${roleName(m.role, snap.platform)}]: ${m.text}`);
      let out = [];
      let len = 0;
      for (let i = lines.length - 1; i >= 0; i--) {
        if (len + lines[i].length > maxChars) {
          if (!out.length) out.unshift(lines[i].slice(-maxChars));
          break;
        }
        out.unshift(lines[i]);
        len += lines[i].length + 2;
      }
      const truncated = out.length < lines.length;
      return (truncated ? '[…earlier messages omitted…]\n\n' : '') + out.join('\n\n');
    },

    // Open a new chat on another platform with this conversation pre-filled.
    async handoff(target) {
      const snap = this.snapshot();
      if (!snap.messages.length) return CS.overlay.toast('No messages to hand off.');
      const settings = await CS.store.get('settings');
      const text =
        `I'm continuing a conversation I started on ${CS.PLATFORMS[snap.platform].name} titled "${snap.title}". ` +
        `Here is the transcript so far:\n\n${this.transcript(snap, settings.handoffMaxChars)}\n\n` +
        `Please read it and continue from where we left off.`;
      await chrome.storage.local.set({ handoff: { target, text, createdAt: Date.now() } });
      window.open(CS.PLATFORMS[target].newChatUrl, '_blank');
    },

    async consumeHandoff() {
      const { handoff } = await chrome.storage.local.get('handoff');
      if (!handoff || handoff.target !== P.id || Date.now() - handoff.createdAt > 120000) return;
      await chrome.storage.local.remove('handoff');
      for (let i = 0; i < 40 && !P.composer(); i++) await U.sleep(250);
      await U.sleep(600);
      if (P.setComposerText(handoff.text)) CS.overlay.toast('Conversation handed off. Review and press send.');
    },

    async bumpStat(field) {
      await CS.store.update('stats', (s) => {
        const d = (s.days[U.today()] ||= { prompts: 0, replies: 0, platforms: {} });
        d[field] = (d[field] || 0) + 1;
        if (field === 'prompts') d.platforms[P.id] = (d.platforms[P.id] || 0) + 1;
        return s;
      });
    },
  };
})();
