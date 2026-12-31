import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  Globe,
  Loader2,
  Monitor,
  Pause,
  Play,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Smartphone,
  Square,
} from 'lucide-react';
import {
  HELPER_BUNDLE_VERSION,
  HelperBrowserTarget,
  HelperCapturedPost,
  HelperDiagnosticsResult,
  HelperSkippedItem,
  HelperSyncProgress,
  compareSemver,
  downloadBrowserHelperZip,
  parseHelperJsonPaste,
  sanitizeAppOrigin,
} from '../../utils/browserHelperExtension';

import {
  HELPER_SAFETY_LIMITS,
  HELPER_SAFETY_PRESETS,
  HelperSafetyPresetId,
  HelperSafetyRules,
  HelperSafetyStatus,
  describeHelperSafetyRules,
  formatCooldownDuration,
} from '../../utils/helperSafety';
import { LibraryFetchFlowSummary } from '../../utils/fetchFlow';

interface BrowserHelperCardProps {
  connected: boolean;
  helperVersion?: string;
  blockedPostCount: number;
  waitingForScraperCount?: number;
  flowSummary?: LibraryFetchFlowSummary;
  deletedPostCount?: number;
  pendingQueueCount?: number;
  lastSkipped?: HelperSkippedItem[];
  diagnostics?: HelperDiagnosticsResult | null;
  syncProgress: HelperSyncProgress | null;
  autoFetchUnavailable?: boolean;
  safetyRules?: HelperSafetyRules;
  safetyStatus?: HelperSafetyStatus;
  onUpdateSafetyRules?: (next: HelperSafetyRules) => void;
  onToggleAutoFetch?: (enabled: boolean) => void;
  onPingHelper: () => void;
  onStartSync: () => void;
  onRecheckDeleted?: () => void;
  onResumeSavedQueue?: () => void;
  onRetrySkipped?: () => void;
  onPauseSync: () => void;
  onResumeSync: () => void;
  onCancelSync: () => void;
  onOpenOptions?: () => void;
  onRunDiagnostics?: () => void;
  onImportPosts: (items: HelperCapturedPost[]) => Promise<{ added: number; updated: number }>;
  onNotify: (message: string, tone?: 'default' | 'success' | 'error') => void;
  compact?: boolean;
}

const TARGET_LABELS: { id: HelperBrowserTarget; label: string }[] = [
  { id: 'chromium', label: 'Chrome / Kiwi' },
  { id: 'firefox', label: 'Firefox' },
  { id: 'safari', label: 'Safari (Mac)' },
];

