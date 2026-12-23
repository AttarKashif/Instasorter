import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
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
} from './types';
import { WorkspaceShell, IosTheme } from './components/layout/WorkspaceShell';
import { ViewTransition } from './components/layout/ViewTransition';
import { DashboardView } from './features/dashboard/DashboardView';
import { CreatorsView } from './features/creators/CreatorsView';
import { CollectionsView } from './features/collections/CollectionsView';
import { InsightsView } from './features/insights/InsightsView';
import { ImportView } from './features/import/ImportView';
import { StorageView } from './features/storage/StorageView';
import { PostViewerModal } from './components/ui/PostViewerModal';
import { PostInspectorDrawer } from './components/ui/PostInspectorDrawer';
import { TriageDeckModal, DeckMode } from './components/ui/TriageDeckModal';
import { DEFAULT_STORAGE_SETTINGS, localDb } from './storage/indexedDbStore';
import { bulkImporter, ImportProgressSnapshot } from './import/bulkImporter';
import { mediaPipeline, MediaQueueSnapshot, MediaCompletionEvent } from './media/mediaPipeline';
import { BookmarkSearchIndex } from './search/searchIndex';
import { canonicalizeInstagramUrl, extractHashtags, extractInstagramUrlsFromText, isSafeHttpUrl } from './utils/instagram';
import { fetchWithTimeout } from './utils/mediaStatus';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastHost, ToastMessage } from './components/ui/ToastHost';
import { CommandPaletteModal } from './components/ui/CommandPaletteModal';
import { ShortcutsModal } from './components/ui/ShortcutsModal';
import { TagManagerSheet } from './components/ui/TagManagerSheet';
import {
  BackupRestorePreview,
  computeBackupRestorePreview,
  exportPostsAsCsv,
  exportPostsAsHtmlGallery,
  exportPostsAsJson,
  exportPostsAsMarkdownZip,
  parseBackupJson,
} from './utils/exportLibrary';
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
    case 'insights':
      return { key: 'insights', order: 4 };
    case 'import':
    case 'history':
      return { key: 'settings-import', order: 5 };
    case 'media-queue':
      return { key: 'settings-queue', order: 6 };
    case 'storage':
      return { key: 'settings-storage', order: 7 };
    case 'settings':
      return { key: 'settings-general', order: 8 };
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
  const [isDbReady, setIsDbReady] = useState(false);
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
  const pendingCompletionsRef = useRef<Map<string, MediaCompletionEvent>>(new Map());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollByViewRef = useRef<Record<string, number>>({});

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showTagManager, setShowTagManager] = useState(false);
  const [externalTagFilter, setExternalTagFilter] = useState<string | null>(null);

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
    document.documentElement.classList.toggle('reduce-motion', Boolean(storageSettings.reducedMotion));
    document.documentElement.classList.toggle('density-compact', storageSettings.density === 'compact');
  }, [storageSettings.reducedMotion, storageSettings.density]);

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

  const reloadFromIndexedDb = async () => {
    const [loadedPosts, loadedCollections, loadedSettings, loadedSmart, loadedCreators] = await Promise.all([
      localDb.getAllBookmarks(),
      localDb.getAllCollections(),
      localDb.getSettings(),
      localDb.getSmartCollections(),
      localDb.getCreatorProfiles(),
    ]);
    setPosts(loadedPosts);
    setCollections(loadedCollections);
    setStorageSettings(loadedSettings);
    setSmartCollections(loadedSmart);
    setCreatorProfiles(loadedCreators);
    await refreshHistoryAndCheckpoints();
  };

  useEffect(() => {
    let mounted = true;
    (async () => {
      await localDb.migrateLegacyLocalStorage([], []);
      await localDb.removeSeededSampleData();
      await localDb.cleanupPlaceholderMedia();
      if (!mounted) return;
      await reloadFromIndexedDb();
      await mediaPipeline.init();
      if (!mounted) return;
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

      return {
        ...p,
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

  const offlineReadyCount = useMemo(() => {
    return posts.filter(
      p => p.mediaStatus === 'cached' || Boolean(p.shortcode && p.thumbnailUrl?.startsWith('/thumbnails/'))
    ).length;
  }, [posts]);

  const handleToggleFavorite = useCallback(async (id: string) => {
    let target: Post | undefined;
    setPosts(prev =>
      prev.map(p => {
        if (p.id !== id) return p;
        target = { ...p, isFavorite: !p.isFavorite };
        return target;
      })
    );
    if (target) await localDb.putBookmark(target);
  }, []);

  const handleDeletePost = useCallback(
    async (id: string) => {
      const snapshot = posts.find(p => p.id === id);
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
    [posts, pushToast]
  );

  const handleUpdateCollections = useCallback(async (postId: string, collectionIds: string[]) => {
    let target: Post | undefined;
    setPosts(prev =>
      prev.map(p => {
        if (p.id !== postId) return p;
        target = { ...p, collectionIds };
        return target;
      })
    );
    setSelectedPost(curr => (curr?.id === postId && target ? target : curr));
    setInspectedPost(curr => (curr?.id === postId && target ? target : curr));
    if (target) await localDb.putBookmark(target);
  }, []);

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

      created.push({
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
      });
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
      await Promise.all(postIds.map(id => localDb.setMediaPinned(id, true)));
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
    await Promise.all(postIds.map(id => localDb.deleteBookmark(id)));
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
          const found = posts.find(p => p.id === prevId);
          if (!found) return;
          if (selectedPost) setSelectedPost(found);
          else setInspectedPost(found);
        }
      : undefined;
  const handleNextViewerPost =
    viewerIndex >= 0 && viewerIndex < viewerPostIds.length - 1
      ? () => {
          const nextId = viewerPostIds[viewerIndex + 1];
          const found = posts.find(p => p.id === nextId);
          if (!found) return;
          if (selectedPost) setSelectedPost(found);
          else setInspectedPost(found);
        }
      : undefined;

  const handleDeleteCollection = async (id: string) => {
    await localDb.deleteCollection(id);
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

  const handleExportBackup = () => {
    exportPostsAsJson(posts, collections, 'backup', {
      smartCollections,
      creatorProfiles,
    });
    void handleUpdateSettings({ lastBackupAt: Date.now() });
    pushToast({ message: 'Library backup exported (JSON)', tone: 'success' });
  };

  const handlePreviewBackupRestore = (rawJson: string): BackupRestorePreview | null => {
    const parsed = parseBackupJson(rawJson);
    if (!parsed) return null;
    return computeBackupRestorePreview(parsed, posts, collections);
  };

  const handleRestoreBackup = async (
    preview: BackupRestorePreview,
    mode: 'merge' | 'replace'
  ) => {
    const { payload } = preview;
    if (mode === 'replace') {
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
      await reloadFromIndexedDb();
      pushToast({
        message: `Restored ${payload.posts.length} posts (${payload.collections.length} collections)`,
        tone: 'success',
      });
      return;
    }

    // Merge mode: add missing posts, collections, smart collections, and creator notes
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
    const existingColIds = new Set(collections.map(c => c.id));
    const newCols = payload.collections.filter(c => !existingColIds.has(c.id));
    if (newCols.length > 0) {
      await localDb.bulkPutCollections(newCols);
    }
    if (newPosts.length > 0) {
      await localDb.bulkPutBookmarks(newPosts);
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
    await reloadFromIndexedDb();
    pushToast({
      message: `Merged ${newPosts.length} new posts and ${newCols.length} collections`,
      tone: 'success',
    });
  };

  const duplicateGroups = useMemo(() => findDuplicatePosts(posts), [posts]);

  const handleMergeAllDuplicates = async (): Promise<number> => {
    let removedCount = 0;
    const toKeep: Post[] = [];
    const toRemoveIds = new Set<string>();
    for (const group of duplicateGroups) {
      const { kept, removeIds } = mergeDuplicateGroup(group.posts);
      toKeep.push(kept);
      for (const id of removeIds) {
        toRemoveIds.add(id);
        removedCount += 1;
      }
    }
    if (toKeep.length === 0) return 0;
    await localDb.bulkPutBookmarks(toKeep);
    await Promise.all(Array.from(toRemoveIds).map(id => localDb.deleteBookmark(id)));
    setPosts(prev => {
      const keptMap = new Map(toKeep.map(p => [p.id, p]));
      return prev
        .filter(p => !toRemoveIds.has(p.id))
        .map(p => keptMap.get(p.id) || p);
    });
    return removedCount;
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

  const unsortedPosts = useMemo(() => getUnsortedPosts(posts), [posts]);
  const resurfacePosts = useMemo(() => getWeeklyResurfacePosts(posts), [posts]);

  const handleOpenRediscover = useCallback(() => {
    if (posts.length === 0) return;
    if (resurfacePosts.length > 0) {
      setDeckMode('resurface');
      void handleUpdateSettings({ lastResurfacedAt: Date.now() });
      return;
    }
    const pool = posts.filter(p => p.mediaStatus === 'cached');
    const source = pool.length > 0 ? pool : posts;
    const pick = source[Math.floor(Math.random() * source.length)];
    if (pick) openPostViewer(pick, source);
  }, [posts, resurfacePosts, openPostViewer]);

  const relatedViewerPosts = useMemo(() => {
    if (!activeFocusPost) return [];
    const author = activeFocusPost.creatorUsername;
    const tagSet = new Set((activeFocusPost.tags || []).map(t => t.toLowerCase()));
    return posts
      .filter(p => p.id !== activeFocusPost.id)
      .filter(
        p =>
          (author && p.creatorUsername === author) ||
          (p.tags || []).some(t => tagSet.has(t.toLowerCase()))
      )
      .slice(0, 6);
  }, [activeFocusPost, posts]);

  // Handle PWA Share Target query params (?url=... or ?text=...)
  useEffect(() => {
    if (!isDbReady || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const shared = params.get('url') || params.get('text') || '';
    if (!shared) return;
    const extracted = extractInstagramUrlsFromText(shared);
    if (extracted.length > 0) {
      void handleAddUrls(extracted);
      pushToast({ message: `Saving ${extracted.length} shared link(s)`, tone: 'success' });
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [isDbReady]);

  const switchView = (nextMode: ViewMode) => {
    if (typeof window !== 'undefined') {
      scrollByViewRef.current[viewMode] = window.scrollY;
    }
    if (nextMode !== 'creators') setSelectedCreatorFilter(null);
    setViewMode(nextMode);
    if (typeof window !== 'undefined') {
      const targetY = scrollByViewRef.current[nextMode] || 0;
      window.requestAnimationFrame(() => window.scrollTo({ top: targetY }));
    }
  };

  return (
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
      onQuickAddUrl={() => setShowAddUrlModal(true)}
      onQuickImportArchive={() => setViewMode('import')}
      collections={collections}
      onDropPostsToCollection={(colId, postIds) => void handleAssignPostsToCollection(colId, postIds)}
      onSelectCollectionShortcut={colId => {
        setPendingCollectionId(colId);
        setViewMode('collections');
      }}
    >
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
              unsortedCount={unsortedPosts.length}
              onOpenTriage={() => setDeckMode('triage')}
              onOpenResurface={() => {
                setDeckMode('resurface');
                void handleUpdateSettings({ lastResurfacedAt: Date.now() });
              }}
              onSaveSmartCollection={(name, rules) => void handleSaveSmartCollection(name, rules)}
              onOpenBulkImporter={() => setViewMode('import')}
              onOpenMediaQueue={() => setViewMode('media-queue')}
              onQuickAddUrl={() => {
                setAddUrlTab('single');
                setShowAddUrlModal(true);
              }}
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
            />
          )}

          {viewMode === 'insights' && (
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
              onExportFeedback={msg => pushToast({ message: msg, tone: 'success' })}
            />
          )}

          {(viewMode === 'import' ||
            viewMode === 'history' ||
            viewMode === 'storage' ||
            viewMode === 'settings' ||
            viewMode === 'media-queue') && (
            <StorageView
              settings={storageSettings}
              mediaSnapshot={mediaSnapshot}
              theme={theme}
              onChangeTheme={setTheme}
              onUpdateSettings={next => void handleUpdateSettings(next)}
              onCacheCleared={() => void reloadFromIndexedDb()}
              onDeleteAllData={async () => {
                await mediaPipeline.cancelPending();
                await localDb.deleteAllData();
                await reloadFromIndexedDb();
              }}
              onExportBackup={handleExportBackup}
              onExportCsv={() => {
                exportPostsAsCsv(posts, collections, 'library');
                pushToast({ message: 'Library exported as CSV', tone: 'success' });
              }}
              onExportMarkdownZip={() => {
                exportPostsAsMarkdownZip(posts, collections, 'obsidian_vault');
                pushToast({ message: 'Exported Markdown vault ZIP', tone: 'success' });
              }}
              onExportHtmlGallery={() => {
                exportPostsAsHtmlGallery(posts, collections, 'gallery');
                pushToast({ message: 'Exported HTML archive gallery', tone: 'success' });
              }}
              duplicateGroupCount={duplicateGroups.length}
              onMergeAllDuplicates={handleMergeAllDuplicates}
              onRunIntegrityCheck={handleRunIntegrityCheck}
              onPreviewBackupRestore={handlePreviewBackupRestore}
              onRestoreBackup={handleRestoreBackup}
              importViewNode={
                <ImportView
                  importProgress={importProgress}
                  mediaSnapshot={mediaSnapshot}
                  incompleteCheckpoints={incompleteCheckpoints}
                  historyEntries={importHistory}
                  onRefreshHistory={() => void refreshHistoryAndCheckpoints()}
                  onImportCompleted={({ posts: newPosts, collections: newCols, jobs }) => {
                    if (newCols.length > 0) {
                      setCollections(prev => {
                        const ids = new Set(prev.map(c => c.id));
                        return [...prev, ...newCols.filter(c => !ids.has(c.id))];
                      });
                    }
                    if (newPosts.length > 0) {
                      setPosts(prev => [...newPosts, ...prev]);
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
          )}
        </ViewTransition>
      )}

      {/* Global Add URL iOS Sheet Modal */}
      {showAddUrlModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/50 backdrop-blur-sm animate-backdrop-in"
          onClick={resetAddUrlModal}
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-post-dialog-title"
          data-testid="save-post-dialog"
        >
          <div
            className="w-full max-w-md rounded-t-[30px] sm:rounded-[28px] p-5 sm:p-6 pb-[calc(24px+env(safe-area-inset-bottom,0px))] space-y-5 max-h-[90vh] overflow-y-auto animate-sheet-in"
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

      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </WorkspaceShell>
    </ErrorBoundary>
  );
}

export default App;
