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
  computeBackupSizeEstimate,
  DEFAULT_FULL_BACKUP_SCOPE,
  FullBackupMediaMetaInput,
  FullBackupProgress,
  FullBackupScopeOptions,
  isZipFile,
  LastFullBackupMeta,
} from '../../utils/fullBackupArchive';
import { PWAInstallButton } from '../../components/pwa/PWAInstallButton';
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
  Bell,
  FolderArchive,
  X,
  RefreshCw,
  Film,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

export type SettingsTab = 'general' | 'import' | 'downloads' | 'storage' | 'maintenance';

interface StorageViewProps {
  settings: StorageSettings;
  mediaSnapshot?: MediaQueueSnapshot;
  posts?: Post[];
  onAttachManualMedia?: (postId: string, file: File) => Promise<void>;
  onMarkDeleted?: (postId: string) => Promise<void> | void;
  onDeletePosts?: (postIds: string[]) => Promise<void> | void;
  theme: IosTheme;
  onChangeTheme: (next: IosTheme) => void;
  onUpdateSettings: (next: Partial<StorageSettings>) => void;
  onCacheCleared: () => void;
  onDeleteAllData: () => Promise<void>;
  onExportBackup: () => void;
  onExportFullBackupZip?: (scope?: FullBackupScopeOptions) => void;
  onCancelFullBackup?: () => void;
  fullBackupProgress?: FullBackupProgress | null;
  lastFullBackupMeta?: LastFullBackupMeta | null;
  onFetchMissingMedia?: () => Promise<number>;
  onCacheReelVideos?: () => Promise<number>;
  onExportCsv?: () => void;
  onExportMarkdownZip?: () => void;
  onExportHtmlGallery?: () => void;
  duplicateGroupCount?: number;
  onMergeAllDuplicates?: () => Promise<number>;
  onRunIntegrityCheck?: () => Promise<{ missingCount: number; orphanCount: number; freedBytes: number }>;
  onPreviewBackupRestore?: (rawJson: string) => BackupRestorePreview | null;
  onPreviewFullBackupZip?: (file: File) => Promise<BackupRestorePreview | null>;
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
  { id: 'import', label: 'Import', icon: UploadCloud },
  { id: 'downloads', label: 'Downloads', icon: Download },
  { id: 'storage', label: 'Storage', icon: HardDrive },
  { id: 'maintenance', label: 'Cleanup', icon: Wrench },
];

