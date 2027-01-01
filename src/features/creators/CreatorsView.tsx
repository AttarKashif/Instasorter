import React, { useState, useMemo, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Collection, CreatorMeta, LayoutMode, Post, PostFilterType } from '../../types';
import { VirtualizedBookmarkFeed } from '../../components/ui/VirtualizedBookmarkFeed';
import { SPRING_SOFT, creatorCardVariants, getViewportStaggerIndex } from '../../utils/motion';
import { InstagramImage } from '../../components/ui/InstagramImage';
import { CreatorAvatar } from '../../components/ui/CreatorAvatar';
import {
  getPostDisplayUrl,
  isPostCarousel,
  isPostSinglePic,
  isPostVideo,
} from '../../utils/instagram';
import { PullToRefreshResult } from '../../components/ios/PullToRefresh';
import { IosSearchBar } from '../../components/ios/IosSearchBar';
import { IosSegmentedControl } from '../../components/ios/IosSegmentedControl';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Grid,
  Image,
  Layers,
  Play,
  Rows3,
  Search,
  Star,
  User,
} from 'lucide-react';

interface CreatorsViewProps {
  posts: Post[];
  collections: Collection[];
  selectedCreator: string | null;
  onSelectCreator: (username: string | null) => void;
  onOpenAllPosts?: () => void;
  onOpenOffline?: () => void;
  onToggleFavorite: (id: string) => void;
  onDelete: (id: string) => void;
  onUpdateCollections: (postId: string, collectionIds: string[]) => void;
  onUpdatePost?: (updated: Post) => void;
  onSelectPost: (post: Post, contextPosts?: Post[], highlightQuery?: string) => void;
  onRefreshPost?: (post: Post) => void;
  onRecheckCachedMedia?: (targetPostIds?: string[]) => Promise<PullToRefreshResult | void>;
  inspectedPostId?: string | null;
  creatorProfiles?: Record<string, CreatorMeta>;
  onUpdateCreatorProfile?: (username: string, patch: Partial<Pick<CreatorMeta, 'note' | 'isFavorite'>>) => void;
  onOpenReelsFeed?: (contextPosts: Post[], label: string) => void;
}

