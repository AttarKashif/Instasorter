import React, { useState, useEffect, useMemo } from 'react';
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
  BackupPresetId,
  buildPresetScope,
  computeBackupSizeEstimate,
  DEFAULT_SPLIT_VOLUME_BYTES,
  FullBackupMediaMetaInput,
  FullBackupProgress,
  FullBackupScopeOptions,
  isZipFile,
  LastFullBackupMeta,
} from '../../utils/fullBackupArchive';
import { PWAInstallButton } from '../../components/pwa/PWAInstallButton';
import {
  FolderSyncProgress,
  FolderSyncResult,
  isFolderSyncSupported,
} from '../../utils/folderSync';
import { loadLastDeltaSyncAt } from '../../utils/deltaSync';
import {
  COMPANION_PORT,
  CompanionHealth,
  downloadCompanionScript,
  pingLocalCompanion,
} from '../../utils/desktopCompanion';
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
  ChevronRight,
  Palette,
  PlayCircle,
  FolderTree,
  PlugZap,
  Archive,
  Search,
  FileJson,
  FolderSync,
  ArrowLeftRight,
  Monitor,
} from 'lucide-react';

export type SettingsTab =
  | 'general'
  | 'appearance'
  | 'playback'
  | 'organization'
  | 'import'
  | 'connections'
  | 'downloads'
  | 'storage'
  | 'backups'
  | 'maintenance';

type SectionId = Exclude<SettingsTab, 'general'>;

interface NavGroup {
  id: string;
  label: string;
  items: {
    id: SectionId;
    label: string;
    shortLabel: string;
    description: string;
    icon: React.ComponentType<{ className?: string }>;
  }[];
}

interface SearchableSetting {
  id: string;
  section: SectionId;
  sectionLabel: string;
  groupLabel: string;
  label: string;
  keywords: string;
}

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
  onSyncToFolder?: (
    onProgress?: (progress: FolderSyncProgress) => void,
    signal?: AbortSignal
  ) => Promise<FolderSyncResult>;
  onExportDeltaSync?: (full?: boolean) => { postCount: number; bytes: number };
  onImportDeltaSync?: (file: File) => Promise<{ addedCount: number; updatedCount: number }>;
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

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'preferences',
    label: 'Preferences',
    items: [
      {
        id: 'appearance',
        label: 'Appearance',
        shortLabel: 'Appearance',
        description: 'Customize theme, accent color, default layout, and motion.',
        icon: Palette,
      },
      {
        id: 'playback',
        label: 'Playback',
        shortLabel: 'Playback',
        description: 'Control video autoplay, audio defaults, speed, and data saving.',
        icon: PlayCircle,
      },
      {
        id: 'organization',
        label: 'Organization',
        shortLabel: 'Organize',
        description: 'Manage automatic folder filing, rules, and safe sync reminders.',
        icon: FolderTree,
      },
    ],
  },
  {
    id: 'library-sync',
    label: 'Library & Sync',
    items: [
      {
        id: 'import',
        label: 'Import',
        shortLabel: 'Import',
        description: 'Add saved posts from files, links, or exported archives.',
        icon: UploadCloud,
      },
      {
        id: 'connections',
        label: 'Connections',
        shortLabel: 'Connections',
        description: 'Browser Helper, Instagram account, Google Drive sync, and app install.',
        icon: PlugZap,
      },
      {
        id: 'downloads',
        label: 'Downloads',
        shortLabel: 'Downloads',
        description: 'Monitor queued media fetches, retries, and manual attachments.',
        icon: Download,
      },
    ],
  },
  {
    id: 'data-safety',
    label: 'Data & Safety',
    items: [
      {
        id: 'storage',
        label: 'Storage & Cache',
        shortLabel: 'Storage',
        description: 'Inspect local device space, set cache limits, and protect offline saves.',
        icon: HardDrive,
      },
      {
        id: 'backups',
        label: 'Backups & Export',
        shortLabel: 'Backups',
        description: 'Create unencrypted full archives, restore files, or export spreadsheets.',
        icon: Archive,
      },
      {
        id: 'maintenance',
        label: 'Cleanup & Reset',
        shortLabel: 'Cleanup',
        description: 'Undo recent changes, merge duplicates, fix missing files, or reset data.',
        icon: Wrench,
      },
    ],
  },
];

