import React, { useState, useMemo, useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { MediaJob, Post, StorageSettings } from '../../types';
import { mediaPipeline, MediaQueueSnapshot } from '../../media/mediaPipeline';
import { formatBytes } from '../../utils/instagram';
import { getFriendlyMediaError, getFriendlyMediaStatusLabel } from '../../utils/mediaStatus';
import { collapseVariants, popoverVariants } from '../../utils/motion';
import { IosInsetGroup, IosListRow, IosSwitch } from '../../components/ios/IosInsetGroup';
import { IosSegmentedControl } from '../../components/ios/IosSegmentedControl';
import { UnavailableReviewQueue } from '../../components/ui/UnavailableReviewQueue';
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
  MoreHorizontal,
  Film,
  Heart,
  Activity,
  ExternalLink,
  Upload,
  Instagram,
  Puzzle,
  HardDrive,
} from 'lucide-react';

interface MediaManagerViewProps {
  snapshot: MediaQueueSnapshot;
  settings: StorageSettings;
  onUpdateSettings: (next: Partial<StorageSettings>) => void;
  posts?: Post[];
  onAttachManualMedia?: (postId: string, file: File) => Promise<void>;
  onMarkDeleted?: (postId: string) => Promise<void> | void;
  onDeletePosts?: (postIds: string[]) => Promise<void> | void;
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
  onMarkDeleted,
  onDeletePosts,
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
  const [attachTargetPostId, setAttachTargetPostId] = useState<string | null>(null);
  const [visibleJobLimit, setVisibleJobLimit] = useState(80);
  const [quotaEstimate, setQuotaEstimate] = useState<{ usage: number; quota: number } | null>(null);
  const attachInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      navigator.storage
        .estimate()
        .then(est => {
          if (!active) return;
          if (typeof est.usage === 'number' && typeof est.quota === 'number' && est.quota > 0) {
            setQuotaEstimate({ usage: est.usage, quota: est.quota });
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [snapshot.cached, snapshot.totalDownloadedBytes]);

  useEffect(() => {
    setVisibleJobLimit(80);
  }, [statusFilter]);

  const jobs: MediaJob[] = useMemo(
    () => mediaPipeline.getJobsList(),
    [
      snapshot.pending,
      snapshot.downloading,
      snapshot.cached,
      snapshot.failed,
      snapshot.notAvailable,
      snapshot.totalDownloadedBytes,
    ]
  );

  const isNeedsInstagramJob = (j: MediaJob): boolean =>
    j.status === 'not_available' ||
    j.reasonCode === 'private_or_login' ||
    j.reasonCode === 'age_restricted' ||
    j.reasonCode === 'embed_blocked' ||
    j.reasonCode === 'deleted_404';

  const needsInstagramJobs = useMemo(
    () => jobs.filter(isNeedsInstagramJob),
    [jobs]
  );

  const needsInstagramCount = needsInstagramJobs.length;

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

  const reelDiagnostics = useMemo(() => {
    let coverOnly = 0;
    let needsLogin = 0;
    let rateLimited = 0;
    let retryable = 0;
    let deleted = 0;
    for (const j of jobs) {
      if (
        j.reasonCode === 'private_or_login' ||
        j.reasonCode === 'age_restricted' ||
        j.reasonCode === 'embed_blocked' ||
        j.reasonCode === 'challenge'
      ) {
        needsLogin += 1;
      } else if (j.reasonCode === 'rate_limited') {
        rateLimited += 1;
      } else if (j.reasonCode === 'deleted_404' || j.reasonCode === 'not_found') {
        deleted += 1;
      } else if (
        j.status === 'failed' ||
        j.reasonCode === 'cdn_expired' ||
        j.reasonCode === 'timeout' ||
        j.reasonCode === 'network' ||
        j.reasonCode === 'proxy_failed' ||
        j.reasonCode === 'oembed_partial'
      ) {
        retryable += 1;
      }
    }
    coverOnly = thumbOnlyReelCount;
    const totalIssues = coverOnly + needsLogin + rateLimited + retryable + deleted;
    return { coverOnly, needsLogin, rateLimited, retryable, deleted, totalIssues };
  }, [jobs, thumbOnlyReelCount]);

  const matchingJobs = useMemo(
    () =>
      jobs.filter(j => {
        if (statusFilter === 'all') return true;
        if (statusFilter === 'needs_instagram') return isNeedsInstagramJob(j);
        return j.status === statusFilter;
      }),
    [jobs, statusFilter]
  );

  const filteredJobs = useMemo(
    () => matchingJobs.slice(0, visibleJobLimit),
    [matchingJobs, visibleJobLimit]
  );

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
  const speedText = snapshot.itemsPerMinute ? `${snapshot.itemsPerMinute}/min` : '';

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
      <section className="ios-grouped p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <h3 className="ios-display text-sm font-bold" style={{ color: 'var(--ios-label)' }}>
              Downloads
            </h3>
            <p className="text-xs tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
              {snapshot.isPaused
                ? 'Paused'
                : snapshot.backgroundStatus === 'recovering'
                ? 'Checking stalled downloads…'
                : snapshot.backgroundStatus === 'enriching_avatars'
                ? snapshot.activeAvatarUsername
                  ? `Updating @${snapshot.activeAvatarUsername} photo…`
                  : 'Updating creator photos…'
                : snapshot.backgroundStatus === 'upgrading_partial'
                ? 'Getting better quality previews…'
                : snapshot.backgroundStatus === 'refreshing_expiring'
                ? 'Refreshing older links…'
                : snapshot.backgroundStatus === 'background_tab'
                ? `Downloading in background${snapshot.downloading > 0 ? ` (${snapshot.downloading})` : ''}`
                : snapshot.downloading > 0
                ? `Downloading ${snapshot.downloading} now`
                : 'Up to date'}
              {formatBytes(snapshot.totalDownloadedBytes) !== '0 B'
                ? ` · ${formatBytes(snapshot.totalDownloadedBytes)} saved`
                : ''}
              {etaText ? ` · ${etaText}` : ''}
              {speedText ? ` · ${speedText}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
            {snapshot.isPaused ? (
              <button
                type="button"
                onClick={() => mediaPipeline.resume()}
                className="ios-btn-primary px-4 min-h-[42px] sm:min-h-[36px] rounded-full text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Resume</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => mediaPipeline.pause()}
                className="ios-btn-secondary px-4 min-h-[42px] sm:min-h-[36px] rounded-full text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Pause className="w-3.5 h-3.5" />
                <span>Pause</span>
              </button>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowActionsMenu(prev => !prev)}
                className="ios-btn-secondary w-11 h-11 sm:w-9 sm:h-9 rounded-full flex items-center justify-center shrink-0"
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
                      Retry Options
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowActionsMenu(false);
                        void mediaPipeline.retryFailed(false);
                      }}
                      className="w-full px-3 min-h-[44px] sm:min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry failed</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void runSmartRetry('unavailable posts', () => mediaPipeline.retryUnavailable())}
                      className="w-full px-3 min-h-[44px] sm:min-h-[36px] text-left text-xs font-medium flex items-center justify-between gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <span className="flex items-center gap-2">
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Check unavailable again</span>
                      </span>
                      {snapshot.notAvailable > 0 && (
                        <span className="font-mono tabular-nums opacity-65">{snapshot.notAvailable}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void runSmartRetry('missing slides', () => mediaPipeline.retryFailedSlides())}
                      className="w-full px-3 min-h-[44px] sm:min-h-[36px] text-left text-xs font-medium flex items-center justify-between gap-2 hover:bg-[var(--ios-fill)]"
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
                      onClick={() => void runSmartRetry('older links', () => mediaPipeline.refreshExpiredLinks())}
                      className="w-full px-3 min-h-[44px] sm:min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Refresh links</span>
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
                      className="w-full px-3 min-h-[44px] sm:min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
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
                      className="w-full px-3 min-h-[44px] sm:min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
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
                      className="w-full px-3 min-h-[44px] sm:min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>Refresh expiring links</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void runHealthAudit()}
                      className="w-full px-3 min-h-[44px] sm:min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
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
                      className="w-full px-3 min-h-[44px] sm:min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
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
                      className="w-full px-3 min-h-[44px] sm:min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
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
          className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3 pt-4 border-t"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          <div className="animate-stagger-item" style={{ ['--stagger-i' as string]: 0 }}>
            <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>Queued</div>
            <div className="text-lg font-bold font-mono tabular-nums" style={{ color: 'var(--ios-orange)' }}>
              {snapshot.pending.toLocaleString()}
            </div>
          </div>
          <div className="animate-stagger-item" style={{ ['--stagger-i' as string]: 1 }}>
            <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>Downloading</div>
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

        {/* Simple Quick Actions */}
        <div
          className="flex flex-wrap items-center gap-2 pt-3 border-t"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          <button
            type="button"
            onClick={() => void runSmartRetry('all Reels', () => mediaPipeline.cacheAllReelVideos())}
            className="ios-btn-secondary px-3.5 min-h-[40px] sm:min-h-[34px] rounded-[9px] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          >
            <Film className="w-3.5 h-3.5" />
            <span>Download all Reels</span>
          </button>
          <button
            type="button"
            onClick={() =>
              void runSmartRetry('favorite & pinned Reels', () =>
                mediaPipeline.cacheAllReelVideos({ pinnedOrFavoritesOnly: true })
              )
            }
            className="ios-btn-secondary px-3.5 min-h-[40px] sm:min-h-[34px] rounded-[9px] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          >
            <Heart className="w-3.5 h-3.5" />
            <span>Favorites &amp; pinned</span>
          </button>
          <button
            type="button"
            onClick={() =>
              void runSmartRetry('links refreshed', () => mediaPipeline.refreshExpiringLinks(4))
            }
            className="ios-btn-secondary px-3.5 min-h-[40px] sm:min-h-[34px] rounded-[9px] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Refresh links</span>
          </button>
          <button
            type="button"
            onClick={() => void runHealthAudit()}
            className="ios-btn-tinted px-3.5 min-h-[40px] sm:min-h-[34px] rounded-[9px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap sm:ml-auto"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Check links</span>
          </button>
        </div>

        {/* Browser Storage Quota Watchdog */}
        {quotaEstimate && (() => {
          const pct = Math.min(100, Math.round((quotaEstimate.usage / quotaEstimate.quota) * 100));
          const isHigh = pct >= 80;
          return (
            <div
              className="pt-3 border-t space-y-1.5"
              style={{ borderColor: 'var(--ios-separator)' }}
            >
              <div className="flex items-center justify-between gap-2 text-[11.5px] tabular-nums">
                <span className="flex items-center gap-1.5 font-medium" style={{ color: isHigh ? 'var(--ios-orange)' : 'var(--ios-secondary-label)' }}>
                  <HardDrive className="w-3.5 h-3.5 shrink-0" />
                  <span>{isHigh ? 'Browser storage running low' : 'Browser storage quota'}</span>
                </span>
                <span className="font-mono" style={{ color: isHigh ? 'var(--ios-orange)' : 'var(--ios-tertiary-label)' }}>
                  {formatBytes(quotaEstimate.usage)} / {formatBytes(quotaEstimate.quota)} ({pct}%)
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ios-fill)' }}>
                <div
                  className="h-full rounded-full transition-[width] duration-300"
                  style={{
                    width: `${Math.max(pct, 1)}%`,
                    backgroundColor: isHigh ? 'var(--ios-orange)' : 'var(--ios-blue)',
                  }}
                />
              </div>
            </div>
          );
        })()}
      </section>

      {/* Reels Failure Breakdown & 1-Click Fixes */}
      {reelDiagnostics.totalIssues > 0 && (
        <IosInsetGroup
          title="Why Reels aren’t all saved yet"
          description="Exact breakdown of cover-only, restricted, or stalled items with quick fixes."
        >
          {reelDiagnostics.coverOnly > 0 && (
            <IosListRow
              label="Cover-only (Save Data mode)"
              subtitle={`${reelDiagnostics.coverOnly.toLocaleString()} ${reelDiagnostics.coverOnly === 1 ? 'Reel has' : 'Reels have'} a thumbnail saved; full MP4 wasn’t queued yet`}
              stackOnMobile
              trailing={
                <div className="flex items-center gap-2 shrink-0">
                  {settings.lazyVideoCaching !== false && (
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateSettings({ lazyVideoCaching: false, downloadVideos: true });
                        void runSmartRetry('all Reels MP4', () => mediaPipeline.cacheAllReelVideos());
                      }}
                      className="ios-btn-primary px-3 min-h-[34px] rounded-[9px] text-xs font-semibold whitespace-nowrap"
                    >
                      Save MP4s now
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      void runSmartRetry('favorite & pinned Reels', () =>
                        mediaPipeline.cacheAllReelVideos({ pinnedOrFavoritesOnly: true })
                      )
                    }
                    className="ios-btn-secondary px-3 min-h-[34px] rounded-[9px] text-xs font-semibold whitespace-nowrap"
                  >
                    Favorites only
                  </button>
                </div>
              }
            />
          )}
          {reelDiagnostics.needsLogin > 0 && (
            <IosListRow
              label="Needs Instagram / Login"
              subtitle={`${reelDiagnostics.needsLogin.toLocaleString()} private, age-gated, or embed-blocked posts`}
              stackOnMobile
              trailing={
                helperConnected && onStartHelperSync ? (
                  <button
                    type="button"
                    disabled={helperSyncActive}
                    onClick={onStartHelperSync}
                    className="ios-btn-tinted px-3 min-h-[34px] rounded-[9px] text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                  >
                    {helperSyncActive ? 'Syncing…' : 'Sync with Helper'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setStatusFilter('needs_instagram')}
                    className="ios-btn-secondary px-3 min-h-[34px] rounded-[9px] text-xs font-semibold whitespace-nowrap"
                  >
                    Review
                  </button>
                )
              }
            />
          )}
          {reelDiagnostics.rateLimited > 0 && (
            <IosListRow
              label="Rate-limited by Instagram"
              subtitle={`${reelDiagnostics.rateLimited.toLocaleString()} paused briefly to protect access — switch to Gentle speed`}
              stackOnMobile
              trailing={
                <button
                  type="button"
                  onClick={() => {
                    handleSpeedChange('gentle');
                    void mediaPipeline.retryFailed(false);
                    setActionNotice('Switched to Gentle speed and queued rate-limited posts for retry.');
                    setTimeout(() => setActionNotice(null), 4000);
                  }}
                  className="ios-btn-secondary px-3 min-h-[34px] rounded-[9px] text-xs font-semibold whitespace-nowrap"
                >
                  Gentle &amp; retry
                </button>
              }
            />
          )}
          {reelDiagnostics.retryable > 0 && (
            <IosListRow
              label="Expired links or transient errors"
              subtitle={`${reelDiagnostics.retryable.toLocaleString()} can be refreshed or retried automatically`}
              stackOnMobile
              trailing={
                <button
                  type="button"
                  onClick={() => {
                    void mediaPipeline.retryFailed(false);
                    setActionNotice('Queued expired and retryable posts for download.');
                    setTimeout(() => setActionNotice(null), 4000);
                  }}
                  className="ios-btn-secondary px-3 min-h-[34px] rounded-[9px] text-xs font-semibold whitespace-nowrap"
                >
                  Retry now
                </button>
              }
            />
          )}
          {reelDiagnostics.deleted > 0 && (
            <IosListRow
              label="Deleted or unavailable"
              subtitle={`${reelDiagnostics.deleted.toLocaleString()} removed on Instagram — safe to review or clean up`}
              trailing={
                <button
                  type="button"
                  onClick={() => setStatusFilter('not_available')}
                  className="ios-btn-secondary px-3 min-h-[34px] rounded-[9px] text-xs font-semibold whitespace-nowrap"
                >
                  Review
                </button>
              }
            />
          )}
        </IosInsetGroup>
      )}

      {/* Clean Download Preferences */}
      <IosInsetGroup title="Download Settings">
        <IosListRow
          label="Download speed"
          subtitle="Slower speeds avoid getting paused by Instagram"
          stackOnMobile
          trailing={
            <IosSegmentedControl<'gentle' | 'balanced' | 'fast'>
              value={speedPreset}
              onChange={handleSpeedChange}
              ariaLabel="Download speed"
              options={[
                { id: 'gentle', label: 'Gentle' },
                { id: 'balanced', label: 'Balanced' },
                { id: 'fast', label: 'Fast' },
              ]}
            />
          }
        />
        <IosListRow
          label="Save photos offline"
          subtitle="Keep post images ready without internet"
          trailing={
            <IosSwitch
              checked={settings.downloadThumbnails}
              onChange={next => onUpdateSettings({ downloadThumbnails: next })}
              ariaLabel="Save photos offline"
            />
          }
        />
        <IosListRow
          label="Save full videos"
          subtitle="Automatically download Reels for offline playback"
          trailing={
            <IosSwitch
              checked={Boolean(settings.downloadVideos && !settings.lazyVideoCaching)}
              onChange={next =>
                onUpdateSettings({
                  downloadVideos: next,
                  lazyVideoCaching: !next,
                })
              }
              ariaLabel="Save full videos"
            />
          }
        />
        {thumbOnlyReelCount > 0 && (
          <IosListRow
            label="Download missing videos"
            subtitle={`${thumbOnlyReelCount} ${thumbOnlyReelCount === 1 ? 'Reel only has' : 'Reels only have'} a cover image right now`}
            trailing={
              <button
                type="button"
                onClick={() =>
                  void runSmartRetry('Reel videos', () => mediaPipeline.cacheAllReelVideos())
                }
                className="ios-btn-secondary px-3 min-h-[32px] rounded-[9px] text-xs font-semibold whitespace-nowrap"
              >
                Download
              </button>
            }
          />
        )}
        <IosListRow
          label="Include older posts"
          subtitle="Also download images for older saved links"
          trailing={
            <IosSwitch
              checked={settings.downloadOlderMedia}
              onChange={next => onUpdateSettings({ downloadOlderMedia: next })}
              ariaLabel="Include older posts"
            />
          }
        />
        <IosListRow
          label="Automatic background updates"
          subtitle="Keep creator photos and links fresh automatically"
          trailing={
            <IosSwitch
              checked={settings.backgroundFetchEnabled ?? true}
              onChange={next => onUpdateSettings({ backgroundFetchEnabled: next })}
              ariaLabel="Automatic background updates"
            />
          }
        />
        <IosListRow
          label="Keep screen awake"
          subtitle="Prevent your phone from sleeping during big downloads"
          trailing={
            <IosSwitch
              checked={Boolean(settings.keepAwakeWhileFetching)}
              onChange={next => onUpdateSettings({ keepAwakeWhileFetching: next })}
              ariaLabel="Keep screen awake"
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
          <div className="space-y-3">
            <div
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-[12px] p-3 text-xs"
              style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
            >
              <span style={{ color: 'var(--ios-secondary-label)' }}>
                {statusFilter === 'needs_instagram'
                  ? helperConnected
                    ? 'Browser Helper is connected. Run a small manual batch from your own browser — zero password needed.'
                    : igConnected
                    ? 'Signed in to Instagram. Re-check to retry age-restricted and login-only posts, or attach a local cover image/video directly.'
                    : 'Use the Browser Helper extension to unlock age-restricted and login-only posts manually from your own browser.'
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

            <UnavailableReviewQueue
              jobs={statusFilter === 'needs_instagram' ? needsInstagramJobs : filteredJobs}
              posts={posts}
              onAttachManualMedia={onAttachManualMedia ? triggerManualAttach : undefined}
              onMarkDeleted={onMarkDeleted}
              onDeletePosts={onDeletePosts}
            />
          </div>
        )}

        {statusFilter === 'all' && needsInstagramJobs.length > 0 && (
          <UnavailableReviewQueue
            jobs={needsInstagramJobs}
            posts={posts}
            onAttachManualMedia={onAttachManualMedia ? triggerManualAttach : undefined}
            onMarkDeleted={onMarkDeleted}
            onDeletePosts={onDeletePosts}
          />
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
                        <span className="font-medium truncate" style={{ color: 'var(--ios-label)' }}>
                          {job.shortcode || job.postId.slice(0, 12)}
                        </span>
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
                      className="mt-2 rounded-[10px] p-3 text-xs space-y-2.5"
                      style={{
                        backgroundColor: 'var(--ios-fill)',
                        color: 'var(--ios-secondary-label)',
                      }}
                    >
                      <p className="leading-relaxed">
                        {job.lastError
                          ? getFriendlyMediaError(job.lastError)
                          : diag?.slidesFound !== undefined
                          ? `Saved ${diag.slidesCached ?? 0} of ${diag.slidesFound} slides.`
                          : 'Saved and ready to view offline.'}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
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
                            <span>Add photo / video</span>
                          </button>
                        )}
                        {(job.isPartialMetadata || job.reasonCode === 'oembed_partial') && (
                          <button
                            type="button"
                            onClick={() => mediaPipeline.requestMetadataUpgrade(job.postId)}
                            className="ios-btn-secondary px-2.5 min-h-[30px] rounded-[8px] text-[11px] font-semibold inline-flex items-center gap-1.5"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Refresh details</span>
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
        {matchingJobs.length > filteredJobs.length && (
          <div className="pt-2 flex justify-center">
            <button
              type="button"
              onClick={() => setVisibleJobLimit(prev => prev + 80)}
              className="ios-btn-secondary px-4 min-h-[38px] rounded-[10px] text-xs font-semibold tabular-nums"
            >
              Show 80 more ({(matchingJobs.length - filteredJobs.length).toLocaleString()} remaining)
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
