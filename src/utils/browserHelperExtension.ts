import { zipSync, strToU8 } from 'fflate';
import {
  HELPER_BUNDLE_VERSION,
  type HelperBrowserTarget,
} from './browserHelper/types';
import { sanitizeAppOrigin } from './browserHelper/validators';
import { generateExtensionIconPng } from './browserHelper/icons';
import { buildIgCaptureJs } from './browserHelper/scripts/igCapture';
import { buildAppBridgeJs } from './browserHelper/scripts/appBridge';
import { buildBackgroundJs } from './browserHelper/scripts/background';
import {
  buildOptionsCss,
  buildOptionsHtml,
  buildOptionsJs,
  buildPopupCss,
  buildPopupHtml,
  buildPopupJs,
} from './browserHelper/scripts/popupAndOptions';

export * from './browserHelper/types';
export * from './browserHelper/validators';

function resolveAllowedOrigins(appOriginsRaw?: string | string[]): string[] {
  const primaryOrigin = 'https://instasorter.ai.studio';
  const fallback =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';
  const rawList = Array.isArray(appOriginsRaw)
    ? appOriginsRaw
    : appOriginsRaw
    ? [appOriginsRaw]
    : [primaryOrigin, fallback];

  const out: string[] = [];
  const seen = new Set<string>();
  
  // Always prioritize https://instasorter.ai.studio first
  const ensurePrimary = sanitizeAppOrigin(primaryOrigin);
  if (ensurePrimary) {
    seen.add(ensurePrimary);
    out.push(ensurePrimary);
  }

  for (const raw of rawList) {
    const clean = sanitizeAppOrigin(raw);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  if (out.length === 0) out.push(fallback);
  return out;
}

function buildManifestJson(origins: string[], target: HelperBrowserTarget): string {
  const manifest: Record<string, unknown> = {
    manifest_version: 3,
    name: 'InstaSorter Browser Helper',
    version: HELPER_BUNDLE_VERSION,
    description:
      'Saves age-restricted, private, carousel, Reel, and Saved Instagram posts straight from your logged-in browser — no password or cookies needed.',
    permissions: ['activeTab', 'tabs', 'scripting', 'storage', 'contextMenus'],
    host_permissions: [
      'https://www.instagram.com/*',
      'https://instagram.com/*',
      'https://m.instagram.com/*',
      'https://*.cdninstagram.com/*',
      'https://*.fbcdn.net/*',
      ...origins.map(o => `${o}/*`),
    ],
    icons: {
      16: 'icons/icon16.png',
      48: 'icons/icon48.png',
      128: 'icons/icon128.png',
    },
    action: {
      default_title: 'InstaSorter Helper',
      default_popup: 'popup.html',
      default_icon: {
        16: 'icons/icon16.png',
        48: 'icons/icon48.png',
      },
    },
    options_ui: {
      page: 'options.html',
      open_in_tab: true,
    },
    commands: {
      save_current_post: {
        suggested_key: {
          default: 'Alt+Shift+S',
          mac: 'Alt+Shift+S',
        },
        description: 'Save the current Instagram post to InstaSorter',
      },
    },
    content_scripts: [
      {
        matches: origins.map(o => `${o}/*`),
        js: ['app-bridge.js'],
        run_at: 'document_idle',
      },
      {
        matches: [
          'https://www.instagram.com/*',
          'https://instagram.com/*',
          'https://m.instagram.com/*',
        ],
        js: ['ig-capture.js'],
        run_at: 'document_idle',
      },
    ],
  };

  if (target === 'firefox') {
    manifest.background = { scripts: ['background.js'] };
    manifest.browser_specific_settings = {
      gecko: {
        id: 'instasorter-helper@local.extension',
        strict_min_version: '115.0',
      },
    };
  } else {
    manifest.background = { service_worker: 'background.js' };
  }

  return JSON.stringify(manifest, null, 2);
}

function buildReadmeTxt(origins: string[], target: HelperBrowserTarget): string {
  const originList = origins.map(o => `  - ${o}`).join('\n');
  const installSection =
    target === 'firefox'
      ? `INSTALL ON FIREFOX (Desktop / Android Nightly):
1. Unzip this file to a folder.
2. Open about:debugging -> "This Firefox".
3. Click "Load Temporary Add-on..." and select manifest.json.
4. Refresh your InstaSorter tab — it connects automatically!`
      : target === 'safari'
      ? `PACKAGE FOR SAFARI (macOS / iOS via Xcode):
1. Unzip this folder on a Mac with Xcode installed.
2. Run: xcrun safari-web-extension-converter "<unzipped-folder>"
3. Build & run the generated Xcode project, then enable InstaSorter Helper in Safari -> Settings -> Extensions (or iOS Settings -> Safari -> Extensions).`
      : `INSTALL / UPDATE ON DESKTOP (Chrome / Edge / Brave):
1. Unzip this file (overwrite your old folder if updating).
2. Open chrome://extensions (or edge://extensions).
3. Turn ON "Developer mode" -> click "Load unpacked" (or Reload if updating).
4. Refresh your InstaSorter tab — it connects automatically!

INSTALL / UPDATE ON ANDROID (Kiwi / Lemur / Mises Browser):
1. Unzip this file using your Files app.
2. Open Kiwi Browser -> Menu -> Extensions -> turn ON "Developer mode".
3. Tap "+ (from .zip/.crx)" or "Load" and select the file or folder.
4. Open https://instasorter.ai.studio in Kiwi Browser while signed in to Instagram.`;

  return `InstaSorter Browser Helper v${HELPER_BUNDLE_VERSION} (${target.toUpperCase()} MV3)
==================================================================
No Instagram password or sessionid cookie is ever read or sent to any server.
Runs strictly inside your own logged-in browser.

Allowed InstaSorter origins:
${originList}

${installSection}

HIGHLIGHTS IN v4.0:
- Compresses captured posters/slides to compact WebP (~80-90% smaller IPC payloads and local cache)
- Removes duplicate Base64 thumbnails from live sync progress updates
- Adds smart endpoint cooldowns (skips failing Instagram endpoints for 5-10 min instead of stalling every post)
- Adds 24h retry backoff after 3 failed attempts so stuck posts stop draining data and time

HIGHLIGHTS IN v3.9:
- Cuts data usage by ~90%: streams Reels on demand instead of eagerly downloading full 1080p MP4s, prefers compact 720p videos, caches avatars once per session, and caps offline batch thumbnails
- 3x parallel unavailable-post fetching with strict request timeouts, streaming size aborts, and tighter pacing delays
- Fast-path deleted post detection before full HTML DOM parsing

HIGHLIGHTS IN v3.8:
- Hardcodes https://instasorter.ai.studio as the primary default app URL
- Focusing an open InstaSorter tab no longer reloads or overwrites its URL
- Remembers the last working InstaSorter origin automatically

HIGHLIGHTS IN v3.3:
- Remembers deleted posts (404 / "page isn't available") and skips them permanently so you never waste time re-fetching them
- Immediately reports deleted posts back to InstaSorter so they are removed from the unavailable queue

HIGHLIGHTS IN v3.2:
- Downloads real playable Reel MP4 streams offline by default (no thumbnail-only Reels)
- Never overwrites a Reel's playable video URL with a JPEG thumbnail
- Rejects thumbnail-only HTML/API responses for Reels and falls back to full Reel extraction
- Recognizes unplayable/expired Reels inside InstaSorter and automatically re-fetches them

HIGHLIGHTS IN v3.1:
- Automatic zero-click fetching of unavailable/age-restricted/private posts straight from your logged-in Instagram session
- Fast 3-layer fetch cascade (Media Info API -> Web JSON -> HTML JSON -> Tab Fallback with age-gate auto-click)
- Reuses your existing Instagram tab invisibly without reloading or flashing tabs
- 1-click "Fetch all unavailable posts" right inside the extension popup

HIGHLIGHTS IN v3.0:
- Floating "Save to InstaSorter" button with Already-in-Library badge & collection picker
- Full metadata: alt-text, location, collaborators, tagged users, audio track, duration, play count
- Original uncropped HD images, full carousels (up to 20 slides), & optional short Reel offline download
- Passive "Save while scrolling" mode, auto-scroll filters (All / Reels / Photos), CSV/JSON export
- Resumable persistent batch sync (up to 500 posts) with backoff, checkpoint auto-pause & Retry skipped
- Keyboard shortcut (Alt+Shift+S), right-click context menu, session badge, activity log, & Options page
- Compact share links (instasorter://helper?d=...) for small mobile clipboards
- Multi-origin support, pairing token, instant theme sync, & Diagnostics self-test
`;
}

export function buildBrowserHelperZipBytes(
  appOriginsRaw?: string | string[],
  options?: { target?: HelperBrowserTarget }
): Uint8Array {
  const origins = resolveAllowedOrigins(appOriginsRaw);
  const target: HelperBrowserTarget = options?.target || 'chromium';

  return zipSync(
    {
      'manifest.json': strToU8(buildManifestJson(origins, target)),
      'background.js': strToU8(buildBackgroundJs(origins)),
      'app-bridge.js': strToU8(buildAppBridgeJs()),
      'ig-capture.js': strToU8(buildIgCaptureJs()),
      'popup.html': strToU8(buildPopupHtml()),
      'popup.css': strToU8(buildPopupCss()),
      'popup.js': strToU8(buildPopupJs()),
      'options.html': strToU8(buildOptionsHtml()),
      'options.css': strToU8(buildOptionsCss()),
      'options.js': strToU8(buildOptionsJs(origins)),
      'icons/icon16.png': generateExtensionIconPng(16),
      'icons/icon48.png': generateExtensionIconPng(48),
      'icons/icon128.png': generateExtensionIconPng(128),
      'README.txt': strToU8(buildReadmeTxt(origins, target)),
    },
    { level: 6 }
  );
}

export function downloadBrowserHelperZip(
  appOriginsRaw?: string | string[],
  options?: { target?: HelperBrowserTarget }
): void {
  const target: HelperBrowserTarget = options?.target || 'chromium';
  const bytes = buildBrowserHelperZipBytes(appOriginsRaw, { target });
  const blob = new Blob(
    [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
    { type: 'application/zip' }
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `instasorter-browser-helper-v${HELPER_BUNDLE_VERSION}-${target}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
