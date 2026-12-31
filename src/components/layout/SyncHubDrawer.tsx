import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ViewMode, StorageSettings } from '../../types';
import { formatBytes } from '../../utils/instagram';
import {
  X,
  Puzzle,
  Instagram,
  Download,
  Pause,
  Play,
  HardDrive,
  Upload,
  Settings,
  BarChart3,
  Users,
  Plus,
  WifiOff,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Folder,
  ChevronRight,
} from 'lucide-react';

export interface SyncHubDrawerProps {
  open: boolean;
  onClose: () => void;
  isOnline: boolean;
  helperConnected: boolean;
  helperVersion?: string | null;
  blockedPostCount?: number;
  igSession?: { connected: boolean; username?: string; needsReconnect?: boolean } | null;
  activeQueueCount: number;
  downloadProgressPct: number;
  downloadPaused: boolean;
  downloadEtaLabel?: string;
  downloadSpeedLabel?: string;
  onToggleDownloadPause?: () => void;
  onStartHelperSync?: () => void;
  onOpenInstagramLogin?: () => void;
  onSelectView: (mode: ViewMode) => void;
  onQuickAddUrl: () => void;
  onExportBackup?: () => void;
  storageSettings?: StorageSettings;
  cachedMediaBytes?: number;
  onUpdateSettings?: (patch: Partial<StorageSettings>) => void;
  totalBookmarks: number;
  offlineReadyCount: number;
}

