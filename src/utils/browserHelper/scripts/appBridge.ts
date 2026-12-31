import { HELPER_APP_SOURCE, HELPER_BUNDLE_VERSION, HELPER_MAX_BATCH_SIZE, HELPER_MSG_SOURCE, HELPER_VERSION } from '../types';

export function buildAppBridgeJs(): string {
  return `(() => {
  const HELPER_SOURCE = '${HELPER_MSG_SOURCE}';
  const APP_SOURCE = '${HELPER_APP_SOURCE}';
  const VERSION = ${HELPER_VERSION};
  const BUNDLE_VERSION = '${HELPER_BUNDLE_VERSION}';
  let pairingToken = '';

  function postToApp(type, payload) {
    try {
      window.postMessage(
        {
          source: HELPER_SOURCE,
          version: VERSION,
          type,
          pairingToken: pairingToken || undefined,
          payload: payload || {},
        },
        window.location.origin
      );
    } catch (_) {}
  }

  function announce() {
    try {
      chrome.runtime.sendMessage(
        { type: 'register_app_tab', appOrigin: window.location.origin },
        res => {
          if (res && typeof res.pairingToken === 'string') {
            pairingToken = res.pairingToken;
          }
          postToApp('helper_pong', {
            version: BUNDLE_VERSION,
            pendingQueueCount: (res && res.pendingQueueCount) || 0,
            activityCount: (res && res.activityCount) || 0,
          });
        }
      );
    } catch (_) {
      postToApp('helper_pong', { version: BUNDLE_VERSION });
    }
  }

  announce();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') announce();
  });

  window.addEventListener('message', event => {
    if (event.source !== window) return;
    if (event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.source !== APP_SOURCE || data.version !== VERSION) return;

    if (data.type === 'helper_ping') {
      announce();
      return;
    }

    if (data.type === 'helper_start_sync' && data.payload && Array.isArray(data.payload.urls)) {
      try {
        chrome.runtime.sendMessage({
          type: 'start_batch_sync',
          urls: data.payload.urls.slice(0, ${HELPER_MAX_BATCH_SIZE}),
          safetyRules: data.payload.safetyRules && typeof data.payload.safetyRules === 'object' ? data.payload.safetyRules : undefined,
        }).catch(() => {
          postToApp('helper_sync_error', { error: 'Extension worker did not respond. Try refreshing this tab.' });
        });
      } catch (_) {
        postToApp('helper_sync_error', { error: 'Extension was updated. Refresh this tab and try again.' });
      }
      return;
    }

    if (data.type === 'helper_resume_saved_queue') {
      try {
        chrome.runtime.sendMessage({ type: 'resume_saved_queue' }).catch(() => {});
      } catch (_) {}
      return;
    }

    if (data.type === 'helper_retry_skipped') {
      try {
        chrome.runtime.sendMessage({ type: 'retry_skipped_queue' }).catch(() => {});
      } catch (_) {}
      return;
    }

    if (data.type === 'helper_pause_sync') {
      try {
        chrome.runtime.sendMessage({ type: 'pause_batch_sync' }).catch(() => {});
      } catch (_) {}
      return;
    }

    if (data.type === 'helper_resume_sync') {
      try {
        chrome.runtime.sendMessage({ type: 'resume_batch_sync' }).catch(() => {});
      } catch (_) {}
      return;
    }

    if (data.type === 'helper_cancel_sync') {
      try {
        chrome.runtime.sendMessage({ type: 'cancel_batch_sync' }).catch(() => {});
      } catch (_) {}
      return;
    }

    if (data.type === 'helper_recapture_post' && data.payload && typeof data.payload.url === 'string') {
      try {
        chrome.runtime.sendMessage({
          type: 'recapture_single_post',
          url: data.payload.url,
          force: Boolean(data.payload.force),
        }).catch(() => {
          postToApp('helper_sync_error', { error: 'Could not reach Browser Helper for HD re-capture.' });
        });
      } catch (_) {}
      return;
    }

    if (data.type === 'helper_clear_deleted') {
      try {
        chrome.runtime.sendMessage({
          type: 'clear_deleted_shortcodes',
          shortcodes: Array.isArray(data.payload?.shortcodes) ? data.payload.shortcodes : undefined,
        }).catch(() => {});
      } catch (_) {}
      return;
    }

    if (data.type === 'helper_sync_library_meta' && data.payload) {
      try {
        chrome.runtime.sendMessage({
          type: 'sync_library_meta',
          shortcodes: Array.isArray(data.payload.shortcodes) ? data.payload.shortcodes.slice(0, 5000) : [],
          deletedShortcodes: Array.isArray(data.payload.deletedShortcodes) ? data.payload.deletedShortcodes.slice(0, 5000) : [],
          collectionNames: Array.isArray(data.payload.collectionNames) ? data.payload.collectionNames.slice(0, 100) : [],
          unavailableUrls: Array.isArray(data.payload.unavailableUrls) ? data.payload.unavailableUrls.slice(0, ${HELPER_MAX_BATCH_SIZE}) : [],
          safetyRules: data.payload.safetyRules && typeof data.payload.safetyRules === 'object' ? data.payload.safetyRules : undefined,
          theme: data.payload.theme,
        }).catch(() => {});
      } catch (_) {}
      return;
    }

    if (data.type === 'helper_open_options') {
      try {
        chrome.runtime.sendMessage({ type: 'open_options_page' }).catch(() => {});
      } catch (_) {}
      return;
    }

    if (data.type === 'helper_run_diagnostics') {
      try {
        chrome.runtime.sendMessage({ type: 'run_diagnostics' }, res => {
          postToApp('helper_diagnostics_result', res || {});
        });
      } catch (_) {}
    }
  });

  chrome.runtime.onMessage.addListener(msg => {
    if (!msg || typeof msg !== 'object') return;
    if (
      msg.type === 'helper_post_captured' ||
      msg.type === 'helper_post_deleted' ||
      msg.type === 'helper_links_collected' ||
      msg.type === 'helper_collect_progress' ||
      msg.type === 'helper_progress' ||
      msg.type === 'helper_sync_paused_checkpoint' ||
      msg.type === 'helper_sync_done' ||
      msg.type === 'helper_sync_error' ||
      msg.type === 'helper_diagnostics_result'
    ) {
      postToApp(msg.type, msg.payload || {});
    }
  });
})();
`;
}
