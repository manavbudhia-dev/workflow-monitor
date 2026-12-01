// Floating launcher + side panel: Chats (folders, pins, tags, bulk), Prompts, Bookmarks, Search, Tools.
(() => {
  const CS = globalThis.CS;
  if (!CS.platform) return;
  const P = CS.platform;
  const U = CS.util;
  const O = CS.overlay;
  const esc = U.esc;

  const style = document.createElement('style');
  style.textContent = `
.tk-launch{position:fixed;right:18px;bottom:88px;width:44px;height:44px;border-radius:50%;pointer-events:auto;background:var(--accent)!important;color:#fff!important;
  box-shadow:var(--shadow);font-size:20px;font-weight:700;display:flex;align-items:center;justify-content:center;transition:transform .15s}
.tk-launch:hover{transform:scale(1.07)}
.tk-panel{position:fixed;right:18px;bottom:142px;width:400px;height:min(620px,calc(100vh - 170px));display:flex;flex-direction:column;overflow:hidden}
.tk-panel.left{right:auto;left:18px}
.tk-head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--line)}
.tk-head b{flex:1}
.tk-head button{width:26px;height:26px;border-radius:6px}.tk-head button:hover{background:var(--bg2)}
.tk-tabs{display:flex;padding:4px 6px;gap:2px;border-bottom:1px solid var(--line)}
.tk-tabs button{flex:1;padding:6px 4px;border-radius:7px;font-weight:500;color:var(--muted)}
.tk-tabs button.on{background:color-mix(in srgb,var(--accent) 15%,transparent);color:var(--fg)}
.tk-body{flex:1;overflow:auto;padding:10px 12px}
.sec{margin:0 0 14px}
.sec-h{display:flex;align-items:center;justify-content:space-between;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);margin:0 0 6px}
.sec-h button{font-size:11.5px;text-transform:none;letter-spacing:0;color:var(--accent);font-weight:600}
.cur{background:var(--bg2);border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:8px}
.cur-title{font-weight:600;word-break:break-word}
.row{display:flex;gap:6px;align-items:center}
.row>*{min-width:0}
.btn{border:1px solid var(--line)!important;border-radius:7px;padding:4px 9px;white-space:nowrap}
.btn:hover{background:var(--bg2)}
.btn.on{border-color:var(--accent)!important;color:var(--accent)!important}
.chip{display:inline-flex;align-items:center;gap:3px;padding:1px 8px;border-radius:999px;font-size:11px;background:var(--bg2);border:1px solid var(--line);margin:2px 3px 0 0;cursor:pointer}
.chip.auto{border-style:dashed}
.chip.on{background:var(--accent);color:#fff;border-color:var(--accent)}
.chip x{opacity:.6;cursor:pointer}
.item{display:flex;align-items:center;gap:6px;padding:5px 6px;border-radius:7px;cursor:pointer}
.item:hover{background:var(--bg2)}
.item .t{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.item .acts{display:none;gap:2px}
.item:hover .acts{display:flex}
.item .acts button{width:22px;height:22px;border-radius:5px;font-size:12px;color:var(--muted)}
.item .acts button:hover{background:var(--line);color:var(--fg)}
.dot{width:9px;height:9px;border-radius:50%;flex:none}
.plat{font-size:9.5px;font-weight:700;padding:1px 5px;border-radius:4px;color:#fff;flex:none}
.folder>.item .t{font-weight:500}
.folder .kids{margin-left:14px;border-left:1px solid var(--line);padding-left:4px}
.caret{width:12px;color:var(--muted);flex:none;font-size:10px}
.count{font-size:11px;color:var(--muted)}
.empty{color:var(--muted);padding:8px 4px;font-size:12.5px}
.card{border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin:0 0 8px}
.card .snip{font-size:12px;color:var(--muted);margin-top:4px;white-space:pre-wrap;word-break:break-word;max-height:6.5em;overflow:hidden}
.card-h{display:flex;gap:6px;align-items:center}
.card-h .t{flex:1;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}
.card-h button{color:var(--muted);font-size:12px;padding:0 3px}
.card-h button:hover{color:var(--fg)}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.stat{background:var(--bg2);border-radius:9px;padding:8px;text-align:center}
.stat b{display:block;font-size:18px}
.bars{display:flex;align-items:flex-end;gap:4px;height:60px;margin-top:6px}
.bars div{flex:1;background:var(--accent);border-radius:3px 3px 0 0;min-height:2px;opacity:.85}
.bulkbar{position:sticky;top:-10px;background:var(--bg);padding:6px 0;z-index:1;display:flex;gap:6px;flex-wrap:wrap;align-items:center;border-bottom:1px solid var(--line);margin-bottom:8px}
.res-plat{font-weight:700;font-size:12px;margin:10px 0 4px}
`;
  O.root.appendChild(style);

  const tk = O.$('#tk');
  tk.insertAdjacentHTML(
    'beforeend',
    `<button class="tk-launch" id="tk-launch" title="Threadkeeper (Alt+Shift+T)">T</button>
     <div class="tk-card tk-panel" id="tk-panel" hidden>
       <div class="tk-head"><b>Threadkeeper</b>
         <button data-a="dock" title="Move to other side">⇆</button>
         <button data-a="settings" title="Settings">⚙</button>
         <button data-a="close" title="Close">✕</button></div>
       <div class="tk-tabs">
         <button data-tab="chats">Chats</button><button data-tab="prompts">Prompts</button>
         <button data-tab="bookmarks">Marks</button><button data-tab="search">Search</button><button data-tab="tools">Tools</button>
       </div>
       <div class="tk-body" id="tk-body"></div>
     </div>`
  );
  const panel = O.$('#tk-panel');
  const body = O.$('#tk-body');
  const launch = O.$('#tk-launch');

  const state = {
    tab: 'chats',
    data: {},
    tagFilter: '',
    chatFilter: '',
    bulk: false,
    selected: new Set(),
    promptFilter: '',
    libCat: '',
    showLib: false,
    bmFilter: '',
    search: { q: '', platform: '', role: '', exact: false, exclude: '', days: 0 },
    results: null,
  };

  const KEYS = ['folders', 'chats', 'prompts', 'chains', 'bookmarks', 'settings', 'stats', 'tagRules'];
  async function load() {
    const vals = await Promise.all(KEYS.map((k) => CS.store.get(k)));
    KEYS.forEach((k, i) => (state.data[k] = vals[i]));
  }

  const panelApi = (CS.panel = {
    async open(tab) {
      if (tab) state.tab = tab;
      await load();
      panel.hidden = false;
      render();
      if (state.tab === 'search') setTimeout(() => body.querySelector('#s-q')?.focus(), 30);
    },
    close() {
      panel.hidden = true;
    },
    toggle(tab) {
      if (panel.hidden || (tab && tab !== state.tab)) this.open(tab);
      else this.close();
    },
    isOpen: () => !panel.hidden,
    async refresh() {
      if (panel.hidden) return;
      await load();
      render();
    },
    setLauncher(show) {
      launch.hidden = !show;
    },
    editBookmark,
  });

  launch.onclick = () => panelApi.toggle();
  panel.querySelector('.tk-head').onclick = (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'close') panelApi.close();
    if (a === 'dock') panel.classList.toggle('left');
    if (a === 'settings') chrome.runtime.sendMessage({ type: 'openTab', url: 'options/options.html' });
  };
  panel.querySelector('.tk-tabs').onclick = (e) => {
    const t = e.target.closest('[data-tab]')?.dataset.tab;
    if (t) {
      state.tab = t;
      render();
    }
  };
  // Keep keystrokes typed in the panel from reaching the host page's shortcuts.
  panel.addEventListener('keydown', (e) => e.stopPropagation());

  function render() {
    panel.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === state.tab));
    const scroll = body.scrollTop;
    body.innerHTML = { chats: renderChats, prompts: renderPrompts, bookmarks: renderBookmarks, search: renderSearch, tools: renderTools }[state.tab]();
    body.scrollTop = scroll;
  }

  const platBadge = (p) => `<span class="plat" style="background:${CS.PLATFORMS[p]?.color || '#888'}">${esc((CS.PLATFORMS[p]?.name || p).slice(0, 3).toUpperCase())}</span>`;
  const swatches = (name, colors, cur) =>
    `<div class="swatches">${colors
      .map((c) => `<label><input type="radio" name="${name}" value="${c}" ${c === cur ? 'checked' : ''}><span style="background:${c}"></span></label>`)
      .join('')}</div>`;
  const folderOptions = (sel, exclude) => {
    const { folders } = state.data;
    const out = [];
    const walk = (parentId, depth) => {
      folders
        .filter((f) => (f.parentId || null) === parentId && f.id !== exclude)
        .sort((a, b) => a.name.localeCompare(b.name))
        .forEach((f) => {
          out.push(`<option value="${f.id}" ${f.id === sel ? 'selected' : ''}>${'  '.repeat(depth)}${depth ? '└ ' : ''}${esc(f.name)}</option>`);
          walk(f.id, depth + 1);
        });
    };
    walk(null, 0);
    return out.join('');
  };

  // ======================= CHATS =======================
  function renderChats() {
    const { chats, folders } = state.data;
    const key = CS.chat.key();
    const cur = key ? chats[key] : null;
    const all = Object.values(chats);
    const allTags = [...new Set(all.flatMap((c) => [...(c.tags || []), ...(c.autoTags || [])]))].sort();
    const f = state.chatFilter.toLowerCase();
    const visible = (c) =>
      (!state.tagFilter || (c.tags || []).includes(state.tagFilter) || (c.autoTags || []).includes(state.tagFilter)) &&
      (!f || (c.title || '').toLowerCase().includes(f));

    let html = '';
    html += `<div class="sec"><div class="cur">`;
    if (key) {
      const c = cur || { title: P.title(), tags: [], autoTags: [], folderId: null, pinned: false };
      html += `<div class="row"><span class="cur-title" style="flex:1">${esc(c.title || P.title())}</span>${platBadge(P.id)}</div>
        <div class="row"><select data-cur="folder" style="flex:1"><option value="">— Not in a folder —</option>${folderOptions(c.folderId)}</select>
          <button class="btn ${c.pinned ? 'on' : ''}" data-cur="pin">${c.pinned ? '★ Pinned' : '☆ Pin'}</button></div>
        <div>${(c.tags || []).map((t) => `<span class="chip">${esc(t)} <x data-cur="untag" data-tag="${esc(t)}">✕</x></span>`).join('')}
          ${(c.autoTags || []).map((t) => `<span class="chip auto" title="Smart tag">${esc(t)}</span>`).join('')}
          <span class="chip" data-cur="tag">+ tag</span></div>`;
    } else {
      html += `<div class="muted">Open or start a chat to file it into folders, pin it or tag it. Chats you open are indexed locally for search.</div>`;
    }
    html += `</div></div>`;

    html += `<div class="row" style="margin-bottom:8px"><input id="c-filter" placeholder="Filter chats…" value="${esc(state.chatFilter)}">
      <button class="btn ${state.bulk ? 'on' : ''}" data-c="bulk">Select</button></div>`;
    if (allTags.length)
      html += `<div style="margin-bottom:8px">${allTags.map((t) => `<span class="chip ${state.tagFilter === t ? 'on' : ''}" data-c="tagfilter" data-tag="${esc(t)}">${esc(t)}</span>`).join('')}</div>`;
    if (state.bulk) {
      html += `<div class="bulkbar"><span class="count">${state.selected.size} selected</span>
        <select data-c="bulkmove" style="width:auto"><option value="">Move to…</option><option value="__none">No folder</option>${folderOptions()}</select>
        <button class="btn" data-c="bulkexport" data-fmt="md">Export MD</button><button class="btn" data-c="bulkexport" data-fmt="json">JSON</button>
        <button class="btn" data-c="bulkforget">Forget</button></div>`;
    }

    const chatRow = (c) => `<div class="item" data-c="open" data-key="${esc(c.key)}" title="${esc(c.title)}">
        ${state.bulk ? `<input type="checkbox" data-c="sel" data-key="${esc(c.key)}" ${state.selected.has(c.key) ? 'checked' : ''}>` : ''}
        ${platBadge(c.platform)}<span class="t">${c.pinned ? '★ ' : ''}${esc(c.title || 'Untitled')}</span>
        <span class="acts"><button data-c="pin" data-key="${esc(c.key)}" title="Pin">★</button><button data-c="move" data-key="${esc(c.key)}" title="Move">📁</button><button data-c="forget" data-key="${esc(c.key)}" title="Forget">✕</button></span></div>`;

    const pinned = all.filter((c) => c.pinned && visible(c)).sort((a, b) => b.updatedAt - a.updatedAt);
    if (pinned.length) html += `<div class="sec"><div class="sec-h">Pinned</div>${pinned.map(chatRow).join('')}</div>`;

    html += `<div class="sec"><div class="sec-h">Folders <button data-c="newfolder">+ New folder</button></div>`;
    const tree = (parentId) =>
      folders
        .filter((fo) => (fo.parentId || null) === parentId)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((fo) => {
          const items = all.filter((c) => c.folderId === fo.id && visible(c)).sort((a, b) => b.updatedAt - a.updatedAt);
          const kids = tree(fo.id);
          const n = all.filter((c) => c.folderId === fo.id).length;
          return `<div class="folder"><div class="item" data-c="fold" data-id="${fo.id}">
              <span class="caret">${fo.collapsed ? '▸' : '▾'}</span><span class="dot" style="background:${fo.color}"></span>
              <span class="t">${esc(fo.name)}</span><span class="count">${n}</span>
              <span class="acts"><button data-c="subfolder" data-id="${fo.id}" title="Add subfolder">＋</button>
              <button data-c="editfolder" data-id="${fo.id}" title="Edit">✎</button><button data-c="exportfolder" data-id="${fo.id}" title="Export folder">⤓</button>
              <button data-c="delfolder" data-id="${fo.id}" title="Delete">✕</button></span></div>
              ${fo.collapsed ? '' : `<div class="kids">${kids}${items.map(chatRow).join('')}${!kids && !items.length ? '<div class="empty">Empty</div>' : ''}</div>`}</div>`;
        })
        .join('');
    html += tree(null) || `<div class="empty">No folders yet. Create one and file chats into it from any of the four AIs.</div>`;
    html += `</div>`;

    const unfiled = all.filter((c) => !c.folderId && !c.pinned && visible(c)).sort((a, b) => b.updatedAt - a.updatedAt);
    html += `<div class="sec"><div class="sec-h">Recent, not filed <span class="count">${unfiled.length}</span></div>${
      unfiled.slice(0, 60).map(chatRow).join('') || '<div class="empty">Nothing here.</div>'
    }</div>`;
    return html;
  }

  async function setChat(key, patch) {
    await CS.store.update('chats', (chats) => {
      if (!chats[key]) {
        if (key !== CS.chat.key()) return chats;
        chats[key] = { key, platform: P.id, title: P.title(), url: P.url(), tags: [], autoTags: [], folderId: null, pinned: false, createdAt: Date.now(), updatedAt: Date.now() };
      }
      chats[key] = { ...chats[key], ...(typeof patch === 'function' ? patch(chats[key]) : patch) };
      return chats;
    });
    await panelApi.refresh();
  }

  function folderModal(existing, parentId = null) {
    O.modal({
      title: existing ? 'Edit folder' : parentId ? 'New subfolder' : 'New folder',
      body: `<label>Name<input name="name" required maxlength="80" value="${esc(existing?.name || '')}"></label>
        <label>Inside<select name="parentId"><option value="">— Top level —</option>${folderOptions(existing?.parentId ?? parentId, existing?.id)}</select></label>
        <label>Color${swatches('color', CS.FOLDER_COLORS, existing?.color || CS.FOLDER_COLORS[0])}</label>`,
      onSubmit: async (d) => {
        await CS.store.update('folders', (fs) => {
          if (existing) {
            const fo = fs.find((x) => x.id === existing.id);
            Object.assign(fo, { name: d.name.trim(), color: d.color, parentId: d.parentId || null });
          } else fs.push({ id: U.uid(), name: d.name.trim(), color: d.color || CS.FOLDER_COLORS[0], parentId: d.parentId || null, collapsed: false, createdAt: Date.now() });
          return fs;
        });
        panelApi.refresh();
      },
    });
  }

  function moveModal(keys) {
    O.modal({
      title: keys.length > 1 ? `Move ${keys.length} chats` : 'Move chat',
      body: `<label>Folder<select name="folderId"><option value="">— No folder —</option>${folderOptions(state.data.chats[keys[0]]?.folderId)}</select></label>`,
      submitLabel: 'Move',
      onSubmit: async (d) => {
        await CS.store.update('chats', (chats) => {
          keys.forEach((k) => chats[k] && (chats[k].folderId = d.folderId || null));
          return chats;
        });
        panelApi.refresh();
      },
    });
  }

  function tagModal(key) {
    const existing = [...new Set(Object.values(state.data.chats).flatMap((c) => c.tags || []))];
    O.modal({
      title: 'Add tag',
      body: `<label>Tag<input name="tag" required maxlength="40" list="tk-tags" placeholder="e.g. client-acme"></label>
        <datalist id="tk-tags">${existing.map((t) => `<option value="${esc(t)}">`).join('')}</datalist>`,
      submitLabel: 'Add',
      onSubmit: (d) => setChat(key, (c) => ({ tags: [...new Set([...(c.tags || []), d.tag.trim().toLowerCase()])] })),
    });
  }

  async function forget(keys) {
    if (!confirm(`Forget ${keys.length} chat(s)? This removes them from Threadkeeper (folders, tags, search index). The chat on the AI site is not deleted.`)) return;
    await CS.store.update('chats', (chats) => {
      keys.forEach((k) => delete chats[k]);
      return chats;
    });
    await chrome.storage.local.remove(keys.map((k) => `content:${k}`));
    state.selected.clear();
    panelApi.refresh();
  }

  function openChat(key) {
    const c = state.data.chats[key];
    if (!c?.url) return;
    if (c.url === P.url()) return;
    if (c.platform === P.id) location.href = c.url;
    else window.open(c.url, '_blank');
  }

  // ======================= PROMPTS =======================
  function renderPrompts() {
    const { prompts, chains } = state.data;
    const f = state.promptFilter.toLowerCase();
    const match = (p) => !f || (p.title + ' ' + (p.body || (p.steps || []).join(' ')) + ' ' + (p.tags || []).join(' ')).toLowerCase().includes(f);
    let html = `<div class="row" style="margin-bottom:10px"><input id="p-filter" placeholder="Filter prompts…" value="${esc(state.promptFilter)}"></div>
      <div class="muted small" style="margin-bottom:10px">In the chat box type <b>//</b> for prompts, <b>..</b> for chains, <b>@@</b> to mention a past chat. Use <b>{{variable}}</b> or <b>{{variable:default}}</b> in prompts.</div>`;
    html += `<div class="sec"><div class="sec-h">My prompts <button data-p="new">+ New</button></div>`;
    html +=
      prompts
        .filter(match)
        .map(
          (p) => `<div class="card"><div class="card-h"><span class="t" data-p="use" data-id="${p.id}" title="Insert">${esc(p.title)}</span>
            <button data-p="use" data-id="${p.id}" title="Insert">⤵</button><button data-p="edit" data-id="${p.id}" title="Edit">✎</button><button data-p="del" data-id="${p.id}" title="Delete">✕</button></div>
            <div class="snip">${esc(p.body)}</div>${(p.tags || []).map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>`
        )
        .join('') || '<div class="empty">No prompts.</div>';
    html += `</div><div class="sec"><div class="sec-h">Prompt chains <button data-p="newchain">+ New</button></div>`;
    html +=
      chains
        .filter(match)
        .map(
          (c) => `<div class="card"><div class="card-h"><span class="t" data-p="run" data-id="${c.id}">${esc(c.title)}</span><span class="count">${c.steps.length} steps</span>
            <button data-p="run" data-id="${c.id}" title="Run">▶</button><button data-p="editchain" data-id="${c.id}" title="Edit">✎</button><button data-p="delchain" data-id="${c.id}" title="Delete">✕</button></div>
            <div class="snip">${c.steps.map((s, i) => `${i + 1}. ${esc(s.split('\n')[0])}`).join('\n')}</div></div>`
        )
        .join('') || '<div class="empty">No chains.</div>';
    html += `</div><div class="sec"><div class="sec-h">Prompt library <button data-p="lib">${state.showLib ? 'Hide' : 'Browse'}</button></div>`;
    if (state.showLib) {
      const cats = [...new Set(CS.LIBRARY.map((l) => l.cat))];
      const day = Math.floor(Date.now() / 86400000) % CS.LIBRARY.length;
      const daily = CS.LIBRARY[day];
      html += `<div class="card" style="border-color:var(--accent)"><div class="card-h"><span class="t">Prompt of the day: ${esc(daily.title)}</span>
        <button data-p="libuse" data-i="${day}">⤵</button><button data-p="libsave" data-i="${day}">＋</button></div><div class="snip">${esc(daily.body)}</div></div>`;
      html += `<div style="margin-bottom:8px"><span class="chip ${!state.libCat ? 'on' : ''}" data-p="libcat" data-cat="">All</span>${cats
        .map((c) => `<span class="chip ${state.libCat === c ? 'on' : ''}" data-p="libcat" data-cat="${esc(c)}">${esc(c)}</span>`)
        .join('')}</div>`;
      html += CS.LIBRARY.map((l, i) => ({ ...l, i }))
        .filter((l) => (!state.libCat || l.cat === state.libCat) && match({ title: l.title, body: l.body }))
        .map(
          (l) => `<div class="card"><div class="card-h"><span class="t" data-p="libuse" data-i="${l.i}">${esc(l.title)}</span><span class="count">${esc(l.cat)}</span>
          <button data-p="libuse" data-i="${l.i}" title="Insert">⤵</button><button data-p="libsave" data-i="${l.i}" title="Save to my prompts">＋</button></div>
          <div class="snip">${esc(l.body)}</div></div>`
        )
        .join('');
    }
    return html + '</div>';
  }

  function promptModal(existing) {
    O.modal({
      title: existing ? 'Edit prompt' : 'New prompt',
      wide: true,
      body: `<label>Title<input name="title" required maxlength="120" value="${esc(existing?.title || '')}"></label>
        <label>Prompt<textarea name="body" rows="9" required>${esc(existing?.body || '')}</textarea></label>
        <label>Tags (comma separated)<input name="tags" value="${esc((existing?.tags || []).join(', '))}"></label>`,
      onSubmit: async (d) => {
        const rec = { title: d.title.trim(), body: d.body, tags: d.tags.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean) };
        await CS.store.update('prompts', (ps) => {
          if (existing) Object.assign(ps.find((p) => p.id === existing.id), rec);
          else ps.unshift({ id: U.uid(), createdAt: Date.now(), ...rec });
          return ps;
        });
        panelApi.refresh();
      },
    });
  }

  function chainModal(existing) {
    O.modal({
      title: existing ? 'Edit chain' : 'New prompt chain',
      wide: true,
      body: `<label>Title<input name="title" required maxlength="120" value="${esc(existing?.title || '')}"></label>
        <label>Steps — separate each step with a line containing only <code>---</code>
        <textarea name="steps" rows="12" required>${esc((existing?.steps || ['', '']).join('\n---\n'))}</textarea></label>
        <p class="muted">Each step is sent after the previous reply finishes. Variables are asked once at the start. Max 25 steps.</p>`,
      onSubmit: async (d) => {
        const steps = d.steps.split(/^\s*---\s*$/m).map((s) => s.trim()).filter(Boolean).slice(0, 25);
        if (steps.length < 1) return false;
        const rec = { title: d.title.trim(), steps };
        await CS.store.update('chains', (cs) => {
          if (existing) Object.assign(cs.find((c) => c.id === existing.id), rec);
          else cs.unshift({ id: U.uid(), createdAt: Date.now(), ...rec });
          return cs;
        });
        panelApi.refresh();
      },
    });
  }

  // ======================= BOOKMARKS =======================
  function renderBookmarks() {
    const f = state.bmFilter.toLowerCase();
    const bms = state.data.bookmarks.filter((b) => !f || (b.text + ' ' + b.note + ' ' + b.title).toLowerCase().includes(f));
    let html = `<div class="row" style="margin-bottom:10px"><input id="b-filter" placeholder="Filter bookmarks…" value="${esc(state.bmFilter)}">
      <button class="btn" data-b="export">Export</button></div>
      <div class="muted small" style="margin-bottom:10px">Hover any message and click ★ to bookmark it.</div>`;
    html +=
      bms
        .map(
          (b) => `<div class="card" style="border-left:4px solid ${b.color}"><div class="card-h">${platBadge(b.platform)}
          <span class="t" data-b="jump" data-id="${b.id}" title="Go to message">${esc(b.title)}</span>
          <button data-b="edit" data-id="${b.id}" title="Edit">✎</button><button data-b="copy" data-id="${b.id}" title="Copy">⧉</button><button data-b="del" data-id="${b.id}" title="Delete">✕</button></div>
          ${b.note ? `<div style="margin-top:4px;font-weight:500">${esc(b.note)}</div>` : ''}
          <div class="snip">${esc(b.text.slice(0, 400))}</div><div class="muted small" style="margin-top:4px">${U.ago(b.createdAt)}</div></div>`
        )
        .join('') || '<div class="empty">No bookmarks yet.</div>';
    return html;
  }

  function editBookmark(id) {
    CS.store.get('bookmarks').then((bms) => {
      const b = bms.find((x) => x.id === id);
      if (!b) return;
      O.modal({
        title: 'Edit bookmark',
        body: `<label>Note<input name="note" maxlength="200" value="${esc(b.note)}"></label><label>Color${swatches('color', CS.BOOKMARK_COLORS, b.color)}</label>`,
        onSubmit: async (d) => {
          await CS.store.update('bookmarks', (list) => {
            Object.assign(list.find((x) => x.id === id), { note: d.note, color: d.color });
            return list;
          });
          panelApi.refresh();
        },
      });
    });
  }

  // ======================= SEARCH =======================
  function renderSearch() {
    const s = state.search;
    const opt = (v, l, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${l}</option>`;
    let html = `<form id="s-form" class="sec" style="display:flex;flex-direction:column;gap:6px">
      <input id="s-q" name="q" placeholder="Search all your chats…" value="${esc(s.q)}" autocomplete="off">
      <div class="grid3"><select name="platform">${opt('', 'All AIs', s.platform)}${Object.entries(CS.PLATFORMS).map(([k, v]) => opt(k, v.name, s.platform)).join('')}</select>
        <select name="role">${opt('', 'Any role', s.role)}${opt('user', 'My messages', s.role)}${opt('assistant', 'AI replies', s.role)}</select>
        <select name="days">${opt(0, 'Any time', s.days)}${opt(1, 'Today', s.days)}${opt(7, '7 days', s.days)}${opt(30, '30 days', s.days)}${opt(365, 'This year', s.days)}</select></div>
      <div class="row"><input name="exclude" placeholder="Exclude words" value="${esc(s.exclude)}">
        <label class="row" style="white-space:nowrap;flex:none"><input type="checkbox" name="exact" ${s.exact ? 'checked' : ''}> Exact</label></div>
      <button class="primary" type="submit">Search</button></form>`;
    const r = state.results;
    if (r === null) {
      const n = Object.keys(state.data.chats).length;
      html += `<div class="empty">Searches titles and full message text of the ${n} chat(s) indexed on this device. Chats are indexed when you open them.</div>`;
    } else if (!r.length) html += `<div class="empty">No results.</div>`;
    else {
      const terms = s.exact ? [s.q] : s.q.split(/\s+/);
      html += `<div class="row" style="justify-content:space-between"><span class="count">${r.length} chat(s), ${r.reduce((n, x) => n + x.hits.length, 0)} matching messages</span>
        <span><button class="btn" data-s="export" data-fmt="md">Export findings</button></span></div>`;
      for (const p of Object.keys(CS.PLATFORMS)) {
        const group = r.filter((x) => x.platform === p);
        if (!group.length) continue;
        html += `<div class="res-plat" style="color:${CS.PLATFORMS[p].color}">${CS.PLATFORMS[p].name} · ${group.length}</div>`;
        html += group
          .map(
            (x) => `<div class="card"><div class="card-h"><span class="t" data-s="open" data-url="${esc(x.url)}" data-plat="${x.platform}" data-i="${x.hits[0]?.i ?? -1}">${U.highlight(x.title, terms)}</span>
            <span class="count">${U.ago(x.updatedAt)}</span></div>
            ${x.hits
              .slice(0, 3)
              .map((h) => `<div class="snip" data-s="open" data-url="${esc(x.url)}" data-plat="${x.platform}" data-i="${h.i}" style="cursor:pointer"><b>${h.role === 'user' ? 'You' : 'AI'}:</b> ${U.highlight(h.snippet, terms)}</div>`)
              .join('')}${x.hits.length > 3 ? `<div class="muted small">+${x.hits.length - 3} more</div>` : ''}</div>`
          )
          .join('');
      }
    }
    return html;
  }

  async function runSearch() {
    state.results = await CS.chat.search(state.search);
    render();
  }

  // ======================= TOOLS =======================
  function renderTools() {
    const { stats } = state.data;
    const days = [...Array(14)].map((_, i) => {
      const d = new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10);
      return { d, n: stats.days[d]?.prompts || 0 };
    });
    const max = Math.max(1, ...days.map((x) => x.n));
    let streak = 0;
    for (let i = 0; ; i++) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      if (stats.days[d]?.prompts) streak++;
      else if (i > 0) break;
      if (i > 3650) break;
    }
    const today = stats.days[U.today()]?.prompts || 0;
    const week = days.slice(-7).reduce((n, x) => n + x.n, 0);
    const others = Object.keys(CS.PLATFORMS).filter((p) => p !== P.id);
    const snapLen = CS.chat.messages().length;
    return `
      <div class="sec"><div class="sec-h">Export this chat <span class="count">${snapLen} messages</span></div>
        <div class="grid3">${['txt', 'md', 'json', 'html', 'pdf'].map((f) => `<button class="btn" data-t="export" data-fmt="${f}">${f.toUpperCase()}</button>`).join('')}
        <button class="btn" data-t="copyall">Copy all</button></div></div>
      <div class="sec"><div class="sec-h">Continue on another AI</div>
        <div class="grid3">${others.map((p) => `<button class="btn" data-t="handoff" data-to="${p}">${CS.PLATFORMS[p].name}</button>`).join('')}</div>
        <div class="muted small" style="margin-top:4px">Opens a new chat there with this conversation's transcript pre-filled (newest messages kept if it's long).</div></div>
      <div class="sec"><div class="sec-h">This chat</div>
        <div class="grid2"><button class="btn" data-t="find">Find in chat <span class="muted">Alt+Shift+F</span></button>
        <button class="btn" data-t="collapse">Collapse all <span class="muted">Ctrl+Shift+E</span></button>
        <button class="btn" data-t="speak">Read last reply <span class="muted">Ctrl+Shift+L</span></button>
        <button class="btn" data-t="palette">Commands <span class="muted">Ctrl+Shift+K</span></button></div></div>
      <div class="sec"><div class="sec-h">Your usage</div>
        <div class="grid3"><div class="stat"><b>${today}</b><span class="muted small">today</span></div>
        <div class="stat"><b>${week}</b><span class="muted small">7 days</span></div>
        <div class="stat"><b>${streak}🔥</b><span class="muted small">day streak</span></div></div>
        <div class="bars" title="Prompts sent, last 14 days">${days.map((x) => `<div style="height:${(x.n / max) * 100}%" title="${x.d}: ${x.n}"></div>`).join('')}</div></div>
      <div class="sec"><div class="sec-h">Data</div>
        <div class="grid2"><button class="btn" data-t="settings">Settings & backup</button><button class="btn" data-t="reindex">Re-index this chat</button></div></div>`;
  }

  // ======================= EVENTS =======================
  body.addEventListener('input', (e) => {
    const id = e.target.id;
    const map = { 'c-filter': 'chatFilter', 'p-filter': 'promptFilter', 'b-filter': 'bmFilter' };
    if (map[id]) {
      state[map[id]] = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const el = body.querySelector('#' + id);
      el.focus();
      el.setSelectionRange(pos, pos);
    }
  });

  body.addEventListener('submit', (e) => {
    if (e.target.id !== 's-form') return;
    e.preventDefault();
    const d = new FormData(e.target);
    state.search = { q: d.get('q') || '', platform: d.get('platform'), role: d.get('role'), days: Number(d.get('days')), exclude: d.get('exclude') || '', exact: !!d.get('exact') };
    runSearch();
  });

  body.addEventListener('change', async (e) => {
    const t = e.target;
    const key = CS.chat.key();
    if (t.dataset.cur === 'folder' && key) await setChat(key, { folderId: t.value || null });
    if (t.dataset.c === 'sel') {
      t.checked ? state.selected.add(t.dataset.key) : state.selected.delete(t.dataset.key);
      render();
    }
    if (t.dataset.c === 'bulkmove' && t.value) {
      const keys = [...state.selected];
      await CS.store.update('chats', (chats) => {
        keys.forEach((k) => chats[k] && (chats[k].folderId = t.value === '__none' ? null : t.value));
        return chats;
      });
      panelApi.refresh();
    }
  });

  body.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-cur],[data-c],[data-p],[data-b],[data-s],[data-t]');
    if (!el || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && el.type === 'checkbox')) return;
    const ds = el.dataset;
    const key = CS.chat.key();
    const { chats, folders, prompts, chains, bookmarks } = state.data;

    // current chat
    if (ds.cur === 'pin') return setChat(key, (c) => ({ pinned: !c.pinned }));
    if (ds.cur === 'tag') return tagModal(key);
    if (ds.cur === 'untag') return setChat(key, (c) => ({ tags: (c.tags || []).filter((x) => x !== ds.tag) }));

    // chats list
    if (ds.c) {
      e.stopPropagation();
      switch (ds.c) {
        case 'open':
          if (state.bulk) {
            state.selected.has(ds.key) ? state.selected.delete(ds.key) : state.selected.add(ds.key);
            return render();
          }
          return openChat(ds.key);
        case 'bulk':
          state.bulk = !state.bulk;
          state.selected.clear();
          return render();
        case 'tagfilter':
          state.tagFilter = state.tagFilter === ds.tag ? '' : ds.tag;
          return render();
        case 'pin':
          return setChat(ds.key, (c) => ({ pinned: !c.pinned }));
        case 'move':
          return moveModal([ds.key]);
        case 'forget':
          return forget([ds.key]);
        case 'bulkforget':
          return state.selected.size && forget([...state.selected]);
        case 'bulkexport':
          return state.selected.size && CS.chat.exportMany([...state.selected], ds.fmt);
        case 'newfolder':
          return folderModal(null);
        case 'subfolder':
          return folderModal(null, ds.id);
        case 'editfolder':
          return folderModal(folders.find((f) => f.id === ds.id));
        case 'fold':
          await CS.store.update('folders', (fs) => {
            const f = fs.find((x) => x.id === ds.id);
            f.collapsed = !f.collapsed;
            return fs;
          });
          return panelApi.refresh();
        case 'exportfolder': {
          const ids = new Set([ds.id]);
          let grew = true;
          while (grew) {
            grew = false;
            folders.forEach((f) => f.parentId && ids.has(f.parentId) && !ids.has(f.id) && (ids.add(f.id), (grew = true)));
          }
          const keys = Object.values(chats).filter((c) => ids.has(c.folderId)).map((c) => c.key);
          return keys.length ? CS.chat.exportMany(keys, 'md') : O.toast('Folder is empty.');
        }
        case 'delfolder': {
          const f = folders.find((x) => x.id === ds.id);
          if (!confirm(`Delete folder "${f.name}"? Its chats and subfolders move up one level.`)) return;
          await CS.store.update('folders', (fs) => fs.filter((x) => x.id !== ds.id).map((x) => (x.parentId === ds.id ? { ...x, parentId: f.parentId || null } : x)));
          await CS.store.update('chats', (cs) => {
            Object.values(cs).forEach((c) => c.folderId === ds.id && (c.folderId = f.parentId || null));
            return cs;
          });
          return panelApi.refresh();
        }
      }
    }

    // prompts
    if (ds.p) {
      const p = prompts.find((x) => x.id === ds.id);
      const c = chains.find((x) => x.id === ds.id);
      switch (ds.p) {
        case 'new':
          return promptModal(null);
        case 'edit':
          return promptModal(p);
        case 'del':
          if (!confirm(`Delete prompt "${p.title}"?`)) return;
          await CS.store.update('prompts', (ps) => ps.filter((x) => x.id !== ds.id));
          return panelApi.refresh();
        case 'use':
          return CS.composer.insertPrompt(p.body, { replace: false });
        case 'newchain':
          return chainModal(null);
        case 'editchain':
          return chainModal(c);
        case 'delchain':
          if (!confirm(`Delete chain "${c.title}"?`)) return;
          await CS.store.update('chains', (cs) => cs.filter((x) => x.id !== ds.id));
          return panelApi.refresh();
        case 'run':
          panelApi.close();
          return CS.composer.runChain(c);
        case 'lib':
          state.showLib = !state.showLib;
          return render();
        case 'libcat':
          state.libCat = ds.cat;
          return render();
        case 'libuse':
          return CS.composer.insertPrompt(CS.LIBRARY[ds.i].body, { replace: false });
        case 'libsave': {
          const l = CS.LIBRARY[ds.i];
          await CS.store.update('prompts', (ps) => [{ id: U.uid(), title: l.title, body: l.body, tags: [l.cat.toLowerCase()], createdAt: Date.now() }, ...ps]);
          O.toast(`Saved "${l.title}" to your prompts`);
          return panelApi.refresh();
        }
      }
    }

    // bookmarks
    if (ds.b) {
      const b = bookmarks.find((x) => x.id === ds.id);
      switch (ds.b) {
        case 'jump':
          return goTo(b.url, b.platform, b.msgIndex);
        case 'edit':
          return editBookmark(b.id);
        case 'copy':
          await navigator.clipboard.writeText(b.text);
          return O.toast('Copied');
        case 'del':
          await CS.store.update('bookmarks', (list) => list.filter((x) => x.id !== ds.id));
          return panelApi.refresh();
        case 'export': {
          const md = bookmarks
            .map((x) => `## ${x.title}\n\n_${CS.PLATFORMS[x.platform]?.name} · ${new Date(x.createdAt).toLocaleString()} · ${x.url}_\n\n${x.note ? `**Note:** ${x.note}\n\n` : ''}${x.text}\n`)
            .join('\n---\n\n');
          return U.download(`threadkeeper-bookmarks-${U.today()}.md`, md, 'text/markdown');
        }
      }
    }

    // search
    if (ds.s === 'open') return goTo(ds.url, ds.plat, Number(ds.i));
    if (ds.s === 'export') {
      const s = state.search;
      const md =
        `# Search: "${s.q}"\n\n_${new Date().toLocaleString()}_\n\n` +
        state.results.map((r) => `## ${r.title}\n\n_${CS.PLATFORMS[r.platform]?.name} · ${r.url}_\n\n${r.hits.map((h) => `- **${h.role === 'user' ? 'You' : 'AI'}:** ${h.snippet}`).join('\n')}\n`).join('\n');
      return U.download(`threadkeeper-search-${U.slug(s.q)}.md`, md, 'text/markdown');
    }

    // tools
    if (ds.t) {
      switch (ds.t) {
        case 'export':
          return CS.chat.exportChat(ds.fmt);
        case 'copyall':
          await navigator.clipboard.writeText(CS.chat.format(CS.chat.snapshot(), 'md'));
          return O.toast('Chat copied as Markdown');
        case 'handoff':
          return CS.chat.handoff(ds.to);
        case 'find':
          panelApi.close();
          return O.openFind();
        case 'collapse':
          return O.collapseAll();
        case 'speak':
          return O.speakLast();
        case 'palette':
          panelApi.close();
          return CS.composer.openPalette();
        case 'settings':
          return chrome.runtime.sendMessage({ type: 'openTab', url: 'options/options.html' });
        case 'reindex':
          CS.chat._lastHash = '';
          await CS.chat.index();
          O.toast('Indexed');
          return panelApi.refresh();
      }
    }
  });

  async function goTo(url, platform, msgIndex) {
    if (!url) return;
    if (url === P.url()) {
      if (msgIndex >= 0) O.scrollToMessage(msgIndex);
      return;
    }
    if (msgIndex >= 0) await chrome.storage.local.set({ pendingJump: { url, msgIndex, createdAt: Date.now() } });
    if (platform === P.id) location.href = url;
    else window.open(url, '_blank');
  }
})();
