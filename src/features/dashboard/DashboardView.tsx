import React, { useState, useMemo, useDeferredValue } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { SPRING_SNAPPY } from '../../utils/motion';
import {
  Post,
  Collection,
  PostFilterType,
  LayoutMode,
  SearchFilters,
  MediaCacheStatus,
  SmartCollectionRules,
  StorageSettings,
} from '../../types';
import { BookmarkSearchIndex } from '../../search/searchIndex';
import { VirtualizedBookmarkFeed } from '../../components/ui/VirtualizedBookmarkFeed';
import { BulkActionBar } from '../../components/ui/BulkActionBar';
import { ScrollToTopButton } from '../../components/ui/ScrollToTopButton';
import { expandSmartSearchTerms, hasSmartConceptExpansion } from '../../utils/smartSearch';
import { mediaPipeline, MediaQueueSnapshot } from '../../media/mediaPipeline';
import { PullToRefreshResult } from '../../components/ios/PullToRefresh';
import { IosSearchBar } from '../../components/ios/IosSearchBar';
import { IosSheet } from '../../components/ios/IosSheet';
import { IosInsetGroup, IosListRow, IosSwitch } from '../../components/ios/IosInsetGroup';
import {
  Search,
  Grid,
  Rows3,
  List as ListIcon,
  Image,
  Layers,
  Play,
  SlidersHorizontal,
  Heart,
  HardDrive,
  WifiOff,
  Check,
  RotateCcw,
  CheckSquare,
  Hash,
  FileText,
  FolderOpen,
  Pin,
  BookmarkPlus,
  MoreHorizontal,
  Users,
  X,
  LayoutGrid,
  ArrowUpDown,
  Tag,
  Inbox,
  Plus,
  Sparkles,
} from 'lucide-react';

interface DashboardViewProps {
  posts: Post[];
  collections: Collection[];
  searchIndex: BookmarkSearchIndex;
  mediaSnapshot: MediaQueueSnapshot;
  offlineOnlyMode?: boolean;
  onChangeScope?: (scope: 'all' | 'creators' | 'offline') => void;
  onToggleFavorite: (id: string) => void;
  onDelete: (id: string) => void;
  onUpdateCollections: (postId: string, collectionIds: string[]) => void;
  onUpdatePost?: (updated: Post) => void;
  onSelectPost: (post: Post, contextPosts?: Post[], highlightQuery?: string) => void;
  onSelectCreator?: (creatorUsername: string) => void;
  onOpenCreatorView?: () => void;
  onRefreshPost?: (post: Post) => void;
  onRecheckCachedMedia?: (targetPostIds?: string[]) => Promise<PullToRefreshResult | void>;
  onBulkAddToCollection?: (collectionId: string, postIds: string[]) => void;
  onBulkAddTags?: (postIds: string[], tags: string[]) => void;
  onBulkFavorite?: (postIds: string[]) => void;
  onBulkPin?: (postIds: string[]) => void;
  onBulkExport?: (postIds: string[]) => void;
  onBulkDelete?: (postIds: string[]) => void;
  onOpenTagManager?: () => void;
  externalTag?: string | null;
  onConsumeExternalTag?: () => void;
  defaultLayout?: LayoutMode;
  inspectedPostId?: string | null;
  focusPostId?: string | null;
  onFocusPostConsumed?: () => void;
  onSaveSmartCollection?: (name: string, rules: SmartCollectionRules) => void;
  onOpenReelsFeed?: (contextPosts: Post[], label: string) => void;
  onOpenBulkImporter: () => void;
  onOpenMediaQueue: () => void;
  onQuickAddUrl?: () => void;
  gridColumnsDesktop?: number;
  gridColumnsMobile?: number;
  gridStyle?: 'square' | 'masonry';
  hoverVideoPreview?: boolean;
  onUpdateSettings?: (patch: Partial<StorageSettings>) => void;
  onAttachCover?: (postId: string) => void;
  onNotify?: (message: string) => void;
  /** Controlled inbox preset driven from the desktop sidebar */
  inboxPreset?: 'all' | 'unsorted' | 'favorites' | 'offline' | 'needs_refresh';
  unsortedCount?: number;
  onOpenTriage?: () => void;
}

const SORT_OPTIONS: { id: NonNullable<SearchFilters['sortBy']>; label: string; shortLabel: string }[] = [
  { id: 'recently_added', label: 'Recently Added', shortLabel: 'Added ↓' },
  { id: 'oldest_added', label: 'Oldest Added', shortLabel: 'Added ↑' },
  { id: 'newest', label: 'Newest on Instagram', shortLabel: 'Posted ↓' },
  { id: 'oldest', label: 'Oldest on Instagram', shortLabel: 'Posted ↑' },
  { id: 'recent_access', label: 'Recently Viewed', shortLabel: 'Viewed' },
  { id: 'author', label: 'Creator A → Z', shortLabel: 'A → Z' },
  { id: 'author_desc', label: 'Creator Z → A', shortLabel: 'Z → A' },
  { id: 'most_slides', label: 'Most Slides', shortLabel: 'Slides' },
  { id: 'longest_video', label: 'Longest Video', shortLabel: 'Duration' },
  { id: 'media_size', label: 'Largest File', shortLabel: 'Size' },
  { id: 'caption_length', label: 'Longest Caption', shortLabel: 'Caption' },
];

const SLIDE_PRESETS: { value: number; label: string }[] = [
  { value: 0, label: 'Any' },
  { value: 2, label: '2+' },
  { value: 5, label: '5+' },
  { value: 10, label: '10+' },
];

