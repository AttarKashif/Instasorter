import React, { useState, useMemo } from 'react';
import { motion } from 'framer-motion';
import { Collection, Post, PostFilterType, LayoutMode, SmartCollection, SmartCollectionRules } from '../../types';
import { VirtualizedBookmarkFeed } from '../../components/ui/VirtualizedBookmarkFeed';
import { getViewportStaggerIndex, staggerItemVariants } from '../../utils/motion';
import {
  SMART_COLLECTION_TEMPLATES,
  describeSmartRules,
  evaluateSmartCollection,
} from '../../utils/smartCollections';
import { InstagramImage } from '../../components/ui/InstagramImage';
import { CreatorAvatar } from '../../components/ui/CreatorAvatar';
import {
  SortableCollectionGrid,
  SortableCollectionTile,
} from '../../components/ui/SortableCollectionGrid';
import {
  getPostDisplayUrl,
  isPostSinglePic,
  isPostCarousel,
  isPostVideo,
} from '../../utils/instagram';
import { PullToRefreshResult } from '../../components/ios/PullToRefresh';
import { IosSheet } from '../../components/ios/IosSheet';
import { IosSwitch } from '../../components/ios/IosInsetGroup';
import { isPostDragEvent, readDraggedPostIds } from '../../utils/dragDrop';
import {
  Bookmark,
  Folder,
  FolderPlus,
  Plus,
  Trash2,
  ChevronLeft,
  Grid3X3,
  Rows3,
  Image,
  Layers,
  Play,
  Check,
  Pin,
  Pencil,
  Upload,
  MoreHorizontal,
  Sparkles,
  Search,
  GitMerge,
  Film,
  BookOpen,
  X,
  Users,
  Wand2,
} from 'lucide-react';

const COL_DRAG_MIME = 'application/x-instasorter-col';

interface CollectionsViewProps {
  collections: Collection[];
  posts: Post[];
  onAddCollection: (
    name: string,
    description: string,
    initialPostIds?: string[],
    parentId?: string
  ) => Promise<Collection> | Collection | void;
  onAssignPostsToCollection?: (collectionId: string, postIds: string[]) => Promise<void> | void;
  onUpdateCollection?: (updated: Collection) => Promise<void> | void;
  onReorderCollections?: (orderedIds: string[]) => Promise<void> | void;
  onDeleteCollection: (id: string) => void;
  onMergeCollection?: (sourceId: string, targetId: string) => Promise<void> | void;
  onSplitReelsCollection?: (collectionId: string) => Promise<void> | void;
  onConvertToSmartCollection?: (collection: Collection) => Promise<void> | void;
  onExportLookbook?: (collection: Collection, collectionPosts: Post[]) => Promise<void> | void;
  onOpenReelsFeed?: (contextPosts: Post[], label: string) => void;
  smartCollections?: SmartCollection[];
  onSaveSmartCollection?: (name: string, rules: SmartCollectionRules) => Promise<void> | void;
  onDeleteSmartCollection?: (id: string) => void;
  onOpenAutoRules?: () => void;
  onToggleFavorite: (id: string) => void;
  onDeletePost: (id: string) => void;
  onUpdateCollections: (postId: string, collectionIds: string[]) => void;
  onUpdatePost?: (updated: Post) => void;
  onSelectPost: (post: Post, contextPosts?: Post[], highlightQuery?: string) => void;
  onSelectCreator?: (creatorUsername: string) => void;
  onRefreshPost?: (post: Post) => void;
  onRecheckCachedMedia?: (targetPostIds?: string[]) => Promise<PullToRefreshResult | void>;
  initialActiveCollectionId?: string | null;
  onConsumeInitialCollectionId?: () => void;
  inspectedPostId?: string | null;
}

type FolderTab = 'collections' | 'creators';

function getCollectionPreviewPosts(col: Collection, colPosts: Post[]): Post[] {
  if (col.coverPostIds && col.coverPostIds.length > 0) {
    const pinnedIdSet = new Set(col.coverPostIds);
    const foundById = new Map<string, Post>();
    const rest: Post[] = [];
    for (let i = 0; i < colPosts.length; i++) {
      const p = colPosts[i];
      if (pinnedIdSet.has(p.id)) {
        foundById.set(p.id, p);
      } else if (rest.length < 4) {
        rest.push(p);
      }
    }
    const pinned: Post[] = [];
    for (let i = 0; i < col.coverPostIds.length; i++) {
      const p = foundById.get(col.coverPostIds[i]);
      if (p) pinned.push(p);
    }
    return pinned.concat(rest).slice(0, 4);
  }
  return colPosts.slice(0, 4);
}

const CollageThumb = React.memo(function CollageThumb({
  previewPosts,
  coverImageUrl,
  className = 'rounded-[8px]',
}: {
  previewPosts: Post[];
  coverImageUrl?: string;
  className?: string;
}) {
  if (coverImageUrl) {
    return (
      <div
        className={`aspect-square w-full overflow-hidden border ${className}`}
        style={{
          backgroundColor: 'var(--ios-fill-secondary)',
          borderColor: 'var(--ios-separator)',
        }}
      >
        <img
          src={coverImageUrl}
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
          loading="lazy"
        />
      </div>
    );
  }

  if (previewPosts.length === 0) {
    return (
      <div
        className={`aspect-square w-full overflow-hidden border flex items-center justify-center ${className}`}
        style={{
          backgroundColor: 'var(--ios-fill-secondary)',
          borderColor: 'var(--ios-separator)',
        }}
      >
        <Bookmark
          className="w-7 h-7"
          strokeWidth={1.4}
          style={{ color: 'var(--ios-tertiary-label)' }}
        />
      </div>
    );
  }

  if (previewPosts.length === 1) {
    const p = previewPosts[0];
    return (
      <div
        className={`aspect-square w-full overflow-hidden border ${className}`}
        style={{
          backgroundColor: 'var(--ios-fill-secondary)',
          borderColor: 'var(--ios-separator)',
        }}
      >
        <InstagramImage
          postId={p.id}
          src={getPostDisplayUrl(p)}
          shortcode={p.shortcode}
          mediaStatus={p.mediaStatus}
          alt={p.caption || `@${p.creatorUsername}`}
          preferThumb
          className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
        />
      </div>
    );
  }

  const slots = [0, 1, 2, 3];
  return (
    <div
      className={`aspect-square w-full overflow-hidden border grid grid-cols-2 grid-rows-2 gap-[1.5px] ${className}`}
      style={{
        backgroundColor: 'var(--ios-separator)',
        borderColor: 'var(--ios-separator)',
      }}
    >
      {slots.map(idx => {
        const p = previewPosts[idx];
        if (!p) {
          return (
            <div
              key={idx}
              className="w-full h-full"
              style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
            />
          );
        }
        return (
          <div
            key={p.id}
            className="w-full h-full overflow-hidden"
            style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
          >
            <InstagramImage
              postId={p.id}
              src={getPostDisplayUrl(p)}
              shortcode={p.shortcode}
              mediaStatus={p.mediaStatus}
              alt={p.caption || `@${p.creatorUsername}`}
              preferThumb
              className="w-full h-full object-cover"
            />
          </div>
        );
      })}
    </div>
  );
});

const HighlightThumb = React.memo(function HighlightThumb({
  previewPosts,
  coverImageUrl,
  active,
}: {
  previewPosts: Post[];
  coverImageUrl?: string;
  active: boolean;
}) {
  const leadPost = previewPosts[0];
  return (
    <div
      className="w-[62px] h-[62px] sm:w-[68px] sm:h-[68px] rounded-full p-[2.5px] transition-colors shrink-0"
      style={{
        border: active ? '2px solid var(--ios-label)' : '1px solid var(--ios-separator-strong)',
      }}
    >
      <div
        className="w-full h-full rounded-full overflow-hidden flex items-center justify-center"
        style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
      >
        {coverImageUrl ? (
          <img
            src={coverImageUrl}
            alt=""
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
            loading="lazy"
          />
        ) : leadPost ? (
          <InstagramImage
            postId={leadPost.id}
            src={getPostDisplayUrl(leadPost)}
            shortcode={leadPost.shortcode}
            mediaStatus={leadPost.mediaStatus}
            alt={leadPost.caption || `@${leadPost.creatorUsername}`}
            preferThumb
            className="w-full h-full object-cover"
          />
        ) : (
          <Folder
            className="w-5 h-5"
            strokeWidth={1.5}
            style={{ color: 'var(--ios-tertiary-label)' }}
          />
        )}
      </div>
    </div>
  );
});