export const BrowserHelperCard: React.FC<BrowserHelperCardProps> = ({
  connected,
  helperVersion,
  blockedPostCount,
  waitingForScraperCount = 0,
  flowSummary,
  deletedPostCount = 0,
  pendingQueueCount = 0,
  lastSkipped = [],
  diagnostics = null,
  syncProgress,
  autoFetchUnavailable = false,
  safetyRules,
  safetyStatus,
  onUpdateSafetyRules,
  onToggleAutoFetch,
  onPingHelper,
  onStartSync,
  onRecheckDeleted,
  onResumeSavedQueue,
  onRetrySkipped,
  onPauseSync,
  onResumeSync,
  onCancelSync,
  onOpenOptions,
  onRunDiagnostics,
  onImportPosts,
  onNotify,
  compact = false,
}) => {
  const needsUpdate = connected && compareSemver(helperVersion, HELPER_BUNDLE_VERSION) < 0;
  const [showGuide, setShowGuide] = useState(!connected);
  const [guideDevice, setGuideDevice] = useState<'desktop' | 'android' | 'firefox' | 'safari'>(() => {
    if (typeof navigator === 'undefined') return 'desktop';
    const ua = navigator.userAgent;
    if (/Firefox/i.test(ua)) return 'firefox';
    if (/Android|Mobile/i.test(ua)) return 'android';
    return 'desktop';
  });
  const [downloadTarget, setDownloadTarget] = useState<HelperBrowserTarget>(() => {
    if (typeof navigator === 'undefined') return 'chromium';
    if (/Firefox/i.test(navigator.userAgent)) return 'firefox';
    return 'chromium';
  });
  const [showMultiOrigin, setShowMultiOrigin] = useState(false);
  const [extraOrigin, setExtraOrigin] = useState('');
  const [showSkippedList, setShowSkippedList] = useState(false);
  const [showSafetyCustom, setShowSafetyCustom] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [jsonInput, setJsonInput] = useState('');
  const [importingJson, setImportingJson] = useState(false);

  const isSyncing = Boolean(syncProgress?.active);
  const activeRules = safetyRules || HELPER_SAFETY_PRESETS.safe;
  const isCoolingDown = Boolean(safetyStatus && !safetyStatus.canFetch && safetyStatus.cooldownRemainingMs > 0);
  const syncBatchPreview = safetyStatus
    ? Math.min(blockedPostCount, safetyStatus.allowedNow)
    : Math.min(blockedPostCount, activeRules.maxPerBatch);
  const retryableSkippedCount = lastSkipped.filter(item => item.reason !== 'deleted').length;
  const progressPct =
    syncProgress && syncProgress.total > 0
      ? Math.min(100, Math.round((syncProgress.completed / syncProgress.total) * 100))
      : 0;

  const pauseAlertMessage =
    syncProgress?.paused && syncProgress.pauseReason === 'checkpoint'
      ? 'Instagram asked for a security check. Complete it in the Instagram tab, then click Resume.'
      : syncProgress?.paused && syncProgress.pauseReason === 'rate_limit'
      ? 'Instagram temporarily slowed down requests. Wait a minute, then click Resume.'
      : syncProgress?.paused && syncProgress.pauseReason === 'login_required'
      ? 'Instagram signed you out in this browser. Log back in, then click Resume.'
      : null;

  const handleDownload = (overrideTarget?: HelperBrowserTarget) => {
    const target = overrideTarget || downloadTarget;
    try {
      const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
      const origins: string[] = [];
      if (currentOrigin) origins.push(currentOrigin);
      const trimmedExtra = extraOrigin.trim();
      if (trimmedExtra) {
        const cleanExtra = sanitizeAppOrigin(trimmedExtra);
        if (!cleanExtra) {
          onNotify('Enter a valid https:// origin for the extra URL (or leave it blank).', 'error');
          return;
        }
        origins.push(cleanExtra);
      }
      downloadBrowserHelperZip(origins.length > 0 ? origins : undefined, { target });
      setShowGuide(true);
      if (target === 'firefox') setGuideDevice('firefox');
      else if (target === 'safari') setGuideDevice('safari');
      onNotify(
        `Downloaded InstaSorter Helper v${HELPER_BUNDLE_VERSION} (${target === 'chromium' ? 'Chrome / Kiwi' : target === 'firefox' ? 'Firefox' : 'Safari'}).`,
        'success'
      );
    } catch {
      onNotify('Could not generate the helper extension zip.', 'error');
    }
  };

  const handlePasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        setJsonInput(text.trim());
      } else {
        onNotify('Clipboard is empty.');
      }
    } catch {
      onNotify('Long-press or press Ctrl+V inside the box to paste.');
    }
  };

  const handleImportJson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jsonInput.trim()) return;
    setImportingJson(true);
    try {
      const items = parseHelperJsonPaste(jsonInput);
      if (items.length === 0) {
        onNotify(
          'No valid Instagram post data found. Paste JSON or a compact share link from the extension popup.',
          'error'
        );
        return;
      }
      const { added, updated } = await onImportPosts(items);
      setJsonInput('');
      setShowPasteBox(false);
      onNotify(
        `Saved ${updated + added} ${updated + added === 1 ? 'post' : 'posts'} offline from Browser Helper.`,
        'success'
      );
    } finally {
      setImportingJson(false);
    }
  };

  return (
    <div
      className="ios-card rounded-[16px] overflow-hidden"
    >
      {/* Header Row */}
      <div className="px-4 py-3.5 flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className="w-9 h-9 rounded-[11px] flex items-center justify-center shrink-0"
            style={{
              backgroundColor: connected ? 'var(--ios-green-tint, rgba(34,197,94,0.12))' : 'var(--ios-fill)',
              color: connected ? 'var(--ios-green)' : 'var(--ios-label)',
            }}
          >
            {connected ? <CheckCircle2 className="w-[18px] h-[18px]" /> : <Puzzle className="w-[18px] h-[18px]" />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[13.5px] font-semibold" style={{ color: 'var(--ios-label)' }}>
                Browser Helper Extension
              </span>
              <span
                className="text-[11px] font-semibold"
                style={{ color: connected ? 'var(--ios-green)' : 'var(--ios-secondary-label)' }}
              >
                {connected ? `Connected${helperVersion ? ` v${helperVersion}` : ''}` : 'Recommended'}
              </span>
            </div>
            <p className="text-xs leading-relaxed mt-0.5" style={{ color: 'var(--ios-secondary-label)' }}>
              {connected
                ? 'Public posts load without your account. This helper only checks posts that stay unavailable, using strict safety limits.'
                : 'Backup fetcher for posts that cannot load publicly. Strict limits and cooldowns keep your account safe.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {connected && onOpenOptions && (
            <button
              type="button"
              onClick={onOpenOptions}
              aria-label="Open Browser Helper options"
              title="Extension options"
              className="ios-btn-secondary w-8 h-8 rounded-[10px] flex items-center justify-center"
            >
              <Settings2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onPingHelper}
            aria-label="Check Browser Helper connection"
            title="Re-check extension"
            className="ios-btn-secondary w-8 h-8 rounded-[10px] flex items-center justify-center"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Sync Progress Bar */}
      {isSyncing && syncProgress && (
        <div
          className="px-4 py-3 border-t space-y-2.5"
          style={{
            borderColor: 'var(--ios-separator)',
            backgroundColor: 'var(--ios-fill-secondary)',
          }}
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              {syncProgress.currentThumbUrl && (
                <img
                  src={syncProgress.currentThumbUrl}
                  alt=""
                  className="w-7 h-7 rounded-[6px] object-cover shrink-0 border"
                  style={{ borderColor: 'var(--ios-separator)' }}
                />
              )}
              <span className="font-semibold flex items-center gap-1.5 truncate" style={{ color: 'var(--ios-label)' }}>
                {syncProgress.paused ? (
                  <Pause className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                )}
                <span className="truncate">
                  {syncProgress.paused ? 'Paused' : 'Syncing'} {syncProgress.completed}/{syncProgress.total}
                  {syncProgress.currentShortcode ? ` · ${syncProgress.currentShortcode}` : ''}
                  {syncProgress.fetchMethod ? ` · ${syncProgress.fetchMethod.toUpperCase()}` : ''}
                </span>
              </span>
            </div>
            <span className="tabular-nums shrink-0" style={{ color: 'var(--ios-secondary-label)' }}>
              {syncProgress.captured} saved{syncProgress.failed > 0 ? ` · ${syncProgress.failed} skipped` : ''}
            </span>
          </div>

          {pauseAlertMessage && (
            <div
              className="rounded-[8px] px-2.5 py-2 flex items-start gap-2 text-[11.5px] border"
              style={{
                backgroundColor: 'var(--ios-orange-tint)',
                borderColor: 'var(--ios-separator)',
                color: 'var(--ios-label)',
              }}
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{pauseAlertMessage}</span>
            </div>
          )}

          <div
            className="w-full h-1.5 rounded-full overflow-hidden"
            style={{ backgroundColor: 'var(--ios-fill)' }}
          >
            <div
              className="h-full transition-all duration-300"
              style={{ width: `${progressPct}%`, backgroundColor: 'var(--ios-blue)' }}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={syncProgress.paused ? onResumeSync : onPauseSync}
              className="ios-btn-secondary px-3 min-h-[32px] rounded-[8px] text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {syncProgress.paused ? (
                <>
                  <Play className="w-3 h-3 fill-current" />
                  <span>Resume</span>
                </>
              ) : (
                <>
                  <Pause className="w-3 h-3 fill-current" />
                  <span>Pause</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onCancelSync}
              className="ios-btn-secondary px-3 min-h-[32px] rounded-[8px] text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop</span>
            </button>
          </div>
        </div>
      )}

      {/* Primary Action Area */}
      <div className="px-4 pb-3.5 space-y-2.5">
        {needsUpdate && (
          <div
            className="rounded-[10px] px-3 py-2.5 flex items-center justify-between gap-3 text-xs border"
            style={{
              backgroundColor: 'var(--ios-orange-tint)',
              borderColor: 'var(--ios-separator)',
              color: 'var(--ios-label)',
            }}
          >
            <span className="leading-relaxed">
              Update available (v{HELPER_BUNDLE_VERSION}) — safer single-request syncing and stricter pacing to help prevent automated-behavior warnings.
            </span>
            <button
              type="button"
              onClick={() => handleDownload()}
              className="ios-btn-primary px-3 min-h-[32px] rounded-[8px] text-[11.5px] font-semibold whitespace-nowrap shrink-0"
            >
              Update
            </button>
          </div>
        )}



        {/* Account Protection Rules */}
        {safetyRules && safetyStatus && onUpdateSafetyRules && (
          <div
            className="rounded-[12px] px-3.5 py-3 border space-y-2.5"
            style={{
              backgroundColor: 'var(--ios-fill-secondary)',
              borderColor: 'var(--ios-separator)',
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: isCoolingDown ? 'var(--ios-orange)' : 'var(--ios-green)' }} />
                <span className="text-[12.5px] font-semibold" style={{ color: 'var(--ios-label)' }}>
                  Account Protection
                </span>
              </div>
              <span className="text-[11px] font-mono tabular-nums shrink-0" style={{ color: 'var(--ios-secondary-label)' }}>
                {safetyStatus.usedHour}/{activeRules.maxPerHour} hr · {safetyStatus.usedDay}/{activeRules.maxPerDay} day
              </span>
            </div>

            {flowSummary && flowSummary.total > 0 && (
              <div className="grid grid-cols-3 gap-2 text-[11px]">
                <div
                  className="rounded-[10px] px-2 py-2 text-center border"
                  style={{
                    backgroundColor: 'var(--ios-surface)',
                    borderColor: 'var(--ios-separator)',
                  }}
                >
                  <div className="text-[13px] font-semibold font-mono tabular-nums" style={{ color: 'var(--ios-label)' }}>
                    {flowSummary.waitingForPublic}
                  </div>
                  <div style={{ color: 'var(--ios-secondary-label)' }}>1. Public</div>
                </div>
                <div
                  className="rounded-[10px] px-2 py-2 text-center border"
                  style={{
                    backgroundColor: 'var(--ios-surface)',
                    borderColor: 'var(--ios-separator)',
                  }}
                >
                  <div className="text-[13px] font-semibold font-mono tabular-nums" style={{ color: 'var(--ios-label)' }}>
                    {flowSummary.needsExtension}
                  </div>
                  <div style={{ color: 'var(--ios-secondary-label)' }}>2. Unavailable</div>
                </div>
                <div
                  className="rounded-[10px] px-2 py-2 text-center border"
                  style={{
                    backgroundColor: 'var(--ios-surface)',
                    borderColor: 'var(--ios-separator)',
                  }}
                >
                  <div className="text-[13px] font-semibold font-mono tabular-nums" style={{ color: 'var(--ios-green)' }}>
                    {flowSummary.saved}
                  </div>
                  <div style={{ color: 'var(--ios-secondary-label)' }}>3. Saved</div>
                </div>
              </div>
            )}

            {isCoolingDown && safetyStatus.blockMessage ? (
              <div
                className="rounded-[8px] px-2.5 py-2 text-[11.5px] leading-snug border"
                style={{
                  backgroundColor: 'var(--ios-orange-tint)',
                  borderColor: 'var(--ios-separator)',
                  color: 'var(--ios-label)',
                }}
              >
                {safetyStatus.blockMessage}
              </div>
            ) : (
              <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--ios-secondary-label)' }}>
                {describeHelperSafetyRules(activeRules)}
              </p>
            )}

            {!flowSummary && waitingForScraperCount > 0 && (
              <p className="text-[11px] leading-snug" style={{ color: 'var(--ios-secondary-label)' }}>
                Public fetcher is checking <strong style={{ color: 'var(--ios-label)' }}>{waitingForScraperCount}</strong>{' '}
                {waitingForScraperCount === 1 ? 'post' : 'posts'} first before using your account.
              </p>
            )}

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="inline-flex items-center gap-1">
                {(['strict', 'safe', 'moderate'] as HelperSafetyPresetId[]).map(presetId => {
                  const label =
                    presetId === 'strict' ? 'Strict' : presetId === 'safe' ? 'Safe' : 'Moderate';
                  const active = activeRules.preset === presetId;
                  return (
                    <button
                      key={presetId}
                      type="button"
                      onClick={() => onUpdateSafetyRules({ ...HELPER_SAFETY_PRESETS[presetId] })}
                      className={`px-2.5 min-h-[28px] rounded-[8px] text-[11.5px] font-semibold transition-colors ${
                        active ? 'ios-btn-primary' : 'ios-btn-secondary'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              {!compact && (
                <button
                  type="button"
                  onClick={() => setShowSafetyCustom(prev => !prev)}
                  className="text-[11.5px] font-medium hover:underline"
                  style={{ color: 'var(--ios-blue)' }}
                >
                  {showSafetyCustom ? 'Hide limits' : 'Adjust limits'}
                </button>
              )}
            </div>

            {showSafetyCustom && !compact && (
              <div
                className="pt-2 border-t grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[11.5px]"
                style={{ borderColor: 'var(--ios-separator)' }}
              >
                <label className="space-y-1">
                  <span style={{ color: 'var(--ios-secondary-label)' }}>Max per run</span>
                  <input
                    type="number"
                    min={HELPER_SAFETY_LIMITS.maxPerBatch.min}
                    max={HELPER_SAFETY_LIMITS.maxPerBatch.max}
                    value={activeRules.maxPerBatch}
                    onChange={e =>
                      onUpdateSafetyRules({ ...activeRules, maxPerBatch: Number(e.target.value) })
                    }
                    className="ios-input w-full px-2.5 min-h-[32px] rounded-[8px] text-xs tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span style={{ color: 'var(--ios-secondary-label)' }}>Max per hour</span>
                  <input
                    type="number"
                    min={HELPER_SAFETY_LIMITS.maxPerHour.min}
                    max={HELPER_SAFETY_LIMITS.maxPerHour.max}
                    value={activeRules.maxPerHour}
                    onChange={e =>
                      onUpdateSafetyRules({ ...activeRules, maxPerHour: Number(e.target.value) })
                    }
                    className="ios-input w-full px-2.5 min-h-[32px] rounded-[8px] text-xs tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span style={{ color: 'var(--ios-secondary-label)' }}>Max per day</span>
                  <input
                    type="number"
                    min={HELPER_SAFETY_LIMITS.maxPerDay.min}
                    max={HELPER_SAFETY_LIMITS.maxPerDay.max}
                    value={activeRules.maxPerDay}
                    onChange={e =>
                      onUpdateSafetyRules({ ...activeRules, maxPerDay: Number(e.target.value) })
                    }
                    className="ios-input w-full px-2.5 min-h-[32px] rounded-[8px] text-xs tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span style={{ color: 'var(--ios-secondary-label)' }}>Gap (seconds)</span>
                  <input
                    type="number"
                    min={HELPER_SAFETY_LIMITS.minDelaySec.min}
                    max={HELPER_SAFETY_LIMITS.minDelaySec.max}
                    value={activeRules.minDelaySec}
                    onChange={e =>
                      onUpdateSafetyRules({ ...activeRules, minDelaySec: Number(e.target.value) })
                    }
                    className="ios-input w-full px-2.5 min-h-[32px] rounded-[8px] text-xs tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span style={{ color: 'var(--ios-secondary-label)' }}>Rest after run (min)</span>
                  <input
                    type="number"
                    min={HELPER_SAFETY_LIMITS.batchCooldownMin.min}
                    max={HELPER_SAFETY_LIMITS.batchCooldownMin.max}
                    value={activeRules.batchCooldownMin}
                    onChange={e =>
                      onUpdateSafetyRules({ ...activeRules, batchCooldownMin: Number(e.target.value) })
                    }
                    className="ios-input w-full px-2.5 min-h-[32px] rounded-[8px] text-xs tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span style={{ color: 'var(--ios-secondary-label)' }}>Error pause (min)</span>
                  <input
                    type="number"
                    min={HELPER_SAFETY_LIMITS.errorCooldownMin.min}
                    max={HELPER_SAFETY_LIMITS.errorCooldownMin.max}
                    value={activeRules.errorCooldownMin}
                    onChange={e =>
                      onUpdateSafetyRules({ ...activeRules, errorCooldownMin: Number(e.target.value) })
                    }
                    className="ios-input w-full px-2.5 min-h-[32px] rounded-[8px] text-xs tabular-nums"
                  />
                </label>
              </div>
            )}
          </div>
        )}

        {/* Manual-only safety notice */}
        <div
          className="rounded-[10px] px-3 py-2.5 border"
          style={{
            backgroundColor: 'var(--ios-fill-secondary)',
            borderColor: 'var(--ios-separator)',
          }}
        >
          <div className="text-[12px] font-medium" style={{ color: 'var(--ios-label)' }}>
            Manual sync only (safer for your account)
          </div>
          <div className="text-[11px] leading-snug mt-0.5" style={{ color: 'var(--ios-secondary-label)' }}>
            Automatic background fetching is turned off and your Instagram login is never sent from the server. If you see an automated-behavior notice in Instagram, dismiss it there and wait before syncing again.
          </div>
        </div>

        {/* Deleted Posts Skip Notice */}
        {connected && deletedPostCount > 0 && (
          <div
            className="rounded-[10px] px-3 py-2 flex items-center justify-between gap-2 text-xs border"
            style={{
              backgroundColor: 'var(--ios-fill-secondary)',
              borderColor: 'var(--ios-separator)',
              color: 'var(--ios-secondary-label)',
            }}
          >
            <span>
              <strong style={{ color: 'var(--ios-label)' }}>{deletedPostCount}</strong>{' '}
              deleted {deletedPostCount === 1 ? 'post' : 'posts'} skipped permanently
            </span>
            {onRecheckDeleted && (
              <button
                type="button"
                disabled={isSyncing}
                onClick={onRecheckDeleted}
                className="text-[11.5px] font-semibold hover:underline disabled:opacity-50 shrink-0"
                style={{ color: 'var(--ios-blue)' }}
              >
                Re-check
              </button>
            )}
          </div>
        )}

        {/* Resumable Queue Banner */}
        {connected && !isSyncing && pendingQueueCount > 0 && onResumeSavedQueue && (
          <div
            className="rounded-[8px] px-3 py-2 flex items-center justify-between gap-2 text-xs border"
            style={{
              backgroundColor: 'var(--ios-fill-secondary)',
              borderColor: 'var(--ios-separator)',
              color: 'var(--ios-label)',
            }}
          >
            <span>
              Unfinished sync found: <strong>{pendingQueueCount}</strong>{' '}
              {pendingQueueCount === 1 ? 'post' : 'posts'} left in your queue.
            </span>
            <button
              type="button"
              onClick={onResumeSavedQueue}
              className="ios-btn-primary px-2.5 min-h-[30px] rounded-[8px] text-[11.5px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>Resume</span>
            </button>
          </div>
        )}

        {/* Browser Target Selector */}
        {(!connected || needsUpdate || !compact) && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="inline-flex items-center gap-1">
                {TARGET_LABELS.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setDownloadTarget(item.id)}
                    className={`px-2.5 min-h-[28px] rounded-[8px] text-[11.5px] font-semibold transition-colors ${
                      downloadTarget === item.id ? 'ios-btn-primary' : 'ios-btn-secondary'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {!compact && (
                <button
                  type="button"
                  onClick={() => setShowMultiOrigin(prev => !prev)}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium hover:underline"
                  style={{ color: 'var(--ios-secondary-label)' }}
                >
                  <Globe className="w-3 h-3" />
                  <span>{showMultiOrigin ? 'Hide extra URL' : 'Add extra URL'}</span>
                </button>
              )}
            </div>

            {showMultiOrigin && !compact && (
              <input
                type="url"
                value={extraOrigin}
                onChange={e => setExtraOrigin(e.target.value)}
                placeholder="Optional extra app URL (e.g. https://your-shared-url.run.app)"
                className="ios-input w-full px-3 min-h-[34px] rounded-[8px] text-xs"
              />
            )}
          </div>
        )}

        {connected ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSyncing || blockedPostCount === 0 || isCoolingDown}
              onClick={onStartSync}
              className="ios-btn-primary flex-1 min-h-[40px] px-4 rounded-[10px] text-[13px] font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>
                {isCoolingDown && safetyStatus
                  ? `Ready in ${formatCooldownDuration(safetyStatus.cooldownRemainingMs)}`
                  : blockedPostCount > 0
                  ? `Try ${syncBatchPreview} unavailable (${blockedPostCount} waiting)`
                  : 'All posts synced'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleDownload()}
              className="ios-btn-secondary min-h-[40px] px-3 rounded-[10px] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{needsUpdate ? `Get v${HELPER_BUNDLE_VERSION}` : 'Download'}</span>
            </button>
            {onRunDiagnostics && !compact && (
              <button
                type="button"
                onClick={onRunDiagnostics}
                title="Run Browser Helper self-test"
                className="ios-btn-secondary min-h-[40px] px-3 rounded-[10px] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Activity className="w-3.5 h-3.5" />
                <span>Self-Test</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onPingHelper();
                onNotify('Pinging extension… If installed, it will connect instantly.', 'success');
              }}
              className="ios-btn-primary flex-1 min-h-[42px] px-4 rounded-[10px] text-[13.5px] font-semibold flex items-center justify-center gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Connect with Extension</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownload()}
              className="ios-btn-secondary min-h-[42px] px-3.5 rounded-[10px] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>Get v{HELPER_BUNDLE_VERSION}</span>
            </button>
          </div>
        )}

        {/* Skipped Items Summary + Retry */}
        {connected && lastSkipped.length > 0 && (
          <div
            className="rounded-[10px] border overflow-hidden"
            style={{
              backgroundColor: 'var(--ios-fill-secondary)',
              borderColor: 'var(--ios-separator)',
            }}
          >
            <div className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={() => setShowSkippedList(prev => !prev)}
                className="inline-flex items-center gap-1.5 font-semibold"
                style={{ color: 'var(--ios-label)' }}
              >
                <span>
                  {lastSkipped.length} skipped {lastSkipped.length === 1 ? 'item' : 'items'}
                </span>
                {showSkippedList ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
              {onRetrySkipped && retryableSkippedCount > 0 ? (
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={onRetrySkipped}
                  className="ios-btn-secondary px-2.5 min-h-[28px] rounded-[8px] text-[11.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Retry {retryableSkippedCount}</span>
                </button>
              ) : (
                <span className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                  Deleted posts won&apos;t retry
                </span>
              )}
            </div>
            {showSkippedList && (
              <ul
                className="px-3 pb-2.5 pt-1.5 border-t space-y-1 max-h-36 overflow-y-auto text-[11.5px]"
                style={{ borderColor: 'var(--ios-separator)', color: 'var(--ios-secondary-label)' }}
              >
                {lastSkipped.map(item => (
                  <li key={`${item.shortcode}-${item.reason}`} className="flex items-center justify-between gap-2">
                    <span className="font-mono truncate" style={{ color: 'var(--ios-label)' }}>
                      {item.shortcode}
                    </span>
                    <span
                      className="truncate text-right"
                      style={item.reason === 'deleted' ? { color: 'var(--ios-tertiary-label)' } : undefined}
                    >
                      {item.reason === 'deleted' ? "Deleted (won't retry)" : item.reason}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Inline Diagnostics Summary */}
        {connected && diagnostics && !compact && (
          <div
            className="rounded-[8px] px-3 py-2 border text-[11.5px] flex flex-wrap items-center gap-x-4 gap-y-1"
            style={{
              backgroundColor: 'var(--ios-fill-secondary)',
              borderColor: 'var(--ios-separator)',
              color: 'var(--ios-secondary-label)',
            }}
          >
            <span>
              <strong style={{ color: 'var(--ios-label)' }}>v{diagnostics.extensionVersion}</strong>
            </span>
            <span>
              Instagram access:{' '}
              <strong style={{ color: diagnostics.instagramPermission ? 'var(--ios-green)' : 'var(--ios-orange)' }}>
                {diagnostics.instagramPermission ? 'OK' : 'Missing'}
              </strong>
            </span>
            <span>
              App link:{' '}
              <strong style={{ color: diagnostics.appConnected ? 'var(--ios-green)' : 'var(--ios-orange)' }}>
                {diagnostics.appConnected ? 'Connected' : 'Waiting'}
              </strong>
            </span>
            <span>Origins: {diagnostics.knownOriginsCount}</span>
            <span>Queued: {diagnostics.pendingQueueCount}</span>
          </div>
        )}

        {/* Secondary Toggle Links */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => setShowGuide(prev => !prev)}
            className="inline-flex items-center gap-1 text-xs font-medium hover:underline py-1"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            <span>{showGuide ? 'Hide install steps' : 'How to install (1 min)'}</span>
            {showGuide ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => setShowPasteBox(prev => !prev)}
            className="inline-flex items-center gap-1 text-xs font-medium hover:underline py-1"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            <span>{showPasteBox ? 'Hide paste box' : 'Paste import data'}</span>
          </button>
        </div>

        {/* Collapsible Install Steps */}
        {showGuide && (
          <div
            className="rounded-[10px] p-3 space-y-2.5 border"
            style={{
              backgroundColor: 'var(--ios-fill-secondary)',
              borderColor: 'var(--ios-separator)',
            }}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setGuideDevice('desktop')}
                className={`px-2.5 min-h-[28px] rounded-[8px] text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  guideDevice === 'desktop' ? 'ios-btn-primary' : 'ios-btn-secondary'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>Chrome / Edge</span>
              </button>
              <button
                type="button"
                onClick={() => setGuideDevice('android')}
                className={`px-2.5 min-h-[28px] rounded-[8px] text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  guideDevice === 'android' ? 'ios-btn-primary' : 'ios-btn-secondary'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Android (Kiwi)</span>
              </button>
              <button
                type="button"
                onClick={() => setGuideDevice('firefox')}
                className={`px-2.5 min-h-[28px] rounded-[8px] text-[11.5px] font-semibold inline-flex items-center gap-1 transition-colors ${
                  guideDevice === 'firefox' ? 'ios-btn-primary' : 'ios-btn-secondary'
                }`}
              >
                <span>Firefox</span>
              </button>
              <button
                type="button"
                onClick={() => setGuideDevice('safari')}
                className={`px-2.5 min-h-[28px] rounded-[8px] text-[11.5px] font-semibold inline-flex items-center gap-1 transition-colors ${
                  guideDevice === 'safari' ? 'ios-btn-primary' : 'ios-btn-secondary'
                }`}
              >
                <span>Safari</span>
              </button>
            </div>

            {guideDevice === 'desktop' && (
              <ol
                className="text-[11.5px] leading-relaxed list-decimal pl-4 space-y-1"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                <li>Unzip the downloaded folder (overwrite old files if updating).</li>
                <li>Open <code className="font-mono text-[11px]">chrome://extensions</code> (Chrome, Edge, or Brave).</li>
                <li>Turn on <strong>Developer mode</strong> → click <strong>Load unpacked</strong> (or <strong>Reload</strong>).</li>
                <li>Refresh this tab — it shows <strong>Connected v{HELPER_BUNDLE_VERSION}</strong> automatically.</li>
              </ol>
            )}
            {guideDevice === 'android' && (
              <ol
                className="text-[11.5px] leading-relaxed list-decimal pl-4 space-y-1"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                <li>Download <strong>v{HELPER_BUNDLE_VERSION}</strong> above, then install it in <strong>Kiwi Browser</strong> → Menu → <strong>Extensions</strong> (turn on <strong>Developer mode</strong> and tap <strong>+ (from .zip/.crx)</strong>).</li>
                <li>Open this app URL in Kiwi Browser and <strong>sign in with your Google account</strong> if prompted by Cloud Run security.</li>
                <li>Tap <strong>Connect with Extension</strong> inside InstaSorter (and keep your Instagram tab open).</li>
              </ol>
            )}
            {guideDevice === 'firefox' && (
              <ol
                className="text-[11.5px] leading-relaxed list-decimal pl-4 space-y-1"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                <li>Download the <strong>Firefox</strong> bundle above and unzip it to a folder.</li>
                <li>Open <code className="font-mono text-[11px]">about:debugging</code> → click <strong>This Firefox</strong>.</li>
                <li>Click <strong>Load Temporary Add-on…</strong> and select <code className="font-mono text-[11px]">manifest.json</code>.</li>
                <li>Refresh this tab to connect.</li>
              </ol>
            )}
            {guideDevice === 'safari' && (
              <ol
                className="text-[11.5px] leading-relaxed list-decimal pl-4 space-y-1"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                <li>Download the <strong>Safari (Mac)</strong> bundle above and unzip it on a Mac with Xcode.</li>
                <li>Run <code className="font-mono text-[11px]">xcrun safari-web-extension-converter &lt;folder&gt;</code> in Terminal.</li>
                <li>Build &amp; run the generated Xcode app, then enable the extension in Safari Settings.</li>
              </ol>
            )}

            {!compact && (
              <p className="text-[11px] leading-relaxed" style={{ color: 'var(--ios-tertiary-label)' }}>
                Shortcut: Press <strong>Alt+Shift+S</strong> on any Instagram post or right-click any link → <strong>Save link to InstaSorter</strong>.
              </p>
            )}
          </div>
        )}

        {/* Collapsible Paste JSON / Share Link Box */}
        {showPasteBox && (
          <form onSubmit={e => void handleImportJson(e)} className="space-y-2 pt-1">
            <textarea
              rows={3}
              value={jsonInput}
              onChange={e => setJsonInput(e.target.value)}
              placeholder='Paste JSON ({"version":1,"items":[...]}) or compact link (instasorter://helper?d=...)'
              className="ios-input w-full p-2.5 rounded-[8px] text-xs font-mono resize-none"
              disabled={importingJson}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void handlePasteFromClipboard()}
                className="ios-btn-secondary px-3 min-h-[34px] rounded-[8px] text-xs font-semibold"
              >
                Paste
              </button>
              <button
                type="submit"
                disabled={importingJson || !jsonInput.trim()}
                className="ios-btn-primary px-3.5 min-h-[34px] rounded-[8px] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {importingJson && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Import post</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Trust Footer */}
      <div
        className="px-4 py-2.5 flex items-start gap-2 text-[11.5px] leading-relaxed border-t"
        style={{
          color: 'var(--ios-tertiary-label)',
          borderColor: 'var(--ios-separator)',
        }}
      >
        <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color: 'var(--ios-green)' }} />
        <span>
          Never reads your Instagram password or sessionid cookie — everything stays inside your own browser.
        </span>
      </div>
    </div>
  );
};
