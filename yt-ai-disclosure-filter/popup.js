const CACHE_KEY = "yt_ai_disclosure_cache_v3";
const STATS_KEY = "yt_ai_disclosure_stats_v1";

const DEFAULT_SETTINGS = {
  enabled: true,
  mode: "hide",
  surfaces: {
    home: true,
    search: true,
    sidebar: true,
    shorts: true
  }
};

const els = {
  enabled: document.getElementById("enabledToggle"),
  mode: document.getElementById("modeSelect"),
  home: document.getElementById("surfHome"),
  search: document.getElementById("surfSearch"),
  sidebar: document.getElementById("surfSidebar"),
  shorts: document.getElementById("surfShorts"),
  hiddenCount: document.getElementById("hiddenCount"),
  clearCacheBtn: document.getElementById("clearCacheBtn")
};

async function loadState() {
  const data = await chrome.storage.local.get(["settings", STATS_KEY]);
  const settings = {
    ...DEFAULT_SETTINGS,
    ...(data.settings || {}),
    surfaces: { ...DEFAULT_SETTINGS.surfaces, ...(data.settings?.surfaces || {}) }
  };

  els.enabled.checked = settings.enabled;
  els.mode.value = settings.mode;
  els.home.checked = settings.surfaces.home;
  els.search.checked = settings.surfaces.search;
  els.sidebar.checked = settings.surfaces.sidebar;
  els.shorts.checked = settings.surfaces.shorts;

  const stats = data[STATS_KEY] || { hiddenTotal: 0 };
  els.hiddenCount.textContent = String(stats.hiddenTotal || 0);
}

async function saveSettings() {
  const settings = {
    enabled: els.enabled.checked,
    mode: els.mode.value,
    surfaces: {
      home: els.home.checked,
      search: els.search.checked,
      sidebar: els.sidebar.checked,
      shorts: els.shorts.checked
    }
  };
  await chrome.storage.local.set({ settings });
}

[els.enabled, els.mode, els.home, els.search, els.sidebar, els.shorts].forEach((el) => {
  el.addEventListener("change", saveSettings);
});

els.clearCacheBtn.addEventListener("click", async () => {
  await chrome.storage.local.remove(CACHE_KEY);
  els.clearCacheBtn.textContent = "Cleared!";
  setTimeout(() => {
    els.clearCacheBtn.textContent = "Clear Cache";
  }, 1200);
});

loadState();
