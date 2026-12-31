import { HELPER_BUNDLE_VERSION } from '../types';

export function buildPopupHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>InstaSorter Helper</title>
    <link rel="stylesheet" href="popup.css" />
  </head>
  <body>
    <main class="card">
      <div class="header">
        <div class="title-row">
          <h1>InstaSorter Helper</h1>
          <span class="ver">v${HELPER_BUNDLE_VERSION}</span>
        </div>
        <span id="connPill" class="pill">Checking…</span>
      </div>

      <div class="tabs">
        <button id="tabCapture" class="tab active" type="button">Capture</button>
        <button id="tabCollect" class="tab" type="button">Collect</button>
        <button id="tabLog" class="tab" type="button">Activity</button>
      </div>

      <div id="unavailableBox" class="unavail-box hidden">
        <div class="unavail-meta">
          <div id="unavailTitle" class="preview-title">Unavailable posts waiting</div>
          <div id="unavailSub" class="preview-sub">Uses your logged-in Instagram session</div>
        </div>
        <button id="syncUnavailBtn" class="btn primary small" type="button">Fetch all</button>
      </div>

      <section id="paneCapture" class="pane">
        <div id="previewCard" class="preview hidden">
          <img id="previewImg" alt="" />
          <div class="preview-meta">
            <div id="previewCreator" class="preview-title"></div>
            <div id="previewDetail" class="preview-sub"></div>
          </div>
        </div>

        <div class="field-row">
          <input id="tagInput" class="input" type="text" placeholder="Quick tags (comma-separated)" />
        </div>
        <div class="field-row">
          <input id="noteInput" class="input" type="text" placeholder="Optional note…" />
        </div>
        <div class="field-row">
          <select id="colSelect" class="input">
            <option value="">No collection</option>
          </select>
        </div>

        <button id="sendBtn" class="btn primary" type="button">Send post to InstaSorter</button>
        <div class="btn-pair">
          <button id="copyBtn" class="btn" type="button">Copy JSON</button>
          <button id="shareBtn" class="btn" type="button">Share Link</button>
        </div>

        <label class="toggle-row">
          <span>Floating button on Instagram</span>
          <input id="floatToggle" type="checkbox" checked />
        </label>
        <label class="toggle-row">
          <span>Save while scrolling (watch Save clicks)</span>
          <input id="passiveToggle" type="checkbox" />
        </label>
      </section>

      <section id="paneCollect" class="pane hidden">
        <p class="sub">Auto-scroll your Saved or a Profile page to collect links straight into InstaSorter.</p>
        <div class="btn-pair">
          <select id="filterSelect" class="input">
            <option value="all">All posts</option>
            <option value="reels">Only Reels</option>
            <option value="photos">Only Photos</option>
          </select>
          <select id="limitSelect" class="input">
            <option value="50">Limit 50</option>
            <option value="100">Limit 100</option>
            <option value="250" selected>Limit 250</option>
            <option value="500">Limit 500</option>
          </select>
        </div>
        <label class="toggle-row">
          <span>Skip posts already in library</span>
          <input id="skipKnownToggle" type="checkbox" checked />
        </label>
        <button id="collectBtn" class="btn primary" type="button">Start auto-scroll collect</button>
        <button id="stopCollectBtn" class="btn hidden" type="button">Stop &amp; send collected</button>
        <div class="btn-pair">
          <button id="exportCsvBtn" class="btn" type="button">Export CSV</button>
          <button id="exportJsonBtn" class="btn" type="button">Export JSON</button>
        </div>
      </section>

      <section id="paneLog" class="pane hidden">
        <div id="activityList" class="activity-list"></div>
        <div class="btn-pair">
          <button id="diagBtn" class="btn" type="button">Run Self-Test</button>
          <button id="optionsBtn" class="btn" type="button">Options</button>
        </div>
      </section>

      <div class="footer-row">
        <button id="openAppBtn" class="btn link" type="button">Open InstaSorter</button>
      </div>
      <p id="status" class="status" role="status"></p>
    </main>
    <script src="popup.js"></script>
  </body>
