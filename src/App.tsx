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
import { WorkspaceShell, IosTheme } from './components/layout/WorkspaceShell';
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
import { PostViewerModal } from './components/ui/PostViewerModal';
import { PostInspectorDrawer } from './components/ui/PostInspectorDrawer';
import { TriageDeckModal, DeckMode } from './components/ui/TriageDeckModal';
import { DEFAULT_STORAGE_SETTINGS, localDb } from './storage/indexedDbStore';
import { bulkImporter, ImportProgressSnapshot } from './import/bulkImporter';
import { mediaPipeline, MediaQueueSnapshot, MediaCompletionEvent } from './media/mediaPipeline';
import { BookmarkSearchIndex } from './search/searchIndex';
import { canonicalizeInstagramUrl, extractHashtags, extractInstagramUrlsFromText, extractShortcode, isSafeHttpUrl } from './utils/instagram';
import { fetchWithTimeout } from './utils/mediaStatus';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastHost, ToastMessage } from './components/ui/ToastHost';
import { CommandPaletteModal } from './components/ui/CommandPaletteModal';
import { ShortcutsModal } from './components/ui/ShortcutsModal';
import { TagManagerSheet } from './components/ui/TagManagerSheet';
import { ExportLibrarySheet } from './components/ui/ExportLibrarySheet';
import { AutoRulesSheet } from './components/ui/AutoRulesSheet';
import { GoogleDriveSyncCard } from './components/ui/GoogleDriveSyncCard';
import {
  InstagramAccountCard,
  ImportedInstagramApiMediaItem,
} from './components/ui/InstagramAccountCard';
import { BackupDiffModal, ConflictResolution } from './components/ui/BackupDiffModal';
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
import { applyAutoRulesToLibrary, applyAutoRulesToPost } from './utils/autoRules';
import { runWorkerDuplicateScan } from './search/workerClient';
import { isPostVideo } from './utils/instagram';
import { getUnsortedPosts, getWeeklyResurfacePosts } from './utils/smartCollections';
import { findDuplicatePosts, mergeDuplicateGroup } from './utils/libraryTools';
import { Link as LinkIcon, Layers, RefreshCw, AlertCircle, CheckCircle2, Bookmark } from 'lucide-react';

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
  if (typeof window === 'undefined') return 'dashboard';
  const raw = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
  const entry = (Object.entries(VIEW_TO_HASH) as [ViewMode, string][]).find(
    ([, hash]) => hash === raw
  );
  return entry ? entry[0] : 'dashboard';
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

  const [viewMode, setViewMode] = useState<ViewMode>(() => getInitialViewFromHash());
  const [selectedCreatorFilter, setSelectedCreatorFilter] = useState<string | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [smartCollections, setSmartCollections] = useState<SmartCollection[]>([]);
  const [creatorProfiles, setCreatorProfiles] = useState<Record<string, CreatorMeta>>({});
  const [deckMode, setDeckMode] = useState<DeckMode | null>(null);
  const [exportSheetFormat, setExportSheetFormat] = useState<ExportFormat | null>(null);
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
  const [selectedPost, setSelectedPost] = useState<Post | null>(null);
  const [inspectedPost, setInspectedPost] = useState<Post | null>(null);
  const [viewerPostIds, setViewerPostIds] = useState<string[]>([]);
  const [viewerHighlightQuery, setViewerHighlightQuery] = useState('');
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
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showTagManager, setShowTagManager] = useState(false);
  const [externalTagFilter, setExternalTagFilter] = useState<string | null>(null);
  const [autoRules, setAutoRules] = useState<AutoTagRule[]>([]);
  const [showAutoRules, setShowAutoRules] = useState(false);
  const [diffPreview, setDiffPreview] = useState<{
    preview: BackupRestorePreview;
    sourceLabel: string;
  } | null>(null);
  const [duplicateGroupCount, setDuplicateGroupCount] = useState(0);

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts(prev => [...prev.slice(-2), { ...toast, id }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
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
        selectedPost ||
        inspectedPost ||
        showAddUrlModal ||
        showCommandPalette ||
        showShortcuts ||
        showTagManager ||
        deckMode !== null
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
  }, [selectedPost, inspectedPost, showAddUrlModal, showCommandPalette, showShortcuts, showTagManager, deckMode]);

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

      setPosts(prev => {
        let changed = false;
        const next = prev.map(p => {
          const ev = batch.get(p.id);
          if (!ev) return p;
          changed = true;
          return applyMediaCompletionToPost(p, ev);
        });
        return changed ? next : prev;
      });
      setSelectedPost(curr => {
        if (!curr) return curr;
        const ev = batch.get(curr.id);
        return ev ? applyMediaCompletionToPost(curr, ev) : curr;
      });
      setInspectedPost(curr => {
        if (!curr) return curr;
        const ev = batch.get(curr.id);
        return ev ? applyMediaCompletionToPost(curr, ev) : curr;
      });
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

    return () => {
      unsubImport();
      unsubMediaSnap();
      unsubMediaComplete();
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };
  }, []);

  const indexStats = searchIndexRef.current.getStats();
  const offlineReadyCount = indexStats.offlineReady;

  const handleToggleFavorite = useCallback(
    async (id: string) => {
      const snapshot = postsRef.current.find(p => p.id === id);
      if (!snapshot) return;
      const nextFav = !snapshot.isFavorite;
      const updated = { ...snapshot, isFavorite: nextFav };
      setPosts(prev => prev.map(p => (p.id === id ? updated : p)));
      await localDb.putBookmark(updated);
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
      setSelectedPost(curr => (curr?.id === id ? null : curr));
      setInspectedPost(curr => (curr?.id === id ? null : curr));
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
      setSelectedPost(curr => (curr?.id === postId ? target : curr));
      setInspectedPost(curr => (curr?.id === postId ? target : curr));
      await localDb.putBookmark(target);
      if (removedFromCollection) {
        pushToast({
          message: 'Removed from collection',
          onUndo: () => {
            void localDb.putBookmark(snapshot);
            setPosts(prev => prev.map(p => (p.id === postId ? snapshot : p)));
            setSelectedPost(curr => (curr?.id === postId ? snapshot : curr));
            setInspectedPost(curr => (curr?.id === postId ? snapshot : curr));
          },
        });
      }
    },
    [pushToast]
  );

  const handleUpdatePost = useCallback(async (updated: Post) => {
    setPosts(prev => prev.map(p => (p.id === updated.id ? updated : p)));
    setSelectedPost(curr => (curr?.id === updated.id ? updated : curr));
    setInspectedPost(curr => (curr?.id === updated.id ? updated : curr));
    await localDb.putBookmark(updated);
  }, []);

  const handleRefreshPost = useCallback((post: Post) => {
    setPosts(prev =>
      prev.map(p =>
        p.id === post.id
          ? { ...p, mediaStatus: 'pending', thumbnailStatus: 'queued', mediaError: undefined }
          : p
      )
    );
    setSelectedPost(curr =>
      curr && curr.id === post.id
        ? { ...curr, mediaStatus: 'pending', thumbnailStatus: 'queued', mediaError: undefined }
        : curr
    );
    setInspectedPost(curr =>
      curr && curr.id === post.id
        ? { ...curr, mediaStatus: 'pending', thumbnailStatus: 'queued', mediaError: undefined }
        : curr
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
        setSelectedPost(curr => (curr?.id === postId ? updated : curr));
        setInspectedPost(curr => (curr?.id === postId ? updated : curr));
      }

      mediaPipeline.notifyCustomCoverSaved(postId, file.size, mimeType);
      pushToast({
        message: isVideo ? 'Video attached to post' : 'Cover image attached to post',
        tone: 'success',
      });
    },
    [pushToast, storageSettings.maxCacheBytes, storageSettings.preferredMediaBackend]
  );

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
          body: JSON.stringify({ url: canonicalUrl, forceRefresh: true }),
        },
        10000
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
    await localDb.bulkPutBookmarks(created);
    setPosts(prev => [...created, ...prev]);

    // Fast path for multi-URL adds: stream batch metadata from /api/fetch-posts-batch first,
    // then hand enriched bookmarks directly into mediaPipeline for binary caching.
    if (created.length > 1 && !prefetched && typeof navigator !== 'undefined' && navigator.onLine !== false) {
      const byCanonical = new Map(created.map(p => [p.canonicalUrl, p]));
      const urlsToResolve = created.map(p => p.postUrl);
      void mediaPipeline
        .fetchBatchStreaming(urlsToResolve, ({ result }) => {
          if (!result) return;
          const post = byCanonical.get(result.canonicalUrl) || created.find(p => result.shortcode && p.shortcode === result.shortcode);
          if (!post) return;
          if (result.success) {
            const slides = Array.isArray(result.slides) && result.slides.length > 0 ? result.slides : undefined;
            const enriched: Post = {
              ...post,
              mediaType: slides && slides.length > 1 ? 'carousel' : result.mediaType || post.mediaType,
              thumbnailUrl: result.thumbnailUrl || post.thumbnailUrl,
              mediaUrl: result.mediaUrl || post.mediaUrl,
              caption: result.caption || result.title || post.caption,
              creatorUsername: result.authorName || post.creatorUsername,
              creatorFullName: result.authorFullName || post.creatorFullName,
              originalTimestamp: result.takenAt || post.originalTimestamp,
              videoDurationSec: result.videoDurationSec || post.videoDurationSec,
              additionalSlides: slides,
              mediaRefs: slides
                ? slides.map((s: any) => ({ url: s.url, type: s.type, width: s.width, height: s.height }))
                : result.thumbnailUrl || result.mediaUrl
                ? [
                    {
                      url: result.thumbnailUrl || result.mediaUrl,
                      type: result.mediaType === 'video' ? 'video' : 'image',
                      width: result.width,
                      height: result.height,
                    },
                  ]
                : post.mediaRefs,
              tags: result.caption ? Array.from(new Set([...extractHashtags(result.caption)])) : post.tags,
              fetchDiagnostic: result.diagnostic,
            };
            void localDb.putBookmark(enriched);
            setPosts(prev => prev.map(p => (p.id === enriched.id ? enriched : p)));
            mediaPipeline.enqueuePost(enriched, 1);
          } else {
            mediaPipeline.enqueuePost(post, 1);
          }
        })
        .catch(() => {
          created.forEach(p => mediaPipeline.enqueuePost(p, 1));
        });
    } else {
      created.forEach(p => mediaPipeline.enqueuePost(p, 1));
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
        if (selectedPost) {
          const updatedSelected = updatedPosts.find(p => p.id === selectedPost.id);
          if (updatedSelected) setSelectedPost(updatedSelected);
        }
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
      if (selectedPost) {
        const updatedSelected = updatedPosts.find(p => p.id === selectedPost.id);
        if (updatedSelected) setSelectedPost(updatedSelected);
      }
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
    const idSet = new Set(postIds);
    const updatedPosts: Post[] = [];
    setPosts(prev =>
      prev.map(p => {
        if (!idSet.has(p.id)) return p;
        const merged = Array.from(new Set([...(p.tags || []), ...tags]));
        if (merged.length === (p.tags || []).length) return p;
        const next = { ...p, tags: merged };
        updatedPosts.push(next);
        return next;
      })
    );
    if (updatedPosts.length > 0) {
      await localDb.bulkPutBookmarks(updatedPosts);
    }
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
    if (selectedPost && idSet.has(selectedPost.id)) {
      setSelectedPost(null);
    }
    if (inspectedPost && idSet.has(inspectedPost.id)) {
      setInspectedPost(null);
    }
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

  const openPostViewer = useCallback((post: Post, contextPosts?: Post[], highlightQuery = '') => {
    mediaPipeline.prioritizeVisiblePosts([post.id]);
    if (post.isPartialMetadata) {
      mediaPipeline.requestMetadataUpgrade(post.id);
    }
    const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 1024;
    if (isDesktop) {
      setInspectedPost(post);
      setSelectedPost(null);
    } else {
      setSelectedPost(post);
      setInspectedPost(null);
    }
    setViewerPostIds(contextPosts ? contextPosts.map(p => p.id) : [post.id]);
    setViewerHighlightQuery(highlightQuery);
  }, []);

  const activeFocusPost = selectedPost || inspectedPost;
  const viewerIndex = activeFocusPost ? viewerPostIds.indexOf(activeFocusPost.id) : -1;
  const handlePrevViewerPost =
    viewerIndex > 0
      ? () => {
          const prevId = viewerPostIds[viewerIndex - 1];
          const found = postsByIdMap.get(prevId);
          if (!found) return;
          if (selectedPost) setSelectedPost(found);
          else setInspectedPost(found);
        }
      : undefined;
  const handleNextViewerPost =
    viewerIndex >= 0 && viewerIndex < viewerPostIds.length - 1
      ? () => {
          const nextId = viewerPostIds[viewerIndex + 1];
          const found = postsByIdMap.get(nextId);
          if (!found) return;
          if (selectedPost) setSelectedPost(found);
          else setInspectedPost(found);
        }
      : undefined;
  const prevPostPreview =
    viewerIndex > 0 ? postsByIdMap.get(viewerPostIds[viewerIndex - 1]) || null : null;
  const nextPostPreview =
    viewerIndex >= 0 && viewerIndex < viewerPostIds.length - 1
      ? postsByIdMap.get(viewerPostIds[viewerIndex + 1]) || null
      : null;

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const p of posts) {
      if (p.tags) {
        for (const t of p.tags) {
          const clean = t.trim();
          if (clean) set.add(clean);
        }
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [posts]);

  const allCreators = useMemo(() => {
    const set = new Set<string>();
    for (const p of posts) {
      const name = p.creatorUsername?.trim();
      if (name) set.add(name);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [posts]);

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
    setStorageSettings(saved);
    mediaPipeline.updateSettings(saved);
  };

  const handleConfirmFilteredExport = (
    format: ExportFormat,
    options: ExportFilterOptions,
    matchedPosts: Post[]
  ) => {
    const unfiltered = isUnfilteredExport(options);
    const label = buildExportLabel(options, format === 'json' ? 'backup' : format === 'markdown-zip' ? 'obsidian_vault' : format === 'html' ? 'gallery' : 'library');
    if (format === 'json') {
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
      exportPostsAsMarkdownZip(matchedPosts, collections, label);
      pushToast({
        message: `Exported ${matchedPosts.length.toLocaleString()} ${matchedPosts.length === 1 ? 'post' : 'posts'} (Markdown ZIP)`,
        tone: 'success',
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
    options?: { skipSnapshot?: boolean }
  ) => {
    const { payload } = preview;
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
      await reloadFromIndexedDb();
      pushToast({
        message: `Restored ${payload.posts.length} posts (${payload.collections.length} collections)`,
        tone: 'success',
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
    await reloadFromIndexedDb();
    pushToast({
      message: `Merged ${newPosts.length} new, ${resolvedUpdates.length} updated, ${newCols.length} collections`,
      tone: 'success',
    });
  };

  const handleSaveAutoRules = async (next: AutoTagRule[]) => {
    await localDb.saveAutoRules(next);
    setAutoRules(next);
  };

  const handleRunAutoRulesNow = async (rulesToRun: AutoTagRule[]): Promise<number> => {
    const { updatedPosts, modifiedCount } = applyAutoRulesToLibrary(posts, rulesToRun);
    if (modifiedCount > 0) {
      const changedOnly = updatedPosts.filter((p, idx) => p !== posts[idx]);
      await localDb.bulkPutBookmarks(changedOnly);
      setPosts(updatedPosts);
      pushToast({
        message: `Updated ${modifiedCount} ${modifiedCount === 1 ? 'post' : 'posts'} with auto-rules`,
        tone: 'success',
      });
    }
    return modifiedCount;
  };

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

  // Off-main-thread Web Worker duplicate scan when inside Settings/Storage tools
  useEffect(() => {
    if (!isSettingsFamilyView) return;
    let cancelled = false;
    void runWorkerDuplicateScan(posts).then(groups => {
      if (!cancelled) setDuplicateGroupCount(groups.length);
    });
    return () => {
      cancelled = true;
    };
  }, [isSettingsFamilyView, posts]);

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

  // Compute full triage/resurface arrays only when the deck modal is actually open
  const unsortedPosts = useMemo(
    () => (deckMode === 'triage' ? getUnsortedPosts(posts) : []),
    [deckMode, posts]
  );
  const resurfacePosts = useMemo(
    () => (deckMode === 'resurface' ? getWeeklyResurfacePosts(posts) : []),
    [deckMode, posts]
  );

  const handleOpenRediscover = useCallback(() => {
    const currentPosts = postsRef.current;
    if (currentPosts.length === 0) return;
    const resurfaced = getWeeklyResurfacePosts(currentPosts);
    if (resurfaced.length > 0) {
      setDeckMode('resurface');
      void handleUpdateSettings({ lastResurfacedAt: Date.now() });
      return;
    }
    const pool = currentPosts.filter(p => p.mediaStatus === 'cached');
    const source = pool.length > 0 ? pool : currentPosts;
    const pick = source[Math.floor(Math.random() * source.length)];
    if (pick) openPostViewer(pick, source);
  }, [openPostViewer]);

  const relatedViewerPosts = useMemo(() => {
    if (!activeFocusPost) return [];
    return searchIndexRef.current.getRelatedPosts(activeFocusPost, 6);
  }, [activeFocusPost, posts]);

  // Handle PWA Share Target query params (?url=... or ?text=...)
  useEffect(() => {
    if (!isFullLibraryLoaded || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const shared = params.get('url') || params.get('text') || '';
    if (!shared) return;
    const extracted = extractInstagramUrlsFromText(shared);
    if (extracted.length > 0) {
      void handleAddUrls(extracted);
      pushToast({ message: `Saving ${extracted.length} shared link(s)`, tone: 'success' });
      window.history.replaceState({}, '', window.location.pathname);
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
      onChangeTheme={setTheme}
      totalBookmarks={posts.length}
      offlineReadyCount={offlineReadyCount}
      activeQueueCount={mediaSnapshot.pending + mediaSnapshot.downloading}
      downloadProgressPct={downloadProgressPct}
      downloadPaused={mediaSnapshot.isPaused}
      downloadEtaLabel={downloadEtaLabel}
      downloadSpeedLabel={downloadSpeedLabel}
      onToggleDownloadPause={handleToggleDownloadPause}
      unsortedCount={indexStats.unsorted}
      onOpenTriage={() => setDeckMode('triage')}
      onQuickAddUrl={() => setShowAddUrlModal(true)}
      onQuickImportArchive={() => setViewMode('import')}
      collections={collections}
      onDropPostsToCollection={(colId, postIds) => void handleAssignPostsToCollection(colId, postIds)}
      onSelectCollectionShortcut={colId => {
        setPendingCollectionId(colId);
        setViewMode('collections');
      }}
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
              onSelectPost={openPostViewer}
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
              onOpenRediscover={handleOpenRediscover}
              externalTag={externalTagFilter}
              onConsumeExternalTag={() => setExternalTagFilter(null)}
              defaultLayout={storageSettings.defaultLayout || 'grid'}
              inspectedPostId={inspectedPost?.id ?? null}
              unsortedCount={indexStats.unsorted}
              onOpenTriage={() => setDeckMode('triage')}
              onOpenResurface={() => {
                setDeckMode('resurface');
                void handleUpdateSettings({ lastResurfacedAt: Date.now() });
              }}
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
              onSelectPost={openPostViewer}
              onRefreshPost={handleRefreshPost}
              onRecheckCachedMedia={handleRecheckCachedMedia}
              inspectedPostId={inspectedPost?.id ?? null}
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
              onDeleteSmartCollection={id => void handleDeleteSmartCollection(id)}
              onToggleFavorite={handleToggleFavorite}
              onDeletePost={handleDeletePost}
              onUpdateCollections={handleUpdateCollections}
              onSelectPost={openPostViewer}
              onSelectCreator={username => {
                setSelectedCreatorFilter(username);
                setViewMode('creators');
              }}
              onRefreshPost={handleRefreshPost}
              onRecheckCachedMedia={handleRecheckCachedMedia}
              initialActiveCollectionId={pendingCollectionId}
              onConsumeInitialCollectionId={() => setPendingCollectionId(null)}
              inspectedPostId={inspectedPost?.id ?? null}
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
                onOpenTriage={() => setDeckMode('triage')}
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
                theme={theme}
                onChangeTheme={setTheme}
                onUpdateSettings={next => void handleUpdateSettings(next)}
                onCacheCleared={() => void reloadFromIndexedDb()}
                onDeleteAllData={async () => {
                  await saveSafetySnapshotNow('resetting library');
                  await mediaPipeline.cancelPending();
                  await localDb.deleteAllData();
                  await reloadFromIndexedDb();
                }}
                onExportBackup={() => setExportSheetFormat('json')}
                onExportCsv={() => setExportSheetFormat('csv')}
                onExportMarkdownZip={() => setExportSheetFormat('markdown-zip')}
                onExportHtmlGallery={() => setExportSheetFormat('html')}
                duplicateGroupCount={duplicateGroupCount}
                onMergeAllDuplicates={handleMergeAllDuplicates}
                onRunIntegrityCheck={handleRunIntegrityCheck}
                onPreviewBackupRestore={handlePreviewBackupRestore}
                onRestoreBackup={handleRestoreBackup}
                onOpenDiffModal={(preview, sourceLabel) =>
                  setDiffPreview({ preview, sourceLabel })
                }
                onOpenAutoRules={() => setShowAutoRules(true)}
                autoRulesCount={autoRules.filter(r => r.enabled).length}
                safetySnapshotMeta={safetySnapshotMeta}
                onRestoreSafetySnapshot={handleRestoreSafetySnapshot}
                instagramAccountNode={
                  <InstagramAccountCard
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
                        await localDb.bulkPutBookmarks(allChanged);
                        const updatedMap = new Map(toUpdate.map(p => [p.id, p]));
                        setPosts(prev => {
                          const merged = updatedMap.size > 0 ? prev.map(p => updatedMap.get(p.id) || p) : prev;
                          return toCreate.length > 0 ? [...toCreate, ...merged] : merged;
                        });
                        for (const p of allChanged) {
                          if (p.mediaType === 'video' && p.mediaUrl) {
                            mediaPipeline.cacheVideoNow(p);
                          } else {
                            mediaPipeline.enqueuePost(p, 1, true);
                          }
                        }
                      }

                      return { added: toCreate.length, updated: toUpdate.length };
                    }}
                    onNotify={(message, tone) =>
                      pushToast({ message, tone: tone || 'default' })
                    }
                  />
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
                          const ruledNew =
                            autoRules.length > 0
                              ? newPosts.map(p => applyAutoRulesToPost(p, autoRules).updated)
                              : newPosts;
                          const updatedMap = new Map((updatedPosts || []).map(p => [p.id, p]));
                          setPosts(prev => {
                            const mergedPrev = updatedMap.size > 0
                              ? prev.map(p => updatedMap.get(p.id) || p)
                              : prev;
                            return ruledNew.length > 0 ? [...ruledNew, ...mergedPrev] : mergedPrev;
                          });
                          if (autoRules.length > 0 && ruledNew.length > 0) {
                            void localDb.bulkPutBookmarks(ruledNew);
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
            className="w-full max-w-md rounded-t-[30px] sm:rounded-[28px] p-5 sm:p-6 pb-[calc(24px+env(safe-area-inset-bottom,0px))] space-y-5 max-h-[90dvh] overflow-y-auto animate-sheet-in"
            style={{
              backgroundColor: 'var(--ios-bg)',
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
                className="text-sm font-medium min-h-[44px] px-1 flex items-center"
                style={{ color: 'var(--ios-blue)' }}
              >
                Cancel
              </button>
              <h2
                id="save-post-dialog-title"
                className="ios-display text-base font-bold"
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
                className={`min-h-[38px] py-1.5 rounded-full font-semibold flex items-center justify-center gap-1.5 transition-all ${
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
                className={`min-h-[38px] py-1.5 rounded-full font-semibold flex items-center justify-center gap-1.5 transition-all ${
                  addUrlTab === 'batch' ? 'ios-segmented-item-active' : ''
                }`}
                style={{ color: addUrlTab === 'batch' ? 'var(--ios-label)' : 'var(--ios-secondary-label)' }}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Batch URLs</span>
              </button>
            </div>

            <form onSubmit={e => void handleSubmitQuickAdd(e)} className="space-y-4">
              <div className="ios-grouped p-4 space-y-3">
                {addUrlTab === 'single' ? (
                  <>
                    <label className="block text-xs font-medium" style={{ color: 'var(--ios-tertiary-label)' }}>
                      Instagram Post or Reel URL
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
                        className="ios-input flex-1 min-w-0 rounded-[10px] px-4 py-2.5 min-h-[44px] text-sm focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void handlePreviewSingleUrl()}
                        disabled={previewLoading || !singleUrlInput.trim()}
                        className="ios-btn-tinted px-4 py-2.5 min-h-[44px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${previewLoading ? 'animate-spin' : ''}`} />
                        <span>{previewLoading ? 'Fetching' : 'Preview'}</span>
                      </button>
                    </div>

                    {previewError && (
                      <div
                        role="alert"
                        className="rounded-[14px] p-3 text-xs flex items-start gap-2"
                        style={{
                          backgroundColor: 'var(--ios-orange-tint)',
                          color: 'var(--ios-orange)',
                        }}
                      >
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{previewError}</span>
                      </div>
                    )}

                    {previewData && (
                      <div
                        className="rounded-[16px] p-3 flex items-start gap-3 border"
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
                            className="w-16 h-16 rounded-[12px] object-cover shrink-0 bg-black/10"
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
                    <label className="block text-xs font-medium" style={{ color: 'var(--ios-tertiary-label)' }}>
                      One Instagram URL per line
                    </label>
                    <textarea
                      required
                      rows={5}
                      autoFocus
                      value={batchUrlsInput}
                      onChange={e => setBatchUrlsInput(e.target.value)}
                      placeholder={'https://www.instagram.com/p/SHORTCODE/\nhttps://www.instagram.com/reel/SHORTCODE/'}
                      className="ios-input w-full rounded-[14px] px-3.5 py-2.5 text-xs font-mono focus:outline-none resize-none"
                    />
                  </>
                )}
              </div>

              <button
                type="submit"
                className="ios-btn-primary w-full min-h-[48px] py-3 rounded-[12px] text-sm font-semibold flex items-center justify-center gap-1.5"
              >
                <Bookmark className="w-4 h-4" />
                <span>{previewData ? 'Save Post' : 'Save to Library'}</span>
              </button>
            </form>
          </div>
        </div>
      )}

      <PostInspectorDrawer
        post={selectedPost ? null : inspectedPost}
        collections={collections}
        onClose={() => setInspectedPost(null)}
        onExpandLightbox={() => {
          if (inspectedPost) {
            setSelectedPost(inspectedPost);
            setInspectedPost(null);
          }
        }}
        onUpdatePost={updated => void handleUpdatePost(updated)}
        onDeletePost={id => void handleDeletePost(id)}
        onSelectCreator={username => {
          setSelectedCreatorFilter(username);
          setInspectedPost(null);
          setViewMode('creators');
        }}
        onRetryMedia={handleRefreshPost}
        onTagClick={tag => {
          setExternalTagFilter(tag);
          setInspectedPost(null);
          switchView('dashboard');
        }}
        highlightQuery={viewerHighlightQuery}
        onPrevPost={handlePrevViewerPost}
        onNextPost={handleNextViewerPost}
        postPositionLabel={
          viewerIndex >= 0 && viewerPostIds.length > 1
            ? `${viewerIndex + 1} / ${viewerPostIds.length}`
            : undefined
        }
        relatedPosts={relatedViewerPosts}
        onSelectRelatedPost={rp => openPostViewer(rp, relatedViewerPosts)}
        onNotify={message => pushToast({ message, tone: 'success' })}
        widthPx={storageSettings.inspectorWidthPx ?? 390}
        onResizeWidth={width => void handleUpdateSettings({ inspectorWidthPx: width })}
        allTags={allTags}
        allCreators={allCreators}
      />

      <PostViewerModal
        post={selectedPost}
        collections={collections}
        onClose={() => setSelectedPost(null)}
        onUpdatePost={updated => void handleUpdatePost(updated)}
        onSelectCreator={username => {
          setSelectedCreatorFilter(username);
          setViewMode('creators');
        }}
        onRetryMedia={handleRefreshPost}
        highlightQuery={viewerHighlightQuery}
        onPrevPost={handlePrevViewerPost}
        onNextPost={handleNextViewerPost}
        postPositionLabel={
          viewerIndex >= 0 && viewerPostIds.length > 1
            ? `${viewerIndex + 1} / ${viewerPostIds.length}`
            : undefined
        }
        relatedPosts={relatedViewerPosts}
        onSelectRelatedPost={rp => openPostViewer(rp, relatedViewerPosts)}
        onNotify={message => pushToast({ message, tone: 'success' })}
        autoAdvanceVideos={Boolean(storageSettings.videoAutoAdvance)}
        onVideoPrefsChange={prefs => void handleUpdateSettings(prefs)}
        prevPostPreview={prevPostPreview}
        nextPostPreview={nextPostPreview}
      />

      <CommandPaletteModal
        open={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        collections={collections}
        authors={searchIndexRef.current.getStats().authors}
        tags={searchIndexRef.current.getStats().tags}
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
        onToggleTheme={() => setTheme(t => (t === 'light' ? 'dark' : 'light'))}
        onOpenShortcuts={() => setShowShortcuts(true)}
        onOpenRediscover={handleOpenRediscover}
        onOpenTriage={() => setDeckMode('triage')}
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

      <TriageDeckModal
        open={deckMode !== null}
        mode={deckMode || 'triage'}
        posts={deckMode === 'resurface' ? resurfacePosts : unsortedPosts}
        collections={collections}
        onClose={() => setDeckMode(null)}
        onUpdatePost={updated => void handleUpdatePost(updated)}
        onDeletePost={id => void handleDeletePost(id)}
        onAddCollection={handleAddCollection}
        onSelectCreator={username => {
          setSelectedCreatorFilter(username);
          setViewMode('creators');
        }}
        onNotify={message => pushToast({ message, tone: 'success' })}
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
        onClose={() => setShowAutoRules(false)}
        onSaveRules={handleSaveAutoRules}
        onRunRulesNow={handleRunAutoRulesNow}
      />

      <BackupDiffModal
        preview={diffPreview?.preview || null}
        sourceLabel={diffPreview?.sourceLabel}
        onClose={() => setDiffPreview(null)}
        onApply={handleRestoreBackup}
      />

      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </WorkspaceShell>
    </ErrorBoundary>
    </MotionConfig>
  );
}

export default App;
