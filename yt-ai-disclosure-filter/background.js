const OLD_CACHES = ["yt_ai_disclosure_cache_v1", "yt_ai_disclosure_cache_v2"];
const STATS_KEY = "yt_ai_disclosure_stats_v1";

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.storage.local.remove(OLD_CACHES);
  const defaults = {
    enabled: true,
    mode: "hide",
    surfaces: {
      home: true,
      search: true,
      sidebar: true,
      shorts: true
    }
  };
  const existing = await chrome.storage.local.get(["settings", STATS_KEY]);
  if (!existing.settings) {
    await chrome.storage.local.set({ settings: defaults });
  }
  if (!existing[STATS_KEY]) {
    await chrome.storage.local.set({ [STATS_KEY]: { hiddenTotal: 0 } });
  }
});
