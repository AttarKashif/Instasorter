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

  const dateStr = new Date(
    post.originalTimestamp
      ? post.originalTimestamp < 1e12
        ? post.originalTimestamp * 1000
        : post.originalTimestamp
      : post.importedAt || post.createdAt
  ).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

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
      className="group w-full px-3 sm:px-4 py-2.5 min-h-[68px] flex items-center gap-3 text-left transition-[background-color,transform] duration-200 hover:bg-[var(--ios-fill-secondary)] active:scale-[0.985] cursor-pointer"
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
          className={`w-7 h-7 sm:w-5 sm:h-5 rounded-full flex items-center justify-center border shrink-0 transition-all duration-200 active:scale-90 ${
            selected
              ? 'bg-[var(--ios-blue)] border-[var(--ios-blue)] text-white animate-check-pop'
              : 'border-[var(--ios-separator-strong)] text-transparent'
          }`}
        >
          <Check className="w-3.5 h-3.5 sm:w-3 sm:h-3" strokeWidth={3} />
        </button>
      )}

      <div className="relative w-12 h-12 rounded-[10px] overflow-hidden shrink-0 bg-black/5 transition-transform duration-300 group-hover:scale-105">
        <InstagramImage
          src={displayUrl}
          alt=""
          postId={post.id}
          shortcode={post.shortcode}
          mediaStatus={post.mediaStatus}
          preferThumb
          className="w-full h-full object-cover"
        />
        {(isCarousel || isVideo) && (
          <span className="absolute bottom-1 right-1 w-4 h-4 rounded-full bg-black/55 text-white flex items-center justify-center">
            {isCarousel ? (
              <Layers className="w-2.5 h-2.5" />
            ) : (
              <Play className="w-2.5 h-2.5 fill-current ml-0.5" />
            )}
          </span>
        )}
      </div>

      <div className="flex-1 min-w-0 space-y-0.5">
        <div
          className="text-[13.5px] font-medium truncate"
          style={{ color: 'var(--ios-label)' }}
        >
          {post.caption ? (
            <HighlightedText text={post.caption.slice(0, 140)} query={highlightQuery || ''} />
          ) : (
            `Saved post by @${handle}`
          )}
        </div>
        <div
          className="text-[12px] truncate tabular-nums"
          style={{ color: 'var(--ios-tertiary-label)' }}
        >
          <span>@{handle}</span>
          <span aria-hidden="true"> · </span>
          <span>{dateStr}</span>
          {firstCol && (
            <>
              <span aria-hidden="true"> · </span>
              <span>{firstCol}</span>
            </>
          )}
          <span className="hidden sm:inline">
            <span aria-hidden="true"> · </span>
            <span>{getFriendlyMediaStatusLabel(post.mediaStatus)}</span>
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={e => {
          e.stopPropagation();
          if (!post.isFavorite) setHeartKey(k => k + 1);
          onToggleFavorite(post.id);
        }}
        aria-label={post.isFavorite ? 'Remove favorite' : 'Favorite post'}
        className="relative w-11 h-11 sm:w-9 sm:h-9 rounded-[10px] flex items-center justify-center hover:bg-[var(--ios-fill)] active:scale-90 transition-all duration-200 shrink-0"
        style={{ color: post.isFavorite ? 'var(--ios-red)' : 'var(--ios-tertiary-label)' }}
      >
        {heartKey > 0 && post.isFavorite && (
          <span key={`ring-${heartKey}`} aria-hidden="true" className="heart-burst-ring" />
        )}
        <Heart
          key={`heart-${heartKey}`}
          className={`w-[19px] h-[19px] sm:w-4 sm:h-4 ${post.isFavorite ? 'fill-current' : ''} ${
            heartKey > 0 && post.isFavorite ? 'animate-heart-bounce' : ''
          }`}
        />
      </button>
    </div>
  );
});
