import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { FetchReasonCode, MediaJob, Post, StorageSettings } from '../../types';
import { mediaPipeline, MediaQueueSnapshot } from '../../media/mediaPipeline';
import { formatBytes } from '../../utils/instagram';
import { getFriendlyMediaError, getFriendlyMediaStatusLabel } from '../../utils/mediaStatus';
import { collapseVariants, popoverVariants } from '../../utils/motion';
import { IosInsetGroup, IosListRow, IosSwitch } from '../../components/ios/IosInsetGroup';
import { IosSegmentedControl } from '../../components/ios/IosSegmentedControl';
import {
  Play,
  Pause,
  XCircle,
  RefreshCw,
  Trash2,
  WifiOff,
  Clock,
  Layers,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Zap,
  AlertTriangle,
  MoreHorizontal,
  Film,
  Heart,
  Activity,
  ExternalLink,
  Upload,
  Instagram,
  Puzzle,
} from 'lucide-react';

interface FetchHealthPayload {
  circuitBreakerOpen: boolean;
  cacheEntries: number;
  strategyStats: Record<string, { ok: number; fail: number; shell: number; successRate: number | null }>;
  endpointQueues?: { embed: number; oembed: number; other: number };
  preferredFirstStrategy?: string;
}

const REASON_LABELS: Partial<Record<FetchReasonCode, string>> = {
  rate_limited: 'Rate limited',
  timeout: 'Timed out',
  embed_blocked: 'Embed blocked',
  age_restricted: 'Age-restricted',
  deleted_404: 'Unavailable on web',
  cdn_expired: 'Link expired',
  proxy_failed: 'Proxy error',
  oembed_partial: 'Partial info',
  private_or_login: 'Private / login',
  incomplete_carousel: 'Missing slides',
  placeholder_suspected: 'Placeholder',
  network: 'Network',
  not_found: 'Unavailable',
  challenge: 'Challenge',
};

interface MediaManagerViewProps {
  snapshot: MediaQueueSnapshot;
  settings: StorageSettings;
  onUpdateSettings: (next: Partial<StorageSettings>) => void;
  posts?: Post[];
  onAttachManualMedia?: (postId: string, file: File) => Promise<void>;
  igConnected?: boolean;
  helperConnected?: boolean;
  helperSyncActive?: boolean;
  onStartHelperSync?: () => void;
  onOpenInstagramLogin?: () => void;
}

function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `~${Math.ceil(seconds)}s left`;
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  if (mins < 60) return rem > 0 ? `~${mins}m ${rem}s left` : `~${mins}m left`;
  return `~${Math.floor(mins / 60)}h ${mins % 60}m left`;
}

function formatExpiry(ms?: number): string {
  if (!ms) return '—';
  const diffMin = Math.round((ms - Date.now()) / 60000);
  if (diffMin <= 0) return 'Expired';
  if (diffMin < 60) return `in ${diffMin}m`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 48) return `in ${hrs}h`;
  return `in ${Math.round(hrs / 24)}d`;
}

function getSpeedPreset(concurrency: number): 'gentle' | 'balanced' | 'fast' {
  if (concurrency <= 2) return 'gentle';
  if (concurrency <= 4) return 'balanced';
  return 'fast';
}

