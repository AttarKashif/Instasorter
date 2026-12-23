import React, { useState, useMemo, useDeferredValue } from 'react';
import {
  Post,
  Collection,
  PostFilterType,
  LayoutMode,
  SearchFilters,
  MediaCacheStatus,
  SmartCollectionRules,
} from '../../types';
import { BookmarkSearchIndex } from '../../search/searchIndex';
import { VirtualizedBookmarkFeed } from '../../components/ui/VirtualizedBookmarkFeed';
import { BulkActionBar } from '../../components/ui/BulkActionBar';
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
  Sparkles,
  FileText,
  FolderOpen,
  Pin,
  Inbox,
  BookmarkPlus,
  MoreHorizontal,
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
  onOpenRediscover?: () => void;
  externalTag?: string | null;
  onConsumeExternalTag?: () => void;
  defaultLayout?: LayoutMode;
  inspectedPostId?: string | null;
  unsortedCount?: number;
  onOpenTriage?: () => void;
  onOpenResurface?: () => void;
  onSaveSmartCollection?: (name: string, rules: SmartCollectionRules) => void;
  onOpenBulkImporter: () => void;
  onOpenMediaQueue: () => void;
  onQuickAddUrl?: () => void;
}

const SORT_OPTIONS: { id: NonNullable<SearchFilters['sortBy']>; label: string }[] = [
  { id: 'recently_added', label: 'Recently Added' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'author', label: 'Alphabetical by Author' },
  { id: 'recent_access', label: 'Recently Viewed' },
  { id: 'newest', label: 'Newest on Instagram' },
];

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
  defaultLayout = 'grid',
  inspectedPostId,
  unsortedCount = 0,
  onOpenTriage,
  onOpenResurface,
  onSaveSmartCollection,
  onOpenBulkImporter,
  onQuickAddUrl,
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
  const [hasCustomCoverOnly, setHasCustomCoverOnly] = useState(false);
  const [actionStatusFilter, setActionStatusFilter] = useState<
    'all' | 'to_try' | 'tried' | 'reference' | 'archived'
  >('all');
  const [mediaStatusFilter, setMediaStatusFilter] = useState<'all' | MediaCacheStatus>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState<NonNullable<SearchFilters['sortBy']>>('recently_added');
  const [showFilterSheet, setShowFilterSheet] = useState(false);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(defaultLayout);
  const [showViewMenu, setShowViewMenu] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [savingSmart, setSavingSmart] = useState(false);
  const [smartName, setSmartName] = useState('');

  React.useEffect(() => {
    setLayoutMode(defaultLayout);
  }, [defaultLayout]);

  React.useEffect(() => {
    if (externalTag) {
      setSelectedTag(externalTag.replace(/^#+/, '').toLowerCase());
      onConsumeExternalTag?.();
    }
  }, [externalTag, onConsumeExternalTag]);

  React.useEffect(() => {
    if (!showViewMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShowViewMenu(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showViewMenu]);

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const stats = searchIndex.getStats();

  const filteredPosts = useMemo(() => {
    return searchIndex.query({
      query: deferredSearchQuery,
      mediaType: filterType,
      collectionId: selectedCollection,
      author: selectedAuthor,
      tag: selectedTag,
      favoritesOnly,
      reelsOnly,
      offlineOnly: offlineOnlyMode || cachedOnly,
      uncollectedOnly,
      hasNotesOnly,
      hasCustomCoverOnly,
      actionStatus: actionStatusFilter,
      mediaStatus: mediaStatusFilter,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      sortBy,
    });
  }, [
    posts,
    searchIndex,
    deferredSearchQuery,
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
    hasCustomCoverOnly,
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
    (hasCustomCoverOnly ? 1 : 0) +
    (actionStatusFilter !== 'all' ? 1 : 0) +
    (mediaStatusFilter !== 'all' ? 1 : 0) +
    (dateFrom !== '' || dateTo !== '' ? 1 : 0) +
    (sortBy !== 'recently_added' ? 1 : 0);

  const hasActiveFilters =
    filterType !== 'all' || searchQuery.trim() !== '' || sheetFilterCount > 0;

  const resetFilters = () => {
    setSearchQuery('');
    setFilterType('all');
    setSelectedCollection('all');
    setSelectedAuthor('all');
    setSelectedTag('all');
    setFavoritesOnly(false);
    setReelsOnly(false);
    setCachedOnly(false);
    setUncollectedOnly(false);
    setHasNotesOnly(false);
    setHasCustomCoverOnly(false);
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

  const toggleSelectId = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
    setSelectionMode(false);
  };

  const handleTagClick = (tag: string) => {
    const clean = tag.replace(/^#+/, '').toLowerCase();
    setSelectedTag(prev => (prev === clean ? 'all' : clean));
  };

  return (
    <div className="space-y-3.5">
      {/* Mobile-only clean Browse sub-tabs (All · Offline · Creators live in the desktop sidebar) */}
      <div
        className="lg:hidden flex items-center gap-5 border-b px-1 text-[13px]"
        style={{ borderColor: 'var(--ios-separator)' }}
      >
        {(
          [
            { id: 'all', label: 'All Posts', active: !offlineOnlyMode },
            { id: 'offline', label: 'Offline', active: offlineOnlyMode },
            { id: 'creators', label: 'Creators', active: false },
          ] as const
        ).map(tab => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              if (onChangeScope) {
                onChangeScope(tab.id);
              } else if (tab.id === 'creators' && onOpenCreatorView) {
                onOpenCreatorView();
              }
            }}
            className="pb-2.5 -mb-px font-medium transition-colors whitespace-nowrap shrink-0 border-b-2"
            style={{
              borderColor: tab.active ? 'var(--ios-blue)' : 'transparent',
              color: tab.active ? 'var(--ios-label)' : 'var(--ios-tertiary-label)',
              fontWeight: tab.active ? 600 : 500,
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Calm Single-Row Search & Action Bar */}
      <div className="flex items-center gap-2">
        <IosSearchBar
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search captions, @creators, #tags"
          className="flex-1 min-w-0"
        />

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="filter-sort-button"
            onClick={() => setShowFilterSheet(true)}
            className={`px-3 min-h-[40px] sm:min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              sheetFilterCount > 0 ? 'ios-btn-tinted' : 'ios-btn-secondary'
            }`}
            aria-label="Open sort and filter options"
            aria-haspopup="dialog"
            aria-expanded={showFilterSheet}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Filter</span>
            {sheetFilterCount > 0 && (
              <span className="font-mono tabular-nums">({sheetFilterCount})</span>
            )}
          </button>

          {selectionMode ? (
            <button
              type="button"
              onClick={clearSelection}
              className="ios-btn-tinted px-3 min-h-[40px] sm:min-h-[38px] rounded-[10px] text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Done
            </button>
          ) : (
            <div className="relative">
              <button
                type="button"
                data-testid="home-actions-menu-button"
                onClick={() => setShowViewMenu(prev => !prev)}
                className="relative ios-btn-secondary w-10 h-10 sm:w-9 sm:h-9 rounded-[10px] flex items-center justify-center shrink-0"
                aria-label="Layout, organize, and library options"
                aria-haspopup="menu"
                aria-expanded={showViewMenu}
                title="More options"
              >
                <MoreHorizontal className="w-4 h-4" />
                {unsortedCount > 0 && !showViewMenu && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: 'var(--ios-blue)' }}
                  />
                )}
              </button>

              {showViewMenu && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setShowViewMenu(false)}
                  />
                  <div
                    role="menu"
                    aria-label="Layout, organize, and library options"
                    className="ios-glass absolute right-0 top-11 w-60 rounded-[14px] py-1.5 z-40 animate-popover-in"
                    style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
                  >
                    {/* Layout */}
                    <div
                      role="presentation"
                      className="px-3 pt-1 pb-1 text-[10.5px] font-semibold uppercase tracking-wider"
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
                          setShowViewMenu(false);
                        }}
                        className="w-full px-3 min-h-[38px] text-left text-xs font-medium flex items-center justify-between gap-2 hover:bg-[var(--ios-fill)]"
                        style={{ color: 'var(--ios-label)' }}
                      >
                        <span className="flex items-center gap-2">
                          {opt.icon}
                          <span>{opt.label}</span>
                        </span>
                        {layoutMode === opt.id && (
                          <Check className="w-3.5 h-3.5" style={{ color: 'var(--ios-blue)' }} />
                        )}
                      </button>
                    ))}

                    {/* Organize */}
                    <div
                      className="my-1.5 border-t"
                      style={{ borderColor: 'var(--ios-separator)' }}
                    />
                    <div
                      role="presentation"
                      className="px-3 pt-0.5 pb-1 text-[10.5px] font-semibold uppercase tracking-wider"
                      style={{ color: 'var(--ios-tertiary-label)' }}
                    >
                      Organize
                    </div>

                    {onOpenTriage && unsortedCount > 0 && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowViewMenu(false);
                          onOpenTriage();
                        }}
                        className="w-full px-3 min-h-[38px] text-left text-xs font-medium flex items-center justify-between gap-2 hover:bg-[var(--ios-fill)]"
                        style={{ color: 'var(--ios-label)' }}
                      >
                        <span className="flex items-center gap-2">
                          <Inbox className="w-3.5 h-3.5" style={{ color: 'var(--ios-blue)' }} />
                          <span>Triage inbox</span>
                        </span>
                        <span
                          className="text-[11px] font-mono font-semibold tabular-nums"
                          style={{ color: 'var(--ios-blue)' }}
                        >
                          {unsortedCount}
                        </span>
                      </button>
                    )}

                    {onOpenResurface && posts.length >= 4 && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowViewMenu(false);
                          onOpenResurface();
                        }}
                        className="w-full px-3 min-h-[38px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                        style={{ color: 'var(--ios-label)' }}
                      >
                        <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--ios-blue)' }} />
                        <span>Weekly deck</span>
                      </button>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setSelectionMode(true);
                        setShowViewMenu(false);
                      }}
                      className="w-full px-3 min-h-[38px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                      <span>Select multiple</span>
                    </button>

                    {/* Library */}
                    {(onOpenTagManager || (hasActiveFilters && onSaveSmartCollection)) && (
                      <>
                        <div
                          className="my-1.5 border-t"
                          style={{ borderColor: 'var(--ios-separator)' }}
                        />
                        <div
                          role="presentation"
                          className="px-3 pt-0.5 pb-1 text-[10.5px] font-semibold uppercase tracking-wider"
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
                            className="w-full px-3 min-h-[38px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                            style={{ color: 'var(--ios-blue)' }}
                          >
                            <BookmarkPlus className="w-3.5 h-3.5" />
                            <span>Save smart filter</span>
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
                            className="w-full px-3 min-h-[38px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                            style={{ color: 'var(--ios-label)' }}
                          >
                            <Hash className="w-3.5 h-3.5" />
                            <span>Manage tags</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Instagram-style Underline Media Type Tabs */}
      <div
        className="flex items-center gap-5 sm:gap-6 border-b overflow-x-auto no-scrollbar"
        style={{ borderColor: 'var(--ios-separator)' }}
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
              className="flex items-center gap-1.5 pb-2.5 pt-1 -mb-px text-[13px] whitespace-nowrap border-b-2 transition-colors min-h-[38px] shrink-0"
              style={{
                borderColor: active ? 'var(--ios-label)' : 'transparent',
                color: active ? 'var(--ios-label)' : 'var(--ios-tertiary-label)',
                fontWeight: active ? 600 : 500,
              }}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Quiet Unboxed Summary Row */}
      {(hasActiveFilters || filteredPosts.length > 0) && (
        <div className="space-y-2">
          <div
            className="flex items-center justify-between gap-4 px-1 text-[12px]"
            style={{ color: 'var(--ios-tertiary-label)' }}
          >
            <span className="tabular-nums truncate">
              {filteredPosts.length.toLocaleString()} {filteredPosts.length === 1 ? 'post' : 'posts'}
              {stats.offlineReady > 0 && !offlineOnlyMode
                ? ` · ${stats.offlineReady.toLocaleString()} offline`
                : ''}
              {selectedTag !== 'all' ? ` · #${selectedTag}` : ''}
            </span>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 font-medium hover:underline whitespace-nowrap shrink-0"
                style={{ color: 'var(--ios-blue)' }}
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            )}
          </div>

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
                  actionStatus: actionStatusFilter !== 'all' ? actionStatusFilter : undefined,
                  mediaStatus: mediaStatusFilter !== 'all' ? mediaStatusFilter : undefined,
                  dateFrom: dateFrom || undefined,
                  dateTo: dateTo || undefined,
                  sortBy,
                });
                setSmartName('');
                setSavingSmart(false);
              }}
              className="ios-card rounded-[12px] px-3 py-2 flex items-center gap-2 animate-view-enter"
            >
              <input
                type="text"
                autoFocus
                value={smartName}
                onChange={e => setSmartName(e.target.value)}
                placeholder="Name this smart collection (e.g., Favorite Reels)"
                className="ios-input flex-1 min-w-0 rounded-[8px] px-2.5 py-1.5 text-xs focus:outline-none"
              />
              <button
                type="submit"
                disabled={!smartName.trim()}
                className="ios-btn-primary px-3 py-1.5 rounded-[8px] text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setSavingSmart(false)}
                className="ios-btn-secondary px-2.5 py-1.5 rounded-[8px] text-xs font-medium whitespace-nowrap"
              >
                Cancel
              </button>
            </form>
          )}
        </div>
      )}

      {/* Calm 1-Line Background Preview Progress Strip */}
      {(mediaSnapshot.isRateLimited || mediaSnapshot.isProcessing || mediaSnapshot.downloading > 0) && (
        <div
          className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-[14px] text-xs border animate-view-enter"
          style={{
            backgroundColor: mediaSnapshot.isRateLimited ? 'var(--ios-orange-tint)' : 'var(--ios-surface-solid)',
            borderColor: 'var(--ios-separator)',
            color: mediaSnapshot.isRateLimited ? 'var(--ios-orange)' : 'var(--ios-secondary-label)',
          }}
        >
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
          onToggleFavorite={onToggleFavorite}
          onDelete={onDelete}
          onUpdateCollections={onUpdateCollections}
          onSelectPost={post => onSelectPost(post, filteredPosts, searchQuery)}
          onSelectCreator={onSelectCreator}
          onRefreshPost={onRefreshPost}
          onRecheckCachedMedia={onRecheckCachedMedia}
          highlightQuery={searchQuery}
          onTagClick={handleTagClick}
          selectionMode={selectionMode}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelectId}
          inspectedPostId={inspectedPostId}
        />
      ) : (
        <div className="ios-grouped text-center py-14 sm:py-16 px-5 space-y-3.5">
          {offlineOnlyMode ? (
            <WifiOff className="w-9 h-9 mx-auto" style={{ color: 'var(--ios-tertiary-label)' }} />
          ) : (
            <Search className="w-9 h-9 mx-auto" style={{ color: 'var(--ios-tertiary-label)' }} />
          )}
          <h3 className="ios-display text-base font-semibold" style={{ color: 'var(--ios-label)' }}>
            {offlineOnlyMode
              ? 'No posts saved offline yet'
              : posts.length === 0
              ? 'Your library is empty'
              : 'No posts match your search'}
          </h3>
          <p className="text-xs sm:text-[13px] max-w-sm mx-auto leading-relaxed" style={{ color: 'var(--ios-secondary-label)' }}>
            {offlineOnlyMode
              ? 'Save links or import your Instagram export to browse your favorite posts offline.'
              : posts.length === 0
              ? 'Paste any public Instagram post or reel link, or import your saved export file to start building your private library.'
              : 'Try adjusting your filters or import more saved posts.'}
          </p>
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
                onClick={resetFilters}
                className="ios-btn-secondary px-4 py-2 min-h-[44px] sm:min-h-[38px] rounded-[10px] text-xs font-semibold"
              >
                Reset Filters
              </button>
            )}
            <button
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
          {SORT_OPTIONS.map(opt => {
            const active = sortBy === opt.id;
            return (
              <IosListRow
                key={opt.id}
                label={opt.label}
                active={active}
                onClick={() => setSortBy(opt.id)}
                trailing={
                  active ? (
                    <Check className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />
                  ) : null
                }
              />
            );
          })}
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
              Creator
            </label>
            <select
              value={selectedAuthor}
              onChange={e => setSelectedAuthor(e.target.value)}
              className="ios-input w-full rounded-[10px] px-3 py-2 text-xs min-h-[44px] sm:min-h-[38px]"
            >
              <option value="all">All Creators ({stats.authors.length})</option>
              {stats.authors.slice(0, 150).map(a => (
                <option key={a.name} value={a.name}>@{a.name} ({a.count})</option>
              ))}
            </select>
          </div>

          <div className="px-4 py-3 space-y-1.5" style={{ borderColor: 'var(--ios-separator)' }}>
            <label className="block text-[11px] font-medium" style={{ color: 'var(--ios-tertiary-label)' }}>
              Tag
            </label>
            <select
              value={selectedTag}
              onChange={e => setSelectedTag(e.target.value)}
              className="ios-input w-full rounded-[10px] px-3 py-2 text-xs min-h-[44px] sm:min-h-[38px]"
            >
              <option value="all">All Tags ({stats.tags.length})</option>
              {stats.tags.slice(0, 150).map(t => (
                <option key={t.name} value={t.name}>#{t.name} ({t.count})</option>
              ))}
            </select>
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

          <div className="px-4 py-3 space-y-1.5" style={{ borderColor: 'var(--ios-separator)' }}>
            <label className="block text-[11px] font-medium" style={{ color: 'var(--ios-tertiary-label)' }}>
              Saved Date Range
            </label>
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

      <BulkActionBar
        selectedIds={Array.from(selectedIds)}
        totalVisibleCount={filteredPosts.length}
        collections={collections}
        onSelectAll={() => setSelectedIds(new Set(filteredPosts.map(p => p.id)))}
        onClearSelection={clearSelection}
        onBulkAddToCollection={colId => {
          onBulkAddToCollection?.(colId, Array.from(selectedIds));
          clearSelection();
        }}
        onBulkAddTags={tags => {
          onBulkAddTags?.(Array.from(selectedIds), tags);
          clearSelection();
        }}
        onBulkFavorite={() => {
          onBulkFavorite?.(Array.from(selectedIds));
          clearSelection();
        }}
        onBulkPin={
          onBulkPin
            ? () => {
                onBulkPin(Array.from(selectedIds));
                clearSelection();
              }
            : undefined
        }
        onBulkExport={
          onBulkExport
            ? () => {
                onBulkExport(Array.from(selectedIds));
                clearSelection();
              }
            : undefined
        }
        onBulkDelete={() => {
          onBulkDelete?.(Array.from(selectedIds));
          clearSelection();
        }}
      />
    </div>
  );
};
