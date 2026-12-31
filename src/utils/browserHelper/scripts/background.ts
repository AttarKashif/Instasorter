import { HELPER_BUNDLE_VERSION, HELPER_MAX_BATCH_SIZE } from '../types';

export function buildBackgroundJs(appOrigins: string[]): string {
  const defaultOrigin = appOrigins[0] || 'http://localhost:3000';
  const originsLiteral = JSON.stringify(appOrigins);

  return `(() => {
  const DEFAULT_ORIGIN = ${JSON.stringify(defaultOrigin)};
  const INITIAL_ORIGINS = ${originsLiteral};
  const BUNDLE_VERSION = '${HELPER_BUNDLE_VERSION}';
  const MAX_ACTIVITY = 20;

  let appTabId = null;
  let syncCancelled = false;
  let syncPaused = false;
  let syncRunning = false;
  let sessionSavedCount = 0;
  let pairingToken = '';

  const DEFAULT_SETTINGS = {
    showFloatingButton: true,
    floatingPosition: 'bottom-right',
    passiveSaveCapture: false,
    autoFetchUnavailable: false,
    pacingPreset: 'gentle',
    qualityPreset: 'balanced',
    maxOfflineSlides: 6,
    downloadShortVideos: false,
    maxVideoSizeMb: 6,
    useDedicatedWindow: false,
    autoTagPrefix: '',
    allowedOrigins: INITIAL_ORIGINS,
    theme: 'auto',
    maxPerBatch: 3,
    maxPerHour: 8,
    maxPerDay: 20,
    minDelaySec: 25,
    batchCooldownMin: 30,
    errorCooldownMin: 240,
  };

  const HOUR_MS = 60 * 60 * 1000;
  const DAY_MS = 24 * 60 * 60 * 1000;

  function clampRule(val, min, max, fallback) {
    const n = Math.round(Number(val));
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function sanitizeSafetyRules(raw, settings) {
    const src = raw && typeof raw === 'object' ? raw : (settings || {});
    const maxPerBatch = clampRule(src.maxPerBatch, 1, ${HELPER_MAX_BATCH_SIZE}, 3);
    const maxPerHour = Math.max(maxPerBatch, clampRule(src.maxPerHour, 1, 25, 8));
    const maxPerDay = Math.max(maxPerHour, clampRule(src.maxPerDay, 1, 60, 20));
    const minDelaySec = clampRule(src.minDelaySec, 10, 120, 25);
    const batchCooldownMin = clampRule(src.batchCooldownMin, 15, 240, 30);
    const errorCooldownMin = clampRule(src.errorCooldownMin, 60, 1440, 240);
    return { maxPerBatch, maxPerHour, maxPerDay, minDelaySec, batchCooldownMin, errorCooldownMin };
  }

  async function getSafetyState() {
    const now = Date.now();
    const cutoff = now - DAY_MS;
    try {
      const res = await chrome.storage.local.get({ safetyState: null });
      const raw = res.safetyState && typeof res.safetyState === 'object' ? res.safetyState : {};
      const fetchTimestamps = (Array.isArray(raw.fetchTimestamps) ? raw.fetchTimestamps : [])
        .filter(ts => typeof ts === 'number' && Number.isFinite(ts) && ts > cutoff && ts <= now + 60000)
        .sort((a, b) => a - b);
      const cooldownUntil = Number(raw.cooldownUntil) > now ? Number(raw.cooldownUntil) : 0;
      return {
        fetchTimestamps,
        cooldownUntil,
        cooldownReason: cooldownUntil > 0 ? (raw.cooldownReason || 'batch') : null,
        consecutiveErrors: Math.max(0, Number(raw.consecutiveErrors) || 0),
      };
    } catch {
      return { fetchTimestamps: [], cooldownUntil: 0, cooldownReason: null, consecutiveErrors: 0 };
    }
  }

  async function saveSafetyState(state) {
    const now = Date.now();
    const cutoff = now - DAY_MS;
    const clean = {
      fetchTimestamps: (Array.isArray(state.fetchTimestamps) ? state.fetchTimestamps : [])
        .filter(ts => typeof ts === 'number' && Number.isFinite(ts) && ts > cutoff && ts <= now + 60000)
        .sort((a, b) => a - b),
      cooldownUntil: Number(state.cooldownUntil) > now ? Number(state.cooldownUntil) : 0,
      cooldownReason: Number(state.cooldownUntil) > now ? (state.cooldownReason || 'batch') : null,
      consecutiveErrors: Math.max(0, Number(state.consecutiveErrors) || 0),
    };
    try {
      await chrome.storage.local.set({ safetyState: clean });
    } catch (_) {}
    return clean;
  }

  function withJitter(baseMs) {
    const minExtra = Math.max(1500, Math.round(baseMs * 0.2));
    const maxExtra = Math.max(4000, Math.round(baseMs * 0.65));
    const jitter = minExtra + Math.floor(Math.random() * Math.max(1, maxExtra - minExtra));
    return baseMs + jitter;
  }

  function getPairingToken() {
    if (!pairingToken) {
      const arr = new Uint8Array(16);
      crypto.getRandomValues(arr);
      pairingToken = Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    return pairingToken;
  }

  function getPacingDelayMs(preset, rules) {
    const ruleMinMs = rules && Number(rules.minDelaySec) >= 10 ? Number(rules.minDelaySec) * 1000 : 10000;
    let base = { settle: 3200, between: 18000, fastBetween: 18000 };
    if (preset === 'gentle') base = { settle: 4000, between: 25000, fastBetween: 25000 };
    else if (preset === 'fast') base = { settle: 2800, between: 12000, fastBetween: 12000 };
    return {
      settle: base.settle,
      between: Math.max(base.between, ruleMinMs),
      fastBetween: Math.max(base.fastBetween, ruleMinMs),
    };
  }

  async function getSettings() {
    try {
      const res = await chrome.storage.local.get({ helperSettings: null });
      return Object.assign({}, DEFAULT_SETTINGS, res.helperSettings || {});
    } catch {
      return Object.assign({}, DEFAULT_SETTINGS);
    }
  }

  async function logActivity(kind, label, detail) {
    try {
      const res = await chrome.storage.local.get({ activityLog: [] });
      const list = Array.isArray(res.activityLog) ? res.activityLog : [];
      list.unshift({ ts: Date.now(), kind, label, detail: detail || undefined });
      await chrome.storage.local.set({ activityLog: list.slice(0, MAX_ACTIVITY) });
    } catch (_) {}
  }

  async function getDeletedShortcodes() {
    try {
      const res = await chrome.storage.local.get({ deletedShortcodes: [] });
      const list = Array.isArray(res.deletedShortcodes) ? res.deletedShortcodes : [];
      return new Set(list.filter(x => typeof x === 'string' && x.length > 0));
    } catch {
      return new Set();
    }
  }

  async function rememberDeletedShortcode(shortcode) {
    const clean = typeof shortcode === 'string' ? shortcode.trim() : '';
    if (!clean) return;
    try {
      const set = await getDeletedShortcodes();
      if (!set.has(clean)) {
        set.add(clean);
        await chrome.storage.local.set({ deletedShortcodes: Array.from(set).slice(-5000) });
      }
      const store = await chrome.storage.local.get({ unavailableUrls: [] });
      if (Array.isArray(store.unavailableUrls)) {
        const filtered = store.unavailableUrls.filter(u => extractShortcode(u) !== clean);
        if (filtered.length !== store.unavailableUrls.length) {
          await chrome.storage.local.set({ unavailableUrls: filtered });
        }
      }
    } catch (_) {}
  }

  async function clearDeletedShortcodes(targetList) {
    try {
      if (Array.isArray(targetList) && targetList.length > 0) {
        const set = await getDeletedShortcodes();
        for (const sc of targetList) set.delete(sc);
        await chrome.storage.local.set({ deletedShortcodes: Array.from(set).slice(-5000) });
      } else {
        await chrome.storage.local.set({ deletedShortcodes: [] });
      }
    } catch (_) {}
  }

  const BACKOFF_MS = 24 * 60 * 60 * 1000;
  const BACKOFF_FAIL_THRESHOLD = 3;

  async function getFailedBackoffMap() {
    try {
      const res = await chrome.storage.local.get({ failedPostBackoff: {} });
      return res.failedPostBackoff && typeof res.failedPostBackoff === 'object' ? res.failedPostBackoff : {};
    } catch {
      return {};
    }
  }

  async function recordFailedBackoff(shortcode) {
    const clean = typeof shortcode === 'string' ? shortcode.trim() : '';
    if (!clean) return;
    try {
      const map = await getFailedBackoffMap();
      const prev = map[clean] || { count: 0, skipUntil: 0 };
      const count = (Number(prev.count) || 0) + 1;
      map[clean] = {
        count,
        skipUntil: count >= BACKOFF_FAIL_THRESHOLD ? Date.now() + BACKOFF_MS : 0,
      };
      // Prune expired or excessive entries
      const now = Date.now();
      const keys = Object.keys(map);
      if (keys.length > 1000) {
        for (const k of keys) {
          if (map[k] && map[k].skipUntil > 0 && map[k].skipUntil < now) delete map[k];
        }
      }
      await chrome.storage.local.set({ failedPostBackoff: map });
    } catch (_) {}
  }

  async function clearFailedBackoff(shortcode) {
    const clean = typeof shortcode === 'string' ? shortcode.trim() : '';
    if (!clean) return;
    try {
      const map = await getFailedBackoffMap();
      if (map[clean]) {
        delete map[clean];
        await chrome.storage.local.set({ failedPostBackoff: map });
      }
    } catch (_) {}
  }

  async function bumpSessionBadge() {
    sessionSavedCount += 1;
    try {
      await chrome.action.setBadgeText({ text: String(sessionSavedCount) });
      await chrome.action.setBadgeBackgroundColor({ color: '#0095f6' });
    } catch (_) {}
  }

  function isPrivateDevOrigin(origin) {
    try {
      const p = new URL(origin);
      return (
        p.protocol === 'https:' &&
        p.hostname.startsWith('ais-dev-') &&
        p.hostname.endsWith('.run.app')
      );
    } catch {
      return false;
    }
  }



  function normalizeOrigin(raw) {
    try {
      const p = new URL(String(raw || ''));
      if (p.protocol === 'https:') return p.origin;
      if (p.protocol === 'http:' && (p.hostname === 'localhost' || p.hostname === '127.0.0.1')) return p.origin;
      return null;
    } catch {
      return null;
    }
  }

  async function getAllowedOrigins() {
    const s = await getSettings();
    const rawList = Array.isArray(s.allowedOrigins) && s.allowedOrigins.length > 0
      ? s.allowedOrigins
      : INITIAL_ORIGINS;
    const out = [];
    const seen = new Set();
    for (const item of rawList) {
      const clean = normalizeOrigin(item);
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
    if (out.length === 0) out.push(DEFAULT_ORIGIN);
    return out;
  }

  async function saveLastWorkingAppOrigin(rawOrigin) {
    const clean = normalizeOrigin(rawOrigin);
    if (!clean) return;
    const origins = await getAllowedOrigins();
    if (!origins.includes(clean)) return;
    try {
      await chrome.storage.local.set({ lastWorkingAppOrigin: clean });
    } catch (_) {}
  }

  async function getPreferredOpenUrl(origins) {
    const list = Array.isArray(origins) && origins.length > 0 ? origins : await getAllowedOrigins();
    try {
      const res = await chrome.storage.local.get({ lastWorkingAppOrigin: '' });
      const saved = normalizeOrigin(res.lastWorkingAppOrigin);
      if (saved && list.includes(saved)) {
        return saved + '/';
      }
    } catch (_) {}
    return (list[0] || DEFAULT_ORIGIN) + '/';
  }

  async function getSavedAppTabId() {
    if (appTabId !== null) {
      try {
        await chrome.tabs.get(appTabId);
        return appTabId;
      } catch {
        appTabId = null;
      }
    }
    try {
      const res = await chrome.storage.session.get('appTabId');
      if (typeof res.appTabId === 'number') {
        try {
          await chrome.tabs.get(res.appTabId);
          appTabId = res.appTabId;
          return appTabId;
        } catch (_) {}
      }
    } catch (_) {}
    try {
      const origins = await getAllowedOrigins();
      for (const origin of origins) {
        const tabs = await chrome.tabs.query({ url: origin + '/*' });
        if (tabs[0] && typeof tabs[0].id === 'number') {
          appTabId = tabs[0].id;
          return appTabId;
        }
      }
    } catch (_) {}
    return null;
  }

  async function saveAppTabId(id) {
    appTabId = id;
    try {
      await chrome.storage.session.set({ appTabId: id });
    } catch (_) {}
  }

  async function notifyApp(type, payload) {
    const tid = await getSavedAppTabId();
    if (tid === null) return false;
    try {
      await chrome.tabs.sendMessage(tid, { type, payload: payload || {} });
      return true;
    } catch {
      return false;
    }
  }

  function isAllowedIgUrl(urlStr) {
    try {
      const p = new URL(urlStr);
      return (
        p.protocol === 'https:' &&
        (p.hostname === 'www.instagram.com' ||
          p.hostname === 'instagram.com' ||
          p.hostname === 'm.instagram.com')
      );
    } catch {
      return false;
    }
  }

  function extractShortcode(urlStr) {
    try {
      const p = new URL(urlStr);
      const m = p.pathname.match(/\\/(p|reel|reels|tv)\\/([A-Za-z0-9_-]{5,24})/);
      return m ? m[2] : '';
    } catch {
      return '';
    }
  }

  async function saveQueueState(state) {
    try {
      if (!state) {
        await chrome.storage.local.remove('savedSyncQueue');
      } else {
        await chrome.storage.local.set({ savedSyncQueue: state });
      }
    } catch (_) {}
  }

  async function getQueueState() {
    try {
      const res = await chrome.storage.local.get({ savedSyncQueue: null });
      return res.savedSyncQueue;
    } catch {
      return null;
    }
  }

  async function waitForTabComplete(tabId, timeoutMs) {
    try {
      const current = await chrome.tabs.get(tabId);
      if (current && current.status === 'complete') return;
    } catch {
      return;
    }
    return new Promise(resolve => {
      let done = false;
      let timer = null;
      function finish() {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
      function onUpdated(id, info) {
        if (id === tabId && info.status === 'complete') finish();
      }
      chrome.tabs.onUpdated.addListener(onUpdated);
      timer = setTimeout(finish, timeoutMs);
    });
  }

  async function ensureCaptureInjected(tabId) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['ig-capture.js'],
      });
    } catch (_) {}
  }

  async function findExistingInstagramTab() {
    try {
      const tabs = await chrome.tabs.query({
        url: ['https://www.instagram.com/*', 'https://m.instagram.com/*'],
      });
      const valid = tabs.find(t => t && typeof t.id === 'number' && !String(t.url || '').includes('/accounts/login'));
      return valid || tabs[0] || null;
    } catch {
      return null;
    }
  }

  async function fastFetchInTab(tabId, url) {
    try {
      const res = await chrome.tabs.sendMessage(tabId, {
        type: 'ig_fetch_post_fast',
        url,
        options: { batch: true },
      });
      if (res && typeof res === 'object') return res;
    } catch {
      await ensureCaptureInjected(tabId);
    }
    return { ok: false, reason: 'needs_tab', error: 'Could not run fast fetch inside Instagram tab.' };
  }

  async function captureTab(tabId) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await chrome.tabs.sendMessage(tabId, {
          type: 'ig_capture_post',
          options: { includeDataUrls: true, walkCarousels: true },
        });
        if (res && (res.ok || res.pauseQueue)) return res;
        if (res && (res.reason === 'deleted' || res.reason === 'private_or_login')) return res;
      } catch {
        await ensureCaptureInjected(tabId);
      }
      await new Promise(r => setTimeout(r, 850 * Math.pow(2, attempt)));
    }
    return { ok: false, reason: 'slow_load', error: 'Post did not finish loading in time.' };
  }

  async function runBatchSync(rawUrls, startIndex, incomingRules) {
    if (syncRunning) return;
    const s = await getSettings();
    const rules = sanitizeSafetyRules(incomingRules || s.safetyRules, s);
    let safetyState = await getSafetyState();
    const nowTs = Date.now();
    const hourUsed = safetyState.fetchTimestamps.filter(ts => ts > nowTs - HOUR_MS).length;
    const dayUsed = safetyState.fetchTimestamps.length;
    const remHour = Math.max(0, rules.maxPerHour - hourUsed);
    const remDay = Math.max(0, rules.maxPerDay - dayUsed);
    const allowedCount = safetyState.cooldownUntil > nowTs ? 0 : Math.min(rules.maxPerBatch, remHour, remDay);

    if (allowedCount <= 0) {
      const waitMin = Math.max(1, Math.ceil((Math.max(safetyState.cooldownUntil - nowTs, 60000)) / 60000));
      const msg = safetyState.cooldownUntil > nowTs
        ? 'Cooling down to protect your Instagram account. Ready in about ' + waitMin + ' min.'
        : remDay <= 0
        ? 'Daily safety limit reached (' + dayUsed + '/' + rules.maxPerDay + '). Try again later.'
        : 'Hourly safety limit reached (' + hourUsed + '/' + rules.maxPerHour + '). Try again later.';
      await notifyApp('helper_sync_error', { error: msg, cooldownUntil: safetyState.cooldownUntil });
      return;
    }

    const deletedSet = await getDeletedShortcodes();
    const backoffMap = await getFailedBackoffMap();
    const skippedDeleted = [];
    const urls = (Array.isArray(rawUrls) ? rawUrls : [])
      .filter(isAllowedIgUrl)
      .filter(u => {
        const sc = extractShortcode(u);
        if (sc && deletedSet.has(sc)) {
          skippedDeleted.push({ url: u, shortcode: sc, reason: 'deleted' });
          return false;
        }
        if (sc && backoffMap[sc] && backoffMap[sc].skipUntil > nowTs) {
          skippedDeleted.push({ url: u, shortcode: sc, reason: 'backoff' });
          return false;
        }
        return true;
      })
      .slice(0, allowedCount);
    if (urls.length === 0) {
      await notifyApp('helper_sync_done', {
        total: skippedDeleted.length,
        completed: skippedDeleted.length,
        captured: 0,
        failed: skippedDeleted.length,
        deletedSkipped: skippedDeleted.length,
        skipped: skippedDeleted,
      });
      return;
    }

    const pacing = getPacingDelayMs(s.pacingPreset, rules);
    syncRunning = true;
    syncCancelled = false;
    syncPaused = false;
    let completed = Number(startIndex) || 0;
    let captured = 0;
    let failed = skippedDeleted.length;
    let attemptedInRun = 0;
    let consecutiveRunErrors = 0;
    const skipped = skippedDeleted.slice();

    let apiHostTabId = null;
    let ownsApiHostTab = false;
    let fallbackTabId = null;
    let fallbackWinId = null;

    try {
      // Strategy A: Reuse an existing logged-in Instagram tab ONLY (never silently open a new home tab in the background)
      const existingIgTab = await findExistingInstagramTab();
      if (existingIgTab && typeof existingIgTab.id === 'number') {
        apiHostTabId = existingIgTab.id;
        await ensureCaptureInjected(apiHostTabId);
      }

      const pendingIndices = [];
      for (let i = completed; i < urls.length; i++) {
        pendingIndices.push(i);
      }
      const inFlightIndices = new Set();
      let checkpointNotified = false;
      let fallbackChain = Promise.resolve();

      const runFallbackCapture = (url) => {
        const task = fallbackChain.then(async () => {
          if (syncCancelled || syncPaused) return null;
          if (fallbackTabId === null) {
            if (s.useDedicatedWindow) {
              const win = await chrome.windows.create({
                url,
                focused: false,
                type: 'normal',
                width: 900,
                height: 760,
              });
              fallbackWinId = win.id || null;
              fallbackTabId = (win.tabs && win.tabs[0] && win.tabs[0].id) || null;
            } else {
              const createdFallback = await chrome.tabs.create({ url, active: false });
              fallbackTabId = createdFallback.id || null;
            }
          } else {
            await chrome.tabs.update(fallbackTabId, { url });
          }
          if (fallbackTabId !== null) {
            await waitForTabComplete(fallbackTabId, 8000);
            await new Promise(r => setTimeout(r, pacing.settle));
            const capRes = await captureTab(fallbackTabId);
            await new Promise(r => setTimeout(r, pacing.between));
            return capRes;
          }
          return null;
        });
        fallbackChain = task.then(() => undefined, () => undefined);
        return task;
      };

      const getNextPersistIndex = () => {
        let minIdx = pendingIndices.length > 0 ? pendingIndices[0] : urls.length;
        for (const idx of inFlightIndices) {
          if (idx < minIdx) minIdx = idx;
        }
        return minIdx;
      };

      const worker = async () => {
        while (!syncCancelled) {
          while (syncPaused && !syncCancelled) {
            await notifyApp('helper_progress', {
              active: true,
              paused: true,
              pauseReason: checkpointNotified ? 'checkpoint' : 'user',
              total: urls.length,
              completed,
              captured,
              failed,
              currentShortcode: pendingIndices[0] !== undefined ? extractShortcode(urls[pendingIndices[0]]) : undefined,
              skipped,
            });
            await new Promise(r => setTimeout(r, 500));
          }
          if (syncCancelled) break;
          checkpointNotified = false;

          const idx = pendingIndices.shift();
          if (idx === undefined) break;
          inFlightIndices.add(idx);

          const url = urls[idx];
          const sc = extractShortcode(url);

          await saveQueueState({ urls, nextIndex: getNextPersistIndex(), total: urls.length });
          await notifyApp('helper_progress', {
            active: true,
            paused: false,
            total: urls.length,
            completed,
            captured,
            failed,
            currentShortcode: sc,
            fetchMethod: 'api',
            skipped,
          });

          let usedFastPath = false;
          try {
            let res = null;
            if (apiHostTabId !== null) {
              res = await fastFetchInTab(apiHostTabId, url);
              if (res && res.ok && res.post) {
                usedFastPath = true;
              }
            }

            // Serialized fallback tab load only when fast API/HTML fetch needs full JS hydration
            if ((!res || (!res.ok && !res.pauseQueue && res.reason !== 'deleted')) && !syncCancelled && !syncPaused) {
              res = await runFallbackCapture(url);
            }

            if (res && res.pauseQueue) {
              syncPaused = true;
              syncCancelled = true;
              const isRateLimit = res.reason === 'rate_limit';
              const lockMs = isRateLimit
                ? rules.errorCooldownMin * 60 * 1000
                : Math.max(rules.errorCooldownMin * 60 * 1000, DAY_MS);
              safetyState.cooldownUntil = Date.now() + lockMs;
              safetyState.cooldownReason = isRateLimit ? 'rate_limit' : 'checkpoint';
              safetyState = await saveSafetyState(safetyState);
              if (!checkpointNotified) {
                checkpointNotified = true;
                await logActivity('error', 'Cooldown: ' + (res.reason || 'checkpoint'), sc);
                await notifyApp('helper_sync_paused_checkpoint', {
                  reason: res.reason || 'checkpoint',
                  cooldownUntil: safetyState.cooldownUntil,
                  message: res.error || 'Instagram asked for verification or showed a warning. Sync stopped for 24h to protect your account.',
                });
              }
              break;
            }

            attemptedInRun += 1;
            safetyState.fetchTimestamps.push(Date.now());
            safetyState = await saveSafetyState(safetyState);

            if (res && res.ok && res.post) {
              captured += 1;
              consecutiveRunErrors = 0;
              safetyState.consecutiveErrors = 0;
              safetyState = await saveSafetyState(safetyState);
              await clearFailedBackoff(sc);
              await bumpSessionBadge();
              await logActivity('saved', '@' + (res.post.creatorUsername || 'instagram'), sc + (res.method ? ' · ' + res.method : ''));
              await notifyApp('helper_progress', {
                active: true,
                paused: false,
                total: urls.length,
                completed: completed + 1,
                captured,
                failed,
                currentShortcode: sc,
                currentThumbUrl: res.post.thumbnailUrl,
                fetchMethod: res.method || 'tab',
                skipped,
              });
              await notifyApp('helper_post_captured', { post: res.post });
            } else if (!syncCancelled) {
              failed += 1;
              const reason = (res && res.reason) || 'no_media';
              skipped.push({ url, shortcode: sc, reason });
              if (reason === 'deleted') {
                await rememberDeletedShortcode(sc);
                await notifyApp('helper_post_deleted', { url, shortcode: sc, reason: 'deleted' });
                await logActivity('skipped', sc || 'post', 'deleted (won\\'t retry)');
              } else {
                consecutiveRunErrors += 1;
                safetyState.consecutiveErrors = consecutiveRunErrors;
                await recordFailedBackoff(sc);
                await logActivity('skipped', sc || 'post', reason);
                if (consecutiveRunErrors >= 2) {
                  safetyState.cooldownUntil = Date.now() + rules.errorCooldownMin * 60 * 1000;
                  safetyState.cooldownReason = 'errors';
                  safetyState = await saveSafetyState(safetyState);
                  syncCancelled = true;
                  await notifyApp('helper_sync_paused_checkpoint', {
                    reason: 'rate_limit',
                    cooldownUntil: safetyState.cooldownUntil,
                    message: 'Stopped after 2 consecutive errors to protect your Instagram account.',
                  });
                  completed += 1;
                  break;
                }
              }
            }
          } catch {
            failed += 1;
            consecutiveRunErrors += 1;
            skipped.push({ url, shortcode: sc, reason: 'error' });
            await logActivity('skipped', sc || 'post', 'error');
            if (consecutiveRunErrors >= 2) {
              safetyState.cooldownUntil = Date.now() + rules.errorCooldownMin * 60 * 1000;
              safetyState.cooldownReason = 'errors';
              safetyState = await saveSafetyState(safetyState);
              syncCancelled = true;
              break;
            }
          } finally {
            inFlightIndices.delete(idx);
          }
          completed += 1;

          if (pendingIndices.length > 0 && !syncCancelled) {
            await new Promise(r => setTimeout(r, withJitter(usedFastPath ? pacing.fastBetween : pacing.between)));
          }
        }
      };

      // Strictly sequential (1 request at a time) to avoid triggering Instagram rate limits
      await worker();
    } finally {
      if (fallbackWinId !== null) {
        try { await chrome.windows.remove(fallbackWinId); } catch (_) {}
      } else if (fallbackTabId !== null) {
        try { await chrome.tabs.remove(fallbackTabId); } catch (_) {}
      }
      if (ownsApiHostTab && apiHostTabId !== null) {
        try { await chrome.tabs.remove(apiHostTabId); } catch (_) {}
      }
      syncRunning = false;
      syncPaused = false;
      if (attemptedInRun > 0) {
        const nextBatchCooldown = Date.now() + rules.batchCooldownMin * 60 * 1000;
        if (nextBatchCooldown > safetyState.cooldownUntil) {
          safetyState.cooldownUntil = nextBatchCooldown;
          safetyState.cooldownReason = 'batch';
          safetyState = await saveSafetyState(safetyState);
        }
      }
      if (!syncCancelled) {
        await saveQueueState(null);
      }
      try {
        await chrome.storage.local.set({ lastSkippedItems: skipped });
      } catch (_) {}
      await notifyApp('helper_sync_done', {
        total: urls.length,
        completed,
        captured,
        failed,
        skipped,
        cancelled: syncCancelled,
        cooldownUntil: safetyState.cooldownUntil,
      });
    }
  }

  async function recaptureSinglePost(url, force) {
    if (!isAllowedIgUrl(url)) return;
    if (syncRunning) {
      await notifyApp('helper_sync_error', { error: 'Another helper request is already running. Please wait.' });
      return;
    }
    const sc = extractShortcode(url);
    if (!force && sc) {
      const deletedSet = await getDeletedShortcodes();
      if (deletedSet.has(sc)) {
        await notifyApp('helper_post_deleted', { url, shortcode: sc, reason: 'deleted' });
        await logActivity('skipped', sc, 'deleted (skipped)');
        return;
      }
    }
    const s = await getSettings();
    const rules = sanitizeSafetyRules(s.safetyRules, s);
    let safetyState = await getSafetyState();
    const nowTs = Date.now();
    const lastTs = safetyState.fetchTimestamps.length > 0 ? safetyState.fetchTimestamps[safetyState.fetchTimestamps.length - 1] : 0;
    const minGapUntil = lastTs ? lastTs + rules.minDelaySec * 1000 : 0;
    const hourUsed = safetyState.fetchTimestamps.filter(ts => ts > nowTs - HOUR_MS).length;
    const dayUsed = safetyState.fetchTimestamps.length;
    if (safetyState.cooldownUntil > nowTs || minGapUntil > nowTs || hourUsed >= rules.maxPerHour || dayUsed >= rules.maxPerDay) {
      const blockUntil = Math.max(safetyState.cooldownUntil, minGapUntil);
      const waitSec = Math.max(1, Math.ceil(Math.max(blockUntil - nowTs, 1000) / 1000));
      const waitLabel = waitSec >= 60 ? Math.ceil(waitSec / 60) + ' min' : waitSec + 's';
      const msg = safetyState.cooldownUntil > nowTs
        ? 'Account protection cooldown active. Ready in about ' + waitLabel + '.'
        : minGapUntil > nowTs
        ? 'Please wait ' + waitLabel + ' between requests to protect your account.'
        : dayUsed >= rules.maxPerDay
        ? 'Daily safety limit reached (' + dayUsed + '/' + rules.maxPerDay + ').'
        : 'Hourly safety limit reached (' + hourUsed + '/' + rules.maxPerHour + ').';
      await notifyApp('helper_sync_error', { error: msg, cooldownUntil: blockUntil });
      return;
    }
    syncRunning = true;
    let tempTabId = null;
    try {
      const existingIgTab = await findExistingInstagramTab();
      let res = null;
      if (existingIgTab && typeof existingIgTab.id === 'number') {
        await ensureCaptureInjected(existingIgTab.id);
        res = await fastFetchInTab(existingIgTab.id, url);
      }
      if (!res || (!res.ok && !res.pauseQueue && res.reason !== 'deleted' && !res.post)) {
        const created = await chrome.tabs.create({ url, active: false });
        tempTabId = created.id || null;
        if (tempTabId !== null) {
          await waitForTabComplete(tempTabId, 13000);
          await new Promise(r => setTimeout(r, 1800));
          res = await captureTab(tempTabId);
        }
      }
      if (res && res.pauseQueue) {
        const isRateLimit = res.reason === 'rate_limit';
        const lockMs = isRateLimit
          ? rules.errorCooldownMin * 60 * 1000
          : Math.max(rules.errorCooldownMin * 60 * 1000, DAY_MS);
        safetyState.cooldownUntil = Date.now() + lockMs;
        safetyState.cooldownReason = isRateLimit ? 'rate_limit' : 'checkpoint';
        safetyState = await saveSafetyState(safetyState);
        await logActivity('error', 'Cooldown: ' + (res.reason || 'checkpoint'), sc);
        await notifyApp('helper_sync_paused_checkpoint', {
          reason: res.reason || 'checkpoint',
          cooldownUntil: safetyState.cooldownUntil,
          message: res.error || 'Instagram asked for verification. Paused for 24h to protect your account.',
        });
        return;
      }
      safetyState.fetchTimestamps.push(Date.now());
      if (res && res.ok && res.post) {
        safetyState.consecutiveErrors = 0;
        safetyState = await saveSafetyState(safetyState);
        if (force && sc) await clearDeletedShortcodes([sc]);
        await bumpSessionBadge();
        await logActivity('saved', 'Re-captured @' + (res.post.creatorUsername || 'instagram'), sc);
        await notifyApp('helper_post_captured', { post: res.post });
      } else if (res && res.reason === 'deleted') {
        safetyState = await saveSafetyState(safetyState);
        await rememberDeletedShortcode(sc);
        await logActivity('skipped', sc || 'post', 'deleted (won\\'t retry)');
        await notifyApp('helper_post_deleted', { url, shortcode: sc, reason: 'deleted' });
      } else {
        safetyState.consecutiveErrors = (safetyState.consecutiveErrors || 0) + 1;
        if (safetyState.consecutiveErrors >= 2) {
          safetyState.cooldownUntil = Date.now() + rules.errorCooldownMin * 60 * 1000;
          safetyState.cooldownReason = 'errors';
        }
        safetyState = await saveSafetyState(safetyState);
        await notifyApp('helper_sync_error', { error: (res && res.error) || 'Could not re-capture this post.' });
      }
    } finally {
      syncRunning = false;
      if (tempTabId !== null) {
        try { await chrome.tabs.remove(tempTabId); } catch (_) {}
      }
    }
  }

  // Context menu for saving any Instagram link on the web
  chrome.runtime.onInstalled.addListener(() => {
    try {
      chrome.contextMenus.create({
        id: 'instasorter-save-link',
        title: 'Save link to InstaSorter',
        contexts: ['link'],
        targetUrlPatterns: [
          'https://www.instagram.com/p/*',
          'https://www.instagram.com/reel/*',
          'https://www.instagram.com/reels/*',
          'https://instagram.com/p/*',
          'https://instagram.com/reel/*',
        ],
      });
    } catch (_) {}
  });

  if (chrome.contextMenus && chrome.contextMenus.onClicked) {
    chrome.contextMenus.onClicked.addListener(info => {
      if (info.menuItemId === 'instasorter-save-link' && info.linkUrl) {
        recaptureSinglePost(info.linkUrl);
      }
    });
  }

  // Keyboard shortcut (Alt+Shift+S) to save current Instagram tab
  if (chrome.commands && chrome.commands.onCommand) {
    chrome.commands.onCommand.addListener(async command => {
      if (command !== 'save_current_post') return;
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs[0];
      if (!tab || !tab.id || !tab.url || !tab.url.includes('instagram.com')) return;
      const res = await captureTab(tab.id);
      if (res && res.ok && res.post) {
        await bumpSessionBadge();
        await logActivity('saved', 'Shortcut @' + (res.post.creatorUsername || 'instagram'), res.post.shortcode);
        await notifyApp('helper_post_captured', { post: res.post });
      }
    });
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;

    if (msg.type === 'register_app_tab' && sender.tab && typeof sender.tab.id === 'number') {
      const senderOrigin = normalizeOrigin(sender.tab.url || msg.appOrigin);
      saveAppTabId(sender.tab.id).then(async () => {
        if (senderOrigin) await saveLastWorkingAppOrigin(senderOrigin);
        const q = await getQueueState();
        const act = await chrome.storage.local.get({ activityLog: [] });
        sendResponse({
          ok: true,
          pairingToken: getPairingToken(),
          pendingQueueCount: q && Array.isArray(q.urls) ? Math.max(0, q.urls.length - (q.nextIndex || 0)) : 0,
          activityCount: Array.isArray(act.activityLog) ? act.activityLog.length : 0,
        });
      });
      return true;
    }

    if (msg.type === 'check_app_tab') {
      getSavedAppTabId().then(tid => sendResponse({ connected: tid !== null }));
      return true;
    }

    if (msg.type === 'focus_or_open_app') {
      (async () => {
        const origins = await getAllowedOrigins();
        const tid = await getSavedAppTabId();

        // 1. Focus an already-connected InstaSorter tab WITHOUT reloading or overwriting its URL
        if (tid !== null) {
          try {
            const existing = await chrome.tabs.get(tid);
            if (existing && typeof existing.id === 'number') {
              await chrome.tabs.update(existing.id, { active: true });
              if (existing.windowId) {
                try { await chrome.windows.update(existing.windowId, { focused: true }); } catch (_) {}
              }
              sendResponse({ ok: true, action: 'focused' });
              return;
            }
          } catch (_) {
            appTabId = null;
          }
        }

        // 2. Focus any open tab matching allowed origins (public/shared origins checked first)
        for (const origin of origins) {
          try {
            const matching = await chrome.tabs.query({ url: origin + '/*' });
            if (matching[0] && typeof matching[0].id === 'number') {
              await saveAppTabId(matching[0].id);
              await chrome.tabs.update(matching[0].id, { active: true });
              if (matching[0].windowId) {
                try { await chrome.windows.update(matching[0].windowId, { focused: true }); } catch (_) {}
              }
              sendResponse({ ok: true, action: 'focused' });
              return;
            }
          } catch (_) {}
        }

        // 3. No open app tab found: open the preferred app URL (default https://instasorter.ai.studio) in a new tab
        //    so we never hijack an active Instagram tab and never hit the ais-dev- 403 login wall.
        const targetUrl = await getPreferredOpenUrl(origins);
        try {
          const created = await chrome.tabs.create({ url: targetUrl, active: true });
          if (created && typeof created.id === 'number') {
            await saveAppTabId(created.id);
          }
          sendResponse({ ok: true, action: 'opened', url: targetUrl });
        } catch (err) {
          sendResponse({
            ok: false,
            error: String(err && err.message ? err.message : 'Could not open InstaSorter tab.'),
          });
        }
      })();
      return true;
    }

    if (msg.type === 'open_options_page') {
      try { chrome.runtime.openOptionsPage(); } catch (_) {}
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'start_batch_sync') {
      if (sender.tab && typeof sender.tab.id === 'number') saveAppTabId(sender.tab.id);
      runBatchSync(msg.urls || [], 0, msg.safetyRules);
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'resume_saved_queue') {
      getQueueState().then(q => {
        if (q && Array.isArray(q.urls) && q.urls.length > (q.nextIndex || 0)) {
          runBatchSync(q.urls, q.nextIndex || 0);
        }
        sendResponse({ ok: true });
      });
      return true;
    }

    if (msg.type === 'retry_skipped_queue') {
      chrome.storage.local.get({ lastSkippedItems: [] }, res => {
        const urls = (res.lastSkippedItems || [])
          .filter(x => x && x.url && x.reason !== 'deleted')
          .map(x => x.url);
        runBatchSync(urls, 0);
        sendResponse({ ok: true });
      });
      return true;
    }

    if (msg.type === 'pause_batch_sync') {
      syncPaused = true;
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'resume_batch_sync') {
      syncPaused = false;
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'cancel_batch_sync') {
      syncCancelled = true;
      syncPaused = false;
      saveQueueState(null);
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'recapture_single_post' && typeof msg.url === 'string') {
      recaptureSinglePost(msg.url, Boolean(msg.force));
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'clear_deleted_shortcodes') {
      clearDeletedShortcodes(msg.shortcodes).then(() => sendResponse({ ok: true }));
      return true;
    }

    if (msg.type === 'get_helper_overview') {
      Promise.all([
        getSavedAppTabId(),
        findExistingInstagramTab(),
        getQueueState(),
        chrome.storage.local.get({ unavailableUrls: [] }),
        getAllowedOrigins(),
      ]).then(async ([tid, igTab, q, store, origins]) => {
        const unavailableUrls = Array.isArray(store.unavailableUrls) ? store.unavailableUrls : [];
        const openUrl = await getPreferredOpenUrl(origins);
        sendResponse({
          connected: tid !== null,
          instagramTabOpen: Boolean(igTab),
          syncRunning,
          syncPaused,
          unavailableCount: unavailableUrls.length,
          pendingQueueCount: q && Array.isArray(q.urls) ? Math.max(0, q.urls.length - (q.nextIndex || 0)) : 0,
          openUrl,
        });
      }).catch(() => sendResponse({ connected: false, unavailableCount: 0 }));
      return true;
    }

    if (msg.type === 'start_unavailable_sync') {
      chrome.storage.local.get({ unavailableUrls: [] }, res => {
        const urls = Array.isArray(res.unavailableUrls) ? res.unavailableUrls.filter(isAllowedIgUrl) : [];
        if (urls.length > 0 && !syncRunning) {
          runBatchSync(urls, 0);
        }
        sendResponse({ ok: true, count: urls.length });
      });
      return true;
    }

    if (msg.type === 'sync_library_meta') {
      const syncMeta = async () => {
        const updates = {};
        if (Array.isArray(msg.shortcodes)) updates.knownShortcodes = msg.shortcodes;
        if (Array.isArray(msg.collectionNames)) updates.collectionNames = msg.collectionNames;
        let deletedSet = await getDeletedShortcodes();
        if (Array.isArray(msg.deletedShortcodes) && msg.deletedShortcodes.length > 0) {
          for (const sc of msg.deletedShortcodes) {
            if (typeof sc === 'string' && sc.trim()) deletedSet.add(sc.trim());
          }
          updates.deletedShortcodes = Array.from(deletedSet).slice(-5000);
        }
        if (Array.isArray(msg.unavailableUrls)) {
          updates.unavailableUrls = msg.unavailableUrls
            .filter(isAllowedIgUrl)
            .filter(u => {
              const sc = extractShortcode(u);
              return !sc || !deletedSet.has(sc);
            })
            .slice(0, ${HELPER_MAX_BATCH_SIZE});
        }
        if (msg.safetyRules && typeof msg.safetyRules === 'object') {
          const s = await getSettings();
          updates.helperSettings = Object.assign({}, updates.helperSettings || s, {
            safetyRules: sanitizeSafetyRules(msg.safetyRules, s),
          });
        }
        if (msg.theme === 'light' || msg.theme === 'dark') {
          const s = await getSettings();
          updates.helperSettings = Object.assign({}, updates.helperSettings || s, { theme: msg.theme });
        }
        await chrome.storage.local.set(updates).catch(() => {});
      };
      void syncMeta();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'popup_send_post') {
      notifyApp('helper_post_captured', { post: msg.post }).then(async sent => {
        await bumpSessionBadge();
        await logActivity('saved', '@' + (msg.post?.creatorUsername || 'instagram'), msg.post?.shortcode || '');
        sendResponse({ ok: sent });
      });
      return true;
    }

    if (msg.type === 'popup_send_links') {
      const links = Array.isArray(msg.links) ? msg.links.slice(0, 500) : [];
      notifyApp('helper_links_collected', {
        links,
        collectionHint: msg.collectionHint || undefined,
      }).then(async sent => {
        await logActivity('links', links.length + ' links collected', msg.collectionHint || '');
        sendResponse({ ok: sent });
      });
      return true;
    }

    if (msg.type === 'collect_progress_from_ig') {
      notifyApp('helper_collect_progress', {
        count: Number(msg.count) || 0,
        skippedKnown: Number(msg.skippedKnown) || 0,
        collectionHint: msg.collectionHint || undefined,
      });
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'run_diagnostics') {
      Promise.all([getSavedAppTabId(), getQueueState(), getAllowedOrigins(), chrome.permissions.contains({ origins: ['https://www.instagram.com/*'] })])
        .then(([tid, q, origins, igPerm]) => {
          sendResponse({
            extensionVersion: BUNDLE_VERSION,
            appConnected: tid !== null,
            instagramPermission: Boolean(igPerm),
            clipboardReady: true,
            pendingQueueCount: q && Array.isArray(q.urls) ? Math.max(0, q.urls.length - (q.nextIndex || 0)) : 0,
            knownOriginsCount: origins.length,
            checkedAt: Date.now(),
          });
        })
        .catch(() => sendResponse({ extensionVersion: BUNDLE_VERSION, appConnected: false }));
      return true;
    }

    return false;
  });
})();
`;
}