</html>
`;
}

export function buildPopupCss(): string {
  return `:root {
  color-scheme: light dark;
  --bg: #fafafa;
  --card: #ffffff;
  --fg: #111111;
  --muted: #666666;
  --border: #dbdbdb;
  --fill: #efefef;
}
body.theme-dark {
  --bg: #121212;
  --card: #1c1c1c;
  --fg: #f5f5f5;
  --muted: #a8a8a8;
  --border: #2e2e2e;
  --fill: #262626;
}
@media (prefers-color-scheme: dark) {
  body:not(.theme-light) {
    --bg: #121212;
    --card: #1c1c1c;
    --fg: #f5f5f5;
    --muted: #a8a8a8;
    --border: #2e2e2e;
    --fill: #262626;
  }
}
body {
  margin: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  width: 320px;
  background: var(--bg);
  color: var(--fg);
}
.card {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.title-row { display: flex; align-items: baseline; gap: 5px; }
h1 { margin: 0; font-size: 14px; font-weight: 700; }
.ver { font-size: 10.5px; font-weight: 600; color: var(--muted); }
.pill {
  font-size: 10.5px; font-weight: 600; padding: 3px 7px; border-radius: 6px;
  background: var(--fill); color: var(--muted); white-space: nowrap;
}
.pill.ok { background: rgba(34, 197, 94, 0.14); color: #16a34a; }
.tabs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; background: var(--fill); padding: 3px; border-radius: 8px; }
.tab {
  appearance: none; border: none; background: transparent; color: var(--muted);
  font-size: 11.5px; font-weight: 600; padding: 5px 6px; border-radius: 6px; cursor: pointer;
}
.tab.active { background: var(--card); color: var(--fg); box-shadow: 0 1px 2px rgba(0,0,0,0.08); }
.pane { display: flex; flex-direction: column; gap: 7px; }
.hidden { display: none !important; }
.preview {
  display: flex; align-items: center; gap: 9px; padding: 7px;
  border: 1px solid var(--border); border-radius: 8px; background: var(--card);
}
.preview img { width: 44px; height: 44px; border-radius: 6px; object-fit: cover; flex-shrink: 0; background: var(--fill); }
.preview-meta { min-width: 0; flex: 1; }
.preview-title { font-size: 12px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.preview-sub { font-size: 11px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.field-row { display: flex; gap: 6px; }
.input {
  width: 100%; box-sizing: border-box; padding: 7px 9px; border-radius: 8px;
  border: 1px solid var(--border); background: var(--card); color: var(--fg); font-size: 12px;
}
.btn-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.btn {
  appearance: none; border: 1px solid var(--border); background: var(--card); color: var(--fg);
  border-radius: 8px; padding: 8px 10px; font-size: 12px; font-weight: 600; cursor: pointer;
}
.btn.primary { background: #0095f6; border-color: #0095f6; color: #fff; }
.btn.small { padding: 6px 10px; font-size: 11.5px; white-space: nowrap; }
.btn.link { width: 100%; border-style: dashed; padding: 6px 10px; font-size: 11.5px; }
.btn:disabled { opacity: 0.55; cursor: default; }
.unavail-box {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 8px 9px; border-radius: 8px; border: 1px solid var(--border); background: var(--card);
}
.unavail-meta { min-width: 0; flex: 1; }
.sub { margin: 0; font-size: 11.5px; color: var(--muted); line-height: 1.35; }
.toggle-row {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 5px 2px 0; font-size: 11.5px; color: var(--muted); cursor: pointer;
}
.activity-list {
  display: flex; flex-direction: column; gap: 4px; max-height: 185px; overflow-y: auto;
  border: 1px solid var(--border); border-radius: 8px; padding: 6px; background: var(--card);
}
.act-item { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; padding: 3px 2px; border-bottom: 1px solid var(--fill); }
.act-item:last-child { border-bottom: none; }
.act-label { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.act-meta { color: var(--muted); white-space: nowrap; }
.status { margin: 0; font-size: 11.5px; color: var(--fg); min-height: 16px; line-height: 1.35; }
`;
}

export function buildPopupJs(): string {
  return `(() => {
  const sendBtn = document.getElementById('sendBtn');
  const copyBtn = document.getElementById('copyBtn');
  const shareBtn = document.getElementById('shareBtn');
  const collectBtn = document.getElementById('collectBtn');
  const stopCollectBtn = document.getElementById('stopCollectBtn');
  const exportCsvBtn = document.getElementById('exportCsvBtn');
  const exportJsonBtn = document.getElementById('exportJsonBtn');
  const diagBtn = document.getElementById('diagBtn');
  const optionsBtn = document.getElementById('optionsBtn');
  const openAppBtn = document.getElementById('openAppBtn');
  const floatToggle = document.getElementById('floatToggle');
  const passiveToggle = document.getElementById('passiveToggle');
  const connPill = document.getElementById('connPill');
  const statusEl = document.getElementById('status');
  const tagInput = document.getElementById('tagInput');
  const noteInput = document.getElementById('noteInput');
  const colSelect = document.getElementById('colSelect');
  const filterSelect = document.getElementById('filterSelect');
  const limitSelect = document.getElementById('limitSelect');
  const skipKnownToggle = document.getElementById('skipKnownToggle');
  const previewCard = document.getElementById('previewCard');
  const previewImg = document.getElementById('previewImg');
  const previewCreator = document.getElementById('previewCreator');
  const previewDetail = document.getElementById('previewDetail');
  const activityList = document.getElementById('activityList');
  const unavailableBox = document.getElementById('unavailableBox');
  const unavailTitle = document.getElementById('unavailTitle');
  const unavailSub = document.getElementById('unavailSub');
  const syncUnavailBtn = document.getElementById('syncUnavailBtn');

  let lastCollectedLinks = [];
  let cachedSettings = {};

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function switchTab(activeId) {
    const map = { tabCapture: 'paneCapture', tabCollect: 'paneCollect', tabLog: 'paneLog' };
    for (const tid of Object.keys(map)) {
      document.getElementById(tid).classList.toggle('active', tid === activeId);
      document.getElementById(map[tid]).classList.toggle('hidden', tid !== activeId);
    }
    if (activeId === 'tabLog') renderActivity();
  }
  document.getElementById('tabCapture').addEventListener('click', () => switchTab('tabCapture'));
  document.getElementById('tabCollect').addEventListener('click', () => switchTab('tabCollect'));
  document.getElementById('tabLog').addEventListener('click', () => switchTab('tabLog'));

  function applyTheme(theme) {
    document.body.classList.remove('theme-light', 'theme-dark');
    if (theme === 'light') document.body.classList.add('theme-light');
    if (theme === 'dark') document.body.classList.add('theme-dark');
  }

  function renderActivity() {
    chrome.storage.local.get({ activityLog: [] }, res => {
      while (activityList.firstChild) activityList.removeChild(activityList.firstChild);
      const list = Array.isArray(res.activityLog) ? res.activityLog : [];
      if (list.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'act-meta';
        empty.textContent = 'No recent helper activity yet.';
        activityList.appendChild(empty);
        return;
      }
      for (const item of list.slice(0, 20)) {
        const row = document.createElement('div');
        row.className = 'act-item';
        const left = document.createElement('span');
        left.className = 'act-label';
        left.textContent = item.label || item.kind;
        const right = document.createElement('span');
        right.className = 'act-meta';
        right.textContent = item.detail || item.kind;
        row.appendChild(left);
        row.appendChild(right);
        activityList.appendChild(row);
      }
    });
  }

  function updateSetting(patch) {
    cachedSettings = Object.assign({}, cachedSettings, patch);
    chrome.storage.local.set({ helperSettings: cachedSettings, showFloatingButton: cachedSettings.showFloatingButton !== false });
  }

  chrome.runtime.sendMessage({ type: 'get_helper_overview' }, res => {
    if (res && res.connected) {
      connPill.textContent = 'App ready';
      connPill.classList.add('ok');
      openAppBtn.textContent = 'Switch to InstaSorter';
    } else {
      connPill.textContent = 'No tab open';
      openAppBtn.textContent = 'Open InstaSorter';
    }
    if (res && typeof res.openUrl === 'string' && res.openUrl) {
      openAppBtn.title = res.openUrl;
    }
    const count = res && Number(res.unavailableCount) ? Number(res.unavailableCount) : 0;
    if (count > 0 || (res && res.syncRunning)) {
      unavailableBox.classList.remove('hidden');
      if (res && res.syncRunning) {
        unavailTitle.textContent = 'Fetching unavailable posts…';
        unavailSub.textContent = 'Running in background via your browser';
        syncUnavailBtn.disabled = true;
        syncUnavailBtn.textContent = 'Running';
      } else {
        unavailTitle.textContent = count + ' unavailable ' + (count === 1 ? 'post' : 'posts') + ' waiting';
        unavailSub.textContent = res && res.instagramTabOpen
          ? 'Ready to auto-fetch via logged-in Instagram'
          : 'Open instagram.com & stay signed in for best results';
        syncUnavailBtn.disabled = false;
        syncUnavailBtn.textContent = 'Fetch all';
      }
    }
  });

  syncUnavailBtn.addEventListener('click', () => {
    syncUnavailBtn.disabled = true;
    syncUnavailBtn.textContent = 'Starting…';
    setStatus('Fetching unavailable posts in the background…');
    chrome.runtime.sendMessage({ type: 'start_unavailable_sync' }, res => {
      const n = (res && res.count) || 0;
      unavailTitle.textContent = 'Fetching ' + n + ' unavailable posts…';
      syncUnavailBtn.textContent = 'Running';
      setStatus(n > 0 ? 'Sync started! Posts will appear in InstaSorter automatically.' : 'No unavailable posts waiting.');
    });
  });

  chrome.storage.local.get({ helperSettings: null, collectionNames: [], knownShortcodes: [] }, res => {
    cachedSettings = res.helperSettings || {};
    floatToggle.checked = cachedSettings.showFloatingButton !== false;
    passiveToggle.checked = Boolean(cachedSettings.passiveSaveCapture);
    applyTheme(cachedSettings.theme || 'auto');

    if (Array.isArray(res.collectionNames)) {
      for (const name of res.collectionNames.slice(0, 50)) {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        colSelect.appendChild(opt);
      }
    }
  });

  floatToggle.addEventListener('change', () => {
    updateSetting({ showFloatingButton: floatToggle.checked });
    setStatus(floatToggle.checked ? 'Floating button enabled.' : 'Floating button hidden.');
  });
  passiveToggle.addEventListener('change', () => {
    updateSetting({ passiveSaveCapture: passiveToggle.checked });
    setStatus(passiveToggle.checked ? 'Watching Instagram Save taps.' : 'Passive save capture off.');
  });
  optionsBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'open_options_page' });
  });
  openAppBtn.addEventListener('click', () => {
    openAppBtn.disabled = true;
    setStatus('Opening InstaSorter…');
    let closed = false;
    const closeSafe = () => {
      if (closed) return;
      closed = true;
      window.close();
    };
    const timer = setTimeout(closeSafe, 600);
    chrome.runtime.sendMessage({ type: 'focus_or_open_app' }, res => {
      clearTimeout(timer);
      if (res && res.ok === false) {
        openAppBtn.disabled = false;
        setStatus(res.error || 'Could not open InstaSorter. Open your Shared App URL manually.');
        return;
      }
      closeSafe();
    });
  });

  diagBtn.addEventListener('click', async () => {
    diagBtn.disabled = true;
    setStatus('Running diagnostics…');
    chrome.runtime.sendMessage({ type: 'run_diagnostics' }, res => {
      diagBtn.disabled = false;
      if (!res) {
        setStatus('Diagnostics failed.');
        return;
      }
      setStatus(
        'v' + res.extensionVersion +
        ' · App: ' + (res.appConnected ? 'OK' : 'Closed') +
        ' · IG: ' + (res.instagramPermission ? 'OK' : 'Missing') +
        ' · Queue: ' + (res.pendingQueueCount || 0)
      );
    });
  });

  async function getActiveIgTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab || !tab.id || !tab.url || !tab.url.includes('instagram.com')) {
      setStatus('Open an instagram.com tab first.');
      return null;
    }
    return tab;
  }

  async function sendToIgTab(tabId, msg) {
    try {
      return await chrome.tabs.sendMessage(tabId, msg);
    } catch {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['ig-capture.js'] });
      return await chrome.tabs.sendMessage(tabId, msg);
    }
  }

  async function captureActiveTab(includeDataUrls) {
    const tab = await getActiveIgTab();
    if (!tab) return null;
    const tags = tagInput.value
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    const res = await sendToIgTab(tab.id, {
      type: 'ig_capture_post',
      options: {
        includeDataUrls: includeDataUrls !== false,
        walkCarousels: includeDataUrls !== false,
        userTags: tags,
        userNote: noteInput.value.trim() || undefined,
        collectionHint: colSelect.value || undefined,
      },
    });
    if (!res || !res.ok || !res.post) {
      setStatus((res && res.error) || 'Open a specific post or reel first.');
      return null;
    }
    return res.post;
  }

  // Light live preview when popup opens on an Instagram post tab
  chrome.tabs.query({ active: true, currentWindow: true }, async tabs => {
    const tab = tabs[0];
    if (!tab || !tab.id || !tab.url || !/\\/(p|reel|reels|tv)\\//.test(tab.url)) return;
    try {
      const post = await captureActiveTab(false);
      if (!post) return;
      previewCard.classList.remove('hidden');
      if (post.thumbnailUrl) previewImg.src = post.thumbnailUrl;
      previewCreator.textContent = '@' + (post.creatorUsername || 'instagram_user');
      previewDetail.textContent =
        post.mediaType === 'carousel' && post.slides
          ? 'Carousel · ' + post.slides.length + ' slides'
          : post.mediaType === 'video'
          ? 'Reel / Video' + (post.videoDurationSec ? ' · ' + Math.round(post.videoDurationSec) + 's' : '')
          : 'Photo post';
    } catch (_) {}
  });

  function makeCompactShareLink(post) {
    const slim = {
      version: 1,
      items: [{
        postUrl: post.canonicalUrl,
        shortcode: post.shortcode,
        mediaType: post.mediaType,
        isReel: post.isReel,
        creatorUsername: post.creatorUsername,
        caption: post.caption ? post.caption.slice(0, 400) : undefined,
        mediaUrl: post.mediaUrl,
        thumbnailUrl: post.thumbnailUrl,
        collectionHint: post.collectionHint,
        userTags: post.userTags,
      }],
    };
    const bytes = new TextEncoder().encode(JSON.stringify(slim));
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    const b64url = btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
    return 'instasorter://helper?d=' + b64url;
  }

  sendBtn.addEventListener('click', async () => {
    sendBtn.disabled = true;
    setStatus('Reading post & slides…');
    try {
      const post = await captureActiveTab(true);
      if (!post) return;
      const slideNote = post.slides && post.slides.length > 1 ? ' (' + post.slides.length + ' slides)' : '';
      const res = await chrome.runtime.sendMessage({ type: 'popup_send_post', post });
      if (res && res.ok) {
        setStatus('Sent to InstaSorter' + slideNote + '!');
      } else {
        await navigator.clipboard.writeText(JSON.stringify({ version: 1, items: [post] }));
        setStatus('No open app tab — copied JSON' + slideNote + '.');
      }
    } finally {
      sendBtn.disabled = false;
    }
  });

  copyBtn.addEventListener('click', async () => {
    copyBtn.disabled = true;
    setStatus('Copying post JSON…');
    try {
      const post = await captureActiveTab(true);
      if (!post) return;
      await navigator.clipboard.writeText(JSON.stringify({ version: 1, items: [post] }));
      setStatus('Copied JSON! Paste inside InstaSorter.');
    } finally {
      copyBtn.disabled = false;
    }
  });

  shareBtn.addEventListener('click', async () => {
    shareBtn.disabled = true;
    setStatus('Building compact share link…');
    try {
      const post = await captureActiveTab(false);
      if (!post) return;
      await navigator.clipboard.writeText(makeCompactShareLink(post));
      setStatus('Compact share link copied! Paste inside InstaSorter.');
    } finally {
      shareBtn.disabled = false;
    }
  });

  collectBtn.addEventListener('click', async () => {
    const tab = await getActiveIgTab();
    if (!tab) return;
    collectBtn.disabled = true;
    stopCollectBtn.classList.remove('hidden');
    setStatus('Auto-scrolling & collecting links…');
    try {
      const res = await sendToIgTab(tab.id, {
        type: 'ig_collect_links_autoscroll',
        options: {
          maxLinks: Number(limitSelect.value) || 250,
          filterMode: filterSelect.value || 'all',
          skipKnown: Boolean(skipKnownToggle.checked),
        },
      });
      const links = (res && res.links) || [];
      lastCollectedLinks = links;
      if (links.length === 0) {
        setStatus('No new matching links found on this page.');
        return;
      }
      const sent = await chrome.runtime.sendMessage({
        type: 'popup_send_links',
        links,
        collectionHint: res.collectionHint,
      });
      if (sent && sent.ok) {
        setStatus('Sent ' + links.length + ' links to InstaSorter!');
      } else {
        await navigator.clipboard.writeText(links.join('\\n'));
        setStatus('Copied ' + links.length + ' links! Paste in Add Link or Import.');
      }
    } catch {
      setStatus('Refresh this Instagram tab and try again.');
    } finally {
      collectBtn.disabled = false;
      stopCollectBtn.classList.add('hidden');
    }
  });

  stopCollectBtn.addEventListener('click', async () => {
    const tab = await getActiveIgTab();
    if (!tab) return;
    chrome.tabs.sendMessage(tab.id, { type: 'ig_cancel_collect' }).catch(() => {});
  });

  function downloadTextFile(filename, mime, content) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  exportCsvBtn.addEventListener('click', () => {
    if (lastCollectedLinks.length === 0) {
      setStatus('Run auto-scroll collect first.');
      return;
    }
    const csv = 'url\\n' + lastCollectedLinks.join('\\n');
    downloadTextFile('instasorter-links.csv', 'text/csv', csv);
    setStatus('Exported ' + lastCollectedLinks.length + ' links as CSV.');
  });

  exportJsonBtn.addEventListener('click', () => {
    if (lastCollectedLinks.length === 0) {
      setStatus('Run auto-scroll collect first.');
      return;
    }
    downloadTextFile('instasorter-links.json', 'application/json', JSON.stringify({ links: lastCollectedLinks }, null, 2));
    setStatus('Exported ' + lastCollectedLinks.length + ' links as JSON.');
  });
})();
`;
}

export function buildOptionsHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>InstaSorter Helper Options</title>
    <link rel="stylesheet" href="options.css" />
  </head>
  <body>
    <main class="wrap">
      <h1>InstaSorter Helper Options</h1>
      <p class="sub">Configure pacing, offline capture limits, button placement, and allowed app origins.</p>

      <section class="group">
        <h2>Capture &amp; Quality</h2>
        <label class="row">
          <span>Media quality preset</span>
          <select id="qualityPreset">
            <option value="saver">Data Saver</option>
            <option value="balanced">Balanced (1080p)</option>
            <option value="hd">Best HD Original</option>
          </select>
        </label>
        <label class="row">
          <span>Max offline carousel slides</span>
          <select id="maxOfflineSlides">
            <option value="4">4 slides (data saver)</option>
            <option value="6">6 slides</option>
            <option value="10">10 slides</option>
            <option value="15">15 slides</option>
            <option value="20">20 slides</option>
          </select>
        </label>
        <label class="row">
          <span>Download Reels offline (off = stream on demand, saves ~90% data)</span>
          <input id="downloadShortVideos" type="checkbox" />
        </label>
        <label class="row">
          <span>Max offline video size (MB)</span>
          <input id="maxVideoSizeMb" type="number" min="2" max="16" value="6" />
        </label>
        <label class="row">
          <span>Auto-tag prefix</span>
          <input id="autoTagPrefix" type="text" placeholder="e.g. helper" />
        </label>
      </section>

      <section class="group">
        <h2>Batch Sync &amp; UI</h2>
        <label class="row">
          <span>Auto-fetch unavailable posts (off to prevent warnings)</span>
          <input id="autoFetchUnavailable" type="checkbox" disabled />
        </label>
        <label class="row">
          <span>Safety pacing</span>
          <select id="pacingPreset">
            <option value="gentle">Strict (25s+ gap, safest)</option>
            <option value="balanced">Safe (18s+ gap)</option>
            <option value="fast">Moderate (12s+ gap)</option>
          </select>
        </label>
        <label class="row">
          <span>Use dedicated helper window</span>
          <input id="useDedicatedWindow" type="checkbox" />
        </label>
        <label class="row">
          <span>Floating button position</span>
          <select id="floatingPosition">
            <option value="bottom-right">Bottom right</option>
            <option value="bottom-left">Bottom left</option>
            <option value="top-right">Top right</option>
          </select>
        </label>
        <label class="row">
          <span>Popup theme</span>
          <select id="theme">
            <option value="auto">Sync with app / OS</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </section>

      <section class="group">
        <h2>Allowed InstaSorter Origins</h2>
        <textarea id="allowedOrigins" rows="3" placeholder="One origin per line (https://...)"></textarea>
      </section>

      <div class="actions">
        <button id="clearLogBtn" class="btn" type="button">Clear Activity Log</button>
        <button id="saveBtn" class="btn primary" type="button">Save Settings</button>
      </div>
      <p id="status" class="status" role="status"></p>
    </main>
    <script src="options.js"></script>
  </body>
</html>
`;
}

