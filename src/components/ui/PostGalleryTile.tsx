import React from 'react';
import { Post } from '../../types';
import { InstagramImage } from './InstagramImage';
import { writeDraggedPostIds } from '../../utils/dragDrop';
import { getPostDisplayUrl, isPostCarousel, isPostVideo } from '../../utils/instagram';
import { Check, Heart, Layers, Play } from 'lucide-react';

interface PostGalleryTileProps {
  post: Post;
  onSelect: (post: Post) => void;
  onToggleFavorite: (id: string) => void;
  selectionMode?: boolean;
  selected?: boolean;
  dragSelectedIds?: string[];
  onToggleSelect?: (id: string) => void;
  isInspected?: boolean;
}

/**
 * Clean Instagram-style 4:5 edge-to-edge photographic tile.
 * Media owns the frame; metadata and actions appear quietly on hover/focus.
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
}) => {
  const isCarousel = isPostCarousel(post);
  const isVideo = isPostVideo(post);
  const displayUrl = getPostDisplayUrl(post);
  const handle = (post.creatorUsername || 'instagram').replace(/^@/, '');

  const handleClick = (e: React.MouseEvent) => {
    if (selectionMode || e.shiftKey) {
      e.preventDefault();
      onToggleSelect?.(post.id);
      return;
    }
    onSelect(post);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      onDragStart={e => {
        const ids =
          selected && dragSelectedIds && dragSelectedIds.length > 0
            ? dragSelectedIds
            : [post.id];
        writeDraggedPostIds(e.dataTransfer, ids);
      }}
      onClick={handleClick}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (selectionMode) onToggleSelect?.(post.id);
          else onSelect(post);
        }
      }}
      aria-label={`Open post by @${handle}`}
      className={`group relative aspect-[4/5] w-full rounded-[12px] overflow-hidden cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ios-blue)] transition-transform duration-200 ${
        selected
          ? 'ring-2 ring-[var(--ios-blue)] scale-[0.97]'
          : isInspected
          ? 'ring-2 ring-[var(--ios-blue)]'
          : ''
      }`}
      style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
    >
      <InstagramImage
        src={displayUrl}
        alt={post.caption || `Saved post by @${handle}`}
        postId={post.id}
        shortcode={post.shortcode}
        mediaStatus={post.mediaStatus}
        preferThumb
        className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
      />

      {/* Minimal monochrome top-right media type indicator */}
      {(isCarousel || isVideo) && !selectionMode && (
        <div
          aria-hidden="true"
          className="absolute top-2 right-2 w-6 h-6 rounded-full bg-black/45 backdrop-blur-sm text-white flex items-center justify-center pointer-events-none"
        >
          {isCarousel ? (
            <Layers className="w-3.5 h-3.5" />
          ) : (
            <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
          )}
        </div>
      )}

      {/* Selection checkbox */}
      {(selectionMode || selected) && (
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            onToggleSelect?.(post.id);
          }}
          aria-label={selected ? 'Deselect post' : 'Select post'}
          className={`absolute top-2 left-2 w-6 h-6 rounded-full flex items-center justify-center border transition-colors ${
            selected
              ? 'bg-[var(--ios-blue)] border-[var(--ios-blue)] text-white'
              : 'bg-black/40 border-white/80 text-transparent backdrop-blur-sm'
          }`}
        >
          <Check className="w-3.5 h-3.5" strokeWidth={2.8} />
        </button>
      )}

      {/* Persistent favorite indicator only when favorited */}
      {post.isFavorite && !selectionMode && (
        <span
          aria-hidden="true"
          className="absolute top-2 left-2 w-6 h-6 rounded-full bg-black/45 backdrop-blur-sm text-[#ff6b78] flex items-center justify-center pointer-events-none group-hover:opacity-0 transition-opacity"
        >
          <Heart className="w-3.5 h-3.5 fill-current" />
        </span>
      )}

      {/* Subtle hover frosted scrim (desktop hover/focus only) */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 p-2.5 pt-8 bg-gradient-to-t from-black/72 via-black/28 to-transparent opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-200 flex items-end justify-between gap-2">
        <span className="text-[12px] font-medium text-white truncate drop-shadow-sm">
          @{handle}
        </span>
        {!selectionMode && (
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              onToggleFavorite(post.id);
            }}
            aria-label={post.isFavorite ? 'Remove favorite' : 'Favorite post'}
            className="pointer-events-auto w-7 h-7 rounded-full bg-black/45 backdrop-blur-sm flex items-center justify-center text-white hover:bg-black/65 transition-colors shrink-0"
          >
            <Heart
              className={`w-3.5 h-3.5 ${
                post.isFavorite ? 'fill-[#ff6b78] text-[#ff6b78]' : ''
              }`}
            />
          </button>
        )}
      </div>
    </div>
  );
});
