import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { MotionConfig } from 'framer-motion';
import {
  Post,
  Collection,
  ViewMode,
  ImportJob,
  ImportHistoryEntry,
  StorageSettings,
  SmartCollection,
  SmartCollectionRules,
  CreatorMeta,
  AutoTagRule,
} from './types';
import { WorkspaceShell, IosTheme, InboxPreset } from './components/layout/WorkspaceShell';
import { SyncHubDrawer } from './components/layout/SyncHubDrawer';
import { TriageStudioModal } from './components/ui/TriageStudioModal';
import { ViewTransition } from './components/layout/ViewTransition';
import { DashboardView } from './features/dashboard/DashboardView';
import { CreatorsView } from './features/creators/CreatorsView';
import { CollectionsView } from './features/collections/CollectionsView';
const ReelsFeedView = React.lazy(() =>
  import('./features/reels/ReelsFeedView').then(m => ({ default: m.ReelsFeedView }))
);
const InsightsView = React.lazy(() =>
  import('./features/insights/InsightsView').then(m => ({ default: m.InsightsView }))
);
const ImportView = React.lazy(() =>
  import('./features/import/ImportView').then(m => ({ default: m.ImportView }))
);
const StorageView = React.lazy(() =>
  import('./features/storage/StorageView').then(m => ({ default: m.StorageView }))
);
import { DEFAULT_STORAGE_SETTINGS, localDb } from './storage/indexedDbStore';
import { bulkImporter, ImportProgressSnapshot } from './import/bulkImporter';
import { mediaPipeline, MediaQueueSnapshot, MediaCompletionEvent } from './media/mediaPipeline';
import { BookmarkSearchIndex } from './search/searchIndex';
import { canonicalizeInstagramUrl, extractHashtags, extractInstagramUrlsFromText, extractShortcode, formatBytes, isSafeHttpUrl } from './utils/instagram';
import { fetchWithTimeout } from './utils/mediaStatus';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastHost, ToastMessage } from './components/ui/ToastHost';
import { CommandPaletteModal } from './components/ui/CommandPaletteModal';
import { ScrollToTopButton } from './components/ui/ScrollToTopButton';
import { ShortcutsModal } from './components/ui/ShortcutsModal';
import { TagManagerSheet } from './components/ui/TagManagerSheet';
import { ExportLibrarySheet } from './components/ui/ExportLibrarySheet';
import { AutoRulesSheet } from './components/ui/AutoRulesSheet';
import { GoogleDriveSyncCard } from './components/ui/GoogleDriveSyncCard';
import {
  InstagramAccountCard,
  ImportedInstagramApiMediaItem,
  WebSessionStatusResponse,
} from './components/ui/InstagramAccountCard';
import { BrowserHelperCard } from './components/ui/BrowserHelperCard';
import {
  HELPER_APP_SOURCE,
  HELPER_MSG_SOURCE,
  HELPER_VERSION,
  HelperCapturedPost,
  HelperDiagnosticsResult,
  HelperSkippedItem,
  HelperSyncProgress,
  dataUrlToBlob,
  sanitizeCollectedLinks,
  sanitizeSkippedItems,
  validateHelperCapturedPost,
} from './utils/browserHelperExtension';
import {
  HelperSafetyRules,
  HelperSafetyState,
  getHelperSafetyStatus,
  loadHelperSafetyRules,
  loadHelperSafetyState,
  recordHelperBatchCompleted,
  recordHelperFetchAttempt,
  recordHelperRiskCooldown,
  saveHelperSafetyRules,
  saveHelperSafetyState,
} from './utils/helperSafety';
import { summarizeLibraryFetchFlow } from './utils/fetchFlow';
import { IosSheet } from './components/ios/IosSheet';
import { BackupDiffModal, BackupRestoreOptions, ConflictResolution } from './components/ui/BackupDiffModal';
import {
  BackupRestorePreview,
  buildExportLabel,
  computeBackupRestorePreview,
  ExportFilterOptions,
  ExportFormat,
  exportCollectionLookbookHtml,
  exportPostsAsCsv,
  exportPostsAsHtmlGallery,
  exportPostsAsJson,
  exportPostsAsMarkdownZip,
  isUnfilteredExport,
  parseBackupJson,
} from './utils/exportLibrary';
import {
  createSplitFullBackupZips,
  downloadBlobFile,
  FullBackupProgress,
  FullBackupScopeOptions,
  inspectFullBackupZip,
  LastFullBackupMeta,
  loadLastFullBackupMeta,
  restoreMediaFromFullBackupZip,
  saveLastFullBackupMeta,
} from './utils/fullBackupArchive';
import {
  applyAutoRulesToLibrary,
  applyAutoRulesToPost,
  autoTagAndOrganizeLibrary,
  consolidateSimilarFolders,
  extractCaptionHashtagsToLibrary,
  extractHashtagsFromText,
  organizePostsByTags,
} from './utils/autoRules';
import { runWorkerDuplicateScan } from './search/workerClient';
import { isPostDeleted, isPostVideo, isReelPlayable, isVideoMediaUrl } from './utils/instagram';
import { findDuplicatePosts, mergeDuplicateGroup } from './utils/libraryTools';
import {
  FolderSyncProgress,
  FolderSyncResult,
  syncLibraryToLocalFolder,
} from './utils/folderSync';
import {
  buildDeltaSyncPayload,
  downloadDeltaSyncFile,
  loadLastDeltaSyncAt,
  mergeDeltaSyncPayload,
  parseDeltaSyncFile,
  saveLastDeltaSyncAt,
} from './utils/deltaSync';
import { Link as LinkIcon, Layers, RefreshCw, AlertCircle, CheckCircle2, Bookmark, Instagram, ChevronDown, ChevronUp, Loader2, Pause, Play, Square } from 'lucide-react';

const THEME_STORAGE_KEY = 'instasorter_ios_theme';

function getViewTransitionMeta(mode: ViewMode): { key: string; order: number } {
  switch (mode) {
    case 'dashboard':
    case 'offline':
      return { key: mode, order: mode === 'dashboard' ? 0 : 1 };
    case 'creators':
      return { key: 'creators', order: 2 };
    case 'collections':
      return { key: 'collections', order: 3 };
    case 'reels':
      return { key: 'reels', order: 4 };
    case 'insights':
      return { key: 'insights', order: 5 };
    case 'import':
    case 'history':
      return { key: 'settings-import', order: 6 };
    case 'media-queue':
      return { key: 'settings-queue', order: 7 };
    case 'storage':
      return { key: 'settings-storage', order: 8 };
    case 'settings':
      return { key: 'settings-general', order: 9 };
    default:
      return { key: mode, order: 0 };
  }
}

const VIEW_TO_HASH: Record<ViewMode, string> = {
  dashboard: 'library',
  grouped: 'library',
  offline: 'offline',
  creators: 'creators',
  collections: 'collections',
  reels: 'reels',
  insights: 'insights',
  import: 'import',
  history: 'history',
  'media-queue': 'downloads',
  storage: 'storage',
  settings: 'settings',
};

function getInitialViewFromHash(): ViewMode {
  if (typeof window === 'undefined') return 'offline';
  const raw = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (!raw) return 'offline';
  const entry = (Object.entries(VIEW_TO_HASH) as [ViewMode, string][]).find(
    ([, hash]) => hash === raw
  );
  return entry ? entry[0] : 'offline';
}

function getDocumentTitleForView(mode: ViewMode): string {
  switch (mode) {
    case 'offline':
      return 'Offline — Instasorter';
    case 'creators':
      return 'Creators — Instasorter';
    case 'collections':
      return 'Collections — Instasorter';
    case 'reels':
      return 'Reels — Instasorter';
    case 'insights':
      return 'Insights — Instasorter';
    case 'import':
    case 'history':
      return 'Import — Instasorter';
    case 'media-queue':
      return 'Downloads — Instasorter';
    case 'storage':
      return 'Storage — Instasorter';
    case 'settings':
      return 'Settings — Instasorter';
    default:
      return 'Library — Instasorter';
  }
}

