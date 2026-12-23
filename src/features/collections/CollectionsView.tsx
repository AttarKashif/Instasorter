import React, { useState, useMemo } from 'react';
import { Collection, Post, PostFilterType, LayoutMode, SmartCollection } from '../../types';
import { VirtualizedBookmarkFeed } from '../../components/ui/VirtualizedBookmarkFeed';
import { describeSmartRules, evaluateSmartCollection } from '../../utils/smartCollections';
import { InstagramImage } from '../../components/ui/InstagramImage';
import {
  getPostDisplayUrl,
  isPostSinglePic,
  isPostCarousel,
  isPostVideo,
} from '../../utils/instagram';
import { PullToRefreshResult } from '../../components/ios/PullToRefresh';
import { IosSearchBar } from '../../components/ios/IosSearchBar';
import { IosSegmentedControl } from '../../components/ios/IosSegmentedControl';
import { IosSheet } from '../../components/ios/IosSheet';
import { IosInsetGroup, IosListRow, IosSwitch } from '../../components/ios/IosInsetGroup';
import { isPostDragEvent, readDraggedPostIds } from '../../utils/dragDrop';
import {
  Folder,
  FolderPlus,
  Plus,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Grid,
  Rows3,
  Image,
  Layers,
  Play,
  Check,
  User,
  Pin,
  Pencil,
  Upload,
  MoreHorizontal,
  Sparkles,
  FolderTree,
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
  smartCollections?: SmartCollection[];
  onDeleteSmartCollection?: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onDeletePost: (id: string) => void;
  onUpdateCollections: (postId: string, collectionIds: string[]) => void;
  onSelectPost: (post: Post, contextPosts?: Post[], highlightQuery?: string) => void;
  onSelectCreator?: (creatorUsername: string) => void;
  onRefreshPost?: (post: Post) => void;
  onRecheckCachedMedia?: (targetPostIds?: string[]) => Promise<PullToRefreshResult | void>;
  initialActiveCollectionId?: string | null;
  onConsumeInitialCollectionId?: () => void;
  inspectedPostId?: string | null;
}

type FolderTab = 'collections' | 'creators';

function CollageThumb({
  previewPosts,
  coverImageUrl,
}: {
  previewPosts: Post[];
  coverImageUrl?: string;
}) {
  if (coverImageUrl) {
    return (
      <div
        className="aspect-square w-full rounded-[16px] overflow-hidden"
        style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
      >
        <img
          src={coverImageUrl}
          alt=""
          className="w-full h-full object-cover"
          loading="lazy"
        />
      </div>
    );
  }
  const slots = [0, 1, 2, 3];
  return (
    <div
      className="aspect-square w-full rounded-[16px] overflow-hidden grid grid-cols-2 grid-rows-2 gap-0.5"
      style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
    >
      {slots.map(idx => {
        const p = previewPosts[idx];
        if (!p) {
          return (
            <div
              key={idx}
              className="w-full h-full flex items-center justify-center"
              style={{ backgroundColor: 'var(--ios-fill)' }}
            >
              {idx === 0 && previewPosts.length === 0 ? (
                <Folder className="w-5 h-5" style={{ color: 'var(--ios-tertiary-label)' }} />
              ) : null}
            </div>
          );
        }
        return (
          <InstagramImage
            key={p.id}
            postId={p.id}
            src={getPostDisplayUrl(p)}
            shortcode={p.shortcode}
            mediaStatus={p.mediaStatus}
            alt={p.caption || `@${p.creatorUsername}`}
            className="w-full h-full"
          />
        );
      })}
    </div>
  );
}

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

