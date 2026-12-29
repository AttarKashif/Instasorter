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
    autoFetchUnavailable: true,
    pacingPreset: 'balanced',
    qualityPreset: 'balanced',
    maxOfflineSlides: 10,
    downloadShortVideos: true,
    maxVideoSizeMb: 15,
    useDedicatedWindow: false,
    autoTagPrefix: '',
    allowedOrigins: INITIAL_ORIGINS,
    theme: 'auto',
  };

  function getPairingToken() {
    if (!pairingToken) {
      const arr = new Uint8Array(16);
      crypto.getRandomValues(arr);
      pairingToken = Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    return pairingToken;
  }

  function getPacingDelayMs(preset) {
    if (preset === 'gentle') return { settle: 1500, between: 1900, fastBetween: 900 };
    if (preset === 'fast') return { settle: 650, between: 500, fastBetween: 220 };
    return { settle: 1050, between: 1050, fastBetween: 450 };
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

  async function bumpSessionBadge() {
    sessionSavedCount += 1;
    try {
      await chrome.action.setBadgeText({ text: String(sessionSavedCount) });
      await chrome.action.setBadgeBackgroundColor({ color: '#0095f6' });
    } catch (_) {}
  }

  async function getAllowedOrigins() {
    const s = await getSettings();
    const list = Array.isArray(s.allowedOrigins) && s.allowedOrigins.length > 0
      ? s.allowedOrigins
      : INITIAL_ORIGINS;
    return list.filter(o => typeof o === 'string' && (o.startsWith('https://') || o.startsWith('http://localhost') || o.startsWith('http://127.0.0.1')));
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
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await chrome.tabs.sendMessage(tabId, {
          type: 'ig_fetch_post_fast',
          url,
        });
        if (res && typeof res === 'object') return res;
      } catch {
        await ensureCaptureInjected(tabId);
      }
      await new Promise(r => setTimeout(r, 350 * (attempt + 1)));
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

  async function runBatchSync(rawUrls, startIndex) {
    if (syncRunning) return;
    const urls = (Array.isArray(rawUrls) ? rawUrls : [])
      .filter(isAllowedIgUrl)
      .slice(0, ${HELPER_MAX_BATCH_SIZE});
    if (urls.length === 0) {
      await notifyApp('helper_sync_done', { total: 0, completed: 0, captured: 0, failed: 0, skipped: [] });
      return;
    }

    const s = await getSettings();
    const pacing = getPacingDelayMs(s.pacingPreset);
    syncRunning = true;
    syncCancelled = false;
    syncPaused = false;
    let completed = Number(startIndex) || 0;
    let captured = 0;
    let failed = 0;
    const skipped = [];

    let apiHostTabId = null;
    let ownsApiHostTab = false;
    let fallbackTabId = null;
    let fallbackWinId = null;

    try {
      // Strategy A: Reuse an existing logged-in Instagram tab (never navigates the user's tab!)
      const existingIgTab = await findExistingInstagramTab();
      if (existingIgTab && typeof existingIgTab.id === 'number') {
        apiHostTabId = existingIgTab.id;
        await waitForTabComplete(apiHostTabId, 6000);
        await ensureCaptureInjected(apiHostTabId);
      } else {
        const created = await chrome.tabs.create({ url: 'https://www.instagram.com/', active: false });
        if (created && typeof created.id === 'number') {
          apiHostTabId = created.id;
          ownsApiHostTab = true;
          await waitForTabComplete(apiHostTabId, 12000);
          await new Promise(r => setTimeout(r, 600));
          await ensureCaptureInjected(apiHostTabId);
        }
      }

      for (let i = completed; i < urls.length; i++) {
        while (syncPaused && !syncCancelled) {
          await notifyApp('helper_progress', {
            active: true,
            paused: true,
            pauseReason: 'user',
            total: urls.length,
            completed,
            captured,
            failed,
            currentShortcode: extractShortcode(urls[i]),
            skipped,
          });
          await new Promise(r => setTimeout(r, 500));
        }
        if (syncCancelled) break;

        const url = urls[i];
        const sc = extractShortcode(url);

        await saveQueueState({ urls, nextIndex: i, total: urls.length });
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

          // Fallback to dedicated background tab load only if fast API/HTML fetch needs full JS hydration
          if ((!res || (!res.ok && !res.pauseQueue && res.reason !== 'deleted')) && !syncCancelled) {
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
              await waitForTabComplete(fallbackTabId, 13000);
              await new Promise(r => setTimeout(r, pacing.settle));
              res = await captureTab(fallbackTabId);
            }
          }

          if (res && res.pauseQueue) {
            syncPaused = true;
            await logActivity('error', 'Paused: ' + (res.reason || 'checkpoint'), sc);
            await notifyApp('helper_sync_paused_checkpoint', {
              reason: res.reason || 'checkpoint',
              message: res.error || 'Instagram asked for verification. Clear it in your Instagram tab, then press Resume.',
            });
            i -= 1;
            continue;
          }

          if (res && res.ok && res.post) {
            captured += 1;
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
              currentThumbUrl: res.post.posterDataUrl || res.post.thumbnailUrl,
              fetchMethod: res.method || 'tab',
              skipped,
            });
            await notifyApp('helper_post_captured', { post: res.post });
          } else {
            failed += 1;
            const reason = (res && res.reason) || 'no_media';
            skipped.push({ url, shortcode: sc, reason });
            await logActivity('skipped', sc || 'post', reason);
          }
        } catch {
          failed += 1;
          skipped.push({ url, shortcode: sc, reason: 'error' });
          await logActivity('skipped', sc || 'post', 'error');
        }
        completed += 1;

        if (i < urls.length - 1 && !syncCancelled) {
          await new Promise(r => setTimeout(r, usedFastPath ? pacing.fastBetween : pacing.between));
        }
      }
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
      });
    }
  }

  async function recaptureSinglePost(url) {
    if (!isAllowedIgUrl(url)) return;
    let tempTabId = null;
    try {
      const existingIgTab = await findExistingInstagramTab();
      let res = null;
      if (existingIgTab && typeof existingIgTab.id === 'number') {
        await ensureCaptureInjected(existingIgTab.id);
        res = await fastFetchInTab(existingIgTab.id, url);
      }
      if (!res || !res.ok || !res.post) {
        const created = await chrome.tabs.create({ url, active: false });
        tempTabId = created.id || null;
        if (tempTabId !== null) {
          await waitForTabComplete(tempTabId, 13000);
          await new Promise(r => setTimeout(r, 1100));
          res = await captureTab(tempTabId);
        }
      }
      if (res && res.ok && res.post) {
        await bumpSessionBadge();
        await logActivity('saved', 'Re-captured @' + (res.post.creatorUsername || 'instagram'), extractShortcode(url));
        await notifyApp('helper_post_captured', { post: res.post });
      } else {
        await notifyApp('helper_sync_error', { error: (res && res.error) || 'Could not re-capture this post.' });
      }
    } finally {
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
      saveAppTabId(sender.tab.id).then(async () => {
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
      getSavedAppTabId().then(async tid => {
        if (tid !== null) {
          try {
            const tab = await chrome.tabs.update(tid, { active: true });
            if (tab && tab.windowId) await chrome.windows.update(tab.windowId, { focused: true });
            sendResponse({ ok: true });
            return;
          } catch (_) {}
        }
        const origins = await getAllowedOrigins();
        await chrome.tabs.create({ url: origins[0] || DEFAULT_ORIGIN, active: true });
        sendResponse({ ok: true });
      });
      return true;
    }

    if (msg.type === 'open_options_page') {
      try { chrome.runtime.openOptionsPage(); } catch (_) {}
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'start_batch_sync') {
      if (sender.tab && typeof sender.tab.id === 'number') saveAppTabId(sender.tab.id);
      runBatchSync(msg.urls || [], 0);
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
        const urls = (res.lastSkippedItems || []).map(x => x && x.url).filter(Boolean);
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
      recaptureSinglePost(msg.url);
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'get_helper_overview') {
      Promise.all([
        getSavedAppTabId(),
        findExistingInstagramTab(),
        getQueueState(),
        chrome.storage.local.get({ unavailableUrls: [] }),
      ]).then(([tid, igTab, q, store]) => {
        const unavailableUrls = Array.isArray(store.unavailableUrls) ? store.unavailableUrls : [];
        sendResponse({
          connected: tid !== null,
          instagramTabOpen: Boolean(igTab),
          syncRunning,
          syncPaused,
          unavailableCount: unavailableUrls.length,
          pendingQueueCount: q && Array.isArray(q.urls) ? Math.max(0, q.urls.length - (q.nextIndex || 0)) : 0,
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
      const updates = {};
      if (Array.isArray(msg.shortcodes)) updates.knownShortcodes = msg.shortcodes;
      if (Array.isArray(msg.collectionNames)) updates.collectionNames = msg.collectionNames;
      if (Array.isArray(msg.unavailableUrls)) {
        updates.unavailableUrls = msg.unavailableUrls.filter(isAllowedIgUrl).slice(0, ${HELPER_MAX_BATCH_SIZE});
      }
      if (msg.theme === 'light' || msg.theme === 'dark') {
        getSettings().then(s => {
          updates.helperSettings = Object.assign({}, s, { theme: msg.theme });
          chrome.storage.local.set(updates).catch(() => {});
        });
      } else {
        chrome.storage.local.set(updates).catch(() => {});
      }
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
