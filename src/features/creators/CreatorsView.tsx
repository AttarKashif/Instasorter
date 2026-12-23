import React, { useState, useMemo, useEffect } from 'react';
import { Collection, CreatorMeta, LayoutMode, Post, PostFilterType } from '../../types';
import { VirtualizedBookmarkFeed } from '../../components/ui/VirtualizedBookmarkFeed';
import { InstagramImage } from '../../components/ui/InstagramImage';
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
  ChevronLeft,
  ChevronRight,
  Grid,
  Image,
  Layers,
  Play,
  Rows3,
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
  onSelectPost: (post: Post, contextPosts?: Post[], highlightQuery?: string) => void;
  onRefreshPost?: (post: Post) => void;
  onRecheckCachedMedia?: (targetPostIds?: string[]) => Promise<PullToRefreshResult | void>;
  inspectedPostId?: string | null;
  creatorProfiles?: Record<string, CreatorMeta>;
  onUpdateCreatorProfile?: (username: string, patch: Partial<Pick<CreatorMeta, 'note' | 'isFavorite'>>) => void;
}

export const CreatorsView: React.FC<CreatorsViewProps> = ({
  posts,
  collections,
  selectedCreator,
  onSelectCreator,
  onOpenAllPosts,
  onOpenOffline,
  onToggleFavorite,
  onDelete,
  onUpdateCollections,
  onSelectPost,
  onRefreshPost,
  onRecheckCachedMedia,
  inspectedPostId,
  creatorProfiles = {},
  onUpdateCreatorProfile,
}) => {
  const [creatorSearch, setCreatorSearch] = useState('');
  const [sortMode, setSortMode] = useState<'count' | 'alpha'>('count');
  const [showFavCreatorsOnly, setShowFavCreatorsOnly] = useState(false);
  const [creatorNoteDraft, setCreatorNoteDraft] = useState('');
  const [postSearch, setPostSearch] = useState('');
  const [filterType, setFilterType] = useState<PostFilterType>('all');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('grid');

  useEffect(() => {
    setPostSearch('');
    setFilterType('all');
    if (selectedCreator) {
      setCreatorNoteDraft(creatorProfiles[selectedCreator]?.note || '');
    } else {
      setCreatorNoteDraft('');
    }
  }, [selectedCreator, creatorProfiles[selectedCreator || '']?.note]);

  const creatorList = useMemo(() => {
    const map = new Map<
      string,
      {
        username: string;
        fullName?: string;
        posts: Post[];
        reelCount: number;
        carouselCount: number;
      }
    >();

    for (const post of posts) {
      const username = (post.creatorUsername || 'instagram_user').trim() || 'instagram_user';
      let entry = map.get(username);
      if (!entry) {
        entry = {
          username,
          fullName: post.creatorFullName,
          posts: [],
          reelCount: 0,
          carouselCount: 0,
        };
        map.set(username, entry);
      }
      if (!entry.fullName && post.creatorFullName) {
        entry.fullName = post.creatorFullName;
      }
      entry.posts.push(post);
      if (isPostVideo(post)) entry.reelCount += 1;
      else if (isPostCarousel(post)) entry.carouselCount += 1;
    }

    const list = Array.from(map.values());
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
  }, [posts, sortMode, creatorProfiles]);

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
    <div className="space-y-4">
      {/* Mobile-only clean Browse sub-tabs */}
      <div
        className="lg:hidden flex items-center gap-5 border-b px-1 text-[13px]"
        style={{ borderColor: 'var(--ios-separator)' }}
      >
        {(
          [
            { id: 'all', label: 'All Posts', active: false, action: () => onOpenAllPosts?.() },
            { id: 'offline', label: 'Offline', active: false, action: () => onOpenOffline?.() },
            { id: 'creators', label: 'Creators', active: true, action: () => onSelectCreator(null) },
          ] as const
        ).map(tab => (
          <button
            key={tab.id}
            type="button"
            onClick={tab.action}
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

      {/* Single Calm Header Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        {activeCreatorEntry ? (
          <span className="text-xs tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
            {activeCreatorEntry.posts.length.toLocaleString()} saved posts from @{activeCreatorEntry.username}
          </span>
        ) : (
          <IosSearchBar
            value={creatorSearch}
            onChange={setCreatorSearch}
            placeholder="Search saved creators"
            className="sm:max-w-xs flex-1"
          />
        )}

        <div className="flex items-center gap-3 shrink-0 self-end sm:self-auto">
          {!activeCreatorEntry && (
            <span className="text-xs tabular-nums hidden sm:inline" style={{ color: 'var(--ios-tertiary-label)' }}>
              {creatorList.length.toLocaleString()} {creatorList.length === 1 ? 'creator' : 'creators'}
            </span>
          )}
          {activeCreatorEntry ? (
            <IosSegmentedControl
              value={layoutMode}
              onChange={setLayoutMode}
              compact
              ariaLabel="Layout Mode"
              options={[
                { id: 'grid', label: 'Grid View', hideLabel: true, icon: <Grid className="w-4 h-4" /> },
                { id: 'list', label: 'Feed View', hideLabel: true, icon: <Rows3 className="w-4 h-4" /> },
              ]}
            />
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-pressed={showFavCreatorsOnly}
                onClick={() => setShowFavCreatorsOnly(v => !v)}
                className={`px-3 min-h-[36px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  showFavCreatorsOnly ? 'ios-btn-tinted' : 'ios-btn-secondary'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${showFavCreatorsOnly ? 'fill-current' : ''}`} />
                <span>Favorites</span>
              </button>
              <IosSegmentedControl
                value={sortMode}
                onChange={setSortMode}
                ariaLabel="Sort Creators"
                options={[
                  { id: 'count', label: 'Most Saved' },
                  { id: 'alpha', label: 'A–Z' },
                ]}
              />
            </div>
          )}
        </div>
      </div>

      {activeCreatorEntry ? (
        /* Filtered Grid of Selected Creator's Work */
        <div className="space-y-4">
          <div className="ios-grouped flex items-center justify-between gap-3 px-4 py-2.5 sm:py-3">
            <button
              type="button"
              onClick={() => onSelectCreator(null)}
              className="flex items-center gap-1 text-sm font-medium min-h-[44px] sm:min-h-[36px] shrink-0"
              style={{ color: 'var(--ios-blue)' }}
            >
              <ChevronLeft className="w-4 h-4 -ml-1" />
              <span>All Creators</span>
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              <div className="ig-avatar-ring shrink-0">
                <div
                  className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold uppercase"
                  style={{
                    backgroundColor: 'var(--ios-surface-solid)',
                    color: 'var(--ios-label)',
                  }}
                >
                  {activeCreatorEntry.username.charAt(0)}
                </div>
              </div>
              <div className="min-w-0 text-right">
                <h2 className="ios-display text-sm font-bold truncate" style={{ color: 'var(--ios-label)' }}>
                  @{activeCreatorEntry.username}
                </h2>
                <p className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                  {activeCreatorEntry.posts.length.toLocaleString()} saved posts
                </p>
              </div>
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
                  className="w-9 h-9 rounded-[10px] ios-btn-secondary flex items-center justify-center shrink-0"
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
            </div>
          </div>

          {/* Personal Creator Note */}
          {onUpdateCreatorProfile && (
            <div className="ios-grouped p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="creator-personal-note"
                  className="text-xs font-semibold"
                  style={{ color: 'var(--ios-secondary-label)' }}
                >
                  Personal note for @{activeCreatorEntry.username}
                </label>
                {creatorNoteDraft.trim() !== (creatorProfiles[activeCreatorEntry.username]?.note || '').trim() && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateCreatorProfile(activeCreatorEntry.username, {
                        note: creatorNoteDraft.trim(),
                      })
                    }
                    className="text-xs font-semibold"
                    style={{ color: 'var(--ios-blue)' }}
                  >
                    Save note
                  </button>
                )}
              </div>
              <textarea
                id="creator-personal-note"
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
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <IosSegmentedControl
              value={filterType}
              onChange={setFilterType}
              ariaLabel="Creator Media Filter"
              options={[
                { id: 'all', label: `All (${activeCreatorEntry.posts.length})`, icon: <Grid className="w-3.5 h-3.5" /> },
                { id: 'image', label: 'Photos', icon: <Image className="w-3.5 h-3.5" /> },
                { id: 'carousel', label: 'Carousels', icon: <Layers className="w-3.5 h-3.5" /> },
                { id: 'video', label: 'Reels', icon: <Play className="w-3.5 h-3.5" /> },
              ]}
            />

            <IosSearchBar
              value={postSearch}
              onChange={setPostSearch}
              placeholder={`Search @${activeCreatorEntry.username}`}
              className="sm:w-64"
            />
          </div>

          {filteredCreatorPosts.length > 0 ? (
            <VirtualizedBookmarkFeed
              posts={filteredCreatorPosts}
              collections={collections}
              layoutMode={layoutMode}
              onToggleFavorite={onToggleFavorite}
              onDelete={onDelete}
              onUpdateCollections={onUpdateCollections}
              onSelectPost={post => onSelectPost(post, filteredCreatorPosts, postSearch)}
              onRefreshPost={onRefreshPost}
              onRecheckCachedMedia={onRecheckCachedMedia}
              highlightQuery={postSearch}
              onTagClick={tag => setPostSearch(tag)}
              inspectedPostId={inspectedPostId}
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
            <div className="ios-grouped py-16 text-center space-y-2">
              <User className="w-9 h-9 mx-auto" style={{ color: 'var(--ios-tertiary-label)' }} />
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
              {filteredCreators.map(creator => (
                <button
                  key={creator.username}
                  type="button"
                  onClick={() => onSelectCreator(creator.username)}
                  className="w-full px-4 py-3 min-h-[68px] flex items-center justify-between gap-3 text-left transition-colors hover:bg-[var(--ios-fill-secondary)]"
                  style={{ borderColor: 'var(--ios-separator)' }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="ig-avatar-ring shrink-0">
                      <div
                        className="w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold uppercase"
                        style={{
                          backgroundColor: 'var(--ios-surface-solid)',
                          color: 'var(--ios-label)',
                        }}
                      >
                        {creator.username.charAt(0)}
                      </div>
                    </div>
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
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
