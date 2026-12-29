import React, { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { LayoutMode, Post, StorageSettings, StorageStats } from '../../types';
import { EASE_SMOOTH, SPRING_SNAPPY } from '../../utils/motion';
import { localDb } from '../../storage/indexedDbStore';
import { mediaPipeline, MediaQueueSnapshot } from '../../media/mediaPipeline';
import { formatBytes } from '../../utils/instagram';
import { IosTheme } from '../../components/layout/WorkspaceShell';
import { IosSegmentedControl } from '../../components/ios/IosSegmentedControl';
import { IosInsetGroup, IosListRow, IosSwitch } from '../../components/ios/IosInsetGroup';
import { MediaManagerView } from '../media/MediaManagerView';
import { BackupRestorePreview } from '../../utils/exportLibrary';
import {
  Sun,
  Moon,
  Download,
  Trash2,
  AlertTriangle,
  ShieldCheck,
  HardDrive,
  CopyCheck,
  Wrench,
  FileSpreadsheet,
  FileArchive,
  Globe,
  SlidersHorizontal,
  UploadCloud,
  Grid,
  Rows3,
  List as ListIcon,
  ShieldAlert,
  Upload,
  Wand2,
  RotateCcw,
} from 'lucide-react';

export type SettingsTab = 'general' | 'import' | 'downloads' | 'storage' | 'maintenance';

interface StorageViewProps {
  settings: StorageSettings;
  mediaSnapshot?: MediaQueueSnapshot;
  posts?: Post[];
  onAttachManualMedia?: (postId: string, file: File) => Promise<void>;
  theme: IosTheme;
  onChangeTheme: (next: IosTheme) => void;
  onUpdateSettings: (next: Partial<StorageSettings>) => void;
  onCacheCleared: () => void;
  onDeleteAllData: () => Promise<void>;
  onExportBackup: () => void;
  onExportCsv?: () => void;
  onExportMarkdownZip?: () => void;
  onExportHtmlGallery?: () => void;
  duplicateGroupCount?: number;
  onMergeAllDuplicates?: () => Promise<number>;
  onRunIntegrityCheck?: () => Promise<{ missingCount: number; orphanCount: number; freedBytes: number }>;
  onPreviewBackupRestore?: (rawJson: string) => BackupRestorePreview | null;
  onRestoreBackup?: (preview: BackupRestorePreview, mode: 'merge' | 'replace') => Promise<void>;
  onOpenDiffModal?: (preview: BackupRestorePreview, sourceLabel: string) => void;
  driveSyncNode?: React.ReactNode;
  instagramAccountNode?: React.ReactNode;
  igConnected?: boolean;
  helperConnected?: boolean;
  helperSyncActive?: boolean;
  onStartHelperSync?: () => void;
  onOpenInstagramLogin?: () => void;
  onOpenAutoRules?: () => void;
  autoRulesCount?: number;
  safetySnapshotMeta?: {
    createdAt: number;
    reason: string;
    postCount: number;
    byteSize: number;
  } | null;
  onRestoreSafetySnapshot?: () => Promise<void>;
  importViewNode?: React.ReactNode;
  initialTab?: SettingsTab;
  defaultShowAdvanced?: boolean;
}

const CACHE_LIMIT_OPTIONS_MB = [250, 500, 1024, 2048, 5120, 10240];

const NAV_ITEMS: { id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'import', label: 'Import Data', icon: UploadCloud },
  { id: 'downloads', label: 'Downloads', icon: Download },
  { id: 'storage', label: 'Storage & Backup', icon: HardDrive },
  { id: 'maintenance', label: 'Maintenance', icon: Wrench },
];