export const MediaManagerView: React.FC<MediaManagerViewProps> = ({
  snapshot,
  settings,
  onUpdateSettings,
  posts,
  onAttachManualMedia,
  igConnected = false,
  helperConnected = false,
  helperSyncActive = false,
  onStartHelperSync,
  onOpenInstagramLogin,
}) => {
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [fetchHealth, setFetchHealth] = useState<FetchHealthPayload | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [attachTargetPostId, setAttachTargetPostId] = useState<string | null>(null);
  const attachInputRef = useRef<HTMLInputElement | null>(null);

  const loadFetchHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      const res = await fetch('/api/fetch-health');
      if (res.ok) {
        const data = (await res.json()) as FetchHealthPayload;
        setFetchHealth(data);
      }
    } catch {
      // ignore transient telemetry fetch errors
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFetchHealth();
  }, [loadFetchHealth]);

  const jobs: MediaJob[] = mediaPipeline.getJobsList();

  const isNeedsInstagramJob = (j: MediaJob): boolean =>
    j.status === 'not_available' ||
    j.reasonCode === 'private_or_login' ||
    j.reasonCode === 'age_restricted' ||
    j.reasonCode === 'embed_blocked' ||
    j.reasonCode === 'deleted_404';

  const needsInstagramCount = useMemo(
    () => jobs.filter(isNeedsInstagramJob).length,
    [jobs]
  );

  const failedSlidePostCount = useMemo(
    () => (posts || []).filter(p => p.failedSlideIndices && p.failedSlideIndices.length > 0).length,
    [posts]
  );

  const thumbOnlyReelCount = useMemo(
    () =>
      (posts || []).filter(
        p => (p.isReel || p.mediaType === 'video') && !p.hasVideoCache && p.mediaStatus !== 'not_available'
      ).length,
    [posts]
  );

  const reasonEntries = useMemo(() => {
    const counts = snapshot.reasonCounts || {};
    return (Object.entries(counts) as [FetchReasonCode, number][])
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1]);
  }, [snapshot.reasonCounts]);

  const filteredJobs = jobs
    .filter(j => {
      if (statusFilter === 'all') return true;
      if (statusFilter === 'needs_instagram') return isNeedsInstagramJob(j);
      return j.status === statusFilter;
    })
    .slice(0, 100);

  const triggerManualAttach = (postId: string) => {
    setAttachTargetPostId(postId);
    attachInputRef.current?.click();
  };

  const handleManualFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetId = attachTargetPostId;
    setAttachTargetPostId(null);
    if (!file || !targetId || !onAttachManualMedia) return;
    await onAttachManualMedia(targetId, file);
    setActionNotice(`Attached ${file.type.startsWith('video/') ? 'video' : 'cover image'} to post.`);
    setTimeout(() => setActionNotice(null), 4000);
  };

  const runSmartRetry = async (label: string, fn: () => Promise<number>) => {
    setShowActionsMenu(false);
    const count = await fn();
    setActionNotice(
      count > 0
        ? `Re-queued ${count} ${count === 1 ? 'post' : 'posts'} (${label}).`
        : `No posts needed ${label}.`
    );
    setTimeout(() => setActionNotice(null), 4000);
  };

  const runHealthAudit = async () => {
    setShowActionsMenu(false);
    const res = await mediaPipeline.auditLinkHealth();
    setActionNotice(
      `Health check: ${res.healthy} healthy · ${res.expiringSoon} expiring soon · ${res.rateLimited} rate-limited · ${res.transientFailed} retryable · ${res.unavailable} unavailable.`
    );
    setTimeout(() => setActionNotice(null), 7000);
  };

  const handleSpeedChange = (preset: 'gentle' | 'balanced' | 'fast') => {
    if (preset === 'gentle') {
      onUpdateSettings({ concurrencyLimit: 2, batchDelayMs: 250 });
    } else if (preset === 'balanced') {
      onUpdateSettings({ concurrencyLimit: 4, batchDelayMs: 100 });
    } else {
      onUpdateSettings({ concurrencyLimit: 6, batchDelayMs: 0 });
    }
  };

  const speedPreset = getSpeedPreset(settings.concurrencyLimit);
  const etaText = formatEta(snapshot.etaSeconds);
  const speedText = snapshot.itemsPerMinute
    ? `${snapshot.itemsPerMinute}/min`
    : snapshot.avgFetchMs
    ? `${Math.round(snapshot.avgFetchMs)}ms avg`
    : '';

  return (
    <div className="space-y-5">
      {/* Contextual Alerts */}
      {!snapshot.isOnline && (
        <div
          className="ios-grouped px-4 py-3 text-xs flex items-center gap-2.5"
          style={{ borderColor: 'var(--ios-orange)', color: 'var(--ios-orange)' }}
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>You are offline. Downloads will resume automatically when you reconnect.</span>
        </div>
      )}

      {snapshot.circuitBreakerOpen && (
        <div
          className="ios-grouped px-4 py-3 text-xs flex items-center gap-2.5"
          style={{ borderColor: 'var(--ios-orange)', color: 'var(--ios-orange)' }}
        >
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>Instagram paused requests briefly — cooling down automatically before resuming.</span>
        </div>
      )}

      {snapshot.dataSaverActive && (
        <div
          className="ios-grouped px-4 py-3 text-xs flex items-center gap-2.5"
          style={{ borderColor: 'var(--ios-blue)', color: 'var(--ios-blue)' }}
        >
          <Zap className="w-4 h-4 shrink-0" />
          <span>Data Saver detected — fetching gently to conserve bandwidth.</span>
        </div>
      )}

      {snapshot.followerTabActive && (
        <div
          className="ios-grouped px-4 py-3 text-xs flex items-center gap-2.5"
          style={{ borderColor: 'var(--ios-blue)', color: 'var(--ios-secondary-label)' }}
        >
          <Activity className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-blue)' }} />
          <span>Another browser tab is running background downloads to avoid duplicate requests.</span>
        </div>
      )}

      <input
        ref={attachInputRef}
        type="file"
        accept="image/*,video/*"
        className="hidden"
        onChange={e => void handleManualFilePicked(e)}
      />

      {actionNotice && (
        <div
          className="rounded-[12px] px-3.5 py-2.5 text-xs font-medium"
          style={{ backgroundColor: 'var(--ios-blue-tint)', color: 'var(--ios-blue)' }}
        >
          {actionNotice}
        </div>
      )}

      {/* Calm Queue Summary & Grouped Actions */}
      <section className="ios-grouped p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <h3 className="ios-display text-sm font-bold" style={{ color: 'var(--ios-label)' }}>
              Preview Queue
            </h3>
            <p className="text-xs tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
              {snapshot.isPaused
                ? 'Paused'
                : snapshot.backgroundStatus === 'recovering'
                ? 'Recovering stalled jobs…'
                : snapshot.backgroundStatus === 'enriching_avatars'
                ? snapshot.activeAvatarUsername
                  ? `Updating @${snapshot.activeAvatarUsername} avatar…`
                  : 'Updating creator avatars…'
                : snapshot.backgroundStatus === 'upgrading_partial'
                ? 'Upgrading partial previews…'
                : snapshot.backgroundStatus === 'refreshing_expiring'
                ? 'Refreshing expiring links…'
                : snapshot.backgroundStatus === 'background_tab'
                ? `Fetching in background${snapshot.downloading > 0 ? ` (${snapshot.downloading})` : ''}`
                : snapshot.downloading > 0
                ? `Fetching ${snapshot.downloading} now`
                : 'Idle'}
              {formatBytes(snapshot.totalDownloadedBytes) !== '0 B'
                ? ` · ${formatBytes(snapshot.totalDownloadedBytes)} fetched`
                : ''}
              {etaText ? ` · ${etaText}` : ''}
              {speedText ? ` · ${speedText}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {snapshot.isPaused ? (
              <button
                type="button"
                onClick={() => mediaPipeline.resume()}
                className="ios-btn-primary px-3.5 min-h-[36px] rounded-full text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Resume</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => mediaPipeline.pause()}
                className="ios-btn-secondary px-3.5 min-h-[36px] rounded-full text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Pause className="w-3.5 h-3.5" />
                <span>Pause</span>
              </button>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowActionsMenu(prev => !prev)}
                className="ios-btn-secondary w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                aria-label="Queue retry and maintenance actions"
                title="Queue actions"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              <AnimatePresence>
                {showActionsMenu && (
                  <>
                    <div className="fixed inset-0 z-20" onClick={() => setShowActionsMenu(false)} />
                    <motion.div
                      variants={popoverVariants}
                      initial="hidden"
                      animate="visible"
                      exit="exit"
                      className="ios-glass origin-top-right absolute right-0 top-11 w-56 rounded-[16px] py-1.5 z-30 will-change-transform"
                      style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
                    >
                    <div
                      className="px-3 py-1 text-[11px] font-semibold"
                      style={{ color: 'var(--ios-tertiary-label)' }}
                    >
                      Smart Retry
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowActionsMenu(false);
                        void mediaPipeline.retryFailed(false);
                      }}
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry needs attention</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void runSmartRetry('unavailable posts', () => mediaPipeline.retryUnavailable())}
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center justify-between gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <span className="flex items-center gap-2">
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Re-check unavailable</span>
                      </span>
                      {snapshot.notAvailable > 0 && (
                        <span className="font-mono tabular-nums opacity-65">{snapshot.notAvailable}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void runSmartRetry('timed-out posts', () => mediaPipeline.retryByReason('timeout'))}
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center justify-between gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <span className="flex items-center gap-2">
                        <Clock className="w-3.5 h-3.5" />
                        <span>Retry timed-out</span>
                      </span>
                      {snapshot.timeoutCount > 0 && (
                        <span className="font-mono tabular-nums opacity-65">{snapshot.timeoutCount}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void runSmartRetry('incomplete carousels', () => mediaPipeline.retryIncompleteCarousels())}
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center justify-between gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <span className="flex items-center gap-2">
                        <Layers className="w-3.5 h-3.5" />
                        <span>Repair carousels</span>
                      </span>
                      {snapshot.incompleteCarouselCount > 0 && (
                        <span className="font-mono tabular-nums opacity-65">{snapshot.incompleteCarouselCount}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void runSmartRetry('failed slides', () => mediaPipeline.retryFailedSlides())}
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center justify-between gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <span className="flex items-center gap-2">
                        <Layers className="w-3.5 h-3.5" />
                        <span>Retry missing slides</span>
                      </span>
                      {failedSlidePostCount > 0 && (
                        <span className="font-mono tabular-nums opacity-65">{failedSlidePostCount}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void runSmartRetry('partial posts', () => mediaPipeline.upgradePartialPosts())}
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center justify-between gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <span className="flex items-center gap-2">
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Upgrade partial posts</span>
                      </span>
                      {snapshot.partialCount > 0 && (
                        <span className="font-mono tabular-nums opacity-65">{snapshot.partialCount}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void runSmartRetry('expired links', () => mediaPipeline.refreshExpiredLinks())}
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Refresh expired links</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void runSmartRetry('suspected placeholders', () =>
                          mediaPipeline.retryByReason('placeholder_suspected')
                        )
                      }
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center justify-between gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <span className="flex items-center gap-2">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Retry placeholders</span>
                      </span>
                      {snapshot.suspectedPlaceholderCount > 0 && (
                        <span className="font-mono tabular-nums opacity-65">{snapshot.suspectedPlaceholderCount}</span>
                      )}
                    </button>

                    <div className="my-1 border-t" style={{ borderColor: 'var(--ios-separator)' }} />
                    <div
                      className="px-3 py-1 text-[11px] font-semibold"
                      style={{ color: 'var(--ios-tertiary-label)' }}
                    >
                      Reels &amp; Health
                    </div>
                    <button
                      type="button"
                      onClick={() => void runSmartRetry('all Reels cached', () => mediaPipeline.cacheAllReelVideos())}
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <Film className="w-3.5 h-3.5" />
                      <span>Cache all Reels</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void runSmartRetry('favorite Reels cached', () =>
                          mediaPipeline.cacheAllReelVideos({ favoritesOnly: true })
                        )
                      }
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <Heart className="w-3.5 h-3.5" />
                      <span>Cache favorite Reels</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void runSmartRetry('expiring links', () => mediaPipeline.refreshExpiringLinks(4))
                      }
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>Refresh expiring links</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void runHealthAudit()}
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <Activity className="w-3.5 h-3.5" />
                      <span>Audit link health</span>
                    </button>

                    <div className="my-1 border-t" style={{ borderColor: 'var(--ios-separator)' }} />

                    <button
                      type="button"
                      onClick={() => {
                        setShowActionsMenu(false);
                        void mediaPipeline.clearCompletedAndFailed();
                      }}
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear finished</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowActionsMenu(false);
                        void mediaPipeline.cancelPending();
                      }}
                      className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-red)' }}
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Skip queued</span>
                    </button>
                  </motion.div>
                </>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* Single-Row Clean Numeric Readout (no nested card boxes) */}
        <div
          className="grid grid-cols-4 gap-3 pt-4 border-t"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          <div className="animate-stagger-item" style={{ ['--stagger-i' as string]: 0 }}>
            <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>Queued</div>
            <div className="text-lg font-bold font-mono tabular-nums" style={{ color: 'var(--ios-orange)' }}>
              {snapshot.pending.toLocaleString()}
            </div>
          </div>
          <div className="animate-stagger-item" style={{ ['--stagger-i' as string]: 1 }}>
            <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>Fetching</div>
            <div className="text-lg font-bold font-mono tabular-nums" style={{ color: 'var(--ios-blue)' }}>
              {snapshot.downloading.toLocaleString()}
            </div>
          </div>
          <div className="animate-stagger-item" style={{ ['--stagger-i' as string]: 2 }}>
            <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>Saved</div>
            <div className="text-lg font-bold font-mono tabular-nums" style={{ color: 'var(--ios-green)' }}>
              {snapshot.cached.toLocaleString()}
            </div>
          </div>
          <div className="animate-stagger-item" style={{ ['--stagger-i' as string]: 3 }}>
            <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>Unavailable</div>
            <div className="text-lg font-bold font-mono tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
              {snapshot.notAvailable.toLocaleString()}
            </div>
          </div>
        </div>

        {/* Quick Reel Cache & Link Health Strip */}
        <div
          className="flex flex-wrap items-center gap-2 pt-3 border-t"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          <button
            type="button"
            onClick={() => void runSmartRetry('all Reels cached', () => mediaPipeline.cacheAllReelVideos())}
            className="ios-btn-secondary px-3 min-h-[34px] rounded-[9px] text-xs font-medium flex items-center gap-1.5"
          >
            <Film className="w-3.5 h-3.5" />
            <span>Cache all Reels</span>
          </button>
          <button
            type="button"
            onClick={() =>
              void runSmartRetry('favorite Reels cached', () =>
                mediaPipeline.cacheAllReelVideos({ favoritesOnly: true })
              )
            }
            className="ios-btn-secondary px-3 min-h-[34px] rounded-[9px] text-xs font-medium flex items-center gap-1.5"
          >
            <Heart className="w-3.5 h-3.5" />
            <span>Cache favorites</span>
          </button>
          <button
            type="button"
            onClick={() =>
              void runSmartRetry('expiring links', () => mediaPipeline.refreshExpiringLinks(4))
            }
            className="ios-btn-secondary px-3 min-h-[34px] rounded-[9px] text-xs font-medium flex items-center gap-1.5"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Refresh expiring</span>
          </button>
          <button
            type="button"
            onClick={() => void runHealthAudit()}
            className="ios-btn-tinted px-3 min-h-[34px] rounded-[9px] text-xs font-semibold flex items-center gap-1.5 ml-auto"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Audit health</span>
          </button>
        </div>

        {/* Per-reason breakdown & one-click targeted retries */}
        {reasonEntries.length > 0 && (
          <div
            className="pt-3 border-t space-y-2"
            style={{ borderColor: 'var(--ios-separator)' }}
          >
            <div className="text-[11px] font-semibold" style={{ color: 'var(--ios-tertiary-label)' }}>
              Breakdown by reason (click to retry)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {reasonEntries.map(([reason, count]) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() =>
                    void runSmartRetry(
                      REASON_LABELS[reason] || reason,
                      () =>
                        reason === 'oembed_partial'
                          ? mediaPipeline.upgradePartialPosts()
                          : mediaPipeline.retryByReason(reason)
                    )
                  }
                  className="px-2.5 min-h-[28px] rounded-[8px] text-[11px] font-medium flex items-center gap-1.5 transition-colors hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--ios-fill)',
                    color: 'var(--ios-label)',
                  }}
                >
                  <span>{REASON_LABELS[reason] || reason}</span>
                  <span className="font-mono tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                    {count}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Live Fetcher Strategy Health */}
        {fetchHealth && (
          <div
            className="pt-3 border-t space-y-2"
            style={{ borderColor: 'var(--ios-separator)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-semibold" style={{ color: 'var(--ios-tertiary-label)' }}>
                Live fetcher endpoints
              </div>
              <button
                type="button"
                onClick={() => void loadFetchHealth()}
                className="text-[11px] font-medium flex items-center gap-1 hover:opacity-80"
                style={{ color: 'var(--ios-blue)' }}
              >
                <RefreshCw className={`w-3 h-3 ${healthLoading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
              {Object.entries(fetchHealth.strategyStats || {}).map(([name, stat]) => (
                <div
                  key={name}
                  className="rounded-[8px] px-2.5 py-1.5 flex items-center justify-between gap-1"
                  style={{ backgroundColor: 'var(--ios-fill)' }}
                >
                  <span className="truncate font-mono" style={{ color: 'var(--ios-secondary-label)' }}>
                    {name}
                  </span>
                  <span
                    className="font-mono tabular-nums font-semibold"
                    style={{
                      color:
                        stat.successRate === null
                          ? 'var(--ios-tertiary-label)'
                          : stat.successRate >= 70
                          ? 'var(--ios-green)'
                          : stat.successRate >= 40
                          ? 'var(--ios-orange)'
                          : 'var(--ios-red)',
                    }}
                  >
                    {stat.successRate === null ? '—' : `${stat.successRate}%`}
                  </span>
                </div>
              ))}
            </div>
            {fetchHealth.endpointQueues && (
              <div className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                Active lanes: embed {fetchHealth.endpointQueues.embed} · oembed {fetchHealth.endpointQueues.oembed} · other {fetchHealth.endpointQueues.other} · cached {fetchHealth.cacheEntries}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Single Copy of Download Rules (no duplicate switches across views) */}
      <IosInsetGroup title="Download Rules">
        <IosListRow
          label="Fetch speed"
          subtitle="Gentle avoids rate limits on large imports"
          trailing={
            <IosSegmentedControl<'gentle' | 'balanced' | 'fast'>
              value={speedPreset}
              onChange={handleSpeedChange}
              ariaLabel="Fetch speed"
              options={[
                { id: 'gentle', label: 'Gentle' },
                { id: 'balanced', label: 'Balanced' },
                { id: 'fast', label: 'Fast' },
              ]}
            />
          }
        />
        <IosListRow
          label="Post previews"
          subtitle="Save thumbnails for offline scrolling"
          trailing={
            <IosSwitch
              checked={settings.downloadThumbnails}
              onChange={next => onUpdateSettings({ downloadThumbnails: next })}
              ariaLabel="Post previews"
            />
          }
        />
        <IosListRow
          label="Videos & reels"
          subtitle="Save full MP4 videos automatically when Instagram exposes them"
          trailing={
            <IosSwitch
              checked={Boolean(settings.downloadVideos && !settings.lazyVideoCaching)}
              onChange={next =>
                onUpdateSettings({
                  downloadVideos: next,
                  lazyVideoCaching: !next,
                })
              }
              ariaLabel="Videos & reels"
            />
          }
        />
        {thumbOnlyReelCount > 0 && (
          <IosListRow
            label="Upgrade cached reels to MP4"
            subtitle={`${thumbOnlyReelCount} reel${thumbOnlyReelCount === 1 ? '' : 's'} currently have a poster only`}
            trailing={
              <button
                type="button"
                onClick={() =>
                  void runSmartRetry('reel videos', () => mediaPipeline.cacheAllReelVideos())
                }
                className="ios-btn-secondary px-3 min-h-[32px] rounded-[9px] text-xs font-semibold whitespace-nowrap"
              >
                Download MP4s
              </button>
            }
          />
        )}
        <IosListRow
          label="Older saved posts"
          subtitle="Fetch previews for older imported links"
          trailing={
            <IosSwitch
              checked={settings.downloadOlderMedia}
              onChange={next => onUpdateSettings({ downloadOlderMedia: next })}
              ariaLabel="Older saved posts"
            />
          }
        />
        <IosListRow
          label="Background fetch & enrichment"
          subtitle="Fetch creator avatars, upgrade partial previews, and refresh expiring links when idle"
          trailing={
            <IosSwitch
              checked={settings.backgroundFetchEnabled ?? true}
              onChange={next => onUpdateSettings({ backgroundFetchEnabled: next })}
              ariaLabel="Background fetch & enrichment"
            />
          }
        />
        <IosListRow
          label="Keep screen awake while downloading"
          subtitle="Prevent sleep during large active queues on mobile"
          trailing={
            <IosSwitch
              checked={Boolean(settings.keepAwakeWhileFetching)}
              onChange={next => onUpdateSettings({ keepAwakeWhileFetching: next })}
              ariaLabel="Keep screen awake while downloading"
            />
          }
        />
      </IosInsetGroup>

      {/* Itemized Queue List with Expandable Diagnostics */}
      <section className="ios-grouped p-4 space-y-3.5">
        <div className="overflow-x-auto no-scrollbar">
          <IosSegmentedControl
            value={statusFilter}
            onChange={setStatusFilter}
            compact
            ariaLabel="Preview queue status filter"
            options={[
              { id: 'all', label: 'All' },
              { id: 'downloading', label: 'Fetching' },
              { id: 'pending', label: 'Queued' },
              { id: 'cached', label: 'Saved' },
              { id: 'failed', label: 'Retry' },
              { id: 'needs_instagram', label: needsInstagramCount > 0 ? `Needs IG (${needsInstagramCount})` : 'Needs IG' },
              { id: 'not_available', label: 'Unavailable' },
            ]}
          />
        </div>

        {(statusFilter === 'not_available' || statusFilter === 'needs_instagram') && filteredJobs.length > 0 && (
          <div
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-[12px] p-3 text-xs"
            style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
          >
            <span style={{ color: 'var(--ios-secondary-label)' }}>
              {statusFilter === 'needs_instagram'
                ? helperConnected
                  ? 'Browser Helper is connected. Sync these posts straight from your own logged-in browser — no password needed.'
                  : igConnected
                  ? 'Signed in to Instagram. Re-check to retry age-restricted and login-only posts, or attach a local cover image/video directly.'
                  : 'Use the Browser Helper extension to unlock age-restricted and login-only posts from your own browser — zero checkpoints.'
                : 'Some public posts may have been temporarily blocked or embed-restricted. Re-check bypasses cached results.'}
            </span>
            <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
              {statusFilter === 'needs_instagram' && helperConnected && onStartHelperSync ? (
                <button
                  type="button"
                  disabled={helperSyncActive}
                  onClick={onStartHelperSync}
                  className="ios-pill-primary px-3 min-h-[34px] rounded-[8px] text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Puzzle className="w-3.5 h-3.5" />
                  <span>{helperSyncActive ? 'Syncing…' : 'Sync with Helper'}</span>
                </button>
              ) : (
                statusFilter === 'needs_instagram' && !igConnected && onOpenInstagramLogin && (
                  <button
                    type="button"
                    onClick={onOpenInstagramLogin}
                    className="ios-pill-primary px-3 min-h-[34px] rounded-[8px] text-xs font-semibold whitespace-nowrap flex items-center gap-1.5"
                  >
                    <Instagram className="w-3.5 h-3.5" />
                    <span>Unlock posts</span>
                  </button>
                )
              )}
              <button
                type="button"
                onClick={() => void runSmartRetry('unavailable posts', () => mediaPipeline.retryUnavailable())}
                className="ios-btn-secondary px-3 min-h-[34px] rounded-[8px] text-xs font-semibold whitespace-nowrap flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Re-check all</span>
              </button>
            </div>
          </div>
        )}

        {filteredJobs.length === 0 ? (
          <div className="text-center py-8 text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
            No items match this status filter.
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--ios-separator)' }}>
            <AnimatePresence initial={false}>
            {filteredJobs.map(job => {
              const isExpanded = expandedJobId === job.postId;
              const diag = job.diagnostic;
              const statusColor =
                job.status === 'cached'
                  ? 'var(--ios-green)'
                  : job.status === 'downloading'
                  ? 'var(--ios-blue)'
                  : job.status === 'failed'
                  ? 'var(--ios-red)'
                  : job.status === 'pending'
                  ? 'var(--ios-orange)'
                  : 'var(--ios-secondary-label)';

              return (
                <motion.div
                  key={job.postId}
                  layout="position"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, height: 0, overflow: 'hidden' }}
                  transition={{ duration: 0.2 }}
                  className="py-2.5 first:pt-1 last:pb-1 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedJobId(prev => (prev === job.postId ? null : job.postId))}
                    className="w-full text-left flex items-center justify-between gap-2 min-h-[36px] transition-opacity hover:opacity-85"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-semibold truncate" style={{ color: 'var(--ios-label)' }}>
                          {job.shortcode || job.postId.slice(0, 12)}
                        </span>
                        {job.reasonCode && (
                          <span className="text-[11px] font-mono shrink-0" style={{ color: 'var(--ios-tertiary-label)' }}>
                            · {job.reasonCode}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
                        {job.lastError ? getFriendlyMediaError(job.lastError) : job.postUrl}
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0 text-[11px]">
                      {job.byteSize ? (
                        <span className="font-mono tabular-nums hidden sm:inline" style={{ color: 'var(--ios-secondary-label)' }}>
                          {formatBytes(job.byteSize)}
                        </span>
                      ) : null}
                      <span className="font-semibold" style={{ color: statusColor }}>
                        {getFriendlyMediaStatusLabel(job.status)}
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" style={{ color: 'var(--ios-tertiary-label)' }} />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" style={{ color: 'var(--ios-tertiary-label)' }} />
                      )}
                    </div>
                  </button>

                  <AnimatePresence initial={false}>
                  {isExpanded && (
                    <motion.div
                      variants={collapseVariants}
                      initial="hidden"
                      animate="visible"
                      exit="exit"
                      className="overflow-hidden"
                    >
                    <div
                      className="mt-2 rounded-[10px] p-3 text-[11px] font-mono grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5"
                      style={{
                        backgroundColor: 'var(--ios-fill)',
                        color: 'var(--ios-secondary-label)',
                      }}
                    >
                      <div>
                        <span style={{ color: 'var(--ios-tertiary-label)' }}>Strategy: </span>
                        {diag?.strategy || '—'}
                      </div>
                      <div>
                        <span style={{ color: 'var(--ios-tertiary-label)' }}>Agent: </span>
                        {diag?.uaLabel || '—'}
                      </div>
                      <div>
                        <span style={{ color: 'var(--ios-tertiary-label)' }}>HTTP: </span>
                        {diag?.httpStatus ?? '—'}
                      </div>
                      <div>
                        <span style={{ color: 'var(--ios-tertiary-label)' }}>Elapsed: </span>
                        {diag?.elapsedMs ? `${diag.elapsedMs}ms` : '—'}
                      </div>
                      <div>
                        <span style={{ color: 'var(--ios-tertiary-label)' }}>Slides: </span>
                        {diag?.slidesFound !== undefined
                          ? `${diag.slidesCached ?? 0}/${diag.slidesFound}`
                          : '—'}
                      </div>
                      <div>
                        <span style={{ color: 'var(--ios-tertiary-label)' }}>Link expiry: </span>
                        {formatExpiry(diag?.oeExpiryMs)}
                      </div>
                      <div className="col-span-2 sm:col-span-3 break-all">
                        <span style={{ color: 'var(--ios-tertiary-label)' }}>Reason: </span>
                        {diag?.errorReason || job.lastError || 'OK'}
                      </div>
                      <div className="col-span-2 sm:col-span-3 pt-1.5 flex flex-wrap items-center gap-2 font-sans">
                        {job.postUrl && (
                          <a
                            href={job.postUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="ios-btn-secondary px-2.5 min-h-[30px] rounded-[8px] text-[11px] font-semibold inline-flex items-center gap-1.5"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Open on Instagram</span>
                          </a>
                        )}
                        {onAttachManualMedia && (
                          <button
                            type="button"
                            onClick={() => triggerManualAttach(job.postId)}
                            className="ios-btn-tinted px-2.5 min-h-[30px] rounded-[8px] text-[11px] font-semibold inline-flex items-center gap-1.5"
                          >
                            <Upload className="w-3 h-3" />
                            <span>Attach Cover / Video</span>
                          </button>
                        )}
                        {(job.isPartialMetadata || job.reasonCode === 'oembed_partial') && (
                          <button
                            type="button"
                            onClick={() => mediaPipeline.requestMetadataUpgrade(job.postId)}
                            className="ios-btn-secondary px-2.5 min-h-[30px] rounded-[8px] text-[11px] font-semibold inline-flex items-center gap-1.5"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Upgrade full info</span>
                          </button>
                        )}
                      </div>
                    </div>
                    </motion.div>
                  )}
                  </AnimatePresence>
                </motion.div>
              );
            })}
            </AnimatePresence>
          </div>
        )}
      </section>
    </div>
  );
};