const SEARCH_INDEX: SearchableSetting[] = [
  { id: 'theme', section: 'appearance', sectionLabel: 'Appearance', groupLabel: 'Theme & Color', label: 'Theme (Light / Dark)', keywords: 'light dark mode appearance' },
  { id: 'dark-style', section: 'appearance', sectionLabel: 'Appearance', groupLabel: 'Theme & Color', label: 'Dark style (Black / Gray)', keywords: 'oled charcoal pure black surface' },
  { id: 'accent', section: 'appearance', sectionLabel: 'Appearance', groupLabel: 'Theme & Color', label: 'Accent color', keywords: 'blue rose violet emerald amber highlight' },
  { id: 'default-view', section: 'appearance', sectionLabel: 'Appearance', groupLabel: 'Layout & Motion', label: 'Default view (Grid / Feed / List)', keywords: 'layout open posts' },
  { id: 'spacing', section: 'appearance', sectionLabel: 'Appearance', groupLabel: 'Layout & Motion', label: 'Spacing density', keywords: 'compact regular comfortable padding' },
  { id: 'motion', section: 'appearance', sectionLabel: 'Appearance', groupLabel: 'Layout & Motion', label: 'Reduce motion', keywords: 'animations accessibility transitions' },

  { id: 'muted', section: 'playback', sectionLabel: 'Playback', groupLabel: 'Video & Sound', label: 'Start videos muted', keywords: 'audio sound unmute volume reels' },
  { id: 'speed', section: 'playback', sectionLabel: 'Playback', groupLabel: 'Video & Sound', label: 'Playback speed', keywords: '0.75x 1x 1.25x 1.5x 2x rate' },
  { id: 'auto-advance', section: 'playback', sectionLabel: 'Playback', groupLabel: 'Video & Sound', label: 'Auto-play next Reel', keywords: 'advance continuous scroll video' },
  { id: 'lazy-video', section: 'playback', sectionLabel: 'Playback', groupLabel: 'Bandwidth & Previews', label: 'Save data on videos', keywords: 'lazy cache cover download' },
  { id: 'hover-preview', section: 'playback', sectionLabel: 'Playback', groupLabel: 'Bandwidth & Previews', label: 'Hover video preview', keywords: 'silent preview mouseover reels' },
  { id: 'grid-thumbs', section: 'playback', sectionLabel: 'Playback', groupLabel: 'Bandwidth & Previews', label: 'Lighter grid previews', keywords: 'thumbnails performance scroll' },

  { id: 'auto-file', section: 'organization', sectionLabel: 'Organization', groupLabel: 'Auto-organize', label: 'Auto-file posts by tags', keywords: 'collections folders category sort' },
  { id: 'auto-rules', section: 'organization', sectionLabel: 'Organization', groupLabel: 'Auto-organize', label: 'Tag & folder rules', keywords: 'keyword creator rules preset' },
  { id: 'daily-reminder', section: 'organization', sectionLabel: 'Organization', groupLabel: 'Safe Daily Reminder', label: 'Remind me to run a small batch', keywords: 'daily helper notification sync alert' },

  { id: 'import', section: 'import', sectionLabel: 'Import', groupLabel: 'Import Posts', label: 'Import posts from file or links', keywords: 'upload json folder html' },
  { id: 'helper', section: 'connections', sectionLabel: 'Connections', groupLabel: 'External Accounts', label: 'Browser Helper & Instagram account', keywords: 'extension login connect session sync' },
  { id: 'drive', section: 'connections', sectionLabel: 'Connections', groupLabel: 'Cloud Sync', label: 'Google Drive sync', keywords: 'cloud backup oauth auto sync' },
  { id: 'pwa', section: 'connections', sectionLabel: 'Connections', groupLabel: 'App', label: 'Install app (PWA)', keywords: 'desktop home screen offline' },
  { id: 'delta-sync', section: 'connections', sectionLabel: 'Connections', groupLabel: 'Cross-Device Delta Sync', label: 'Cross-Device Delta Sync (metadata JSON)', keywords: 'phone laptop sync merge delta lightweight' },
  { id: 'companion', section: 'connections', sectionLabel: 'Connections', groupLabel: 'Local Desktop Companion', label: 'Local Desktop Companion (Node script)', keywords: 'unlimited disk storage localhost 47621 node' },
  { id: 'downloads', section: 'downloads', sectionLabel: 'Downloads', groupLabel: 'Media Queue', label: 'Download queue & retries', keywords: 'pending failed attach manual media' },

  { id: 'storage-usage', section: 'storage', sectionLabel: 'Storage & Cache', groupLabel: 'Device Storage', label: 'Used on this device & storage limit', keywords: 'quota cache mb gb unlimited' },
  { id: 'clear-photos', section: 'storage', sectionLabel: 'Storage & Cache', groupLabel: 'Offline Protection', label: 'Clear saved photos', keywords: 'free space delete cache' },
  { id: 'persist', section: 'storage', sectionLabel: 'Storage & Cache', groupLabel: 'Offline Protection', label: 'Protect offline saves', keywords: 'persistent storage browser eviction' },

  { id: 'full-backup', section: 'backups', sectionLabel: 'Backups & Export', groupLabel: 'Full Archive & Restore', label: 'Full Backup (with Media) & Restore', keywords: 'zip unencrypted sha256 archive drop' },
  { id: 'folder-sync', section: 'backups', sectionLabel: 'Backups & Export', groupLabel: 'Direct Folder Sync', label: 'Direct Folder Sync (incremental disk backup)', keywords: 'directory picker folder disk incremental' },
  { id: 'export-json', section: 'backups', sectionLabel: 'Backups & Export', groupLabel: 'Other Export Formats', label: 'Metadata Only (JSON)', keywords: 'export backup json' },
  { id: 'export-csv', section: 'backups', sectionLabel: 'Backups & Export', groupLabel: 'Other Export Formats', label: 'Spreadsheet (CSV)', keywords: 'excel table export' },
  { id: 'export-md', section: 'backups', sectionLabel: 'Backups & Export', groupLabel: 'Other Export Formats', label: 'Notes Archive (Markdown ZIP)', keywords: 'obsidian notion markdown' },
  { id: 'export-html', section: 'backups', sectionLabel: 'Backups & Export', groupLabel: 'Other Export Formats', label: 'Web Gallery (HTML)', keywords: 'offline webpage browser' },
  { id: 'backup-reminder', section: 'backups', sectionLabel: 'Backups & Export', groupLabel: 'Backup Schedule', label: 'Backup reminder interval', keywords: '7d 14d 30d overdue' },

  { id: 'snapshot', section: 'maintenance', sectionLabel: 'Cleanup & Reset', groupLabel: 'Library Maintenance', label: 'Undo last change', keywords: 'safety snapshot restore revert' },
  { id: 'duplicates', section: 'maintenance', sectionLabel: 'Cleanup & Reset', groupLabel: 'Library Maintenance', label: 'Duplicate posts', keywords: 'merge repeated dedupe' },
  { id: 'integrity', section: 'maintenance', sectionLabel: 'Cleanup & Reset', groupLabel: 'Library Maintenance', label: 'Fix missing files', keywords: 'orphan check repair integrity' },
  { id: 'reset', section: 'maintenance', sectionLabel: 'Cleanup & Reset', groupLabel: 'Reset Library', label: 'Reset library & delete everything', keywords: 'wipe clear all danger' },
];

