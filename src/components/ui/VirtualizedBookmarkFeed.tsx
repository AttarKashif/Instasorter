import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Collection, LayoutMode, Post } from '../../types';
import { PostCard } from './PostCard';
import { PostGalleryTile } from './PostGalleryTile';
import { PostCompactRow } from './PostCompactRow';
import { PostContextMenu } from './PostContextMenu';
import { PullToRefresh, PullToRefreshResult } from '../ios/PullToRefresh';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface VirtualizedBookmarkFeedProps {
  posts: Post[];
  collections: Collection[];
  layoutMode: LayoutMode;
  pageSize?: number;
  gridColumnsDesktop?: number;
  gridColumnsMobile?: number;
  gridStyle?: 'square' | 'masonry';
  hoverVideoPreview?: boolean;
  onToggleFavorite: (id: string) => void;
  onDelete: (id: string) => void;
  onUpdateCollections: (postId: string, collectionIds: string[]) => void;
  onSelectPost: (post: Post) => void;
  onSelectCreator?: (creatorUsername: string) => void;
  onRefreshPost?: (post: Post) => void;
  onAttachCover?: (postId: string) => void;
  onNotify?: (message: string) => void;
  onRecheckCachedMedia?: (targetPostIds?: string[]) => Promise<PullToRefreshResult | void>;
  highlightQuery?: string;
  onTagClick?: (tag: string) => void;
  selectionMode?: boolean;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string, shiftKey?: boolean) => void;
  onMarqueeSelect?: (ids: string[]) => void;
  inspectedPostId?: string | null;
}

function getPostTimestampMs(post: Post): number {
  if (post.originalTimestamp) {
    return post.originalTimestamp < 1e12 ? post.originalTimestamp * 1000 : post.originalTimestamp;
  }
  return post.importedAt || post.createdAt || Date.now();
}

