(() => {
  const CACHE_KEY = "yt_ai_disclosure_cache_v3";
  const STATS_KEY = "yt_ai_disclosure_stats_v1";
  const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const MAX_CACHE_ENTRIES = 5000;
  const MAX_CONCURRENT = 2;
  const REQUEST_DELAY_MS = 200;
  const COOLDOWN_MS = 5 * 60 * 1000;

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

  let settings = structuredClone(DEFAULT_SETTINGS);
  let persistentCache = {};
  const cardState = new WeakMap(); // element -> { videoId, isAI }
  const observedCards = new WeakSet();
  const inFlight = new Map();
  const queue = [];
  let activeCount = 0;
  let rateLimitedUntil = 0;
  let scanTimer = null;
  let cacheSaveTimer = null;

  const CARD_SELECTORS = [
    "ytd-rich-item-renderer",
    "ytd-grid-video-renderer",
    "ytd-video-renderer",
    "ytd-compact-video-renderer",
    "ytd-reel-item-renderer",
    "ytm-shorts-lockup-view-model",
    "ytm-shorts-lockup-view-model-v2",
    "yt-lockup-view-model"
  ].join(", ");

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function getSurfaceType() {
    const path = location.pathname;
    if (path.startsWith("/results")) return "search";
    if (path.startsWith("/watch")) return "sidebar";
    if (path.startsWith("/shorts")) return "shorts";
    return "home";
  }

  function isSurfaceEnabled(card) {
    if (!settings.enabled) return false;
    if (
      card.matches("ytd-reel-item-renderer, ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2") ||
      card.closest("ytd-reel-shelf-renderer, ytd-rich-shelf-renderer[is-shorts]")
    ) {
      return settings.surfaces.shorts;
    }
    const surface = getSurfaceType();
    return Boolean(settings.surfaces[surface]);
  }

  function extractVideoId(card) {
    const link = card.querySelector('a[href*="/watch?v="], a[href*="/shorts/"]');
    if (!link) return null;
    try {
      const url = new URL(link.getAttribute("href"), location.origin);
      if (url.pathname.startsWith("/shorts/")) {
        const parts = url.pathname.split("/");
        return parts[2] || null;
      }
      return url.searchParams.get("v");
    } catch {
      return null;
    }
  }

  function hasInlineDisclosure(card) {
    return Boolean(card.querySelector('a[href*="15447836"]'));
  }

  function hasOfficialAIDisclosure(rawText) {
    const marker = '"howThisWasMadeSectionViewModel"';
    let searchFrom = 0;
    while (true) {
      const idx = rawText.indexOf(marker, searchFrom);
      if (idx === -1) break;
      const sectionSlice = rawText.slice(idx, idx + 4000);
      if (sectionSlice.includes("15447836")) {
        return true;
      }
      searchFrom = idx + marker.length;
    }
    if (/"metadataBadgeRenderer"\s*:\s*\{[^}]*"label"\s*:\s*"AI"/.test(rawText)) {
      return true;
    }
    return false;
  }

  function scheduleCacheSave() {
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = setTimeout(async () => {
      const entries = Object.entries(persistentCache);
      if (entries.length > MAX_CACHE_ENTRIES) {
        entries.sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
        persistentCache = Object.fromEntries(entries.slice(0, MAX_CACHE_ENTRIES));
      }
      await chrome.storage.local.set({ [CACHE_KEY]: persistentCache });
    }, 1000);
  }

  async function incrementHiddenCount(delta) {
    if (delta <= 0) return;
    const data = await chrome.storage.local.get(STATS_KEY);
    const stats = data[STATS_KEY] || { hiddenTotal: 0 };
    stats.hiddenTotal = (stats.hiddenTotal || 0) + delta;
    await chrome.storage.local.set({ [STATS_KEY]: stats });
  }

  function applyCardVisual(card, isAI) {
    card.classList.remove("yt-ai-filter-hidden", "yt-ai-filter-faded");
    const existingBadge = card.querySelector(".yt-ai-filter-badge");
    if (existingBadge) existingBadge.remove();

    if (!isAI || !isSurfaceEnabled(card)) {
      return;
    }

    if (settings.mode === "fade") {
      card.classList.add("yt-ai-filter-faded");
      const badge = document.createElement("span");
      badge.className = "yt-ai-filter-badge";
      badge.textContent = "AI Disclosed";
      card.style.position = card.style.position || "relative";
      card.appendChild(badge);
    } else {
      card.classList.add("yt-ai-filter-hidden");
    }
  }

  async function fetchVideoDisclosure(videoId) {
    if (Date.now() < rateLimitedUntil) {
      return null;
    }
    try {
      const response = await fetch("/youtubei/v1/next?prettyPrint=false", {
        method: "POST",
        credentials: "omit",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-FieldMask": "engagementPanels,contents.twoColumnWatchNextResults.results.results.contents.videoPrimaryInfoRenderer.badges"
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: "WEB",
              clientVersion: "2.20261206.00.00"
            }
          },
          videoId
        })
      });

      if (response.status === 429 || (response.url && response.url.includes("/sorry/"))) {
        rateLimitedUntil = Date.now() + COOLDOWN_MS;
        return null;
      }
      if (!response.ok) {
        return null;
      }
      const text = await response.text();
      return hasOfficialAIDisclosure(text);
    } catch {
      return null;
    }
  }

  function checkVideo(videoId) {
    const cached = persistentCache[videoId];
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return Promise.resolve(Boolean(cached.isAI));
    }
    if (inFlight.has(videoId)) {
      return inFlight.get(videoId);
    }
    const promise = new Promise((resolve) => {
      queue.push({ videoId, resolve });
      processQueue();
    });
    inFlight.set(videoId, promise);
    return promise;
  }

  function processQueue() {
    while (activeCount < MAX_CONCURRENT && queue.length > 0) {
      const { videoId, resolve } = queue.shift();
      activeCount++;
      fetchVideoDisclosure(videoId)
        .then((isAI) => {
          if (isAI !== null) {
            persistentCache[videoId] = { isAI, ts: Date.now() };
            scheduleCacheSave();
            if (isAI) {
              incrementHiddenCount(1);
            }
          }
          resolve(isAI);
        })
        .finally(async () => {
          await sleep(REQUEST_DELAY_MS);
          activeCount--;
          inFlight.delete(videoId);
          processQueue();
        });
    }
  }

  function refreshAllCards() {
    const cards = document.querySelectorAll(CARD_SELECTORS);
    for (const card of cards) {
      const state = cardState.get(card);
      if (state) {
        applyCardVisual(card, state.isAI);
      }
    }
  }

  async function processCard(card) {
    if (!settings.enabled || !isSurfaceEnabled(card)) return;
    const videoId = extractVideoId(card);
    if (!videoId) return;

    const prev = cardState.get(card);
    if (prev && prev.videoId === videoId) {
      applyCardVisual(card, prev.isAI);
      return;
    }

    if (hasInlineDisclosure(card)) {
      persistentCache[videoId] = { isAI: true, ts: Date.now() };
      scheduleCacheSave();
      cardState.set(card, { videoId, isAI: true });
      applyCardVisual(card, true);
      incrementHiddenCount(1);
      return;
    }

    cardState.set(card, { videoId, isAI: false });
    const isAI = await checkVideo(videoId);
    if (isAI === true) {
      const currentId = extractVideoId(card);
      if (currentId === videoId) {
        cardState.set(card, { videoId, isAI: true });
        applyCardVisual(card, true);
      }
    }
  }

  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          processCard(entry.target);
        }
      }
    },
    { rootMargin: "600px 0px" }
  );

  function scanCards() {
    if (!settings.enabled) {
      refreshAllCards();
      return;
    }
    const cards = document.querySelectorAll(CARD_SELECTORS);
    for (const card of cards) {
      if (!observedCards.has(card)) {
        observedCards.add(card);
        intersectionObserver.observe(card);
      } else {
        const rect = card.getBoundingClientRect();
        if (rect.top < window.innerHeight + 600 && rect.bottom > -600) {
          processCard(card);
        }
      }
    }
  }

  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scanCards, 250);
  }

  async function init() {
    const data = await chrome.storage.local.get(["settings", CACHE_KEY]);
    if (data.settings) {
      settings = {
        ...DEFAULT_SETTINGS,
        ...data.settings,
        surfaces: { ...DEFAULT_SETTINGS.surfaces, ...(data.settings.surfaces || {}) }
      };
    }
    if (data[CACHE_KEY]) {
      persistentCache = data[CACHE_KEY];
    }

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.settings && changes.settings.newValue) {
        settings = {
          ...DEFAULT_SETTINGS,
          ...changes.settings.newValue,
          surfaces: { ...DEFAULT_SETTINGS.surfaces, ...(changes.settings.newValue.surfaces || {}) }
        };
        if (settings.enabled) {
          scanCards();
        }
        refreshAllCards();
      }
      if (area === "local" && changes[CACHE_KEY] && !changes[CACHE_KEY].newValue) {
        persistentCache = {};
      }
    });

    const observer = new MutationObserver(scheduleScan);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("yt-navigate-finish", scheduleScan);
    window.addEventListener("yt-page-data-updated", scheduleScan);
    scanCards();
  }

  init();
})();