const normalizeTab = (tab?: SettingsTab, defaultShowAdvanced?: boolean): SectionId => {
  if (!tab) return defaultShowAdvanced ? 'downloads' : 'appearance';
  if (tab === 'general') return 'appearance';
  return tab;
};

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
  onSyncToFolder,
  onExportDeltaSync,
  onImportDeltaSync,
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
  const [activeTab, setActiveTab] = useState<SectionId>(() =>
    normalizeTab(initialTab, defaultShowAdvanced)
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [restorePreview, setRestorePreview] = useState<BackupRestorePreview | null>(null);
  const [mediaMetaList, setMediaMetaList] = useState<FullBackupMediaMetaInput[]>([]);
  const [showBackupOptions, setShowBackupOptions] = useState(false);
  const [backupPreset, setBackupPreset] = useState<BackupPresetId>('lite');
  const [backupScope, setBackupScope] = useState<FullBackupScopeOptions>(() =>
    buildPresetScope('lite', lastFullBackupMeta?.exportedAt || settings.lastBackupAt, DEFAULT_SPLIT_VOLUME_BYTES)
  );
  const [isDraggingBackup, setIsDraggingBackup] = useState(false);
  const [folderSyncProgress, setFolderSyncProgress] = useState<FolderSyncProgress | null>(null);
  const folderSyncAbortRef = React.useRef<AbortController | null>(null);
  const [lastDeltaAt, setLastDeltaAt] = useState<number>(() => loadLastDeltaSyncAt());
  const [companionHealth, setCompanionHealth] = useState<CompanionHealth | null>(null);
  const [checkingCompanion, setCheckingCompanion] = useState(false);
  const folderSyncSupported = useMemo(() => isFolderSyncSupported(), []);

  useEffect(() => {
    if (initialTab) setActiveTab(normalizeTab(initialTab));
  }, [initialTab]);

  const liveSnap = mediaSnapshot || mediaPipeline.getSnapshot();
  const activeQueueCount = liveSnap.pending + liveSnap.downloading;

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

  const favoritePostIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of posts || []) {
      if (p.isFavorite) ids.add(p.id);
    }
    return ids;
  }, [posts]);

  const lastBackupEpoch = lastFullBackupMeta?.exportedAt || settings.lastBackupAt || 0;

  const backupEstimate = useMemo(
    () => computeBackupSizeEstimate(mediaMetaList, backupScope, favoritePostIds),
    [mediaMetaList, backupScope, favoritePostIds]
  );

  const fullLibraryEstimate = useMemo(
    () => computeBackupSizeEstimate(mediaMetaList, buildPresetScope('full', 0, 0), favoritePostIds),
    [mediaMetaList, favoritePostIds]
  );

  const presetEstimates = useMemo(() => {
    return {
      lite: computeBackupSizeEstimate(mediaMetaList, buildPresetScope('lite', lastBackupEpoch, backupScope.maxVolumeBytes), favoritePostIds),
      favorites: computeBackupSizeEstimate(mediaMetaList, buildPresetScope('favorites', lastBackupEpoch, backupScope.maxVolumeBytes), favoritePostIds),
      incremental: computeBackupSizeEstimate(mediaMetaList, buildPresetScope('incremental', lastBackupEpoch, backupScope.maxVolumeBytes), favoritePostIds),
      full: fullLibraryEstimate,
    };
  }, [mediaMetaList, lastBackupEpoch, backupScope.maxVolumeBytes, favoritePostIds, fullLibraryEstimate]);

  const selectBackupPreset = (preset: BackupPresetId) => {
    setBackupPreset(preset);
    setBackupScope(
      buildPresetScope(
        preset,
        lastBackupEpoch,
        backupScope.maxVolumeBytes ?? DEFAULT_SPLIT_VOLUME_BYTES
      )
    );
  };

  const savedVsFullBytes = Math.max(0, fullLibraryEstimate.totalBytes - backupEstimate.totalBytes);

  const backupReadiness = useMemo(() => {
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

  const isBackupDue = Boolean(
    settings.backupReminderDays &&
      settings.backupReminderDays > 0 &&
      (!settings.lastBackupAt ||
        Date.now() - settings.lastBackupAt > settings.backupReminderDays * 86400000)
  );

  const visibleGroups = useMemo(() => {
    return NAV_GROUPS.map(group => ({
      ...group,
      items: group.items.filter(item => {
        if (item.id === 'import' && !importViewNode) return false;
        return true;
      }),
    })).filter(group => group.items.length > 0);
  }, [importViewNode]);

  const visibleItemIds = useMemo(() => {
    const ids = new Set<SectionId>();
    for (const g of visibleGroups) {
      for (const item of g.items) ids.add(item.id);
    }
    return ids;
  }, [visibleGroups]);

  const activeMeta = useMemo(() => {
    for (const g of visibleGroups) {
      const found = g.items.find(i => i.id === activeTab);
      if (found) return { ...found, groupLabel: g.label };
    }
    const fallbackGroup = visibleGroups[0];
    return { ...fallbackGroup.items[0], groupLabel: fallbackGroup.label };
  }, [visibleGroups, activeTab]);

  useEffect(() => {
    if (!visibleItemIds.has(activeTab) && visibleGroups[0]?.items[0]) {
      setActiveTab(visibleGroups[0].items[0].id);
    }
  }, [activeTab, visibleItemIds, visibleGroups]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return SEARCH_INDEX.filter(entry => {
      if (!visibleItemIds.has(entry.section)) return false;
      const haystack = `${entry.label} ${entry.sectionLabel} ${entry.groupLabel} ${entry.keywords}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [searchQuery, visibleItemIds]);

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

  const renderSidebarHint = (id: SectionId) => {
    if (id === 'downloads' && activeQueueCount > 0) {
      return (
        <span className="relative z-10 text-[11px] font-mono tabular-nums font-medium" style={{ color: 'var(--ios-blue)' }}>
          {activeQueueCount.toLocaleString()}
        </span>
      );
    }
    if (id === 'maintenance' && duplicateGroupCount > 0) {
      return (
        <span className="relative z-10 text-[11px] font-mono tabular-nums font-medium" style={{ color: 'var(--ios-orange)' }}>
          {duplicateGroupCount}
        </span>
      );
    }
    if (id === 'backups' && isBackupDue) {
      return (
        <span className="relative z-10 text-[11px] font-semibold" style={{ color: 'var(--ios-orange)' }}>
          Due
        </span>
      );
    }
    if (id === 'connections' && (igConnected || helperConnected)) {
      return (
        <span className="relative z-10 text-[11px] font-medium" style={{ color: 'var(--ios-green)' }}>
          On
        </span>
      );
    }
    return null;
  };

  return (
    <div className="w-full max-w-[1140px] mx-auto space-y-6 pb-6">
      {/* Top Settings Header with Unboxed Summary & Quick Search */}
      <header
        className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b"
        style={{ borderColor: 'var(--ios-separator)' }}
      >
        <div className="space-y-1 min-w-0">
          <h1
            className="text-2xl sm:text-[28px] font-bold tracking-[-0.025em] leading-tight"
            style={{ color: 'var(--ios-label)', fontFamily: 'var(--ios-font-display)' }}
          >
            Settings
          </h1>
          <p className="text-[13px] tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5" style={{ color: 'var(--ios-secondary-label)' }}>
            <span>{(posts?.length ?? 0).toLocaleString()} posts</span>
            <span aria-hidden="true">·</span>
            <span>{stats ? formatBytes(stats.totalUsageBytes) : '—'} used on device</span>
            <span aria-hidden="true">·</span>
            <span>{backupReadiness.cached.toLocaleString()} saved offline</span>
            {duplicateGroupCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setActiveTab('maintenance')}
                  className="font-medium hover:underline"
                  style={{ color: 'var(--ios-orange)' }}
                >
                  {duplicateGroupCount} duplicate {duplicateGroupCount === 1 ? 'group' : 'groups'}
                </button>
              </>
            )}
          </p>
        </div>

        <div className="relative w-full md:w-[280px] shrink-0">
          <Search
            className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--ios-tertiary-label)' }}
          />
          <input
            type="search"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') setSearchQuery('');
            }}
            placeholder="Find a setting…"
            aria-label="Search settings"
            className="w-full h-10 pl-9 pr-9 rounded-[10px] text-[13px] border outline-none transition-colors focus:border-[var(--ios-blue)]"
            style={{
              backgroundColor: 'var(--ios-surface)',
              borderColor: 'var(--ios-separator)',
              color: 'var(--ios-label)',
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md hover:bg-[var(--ios-fill)]"
              style={{ color: 'var(--ios-tertiary-label)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Instant Search Results Panel */}
      <AnimatePresence initial={false}>
        {searchQuery.trim().length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: EASE_SMOOTH }}
          >
            <IosInsetGroup
              title={
                searchResults.length > 0
                  ? `${searchResults.length} matching ${searchResults.length === 1 ? 'setting' : 'settings'}`
                  : 'No matching settings'
              }
            >
              {searchResults.length > 0 ? (
                searchResults.map(res => (
                  <IosListRow
                    key={res.id}
                    label={res.label}
                    subtitle={`${res.sectionLabel} · ${res.groupLabel}`}
                    onClick={() => {
                      setActiveTab(res.section);
                      setSearchQuery('');
                    }}
                    trailing={
                      <ChevronRight
                        className="w-4 h-4"
                        style={{ color: 'var(--ios-tertiary-label)' }}
                      />
                    }
                  />
                ))
              ) : (
                <div className="px-4 py-5 text-[13px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                  No settings match “{searchQuery.trim()}”. Try searching for theme, backup, reels, rules, or storage.
                </div>
              )}
            </IosInsetGroup>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile Horizontal Scrollable Grouped Navigation */}
      <nav
        aria-label="Settings sections"
        className="lg:hidden -mx-1 px-1 overflow-x-auto no-scrollbar"
      >
        <div className="flex items-center gap-1.5 w-max pb-1">
          {visibleGroups.map((group, gIdx) => (
            <React.Fragment key={group.id}>
              {gIdx > 0 && (
                <span
                  aria-hidden="true"
                  className="w-px h-5 mx-1 shrink-0"
                  style={{ backgroundColor: 'var(--ios-separator-strong)' }}
                />
              )}
              {group.items.map(item => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setActiveTab(item.id)}
                    className="px-3.5 min-h-[40px] rounded-[10px] text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ios-blue)]"
                    style={{
                      backgroundColor: active ? 'var(--ios-blue-tint)' : 'var(--ios-fill-secondary)',
                      color: active ? 'var(--ios-blue)' : 'var(--ios-secondary-label)',
                      fontWeight: active ? 600 : 500,
                    }}
                  >
                    {item.shortLabel}
                  </button>
                );
              })}
            </React.Fragment>
          ))}
        </div>
      </nav>

      {/* Desktop Two-Column Grouped Settings Hub */}
      <div className="grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)] gap-6 lg:gap-10 items-start">
        <aside className="hidden lg:block sticky top-[76px]">
          <nav aria-label="Settings categories" className="space-y-6">
            {visibleGroups.map(group => (
              <div key={group.id} className="space-y-1">
                <div
                  className="px-3 pb-1 text-[11.5px] font-semibold tracking-[0.01em]"
                  style={{ color: 'var(--ios-tertiary-label)' }}
                >
                  {group.label}
                </div>
                <div className="space-y-0.5">
                  {group.items.map(item => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => setActiveTab(item.id)}
                        className="relative w-full flex items-center justify-between gap-2 px-3 min-h-[38px] rounded-[10px] text-[13.5px] text-left transition-colors duration-150 hover:bg-[var(--ios-fill-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--ios-blue)]"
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
                        <span className="relative z-10 flex items-center gap-2.5 min-w-0">
                          <Icon
                            className="w-4 h-4 shrink-0"
                            aria-hidden="true"
                          />
                          <span className="truncate whitespace-nowrap">{item.label}</span>
                        </span>
                        {renderSidebarHint(item.id)}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </aside>

        {/* Active Settings Pane */}
        <main className="min-w-0 space-y-6">
          {notice && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-[12px] px-4 py-3 text-[13px] font-medium flex items-center justify-between gap-3 animate-pop-in"
              style={{
                backgroundColor: 'var(--ios-blue-tint)',
                color: 'var(--ios-blue)',
              }}
            >
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-xs font-semibold opacity-80 hover:opacity-100 whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Active Section Heading */}
          <div className="space-y-1">
            <div
              className="text-[12px] font-medium"
              style={{ color: 'var(--ios-tertiary-label)' }}
            >
              {activeMeta.groupLabel}
            </div>
            <h2
              className="text-xl font-semibold tracking-[-0.02em]"
              style={{ color: 'var(--ios-label)', fontFamily: 'var(--ios-font-display)' }}
            >
              {activeMeta.label}
            </h2>
            <p className="text-[13px]" style={{ color: 'var(--ios-secondary-label)' }}>
              {activeMeta.description}
            </p>
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: EASE_SMOOTH }}
              className="space-y-6"
            >
              {/* Appearance */}
              {activeTab === 'appearance' && (
                <>
                  <IosInsetGroup title="Theme & Color">
                    <IosListRow
                      label="Theme"
                      subtitle="Switch between light and dark mode"
                      stackOnMobile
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
                      label="Dark style"
                      subtitle="Pure black or soft charcoal background in dark mode"
                      stackOnMobile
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
                      subtitle="Used for active buttons, links, and selected controls"
                      stackOnMobile
                      trailing={
                        <div className="flex items-center gap-2" role="radiogroup" aria-label="Accent color">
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
                                className={`relative w-7 h-7 rounded-full flex items-center justify-center transition-transform active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ios-blue)] ${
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
                  </IosInsetGroup>

                  <IosInsetGroup title="Layout & Motion">
                    <IosListRow
                      label="Default view"
                      subtitle="How your saved posts open first"
                      stackOnMobile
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
                      subtitle="Choose between roomy or tighter density"
                      stackOnMobile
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
                      label="Reduce motion"
                      subtitle="Minimize transitions and spring animations"
                      trailing={
                        <IosSwitch
                          checked={Boolean(settings.reducedMotion)}
                          onChange={checked => onUpdateSettings({ reducedMotion: checked })}
                          ariaLabel="Reduce motion"
                        />
                      }
                    />
                  </IosInsetGroup>
                </>
              )}

              {/* Playback */}
              {activeTab === 'playback' && (
                <>
                  <IosInsetGroup title="Video & Sound">
                    <IosListRow
                      label="Start videos muted"
                      subtitle="Keep sound off until you unmute once in a session"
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
                      subtitle="Default speed when watching Reels"
                      stackOnMobile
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
                      subtitle="Advance to the next Reel automatically when playback ends"
                      trailing={
                        <IosSwitch
                          checked={Boolean(settings.videoAutoAdvance)}
                          onChange={checked => onUpdateSettings({ videoAutoAdvance: checked })}
                          ariaLabel="Auto-play next Reel"
                        />
                      }
                    />
                  </IosInsetGroup>

                  <IosInsetGroup title="Bandwidth & Previews">
                    <IosListRow
                      label="Save data on videos"
                      subtitle="Load video covers first and download MP4 files only when played"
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
                      subtitle="Play silent previews when hovering over saved Reels"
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
                      subtitle="Use smaller thumbnails in grids for smoother scrolling on large libraries"
                      trailing={
                        <IosSwitch
                          checked={settings.generateGridThumbs ?? true}
                          onChange={checked => onUpdateSettings({ generateGridThumbs: checked })}
                          ariaLabel="Lighter grid previews"
                        />
                      }
                    />
                  </IosInsetGroup>
                </>
              )}

              {/* Organization */}
              {activeTab === 'organization' && (
                <>
                  <IosInsetGroup title="Auto-organize">
                    <IosListRow
                      label="Auto-file posts by tags"
                      subtitle="Keep posts grouped into broad collection folders based on matching tags"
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
                            ? `${autoRulesCount} active ${autoRulesCount === 1 ? 'rule' : 'rules'} for sorting new saves`
                            : 'Automatically sort new posts by creator, hashtag, or keyword'
                        }
                        icon={<Wand2 className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />}
                        onClick={onOpenAutoRules}
                        trailing={
                          <span className="flex items-center gap-1 text-xs font-semibold whitespace-nowrap" style={{ color: 'var(--ios-blue)' }}>
                            <span>Manage</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        }
                      />
                    )}
                    {duplicateGroupCount > 0 && onMergeAllDuplicates && (
                      <IosListRow
                        label="Duplicate posts found"
                        subtitle={`${duplicateGroupCount} repeated ${duplicateGroupCount === 1 ? 'group' : 'groups'} ready to merge safely`}
                        icon={<CopyCheck className="w-4 h-4" style={{ color: 'var(--ios-orange)' }} />}
                        onClick={() => setActiveTab('maintenance')}
                        trailing={
                          <span className="flex items-center gap-1 text-xs font-semibold whitespace-nowrap" style={{ color: 'var(--ios-orange)' }}>
                            <span>Review</span>
                            <ChevronRight className="w-3.5 h-3.5" />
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

                  {importViewNode && (
                    <IosInsetGroup title="Shortcuts">
                      <IosListRow
                        label="Import saved posts"
                        subtitle="Bring in posts from an archive, link list, or folder"
                        icon={<UploadCloud className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />}
                        onClick={() => setActiveTab('import')}
                        trailing={
                          <span className="flex items-center gap-1 text-xs font-semibold whitespace-nowrap" style={{ color: 'var(--ios-blue)' }}>
                            <span>Open</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        }
                      />
                    </IosInsetGroup>
                  )}
                </>
              )}

              {/* Import */}
              {activeTab === 'import' && importViewNode && (
                <div className="space-y-4">{importViewNode}</div>
              )}

              {/* Connections */}
              {activeTab === 'connections' && (
                <div className="space-y-6">
                  {instagramAccountNode && (
                    <section className="space-y-2.5">
                      <h3 className="px-1 text-[13px] font-semibold" style={{ color: 'var(--ios-label)' }}>
                        Instagram &amp; Helper
                      </h3>
                      {instagramAccountNode}
                    </section>
                  )}

                  {driveSyncNode && (
                    <section className="space-y-2.5">
                      <h3 className="px-1 text-[13px] font-semibold" style={{ color: 'var(--ios-label)' }}>
                        Cloud Sync
                      </h3>
                      {driveSyncNode}
                    </section>
                  )}

                  {(onExportDeltaSync || onImportDeltaSync) && (
                    <IosInsetGroup
                      title="Cross-Device Delta Sync"
                      description="Sync tags, notes, collections, and favorites between phone and laptop using tiny metadata-only files."
                    >
                      <IosListRow
                        label="Export changes"
                        subtitle={
                          lastDeltaAt > 0
                            ? `Last synced ${new Date(lastDeltaAt).toLocaleDateString()} — sends only updated posts`
                            : 'Creates a lightweight delta file you can AirDrop, email, or save to Drive'
                        }
                        icon={<ArrowLeftRight className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />}
                        stackOnMobile
                        trailing={
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {onExportDeltaSync && (
                              <button
                                type="button"
                                onClick={() => {
                                  const res = onExportDeltaSync(false);
                                  setLastDeltaAt(loadLastDeltaSyncAt());
                                  setNotice(
                                    `Exported ${res.postCount.toLocaleString()} post${res.postCount === 1 ? '' : 's'} (${formatBytes(res.bytes)}) for cross-device sync.`
                                  );
                                }}
                                className="ios-btn-primary px-3.5 min-h-[38px] rounded-[10px] text-xs font-semibold whitespace-nowrap"
                              >
                                Export delta
                              </button>
                            )}
                            {onImportDeltaSync && (
                              <label className="ios-btn-secondary px-3.5 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center whitespace-nowrap cursor-pointer">
                                <span>Merge file</span>
                                <input
                                  type="file"
                                  accept=".json,application/json"
                                  className="sr-only"
                                  onChange={async e => {
                                    const file = e.target.files?.[0];
                                    e.target.value = '';
                                    if (!file) return;
                                    setBusyAction('delta-import');
                                    try {
                                      const res = await onImportDeltaSync(file);
                                      setLastDeltaAt(loadLastDeltaSyncAt());
                                      setNotice(
                                        `Merged delta sync: ${res.addedCount.toLocaleString()} added, ${res.updatedCount.toLocaleString()} updated.`
                                      );
                                      await refreshStats();
                                    } catch (err) {
                                      setNotice(
                                        err instanceof Error ? err.message : 'Could not merge delta sync file.'
                                      );
                                    } finally {
                                      setBusyAction(null);
                                    }
                                  }}
                                />
                              </label>
                            )}
                          </div>
                        }
                      />
                    </IosInsetGroup>
                  )}

                  <IosInsetGroup
                    title="Local Desktop Companion"
                    description={`Optional zero-dependency helper script on 127.0.0.1:${COMPANION_PORT} for unlimited disk storage and uninterrupted saves.`}
                  >
                    <IosListRow
                      label={
                        companionHealth?.online
                          ? 'Companion connected'
                          : companionHealth === null
                          ? 'Optional desktop helper'
                          : 'Companion not running'
                      }
                      subtitle={
                        companionHealth?.online
                          ? `${companionHealth.storageDir || 'Local disk'}${companionHealth.freeBytes ? ` · ${formatBytes(companionHealth.freeBytes)} free` : ''}`
                          : 'Download instasorter-companion.mjs and run it with Node 18+ whenever you want direct disk writes.'
                      }
                      icon={
                        <Monitor
                          className="w-4 h-4"
                          style={{ color: companionHealth?.online ? 'var(--ios-green)' : 'var(--ios-secondary-label)' }}
                        />
                      }
                      stackOnMobile
                      trailing={
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={checkingCompanion}
                            onClick={async () => {
                              setCheckingCompanion(true);
                              try {
                                const h = await pingLocalCompanion();
                                setCompanionHealth(h);
                                setNotice(
                                  h.online
                                    ? `Local Companion connected on port ${COMPANION_PORT}.`
                                    : 'Local Companion is not running. Start it with: node instasorter-companion.mjs'
                                );
                              } finally {
                                setCheckingCompanion(false);
                              }
                            }}
                            className="ios-btn-secondary px-3.5 min-h-[38px] rounded-[10px] text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                          >
                            {checkingCompanion ? 'Checking…' : 'Check status'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              downloadCompanionScript();
                              setNotice('Downloaded instasorter-companion.mjs. Run: node instasorter-companion.mjs');
                            }}
                            className="ios-btn-tinted px-3.5 min-h-[38px] rounded-[10px] text-xs font-semibold whitespace-nowrap"
                          >
                            Download script
                          </button>
                        </div>
                      }
                    />
                  </IosInsetGroup>

                  <PWAInstallButton />
                </div>
              )}

              {/* Downloads */}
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

              {/* Storage & Cache */}
              {activeTab === 'storage' && (
                <>
                  <IosInsetGroup
                    title="Device Storage"
                    description="Space currently used by cached photos, videos, and post metadata in this browser."
                  >
                    <div className="px-4 py-4 space-y-3" style={{ borderColor: 'var(--ios-separator)' }}>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[13.5px] font-medium" style={{ color: 'var(--ios-label)' }}>
                          Used on this device
                        </span>
                        <span className="text-[14px] font-mono tabular-nums font-semibold" style={{ color: 'var(--ios-label)' }}>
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

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                        <span>Photos {stats ? formatBytes(stats.cachedImageBytes) : '—'}</span>
                        <span aria-hidden="true">·</span>
                        <span>Videos {stats ? formatBytes(stats.cachedVideoBytes) : '—'}</span>
                        <span aria-hidden="true">·</span>
                        <span>Details {stats ? formatBytes(stats.metadataUsageBytes) : '—'}</span>
                      </div>
                    </div>

                    <div className="px-4 py-4 space-y-3" style={{ borderColor: 'var(--ios-separator)' }}>
                      <div className="flex items-center justify-between gap-2 text-[13px]">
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
                            className={`px-3 py-1.5 min-h-[34px] rounded-[9px] font-mono text-[11.5px] font-semibold whitespace-nowrap ${
                              !isUnlimited && currentLimitMb === mb ? 'ios-btn-primary' : 'ios-btn-secondary'
                            }`}
                          >
                            {mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => onUpdateSettings({ maxCacheBytes: 0 })}
                          className={`px-3 py-1.5 min-h-[34px] rounded-[9px] text-[11.5px] font-semibold whitespace-nowrap ${
                            isUnlimited ? 'ios-btn-primary' : 'ios-btn-secondary'
                          }`}
                        >
                          Unlimited
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleEnforceLimit()}
                          disabled={busyAction !== null || isUnlimited}
                          className="ios-btn-tinted px-3 py-1.5 min-h-[34px] rounded-[9px] text-[11.5px] font-semibold whitespace-nowrap ml-auto disabled:opacity-45"
                        >
                          Clean up old
                        </button>
                      </div>
                    </div>
                  </IosInsetGroup>

                  <IosInsetGroup title="Offline Protection">
                    <IosListRow
                      label="Clear saved photos"
                      subtitle="Frees space while keeping all your links, captions, tags, and collections safe."
                      stackOnMobile
                      trailing={
                        <button
                          type="button"
                          onClick={() => void handleClearImages()}
                          disabled={busyAction !== null}
                          className="ios-btn-secondary px-4 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold whitespace-nowrap"
                        >
                          Free up space
                        </button>
                      }
                    />
                    <IosListRow
                      label="Protect offline saves"
                      subtitle="Ask your browser not to automatically evict saved posts when disk runs low."
                      stackOnMobile
                      trailing={
                        <button
                          type="button"
                          onClick={() => void handleRequestPersistence()}
                          disabled={busyAction !== null}
                          className="ios-btn-tinted px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Protect</span>
                        </button>
                      }
                    />
                  </IosInsetGroup>
                </>
              )}

              {/* Backups & Export */}
              {activeTab === 'backups' && (
                <>
                  <IosInsetGroup
                    title="Full Archive & Restore"
                    description="Create an unencrypted .zip with your posts, folders, and offline media—or drop a .zip / .json file here to restore."
                  >
                    <div
                      className={`divide-y transition-colors ${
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
                      {/* Last Backup Status & Primary Actions */}
                      <div className="px-4 py-4 space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="space-y-0.5">
                            <div className="text-[13.5px] font-medium" style={{ color: 'var(--ios-label)' }}>
                              {lastFullBackupMeta
                                ? `Last full backup on ${new Date(lastFullBackupMeta.exportedAt).toLocaleDateString()}`
                                : settings.lastBackupAt
                                ? `Last backup on ${new Date(settings.lastBackupAt).toLocaleDateString()}`
                                : 'No backup saved yet'}
                            </div>
                            <div className="text-[12px] tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                              {lastFullBackupMeta
                                ? `${lastFullBackupMeta.postCount.toLocaleString()} posts · ${lastFullBackupMeta.mediaCount.toLocaleString()} media files · ${formatBytes(lastFullBackupMeta.archiveBytes)}`
                                : settings.lastBackupAt
                                ? `${Math.max(0, Math.floor((Date.now() - settings.lastBackupAt) / 86400000))} days ago`
                                : 'Drop a .zip or .json archive anywhere in this section to restore.'}
                            </div>
                          </div>
                          {isBackupDue && (
                            <span className="text-xs font-semibold whitespace-nowrap self-start sm:self-center" style={{ color: 'var(--ios-orange)' }}>
                              Backup due
                            </span>
                          )}
                        </div>

                        {/* Scalable Backup Mode Presets */}
                        {onExportFullBackupZip && (
                          <div className="space-y-2.5">
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              {([
                                {
                                  id: 'lite' as BackupPresetId,
                                  label: 'Lite',
                                  desc: 'Photos only',
                                  bytes: presetEstimates.lite.totalBytes,
                                  disabled: false,
                                },
                                {
                                  id: 'favorites' as BackupPresetId,
                                  label: 'Favorites',
                                  desc: 'Fav/pinned MP4',
                                  bytes: presetEstimates.favorites.totalBytes,
                                  disabled: false,
                                },
                                {
                                  id: 'incremental' as BackupPresetId,
                                  label: 'Incremental',
                                  desc: lastBackupEpoch > 0 ? 'Since last backup' : 'No prior backup',
                                  bytes: presetEstimates.incremental.totalBytes,
                                  disabled: lastBackupEpoch <= 0,
                                },
                                {
                                  id: 'full' as BackupPresetId,
                                  label: 'Full',
                                  desc: 'Auto-split parts',
                                  bytes: presetEstimates.full.totalBytes,
                                  disabled: false,
                                },
                              ]).map(opt => {
                                const active = backupPreset === opt.id;
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    disabled={opt.disabled}
                                    onClick={() => selectBackupPreset(opt.id)}
                                    className="text-left px-3 py-2.5 min-h-[54px] rounded-[10px] border transition-colors disabled:opacity-45"
                                    style={{
                                      borderColor: active ? 'var(--ios-blue)' : 'var(--ios-separator)',
                                      backgroundColor: active ? 'var(--ios-blue-tint)' : 'var(--ios-fill-secondary)',
                                    }}
                                  >
                                    <div className="flex items-center justify-between gap-1">
                                      <span
                                        className="text-[12.5px] font-semibold"
                                        style={{ color: active ? 'var(--ios-blue)' : 'var(--ios-label)' }}
                                      >
                                        {opt.label}
                                      </span>
                                      <span
                                        className="text-[11px] font-mono tabular-nums"
                                        style={{ color: active ? 'var(--ios-blue)' : 'var(--ios-secondary-label)' }}
                                      >
                                        {formatBytes(opt.bytes)}
                                      </span>
                                    </div>
                                    <div className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
                                      {opt.desc}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11.5px] tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                              <span>
                                Est. <strong style={{ color: 'var(--ios-label)' }}>{formatBytes(backupEstimate.totalBytes)}</strong> ·{' '}
                                {backupEstimate.totalCount.toLocaleString()} files
                                {backupEstimate.estimatedVolumes > 1
                                  ? ` · ${backupEstimate.estimatedVolumes} parts`
                                  : ''}
                                {backupScope.dedupeByContent !== false ? ' · deduplicated' : ''}
                              </span>
                              {savedVsFullBytes > 1024 * 1024 && (
                                <span style={{ color: 'var(--ios-green)' }}>
                                  Saves ~{formatBytes(savedVsFullBytes)} vs full
                                </span>
                              )}
                            </div>

                            {backupEstimate.totalBytes > 300 * 1024 * 1024 && (
                              <div
                                className="px-3 py-2 rounded-[10px] border text-[11.5px] leading-snug"
                                style={{
                                  borderColor: 'var(--ios-separator)',
                                  backgroundColor: 'var(--ios-fill-secondary)',
                                  color: 'var(--ios-secondary-label)',
                                }}
                              >
                                {backupEstimate.estimatedVolumes > 1
                                  ? `Large archive detected — it will automatically split into ${backupEstimate.estimatedVolumes} self-contained ZIP parts so your browser tab never crashes. For 10,000+ posts, Direct Folder Sync below writes straight to disk with zero RAM overhead.`
                                  : 'Large archive detected. Consider Lite, Favorites, or Direct Folder Sync below for faster backups with lower disk usage.'}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2.5">
                          {onExportFullBackupZip && (
                            <button
                              type="button"
                              disabled={Boolean(fullBackupProgress)}
                              onClick={() => onExportFullBackupZip(backupScope)}
                              className="ios-btn-primary px-4 py-2.5 min-h-[42px] rounded-[10px] text-[13px] font-semibold flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-55"
                            >
                              <FolderArchive className="w-4 h-4" />
                              <span>
                                {backupEstimate.estimatedVolumes > 1
                                  ? `Export ${backupEstimate.estimatedVolumes} Parts (.zip)`
                                  : backupPreset === 'lite'
                                  ? 'Export Lite (.zip)'
                                  : backupPreset === 'favorites'
                                  ? 'Export Favorites (.zip)'
                                  : backupPreset === 'incremental'
                                  ? backupEstimate.totalCount === 0
                                    ? 'Export Metadata (.zip)'
                                    : 'Export Incremental (.zip)'
                                  : 'Full Backup (.zip)'}
                              </span>
                            </button>
                          )}
                          {(onPreviewBackupRestore || onPreviewFullBackupZip) && onRestoreBackup && (
                            <label className="ios-btn-secondary px-4 py-2.5 min-h-[42px] rounded-[10px] text-[13px] font-semibold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer">
                              <Upload className="w-4 h-4" />
                              <span>Restore Backup</span>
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
                        </div>

                        {isDraggingBackup && (
                          <div className="text-xs font-semibold" style={{ color: 'var(--ios-blue)' }}>
                            Drop your .zip or .json backup file to preview &amp; restore
                          </div>
                        )}

                        {fullBackupProgress && (
                          <div
                            role="status"
                            aria-live="polite"
                            className="pt-2 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-semibold" style={{ color: 'var(--ios-label)' }}>
                                {fullBackupProgress.volumeTotal && fullBackupProgress.volumeTotal > 1
                                  ? `Part ${fullBackupProgress.volumeIndex || 1}/${fullBackupProgress.volumeTotal} · `
                                  : ''}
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
                          <div className="text-xs" style={{ color: 'var(--ios-secondary-label)' }}>
                            Reading backup archive metadata…
                          </div>
                        )}

                        {restorePreview && onRestoreBackup && (
                          <div
                            role="region"
                            aria-live="polite"
                            aria-label="Backup restore preview"
                            className="pt-3 border-t space-y-3"
                            style={{ borderColor: 'var(--ios-separator)' }}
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

                      {/* Pre-Backup Media Readiness (flat hairline row) */}
                      {backupReadiness.total > 0 && (onFetchMissingMedia || onCacheReelVideos) && (
                        <div
                          className="px-4 py-3.5 space-y-2.5"
                          style={{ borderColor: 'var(--ios-separator)', backgroundColor: 'var(--ios-fill-secondary)' }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                            <span className="font-medium" style={{ color: 'var(--ios-label)' }}>
                              Media readiness
                            </span>
                            <span style={{ color: 'var(--ios-secondary-label)' }}>
                              {backupReadiness.cached.toLocaleString()} saved
                              {backupReadiness.missing > 0 ? ` · ${backupReadiness.missing.toLocaleString()} missing` : ''}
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
                                  className="ios-btn-tinted px-3 py-1.5 min-h-[34px] rounded-[9px] text-[11.5px] font-semibold flex items-center gap-1.5 disabled:opacity-50"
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
                                  className="ios-btn-secondary px-3 py-1.5 min-h-[34px] rounded-[9px] text-[11.5px] font-semibold flex items-center gap-1.5 disabled:opacity-50"
                                >
                                  <Film className="w-3 h-3" />
                                  <span>Cache Reel videos ({backupReadiness.reelsNoMp4.toLocaleString()})</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Collapsible Archive Scope Options (flat hairline row) */}
                      {onExportFullBackupZip && (
                        <div className="px-4 py-3 space-y-3" style={{ borderColor: 'var(--ios-separator)' }}>
                          <button
                            type="button"
                            onClick={() => setShowBackupOptions(v => !v)}
                            className="w-full flex items-center justify-between gap-2 text-xs font-semibold"
                            style={{ color: 'var(--ios-blue)' }}
                          >
                            <span className="tabular-nums">
                              Archive options · Est. {formatBytes(backupEstimate.totalBytes)} ({backupEstimate.totalCount.toLocaleString()} files)
                            </span>
                            {showBackupOptions ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
                          </button>
                          {showBackupOptions && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 pt-1 text-[12.5px]">
                              <label className="flex items-center justify-between gap-2 cursor-pointer py-1">
                                <span style={{ color: 'var(--ios-label)' }}>Include videos (MP4)</span>
                                <input
                                  type="checkbox"
                                  checked={backupScope.includeVideos !== false}
                                  onChange={e =>
                                    setBackupScope(prev => ({
                                      ...prev,
                                      includeVideos: e.target.checked,
                                      favoritesOnlyVideos: e.target.checked ? prev.favoritesOnlyVideos : false,
                                    }))
                                  }
                                  className="accent-[var(--ios-blue)] w-4 h-4"
                                />
                              </label>
                              <label className="flex items-center justify-between gap-2 cursor-pointer py-1">
                                <span
                                  style={{
                                    color:
                                      backupScope.includeVideos !== false
                                        ? 'var(--ios-label)'
                                        : 'var(--ios-tertiary-label)',
                                  }}
                                >
                                  Favorites &amp; pinned videos only
                                </span>
                                <input
                                  type="checkbox"
                                  disabled={backupScope.includeVideos === false}
                                  checked={Boolean(backupScope.favoritesOnlyVideos)}
                                  onChange={e =>
                                    setBackupScope(prev => ({
                                      ...prev,
                                      favoritesOnlyVideos: e.target.checked,
                                    }))
                                  }
                                  className="accent-[var(--ios-blue)] w-4 h-4"
                                />
                              </label>
                              <label className="flex items-center justify-between gap-2 cursor-pointer py-1">
                                <span style={{ color: 'var(--ios-label)' }}>Include thumbnails &amp; posters</span>
                                <input
                                  type="checkbox"
                                  checked={backupScope.includeThumbs !== false}
                                  onChange={e => setBackupScope(prev => ({ ...prev, includeThumbs: e.target.checked }))}
                                  className="accent-[var(--ios-blue)] w-4 h-4"
                                />
                              </label>
                              <label className="flex items-center justify-between gap-2 cursor-pointer py-1">
                                <span style={{ color: 'var(--ios-label)' }}>Skip redundant thumbnails</span>
                                <input
                                  type="checkbox"
                                  disabled={backupScope.includeThumbs === false}
                                  checked={Boolean(backupScope.skipRedundantThumbs)}
                                  onChange={e => setBackupScope(prev => ({ ...prev, skipRedundantThumbs: e.target.checked }))}
                                  className="accent-[var(--ios-blue)] w-4 h-4"
                                />
                              </label>
                              <label className="flex items-center justify-between gap-2 cursor-pointer py-1">
                                <span style={{ color: 'var(--ios-label)' }}>Include creator avatars</span>
                                <input
                                  type="checkbox"
                                  checked={backupScope.includeAvatars !== false}
                                  onChange={e => setBackupScope(prev => ({ ...prev, includeAvatars: e.target.checked }))}
                                  className="accent-[var(--ios-blue)] w-4 h-4"
                                />
                              </label>
                              <label className="flex items-center justify-between gap-2 cursor-pointer py-1">
                                <span style={{ color: 'var(--ios-label)' }}>Deduplicate identical media</span>
                                <input
                                  type="checkbox"
                                  checked={backupScope.dedupeByContent !== false}
                                  onChange={e => setBackupScope(prev => ({ ...prev, dedupeByContent: e.target.checked }))}
                                  className="accent-[var(--ios-blue)] w-4 h-4"
                                />
                              </label>
                              <label className="flex items-center justify-between gap-2 cursor-pointer py-1">
                                <span style={{ color: 'var(--ios-label)' }}>Include SHA-256 checksums</span>
                                <input
                                  type="checkbox"
                                  checked={backupScope.computeChecksums !== false}
                                  onChange={e => setBackupScope(prev => ({ ...prev, computeChecksums: e.target.checked }))}
                                  className="accent-[var(--ios-blue)] w-4 h-4"
                                />
                              </label>
                              <label className="flex items-center justify-between gap-2 cursor-pointer py-1">
                                <span style={{ color: 'var(--ios-label)' }}>Include CSV catalog</span>
                                <input
                                  type="checkbox"
                                  checked={backupScope.includeCsvCatalog !== false}
                                  onChange={e => setBackupScope(prev => ({ ...prev, includeCsvCatalog: e.target.checked }))}
                                  className="accent-[var(--ios-blue)] w-4 h-4"
                                />
                              </label>
                              <label className="flex items-center justify-between gap-2 py-1 sm:col-span-2">
                                <span style={{ color: 'var(--ios-label)' }}>Auto-split large backup</span>
                                <select
                                  value={String(backupScope.maxVolumeBytes ?? DEFAULT_SPLIT_VOLUME_BYTES)}
                                  onChange={e =>
                                    setBackupScope(prev => ({
                                      ...prev,
                                      maxVolumeBytes: Number(e.target.value),
                                    }))
                                  }
                                  className="text-xs font-medium px-2.5 py-1.5 rounded-[8px] border"
                                  style={{
                                    borderColor: 'var(--ios-separator)',
                                    backgroundColor: 'var(--ios-fill-secondary)',
                                    color: 'var(--ios-label)',
                                  }}
                                >
                                  <option value={String(200 * 1024 * 1024)}>200 MB per part</option>
                                  <option value={String(300 * 1024 * 1024)}>300 MB per part</option>
                                  <option value={String(500 * 1024 * 1024)}>500 MB per part</option>
                                  <option value="0">Single ZIP (small libraries)</option>
                                </select>
                              </label>
                              <div className="sm:col-span-2 text-[11.5px] tabular-nums pt-2 border-t" style={{ borderColor: 'var(--ios-separator)', color: 'var(--ios-tertiary-label)' }}>
                                {backupEstimate.photoCount.toLocaleString()} photos ({formatBytes(backupEstimate.photoBytes)}) ·{' '}
                                {backupEstimate.videoCount.toLocaleString()} videos ({formatBytes(backupEstimate.videoBytes)}) ·{' '}
                                {backupEstimate.thumbCount.toLocaleString()} thumbs · {backupEstimate.slideCount.toLocaleString()} slides · {backupEstimate.avatarCount.toLocaleString()} avatars
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </IosInsetGroup>

                  {onSyncToFolder && (
                    <IosInsetGroup
                      title="Direct Folder Sync"
                      description="Write posts and offline media directly to a folder on your computer with zero RAM buffering — skips unchanged files automatically."
                    >
                      <IosListRow
                        label="Sync to local folder"
                        subtitle={
                          folderSyncSupported
                            ? 'Recommended for 3,000+ Reels — writes metadata.json, catalog.csv, and media/ straight to disk.'
                            : 'Requires a desktop Chromium browser (Chrome, Edge, or Brave).'
                        }
                        icon={<FolderSync className="w-4 h-4" style={{ color: 'var(--ios-green)' }} />}
                        stackOnMobile
                        trailing={
                          folderSyncProgress ? (
                            <button
                              type="button"
                              onClick={() => folderSyncAbortRef.current?.abort()}
                              className="ios-btn-secondary px-3.5 min-h-[38px] rounded-[10px] text-xs font-semibold whitespace-nowrap"
                            >
                              Cancel
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={!folderSyncSupported || busyAction !== null}
                              onClick={async () => {
                                const controller = new AbortController();
                                folderSyncAbortRef.current = controller;
                                setBusyAction('folder-sync');
                                try {
                                  const res = await onSyncToFolder(
                                    p => setFolderSyncProgress(p),
                                    controller.signal
                                  );
                                  setNotice(
                                    `Synced to "${res.folderName}": ${res.writtenCount.toLocaleString()} written, ${res.skippedCount.toLocaleString()} unchanged (${formatBytes(res.bytesWritten)}).`
                                  );
                                } catch (err) {
                                  if (err instanceof DOMException && err.name === 'AbortError') {
                                    setNotice('Folder sync cancelled.');
                                  } else {
                                    setNotice(
                                      err instanceof Error ? err.message : 'Could not sync to the selected folder.'
                                    );
                                  }
                                } finally {
                                  folderSyncAbortRef.current = null;
                                  setFolderSyncProgress(null);
                                  setBusyAction(null);
                                }
                              }}
                              className="ios-btn-primary px-4 min-h-[38px] rounded-[10px] text-xs font-semibold whitespace-nowrap disabled:opacity-45"
                            >
                              Choose folder
                            </button>
                          )
                        }
                      />
                      {folderSyncProgress && (
                        <div className="px-4 py-3 space-y-1.5" style={{ borderColor: 'var(--ios-separator)' }}>
                          <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                            <span style={{ color: 'var(--ios-label)' }}>
                              {folderSyncProgress.phase === 'scanning'
                                ? 'Scanning local folder…'
                                : folderSyncProgress.phase === 'finalizing'
                                ? 'Writing catalog manifest…'
                                : `Writing media (${folderSyncProgress.current}/${folderSyncProgress.total})`}
                            </span>
                            <span className="font-mono" style={{ color: 'var(--ios-secondary-label)' }}>
                              {folderSyncProgress.writtenCount} new · {folderSyncProgress.skippedCount} skipped
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ios-fill)' }}>
                            <div
                              className="h-full rounded-full transition-[width] duration-200"
                              style={{
                                backgroundColor: 'var(--ios-green)',
                                width: `${
                                  folderSyncProgress.total > 0
                                    ? Math.min(100, Math.round((folderSyncProgress.current / folderSyncProgress.total) * 100))
                                    : 10
                                }%`,
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </IosInsetGroup>
                  )}

                  <IosInsetGroup
                    title="Other Export Formats"
                    footer="Full backup archives are unencrypted .zip files organized into posts/, reels/, thumbnails/, slides/, catalog.csv, and metadata.json."
                  >
                    <IosListRow
                      label="Metadata Only (JSON)"
                      subtitle="Lightweight backup of all post details, tags, notes, and collections"
                      icon={<FileJson className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />}
                      onClick={onExportBackup}
                      trailing={
                        <span className="text-xs font-semibold whitespace-nowrap" style={{ color: 'var(--ios-blue)' }}>
                          Export
                        </span>
                      }
                    />
                    {onExportCsv && (
                      <IosListRow
                        label="Spreadsheet (CSV)"
                        subtitle="Open and filter your entire catalog in Excel, Numbers, or Google Sheets"
                        icon={<FileSpreadsheet className="w-4 h-4" style={{ color: 'var(--ios-green)' }} />}
                        onClick={onExportCsv}
                        trailing={
                          <span className="text-xs font-semibold whitespace-nowrap" style={{ color: 'var(--ios-blue)' }}>
                            Export
                          </span>
                        }
                      />
                    )}
                    {onExportMarkdownZip && (
                      <IosListRow
                        label="Notes Archive (Markdown)"
                        subtitle="Folder of Markdown files ready for Obsidian, Notion, or Logseq"
                        icon={<FileArchive className="w-4 h-4" style={{ color: 'var(--ios-secondary-label)' }} />}
                        onClick={onExportMarkdownZip}
                        trailing={
                          <span className="text-xs font-semibold whitespace-nowrap" style={{ color: 'var(--ios-blue)' }}>
                            Export
                          </span>
                        }
                      />
                    )}
                    {onExportHtmlGallery && (
                      <IosListRow
                        label="Web Gallery (HTML)"
                        subtitle="Standalone offline page you can browse in any web browser"
                        icon={<Globe className="w-4 h-4" style={{ color: 'var(--ios-secondary-label)' }} />}
                        onClick={onExportHtmlGallery}
                        trailing={
                          <span className="text-xs font-semibold whitespace-nowrap" style={{ color: 'var(--ios-blue)' }}>
                            Export
                          </span>
                        }
                      />
                    )}
                  </IosInsetGroup>

                  <IosInsetGroup title="Backup Schedule">
                    <IosListRow
                      label="Backup reminder"
                      subtitle="Highlight when it has been a while since your last backup"
                      stackOnMobile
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
                </>
              )}

              {/* Cleanup & Reset */}
              {activeTab === 'maintenance' && (
                <>
                  {(onMergeAllDuplicates || onRunIntegrityCheck || (safetySnapshotMeta && onRestoreSafetySnapshot)) && (
                    <IosInsetGroup title="Library Maintenance">
                      {safetySnapshotMeta && onRestoreSafetySnapshot && (
                        <IosListRow
                          label="Undo last change"
                          subtitle={`Saved ${new Date(safetySnapshotMeta.createdAt).toLocaleString()} · ${safetySnapshotMeta.postCount.toLocaleString()} posts`}
                          stackOnMobile
                          trailing={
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
                              className="ios-btn-tinted px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Restore</span>
                            </button>
                          }
                        />
                      )}

                      {onMergeAllDuplicates && (
                        <IosListRow
                          label="Duplicate posts"
                          subtitle={
                            duplicateGroupCount > 0
                              ? `${duplicateGroupCount} repeated ${duplicateGroupCount === 1 ? 'group' : 'groups'} found — merging preserves all tags, folders, and notes.`
                              : 'No duplicate posts found.'
                          }
                          stackOnMobile
                          trailing={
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
                              className="ios-btn-secondary px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45"
                            >
                              <CopyCheck className="w-3.5 h-3.5" />
                              <span>Merge duplicates</span>
                            </button>
                          }
                        />
                      )}

                      {onRunIntegrityCheck && (
                        <IosListRow
                          label="Fix missing files"
                          subtitle="Refresh missing preview flags and remove unused leftover files."
                          stackOnMobile
                          trailing={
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
                              className="ios-btn-tinted px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45"
                            >
                              <Wrench className="w-3.5 h-3.5" />
                              <span>Check &amp; fix</span>
                            </button>
                          }
                        />
                      )}
                    </IosInsetGroup>
                  )}

                  <IosInsetGroup
                    title="Reset Library"
                    description="Permanent action. Export a full backup first if you want to keep your saved posts."
                  >
                    <div className="px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="text-[13.5px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--ios-red)' }}>
                          <ShieldAlert className="w-4 h-4" />
                          <span>Delete all local data</span>
                        </div>
                        <div className="text-[12px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                          Removes all saved posts, collections, rules, and offline media from this device.
                        </div>
                      </div>
                      {!confirmWipe ? (
                        <button
                          type="button"
                          onClick={() => setConfirmWipe(true)}
                          className="px-4 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-center"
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
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
};