export const CollectionsView: React.FC<CollectionsViewProps> = ({
  collections,
  posts,
  onAddCollection,
  onAssignPostsToCollection,
  onUpdateCollection,
  onReorderCollections,
  onDeleteCollection,
  smartCollections = [],
  onDeleteSmartCollection,
  onToggleFavorite,
  onDeletePost,
  onUpdateCollections,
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

  // Track collections created directly inside a creator folder so even 0-item ones stay visible in that folder
  const [creatorFolderCollectionIds, setCreatorFolderCollectionIds] = useState<
    Record<string, string[]>
  >({});

  const [layoutMode, setLayoutMode] = useState<LayoutMode>('grid');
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
  const [editCoverError, setEditCoverError] = useState<string | null>(null);
  const [dropTargetColId, setDropTargetColId] = useState<string | null>(null);
  const [openColMenuId, setOpenColMenuId] = useState<string | null>(null);

  const [collectionSearch, setCollectionSearch] = useState('');
  const [filterType, setFilterType] = useState<PostFilterType>('all');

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
          posts: [],
          collectionIds: new Set<string>(),
        };
        map.set(username, entry);
      }
      if (!entry.fullName && p.creatorFullName) {
        entry.fullName = p.creatorFullName;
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
    const list = !q
      ? collections.filter(c => !c.parentId || !collections.some(p => p.id === c.parentId))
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
    return collections
      .map(col => {
        const matchingPosts = activeCreatorFolder.posts.filter(p =>
          p.collectionIds?.includes(col.id)
        );
        if (matchingPosts.length === 0 && !scopedIds.has(col.id)) return null;
        return {
          collection: col,
          posts: matchingPosts,
        };
      })
      .filter((item): item is { collection: Collection; posts: Post[] } => item !== null);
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
  }, [activeSmartCollection, smartCollectionCounts, activeCollectionId, allCollectionPosts, activeCreatorFolder, activeCreatorCollectionId]);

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
    setNewColDesc(activeCreatorUsername ? `Creator collection inside @${activeCreatorUsername}` : '');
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

  return (
    <div className="space-y-5">
      {/* Clean Toolbar Row (no duplicate page title) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 flex-wrap">
          {!isInsideFolder && (
            <IosSegmentedControl<FolderTab>
              value={folderTab}
              onChange={setFolderTab}
              ariaLabel="Collections view"
              options={[
                { id: 'collections', label: 'Collections' },
                { id: 'creators', label: 'By Creator' },
              ]}
            />
          )}
          <span className="text-xs tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
            {collections.length.toLocaleString()} {collections.length === 1 ? 'collection' : 'collections'} ·{' '}
            {creatorFolders.length.toLocaleString()} {creatorFolders.length === 1 ? 'creator' : 'creators'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {isInsideFolder && (
            <IosSegmentedControl
              value={layoutMode}
              onChange={setLayoutMode}
              compact
              ariaLabel="Layout Mode"
              options={[
                { id: 'grid', label: 'Grid', hideLabel: true, icon: <Grid className="w-4 h-4" /> },
                { id: 'list', label: 'Feed', hideLabel: true, icon: <Rows3 className="w-4 h-4" /> },
              ]}
            />
          )}

          <button
            type="button"
            onClick={openNewCollectionModal}
            className="ios-btn-primary flex items-center gap-1.5 font-semibold px-4 py-2 min-h-[40px] sm:min-h-[36px] rounded-[10px] text-xs whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>
              {activeCreatorFolder
                ? 'New Sub-Collection'
                : activeCollection
                ? 'New Sub-Folder'
                : 'New Collection'}
            </span>
          </button>
        </div>
      </div>

      {/* Inside Smart Collection */}
      {activeSmartCollection ? (
        <div className="space-y-5">
          <div className="ios-grouped flex items-center justify-between gap-3 px-4 py-2.5 sm:py-3">
            <button
              type="button"
              onClick={resetDrilldown}
              className="flex items-center gap-1 text-sm font-medium min-h-[44px] sm:min-h-[36px] shrink-0"
              style={{ color: 'var(--ios-blue)' }}
            >
              <ChevronLeft className="w-4 h-4 -ml-1" />
              <span>Collections</span>
            </button>
            <div className="text-right min-w-0">
              <h2 className="ios-display text-sm font-bold truncate flex items-center justify-end gap-1.5" style={{ color: 'var(--ios-label)' }}>
                <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ios-blue)' }} />
                <span>{activeSmartCollection.name}</span>
              </h2>
              <p className="text-[11px] truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
                {describeSmartRules(activeSmartCollection.rules)} · {activeBasePosts.length} matches
              </p>
            </div>
          </div>

          {visiblePosts.length > 0 ? (
            <VirtualizedBookmarkFeed
              posts={visiblePosts}
              collections={collections}
              layoutMode={layoutMode}
              onToggleFavorite={onToggleFavorite}
              onDelete={onDeletePost}
              onUpdateCollections={onUpdateCollections}
              onSelectPost={post => onSelectPost(post, visiblePosts, collectionSearch)}
              onSelectCreator={onSelectCreator}
              onRefreshPost={onRefreshPost}
              onRecheckCachedMedia={onRecheckCachedMedia}
              highlightQuery={collectionSearch}
              onTagClick={tag => setCollectionSearch(tag)}
              inspectedPostId={inspectedPostId}
            />
          ) : (
            <div className="ios-grouped text-center py-16">
              <Sparkles className="w-9 h-9 mx-auto mb-2" style={{ color: 'var(--ios-tertiary-label)' }} />
              <h3 className="ios-display text-base font-medium" style={{ color: 'var(--ios-label)' }}>
                No posts match this smart filter yet
              </h3>
            </div>
          )}
        </div>
      ) : activeCollectionId && activeCollection ? (
        <div className="space-y-5">
          <div className="ios-grouped flex items-center justify-between gap-3 px-4 py-2.5 sm:py-3">
            <button
              type="button"
              onClick={() => {
                if (activeCollection.parentId) {
                  setActiveCollectionId(activeCollection.parentId);
                } else {
                  resetDrilldown();
                }
              }}
              className="flex items-center gap-1 text-sm font-medium min-h-[44px] sm:min-h-[36px] shrink-0"
              style={{ color: 'var(--ios-blue)' }}
            >
              <ChevronLeft className="w-4 h-4 -ml-1" />
              <span>
                {activeCollection.parentId
                  ? collections.find(c => c.id === activeCollection.parentId)?.name || 'Collections'
                  : 'Collections'}
              </span>
            </button>
            <div className="text-right min-w-0">
              <h2 className="ios-display text-sm font-bold truncate" style={{ color: 'var(--ios-label)' }}>
                {activeCollection.name}
              </h2>
              <p className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                {allCollectionPosts.length.toLocaleString()} saved posts
              </p>
            </div>
          </div>

          {/* Nested Sub-Folders inside this Collection */}
          {(childCollectionsMap.get(activeCollection.id) || []).length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {(childCollectionsMap.get(activeCollection.id) || []).map(sub => {
                const subPosts = postsByCollection.get(sub.id) || [];
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setActiveCollectionId(sub.id)}
                    className="ios-card card-hover-lift p-2.5 rounded-[16px] text-left flex flex-col gap-2"
                  >
                    <CollageThumb previewPosts={subPosts.slice(0, 4)} coverImageUrl={sub.coverImageUrl} />
                    <div className="px-0.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate flex items-center gap-1" style={{ color: 'var(--ios-label)' }}>
                          <FolderTree className="w-3 h-3 shrink-0" style={{ color: 'var(--ios-blue)' }} />
                          <span className="truncate">{sub.name}</span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                          {subPosts.length} posts
                        </div>
                      </div>
                      <ChevronRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ios-tertiary-label)' }} />
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <IosSegmentedControl
              value={filterType}
              onChange={setFilterType}
              ariaLabel="Collection Media Filter"
              options={[
                { id: 'all', label: `All (${allCollectionPosts.length})`, icon: <Grid className="w-3.5 h-3.5" /> },
                { id: 'image', label: 'Photos', icon: <Image className="w-3.5 h-3.5" /> },
                { id: 'carousel', label: 'Carousels', icon: <Layers className="w-3.5 h-3.5" /> },
                { id: 'video', label: 'Reels', icon: <Play className="w-3.5 h-3.5" /> },
              ]}
            />

            <IosSearchBar
              value={collectionSearch}
              onChange={setCollectionSearch}
              placeholder="Search collection"
              className="sm:w-64"
            />
          </div>

          {visiblePosts.length > 0 ? (
            <VirtualizedBookmarkFeed
              posts={visiblePosts}
              collections={collections}
              layoutMode={layoutMode}
              onToggleFavorite={onToggleFavorite}
              onDelete={onDeletePost}
              onUpdateCollections={onUpdateCollections}
              onSelectPost={post => onSelectPost(post, visiblePosts, collectionSearch)}
              onSelectCreator={onSelectCreator}
              onRefreshPost={onRefreshPost}
              onRecheckCachedMedia={onRecheckCachedMedia}
              highlightQuery={collectionSearch}
              onTagClick={tag => setCollectionSearch(tag)}
              inspectedPostId={inspectedPostId}
            />
          ) : (
            <div className="ios-grouped text-center py-16">
              <Folder className="w-9 h-9 mx-auto mb-2" style={{ color: 'var(--ios-tertiary-label)' }} />
              <h3 className="ios-display text-base font-medium" style={{ color: 'var(--ios-label)' }}>
                No posts in this collection
              </h3>
            </div>
          )}
        </div>
      ) : activeCreatorFolder ? (
        /* Inside a Creator Folder (with Creator Collections inside) */
        <div className="space-y-5">
          {/* Creator Folder Header Bar */}
          <div className="ios-grouped flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 sm:py-3 relative">
            <button
              type="button"
              onClick={resetDrilldown}
              className="flex items-center gap-1 text-sm font-medium min-h-[44px] sm:min-h-[36px] shrink-0"
              style={{ color: 'var(--ios-blue)' }}
            >
              <ChevronLeft className="w-4 h-4 -ml-1" />
              <span>Collections</span>
            </button>

            <div className="flex items-center gap-2.5 min-w-0 ml-auto flex-wrap justify-end">
              <div className="ig-avatar-ring shrink-0">
                <div
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold uppercase"
                  style={{
                    backgroundColor: 'var(--ios-surface-solid)',
                    color: 'var(--ios-label)',
                  }}
                >
                  {activeCreatorFolder.username.slice(0, 1)}
                </div>
              </div>
              <div className="min-w-0 text-left sm:text-right">
                <h2 className="ios-display text-sm font-bold truncate" style={{ color: 'var(--ios-label)' }}>
                  @{activeCreatorFolder.username}
                </h2>
                <p className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                  {activeCreatorFolder.posts.length.toLocaleString()} posts ·{' '}
                  {creatorCollectionsInFolder.length.toLocaleString()} collections
                </p>
              </div>

              {onAssignPostsToCollection && collections.length > 0 && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowAssignMenu(prev => !prev)}
                    className="ios-btn-tinted px-3.5 py-2 sm:py-1.5 min-h-[44px] sm:min-h-[36px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>Add to Collection</span>
                  </button>

                  {showAssignMenu && (
                    <>
                      <div
                        className="fixed inset-0 z-40 bg-black/40 sm:bg-transparent backdrop-blur-[2px] sm:backdrop-blur-none"
                        onClick={() => setShowAssignMenu(false)}
                      />
                      <div
                        className="animate-popover-in fixed inset-x-0 bottom-0 z-50 rounded-t-[28px] p-4 pb-[calc(24px+env(safe-area-inset-bottom,0px))] sm:p-2 sm:inset-x-auto sm:bottom-auto sm:absolute sm:right-0 sm:top-10 sm:w-64 sm:max-w-[calc(100vw-24px)] sm:rounded-[18px] border space-y-1.5"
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
                          className="px-2.5 py-1 text-xs sm:text-[11px] font-semibold"
                          style={{ color: 'var(--ios-tertiary-label)' }}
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
                                className="w-full flex items-center justify-between gap-2 px-3 py-2.5 min-h-[44px] sm:min-h-[38px] rounded-[12px] text-[13px] sm:text-xs font-medium text-left transition-colors hover:bg-[var(--ios-fill-secondary)]"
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

          {/* Creator Collections Shelf Inside Creator Folder */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-1 flex-wrap">
              <h3 className="text-[13px] font-semibold truncate" style={{ color: 'var(--ios-secondary-label)' }}>
                Collections in @{activeCreatorFolder.username}
              </h3>
              <button
                type="button"
                onClick={openNewCollectionModal}
                className="text-xs font-semibold flex items-center gap-1 whitespace-nowrap min-h-[40px] sm:min-h-[32px]"
                style={{ color: 'var(--ios-blue)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Creator Collection</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
              {/* All Saved inside Creator Folder */}
              <button
                type="button"
                onClick={() => setActiveCreatorCollectionId(null)}
                className="ios-card card-hover-lift p-2.5 rounded-[18px] text-left flex flex-col gap-2"
                style={{
                  outline:
                    activeCreatorCollectionId === null
                      ? '2px solid var(--ios-blue)'
                      : 'none',
                }}
              >
                <CollageThumb previewPosts={activeCreatorFolder.posts.slice(0, 4)} />
                <div className="px-0.5">
                  <div className="text-xs font-bold truncate" style={{ color: 'var(--ios-label)' }}>
                    All Saved
                  </div>
                  <div className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                    {activeCreatorFolder.posts.length.toLocaleString()} posts
                  </div>
                </div>
              </button>

              {/* Individual Creator Collections */}
              {creatorCollectionsInFolder.map(({ collection, posts: scopedPosts }) => {
                const selected = activeCreatorCollectionId === collection.id;
                return (
                  <button
                    key={collection.id}
                    type="button"
                    onClick={() => setActiveCreatorCollectionId(collection.id)}
                    className="ios-card card-hover-lift p-2.5 rounded-[18px] text-left flex flex-col gap-2"
                    style={{
                      outline: selected ? '2px solid var(--ios-blue)' : 'none',
                    }}
                  >
                    <CollageThumb previewPosts={scopedPosts.slice(0, 4)} />
                    <div className="px-0.5">
                      <div className="text-xs font-bold truncate" style={{ color: 'var(--ios-label)' }}>
                        {collection.name}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                        {scopedPosts.length.toLocaleString()} posts
                      </div>
                    </div>
                  </button>
                );
              })}

              {/* Quick Create Card */}
              <button
                type="button"
                onClick={openNewCollectionModal}
                className="p-2.5 rounded-[18px] border-2 border-dashed flex flex-col items-center justify-center gap-2 min-h-[140px] transition-colors hover:bg-[var(--ios-fill-secondary)]"
                style={{
                  borderColor: 'var(--ios-separator-strong)',
                  color: 'var(--ios-blue)',
                }}
              >
                <div
                  className="w-10 h-10 rounded-full flex items-center justify-center"
                  style={{ backgroundColor: 'var(--ios-blue-tint)' }}
                >
                  <Plus className="w-5 h-5" />
                </div>
                <span className="text-xs font-semibold text-center px-2">
                  New Creator Collection
                </span>
              </button>
            </div>
          </div>

          {/* Creator Posts Media Filter + Search */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <IosSegmentedControl
              value={filterType}
              onChange={setFilterType}
              ariaLabel="Creator Collection Media Filter"
              options={[
                { id: 'all', label: `All (${activeBasePosts.length})`, icon: <Grid className="w-3.5 h-3.5" /> },
                { id: 'image', label: 'Photos', icon: <Image className="w-3.5 h-3.5" /> },
                { id: 'carousel', label: 'Carousels', icon: <Layers className="w-3.5 h-3.5" /> },
                { id: 'video', label: 'Reels', icon: <Play className="w-3.5 h-3.5" /> },
              ]}
            />

            <IosSearchBar
              value={collectionSearch}
              onChange={setCollectionSearch}
              placeholder={`Search @${activeCreatorFolder.username}`}
              className="sm:w-64"
            />
          </div>

          {visiblePosts.length > 0 ? (
            <VirtualizedBookmarkFeed
              posts={visiblePosts}
              collections={collections}
              layoutMode={layoutMode}
              onToggleFavorite={onToggleFavorite}
              onDelete={onDeletePost}
              onUpdateCollections={onUpdateCollections}
              onSelectPost={post => onSelectPost(post, visiblePosts, collectionSearch)}
              onSelectCreator={onSelectCreator}
              onRefreshPost={onRefreshPost}
              onRecheckCachedMedia={onRecheckCachedMedia}
              highlightQuery={collectionSearch}
              onTagClick={tag => setCollectionSearch(tag)}
              inspectedPostId={inspectedPostId}
            />
          ) : (
            <div className="ios-grouped text-center py-16 space-y-2">
              <Folder className="w-9 h-9 mx-auto" style={{ color: 'var(--ios-tertiary-label)' }} />
              <h3 className="ios-display text-base font-medium" style={{ color: 'var(--ios-label)' }}>
                No matching posts in this creator collection
              </h3>
              {activeCreatorCollectionId && (
                <button
                  type="button"
                  onClick={() => setActiveCreatorCollectionId(null)}
                  className="text-xs font-semibold min-h-[40px] px-3"
                  style={{ color: 'var(--ios-blue)' }}
                >
                  Show all posts by @{activeCreatorFolder.username}
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        /* Root Collections + Creator Folders Screen */
        <div className="space-y-5">
          <IosSearchBar
            value={overviewSearch}
            onChange={setOverviewSearch}
            placeholder={folderTab === 'collections' ? 'Search collections' : 'Search creators'}
            className="sm:max-w-sm"
          />

          {/* Smart Collections Shelf */}
          {folderTab === 'collections' && smartCollections.length > 0 && !overviewSearch.trim() && (
            <section className="space-y-2.5">
              <h3 className="px-1 text-[13px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--ios-secondary-label)' }}>
                <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--ios-blue)' }} />
                <span>Smart Collections</span>
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {smartCollections.map(sc => {
                  const matched = smartCollectionCounts.get(sc.id) || [];
                  return (
                    <div
                      key={sc.id}
                      onClick={() => setActiveSmartId(sc.id)}
                      className="ios-card card-hover-lift rounded-[14px] px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-[13.5px] font-semibold truncate flex items-center gap-1.5" style={{ color: 'var(--ios-label)' }}>
                          <span>{sc.name}</span>
                        </div>
                        <div className="text-[11.5px] truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
                          {describeSmartRules(sc.rules)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-mono tabular-nums font-semibold" style={{ color: 'var(--ios-blue)' }}>
                          {matched.length}
                        </span>
                        {onDeleteSmartCollection && (
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              onDeleteSmartCollection(sc.id);
                            }}
                            aria-label={`Delete smart collection ${sc.name}`}
                            className="w-7 h-7 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-red-tint)] transition-colors"
                            style={{ color: 'var(--ios-tertiary-label)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Standard Collections Grid (drag to reorder or drop posts to assign) */}
          {folderTab === 'collections' && (
            <section className="space-y-3">
              {filteredOverviewCollections.length === 0 ? (
                <div className="ios-grouped py-10 text-center text-xs" style={{ color: 'var(--ios-secondary-label)' }}>
                  No collections match your filter.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                  {filteredOverviewCollections.map(col => {
                    const colPosts = postsByCollection.get(col.id) || [];
                    const subCount = (childCollectionsMap.get(col.id) || []).length;
                    const isDropTarget = dropTargetColId === col.id;
                    return (
                      <div
                        key={col.id}
                        draggable={Boolean(onReorderCollections)}
                        onDragStart={e => {
                          if (!onReorderCollections) return;
                          e.dataTransfer.setData(COL_DRAG_MIME, col.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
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
                        className="ios-card card-hover-lift p-2.5 sm:p-3 rounded-[20px] cursor-pointer hover:opacity-95 flex flex-col gap-2.5 group"
                        style={
                          isDropTarget
                            ? {
                                boxShadow: '0 0 0 2px var(--ios-blue)',
                                backgroundColor: 'var(--ios-blue-tint)',
                              }
                            : undefined
                        }
                        title={subCount > 0 ? `${col.name} (${subCount} sub-folders)` : col.name}
                      >
                        <div className="relative">
                          <CollageThumb
                            previewPosts={colPosts.slice(0, 4)}
                            coverImageUrl={col.coverImageUrl}
                          />
                          {col.pinned && (
                            <span
                              className="absolute top-1.5 left-1.5 w-7 h-7 rounded-full flex items-center justify-center bg-black/62 text-white"
                              title="Pinned collection"
                            >
                              <Pin className="w-3.5 h-3.5 fill-current" />
                            </span>
                          )}
                          <div className="absolute top-1.5 right-1.5">
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                setOpenColMenuId(prev => (prev === col.id ? null : col.id));
                              }}
                              className="w-8 h-8 rounded-full flex items-center justify-center bg-black/62 text-white hover:bg-black/80 transition-colors"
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
                                  className="ios-glass animate-popover-in absolute right-0 top-9 w-44 rounded-[14px] py-1 z-30"
                                  style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
                                  onClick={e => e.stopPropagation()}
                                >
                                  {onUpdateCollection && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenColMenuId(null);
                                          void onUpdateCollection({ ...col, pinned: !col.pinned });
                                        }}
                                        className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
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
                                        className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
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
                                    className="w-full px-3 min-h-[36px] text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--ios-fill)]"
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

                        <div className="px-0.5 space-y-0.5">
                          <h3 className="ios-display text-sm font-bold truncate" style={{ color: 'var(--ios-label)' }}>
                            {col.name}
                          </h3>
                          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--ios-secondary-label)' }}>
                            <span className="font-mono tabular-nums">{colPosts.length.toLocaleString()} posts</span>
                            <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--ios-tertiary-label)' }} />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Creator Folders Grid */}
          {folderTab === 'creators' && (
            <section className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <p className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                  Open a creator to organize sub-collections inside their folder.
                </p>
              </div>

              {filteredCreatorFolders.length === 0 ? (
                <div className="ios-grouped py-10 text-center text-xs" style={{ color: 'var(--ios-secondary-label)' }}>
                  No creator folders match your search.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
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
                        className="ios-card card-hover-lift p-3 rounded-[20px] cursor-pointer hover:opacity-95 flex flex-col gap-2.5 text-left"
                      >
                        <div className="relative w-full">
                          <CollageThumb previewPosts={folder.posts.slice(0, 4)} />
                          <div
                            className="absolute -bottom-2.5 left-2.5 w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold uppercase shadow-sm border-2"
                            style={{
                              backgroundColor: 'var(--ios-surface)',
                              color: 'var(--ios-label)',
                              borderColor: 'var(--ios-surface)',
                            }}
                          >
                            {folder.username.slice(0, 1) || <User className="w-3.5 h-3.5" />}
                          </div>
                        </div>

                        <div className="px-0.5 pt-1.5 space-y-0.5 w-full">
                          <h3 className="ios-display text-sm font-bold truncate" style={{ color: 'var(--ios-label)' }}>
                            @{folder.username}
                          </h3>
                          <div className="flex items-center justify-between text-xs gap-2" style={{ color: 'var(--ios-secondary-label)' }}>
                            <span className="font-mono tabular-nums truncate">
                              {folder.posts.length.toLocaleString()} posts
                              {colCount > 0 ? ` · ${colCount} col` : ''}
                            </span>
                            <ChevronRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ios-tertiary-label)' }} />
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

      {/* Create Collection / Creator Collection Sheet Modal */}
      <IosSheet
        open={showNewModal}
        onClose={() => setShowNewModal(false)}
        title={activeCreatorFolder ? 'New Creator Collection' : 'New Collection'}
        rightAction={<span />}
        footer={
          <button
            type="submit"
            form="new-collection-form"
            className="ios-btn-primary w-full py-3 min-h-[48px] rounded-[12px] text-sm font-semibold"
          >
            {activeCreatorFolder ? 'Create Creator Collection' : 'Create Collection'}
          </button>
        }
      >
        <form id="new-collection-form" onSubmit={e => void handleCreate(e)} className="space-y-4">
          <IosInsetGroup>
            <div className="p-4 space-y-3" style={{ borderColor: 'var(--ios-separator)' }}>
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--ios-tertiary-label)' }}>
                  Name
                </label>
                <input
                  type="text"
                  autoFocus
                  value={newColName}
                  onChange={e => setNewColName(e.target.value)}
                  placeholder={
                    activeCreatorFolder
                      ? `e.g., @${activeCreatorFolder.username} Tutorials`
                      : 'e.g., UI Inspiration, Travel...'
                  }
                  className="ios-input w-full rounded-[12px] px-3.5 py-2.5 min-h-[44px] text-sm focus:outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--ios-tertiary-label)' }}>
                  Description (optional)
                </label>
                <textarea
                  value={newColDesc}
                  onChange={e => setNewColDesc(e.target.value)}
                  className="ios-input w-full rounded-[12px] px-3.5 py-2.5 text-xs focus:outline-none resize-none h-20"
                />
              </div>
            </div>

            {activeCreatorFolder && (
              <IosListRow
                label={`Include @${activeCreatorFolder.username}'s posts`}
                subtitle={`${activeCreatorFolder.posts.length.toLocaleString()} saved posts`}
                trailing={
                  <IosSwitch
                    checked={includeCreatorPostsOnCreate}
                    onChange={setIncludeCreatorPostsOnCreate}
                    ariaLabel="Include creator saved posts"
                  />
                }
              />
            )}
          </IosInsetGroup>
        </form>
      </IosSheet>

      {/* Edit Collection (Rename, Pin & Custom Cover Image) Sheet */}
      <IosSheet
        open={Boolean(editingCollection)}
        onClose={() => setEditingCollection(null)}
        title="Edit Collection"
        rightAction={<span />}
        footer={
          <button
            type="submit"
            form="edit-collection-form"
            className="ios-btn-primary w-full py-3 min-h-[48px] rounded-[12px] text-sm font-semibold"
          >
            Save Changes
          </button>
        }
      >
        {editingCollection && (
          <form id="edit-collection-form" onSubmit={e => void handleSaveEdit(e)} className="space-y-4">
            <IosInsetGroup>
              <div className="p-4 space-y-3" style={{ borderColor: 'var(--ios-separator)' }}>
                <div>
                  <label className="block text-xs font-medium mb-1" style={{ color: 'var(--ios-tertiary-label)' }}>
                    Name
                  </label>
                  <input
                    type="text"
                    value={editName}
                    onChange={e => setEditName(e.target.value)}
                    className="ios-input w-full rounded-[12px] px-3.5 py-2.5 min-h-[44px] text-sm focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1" style={{ color: 'var(--ios-tertiary-label)' }}>
                    Description (optional)
                  </label>
                  <textarea
                    value={editDesc}
                    onChange={e => setEditDesc(e.target.value)}
                    className="ios-input w-full rounded-[12px] px-3.5 py-2.5 text-xs focus:outline-none resize-none h-20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1" style={{ color: 'var(--ios-tertiary-label)' }}>
                    Parent folder (nested organization)
                  </label>
                  <select
                    value={editParentId}
                    onChange={e => setEditParentId(e.target.value)}
                    className="ios-input w-full rounded-[10px] px-3 py-2 text-xs min-h-[40px]"
                  >
                    <option value="">Top level (no parent)</option>
                    {collections
                      .filter(c => c.id !== editingCollection.id && c.parentId !== editingCollection.id)
                      .map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <IosListRow
                label="Pin collection"
                subtitle="Keep at the top of Collections and in the desktop sidebar"
                icon={<Pin className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />}
                trailing={
                  <IosSwitch
                    checked={editPinned}
                    onChange={setEditPinned}
                    ariaLabel="Pin collection"
                  />
                }
              />
            </IosInsetGroup>

            <IosInsetGroup title="Cover Image">
              <div className="p-4 space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-20 h-20 shrink-0">
                    <CollageThumb
                      previewPosts={(postsByCollection.get(editingCollection.id) || []).slice(0, 4)}
                      coverImageUrl={editCoverUrl}
                    />
                  </div>
                  <div className="space-y-2 flex-1 min-w-0">
                    <label className="ios-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload image</span>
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
                        className="block text-xs font-medium hover:underline"
                        style={{ color: 'var(--ios-red)' }}
                      >
                        Use auto collage instead
                      </button>
                    )}
                    {editCoverError && (
                      <p className="text-[11px]" style={{ color: 'var(--ios-red)' }}>
                        {editCoverError}
                      </p>
                    )}
                  </div>
                </div>

                {(postsByCollection.get(editingCollection.id) || []).length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] font-medium" style={{ color: 'var(--ios-tertiary-label)' }}>
                      Or pick a post cover from this collection
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {(postsByCollection.get(editingCollection.id) || [])
                        .slice(0, 10)
                        .map(p => {
                          const url = getPostDisplayUrl(p);
                          if (!url) return null;
                          const isSelected = editCoverUrl === url;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => setEditCoverUrl(url)}
                              className="aspect-square rounded-[10px] overflow-hidden relative"
                              style={
                                isSelected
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
                                className="w-full h-full"
                              />
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>
            </IosInsetGroup>
          </form>
        )}
      </IosSheet>
    </div>
  );
};
