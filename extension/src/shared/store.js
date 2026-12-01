// Thin wrapper over chrome.storage.local with defaults. Shared by content scripts and extension pages.
(() => {
  const CS = (globalThis.CS = globalThis.CS || {});
  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

  CS.store = {
    async get(key) {
      const r = await chrome.storage.local.get(key);
      const def = CS.DEFAULTS[key];
      if (r[key] === undefined) return clone(def);
      if (def && typeof def === 'object' && !Array.isArray(def) && key === 'settings') {
        return deepMerge(clone(def), r[key]);
      }
      return r[key];
    },
    async set(key, value) {
      await chrome.storage.local.set({ [key]: value });
    },
    async update(key, fn) {
      const cur = await this.get(key);
      const next = (await fn(cur)) ?? cur;
      await this.set(key, next);
      return next;
    },
    onChange(fn) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local') fn(changes);
      });
    },
  };

  function deepMerge(base, over) {
    for (const [k, v] of Object.entries(over || {})) {
      if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') {
        base[k] = deepMerge(base[k], v);
      } else base[k] = v;
    }
    return base;
  }
})();