export const VirtualizedBookmarkFeed: React.FC<VirtualizedBookmarkFeedProps> = ({
  posts,
  collections,
  layoutMode,
  pageSize = 60,
  gridColumnsDesktop = 4,
  gridColumnsMobile = 3,
  gridStyle = 'square',
  hoverVideoPreview = true,
  onToggleFavorite,
  onDelete,
  onUpdateCollections,
  onSelectPost,
  onSelectCreator,
  onRefreshPost,
  onAttachCover,
  onNotify,
  onRecheckCachedMedia,
  highlightQuery,
  onTagClick,
  selectionMode = false,
  selectedIds,
  onToggleSelect,
  onMarqueeSelect,
  inspectedPostId = null,
}) => {
  const dragSelectedIds = useMemo(
    () => (selectedIds && selectedIds.size > 0 ? Array.from(selectedIds) : undefined),
    [selectedIds]
  );
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState('');
  const [extraLoaded, setExtraLoaded] = useState(0);
  const [contextMenu, setContextMenu] = useState<{ post: Post; x: number; y: number } | null>(null);
  const [scrubberLabel, setScrubberLabel] = useState<string | null>(null);
  const [scrubberRatio, setScrubberRatio] = useState(0);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [marquee, setMarquee] = useState<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  } | null>(null);

  const loadMoreRef = useRef<HTMLDivElement>(null);
  const gridContainerRef = useRef<HTMLDivElement>(null);
  const isDesktop =
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true;
  const activeCols = Math.max(
    2,
    Math.min(isDesktop ? 6 : 4, isDesktop ? gridColumnsDesktop : gridColumnsMobile)
  );

  const totalPages = Math.max(1, Math.ceil(posts.length / pageSize));

  useEffect(() => {
    setPage(1);
    setExtraLoaded(0);
  }, [layoutMode]);

  useEffect(() => {
    setPage(prev => (prev > totalPages ? totalPages : prev));
  }, [totalPages]);

  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const endIdx = Math.min(posts.length, startIdx + pageSize + extraLoaded);
  const visibleSlice = useMemo(
    () => posts.slice(startIdx, endIdx),
    [posts, startIdx, endIdx]
  );

  // Build month/year markers for the sticky timeline scrubber
  const timelineStops = useMemo(() => {
    if (posts.length < 24) return [];
    const stops: { ratio: number; label: string; index: number }[] = [];
    let lastLabel = '';
    const step = Math.max(1, Math.floor(posts.length / 40));
    for (let i = 0; i < posts.length; i += step) {
      const label = new Date(getPostTimestampMs(posts[i])).toLocaleDateString(undefined, {
        month: 'short',
        year: 'numeric',
      });
      if (label !== lastLabel) {
        lastLabel = label;
        stops.push({ ratio: i / Math.max(1, posts.length - 1), label, index: i });
      }
    }
    return stops;
  }, [posts]);

  // Track scroll position for scrubber
  useEffect(() => {
    if (timelineStops.length < 2) return;
    const onScroll = () => {
      if (isScrubbing) return;
      const docH = document.documentElement.scrollHeight - window.innerHeight;
      if (docH <= 0) return;
      const ratio = Math.max(0, Math.min(1, window.scrollY / docH));
      setScrubberRatio(ratio);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [timelineStops.length, isScrubbing]);

  // Seamless progressive infinite scroll when the user reaches the bottom
  useEffect(() => {
    if (endIdx >= posts.length || typeof IntersectionObserver === 'undefined') return;
    const node = loadMoreRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries[0]?.isIntersecting) {
          setExtraLoaded(prev => prev + pageSize);
        }
      },
      { rootMargin: '260px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [endIdx, posts.length, pageSize]);

  // Desktop marquee (rubber-band) multi-select inside grid view
  useEffect(() => {
    if (!marquee || !onMarqueeSelect) return;
    const onMove = (e: MouseEvent) => {
      setMarquee(prev => (prev ? { ...prev, x1: e.clientX, y1: e.clientY } : null));
    };
    const onUp = () => {
      const container = gridContainerRef.current;
      if (container && marquee) {
        const minX = Math.min(marquee.x0, marquee.x1);
        const maxX = Math.max(marquee.x0, marquee.x1);
        const minY = Math.min(marquee.y0, marquee.y1);
        const maxY = Math.max(marquee.y0, marquee.y1);
        if (maxX - minX > 12 || maxY - minY > 12) {
          const hit: string[] = [];
          container.querySelectorAll<HTMLElement>('[data-post-id]').forEach(el => {
            const r = el.getBoundingClientRect();
            const intersects =
              r.right >= minX && r.left <= maxX && r.bottom >= minY && r.top <= maxY;
            if (intersects && el.dataset.postId) hit.push(el.dataset.postId);
          });
          if (hit.length > 0) onMarqueeSelect(hit);
        }
      }
      setMarquee(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [marquee, onMarqueeSelect]);

  const handleScrubPointer = (clientY: number, trackEl: HTMLDivElement) => {
    const rect = trackEl.getBoundingClientRect();
    if (rect.height <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    setScrubberRatio(ratio);
    const targetIdx = Math.min(posts.length - 1, Math.floor(ratio * posts.length));
    const targetPost = posts[targetIdx];
    if (targetPost) {
      setScrubberLabel(
        new Date(getPostTimestampMs(targetPost)).toLocaleDateString(undefined, {
          month: 'short',
          year: 'numeric',
        })
      );
    }
    const targetPage = Math.max(1, Math.min(totalPages, Math.floor(targetIdx / pageSize) + 1));
    if (targetPage !== safePage) {
      setPage(targetPage);
      setExtraLoaded(0);
    }
    const docH = document.documentElement.scrollHeight - window.innerHeight;
    if (docH > 0) {
      window.scrollTo({ top: Math.round(((targetIdx % pageSize) / pageSize) * docH), behavior: 'auto' });
    }
  };

  const handleContextMenu = (e: React.MouseEvent, post: Post) => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) return;
    e.preventDefault();
    setContextMenu({ post, x: e.clientX, y: e.clientY });
  };

  const goToPage = (next: number) => {
    const clamped = Math.max(1, Math.min(totalPages, next));
    setPage(clamped);
    setExtraLoaded(0);
    setPageInput('');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(pageInput.trim(), 10);
    if (Number.isFinite(parsed)) {
      goToPage(parsed);
    }
  };

  const startMarquee = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onMarqueeSelect || layoutMode !== 'grid' || e.button !== 0) return;
    // Only trigger when dragging from grid gutter/background, not directly inside a tile button
    if ((e.target as HTMLElement).closest('[data-post-id]')) return;
    e.preventDefault();
    setMarquee({ x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY });
  };

  const feedBody = (
    <div className="relative space-y-3 sm:space-y-4">
      {layoutMode === 'grid' && (
        <div
          ref={gridContainerRef}
          onMouseDown={startMarquee}
          className={
            gridStyle === 'masonry'
              ? 'w-full px-1 sm:px-0'
              : 'grid gap-[2px] sm:gap-1 px-0'
          }
          style={
            gridStyle === 'masonry'
              ? { columnCount: activeCols, columnGap: '8px' }
              : { gridTemplateColumns: `repeat(${activeCols}, minmax(0, 1fr))` }
          }
        >
          {visibleSlice.map((post, idx) => (
            <div
              key={post.id}
              className={`contain-card animate-stagger-item ${
                gridStyle === 'masonry' ? 'break-inside-avoid mb-2' : ''
              }`}
              style={{ ['--stagger-i' as string]: Math.min(idx, 8) }}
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
                naturalAspect={gridStyle === 'masonry'}
                hoverVideoPreview={hoverVideoPreview}
                onContextMenu={handleContextMenu}
              />
            </div>
          ))}
        </div>
      )}

      {layoutMode === 'feed' && (
        <div className="w-full max-w-[600px] mx-auto space-y-0 sm:space-y-5">
          {visibleSlice.map((post, idx) => (
            <div
              key={post.id}
              className="contain-card animate-stagger-item"
              style={{ ['--stagger-i' as string]: Math.min(idx, 6) }}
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
                onContextMenu={handleContextMenu}
              />
            </div>
          ))}
        </div>
      )}

      {layoutMode === 'list' && (
        <div
          className="ios-card rounded-none sm:rounded-[8px] border-x-0 sm:border-x overflow-hidden divide-y"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          {visibleSlice.map((post, idx) => (
            <div
              key={post.id}
              className="contain-card animate-stagger-item"
              style={{ ['--stagger-i' as string]: Math.min(idx, 8) }}
            >
              <PostCompactRow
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
                onContextMenu={handleContextMenu}
              />
            </div>
          ))}
        </div>
      )}

      {/* Rubber-band marquee selection overlay */}
      {marquee && (Math.abs(marquee.x1 - marquee.x0) > 4 || Math.abs(marquee.y1 - marquee.y0) > 4) && (
        <div
          aria-hidden="true"
          className="fixed z-40 pointer-events-none rounded-[6px] border"
          style={{
            left: Math.min(marquee.x0, marquee.x1),
            top: Math.min(marquee.y0, marquee.y1),
            width: Math.abs(marquee.x1 - marquee.x0),
            height: Math.abs(marquee.y1 - marquee.y0),
            backgroundColor: 'var(--ios-blue-tint)',
            borderColor: 'var(--ios-blue)',
          }}
        />
      )}

      {/* Collapsible right-edge timeline scrubber */}
      {timelineStops.length >= 2 && (
        <div
          aria-label="Timeline scrubber"
          className="hidden md:flex fixed right-1.5 top-1/2 -translate-y-1/2 h-[42vh] w-5 z-30 items-center justify-center group"
          onPointerDown={e => {
            setIsScrubbing(true);
            e.currentTarget.setPointerCapture(e.pointerId);
            handleScrubPointer(e.clientY, e.currentTarget as HTMLDivElement);
          }}
          onPointerMove={e => {
            if (!isScrubbing) return;
            handleScrubPointer(e.clientY, e.currentTarget as HTMLDivElement);
          }}
          onPointerUp={e => {
            setIsScrubbing(false);
            setScrubberLabel(null);
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // ignore
            }
          }}
          onPointerCancel={() => {
            setIsScrubbing(false);
            setScrubberLabel(null);
          }}
        >
          <div
            className="w-1 h-full rounded-full opacity-30 group-hover:opacity-80 transition-opacity relative"
            style={{ backgroundColor: 'var(--ios-separator-strong)' }}
          >
            <div
              className="w-2.5 h-6 -left-[3px] rounded-full absolute transition-[opacity,transform] duration-150 cursor-ns-resize"
              style={{
                top: `calc(${scrubberRatio * 100}% - 12px)`,
                backgroundColor: isScrubbing ? 'var(--ios-blue)' : 'var(--ios-label)',
              }}
            />
          </div>
          {scrubberLabel && (
            <div
              className="ios-glass fixed right-8 px-3 py-1.5 rounded-[10px] text-xs font-semibold tabular-nums whitespace-nowrap pointer-events-none"
              style={{
                top: `calc(29vh + ${scrubberRatio * 42}vh - 14px)`,
                boxShadow: 'var(--ios-shadow-sm)',
                color: 'var(--ios-label)',
              }}
            >
              {scrubberLabel}
            </div>
          )}
        </div>
      )}

      {endIdx < posts.length && (
        <div ref={loadMoreRef} className="flex justify-center pt-1 px-3 sm:px-0">
          <button
            type="button"
            onClick={() => setExtraLoaded(prev => prev + pageSize)}
            className="ios-btn-secondary px-5 py-2.5 rounded-[8px] text-xs font-semibold tabular-nums"
          >
            Show more ({(posts.length - endIdx).toLocaleString()} remaining)
          </button>
        </div>
      )}

      {totalPages > 1 && (
        <div
          className="ios-card flex flex-col sm:flex-row items-center justify-between gap-3 rounded-none sm:rounded-[8px] border-x-0 sm:border-x px-4 py-3 text-xs"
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
              className="ios-btn-secondary flex items-center gap-1 px-4 sm:px-3 py-2 min-h-[44px] sm:min-h-[34px] rounded-[8px] font-medium disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap shrink-0"
            >
              <ChevronLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span>Prev</span>
            </button>

            {totalPages > 5 ? (
              <form onSubmit={handleJumpSubmit} className="flex items-center gap-1.5">
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={totalPages}
                  value={pageInput}
                  onChange={e => setPageInput(e.target.value)}
                  placeholder={String(safePage)}
                  aria-label="Jump to page number"
                  className="ios-input w-14 text-center px-1.5 py-1 min-h-[36px] sm:min-h-[30px] rounded-[8px] font-mono tabular-nums text-xs"
                />
                <span
                  className="font-mono tabular-nums font-medium"
                  style={{ color: 'var(--ios-tertiary-label)' }}
                >
                  / {totalPages.toLocaleString()}
                </span>
              </form>
            ) : (
              <span
                className="px-2 font-mono tabular-nums font-medium"
                style={{ color: 'var(--ios-label)' }}
              >
                {safePage} / {totalPages}
              </span>
            )}

            <button
              type="button"
              onClick={() => goToPage(Math.min(totalPages, safePage + 1))}
              disabled={safePage >= totalPages}
              className="ios-btn-secondary flex items-center gap-1 px-4 sm:px-3 py-2 min-h-[44px] sm:min-h-[34px] rounded-[8px] font-medium disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap shrink-0"
            >
              <span>Next</span>
              <ChevronRight className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
          </div>
        </div>
      )}

      {contextMenu && (
        <PostContextMenu
          post={contextMenu.post}
          x={contextMenu.x}
          y={contextMenu.y}
          collections={collections}
          onClose={() => setContextMenu(null)}
          onToggleFavorite={onToggleFavorite}
          onUpdateCollections={onUpdateCollections}
          onRefreshPost={onRefreshPost}
          onAttachCover={onAttachCover}
          onDelete={onDelete}
          onNotify={onNotify}
        />
      )}
    </div>
  );

  if (!onRecheckCachedMedia) {
    return feedBody;
  }

  return (
    <PullToRefresh
      onRefresh={() => onRecheckCachedMedia(visibleSlice.map(p => p.id))}
      disabled={posts.length === 0}
    >
      {feedBody}
    </PullToRefresh>
  );
};