export function buildOptionsCss(): string {
  return `body {
  margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  background: #fafafa; color: #111;
}
.wrap { max-width: 560px; margin: 28px auto; padding: 0 16px; }
h1 { margin: 0 0 4px; font-size: 20px; }
h2 { margin: 0 0 10px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; color: #666; }
.sub { margin: 0 0 18px; font-size: 13px; color: #666; }
.group {
  background: #fff; border: 1px solid #dbdbdb; border-radius: 10px;
  padding: 14px 16px; margin-bottom: 14px; display: flex; flex-direction: column; gap: 10px;
}
.row { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 13px; }
select, input[type="text"], input[type="number"], textarea {
  border: 1px solid #dbdbdb; border-radius: 8px; padding: 7px 10px; font-size: 12.5px; background: #fff; color: #111;
}
textarea { width: 100%; box-sizing: border-box; font-family: ui-monospace, monospace; }
.actions { display: flex; justify-content: space-between; gap: 10px; }
.btn {
  appearance: none; border: 1px solid #dbdbdb; background: #fff; color: #111;
  border-radius: 8px; padding: 9px 14px; font-size: 13px; font-weight: 600; cursor: pointer;
}
.btn.primary { background: #0095f6; border-color: #0095f6; color: #fff; }
.status { font-size: 12.5px; color: #16a34a; min-height: 18px; }
`;
}

