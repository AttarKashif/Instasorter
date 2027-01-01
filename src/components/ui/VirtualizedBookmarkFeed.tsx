import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Collection, LayoutMode, Post } from '../../types';
import { PostCard } from './PostCard';
import { PostGalleryTile } from './PostGalleryTile';
import { PostCompactRow } from './PostCompactRow';
import { PostContextMenu } from './PostContextMenu';
import { PullToRefresh, PullToRefreshResult } from '../ios/PullToRefresh';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react';

const PAGE_SIZE_OPTIONS = [36, 60, 120] as const;

interface VirtualizedBookmarkFeedProps {
  posts: Post[];
  collections: Collection[];
  layoutMode: LayoutMode;
  pageSize?: number;
  onPageSizeChange?: (size: number) => void;
  /** Group square grid and table rows under sticky Month/Year headers */
  groupByMonth?: boolean;
  gridColumnsDesktop?: number;
  gridColumnsMobile?: number;
  gridStyle?: 'square' | 'masonry';
  hoverVideoPreview?: boolean;
  onToggleFavorite: (id: string) => void;
  onDelete: (id: string) => void;
  onUpdateCollections: (postId: string, collectionIds: string[]) => void;
  onUpdatePost?: (updated: Post) => void;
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
  focusPostId?: string | null;
  onFocusPostConsumed?: () => void;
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
  onPageSizeChange,
  groupByMonth = false,
  gridColumnsDesktop = 4,
  gridColumnsMobile = 3,
  gridStyle = 'square',
  hoverVideoPreview = true,
  onToggleFavorite,
  onDelete,
  onUpdateCollections,
  onUpdatePost,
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
  focusPostId = null,
  onFocusPostConsumed,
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
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [marquee, setMarquee] = useState<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  } | null>(null);

  const loadMoreRef = useRef<HTMLDivElement>(null);
  const gridContainerRef = useRef<HTMLDivElement>(null);

  // React to viewport resizes so grid column counts never get stale
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const activeCols = Math.max(
    2,
    Math.min(isDesktop ? 6 : 4, isDesktop ? gridColumnsDesktop : gridColumnsMobile)
  );

  // Cap live DOM nodes per page window so 1,000s of posts stay snappy without endless memory growth
  const maxMounted = pageSize * 2;
  const totalPages = Math.max(1, Math.ceil(posts.length / pageSize));

  useEffect(() => {
    if (skipNextLayoutResetRef.current) {
      skipNextLayoutResetRef.current = false;
      return;
    }
    setPage(1);
    setExtraLoaded(0);
  }, [layoutMode, pageSize]);

  useEffect(() => {
    setPage(prev => (prev > totalPages ? totalPages : prev));
  }, [totalPages]);

  const [highlightedPostId, setHighlightedPostId] = useState<string | null>(null);
  const skipNextLayoutResetRef = useRef(false);

  // Jump directly to the page containing focusPostId and scroll it smoothly into view
  useEffect(() => {
    if (!focusPostId) return;
    const idx = posts.findIndex(p => p.id === focusPostId);
    if (idx === -1) {
      onFocusPostConsumed?.();
      return;
    }
    const targetPage = Math.max(1, Math.min(totalPages, Math.floor(idx / pageSize) + 1));
    if (targetPage !== page) {
      skipNextLayoutResetRef.current = true;
      setPage(targetPage);
      setExtraLoaded(0);
    }
    setHighlightedPostId(focusPostId);
    let attempts = 0;
    let rafId = 0;
    let timerId = 0;
    const scrollToTarget = () => {
      const el = document.querySelector<HTMLElement>(`[data-post-id="${CSS.escape(focusPostId)}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        onFocusPostConsumed?.();
        timerId = window.setTimeout(() => {
          setHighlightedPostId(prev => (prev === focusPostId ? null : prev));
        }, 2000);
        return;
      }
      if (attempts < 18) {
        attempts += 1;
        rafId = window.requestAnimationFrame(scrollToTarget);
      } else {
        onFocusPostConsumed?.();
      }
    };
    rafId = window.requestAnimationFrame(scrollToTarget);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [focusPostId, posts, pageSize, totalPages, layoutMode]);

  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const cappedExtra = Math.min(extraLoaded, Math.max(0, maxMounted - pageSize));
  const endIdx = Math.min(posts.length, startIdx + pageSize + cappedExtra);
  const atWindowCap = endIdx < posts.length && pageSize + cappedExtra >= maxMounted;
  const nextPageFromWindow = Math.min(totalPages, Math.floor(endIdx / pageSize) + 1);

  const visibleSlice = useMemo(
    () => posts.slice(startIdx, endIdx),
    [posts, startIdx, endIdx]
  );

  // Memoize Month/Year chronological sections for instant orientation across large libraries
  const monthSections = useMemo(() => {
    if (!groupByMonth || visibleSlice.length === 0) return null;
    const sections: { label: string; startIndex: number; items: Post[] }[] = [];
    let currentLabel = '';
    visibleSlice.forEach((post, idx) => {
      const label = new Date(getPostTimestampMs(post)).toLocaleDateString(undefined, {
        month: 'long',
        year: 'numeric',
      });
      if (label !== currentLabel) {
        currentLabel = label;
        sections.push({ label, startIndex: idx, items: [post] });
      } else {
        sections[sections.length - 1].items.push(post);
      }
    });
    return sections.length > 1 || (sections.length === 1 && posts.length >= 12) ? sections : null;
  }, [groupByMonth, visibleSlice, posts.length]);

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

  // Bounded progressive load inside the current page window
  useEffect(() => {
    if (endIdx >= posts.length || atWindowCap || typeof IntersectionObserver === 'undefined') return;
    const node = loadMoreRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries[0]?.isIntersecting) {
          setExtraLoaded(prev => Math.min(maxMounted - pageSize, prev + pageSize));
        }
      },
      { rootMargin: '280px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [endIdx, posts.length, pageSize, maxMounted, atWindowCap]);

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
      const dateLabel = new Date(getPostTimestampMs(targetPost)).toLocaleDateString(undefined, {
        month: 'short',
        year: 'numeric',
      });
      setScrubberLabel(`${dateLabel} · #${(targetIdx + 1).toLocaleString()}`);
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
    if ((e.target as HTMLElement).closest('[data-post-id]')) return;
    e.preventDefault();
    setMarquee({ x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY });
  };

  // Subtle inline header row for large multi-page libraries
  const showCompactTopSummary = totalPages > 1;

  const feedBody = (
    <div className="relative space-y-3 sm:space-y-4">
      {showCompactTopSummary && (
        <div
          className="flex items-center justify-between gap-3 px-1 sm:px-0 text-[12px]"
          style={{ color: 'var(--ios-tertiary-label)' }}
        >
          <span className="tabular-nums truncate">
            Showing{' '}
            <span className="font-medium" style={{ color: 'var(--ios-secondary-label)' }}>
              {(startIdx + 1).toLocaleString()}–{endIdx.toLocaleString()}
            </span>{' '}
            of{' '}
            <span className="font-medium" style={{ color: 'var(--ios-secondary-label)' }}>
              {posts.length.toLocaleString()}
            </span>
          </span>

          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono tabular-nums text-[11.5px] whitespace-nowrap">
              Page {safePage.toLocaleString()} / {totalPages.toLocaleString()}
            </span>
            <div className="hidden sm:flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => goToPage(safePage - 1)}
                disabled={safePage <= 1}
                aria-label="Previous page"
                className="w-7 h-7 rounded-[7px] flex items-center justify-center hover:bg-[var(--ios-fill)] disabled:opacity-35 disabled:pointer-events-none transition-colors"
                style={{ color: 'var(--ios-label)' }}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => goToPage(safePage + 1)}
                disabled={safePage >= totalPages}
                aria-label="Next page"
                className="w-7 h-7 rounded-[7px] flex items-center justify-center hover:bg-[var(--ios-fill)] disabled:opacity-35 disabled:pointer-events-none transition-colors"
                style={{ color: 'var(--ios-label)' }}
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {layoutMode === 'grid' && (
        <div
          ref={gridContainerRef}
          onMouseDown={startMarquee}
          className={gridStyle === 'masonry' ? 'w-full px-1 sm:px-0' : 'space-y-4'}
        >
          {gridStyle !== 'masonry' && monthSections ? (
            monthSections.map(section => (
              <section key={`${section.label}-${section.startIndex}`} className="space-y-1.5">
                <div
                  className="sticky top-[52px] lg:top-[54px] z-10 px-1 sm:px-0 py-1.5 flex items-baseline justify-between gap-2 border-b"
                  style={{
                    backgroundColor: 'var(--ios-bg)',
                    borderColor: 'var(--ios-separator)',
                  }}
                >
                  <h3 className="text-[12px] font-semibold tracking-wide" style={{ color: 'var(--ios-label)' }}>
                    {section.label}
                  </h3>
                  <span className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                    {section.items.length}
                  </span>
                </div>
                <div
                  className="grid gap-[2px] sm:gap-1 px-0"
                  style={{ gridTemplateColumns: `repeat(${activeCols}, minmax(0, 1fr))` }}
                >
                  {section.items.map((post, localIdx) => {
                    const idx = section.startIndex + localIdx;
                    return (
                      <div
                        key={post.id}
                        className={`contain-grid-tile ${idx < 12 && extraLoaded === 0 ? 'animate-stagger-item' : ''}`}
                        style={
                          idx < 12 && extraLoaded === 0
                            ? { ['--stagger-i' as string]: Math.min(idx, 8) }
                            : undefined
                        }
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
                          naturalAspect={false}
                          hoverVideoPreview={hoverVideoPreview}
                          onContextMenu={handleContextMenu}
                        />
                      </div>
                    );
                  })}
                </div>
              </section>
            ))
          ) : (
            <div
              className={
                gridStyle === 'masonry'
                  ? 'w-full'
                  : 'grid gap-[2px] sm:gap-1 px-0'
              }
              style={
                gridStyle === 'masonry'
                  ? { columnCount: activeCols, columnGap: '10px' }
                  : { gridTemplateColumns: `repeat(${activeCols}, minmax(0, 1fr))` }
              }
            >
              {visibleSlice.map((post, idx) => (
                <div
                  key={post.id}
                  className={`contain-grid-tile ${
                    idx < 12 && extraLoaded === 0 ? 'animate-stagger-item' : ''
                  } ${gridStyle === 'masonry' ? 'break-inside-avoid mb-2.5' : ''}`}
                  style={
                    idx < 12 && extraLoaded === 0
                      ? { ['--stagger-i' as string]: Math.min(idx, 8) }
                      : undefined
                  }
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
        </div>
      )}

      {layoutMode === 'feed' && (
        <div className="w-full max-w-[780px] mx-auto space-y-0 sm:space-y-6">
          {visibleSlice.map((post, idx) => {
            const isHighlighted = highlightedPostId === post.id;
            return (
              <div
                key={post.id}
                className={`contain-feed-card rounded-none sm:rounded-[12px] transition-shadow duration-500 ${
                  idx < 6 && extraLoaded === 0 ? 'animate-stagger-item' : ''
                }`}
                style={{
                  ...(idx < 6 && extraLoaded === 0
                    ? { ['--stagger-i' as string]: Math.min(idx, 5) }
                    : undefined),
                  ...(isHighlighted
                    ? { boxShadow: '0 0 0 2px var(--ios-blue)' }
                    : undefined),
                }}
              >
                <PostCard
                  post={post}
                  collections={collections}
                  onToggleFavorite={onToggleFavorite}
                  onDelete={onDelete}
                  onUpdateCollections={onUpdateCollections}
                  onUpdatePost={onUpdatePost}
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
            );
          })}
        </div>
      )}

      {layoutMode === 'list' && (
        <div
          className="ios-card rounded-none sm:rounded-[10px] border-x-0 sm:border-x overflow-hidden"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          {/* Quiet desktop table column headers */}
          <div
            className="hidden md:flex items-center gap-3 px-4 py-2 text-[11px] font-medium border-b"
            style={{
              borderColor: 'var(--ios-separator)',
              color: 'var(--ios-tertiary-label)',
              backgroundColor: 'var(--ios-fill-secondary)',
            }}
          >
            {selectionMode && <div className="w-5 shrink-0" aria-hidden="true" />}
            <div className="w-12 shrink-0" aria-hidden="true" />
            <div className="flex-1 min-w-0">Post</div>
            <div className="flex items-center gap-4 shrink-0 whitespace-nowrap">
              <span className="w-[72px] text-right">Format</span>
              <span className="w-[68px] text-right">Saved</span>
              <span className="w-5 text-center" title="Exception-only cache status">•</span>
            </div>
            <div className="w-9 shrink-0" aria-hidden="true" />
          </div>
          {monthSections ? (
            <div>
              {monthSections.map(section => (
                <div key={section.label}>
                  <div
                    className="px-4 py-1.5 text-[11px] font-semibold tracking-wide border-b flex items-center justify-between"
                    style={{
                      backgroundColor: 'var(--ios-bg)',
                      borderColor: 'var(--ios-separator)',
                      color: 'var(--ios-secondary-label)',
                    }}
                  >
                    <span>{section.label}</span>
                    <span className="font-mono tabular-nums font-normal" style={{ color: 'var(--ios-tertiary-label)' }}>
                      {section.items.length}
                    </span>
                  </div>
                  <div className="divide-y" style={{ borderColor: 'var(--ios-separator)' }}>
                    {section.items.map((post, localIdx) => {
                      const idx = section.startIndex + localIdx;
                      return (
                        <div
                          key={post.id}
                          className={`contain-compact-row ${
                            idx < 12 && extraLoaded === 0 ? 'animate-stagger-item' : ''
                          }`}
                          style={
                            idx < 12 && extraLoaded === 0
                              ? { ['--stagger-i' as string]: Math.min(idx, 8) }
                              : undefined
                          }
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
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--ios-separator)' }}>
              {visibleSlice.map((post, idx) => (
                <div
                  key={post.id}
                  className={`contain-compact-row ${
                    idx < 12 && extraLoaded === 0 ? 'animate-stagger-item' : ''
                  }`}
                  style={
                    idx < 12 && extraLoaded === 0
                      ? { ['--stagger-i' as string]: Math.min(idx, 8) }
                      : undefined
                  }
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

      {endIdx < posts.length && !atWindowCap && (
        <div ref={loadMoreRef} className="flex justify-center pt-1 px-3 sm:px-0">
          <button
            type="button"
            onClick={() => setExtraLoaded(prev => Math.min(maxMounted - pageSize, prev + pageSize))}
            className="ios-btn-secondary px-5 py-2.5 min-h-[44px] sm:min-h-[38px] rounded-[8px] text-xs font-semibold tabular-nums whitespace-nowrap"
          >
            Load more ({(posts.length - endIdx).toLocaleString()} left)
          </button>
        </div>
      )}

      {atWindowCap && (
        <div
          className="ios-card rounded-none sm:rounded-[10px] border-x-0 sm:border-x px-4 py-3 flex flex-col sm:flex-row items-center justify-between gap-2.5 text-xs"
          style={{ color: 'var(--ios-secondary-label)' }}
        >
          <span className="tabular-nums text-center sm:text-left">
            Loaded {visibleSlice.length.toLocaleString()} posts in this view to keep scrolling smooth.
          </span>
          <button
            type="button"
            onClick={() => goToPage(nextPageFromWindow)}
            className="ios-btn-primary px-4 py-2 min-h-[44px] sm:min-h-[34px] rounded-[8px] text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1"
          >
            <span>Continue on page {nextPageFromWindow.toLocaleString()}</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {(totalPages > 1 || (onPageSizeChange && posts.length > PAGE_SIZE_OPTIONS[0])) && (
        <div
          className="ios-card flex flex-col md:flex-row items-center justify-between gap-3 rounded-none sm:rounded-[10px] border-x-0 sm:border-x px-4 py-3 text-xs"
          style={{ color: 'var(--ios-secondary-label)' }}
        >
          <div className="flex flex-wrap items-center justify-center md:justify-start gap-x-3 gap-y-2 tabular-nums">
            <span>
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
              </span>
            </span>

            {onPageSizeChange && (
              <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span style={{ color: 'var(--ios-tertiary-label)' }}>Per page</span>
                <select
                  aria-label="Posts per page"
                  value={pageSize}
                  onChange={e => onPageSizeChange(Number(e.target.value))}
                  className="ios-input px-2 py-1 min-h-[36px] sm:min-h-[28px] rounded-[7px] text-xs font-mono tabular-nums cursor-pointer"
                >
                  {PAGE_SIZE_OPTIONS.map(opt => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => goToPage(1)}
                disabled={safePage <= 1}
                aria-label="First page"
                className="ios-btn-secondary w-10 h-10 sm:w-[32px] sm:h-[32px] rounded-[8px] flex items-center justify-center disabled:opacity-35 disabled:pointer-events-none shrink-0"
              >
                <ChevronsLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => goToPage(safePage - 1)}
                disabled={safePage <= 1}
                className="ios-btn-secondary flex items-center gap-1 px-3.5 sm:px-3 min-h-[44px] sm:min-h-[32px] rounded-[8px] font-medium disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0"
              >
                <ChevronLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                <span>Prev</span>
              </button>

              {totalPages > 4 ? (
                <form onSubmit={handleJumpSubmit} className="flex items-center gap-1.5 px-1">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={totalPages}
                    value={pageInput}
                    onChange={e => setPageInput(e.target.value)}
                    placeholder={String(safePage)}
                    aria-label="Jump to page number"
                    className="ios-input w-14 text-center px-1.5 py-1 min-h-[36px] sm:min-h-[32px] rounded-[8px] font-mono tabular-nums text-xs"
                  />
                  <span
                    className="font-mono tabular-nums font-medium whitespace-nowrap"
                    style={{ color: 'var(--ios-tertiary-label)' }}
                  >
                    / {totalPages.toLocaleString()}
                  </span>
                </form>
              ) : (
                <span
                  className="px-2.5 font-mono tabular-nums font-medium whitespace-nowrap"
                  style={{ color: 'var(--ios-label)' }}
                >
                  {safePage} / {totalPages}
                </span>
              )}

              <button
                type="button"
                onClick={() => goToPage(safePage + 1)}
                disabled={safePage >= totalPages}
                className="ios-btn-secondary flex items-center gap-1 px-3.5 sm:px-3 min-h-[44px] sm:min-h-[32px] rounded-[8px] font-medium disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0"
              >
                <span>Next</span>
                <ChevronRight className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => goToPage(totalPages)}
                disabled={safePage >= totalPages}
                aria-label="Last page"
                className="ios-btn-secondary w-10 h-10 sm:w-[32px] sm:h-[32px] rounded-[8px] flex items-center justify-center disabled:opacity-35 disabled:pointer-events-none shrink-0"
              >
                <ChevronsRight className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>
            </div>
          )}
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
