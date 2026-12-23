import React, { useState, useEffect, useMemo } from 'react';
import { Collection, LayoutMode, Post } from '../../types';
import { PostCard } from './PostCard';
import { PostGalleryTile } from './PostGalleryTile';
import { PostCompactRow } from './PostCompactRow';
import { PullToRefresh, PullToRefreshResult } from '../ios/PullToRefresh';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface VirtualizedBookmarkFeedProps {
  posts: Post[];
  collections: Collection[];
  layoutMode: LayoutMode;
  pageSize?: number;
  onToggleFavorite: (id: string) => void;
  onDelete: (id: string) => void;
  onUpdateCollections: (postId: string, collectionIds: string[]) => void;
  onSelectPost: (post: Post) => void;
  onSelectCreator?: (creatorUsername: string) => void;
  onRefreshPost?: (post: Post) => void;
  onRecheckCachedMedia?: (targetPostIds?: string[]) => Promise<PullToRefreshResult | void>;
  highlightQuery?: string;
  onTagClick?: (tag: string) => void;
  selectionMode?: boolean;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
  inspectedPostId?: string | null;
}

export const VirtualizedBookmarkFeed: React.FC<VirtualizedBookmarkFeedProps> = ({
  posts,
  collections,
  layoutMode,
  pageSize = 60,
  onToggleFavorite,
  onDelete,
  onUpdateCollections,
  onSelectPost,
  onSelectCreator,
  onRefreshPost,
  onRecheckCachedMedia,
  highlightQuery,
  onTagClick,
  selectionMode = false,
  selectedIds,
  onToggleSelect,
  inspectedPostId = null,
}) => {
  const dragSelectedIds = selectedIds ? Array.from(selectedIds) : undefined;
  const [page, setPage] = useState(1);

  const totalPages = Math.max(1, Math.ceil(posts.length / pageSize));

  useEffect(() => {
    setPage(1);
  }, [posts.length, layoutMode]);

  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const endIdx = Math.min(posts.length, startIdx + pageSize);
  const visibleSlice = useMemo(
    () => posts.slice(startIdx, endIdx),
    [posts, startIdx, endIdx]
  );

  const goToPage = (next: number) => {
    setPage(next);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const feedBody = (
    <div className="space-y-5">
      {layoutMode === 'grid' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-1.5 sm:gap-2.5 lg:gap-3">
          {visibleSlice.map((post, idx) => (
            <div
              key={post.id}
              className="animate-card-enter contain-card"
              style={{ '--stagger-i': Math.min(idx % 12, 8) } as React.CSSProperties}
            >
              <PostGalleryTile
                post={post}
                onSelect={onSelectPost}
                onToggleFavorite={onToggleFavorite}
                selectionMode={selectionMode}
                selected={Boolean(selectedIds?.has(post.id))}
                dragSelectedIds={dragSelectedIds}
                onToggleSelect={onToggleSelect}
                isInspected={inspectedPostId === post.id}
              />
            </div>
          ))}
        </div>
      )}

      {layoutMode === 'feed' && (
        <div className="max-w-[540px] mx-auto space-y-5">
          {visibleSlice.map((post, idx) => (
            <div
              key={post.id}
              className="animate-card-enter contain-card"
              style={{ '--stagger-i': Math.min(idx, 8) } as React.CSSProperties}
            >
              <PostCard
                post={post}
                collections={collections}
                onToggleFavorite={onToggleFavorite}
                onDelete={onDelete}
                onUpdateCollections={onUpdateCollections}
                onSelect={onSelectPost}
                onSelectCreator={onSelectCreator}
                onRefreshPost={onRefreshPost}
                highlightQuery={highlightQuery}
                onTagClick={onTagClick}
                selectionMode={selectionMode}
                selected={Boolean(selectedIds?.has(post.id))}
                dragSelectedIds={dragSelectedIds}
                onToggleSelect={onToggleSelect}
              />
            </div>
          ))}
        </div>
      )}

      {layoutMode === 'list' && (
        <div
          className="ios-card rounded-[16px] overflow-hidden divide-y"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          {visibleSlice.map(post => (
            <PostCompactRow
              key={post.id}
              post={post}
              collections={collections}
              onSelect={onSelectPost}
              onToggleFavorite={onToggleFavorite}
              highlightQuery={highlightQuery}
              selectionMode={selectionMode}
              selected={Boolean(selectedIds?.has(post.id))}
              dragSelectedIds={dragSelectedIds}
              onToggleSelect={onToggleSelect}
              isInspected={inspectedPostId === post.id}
            />
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div
          className="ios-glass flex flex-col sm:flex-row items-center justify-between gap-3 rounded-[16px] px-4 py-3 text-xs"
          style={{ color: 'var(--ios-secondary-label)' }}
        >
          <div className="tabular-nums">
            Showing{' '}
            <span className="font-semibold" style={{ color: 'var(--ios-label)' }}>
              {(startIdx + 1).toLocaleString()}
            </span>
            –
            <span className="font-semibold" style={{ color: 'var(--ios-label)' }}>
              {endIdx.toLocaleString()}
            </span>{' '}
            of{' '}
            <span className="font-semibold" style={{ color: 'var(--ios-label)' }}>
              {posts.length.toLocaleString()}
            </span>{' '}
            posts
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => goToPage(Math.max(1, safePage - 1))}
              disabled={safePage <= 1}
              className="ios-btn-secondary flex items-center gap-1 px-3 py-2 min-h-[40px] sm:min-h-[34px] rounded-[10px] font-medium disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap shrink-0"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>

            <span
              className="px-2 font-mono tabular-nums font-medium"
              style={{ color: 'var(--ios-label)' }}
            >
              {safePage} / {totalPages}
            </span>

            <button
              type="button"
              onClick={() => goToPage(Math.min(totalPages, safePage + 1))}
              disabled={safePage >= totalPages}
              className="ios-btn-secondary flex items-center gap-1 px-3 py-2 min-h-[40px] sm:min-h-[34px] rounded-[10px] font-medium disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap shrink-0"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );

  if (!onRecheckCachedMedia) {
    return feedBody;
  }

  return (
    <PullToRefresh
      onRefresh={() => onRecheckCachedMedia(posts.map(p => p.id))}
      disabled={posts.length === 0}
    >
      {feedBody}
    </PullToRefresh>
  );
};