export function buildOptionsJs(initialOrigins: string[]): string {
  const originsLiteral = JSON.stringify(initialOrigins);
  return `(() => {
  const INITIAL_ORIGINS = ${originsLiteral};
  const DEFAULTS = {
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
  };

  function el(id) { return document.getElementById(id); }

  chrome.storage.local.get({ helperSettings: null }, res => {
    const s = Object.assign({}, DEFAULTS, res.helperSettings || {});
    el('autoFetchUnavailable').checked = false;
    el('qualityPreset').value = s.qualityPreset;
    el('maxOfflineSlides').value = String(s.maxOfflineSlides || 6);
    el('downloadShortVideos').checked = s.downloadShortVideos === true;
    el('maxVideoSizeMb').value = String(s.maxVideoSizeMb || 6);
    el('autoTagPrefix').value = s.autoTagPrefix || '';
    el('pacingPreset').value = s.pacingPreset;
    el('useDedicatedWindow').checked = Boolean(s.useDedicatedWindow);
    el('floatingPosition').value = s.floatingPosition;
    el('theme').value = s.theme || 'auto';
    el('allowedOrigins').value = (Array.isArray(s.allowedOrigins) ? s.allowedOrigins : INITIAL_ORIGINS).join('\\n');
  });

  el('saveBtn').addEventListener('click', () => {
    const rawOrigins = el('allowedOrigins').value
      .split('\\n')
      .map(s => s.trim())
      .filter(s => s.startsWith('https://') || s.startsWith('http://localhost') || s.startsWith('http://127.0.0.1'));
    const origins = [];
    const seen = new Set();
    for (const o of rawOrigins) {
      try {
        const u = new URL(o);
        if (!seen.has(u.origin)) {
          seen.add(u.origin);
          origins.push(u.origin);
        }
      } catch (_) {}
    }
    chrome.storage.local.get({ helperSettings: {} }, res => {
      const next = Object.assign({}, DEFAULTS, res.helperSettings || {}, {
        autoFetchUnavailable: false,
        qualityPreset: el('qualityPreset').value,
        maxOfflineSlides: Number(el('maxOfflineSlides').value) || 6,
        downloadShortVideos: el('downloadShortVideos').checked,
        maxVideoSizeMb: Math.min(16, Math.max(2, Number(el('maxVideoSizeMb').value) || 6)),
        autoTagPrefix: el('autoTagPrefix').value.trim().slice(0, 32),
        pacingPreset: el('pacingPreset').value,
        useDedicatedWindow: el('useDedicatedWindow').checked,
        floatingPosition: el('floatingPosition').value,
        theme: el('theme').value,
        allowedOrigins: origins.length > 0 ? origins : INITIAL_ORIGINS,
      });
      chrome.storage.local.set({ helperSettings: next }, () => {
        el('allowedOrigins').value = next.allowedOrigins.join('\\n');
        el('status').textContent = 'Settings saved!';
      });
    });
  });

  el('clearLogBtn').addEventListener('click', () => {
    chrome.storage.local.set({ activityLog: [] }, () => {
      el('status').textContent = 'Activity log cleared.';
    });
  });
})();
`;
}
