(async () => {
  const CS = globalThis.CS;
  const settings = await CS.store.get('settings');
  const [chats, folders, stats] = await Promise.all(['chats', 'folders', 'stats'].map((k) => CS.store.get(k)));
  document.getElementById('n-chats').textContent = Object.keys(chats).length;
  document.getElementById('n-folders').textContent = folders.length;
  document.getElementById('n-today').textContent = stats.days[new Date().toISOString().slice(0, 10)]?.prompts || 0;

  const plats = document.getElementById('plats');
  for (const [id, p] of Object.entries(CS.PLATFORMS)) {
    const row = document.createElement('label');
    row.className = 'plat';
    row.innerHTML = `<span><span class="dot" style="background:${p.color}"></span> ${p.name}</span><input type="checkbox" class="switch">`;
    const cb = row.querySelector('input');
    cb.checked = settings.platforms[id] !== false;
    cb.onchange = () => CS.store.update('settings', (s) => ((s.platforms[id] = cb.checked), s));
    plats.appendChild(row);
  }

  const acc = document.getElementById('accents');
  for (const c of CS.ACCENTS) {
    const b = document.createElement('button');
    b.style.background = c;
    b.className = 'sw' + (c === settings.accent ? ' on' : '');
    b.title = c;
    b.onclick = async () => {
      await CS.store.update('settings', (s) => ((s.accent = c), s));
      acc.querySelectorAll('.sw').forEach((x) => x.classList.toggle('on', x === b));
    };
    acc.appendChild(b);
  }
  document.getElementById('opts').onclick = () => chrome.runtime.openOptionsPage();
})();