export const StorageView: React.FC<StorageViewProps> = ({
  settings,
  mediaSnapshot,
  posts,
  onAttachManualMedia,
  theme,
  onChangeTheme,
  onUpdateSettings,
  onCacheCleared,
  onDeleteAllData,
  onExportBackup,
  onExportCsv,
  onExportMarkdownZip,
  onExportHtmlGallery,
  duplicateGroupCount = 0,
  onMergeAllDuplicates,
  onRunIntegrityCheck,
  onPreviewBackupRestore,
  onRestoreBackup,
  onOpenDiffModal,
  driveSyncNode,
  instagramAccountNode,
  igConnected,
  helperConnected,
  helperSyncActive,
  onStartHelperSync,
  onOpenInstagramLogin,
  onOpenAutoRules,
  autoRulesCount = 0,
  safetySnapshotMeta = null,
  onRestoreSafetySnapshot,
  importViewNode,
  initialTab,
  defaultShowAdvanced = false,
}) => {
  const resolvedInitial: SettingsTab =
    initialTab ?? (defaultShowAdvanced ? 'downloads' : 'general');

  const [activeTab, setActiveTab] = useState<SettingsTab>(resolvedInitial);
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [restorePreview, setRestorePreview] = useState<BackupRestorePreview | null>(null);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  const liveSnap = mediaSnapshot || mediaPipeline.getSnapshot();

  const refreshStats = async () => {
    const s = await localDb.getStorageStats();
    setStats(s);
  };

  useEffect(() => {
    void refreshStats();
  }, []);

  const handleClearImages = async () => {
    setBusyAction('clear');
    try {
      const res = await localDb.clearMediaCache({ preservePinned: true });
      setNotice(
        `Freed ${formatBytes(res.freedBytes)} by removing ${res.removedCount} cached previews. Your links, captions, tags, and collections are completely safe.`
      );
      onCacheCleared();
      await refreshStats();
    } catch {
      setNotice('Could not clear cached previews. Please try again.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequestPersistence = async () => {
    setBusyAction('persist');
    try {
      const granted = await localDb.requestPersistentStorage();
      setNotice(
        granted
          ? 'Persistent storage enabled on this browser.'
          : 'Browser kept standard storage policy — remember to export backups periodically.'
      );
      await refreshStats();
    } catch {
      setNotice('Could not request persistent storage in this browser.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleEnforceLimit = async () => {
    if (!settings.maxCacheBytes || settings.maxCacheBytes <= 0) {
      setNotice('Cache limit is set to Unlimited — no files were trimmed.');
      return;
    }
    setBusyAction('lru');
    try {
      const res = await localDb.enforceCacheLimit(settings.maxCacheBytes);
      setNotice(
        `Trimmed ${res.evictedCount} older cached file(s) (${formatBytes(res.evictedBytes)} freed).`
      );
      onCacheCleared();
      await refreshStats();
    } catch {
      setNotice('Could not trim cached files. Please try again.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleWipeAll = async () => {
    setBusyAction('wipe');
    try {
      await onDeleteAllData();
      setConfirmWipe(false);
      setNotice('Your local library has been reset.');
      await refreshStats();
    } catch {
      setNotice('Could not reset library. Please reload and try again.');
    } finally {
      setBusyAction(null);
    }
  };

  const totalUsed = Math.max(1, stats?.totalUsageBytes || 0);
  const imagePct = stats ? Math.round((stats.cachedImageBytes / totalUsed) * 100) : 0;
  const videoPct = stats ? Math.round((stats.cachedVideoBytes / totalUsed) * 100) : 0;
  const metaPct = stats ? Math.max(0, 100 - imagePct - videoPct) : 0;
  const isUnlimited = !settings.maxCacheBytes || settings.maxCacheBytes <= 0;
  const currentLimitMb = isUnlimited ? 0 : Math.round(settings.maxCacheBytes / (1024 * 1024));

  const visibleNavItems = importViewNode
    ? NAV_ITEMS
    : NAV_ITEMS.filter(item => item.id !== 'import');

  return (
    <div className="w-full max-w-[980px] mx-auto space-y-3.5 sm:space-y-4">
      {/* Mobile Horizontal Scrollable Tab Strip */}
      <div className="lg:hidden overflow-x-auto no-scrollbar -mx-1 px-1">
        <IosSegmentedControl<SettingsTab>
          value={activeTab}
          onChange={setActiveTab}
          ariaLabel="Settings section"
          compact
          options={visibleNavItems.map(item => ({
            id: item.id,
            label:
              item.id === 'storage'
                ? 'Storage'
                : item.id === 'import'
                ? 'Import'
                : item.label,
          }))}
        />
      </div>

      {/* Desktop Centered Two-Column Settings Hub */}
      <div className="grid grid-cols-1 lg:grid-cols-[204px_minmax(0,1fr)] gap-5 lg:gap-8 items-start">
        <nav
          aria-label="Settings categories"
          className="hidden lg:flex flex-col gap-1 sticky top-[64px]"
        >
          {visibleNavItems.map(item => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setActiveTab(item.id)}
                  className="relative w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[11px] text-[13.5px] text-left transition-colors duration-200 hover:translate-x-[2px] active:scale-[0.97]"
                  style={{
                    color: active ? 'var(--ios-label)' : 'var(--ios-secondary-label)',
                    fontWeight: active ? 600 : 500,
                  }}
                >
                  {active && (
                    <motion.span
                      layoutId="settings-nav-active"
                      transition={SPRING_SNAPPY}
                      className="absolute inset-0 rounded-[11px] pointer-events-none"
                      style={{ backgroundColor: 'var(--ios-fill)' }}
                    />
                  )}
                  <Icon className="relative z-10 w-4 h-4 shrink-0" />
                  <span className="relative z-10 truncate">{item.label}</span>
                </button>
            );
          })}
        </nav>

        <div className="min-w-0 space-y-5">
          {notice && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-[12px] px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 animate-pop-in"
              style={{
                backgroundColor: 'var(--ios-blue-tint)',
                color: 'var(--ios-blue)',
              }}
            >
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-[11px] font-semibold opacity-75 hover:opacity-100 shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: EASE_SMOOTH }}
              className="space-y-5"
            >
          {/* Tab 1: General */}
          {activeTab === 'general' && (
            <div className="space-y-5">
              <IosInsetGroup title="Appearance">
                <IosListRow
                  label="Theme"
                  subtitle="Switch between pure light and OLED dark"
                  trailing={
                    <IosSegmentedControl<IosTheme>
                      value={theme}
                      onChange={onChangeTheme}
                      ariaLabel="Theme"
                      compact
                      options={[
                        { id: 'light', label: 'Light', icon: <Sun className="w-3.5 h-3.5" /> },
                        { id: 'dark', label: 'Dark', icon: <Moon className="w-3.5 h-3.5" /> },
                      ]}
                    />
                  }
                />
                <IosListRow
                  label="Default library view"
                  subtitle="Choose how your saved posts open by default"
                  trailing={
                    <IosSegmentedControl<LayoutMode>
                      value={settings.defaultLayout || 'grid'}
                      onChange={next => onUpdateSettings({ defaultLayout: next })}
                      ariaLabel="Default library view"
                      compact
                      options={[
                        { id: 'grid', label: 'Grid', icon: <Grid className="w-3.5 h-3.5" /> },
                        { id: 'feed', label: 'Feed', icon: <Rows3 className="w-3.5 h-3.5" /> },
                        { id: 'list', label: 'List', icon: <ListIcon className="w-3.5 h-3.5" /> },
                      ]}
                    />
                  }
                />
                <IosListRow
                  label="Density"
                  subtitle="Adjust spacing across cards and lists"
                  trailing={
                    <IosSegmentedControl<'comfortable' | 'compact'>
                      value={settings.density || 'comfortable'}
                      onChange={next => onUpdateSettings({ density: next })}
                      ariaLabel="Density"
                      compact
                      options={[
                        { id: 'comfortable', label: 'Regular' },
                        { id: 'compact', label: 'Compact' },
                      ]}
                    />
                  }
                />
                <IosListRow
                  label="Dark surface"
                  subtitle="Pure black OLED or elevated dark charcoal"
                  trailing={
                    <IosSegmentedControl<'oled' | 'charcoal'>
                      value={settings.darkSurface || 'oled'}
                      onChange={next => onUpdateSettings({ darkSurface: next })}
                      ariaLabel="Dark surface"
                      compact
                      options={[
                        { id: 'oled', label: 'OLED' },
                        { id: 'charcoal', label: 'Charcoal' },
                      ]}
                    />
                  }
                />
                <IosListRow
                  label="Accent color"
                  subtitle="Applied to active tabs, links, and focus rings"
                  trailing={
                    <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Accent color">
                      {(
                        [
                          { id: 'blue', hex: '#0095f6', label: 'Blue' },
                          { id: 'rose', hex: '#e11d48', label: 'Rose' },
                          { id: 'violet', hex: '#7c3aed', label: 'Violet' },
                          { id: 'emerald', hex: '#059669', label: 'Emerald' },
                          { id: 'amber', hex: '#d97706', label: 'Amber' },
                        ] as const
                      ).map(swatch => {
                        const selected = (settings.accentColor || 'blue') === swatch.id;
                        return (
                          <button
                            key={swatch.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            aria-label={swatch.label}
                            title={swatch.label}
                            onClick={() => onUpdateSettings({ accentColor: swatch.id })}
                            className={`relative w-6 h-6 rounded-full flex items-center justify-center transition-transform active:scale-90 ${
                              selected ? 'scale-105' : 'opacity-80 hover:opacity-100'
                            }`}
                            style={{ backgroundColor: swatch.hex }}
                          >
                            {selected && (
                              <motion.span
                                layoutId="settings-accent-ring"
                                transition={SPRING_SNAPPY}
                                className="absolute -inset-[3px] rounded-full pointer-events-none"
                                style={{ border: `2px solid ${swatch.hex}` }}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  }
                />
                <IosListRow
                  label="Reduce motion"
                  subtitle="Disable transitions and animations manually"
                  trailing={
                    <IosSwitch
                      checked={Boolean(settings.reducedMotion)}
                      onChange={checked => onUpdateSettings({ reducedMotion: checked })}
                      ariaLabel="Reduce motion"
                    />
                  }
                />
                <IosListRow
                  label="Hover video preview"
                  subtitle="Play muted previews when hovering cached Reels"
                  trailing={
                    <IosSwitch
                      checked={settings.hoverVideoPreview ?? true}
                      onChange={checked => onUpdateSettings({ hoverVideoPreview: checked })}
                      ariaLabel="Hover video preview"
                    />
                  }
                />
              </IosInsetGroup>

              <IosInsetGroup title="Preview Performance">
                <IosListRow
                  label="Stream videos first"
                  subtitle="Save lightweight posters now; cache full MP4 only when requested"
                  trailing={
                    <IosSwitch
                      checked={settings.lazyVideoCaching ?? true}
                      onChange={checked =>
                        onUpdateSettings({
                          lazyVideoCaching: checked,
                          ...(checked ? {} : { downloadVideos: true }),
                        })
                      }
                      ariaLabel="Stream videos first"
                    />
                  }
                />
                <IosListRow
                  label="Fast grid thumbnails"
                  subtitle="Generate smaller WebP copies for smoother scrolling"
                  trailing={
                    <IosSwitch
                      checked={settings.generateGridThumbs ?? true}
                      onChange={checked => onUpdateSettings({ generateGridThumbs: checked })}
                      ariaLabel="Fast grid thumbnails"
                    />
                  }
                />
              </IosInsetGroup>

              <IosInsetGroup title="Video Playback">
                <IosListRow
                  label="Mute videos by default"
                  subtitle="Avoid unexpected audio when opening Reels"
                  trailing={
                    <IosSwitch
                      checked={Boolean(settings.videoMutedDefault)}
                      onChange={checked => onUpdateSettings({ videoMutedDefault: checked })}
                      ariaLabel="Mute videos by default"
                    />
                  }
                />
                <IosListRow
                  label="Default playback speed"
                  subtitle="Applied across the Reels feed and post viewer"
                  trailing={
                    <IosSegmentedControl<'0.75' | '1' | '1.25' | '1.5' | '2'>
                      value={String(settings.videoPlaybackRate ?? 1) as '0.75' | '1' | '1.25' | '1.5' | '2'}
                      onChange={v => onUpdateSettings({ videoPlaybackRate: Number(v) })}
                      ariaLabel="Default playback speed"
                      compact
                      options={[
                        { id: '0.75', label: '0.75x' },
                        { id: '1', label: '1x' },
                        { id: '1.25', label: '1.25x' },
                        { id: '1.5', label: '1.5x' },
                        { id: '2', label: '2x' },
                      ]}
                    />
                  }
                />
                <IosListRow
                  label="Auto-advance Reels"
                  subtitle="Automatically jump to the next video when playback ends"
                  trailing={
                    <IosSwitch
                      checked={Boolean(settings.videoAutoAdvance)}
                      onChange={checked => onUpdateSettings({ videoAutoAdvance: checked })}
                      ariaLabel="Auto-advance Reels"
                    />
                  }
                />
              </IosInsetGroup>

              {onOpenAutoRules && (
                <IosInsetGroup title="Automation">
                  <IosListRow
                    label="Auto-tag & folder rules"
                    subtitle={
                      autoRulesCount > 0
                        ? `${autoRulesCount} active ${autoRulesCount === 1 ? 'rule' : 'rules'} run automatically on new saves`
                        : 'Automatically tag or file posts by creator, keyword, or media type'
                    }
                    icon={<Wand2 className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />}
                    onClick={onOpenAutoRules}
                    trailing={
                      <span className="text-xs font-semibold" style={{ color: 'var(--ios-blue)' }}>
                        Manage
                      </span>
                    }
                  />
                </IosInsetGroup>
              )}

              {instagramAccountNode}

              {importViewNode && (
                <IosInsetGroup title="Data">
                  <IosListRow
                    label="Import Instagram export"
                    subtitle="Upload ZIP/JSON exports, paste links, or match a local folder"
                    icon={<UploadCloud className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />}
                    onClick={() => setActiveTab('import')}
                    trailing={
                      <span className="text-xs font-semibold" style={{ color: 'var(--ios-blue)' }}>
                        Open
                      </span>
                    }
                  />
                </IosInsetGroup>
              )}
            </div>
          )}

          {/* Tab 2: Import (unified inside Settings hub) */}
          {activeTab === 'import' && importViewNode && (
            <div className="space-y-4">{importViewNode}</div>
          )}

          {/* Tab 3: Downloads & Queue */}
          {activeTab === 'downloads' && (
            <MediaManagerView
              snapshot={liveSnap}
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              posts={posts}
              onAttachManualMedia={onAttachManualMedia}
              igConnected={igConnected}
              helperConnected={helperConnected}
              helperSyncActive={helperSyncActive}
              onStartHelperSync={onStartHelperSync}
              onOpenInstagramLogin={onOpenInstagramLogin}
            />
          )}

          {/* Tab 4: Storage & Backup */}
          {activeTab === 'storage' && (
            <div className="space-y-5">
              <IosInsetGroup title="Device Storage">
                <div className="px-4 py-4 space-y-3" style={{ borderColor: 'var(--ios-separator)' }}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-medium" style={{ color: 'var(--ios-label)' }}>
                      Used on this browser
                    </span>
                    <span className="text-sm font-mono tabular-nums font-semibold" style={{ color: 'var(--ios-label)' }}>
                      {stats ? formatBytes(stats.totalUsageBytes) : '—'}
                    </span>
                  </div>

                  <div
                    className="w-full h-2.5 rounded-full overflow-hidden flex progress-sheen"
                    style={{ backgroundColor: 'var(--ios-fill)' }}
                  >
                    <div className="transition-[width] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]" style={{ width: `${imagePct}%`, backgroundColor: 'var(--ios-green)' }} />
                    <div className="transition-[width] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]" style={{ width: `${videoPct}%`, backgroundColor: 'var(--ios-blue)' }} />
                    <div className="transition-[width] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]" style={{ width: `${metaPct}%`, backgroundColor: 'var(--ios-separator-strong)' }} />
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                    <span>Photos {stats ? formatBytes(stats.cachedImageBytes) : '—'}</span>
                    <span>· Videos {stats ? formatBytes(stats.cachedVideoBytes) : '—'}</span>
                    <span>· Bookmarks {stats ? formatBytes(stats.metadataUsageBytes) : '—'}</span>
                  </div>
                </div>

                <div className="px-4 py-3.5 space-y-2.5" style={{ borderColor: 'var(--ios-separator)' }}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium" style={{ color: 'var(--ios-label)' }}>
                      Cache size limit
                    </span>
                    <span className="font-mono tabular-nums font-semibold" style={{ color: 'var(--ios-blue)' }}>
                      {isUnlimited
                        ? stats?.browserQuotaBytes
                          ? `Unlimited (${formatBytes(stats.browserQuotaBytes)} available)`
                          : 'Unlimited'
                        : currentLimitMb >= 1024
                        ? `${(currentLimitMb / 1024).toFixed(currentLimitMb % 1024 === 0 ? 0 : 1)} GB`
                        : `${currentLimitMb} MB`}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {CACHE_LIMIT_OPTIONS_MB.map(mb => (
                      <button
                        key={mb}
                        type="button"
                        onClick={() => onUpdateSettings({ maxCacheBytes: mb * 1024 * 1024 })}
                        className={`px-3 py-1.5 rounded-[10px] font-mono text-[11px] font-semibold ${
                          !isUnlimited && currentLimitMb === mb ? 'ios-btn-primary' : 'ios-btn-secondary'
                        }`}
                      >
                        {mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ maxCacheBytes: 0 })}
                      className={`px-3 py-1.5 rounded-[10px] text-[11px] font-semibold ${
                        isUnlimited ? 'ios-btn-primary' : 'ios-btn-secondary'
                      }`}
                    >
                      Unlimited
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleEnforceLimit()}
                      disabled={busyAction !== null || isUnlimited}
                      className="ios-btn-tinted px-3 py-1.5 rounded-[10px] text-[11px] font-semibold ml-auto disabled:opacity-45"
                    >
                      Trim now
                    </button>
                  </div>
                </div>

                <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3" style={{ borderColor: 'var(--ios-separator)' }}>
                  <div>
                    <div className="text-sm font-medium" style={{ color: 'var(--ios-label)' }}>
                      Free up cached images
                    </div>
                    <div className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                      Keeps all links, captions, tags, and collections intact.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleClearImages()}
                    disabled={busyAction !== null}
                    className="ios-btn-secondary px-4 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold whitespace-nowrap shrink-0 self-start sm:self-auto"
                  >
                    Free up space
                  </button>
                </div>
              </IosInsetGroup>

              {driveSyncNode}

              <IosInsetGroup title="Backup & Restore">
                <div className="px-4 py-4 space-y-3.5" style={{ borderColor: 'var(--ios-separator)' }}>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-medium" style={{ color: 'var(--ios-label)' }}>
                        Export your library
                      </div>
                      <div className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                        {settings.lastBackupAt
                          ? `Filter by type & status · Last backup: ${new Date(settings.lastBackupAt).toLocaleDateString()} (${Math.max(
                              0,
                              Math.floor((Date.now() - settings.lastBackupAt) / 86400000)
                            )}d ago)`
                          : 'Filter by post type and status before downloading.'}
                      </div>
                    </div>
                    {settings.backupReminderDays &&
                      settings.backupReminderDays > 0 &&
                      (!settings.lastBackupAt ||
                        Date.now() - settings.lastBackupAt > settings.backupReminderDays * 86400000) && (
                        <span
                          className="text-[11px] font-semibold px-2.5 py-1 rounded-[8px] self-start sm:self-auto"
                          style={{ backgroundColor: 'var(--ios-orange-tint)', color: 'var(--ios-orange)' }}
                        >
                          Backup due
                        </span>
                      )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={onExportBackup}
                      className="ios-btn-primary px-3.5 py-2.5 min-h-[42px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Full JSON Backup</span>
                    </button>
                    {onPreviewBackupRestore && onRestoreBackup && (
                      <label className="ios-btn-secondary px-3.5 py-2.5 min-h-[42px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Restore Backup JSON</span>
                        <input
                          type="file"
                          accept=".json,application/json"
                          className="sr-only"
                          onChange={async e => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file) return;
                            try {
                              const raw = await file.text();
                              const prev = onPreviewBackupRestore(raw);
                              if (!prev) {
                                setNotice('That file is not a valid Instasorter backup JSON.');
                                return;
                              }
                              if (onOpenDiffModal) {
                                onOpenDiffModal(prev, file.name);
                                return;
                              }
                              setRestorePreview(prev);
                              setConfirmReplace(false);
                            } catch {
                              setNotice('Could not read the selected backup file.');
                            }
                          }}
                        />
                      </label>
                    )}
                    {onExportCsv && (
                      <button
                        type="button"
                        onClick={onExportCsv}
                        className="ios-btn-secondary px-3.5 py-2.5 min-h-[42px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>CSV Spreadsheet</span>
                      </button>
                    )}
                    {onExportMarkdownZip && (
                      <button
                        type="button"
                        onClick={onExportMarkdownZip}
                        className="ios-btn-secondary px-3.5 py-2.5 min-h-[42px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap"
                      >
                        <FileArchive className="w-3.5 h-3.5" />
                        <span>Markdown ZIP</span>
                      </button>
                    )}
                    {onExportHtmlGallery && (
                      <button
                        type="button"
                        onClick={onExportHtmlGallery}
                        className="ios-btn-secondary px-3.5 py-2.5 min-h-[42px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap sm:col-span-2"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>HTML Archive</span>
                      </button>
                    )}
                  </div>

                  {restorePreview && onRestoreBackup && (
                    <div
                      role="region"
                      aria-live="polite"
                      aria-label="Backup restore preview"
                      className="rounded-[12px] p-3.5 space-y-3 border"
                      style={{
                        backgroundColor: 'var(--ios-fill-secondary)',
                        borderColor: 'var(--ios-blue)',
                      }}
                    >
                      <div className="space-y-0.5 text-xs">
                        <div className="font-semibold" style={{ color: 'var(--ios-label)' }}>
                          Backup ready to restore
                          {restorePreview.exportedAt
                            ? ` (${new Date(restorePreview.exportedAt).toLocaleDateString()})`
                            : ''}
                        </div>
                        <div className="tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                          {restorePreview.newPostsCount.toLocaleString()} new posts ·{' '}
                          {restorePreview.duplicatePostsCount.toLocaleString()} already saved ·{' '}
                          {restorePreview.newCollectionsCount.toLocaleString()} new collections
                          {restorePreview.smartCollectionsInFile > 0
                            ? ` · ${restorePreview.smartCollectionsInFile} smart collections`
                            : ''}
                          {restorePreview.creatorProfilesInFile > 0
                            ? ` · ${restorePreview.creatorProfilesInFile} creator notes`
                            : ''}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={async () => {
                            setBusyAction('restore-merge');
                            try {
                              await onRestoreBackup(restorePreview, 'merge');
                              setRestorePreview(null);
                              setConfirmReplace(false);
                              setNotice('Backup merged safely into your local library.');
                              await refreshStats();
                            } catch {
                              setNotice('Could not merge backup. Your existing library was kept intact.');
                            } finally {
                              setBusyAction(null);
                            }
                          }}
                          className="ios-btn-primary px-3.5 py-2 rounded-[10px] text-xs font-semibold"
                        >
                          Merge into library
                        </button>
                        {!confirmReplace ? (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => setConfirmReplace(true)}
                            className="px-3.5 py-2 rounded-[10px] text-xs font-semibold"
                            style={{ backgroundColor: 'var(--ios-red-tint)', color: 'var(--ios-red)' }}
                          >
                            Replace library
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={async () => {
                              setBusyAction('restore-replace');
                              try {
                                await onRestoreBackup(restorePreview, 'replace');
                                setRestorePreview(null);
                                setConfirmReplace(false);
                                setNotice('Library replaced from backup.');
                                await refreshStats();
                              } catch {
                                setNotice('Restore failed. Please check the backup file and try again.');
                              } finally {
                                setBusyAction(null);
                              }
                            }}
                            className="px-3.5 py-2 rounded-[10px] text-xs font-semibold text-white"
                            style={{ backgroundColor: 'var(--ios-red)' }}
                          >
                            Confirm replace
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setRestorePreview(null);
                            setConfirmReplace(false);
                          }}
                          className="ios-btn-secondary px-3 py-2 rounded-[10px] text-xs font-medium ml-auto"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <IosListRow
                  label="Backup reminder"
                  subtitle="Flag when your last backup gets stale"
                  trailing={
                    <IosSegmentedControl<'7' | '14' | '30' | '0'>
                      value={String(settings.backupReminderDays ?? 14) as '7' | '14' | '30' | '0'}
                      onChange={v => onUpdateSettings({ backupReminderDays: Number(v) })}
                      ariaLabel="Backup reminder cadence"
                      compact
                      options={[
                        { id: '7', label: '7d' },
                        { id: '14', label: '14d' },
                        { id: '30', label: '30d' },
                        { id: '0', label: 'Off' },
                      ]}
                    />
                  }
                />
              </IosInsetGroup>

              <IosInsetGroup title="Browser Storage Engine">
                <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5 text-xs">
                    <div className="font-medium flex items-center gap-1.5 text-sm" style={{ color: 'var(--ios-label)' }}>
                      <HardDrive className="w-3.5 h-3.5" style={{ color: 'var(--ios-blue)' }} />
                      <span>{stats?.activeMediaBackend?.toUpperCase() || 'INDEXEDDB'}</span>
                    </div>
                    <p style={{ color: 'var(--ios-tertiary-label)' }}>
                      OPFS: {stats?.opfsSupported ? 'Yes' : 'No'}
                      {' · '}Cache API: {stats?.cacheApiSupported ? 'Yes' : 'No'}
                      {' · '}Quota: {stats?.browserQuotaBytes ? formatBytes(stats.browserQuotaBytes) : 'Unknown'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRequestPersistence()}
                    disabled={busyAction !== null}
                    className="ios-btn-tinted px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 shrink-0 self-start sm:self-auto"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Request persistence</span>
                  </button>
                </div>
              </IosInsetGroup>
            </div>
          )}

          {/* Tab 5: Maintenance & Danger Zone */}
          {activeTab === 'maintenance' && (
            <div className="space-y-5">
              {(onMergeAllDuplicates || onRunIntegrityCheck || (safetySnapshotMeta && onRestoreSafetySnapshot)) && (
                <IosInsetGroup title="Library Maintenance">
                  {safetySnapshotMeta && onRestoreSafetySnapshot && (
                    <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-medium" style={{ color: 'var(--ios-label)' }}>
                          Restore safety snapshot
                        </div>
                        <div className="text-xs tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                          Saved {new Date(safetySnapshotMeta.createdAt).toLocaleString()} before{' '}
                          {safetySnapshotMeta.reason} · {safetySnapshotMeta.postCount.toLocaleString()} posts ·{' '}
                          {formatBytes(safetySnapshotMeta.byteSize)} compressed
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={async () => {
                          setBusyAction('restore-snapshot');
                          try {
                            await onRestoreSafetySnapshot();
                            setNotice('Restored library from your last safety snapshot.');
                            await refreshStats();
                          } catch {
                            setNotice('Could not restore safety snapshot. Please try again.');
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                        className="ios-btn-tinted px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 shrink-0 self-start sm:self-auto disabled:opacity-45"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Restore snapshot</span>
                      </button>
                    </div>
                  )}

                  {onMergeAllDuplicates && (
                    <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3" style={{ borderColor: 'var(--ios-separator)' }}>
                      <div>
                        <div className="text-sm font-medium" style={{ color: 'var(--ios-label)' }}>
                          Duplicate posts
                        </div>
                        <div className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                          {duplicateGroupCount > 0
                            ? `${duplicateGroupCount} duplicate ${duplicateGroupCount === 1 ? 'group' : 'groups'} found — merge keeps all tags & notes.`
                            : 'No duplicate bookmarks detected.'}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyAction !== null || duplicateGroupCount === 0}
                        onClick={async () => {
                          setBusyAction('dedupe');
                          try {
                            const merged = await onMergeAllDuplicates();
                            setNotice(`Merged ${merged} duplicate ${merged === 1 ? 'entry' : 'entries'}.`);
                          } catch {
                            setNotice('Could not finish merging duplicates. Please try again.');
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                        className="ios-btn-secondary px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 shrink-0 self-start sm:self-auto disabled:opacity-45"
                      >
                        <CopyCheck className="w-3.5 h-3.5" />
                        <span>Merge duplicates</span>
                      </button>
                    </div>
                  )}

                  {onRunIntegrityCheck && (
                    <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-medium" style={{ color: 'var(--ios-label)' }}>
                          Cache integrity check
                        </div>
                        <div className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                          Find missing cached previews and delete orphaned media files.
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={async () => {
                          setBusyAction('integrity');
                          try {
                            const res = await onRunIntegrityCheck();
                            setNotice(
                              res.missingCount === 0 && res.orphanCount === 0
                                ? 'Everything looks clean — no missing or orphaned files.'
                                : `Fixed ${res.missingCount} missing status(es) and cleaned ${res.orphanCount} orphan file(s) (${formatBytes(res.freedBytes)} freed).`
                            );
                            await refreshStats();
                          } catch {
                            setNotice('Integrity check encountered an error. Please try again.');
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                        className="ios-btn-tinted px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 shrink-0 self-start sm:self-auto disabled:opacity-45"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        <span>Check &amp; repair</span>
                      </button>
                    </div>
                  )}
                </IosInsetGroup>
              )}

              <IosInsetGroup title="Danger Zone">
                <div className="px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--ios-red)' }}>
                      <ShieldAlert className="w-4 h-4" />
                      <span>Reset library</span>
                    </div>
                    <div className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                      Remove all saved posts, collections, and cached previews from this browser.
                    </div>
                  </div>
                  {!confirmWipe ? (
                    <button
                      type="button"
                      onClick={() => setConfirmWipe(true)}
                      className="px-4 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto"
                      style={{ backgroundColor: 'var(--ios-red-tint)', color: 'var(--ios-red)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Reset Library</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      <span className="text-xs font-medium flex items-center gap-1" style={{ color: 'var(--ios-red)' }}>
                        <AlertTriangle className="w-3.5 h-3.5" /> Are you sure?
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleWipeAll()}
                        className="px-3.5 py-2 min-h-[36px] rounded-[10px] text-xs font-semibold text-white whitespace-nowrap"
                        style={{ backgroundColor: 'var(--ios-red)' }}
                      >
                        Delete Everything
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmWipe(false)}
                        className="ios-btn-secondary px-3.5 py-2 min-h-[36px] rounded-[10px] text-xs font-medium whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </IosInsetGroup>
            </div>
          )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};
