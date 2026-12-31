import React, { useEffect, useRef, useState } from 'react';
import { Post } from '../../types';
import { InstagramImage } from './InstagramImage';
import { writeDraggedPostIds } from '../../utils/dragDrop';
import { localDb } from '../../storage/indexedDbStore';
import { getPostDisplayUrl, isPostCarousel, isPostVideo } from '../../utils/instagram';
import { Check, Heart, Layers, Play } from 'lucide-react';

interface PostGalleryTileProps {
  post: Post;
  onSelect: (post: Post) => void;
  onToggleFavorite: (id: string) => void;
  selectionMode?: boolean;
  selected?: boolean;
  dragSelectedIds?: string[];
  onToggleSelect?: (id: string, shiftKey?: boolean) => void;
  isInspected?: boolean;
  naturalAspect?: boolean;
  hoverVideoPreview?: boolean;
  onContextMenu?: (e: React.MouseEvent, post: Post) => void;
}

function canAutoPreviewVideo(enabled: boolean): boolean {
  if (!enabled || typeof window === 'undefined') return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  const conn = (navigator as any).connection;
  if (conn && (conn.saveData || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g')) {
    return false;
  }
  return true;
}

/**
 * Clean Instagram-style edge-to-edge photographic tile supporting:
 * - Carousel hover scrubbing with progress ticks
 * - Live muted hover video preview for cached Reels
 * - Square or natural masonry aspect ratio
 * - Partial metadata indicator
 * - Right-click context menu & drag-to-collection
 */
export const PostGalleryTile: React.FC<PostGalleryTileProps> = React.memo(({
  post,
  onSelect,
  onToggleFavorite,
  selectionMode = false,
  selected = false,
  dragSelectedIds,
  onToggleSelect,
  isInspected = false,
  naturalAspect = false,
  hoverVideoPreview = true,
  onContextMenu,
}) => {
  const isCarousel = isPostCarousel(post);
  const isVideo = isPostVideo(post);
  const displayUrl = getPostDisplayUrl(post);
  const handle = (post.creatorUsername || 'instagram').replace(/^@/, '');

  const slides = React.useMemo(() => {
    const raw = (post.additionalSlides || []).filter(s => Boolean(s?.url));
    if (raw.length > 1) {
      return raw.slice(0, 8).map((s, idx) => ({
        url: s.url,
        cacheKey: idx === 0 ? post.id : `${post.id}__slide_${idx}`,
      }));
    }
    return [{ url: displayUrl || '', cacheKey: post.id }];
  }, [post.id, post.additionalSlides, displayUrl]);

  const [heartKey, setHeartKey] = useState(0);
  const [hoverSlideIdx, setHoverSlideIdx] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const videoUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
      if (videoUrlRef.current) {
        URL.revokeObjectURL(videoUrlRef.current);
        videoUrlRef.current = null;
      }
    };
  }, []);

  const handleMouseEnter = () => {
    setIsHovered(true);
    if (isVideo && post.hasVideoCache && canAutoPreviewVideo(hoverVideoPreview)) {
      hoverTimerRef.current = window.setTimeout(async () => {
        try {
          const entry = await localDb.getMediaBlob(post.id);
          if (entry && (entry.mediaKind === 'video' || entry.mimeType?.startsWith('video/'))) {
            const url = URL.createObjectURL(entry.blob);
            if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
            videoUrlRef.current = url;
            setPreviewVideoUrl(url);
          }
        } catch {
          // Ignore preview errors
        }
      }, 320);
    }
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
    setHoverSlideIdx(0);
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (videoUrlRef.current) {
      URL.revokeObjectURL(videoUrlRef.current);
      videoUrlRef.current = null;
    }
    setPreviewVideoUrl(null);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isCarousel || slides.length <= 1) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(0.999, (e.clientX - rect.left) / rect.width));
    const idx = Math.floor(ratio * slides.length);
    if (idx !== hoverSlideIdx) setHoverSlideIdx(idx);
  };

  const handleClick = (e: React.MouseEvent) => {
    if (selectionMode || e.shiftKey) {
      e.preventDefault();
      onToggleSelect?.(post.id, e.shiftKey);
      return;
    }
    onSelect(post);
  };

  const activeSlide = isHovered && isCarousel ? slides[hoverSlideIdx] || slides[0] : slides[0];
  const primaryRef = post.mediaRefs?.[0];

  return (
    <div
      role="button"
      tabIndex={0}
      data-post-id={post.id}
      draggable
      onDragStart={e => {
        const ids =
          selected && dragSelectedIds && dragSelectedIds.length > 0
            ? dragSelectedIds
            : [post.id];
        writeDraggedPostIds(e.dataTransfer, ids);
      }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onMouseMove={handleMouseMove}
      onContextMenu={onContextMenu ? e => onContextMenu(e, post) : undefined}
      onClick={handleClick}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (selectionMode) onToggleSelect?.(post.id);
          else onSelect(post);
        }
      }}
      aria-label={`Open post by @${handle}`}
      className={`group relative ${
        naturalAspect
          ? 'w-full rounded-[10px] ios-card border overflow-hidden transition-colors duration-150 hover:border-[var(--ios-separator-strong)]'
          : 'aspect-[4/5] w-full rounded-none'
      } overflow-hidden cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ios-blue)] transition-opacity duration-150 active:opacity-85 ${
        selected
          ? 'ring-2 ring-inset ring-[var(--ios-blue)]'
          : isInspected
          ? 'ring-2 ring-inset ring-[var(--ios-blue)]'
          : ''
      }`}
      style={{ backgroundColor: 'var(--ios-surface)' }}
    >
      {previewVideoUrl ? (
        <video
          src={previewVideoUrl}
          muted
          autoPlay
          loop
          playsInline
          className={
            naturalAspect
              ? 'w-full h-auto block object-cover'
              : 'w-full h-full object-cover'
          }
        />
      ) : (
        <InstagramImage
          src={activeSlide.url || displayUrl}
          alt={post.caption || `Saved post by @${handle}`}
          postId={activeSlide.cacheKey}
          shortcode={hoverSlideIdx === 0 ? post.shortcode : undefined}
          mediaStatus={post.mediaStatus}
          preferThumb={false}
          naturalAspect={naturalAspect}
          initialWidth={primaryRef?.width}
          initialHeight={primaryRef?.height}
          className="w-full h-full object-cover"
        />
      )}

      {/* Carousel hover scrub progress ticks */}
      {isHovered && isCarousel && slides.length > 1 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-2 inset-x-2 flex gap-1 z-10"
        >
          {slides.map((_, idx) => (
            <span
              key={idx}
              className="h-[2.5px] flex-1 rounded-full transition-colors duration-150"
              style={{
                backgroundColor:
                  idx === hoverSlideIdx ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.35)',
              }}
            />
          ))}
        </div>
      )}

      {/* Minimal borderless top-right media type indicator matching Instagram */}
      {(isCarousel || isVideo) && !selectionMode && (
        <div
          aria-hidden="true"
          className="absolute top-2 right-2 text-white flex items-center justify-center pointer-events-none drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]"
        >
          {isCarousel ? (
            <Layers className="w-[18px] h-[18px]" strokeWidth={2.2} />
          ) : (
            <Play className="w-[18px] h-[18px] fill-current" />
          )}
        </div>
      )}

      {/* Quiet exception-only status dot — healthy cached posts stay completely clean */}
      {!selectionMode && (
        post.mediaStatus === 'failed' || post.mediaStatus === 'not_available' ? (
          <span
            title="Preview unavailable — click to refresh"
            aria-label="Preview unavailable"
            className="absolute bottom-2 right-2 w-2.5 h-2.5 rounded-full ring-2 ring-black/45 pointer-events-none"
            style={{ backgroundColor: 'var(--ios-red)' }}
          />
        ) : post.isPartialMetadata ? (
          <span
            title="Partial metadata — open to upgrade"
            aria-label="Partial metadata"
            className="absolute bottom-2 right-2 w-2.5 h-2.5 rounded-full ring-2 ring-black/45 pointer-events-none"
            style={{ backgroundColor: 'var(--ios-orange)' }}
          />
        ) : post.mediaStatus === 'downloading' ? (
          <span
            title="Caching preview…"
            aria-label="Caching preview"
            className="absolute bottom-2 right-2 w-2 h-2 rounded-full ring-2 ring-black/45 animate-pulse pointer-events-none"
            style={{ backgroundColor: 'var(--ios-blue)' }}
          />
        ) : null
      )}

      {/* Selection checkbox */}
      {(selectionMode || selected) && (
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            onToggleSelect?.(post.id, e.shiftKey);
          }}
          aria-label={selected ? 'Deselect post' : 'Select post'}
          className={`absolute top-2 left-2 w-8 h-8 sm:w-6 sm:h-6 rounded-full flex items-center justify-center border transition-all duration-200 active:scale-90 ${
            selected
              ? 'bg-[var(--ios-blue)] border-[var(--ios-blue)] text-white animate-check-pop'
              : 'bg-black/40 border-white/80 text-transparent backdrop-blur-sm'
          }`}
        >
          <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5" strokeWidth={2.8} />
        </button>
      )}

      {/* Persistent favorite indicator only when favorited */}
      {post.isFavorite && !selectionMode && (
        <span
          key={`fav-badge-${heartKey}`}
          aria-hidden="true"
          className="absolute top-2 left-2 w-6 h-6 rounded-full bg-black/45 backdrop-blur-sm text-[#ff6b78] flex items-center justify-center pointer-events-none group-hover:opacity-0 transition-opacity duration-200 animate-badge-pop"
        >
          <Heart className="w-3.5 h-3.5 fill-current" />
        </span>
      )}

      {/* Subtle hover frosted scrim */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 p-2.5 pt-8 bg-gradient-to-t from-black/72 via-black/28 to-transparent opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-visible:opacity-100 group-focus-visible:translate-y-0 transition-[opacity,transform] duration-250 ease-out flex items-end justify-between gap-2">
        <span className="text-[12px] font-medium text-white truncate drop-shadow-sm">
          @{handle}
        </span>
        {!selectionMode && (
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              if (!post.isFavorite) setHeartKey(k => k + 1);
              onToggleFavorite(post.id);
            }}
            aria-label={post.isFavorite ? 'Remove favorite' : 'Favorite post'}
            className="relative pointer-events-auto w-7 h-7 rounded-full bg-black/45 backdrop-blur-sm flex items-center justify-center text-white hover:bg-black/65 active:scale-90 transition-all duration-200 shrink-0"
          >
            {heartKey > 0 && post.isFavorite && (
              <span key={`ring-${heartKey}`} aria-hidden="true" className="heart-burst-ring" />
            )}
            <Heart
              key={`heart-${heartKey}`}
              className={`w-3.5 h-3.5 transition-transform ${
                post.isFavorite ? 'fill-[#ff6b78] text-[#ff6b78]' : ''
              } ${heartKey > 0 && post.isFavorite ? 'animate-heart-bounce' : ''}`}
            />
          </button>
        )}
      </div>
    </div>
  );
});
