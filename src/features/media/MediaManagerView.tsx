import React, { useState } from 'react';
import { MediaJob, StorageSettings } from '../../types';
import { mediaPipeline, MediaQueueSnapshot } from '../../media/mediaPipeline';
import { formatBytes } from '../../utils/instagram';
import { getFriendlyMediaError, getFriendlyMediaStatusLabel } from '../../utils/mediaStatus';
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
} from 'lucide-react';

interface MediaManagerViewProps {
  snapshot: MediaQueueSnapshot;
  settings: StorageSettings;
  onUpdateSettings: (next: Partial<StorageSettings>) => void;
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
}) => {
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const jobs: MediaJob[] = mediaPipeline.getJobsList();

  const filteredJobs = jobs
    .filter(j => (statusFilter === 'all' ? true : j.status === statusFilter))
    .slice(0, 100);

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

              {showActionsMenu && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setShowActionsMenu(false)} />
                  <div
                    className="ios-glass animate-popover-in absolute right-0 top-11 w-56 rounded-[16px] py-1.5 z-30"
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
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Single-Row Clean Numeric Readout (no nested card boxes) */}
        <div
          className="grid grid-cols-4 gap-3 pt-4 border-t"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          <div>
            <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>Queued</div>
            <div className="text-lg font-bold font-mono tabular-nums" style={{ color: 'var(--ios-orange)' }}>
              {snapshot.pending.toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>Fetching</div>
            <div className="text-lg font-bold font-mono tabular-nums" style={{ color: 'var(--ios-blue)' }}>
              {snapshot.downloading.toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>Saved</div>
            <div className="text-lg font-bold font-mono tabular-nums" style={{ color: 'var(--ios-green)' }}>
              {snapshot.cached.toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>Unavailable</div>
            <div className="text-lg font-bold font-mono tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
              {snapshot.notAvailable.toLocaleString()}
            </div>
          </div>
        </div>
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
          subtitle="Cache full MP4 files when not streaming first"
          trailing={
            <IosSwitch
              checked={settings.downloadVideos}
              onChange={next => onUpdateSettings({ downloadVideos: next })}
              ariaLabel="Videos & reels"
            />
          }
        />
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
      </IosInsetGroup>

      {/* Itemized Queue List with Expandable Diagnostics */}
      <section className="ios-grouped p-4 space-y-3.5">
        <div className="overflow-x-auto no-scrollbar">
          <IosSegmentedControl
            value={statusFilter}
            onChange={setStatusFilter}
            ariaLabel="Preview queue status filter"
            options={[
              { id: 'all', label: 'All' },
              { id: 'downloading', label: 'Fetching' },
              { id: 'pending', label: 'Queued' },
              { id: 'cached', label: 'Saved' },
              { id: 'failed', label: 'Retry' },
              { id: 'not_available', label: 'Unavailable' },
            ]}
          />
        </div>

        {filteredJobs.length === 0 ? (
          <div className="text-center py-8 text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
            No items match this status filter.
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--ios-separator)' }}>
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
                <div key={job.postId} className="py-2.5 first:pt-1 last:pb-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setExpandedJobId(prev => (prev === job.postId ? null : job.postId))}
                    className="w-full text-left flex items-center justify-between gap-2 min-h-[36px]"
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

                  {isExpanded && (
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
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