export const CreatorsView: React.FC<CreatorsViewProps> = ({
  posts,
  collections,
  selectedCreator,
  onSelectCreator,
  onToggleFavorite,
  onDelete,
  onUpdateCollections,
  onUpdatePost,
  onSelectPost,
  onRefreshPost,
  onRecheckCachedMedia,
  inspectedPostId,
  creatorProfiles = {},
  onUpdateCreatorProfile,
  onOpenReelsFeed,
}) => {
  const [creatorSearch, setCreatorSearch] = useState('');
  const [sortMode, setSortMode] = useState<'count' | 'alpha'>('count');
  const [showFavCreatorsOnly, setShowFavCreatorsOnly] = useState(false);
  const [creatorNoteDraft, setCreatorNoteDraft] = useState('');
  const [postSearch, setPostSearch] = useState('');
  const [filterType, setFilterType] = useState<PostFilterType>('all');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('grid');
  const [localFocusPostId, setLocalFocusPostId] = useState<string | null>(null);
  const [dirSearchExpanded, setDirSearchExpanded] = useState(false);
  const [postSearchExpanded, setPostSearchExpanded] = useState(false);
  const [noteExpanded, setNoteExpanded] = useState(false);

  useEffect(() => {
    setPostSearch('');
    setPostSearchExpanded(false);
    setNoteExpanded(false);
    setFilterType('all');
    if (selectedCreator) {
      setCreatorNoteDraft(creatorProfiles[selectedCreator]?.note || '');
    } else {
      setCreatorNoteDraft('');
    }
  }, [selectedCreator, creatorProfiles[selectedCreator || '']?.note]);

  const creatorBuckets = useMemo(() => {
    const map = new Map<
      string,
      {
        username: string;
        fullName?: string;
        posts: Post[];
        reelCount: number;
        carouselCount: number;
        cachedCount: number;
      }
    >();

    for (let i = 0; i < posts.length; i++) {
      const post = posts[i];
      const username = (post.creatorUsername || 'instagram_user').trim() || 'instagram_user';
      let entry = map.get(username);
      if (!entry) {
        entry = {
          username,
          fullName: post.creatorFullName,
          posts: [],
          reelCount: 0,
          carouselCount: 0,
          cachedCount: 0,
        };
        map.set(username, entry);
      }
      if (!entry.fullName && post.creatorFullName) {
        entry.fullName = post.creatorFullName;
      }
      entry.posts.push(post);
      if (isPostVideo(post)) entry.reelCount += 1;
      else if (isPostCarousel(post)) entry.carouselCount += 1;
      if (post.mediaStatus === 'cached') entry.cachedCount += 1;
    }

    return Array.from(map.values());
  }, [posts]);

  const creatorList = useMemo(() => {
    const list = [...creatorBuckets];
    if (sortMode === 'alpha') {
      list.sort((a, b) => a.username.localeCompare(b.username));
    } else {
      list.sort((a, b) => {
        const aFav = creatorProfiles[a.username]?.isFavorite ? 1 : 0;
        const bFav = creatorProfiles[b.username]?.isFavorite ? 1 : 0;
        if (aFav !== bFav) return bFav - aFav;
        return b.posts.length - a.posts.length || a.username.localeCompare(b.username);
      });
    }
    return list;
  }, [creatorBuckets, sortMode, creatorProfiles]);

  const filteredCreators = useMemo(() => {
    const q = creatorSearch.trim().toLowerCase();
    const list = creatorList.filter(c => {
      if (showFavCreatorsOnly && !creatorProfiles[c.username]?.isFavorite) return false;
      if (q) {
        const noteMatch = creatorProfiles[c.username]?.note?.toLowerCase().includes(q);
        return (
          c.username.toLowerCase().includes(q) ||
          (c.fullName && c.fullName.toLowerCase().includes(q)) ||
          Boolean(noteMatch)
        );
      }
      return true;
    });
    return list.slice(0, 200);
  }, [creatorList, creatorSearch, showFavCreatorsOnly, creatorProfiles]);

  const activeCreatorEntry = useMemo(
    () =>
      selectedCreator
        ? creatorList.find(c => c.username === selectedCreator) || null
        : null,
    [creatorList, selectedCreator]
  );

  const filteredCreatorPosts = useMemo(() => {
    if (!activeCreatorEntry) return [];
    const q = postSearch.trim().toLowerCase();
    return activeCreatorEntry.posts.filter(post => {
      if (q) {
        const matchCaption = post.caption?.toLowerCase().includes(q);
        const matchTag = post.tags?.some(t => t.toLowerCase().includes(q));
        if (!matchCaption && !matchTag) return false;
      }
      if (filterType === 'image' && !isPostSinglePic(post)) return false;
      if (filterType === 'carousel' && !isPostCarousel(post)) return false;
      if (filterType === 'video' && !isPostVideo(post)) return false;
      return true;
    });
  }, [activeCreatorEntry, postSearch, filterType]);

  return (
    <div className="space-y-3">
      {!activeCreatorEntry && (
        /* Single Non-Wrapping Creators Directory Toolbar */
        <div className="flex items-center justify-between gap-2 min-h-[44px]">
          {dirSearchExpanded ? (
            <div className="flex items-center gap-2 w-full animate-search-expand">
              <IosSearchBar
                id="creators-dir-search"
                value={creatorSearch}
                onChange={setCreatorSearch}
                autoFocus
                placeholder="Search saved creators"
                className="flex-1 min-w-0"
                onKeyDown={e => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setDirSearchExpanded(false);
                  }
                }}
              />
              <button
                type="button"
                onClick={() => setDirSearchExpanded(false)}
                className="px-2.5 min-h-[44px] sm:min-h-[36px] text-xs font-semibold whitespace-nowrap shrink-0 rounded-[10px] hover:bg-[var(--ios-fill)] transition-colors"
                style={{ color: 'var(--ios-blue)' }}
              >
                Done
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => setDirSearchExpanded(true)}
                  aria-label={creatorSearch.trim() ? 'Edit creator search' : 'Search saved creators'}
                  aria-expanded={dirSearchExpanded}
                  aria-controls="creators-dir-search"
                  className={`relative sm:hidden w-11 h-11 rounded-[11px] flex items-center justify-center shrink-0 active:scale-95 transition-transform ${
                    creatorSearch.trim() ? 'ios-btn-tinted' : 'ios-btn-secondary'
                  }`}
                >
                  <Search className="w-4 h-4" />
                  {creatorSearch.trim() && (
                    <span
                      aria-hidden="true"
                      className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: 'var(--ios-blue)' }}
                    />
                  )}
                </button>
                <IosSearchBar
                  value={creatorSearch}
                  onChange={setCreatorSearch}
                  placeholder="Search saved creators"
                  className="hidden sm:block sm:max-w-xs flex-1"
                />
                <span
                  className="text-xs tabular-nums hidden lg:inline whitespace-nowrap"
                  style={{ color: 'var(--ios-tertiary-label)' }}
                >
                  {creatorList.length.toLocaleString()} {creatorList.length === 1 ? 'creator' : 'creators'}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  aria-pressed={showFavCreatorsOnly}
                  aria-label="Filter favorite creators"
                  title="Favorites"
                  onClick={() => setShowFavCreatorsOnly(v => !v)}
                  className={`min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-[36px] px-2.5 sm:px-3 rounded-[11px] sm:rounded-[9px] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors shrink-0 whitespace-nowrap ${
                    showFavCreatorsOnly ? 'ios-btn-tinted' : 'ios-btn-secondary'
                  }`}
                >
                  <Star className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${showFavCreatorsOnly ? 'fill-current' : ''}`} />
                  <span className="hidden sm:inline">Favorites</span>
                </button>
                <IosSegmentedControl
                  value={sortMode}
                  onChange={setSortMode}
                  compact
                  ariaLabel="Sort Creators"
                  options={[
                    { id: 'count', label: 'Most Saved' },
                    { id: 'alpha', label: 'A–Z' },
                  ]}
                />
              </div>
            </>
          )}
        </div>
      )}

      {activeCreatorEntry ? (
        /* Filtered Grid of Selected Creator's Work */
        <div className="space-y-3">
          {/* Creator Header Hero Card with 3-Post Mosaic Banner (#30) */}
          <motion.div
            key={activeCreatorEntry.username}
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={SPRING_SOFT}
            className="ios-card rounded-[20px] overflow-hidden"
          >
            {/* 3-post mosaic banner */}
            <div className="relative h-28 sm:h-36 grid grid-cols-3 gap-0.5 bg-[var(--ios-fill-secondary)] overflow-hidden">
              {[0, 1, 2].map(slot => {
                const p = activeCreatorEntry.posts[slot];
                if (!p) {
                  return <div key={slot} className="w-full h-full" style={{ backgroundColor: 'var(--ios-fill)' }} />;
                }
                return (
                  <InstagramImage
                    key={p.id}
                    postId={p.id}
                    src={getPostDisplayUrl(p)}
                    shortcode={p.shortcode}
                    mediaStatus={p.mediaStatus}
                    alt=""
                    preferThumb
                    className="w-full h-full object-cover"
                  />
                );
              })}
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-black/20" />
              <button
                type="button"
                onClick={() => onSelectCreator(null)}
                className="absolute top-3 left-3 flex items-center gap-0.5 px-2.5 py-1.5 rounded-full bg-black/55 hover:bg-black/70 backdrop-blur-sm text-white text-xs font-medium min-h-[34px]"
                aria-label="Back to all creators"
              >
                <ChevronLeft className="w-4 h-4 -ml-0.5" />
                <span>Creators</span>
              </button>
              <div className="absolute bottom-3 left-3.5 right-3.5 flex items-end justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <CreatorAvatar
                    username={activeCreatorEntry.username}
                    avatarUrl={
                      creatorProfiles[activeCreatorEntry.username.toLowerCase()]?.avatarUrl ||
                      creatorProfiles[activeCreatorEntry.username]?.avatarUrl ||
                      activeCreatorEntry.posts.find(p => p.creatorAvatarUrl)?.creatorAvatarUrl
                    }
                    sizeClass="w-10 h-10 sm:w-11 sm:h-11"
                    textClass="text-sm"
                  />
                  <div className="min-w-0 text-white">
                    <h2 className="ios-display text-base sm:text-lg font-bold truncate leading-tight">
                      @{activeCreatorEntry.username}
                    </h2>
                    <p className="text-[11.5px] font-mono tabular-nums text-white/80">
                      {activeCreatorEntry.posts.length.toLocaleString()} saved
                      {' · '}
                      {Math.round(
                        (activeCreatorEntry.cachedCount /
                          Math.max(1, activeCreatorEntry.posts.length)) *
                          100
                      )}% offline
                      {activeCreatorEntry.reelCount > 0 ? ` · ${activeCreatorEntry.reelCount} reels` : ''}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                {onOpenReelsFeed && activeCreatorEntry.reelCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenReelsFeed(
                        activeCreatorEntry.posts.filter(p => isPostVideo(p) || p.isReel),
                        `@${activeCreatorEntry.username} Reels`
                      )
                    }
                    className="ios-btn-primary px-3.5 py-2 min-h-[42px] sm:min-h-[36px] rounded-[10px] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Play their Reels ({activeCreatorEntry.reelCount})</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {onUpdateCreatorProfile && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateCreatorProfile(activeCreatorEntry.username, {
                        isFavorite: !creatorProfiles[activeCreatorEntry.username]?.isFavorite,
                      })
                    }
                    aria-label={
                      creatorProfiles[activeCreatorEntry.username]?.isFavorite
                        ? 'Unfavorite creator'
                        : 'Favorite creator'
                    }
                    title="Favorite creator"
                    className="w-11 h-11 sm:w-9 sm:h-9 rounded-[10px] ios-btn-secondary flex items-center justify-center shrink-0"
                    style={{
                      color: creatorProfiles[activeCreatorEntry.username]?.isFavorite
                        ? '#f59e0b'
                        : 'var(--ios-secondary-label)',
                    }}
                  >
                    <Star
                      className={`w-4 h-4 ${
                        creatorProfiles[activeCreatorEntry.username]?.isFavorite ? 'fill-current' : ''
                      }`}
                    />
                  </button>
                )}
                <IosSegmentedControl
                  value={layoutMode}
                  onChange={setLayoutMode}
                  compact
                  ariaLabel="Layout Mode"
                  options={[
                    { id: 'grid', label: 'Grid View', hideLabel: true, icon: <Grid className="w-3.5 h-3.5" /> },
                    { id: 'list', label: 'Feed View', hideLabel: true, icon: <Rows3 className="w-3.5 h-3.5" /> },
                  ]}
                />
              </div>
            </div>
          </motion.div>

          {/* Collapsible 1-Line Personal Note */}
          {onUpdateCreatorProfile && (
            <div className="ios-grouped overflow-hidden">
              <button
                type="button"
                onClick={() => setNoteExpanded(prev => !prev)}
                aria-expanded={noteExpanded}
                className="w-full px-3.5 min-h-[44px] flex items-center justify-between gap-2 text-left hover:bg-[var(--ios-fill-secondary)] transition-colors"
              >
                <span className="text-xs truncate min-w-0" style={{ color: creatorNoteDraft.trim() ? 'var(--ios-label)' : 'var(--ios-tertiary-label)' }}>
                  <span className="font-semibold" style={{ color: 'var(--ios-secondary-label)' }}>Note</span>
                  <span aria-hidden="true"> · </span>
                  {creatorNoteDraft.trim() || 'Add a personal note for this creator…'}
                </span>
                <ChevronDown
                  className={`w-4 h-4 shrink-0 transition-transform duration-150 ${noteExpanded ? 'rotate-180' : ''}`}
                  style={{ color: 'var(--ios-tertiary-label)' }}
                />
              </button>
              {noteExpanded && (
                <div className="px-3.5 pb-3 pt-1 space-y-2 border-t animate-accordion-reveal" style={{ borderColor: 'var(--ios-separator)' }}>
                  <textarea
                    id="creator-personal-note"
                    autoFocus
                    value={creatorNoteDraft}
                    onChange={e => setCreatorNoteDraft(e.target.value)}
                    onBlur={() => {
                      const trimmed = creatorNoteDraft.trim();
                      if (trimmed !== (creatorProfiles[activeCreatorEntry.username]?.note || '').trim()) {
                        onUpdateCreatorProfile(activeCreatorEntry.username, { note: trimmed });
                      }
                    }}
                    rows={2}
                    placeholder="Jot down why you follow this creator, style cues, or links…"
                    className="ios-input w-full rounded-[10px] px-3 py-2 text-xs leading-relaxed resize-none focus:outline-none"
                  />
                  {creatorNoteDraft.trim() !== (creatorProfiles[activeCreatorEntry.username]?.note || '').trim() && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateCreatorProfile(activeCreatorEntry.username, {
                            note: creatorNoteDraft.trim(),
                          });
                          setNoteExpanded(false);
                        }}
                        className="text-xs font-semibold px-3 min-h-[40px] rounded-[8px] hover:bg-[var(--ios-blue-tint)]"
                        style={{ color: 'var(--ios-blue)' }}
                      >
                        Save note
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Single 44px Media Filter + Expandable Search Row */}
          <div className="flex items-center justify-between gap-2 min-h-[44px]">
            {postSearchExpanded ? (
              <div className="flex items-center gap-2 w-full animate-search-expand">
                <IosSearchBar
                  id="creator-posts-search"
                  value={postSearch}
                  onChange={setPostSearch}
                  autoFocus
                  placeholder={`Search @${activeCreatorEntry.username}`}
                  className="flex-1 min-w-0"
                  onKeyDown={e => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setPostSearchExpanded(false);
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => setPostSearchExpanded(false)}
                  className="px-2.5 min-h-[44px] sm:min-h-[36px] text-xs font-semibold whitespace-nowrap shrink-0 rounded-[10px] hover:bg-[var(--ios-fill)] transition-colors"
                  style={{ color: 'var(--ios-blue)' }}
                >
                  Done
                </button>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto no-scrollbar min-w-0 flex-1">
                  <IosSegmentedControl
                    value={filterType}
                    onChange={setFilterType}
                    compact
                    ariaLabel="Creator Media Filter"
                    options={[
                      { id: 'all', label: `All (${activeCreatorEntry.posts.length})`, icon: <Grid className="w-3.5 h-3.5" /> },
                      { id: 'image', label: 'Photos', icon: <Image className="w-3.5 h-3.5" /> },
                      { id: 'carousel', label: 'Carousels', icon: <Layers className="w-3.5 h-3.5" /> },
                      { id: 'video', label: 'Reels', icon: <Play className="w-3.5 h-3.5" /> },
                    ]}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setPostSearchExpanded(true)}
                  aria-label={postSearch.trim() ? 'Edit search' : `Search @${activeCreatorEntry.username}`}
                  aria-expanded={postSearchExpanded}
                  aria-controls="creator-posts-search"
                  className={`relative w-11 h-11 sm:w-9 sm:h-9 rounded-[11px] sm:rounded-[9px] flex items-center justify-center shrink-0 active:scale-95 transition-transform ${
                    postSearch.trim() ? 'ios-btn-tinted' : 'ios-btn-secondary'
                  }`}
                >
                  <Search className="w-4 h-4 sm:w-[15px] sm:h-[15px]" />
                  {postSearch.trim() && (
                    <span
                      aria-hidden="true"
                      className="absolute top-2 right-2 sm:top-1.5 sm:right-1.5 w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: 'var(--ios-blue)' }}
                    />
                  )}
                </button>
              </>
            )}
          </div>

          {filteredCreatorPosts.length > 0 ? (
            <VirtualizedBookmarkFeed
              posts={filteredCreatorPosts}
              collections={collections}
              layoutMode={layoutMode}
              onToggleFavorite={onToggleFavorite}
              onDelete={onDelete}
              onUpdateCollections={onUpdateCollections}
              onUpdatePost={onUpdatePost}
              onSelectPost={post => {
                setLayoutMode('feed');
                setLocalFocusPostId(post.id);
                onSelectPost(post, filteredCreatorPosts, postSearch);
              }}
              onRefreshPost={onRefreshPost}
              onRecheckCachedMedia={onRecheckCachedMedia}
              highlightQuery={postSearch}
              onTagClick={tag => setPostSearch(tag)}
              inspectedPostId={inspectedPostId}
              focusPostId={localFocusPostId}
              onFocusPostConsumed={() => setLocalFocusPostId(null)}
            />
          ) : (
            <div className="ios-grouped py-14 text-center text-xs" style={{ color: 'var(--ios-secondary-label)' }}>
              No saved posts match this filter for @{activeCreatorEntry.username}.
            </div>
          )}
        </div>
      ) : (
        /* Saved Creators List */
        <div className="space-y-4">
          {filteredCreators.length === 0 ? (
            <div className="ios-grouped py-16 text-center space-y-2 animate-pop-in">
              <User className="w-9 h-9 mx-auto animate-empty-float" style={{ color: 'var(--ios-tertiary-label)' }} />
              <div className="text-sm font-semibold" style={{ color: 'var(--ios-label)' }}>
                No creators found
              </div>
              <p className="text-xs" style={{ color: 'var(--ios-secondary-label)' }}>
                Try another username or import more saved Instagram posts.
              </p>
            </div>
          ) : (
            <div
              className="ios-grouped overflow-hidden divide-y"
              style={{ borderColor: 'var(--ios-separator)' }}
            >
              {filteredCreators.map((creator, idx) => (
                <motion.button
                  key={creator.username}
                  type="button"
                  custom={getViewportStaggerIndex(idx, 10)}
                  variants={creatorCardVariants}
                  initial="hidden"
                  whileInView="visible"
                  whileHover={{ x: 3 }}
                  whileTap={{ scale: 0.985 }}
                  viewport={{ once: true, amount: 0.08, margin: '60px 0px' }}
                  onClick={() => onSelectCreator(creator.username)}
                  className="group w-full px-4 py-3 min-h-[68px] flex items-center justify-between gap-3 text-left transition-colors hover:bg-[var(--ios-fill-secondary)] will-change-transform"
                  style={{
                    borderColor: 'var(--ios-separator)',
                  }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <CreatorAvatar
                      username={creator.username}
                      avatarUrl={
                        creatorProfiles[creator.username.toLowerCase()]?.avatarUrl ||
                        creatorProfiles[creator.username]?.avatarUrl ||
                        creator.posts.find(p => p.creatorAvatarUrl)?.creatorAvatarUrl
                      }
                      sizeClass="w-10 h-10"
                      textClass="text-xs"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-sm font-semibold truncate" style={{ color: 'var(--ios-label)' }}>
                          @{creator.username}
                        </span>
                        {creatorProfiles[creator.username]?.isFavorite && (
                          <Star className="w-3.5 h-3.5 fill-current shrink-0" style={{ color: '#f59e0b' }} />
                        )}
                      </div>
                      <div
                        className="text-xs tabular-nums truncate"
                        style={{ color: 'var(--ios-secondary-label)' }}
                      >
                        {creator.fullName ? `${creator.fullName} · ` : ''}
                        <span className="font-medium" style={{ color: 'var(--ios-label)' }}>
                          {creator.posts.length.toLocaleString()}
                        </span>{' '}
                        {creator.posts.length === 1 ? 'saved post' : 'saved posts'}
                        {creator.reelCount > 0 ? ` · ${creator.reelCount} reels` : ''}
                        {creator.carouselCount > 0 ? ` · ${creator.carouselCount} carousels` : ''}
                      </div>
                      {creatorProfiles[creator.username]?.note && (
                        <div className="text-[11.5px] truncate mt-0.5" style={{ color: 'var(--ios-tertiary-label)' }}>
                          {creatorProfiles[creator.username].note}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                    <div className="flex items-center gap-1">
                      {creator.posts.slice(0, 3).map((p, idx) => (
                        <div
                          key={p.id}
                          className={`w-9 h-9 sm:w-10 sm:h-10 rounded-[8px] overflow-hidden ${
                            idx === 2 ? 'hidden sm:block' : ''
                          }`}
                          style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
                        >
                          <InstagramImage
                            postId={p.id}
                            src={getPostDisplayUrl(p)}
                            shortcode={p.shortcode}
                            mediaStatus={p.mediaStatus}
                            alt={`@${creator.username}`}
                            preferThumb
                            className="w-full h-full"
                          />
                        </div>
                      ))}
                    </div>
                    <ChevronRight className="w-4 h-4" style={{ color: 'var(--ios-tertiary-label)' }} />
                  </div>
                </motion.button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