function resizeImageFileToDataUrl(file: File, maxSize = 640): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.onload = () => {
      const img = new window.Image();
      img.onerror = () => reject(new Error('Unsupported image format'));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

const IgSearchInput: React.FC<{
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  autoFocus?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  className?: string;
}> = ({ id, value, onChange, placeholder, autoFocus, onKeyDown, className = '' }) => (
  <div
    className={`relative flex items-center rounded-[8px] px-3 h-9 ${className}`}
    style={{ backgroundColor: 'var(--ios-fill)' }}
  >
    <Search
      className="w-4 h-4 shrink-0 mr-2"
      style={{ color: 'var(--ios-tertiary-label)' }}
      aria-hidden="true"
    />
    <input
      id={id}
      type="search"
      value={value}
      onChange={e => onChange(e.target.value)}
      autoFocus={autoFocus}
      placeholder={placeholder}
      onKeyDown={onKeyDown}
      className="w-full bg-transparent text-[14px] focus:outline-none placeholder:text-[var(--ios-tertiary-label)]"
      style={{ color: 'var(--ios-label)' }}
    />
    {value && (
      <button
        type="button"
        onClick={() => onChange('')}
        aria-label="Clear search"
        className="ml-1.5 w-5 h-5 rounded-full flex items-center justify-center shrink-0 hover:opacity-80"
        style={{
          backgroundColor: 'var(--ios-tertiary-label)',
          color: 'var(--ios-bg)',
        }}
      >
        <X className="w-3 h-3" strokeWidth={2.5} />
      </button>
    )}
  </div>
);

interface MediaTabBarProps {
  filterType: PostFilterType;
  onChangeFilter: (next: PostFilterType) => void;
  layoutMode: LayoutMode;
  onChangeLayout: (next: LayoutMode) => void;
  totalCount: number;
  searchActive: boolean;
  onOpenSearch: () => void;
  searchExpanded: boolean;
  searchValue: string;
  onSearchChange: (v: string) => void;
  onCloseSearch: () => void;
  searchPlaceholder: string;
  searchId: string;
}

const IgMediaTabBar: React.FC<MediaTabBarProps> = ({
  filterType,
  onChangeFilter,
  layoutMode,
  onChangeLayout,
  totalCount,
  searchActive,
  onOpenSearch,
  searchExpanded,
  searchValue,
  onSearchChange,
  onCloseSearch,
  searchPlaceholder,
  searchId,
}) => {
  const tabs: { id: PostFilterType; label: string; icon: React.ReactNode }[] = [
    { id: 'all', label: 'All', icon: <Grid3X3 className="w-4 h-4" strokeWidth={filterType === 'all' ? 2.2 : 1.7} /> },
    { id: 'image', label: 'Photos', icon: <Image className="w-4 h-4" strokeWidth={filterType === 'image' ? 2.2 : 1.7} /> },
    { id: 'carousel', label: 'Carousels', icon: <Layers className="w-4 h-4" strokeWidth={filterType === 'carousel' ? 2.2 : 1.7} /> },
    { id: 'video', label: 'Reels', icon: <Film className="w-4 h-4" strokeWidth={filterType === 'video' ? 2.2 : 1.7} /> },
  ];

  if (searchExpanded) {
    return (
      <div
        className="flex items-center gap-2 px-3 sm:px-0 py-2 border-b animate-search-expand"
        style={{ borderColor: 'var(--ios-separator)' }}
      >
        <IgSearchInput
          id={searchId}
          value={searchValue}
          onChange={onSearchChange}
          autoFocus
          placeholder={searchPlaceholder}
          className="flex-1 min-w-0"
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onCloseSearch();
            }
          }}
        />
        <button
          type="button"
          onClick={onCloseSearch}
          className="px-2 min-h-[36px] text-[13px] font-semibold whitespace-nowrap shrink-0 hover:opacity-70"
          style={{ color: 'var(--ios-label)' }}
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div
      className="flex items-center justify-between gap-2 border-b"
      style={{ borderColor: 'var(--ios-separator)' }}
    >
      <div
        role="tablist"
        aria-label="Filter media type"
        className="flex items-center overflow-x-auto no-scrollbar flex-1 min-w-0"
      >
        {tabs.map(tab => {
          const active = filterType === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChangeFilter(tab.id)}
              className={`relative flex items-center justify-center gap-1.5 px-3 sm:px-4 min-h-[44px] text-[12px] whitespace-nowrap shrink-0 transition-colors ${
                active ? 'font-semibold tab-underline-active' : 'font-normal hover:opacity-80'
              }`}
              style={{
                color: active ? 'var(--ios-label)' : 'var(--ios-secondary-label)',
              }}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.id === 'all' && totalCount > 0 && (
                <span
                  className="text-[11px] tabular-nums hidden sm:inline"
                  style={{ color: active ? 'var(--ios-secondary-label)' : 'var(--ios-tertiary-label)' }}
                >
                  {totalCount.toLocaleString()}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex items-center shrink-0 pr-2 sm:pr-0">
        <button
          type="button"
          onClick={onOpenSearch}
          aria-label={searchActive ? 'Edit search' : searchPlaceholder}
          className="relative w-10 h-10 sm:w-9 sm:h-9 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
          style={{ color: searchActive ? 'var(--ios-blue)' : 'var(--ios-label)' }}
        >
          <Search className="w-[17px] h-[17px]" strokeWidth={searchActive ? 2.4 : 1.8} />
        </button>
        <button
          type="button"
          onClick={() => onChangeLayout(layoutMode === 'grid' ? 'list' : 'grid')}
          aria-label={layoutMode === 'grid' ? 'Switch to feed view' : 'Switch to grid view'}
          title={layoutMode === 'grid' ? 'Feed view' : 'Grid view'}
          className="w-10 h-10 sm:w-9 sm:h-9 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
          style={{ color: 'var(--ios-label)' }}
        >
          {layoutMode === 'grid' ? (
            <Rows3 className="w-[17px] h-[17px]" strokeWidth={1.8} />
          ) : (
            <Grid3X3 className="w-[17px] h-[17px]" strokeWidth={1.8} />
          )}
        </button>
      </div>
    </div>
  );
};

export const CollectionsView: React.FC<CollectionsViewProps> = ({
  collections,
  posts,
  onAddCollection,
  onAssignPostsToCollection,
  onUpdateCollection,
  onReorderCollections,
  onDeleteCollection,
  onMergeCollection,
  onSplitReelsCollection,
  onConvertToSmartCollection,
  onExportLookbook,
  onOpenReelsFeed,
  smartCollections = [],
  onSaveSmartCollection,
  onDeleteSmartCollection,
  onOpenAutoRules,
  onToggleFavorite,
  onDeletePost,
  onUpdateCollections,
  onUpdatePost,
  onSelectPost,
  onSelectCreator,
  onRefreshPost,
  onRecheckCachedMedia,
  initialActiveCollectionId,
  onConsumeInitialCollectionId,
  inspectedPostId,
}) => {
  const [folderTab, setFolderTab] = useState<FolderTab>('collections');
  const [overviewSearch, setOverviewSearch] = useState('');
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [activeSmartId, setActiveSmartId] = useState<string | null>(null);

  React.useEffect(() => {
    if (initialActiveCollectionId) {
      setFolderTab('collections');
      setActiveCollectionId(initialActiveCollectionId);
      setActiveSmartId(null);
      setActiveCreatorUsername(null);
      setActiveCreatorCollectionId(null);
      onConsumeInitialCollectionId?.();
    }
  }, [initialActiveCollectionId, onConsumeInitialCollectionId]);

  const [activeCreatorUsername, setActiveCreatorUsername] = useState<string | null>(null);
  const [activeCreatorCollectionId, setActiveCreatorCollectionId] = useState<string | null>(null);

  // Track collections created directly inside a creator folder so even 0-item ones stay visible
  const [creatorFolderCollectionIds, setCreatorFolderCollectionIds] = useState<
    Record<string, string[]>
  >({});

  const [layoutMode, setLayoutMode] = useState<LayoutMode>('grid');
  const [localFocusPostId, setLocalFocusPostId] = useState<string | null>(null);
  const [showNewModal, setShowNewModal] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [newColDesc, setNewColDesc] = useState('');
  const [includeCreatorPostsOnCreate, setIncludeCreatorPostsOnCreate] = useState(true);
  const [showAssignMenu, setShowAssignMenu] = useState(false);

  // Edit collection (rename, pin, parent folder, custom cover image)
  const [editingCollection, setEditingCollection] = useState<Collection | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editPinned, setEditPinned] = useState(false);
  const [editParentId, setEditParentId] = useState<string>('');
  const [editCoverUrl, setEditCoverUrl] = useState<string | undefined>(undefined);
  const [editCoverPostIds, setEditCoverPostIds] = useState<string[]>([]);
  const [editCoverError, setEditCoverError] = useState<string | null>(null);
  const [showQuickAddPicker, setShowQuickAddPicker] = useState(false);
  const [quickAddSearch, setQuickAddSearch] = useState('');
  const [dropTargetColId, setDropTargetColId] = useState<string | null>(null);
  const [openColMenuId, setOpenColMenuId] = useState<string | null>(null);
  const [showActiveColMenu, setShowActiveColMenu] = useState(false);
  const [showMergePicker, setShowMergePicker] = useState(false);
  const [exportingLookbook, setExportingLookbook] = useState(false);

  const [collectionSearch, setCollectionSearch] = useState('');
  const [filterType, setFilterType] = useState<PostFilterType>('all');
  const [overviewSearchExpanded, setOverviewSearchExpanded] = useState(false);
  const [colSearchExpanded, setColSearchExpanded] = useState(false);

  const postsByCollection = useMemo(() => {
    const map = new Map<string, Post[]>();
    for (const p of posts) {
      for (const cid of p.collectionIds || []) {
        let list = map.get(cid);
        if (!list) {
          list = [];
          map.set(cid, list);
        }
        list.push(p);
      }
    }
    return map;
  }, [posts]);

  const creatorFolders = useMemo(() => {
    const map = new Map<
      string,
      {
        username: string;
        fullName?: string;
        avatarUrl?: string;
        posts: Post[];
        collectionIds: Set<string>;
      }
    >();

    for (const p of posts) {
      const username = (p.creatorUsername || 'instagram_user').trim() || 'instagram_user';
      let entry = map.get(username);
      if (!entry) {
        entry = {
          username,
          fullName: p.creatorFullName,
          avatarUrl: p.creatorAvatarUrl,
          posts: [],
          collectionIds: new Set<string>(),
        };
        map.set(username, entry);
      }
      if (!entry.fullName && p.creatorFullName) {
        entry.fullName = p.creatorFullName;
      }
      if (!entry.avatarUrl && p.creatorAvatarUrl) {
        entry.avatarUrl = p.creatorAvatarUrl;
      }
      entry.posts.push(p);
      for (const cid of p.collectionIds || []) {
        entry.collectionIds.add(cid);
      }
    }

    for (const [username, extraIds] of Object.entries(creatorFolderCollectionIds)) {
      const entry = map.get(username);
      if (entry) {
        for (const cid of extraIds) {
          entry.collectionIds.add(cid);
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => b.posts.length - a.posts.length);
  }, [posts, creatorFolderCollectionIds]);

  const filteredOverviewCollections = useMemo(() => {
    const q = overviewSearch.trim().toLowerCase();
    const idSet = !q ? new Set(collections.map(c => c.id)) : null;
    const list = !q
      ? collections.filter(c => !c.parentId || !idSet!.has(c.parentId))
      : collections.filter(
          c =>
            c.name.toLowerCase().includes(q) ||
            (c.description && c.description.toLowerCase().includes(q))
        );
    return [...list].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      const aHas = typeof a.order === 'number';
      const bHas = typeof b.order === 'number';
      if (aHas && bHas && a.order !== b.order) return a.order! - b.order!;
      if (aHas !== bHas) return aHas ? -1 : 1;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
  }, [collections, overviewSearch]);

  const childCollectionsMap = useMemo(() => {
    const map = new Map<string, Collection[]>();
    for (const c of collections) {
      if (!c.parentId) continue;
      const arr = map.get(c.parentId) || [];
      arr.push(c);
      map.set(c.parentId, arr);
    }
    return map;
  }, [collections]);

  const activeSmartCollection = useMemo(
    () => (activeSmartId ? smartCollections.find(s => s.id === activeSmartId) || null : null),
    [smartCollections, activeSmartId]
  );

  const smartCollectionCounts = useMemo(() => {
    const map = new Map<string, Post[]>();
    for (const sc of smartCollections) {
      map.set(sc.id, evaluateSmartCollection(sc, posts));
    }
    return map;
  }, [smartCollections, posts]);

  const filteredCreatorFolders = useMemo(() => {
    const q = overviewSearch.trim().toLowerCase();
    const list = q
      ? creatorFolders.filter(
          f =>
            f.username.toLowerCase().includes(q) ||
            (f.fullName && f.fullName.toLowerCase().includes(q))
        )
      : creatorFolders;
    return list.slice(0, 120);
  }, [creatorFolders, overviewSearch]);

  const activeCollection = collections.find(c => c.id === activeCollectionId);
  const allCollectionPosts = useMemo(
    () => (activeCollectionId ? postsByCollection.get(activeCollectionId) || [] : []),
    [postsByCollection, activeCollectionId]
  );

  const activeCreatorFolder = useMemo(
    () =>
      activeCreatorUsername
        ? creatorFolders.find(f => f.username === activeCreatorUsername) || null
        : null,
    [creatorFolders, activeCreatorUsername]
  );

  const creatorCollectionsInFolder = useMemo(() => {
    if (!activeCreatorFolder) return [];
    const scopedIds = new Set<string>(
      creatorFolderCollectionIds[activeCreatorFolder.username] || []
    );
    const bucketMap = new Map<string, Post[]>();
    const creatorPosts = activeCreatorFolder.posts;
    for (let i = 0; i < creatorPosts.length; i++) {
      const p = creatorPosts[i];
      const cids = p.collectionIds;
      if (!cids) continue;
      for (let j = 0; j < cids.length; j++) {
        const cid = cids[j];
        let arr = bucketMap.get(cid);
        if (!arr) {
          arr = [];
          bucketMap.set(cid, arr);
        }
        arr.push(p);
      }
    }
    const out: { collection: Collection; posts: Post[] }[] = [];
    for (let i = 0; i < collections.length; i++) {
      const col = collections[i];
      const matchingPosts = bucketMap.get(col.id) || [];
      if (matchingPosts.length === 0 && !scopedIds.has(col.id)) continue;
      out.push({ collection: col, posts: matchingPosts });
    }
    return out;
  }, [activeCreatorFolder, collections, creatorFolderCollectionIds]);

  const activeBasePosts = useMemo(() => {
    if (activeSmartCollection) return smartCollectionCounts.get(activeSmartCollection.id) || [];
    if (activeCollectionId) return allCollectionPosts;
    if (activeCreatorFolder) {
      if (activeCreatorCollectionId) {
        return activeCreatorFolder.posts.filter(p =>
          p.collectionIds?.includes(activeCreatorCollectionId)
        );
      }
      return activeCreatorFolder.posts;
    }
    return [];
  }, [
    activeSmartCollection,
    smartCollectionCounts,
    activeCollectionId,
    allCollectionPosts,
    activeCreatorFolder,
    activeCreatorCollectionId,
  ]);

  const visiblePosts = useMemo(() => {
    const q = collectionSearch.trim().toLowerCase();
    return activeBasePosts.filter(post => {
      if (q) {
        const matchCaption = post.caption?.toLowerCase().includes(q);
        const matchCreator = post.creatorUsername?.toLowerCase().includes(q);
        const matchTag = post.tags?.some(t => t.toLowerCase().includes(q));
        if (!matchCaption && !matchCreator && !matchTag) return false;
      }
      if (filterType === 'image' && !isPostSinglePic(post)) return false;
      if (filterType === 'carousel' && !isPostCarousel(post)) return false;
      if (filterType === 'video' && !isPostVideo(post)) return false;
      return true;
    });
  }, [activeBasePosts, collectionSearch, filterType]);

  const openNewCollectionModal = () => {
    setIncludeCreatorPostsOnCreate(Boolean(activeCreatorUsername));
    setNewColName('');
    setNewColDesc(
      activeCreatorUsername ? `Creator collection inside @${activeCreatorUsername}` : ''
    );
    setShowNewModal(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName.trim()) return;

    const initialPostIds =
      activeCreatorFolder && includeCreatorPostsOnCreate
        ? activeCreatorFolder.posts.map(p => p.id)
        : undefined;

    const created = await onAddCollection(
      newColName.trim(),
      newColDesc.trim(),
      initialPostIds,
      !activeCreatorFolder && activeCollectionId ? activeCollectionId : undefined
    );

    if (activeCreatorFolder && created && created.id) {
      const uname = activeCreatorFolder.username;
      setCreatorFolderCollectionIds(prev => ({
        ...prev,
        [uname]: Array.from(new Set([...(prev[uname] || []), created.id])),
      }));
      setActiveCreatorCollectionId(created.id);
    }

    setNewColName('');
    setNewColDesc('');
    setShowNewModal(false);
  };

  const resetDrilldown = () => {
    setActiveCollectionId(null);
    setActiveSmartId(null);
    setActiveCreatorUsername(null);
    setActiveCreatorCollectionId(null);
    setCollectionSearch('');
    setFilterType('all');
    setShowAssignMenu(false);
    setShowQuickAddPicker(false);
    setColSearchExpanded(false);
  };

  const isInsideFolder = Boolean(
    (activeCollectionId && activeCollection) || activeSmartCollection || activeCreatorFolder
  );

  const openEditCollection = (col: Collection) => {
    setEditingCollection(col);
    setEditName(col.name);
    setEditDesc(col.description || '');
    setEditPinned(Boolean(col.pinned));
    setEditParentId(col.parentId || '');
    setEditCoverUrl(col.coverImageUrl);
    setEditCoverPostIds(col.coverPostIds || []);
    setEditCoverError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCollection || !editName.trim()) return;
    await onUpdateCollection?.({
      ...editingCollection,
      name: editName.trim(),
      description: editDesc.trim(),
      pinned: editPinned,
      parentId: editParentId || undefined,
      coverImageUrl: editCoverUrl,
      coverPostIds: editCoverPostIds.length > 0 ? editCoverPostIds.slice(0, 4) : undefined,
      pinnedCoverPostId: editCoverPostIds[0] || undefined,
    });
    setEditingCollection(null);
  };

  const handleCoverFileChange = async (file: File | undefined) => {
    if (!file) return;
    setEditCoverError(null);
    if (!file.type.startsWith('image/')) {
      setEditCoverError('Please select an image file.');
      return;
    }
    try {
      const dataUrl = await resizeImageFileToDataUrl(file);
      setEditCoverUrl(dataUrl);
    } catch {
      setEditCoverError('Could not load that image. Try a JPG or PNG.');
    }
  };

  const handleCardDrop = (e: React.DragEvent, targetCollectionId: string) => {
    const draggedColId = e.dataTransfer.getData(COL_DRAG_MIME);
    if (draggedColId && draggedColId !== targetCollectionId && onReorderCollections) {
      e.preventDefault();
      setDropTargetColId(null);
      const ids = filteredOverviewCollections.map(c => c.id);
      const fromIdx = ids.indexOf(draggedColId);
      const toIdx = ids.indexOf(targetCollectionId);
      if (fromIdx >= 0 && toIdx >= 0) {
        const nextIds = [...ids];
        const [moved] = nextIds.splice(fromIdx, 1);
        nextIds.splice(toIdx, 0, moved);
        void onReorderCollections(nextIds);
      }
      return;
    }
    if (!isPostDragEvent(e.dataTransfer)) return;
    e.preventDefault();
    setDropTargetColId(null);
    const postIds = readDraggedPostIds(e.dataTransfer);
    if (postIds.length > 0) {
      void onAssignPostsToCollection?.(targetCollectionId, postIds);
    }
  };

  const activeCreatorReelCount = useMemo(
    () => (activeCreatorFolder ? activeCreatorFolder.posts.filter(p => isPostVideo(p) || p.isReel).length : 0),
    [activeCreatorFolder]
  );

  return (
    <div className="min-h-full">
      {/* 1. Root Collections Header: Flat Instagram Underline Tabs + Inline Actions */}
      {!isInsideFolder && (
        <div
          className="border-b px-3 sm:px-0"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          {overviewSearchExpanded ? (
            <div className="flex items-center gap-2 py-2 min-h-[48px] animate-search-expand">
              <IgSearchInput
                id="collections-overview-search"
                value={overviewSearch}
                onChange={setOverviewSearch}
                autoFocus
                placeholder={
                  folderTab === 'collections' ? 'Search collections' : 'Search creators'
                }
                className="flex-1 min-w-0"
                onKeyDown={e => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setOverviewSearchExpanded(false);
                  }
                }}
              />
              <button
                type="button"
                onClick={() => setOverviewSearchExpanded(false)}
                className="px-2 min-h-[36px] text-[13px] font-semibold whitespace-nowrap shrink-0 hover:opacity-70"
                style={{ color: 'var(--ios-label)' }}
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 min-h-[48px]">
              <div role="tablist" aria-label="Saved sections" className="flex items-center gap-1 sm:gap-2 min-w-0">
                <button
                  type="button"
                  role="tab"
                  aria-selected={folderTab === 'collections'}
                  onClick={() => setFolderTab('collections')}
                  className={`relative flex items-center gap-1.5 px-3 sm:px-4 min-h-[48px] text-[13px] whitespace-nowrap shrink-0 transition-colors ${
                    folderTab === 'collections' ? 'font-semibold tab-underline-active' : 'font-normal hover:opacity-80'
                  }`}
                  style={{
                    color:
                      folderTab === 'collections'
                        ? 'var(--ios-label)'
                        : 'var(--ios-secondary-label)',
                  }}
                >
                  <Bookmark
                    className={`w-4 h-4 ${folderTab === 'collections' ? 'fill-current' : ''}`}
                    strokeWidth={folderTab === 'collections' ? 2 : 1.7}
                  />
                  <span>Collections</span>
                  <span
                    className="text-[11px] tabular-nums"
                    style={{
                      color:
                        folderTab === 'collections'
                          ? 'var(--ios-secondary-label)'
                          : 'var(--ios-tertiary-label)',
                    }}
                  >
                    {collections.length.toLocaleString()}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={folderTab === 'creators'}
                  onClick={() => setFolderTab('creators')}
                  className={`relative flex items-center gap-1.5 px-3 sm:px-4 min-h-[48px] text-[13px] whitespace-nowrap shrink-0 transition-colors ${
                    folderTab === 'creators' ? 'font-semibold tab-underline-active' : 'font-normal hover:opacity-80'
                  }`}
                  style={{
                    color:
                      folderTab === 'creators'
                        ? 'var(--ios-label)'
                        : 'var(--ios-secondary-label)',
                  }}
                >
                  <Users
                    className="w-4 h-4"
                    strokeWidth={folderTab === 'creators' ? 2.2 : 1.7}
                  />
                  <span>Creators</span>
                  <span
                    className="text-[11px] tabular-nums"
                    style={{
                      color:
                        folderTab === 'creators'
                          ? 'var(--ios-secondary-label)'
                          : 'var(--ios-tertiary-label)',
                    }}
                  >
                    {creatorFolders.length.toLocaleString()}
                  </span>
                </button>
              </div>

              <div className="flex items-center gap-1 sm:gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setOverviewSearchExpanded(true)}
                  aria-label={
                    overviewSearch.trim()
                      ? 'Edit search'
                      : folderTab === 'collections'
                      ? 'Search collections'
                      : 'Search creators'
                  }
                  aria-expanded={overviewSearchExpanded}
                  aria-controls="collections-overview-search"
                  className="w-10 h-10 sm:w-9 sm:h-9 rounded-[8px] flex items-center justify-center shrink-0 hover:bg-[var(--ios-fill)] transition-colors"
                  style={{
                    color: overviewSearch.trim() ? 'var(--ios-blue)' : 'var(--ios-label)',
                  }}
                >
                  <Search className="w-[18px] h-[18px]" strokeWidth={overviewSearch.trim() ? 2.4 : 1.8} />
                </button>

                <button
                  type="button"
                  onClick={openNewCollectionModal}
                  aria-label="New collection"
                  className="flex items-center justify-center gap-1 px-2.5 sm:px-3 min-h-[34px] rounded-[8px] text-[13px] font-semibold whitespace-nowrap shrink-0 hover:opacity-80 active:opacity-65 transition-opacity"
                  style={{ color: 'var(--ios-blue)' }}
                >
                  <Plus className="w-4 h-4" strokeWidth={2.5} />
                  <span className="sm:hidden">New</span>
                  <span className="hidden sm:inline">New collection</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. Inside Smart Collection */}
      {activeSmartCollection ? (
        <div>
          <div
            className="flex items-center justify-between gap-2 px-2 sm:px-0 py-2 border-b min-h-[52px]"
            style={{ borderColor: 'var(--ios-separator)' }}
          >
            <button
              type="button"
              onClick={resetDrilldown}
              className="w-10 h-10 sm:w-auto sm:px-1.5 rounded-[8px] flex items-center justify-center gap-1 text-[13px] font-medium hover:bg-[var(--ios-fill)] transition-colors shrink-0"
              style={{ color: 'var(--ios-label)' }}
              aria-label="Back to collections"
            >
              <ChevronLeft className="w-5 h-5" />
              <span className="hidden sm:inline">Saved</span>
            </button>

            <div className="min-w-0 flex-1 text-center">
              <h2
                className="text-[15px] font-bold truncate flex items-center justify-center gap-1.5"
                style={{ color: 'var(--ios-label)' }}
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ios-blue)' }} />
                <span className="truncate">{activeSmartCollection.name}</span>
              </h2>
              <p
                className="text-[11.5px] truncate tabular-nums"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                {describeSmartRules(activeSmartCollection.rules)} ·{' '}
                {activeBasePosts.length.toLocaleString()} posts
              </p>
            </div>

            <div className="w-10 sm:w-[70px] shrink-0" aria-hidden="true" />
          </div>

          <IgMediaTabBar
            filterType={filterType}
            onChangeFilter={setFilterType}
            layoutMode={layoutMode}
            onChangeLayout={setLayoutMode}
            totalCount={activeBasePosts.length}
            searchActive={Boolean(collectionSearch.trim())}
            onOpenSearch={() => setColSearchExpanded(true)}
            searchExpanded={colSearchExpanded}
            searchValue={collectionSearch}
            onSearchChange={setCollectionSearch}
            onCloseSearch={() => setColSearchExpanded(false)}
            searchPlaceholder="Search smart collection"
            searchId="smart-collection-search"
          />

          <div className="pt-[2px]">
            {visiblePosts.length > 0 ? (
              <VirtualizedBookmarkFeed
                posts={visiblePosts}
                collections={collections}
                layoutMode={layoutMode}
                onToggleFavorite={onToggleFavorite}
                onDelete={onDeletePost}
                onUpdateCollections={onUpdateCollections}
                onUpdatePost={onUpdatePost}
                onSelectPost={post => {
                  setLayoutMode('feed');
                  setLocalFocusPostId(post.id);
                  onSelectPost(post, visiblePosts, collectionSearch);
                }}
                onSelectCreator={onSelectCreator}
                onRefreshPost={onRefreshPost}
                onRecheckCachedMedia={onRecheckCachedMedia}
                highlightQuery={collectionSearch}
                onTagClick={tag => setCollectionSearch(tag)}
                inspectedPostId={inspectedPostId}
                focusPostId={localFocusPostId}
                onFocusPostConsumed={() => setLocalFocusPostId(null)}
              />
            ) : (
              <div className="text-center py-20 px-4 space-y-3">
                <div
                  className="w-16 h-16 rounded-full border-[1.5px] mx-auto flex items-center justify-center"
                  style={{
                    borderColor: 'var(--ios-label)',
                    color: 'var(--ios-label)',
                  }}
                >
                  <Sparkles className="w-7 h-7" strokeWidth={1.5} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-[18px] font-bold" style={{ color: 'var(--ios-label)' }}>
                    No Matching Posts
                  </h3>
                  <p className="text-[13px]" style={{ color: 'var(--ios-secondary-label)' }}>
                    Saved posts matching this smart filter will appear here automatically.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : activeCollectionId && activeCollection ? (
        /* 3. Inside a Collection */
        <div>
          <div
            className="flex items-center justify-between gap-2 px-2 sm:px-0 py-2 border-b min-h-[52px]"
            style={{ borderColor: 'var(--ios-separator)' }}
          >
            <button
              type="button"
              onClick={() => {
                if (activeCollection.parentId) {
                  setActiveCollectionId(activeCollection.parentId);
                } else {
                  resetDrilldown();
                }
              }}
              className="min-w-[40px] h-10 sm:px-1.5 rounded-[8px] flex items-center justify-center gap-1 text-[13px] font-medium hover:bg-[var(--ios-fill)] transition-colors shrink-0"
              style={{ color: 'var(--ios-label)' }}
              aria-label="Back to parent collection"
            >
              <ChevronLeft className="w-5 h-5" />
              <span className="hidden sm:inline max-w-[110px] truncate">
                {activeCollection.parentId
                  ? collections.find(c => c.id === activeCollection.parentId)?.name || 'Saved'
                  : 'Saved'}
              </span>
            </button>

            <div className="min-w-0 flex-1 text-center px-1">
              <h2
                className="text-[15px] font-bold truncate"
                style={{ color: 'var(--ios-label)' }}
              >
                {activeCollection.name}
              </h2>
              <p
                className="text-[11.5px] truncate tabular-nums"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                {allCollectionPosts.length.toLocaleString()}{' '}
                {allCollectionPosts.length === 1 ? 'post' : 'posts'}
                {activeCollection.description ? ` · ${activeCollection.description}` : ''}
              </p>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              {onAssignPostsToCollection && (
                <button
                  type="button"
                  onClick={() => {
                    setQuickAddSearch('');
                    setShowQuickAddPicker(v => !v);
                  }}
                  aria-label="Add posts to collection"
                  title="Add posts"
                  className="w-10 h-10 sm:w-9 sm:h-9 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
                  style={{ color: showQuickAddPicker ? 'var(--ios-blue)' : 'var(--ios-label)' }}
                >
                  <Plus className="w-5 h-5" strokeWidth={2} />
                </button>
              )}

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowActiveColMenu(prev => !prev)}
                  aria-label="Collection actions"
                  title="Collection actions"
                  className="w-10 h-10 sm:w-9 sm:h-9 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
                  style={{ color: 'var(--ios-label)' }}
                >
                  <MoreHorizontal className="w-5 h-5" />
                </button>

                {showActiveColMenu && (
                  <>
                    <div
                      className="fixed inset-0 z-20"
                      onClick={() => setShowActiveColMenu(false)}
                    />
                    <div
                      className="ios-glass animate-popover-in absolute right-0 top-11 w-56 rounded-[12px] py-1.5 z-30"
                      style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setShowActiveColMenu(false);
                          openNewCollectionModal();
                        }}
                        className="w-full px-3.5 min-h-[40px] text-left text-[13px] font-medium flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                        style={{ color: 'var(--ios-label)' }}
                      >
                        <FolderPlus className="w-4 h-4" />
                        <span>New sub-folder</span>
                      </button>
                      {onUpdateCollection && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowActiveColMenu(false);
                            openEditCollection(activeCollection);
                          }}
                          className="w-full px-3.5 min-h-[40px] text-left text-[13px] font-medium flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <Pencil className="w-4 h-4" />
                          <span>Edit collection & cover</span>
                        </button>
                      )}
                      {onUpdateCollection && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowActiveColMenu(false);
                            void onUpdateCollection({
                              ...activeCollection,
                              pinned: !activeCollection.pinned,
                            });
                          }}
                          className="w-full px-3.5 min-h-[40px] text-left text-[13px] font-medium flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <Pin className={`w-4 h-4 ${activeCollection.pinned ? 'fill-current' : ''}`} />
                          <span>{activeCollection.pinned ? 'Unpin collection' : 'Pin to sidebar'}</span>
                        </button>
                      )}
                      {onOpenReelsFeed &&
                        allCollectionPosts.some(p => isPostVideo(p) || p.isReel) && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowActiveColMenu(false);
                              onOpenReelsFeed(allCollectionPosts, activeCollection.name);
                            }}
                            className="w-full px-3.5 min-h-[40px] text-left text-[13px] font-medium flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                            style={{ color: 'var(--ios-blue)' }}
                          >
                            <Play className="w-4 h-4 fill-current" />
                            <span>Watch Reels</span>
                          </button>
                        )}
                      {onExportLookbook && (
                        <button
                          type="button"
                          disabled={exportingLookbook || allCollectionPosts.length === 0}
                          onClick={async () => {
                            setShowActiveColMenu(false);
                            setExportingLookbook(true);
                            try {
                              await onExportLookbook(activeCollection, allCollectionPosts);
                            } finally {
                              setExportingLookbook(false);
                            }
                          }}
                          className="w-full px-3.5 min-h-[40px] text-left text-[13px] font-medium flex items-center gap-2.5 hover:bg-[var(--ios-fill)] disabled:opacity-45"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <BookOpen className="w-4 h-4" />
                          <span>
                            {exportingLookbook ? 'Exporting lookbook…' : 'Export offline lookbook'}
                          </span>
                        </button>
                      )}
                      {onSplitReelsCollection && (
                        <button
                          type="button"
                          onClick={async () => {
                            setShowActiveColMenu(false);
                            await onSplitReelsCollection(activeCollection.id);
                          }}
                          className="w-full px-3.5 min-h-[40px] text-left text-[13px] font-medium flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <Film className="w-4 h-4" />
                          <span>Pull Reels into new folder</span>
                        </button>
                      )}
                      {onConvertToSmartCollection && (
                        <button
                          type="button"
                          onClick={async () => {
                            setShowActiveColMenu(false);
                            await onConvertToSmartCollection(activeCollection);
                          }}
                          className="w-full px-3.5 min-h-[40px] text-left text-[13px] font-medium flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <Sparkles className="w-4 h-4" />
                          <span>Save as smart collection</span>
                        </button>
                      )}
                      {onMergeCollection && collections.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowActiveColMenu(false);
                            setShowMergePicker(true);
                          }}
                          className="w-full px-3.5 min-h-[40px] text-left text-[13px] font-medium flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <GitMerge className="w-4 h-4" />
                          <span>Merge into…</span>
                        </button>
                      )}
                      <div
                        className="my-1 border-t"
                        style={{ borderColor: 'var(--ios-separator)' }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setShowActiveColMenu(false);
                          const idToDelete = activeCollection.id;
                          resetDrilldown();
                          onDeleteCollection(idToDelete);
                        }}
                        className="w-full px-3.5 min-h-[40px] text-left text-[13px] font-semibold flex items-center gap-2.5 hover:bg-[var(--ios-red-tint)]"
                        style={{ color: 'var(--ios-red)' }}
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>Delete collection</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Inline Quick-Add Post Picker */}
          {showQuickAddPicker &&
            onAssignPostsToCollection &&
            (() => {
              const q = quickAddSearch.trim().toLowerCase();
              const candidates = posts
                .filter(p => !p.collectionIds?.includes(activeCollection.id))
                .filter(p => {
                  if (!q) return true;
                  return (
                    (p.caption || '').toLowerCase().includes(q) ||
                    (p.creatorUsername || '').toLowerCase().includes(q) ||
                    (p.tags || []).some(t => t.toLowerCase().includes(q))
                  );
                })
                .slice(0, 12);
              return (
                <div
                  className="px-3 sm:px-0 py-3 border-b space-y-2.5 animate-accordion-reveal"
                  style={{ borderColor: 'var(--ios-separator)' }}
                >
                  <div className="flex items-center gap-2">
                    <IgSearchInput
                      value={quickAddSearch}
                      onChange={setQuickAddSearch}
                      autoFocus
                      placeholder="Search saved posts to add…"
                      className="flex-1 min-w-0"
                    />
                    <button
                      type="button"
                      onClick={() => setShowQuickAddPicker(false)}
                      className="text-[13px] font-semibold px-2 min-h-[36px] whitespace-nowrap shrink-0 hover:opacity-70"
                      style={{ color: 'var(--ios-blue)' }}
                    >
                      Done
                    </button>
                  </div>
                  {candidates.length === 0 ? (
                    <p
                      className="text-[12.5px] text-center py-4"
                      style={{ color: 'var(--ios-secondary-label)' }}
                    >
                      No other saved posts match your search.
                    </p>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-1">
                      {candidates.map(p => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() =>
                            void onAssignPostsToCollection(activeCollection.id, [p.id])
                          }
                          className="group relative aspect-square overflow-hidden text-left"
                          style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
                          title={`Add @${p.creatorUsername} post`}
                        >
                          <InstagramImage
                            postId={p.id}
                            src={getPostDisplayUrl(p)}
                            shortcode={p.shortcode}
                            mediaStatus={p.mediaStatus}
                            alt=""
                            preferThumb
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-colors flex items-center justify-center">
                            <Plus className="w-5 h-5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

          {/* Nested Sub-Folders Horizontal Strip */}
          {(childCollectionsMap.get(activeCollection.id) || []).length > 0 && (
            <div
              className="px-3 sm:px-0 py-3.5 border-b"
              style={{ borderColor: 'var(--ios-separator)' }}
            >
              <div className="flex gap-3 overflow-x-auto no-scrollbar pb-0.5">
                {(childCollectionsMap.get(activeCollection.id) || []).map(sub => {
                  const subPosts = postsByCollection.get(sub.id) || [];
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setActiveCollectionId(sub.id)}
                      className="group w-[112px] sm:w-[132px] shrink-0 text-left space-y-1.5"
                    >
                      <CollageThumb
                        previewPosts={getCollectionPreviewPosts(sub, subPosts)}
                        coverImageUrl={sub.coverImageUrl}
                      />
                      <div className="min-w-0">
                        <div
                          className="text-[12.5px] font-semibold truncate"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          {sub.name}
                        </div>
                        <div
                          className="text-[11px] tabular-nums"
                          style={{ color: 'var(--ios-secondary-label)' }}
                        >
                          {subPosts.length.toLocaleString()} {subPosts.length === 1 ? 'post' : 'posts'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <IgMediaTabBar
            filterType={filterType}
            onChangeFilter={setFilterType}
            layoutMode={layoutMode}
            onChangeLayout={setLayoutMode}
            totalCount={allCollectionPosts.length}
            searchActive={Boolean(collectionSearch.trim())}
            onOpenSearch={() => setColSearchExpanded(true)}
            searchExpanded={colSearchExpanded}
            searchValue={collectionSearch}
            onSearchChange={setCollectionSearch}
            onCloseSearch={() => setColSearchExpanded(false)}
            searchPlaceholder="Search collection"
            searchId="collection-inline-search"
          />

          <div className="pt-[2px]">
            {visiblePosts.length > 0 ? (
              <VirtualizedBookmarkFeed
                posts={visiblePosts}
                collections={collections}
                layoutMode={layoutMode}
                onToggleFavorite={onToggleFavorite}
                onDelete={onDeletePost}
                onUpdateCollections={onUpdateCollections}
                onUpdatePost={onUpdatePost}
                onSelectPost={post => {
                  setLayoutMode('feed');
                  setLocalFocusPostId(post.id);
                  onSelectPost(post, visiblePosts, collectionSearch);
                }}
                onSelectCreator={onSelectCreator}
                onRefreshPost={onRefreshPost}
                onRecheckCachedMedia={onRecheckCachedMedia}
                highlightQuery={collectionSearch}
                onTagClick={tag => setCollectionSearch(tag)}
                inspectedPostId={inspectedPostId}
                focusPostId={localFocusPostId}
                onFocusPostConsumed={() => setLocalFocusPostId(null)}
              />
            ) : (
              <div className="text-center py-20 px-4 space-y-3">
                <div
                  className="w-16 h-16 rounded-full border-[1.5px] mx-auto flex items-center justify-center"
                  style={{
                    borderColor: 'var(--ios-label)',
                    color: 'var(--ios-label)',
                  }}
                >
                  <Bookmark className="w-7 h-7" strokeWidth={1.5} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-[18px] font-bold" style={{ color: 'var(--ios-label)' }}>
                    {collectionSearch.trim() || filterType !== 'all'
                      ? 'No Matching Posts'
                      : 'Add Posts to Collection'}
                  </h3>
                  <p className="text-[13px]" style={{ color: 'var(--ios-secondary-label)' }}>
                    {collectionSearch.trim() || filterType !== 'all'
                      ? 'Try clearing your filter or search query.'
                      : 'Save photos, carousels, and Reels here for quick browsing.'}
                  </p>
                </div>
                {onAssignPostsToCollection && !collectionSearch.trim() && filterType === 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuickAddSearch('');
                      setShowQuickAddPicker(true);
                    }}
                    className="ios-btn-primary px-4 py-2 min-h-[36px] rounded-[8px] text-[13px] font-semibold"
                  >
                    Add posts
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      ) : activeCreatorFolder ? (
        /* 4. Inside a Creator Folder — Instagram Profile Layout + Story Highlights */
        <div>
          {/* Top Navigation Bar */}
          <div
            className="flex items-center justify-between gap-2 px-2 sm:px-0 py-2 border-b min-h-[52px] relative"
            style={{ borderColor: 'var(--ios-separator)' }}
          >
            <button
              type="button"
              onClick={resetDrilldown}
              className="min-w-[40px] h-10 sm:px-1.5 rounded-[8px] flex items-center justify-center gap-1 text-[13px] font-medium hover:bg-[var(--ios-fill)] transition-colors shrink-0"
              style={{ color: 'var(--ios-label)' }}
              aria-label="Back to collections"
            >
              <ChevronLeft className="w-5 h-5" />
              <span className="hidden sm:inline">Creators</span>
            </button>

            <h2
              className="text-[15px] font-bold truncate flex-1 text-center"
              style={{ color: 'var(--ios-label)' }}
            >
              {activeCreatorFolder.username}
            </h2>

            <div className="flex items-center gap-1 shrink-0">
              {onAssignPostsToCollection && collections.length > 0 && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowAssignMenu(prev => !prev)}
                    aria-label="Add all posts to collection"
                    title="Add all to collection"
                    className="ios-btn-secondary px-2.5 sm:px-3 min-h-[34px] rounded-[8px] text-[12.5px] font-semibold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <FolderPlus className="w-4 h-4" />
                    <span className="hidden sm:inline">Add all</span>
                  </button>

                  {showAssignMenu && (
                    <>
                      <div
                        className="fixed inset-0 z-40 bg-black/40 sm:bg-transparent backdrop-blur-[2px] sm:backdrop-blur-none"
                        onClick={() => setShowAssignMenu(false)}
                      />
                      <div
                        className="animate-popover-in fixed inset-x-0 bottom-0 z-50 rounded-t-[20px] p-4 pb-[calc(24px+env(safe-area-inset-bottom,0px))] sm:p-2 sm:inset-x-auto sm:bottom-auto sm:absolute sm:right-0 sm:top-10 sm:w-64 sm:max-w-[calc(100vw-24px)] sm:rounded-[12px] border space-y-1.5"
                        style={{
                          backgroundColor: 'var(--ios-surface)',
                          borderColor: 'var(--ios-separator)',
                          boxShadow: 'var(--ios-shadow-sheet)',
                        }}
                      >
                        <div className="sm:hidden flex justify-center -mt-1 pb-1">
                          <div
                            className="w-9 h-1 rounded-full"
                            style={{ backgroundColor: 'var(--ios-separator-strong)' }}
                          />
                        </div>
                        <div
                          className="px-2.5 py-1 text-[12px] font-semibold"
                          style={{ color: 'var(--ios-secondary-label)' }}
                        >
                          Add all {activeCreatorFolder.posts.length} posts to:
                        </div>
                        <div className="max-h-60 overflow-y-auto space-y-0.5">
                          {collections.map(col => {
                            const allIncluded = activeCreatorFolder.posts.every(p =>
                              p.collectionIds?.includes(col.id)
                            );
                            return (
                              <button
                                key={col.id}
                                type="button"
                                onClick={() => {
                                  void onAssignPostsToCollection(
                                    col.id,
                                    activeCreatorFolder.posts.map(p => p.id)
                                  );
                                  setCreatorFolderCollectionIds(prev => ({
                                    ...prev,
                                    [activeCreatorFolder.username]: Array.from(
                                      new Set([
                                        ...(prev[activeCreatorFolder.username] || []),
                                        col.id,
                                      ])
                                    ),
                                  }));
                                  setShowAssignMenu(false);
                                }}
                                className="w-full flex items-center justify-between gap-2 px-3 py-2.5 min-h-[44px] sm:min-h-[38px] rounded-[8px] text-[13px] font-medium text-left transition-colors hover:bg-[var(--ios-fill)]"
                                style={{ color: 'var(--ios-label)' }}
                              >
                                <span className="truncate">{col.name}</span>
                                {allIncluded && (
                                  <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-blue)' }} />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Instagram Profile Summary Row */}
          <div className="px-4 sm:px-1 py-5 flex items-center gap-5 sm:gap-7">
            <CreatorAvatar
              username={activeCreatorFolder.username}
              avatarUrl={activeCreatorFolder.avatarUrl}
              sizeClass="w-[72px] h-[72px] sm:w-[84px] sm:h-[84px]"
              textClass="text-2xl"
            />

            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="min-w-0">
                <h3
                  className="text-[16px] sm:text-[18px] font-bold truncate"
                  style={{ color: 'var(--ios-label)' }}
                >
                  @{activeCreatorFolder.username}
                </h3>
                {activeCreatorFolder.fullName && (
                  <p
                    className="text-[13px] truncate"
                    style={{ color: 'var(--ios-secondary-label)' }}
                  >
                    {activeCreatorFolder.fullName}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-5 sm:gap-7">
                <div>
                  <span
                    className="text-[15px] font-bold tabular-nums"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    {activeCreatorFolder.posts.length.toLocaleString()}
                  </span>{' '}
                  <span className="text-[13px]" style={{ color: 'var(--ios-secondary-label)' }}>
                    {activeCreatorFolder.posts.length === 1 ? 'post' : 'posts'}
                  </span>
                </div>
                <div>
                  <span
                    className="text-[15px] font-bold tabular-nums"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    {creatorCollectionsInFolder.length.toLocaleString()}
                  </span>{' '}
                  <span className="text-[13px]" style={{ color: 'var(--ios-secondary-label)' }}>
                    {creatorCollectionsInFolder.length === 1 ? 'folder' : 'folders'}
                  </span>
                </div>
                {activeCreatorReelCount > 0 && (
                  <div>
                    <span
                      className="text-[15px] font-bold tabular-nums"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      {activeCreatorReelCount.toLocaleString()}
                    </span>{' '}
                    <span className="text-[13px]" style={{ color: 'var(--ios-secondary-label)' }}>
                      {activeCreatorReelCount === 1 ? 'reel' : 'reels'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Instagram Story Highlights Strip for Creator Collections */}
          <div className="px-4 sm:px-1 pb-4">
            <div className="flex items-start gap-4 overflow-x-auto no-scrollbar pb-1">
              <button
                type="button"
                onClick={() => setActiveCreatorCollectionId(null)}
                className="flex flex-col items-center gap-1.5 w-[70px] sm:w-[76px] shrink-0 group"
              >
                <HighlightThumb
                  previewPosts={activeCreatorFolder.posts.slice(0, 1)}
                  active={activeCreatorCollectionId === null}
                />
                <span
                  className={`text-[11.5px] leading-tight truncate max-w-full ${
                    activeCreatorCollectionId === null ? 'font-semibold' : 'font-normal'
                  }`}
                  style={{ color: 'var(--ios-label)' }}
                >
                  All saved
                </span>
              </button>

              {creatorCollectionsInFolder.map(({ collection, posts: scopedPosts }) => {
                const selected = activeCreatorCollectionId === collection.id;
                return (
                  <button
                    key={collection.id}
                    type="button"
                    onClick={() => setActiveCreatorCollectionId(collection.id)}
                    className="flex flex-col items-center gap-1.5 w-[70px] sm:w-[76px] shrink-0 group"
                  >
                    <HighlightThumb
                      previewPosts={scopedPosts.slice(0, 1)}
                      coverImageUrl={collection.coverImageUrl}
                      active={selected}
                    />
                    <span
                      className={`text-[11.5px] leading-tight truncate max-w-full ${
                        selected ? 'font-semibold' : 'font-normal'
                      }`}
                      style={{ color: 'var(--ios-label)' }}
                    >
                      {collection.name}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={openNewCollectionModal}
                className="flex flex-col items-center gap-1.5 w-[70px] sm:w-[76px] shrink-0 group"
              >
                <div
                  className="w-[62px] h-[62px] sm:w-[68px] sm:h-[68px] rounded-full border flex items-center justify-center transition-colors group-hover:bg-[var(--ios-fill)]"
                  style={{
                    borderColor: 'var(--ios-separator-strong)',
                    color: 'var(--ios-label)',
                  }}
                >
                  <Plus className="w-6 h-6" strokeWidth={1.6} />
                </div>
                <span
                  className="text-[11.5px] leading-tight truncate max-w-full"
                  style={{ color: 'var(--ios-label)' }}
                >
                  New
                </span>
              </button>
            </div>
          </div>

          <IgMediaTabBar
            filterType={filterType}
            onChangeFilter={setFilterType}
            layoutMode={layoutMode}
            onChangeLayout={setLayoutMode}
            totalCount={activeBasePosts.length}
            searchActive={Boolean(collectionSearch.trim())}
            onOpenSearch={() => setColSearchExpanded(true)}
            searchExpanded={colSearchExpanded}
            searchValue={collectionSearch}
            onSearchChange={setCollectionSearch}
            onCloseSearch={() => setColSearchExpanded(false)}
            searchPlaceholder={`Search @${activeCreatorFolder.username}`}
            searchId="creator-folder-search"
          />

          <div className="pt-[2px]">
            {visiblePosts.length > 0 ? (
              <VirtualizedBookmarkFeed
                posts={visiblePosts}
                collections={collections}
                layoutMode={layoutMode}
                onToggleFavorite={onToggleFavorite}
                onDelete={onDeletePost}
                onUpdateCollections={onUpdateCollections}
                onUpdatePost={onUpdatePost}
                onSelectPost={post => {
                  setLayoutMode('feed');
                  setLocalFocusPostId(post.id);
                  onSelectPost(post, visiblePosts, collectionSearch);
                }}
                onSelectCreator={onSelectCreator}
                onRefreshPost={onRefreshPost}
                onRecheckCachedMedia={onRecheckCachedMedia}
                highlightQuery={collectionSearch}
                onTagClick={tag => setCollectionSearch(tag)}
                inspectedPostId={inspectedPostId}
                focusPostId={localFocusPostId}
                onFocusPostConsumed={() => setLocalFocusPostId(null)}
              />
            ) : (
              <div className="text-center py-20 px-4 space-y-3">
                <div
                  className="w-16 h-16 rounded-full border-[1.5px] mx-auto flex items-center justify-center"
                  style={{
                    borderColor: 'var(--ios-label)',
                    color: 'var(--ios-label)',
                  }}
                >
                  <Bookmark className="w-7 h-7" strokeWidth={1.5} />
                </div>
                <h3 className="text-[18px] font-bold" style={{ color: 'var(--ios-label)' }}>
                  No Posts Found
                </h3>
                {activeCreatorCollectionId && (
                  <button
                    type="button"
                    onClick={() => setActiveCreatorCollectionId(null)}
                    className="text-[13px] font-semibold min-h-[36px] px-3 hover:opacity-70"
                    style={{ color: 'var(--ios-blue)' }}
                  >
                    Show all posts by @{activeCreatorFolder.username}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* 5. Root Overview Grids */
        <div className="px-3 sm:px-0 py-4 space-y-6">
          {/* Smart Collections Flat List + One-Tap Templates */}
          {folderTab === 'collections' && !overviewSearch.trim() && (
            <section className="space-y-2.5">
              {(smartCollections.length > 0 || onSaveSmartCollection || onOpenAutoRules) && (
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <h2
                    className="text-[13px] font-semibold"
                    style={{ color: 'var(--ios-secondary-label)' }}
                  >
                    Smart collections
                  </h2>
                  {onOpenAutoRules && (
                    <button
                      type="button"
                      onClick={onOpenAutoRules}
                      className="inline-flex items-center gap-1.5 text-[12px] font-semibold hover:opacity-75 transition-opacity"
                      style={{ color: 'var(--ios-blue)' }}
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      <span>Auto-tag</span>
                    </button>
                  )}
                </div>
              )}

              {smartCollections.length > 0 && (
                <div
                  className="rounded-[8px] border overflow-hidden divide-y divide-[var(--ios-separator)]"
                  style={{
                    borderColor: 'var(--ios-separator)',
                    backgroundColor: 'var(--ios-bg)',
                  }}
                >
                  {smartCollections.map(sc => {
                    const matched = smartCollectionCounts.get(sc.id) || [];
                    return (
                      <div
                        key={sc.id}
                        onClick={() => setActiveSmartId(sc.id)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={e => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setActiveSmartId(sc.id);
                          }
                        }}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--ios-fill-secondary)] transition-colors"
                        style={{ borderColor: 'var(--ios-separator)' }}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className="w-9 h-9 rounded-[8px] flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: 'var(--ios-fill)',
                              color: 'var(--ios-label)',
                            }}
                          >
                            <Sparkles className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div
                              className="text-[13.5px] font-semibold truncate"
                              style={{ color: 'var(--ios-label)' }}
                            >
                              {sc.name}
                            </div>
                            <div
                              className="text-[12px] truncate"
                              style={{ color: 'var(--ios-secondary-label)' }}
                            >
                              {describeSmartRules(sc.rules)}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className="text-[12.5px] tabular-nums"
                            style={{ color: 'var(--ios-secondary-label)' }}
                          >
                            {matched.length.toLocaleString()}
                          </span>
                          {onDeleteSmartCollection && (
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                onDeleteSmartCollection(sc.id);
                              }}
                              aria-label={`Delete smart collection ${sc.name}`}
                              className="w-9 h-9 sm:w-8 sm:h-8 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-red-tint)] transition-colors"
                              style={{ color: 'var(--ios-tertiary-label)' }}
                            >
                              <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {onSaveSmartCollection && posts.length > 0 && (() => {
                const existingNames = new Set(smartCollections.map(s => s.name.trim().toLowerCase()));
                const available = SMART_COLLECTION_TEMPLATES.filter(
                  t => !existingNames.has(t.name.trim().toLowerCase())
                );
                if (available.length === 0) return null;
                return (
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                    {available.map(tpl => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => void onSaveSmartCollection(tpl.name, tpl.rules)}
                        title={tpl.description}
                        className="shrink-0 inline-flex items-center gap-1.5 px-3 min-h-[32px] rounded-[8px] border text-[12px] font-medium hover:bg-[var(--ios-fill)] transition-colors"
                        style={{
                          borderColor: 'var(--ios-separator)',
                          color: 'var(--ios-secondary-label)',
                        }}
                      >
                        <Plus className="w-3.5 h-3.5" style={{ color: 'var(--ios-blue)' }} />
                        <span>{tpl.name}</span>
                      </button>
                    ))}
                  </div>
                );
              })()}
            </section>
          )}

          {/* Standard Collections Grid — Unboxed Instagram Square Collages */}
          {folderTab === 'collections' && (
            <section>
              {filteredOverviewCollections.length === 0 ? (
                <div className="text-center py-20 px-4 space-y-3">
                  <div
                    className="w-16 h-16 rounded-full border-[1.5px] mx-auto flex items-center justify-center"
                    style={{
                      borderColor: 'var(--ios-label)',
                      color: 'var(--ios-label)',
                    }}
                  >
                    <Bookmark className="w-7 h-7" strokeWidth={1.5} />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-[18px] font-bold" style={{ color: 'var(--ios-label)' }}>
                      {overviewSearch.trim() ? 'No Collections Found' : 'Save Your First Collection'}
                    </h3>
                    <p
                      className="text-[13px] max-w-xs mx-auto"
                      style={{ color: 'var(--ios-secondary-label)' }}
                    >
                      {overviewSearch.trim()
                        ? 'Try a different search term.'
                        : 'Organize saved posts and Reels into collections you can browse anytime.'}
                    </p>
                  </div>
                  {!overviewSearch.trim() && (
                    <button
                      type="button"
                      onClick={openNewCollectionModal}
                      className="ios-btn-primary px-4 py-2 min-h-[36px] rounded-[8px] text-[13px] font-semibold"
                    >
                      New collection
                    </button>
                  )}
                </div>
              ) : (
                <SortableCollectionGrid
                  itemIds={filteredOverviewCollections.map(c => c.id)}
                  disabled={!onReorderCollections}
                  onReorder={nextIds => void onReorderCollections?.(nextIds)}
                  className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-3 gap-y-5 sm:gap-x-4 sm:gap-y-6"
                >
                  {filteredOverviewCollections.map((col, colIdx) => {
                    const colPosts = postsByCollection.get(col.id) || [];
                    const subCount = (childCollectionsMap.get(col.id) || []).length;
                    const isDropTarget = dropTargetColId === col.id;
                    return (
                      <SortableCollectionTile
                        key={col.id}
                        id={col.id}
                        disabled={!onReorderCollections}
                        className="will-change-transform"
                      >
                        <motion.div
                          custom={getViewportStaggerIndex(colIdx, 8)}
                          variants={staggerItemVariants}
                          initial="hidden"
                          whileInView="visible"
                          viewport={{ once: true, amount: 0.08, margin: '60px 0px' }}
                          whileTap={{ scale: 0.985 }}
                        >
                        <div
                          onClick={() => setActiveCollectionId(col.id)}
                          onDragOver={e => {
                            const hasCol = Array.from(e.dataTransfer.types).includes(COL_DRAG_MIME);
                            if (!hasCol && !isPostDragEvent(e.dataTransfer)) return;
                            e.preventDefault();
                            if (dropTargetColId !== col.id) setDropTargetColId(col.id);
                          }}
                          onDragLeave={() => {
                            if (dropTargetColId === col.id) setDropTargetColId(null);
                          }}
                          onDrop={e => handleCardDrop(e, col.id)}
                          className="group cursor-pointer flex flex-col gap-2 rounded-[8px] transition-opacity"
                          style={
                            isDropTarget
                              ? {
                                  boxShadow: '0 0 0 2px var(--ios-blue)',
                                }
                              : undefined
                          }
                          title={subCount > 0 ? `${col.name} (${subCount} sub-folders)` : col.name}
                        >
                          <div className="relative">
                            <CollageThumb
                              previewPosts={getCollectionPreviewPosts(col, colPosts)}
                              coverImageUrl={col.coverImageUrl}
                            />

                            {col.pinned && (
                              <span
                                className="absolute top-2 left-2 text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.7)] pointer-events-none"
                                title="Pinned collection"
                              >
                                <Pin className="w-4 h-4 fill-current" />
                              </span>
                            )}

                            <div className="absolute top-1.5 right-1.5">
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  setOpenColMenuId(prev => (prev === col.id ? null : col.id));
                                }}
                                className="w-9 h-9 sm:w-8 sm:h-8 rounded-full flex items-center justify-center bg-black/50 text-white sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 hover:bg-black/75 transition-all"
                                title="Collection options"
                                aria-label={`Options for ${col.name}`}
                              >
                                <MoreHorizontal className="w-4 h-4" />
                              </button>

                              {openColMenuId === col.id && (
                                <>
                                  <div
                                    className="fixed inset-0 z-20"
                                    onClick={e => {
                                      e.stopPropagation();
                                      setOpenColMenuId(null);
                                    }}
                                  />
                                  <div
                                    className="ios-glass animate-popover-in absolute right-0 top-10 w-44 rounded-[12px] py-1 z-30"
                                    style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
                                    onClick={e => e.stopPropagation()}
                                  >
                                    {onUpdateCollection && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenColMenuId(null);
                                            void onUpdateCollection({
                                              ...col,
                                              pinned: !col.pinned,
                                            });
                                          }}
                                          className="w-full px-3 min-h-[38px] text-left text-[13px] font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                                          style={{ color: 'var(--ios-label)' }}
                                        >
                                          <Pin className={`w-3.5 h-3.5 ${col.pinned ? 'fill-current' : ''}`} />
                                          <span>{col.pinned ? 'Unpin' : 'Pin to sidebar'}</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenColMenuId(null);
                                            openEditCollection(col);
                                          }}
                                          className="w-full px-3 min-h-[38px] text-left text-[13px] font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
                                          style={{ color: 'var(--ios-label)' }}
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                          <span>Edit & cover</span>
                                        </button>
                                      </>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenColMenuId(null);
                                        onDeleteCollection(col.id);
                                      }}
                                      className="w-full px-3 min-h-[38px] text-left text-[13px] font-medium flex items-center gap-2 hover:bg-[var(--ios-red-tint)]"
                                      style={{ color: 'var(--ios-red)' }}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      <span>Delete</span>
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="px-0.5 space-y-0.5 min-w-0">
                            <h3
                              className="text-[14px] font-semibold truncate leading-snug"
                              style={{ color: 'var(--ios-label)' }}
                            >
                              {col.name}
                            </h3>
                            <p
                              className="text-[12px] tabular-nums truncate"
                              style={{ color: 'var(--ios-secondary-label)' }}
                            >
                              {colPosts.length.toLocaleString()}{' '}
                              {colPosts.length === 1 ? 'post' : 'posts'}
                              {subCount > 0 ? ` · ${subCount} ${subCount === 1 ? 'folder' : 'folders'}` : ''}
                            </p>
                          </div>
                        </div>
                        </motion.div>
                      </SortableCollectionTile>
                    );
                  })}
                </SortableCollectionGrid>
              )}
            </section>
          )}

          {/* Creator Folders Grid — Unboxed Instagram Square Collages + Real Avatars */}
          {folderTab === 'creators' && (
            <section>
              {filteredCreatorFolders.length === 0 ? (
                <div className="text-center py-20 px-4 space-y-3">
                  <div
                    className="w-16 h-16 rounded-full border-[1.5px] mx-auto flex items-center justify-center"
                    style={{
                      borderColor: 'var(--ios-label)',
                      color: 'var(--ios-label)',
                    }}
                  >
                    <Users className="w-7 h-7" strokeWidth={1.5} />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-[18px] font-bold" style={{ color: 'var(--ios-label)' }}>
                      No Creators Found
                    </h3>
                    <p className="text-[13px]" style={{ color: 'var(--ios-secondary-label)' }}>
                      {overviewSearch.trim()
                        ? 'Try a different username.'
                        : 'Saved posts will automatically group here by creator.'}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-3 gap-y-5 sm:gap-x-4 sm:gap-y-6">
                  {filteredCreatorFolders.map(folder => {
                    const colCount = folder.collectionIds.size;
                    return (
                      <button
                        key={folder.username}
                        type="button"
                        onClick={() => {
                          setActiveCreatorUsername(folder.username);
                          setActiveCreatorCollectionId(null);
                          setCollectionSearch('');
                          setFilterType('all');
                        }}
                        className="group cursor-pointer flex flex-col gap-2.5 text-left"
                      >
                        <CollageThumb previewPosts={folder.posts.slice(0, 4)} />

                        <div className="flex items-center gap-2.5 px-0.5 min-w-0 w-full">
                          <CreatorAvatar
                            username={folder.username}
                            avatarUrl={folder.avatarUrl}
                            sizeClass="w-8 h-8"
                            textClass="text-[11px]"
                          />
                          <div className="min-w-0 flex-1">
                            <h3
                              className="text-[13.5px] font-semibold truncate leading-snug"
                              style={{ color: 'var(--ios-label)' }}
                            >
                              {folder.username}
                            </h3>
                            <p
                              className="text-[12px] tabular-nums truncate"
                              style={{ color: 'var(--ios-secondary-label)' }}
                            >
                              {folder.posts.length.toLocaleString()}{' '}
                              {folder.posts.length === 1 ? 'post' : 'posts'}
                              {colCount > 0 ? ` · ${colCount} ${colCount === 1 ? 'folder' : 'folders'}` : ''}
                            </p>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Create Collection Sheet */}
      <IosSheet
        open={showNewModal}
        onClose={() => setShowNewModal(false)}
        title={activeCreatorFolder ? 'New creator collection' : 'New collection'}
        rightAction={<span />}
        footer={
          <button
            type="submit"
            form="new-collection-form"
            className="ios-btn-primary w-full py-2.5 min-h-[44px] rounded-[8px] text-[14px] font-semibold"
          >
            {activeCreatorFolder ? 'Create collection' : 'Create'}
          </button>
        }
      >
        <form id="new-collection-form" onSubmit={e => void handleCreate(e)} className="space-y-4">
          <div className="space-y-3">
            <div>
              <label
                className="block text-[12px] font-medium mb-1.5"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                Collection name
              </label>
              <input
                type="text"
                autoFocus
                value={newColName}
                onChange={e => setNewColName(e.target.value)}
                placeholder={
                  activeCreatorFolder
                    ? `e.g., ${activeCreatorFolder.username} favorites`
                    : 'Collection name'
                }
                className="ios-input w-full rounded-[8px] px-3 py-2.5 min-h-[42px] text-[14px] focus:outline-none"
                required
              />
            </div>

            <div>
              <label
                className="block text-[12px] font-medium mb-1.5"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                Description (optional)
              </label>
              <textarea
                value={newColDesc}
                onChange={e => setNewColDesc(e.target.value)}
                placeholder="Add a short note about this collection"
                className="ios-input w-full rounded-[8px] px-3 py-2.5 text-[13px] focus:outline-none resize-none h-20"
              />
            </div>

            {activeCreatorFolder && (
              <div
                className="pt-3 border-t flex items-center justify-between gap-3"
                style={{ borderColor: 'var(--ios-separator)' }}
              >
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium" style={{ color: 'var(--ios-label)' }}>
                    Include @{activeCreatorFolder.username} posts
                  </div>
                  <div
                    className="text-[12px] tabular-nums"
                    style={{ color: 'var(--ios-secondary-label)' }}
                  >
                    {activeCreatorFolder.posts.length.toLocaleString()} saved posts
                  </div>
                </div>
                <IosSwitch
                  checked={includeCreatorPostsOnCreate}
                  onChange={setIncludeCreatorPostsOnCreate}
                  ariaLabel="Include creator saved posts"
                />
              </div>
            )}
          </div>
        </form>
      </IosSheet>

      {/* Edit Collection & Cover Sheet */}
      <IosSheet
        open={Boolean(editingCollection)}
        onClose={() => setEditingCollection(null)}
        title="Edit collection"
        rightAction={<span />}
        footer={
          <button
            type="submit"
            form="edit-collection-form"
            className="ios-btn-primary w-full py-2.5 min-h-[44px] rounded-[8px] text-[14px] font-semibold"
          >
            Save
          </button>
        }
      >
        {editingCollection && (
          <form id="edit-collection-form" onSubmit={e => void handleSaveEdit(e)} className="space-y-5">
            {/* Cover Preview & Upload */}
            <div className="flex flex-col items-center gap-2.5 pb-4 border-b" style={{ borderColor: 'var(--ios-separator)' }}>
              <div className="w-24 h-24">
                <CollageThumb
                  previewPosts={getCollectionPreviewPosts(
                    { ...editingCollection, coverPostIds: editCoverPostIds },
                    postsByCollection.get(editingCollection.id) || []
                  )}
                  coverImageUrl={editCoverUrl}
                />
              </div>
              <div className="flex items-center gap-3">
                <label
                  className="text-[13px] font-semibold cursor-pointer hover:opacity-75 flex items-center gap-1.5"
                  style={{ color: 'var(--ios-blue)' }}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Change cover</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={e => void handleCoverFileChange(e.target.files?.[0])}
                  />
                </label>
                {editCoverUrl && (
                  <button
                    type="button"
                    onClick={() => setEditCoverUrl(undefined)}
                    className="text-[13px] font-medium hover:opacity-75"
                    style={{ color: 'var(--ios-red)' }}
                  >
                    Remove
                  </button>
                )}
              </div>
              {editCoverError && (
                <p className="text-[12px]" style={{ color: 'var(--ios-red)' }}>
                  {editCoverError}
                </p>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label
                  className="block text-[12px] font-medium mb-1.5"
                  style={{ color: 'var(--ios-secondary-label)' }}
                >
                  Name
                </label>
                <input
                  type="text"
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  className="ios-input w-full rounded-[8px] px-3 py-2.5 min-h-[42px] text-[14px] focus:outline-none"
                  required
                />
              </div>

              <div>
                <label
                  className="block text-[12px] font-medium mb-1.5"
                  style={{ color: 'var(--ios-secondary-label)' }}
                >
                  Description
                </label>
                <textarea
                  value={editDesc}
                  onChange={e => setEditDesc(e.target.value)}
                  className="ios-input w-full rounded-[8px] px-3 py-2.5 text-[13px] focus:outline-none resize-none h-20"
                />
              </div>

              <div>
                <label
                  className="block text-[12px] font-medium mb-1.5"
                  style={{ color: 'var(--ios-secondary-label)' }}
                >
                  Parent folder
                </label>
                <select
                  value={editParentId}
                  onChange={e => setEditParentId(e.target.value)}
                  className="ios-input w-full rounded-[8px] px-3 py-2 text-[13px] min-h-[40px]"
                >
                  <option value="">Top level (no parent)</option>
                  {collections
                    .filter(
                      c => c.id !== editingCollection.id && c.parentId !== editingCollection.id
                    )
                    .map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>

              <div
                className="pt-3 border-t flex items-center justify-between gap-3"
                style={{ borderColor: 'var(--ios-separator)' }}
              >
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium" style={{ color: 'var(--ios-label)' }}>
                    Pin to sidebar
                  </div>
                  <div className="text-[12px]" style={{ color: 'var(--ios-secondary-label)' }}>
                    Keep this collection at the top
                  </div>
                </div>
                <IosSwitch
                  checked={editPinned}
                  onChange={setEditPinned}
                  ariaLabel="Pin collection"
                />
              </div>
            </div>

            {(postsByCollection.get(editingCollection.id) || []).length > 0 && (
              <div
                className="pt-3 border-t space-y-2"
                style={{ borderColor: 'var(--ios-separator)' }}
              >
                <div
                  className="flex items-center justify-between text-[12px]"
                  style={{ color: 'var(--ios-secondary-label)' }}
                >
                  <span>Choose up to 4 collage posts</span>
                  {editCoverPostIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setEditCoverPostIds([])}
                      className="font-semibold hover:opacity-75"
                      style={{ color: 'var(--ios-blue)' }}
                    >
                      Reset
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {(postsByCollection.get(editingCollection.id) || [])
                    .slice(0, 15)
                    .map(p => {
                      const url = getPostDisplayUrl(p);
                      if (!url) return null;
                      const slotIdx = editCoverPostIds.indexOf(p.id);
                      const isInCollage = slotIdx >= 0;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setEditCoverUrl(undefined);
                            setEditCoverPostIds(prev => {
                              if (prev.includes(p.id)) return prev.filter(id => id !== p.id);
                              if (prev.length >= 4) return [...prev.slice(1), p.id];
                              return [...prev, p.id];
                            });
                          }}
                          className="aspect-square rounded-[6px] overflow-hidden relative"
                          style={
                            isInCollage
                              ? { boxShadow: '0 0 0 2px var(--ios-blue)' }
                              : undefined
                          }
                        >
                          <InstagramImage
                            postId={p.id}
                            src={url}
                            shortcode={p.shortcode}
                            mediaStatus={p.mediaStatus}
                            alt=""
                            preferThumb
                            className="w-full h-full object-cover"
                          />
                          {isInCollage && (
                            <span
                              className="absolute top-1 left-1 w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center text-white"
                              style={{ backgroundColor: 'var(--ios-blue)' }}
                            >
                              {slotIdx + 1}
                            </span>
                          )}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}
          </form>
        )}
      </IosSheet>

      {/* Merge Collection Into Target Sheet */}
      <IosSheet
        open={Boolean(showMergePicker && activeCollection && onMergeCollection)}
        onClose={() => setShowMergePicker(false)}
        title={activeCollection ? `Merge "${activeCollection.name}"` : 'Merge collection'}
        rightAction={<span />}
      >
        {activeCollection && onMergeCollection && (
          <div className="space-y-3">
            <p className="text-[13px]" style={{ color: 'var(--ios-secondary-label)' }}>
              Move all {allCollectionPosts.length.toLocaleString()} posts into another collection
              and remove “{activeCollection.name}”.
            </p>
            <div
              className="border-t divide-y divide-[var(--ios-separator)]"
              style={{ borderColor: 'var(--ios-separator)' }}
            >
              {collections
                .filter(c => c.id !== activeCollection.id)
                .map(target => {
                  const targetPosts = postsByCollection.get(target.id) || [];
                  return (
                    <button
                      key={target.id}
                      type="button"
                      onClick={async () => {
                        const srcId = activeCollection.id;
                        setShowMergePicker(false);
                        await onMergeCollection(srcId, target.id);
                        setActiveCollectionId(target.id);
                      }}
                      className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--ios-fill-secondary)] transition-colors px-1"
                      style={{ borderColor: 'var(--ios-separator)' }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 shrink-0">
                          <CollageThumb
                            previewPosts={getCollectionPreviewPosts(target, targetPosts)}
                            coverImageUrl={target.coverImageUrl}
                            className="rounded-[6px]"
                          />
                        </div>
                        <div className="min-w-0">
                          <div
                            className="text-[14px] font-semibold truncate"
                            style={{ color: 'var(--ios-label)' }}
                          >
                            {target.name}
                          </div>
                          <div
                            className="text-[12px] tabular-nums"
                            style={{ color: 'var(--ios-secondary-label)' }}
                          >
                            {targetPosts.length.toLocaleString()}{' '}
                            {targetPosts.length === 1 ? 'post' : 'posts'}
                          </div>
                        </div>
                      </div>
                      <GitMerge
                        className="w-4 h-4 shrink-0"
                        style={{ color: 'var(--ios-secondary-label)' }}
                      />
                    </button>
                  );
                })}
            </div>
          </div>
        )}
      </IosSheet>
    </div>
  );
};