export function App() {
  const [theme, setTheme] = useState<IosTheme>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
        if (saved === 'dark' || saved === 'light') return saved;
      } catch {
        // Ignore storage read errors in restricted contexts
      }
    }
    return 'light';
  });

  const [recentPostIds, setRecentPostIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem('instasorter:recent_post_ids');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string').slice(0, 6) : [];
    } catch {
      return [];
    }
  });

  const [viewMode, setViewMode] = useState<ViewMode>(() => getInitialViewFromHash());
  const [selectedCreatorFilter, setSelectedCreatorFilter] = useState<string | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [smartCollections, setSmartCollections] = useState<SmartCollection[]>([]);
  const [creatorProfiles, setCreatorProfiles] = useState<Record<string, CreatorMeta>>({});
  const [exportSheetFormat, setExportSheetFormat] = useState<ExportFormat | null>(null);
  const [fullBackupProgress, setFullBackupProgress] = useState<FullBackupProgress | null>(null);
  const [lastFullBackupMeta, setLastFullBackupMeta] = useState<LastFullBackupMeta | null>(() =>
    loadLastFullBackupMeta()
  );
  const fullBackupAbortRef = useRef<AbortController | null>(null);
  const [isDbReady, setIsDbReady] = useState(false);
  const [isFullLibraryLoaded, setIsFullLibraryLoaded] = useState(false);
  const [reelsContext, setReelsContext] = useState<{ postIds: string[]; label: string } | null>(null);
  const [safetySnapshotMeta, setSafetySnapshotMeta] = useState<{
    createdAt: number;
    reason: string;
    postCount: number;
    byteSize: number;
  } | null>(null);
  const driveReminderShownRef = useRef(false);
  const dailyHelperReminderShownRef = useRef(false);
  const [focusPostId, setFocusPostId] = useState<string | null>(null);
  const [pendingCollectionId, setPendingCollectionId] = useState<string | null>(null);

  const [showAddUrlModal, setShowAddUrlModal] = useState(false);
  const [addUrlTab, setAddUrlTab] = useState<'single' | 'batch'>('single');
  const [singleUrlInput, setSingleUrlInput] = useState('');
  const [batchUrlsInput, setBatchUrlsInput] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<{
    canonicalUrl: string;
    shortcode: string;
    isReel: boolean;
    mediaType: Post['mediaType'];
    mediaUrl?: string;
    thumbnailUrl?: string;
    authorName?: string;
    authorFullName?: string;
    caption?: string;
    width?: number;
    height?: number;
    slides?: { url: string; type: 'image' | 'video'; width?: number; height?: number }[];
    takenAt?: number;
  } | null>(null);

  const [importProgress, setImportProgress] = useState<ImportProgressSnapshot | null>(null);
  const [incompleteCheckpoints, setIncompleteCheckpoints] = useState<ImportJob[]>([]);
  const [importHistory, setImportHistory] = useState<ImportHistoryEntry[]>([]);
  const [storageSettings, setStorageSettings] = useState<StorageSettings>(DEFAULT_STORAGE_SETTINGS);
  const [mediaSnapshot, setMediaSnapshot] = useState<MediaQueueSnapshot>(() =>
    mediaPipeline.getSnapshot()
  );

  const searchIndexRef = useRef<BookmarkSearchIndex>(new BookmarkSearchIndex());
  const postsRef = useRef<Post[]>(posts);
  postsRef.current = posts;
  const pendingCompletionsRef = useRef<Map<string, MediaCompletionEvent>>(new Map());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollByViewRef = useRef<Record<string, number>>({});
  const attachCoverInputRef = useRef<HTMLInputElement | null>(null);
  const attachCoverPostIdRef = useRef<string | null>(null);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showSyncHub, setShowSyncHub] = useState(false);
  const [showTriageStudio, setShowTriageStudio] = useState(false);
  const [activeInboxPreset, setActiveInboxPreset] = useState<InboxPreset>('all');
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showTagManager, setShowTagManager] = useState(false);
  const [externalTagFilter, setExternalTagFilter] = useState<string | null>(null);
  const [autoRules, setAutoRules] = useState<AutoTagRule[]>([]);
  const autoRulesRef = useRef<AutoTagRule[]>(autoRules);
  autoRulesRef.current = autoRules;
  const storageSettingsRef = useRef<StorageSettings>(storageSettings);
  storageSettingsRef.current = storageSettings;
  const autoOrganizedOnLoadRef = useRef(false);
  const [showAutoRules, setShowAutoRules] = useState(false);
  const [diffPreview, setDiffPreview] = useState<{
    preview: BackupRestorePreview;
    sourceLabel: string;
  } | null>(null);
  const [duplicateGroupCount, setDuplicateGroupCount] = useState(0);
  const [igSession, setIgSession] = useState<WebSessionStatusResponse | null>(null);
  const [showIgLoginModal, setShowIgLoginModal] = useState(false);
  const [showLegacyWebLogin, setShowLegacyWebLogin] = useState(false);
  const [helperConnected, setHelperConnected] = useState(false);
  const [helperVersion, setHelperVersion] = useState<string | undefined>(undefined);
  const [helperSyncProgress, setHelperSyncProgress] = useState<HelperSyncProgress | null>(null);
  const [helperPendingQueueCount, setHelperPendingQueueCount] = useState(0);
  const [helperLastSkipped, setHelperLastSkipped] = useState<HelperSkippedItem[]>([]);
  const [helperDiagnostics, setHelperDiagnostics] = useState<HelperDiagnosticsResult | null>(null);
  const [helperAutoFetch, setHelperAutoFetch] = useState<boolean>(false);
  const [helperSafetyRules, setHelperSafetyRules] = useState<HelperSafetyRules>(() => loadHelperSafetyRules());
  const [helperSafetyState, setHelperSafetyState] = useState<HelperSafetyState>(() => loadHelperSafetyState());
  const [safetyClockNow, setSafetyClockNow] = useState<number>(() => Date.now());
  const collectionsRef = useRef<Collection[]>(collections);
  collectionsRef.current = collections;
  const autoAttemptedUrlsRef = useRef<Set<string>>(new Set());
  const helperSyncActiveRef = useRef(false);
  helperSyncActiveRef.current = Boolean(helperSyncProgress?.active);
  const helperSafetyRulesRef = useRef<HelperSafetyRules>(helperSafetyRules);
  helperSafetyRulesRef.current = helperSafetyRules;
  const helperSafetyStateRef = useRef<HelperSafetyState>(helperSafetyState);
  helperSafetyStateRef.current = helperSafetyState;

  const helperSafetyStatus = useMemo(
    () => getHelperSafetyStatus(helperSafetyState, helperSafetyRules, safetyClockNow),
    [helperSafetyState, helperSafetyRules, safetyClockNow]
  );

  useEffect(() => {
    if (helperSafetyStatus.cooldownRemainingMs <= 0) return;
    const interval = window.setInterval(() => {
      setSafetyClockNow(Date.now());
    }, helperSafetyStatus.cooldownRemainingMs < 10 * 60 * 1000 ? 1000 : 15_000);
    return () => window.clearInterval(interval);
  }, [helperSafetyStatus.cooldownRemainingMs > 0, helperSafetyStatus.cooldownUntil]);

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts(prev => [...prev.slice(-2), { ...toast, id }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/instagram-web/status', {
      credentials: 'include',
      cache: 'no-store',
    })
      .then(async res => {
        if (!res.ok) return null;
        return (await res.json()) as WebSessionStatusResponse;
      })
      .then(data => {
        if (!cancelled && data) setIgSession(data);
      })
      .catch(() => {
        // Ignore transient startup errors
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, theme);
      } catch {
        // Ignore storage write errors in restricted contexts
      }
    }
  }, [theme]);

  const applyWithViewTransition = useCallback((fn: () => void) => {
    if (typeof document === 'undefined') {
      fn();
      return;
    }
    const reduced =
      document.documentElement.dataset.reducedMotion === 'true' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (!reduced && typeof doc.startViewTransition === 'function') {
      doc.startViewTransition(() => {
        fn();
      });
    } else {
      fn();
    }
  }, []);

  const handleChangeTheme = useCallback(
    (next: IosTheme | ((prev: IosTheme) => IosTheme)) => {
      applyWithViewTransition(() => {
        setTheme(next);
      });
    },
    [applyWithViewTransition]
  );

  // Sync URL hash and document title with active view for deep links, browser back/forward, and automated navigation
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = getDocumentTitleForView(viewMode);
    }
    if (typeof window !== 'undefined') {
      const desired = `#/${VIEW_TO_HASH[viewMode] || 'library'}`;
      if (window.location.hash !== desired) {
        window.history.replaceState(null, '', desired);
      }
    }
  }, [viewMode]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onHashChange = () => {
      const next = getInitialViewFromHash();
      setViewMode(prev => (prev === next ? prev : next));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.classList.toggle('reduce-motion', Boolean(storageSettings.reducedMotion));
    root.classList.toggle('density-compact', storageSettings.density === 'compact');
    root.dataset.reducedMotion = storageSettings.reducedMotion ? 'true' : 'false';
    root.dataset.density = storageSettings.density === 'compact' ? 'compact' : 'comfortable';
    root.dataset.accent = storageSettings.accentColor || 'blue';
    root.dataset.darkSurface = storageSettings.darkSurface || 'oled';
  }, [
    storageSettings.reducedMotion,
    storageSettings.density,
    storageSettings.accentColor,
    storageSettings.darkSurface,
  ]);

  // Warn before closing tab during active bulk import
  const isImportActive = importProgress?.status === 'parsing' || importProgress?.status === 'importing';
  useEffect(() => {
    if (!isImportActive) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isImportActive]);

  // Global keyboard shortcuts: Cmd/Ctrl+K, /, ?
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette(prev => !prev);
        return;
      }
      if (
        inInput ||
        showAddUrlModal ||
        showCommandPalette ||
        showShortcuts ||
        showTagManager
      ) {
        if (e.key === 'Escape' && showAddUrlModal) {
          e.preventDefault();
          resetAddUrlModal();
        }
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts(prev => !prev);
      } else if (e.key === '/') {
        const searchInput = document.querySelector<HTMLInputElement>('input[type="search"], input[placeholder*="Search"]');
        if (searchInput) {
          e.preventDefault();
          searchInput.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showAddUrlModal, showCommandPalette, showShortcuts, showTagManager]);

  const refreshHistoryAndCheckpoints = async () => {
    const [hist, cps] = await Promise.all([
      localDb.getImportHistory(),
      localDb.getIncompleteImportJobs(),
    ]);
    setImportHistory(hist);
    setIncompleteCheckpoints(cps);
  };

  const reloadFromIndexedDb = async (): Promise<Post[]> => {
    const [
      loadedPosts,
      loadedCollections,
      loadedSettings,
      loadedSmart,
      loadedCreators,
      loadedRules,
      snapshotMeta,
    ] = await Promise.all([
      localDb.getAllBookmarks(),
      localDb.getAllCollections(),
      localDb.getSettings(),
      localDb.getSmartCollections(),
      localDb.getCreatorProfiles(),
      localDb.getAutoRules(),
      localDb.getSafetySnapshotMeta(),
    ]);
    setPosts(loadedPosts);
    setCollections(loadedCollections);
    setStorageSettings(loadedSettings);
    setSmartCollections(loadedSmart);
    setCreatorProfiles(loadedCreators);
    setAutoRules(loadedRules);
    setSafetySnapshotMeta(snapshotMeta);
    await refreshHistoryAndCheckpoints();
    return loadedPosts;
  };

  useEffect(() => {
    let mounted = true;
    (async () => {
      // Fast first paint: hydrate the most recent 150 bookmarks before full library scan
      try {
        const [recent, quickSettings, quickCollections] = await Promise.all([
          localDb.getRecentBookmarks(150),
          localDb.getSettings(),
          localDb.getAllCollections(),
        ]);
        if (!mounted) return;
        if (recent.length > 0) {
          setPosts(recent);
          setCollections(quickCollections);
          setStorageSettings(quickSettings);
          setIsDbReady(true);
        }
      } catch {
        // Fall through to full hydration
      }

      await localDb.migrateLegacyLocalStorage([], []);
      // Run one-time legacy data cleanups only once instead of scanning 20k+ bookmarks on every launch
      const [sampleCleaned, placeholderCleaned] = await Promise.all([
        localDb.getSettingFlag('sample_data_cleaned_v1'),
        localDb.getSettingFlag('placeholder_media_cleaned_v1'),
      ]);
      if (!sampleCleaned) {
        await localDb.removeSeededSampleData();
        await localDb.setSettingFlag('sample_data_cleaned_v1', true);
      }
      if (!placeholderCleaned) {
        await localDb.cleanupPlaceholderMedia();
        await localDb.setSettingFlag('placeholder_media_cleaned_v1', true);
      }
      if (!mounted) return;
      const loadedPosts = await reloadFromIndexedDb();
      // Pass already-loaded bookmarks to avoid a redundant full-table IndexedDB read
      await mediaPipeline.init(loadedPosts);
      if (!mounted) return;
      try {
        const [latestSettings, latestCreators] = await Promise.all([
          localDb.getSettings(),
          localDb.getCreatorProfiles(),
        ]);
        if (latestSettings.backgroundFetchEnabled !== false) {
          const uniqueHandles = new Set<string>();
          for (const p of loadedPosts) {
            const raw = (p.creatorUsername || '').trim().replace(/^@/, '').toLowerCase();
            if (!raw || raw === 'instagram_user') continue;
            if (!latestCreators[raw]?.avatarUrl && !p.creatorAvatarUrl) {
              uniqueHandles.add(raw);
            }
          }
          if (uniqueHandles.size > 0) {
            mediaPipeline.queueMissingCreatorAvatars(Array.from(uniqueHandles));
          }
        }
      } catch {
        // Non-fatal
      }
      setIsFullLibraryLoaded(true);
      setIsDbReady(true);
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const lastCollectionsRef = useRef<Collection[] | null>(null);
  useMemo(() => {
    const collectionsUnchanged = lastCollectionsRef.current === collections;
    if (collectionsUnchanged && searchIndexRef.current.syncPostsLight(posts)) {
      return;
    }
    lastCollectionsRef.current = collections;
    searchIndexRef.current.rebuild(posts, collections);
  }, [posts, collections]);

  const postsByIdMap = useMemo(() => {
    const map = new Map<string, Post>();
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i];
      map.set(p.id, p);
    }
    return map;
  }, [posts]);

  useEffect(() => {
    const applyMediaCompletionToPost = (p: Post, event: MediaCompletionEvent): Post => {
      const nextTags =
        event.tags && event.tags.length > 0
          ? Array.from(
              new Set([
                ...(p.tags || []).filter(t => t !== 'imported'),
                ...event.tags,
              ])
            )
          : p.tags;

      let nextMediaRefs = p.mediaRefs;
      if (event.width && event.height && event.width > 0 && event.height > 0) {
        if (p.mediaRefs && p.mediaRefs.length > 0) {
          const first = p.mediaRefs[0];
          if (first.width !== event.width || first.height !== event.height) {
            nextMediaRefs = [
              { ...first, width: event.width, height: event.height },
              ...p.mediaRefs.slice(1),
            ];
          }
        } else {
          nextMediaRefs = [
            {
              url: p.mediaUrl || p.thumbnailUrl,
              type: p.mediaType === 'video' ? 'video' : 'image',
              width: event.width,
              height: event.height,
            },
          ];
        }
      }

      const incomingSlides = event.additionalSlides;
      const existingSlides = p.additionalSlides || [];
      const incomingHasDims = Boolean(incomingSlides?.some(s => s.width && s.height));
      const existingHasDims = existingSlides.some(s => s.width && s.height);
      const nextSlides =
        incomingSlides &&
        incomingSlides.length > 0 &&
        (incomingSlides.length > existingSlides.length ||
          (incomingSlides.length === existingSlides.length && incomingHasDims && !existingHasDims))
          ? incomingSlides
          : p.additionalSlides;

      const nextCanonicalUrl = event.resolvedCanonicalUrl || p.canonicalUrl;
      const nextPostUrl = event.resolvedCanonicalUrl || p.postUrl;
      const nextShortcode =
        event.resolvedCanonicalUrl && event.resolvedCanonicalUrl !== p.postUrl
          ? extractShortcode(event.resolvedCanonicalUrl) || p.shortcode
          : p.shortcode;

      return {
        ...p,
        shortcode: nextShortcode,
        canonicalUrl: nextCanonicalUrl,
        postUrl: nextPostUrl,
        mediaStatus: event.mediaStatus,
        thumbnailStatus: event.thumbnailStatus,
        mediaSizeBytes: event.byteSize ?? p.mediaSizeBytes,
        cachedMimeType: event.mimeType ?? p.cachedMimeType,
        hasVideoCache: event.hasVideoCache ?? p.hasVideoCache,
        hasPosterBlob: event.hasPosterBlob ?? p.hasPosterBlob,
        hasThumbBlob: event.hasThumbBlob ?? p.hasThumbBlob,
        videoDurationSec: event.videoDurationSec ?? p.videoDurationSec,
        cachedSlideIndices: event.cachedSlideIndices ?? p.cachedSlideIndices,
        failedSlideIndices: event.failedSlideIndices ?? p.failedSlideIndices,
        expectedCarouselSlides: event.expectedCarouselSlides ?? p.expectedCarouselSlides,
        contentHash: event.contentHash ?? p.contentHash,
        isPartialMetadata: event.isPartialMetadata ?? p.isPartialMetadata,
        fetchDiagnostic: event.fetchDiagnostic ?? p.fetchDiagnostic,
        mediaError: event.error,
        mediaType:
          nextSlides && nextSlides.length > 1
            ? 'carousel'
            : event.mediaType ?? p.mediaType,
        isReel: event.mediaType === 'video' ? true : p.isReel,
        mediaRefs: nextMediaRefs,
        additionalSlides: nextSlides,
        tags: nextTags,
        caption: event.caption || p.caption,
        creatorUsername: event.authorName || p.creatorUsername,
        creatorFullName: event.authorFullName ?? p.creatorFullName,
        creatorAvatarUrl: event.authorAvatarUrl || p.creatorAvatarUrl,
        originalTimestamp: event.takenAt ?? p.originalTimestamp,
        mediaUrl: event.mediaUrl || p.mediaUrl,
        thumbnailUrl: event.thumbnailUrl || p.thumbnailUrl,
      };
    };

    const flushPendingCompletions = () => {
      flushTimerRef.current = null;
      if (pendingCompletionsRef.current.size === 0) return;
      const batch = new Map(pendingCompletionsRef.current);
      pendingCompletionsRef.current.clear();

      const currentRules = autoRulesRef.current;
      const shouldAutoFile = storageSettingsRef.current.autoOrganizeByTags !== false;
      const newlyChangedToPersist: Post[] = [];
      const createdColsBatch: Collection[] = [];
      let workingCols = collectionsRef.current;
      const updatedById = new Map<string, Post>();

      for (const p of postsRef.current) {
        const ev = batch.get(p.id);
        if (!ev) continue;
        let updatedPost = applyMediaCompletionToPost(p, ev);

        // If new caption/tags arrived from fetcher, run caption hashtag extraction + rules + folder filing
        const gainedCaption = Boolean(ev.caption && ev.caption !== p.caption);
        const gainedTags = Boolean(ev.tags && ev.tags.length > 0);
        if (gainedCaption || gainedTags) {
          let postModifiedByAuto = false;
          if (gainedCaption && ev.caption) {
            const extracted = extractHashtagsFromText(ev.caption, 6);
            if (extracted.length > 0) {
              const tagSet = new Set(
                (updatedPost.tags || []).map(t => t.replace(/^#/, '').trim().toLowerCase()).filter(Boolean)
              );
              const beforeSize = tagSet.size;
              for (const h of extracted) tagSet.add(h);
              if (tagSet.size > beforeSize) {
                if (tagSet.has('imported') && tagSet.size > 1) tagSet.delete('imported');
                updatedPost = { ...updatedPost, tags: Array.from(tagSet) };
                postModifiedByAuto = true;
              }
            }
          }
          if (currentRules.length > 0) {
            const ruled = applyAutoRulesToPost(updatedPost, currentRules);
            if (ruled.changed) {
              updatedPost = ruled.updated;
              postModifiedByAuto = true;
            }
          }
          if (shouldAutoFile) {
            const orgRes = organizePostsByTags([updatedPost], workingCols, {
              rules: currentRules,
              createMissingFolders: true,
              minPostsForNewFolder: 2,
              cleanImportedTag: true,
            });
            if (orgRes.createdCollections.length > 0) {
              workingCols = [...workingCols, ...orgRes.createdCollections];
              createdColsBatch.push(...orgRes.createdCollections);
            }
            if (orgRes.modifiedPostsCount > 0) {
              updatedPost = orgRes.updatedPosts[0];
              postModifiedByAuto = true;
            }
          }
          if (postModifiedByAuto) {
            newlyChangedToPersist.push(updatedPost);
          }
        }
        updatedById.set(p.id, updatedPost);
      }

      if (updatedById.size === 0) return;

      setPosts(prev => {
        let changed = false;
        const next = prev.map(p => {
          const replacement = updatedById.get(p.id);
          if (!replacement) return p;
          changed = true;
          return replacement;
        });
        return changed ? next : prev;
      });

      if (createdColsBatch.length > 0) {
        const existingIds = new Set(collectionsRef.current.map(c => c.id));
        const uniqueNew = createdColsBatch.filter(c => !existingIds.has(c.id));
        if (uniqueNew.length > 0) {
          const nextCols = [...collectionsRef.current, ...uniqueNew];
          collectionsRef.current = nextCols;
          setCollections(nextCols);
          void localDb.bulkPutCollections(uniqueNew);
        }
      }
      if (newlyChangedToPersist.length > 0) {
        void localDb.bulkPutBookmarks(newlyChangedToPersist);
      }
    };

    const unsubImport = bulkImporter.subscribe(snap => {
      setImportProgress(snap);
    });
    const unsubMediaSnap = mediaPipeline.subscribeSnapshot(snap => {
      setMediaSnapshot(snap);
    });
    const unsubMediaComplete = mediaPipeline.subscribeComplete(event => {
      pendingCompletionsRef.current.set(event.postId, event);
      if (!flushTimerRef.current) {
        flushTimerRef.current = setTimeout(flushPendingCompletions, 400);
      }
    });
    const unsubAvatarUpdated = mediaPipeline.onAvatarUpdated(event => {
      if (!event.username || !event.avatarUrl) return;
      const key = event.username.trim().replace(/^@/, '').toLowerCase();
      setCreatorProfiles(prev => {
        const existing = prev[key];
        if (existing?.avatarUrl === event.avatarUrl) return prev;
        const now = Date.now();
        return {
          ...prev,
          [key]: {
            ...(existing || { username: key }),
            username: existing?.username || key,
            avatarUrl: event.avatarUrl,
            avatarUpdatedAt: now,
            updatedAt: now,
          },
        };
      });
    });

    return () => {
      unsubImport();
      unsubMediaSnap();
      unsubMediaComplete();
      unsubAvatarUpdated();
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };
  }, []);

  const indexStats = searchIndexRef.current.getStats();
  const offlineReadyCount = indexStats.offlineReady;
  const { unsortedCount, favoritesCount, needsRefreshCount, cachedMediaBytesTotal } = useMemo(() => {
    let unsorted = 0;
    let favs = 0;
    let refresh = 0;
    let bytes = 0;
    for (const p of posts) {
      if (!p.collectionIds || p.collectionIds.length === 0) unsorted++;
      if (p.isFavorite) favs++;
      if (p.mediaStatus === 'failed' || p.mediaStatus === 'not_available' || p.isPartialMetadata) {
        refresh++;
      }
      if (p.mediaSizeBytes && p.mediaSizeBytes > 0) bytes += p.mediaSizeBytes;
    }
    return {
      unsortedCount: unsorted,
      favoritesCount: favs,
      needsRefreshCount: refresh,
      cachedMediaBytesTotal: bytes,
    };
  }, [posts]);

  const handleToggleFavorite = useCallback(
    async (id: string) => {
      const snapshot = postsRef.current.find(p => p.id === id);
      if (!snapshot) return;
      const nextFav = !snapshot.isFavorite;
      const updated = { ...snapshot, isFavorite: nextFav };
      setPosts(prev => prev.map(p => (p.id === id ? updated : p)));
      await localDb.putBookmark(updated);
      if (nextFav && updated.creatorUsername) {
        mediaPipeline.recordCreatorInteraction(updated.creatorUsername, 3);
      }
      if (!nextFav) {
        pushToast({
          message: 'Removed from favorites',
          onUndo: () => {
            void localDb.putBookmark(snapshot);
            setPosts(prev => prev.map(p => (p.id === id ? snapshot : p)));
          },
        });
      }
    },
    [pushToast]
  );

  const handleDeletePost = useCallback(
    async (id: string) => {
      const snapshot = postsRef.current.find(p => p.id === id);
      mediaPipeline.cancelJob(id);
      setPosts(prev => prev.filter(p => p.id !== id));
      await localDb.deleteBookmark(id);
      if (snapshot) {
        pushToast({
          message: 'Post removed from library',
          onUndo: () => {
            void localDb.putBookmark(snapshot);
            setPosts(prev => (prev.some(p => p.id === snapshot.id) ? prev : [snapshot, ...prev]));
          },
        });
      }
    },
    [pushToast]
  );

  const handleUpdateCollections = useCallback(
    async (postId: string, collectionIds: string[]) => {
      const snapshot = postsRef.current.find(p => p.id === postId);
      if (!snapshot) return;
      const target = { ...snapshot, collectionIds };
      const removedFromCollection =
        (snapshot.collectionIds?.length || 0) > collectionIds.length;
      setPosts(prev => prev.map(p => (p.id === postId ? target : p)));
      await localDb.putBookmark(target);
      if (removedFromCollection) {
        pushToast({
          message: 'Removed from collection',
          onUndo: () => {
            void localDb.putBookmark(snapshot);
            setPosts(prev => prev.map(p => (p.id === postId ? snapshot : p)));
          },
        });
      }
    },
    [pushToast]
  );

  const persistAutoCreatedCollections = useCallback(async (createdCols: Collection[]) => {
    if (createdCols.length === 0) return;
    const existingIds = new Set(collectionsRef.current.map(c => c.id));
    const uniqueNew = createdCols.filter(c => !existingIds.has(c.id));
    if (uniqueNew.length === 0) return;
    await localDb.bulkPutCollections(uniqueNew);
    const merged = [...collectionsRef.current, ...uniqueNew];
    collectionsRef.current = merged;
    setCollections(prev => {
      const ids = new Set(prev.map(c => c.id));
      return [...prev, ...uniqueNew.filter(c => !ids.has(c.id))];
    });
  }, []);

  const handleUpdatePost = useCallback(async (updated: Post) => {
    let nextPost = updated;
    const prevPost = postsRef.current.find(p => p.id === updated.id);
    const prevTagsSig = (prevPost?.tags || []).map(t => t.toLowerCase()).sort().join('|');
    const nextTagsSig = (updated.tags || []).map(t => t.toLowerCase()).sort().join('|');
    const tagsChanged = prevTagsSig !== nextTagsSig;

    if (tagsChanged && storageSettingsRef.current.autoOrganizeByTags !== false) {
      const orgRes = organizePostsByTags([nextPost], collectionsRef.current, {
        rules: autoRulesRef.current,
        createMissingFolders: true,
        minPostsForNewFolder: 1,
        cleanImportedTag: true,
      });
      if (orgRes.createdCollections.length > 0) {
        await persistAutoCreatedCollections(orgRes.createdCollections);
      }
      if (orgRes.modifiedPostsCount > 0) {
        nextPost = orgRes.updatedPosts[0];
      }
    }

    setPosts(prev => prev.map(p => (p.id === nextPost.id ? nextPost : p)));
    await localDb.putBookmark(nextPost);
  }, [persistAutoCreatedCollections]);

  const handleRefreshPost = useCallback((post: Post) => {
    setPosts(prev =>
      prev.map(p =>
        p.id === post.id
          ? { ...p, mediaStatus: 'pending', thumbnailStatus: 'queued', mediaError: undefined }
          : p
      )
    );
    mediaPipeline.enqueuePost(post, 1, true);
  }, []);

  const handleRecheckCachedMedia = async (targetPostIds?: string[]) => {
    const res = await mediaPipeline.recheckCachedMediaStatus(targetPostIds);
    setPosts(res.updatedPosts);
    return {
      checkedCount: res.checkedCount,
      verifiedCount: res.verifiedCount,
      repairedCount: res.repairedCount,
      requeuedCount: res.requeuedCount,
    };
  };

  const handleAttachManualMedia = useCallback(
    async (postId: string, file: File) => {
      const mimeType = file.type || (file.name.toLowerCase().endsWith('.mp4') ? 'video/mp4' : 'image/jpeg');
      const isVideo = mimeType.startsWith('video/');
      const now = Date.now();
      await localDb.putMediaBlob(
        {
          postId,
          blob: file,
          mimeType,
          mediaKind: isVideo ? 'video' : 'image',
          byteSize: file.size,
          lastAccessedAt: now,
          createdAt: now,
          pinned: true,
        },
        storageSettings.maxCacheBytes,
        storageSettings.preferredMediaBackend
      );

      const db = await localDb.getDb();
      const existing = (await db.get('bookmarks', postId)) || postsRef.current.find(p => p.id === postId);
      const manualDiag = {
        strategy: 'manual',
        statusType: 'ok' as const,
        reasonCode: 'ok' as const,
        fetchedAt: now,
      };
      if (existing) {
        const updated: Post = {
          ...existing,
          mediaStatus: 'cached',
          thumbnailStatus: 'loaded',
          cachedMimeType: mimeType,
          hasVideoCache: isVideo,
          mediaSizeBytes: file.size,
          mediaError: undefined,
          isPartialMetadata: false,
          fetchDiagnostic: manualDiag,
          ...(isVideo ? { mediaType: 'video' as const, isReel: true } : {}),
        };
        await localDb.putBookmark(updated);
        setPosts(prev => prev.map(p => (p.id === postId ? updated : p)));
      }

      mediaPipeline.notifyCustomCoverSaved(postId, file.size, mimeType);
      pushToast({
        message: isVideo ? 'Video attached to post' : 'Cover image attached to post',
        tone: 'success',
      });
    },
    [pushToast, storageSettings.maxCacheBytes, storageSettings.preferredMediaBackend]
  );

  const fetchFlowSummary = useMemo(() => summarizeLibraryFetchFlow(posts), [posts]);
  const deletedPostsCount = fetchFlowSummary.deleted;
  const blockedPostsForHelper = fetchFlowSummary.eligibleForExtension;
  const waitingForScraperCount = fetchFlowSummary.waitingForPublic;

  const ensureCollectionByHint = useCallback(async (rawHint?: string): Promise<string | null> => {
    const clean = (rawHint || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!clean) return null;
    const lower = clean.toLowerCase();
    const existing = collectionsRef.current.find(c => c.name.trim().toLowerCase() === lower);
    if (existing) return existing.id;
    const newCol: Collection = {
      id: `col_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: clean,
      description: 'Imported via InstaSorter Browser Helper',
      createdAt: Date.now(),
      order: collectionsRef.current.length,
    };
    await localDb.putCollection(newCol);
    collectionsRef.current = [...collectionsRef.current, newCol];
    setCollections(prev => (prev.some(c => c.id === newCol.id) ? prev : [...prev, newCol]));
    return newCol.id;
  }, []);

  const handleImportHelperPosts = useCallback(
    async (rawItems: HelperCapturedPost[]): Promise<{ added: number; updated: number }> => {
      const now = Date.now();
      const validItems: HelperCapturedPost[] = [];
      for (const raw of rawItems) {
        const clean = validateHelperCapturedPost(raw);
        if (clean) validItems.push(clean);
      }
      if (validItems.length === 0) return { added: 0, updated: 0 };

      const existingByCanonical = new Map<string, Post>();
      const existingByShortcode = new Map<string, Post>();
      for (const p of postsRef.current) {
        if (p.canonicalUrl) existingByCanonical.set(p.canonicalUrl, p);
        if (p.shortcode) existingByShortcode.set(p.shortcode, p);
      }

      const toCreate: Post[] = [];
      const toUpdate: Post[] = [];
      const toQueue: Post[] = [];

      for (const item of validItems) {
        const existing =
          existingByCanonical.get(item.canonicalUrl) ||
          existingByShortcode.get(item.shortcode);
        const postId = existing?.id || `bm_${item.shortcode}`;
        let cachedBytes = 0;
        let cachedMime: string | undefined;
        let hasVideoCache = Boolean(existing?.hasVideoCache);

        const hintCollectionId = item.collectionHint
          ? await ensureCollectionByHint(item.collectionHint)
          : null;

        const isVideoPost = item.mediaType === 'video' || Boolean(item.isReel);
        const hasValidIncomingVideoUrl = Boolean(item.mediaUrl && isVideoMediaUrl(item.mediaUrl));
        let hasPosterBlob = Boolean(existing?.hasPosterBlob);

        if (item.videoDataUrl) {
          const videoBlob = dataUrlToBlob(item.videoDataUrl, true);
          if (videoBlob && videoBlob.size > 0) {
            cachedBytes = videoBlob.size;
            cachedMime = videoBlob.type || 'video/mp4';
            hasVideoCache = true;
            await localDb.putMediaBlob(
              {
                postId,
                blob: videoBlob,
                mimeType: cachedMime,
                mediaKind: 'video',
                byteSize: videoBlob.size,
                lastAccessedAt: now,
                createdAt: now,
                pinned: true,
              },
              storageSettings.maxCacheBytes,
              storageSettings.preferredMediaBackend
            );
          }
        }

        if (item.posterDataUrl) {
          const blob = dataUrlToBlob(item.posterDataUrl);
          if (blob && blob.size > 0) {
            if (isVideoPost) {
              hasPosterBlob = true;
            } else if (!hasVideoCache) {
              cachedBytes = blob.size;
              cachedMime = blob.type || 'image/jpeg';
            }
            await localDb.putMediaBlob(
              {
                postId: isVideoPost ? `${postId}__poster` : postId,
                blob,
                mimeType: blob.type || 'image/jpeg',
                mediaKind: 'image',
                byteSize: blob.size,
                lastAccessedAt: now,
                createdAt: now,
                pinned: true,
              },
              storageSettings.maxCacheBytes,
              storageSettings.preferredMediaBackend
            );
          }
        }

        if (item.avatarDataUrl && item.creatorUsername) {
          const avatarBlob = dataUrlToBlob(item.avatarDataUrl);
          if (avatarBlob && avatarBlob.size > 0) {
            await localDb.putMediaBlob(
              {
                postId: `avatar__${item.creatorUsername.toLowerCase()}`,
                blob: avatarBlob,
                mimeType: avatarBlob.type || 'image/jpeg',
                mediaKind: 'image',
                byteSize: avatarBlob.size,
                lastAccessedAt: now,
                createdAt: now,
                pinned: true,
              },
              storageSettings.maxCacheBytes,
              storageSettings.preferredMediaBackend
            );
          }
        }

        const cachedSlideIndices: number[] = cachedBytes > 0 ? [0] : [];
        if (Array.isArray(item.slides) && item.slides.length > 1) {
          for (let sIdx = 0; sIdx < item.slides.length; sIdx++) {
            const slideDataUrl = item.slides[sIdx]?.dataUrl;
            if (!slideDataUrl) continue;
            const slideBlob = dataUrlToBlob(slideDataUrl);
            if (!slideBlob || slideBlob.size === 0) continue;
            if (sIdx === 0 && cachedBytes > 0) continue;
            await localDb.putMediaBlob(
              {
                postId: sIdx === 0 ? postId : `${postId}__slide_${sIdx}`,
                blob: slideBlob,
                mimeType: slideBlob.type || 'image/jpeg',
                mediaKind: 'image',
                byteSize: slideBlob.size,
                lastAccessedAt: now,
                createdAt: now,
                pinned: true,
              },
              storageSettings.maxCacheBytes,
              storageSettings.preferredMediaBackend
            );
            if (sIdx === 0) {
              cachedBytes = slideBlob.size;
              cachedMime = slideBlob.type || 'image/jpeg';
            }
            if (!cachedSlideIndices.includes(sIdx)) {
              cachedSlideIndices.push(sIdx);
            }
          }
          cachedSlideIndices.sort((a, b) => a - b);
        }

        const refs =
          item.slides && item.slides.length > 0
            ? item.slides
                .filter(s => Boolean(s.url))
                .map(s => ({
                  url: s.url,
                  type: s.type,
                  width: s.width,
                  height: s.height,
                }))
            : item.mediaUrl || item.thumbnailUrl
            ? [{ url: item.mediaUrl || item.thumbnailUrl, type: item.mediaType === 'video' ? ('video' as const) : ('image' as const) }]
            : [];

        const diag = {
          strategy: 'browser-helper',
          statusType: 'ok' as const,
          reasonCode: 'ok' as const,
          fetchedAt: now,
          slidesFound: refs.length,
          slidesCached: cachedSlideIndices.length,
        };

        const mergeTags = (baseTags: string[]): string[] => {
          const seen = new Set(baseTags.map(t => t.toLowerCase()));
          const merged = [...baseTags];
          const extraTags = [
            ...extractHashtags(item.caption || ''),
            ...(item.userTags || []),
          ];
          for (const raw of extraTags) {
            const t = raw.trim().replace(/^#/, '');
            if (!t) continue;
            const key = t.toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              merged.push(t);
            }
          }
          return merged.slice(0, 60);
        };

        const audioLabel = item.audioTitle
          ? item.audioArtist
            ? `${item.audioTitle} — ${item.audioArtist}`
            : item.audioTitle
          : undefined;

        const searchableExtraParts = [
          item.altText || '',
          item.collaborators && item.collaborators.length > 0
            ? item.collaborators.map(u => `@${u}`).join(' ')
            : '',
          item.taggedUsers && item.taggedUsers.length > 0
            ? item.taggedUsers.map(u => `@${u}`).join(' ')
            : '',
        ].filter(Boolean);
        const mergedOcrText =
          existing?.ocrText && existing.ocrText.trim()
            ? existing.ocrText
            : searchableExtraParts.length > 0
            ? searchableExtraParts.join(' · ').slice(0, 2000)
            : undefined;

        const mergedNotes = (() => {
          const incoming = (item.userNote || '').trim();
          const current = (existing?.notes || '').trim();
          if (!incoming) return existing?.notes;
          if (!current) return incoming;
          if (current.includes(incoming)) return existing?.notes;
          return `${current}\n${incoming}`;
        })();

        const mergedCollectionIds = (() => {
          const base = existing?.collectionIds || [];
          if (!hintCollectionId || base.includes(hintCollectionId)) return base;
          return [...base, hintCollectionId];
        })();

        if (existing) {
          const updated: Post = {
            ...existing,
            mediaType: item.mediaType || existing.mediaType,
            isReel: item.isReel ?? existing.isReel,
            creatorUsername: item.creatorUsername || existing.creatorUsername,
            creatorFullName: item.creatorFullName || existing.creatorFullName,
            creatorAvatarUrl: item.creatorAvatarUrl || existing.creatorAvatarUrl,
            caption: item.caption || existing.caption,
            tags: mergeTags(existing.tags || []),
            notes: mergedNotes,
            collectionIds: mergedCollectionIds,
            ocrText: mergedOcrText,
            videoDurationSec: item.videoDurationSec ?? existing.videoDurationSec,
            playsCount: item.playsCount ?? existing.playsCount,
            locationName: item.locationName || existing.locationName,
            audioTitle: audioLabel || existing.audioTitle,
            mediaUrl: isVideoPost
              ? hasValidIncomingVideoUrl
                ? item.mediaUrl
                : existing.mediaUrl && isVideoMediaUrl(existing.mediaUrl)
                ? existing.mediaUrl
                : undefined
              : item.mediaUrl || existing.mediaUrl,
            thumbnailUrl: item.thumbnailUrl || existing.thumbnailUrl,
            additionalSlides:
              item.slides && item.slides.length > 1
                ? item.slides.filter(s => Boolean(s.url)).map(s => ({
                    url: s.url,
                    type: s.type,
                    width: s.width,
                    height: s.height,
                  }))
                : existing.additionalSlides,
            mediaRefs: refs.length > 0 ? refs : existing.mediaRefs,
            likesCount: item.likesCount ?? existing.likesCount,
            commentsCount: item.commentsCount ?? existing.commentsCount,
            originalTimestamp: item.originalTimestamp ?? existing.originalTimestamp,
            mediaError: isVideoPost && !hasVideoCache && !hasValidIncomingVideoUrl
              ? 'Thumbnail saved, playable Reel video not yet available.'
              : undefined,
            isPartialMetadata: false,
            fetchDiagnostic: diag,
            ...(hasVideoCache
              ? { hasVideoCache: true, hasPosterBlob }
              : isVideoPost && hasPosterBlob
              ? { hasPosterBlob: true }
              : {}),
            ...(cachedSlideIndices.length > 0
              ? {
                  cachedSlideIndices,
                  expectedCarouselSlides:
                    item.expectedSlides ||
                    (item.slides && item.slides.length > 1
                      ? item.slides.length
                      : existing.expectedCarouselSlides),
                }
              : {}),
            ...(isVideoPost
              ? hasVideoCache
                ? {
                    mediaStatus: 'cached' as const,
                    thumbnailStatus: 'loaded' as const,
                    cachedMimeType: cachedMime,
                    mediaSizeBytes: cachedBytes,
                    hasThumbBlob: true,
                  }
                : hasValidIncomingVideoUrl && hasPosterBlob
                ? {
                    mediaStatus: 'cached' as const,
                    thumbnailStatus: 'loaded' as const,
                    hasPosterBlob: true,
                    mediaError: undefined,
                  }
                : {
                    mediaStatus: hasValidIncomingVideoUrl ? ('pending' as const) : ('not_available' as const),
                    thumbnailStatus: hasPosterBlob ? ('loaded' as const) : existing.thumbnailStatus,
                  }
              : cachedBytes > 0
              ? {
                  mediaStatus: 'cached' as const,
                  thumbnailStatus: 'loaded' as const,
                  cachedMimeType: cachedMime,
                  mediaSizeBytes: cachedBytes,
                  hasThumbBlob: true,
                }
              : refs.length > 0
              ? { mediaStatus: 'pending' as const }
              : {}),
          };
          toUpdate.push(updated);
          if (cachedBytes > 0 && cachedMime && (!isVideoPost || hasVideoCache)) {
            mediaPipeline.notifyCustomCoverSaved(updated.id, cachedBytes, cachedMime);
          } else if (
            refs.length > 0 &&
            (!isVideoPost || (hasValidIncomingVideoUrl && !hasPosterBlob))
          ) {
            toQueue.push(updated);
          }
        } else {
          const safeIncomingMediaUrl = isVideoPost
            ? hasValidIncomingVideoUrl
              ? item.mediaUrl
              : undefined
            : item.mediaUrl;
          const created: Post = {
            id: postId,
            instagramPostId: item.shortcode,
            canonicalUrl: item.canonicalUrl,
            postUrl: item.postUrl,
            shortcode: item.shortcode,
            mediaType: item.mediaType,
            isReel: Boolean(item.isReel),
            creatorUsername: item.creatorUsername || 'instagram_user',
            creatorFullName: item.creatorFullName,
            creatorAvatarUrl: item.creatorAvatarUrl,
            caption: item.caption || '',
            tags: mergeTags([]),
            notes: mergedNotes,
            collectionIds: mergedCollectionIds,
            ocrText: mergedOcrText,
            videoDurationSec: item.videoDurationSec,
            playsCount: item.playsCount,
            locationName: item.locationName,
            audioTitle: audioLabel,
            mediaRefs: refs,
            mediaUrl: safeIncomingMediaUrl,
            thumbnailUrl: item.thumbnailUrl,
            additionalSlides:
              item.slides && item.slides.length > 1
                ? item.slides.filter(s => Boolean(s.url)).map(s => ({
                    url: s.url,
                    type: s.type,
                    width: s.width,
                    height: s.height,
                  }))
                : undefined,
            likesCount: item.likesCount,
            commentsCount: item.commentsCount,
            originalTimestamp: item.originalTimestamp,
            createdAt: item.originalTimestamp || now,
            importedAt: now,
            lastAccessedAt: now,
            bookmarkStatus: 'imported',
            mediaStatus: isVideoPost
              ? hasVideoCache || (hasValidIncomingVideoUrl && hasPosterBlob)
                ? 'cached'
                : hasValidIncomingVideoUrl
                ? 'pending'
                : 'not_available'
              : cachedBytes > 0
              ? 'cached'
              : refs.length > 0
              ? 'pending'
              : 'not_available',
            thumbnailStatus: cachedBytes > 0 || hasPosterBlob ? 'loaded' : 'idle',
            cachedMimeType: cachedMime,
            mediaSizeBytes: cachedBytes || undefined,
            hasThumbBlob: cachedBytes > 0 && (!isVideoPost || hasVideoCache) ? true : undefined,
            hasVideoCache: hasVideoCache || undefined,
            hasPosterBlob: isVideoPost && hasPosterBlob ? true : undefined,
            cachedSlideIndices: cachedSlideIndices.length > 0 ? cachedSlideIndices : undefined,
            expectedCarouselSlides:
              item.expectedSlides ||
              (item.slides && item.slides.length > 1 ? item.slides.length : undefined),
            mediaError:
              isVideoPost && !hasVideoCache && !hasValidIncomingVideoUrl
                ? 'Thumbnail saved, playable Reel video not yet available.'
                : undefined,
            fetchDiagnostic: diag,
          };
          const ruled =
            autoRules.length > 0 ? applyAutoRulesToPost(created, autoRules).updated : created;
          toCreate.push(ruled);
          if (cachedBytes > 0 && cachedMime && (!isVideoPost || hasVideoCache)) {
            mediaPipeline.notifyCustomCoverSaved(ruled.id, cachedBytes, cachedMime);
          } else if (
            refs.length > 0 &&
            (!isVideoPost || (hasValidIncomingVideoUrl && !hasPosterBlob))
          ) {
            toQueue.push(ruled);
          }
        }
      }

      const allChanged = [...toCreate, ...toUpdate];
      if (allChanged.length > 0) {
        let finalCreate = toCreate;
        let finalUpdate = toUpdate;
        if (storageSettingsRef.current.autoOrganizeByTags !== false) {
          const rulesNow = autoRulesRef.current;
          const ruledAll = allChanged.map(p => {
            const withHash = p.caption
              ? (() => {
                  const found = extractHashtagsFromText(p.caption, 6);
                  if (found.length === 0) return p;
                  const s = new Set((p.tags || []).map(t => t.toLowerCase()));
                  const before = s.size;
                  found.forEach(h => s.add(h));
                  if (s.size === before) return p;
                  if (s.has('imported') && s.size > 1) s.delete('imported');
                  return { ...p, tags: Array.from(s) };
                })()
              : p;
            return rulesNow.length > 0 ? applyAutoRulesToPost(withHash, rulesNow).updated : withHash;
          });
          const orgRes = organizePostsByTags(ruledAll, collectionsRef.current, {
            rules: rulesNow,
            createMissingFolders: true,
            minPostsForNewFolder: 2,
            cleanImportedTag: true,
          });
          if (orgRes.createdCollections.length > 0) {
            await persistAutoCreatedCollections(orgRes.createdCollections);
          }
          finalCreate = orgRes.updatedPosts.slice(0, toCreate.length);
          finalUpdate = orgRes.updatedPosts.slice(toCreate.length);
        }
        const finalAll = [...finalCreate, ...finalUpdate];
        await localDb.bulkPutBookmarks(finalAll);
        const updatedMap = new Map(finalUpdate.map(p => [p.id, p]));
        setPosts(prev => {
          const merged = updatedMap.size > 0 ? prev.map(p => updatedMap.get(p.id) || p) : prev;
          return finalCreate.length > 0 ? [...merged, ...finalCreate] : merged;
        });
        for (const p of toQueue) {
          mediaPipeline.enqueuePost(p, 1, true);
        }
      }

      return { added: toCreate.length, updated: toUpdate.length };
    },
    [autoRules, ensureCollectionByHint, persistAutoCreatedCollections, storageSettings.maxCacheBytes, storageSettings.preferredMediaBackend]
  );

  const handlePingHelper = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.postMessage(
      { source: HELPER_APP_SOURCE, version: HELPER_VERSION, type: 'helper_ping' },
      window.location.origin
    );
  }, []);

  const handleToggleHelperAutoFetch = useCallback((_enabled: boolean) => {
    // Locked off to prevent Instagram "automated behaviour" warnings.
    setHelperAutoFetch(false);
    try {
      localStorage.setItem('instasorter_helper_autofetch_v2', 'false');
    } catch {}
    pushToast({
      message: 'Automatic account fetching stays off to help protect your Instagram account. Use manual sync only.',
    });
  }, [pushToast]);

  const handleUpdateHelperSafetyRules = useCallback((next: HelperSafetyRules) => {
    const saved = saveHelperSafetyRules(next);
    setHelperSafetyRules(saved);
    setSafetyClockNow(Date.now());
  }, []);

  const dispatchHelperSync = useCallback(
    (trigger: 'manual' | 'auto'): boolean => {
      if (trigger === 'auto') return false;
      if (typeof window === 'undefined' || helperSyncActiveRef.current) return false;
      const now = Date.now();
      const status = getHelperSafetyStatus(
        helperSafetyStateRef.current,
        helperSafetyRulesRef.current,
        now
      );
      setSafetyClockNow(now);
      if (!status.canFetch) {
        if (trigger === 'manual') {
          pushToast({
            message:
              status.blockMessage ||
              'Account protection cooldown is active. Please wait before syncing again.',
            tone: 'error',
          });
        }
        return false;
      }

      const pool = blockedPostsForHelper
        .map(p => p.canonicalUrl)
        .filter((u): u is string => Boolean(u) && (trigger === 'manual' || !autoAttemptedUrlsRef.current.has(u)));
      const urls = pool.slice(0, status.allowedNow);

      if (urls.length === 0) {
        if (trigger === 'manual') {
          pushToast({
            message: 'No confirmed unavailable posts waiting. Public posts load without your account.',
          });
        }
        return false;
      }

      if (trigger === 'manual') {
        autoAttemptedUrlsRef.current.clear();
        setHelperLastSkipped([]);
        setHelperPendingQueueCount(0);
      }
      for (const u of urls) autoAttemptedUrlsRef.current.add(u);

      setHelperSyncProgress({
        active: true,
        paused: false,
        total: urls.length,
        completed: 0,
        captured: 0,
        failed: 0,
      });
      window.postMessage(
        {
          source: HELPER_APP_SOURCE,
          version: HELPER_VERSION,
          type: 'helper_start_sync',
          payload: { urls, safetyRules: helperSafetyRulesRef.current },
        },
        window.location.origin
      );
      pushToast({
        message:
          trigger === 'manual'
            ? `Trying ${urls.length} unavailable ${urls.length === 1 ? 'post' : 'posts'} safely (${helperSafetyRulesRef.current.minDelaySec}s+ gap)…`
            : `Trying ${urls.length} unavailable ${urls.length === 1 ? 'post' : 'posts'} safely after public fetcher…`,
      });
      return true;
    },
    [blockedPostsForHelper, pushToast]
  );

  const handleStartHelperSync = useCallback(() => {
    dispatchHelperSync('manual');
  }, [dispatchHelperSync]);

  const handleResumeSavedHelperQueue = useCallback(() => {
    if (typeof window === 'undefined') return;
    const now = Date.now();
    const status = getHelperSafetyStatus(helperSafetyStateRef.current, helperSafetyRulesRef.current, now);
    setSafetyClockNow(now);
    if (!status.canFetch) {
      pushToast({
        message: status.blockMessage || 'Account protection cooldown is active. Please wait before resuming.',
        tone: 'error',
      });
      return;
    }
    setHelperPendingQueueCount(0);
    window.postMessage(
      { source: HELPER_APP_SOURCE, version: HELPER_VERSION, type: 'helper_resume_saved_queue' },
      window.location.origin
    );
    pushToast({ message: `Resuming up to ${status.allowedNow} queued posts safely…` });
  }, [pushToast]);

  const handleRetryHelperSkipped = useCallback(() => {
    if (typeof window === 'undefined') return;
    const now = Date.now();
    const status = getHelperSafetyStatus(helperSafetyStateRef.current, helperSafetyRulesRef.current, now);
    setSafetyClockNow(now);
    if (!status.canFetch) {
      pushToast({
        message: status.blockMessage || 'Account protection cooldown is active. Please wait before retrying.',
        tone: 'error',
      });
      return;
    }
    autoAttemptedUrlsRef.current.clear();
    window.postMessage(
      { source: HELPER_APP_SOURCE, version: HELPER_VERSION, type: 'helper_retry_skipped' },
      window.location.origin
    );
    pushToast({ message: `Retrying up to ${status.allowedNow} skipped posts safely…` });
  }, [pushToast]);

  const handlePauseHelperSync = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.postMessage(
      { source: HELPER_APP_SOURCE, version: HELPER_VERSION, type: 'helper_pause_sync' },
      window.location.origin
    );
    setHelperSyncProgress(prev => (prev ? { ...prev, paused: true, pauseReason: 'user' } : null));
  }, []);

  const handleResumeHelperSync = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.postMessage(
      { source: HELPER_APP_SOURCE, version: HELPER_VERSION, type: 'helper_resume_sync' },
      window.location.origin
    );
    setHelperSyncProgress(prev => (prev ? { ...prev, paused: false, pauseReason: undefined } : null));
  }, []);

  const handleCancelHelperSync = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.postMessage(
      { source: HELPER_APP_SOURCE, version: HELPER_VERSION, type: 'helper_cancel_sync' },
      window.location.origin
    );
    setHelperSyncProgress(prev => (prev ? { ...prev, active: false, paused: false } : null));
  }, []);

  const handleOpenHelperOptions = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.postMessage(
      { source: HELPER_APP_SOURCE, version: HELPER_VERSION, type: 'helper_open_options' },
      window.location.origin
    );
  }, []);

  const handleRunHelperDiagnostics = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.postMessage(
      { source: HELPER_APP_SOURCE, version: HELPER_VERSION, type: 'helper_run_diagnostics' },
      window.location.origin
    );
  }, []);

  const markPostsDeleted = useCallback(async (items: { shortcode?: string; url?: string }[]) => {
    if (!items || items.length === 0) return;
    const scSet = new Set<string>();
    const urlSet = new Set<string>();
    for (const item of items) {
      if (item.shortcode) scSet.add(item.shortcode);
      if (item.url) {
        urlSet.add(item.url);
        const extracted = extractShortcode(item.url);
        if (extracted) scSet.add(extracted);
      }
    }
    if (scSet.size === 0 && urlSet.size === 0) return;
    const now = Date.now();
    const changed: Post[] = [];
    for (const p of postsRef.current) {
      if (isPostDeleted(p)) continue;
      if (
        (p.shortcode && scSet.has(p.shortcode)) ||
        (p.canonicalUrl && urlSet.has(p.canonicalUrl)) ||
        (p.postUrl && urlSet.has(p.postUrl))
      ) {
        changed.push({
          ...p,
          mediaStatus: 'not_available',
          mediaUrl: undefined,
          mediaError: 'Deleted on Instagram — skipped from future syncs.',
          fetchDiagnostic: {
            ...p.fetchDiagnostic,
            strategy: 'browser-helper',
            statusType: 'deleted',
            reasonCode: 'deleted_404',
            errorReason: 'Post was deleted or no longer exists on Instagram.',
            fetchedAt: now,
          },
        });
      }
    }
    if (changed.length === 0) return;
    await localDb.bulkPutBookmarks(changed);
    const updatedMap = new Map(changed.map(p => [p.id, p]));
    setPosts(prev => prev.map(p => updatedMap.get(p.id) || p));
  }, []);

  const handleRecheckDeletedPosts = useCallback(async () => {
    const targets = postsRef.current.filter(isPostDeleted);
    if (targets.length === 0) return;
    const clearedShortcodes = targets.map(p => p.shortcode).filter(Boolean);
    const resetPosts: Post[] = targets.map(p => ({
      ...p,
      mediaStatus: 'not_available',
      mediaError: undefined,
      fetchDiagnostic: p.fetchDiagnostic
        ? {
            ...p.fetchDiagnostic,
            statusType: 'error',
            reasonCode: 'not_found',
            errorReason: undefined,
          }
        : undefined,
    }));
    await localDb.bulkPutBookmarks(resetPosts);
    const updatedMap = new Map(resetPosts.map(p => [p.id, p]));
    setPosts(prev => prev.map(p => updatedMap.get(p.id) || p));
    for (const p of resetPosts) {
      if (p.canonicalUrl) autoAttemptedUrlsRef.current.delete(p.canonicalUrl);
    }
    if (typeof window !== 'undefined') {
      window.postMessage(
        {
          source: HELPER_APP_SOURCE,
          version: HELPER_VERSION,
          type: 'helper_clear_deleted',
          payload: { shortcodes: clearedShortcodes },
        },
        window.location.origin
      );
    }
    pushToast({
      message: `Re-enabled ${resetPosts.length} deleted ${resetPosts.length === 1 ? 'post' : 'posts'} for re-checking.`,
    });
  }, [pushToast]);

  const handleRecapturePostWithHelper = useCallback(
    (post: Post, force = false) => {
      if (typeof window === 'undefined' || !post.canonicalUrl) return;
      const now = Date.now();
      const status = getHelperSafetyStatus(
        helperSafetyStateRef.current,
        helperSafetyRulesRef.current,
        now
      );
      setSafetyClockNow(now);
      if (!status.canFetch) {
        pushToast({
          message:
            status.blockMessage ||
            'Account protection cooldown is active. Please wait before trying again.',
          tone: 'error',
        });
        return;
      }
      setHelperSafetyState(recordHelperFetchAttempt(helperSafetyStateRef.current, 1, now));
      window.postMessage(
        {
          source: HELPER_APP_SOURCE,
          version: HELPER_VERSION,
          type: 'helper_recapture_post',
          payload: { url: post.canonicalUrl, force },
        },
        window.location.origin
      );
      pushToast({ message: `Trying ${post.shortcode || 'post'} safely via Browser Helper…` });
    },
    [pushToast]
  );

  const handleMarkReelUnplayable = useCallback(
    async (post: Post, options?: { clearCachedBlob?: boolean; triggerHelper?: boolean }) => {
      if (options?.clearCachedBlob) {
        try {
          await localDb.deleteMediaBlob(post.id);
        } catch {
          // Best-effort cleanup of corrupt/unplayable video blob
        }
      }
      // Route back through Stage 1 (public fetcher) first so the extension is only used as a last resort
      const updated: Post = {
        ...post,
        hasVideoCache: options?.clearCachedBlob ? false : post.hasVideoCache,
        mediaUrl: undefined,
        mediaStatus: 'pending',
        thumbnailStatus: 'queued',
        mediaError: 'Reel stream was unplayable — retrying publicly first.',
      };
      await localDb.putBookmark(updated);
      setPosts(prev => prev.map(p => (p.id === updated.id ? updated : p)));
      mediaPipeline.enqueuePost(updated, 1, true);
    },
    []
  );

  // Sync library shortcodes, deleted shortcodes, collection names, capped unavailable URLs, safety rules, and theme to Browser Helper
  useEffect(() => {
    if (!helperConnected || typeof window === 'undefined') return;
    const timer = window.setTimeout(() => {
      const cap = helperSafetyStatus.canFetch ? helperSafetyStatus.allowedNow : 0;
      window.postMessage(
        {
          source: HELPER_APP_SOURCE,
          version: HELPER_VERSION,
          type: 'helper_sync_library_meta',
          payload: {
            shortcodes: postsRef.current.map(p => p.shortcode).filter(Boolean).slice(0, 5000),
            deletedShortcodes: postsRef.current.filter(isPostDeleted).map(p => p.shortcode).filter(Boolean).slice(0, 5000),
            collectionNames: collections.map(c => c.name).filter(Boolean).slice(0, 100),
            unavailableUrls:
              cap > 0
                ? blockedPostsForHelper.slice(0, cap).map(p => p.canonicalUrl)
                : [],
            safetyRules: helperSafetyRules,
            theme,
          },
        },
        window.location.origin
      );
    }, 300);
    return () => window.clearTimeout(timer);
  }, [
    helperConnected,
    posts.length,
    deletedPostsCount,
    collections,
    blockedPostsForHelper,
    helperSafetyStatus.canFetch,
    helperSafetyStatus.allowedNow,
    helperSafetyRules,
    theme,
  ]);

  // Automatic account-based fetching is intentionally disabled to prevent Instagram "automated behaviour" warnings.
  // Clear any legacy opt-in flag from earlier sessions.
  useEffect(() => {
    try {
      if (localStorage.getItem('instasorter_helper_autofetch_v2') === 'true') {
        localStorage.setItem('instasorter_helper_autofetch_v2', 'false');
      }
    } catch {}
  }, []);

  const handleImportHelperLinks = useCallback(
    async (rawLinks: unknown, collectionHint?: string) => {
      const links = sanitizeCollectedLinks(rawLinks);
      if (links.length === 0) return;
      const hintCollectionId = collectionHint
        ? await ensureCollectionByHint(collectionHint)
        : null;
      const existingSet = new Set(postsRef.current.map(p => p.canonicalUrl));
      const now = Date.now();
      const created: Post[] = [];
      for (const link of links) {
        if (existingSet.has(link)) continue;
        const canon = canonicalizeInstagramUrl(link);
        if (!canon.shortcode) continue;
        const p: Post = {
          id: `bm_${canon.shortcode}`,
          instagramPostId: canon.shortcode,
          canonicalUrl: canon.canonicalUrl,
          postUrl: link,
          shortcode: canon.shortcode,
          mediaType: canon.isReel ? 'video' : 'image',
          isReel: Boolean(canon.isReel),
          creatorUsername: 'instagram_user',
          caption: '',
          tags: ['imported'],
          collectionIds: hintCollectionId ? [hintCollectionId] : [],
          mediaRefs: [],
          createdAt: now,
          importedAt: now,
          lastAccessedAt: now,
          bookmarkStatus: 'imported',
          mediaStatus: 'pending',
          thumbnailStatus: 'queued',
        };
        const ruled = autoRules.length > 0 ? applyAutoRulesToPost(p, autoRules).updated : p;
        created.push(ruled);
        existingSet.add(canon.canonicalUrl);
      }
      if (created.length > 0) {
        let finalCreated = created;
        if (storageSettingsRef.current.autoOrganizeByTags !== false) {
          const orgRes = organizePostsByTags(created, collectionsRef.current, {
            rules: autoRulesRef.current,
            createMissingFolders: true,
            minPostsForNewFolder: 2,
            cleanImportedTag: true,
          });
          if (orgRes.createdCollections.length > 0) {
            await persistAutoCreatedCollections(orgRes.createdCollections);
          }
          finalCreated = orgRes.updatedPosts;
        }
        await localDb.bulkPutBookmarks(finalCreated);
        setPosts(prev => [...prev, ...finalCreated]);
        for (const p of finalCreated) {
          mediaPipeline.enqueuePost(p, 1);
        }
        pushToast({
          message: `Imported ${finalCreated.length} new ${finalCreated.length === 1 ? 'link' : 'links'}${collectionHint ? ` into "${collectionHint}"` : ''} — queued for public fetcher.`,
          tone: 'success',
        });
      } else {
        pushToast({ message: `All ${links.length} collected links are already in your library.` });
      }
    },
    [autoRules, ensureCollectionByHint, persistAutoCreatedCollections, pushToast]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const ping = () => {
      try {
        window.postMessage(
          { source: HELPER_APP_SOURCE, version: HELPER_VERSION, type: 'helper_ping' },
          window.location.origin
        );
      } catch {}
    };

    ping();
    const interval = setInterval(() => {
      ping();
    }, helperConnected ? 12000 : 3000);

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        ping();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    window.addEventListener('focus', onVisibilityOrFocus);

    let pendingCaptured: HelperCapturedPost[] = [];
    let captureFlushTimer: number | null = null;
    const flushCapturedBatch = () => {
      if (captureFlushTimer !== null) {
        window.clearTimeout(captureFlushTimer);
        captureFlushTimer = null;
      }
      if (pendingCaptured.length === 0) return;
      const batch = pendingCaptured;
      pendingCaptured = [];
      void handleImportHelperPosts(batch).then(({ added, updated }) => {
        if (batch.length === 1) {
          const single = batch[0];
          if (added > 0) {
            pushToast({ message: `Saved @${single.creatorUsername || 'instagram'} post from Browser Helper.`, tone: 'success' });
          } else if (updated > 0 && !helperSyncActiveRef.current) {
            pushToast({ message: `Updated @${single.creatorUsername || 'instagram'} post offline.`, tone: 'success' });
          }
        } else if (added > 0 || (updated > 0 && !helperSyncActiveRef.current)) {
          const count = added || updated;
          pushToast({
            message: `Saved ${count} post${count === 1 ? '' : 's'} from Browser Helper.`,
            tone: 'success',
          });
        }
      });
    };

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as {
        source?: string;
        version?: number;
        type?: string;
        payload?: Record<string, unknown>;
      };
      if (!data || data.source !== HELPER_MSG_SOURCE || data.version !== HELPER_VERSION) return;

      if (data.type === 'helper_pong') {
        setHelperConnected(true);
        if (typeof data.payload?.version === 'string') {
          setHelperVersion(data.payload.version);
        }
        if (typeof data.payload?.pendingQueueCount === 'number') {
          setHelperPendingQueueCount(data.payload.pendingQueueCount);
        }
        return;
      }

      if (data.type === 'helper_diagnostics_result' && data.payload) {
        const p = data.payload;
        const result: HelperDiagnosticsResult = {
          extensionVersion: typeof p.extensionVersion === 'string' ? p.extensionVersion : helperVersion || '?',
          appConnected: Boolean(p.appConnected),
          instagramPermission: Boolean(p.instagramPermission),
          clipboardReady: Boolean(p.clipboardReady),
          pendingQueueCount: Number(p.pendingQueueCount) || 0,
          knownOriginsCount: Number(p.knownOriginsCount) || 0,
          checkedAt: Date.now(),
        };
        setHelperDiagnostics(result);
        pushToast({
          message: `Helper v${result.extensionVersion}: ${result.instagramPermission ? 'Instagram OK' : 'Check Instagram permission'}, ${result.knownOriginsCount} origin(s).`,
          tone: result.instagramPermission ? 'success' : 'error',
        });
        return;
      }

      if (data.type === 'helper_progress' && data.payload) {
        const reason = data.payload.pauseReason;
        const pauseReason =
          reason === 'user' || reason === 'checkpoint' || reason === 'rate_limit' || reason === 'login_required'
            ? reason
            : undefined;
        const method = data.payload.fetchMethod;
        const fetchMethod =
          method === 'api' || method === 'html' || method === 'tab' ? method : undefined;
        setHelperSyncProgress({
          active: true,
          paused: Boolean(data.payload.paused),
          pauseReason,
          fetchMethod,
          total: Number(data.payload.total) || 0,
          completed: Number(data.payload.completed) || 0,
          captured: Number(data.payload.captured) || 0,
          failed: Number(data.payload.failed) || 0,
          currentShortcode:
            typeof data.payload.currentShortcode === 'string'
              ? data.payload.currentShortcode
              : undefined,
          currentThumbUrl:
            typeof data.payload.currentThumbUrl === 'string' &&
            data.payload.currentThumbUrl.startsWith('data:image/')
              ? data.payload.currentThumbUrl
              : undefined,
        });
        return;
      }

      if (data.type === 'helper_sync_paused_checkpoint' && data.payload) {
        const reason = typeof data.payload.reason === 'string' ? data.payload.reason : 'checkpoint';
        const nextReason = reason === 'rate_limit' ? 'rate_limit' : 'checkpoint';
        const now = Date.now();
        let nextState = recordHelperRiskCooldown(
          helperSafetyStateRef.current,
          helperSafetyRulesRef.current,
          nextReason,
          now
        );
        const incomingCooldown = Number(data.payload.cooldownUntil);
        if (incomingCooldown > nextState.cooldownUntil) {
          nextState = saveHelperSafetyState(
            { ...nextState, cooldownUntil: incomingCooldown, cooldownReason: nextReason },
            now
          );
        }
        setHelperSafetyState(nextState);
        setSafetyClockNow(now);
        pushToast({
          message:
            reason === 'rate_limit'
              ? 'Instagram asked us to slow down. Sync stopped and entered cooldown to protect your account.'
              : reason === 'login_required'
              ? 'Please sign in to Instagram in this browser before trying again.'
              : 'Instagram showed a verification or automated-behavior warning. Sync paused for 24h — confirm your account in Instagram first.',
          tone: 'error',
        });
        return;
      }

      if (data.type === 'helper_links_collected' && data.payload?.links) {
        const hint =
          typeof data.payload.collectionHint === 'string' ? data.payload.collectionHint : undefined;
        void handleImportHelperLinks(data.payload.links, hint);
        return;
      }

      if (data.type === 'helper_post_captured' && data.payload?.post) {
        const validated = validateHelperCapturedPost(data.payload.post);
        if (validated) {
          pendingCaptured.push(validated);
          if (pendingCaptured.length >= 4 || !helperSyncActiveRef.current) {
            flushCapturedBatch();
          } else if (captureFlushTimer === null) {
            captureFlushTimer = window.setTimeout(flushCapturedBatch, 400);
          }
        }
        return;
      }

      if (data.type === 'helper_post_deleted' && data.payload) {
        const sc = typeof data.payload.shortcode === 'string' ? data.payload.shortcode : undefined;
        const url = typeof data.payload.url === 'string' ? data.payload.url : undefined;
        if (sc || url) {
          void markPostsDeleted([{ shortcode: sc, url }]);
        }
        return;
      }

      if (data.type === 'helper_sync_done' && data.payload) {
        flushCapturedBatch();
        const captured = Number(data.payload.captured) || 0;
        const failed = Number(data.payload.failed) || 0;
        const completed = Number(data.payload.completed) || 0;
        const cancelled = Boolean(data.payload.cancelled);
        const skipped = sanitizeSkippedItems(data.payload.skipped);
        const deletedItems = skipped.filter(item => item.reason === 'deleted');
        const backoffItems = skipped.filter(item => item.reason === 'backoff');
        const actualAttempted = Math.max(captured, completed - backoffItems.length);
        const now = Date.now();
        if (actualAttempted > 0) {
          let nextState = recordHelperFetchAttempt(helperSafetyStateRef.current, actualAttempted, now);
          nextState = recordHelperBatchCompleted(
            nextState,
            helperSafetyRulesRef.current,
            actualAttempted,
            Math.max(0, failed - deletedItems.length - backoffItems.length),
            now
          );
          const incomingCooldown = Number(data.payload.cooldownUntil);
          if (incomingCooldown > nextState.cooldownUntil) {
            nextState = saveHelperSafetyState(
              { ...nextState, cooldownUntil: incomingCooldown },
              now
            );
          }
          setHelperSafetyState(nextState);
          setSafetyClockNow(now);
        }
        if (deletedItems.length > 0) {
          void markPostsDeleted(deletedItems);
        }
        setHelperLastSkipped(skipped);
        setHelperPendingQueueCount(0);
        setHelperSyncProgress(null);
        const deletedNote = deletedItems.length > 0 ? `, ${deletedItems.length} deleted` : '';
        const otherSkipped = Math.max(0, failed - deletedItems.length);
        pushToast({
          message: cancelled
            ? `Sync stopped (${captured} saved). Cooldown started to protect your account.`
            : `Sync finished: ${captured} saved${otherSkipped > 0 ? `, ${otherSkipped} skipped` : ''}${deletedNote}. Resting for ${helperSafetyRulesRef.current.batchCooldownMin}m.`,
          tone: captured > 0 ? 'success' : 'default',
        });
        return;
      }

      if (data.type === 'helper_sync_error') {
        flushCapturedBatch();
        setHelperSyncProgress(null);
        const incomingCooldown = Number(data.payload?.cooldownUntil);
        if (incomingCooldown > Date.now()) {
          const now = Date.now();
          setHelperSafetyState(
            saveHelperSafetyState(
              {
                ...helperSafetyStateRef.current,
                cooldownUntil: incomingCooldown,
                cooldownReason: helperSafetyStateRef.current.cooldownReason || 'batch',
              },
              now
            )
          );
          setSafetyClockNow(now);
        }
        const msg =
          typeof data.payload?.error === 'string'
            ? data.payload.error
            : 'Browser Helper sync encountered an error.';
        pushToast({ message: msg, tone: 'error' });
      }
    };

    window.addEventListener('message', onMessage);
    const retryTimers = [400, 1200, 3000].map(ms =>
      window.setTimeout(() => {
        ping();
      }, ms)
    );
    return () => {
      flushCapturedBatch();
      window.removeEventListener('message', onMessage);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('focus', onVisibilityOrFocus);
      for (const t of retryTimers) window.clearTimeout(t);
    };
  }, [handleImportHelperLinks, handleImportHelperPosts, helperConnected, helperVersion, markPostsDeleted, pushToast]);

  const resetAddUrlModal = () => {
    setShowAddUrlModal(false);
    setPreviewLoading(false);
    setPreviewError(null);
    setPreviewData(null);
  };

  const handlePreviewSingleUrl = async () => {
    const trimmed = singleUrlInput.trim();
    if (!trimmed) return;
    const { canonicalUrl, shortcode, isReel } = canonicalizeInstagramUrl(trimmed);
    if (!isSafeHttpUrl(canonicalUrl)) {
      setPreviewError('Please enter a valid https://instagram.com post or reel URL.');
      return;
    }

    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const res = await fetchWithTimeout(
        '/api/fetch-post',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ url: canonicalUrl, forceRefresh: true }),
        },
        17000
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        setPreviewData(null);
        setPreviewError(
          data.message || 'Preview is unavailable right now, though you can still save this link.'
        );
      } else {
        setPreviewData({
          canonicalUrl,
          shortcode,
          isReel: isReel || data.mediaType === 'video',
          mediaType:
            data.mediaType === 'video' || data.mediaType === 'carousel' || data.mediaType === 'image'
              ? data.mediaType
              : isReel
              ? 'video'
              : 'image',
          mediaUrl: data.mediaUrl,
          thumbnailUrl: data.thumbnailUrl,
          authorName: data.authorName,
          authorFullName: data.authorFullName,
          caption: data.caption || data.title || data.description,
          width: typeof data.width === 'number' && data.width > 0 ? data.width : undefined,
          height: typeof data.height === 'number' && data.height > 0 ? data.height : undefined,
          slides: Array.isArray(data.slides) ? data.slides : undefined,
          takenAt: typeof data.takenAt === 'number' ? data.takenAt : undefined,
        });
      }
    } catch (err: any) {
      setPreviewData(null);
      const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      setPreviewError(
        isTimeout
          ? 'Preview took too long to load. You can still save the post directly.'
          : 'Could not load preview right now. You can still save the link directly.'
      );
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleAddUrls = async (
    urls: string[],
    prefetched?: typeof previewData
  ) => {
    if (!urls || urls.length === 0) return;
    const { canonicalUrls, postIds } = await localDb.getBookmarkIdentitySet();
    const now = Date.now();
    const created: Post[] = [];

    urls.forEach((rawUrl, idx) => {
      const { canonicalUrl, shortcode, isReel } = canonicalizeInstagramUrl(rawUrl);
      const idKey = shortcode || canonicalUrl;
      if (!canonicalUrl || canonicalUrls.has(canonicalUrl) || (idKey && postIds.has(idKey))) {
        return;
      }
      canonicalUrls.add(canonicalUrl);
      if (idKey) postIds.add(idKey);

      const matchedPrefetch =
        prefetched && prefetched.canonicalUrl === canonicalUrl ? prefetched : null;
      const caption = matchedPrefetch?.caption || '';
      const hashtags = caption ? extractHashtags(caption) : [];
      const mediaRefs = matchedPrefetch?.slides?.length
        ? matchedPrefetch.slides.map(s => ({
            url: s.url,
            type: s.type,
            width: s.width,
            height: s.height,
          }))
        : matchedPrefetch?.mediaUrl || matchedPrefetch?.thumbnailUrl
        ? [
            {
              url: (matchedPrefetch.mediaUrl || matchedPrefetch.thumbnailUrl)!,
              type: (matchedPrefetch.isReel ? 'video' : 'image') as 'image' | 'video',
              width: matchedPrefetch.width,
              height: matchedPrefetch.height,
            },
          ]
        : [];

      const basePost: Post = {
        id: `bm_${idKey}_${now}_${idx}`,
        instagramPostId: idKey,
        canonicalUrl,
        postUrl: canonicalUrl,
        shortcode,
        mediaType: matchedPrefetch?.mediaType ?? (isReel ? 'video' : 'image'),
        thumbnailUrl: matchedPrefetch?.thumbnailUrl,
        mediaUrl: matchedPrefetch?.mediaUrl,
        creatorUsername: matchedPrefetch?.authorName || 'instagram_user',
        creatorFullName: matchedPrefetch?.authorFullName,
        caption,
        tags: hashtags.length > 0 ? hashtags : ['imported'],
        collectionIds: [],
        additionalSlides: matchedPrefetch?.slides,
        mediaRefs,
        originalTimestamp: matchedPrefetch?.takenAt,
        createdAt: now - idx * 500,
        importedAt: now,
        lastAccessedAt: now,
        isReel: matchedPrefetch?.isReel ?? isReel,
        bookmarkStatus: 'imported',
        mediaStatus: 'pending',
        thumbnailStatus: 'queued',
      };
      created.push(applyAutoRulesToPost(basePost, autoRules).updated);
    });

    if (created.length === 0) return;
    let finalCreated = created;
    if (storageSettingsRef.current.autoOrganizeByTags !== false) {
      const orgRes = organizePostsByTags(created, collectionsRef.current, {
        rules: autoRulesRef.current,
        createMissingFolders: true,
        minPostsForNewFolder: 1,
        cleanImportedTag: true,
      });
      if (orgRes.createdCollections.length > 0) {
        await persistAutoCreatedCollections(orgRes.createdCollections);
      }
      finalCreated = orgRes.updatedPosts;
    }
    await localDb.bulkPutBookmarks(finalCreated);
    setPosts(prev => [...prev, ...finalCreated]);
    // Standardized Stage 1: always route new posts through mediaPipeline (handles batch prefetching internally)
    for (const p of finalCreated) {
      mediaPipeline.enqueuePost(p, 1);
    }
  };

  const handleSubmitQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addUrlTab === 'single') {
      const trimmed = singleUrlInput.trim();
      if (!trimmed) return;
      await handleAddUrls([trimmed], previewData);
      setSingleUrlInput('');
    } else {
      const extracted = extractInstagramUrlsFromText(batchUrlsInput);
      const urls =
        extracted.length > 0
          ? extracted
          : batchUrlsInput
              .split(/\r?\n/)
              .map(u => u.trim())
              .filter(u => u.includes('instagram.com'));
      if (urls.length === 0) return;
      await handleAddUrls(urls);
      setBatchUrlsInput('');
    }
    resetAddUrlModal();
    if (viewMode !== 'dashboard' && viewMode !== 'media-queue') {
      setViewMode('dashboard');
    }
  };

  const handleAddCollection = async (
    name: string,
    description: string,
    initialPostIds?: string[],
    parentId?: string
  ): Promise<Collection> => {
    const newCol: Collection = {
      id: `col_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      description,
      createdAt: Date.now(),
      order: collections.length,
      ...(parentId ? { parentId } : {}),
    };
    await localDb.putCollection(newCol);
    setCollections(prev => [...prev, newCol]);

    if (initialPostIds && initialPostIds.length > 0) {
      const idSet = new Set(initialPostIds);
      const updatedPosts: Post[] = [];
      setPosts(prev =>
        prev.map(p => {
          if (!idSet.has(p.id)) return p;
          const existing = p.collectionIds || [];
          if (existing.includes(newCol.id)) return p;
          const next = { ...p, collectionIds: [...existing, newCol.id] };
          updatedPosts.push(next);
          return next;
        })
      );
      if (updatedPosts.length > 0) {
        await localDb.bulkPutBookmarks(updatedPosts);
      }
    }

    return newCol;
  };

  const handleAssignPostsToCollection = async (collectionId: string, postIds: string[]) => {
    if (!collectionId || postIds.length === 0) return;
    const idSet = new Set(postIds);
    const updatedPosts: Post[] = [];
    setPosts(prev =>
      prev.map(p => {
        if (!idSet.has(p.id)) return p;
        const existing = p.collectionIds || [];
        if (existing.includes(collectionId)) return p;
        const next = { ...p, collectionIds: [...existing, collectionId] };
        updatedPosts.push(next);
        return next;
      })
    );
    if (updatedPosts.length > 0) {
      await localDb.bulkPutBookmarks(updatedPosts);
    }
  };

  const handleUpdateCollection = async (updated: Collection) => {
    await localDb.putCollection(updated);
    setCollections(prev => prev.map(c => (c.id === updated.id ? updated : c)));
  };

  const handleReorderCollections = async (orderedIds: string[]) => {
    const orderMap = new Map(orderedIds.map((id, idx) => [id, idx]));
    const updated = collections
      .map(c => (orderMap.has(c.id) ? { ...c, order: orderMap.get(c.id)! } : c))
      .sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt));
    setCollections(updated);
    await localDb.bulkPutCollections(updated.filter(c => orderMap.has(c.id)));
  };

  const handleSaveSmartCollection = async (name: string, rules: SmartCollectionRules) => {
    const clean = name.trim();
    if (!clean) return;
    const now = Date.now();
    const item: SmartCollection = {
      id: `sc_${now}_${Math.random().toString(36).slice(2, 6)}`,
      name: clean,
      rules,
      createdAt: now,
      updatedAt: now,
    };
    const next = [...smartCollections, item];
    setSmartCollections(next);
    await localDb.saveSmartCollections(next);
    pushToast({ message: `Saved smart collection "${clean}"`, tone: 'success' });
  };

  const handleDeleteSmartCollection = async (id: string) => {
    const next = smartCollections.filter(sc => sc.id !== id);
    setSmartCollections(next);
    await localDb.saveSmartCollections(next);
    pushToast({ message: 'Removed smart collection' });
  };

  const handleUpdateCreatorProfile = async (
    username: string,
    patch: Partial<Pick<CreatorMeta, 'note' | 'isFavorite'>>
  ) => {
    const key = username.replace(/^@/, '').trim();
    if (!key) return;
    const nextProfiles: Record<string, CreatorMeta> = {
      ...creatorProfiles,
      [key]: {
        username: key,
        ...(creatorProfiles[key] || {}),
        ...patch,
        updatedAt: Date.now(),
      },
    };
    setCreatorProfiles(nextProfiles);
    await localDb.saveCreatorProfiles(nextProfiles);
  };

  const handleBulkAddTags = async (postIds: string[], tags: string[]) => {
    if (postIds.length === 0 || tags.length === 0) return;
    const cleanTags = tags
      .map(t => t.replace(/^#/, '').trim().toLowerCase())
      .filter(Boolean);
    if (cleanTags.length === 0) return;
    const idSet = new Set(postIds);
    const taggedSnapshots: Post[] = [];
    for (const p of postsRef.current) {
      if (!idSet.has(p.id)) continue;
      const merged = Array.from(new Set([...(p.tags || []).map(t => t.toLowerCase()), ...cleanTags]));
      if (merged.length === (p.tags || []).length) continue;
      taggedSnapshots.push({ ...p, tags: merged });
    }
    if (taggedSnapshots.length === 0) return;

    let finalUpdated = taggedSnapshots;
    if (storageSettingsRef.current.autoOrganizeByTags !== false) {
      const orgRes = organizePostsByTags(taggedSnapshots, collectionsRef.current, {
        rules: autoRulesRef.current,
        createMissingFolders: true,
        minPostsForNewFolder: 1,
        cleanImportedTag: true,
      });
      if (orgRes.createdCollections.length > 0) {
        await persistAutoCreatedCollections(orgRes.createdCollections);
      }
      finalUpdated = orgRes.updatedPosts;
    }

    const byId = new Map(finalUpdated.map(p => [p.id, p]));
    setPosts(prev => prev.map(p => byId.get(p.id) || p));
    await localDb.bulkPutBookmarks(finalUpdated);
  };

  const handleBulkFavorite = async (postIds: string[]) => {
    if (postIds.length === 0) return;
    const idSet = new Set(postIds);
    const updatedPosts: Post[] = [];
    setPosts(prev => {
      const selectedPosts = prev.filter(p => idSet.has(p.id));
      const allFav = selectedPosts.every(p => p.isFavorite);
      const targetFav = !allFav;
      return prev.map(p => {
        if (!idSet.has(p.id)) return p;
        if (Boolean(p.isFavorite) === targetFav) return p;
        const next = { ...p, isFavorite: targetFav };
        updatedPosts.push(next);
        return next;
      });
    });
    if (updatedPosts.length > 0) {
      await localDb.bulkPutBookmarks(updatedPosts);
    }
  };

  const handleBulkPin = async (postIds: string[]) => {
    if (postIds.length === 0) return;
    const idSet = new Set(postIds);
    const updatedPosts: Post[] = [];
    setPosts(prev =>
      prev.map(p => {
        if (!idSet.has(p.id)) return p;
        const next = { ...p, pinnedMedia: true };
        updatedPosts.push(next);
        return next;
      })
    );
    if (updatedPosts.length > 0) {
      await localDb.bulkPutBookmarks(updatedPosts);
      await localDb.bulkSetMediaPinned(postIds, true);
      pushToast({ message: `Pinned ${updatedPosts.length} offline previews`, tone: 'success' });
    }
  };

  const handleBulkExport = (postIds: string[]) => {
    const idSet = new Set(postIds);
    const subset = posts.filter(p => idSet.has(p.id));
    if (subset.length === 0) return;
    exportPostsAsJson(subset, collections, 'selection');
    pushToast({ message: `Exported ${subset.length} selected posts`, tone: 'success' });
  };

  const handleRenameTag = async (oldTag: string, newTag: string) => {
    const cleanOld = oldTag.toLowerCase();
    const cleanNew = newTag.toLowerCase().replace(/^#+/, '').trim();
    if (!cleanNew || cleanOld === cleanNew) return;
    const updatedPosts: Post[] = [];
    setPosts(prev =>
      prev.map(p => {
        if (!(p.tags || []).some(t => t.toLowerCase() === cleanOld)) return p;
        const nextTags = Array.from(
          new Set((p.tags || []).map(t => (t.toLowerCase() === cleanOld ? cleanNew : t)))
        );
        const next = { ...p, tags: nextTags };
        updatedPosts.push(next);
        return next;
      })
    );
    if (updatedPosts.length > 0) {
      await localDb.bulkPutBookmarks(updatedPosts);
      pushToast({ message: `Renamed #${cleanOld} to #${cleanNew}`, tone: 'success' });
    }
  };

  const handleDeleteTag = async (tag: string) => {
    const clean = tag.toLowerCase();
    const updatedPosts: Post[] = [];
    setPosts(prev =>
      prev.map(p => {
        if (!(p.tags || []).some(t => t.toLowerCase() === clean)) return p;
        const next = { ...p, tags: (p.tags || []).filter(t => t.toLowerCase() !== clean) };
        updatedPosts.push(next);
        return next;
      })
    );
    if (updatedPosts.length > 0) {
      await localDb.bulkPutBookmarks(updatedPosts);
      pushToast({ message: `Removed #${clean} from ${updatedPosts.length} posts` });
    }
  };

  const handleBulkDeletePosts = async (postIds: string[]) => {
    if (postIds.length === 0) return;
    const idSet = new Set(postIds);
    const removed = posts.filter(p => idSet.has(p.id));
    postIds.forEach(id => mediaPipeline.cancelJob(id));
    setPosts(prev => prev.filter(p => !idSet.has(p.id)));
    await localDb.bulkDeleteBookmarks(postIds);
    if (removed.length > 0) {
      pushToast({
        message: `Deleted ${removed.length} ${removed.length === 1 ? 'post' : 'posts'}`,
        onUndo: () => {
          void localDb.bulkPutBookmarks(removed);
          setPosts(prev => [...removed, ...prev]);
        },
      });
    }
  };

  const focusPostOnMainScreen = useCallback((post: Post, focusDashboard = true) => {
    mediaPipeline.prioritizeVisiblePosts([post.id]);
    if (post.isPartialMetadata) {
      mediaPipeline.requestMetadataUpgrade(post.id);
    }
    const now = Date.now();
    if (!post.lastOpenedAt || now - post.lastOpenedAt > 60_000) {
      const updatedPost: Post = { ...post, lastOpenedAt: now, lastAccessedAt: now };
      setPosts(prev => prev.map(p => (p.id === post.id ? updatedPost : p)));
      void localDb.putBookmark(updatedPost);
    }
    if (focusDashboard) {
      setFocusPostId(post.id);
    }
    setRecentPostIds(prev => {
      const next = [post.id, ...prev.filter(id => id !== post.id)].slice(0, 6);
      try {
        window.localStorage.setItem('instasorter:recent_post_ids', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const handleRequestAttachCover = useCallback((postId: string) => {
    attachCoverPostIdRef.current = postId;
    attachCoverInputRef.current?.click();
  }, []);

  const downloadProgressPct = useMemo(() => {
    const queuedTotal = mediaSnapshot.total;
    if (queuedTotal <= 0) return posts.length > 0 ? Math.round((offlineReadyCount / posts.length) * 100) : 0;
    const completed = mediaSnapshot.cached + mediaSnapshot.failed + mediaSnapshot.notAvailable + mediaSnapshot.cancelled;
    return Math.max(0, Math.min(100, Math.round((completed / queuedTotal) * 100)));
  }, [mediaSnapshot, offlineReadyCount, posts.length]);

  const downloadEtaLabel = useMemo(() => {
    const secs = mediaSnapshot.etaSeconds;
    if (secs === null || secs <= 0) return undefined;
    if (secs < 60) return `~${Math.round(secs)}s left`;
    const mins = Math.round(secs / 60);
    if (mins < 60) return `~${mins}m left`;
    return `~${(secs / 3600).toFixed(1)}h left`;
  }, [mediaSnapshot.etaSeconds]);

  const downloadSpeedLabel = useMemo(() => {
    const rate = mediaSnapshot.itemsPerMinute;
    if (rate === null || rate <= 0) return undefined;
    return `${rate >= 10 ? Math.round(rate) : rate.toFixed(1)} / min`;
  }, [mediaSnapshot.itemsPerMinute]);

  const handleToggleDownloadPause = useCallback(() => {
    if (mediaSnapshot.isPaused) mediaPipeline.resume();
    else mediaPipeline.pause();
  }, [mediaSnapshot.isPaused]);

  const handleDeleteCollection = async (id: string) => {
    await localDb.deleteCollection(id, { skipBookmarkScan: true });
    setCollections(prev => prev.filter(c => c.id !== id));
    const updatedPosts: Post[] = [];
    setPosts(prev =>
      prev.map(p => {
        if (!p.collectionIds?.includes(id)) return p;
        const next = {
          ...p,
          collectionIds: p.collectionIds.filter(cid => cid !== id),
        };
        updatedPosts.push(next);
        return next;
      })
    );
    if (updatedPosts.length > 0) {
      await localDb.bulkPutBookmarks(updatedPosts);
    }
  };

  const handleUpdateSettings = async (next: Partial<StorageSettings>) => {
    const saved = await localDb.saveSettings(next);
    if (next.darkSurface !== undefined && next.darkSurface !== storageSettings.darkSurface) {
      applyWithViewTransition(() => setStorageSettings(saved));
    } else {
      setStorageSettings(saved);
    }
    mediaPipeline.updateSettings(saved);
  };

  const runFullBackupZipExport = async (
    matchedPosts: Post[],
    label: string,
    includeExtras: boolean,
    scope?: FullBackupScopeOptions
  ) => {
    if (fullBackupAbortRef.current) return;
    const controller = new AbortController();
    fullBackupAbortRef.current = controller;
    setFullBackupProgress({
      phase: 'scanning',
      current: 0,
      total: 0,
      bytesProcessed: 0,
    });
    try {
      const postIdFilter = includeExtras ? undefined : new Set(matchedPosts.map(p => p.id));
      const favoritePostIds = new Set(matchedPosts.filter(p => p.isFavorite).map(p => p.id));
      const mediaItems = await localDb.listMediaBlobsMeta({
        postIds: postIdFilter,
        includeAvatars: includeExtras && scope?.includeAvatars !== false,
      });
      const dateStr = new Date().toISOString().slice(0, 10);
      const presetTag = scope?.preset && scope.preset !== 'full' ? `_${scope.preset}` : '';
      const baseFilename = `instasorter_${label}${presetTag}_${dateStr}`;
      const result = await createSplitFullBackupZips({
        posts: matchedPosts,
        collections,
        smartCollections: includeExtras ? smartCollections : undefined,
        creatorProfiles: includeExtras ? creatorProfiles : undefined,
        autoRules: includeExtras ? autoRules : undefined,
        mediaItems,
        favoritePostIds,
        scope,
        baseFilename,
        readMediaBlob: async key => {
          const stored = await localDb.getMediaBlob(key);
          return stored?.blob || null;
        },
        onVolumeReady: (blob, _idx, _total, filename) => {
          downloadBlobFile(blob, filename);
        },
        onProgress: progress => setFullBackupProgress(progress),
        signal: controller.signal,
      });
      if (includeExtras) {
        const now = Date.now();
        const meta: LastFullBackupMeta = {
          exportedAt: now,
          postCount: result.postCount,
          mediaCount: result.mediaCount,
          archiveBytes: result.archiveBytes,
          includedVideos: scope?.includeVideos !== false,
          preset: scope?.preset,
          volumeCount: result.volumeCount,
        };
        saveLastFullBackupMeta(meta);
        setLastFullBackupMeta(meta);
        void handleUpdateSettings({ lastBackupAt: now });
      }
      const volNote = result.volumeCount > 1 ? ` in ${result.volumeCount} parts` : '';
      const dedupeNote =
        result.dedupedCount > 0
          ? ` · saved ${formatBytes(result.dedupedBytesSaved)} via dedupe`
          : '';
      const skipNote = result.skippedMediaCount > 0 ? ` (${result.skippedMediaCount} skipped)` : '';
      const sumNote = result.checksumCount > 0 ? ' · verified checksums' : '';
      pushToast({
        message: `Saved ${result.postCount.toLocaleString()} posts & ${result.mediaCount.toLocaleString()} media files (${formatBytes(result.archiveBytes)}${volNote})${dedupeNote}${skipNote}${sumNote}`,
        tone: result.skippedMediaCount > 0 ? 'warning' : 'success',
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        pushToast({ message: 'Full backup cancelled', tone: 'default' });
      } else {
        pushToast({
          message: 'Could not create full backup archive. Please try again.',
          tone: 'error',
        });
      }
    } finally {
      fullBackupAbortRef.current = null;
      setFullBackupProgress(null);
    }
  };

  const handleConfirmFilteredExport = (
    format: ExportFormat,
    options: ExportFilterOptions,
    matchedPosts: Post[]
  ) => {
    const unfiltered = isUnfilteredExport(options);
    const label = buildExportLabel(
      options,
      format === 'full-zip'
        ? 'full_backup'
        : format === 'json'
        ? 'backup'
        : format === 'markdown-zip'
        ? 'obsidian_vault'
        : format === 'html'
        ? 'gallery'
        : 'library'
    );
    if (format === 'full-zip') {
      void runFullBackupZipExport(matchedPosts, label, unfiltered);
    } else if (format === 'json') {
      exportPostsAsJson(
        matchedPosts,
        collections,
        label,
        unfiltered
          ? {
              smartCollections,
              creatorProfiles,
              autoRules,
            }
          : undefined
      );
      if (unfiltered) {
        void handleUpdateSettings({ lastBackupAt: Date.now() });
      }
      pushToast({
        message: `Exported ${matchedPosts.length.toLocaleString()} ${matchedPosts.length === 1 ? 'post' : 'posts'} (JSON)`,
        tone: 'success',
      });
    } else if (format === 'csv') {
      exportPostsAsCsv(matchedPosts, collections, label);
      pushToast({
        message: `Exported ${matchedPosts.length.toLocaleString()} ${matchedPosts.length === 1 ? 'post' : 'posts'} (CSV)`,
        tone: 'success',
      });
    } else if (format === 'markdown-zip') {
      void exportPostsAsMarkdownZip(matchedPosts, collections, label)
        .then(() => {
          pushToast({
            message: `Exported ${matchedPosts.length.toLocaleString()} ${matchedPosts.length === 1 ? 'post' : 'posts'} (Markdown ZIP)`,
            tone: 'success',
          });
        })
        .catch(() => {
          pushToast({
            message: 'Could not export Markdown ZIP',
            tone: 'error',
          });
        });
    } else {
      exportPostsAsHtmlGallery(matchedPosts, collections, label);
      pushToast({
        message: `Exported ${matchedPosts.length.toLocaleString()} ${matchedPosts.length === 1 ? 'post' : 'posts'} (HTML gallery)`,
        tone: 'success',
      });
    }
  };

  const handlePreviewBackupRestore = (rawJson: string): BackupRestorePreview | null => {
    const parsed = parseBackupJson(rawJson);
    if (!parsed) return null;
    return computeBackupRestorePreview(parsed, posts, collections);
  };

  const handlePreviewFullBackupZip = async (file: File): Promise<BackupRestorePreview | null> => {
    const inspected = await inspectFullBackupZip(file);
    if (!inspected) return null;
    const base = computeBackupRestorePreview(inspected.payload, posts, collections);
    return {
      ...base,
      mediaCount: inspected.mediaCount,
      mediaTotalBytes: inspected.mediaTotalBytes,
      mediaManifest: inspected.payload.mediaManifest,
      mediaZipFile: file,
    };
  };

  const saveSafetySnapshotNow = async (reason: string) => {
    if (posts.length === 0) return;
    const payload = JSON.stringify({
      version: 2,
      exportedAt: Date.now(),
      posts,
      collections,
      smartCollections,
      creatorProfiles,
      autoRules,
    });
    await localDb.saveSafetySnapshot(reason, payload, posts.length);
    const meta = await localDb.getSafetySnapshotMeta();
    setSafetySnapshotMeta(meta);
  };

  const handleRestoreBackup = async (
    preview: BackupRestorePreview,
    mode: 'merge' | 'replace',
    resolutions: Record<string, ConflictResolution> = {},
    options?: { skipSnapshot?: boolean } & BackupRestoreOptions
  ) => {
    const { payload } = preview;
    const verifyIntegrity = options?.verifyIntegrity ?? true;
    const restoreMissingMedia = options?.restoreMissingMedia ?? true;

    const patchPostsWithRestoredMedia = async (
      targetPosts: Post[],
      restoredKeys: Set<string>,
      manifestByKey: Map<string, { byteSize: number; mimeType: string }>
    ) => {
      if (restoredKeys.size === 0) return;
      const patched = targetPosts
        .filter(
          p =>
            restoredKeys.has(p.id) ||
            restoredKeys.has(`${p.id}__thumb`) ||
            restoredKeys.has(`${p.id}__poster`)
        )
        .map(p => {
          const mainMeta = restoredKeys.has(p.id) ? manifestByKey.get(p.id) : undefined;
          return {
            ...p,
            mediaStatus: restoredKeys.has(p.id) ? ('cached' as const) : p.mediaStatus,
            mediaSizeBytes: mainMeta ? mainMeta.byteSize : p.mediaSizeBytes,
            cachedMimeType: mainMeta ? mainMeta.mimeType : p.cachedMimeType,
            hasThumbBlob: restoredKeys.has(`${p.id}__thumb`) || p.hasThumbBlob,
            hasPosterBlob: restoredKeys.has(`${p.id}__poster`) || p.hasPosterBlob,
            hasVideoCache:
              (p.mediaType === 'video' || p.isReel) && restoredKeys.has(p.id)
                ? true
                : p.hasVideoCache,
          };
        });
      if (patched.length > 0) {
        await localDb.bulkPutBookmarks(patched);
      }
    };

    if (mode === 'replace') {
      if (!options?.skipSnapshot) {
        await saveSafetySnapshotNow('replacing library');
      }
      await mediaPipeline.cancelPending();
      await localDb.deleteAllData();
      if (payload.collections.length > 0) {
        await localDb.bulkPutCollections(payload.collections);
      }
      if (payload.posts.length > 0) {
        await localDb.bulkPutBookmarks(payload.posts);
      }
      await localDb.saveSmartCollections(payload.smartCollections || []);
      await localDb.saveCreatorProfiles(payload.creatorProfiles || {});
      await localDb.saveAutoRules(payload.autoRules || []);

      let mediaRestoredCount = 0;
      let mediaRestoredBytes = 0;
      let mediaCorruptedCount = 0;
      let mediaFailedCount = 0;
      let wasCancelled = false;
      if (preview.mediaZipFile && preview.mediaManifest && preview.mediaManifest.length > 0) {
        const controller = new AbortController();
        fullBackupAbortRef.current = controller;
        const manifestByKey = new Map(
          preview.mediaManifest.map(m => [m.key, { byteSize: m.byteSize, mimeType: m.mimeType }])
        );
        try {
          const mediaRes = await restoreMediaFromFullBackupZip(preview.mediaZipFile, {
            manifest: preview.mediaManifest,
            verifyIntegrity,
            writeMediaBlob: async entry => {
              // Pass maxCacheBytes = 0 so restoring a backup never triggers LRU eviction
              const res = await localDb.putMediaBlob(entry, 0);
              return res.stored;
            },
            onProgress: progress => setFullBackupProgress(progress),
            signal: controller.signal,
          });
          mediaRestoredCount = mediaRes.restoredCount;
          mediaRestoredBytes = mediaRes.restoredBytes;
          mediaCorruptedCount = mediaRes.corruptedCount;
          mediaFailedCount = mediaRes.failedCount;
          await patchPostsWithRestoredMedia(payload.posts, mediaRes.restoredKeys, manifestByKey);
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            wasCancelled = true;
          } else {
            throw err;
          }
        } finally {
          fullBackupAbortRef.current = null;
          setFullBackupProgress(null);
        }
      }

      await reloadFromIndexedDb();
      const warnParts: string[] = [];
      if (mediaCorruptedCount > 0) warnParts.push(`${mediaCorruptedCount} corrupted skipped`);
      if (mediaFailedCount > 0) warnParts.push(`${mediaFailedCount} failed`);
      const warnSuffix = warnParts.length > 0 ? ` (${warnParts.join(', ')})` : '';
      pushToast({
        message: wasCancelled
          ? `Restore stopped after saving metadata`
          : mediaRestoredCount > 0 || mediaCorruptedCount > 0
          ? `Restored ${payload.posts.length.toLocaleString()} posts & ${mediaRestoredCount.toLocaleString()} media files (${formatBytes(mediaRestoredBytes)})${warnSuffix}`
          : `Restored ${payload.posts.length} posts (${payload.collections.length} collections)`,
        tone: wasCancelled ? 'default' : warnParts.length > 0 ? 'warning' : 'success',
      });
      return;
    }

    // Merge mode: add missing posts and apply per-item conflict resolutions
    const existingKeys = new Set<string>();
    for (const p of posts) {
      existingKeys.add(p.id);
      if (p.canonicalUrl) existingKeys.add(p.canonicalUrl);
      if (p.shortcode) existingKeys.add(p.shortcode);
    }
    const newPosts = payload.posts.filter(p => {
      const isDup =
        existingKeys.has(p.id) ||
        Boolean(p.canonicalUrl && existingKeys.has(p.canonicalUrl)) ||
        Boolean(p.shortcode && existingKeys.has(p.shortcode));
      if (!isDup) {
        existingKeys.add(p.id);
        if (p.canonicalUrl) existingKeys.add(p.canonicalUrl);
        if (p.shortcode) existingKeys.add(p.shortcode);
      }
      return !isDup;
    });
    const newPostIds = new Set(newPosts.map(p => p.id));

    const resolvedUpdates: Post[] = [];
    for (const conflict of preview.conflicts || []) {
      const choice = resolutions[conflict.postId] || 'merge';
      if (choice === 'local') continue;
      if (choice === 'incoming') {
        resolvedUpdates.push({ ...conflict.localPost, ...conflict.incomingPost, id: conflict.localPost.id });
      } else {
        // Smart merge: union tags & collections, keep favorite if either, combine distinct notes
        const mergedTags = Array.from(
          new Set([...(conflict.localPost.tags || []), ...(conflict.incomingPost.tags || [])])
        );
        const mergedCols = Array.from(
          new Set([
            ...(conflict.localPost.collectionIds || []),
            ...(conflict.incomingPost.collectionIds || []),
          ])
        );
        const localNote = (conflict.localPost.notes || '').trim();
        const incNote = (conflict.incomingPost.notes || '').trim();
        const mergedNotes =
          localNote && incNote && localNote !== incNote
            ? `${localNote}\n\n---\n${incNote}`
            : localNote || incNote || undefined;
        resolvedUpdates.push({
          ...conflict.localPost,
          tags: mergedTags,
          collectionIds: mergedCols,
          isFavorite: Boolean(conflict.localPost.isFavorite || conflict.incomingPost.isFavorite),
          notes: mergedNotes,
        });
      }
    }

    const existingColIds = new Set(collections.map(c => c.id));
    const newCols = payload.collections.filter(c => !existingColIds.has(c.id));
    if (newCols.length > 0) {
      await localDb.bulkPutCollections(newCols);
    }
    const toWritePosts = [...newPosts, ...resolvedUpdates];
    if (toWritePosts.length > 0) {
      await localDb.bulkPutBookmarks(toWritePosts);
    }
    if (payload.smartCollections && payload.smartCollections.length > 0) {
      const existingScIds = new Set(smartCollections.map(s => s.id));
      const mergedSc = [
        ...smartCollections,
        ...payload.smartCollections.filter(s => !existingScIds.has(s.id)),
      ];
      await localDb.saveSmartCollections(mergedSc);
    }
    if (payload.creatorProfiles && Object.keys(payload.creatorProfiles).length > 0) {
      const mergedCreators: Record<string, CreatorMeta> = {
        ...payload.creatorProfiles,
        ...creatorProfiles,
      };
      await localDb.saveCreatorProfiles(mergedCreators);
    }
    if (payload.autoRules && payload.autoRules.length > 0) {
      const existingRuleIds = new Set(autoRules.map(r => r.id));
      const mergedRules = [
        ...autoRules,
        ...payload.autoRules.filter(r => !existingRuleIds.has(r.id)),
      ];
      await localDb.saveAutoRules(mergedRules);
    }

    let mediaRestoredCount = 0;
    let mediaRestoredBytes = 0;
    let mediaCorruptedCount = 0;
    let mediaFailedCount = 0;
    let wasCancelled = false;
    if (preview.mediaZipFile && preview.mediaManifest && preview.mediaManifest.length > 0) {
      const controller = new AbortController();
      fullBackupAbortRef.current = controller;
      const manifestByKey = new Map(
        preview.mediaManifest.map(m => [m.key, { byteSize: m.byteSize, mimeType: m.mimeType }])
      );
      try {
        const existingMediaKeys = await localDb.getMediaBlobKeySet();
        const mediaRes = await restoreMediaFromFullBackupZip(preview.mediaZipFile, {
          manifest: preview.mediaManifest,
          verifyIntegrity,
          shouldRestoreKey: item => {
            if (existingMediaKeys.has(item.key)) return false;
            if (restoreMissingMedia) return true;
            if (item.key.startsWith('avatar__')) return true;
            return newPostIds.has(item.key.split('__')[0]);
          },
          writeMediaBlob: async entry => {
            const res = await localDb.putMediaBlob(entry, 0);
            return res.stored;
          },
          onProgress: progress => setFullBackupProgress(progress),
          signal: controller.signal,
        });
        mediaRestoredCount = mediaRes.restoredCount;
        mediaRestoredBytes = mediaRes.restoredBytes;
        mediaCorruptedCount = mediaRes.corruptedCount;
        mediaFailedCount = mediaRes.failedCount;
        if (mediaRes.restoredKeys.size > 0) {
          const allCurrent = await localDb.getAllBookmarks();
          await patchPostsWithRestoredMedia(allCurrent, mediaRes.restoredKeys, manifestByKey);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          wasCancelled = true;
        } else {
          throw err;
        }
      } finally {
        fullBackupAbortRef.current = null;
        setFullBackupProgress(null);
      }
    }

    await reloadFromIndexedDb();
    const warnParts: string[] = [];
    if (mediaCorruptedCount > 0) warnParts.push(`${mediaCorruptedCount} corrupted skipped`);
    if (mediaFailedCount > 0) warnParts.push(`${mediaFailedCount} failed`);
    const warnSuffix = warnParts.length > 0 ? ` (${warnParts.join(', ')})` : '';
    pushToast({
      message: wasCancelled
        ? `Merge saved metadata; media restore cancelled`
        : mediaRestoredCount > 0 || mediaCorruptedCount > 0
        ? `Merged ${newPosts.length} new posts, ${mediaRestoredCount.toLocaleString()} media files (${formatBytes(mediaRestoredBytes)})${warnSuffix}`
        : `Merged ${newPosts.length} new, ${resolvedUpdates.length} updated, ${newCols.length} collections`,
      tone: wasCancelled ? 'default' : warnParts.length > 0 ? 'warning' : 'success',
    });
  };

  const handleSaveAutoRules = async (next: AutoTagRule[]) => {
    await localDb.saveAutoRules(next);
    setAutoRules(next);
  };

  const handleRunAutoRulesNow = async (rulesToRun: AutoTagRule[]): Promise<number> => {
    const ruleRes = applyAutoRulesToLibrary(posts, rulesToRun);
    let finalPosts = ruleRes.updatedPosts;
    let createdCount = 0;

    if (storageSettingsRef.current.autoOrganizeByTags !== false) {
      const orgRes = organizePostsByTags(finalPosts, collectionsRef.current, {
        rules: rulesToRun,
        createMissingFolders: true,
        minPostsForNewFolder: 1,
        cleanImportedTag: true,
      });
      if (orgRes.createdCollections.length > 0) {
        await persistAutoCreatedCollections(orgRes.createdCollections);
        createdCount = orgRes.createdCollections.length;
      }
      finalPosts = orgRes.updatedPosts;
    }

    const changedOnly = finalPosts.filter((p, idx) => p !== posts[idx]);
    if (changedOnly.length > 0) {
      await localDb.bulkPutBookmarks(changedOnly);
      setPosts(finalPosts);
      pushToast({
        message: `Updated ${changedOnly.length} ${changedOnly.length === 1 ? 'post' : 'posts'}${createdCount > 0 ? ` and created ${createdCount} folders` : ''}`,
        tone: 'success',
      });
    }
    return changedOnly.length;
  };

  const handleExtractHashtags = async (): Promise<{
    modifiedCount: number;
    tagsAddedCount: number;
  }> => {
    const { updatedPosts, modifiedCount, tagsAddedCount } = extractCaptionHashtagsToLibrary(posts);
    if (modifiedCount > 0) {
      let finalPosts = updatedPosts;
      if (storageSettingsRef.current.autoOrganizeByTags !== false) {
        const orgRes = organizePostsByTags(updatedPosts, collectionsRef.current, {
          rules: autoRulesRef.current,
          createMissingFolders: true,
          minPostsForNewFolder: 2,
          cleanImportedTag: true,
        });
        if (orgRes.createdCollections.length > 0) {
          await persistAutoCreatedCollections(orgRes.createdCollections);
        }
        finalPosts = orgRes.updatedPosts;
      }
      const changedOnly = finalPosts.filter((p, idx) => p !== posts[idx]);
      await localDb.bulkPutBookmarks(changedOnly);
      setPosts(finalPosts);
      pushToast({
        message: `Added ${tagsAddedCount} #hashtags across ${modifiedCount} ${modifiedCount === 1 ? 'post' : 'posts'}`,
        tone: 'success',
      });
    }
    return { modifiedCount, tagsAddedCount };
  };

  const handleConsolidateFolders = async (): Promise<{
    mergedFoldersCount: number;
    movedPostsCount: number;
  }> => {
    const res = consolidateSimilarFolders(posts, collectionsRef.current, {
      autoFoldersOnly: false,
      renameToCanonical: true,
    });
    if (res.removedCollectionIds.length === 0 && res.updatedCollections === collectionsRef.current) {
      return { mergedFoldersCount: 0, movedPostsCount: 0 };
    }

    // Persist renamed/surviving collections and delete redundant merged folders
    const prevColMap = new Map(collectionsRef.current.map(c => [c.id, c]));
    const renamedCols = res.updatedCollections.filter(c => {
      const old = prevColMap.get(c.id);
      return old && (old.name !== c.name || old.color !== c.color);
    });
    if (renamedCols.length > 0) {
      await localDb.bulkPutCollections(renamedCols);
    }
    for (const removedId of res.removedCollectionIds) {
      await localDb.deleteCollection(removedId, { skipBookmarkScan: true });
    }
    collectionsRef.current = res.updatedCollections;
    setCollections(res.updatedCollections);

    if (res.movedPostsCount > 0) {
      const changedPosts = res.updatedPosts.filter((p, idx) => p !== posts[idx]);
      await localDb.bulkPutBookmarks(changedPosts);
      setPosts(res.updatedPosts);
    }

    if (res.mergedFoldersCount > 0) {
      pushToast({
        message: `Merged ${res.mergedFoldersCount} similar ${res.mergedFoldersCount === 1 ? 'folder' : 'folders'} into clean category folders`,
        tone: 'success',
      });
    }
    return {
      mergedFoldersCount: res.mergedFoldersCount,
      movedPostsCount: res.movedPostsCount,
    };
  };

  const handleOrganizeByTags = async (): Promise<{
    modifiedPostsCount: number;
    createdFoldersCount: number;
    assignedLinksCount: number;
    mergedFoldersCount?: number;
  }> => {
    // First consolidate any fragmented similar folders into single broad category folders
    const consRes = consolidateSimilarFolders(posts, collectionsRef.current, {
      autoFoldersOnly: false,
      renameToCanonical: true,
    });
    let workingPosts = consRes.updatedPosts;
    let workingCols = consRes.updatedCollections;

    if (consRes.removedCollectionIds.length > 0) {
      const prevColMap = new Map(collectionsRef.current.map(c => [c.id, c]));
      const renamedCols = workingCols.filter(c => {
        const old = prevColMap.get(c.id);
        return old && (old.name !== c.name || old.color !== c.color);
      });
      if (renamedCols.length > 0) {
        await localDb.bulkPutCollections(renamedCols);
      }
      for (const removedId of consRes.removedCollectionIds) {
        await localDb.deleteCollection(removedId, { skipBookmarkScan: true });
      }
      collectionsRef.current = workingCols;
      setCollections(workingCols);
    }

    const orgRes = organizePostsByTags(workingPosts, workingCols, {
      rules: autoRulesRef.current,
      createMissingFolders: true,
      allowUncategorizedTagFolders: false,
      detectCategoryFromCaption: true,
      cleanImportedTag: true,
    });
    if (orgRes.createdCollections.length > 0) {
      await persistAutoCreatedCollections(orgRes.createdCollections);
    }
    const changedOnly = orgRes.updatedPosts.filter((p, idx) => p !== posts[idx]);
    if (changedOnly.length > 0) {
      await localDb.bulkPutBookmarks(changedOnly);
      setPosts(orgRes.updatedPosts);
    }
    if (changedOnly.length > 0 || consRes.mergedFoldersCount > 0) {
      const parts: string[] = [];
      if (consRes.mergedFoldersCount > 0) parts.push(`Merged ${consRes.mergedFoldersCount} similar folders`);
      if (orgRes.modifiedPostsCount > 0) {
        parts.push(`Filed ${orgRes.modifiedPostsCount} ${orgRes.modifiedPostsCount === 1 ? 'post' : 'posts'}`);
      }
      pushToast({ message: parts.join(' · '), tone: 'success' });
    }
    return {
      modifiedPostsCount: orgRes.modifiedPostsCount,
      createdFoldersCount: orgRes.createdCollections.length,
      assignedLinksCount: orgRes.assignedLinksCount,
      mergedFoldersCount: consRes.mergedFoldersCount,
    };
  };

  const handleAutoTagAndOrganizeAll = async (
    rulesToRun: AutoTagRule[]
  ): Promise<{
    hashtagsAddedCount: number;
    tagsModifiedPostsCount: number;
    filedPostsCount: number;
    createdFoldersCount: number;
    mergedFoldersCount?: number;
  }> => {
    const res = autoTagAndOrganizeLibrary(posts, collectionsRef.current, rulesToRun, {
      extractHashtags: true,
      createMissingFolders: true,
      consolidateFolders: true,
      allowUncategorizedTagFolders: false,
    });
    if (res.removedCollectionIds.length > 0) {
      const prevColMap = new Map(collectionsRef.current.map(c => [c.id, c]));
      const upsertCols = res.updatedCollections.filter(c => {
        const old = prevColMap.get(c.id);
        return !old || old.name !== c.name || old.color !== c.color;
      });
      if (upsertCols.length > 0) {
        await localDb.bulkPutCollections(upsertCols);
      }
      for (const removedId of res.removedCollectionIds) {
        await localDb.deleteCollection(removedId, { skipBookmarkScan: true });
      }
      collectionsRef.current = res.updatedCollections;
      setCollections(res.updatedCollections);
    } else if (res.createdCollections.length > 0) {
      await persistAutoCreatedCollections(res.createdCollections);
    }
    if (res.totalModifiedPostsCount > 0) {
      const changedOnly = res.updatedPosts.filter((p, idx) => p !== posts[idx]);
      await localDb.bulkPutBookmarks(changedOnly);
      setPosts(res.updatedPosts);
      pushToast({
        message: `Organized ${res.totalModifiedPostsCount} ${res.totalModifiedPostsCount === 1 ? 'post' : 'posts'}${res.mergedFoldersCount > 0 ? ` · merged ${res.mergedFoldersCount} similar folders` : ''}${res.createdCollections.length > 0 ? ` · ${res.createdCollections.length} new` : ''}`,
        tone: 'success',
      });
    } else if (res.mergedFoldersCount > 0) {
      pushToast({
        message: `Merged ${res.mergedFoldersCount} similar ${res.mergedFoldersCount === 1 ? 'folder' : 'folders'}`,
        tone: 'success',
      });
    }
    return {
      hashtagsAddedCount: res.hashtagsAddedCount,
      tagsModifiedPostsCount: res.tagsModifiedPostsCount,
      filedPostsCount: res.filedPostsCount,
      createdFoldersCount: res.createdCollections.length,
      mergedFoldersCount: res.mergedFoldersCount,
    };
  };

  const handleMarkPostDeleted = useCallback(
    async (postId: string) => {
      const snapshot = postsRef.current.find(p => p.id === postId);
      if (!snapshot) return;
      const now = Date.now();
      const updated: Post = {
        ...snapshot,
        mediaStatus: 'not_available',
        mediaError: 'Marked as deleted on Instagram',
        fetchDiagnostic: {
          ...(snapshot.fetchDiagnostic || { fetchedAt: now }),
          reasonCode: 'deleted_404',
          errorReason: 'Marked as deleted by user',
          fetchedAt: now,
        },
      };
      setPosts(prev => prev.map(p => (p.id === postId ? updated : p)));
      await localDb.putBookmark(updated);
      mediaPipeline.cancelJob(postId);
      pushToast({ message: 'Marked post as deleted — Helper will skip it' });
    },
    [pushToast]
  );

  const handleDeletePostsBulk = useCallback(
    async (postIds: string[]) => {
      if (postIds.length === 0) return;
      const idSet = new Set(postIds);
      const removed = postsRef.current.filter(p => idSet.has(p.id));
      if (removed.length === 0) return;
      for (const id of idSet) {
        mediaPipeline.cancelJob(id);
      }
      setPosts(prev => prev.filter(p => !idSet.has(p.id)));
      await localDb.bulkDeleteBookmarks(Array.from(idSet));
      pushToast({
        message: `Removed ${removed.length} ${removed.length === 1 ? 'post' : 'posts'} from library`,
        onUndo: () => {
          void localDb.bulkPutBookmarks(removed);
          setPosts(prev => {
            const existing = new Set(prev.map(p => p.id));
            return [...removed.filter(r => !existing.has(r.id)), ...prev];
          });
        },
      });
    },
    [pushToast]
  );

  const handleMergeCollection = async (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const updatedPosts: Post[] = [];
    setPosts(prev =>
      prev.map(p => {
        if (!p.collectionIds?.includes(sourceId)) return p;
        const nextCols = Array.from(
          new Set([...p.collectionIds.filter(c => c !== sourceId), targetId])
        );
        const next = { ...p, collectionIds: nextCols };
        updatedPosts.push(next);
        return next;
      })
    );
    if (updatedPosts.length > 0) {
      await localDb.bulkPutBookmarks(updatedPosts);
    }
    await localDb.deleteCollection(sourceId, { skipBookmarkScan: true });
    setCollections(prev => prev.filter(c => c.id !== sourceId));
    pushToast({
      message: `Merged ${updatedPosts.length} posts into collection`,
      tone: 'success',
    });
  };

  const handleSplitReelsCollection = async (collectionId: string) => {
    const sourceCol = collections.find(c => c.id === collectionId);
    if (!sourceCol) return;
    const reelsInCol = posts.filter(
      p => p.collectionIds?.includes(collectionId) && (isPostVideo(p) || p.isReel)
    );
    if (reelsInCol.length === 0) {
      pushToast({ message: 'No Reels found in this collection' });
      return;
    }
    const newCol = await handleAddCollection(
      `${sourceCol.name} — Reels`,
      `Reels pulled from ${sourceCol.name}`,
      reelsInCol.map(p => p.id)
    );
    pushToast({
      message: `Created "${newCol.name}" with ${reelsInCol.length} Reels`,
      tone: 'success',
    });
  };

  const handleConvertToSmartCollection = async (collection: Collection) => {
    const colPosts = posts.filter(p => p.collectionIds?.includes(collection.id));
    const topTagCounts = new Map<string, number>();
    for (const p of colPosts) {
      for (const t of p.tags || []) {
        if (t === 'imported') continue;
        topTagCounts.set(t, (topTagCounts.get(t) || 0) + 1);
      }
    }
    const bestTag = Array.from(topTagCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
    const allReels = colPosts.length > 0 && colPosts.every(p => isPostVideo(p) || p.isReel);
    const rules: SmartCollectionRules = allReels
      ? { reelsOnly: true, tag: bestTag }
      : bestTag
      ? { tag: bestTag }
      : { query: collection.name.toLowerCase() };
    await handleSaveSmartCollection(`${collection.name} (Smart)`, rules);
  };

  const handleExportLookbook = async (collection: Collection, collectionPosts: Post[]) => {
    await exportCollectionLookbookHtml(collection, collectionPosts, async postId => {
      const entry = await localDb.getMediaBlob(postId);
      return entry?.blob || null;
    });
    pushToast({
      message: `Exported offline lookbook for "${collection.name}"`,
      tone: 'success',
    });
  };

  const isSettingsFamilyView =
    viewMode === 'storage' ||
    viewMode === 'settings' ||
    viewMode === 'import' ||
    viewMode === 'history' ||
    viewMode === 'media-queue';

  // Off-main-thread Web Worker duplicate scan when inside Settings/Storage tools (keyed on count to avoid re-scanning during background media ticks)
  useEffect(() => {
    if (!isSettingsFamilyView) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void runWorkerDuplicateScan(postsRef.current).then(groups => {
        if (!cancelled) setDuplicateGroupCount(groups.length);
      });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isSettingsFamilyView, posts.length]);

  const handleMergeAllDuplicates = async (): Promise<number> => {
    const activeGroups = await runWorkerDuplicateScan(posts).catch(() => findDuplicatePosts(posts));
    let removedCount = 0;
    const toKeep: Post[] = [];
    const toRemoveIds = new Set<string>();
    for (const group of activeGroups) {
      const { kept, removeIds } = mergeDuplicateGroup(group.posts);
      toKeep.push(kept);
      for (const id of removeIds) {
        toRemoveIds.add(id);
        removedCount += 1;
      }
    }
    if (toKeep.length === 0) return 0;
    await saveSafetySnapshotNow('merging duplicates');
    await localDb.bulkPutBookmarks(toKeep);
    await localDb.bulkDeleteBookmarks(Array.from(toRemoveIds));
    setPosts(prev => {
      const keptMap = new Map(toKeep.map(p => [p.id, p]));
      return prev
        .filter(p => !toRemoveIds.has(p.id))
        .map(p => keptMap.get(p.id) || p);
    });
    return removedCount;
  };

  const handleRestoreSafetySnapshot = async () => {
    const raw = await localDb.getSafetySnapshotJson();
    if (!raw) throw new Error('Safety snapshot not found');
    const parsed = parseBackupJson(raw);
    if (!parsed) throw new Error('Safety snapshot could not be parsed');
    const preview = computeBackupRestorePreview(parsed, posts, collections);
    await handleRestoreBackup(preview, 'replace', {}, { skipSnapshot: true });
  };

  const handleRunIntegrityCheck = async () => {
    const report = await localDb.runIntegrityCheck(posts);
    let freedBytes = 0;
    if (report.orphanedBlobKeys.length > 0) {
      freedBytes = await localDb.cleanupOrphanedBlobs(report.orphanedBlobKeys);
    }
    if (report.missingBlobPostIds.length > 0) {
      const missSet = new Set(report.missingBlobPostIds);
      const updated: Post[] = [];
      setPosts(prev =>
        prev.map(p => {
          if (!missSet.has(p.id)) return p;
          const next: Post = { ...p, mediaStatus: 'pending', thumbnailStatus: 'queued' };
          updated.push(next);
          return next;
        })
      );
      if (updated.length > 0) {
        await localDb.bulkPutBookmarks(updated);
      }
    }
    return {
      missingCount: report.missingBlobPostIds.length,
      orphanCount: report.orphanedBlobKeys.length,
      freedBytes,
    };
  };

  const handleSyncToLocalFolder = async (
    onProgress?: (progress: FolderSyncProgress) => void,
    signal?: AbortSignal
  ): Promise<FolderSyncResult> => {
    const mediaItems = await localDb.listMediaBlobsMeta({ includeAvatars: true });
    return syncLibraryToLocalFolder({
      posts: postsRef.current,
      collections: collectionsRef.current,
      smartCollections,
      creatorProfiles,
      autoRules: autoRulesRef.current,
      mediaItems,
      readMediaBlob: async key => (await localDb.getMediaBlob(key))?.blob || null,
      onProgress,
      signal,
    });
  };

  const handleExportDeltaSync = (full = false): { postCount: number; bytes: number } => {
    const since = full ? 0 : loadLastDeltaSyncAt();
    const payload = buildDeltaSyncPayload({
      posts: postsRef.current,
      collections: collectionsRef.current,
      smartCollections,
      creatorProfiles,
      autoRules: autoRulesRef.current,
      sinceTimestamp: since,
    });
    const bytes = downloadDeltaSyncFile(payload);
    return { postCount: payload.posts.length, bytes };
  };

  const handleImportDeltaSync = async (
    file: File
  ): Promise<{ addedCount: number; updatedCount: number }> => {
    const raw = await file.text();
    const incoming = parseDeltaSyncFile(raw);
    if (!incoming) {
      throw new Error('Selected file is not a valid InstaSorter delta sync file.');
    }
    const merged = mergeDeltaSyncPayload(
      {
        posts: postsRef.current,
        collections: collectionsRef.current,
        smartCollections,
        creatorProfiles,
        autoRules: autoRulesRef.current,
      },
      incoming
    );
    await saveSafetySnapshotNow('merging delta sync');
    await localDb.bulkPutBookmarks(merged.mergedPosts);
    await localDb.bulkPutCollections(merged.collections);
    await localDb.saveSmartCollections(merged.smartCollections);
    await localDb.saveCreatorProfiles(merged.creatorProfiles);
    await localDb.saveAutoRules(merged.autoRules);
    saveLastDeltaSyncAt(Math.max(loadLastDeltaSyncAt(), incoming.exportedAt));
    await reloadFromIndexedDb();
    return { addedCount: merged.addedCount, updatedCount: merged.updatedCount };
  };

  // Handle PWA Share Target query params (?url=..., ?text=..., ?title=...)
  useEffect(() => {
    if (!isFullLibraryLoaded || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const sharedParts = [params.get('url'), params.get('text'), params.get('title')].filter(
      Boolean
    ) as string[];
    if (sharedParts.length === 0) return;
    const extracted = extractInstagramUrlsFromText(sharedParts.join(' '));
    window.history.replaceState({}, '', window.location.pathname);
    if (extracted.length > 0) {
      const existingUrls = new Set(postsRef.current.map(p => p.canonicalUrl || p.postUrl));
      const newCount = extracted.filter(u => !existingUrls.has(u)).length;
      void handleAddUrls(extracted);
      pushToast({
        message:
          newCount > 0
            ? `Queued ${newCount} shared link${newCount === 1 ? '' : 's'} via public fetcher (zero account risk)`
            : 'That Instagram link is already in your library',
        tone: newCount > 0 ? 'success' : 'default',
        durationMs: 4500,
      });
    } else {
      pushToast({
        message: 'No Instagram link found in the shared text',
        tone: 'default',
      });
    }
  }, [isFullLibraryLoaded]);

  // Subtle one-time-per-session reminder if autoSyncDrive is enabled and last sync is >24h old
  useEffect(() => {
    if (!isFullLibraryLoaded || driveReminderShownRef.current) return;
    if (!storageSettings.autoSyncDrive || posts.length === 0) return;
    const lastSync = storageSettings.lastDriveSyncAt || 0;
    if (Date.now() - lastSync > 24 * 60 * 60 * 1000) {
      driveReminderShownRef.current = true;
      pushToast({
        message: 'Google Drive sync is over 24h old — open Settings → Storage & Backup to sync.',
        tone: 'default',
        durationMs: 5500,
      });
    }
  }, [isFullLibraryLoaded, storageSettings.autoSyncDrive, storageSettings.lastDriveSyncAt, posts.length, pushToast]);

  // Quiet one-time pass on library load to ensure tagged posts sit in their matching collection folders
  useEffect(() => {
    if (!isFullLibraryLoaded || autoOrganizedOnLoadRef.current) return;
    if (storageSettings.autoOrganizeByTags === false) return;
    if (postsRef.current.length === 0) return;
    autoOrganizedOnLoadRef.current = true;

    const currentPosts = postsRef.current;
    const orgRes = organizePostsByTags(currentPosts, collectionsRef.current, {
      rules: autoRulesRef.current,
      createMissingFolders: true,
      minPostsForNewFolder: 2,
      cleanImportedTag: true,
    });
    if (orgRes.createdCollections.length === 0 && orgRes.modifiedPostsCount === 0) return;

    void (async () => {
      if (orgRes.createdCollections.length > 0) {
        await persistAutoCreatedCollections(orgRes.createdCollections);
      }
      if (orgRes.modifiedPostsCount > 0) {
        const changedOnly = orgRes.updatedPosts.filter((p, idx) => p !== currentPosts[idx]);
        await localDb.bulkPutBookmarks(changedOnly);
        const byId = new Map(changedOnly.map(p => [p.id, p]));
        setPosts(prev => prev.map(p => byId.get(p.id) || p));
      }
    })();
  }, [isFullLibraryLoaded, storageSettings.autoOrganizeByTags, persistAutoCreatedCollections]);

  // Opt-in safe daily reminder to manually run a small Browser Helper batch (never auto-runs)
  useEffect(() => {
    if (!isFullLibraryLoaded || dailyHelperReminderShownRef.current) return;
    if (!storageSettings.dailyHelperReminder) return;
    if (blockedPostsForHelper.length === 0) return;
    if (helperSafetyStatus.cooldownRemainingMs > 0 || !helperSafetyStatus.canFetch) return;

    const storageKey = 'instasorter_daily_helper_reminder_v1';
    let lastAt = 0;
    try {
      lastAt = Number(window.localStorage.getItem(storageKey) || '0');
    } catch {
      lastAt = 0;
    }
    if (Date.now() - lastAt < 24 * 60 * 60 * 1000) return;

    dailyHelperReminderShownRef.current = true;
    try {
      window.localStorage.setItem(storageKey, String(Date.now()));
    } catch {
      // ignore storage errors
    }

    const msg = `${blockedPostsForHelper.length} unavailable ${
      blockedPostsForHelper.length === 1 ? 'post is' : 'posts are'
    } ready for a small manual Browser Helper batch.`;
    pushToast({
      message: msg,
      tone: 'default',
      durationMs: 6500,
    });

    if (
      storageSettings.dailyHelperReminderNotifications &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification('InstaSorter daily batch ready', { body: msg });
      } catch {
        // ignore notification errors in restricted contexts
      }
    }
  }, [
    isFullLibraryLoaded,
    storageSettings.dailyHelperReminder,
    storageSettings.dailyHelperReminderNotifications,
    blockedPostsForHelper.length,
    helperSafetyStatus.cooldownRemainingMs,
    helperSafetyStatus.canFetch,
    pushToast,
  ]);

  const handleOpenReelsFeed = useCallback(
    (contextPosts: Post[], label: string) => {
      const ids = contextPosts.filter(p => isPostVideo(p) || p.isReel).map(p => p.id);
      if (ids.length === 0) {
        pushToast({ message: 'No Reels or videos in this view' });
        return;
      }
      mediaPipeline.prioritizeVisiblePosts(ids.slice(0, 6));
      setReelsContext({ postIds: ids, label });
      setViewMode('reels');
    },
    [pushToast]
  );

  const reelsPosts = useMemo(() => {
    if (!reelsContext) return posts;
    const scoped: Post[] = [];
    for (const id of reelsContext.postIds) {
      const found = postsByIdMap.get(id);
      if (found) scoped.push(found);
    }
    return scoped.length > 0 ? scoped : posts;
  }, [reelsContext, posts, postsByIdMap]);

  const switchView = (nextMode: ViewMode) => {
    if (typeof window !== 'undefined') {
      scrollByViewRef.current[viewMode] = window.scrollY;
    }
    if (nextMode !== 'creators') setSelectedCreatorFilter(null);
    if (nextMode !== 'reels') setReelsContext(null);
    setViewMode(nextMode);
    if (typeof window !== 'undefined') {
      const targetY = scrollByViewRef.current[nextMode] || 0;
      window.requestAnimationFrame(() => window.scrollTo({ top: targetY }));
    }
  };

  return (
    <MotionConfig reducedMotion={storageSettings.reducedMotion ? 'always' : 'user'}>
    <ErrorBoundary>
    <WorkspaceShell
      viewMode={viewMode}
      onSelectView={switchView}
      onOpenCommandPalette={() => setShowCommandPalette(true)}
      theme={theme}
      onChangeTheme={handleChangeTheme}
      totalBookmarks={posts.length}
      offlineReadyCount={offlineReadyCount}
      unsortedCount={unsortedCount}
      favoritesCount={favoritesCount}
      needsRefreshCount={needsRefreshCount}
      activeInboxPreset={activeInboxPreset}
      onSelectInboxPreset={preset => {
        setActiveInboxPreset(preset);
        setSelectedCreatorFilter(null);
        if (preset === 'offline') {
          switchView('offline');
        } else {
          switchView('dashboard');
        }
      }}
      activeQueueCount={mediaSnapshot.pending + mediaSnapshot.downloading}
      downloadProgressPct={downloadProgressPct}
      downloadPaused={mediaSnapshot.isPaused}
      downloadEtaLabel={downloadEtaLabel}
      downloadSpeedLabel={downloadSpeedLabel}
      onToggleDownloadPause={handleToggleDownloadPause}
      onQuickAddUrl={() => setShowAddUrlModal(true)}
      onQuickImportArchive={() => setViewMode('import')}
      collections={collections}
      onDropPostsToCollection={(colId, postIds) => void handleAssignPostsToCollection(colId, postIds)}
      onSelectCollectionShortcut={colId => {
        setPendingCollectionId(colId);
        setViewMode('collections');
      }}
      igSession={igSession}
      helperConnected={helperConnected}
      onOpenInstagramLogin={() => setShowIgLoginModal(true)}
      onOpenSyncHub={() => setShowSyncHub(true)}
    >
      <input
        ref={attachCoverInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={e => {
          const file = e.target.files?.[0];
          const postId = attachCoverPostIdRef.current;
          e.target.value = '';
          attachCoverPostIdRef.current = null;
          if (!file || !postId) return;
          void handleAttachManualMedia(postId, file).then(() => {
            pushToast({ message: 'Cover image attached', tone: 'success' });
          });
        }}
      />
      {helperSyncProgress?.active && (
        <div
          className="mb-3 rounded-[8px] px-3.5 py-2.5 border flex flex-wrap items-center justify-between gap-2.5"
          style={{
            backgroundColor: 'var(--ios-surface)',
            borderColor: 'var(--ios-separator)',
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {helperSyncProgress.currentThumbUrl ? (
              <img
                src={helperSyncProgress.currentThumbUrl}
                alt=""
                className="w-7 h-7 rounded-[6px] object-cover shrink-0 border"
                style={{ borderColor: 'var(--ios-separator)' }}
              />
            ) : helperSyncProgress.paused ? (
              <Pause className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-orange)' }} />
            ) : (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" style={{ color: 'var(--ios-blue)' }} />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold" style={{ color: 'var(--ios-label)' }}>
                <span className="truncate">
                  {helperSyncProgress.paused
                    ? helperSyncProgress.pauseReason === 'login_required'
                      ? 'Paused — sign in to Instagram in this browser'
                      : helperSyncProgress.pauseReason === 'checkpoint'
                      ? 'Paused — complete Instagram security check'
                      : helperSyncProgress.pauseReason === 'rate_limit'
                      ? 'Paused — waiting for Instagram cooldown'
                      : 'Auto-fetch paused'
                    : `Trying unavailable posts safely (${helperSyncProgress.completed}/${helperSyncProgress.total})`}
                  {helperSyncProgress.currentShortcode ? ` · ${helperSyncProgress.currentShortcode}` : ''}
                </span>
                <span className="tabular-nums shrink-0 font-normal" style={{ color: 'var(--ios-secondary-label)' }}>
                  {helperSyncProgress.captured} saved
                </span>
              </div>
              <div className="w-full h-1 rounded-full overflow-hidden mt-1.5" style={{ backgroundColor: 'var(--ios-fill)' }}>
                <div
                  className="h-full transition-all duration-300"
                  style={{
                    width: `${helperSyncProgress.total > 0 ? Math.min(100, Math.round((helperSyncProgress.completed / helperSyncProgress.total) * 100)) : 0}%`,
                    backgroundColor: helperSyncProgress.paused ? 'var(--ios-orange)' : 'var(--ios-blue)',
                  }}
                />
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={helperSyncProgress.paused ? handleResumeHelperSync : handlePauseHelperSync}
              className="ios-btn-secondary px-2.5 min-h-[30px] rounded-[8px] text-[11.5px] font-semibold inline-flex items-center gap-1"
            >
              {helperSyncProgress.paused ? <Play className="w-3 h-3 fill-current" /> : <Pause className="w-3 h-3 fill-current" />}
              <span>{helperSyncProgress.paused ? 'Resume' : 'Pause'}</span>
            </button>
            <button
              type="button"
              onClick={handleCancelHelperSync}
              className="ios-btn-secondary px-2.5 min-h-[30px] rounded-[8px] text-[11.5px] font-semibold inline-flex items-center gap-1"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop</span>
            </button>
          </div>
        </div>
      )}
      {!isDbReady ? (
        <div className="py-24 text-center text-sm" style={{ color: 'var(--ios-secondary-label)' }}>
          Opening your library…
        </div>
      ) : (
        <ViewTransition
          transitionKey={getViewTransitionMeta(viewMode).key}
          order={getViewTransitionMeta(viewMode).order}
        >
          {(viewMode === 'dashboard' || viewMode === 'offline') && (
            <DashboardView
              posts={posts}
              collections={collections}
              searchIndex={searchIndexRef.current}
              mediaSnapshot={mediaSnapshot}
              offlineOnlyMode={viewMode === 'offline'}
              onChangeScope={scope => {
                setSelectedCreatorFilter(null);
                setViewMode(scope === 'creators' ? 'creators' : scope === 'offline' ? 'offline' : 'dashboard');
              }}
              onToggleFavorite={handleToggleFavorite}
              onDelete={handleDeletePost}
              onUpdateCollections={handleUpdateCollections}
              onUpdatePost={updated => void handleUpdatePost(updated)}
              onSelectPost={post => focusPostOnMainScreen(post, true)}
              onSelectCreator={username => {
                setSelectedCreatorFilter(username);
                setViewMode('creators');
              }}
              onOpenCreatorView={() => {
                setSelectedCreatorFilter(null);
                setViewMode('creators');
              }}
              onRefreshPost={handleRefreshPost}
              onRecheckCachedMedia={handleRecheckCachedMedia}
              onBulkAddToCollection={(colId, postIds) => void handleAssignPostsToCollection(colId, postIds)}
              onBulkAddTags={(postIds, tags) => void handleBulkAddTags(postIds, tags)}
              onBulkFavorite={postIds => void handleBulkFavorite(postIds)}
              onBulkPin={postIds => void handleBulkPin(postIds)}
              onBulkExport={handleBulkExport}
              onBulkDelete={postIds => void handleBulkDeletePosts(postIds)}
              onOpenTagManager={() => setShowTagManager(true)}
              externalTag={externalTagFilter}
              onConsumeExternalTag={() => setExternalTagFilter(null)}
              defaultLayout={storageSettings.defaultLayout || 'feed'}
              focusPostId={focusPostId}
              onFocusPostConsumed={() => setFocusPostId(null)}
              onSaveSmartCollection={(name, rules) => void handleSaveSmartCollection(name, rules)}
              onOpenBulkImporter={() => setViewMode('import')}
              onOpenMediaQueue={() => setViewMode('media-queue')}
              onOpenReelsFeed={handleOpenReelsFeed}
              onQuickAddUrl={() => {
                setAddUrlTab('single');
                setShowAddUrlModal(true);
              }}
              gridColumnsDesktop={storageSettings.gridColumnsDesktop ?? 4}
              gridColumnsMobile={storageSettings.gridColumnsMobile ?? 3}
              gridStyle={storageSettings.gridStyle ?? 'square'}
              hoverVideoPreview={storageSettings.hoverVideoPreview ?? true}
              onUpdateSettings={patch => void handleUpdateSettings(patch)}
              onAttachCover={handleRequestAttachCover}
              onNotify={message => pushToast({ message, tone: 'success' })}
              inboxPreset={viewMode === 'dashboard' ? activeInboxPreset : undefined}
              unsortedCount={unsortedCount}
              onOpenTriage={() => setShowTriageStudio(true)}
            />
          )}

          {viewMode === 'creators' && (
            <CreatorsView
              posts={posts}
              collections={collections}
              selectedCreator={selectedCreatorFilter}
              onSelectCreator={setSelectedCreatorFilter}
              onOpenAllPosts={() => {
                setSelectedCreatorFilter(null);
                setViewMode('dashboard');
              }}
              onOpenOffline={() => {
                setSelectedCreatorFilter(null);
                setViewMode('offline');
              }}
              onToggleFavorite={handleToggleFavorite}
              onDelete={handleDeletePost}
              onUpdateCollections={handleUpdateCollections}
              onUpdatePost={updated => void handleUpdatePost(updated)}
              onSelectPost={post => focusPostOnMainScreen(post, false)}
              onRefreshPost={handleRefreshPost}
              onRecheckCachedMedia={handleRecheckCachedMedia}
              creatorProfiles={creatorProfiles}
              onUpdateCreatorProfile={(username, patch) => void handleUpdateCreatorProfile(username, patch)}
              onOpenReelsFeed={handleOpenReelsFeed}
            />
          )}

          {viewMode === 'collections' && (
            <CollectionsView
              collections={collections}
              posts={posts}
              onAddCollection={handleAddCollection}
              onAssignPostsToCollection={handleAssignPostsToCollection}
              onUpdateCollection={handleUpdateCollection}
              onReorderCollections={handleReorderCollections}
              onDeleteCollection={handleDeleteCollection}
              onMergeCollection={handleMergeCollection}
              onSplitReelsCollection={handleSplitReelsCollection}
              onConvertToSmartCollection={handleConvertToSmartCollection}
              onExportLookbook={handleExportLookbook}
              smartCollections={smartCollections}
              onSaveSmartCollection={handleSaveSmartCollection}
              onDeleteSmartCollection={id => void handleDeleteSmartCollection(id)}
              onOpenAutoRules={() => setShowAutoRules(true)}
              onToggleFavorite={handleToggleFavorite}
              onDeletePost={handleDeletePost}
              onUpdateCollections={handleUpdateCollections}
              onUpdatePost={updated => void handleUpdatePost(updated)}
              onSelectPost={post => focusPostOnMainScreen(post, false)}
              onSelectCreator={username => {
                setSelectedCreatorFilter(username);
                setViewMode('creators');
              }}
              onRefreshPost={handleRefreshPost}
              onRecheckCachedMedia={handleRecheckCachedMedia}
              initialActiveCollectionId={pendingCollectionId}
              onConsumeInitialCollectionId={() => setPendingCollectionId(null)}
              onOpenReelsFeed={handleOpenReelsFeed}
            />
          )}

          {viewMode === 'reels' && (
            <React.Suspense
              fallback={
                <div className="py-24 text-center text-sm" style={{ color: 'var(--ios-secondary-label)' }}>
                  Opening Reels player…
                </div>
              }
            >
              <ReelsFeedView
                posts={reelsPosts}
                collections={collections}
                settings={storageSettings}
                contextLabel={reelsContext?.label}
                onClearContext={() => setReelsContext(null)}
                onUpdateSettings={next => void handleUpdateSettings(next)}
                onUpdatePost={updated => void handleUpdatePost(updated)}
                onClose={() => switchView('dashboard')}
                onNotify={(message, tone) => pushToast({ message, tone: tone || 'default' })}
                helperConnected={helperConnected}
                onRequestHelperRecapture={handleRecapturePostWithHelper}
                onMarkReelUnplayable={(p, opts) => void handleMarkReelUnplayable(p, opts)}
              />
            </React.Suspense>
          )}

          {viewMode === 'insights' && (
            <React.Suspense
              fallback={
                <div className="py-24 text-center text-sm" style={{ color: 'var(--ios-secondary-label)' }}>
                  Loading insights…
                </div>
              }
            >
              <InsightsView
                posts={posts}
                collections={collections}
                settings={storageSettings}
                theme={theme}
                onSelectCreator={username => {
                  setSelectedCreatorFilter(username);
                  switchView('creators');
                }}
                onSelectCollection={collectionId => {
                  setPendingCollectionId(collectionId);
                  switchView('collections');
                }}
                onSelectTag={tag => {
                  setExternalTagFilter(tag);
                  switchView('dashboard');
                }}
                onOpenOffline={() => switchView('offline')}
                onOpenLibrary={() => switchView('dashboard')}
                onOpenStorage={() => switchView('storage')}
                onQuickAddUrl={() => {
                  setAddUrlTab('single');
                  setShowAddUrlModal(true);
                }}
                onOpenImport={() => switchView('import')}
                onSelectPost={post => {
                  focusPostOnMainScreen(post, true);
                  switchView('dashboard');
                }}
                onOpenAutoRules={() => setShowAutoRules(true)}
                onDrillDownLabel={label => {
                  switchView('dashboard');
                  pushToast({ message: `Showing library — activity period: ${label}` });
                }}
                onExportFeedback={msg => pushToast({ message: msg, tone: 'success' })}
              />
            </React.Suspense>
          )}

          {(viewMode === 'import' ||
            viewMode === 'history' ||
            viewMode === 'storage' ||
            viewMode === 'settings' ||
            viewMode === 'media-queue') && (
            <React.Suspense
              fallback={
                <div className="py-24 text-center text-sm" style={{ color: 'var(--ios-secondary-label)' }}>
                  Loading settings…
                </div>
              }
            >
              <StorageView
                settings={storageSettings}
                mediaSnapshot={mediaSnapshot}
                posts={posts}
                onAttachManualMedia={handleAttachManualMedia}
                onMarkDeleted={handleMarkPostDeleted}
                onDeletePosts={handleDeletePostsBulk}
                theme={theme}
                onChangeTheme={handleChangeTheme}
                onUpdateSettings={next => void handleUpdateSettings(next)}
                onCacheCleared={() => void reloadFromIndexedDb()}
                onDeleteAllData={async () => {
                  await saveSafetySnapshotNow('resetting library');
                  await mediaPipeline.cancelPending();
                  await localDb.deleteAllData();
                  await reloadFromIndexedDb();
                }}
                onExportBackup={() => setExportSheetFormat('json')}
                onExportFullBackupZip={scope => void runFullBackupZipExport(posts, 'full_backup', true, scope)}
                onCancelFullBackup={() => fullBackupAbortRef.current?.abort()}
                fullBackupProgress={fullBackupProgress}
                lastFullBackupMeta={lastFullBackupMeta}
                onFetchMissingMedia={() => mediaPipeline.queueMissingPostsForBackup(posts)}
                onCacheReelVideos={() => mediaPipeline.cacheAllReelVideos()}
                onExportCsv={() => setExportSheetFormat('csv')}
                onExportMarkdownZip={() => setExportSheetFormat('markdown-zip')}
                onExportHtmlGallery={() => setExportSheetFormat('html')}
                duplicateGroupCount={duplicateGroupCount}
                onMergeAllDuplicates={handleMergeAllDuplicates}
                onRunIntegrityCheck={handleRunIntegrityCheck}
                onSyncToFolder={handleSyncToLocalFolder}
                onExportDeltaSync={handleExportDeltaSync}
                onImportDeltaSync={handleImportDeltaSync}
                onPreviewBackupRestore={handlePreviewBackupRestore}
                onPreviewFullBackupZip={handlePreviewFullBackupZip}
                onRestoreBackup={handleRestoreBackup}
                onOpenDiffModal={(preview, sourceLabel) =>
                  setDiffPreview({ preview, sourceLabel })
                }
                onOpenAutoRules={() => setShowAutoRules(true)}
                autoRulesCount={autoRules.filter(r => r.enabled).length}
                safetySnapshotMeta={safetySnapshotMeta}
                onRestoreSafetySnapshot={handleRestoreSafetySnapshot}
                igConnected={Boolean(igSession?.connected && !igSession?.needsReconnect)}
                helperConnected={helperConnected}
                helperSyncActive={Boolean(helperSyncProgress?.active)}
                onStartHelperSync={handleStartHelperSync}
                onOpenInstagramLogin={() => setShowIgLoginModal(true)}
                instagramAccountNode={
                  <div className="space-y-4">
                    <BrowserHelperCard
                      connected={helperConnected}
                      helperVersion={helperVersion}
                      blockedPostCount={blockedPostsForHelper.length}
                      waitingForScraperCount={waitingForScraperCount}
                      flowSummary={fetchFlowSummary}
                      deletedPostCount={deletedPostsCount}
                      onRecheckDeleted={() => void handleRecheckDeletedPosts()}
                      pendingQueueCount={helperPendingQueueCount}
                      lastSkipped={helperLastSkipped}
                      diagnostics={helperDiagnostics}
                      syncProgress={helperSyncProgress}
                      autoFetchUnavailable={helperAutoFetch}
                      safetyRules={helperSafetyRules}
                      safetyStatus={helperSafetyStatus}
                      onUpdateSafetyRules={handleUpdateHelperSafetyRules}
                      onToggleAutoFetch={handleToggleHelperAutoFetch}
                      onPingHelper={handlePingHelper}
                      onStartSync={handleStartHelperSync}
                      onResumeSavedQueue={handleResumeSavedHelperQueue}
                      onRetrySkipped={handleRetryHelperSkipped}
                      onPauseSync={handlePauseHelperSync}
                      onResumeSync={handleResumeHelperSync}
                      onCancelSync={handleCancelHelperSync}
                      onOpenOptions={handleOpenHelperOptions}
                      onRunDiagnostics={handleRunHelperDiagnostics}
                      onImportPosts={handleImportHelperPosts}
                      onNotify={(message, tone) =>
                        pushToast({ message, tone: tone || 'default' })
                      }
                    />
                    <InstagramAccountCard
                      onSessionChange={setIgSession}
                      onImportItems={async (items: ImportedInstagramApiMediaItem[], defaultUsername: string) => {
                      const now = Date.now();
                      const existingByCanonical = new Map<string, Post>();
                      const existingByShortcode = new Map<string, Post>();
                      for (const p of posts) {
                        if (p.canonicalUrl) existingByCanonical.set(p.canonicalUrl, p);
                        if (p.shortcode) existingByShortcode.set(p.shortcode, p);
                      }

                      const toCreate: Post[] = [];
                      const toUpdate: Post[] = [];

                      for (const item of items) {
                        const canon = canonicalizeInstagramUrl(item.permalink);
                        if (!canon.canonicalUrl) continue;
                        const existing =
                          existingByCanonical.get(canon.canonicalUrl) ||
                          (canon.shortcode ? existingByShortcode.get(canon.shortcode) : undefined);

                        const refs: Post['mediaRefs'] = [];
                        if (item.mediaUrl && isSafeHttpUrl(item.mediaUrl)) {
                          refs.push({
                            url: item.mediaUrl,
                            type: item.mediaType === 'video' ? 'video' : 'image',
                          });
                        }
                        if (item.thumbnailUrl && isSafeHttpUrl(item.thumbnailUrl) && item.thumbnailUrl !== item.mediaUrl) {
                          refs.push({ url: item.thumbnailUrl, type: 'image' });
                        }

                        if (existing) {
                          const updated: Post = {
                            ...existing,
                            mediaType: item.mediaType,
                            isReel: existing.isReel || item.mediaType === 'video' || canon.isReel,
                            mediaUrl: item.mediaUrl || existing.mediaUrl,
                            thumbnailUrl: item.thumbnailUrl || existing.thumbnailUrl,
                            additionalSlides: item.slides || existing.additionalSlides,
                            caption: existing.caption || item.caption,
                            creatorUsername:
                              existing.creatorUsername === 'instagram_user' && item.username
                                ? item.username
                                : existing.creatorUsername,
                            mediaRefs: refs.length > 0 ? refs : existing.mediaRefs,
                            mediaStatus: refs.length > 0 ? 'pending' : existing.mediaStatus,
                          };
                          toUpdate.push(updated);
                        } else {
                          const id = `bm_${canon.shortcode || item.id || crypto.randomUUID().slice(0, 8)}`;
                          const tags = extractHashtags(item.caption);
                          const created: Post = {
                            id,
                            instagramPostId: canon.shortcode || item.id,
                            canonicalUrl: canon.canonicalUrl,
                            postUrl: item.permalink,
                            shortcode: canon.shortcode || '',
                            mediaType: item.mediaType,
                            isReel: item.mediaType === 'video' || canon.isReel,
                            creatorUsername: item.username || defaultUsername || 'instagram_user',
                            caption: item.caption,
                            tags,
                            collectionIds: [],
                            mediaRefs: refs,
                            thumbnailUrl: item.thumbnailUrl,
                            mediaUrl: item.mediaUrl,
                            additionalSlides: item.slides,
                            originalTimestamp: item.timestampMs,
                            createdAt: item.timestampMs || now,
                            importedAt: now,
                            lastAccessedAt: now,
                            bookmarkStatus: 'imported',
                            mediaStatus: refs.length > 0 ? 'pending' : 'not_available',
                          };
                          const ruled =
                            autoRules.length > 0 ? applyAutoRulesToPost(created, autoRules).updated : created;
                          toCreate.push(ruled);
                        }
                      }

                      if (toCreate.length > 0 || toUpdate.length > 0) {
                        const allChanged = [...toCreate, ...toUpdate];
                        let finalCreate = toCreate;
                        let finalUpdate = toUpdate;
                        if (storageSettingsRef.current.autoOrganizeByTags !== false) {
                          const orgRes = organizePostsByTags(allChanged, collectionsRef.current, {
                            rules: autoRulesRef.current,
                            createMissingFolders: true,
                            minPostsForNewFolder: 2,
                            cleanImportedTag: true,
                          });
                          if (orgRes.createdCollections.length > 0) {
                            await persistAutoCreatedCollections(orgRes.createdCollections);
                          }
                          finalCreate = orgRes.updatedPosts.slice(0, toCreate.length);
                          finalUpdate = orgRes.updatedPosts.slice(toCreate.length);
                        }
                        const finalAll = [...finalCreate, ...finalUpdate];
                        await localDb.bulkPutBookmarks(finalAll);
                        const updatedMap = new Map(finalUpdate.map(p => [p.id, p]));
                        setPosts(prev => {
                          const merged = updatedMap.size > 0 ? prev.map(p => updatedMap.get(p.id) || p) : prev;
                          return finalCreate.length > 0 ? [...finalCreate, ...merged] : merged;
                        });
                        for (const p of finalAll) {
                          if (p.mediaType === 'video' && p.mediaUrl) {
                            mediaPipeline.cacheVideoNow(p);
                          } else {
                            mediaPipeline.enqueuePost(p, 1, true);
                          }
                        }
                      }

                      return { added: toCreate.length, updated: toUpdate.length };
                    }}
                    onRetryRestrictedPosts={async () => {
                      const ageCount = await mediaPipeline.retryByReason('age_restricted');
                      const loginCount = await mediaPipeline.retryByReason('private_or_login');
                      return ageCount + loginCount;
                    }}
                    onNotify={(message, tone) =>
                      pushToast({ message, tone: tone || 'default' })
                    }
                  />
                  </div>
                }
                driveSyncNode={
                  <GoogleDriveSyncCard
                    posts={posts}
                    collections={collections}
                    smartCollections={smartCollections}
                    creatorProfiles={creatorProfiles}
                    autoRules={autoRules}
                    settings={storageSettings}
                    onUpdateSettings={next => void handleUpdateSettings(next)}
                    onPreviewRestore={handlePreviewBackupRestore}
                    onOpenDiffModal={(preview, sourceLabel) =>
                      setDiffPreview({ preview, sourceLabel })
                    }
                    onNotify={(message, tone) =>
                      pushToast({ message, tone: tone || 'default' })
                    }
                  />
                }
                importViewNode={
                  <React.Suspense
                    fallback={
                      <div className="py-12 text-center text-sm" style={{ color: 'var(--ios-secondary-label)' }}>
                        Loading importer…
                      </div>
                    }
                  >
                    <ImportView
                      importProgress={importProgress}
                      mediaSnapshot={mediaSnapshot}
                      incompleteCheckpoints={incompleteCheckpoints}
                      historyEntries={importHistory}
                      onRefreshHistory={() => void refreshHistoryAndCheckpoints()}
                      onImportCompleted={({ posts: newPosts, updatedPosts, collections: newCols, jobs }) => {
                        if (newCols.length > 0) {
                          setCollections(prev => {
                            const ids = new Set(prev.map(c => c.id));
                            return [...prev, ...newCols.filter(c => !ids.has(c.id))];
                          });
                        }
                        if (newPosts.length > 0 || (updatedPosts && updatedPosts.length > 0)) {
                          const rulesNow = autoRulesRef.current;
                          const ruledNewBase =
                            rulesNow.length > 0
                              ? newPosts.map(p => applyAutoRulesToPost(p, rulesNow).updated)
                              : newPosts;
                          let ruledNew = ruledNewBase;
                          let finalUpdated = updatedPosts || [];
                          if (storageSettingsRef.current.autoOrganizeByTags !== false) {
                            const mergedColsBase = newCols.length > 0
                              ? [
                                  ...collectionsRef.current,
                                  ...newCols.filter(c => !collectionsRef.current.some(e => e.id === c.id)),
                                ]
                              : collectionsRef.current;
                            const orgRes = organizePostsByTags(
                              [...ruledNewBase, ...finalUpdated],
                              mergedColsBase,
                              {
                                rules: rulesNow,
                                createMissingFolders: true,
                                minPostsForNewFolder: 2,
                                cleanImportedTag: true,
                              }
                            );
                            if (orgRes.createdCollections.length > 0) {
                              void persistAutoCreatedCollections(orgRes.createdCollections);
                            }
                            ruledNew = orgRes.updatedPosts.slice(0, ruledNewBase.length);
                            finalUpdated = orgRes.updatedPosts.slice(ruledNewBase.length);
                          }
                          const updatedMap = new Map(finalUpdated.map(p => [p.id, p]));
                          setPosts(prev => {
                            const mergedPrev = updatedMap.size > 0
                              ? prev.map(p => updatedMap.get(p.id) || p)
                              : prev;
                            return ruledNew.length > 0 ? [...ruledNew, ...mergedPrev] : mergedPrev;
                          });
                          const toPersist = [...ruledNew, ...finalUpdated];
                          if (toPersist.length > 0 && (rulesNow.length > 0 || storageSettingsRef.current.autoOrganizeByTags !== false)) {
                            void localDb.bulkPutBookmarks(toPersist);
                          }
                        }
                        if (jobs.length > 0) {
                          void mediaPipeline.enqueueJobs(jobs);
                        }
                      }}
                      onAddSingleOrBatchUrls={urls => void handleAddUrls(urls)}
                      onCheckpointChanged={() => void refreshHistoryAndCheckpoints()}
                      onNavigateToLibrary={() => setViewMode('dashboard')}
                      onNavigateToMediaQueue={() => setViewMode('media-queue')}
                    />
                  </React.Suspense>
                }
                initialTab={
                  viewMode === 'import' || viewMode === 'history'
                    ? 'import'
                    : viewMode === 'media-queue'
                    ? 'downloads'
                    : viewMode === 'storage'
                    ? 'storage'
                    : 'general'
                }
              />
            </React.Suspense>
          )}
        </ViewTransition>
      )}

      {/* Global Add URL iOS Sheet Modal */}
      {showAddUrlModal && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4 bg-black/50 backdrop-blur-sm animate-backdrop-in"
          onClick={resetAddUrlModal}
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-post-dialog-title"
          data-testid="save-post-dialog"
        >
          <div
            className="w-full max-w-md rounded-t-[20px] sm:rounded-[16px] p-5 sm:p-6 pb-[calc(24px+env(safe-area-inset-bottom,0px))] space-y-5 max-h-[90dvh] overflow-y-auto animate-sheet-in"
            style={{
              backgroundColor: 'var(--ios-surface)',
              border: '1px solid var(--ios-separator)',
              boxShadow: 'var(--ios-shadow-sheet)',
            }}
            onClick={e => e.stopPropagation()}
          >
            <div className="sm:hidden flex justify-center -mt-2 pb-1">
              <div className="w-9 h-1 rounded-full" style={{ backgroundColor: 'var(--ios-separator-strong)' }} />
            </div>

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={resetAddUrlModal}
                className="text-sm font-medium min-h-[40px] px-1 flex items-center"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                Cancel
              </button>
              <h2
                id="save-post-dialog-title"
                className="ios-display text-[15px] font-bold"
                style={{ color: 'var(--ios-label)' }}
              >
                Save Post
              </h2>
              <span className="w-12" />
            </div>

            <div className="ios-segmented grid grid-cols-2 gap-0.5 text-xs">
              <button
                type="button"
                onClick={() => setAddUrlTab('single')}
                className={`min-h-[36px] py-1.5 rounded-[7px] font-semibold flex items-center justify-center gap-1.5 transition-all ${
                  addUrlTab === 'single' ? 'ios-segmented-item-active' : ''
                }`}
                style={{ color: addUrlTab === 'single' ? 'var(--ios-label)' : 'var(--ios-secondary-label)' }}
              >
                <LinkIcon className="w-3.5 h-3.5" />
                <span>Single URL</span>
              </button>
              <button
                type="button"
                onClick={() => setAddUrlTab('batch')}
                className={`min-h-[36px] py-1.5 rounded-[7px] font-semibold flex items-center justify-center gap-1.5 transition-all ${
                  addUrlTab === 'batch' ? 'ios-segmented-item-active' : ''
                }`}
                style={{ color: addUrlTab === 'batch' ? 'var(--ios-label)' : 'var(--ios-secondary-label)' }}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Batch URLs</span>
              </button>
            </div>

            <form onSubmit={e => void handleSubmitQuickAdd(e)} className="space-y-4">
              <div className="space-y-2.5">
                {addUrlTab === 'single' ? (
                  <>
                    <label className="block text-xs font-medium" style={{ color: 'var(--ios-secondary-label)' }}>
                      Instagram post or Reel URL
                    </label>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <input
                        type="url"
                        required
                        autoFocus
                        value={singleUrlInput}
                        onChange={e => {
                          setSingleUrlInput(e.target.value);
                          setPreviewData(null);
                          setPreviewError(null);
                        }}
                        placeholder="https://www.instagram.com/p/..."
                        className="ios-input flex-1 min-w-0 rounded-[10px] px-3.5 py-2.5 min-h-[42px] text-sm focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void handlePreviewSingleUrl()}
                        disabled={previewLoading || !singleUrlInput.trim()}
                        className="ios-btn-secondary px-4 py-2.5 min-h-[42px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${previewLoading ? 'animate-spin' : ''}`} />
                        <span>{previewLoading ? 'Fetching' : 'Preview'}</span>
                      </button>
                    </div>

                    {previewError && (
                      <div
                        role="alert"
                        className="rounded-[10px] p-3 text-xs flex flex-col gap-2"
                        style={{
                          backgroundColor: 'var(--ios-orange-tint)',
                          color: 'var(--ios-orange)',
                        }}
                      >
                        <div className="flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span className="flex-1">{previewError}</span>
                        </div>
                        {/age-restricted|login|private|session|checkpoint|sign in|restricted/i.test(previewError) && (
                          <button
                            type="button"
                            onClick={() => setShowIgLoginModal(true)}
                            className="ios-btn-primary self-start px-3 min-h-[34px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5"
                          >
                            <Instagram className="w-3.5 h-3.5" />
                            <span>{helperConnected ? 'Sync with Browser Helper' : 'Unlock with Browser Helper'}</span>
                          </button>
                        )}
                      </div>
                    )}

                    {previewData && (
                      <div
                        className="rounded-[12px] p-3 flex items-start gap-3 border"
                        style={{
                          backgroundColor: 'var(--ios-fill-secondary)',
                          borderColor: 'var(--ios-separator)',
                        }}
                      >
                        {(previewData.thumbnailUrl || previewData.mediaUrl) && (
                          <img
                            src={`/api/proxy-image?url=${encodeURIComponent(
                              previewData.thumbnailUrl || previewData.mediaUrl || ''
                            )}`}
                            alt="Instagram preview"
                            className="w-16 h-16 rounded-[8px] object-cover shrink-0 bg-black/10"
                          />
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--ios-label)' }}>
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ios-green)' }} />
                            <span className="truncate">
                              @{previewData.authorName || 'instagram_user'}
                            </span>
                            <span className="text-[11px] font-normal shrink-0" style={{ color: 'var(--ios-tertiary-label)' }}>
                              · {previewData.mediaType}
                              {previewData.slides && previewData.slides.length > 1 ? ` (${previewData.slides.length})` : ''}
                            </span>
                          </div>
                          <p className="text-xs line-clamp-2 leading-snug" style={{ color: 'var(--ios-secondary-label)' }}>
                            {previewData.caption || 'Ready to save & cache offline.'}
                          </p>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <label className="block text-xs font-medium" style={{ color: 'var(--ios-secondary-label)' }}>
                      One Instagram URL per line
                    </label>
                    <textarea
                      required
                      rows={5}
                      autoFocus
                      value={batchUrlsInput}
                      onChange={e => setBatchUrlsInput(e.target.value)}
                      placeholder={'https://www.instagram.com/p/SHORTCODE/\nhttps://www.instagram.com/reel/SHORTCODE/'}
                      className="ios-input w-full rounded-[10px] px-3.5 py-2.5 text-xs font-mono focus:outline-none resize-none"
                    />
                  </>
                )}
              </div>

              <button
                type="submit"
                className="ios-btn-primary w-full min-h-[44px] py-2.5 rounded-[10px] text-sm font-semibold flex items-center justify-center gap-1.5"
              >
                <Bookmark className="w-4 h-4" />
                <span>{previewData ? 'Save Post' : 'Save to Library'}</span>
              </button>
            </form>
          </div>
        </div>
      )}

      <SyncHubDrawer
        open={showSyncHub}
        onClose={() => setShowSyncHub(false)}
        isOnline={typeof navigator !== 'undefined' ? navigator.onLine : true}
        helperConnected={helperConnected}
        helperVersion={helperVersion}
        blockedPostCount={blockedPostsForHelper.length}
        igSession={igSession}
        activeQueueCount={mediaSnapshot.pending + mediaSnapshot.downloading}
        downloadProgressPct={downloadProgressPct}
        downloadPaused={mediaSnapshot.isPaused}
        downloadEtaLabel={downloadEtaLabel}
        downloadSpeedLabel={downloadSpeedLabel}
        onToggleDownloadPause={handleToggleDownloadPause}
        onStartHelperSync={handleStartHelperSync}
        onOpenInstagramLogin={() => setShowIgLoginModal(true)}
        onSelectView={switchView}
        onQuickAddUrl={() => {
          setAddUrlTab('single');
          setShowAddUrlModal(true);
        }}
        onExportBackup={() => setExportSheetFormat('json')}
        storageSettings={storageSettings}
        cachedMediaBytes={cachedMediaBytesTotal}
        onUpdateSettings={patch => void handleUpdateSettings(patch)}
        totalBookmarks={posts.length}
        offlineReadyCount={offlineReadyCount}
      />

      <TriageStudioModal
        open={showTriageStudio}
        posts={posts}
        collections={collections}
        onClose={() => setShowTriageStudio(false)}
        onAssignCollection={(postId, colId) => void handleAssignPostsToCollection(colId, [postId])}
        onToggleFavorite={handleToggleFavorite}
        onDeletePost={id => void handleDeletePost(id)}
      />

      <CommandPaletteModal
        open={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        collections={collections}
        authors={searchIndexRef.current.getStats().authors}
        tags={searchIndexRef.current.getStats().tags}
        recentPosts={recentPostIds
          .map(id => postsByIdMap.get(id))
          .filter((p): p is Post => Boolean(p))
          .map(p => ({
            id: p.id,
            label: (p.caption || '').trim().slice(0, 48) || `Post by @${p.creatorUsername || 'instagram'}`,
            hint: p.creatorUsername ? `@${p.creatorUsername}` : undefined,
          }))}
        onSelectRecentPost={id => {
          const found = postsByIdMap.get(id);
          if (found) {
            switchView('dashboard');
            focusPostOnMainScreen(found);
          }
        }}
        theme={theme}
        onSelectView={switchView}
        onSelectCollection={colId => {
          setPendingCollectionId(colId);
          switchView('collections');
        }}
        onSelectCreator={username => {
          setSelectedCreatorFilter(username);
          switchView('creators');
        }}
        onSelectTag={tag => {
          setExternalTagFilter(tag);
          switchView('dashboard');
        }}
        onQuickAddUrl={() => setShowAddUrlModal(true)}
        onToggleTheme={() => handleChangeTheme(t => (t === 'light' ? 'dark' : 'light'))}
        onOpenShortcuts={() => setShowShortcuts(true)}
      />

      <ShortcutsModal open={showShortcuts} onClose={() => setShowShortcuts(false)} />

      <TagManagerSheet
        open={showTagManager}
        onClose={() => setShowTagManager(false)}
        tags={searchIndexRef.current.getStats().tags}
        onRenameTag={(oldTag, newTag) => void handleRenameTag(oldTag, newTag)}
        onDeleteTag={tag => void handleDeleteTag(tag)}
        onSelectTag={tag => {
          setExternalTagFilter(tag);
          switchView('dashboard');
        }}
      />

      <ExportLibrarySheet
        open={exportSheetFormat !== null}
        initialFormat={exportSheetFormat || 'json'}
        posts={posts}
        collections={collections}
        onClose={() => setExportSheetFormat(null)}
        onConfirmExport={handleConfirmFilteredExport}
      />

      <AutoRulesSheet
        open={showAutoRules}
        rules={autoRules}
        collections={collections}
        posts={posts}
        autoOrganizeByTags={storageSettings.autoOrganizeByTags !== false}
        onToggleAutoOrganizeByTags={enabled =>
          void handleUpdateSettings({ autoOrganizeByTags: enabled })
        }
        onClose={() => setShowAutoRules(false)}
        onSaveRules={handleSaveAutoRules}
        onRunRulesNow={handleRunAutoRulesNow}
        onExtractHashtags={handleExtractHashtags}
        onOrganizeByTags={handleOrganizeByTags}
        onConsolidateFolders={handleConsolidateFolders}
        onAutoTagAndOrganizeAll={handleAutoTagAndOrganizeAll}
      />

      <BackupDiffModal
        preview={diffPreview?.preview || null}
        sourceLabel={diffPreview?.sourceLabel}
        onClose={() => setDiffPreview(null)}
        onApply={handleRestoreBackup}
      />

      {viewMode !== 'dashboard' && viewMode !== 'offline' && viewMode !== 'reels' && (
        <ScrollToTopButton />
      )}

      <ToastHost toasts={toasts} onDismiss={dismissToast} />

      <IosSheet
        open={showIgLoginModal}
        onClose={() => setShowIgLoginModal(false)}
        title="Connect Instagram"
      >
        <div className="space-y-3">
          <BrowserHelperCard
            compact
            connected={helperConnected}
            helperVersion={helperVersion}
            blockedPostCount={blockedPostsForHelper.length}
            waitingForScraperCount={waitingForScraperCount}
            flowSummary={fetchFlowSummary}
            deletedPostCount={deletedPostsCount}
            onRecheckDeleted={() => void handleRecheckDeletedPosts()}
            pendingQueueCount={helperPendingQueueCount}
            lastSkipped={helperLastSkipped}
            diagnostics={helperDiagnostics}
            syncProgress={helperSyncProgress}
            autoFetchUnavailable={helperAutoFetch}
            safetyRules={helperSafetyRules}
            safetyStatus={helperSafetyStatus}
            onUpdateSafetyRules={handleUpdateHelperSafetyRules}
            onToggleAutoFetch={handleToggleHelperAutoFetch}
            onPingHelper={handlePingHelper}
            onStartSync={handleStartHelperSync}
            onResumeSavedQueue={handleResumeSavedHelperQueue}
            onRetrySkipped={handleRetryHelperSkipped}
            onPauseSync={handlePauseHelperSync}
            onResumeSync={handleResumeHelperSync}
            onCancelSync={handleCancelHelperSync}
            onOpenOptions={handleOpenHelperOptions}
            onRunDiagnostics={handleRunHelperDiagnostics}
            onImportPosts={handleImportHelperPosts}
            onNotify={(message, tone) =>
              pushToast({ message, tone: tone || 'default' })
            }
          />

          <div
            className="rounded-[12px] border overflow-hidden"
            style={{
              backgroundColor: 'var(--ios-surface)',
              borderColor: 'var(--ios-separator)',
            }}
          >
            <button
              type="button"
              onClick={() => setShowLegacyWebLogin(prev => !prev)}
              className="w-full px-4 py-3 flex items-center justify-between gap-2 text-xs font-semibold"
              style={{ color: 'var(--ios-secondary-label)' }}
            >
              <span>Alternative: Password / cookie sign-in</span>
              {showLegacyWebLogin ? (
                <ChevronUp className="w-4 h-4 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 shrink-0" />
              )}
            </button>
            {showLegacyWebLogin && (
              <div className="border-t" style={{ borderColor: 'var(--ios-separator)' }}>
                <InstagramAccountCard
                  compact
                  onSessionChange={setIgSession}
                  onConnected={() => {
                    setShowIgLoginModal(false);
                    if (showAddUrlModal && singleUrlInput.trim()) {
                      setPreviewError(null);
                      void handlePreviewSingleUrl();
                    }
                  }}
                  onRetryRestrictedPosts={async () => {
                    const ageCount = await mediaPipeline.retryByReason('age_restricted');
                    const loginCount = await mediaPipeline.retryByReason('private_or_login');
                    return ageCount + loginCount;
                  }}
                  onNotify={(message, tone) =>
                    pushToast({ message, tone: tone || 'default' })
                  }
                />
              </div>
            )}
          </div>
        </div>
      </IosSheet>
    </WorkspaceShell>
    </ErrorBoundary>
    </MotionConfig>
  );
}

export default App;