export const StorageView: React.FC<StorageViewProps> = ({
  settings,
  mediaSnapshot,
  posts,
  onAttachManualMedia,
  onMarkDeleted,
  onDeletePosts,
  theme,
  onChangeTheme,
  onUpdateSettings,
  onCacheCleared,
  onDeleteAllData,
  onExportBackup,
  onExportFullBackupZip,
  onCancelFullBackup,
  fullBackupProgress = null,
  lastFullBackupMeta = null,
  onFetchMissingMedia,
  onCacheReelVideos,
  onExportCsv,
  onExportMarkdownZip,
  onExportHtmlGallery,
  duplicateGroupCount = 0,
  onMergeAllDuplicates,
  onRunIntegrityCheck,
  onPreviewBackupRestore,
  onPreviewFullBackupZip,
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
  const [mediaMetaList, setMediaMetaList] = useState<FullBackupMediaMetaInput[]>([]);
  const [showBackupOptions, setShowBackupOptions] = useState(false);
  const [backupScope, setBackupScope] = useState<Required<FullBackupScopeOptions>>({
    ...DEFAULT_FULL_BACKUP_SCOPE,
  });
  const [isDraggingBackup, setIsDraggingBackup] = useState(false);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  const liveSnap = mediaSnapshot || mediaPipeline.getSnapshot();

  const refreshStats = async () => {
    const [s, meta] = await Promise.all([
      localDb.getStorageStats(),
      localDb.listMediaBlobsMeta({ includeAvatars: true }).catch(() => []),
    ]);
    setStats(s);
    setMediaMetaList(meta);
  };

  useEffect(() => {
    void refreshStats();
  }, []);

  const backupEstimate = React.useMemo(
    () => computeBackupSizeEstimate(mediaMetaList, backupScope),
    [mediaMetaList, backupScope]
  );

  const backupReadiness = React.useMemo(() => {
    const list = posts || [];
    let cached = 0;
    let missing = 0;
    let unavailable = 0;
    let reelsNoMp4 = 0;
    for (const p of list) {
      if (p.mediaStatus === 'cached') cached += 1;
      else if (p.mediaStatus === 'not_available') unavailable += 1;
      else missing += 1;
      if ((p.isReel || p.mediaType === 'video') && !p.hasVideoCache && p.mediaStatus !== 'not_available') {
        reelsNoMp4 += 1;
      }
    }
    return { total: list.length, cached, missing, unavailable, reelsNoMp4 };
  }, [posts]);

  const handleRestoreFileSelected = async (file: File) => {
    try {
      if (isZipFile(file)) {
        if (!onPreviewFullBackupZip) {
          setNotice('Full ZIP restore is not available right now.');
          return;
        }
        setBusyAction('inspect-zip');
        const prev = await onPreviewFullBackupZip(file);
        if (!prev) {
          setNotice('That ZIP file is not a valid InstaSorter backup.');
          return;
        }
        if (onOpenDiffModal) {
          onOpenDiffModal(prev, file.name);
          return;
        }
        setRestorePreview(prev);
        setConfirmReplace(false);
        return;
      }
      if (!onPreviewBackupRestore) {
        setNotice('JSON restore is not available right now.');
        return;
      }
      const raw = await file.text();
      const prev = onPreviewBackupRestore(raw);
      if (!prev) {
        setNotice('That file is not a valid backup.');
        return;
      }
      if (onOpenDiffModal) {
        onOpenDiffModal(prev, file.name);
        return;
      }
      setRestorePreview(prev);
      setConfirmReplace(false);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setNotice('Could not read the selected backup file.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearImages = async () => {
    setBusyAction('clear');
    try {
      const res = await localDb.clearMediaCache({ preservePinned: true });
      setNotice(
        `Freed ${formatBytes(res.freedBytes)} by removing ${res.removedCount} saved photos. Your links, captions, tags, and collections are completely safe.`
      );
      onCacheCleared();
      await refreshStats();
    } catch {
      setNotice('Could not clear saved photos. Please try again.');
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
          ? 'Your browser will now keep your offline posts protected.'
          : 'Your browser kept its default cleanup rules — remember to save a backup now and then.'
      );
      await refreshStats();
    } catch {
      setNotice('This option is not supported by your browser.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleEnforceLimit = async () => {
    if (!settings.maxCacheBytes || settings.maxCacheBytes <= 0) {
      setNotice('Storage limit is set to Unlimited — nothing was removed.');
      return;
    }
    setBusyAction('lru');
    try {
      const res = await localDb.enforceCacheLimit(settings.maxCacheBytes);
      setNotice(
        `Removed ${res.evictedCount} older saved ${res.evictedCount === 1 ? 'file' : 'files'} (${formatBytes(res.evictedBytes)} freed).`
      );
      onCacheCleared();
      await refreshStats();
    } catch {
      setNotice('Could not free up space. Please try again.');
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
    <div className="w-full max-w-[1040px] mx-auto space-y-4">
      {/* Mobile Horizontal Scrollable Tab Strip */}
      <div className="lg:hidden overflow-x-auto no-scrollbar -mx-1 px-1">
        <IosSegmentedControl<SettingsTab>
          value={activeTab}
          onChange={setActiveTab}
          ariaLabel="Settings section"
          compact
          options={visibleNavItems.map(item => ({
            id: item.id,
            label: item.label,
          }))}
        />
      </div>

      {/* Desktop Centered Two-Column Settings Hub */}
      <div className="grid grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)] gap-5 lg:gap-8 items-start">
        <nav
          aria-label="Settings categories"
          className="hidden lg:flex flex-col gap-1 sticky top-[68px]"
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
                  className="relative w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[10px] text-[13.5px] text-left transition-colors duration-200 hover:bg-[var(--ios-fill)] active:scale-[0.98]"
                  style={{
                    color: active ? 'var(--ios-label)' : 'var(--ios-secondary-label)',
                    fontWeight: active ? 600 : 500,
                  }}
                >
                  {active && (
                    <motion.span
                      layoutId="settings-nav-active"
                      transition={SPRING_SNAPPY}
                      className="absolute inset-0 rounded-[10px] pointer-events-none"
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
                  subtitle="Switch between light and dark mode"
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
                  label="Default view"
                  subtitle="How your posts open first"
                  trailing={
                    <IosSegmentedControl<LayoutMode>
                      value={settings.defaultLayout || 'grid'}
                      onChange={next => onUpdateSettings({ defaultLayout: next })}
                      ariaLabel="Default view"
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
                  label="Spacing"
                  subtitle="Comfortable or tighter layout"
                  trailing={
                    <IosSegmentedControl<'comfortable' | 'compact'>
                      value={settings.density || 'comfortable'}
                      onChange={next => onUpdateSettings({ density: next })}
                      ariaLabel="Spacing"
                      compact
                      options={[
                        { id: 'comfortable', label: 'Regular' },
                        { id: 'compact', label: 'Compact' },
                      ]}
                    />
                  }
                />
                <IosListRow
                  label="Dark style"
                  subtitle="Pure black or soft dark gray"
                  trailing={
                    <IosSegmentedControl<'oled' | 'charcoal'>
                      value={settings.darkSurface || 'oled'}
                      onChange={next => onUpdateSettings({ darkSurface: next })}
                      ariaLabel="Dark style"
                      compact
                      options={[
                        { id: 'oled', label: 'Black' },
                        { id: 'charcoal', label: 'Gray' },
                      ]}
                    />
                  }
                />
                <IosListRow
                  label="Accent color"
                  subtitle="Used for active buttons and highlights"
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
                  subtitle="Turn off extra animations"
                  trailing={
                    <IosSwitch
                      checked={Boolean(settings.reducedMotion)}
                      onChange={checked => onUpdateSettings({ reducedMotion: checked })}
                      ariaLabel="Reduce motion"
                    />
                  }
                />
              </IosInsetGroup>

              <IosInsetGroup title="Media & Playback">
                <IosListRow
                  label="Save data on videos"
                  subtitle="Show video covers first and download only when played"
                  trailing={
                    <IosSwitch
                      checked={settings.lazyVideoCaching ?? true}
                      onChange={checked =>
                        onUpdateSettings({
                          lazyVideoCaching: checked,
                          ...(checked ? {} : { downloadVideos: true }),
                        })
                      }
                      ariaLabel="Save data on videos"
                    />
                  }
                />
                <IosListRow
                  label="Hover video preview"
                  subtitle="Play silent previews when hovering saved Reels"
                  trailing={
                    <IosSwitch
                      checked={settings.hoverVideoPreview ?? true}
                      onChange={checked => onUpdateSettings({ hoverVideoPreview: checked })}
                      ariaLabel="Hover video preview"
                    />
                  }
                />
                <IosListRow
                  label="Lighter grid previews"
                  subtitle="Use smaller images in grids for smoother scrolling"
                  trailing={
                    <IosSwitch
                      checked={settings.generateGridThumbs ?? true}
                      onChange={checked => onUpdateSettings({ generateGridThumbs: checked })}
                      ariaLabel="Lighter grid previews"
                    />
                  }
                />
                <IosListRow
                  label="Start videos muted"
                  subtitle="Keep sound off until you tap unmute"
                  trailing={
                    <IosSwitch
                      checked={Boolean(settings.videoMutedDefault)}
                      onChange={checked => onUpdateSettings({ videoMutedDefault: checked })}
                      ariaLabel="Start videos muted"
                    />
                  }
                />
                <IosListRow
                  label="Playback speed"
                  subtitle="Default speed for Reels"
                  trailing={
                    <IosSegmentedControl<'0.75' | '1' | '1.25' | '1.5' | '2'>
                      value={String(settings.videoPlaybackRate ?? 1) as '0.75' | '1' | '1.25' | '1.5' | '2'}
                      onChange={v => onUpdateSettings({ videoPlaybackRate: Number(v) })}
                      ariaLabel="Playback speed"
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
                  label="Auto-play next Reel"
                  subtitle="Move to the next video when one finishes"
                  trailing={
                    <IosSwitch
                      checked={Boolean(settings.videoAutoAdvance)}
                      onChange={checked => onUpdateSettings({ videoAutoAdvance: checked })}
                      ariaLabel="Auto-play next Reel"
                    />
                  }
                />
              </IosInsetGroup>

              <IosInsetGroup title="Auto-organize">
                <IosListRow
                  label="Auto-file posts by tags"
                  subtitle="Keep posts saved in matching collection folders based on their tags"
                  trailing={
                    <IosSwitch
                      checked={settings.autoOrganizeByTags !== false}
                      onChange={checked => onUpdateSettings({ autoOrganizeByTags: checked })}
                      ariaLabel="Auto-file posts into collection folders by tags"
                    />
                  }
                />
                {onOpenAutoRules && (
                  <IosListRow
                    label="Tag & folder rules"
                    subtitle={
                      autoRulesCount > 0
                        ? `${autoRulesCount} active ${autoRulesCount === 1 ? 'rule' : 'rules'} for new saves`
                        : 'Automatically sort new posts by creator or keyword'
                    }
                    icon={<Wand2 className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />}
                    onClick={onOpenAutoRules}
                    trailing={
                      <span className="text-xs font-semibold" style={{ color: 'var(--ios-blue)' }}>
                        Manage
                      </span>
                    }
                  />
                )}
                {duplicateGroupCount > 0 && onMergeAllDuplicates && (
                    <IosListRow
                      label="Duplicate posts found"
                      subtitle={`${duplicateGroupCount} repeated ${duplicateGroupCount === 1 ? 'post' : 'posts'} ready to merge safely`}
                      icon={<CopyCheck className="w-4 h-4" style={{ color: 'var(--ios-orange)' }} />}
                      onClick={() => setActiveTab('maintenance')}
                      trailing={
                        <span className="text-xs font-semibold" style={{ color: 'var(--ios-orange)' }}>
                          Review
                        </span>
                      }
                    />
                  )}
              </IosInsetGroup>

              <IosInsetGroup title="Safe Daily Reminder">
                <IosListRow
                  label="Remind me to run a small batch"
                  subtitle="Once per day, only when unavailable posts are waiting and cooldown is clear"
                  icon={<Bell className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />}
                  trailing={
                    <IosSwitch
                      checked={Boolean(settings.dailyHelperReminder)}
                      onChange={checked => onUpdateSettings({ dailyHelperReminder: checked })}
                      ariaLabel="Daily safe sync reminder"
                    />
                  }
                />
                {settings.dailyHelperReminder && typeof window !== 'undefined' && 'Notification' in window && (
                  <IosListRow
                    label="Browser notification"
                    subtitle="Also send a gentle desktop or phone alert when allowed"
                    trailing={
                      <IosSwitch
                        checked={Boolean(settings.dailyHelperReminderNotifications)}
                        onChange={async checked => {
                          if (checked && Notification.permission === 'default') {
                            const perm = await Notification.requestPermission().catch(() => 'denied');
                            onUpdateSettings({ dailyHelperReminderNotifications: perm === 'granted' });
                            return;
                          }
                          onUpdateSettings({
                            dailyHelperReminderNotifications:
                              checked && Notification.permission === 'granted',
                          });
                        }}
                        ariaLabel="Browser notification for daily sync reminder"
                      />
                    }
                  />
                )}
              </IosInsetGroup>

              {instagramAccountNode}

              <PWAInstallButton />

              {importViewNode && (
                <IosInsetGroup title="Posts">
                  <IosListRow
                    label="Import posts"
                    subtitle="Add saved posts from a file, links, or folder"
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
              onMarkDeleted={onMarkDeleted}
              onDeletePosts={onDeletePosts}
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
                      Used on this device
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
                    <span>· Details {stats ? formatBytes(stats.metadataUsageBytes) : '—'}</span>
                  </div>
                </div>

                <div className="px-4 py-3.5 space-y-2.5" style={{ borderColor: 'var(--ios-separator)' }}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium" style={{ color: 'var(--ios-label)' }}>
                      Storage limit
                    </span>
                    <span className="font-mono tabular-nums font-semibold" style={{ color: 'var(--ios-blue)' }}>
                      {isUnlimited
                        ? 'Unlimited'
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
                      Clean up old
                    </button>
                  </div>
                </div>

                <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3" style={{ borderColor: 'var(--ios-separator)' }}>
                  <div>
                    <div className="text-sm font-medium" style={{ color: 'var(--ios-label)' }}>
                      Clear saved photos
                    </div>
                    <div className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                      Frees space while keeping all your links, captions, tags, and collections.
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

                <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3" style={{ borderColor: 'var(--ios-separator)' }}>
                  <div>
                    <div className="text-sm font-medium" style={{ color: 'var(--ios-label)' }}>
                      Protect offline saves
                    </div>
                    <div className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                      Ask your browser not to automatically clear saved posts.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRequestPersistence()}
                    disabled={busyAction !== null}
                    className="ios-btn-tinted px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 shrink-0 self-start sm:self-auto"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Protect</span>
                  </button>
                </div>
              </IosInsetGroup>

              {driveSyncNode}

              <IosInsetGroup title="Backup & Restore">
                <div
                  className={`px-4 py-4 space-y-3.5 transition-colors rounded-t-[12px] ${
                    isDraggingBackup ? 'ring-2 ring-inset ring-[var(--ios-blue)]' : ''
                  }`}
                  style={{
                    borderColor: 'var(--ios-separator)',
                    backgroundColor: isDraggingBackup ? 'var(--ios-blue-tint)' : undefined,
                  }}
                  onDragOver={e => {
                    if (!onRestoreBackup) return;
                    e.preventDefault();
                    setIsDraggingBackup(true);
                  }}
                  onDragLeave={e => {
                    if (e.currentTarget === e.target) setIsDraggingBackup(false);
                  }}
                  onDrop={e => {
                    if (!onRestoreBackup) return;
                    e.preventDefault();
                    setIsDraggingBackup(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) void handleRestoreFileSelected(file);
                  }}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-medium" style={{ color: 'var(--ios-label)' }}>
                        Export your library
                      </div>
                      <div className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                        {lastFullBackupMeta
                          ? `Last full backup: ${new Date(lastFullBackupMeta.exportedAt).toLocaleDateString()} · ${lastFullBackupMeta.postCount.toLocaleString()} posts · ${lastFullBackupMeta.mediaCount.toLocaleString()} media (${formatBytes(lastFullBackupMeta.archiveBytes)})`
                          : settings.lastBackupAt
                          ? `Last backup: ${new Date(settings.lastBackupAt).toLocaleDateString()} (${Math.max(
                              0,
                              Math.floor((Date.now() - settings.lastBackupAt) / 86400000)
                            )}d ago)`
                          : 'Download an unencrypted archive or drop a .zip / .json file here to restore.'}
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

                  {/* Pre-Backup Media Readiness Strip */}
                  {backupReadiness.total > 0 && (onFetchMissingMedia || onCacheReelVideos) && (
                    <div
                      className="rounded-[12px] p-3 space-y-2.5 border"
                      style={{
                        backgroundColor: 'var(--ios-fill-secondary)',
                        borderColor: 'var(--ios-separator)',
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                        <span className="font-semibold" style={{ color: 'var(--ios-label)' }}>
                          Media readiness for backup
                        </span>
                        <span style={{ color: 'var(--ios-secondary-label)' }}>
                          {backupReadiness.cached.toLocaleString()} saved
                          {backupReadiness.missing > 0 ? ` · ${backupReadiness.missing.toLocaleString()} pending/missing` : ''}
                          {backupReadiness.reelsNoMp4 > 0 ? ` · ${backupReadiness.reelsNoMp4.toLocaleString()} Reels cover-only` : ''}
                          {backupReadiness.unavailable > 0 ? ` · ${backupReadiness.unavailable.toLocaleString()} unavailable` : ''}
                        </span>
                      </div>
                      {(backupReadiness.missing > 0 || backupReadiness.reelsNoMp4 > 0) && (
                        <div className="flex flex-wrap items-center gap-2">
                          {backupReadiness.missing > 0 && onFetchMissingMedia && (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={async () => {
                                setBusyAction('fetch-missing');
                                try {
                                  const queued = await onFetchMissingMedia();
                                  setNotice(
                                    queued > 0
                                      ? `Queued ${queued.toLocaleString()} posts to fetch missing media before backing up.`
                                      : 'All fetchable posts already have offline media.'
                                  );
                                } finally {
                                  setBusyAction(null);
                                }
                              }}
                              className="ios-btn-tinted px-3 py-1.5 rounded-[9px] text-[11px] font-semibold flex items-center gap-1.5 disabled:opacity-50"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>Fetch missing media ({backupReadiness.missing.toLocaleString()})</span>
                            </button>
                          )}
                          {backupReadiness.reelsNoMp4 > 0 && onCacheReelVideos && (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={async () => {
                                setBusyAction('cache-reels');
                                try {
                                  const queued = await onCacheReelVideos();
                                  setNotice(
                                    queued > 0
                                      ? `Queued ${queued.toLocaleString()} Reel videos (MP4) to download.`
                                      : 'All fetchable Reel videos are already cached.'
                                  );
                                } finally {
                                  setBusyAction(null);
                                }
                              }}
                              className="ios-btn-secondary px-3 py-1.5 rounded-[9px] text-[11px] font-semibold flex items-center gap-1.5 disabled:opacity-50"
                            >
                              <Film className="w-3 h-3" />
                              <span>Cache Reel videos ({backupReadiness.reelsNoMp4.toLocaleString()})</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Collapsible Full Backup Scope Options */}
                  {onExportFullBackupZip && (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => setShowBackupOptions(v => !v)}
                        className="flex items-center gap-1.5 text-[11.5px] font-semibold"
                        style={{ color: 'var(--ios-blue)' }}
                      >
                        {showBackupOptions ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        <span>
                          Backup options · Est. {formatBytes(backupEstimate.totalBytes)} ({backupEstimate.totalCount.toLocaleString()} files)
                        </span>
                      </button>
                      {showBackupOptions && (
                        <div
                          className="rounded-[12px] p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs border"
                          style={{
                            backgroundColor: 'var(--ios-fill-secondary)',
                            borderColor: 'var(--ios-separator)',
                          }}
                        >
                          <label className="flex items-center justify-between gap-2 cursor-pointer">
                            <span style={{ color: 'var(--ios-label)' }}>Include videos (MP4)</span>
                            <input
                              type="checkbox"
                              checked={backupScope.includeVideos}
                              onChange={e => setBackupScope(prev => ({ ...prev, includeVideos: e.target.checked }))}
                              className="accent-[var(--ios-blue)]"
                            />
                          </label>
                          <label className="flex items-center justify-between gap-2 cursor-pointer">
                            <span style={{ color: 'var(--ios-label)' }}>Include thumbnails &amp; posters</span>
                            <input
                              type="checkbox"
                              checked={backupScope.includeThumbs}
                              onChange={e => setBackupScope(prev => ({ ...prev, includeThumbs: e.target.checked }))}
                              className="accent-[var(--ios-blue)]"
                            />
                          </label>
                          <label className="flex items-center justify-between gap-2 cursor-pointer">
                            <span style={{ color: 'var(--ios-label)' }}>Include creator avatars</span>
                            <input
                              type="checkbox"
                              checked={backupScope.includeAvatars}
                              onChange={e => setBackupScope(prev => ({ ...prev, includeAvatars: e.target.checked }))}
                              className="accent-[var(--ios-blue)]"
                            />
                          </label>
                          <label className="flex items-center justify-between gap-2 cursor-pointer">
                            <span style={{ color: 'var(--ios-label)' }}>Include SHA-256 checksums</span>
                            <input
                              type="checkbox"
                              checked={backupScope.computeChecksums}
                              onChange={e => setBackupScope(prev => ({ ...prev, computeChecksums: e.target.checked }))}
                              className="accent-[var(--ios-blue)]"
                            />
                          </label>
                          <div className="sm:col-span-2 text-[11px] tabular-nums pt-1 border-t" style={{ borderColor: 'var(--ios-separator)', color: 'var(--ios-tertiary-label)' }}>
                            {backupEstimate.photoCount} photos ({formatBytes(backupEstimate.photoBytes)}) ·{' '}
                            {backupEstimate.videoCount} videos ({formatBytes(backupEstimate.videoBytes)}) ·{' '}
                            {backupEstimate.thumbCount} thumbs · {backupEstimate.slideCount} slides · {backupEstimate.avatarCount} avatars
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {onExportFullBackupZip && (
                      <button
                        type="button"
                        disabled={Boolean(fullBackupProgress)}
                        onClick={() => onExportFullBackupZip(backupScope)}
                        className="ios-btn-primary px-3.5 py-2.5 min-h-[42px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-55"
                      >
                        <FolderArchive className="w-3.5 h-3.5" />
                        <span>Full Backup (with Media)</span>
                      </button>
                    )}
                    {(onPreviewBackupRestore || onPreviewFullBackupZip) && onRestoreBackup && (
                      <label className="ios-btn-secondary px-3.5 py-2.5 min-h-[42px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Restore Backup (.zip / .json)</span>
                        <input
                          type="file"
                          accept=".zip,.json,application/zip,application/x-zip-compressed,application/json"
                          className="sr-only"
                          onChange={async e => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file) return;
                            await handleRestoreFileSelected(file);
                          }}
                        />
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={onExportBackup}
                      className={`${
                        onExportFullBackupZip ? 'ios-btn-secondary' : 'ios-btn-primary'
                      } px-3.5 py-2.5 min-h-[42px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap`}
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{onExportFullBackupZip ? 'Metadata Only (JSON)' : 'Save Backup'}</span>
                    </button>
                    {onExportCsv && (
                      <button
                        type="button"
                        onClick={onExportCsv}
                        className="ios-btn-secondary px-3.5 py-2.5 min-h-[42px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>Spreadsheet</span>
                      </button>
                    )}
                    {onExportMarkdownZip && (
                      <button
                        type="button"
                        onClick={onExportMarkdownZip}
                        className="ios-btn-secondary px-3.5 py-2.5 min-h-[42px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap"
                      >
                        <FileArchive className="w-3.5 h-3.5" />
                        <span>Notes Archive</span>
                      </button>
                    )}
                    {onExportHtmlGallery && (
                      <button
                        type="button"
                        onClick={onExportHtmlGallery}
                        className="ios-btn-secondary px-3.5 py-2.5 min-h-[42px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>Web Gallery</span>
                      </button>
                    )}
                  </div>

                  {isDraggingBackup && (
                    <div className="text-xs font-semibold text-center py-1" style={{ color: 'var(--ios-blue)' }}>
                      Drop your .zip or .json backup file to preview &amp; restore
                    </div>
                  )}

                  {fullBackupProgress && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="rounded-[12px] p-3 space-y-2 border"
                      style={{
                        backgroundColor: 'var(--ios-fill-secondary)',
                        borderColor: 'var(--ios-blue)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold" style={{ color: 'var(--ios-label)' }}>
                          {fullBackupProgress.phase === 'packing'
                            ? 'Packing unencrypted backup…'
                            : fullBackupProgress.phase === 'verifying'
                            ? 'Verifying checksums & restoring…'
                            : fullBackupProgress.phase === 'restoring'
                            ? 'Restoring saved media…'
                            : fullBackupProgress.phase === 'scanning'
                            ? 'Scanning saved media…'
                            : 'Finalizing backup…'}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono tabular-nums text-[11px]" style={{ color: 'var(--ios-secondary-label)' }}>
                            {fullBackupProgress.total > 0
                              ? `${fullBackupProgress.current}/${fullBackupProgress.total} · ${formatBytes(fullBackupProgress.bytesProcessed)}`
                              : formatBytes(fullBackupProgress.bytesProcessed)}
                          </span>
                          {onCancelFullBackup &&
                            (fullBackupProgress.phase === 'packing' ||
                              fullBackupProgress.phase === 'restoring' ||
                              fullBackupProgress.phase === 'verifying') && (
                              <button
                                type="button"
                                onClick={onCancelFullBackup}
                                aria-label="Cancel backup operation"
                                className="p-1 rounded-full hover:bg-[var(--ios-fill)]"
                                style={{ color: 'var(--ios-secondary-label)' }}
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                        </div>
                      </div>
                      <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ios-fill)' }}>
                        <div
                          className="h-full rounded-full transition-[width] duration-200"
                          style={{
                            backgroundColor: 'var(--ios-blue)',
                            width: `${
                              fullBackupProgress.total > 0
                                ? Math.min(100, Math.round((fullBackupProgress.current / fullBackupProgress.total) * 100))
                                : 15
                            }%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {busyAction === 'inspect-zip' && !fullBackupProgress && (
                    <div className="text-xs px-1" style={{ color: 'var(--ios-secondary-label)' }}>
                      Reading backup archive metadata…
                    </div>
                  )}

                  {!fullBackupProgress && stats && stats.cachedMediaBytes > 0 && onExportFullBackupZip && (
                    <div className="text-[11px] leading-relaxed" style={{ color: 'var(--ios-tertiary-label)' }}>
                      Organized unencrypted <span className="font-mono">.zip</span> with <span className="font-mono">posts/</span>,{' '}
                      <span className="font-mono">reels/</span>, <span className="font-mono">thumbnails/</span>,{' '}
                      <span className="font-mono">slides/</span>, <span className="font-mono">catalog.csv</span>, and{' '}
                      <span className="font-mono">metadata.json</span>.
                    </div>
                  )}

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
                  subtitle="Remind me if I haven't backed up recently"
                  trailing={
                    <IosSegmentedControl<'7' | '14' | '30' | '0'>
                      value={String(settings.backupReminderDays ?? 14) as '7' | '14' | '30' | '0'}
                      onChange={v => onUpdateSettings({ backupReminderDays: Number(v) })}
                      ariaLabel="Backup reminder"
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
            </div>
          )}

          {/* Tab 5: Cleanup */}
          {activeTab === 'maintenance' && (
            <div className="space-y-5">
              {(onMergeAllDuplicates || onRunIntegrityCheck || (safetySnapshotMeta && onRestoreSafetySnapshot)) && (
                <IosInsetGroup title="Cleanup Tools">
                  {safetySnapshotMeta && onRestoreSafetySnapshot && (
                    <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-medium" style={{ color: 'var(--ios-label)' }}>
                          Undo last change
                        </div>
                        <div className="text-xs tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                          Saved {new Date(safetySnapshotMeta.createdAt).toLocaleString()} ·{' '}
                          {safetySnapshotMeta.postCount.toLocaleString()} posts
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={async () => {
                          setBusyAction('restore-snapshot');
                          try {
                            await onRestoreSafetySnapshot();
                            setNotice('Your library was restored to the previous saved point.');
                            await refreshStats();
                          } catch {
                            setNotice('Could not restore right now. Please try again.');
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                        className="ios-btn-tinted px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 shrink-0 self-start sm:self-auto disabled:opacity-45"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Restore</span>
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
                            ? `${duplicateGroupCount} repeated ${duplicateGroupCount === 1 ? 'post' : 'posts'} found — merging keeps your tags & notes.`
                            : 'No duplicate posts found.'}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyAction !== null || duplicateGroupCount === 0}
                        onClick={async () => {
                          setBusyAction('dedupe');
                          try {
                            const merged = await onMergeAllDuplicates();
                            setNotice(`Merged ${merged} duplicate ${merged === 1 ? 'post' : 'posts'}.`);
                          } catch {
                            setNotice('Could not merge duplicates right now. Please try again.');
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
                          Fix missing files
                        </div>
                        <div className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                          Refresh missing previews and remove unused leftover files.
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
                                ? 'Everything looks clean.'
                                : `Fixed ${res.missingCount} missing ${res.missingCount === 1 ? 'post' : 'posts'} and removed ${res.orphanCount} unused ${res.orphanCount === 1 ? 'file' : 'files'} (${formatBytes(res.freedBytes)} freed).`
                            );
                            await refreshStats();
                          } catch {
                            setNotice('Could not finish checking files. Please try again.');
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                        className="ios-btn-tinted px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 shrink-0 self-start sm:self-auto disabled:opacity-45"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        <span>Check &amp; fix</span>
                      </button>
                    </div>
                  )}
                </IosInsetGroup>
              )}

              <IosInsetGroup title="Reset">
                <div className="px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--ios-red)' }}>
                      <ShieldAlert className="w-4 h-4" />
                      <span>Reset library</span>
                    </div>
                    <div className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                      Deletes all saved posts, collections, and photos from this device.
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