function formatLocalDateInput(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getDatePresetRange(preset: 'today' | '7d' | '30d' | 'year'): { from: string; to: string } {
  const now = new Date();
  const to = formatLocalDateInput(now);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (preset === '7d') start.setDate(start.getDate() - 6);
  else if (preset === '30d') start.setDate(start.getDate() - 29);
  else if (preset === 'year') start.setMonth(0, 1);
  return { from: formatLocalDateInput(start), to };
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  posts,
  collections,
  searchIndex,
  mediaSnapshot,
  offlineOnlyMode = false,
  onChangeScope,
  onToggleFavorite,
  onDelete,
  onUpdateCollections,
  onUpdatePost,
  onSelectPost,
  onSelectCreator,
  onOpenCreatorView,
  onRefreshPost,
  onRecheckCachedMedia,
  onBulkAddToCollection,
  onBulkAddTags,
  onBulkFavorite,
  onBulkPin,
  onBulkExport,
  onBulkDelete,
  onOpenTagManager,
  externalTag,
  onConsumeExternalTag,
  defaultLayout = 'feed',
  inspectedPostId,
  focusPostId = null,
  onFocusPostConsumed,
  onSaveSmartCollection,
  onOpenReelsFeed,
  onOpenBulkImporter,
  onQuickAddUrl,
  gridColumnsDesktop = 4,
  gridColumnsMobile = 3,
  gridStyle = 'square',
  hoverVideoPreview = true,
  onUpdateSettings,
  onAttachCover,
  onNotify,
  inboxPreset,
  unsortedCount = 0,
  onOpenTriage,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<PostFilterType>('all');
  const [selectedCollection, setSelectedCollection] = useState<string>('all');
  const [selectedAuthor, setSelectedAuthor] = useState<string>('all');
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [reelsOnly, setReelsOnly] = useState(false);
  const [cachedOnly, setCachedOnly] = useState(false);
  const [uncollectedOnly, setUncollectedOnly] = useState(false);
  const [hasNotesOnly, setHasNotesOnly] = useState(false);
  const [hasTagsOnly, setHasTagsOnly] = useState(false);
  const [untaggedOnly, setUntaggedOnly] = useState(false);
  const [hasCustomCoverOnly, setHasCustomCoverOnly] = useState(false);
  const [minSlides, setMinSlides] = useState(0);
  const [actionStatusFilter, setActionStatusFilter] = useState<
    'all' | 'to_try' | 'tried' | 'reference' | 'archived'
  >('all');
  const [mediaStatusFilter, setMediaStatusFilter] = useState<'all' | MediaCacheStatus>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState<NonNullable<SearchFilters['sortBy']>>('recently_added');
  const [authorSearch, setAuthorSearch] = useState('');
  const [tagSearch, setTagSearch] = useState('');
  const [showFilterSheet, setShowFilterSheet] = useState(false);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(defaultLayout);
  const [pageSize, setPageSize] = useState<number>(() => {
    if (typeof window === 'undefined') return 60;
    const saved = Number(window.localStorage.getItem('instasorter_page_size'));
    return saved === 36 || saved === 60 || saved === 120 ? saved : 60;
  });
  const [showViewMenu, setShowViewMenu] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [savingSmart, setSavingSmart] = useState(false);
  const [smartName, setSmartName] = useState('');
  const [showFacetMenu, setShowFacetMenu] = useState(false);
  const [smartSearchEnabled, setSmartSearchEnabled] = useState(true);
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  // Apply smart inbox preset from the left rail
  React.useEffect(() => {
    if (!inboxPreset) return;
    if (inboxPreset === 'all') {
      setUncollectedOnly(false);
      setFavoritesOnly(false);
      setMediaStatusFilter('all');
    } else if (inboxPreset === 'unsorted') {
      setUncollectedOnly(true);
      setFavoritesOnly(false);
      setMediaStatusFilter('all');
    } else if (inboxPreset === 'favorites') {
      setUncollectedOnly(false);
      setFavoritesOnly(true);
      setMediaStatusFilter('all');
    } else if (inboxPreset === 'needs_refresh') {
      setUncollectedOnly(false);
      setFavoritesOnly(false);
      setMediaStatusFilter('failed');
    }
  }, [inboxPreset]);

  const appendSearchOperator = (token: string) => {
    setSearchQuery(prev => {
      const trimmed = prev.trim();
      if (trimmed.toLowerCase().includes(token.toLowerCase())) return prev;
      return trimmed ? `${trimmed} ${token} ` : `${token} `;
    });
    setShowFacetMenu(false);
    searchInputRef.current?.focus();
  };

  const handlePageSizeChange = (next: number) => {
    const valid = next === 36 || next === 120 ? next : 60;
    setPageSize(valid);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('instasorter_page_size', String(valid));
      } catch {
        // ignore storage quota errors
      }
    }
  };

  React.useEffect(() => {
    setLayoutMode(defaultLayout);
  }, [defaultLayout]);

  React.useEffect(() => {
    if (focusPostId) {
      setLayoutMode('feed');
    }
  }, [focusPostId]);

  React.useEffect(() => {
    if (externalTag) {
      setSelectedTag(externalTag.replace(/^#+/, '').toLowerCase());
      onConsumeExternalTag?.();
    }
  }, [externalTag, onConsumeExternalTag]);

  React.useEffect(() => {
    if (!showViewMenu) return;
    const prevOverflow =
      typeof window !== 'undefined' && window.innerWidth < 640
        ? document.body.style.overflow
        : null;
    if (prevOverflow !== null) document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShowViewMenu(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      if (prevOverflow !== null) document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showViewMenu]);

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const stats = searchIndex.getStats();
  const indexVersion = searchIndex.getVersion();

  const smartTerms = useMemo(() => {
    const trimmed = deferredSearchQuery.trim();
    if (!smartSearchEnabled || !trimmed) return [];
    return expandSmartSearchTerms(trimmed);
  }, [deferredSearchQuery, smartSearchEnabled]);

  const hasConceptMatch = useMemo(
    () => Boolean(deferredSearchQuery.trim()) && hasSmartConceptExpansion(deferredSearchQuery),
    [deferredSearchQuery]
  );

  const filteredPosts = useMemo(() => {
    const baseFilters = {
      mediaType: filterType,
      collectionId: selectedCollection,
      author: selectedAuthor,
      tag: selectedTag,
      favoritesOnly,
      reelsOnly,
      offlineOnly: offlineOnlyMode || cachedOnly,
      uncollectedOnly,
      hasNotesOnly,
      hasTagsOnly,
      untaggedOnly,
      hasCustomCoverOnly,
      minSlides: minSlides > 1 ? minSlides : undefined,
      actionStatus: actionStatusFilter,
      mediaStatus: mediaStatusFilter,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      sortBy,
    };
    const exact = searchIndex.query({ ...baseFilters, query: deferredSearchQuery });
    if (smartTerms.length === 0 || exact.length >= 24) {
      return exact;
    }
    const seen = new Set(exact.map(p => p.id));
    const combined = exact.slice();
    const operatorsOnly = deferredSearchQuery
      .split(/\s+/)
      .filter(t => t.includes(':'))
      .join(' ');
    for (const term of smartTerms) {
      const q = operatorsOnly ? `${operatorsOnly} ${term}` : term;
      const hits = searchIndex.query({ ...baseFilters, query: q });
      for (const h of hits) {
        if (!seen.has(h.id)) {
          seen.add(h.id);
          combined.push(h);
        }
      }
      if (combined.length >= 240) break;
    }
    return combined;
  }, [
    indexVersion,
    searchIndex,
    deferredSearchQuery,
    smartTerms,
    filterType,
    selectedCollection,
    selectedAuthor,
    selectedTag,
    favoritesOnly,
    reelsOnly,
    offlineOnlyMode,
    cachedOnly,
    uncollectedOnly,
    hasNotesOnly,
    hasTagsOnly,
    untaggedOnly,
    hasCustomCoverOnly,
    minSlides,
    actionStatusFilter,
    mediaStatusFilter,
    dateFrom,
    dateTo,
    sortBy,
  ]);

  const sheetFilterCount =
    (selectedCollection !== 'all' ? 1 : 0) +
    (selectedAuthor !== 'all' ? 1 : 0) +
    (selectedTag !== 'all' ? 1 : 0) +
    (favoritesOnly ? 1 : 0) +
    (reelsOnly ? 1 : 0) +
    (!offlineOnlyMode && cachedOnly ? 1 : 0) +
    (uncollectedOnly ? 1 : 0) +
    (hasNotesOnly ? 1 : 0) +
    (hasTagsOnly ? 1 : 0) +
    (untaggedOnly ? 1 : 0) +
    (hasCustomCoverOnly ? 1 : 0) +
    (minSlides > 1 ? 1 : 0) +
    (actionStatusFilter !== 'all' ? 1 : 0) +
    (mediaStatusFilter !== 'all' ? 1 : 0) +
    (dateFrom !== '' || dateTo !== '' ? 1 : 0);

  const hasActiveFilters =
    filterType !== 'all' ||
    searchQuery.trim() !== '' ||
    sheetFilterCount > 0 ||
    sortBy !== 'recently_added';

  const filteredAuthors = useMemo(() => {
    const q = authorSearch.trim().replace(/^@/, '').toLowerCase();
    if (!q) return stats.authors.slice(0, 200);
    return stats.authors.filter(a => a.name.toLowerCase().includes(q)).slice(0, 200);
  }, [stats.authors, authorSearch]);

  const filteredTags = useMemo(() => {
    const q = tagSearch.trim().replace(/^#+/, '').toLowerCase();
    if (!q) return stats.tags.slice(0, 200);
    return stats.tags.filter(t => t.name.toLowerCase().includes(q)).slice(0, 200);
  }, [stats.tags, tagSearch]);

  const resetFilters = () => {
    setSearchQuery('');
    setFilterType('all');
    setSelectedCollection('all');
    setSelectedAuthor('all');
    setSelectedTag('all');
    setAuthorSearch('');
    setTagSearch('');
    setFavoritesOnly(false);
    setReelsOnly(false);
    setCachedOnly(false);
    setUncollectedOnly(false);
    setHasNotesOnly(false);
    setHasTagsOnly(false);
    setUntaggedOnly(false);
    setHasCustomCoverOnly(false);
    setMinSlides(0);
    setActionStatusFilter('all');
    setMediaStatusFilter('all');
    setDateFrom('');
    setDateTo('');
    setSortBy('recently_added');
  };

  React.useEffect(() => {
    if (!selectionMode) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedIds(new Set(filteredPosts.map(p => p.id)));
      } else if (e.key === 'Escape') {
        setSelectedIds(new Set());
        setSelectionMode(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectionMode, filteredPosts]);

  const selectedIdsList = useMemo(
    () => (selectedIds.size > 0 ? Array.from(selectedIds) : []),
    [selectedIds]
  );

  const lastSelectedIdRef = React.useRef<string | null>(null);

  const toggleSelectId = React.useCallback((id: string, shiftKey = false) => {
    setSelectionMode(true);
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (shiftKey && lastSelectedIdRef.current && lastSelectedIdRef.current !== id) {
        const startIdx = filteredPosts.findIndex(p => p.id === lastSelectedIdRef.current);
        const endIdx = filteredPosts.findIndex(p => p.id === id);
        if (startIdx !== -1 && endIdx !== -1) {
          const [lo, hi] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          for (let i = lo; i <= hi; i++) {
            next.add(filteredPosts[i].id);
          }
          lastSelectedIdRef.current = id;
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      lastSelectedIdRef.current = id;
      return next;
    });
  }, [filteredPosts]);

  const handleInvertSelection = React.useCallback(() => {
    setSelectedIds(prev => {
      const next = new Set<string>();
      for (const p of filteredPosts) {
        if (!prev.has(p.id)) next.add(p.id);
      }
      return next;
    });
  }, [filteredPosts]);

  const clearSelection = () => {
    setSelectedIds(prev => (prev.size === 0 ? prev : new Set()));
    setSelectionMode(false);
    lastSelectedIdRef.current = null;
  };

  const handleTagClick = (tag: string) => {
    const clean = tag.replace(/^#+/, '').toLowerCase();
    setSelectedTag(prev => (prev === clean ? 'all' : clean));
  };

  const isChronologicalSort =
    sortBy === 'recently_added' ||
    sortBy === 'oldest_added' ||
    sortBy === 'newest' ||
    sortBy === 'oldest';

  return (
    <div className="space-y-2 sm:space-y-3">
      {/* Always-visible Smart Command Search Bar + Facet Inserter + Triage */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <IosSearchBar
            id="library-inline-search"
            inputRef={searchInputRef}
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search captions, @creator, #tag, type:reel, is:unsorted…"
            ariaLabel="Search library"
            className="w-full"
          />
        </div>

        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setShowFacetMenu(prev => !prev)}
            aria-label="Insert quick search facet"
            aria-expanded={showFacetMenu}
            className="ios-btn-secondary px-2.5 sm:px-3 min-h-[42px] sm:min-h-[38px] rounded-[10px] text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Facet</span>
          </button>

          {showFacetMenu && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setShowFacetMenu(false)} />
              <div
                role="menu"
                aria-label="Quick search operators"
                className="ios-glass absolute right-0 top-11 z-40 w-48 rounded-[10px] py-1.5 border"
                style={{
                  borderColor: 'var(--ios-separator)',
                  boxShadow: 'var(--ios-shadow-sheet)',
                }}
              >
                {(
                  [
                    { token: 'is:unsorted', label: 'Unsorted posts' },
                    { token: 'is:fav', label: 'Favorites only' },
                    { token: 'is:offline', label: 'Cached offline' },
                    { token: 'is:untagged', label: 'Untagged' },
                    { token: 'type:reel', label: 'Reels & videos' },
                    { token: 'type:carousel', label: 'Carousels' },
                    { token: 'has:notes', label: 'Has notes' },
                    { token: 'slides:3', label: '3+ slides' },
                  ] as const
                ).map(item => (
                  <button
                    key={item.token}
                    type="button"
                    role="menuitem"
                    onClick={() => appendSearchOperator(item.token)}
                    className="w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 hover:bg-[var(--ios-fill)] transition-colors"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    <span>{item.label}</span>
                    <span className="font-mono text-[10.5px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                      {item.token}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {onOpenTriage && unsortedCount > 0 && (
          <button
            type="button"
            data-testid="open-triage-btn"
            onClick={onOpenTriage}
            title={`Sort ${unsortedCount.toLocaleString()} unsorted posts with keyboard shortcuts`}
            className="ios-btn-tinted px-2.5 sm:px-3 min-h-[42px] sm:min-h-[38px] rounded-[10px] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Inbox className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Triage</span>
            <span className="font-mono tabular-nums text-[11px]">{unsortedCount.toLocaleString()}</span>
          </button>
        )}
      </div>

      {/* Smart concept expansion hint (local-first, zero API keys) */}
      {hasConceptMatch && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] px-1"
          style={{ color: 'var(--ios-secondary-label)' }}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ios-blue)' }} />
            <span className="truncate">
              {smartSearchEnabled && smartTerms.length > 0
                ? `Smart search also checks: ${smartTerms.slice(0, 4).join(', ')}`
                : 'Related concepts available for broader matches'}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setSmartSearchEnabled(v => !v)}
            className="font-semibold hover:underline whitespace-nowrap shrink-0"
            style={{ color: 'var(--ios-blue)' }}
          >
            {smartSearchEnabled ? 'Exact only' : 'Enable smart search'}
          </button>
        </div>
      )}

      {/* Compact Toolbar: Media Tabs + Count + Sort + View Switch + Filter + More */}
      <div
        className="flex items-center justify-between gap-2 px-0 border-b min-h-[42px] sm:min-h-[40px]"
        style={{ borderColor: 'var(--ios-separator)' }}
      >
        <div
          className="flex items-center gap-4 sm:gap-5 overflow-x-auto no-scrollbar min-w-0 flex-1"
          role="tablist"
          aria-label="Media Type Filter"
        >
          {(
            [
              { id: 'all', label: 'All', icon: <Grid className="w-3.5 h-3.5" /> },
              { id: 'image', label: 'Photos', icon: <Image className="w-3.5 h-3.5" /> },
              { id: 'carousel', label: 'Carousels', icon: <Layers className="w-3.5 h-3.5" /> },
              { id: 'video', label: 'Reels', icon: <Play className="w-3.5 h-3.5" /> },
            ] as const
          ).map(tab => {
            const active = filterType === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setFilterType(tab.id);
                  if (tab.id === 'video') setReelsOnly(false);
                }}
                className="relative flex items-center gap-1.5 pb-2 pt-1.5 -mb-px text-[13px] whitespace-nowrap transition-colors duration-200 active:scale-[0.96] min-h-[44px] sm:min-h-[38px] shrink-0"
                style={{
                  color: active ? 'var(--ios-label)' : 'var(--ios-tertiary-label)',
                  fontWeight: active ? 600 : 500,
                }}
              >
                <span className="hidden sm:inline-flex">{tab.icon}</span>
                <span>{tab.label}</span>
                {active && (
                  <motion.span
                    layoutId="dashboard-media-tab-underline"
                    transition={SPRING_SNAPPY}
                    aria-hidden="true"
                    className="absolute left-0 right-0 -bottom-px h-[1.5px]"
                    style={{ backgroundColor: 'var(--ios-label)' }}
                  />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 pb-0.5">
          {!hasActiveFilters && filteredPosts.length > 0 && (
            <span
              className="hidden lg:inline text-[12px] tabular-nums whitespace-nowrap mr-2"
              style={{ color: 'var(--ios-tertiary-label)' }}
            >
              {filteredPosts.length.toLocaleString()} {filteredPosts.length === 1 ? 'post' : 'posts'}
              {stats.offlineReady > 0 && !offlineOnlyMode
                ? ` · ${stats.offlineReady.toLocaleString()} offline`
                : ''}
            </span>
          )}

              <div className="relative shrink-0 hidden md:flex items-center">
                <ArrowUpDown
                  className="w-3.5 h-3.5 pointer-events-none absolute left-2.5 opacity-70"
                  style={{ color: sortBy !== 'recently_added' ? 'var(--ios-label)' : 'var(--ios-secondary-label)' }}
                />
                <select
                  aria-label="Quick sort order"
                  value={sortBy}
                  onChange={e => setSortBy(e.target.value as NonNullable<SearchFilters['sortBy']>)}
                  className={`min-h-[34px] pl-8 pr-3 rounded-[10px] text-xs font-medium cursor-pointer appearance-none transition-colors border ${
                    sortBy !== 'recently_added' ? 'text-[var(--ios-label)]' : 'text-[var(--ios-secondary-label)] hover:text-[var(--ios-label)]'
                  }`}
                  style={{
                    backgroundColor: sortBy !== 'recently_added' ? 'var(--ios-fill)' : 'var(--ios-surface)',
                    borderColor: 'var(--ios-separator)',
                  }}
                >
                  {SORT_OPTIONS.map(opt => (
                    <option key={opt.id} value={opt.id}>
                      {opt.shortLabel}
                    </option>
                  ))}
                </select>
              </div>

              <div
                className="hidden sm:flex items-center rounded-[10px] p-[3px] shrink-0 border"
                style={{ backgroundColor: 'var(--ios-fill)', borderColor: 'var(--ios-separator)' }}
                role="group"
                aria-label="View layout"
              >
                <button
                  type="button"
                  onClick={() => {
                    setLayoutMode('feed');
                    onUpdateSettings?.({ defaultLayout: 'feed' });
                  }}
                  aria-label="Card feed view"
                  aria-pressed={layoutMode === 'feed'}
                  title="Card feed"
                  className="w-7 h-[26px] rounded-[7px] flex items-center justify-center transition-colors"
                  style={{
                    backgroundColor: layoutMode === 'feed' ? 'var(--ios-surface)' : 'transparent',
                    color: layoutMode === 'feed' ? 'var(--ios-label)' : 'var(--ios-tertiary-label)',
                    boxShadow: layoutMode === 'feed' ? 'var(--ios-shadow-sm)' : 'none',
                  }}
                >
                  <Rows3 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLayoutMode('grid');
                    onUpdateSettings?.({ defaultLayout: 'grid' });
                  }}
                  aria-label="Grid view"
                  aria-pressed={layoutMode === 'grid'}
                  title="Grid"
                  className="w-7 h-[26px] rounded-[7px] flex items-center justify-center transition-colors"
                  style={{
                    backgroundColor: layoutMode === 'grid' ? 'var(--ios-surface)' : 'transparent',
                    color: layoutMode === 'grid' ? 'var(--ios-label)' : 'var(--ios-tertiary-label)',
                    boxShadow: layoutMode === 'grid' ? 'var(--ios-shadow-sm)' : 'none',
                  }}
                >
                  <Grid className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLayoutMode('list');
                    onUpdateSettings?.({ defaultLayout: 'list' });
                  }}
                  aria-label="Compact list view"
                  aria-pressed={layoutMode === 'list'}
                  title="Compact list"
                  className="w-7 h-[26px] rounded-[7px] flex items-center justify-center transition-colors"
                  style={{
                    backgroundColor: layoutMode === 'list' ? 'var(--ios-surface)' : 'transparent',
                    color: layoutMode === 'list' ? 'var(--ios-label)' : 'var(--ios-tertiary-label)',
                    boxShadow: layoutMode === 'list' ? 'var(--ios-shadow-sm)' : 'none',
                  }}
                >
                  <ListIcon className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                data-testid="filter-sort-button"
                onClick={() => setShowFilterSheet(true)}
                className={`min-w-[38px] min-h-[38px] sm:min-w-0 sm:min-h-[34px] px-2.5 rounded-[10px] text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors active:opacity-70 ${
                  sheetFilterCount > 0 ? 'bg-[var(--ios-fill)] text-[var(--ios-label)] font-semibold' : 'hover:bg-[var(--ios-fill)] text-[var(--ios-label)]'
                }`}
                aria-label="Open sort and filter options"
                aria-haspopup="dialog"
                aria-expanded={showFilterSheet}
                title="Sort and filter"
              >
                <SlidersHorizontal className="w-[17px] h-[17px] sm:w-3.5 sm:h-3.5" />
                <span className="hidden md:inline">Filter</span>
                {sheetFilterCount > 0 && (
                  <span key={sheetFilterCount} className="font-mono tabular-nums animate-badge-pop">
                    ({sheetFilterCount})
                  </span>
                )}
              </button>

          {selectionMode ? (
            <button
              type="button"
              onClick={clearSelection}
              className="ios-btn-secondary px-3 min-h-[38px] sm:min-h-[34px] rounded-[10px] text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Done
            </button>
          ) : (
            <div className="relative">
              <button
                type="button"
                data-testid="home-actions-menu-button"
                onClick={() => setShowViewMenu(prev => !prev)}
                className="relative w-10 h-10 sm:w-[34px] sm:h-[34px] rounded-[10px] flex items-center justify-center shrink-0 hover:bg-[var(--ios-fill)] transition-opacity active:opacity-70"
                style={{ color: 'var(--ios-label)' }}
                aria-label="Layout, organize, and library options"
                aria-haspopup="menu"
                aria-expanded={showViewMenu}
                title="More options"
              >
                <MoreHorizontal className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
              </button>

              {showViewMenu && (() => {
                const isMobileSheet = typeof window !== 'undefined' && window.innerWidth < 640;
                const menuNode = (
                  <>
                    <div
                      className="fixed inset-0 z-[60] bg-black/45 backdrop-blur-[2px] sm:bg-transparent sm:backdrop-blur-none sm:z-30"
                      onClick={() => setShowViewMenu(false)}
                    />
                    <div
                      role="menu"
                      aria-label="Layout, organize, and library options"
                      className="ios-glass fixed inset-x-0 bottom-0 z-[65] rounded-t-[20px] px-2 pt-2 pb-[calc(18px+env(safe-area-inset-bottom,0px))] max-h-[82dvh] overflow-y-auto animate-sheet-in sm:animate-popover-in sm:inset-auto sm:absolute sm:right-0 sm:top-11 sm:w-60 sm:rounded-[12px] sm:p-0 sm:py-1.5 sm:z-40 sm:max-h-none"
                      style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
                    >
                      <div className="sm:hidden flex justify-center pt-1 pb-2">
                        <div
                          className="w-9 h-1 rounded-full"
                          style={{ backgroundColor: 'var(--ios-separator-strong)' }}
                        />
                      </div>
                      {/* Layout */}
                      <div
                        role="presentation"
                        className="px-3 pt-1 pb-1 text-[11px] font-semibold"
                        style={{ color: 'var(--ios-tertiary-label)' }}
                      >
                        Layout
                      </div>
                      {(
                        [
                          { id: 'grid', label: 'Photo grid', icon: <Grid className="w-3.5 h-3.5" /> },
                          { id: 'feed', label: 'Instagram feed', icon: <Rows3 className="w-3.5 h-3.5" /> },
                          { id: 'list', label: 'Compact list', icon: <ListIcon className="w-3.5 h-3.5" /> },
                        ] as const
                      ).map(opt => (
                        <button
                          key={opt.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={layoutMode === opt.id}
                          onClick={() => {
                            setLayoutMode(opt.id);
                            onUpdateSettings?.({ defaultLayout: opt.id });
                            setShowViewMenu(false);
                          }}
                          className="w-full px-3 min-h-[46px] sm:min-h-[38px] text-left text-[13.5px] sm:text-xs font-medium flex items-center justify-between gap-2 rounded-[10px] sm:rounded-none hover:bg-[var(--ios-fill)]"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <span className="flex items-center gap-2.5 sm:gap-2">
                            {opt.icon}
                            <span>{opt.label}</span>
                          </span>
                          {layoutMode === opt.id && (
                            <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5" style={{ color: 'var(--ios-blue)' }} />
                          )}
                        </button>
                      ))}

                      {layoutMode === 'grid' && onUpdateSettings && (
                        <div
                          className="px-3 py-2 space-y-2 border-t mt-1"
                          style={{ borderColor: 'var(--ios-separator)' }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="text-[11px] font-medium"
                              style={{ color: 'var(--ios-secondary-label)' }}
                            >
                              Style
                            </span>
                            <div
                              className="inline-flex rounded-[8px] p-0.5"
                              style={{ backgroundColor: 'var(--ios-fill)' }}
                            >
                              {(['square', 'masonry'] as const).map(styleOpt => {
                                const active = gridStyle === styleOpt;
                                return (
                                  <button
                                    key={styleOpt}
                                    type="button"
                                    onClick={() => onUpdateSettings({ gridStyle: styleOpt })}
                                    className={`px-2 py-0.5 rounded-[6px] text-[10.5px] font-semibold capitalize transition-colors ${
                                      active ? 'shadow-xs' : 'opacity-70 hover:opacity-100'
                                    }`}
                                    style={{
                                      backgroundColor: active ? 'var(--ios-surface-solid)' : 'transparent',
                                      color: 'var(--ios-label)',
                                    }}
                                  >
                                    {styleOpt === 'masonry' ? (
                                      <span className="inline-flex items-center gap-1">
                                        <LayoutGrid className="w-2.5 h-2.5" />
                                        Masonry
                                      </span>
                                    ) : (
                                      'Square'
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <span style={{ color: 'var(--ios-secondary-label)' }}>
                                Columns
                              </span>
                              <span
                                className="font-mono tabular-nums"
                                style={{ color: 'var(--ios-tertiary-label)' }}
                              >
                                <span className="hidden sm:inline">{gridColumnsDesktop}</span>
                                <span className="sm:hidden">{gridColumnsMobile}</span>
                              </span>
                            </div>
                            <input
                              type="range"
                              min={2}
                              max={6}
                              step={1}
                              value={gridColumnsDesktop}
                              aria-label="Desktop grid columns"
                              onChange={e =>
                                onUpdateSettings({ gridColumnsDesktop: Number(e.target.value) })
                              }
                              className="hidden sm:block w-full accent-[var(--ios-blue)] cursor-pointer"
                            />
                            <input
                              type="range"
                              min={2}
                              max={4}
                              step={1}
                              value={gridColumnsMobile}
                              aria-label="Mobile grid columns"
                              onChange={e =>
                                onUpdateSettings({ gridColumnsMobile: Number(e.target.value) })
                              }
                              className="sm:hidden w-full accent-[var(--ios-blue)] cursor-pointer"
                            />
                          </div>
                        </div>
                      )}

                      {/* Organize */}
                      <div
                        className="my-1.5 border-t"
                        style={{ borderColor: 'var(--ios-separator)' }}
                      />
                      <div
                        role="presentation"
                        className="px-3 pt-0.5 pb-1 text-[11px] font-semibold"
                        style={{ color: 'var(--ios-tertiary-label)' }}
                      >
                        Organize
                      </div>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setSelectionMode(true);
                          setShowViewMenu(false);
                        }}
                        className="w-full px-3 min-h-[46px] sm:min-h-[38px] text-left text-[13.5px] sm:text-xs font-medium flex items-center gap-2.5 sm:gap-2 rounded-[10px] sm:rounded-none hover:bg-[var(--ios-fill)]"
                        style={{ color: 'var(--ios-label)' }}
                      >
                        <CheckSquare className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        <span>Select multiple</span>
                      </button>

                      {/* Library */}
                      <div
                        className="my-1.5 border-t"
                        style={{ borderColor: 'var(--ios-separator)' }}
                      />
                      <div
                        role="presentation"
                        className="px-3 pt-0.5 pb-1 text-[11px] font-semibold"
                        style={{ color: 'var(--ios-tertiary-label)' }}
                      >
                        Library
                      </div>

                      {hasActiveFilters && onSaveSmartCollection && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowViewMenu(false);
                            setSavingSmart(true);
                          }}
                          className="w-full px-3 min-h-[46px] sm:min-h-[38px] text-left text-[13.5px] sm:text-xs font-medium flex items-center gap-2.5 sm:gap-2 rounded-[10px] sm:rounded-none hover:bg-[var(--ios-fill)]"
                          style={{ color: 'var(--ios-blue)' }}
                        >
                          <BookmarkPlus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          <span>Save smart filter</span>
                        </button>
                      )}

                      {(onChangeScope || onOpenCreatorView) && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowViewMenu(false);
                            if (onChangeScope) onChangeScope('creators');
                            else onOpenCreatorView?.();
                          }}
                          className="lg:hidden w-full px-3 min-h-[46px] sm:min-h-[38px] text-left text-[13.5px] sm:text-xs font-medium flex items-center gap-2.5 sm:gap-2 rounded-[10px] sm:rounded-none hover:bg-[var(--ios-fill)]"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <Users className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          <span>Browse creators</span>
                        </button>
                      )}

                      {onChangeScope && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowViewMenu(false);
                            onChangeScope(offlineOnlyMode ? 'all' : 'offline');
                          }}
                          className="lg:hidden w-full px-3 min-h-[46px] sm:min-h-[38px] text-left text-[13.5px] sm:text-xs font-medium flex items-center gap-2.5 sm:gap-2 rounded-[10px] sm:rounded-none hover:bg-[var(--ios-fill)]"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <HardDrive className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          <span>{offlineOnlyMode ? 'Show all posts' : 'Offline posts only'}</span>
                        </button>
                      )}

                      {onOpenTagManager && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowViewMenu(false);
                            onOpenTagManager();
                          }}
                          className="w-full px-3 min-h-[46px] sm:min-h-[38px] text-left text-[13.5px] sm:text-xs font-medium flex items-center gap-2.5 sm:gap-2 rounded-[10px] sm:rounded-none hover:bg-[var(--ios-fill)]"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <Hash className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          <span>Manage tags</span>
                        </button>
                      )}
                    </div>
                  </>
                );
                return isMobileSheet && typeof document !== 'undefined'
                  ? createPortal(menuNode, document.body)
                  : menuNode;
              })()}
            </div>
          )}
            </div>
      </div>

      {/* Conditional Active-Filter Strip & Smart Filter Form */}
      {(hasActiveFilters || savingSmart) && (
        <div className="space-y-2">
          {hasActiveFilters && (() => {
            const tokens: { key: string; label: string; onRemove: () => void }[] = [];
            if (searchQuery.trim()) {
              tokens.push({
                key: 'query',
                label: `"${searchQuery.trim()}"`,
                onRemove: () => setSearchQuery(''),
              });
            }
            if (filterType !== 'all') {
              tokens.push({
                key: 'type',
                label: `type:${filterType === 'image' ? 'photo' : filterType === 'video' ? 'reel' : filterType}`,
                onRemove: () => setFilterType('all'),
              });
            }
            if (selectedCollection !== 'all') {
              const colName = collections.find(c => c.id === selectedCollection)?.name || selectedCollection;
              tokens.push({
                key: 'collection',
                label: `in:${colName}`,
                onRemove: () => setSelectedCollection('all'),
              });
            }
            if (selectedAuthor !== 'all') {
              tokens.push({
                key: 'author',
                label: `@${selectedAuthor}`,
                onRemove: () => setSelectedAuthor('all'),
              });
            }
            if (selectedTag !== 'all') {
              tokens.push({
                key: 'tag',
                label: `#${selectedTag}`,
                onRemove: () => setSelectedTag('all'),
              });
            }
            if (favoritesOnly) {
              tokens.push({ key: 'fav', label: 'Favorites', onRemove: () => setFavoritesOnly(false) });
            }
            if (reelsOnly) {
              tokens.push({ key: 'reels', label: 'Reels', onRemove: () => setReelsOnly(false) });
            }
            if (cachedOnly && !offlineOnlyMode) {
              tokens.push({ key: 'cached', label: 'Offline only', onRemove: () => setCachedOnly(false) });
            }
            if (uncollectedOnly) {
              tokens.push({ key: 'uncollected', label: 'Unsorted', onRemove: () => setUncollectedOnly(false) });
            }
            if (hasNotesOnly) {
              tokens.push({ key: 'notes', label: 'Has notes', onRemove: () => setHasNotesOnly(false) });
            }
            if (hasTagsOnly) {
              tokens.push({ key: 'hasTags', label: 'Has tags', onRemove: () => setHasTagsOnly(false) });
            }
            if (untaggedOnly) {
              tokens.push({ key: 'untagged', label: 'Untagged', onRemove: () => setUntaggedOnly(false) });
            }
            if (minSlides > 1) {
              tokens.push({ key: 'slides', label: `${minSlides}+ slides`, onRemove: () => setMinSlides(0) });
            }
            if (hasCustomCoverOnly) {
              tokens.push({ key: 'pinned', label: 'Pinned', onRemove: () => setHasCustomCoverOnly(false) });
            }
            if (actionStatusFilter !== 'all') {
              tokens.push({
                key: 'actionStatus',
                label: `status:${actionStatusFilter.replace('_', ' ')}`,
                onRemove: () => setActionStatusFilter('all'),
              });
            }
            if (mediaStatusFilter !== 'all') {
              tokens.push({
                key: 'mediaStatus',
                label: `media:${mediaStatusFilter.replace('_', ' ')}`,
                onRemove: () => setMediaStatusFilter('all'),
              });
            }
            if (dateFrom || dateTo) {
              tokens.push({
                key: 'dates',
                label: `${dateFrom || '…'} → ${dateTo || '…'}`,
                onRemove: () => {
                  setDateFrom('');
                  setDateTo('');
                },
              });
            }
            if (sortBy !== 'recently_added') {
              const sortLabel = SORT_OPTIONS.find(o => o.id === sortBy)?.label || sortBy;
              tokens.push({
                key: 'sort',
                label: `sort:${sortLabel}`,
                onRemove: () => setSortBy('recently_added'),
              });
            }
            return (
              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[12px]">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span
                    className="tabular-nums mr-1 shrink-0"
                    style={{ color: 'var(--ios-tertiary-label)' }}
                  >
                    {filteredPosts.length.toLocaleString()} {filteredPosts.length === 1 ? 'result' : 'results'}
                  </span>
                  {tokens.map(tok => (
                    <button
                      key={tok.key}
                      type="button"
                      onClick={tok.onRemove}
                      aria-label={`Remove filter ${tok.label}`}
                      className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-0.5 rounded-[8px] text-[11.5px] font-medium border transition-opacity hover:opacity-80 max-w-[190px]"
                      style={{
                        backgroundColor: 'var(--ios-fill)',
                        borderColor: 'var(--ios-separator)',
                        color: 'var(--ios-label)',
                      }}
                    >
                      <span className="truncate">{tok.label}</span>
                      <X className="w-3 h-3 shrink-0 opacity-70" />
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {onOpenReelsFeed && filteredPosts.some(p => p.isReel || p.mediaType === 'video') && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenReelsFeed(
                          filteredPosts,
                          searchQuery.trim()
                            ? `"${searchQuery.trim()}"`
                            : selectedTag !== 'all'
                            ? `#${selectedTag}`
                            : 'Filtered Reels'
                        )
                      }
                      className="inline-flex items-center gap-1 font-medium hover:underline whitespace-nowrap shrink-0 min-h-[32px] px-1"
                      style={{ color: 'var(--ios-blue)' }}
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>Watch Reels</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex items-center gap-1 font-medium hover:underline whitespace-nowrap shrink-0 min-h-[32px] px-1"
                    style={{ color: 'var(--ios-blue)' }}
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Clear all</span>
                  </button>
                </div>
              </div>
            );
          })()}

          {savingSmart && onSaveSmartCollection && (
            <form
              onSubmit={e => {
                e.preventDefault();
                const name = smartName.trim();
                if (!name) return;
                onSaveSmartCollection(name, {
                  query: searchQuery.trim() || undefined,
                  mediaType: filterType !== 'all' ? filterType : undefined,
                  author: selectedAuthor !== 'all' ? selectedAuthor : undefined,
                  tag: selectedTag !== 'all' ? selectedTag : undefined,
                  favoritesOnly: favoritesOnly || undefined,
                  reelsOnly: reelsOnly || undefined,
                  offlineOnly: offlineOnlyMode || cachedOnly || undefined,
                  uncollectedOnly: uncollectedOnly || undefined,
                  hasNotesOnly: hasNotesOnly || undefined,
                  hasTagsOnly: hasTagsOnly || undefined,
                  untaggedOnly: untaggedOnly || undefined,
                  minSlides: minSlides > 1 ? minSlides : undefined,
                  actionStatus: actionStatusFilter !== 'all' ? actionStatusFilter : undefined,
                  mediaStatus: mediaStatusFilter !== 'all' ? mediaStatusFilter : undefined,
                  dateFrom: dateFrom || undefined,
                  dateTo: dateTo || undefined,
                  sortBy,
                });
                setSmartName('');
                setSavingSmart(false);
              }}
              className="ios-card rounded-[14px] p-3 flex flex-col sm:flex-row sm:items-center gap-2 animate-accordion-reveal"
            >
              <input
                type="text"
                autoFocus
                value={smartName}
                onChange={e => setSmartName(e.target.value)}
                placeholder="Name this smart collection (e.g., Favorite Reels)"
                className="ios-input flex-1 min-w-0 rounded-[10px] px-3 py-2 min-h-[44px] sm:min-h-[36px] text-xs focus:outline-none"
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="submit"
                  disabled={!smartName.trim()}
                  className="ios-btn-primary flex-1 sm:flex-none px-4 py-2 min-h-[44px] sm:min-h-[36px] rounded-[10px] text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setSavingSmart(false)}
                  className="ios-btn-secondary flex-1 sm:flex-none px-3.5 py-2 min-h-[44px] sm:min-h-[36px] rounded-[10px] text-xs font-medium whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Calm 1-Line Background Preview Progress Strip */}
      {(mediaSnapshot.isRateLimited || mediaSnapshot.isProcessing || mediaSnapshot.downloading > 0) && (
        <div
          className="relative overflow-hidden flex items-center justify-between gap-3 px-3.5 py-2 rounded-[14px] text-xs border animate-pop-in"
          style={{
            backgroundColor: mediaSnapshot.isRateLimited ? 'var(--ios-orange-tint)' : 'var(--ios-surface-solid)',
            borderColor: 'var(--ios-separator)',
            color: mediaSnapshot.isRateLimited ? 'var(--ios-orange)' : 'var(--ios-secondary-label)',
          }}
        >
          {!mediaSnapshot.isRateLimited && !mediaSnapshot.isPaused && (
            <div
              aria-hidden="true"
              className="progress-sheen pointer-events-none absolute inset-x-0 bottom-0 h-[2px] opacity-60"
              style={{ backgroundColor: 'var(--ios-blue)' }}
            />
          )}
          <span className="truncate tabular-nums">
            {mediaSnapshot.isRateLimited
              ? 'Instagram asked us to slow down — resuming automatically shortly.'
              : `Saving ${(mediaSnapshot.pending + mediaSnapshot.downloading).toLocaleString()} previews in the background`}
          </span>
          <button
            type="button"
            onClick={() => (mediaSnapshot.isPaused ? mediaPipeline.resume() : mediaPipeline.pause())}
            className="font-semibold shrink-0 whitespace-nowrap hover:underline"
            style={{ color: mediaSnapshot.isRateLimited ? 'var(--ios-orange)' : 'var(--ios-blue)' }}
          >
            {mediaSnapshot.isPaused ? 'Resume' : 'Pause'}
          </button>
        </div>
      )}

      {/* Results Feed with iOS Pull-to-Refresh Cache Verification */}
      {filteredPosts.length > 0 ? (
        <VirtualizedBookmarkFeed
          posts={filteredPosts}
          collections={collections}
          layoutMode={layoutMode}
          pageSize={pageSize}
          onPageSizeChange={handlePageSizeChange}
          groupByMonth={isChronologicalSort}
          gridColumnsDesktop={gridColumnsDesktop}
          gridColumnsMobile={gridColumnsMobile}
          gridStyle={gridStyle}
          hoverVideoPreview={hoverVideoPreview}
          onToggleFavorite={onToggleFavorite}
          onDelete={onDelete}
          onUpdateCollections={onUpdateCollections}
          onUpdatePost={onUpdatePost}
          onSelectPost={post => {
            if (layoutMode !== 'feed') {
              setLayoutMode('feed');
            }
            onSelectPost(post, filteredPosts, searchQuery);
          }}
          onSelectCreator={onSelectCreator}
          onRefreshPost={onRefreshPost}
          onAttachCover={onAttachCover}
          onNotify={onNotify}
          onRecheckCachedMedia={onRecheckCachedMedia}
          highlightQuery={searchQuery}
          onTagClick={handleTagClick}
          selectionMode={selectionMode}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelectId}
          onMarqueeSelect={ids => {
            if (!ids.length) return;
            setSelectionMode(true);
            setSelectedIds(prev => {
              const next = new Set(prev);
              ids.forEach(id => next.add(id));
              return next;
            });
          }}
          inspectedPostId={inspectedPostId}
          focusPostId={focusPostId}
          onFocusPostConsumed={onFocusPostConsumed}
        />
      ) : (
        <div className="ios-grouped text-center py-14 sm:py-16 px-5 space-y-3.5 animate-pop-in">
          {offlineOnlyMode ? (
            <WifiOff className="w-9 h-9 mx-auto animate-empty-float" style={{ color: 'var(--ios-tertiary-label)' }} />
          ) : (
            <Search className="w-9 h-9 mx-auto animate-empty-float" style={{ color: 'var(--ios-tertiary-label)' }} />
          )}
          <h3 className="ios-display text-base font-semibold" style={{ color: 'var(--ios-label)' }}>
            {offlineOnlyMode
              ? 'No posts saved offline yet'
              : posts.length === 0
              ? 'Your library is empty'
              : 'No posts match your filters'}
          </h3>
          <p className="text-xs sm:text-[13px] max-w-sm mx-auto leading-relaxed" style={{ color: 'var(--ios-secondary-label)' }}>
            {offlineOnlyMode
              ? 'Save links or import your Instagram export to browse your favorite posts offline.'
              : posts.length === 0
              ? 'Paste any public Instagram post or reel link, or import your saved export file to start building your private library.'
              : 'Loosen one of your active filters below to recover matching posts.'}
          </p>
          {posts.length > 0 && hasActiveFilters && (
            <div className="pt-1 flex items-center justify-center gap-2 flex-wrap max-w-lg mx-auto">
              {(offlineOnlyMode || cachedOnly) && (
                <button
                  type="button"
                  onClick={() => {
                    setCachedOnly(false);
                    if (offlineOnlyMode) onChangeScope?.('all');
                  }}
                  className="ios-btn-tinted px-3.5 py-2 min-h-[40px] sm:min-h-[34px] rounded-[10px] text-xs font-semibold"
                >
                  Search all posts instead of Offline only
                </button>
              )}
              {searchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="ios-btn-secondary px-3.5 py-2 min-h-[40px] sm:min-h-[34px] rounded-[10px] text-xs font-medium"
                >
                  Clear search &ldquo;{searchQuery.trim()}&rdquo;
                </button>
              )}
              {selectedTag !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSelectedTag('all')}
                  className="ios-btn-secondary px-3.5 py-2 min-h-[40px] sm:min-h-[34px] rounded-[10px] text-xs font-medium"
                >
                  Remove #{selectedTag}
                </button>
              )}
              {selectedAuthor !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSelectedAuthor('all')}
                  className="ios-btn-secondary px-3.5 py-2 min-h-[40px] sm:min-h-[34px] rounded-[10px] text-xs font-medium"
                >
                  Remove @{selectedAuthor}
                </button>
              )}
              {filterType !== 'all' && (
                <button
                  type="button"
                  onClick={() => setFilterType('all')}
                  className="ios-btn-secondary px-3.5 py-2 min-h-[40px] sm:min-h-[34px] rounded-[10px] text-xs font-medium"
                >
                  Show all media types
                </button>
              )}
              {favoritesOnly && (
                <button
                  type="button"
                  onClick={() => setFavoritesOnly(false)}
                  className="ios-btn-secondary px-3.5 py-2 min-h-[40px] sm:min-h-[34px] rounded-[10px] text-xs font-medium"
                >
                  Include non-favorites
                </button>
              )}
              {minSlides > 1 && (
                <button
                  type="button"
                  onClick={() => setMinSlides(0)}
                  className="ios-btn-secondary px-3.5 py-2 min-h-[40px] sm:min-h-[34px] rounded-[10px] text-xs font-medium"
                >
                  Any slide count
                </button>
              )}
              {(hasTagsOnly || untaggedOnly) && (
                <button
                  type="button"
                  onClick={() => {
                    setHasTagsOnly(false);
                    setUntaggedOnly(false);
                  }}
                  className="ios-btn-secondary px-3.5 py-2 min-h-[40px] sm:min-h-[34px] rounded-[10px] text-xs font-medium"
                >
                  Show tagged &amp; untagged
                </button>
              )}
            </div>
          )}
          <div className="pt-1.5 flex items-center justify-center gap-2.5 flex-wrap">
            {posts.length === 0 && !offlineOnlyMode && onQuickAddUrl && (
              <button
                type="button"
                onClick={onQuickAddUrl}
                className="ios-btn-primary px-5 py-2.5 min-h-[44px] sm:min-h-[38px] rounded-[10px] text-xs font-semibold"
              >
                Save Post
              </button>
            )}
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="ios-btn-secondary px-4 py-2 min-h-[44px] sm:min-h-[38px] rounded-[10px] text-xs font-semibold"
              >
                Reset All Filters
              </button>
            )}
            <button
              type="button"
              onClick={onOpenBulkImporter}
              className={`${
                posts.length === 0 && !offlineOnlyMode && onQuickAddUrl
                  ? 'ios-btn-secondary'
                  : 'ios-btn-primary'
              } px-4 py-2 min-h-[44px] sm:min-h-[38px] rounded-[10px] text-xs font-semibold`}
            >
              Import Data
            </button>
          </div>
        </div>
      )}

      {/* Unified iOS Sort & Filter Sheet */}
      <IosSheet
        open={showFilterSheet}
        onClose={() => setShowFilterSheet(false)}
        title="Sort & Filter"
        maxWidthClass="max-w-lg"
        leftAction={
          <button
            type="button"
            onClick={resetFilters}
            disabled={!hasActiveFilters}
            className="text-sm font-medium min-h-[44px] sm:min-h-[36px] px-1 flex items-center disabled:opacity-40"
            style={{ color: 'var(--ios-blue)' }}
          >
            Reset
          </button>
        }
        footer={
          <button
            type="button"
            onClick={() => setShowFilterSheet(false)}
            className="ios-btn-primary w-full py-3 min-h-[48px] rounded-[12px] text-sm font-semibold tabular-nums"
          >
            Show {filteredPosts.length.toLocaleString()} {filteredPosts.length === 1 ? 'Post' : 'Posts'}
          </button>
        }
      >
        <IosInsetGroup title="Sort By">
          <div className="p-3 grid grid-cols-2 gap-1.5">
            {SORT_OPTIONS.map(opt => {
              const active = sortBy === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSortBy(opt.id)}
                  className={`px-3 py-2 min-h-[40px] sm:min-h-[36px] rounded-[10px] text-xs font-medium flex items-center justify-between gap-1.5 text-left transition-colors ${
                    active ? 'ios-btn-tinted font-semibold' : 'hover:bg-[var(--ios-fill)]'
                  }`}
                  style={
                    active
                      ? undefined
                      : {
                          backgroundColor: 'var(--ios-fill-secondary)',
                          color: 'var(--ios-label)',
                        }
                  }
                >
                  <span className="truncate">{opt.label}</span>
                  {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>
        </IosInsetGroup>

        <IosInsetGroup title="Quick Toggles">
          <IosListRow
            label="Favorites only"
            subtitle={`${stats.favorites.toLocaleString()} favorited`}
            icon={<Heart className={`w-4 h-4 ${favoritesOnly ? 'fill-current' : ''}`} style={{ color: 'var(--ios-red)' }} />}
            trailing={
              <IosSwitch
                checked={favoritesOnly}
                onChange={setFavoritesOnly}
                ariaLabel="Favorites only"
              />
            }
          />
          <IosListRow
            label="Reels only"
            subtitle={`${stats.video.toLocaleString()} videos & reels`}
            icon={<Play className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />}
            trailing={
              <IosSwitch
                checked={reelsOnly || filterType === 'video'}
                onChange={checked => {
                  setReelsOnly(checked);
                  if (!checked && filterType === 'video') {
                    setFilterType('all');
                  }
                }}
                ariaLabel="Reels only"
              />
            }
          />
          {!offlineOnlyMode && (
            <IosListRow
              label="Offline Ready only"
              subtitle={`${stats.offlineReady.toLocaleString()} cached locally`}
              icon={<HardDrive className="w-4 h-4" style={{ color: 'var(--ios-green)' }} />}
              trailing={
                <IosSwitch
                  checked={cachedOnly}
                  onChange={setCachedOnly}
                  ariaLabel="Offline Ready only"
                />
              }
            />
          )}
          <IosListRow
            label="Uncollected only"
            subtitle="Posts not assigned to any collection"
            icon={<FolderOpen className="w-4 h-4" style={{ color: 'var(--ios-orange)' }} />}
            trailing={
              <IosSwitch
                checked={uncollectedOnly}
                onChange={setUncollectedOnly}
                ariaLabel="Uncollected only"
              />
            }
          />
          <IosListRow
            label="Has notes only"
            subtitle="Posts with personal notes"
            icon={<FileText className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />}
            trailing={
              <IosSwitch
                checked={hasNotesOnly}
                onChange={setHasNotesOnly}
                ariaLabel="Has notes only"
              />
            }
          />
          <IosListRow
            label="Has tags only"
            subtitle="Posts with at least one tag"
            icon={<Tag className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />}
            trailing={
              <IosSwitch
                checked={hasTagsOnly}
                onChange={checked => {
                  setHasTagsOnly(checked);
                  if (checked) setUntaggedOnly(false);
                }}
                ariaLabel="Has tags only"
              />
            }
          />
          <IosListRow
            label="Untagged only"
            subtitle="Posts with no tags assigned yet"
            icon={<Hash className="w-4 h-4" style={{ color: 'var(--ios-orange)' }} />}
            trailing={
              <IosSwitch
                checked={untaggedOnly}
                onChange={checked => {
                  setUntaggedOnly(checked);
                  if (checked) setHasTagsOnly(false);
                }}
                ariaLabel="Untagged only"
              />
            }
          />
          <IosListRow
            label="Pinned / custom cover"
            subtitle="Protected from automatic cache cleanup"
            icon={<Pin className="w-4 h-4" style={{ color: 'var(--ios-secondary-label)' }} />}
            trailing={
              <IosSwitch
                checked={hasCustomCoverOnly}
                onChange={setHasCustomCoverOnly}
                ariaLabel="Pinned or custom cover only"
              />
            }
          />
        </IosInsetGroup>

        <IosInsetGroup title="Refine Library">
          <div className="px-4 py-3 space-y-1.5" style={{ borderColor: 'var(--ios-separator)' }}>
            <label className="block text-[11px] font-medium" style={{ color: 'var(--ios-tertiary-label)' }}>
              Collection
            </label>
            <select
              value={selectedCollection}
              onChange={e => setSelectedCollection(e.target.value)}
              className="ios-input w-full rounded-[10px] px-3 py-2 text-xs min-h-[44px] sm:min-h-[38px]"
            >
              <option value="all">All Collections</option>
              {collections.map(c => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>

          <div className="px-4 py-3 space-y-1.5" style={{ borderColor: 'var(--ios-separator)' }}>
            <label className="block text-[11px] font-medium" style={{ color: 'var(--ios-tertiary-label)' }}>
              Creator ({stats.authors.length})
            </label>
            {stats.authors.length > 15 && (
              <input
                type="search"
                value={authorSearch}
                onChange={e => setAuthorSearch(e.target.value)}
                placeholder="Search creators…"
                aria-label="Filter creator dropdown"
                className="ios-input w-full rounded-[10px] px-3 py-1.5 text-xs min-h-[38px] sm:min-h-[32px]"
              />
            )}
            <select
              value={selectedAuthor}
              onChange={e => setSelectedAuthor(e.target.value)}
              className="ios-input w-full rounded-[10px] px-3 py-2 text-xs min-h-[44px] sm:min-h-[38px]"
            >
              <option value="all">
                {authorSearch.trim()
                  ? `All Creators (${filteredAuthors.length} matching)`
                  : `All Creators (${stats.authors.length})`}
              </option>
              {selectedAuthor !== 'all' && !filteredAuthors.some(a => a.name === selectedAuthor) && (
                <option value={selectedAuthor}>@{selectedAuthor}</option>
              )}
              {filteredAuthors.map(a => (
                <option key={a.name} value={a.name}>@{a.name} ({a.count})</option>
              ))}
            </select>
          </div>

          <div className="px-4 py-3 space-y-1.5" style={{ borderColor: 'var(--ios-separator)' }}>
            <label className="block text-[11px] font-medium" style={{ color: 'var(--ios-tertiary-label)' }}>
              Tag ({stats.tags.length})
            </label>
            {stats.tags.length > 15 && (
              <input
                type="search"
                value={tagSearch}
                onChange={e => setTagSearch(e.target.value)}
                placeholder="Search tags…"
                aria-label="Filter tag dropdown"
                className="ios-input w-full rounded-[10px] px-3 py-1.5 text-xs min-h-[38px] sm:min-h-[32px]"
              />
            )}
            <select
              value={selectedTag}
              onChange={e => setSelectedTag(e.target.value)}
              className="ios-input w-full rounded-[10px] px-3 py-2 text-xs min-h-[44px] sm:min-h-[38px]"
            >
              <option value="all">
                {tagSearch.trim()
                  ? `All Tags (${filteredTags.length} matching)`
                  : `All Tags (${stats.tags.length})`}
              </option>
              {selectedTag !== 'all' && !filteredTags.some(t => t.name === selectedTag) && (
                <option value={selectedTag}>#{selectedTag}</option>
              )}
              {filteredTags.map(t => (
                <option key={t.name} value={t.name}>#{t.name} ({t.count})</option>
              ))}
            </select>
          </div>

          <div className="px-4 py-3 space-y-1.5" style={{ borderColor: 'var(--ios-separator)' }}>
            <label className="block text-[11px] font-medium" style={{ color: 'var(--ios-tertiary-label)' }}>
              Carousel Slides
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {SLIDE_PRESETS.map(preset => {
                const active = (minSlides || 0) === preset.value;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => {
                      setMinSlides(preset.value);
                      if (preset.value > 1 && filterType !== 'all' && filterType !== 'carousel') {
                        setFilterType('carousel');
                      }
                    }}
                    className={`py-2 min-h-[40px] sm:min-h-[34px] rounded-[9px] text-xs font-semibold transition-colors ${
                      active ? 'ios-btn-tinted' : 'ios-btn-secondary'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="px-4 py-3 space-y-1.5" style={{ borderColor: 'var(--ios-separator)' }}>
            <label className="block text-[11px] font-medium" style={{ color: 'var(--ios-tertiary-label)' }}>
              Preview Availability
            </label>
            <select
              value={mediaStatusFilter}
              onChange={e => setMediaStatusFilter(e.target.value as 'all' | MediaCacheStatus)}
              className="ios-input w-full rounded-[10px] px-3 py-2 text-xs min-h-[44px] sm:min-h-[38px]"
            >
              <option value="all">All Posts</option>
              <option value="cached">Saved offline</option>
              <option value="pending">Queued</option>
              <option value="downloading">Fetching preview</option>
              <option value="failed">Needs retry</option>
              <option value="not_available">Unavailable on Instagram</option>
            </select>
          </div>

          <div className="px-4 py-3 space-y-1.5" style={{ borderColor: 'var(--ios-separator)' }}>
            <label className="block text-[11px] font-medium" style={{ color: 'var(--ios-tertiary-label)' }}>
              Action Status
            </label>
            <select
              value={actionStatusFilter}
              onChange={e =>
                setActionStatusFilter(
                  e.target.value as 'all' | 'to_try' | 'tried' | 'reference' | 'archived'
                )
              }
              className="ios-input w-full rounded-[10px] px-3 py-2 text-xs min-h-[44px] sm:min-h-[38px]"
            >
              <option value="all">Any Status</option>
              <option value="to_try">To try</option>
              <option value="tried">Tried</option>
              <option value="reference">Reference</option>
              <option value="archived">Archived</option>
            </select>
          </div>

          <div className="px-4 py-3 space-y-2" style={{ borderColor: 'var(--ios-separator)' }}>
            <label className="block text-[11px] font-medium" style={{ color: 'var(--ios-tertiary-label)' }}>
              Saved Date Range
            </label>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'any', label: 'Any' },
                  { id: 'today', label: 'Today' },
                  { id: '7d', label: 'Last 7d' },
                  { id: '30d', label: 'Last 30d' },
                  { id: 'year', label: 'This year' },
                ] as const
              ).map(p => {
                const range = p.id === 'any' ? { from: '', to: '' } : getDatePresetRange(p.id);
                const active = dateFrom === range.from && dateTo === range.to;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setDateFrom(range.from);
                      setDateTo(range.to);
                    }}
                    className={`px-2.5 py-1.5 min-h-[34px] sm:min-h-[28px] rounded-[8px] text-[11.5px] font-semibold transition-colors ${
                      active ? 'ios-btn-tinted' : 'ios-btn-secondary'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={dateFrom}
                onChange={e => setDateFrom(e.target.value)}
                className="ios-input w-full rounded-[10px] px-2.5 py-2 text-xs min-h-[44px] sm:min-h-[38px]"
                aria-label="Date from"
              />
              <input
                type="date"
                value={dateTo}
                onChange={e => setDateTo(e.target.value)}
                className="ios-input w-full rounded-[10px] px-2.5 py-2 text-xs min-h-[44px] sm:min-h-[38px]"
                aria-label="Date to"
              />
            </div>
          </div>
        </IosInsetGroup>
      </IosSheet>

      <ScrollToTopButton hasBottomBar={selectedIdsList.length > 0} />

      <BulkActionBar
        selectedIds={selectedIdsList}
        totalVisibleCount={filteredPosts.length}
        collections={collections}
        onSelectAll={() => setSelectedIds(new Set(filteredPosts.map(p => p.id)))}
        onInvertSelection={handleInvertSelection}
        onClearSelection={clearSelection}
        onBulkAddToCollection={colId => {
          onBulkAddToCollection?.(colId, selectedIdsList);
          clearSelection();
        }}
        onBulkAddTags={tags => {
          onBulkAddTags?.(selectedIdsList, tags);
          clearSelection();
        }}
        onBulkFavorite={() => {
          onBulkFavorite?.(selectedIdsList);
          clearSelection();
        }}
        onBulkPin={
          onBulkPin
            ? () => {
                onBulkPin(selectedIdsList);
                clearSelection();
              }
            : undefined
        }
        onBulkExport={
          onBulkExport
            ? () => {
                onBulkExport(selectedIdsList);
                clearSelection();
              }
            : undefined
        }
        onBulkDelete={() => {
          onBulkDelete?.(selectedIdsList);
          clearSelection();
        }}
      />
    </div>
  );
};