export const SyncHubDrawer: React.FC<SyncHubDrawerProps> = ({
  open,
  onClose,
  isOnline,
  helperConnected,
  helperVersion,
  blockedPostCount = 0,
  igSession,
  activeQueueCount,
  downloadProgressPct,
  downloadPaused,
  downloadEtaLabel,
  downloadSpeedLabel,
  onToggleDownloadPause,
  onStartHelperSync,
  onOpenInstagramLogin,
  onSelectView,
  onQuickAddUrl,
  onExportBackup,
  storageSettings,
  cachedMediaBytes = 0,
  onUpdateSettings,
  totalBookmarks,
  offlineReadyCount,
}) => {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const maxCacheBytes = storageSettings?.maxCacheBytes || 1024 * 1024 * 1024;
  const cacheUsagePct = Math.min(100, Math.round((cachedMediaBytes / Math.max(1, maxCacheBytes)) * 100));
  const dataSaverActive = Boolean(storageSettings && storageSettings.downloadVideos === false && storageSettings.lazyVideoCaching);

  const navigate = (mode: ViewMode) => {
    onClose();
    onSelectView(mode);
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-stretch sm:justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Sync and data hub"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/40 backdrop-blur-[2px]"
          />

          <motion.div
            initial={{ x: typeof window !== 'undefined' && window.innerWidth >= 640 ? 40 : 0, y: typeof window !== 'undefined' && window.innerWidth < 640 ? 60 : 0, opacity: 0 }}
            animate={{ x: 0, y: 0, opacity: 1 }}
            exit={{ x: typeof window !== 'undefined' && window.innerWidth >= 640 ? 40 : 0, y: typeof window !== 'undefined' && window.innerWidth < 640 ? 60 : 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full sm:w-[360px] max-h-[86dvh] sm:max-h-full sm:h-full flex flex-col rounded-t-[18px] sm:rounded-none border-t sm:border-t-0 sm:border-l overflow-hidden"
            style={{
              backgroundColor: 'var(--ios-surface)',
              borderColor: 'var(--ios-separator)',
              boxShadow: 'var(--ios-shadow-sheet)',
            }}
          >
            {/* Mobile grabber */}
            <div className="sm:hidden flex justify-center pt-2 pb-1 shrink-0">
              <div className="w-9 h-1 rounded-full" style={{ backgroundColor: 'var(--ios-separator-strong)' }} />
            </div>

            {/* Header */}
            <div
              className="px-5 py-3.5 border-b flex items-center justify-between shrink-0"
              style={{ borderColor: 'var(--ios-separator)' }}
            >
              <div>
                <h2 className="ios-display text-[15px] font-bold" style={{ color: 'var(--ios-label)' }}>
                  Sync &amp; Data
                </h2>
                <p className="text-[11.5px] tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                  {totalBookmarks.toLocaleString()} saved · {offlineReadyCount.toLocaleString()} offline
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close sync and data hub"
                className="w-9 h-9 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5 pb-[calc(24px+env(safe-area-inset-bottom,0px))]">
              {!isOnline && (
                <div
                  className="rounded-[10px] border px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-medium"
                  style={{
                    borderColor: 'var(--ios-orange)',
                    backgroundColor: 'var(--ios-orange-tint)',
                    color: 'var(--ios-orange)',
                  }}
                >
                  <WifiOff className="w-4 h-4 shrink-0" />
                  <span>Offline — browsing cached local media only</span>
                </div>
              )}

              {/* Connection & Browser Helper */}
              <section className="space-y-2">
                <div className="px-1 text-[11px] font-semibold tracking-wide" style={{ color: 'var(--ios-tertiary-label)' }}>
                  Sources
                </div>
                <div
                  className="rounded-[10px] border divide-y overflow-hidden"
                  style={{ borderColor: 'var(--ios-separator)', backgroundColor: 'var(--ios-bg)' }}
                >
                  <div className="px-3.5 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Puzzle className="w-4 h-4 shrink-0" style={{ color: helperConnected ? 'var(--ios-green)' : 'var(--ios-tertiary-label)' }} />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium truncate" style={{ color: 'var(--ios-label)' }}>
                          Browser Helper{helperVersion ? ` v${helperVersion}` : ''}
                        </div>
                        <div className="text-[11.5px] truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
                          {helperConnected ? 'Connected & ready' : 'Not detected in this browser'}
                        </div>
                      </div>
                    </div>
                    {helperConnected ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-green)' }} />
                    ) : (
                      <button
                        type="button"
                        onClick={() => navigate('settings')}
                        className="text-xs font-semibold whitespace-nowrap hover:underline"
                        style={{ color: 'var(--ios-blue)' }}
                      >
                        Setup
                      </button>
                    )}
                  </div>

                  <div className="px-3.5 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Instagram
                        className="w-4 h-4 shrink-0"
                        style={{
                          color:
                            igSession?.connected && !igSession.needsReconnect
                              ? 'var(--ios-green)'
                              : igSession?.needsReconnect
                              ? 'var(--ios-orange)'
                              : 'var(--ios-tertiary-label)',
                        }}
                      />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium truncate" style={{ color: 'var(--ios-label)' }}>
                          {igSession?.connected && !igSession.needsReconnect
                            ? igSession.username ? `@${igSession.username}` : 'Instagram signed in'
                            : 'Instagram account'}
                        </div>
                        <div className="text-[11.5px] truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
                          {igSession?.needsReconnect
                            ? 'Session expired — reconnect'
                            : igSession?.connected
                            ? 'Available for private & full metadata'
                            : 'Optional for richer capture'}
                        </div>
                      </div>
                    </div>
                    {onOpenInstagramLogin && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenInstagramLogin();
                        }}
                        className="text-xs font-semibold whitespace-nowrap hover:underline"
                        style={{ color: 'var(--ios-blue)' }}
                      >
                        {igSession?.connected ? 'Manage' : 'Connect'}
                      </button>
                    )}
                  </div>

                  {helperConnected && blockedPostCount > 0 && onStartHelperSync && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onStartHelperSync();
                      }}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left text-xs font-medium hover:bg-[var(--ios-fill)] transition-colors"
                      style={{ color: 'var(--ios-blue)' }}
                    >
                      <span className="flex items-center gap-2">
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Fetch {blockedPostCount.toLocaleString()} unavailable posts</span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 opacity-60" />
                    </button>
                  )}
                </div>
              </section>

              {/* Background Queue */}
              <section className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-semibold tracking-wide" style={{ color: 'var(--ios-tertiary-label)' }}>
                    Background Queue
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate('media-queue')}
                    className="text-[11px] font-medium hover:underline"
                    style={{ color: 'var(--ios-blue)' }}
                  >
                    View log
                  </button>
                </div>

                <div
                  className="rounded-[10px] border p-3.5 space-y-2.5"
                  style={{ borderColor: 'var(--ios-separator)', backgroundColor: 'var(--ios-bg)' }}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-2 font-medium" style={{ color: 'var(--ios-label)' }}>
                      <Download className="w-3.5 h-3.5" style={{ color: activeQueueCount > 0 ? 'var(--ios-blue)' : 'var(--ios-tertiary-label)' }} />
                      {activeQueueCount > 0
                        ? downloadPaused
                          ? `Paused (${activeQueueCount.toLocaleString()} queued)`
                          : `Caching ${activeQueueCount.toLocaleString()} remaining`
                        : 'All caught up'}
                    </span>
                    {activeQueueCount > 0 && (
                      <span className="font-mono tabular-nums text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                        {Math.round(downloadProgressPct)}%
                      </span>
                    )}
                  </div>

                  {activeQueueCount > 0 && (
                    <>
                      <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ios-fill)' }}>
                        <div
                          className="h-full rounded-full transition-[width] duration-300"
                          style={{
                            width: `${Math.max(4, Math.min(100, downloadProgressPct))}%`,
                            backgroundColor: downloadPaused ? 'var(--ios-orange)' : 'var(--ios-blue)',
                          }}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                          {downloadSpeedLabel || downloadEtaLabel || 'Processing quietly'}
                        </span>
                        {onToggleDownloadPause && (
                          <button
                            type="button"
                            onClick={onToggleDownloadPause}
                            className="ios-btn-secondary px-2.5 py-1 rounded-[7px] text-[11.5px] font-semibold inline-flex items-center gap-1"
                          >
                            {downloadPaused ? <Play className="w-3 h-3 fill-current" /> : <Pause className="w-3 h-3 fill-current" />}
                            <span>{downloadPaused ? 'Resume' : 'Pause'}</span>
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </section>

              {/* Storage & Bandwidth */}
              <section className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-semibold tracking-wide" style={{ color: 'var(--ios-tertiary-label)' }}>
                    Storage &amp; Data
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate('storage')}
                    className="text-[11px] font-medium hover:underline"
                    style={{ color: 'var(--ios-blue)' }}
                  >
                    Manage
                  </button>
                </div>

                <div
                  className="rounded-[10px] border p-3.5 space-y-3"
                  style={{ borderColor: 'var(--ios-separator)', backgroundColor: 'var(--ios-bg)' }}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--ios-label)' }}>
                        <HardDrive className="w-3.5 h-3.5" style={{ color: 'var(--ios-secondary-label)' }} />
                        <span>Local cache</span>
                      </span>
                      <span className="font-mono tabular-nums text-[11.5px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                        {formatBytes(cachedMediaBytes)} / {formatBytes(maxCacheBytes)}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ios-fill)' }}>
                      <div
                        className="h-full rounded-full transition-[width] duration-300"
                        style={{
                          width: `${Math.max(cachedMediaBytes > 0 ? 3 : 0, cacheUsagePct)}%`,
                          backgroundColor: cacheUsagePct > 85 ? 'var(--ios-orange)' : 'var(--ios-blue)',
                        }}
                      />
                    </div>
                  </div>

                  {onUpdateSettings && storageSettings && (
                    <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium" style={{ color: 'var(--ios-label)' }}>
                          Data Saver mode
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                          Stream Reels on demand instead of caching
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={dataSaverActive}
                        onChange={e =>
                          onUpdateSettings({
                            downloadVideos: !e.target.checked,
                            lazyVideoCaching: e.target.checked,
                          })
                        }
                        className="w-4 h-4 accent-[var(--ios-blue)] cursor-pointer shrink-0"
                      />
                    </label>
                  )}
                </div>
              </section>

              {/* Quick Actions */}
              <section className="space-y-2">
                <div className="px-1 text-[11px] font-semibold tracking-wide" style={{ color: 'var(--ios-tertiary-label)' }}>
                  Quick Actions
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onQuickAddUrl();
                    }}
                    className="ios-btn-secondary px-3 py-2.5 min-h-[42px] rounded-[9px] text-xs font-medium flex items-center justify-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Save URL</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('import')}
                    className="ios-btn-secondary px-3 py-2.5 min-h-[42px] rounded-[9px] text-xs font-medium flex items-center justify-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import</span>
                  </button>
                </div>
              </section>

              {/* Secondary Navigation (helpful on mobile where sidebar is hidden) */}
              <section className="space-y-1.5 lg:hidden">
                <div className="px-1 text-[11px] font-semibold tracking-wide" style={{ color: 'var(--ios-tertiary-label)' }}>
                  Browse &amp; Preferences
                </div>
                <div
                  className="rounded-[10px] border divide-y overflow-hidden"
                  style={{ borderColor: 'var(--ios-separator)', backgroundColor: 'var(--ios-bg)' }}
                >
                  {(
                    [
                      { id: 'creators', label: 'Creators', icon: <Users className="w-4 h-4" /> },
                      { id: 'offline', label: 'Offline Library', icon: <HardDrive className="w-4 h-4" /> },
                      { id: 'collections', label: 'Collections', icon: <Folder className="w-4 h-4" /> },
                      { id: 'insights', label: 'Insights', icon: <BarChart3 className="w-4 h-4" /> },
                      { id: 'settings', label: 'All Settings', icon: <Settings className="w-4 h-4" /> },
                    ] as const
                  ).map(row => (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => navigate(row.id)}
                      className="w-full px-3.5 min-h-[44px] flex items-center justify-between gap-3 text-[13px] font-medium hover:bg-[var(--ios-fill)] transition-colors"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <span className="flex items-center gap-2.5">
                        <span style={{ color: 'var(--ios-secondary-label)' }}>{row.icon}</span>
                        <span>{row.label}</span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 opacity-50" />
                    </button>
                  ))}
                </div>
              </section>

              {onExportBackup && (
                <div className="pt-1 flex items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onExportBackup();
                    }}
                    className="font-medium hover:underline"
                    style={{ color: 'var(--ios-secondary-label)' }}
                  >
                    Export JSON backup
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('settings')}
                    className="inline-flex items-center gap-1 font-medium hover:underline"
                    style={{ color: 'var(--ios-blue)' }}
                  >
                    <Settings className="w-3.5 h-3.5" />
                    <span>Settings</span>
                  </button>
                </div>
              )}

              {blockedPostCount > 0 && !helperConnected && (
                <div className="flex items-start gap-2 text-[11.5px] px-1" style={{ color: 'var(--ios-tertiary-label)' }}>
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    {blockedPostCount.toLocaleString()} unavailable posts can be recovered after installing the Browser Helper extension.
                  </span>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
};
