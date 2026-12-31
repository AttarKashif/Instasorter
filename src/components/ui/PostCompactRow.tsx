import React from 'react';
import { Collection, Post } from '../../types';
import { InstagramImage } from './InstagramImage';
import { HighlightedText } from './HighlightedText';
import { writeDraggedPostIds } from '../../utils/dragDrop';
import { getPostDisplayUrl, isPostCarousel, isPostVideo } from '../../utils/instagram';
import { getFriendlyMediaStatusLabel } from '../../utils/mediaStatus';
import { Check, Heart, Layers, Play } from 'lucide-react';

interface PostCompactRowProps {
  post: Post;
  collections: Collection[];
  onSelect: (post: Post) => void;
  onToggleFavorite: (id: string) => void;
  highlightQuery?: string;
  selectionMode?: boolean;
  selected?: boolean;
  dragSelectedIds?: string[];
  onToggleSelect?: (id: string) => void;
  isInspected?: boolean;
  onContextMenu?: (e: React.MouseEvent, post: Post) => void;
}

export const PostCompactRow: React.FC<PostCompactRowProps> = React.memo(({
  post,
  collections,
  onSelect,
  onToggleFavorite,
  highlightQuery,
  selectionMode = false,
  selected = false,
  dragSelectedIds,
  onToggleSelect,
  isInspected = false,
  onContextMenu,
}) => {
  const isCarousel = isPostCarousel(post);
  const isVideo = isPostVideo(post);
  const handle = (post.creatorUsername || 'instagram').replace(/^@/, '');
  const displayUrl = getPostDisplayUrl(post);
  const [heartKey, setHeartKey] = React.useState(0);
  const firstCol = post.collectionIds
    .map(id => collections.find(c => c.id === id)?.name)
    .find(Boolean);

  const rawTs = post.originalTimestamp
    ? post.originalTimestamp < 1e12
      ? post.originalTimestamp * 1000
      : post.originalTimestamp
    : post.importedAt || post.createdAt;
  const dateStr = new Date(rawTs).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: new Date(rawTs).getFullYear() === new Date().getFullYear() ? undefined : '2-digit',
  });
  const mediaLabel = isCarousel
    ? post.additionalSlides && post.additionalSlides.length > 1
      ? `${post.additionalSlides.length} slides`
      : 'Carousel'
    : isVideo
    ? post.isReel
      ? 'Reel'
      : 'Video'
    : 'Photo';

  const statusLabel = getFriendlyMediaStatusLabel(post.mediaStatus);
  const showStatusWarning =
    post.mediaStatus === 'failed' ||
    post.mediaStatus === 'not_available' ||
    post.mediaStatus === 'pending' ||
    post.mediaStatus === 'downloading';

  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      data-post-id={post.id}
      onContextMenu={onContextMenu ? e => onContextMenu(e, post) : undefined}
      onDragStart={e => {
        const ids =
          selected && dragSelectedIds && dragSelectedIds.length > 0
            ? dragSelectedIds
            : [post.id];
        writeDraggedPostIds(e.dataTransfer, ids);
      }}
      onClick={e => {
        if (selectionMode || e.shiftKey) {
          e.preventDefault();
          onToggleSelect?.(post.id);
        } else {
          onSelect(post);
        }
      }}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (selectionMode) onToggleSelect?.(post.id);
          else onSelect(post);
        }
      }}
      aria-label={`Open post by @${handle}${post.caption ? `: ${post.caption.slice(0, 60)}` : ''}`}
      className="group w-full px-3 sm:px-4 py-2 min-h-[64px] flex items-center gap-3 text-left transition-colors duration-150 hover:bg-[var(--ios-fill-secondary)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ios-blue)]"
      style={{
        backgroundColor: selected || isInspected ? 'var(--ios-blue-tint)' : 'transparent',
      }}
    >
      {(selectionMode || selected) && (
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            onToggleSelect?.(post.id);
          }}
          aria-label={selected ? 'Deselect post' : 'Select post'}
          className={`w-7 h-7 sm:w-5 sm:h-5 rounded-full flex items-center justify-center border shrink-0 transition-colors duration-150 active:scale-90 ${
            selected
              ? 'bg-[var(--ios-blue)] border-[var(--ios-blue)] text-white animate-check-pop'
              : 'border-[var(--ios-separator-strong)] text-transparent'
          }`}
        >
          <Check className="w-3.5 h-3.5 sm:w-3 sm:h-3" strokeWidth={3} />
        </button>
      )}

      <div
        className="relative w-12 h-12 rounded-[8px] overflow-hidden shrink-0"
        style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
      >
        <InstagramImage
          src={displayUrl}
          alt=""
          postId={post.id}
          shortcode={post.shortcode}
          mediaStatus={post.mediaStatus}
          preferThumb
          thumbWidth={160}
          thumbQuality={74}
          className="w-full h-full object-cover"
        />
        {(isCarousel || isVideo) && (
          <span
            aria-hidden="true"
            className="absolute bottom-1 right-1 w-4 h-4 rounded-full bg-black/60 text-white flex items-center justify-center"
          >
            {isCarousel ? (
              <Layers className="w-2.5 h-2.5" />
            ) : (
              <Play className="w-2.5 h-2.5 fill-current ml-0.5" />
            )}
          </span>
        )}
      </div>

      {/* Primary content: caption + compact meta */}
      <div className="flex-1 min-w-0 space-y-0.5">
        <div
          className="text-[13.5px] font-medium truncate leading-snug"
          style={{ color: 'var(--ios-label)' }}
        >
          {post.caption ? (
            <HighlightedText text={post.caption.slice(0, 140)} query={highlightQuery || ''} />
          ) : (
            `Saved post by @${handle}`
          )}
        </div>
        <div
          className="text-[12px] truncate tabular-nums leading-snug"
          style={{ color: 'var(--ios-tertiary-label)' }}
        >
          <span style={{ color: 'var(--ios-secondary-label)' }}>@{handle}</span>
          {firstCol && (
            <>
              <span aria-hidden="true"> · </span>
              <span>{firstCol}</span>
            </>
          )}
          <span className="md:hidden">
            <span aria-hidden="true"> · </span>
            <span>{mediaLabel}</span>
            <span aria-hidden="true"> · </span>
            <span>{dateStr}</span>
          </span>
          {showStatusWarning && (
            <>
              <span aria-hidden="true"> · </span>
              <span>{statusLabel}</span>
            </>
          )}
        </div>
      </div>

      {/* Desktop aligned table columns (zero pills, quiet tabular text) */}
      <div
        className="hidden md:flex items-center gap-4 shrink-0 text-[12px] tabular-nums whitespace-nowrap"
        style={{ color: 'var(--ios-tertiary-label)' }}
      >
        <span className="w-[72px] text-right truncate">{mediaLabel}</span>
        <span className="w-[68px] text-right font-mono text-[11.5px]">{dateStr}</span>
        <span className="w-5 flex items-center justify-center" title={showStatusWarning ? statusLabel : 'Cached & ready'}>
          {post.mediaStatus === 'failed' || post.mediaStatus === 'not_available' ? (
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--ios-red)' }} />
          ) : post.isPartialMetadata ? (
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--ios-orange)' }} />
          ) : post.mediaStatus === 'downloading' ? (
            <span className="w-2 h-2 rounded-full animate-pulse" style={{ backgroundColor: 'var(--ios-blue)' }} />
          ) : null}
        </span>
      </div>

      <button
        type="button"
        onClick={e => {
          e.stopPropagation();
          if (!post.isFavorite) setHeartKey(k => k + 1);
          onToggleFavorite(post.id);
        }}
        aria-label={post.isFavorite ? 'Remove favorite' : 'Favorite post'}
        className="relative w-11 h-11 sm:w-9 sm:h-9 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] active:scale-90 transition-colors duration-150 shrink-0"
        style={{ color: post.isFavorite ? 'var(--ios-red)' : 'var(--ios-tertiary-label)' }}
      >
        {heartKey > 0 && post.isFavorite && (
          <span key={`ring-${heartKey}`} aria-hidden="true" className="heart-burst-ring" />
        )}
        <Heart
          key={`heart-${heartKey}`}
          className={`w-[18px] h-[18px] sm:w-4 sm:h-4 ${post.isFavorite ? 'fill-current' : ''} ${
            heartKey > 0 && post.isFavorite ? 'animate-heart-bounce' : ''
          }`}
        />
      </button>
    </div>
  );
});
