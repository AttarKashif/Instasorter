import React, { useEffect, useState, useMemo } from 'react';
import { Collection, Post } from '../../types';
import { InstagramImage } from './InstagramImage';
import { CreatorAvatar } from './CreatorAvatar';
import { localDb } from '../../storage/indexedDbStore';
import {
  playVideoWithSessionAudio,
  useSessionVideoAudio,
} from '../../hooks/useSessionVideoAudio';
import {
  formatBytes,
  getPostDisplayUrl,
  isCdnUrlExpired,
  isPostCarousel,
  isPostVideo,
  isSafeHttpUrl,
} from '../../utils/instagram';
import { getFriendlyMediaStatusLabel } from '../../utils/mediaStatus';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Heart,
  ExternalLink,
  Maximize2,
  RefreshCw,
  Pin,
  Trash2,
  Folder,
  Check,
  Plus,
  Tag,
  Play,
  Layers,
} from 'lucide-react';

const ACTION_OPTIONS: { id: NonNullable<Post['actionStatus']>; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'to_try', label: 'To try' },
  { id: 'tried', label: 'Tried' },
  { id: 'reference', label: 'Reference' },
  { id: 'archived', label: 'Archived' },
];

export interface DockedPostInspectorProps {
  post: Post;
  collections: Collection[];
  positionLabel?: string;
  onPrevPost?: () => void;
  onNextPost?: () => void;
  onClose: () => void;
  onExpandModal: () => void;
  onUpdatePost: (updated: Post) => void;
  onDeletePost?: (id: string) => void;
  onSelectCreator?: (username: string) => void;
  onRetryMedia?: (post: Post) => void;
  onNotify?: (message: string) => void;
}

export const DockedPostInspector: React.FC<DockedPostInspectorProps> = ({
  post,
  collections,
  positionLabel,
  onPrevPost,
  onNextPost,
  onClose,
  onExpandModal,
  onUpdatePost,
  onDeletePost,
  onSelectCreator,
  onRetryMedia,
  onNotify,
}) => {
  const [slideIdx, setSlideIdx] = useState(0);
  const [tagDraft, setTagDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState(post.notes || '');
  const [playingVideo, setPlayingVideo] = useState(false);
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mutedFallbackRef = React.useRef(false);
  const {
    isMuted: sessionMuted,
    volume: sessionVolume,
    setMuted: setSessionMuted,
  } = useSessionVideoAudio();

  const isCarousel = isPostCarousel(post);
  const isVideo = isPostVideo(post);
  const handle = (post.creatorUsername || 'instagram').replace(/^@/, '');
  const displayUrl = getPostDisplayUrl(post);
  const safeExternalUrl = isSafeHttpUrl(post.postUrl) ? post.postUrl : undefined;

  const slides = useMemo(() => {
    const raw = (post.additionalSlides || []).filter(s => Boolean(s?.url));
    if (raw.length > 1) {
      return raw.map((s, idx) => ({
        url: s.url,
        type: s.type,
        cacheKey: idx === 0 ? post.id : `${post.id}__slide_${idx}`,
      }));
    }
    return [{ url: displayUrl || '', type: post.mediaType, cacheKey: post.id }];
  }, [post.id, post.additionalSlides, post.mediaType, displayUrl]);

  const currentSlide = slides[Math.min(slideIdx, slides.length - 1)] || slides[0];

  useEffect(() => {
    setSlideIdx(0);
    setNotesDraft(post.notes || '');
    setTagDraft('');
    setPlayingVideo(false);
    setConfirmDelete(false);
  }, [post.id, post.notes]);

  useEffect(() => {
    if (!playingVideo) {
      setVideoSrc(null);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    void (async () => {
      try {
        const entry = await localDb.getMediaBlob(currentSlide.cacheKey);
        if (active && entry && (entry.mediaKind === 'video' || entry.mimeType?.startsWith('video/'))) {
          objectUrl = URL.createObjectURL(entry.blob);
          setVideoSrc(objectUrl);
          return;
        }
      } catch {
        // fallback below
      }
      if (!active) return;
      const remoteUrl = currentSlide.type === 'video' ? currentSlide.url : post.mediaUrl;
      if (remoteUrl && isSafeHttpUrl(remoteUrl) && !isCdnUrlExpired(remoteUrl)) {
        setVideoSrc(`/api/proxy-video?url=${encodeURIComponent(remoteUrl)}`);
      }
    })();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [playingVideo, currentSlide.cacheKey, currentSlide.type, currentSlide.url, post.mediaUrl]);

  // Keyboard navigation while inspector is docked
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' || e.key === 'j') {
        if (onNextPost) {
          e.preventDefault();
          onNextPost();
        }
      } else if (e.key === 'ArrowLeft' || e.key === 'k') {
        if (onPrevPost) {
          e.preventDefault();
          onPrevPost();
        }
      } else if (e.key === 'f') {
        e.preventDefault();
        onUpdatePost({ ...post, isFavorite: !post.isFavorite });
      } else if (e.key === ' ') {
        e.preventDefault();
        onExpandModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, onNextPost, onPrevPost, onExpandModal, onUpdatePost, post]);

  const toggleCollection = (colId: string) => {
    const current = post.collectionIds || [];
    const next = current.includes(colId)
      ? current.filter(id => id !== colId)
      : [...current, colId];
    onUpdatePost({ ...post, collectionIds: next });
  };

  const addTag = (raw: string) => {
    const clean = raw.trim().replace(/^#+/, '').toLowerCase();
    if (!clean) return;
    if (!(post.tags || []).includes(clean)) {
      onUpdatePost({ ...post, tags: [...(post.tags || []), clean] });
    }
    setTagDraft('');
  };

  const removeTag = (tag: string) => {
    onUpdatePost({ ...post, tags: (post.tags || []).filter(t => t !== tag) });
  };

  const saveNotes = () => {
    if ((post.notes || '') === notesDraft) return;
    onUpdatePost({ ...post, notes: notesDraft.trim() || undefined });
    onNotify?.('Notes saved');
  };

  const rawDate = post.originalTimestamp
    ? post.originalTimestamp < 1e12
      ? post.originalTimestamp * 1000
      : post.originalTimestamp
    : post.importedAt || post.createdAt;
  const savedDate = new Date(rawDate).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const canPlayVideo = isVideo || currentSlide.type === 'video';

  return (
    <aside
      aria-label="Post inspector"
      className="hidden xl:flex xl:flex-col xl:w-[372px] xl:shrink-0 border-l h-screen sticky top-0"
      style={{
        backgroundColor: 'var(--ios-surface)',
        borderColor: 'var(--ios-separator)',
      }}
    >
      {/* Inspector Top Header */}
      <div
        className="h-[54px] px-3.5 border-b flex items-center justify-between gap-2 shrink-0"
        style={{ borderColor: 'var(--ios-separator)' }}
      >
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={onPrevPost}
            disabled={!onPrevPost}
            aria-label="Previous post"
            title="Previous (← or K)"
            className="w-8 h-8 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] disabled:opacity-30 disabled:pointer-events-none transition-colors"
            style={{ color: 'var(--ios-label)' }}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onNextPost}
            disabled={!onNextPost}
            aria-label="Next post"
            title="Next (→ or J)"
            className="w-8 h-8 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] disabled:opacity-30 disabled:pointer-events-none transition-colors"
            style={{ color: 'var(--ios-label)' }}
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          {positionLabel && (
            <span className="text-[11.5px] font-mono tabular-nums ml-1 truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
              {positionLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onExpandModal}
            aria-label="Open fullscreen viewer"
            title="Fullscreen (Space)"
            className="w-8 h-8 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            title="Close (Esc)"
            className="w-8 h-8 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Inspector Content */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {/* Media Preview */}
        <div
          className="relative rounded-[10px] overflow-hidden border"
          style={{
            borderColor: 'var(--ios-separator)',
            backgroundColor: 'var(--ios-fill-secondary)',
          }}
        >
          {playingVideo && videoSrc ? (
            <video
              src={videoSrc}
              controls
              autoPlay
              loop
              muted={sessionMuted}
              playsInline
              onCanPlay={e => {
                const v = e.currentTarget;
                if (v.paused) {
                  void playVideoWithSessionAudio(v, {
                    muted: sessionMuted,
                    volume: sessionVolume,
                  }).then(res => {
                    mutedFallbackRef.current = res.mutedFallback;
                  });
                }
              }}
              onVolumeChange={e => {
                const v = e.currentTarget;
                if (mutedFallbackRef.current && v.muted) return;
                mutedFallbackRef.current = false;
                if (v.muted !== sessionMuted) {
                  setSessionMuted(v.muted);
                }
              }}
              className="w-full max-h-[340px] object-contain bg-black"
            />
          ) : (
            <div className="relative">
              <InstagramImage
                postId={currentSlide.cacheKey}
                src={currentSlide.url || displayUrl}
                alt={post.caption || `Post by @${handle}`}
                shortcode={slideIdx === 0 ? post.shortcode : undefined}
                mediaStatus={post.mediaStatus}
                naturalAspect
                preferThumb={slideIdx === 0}
                thumbWidth={720}
                thumbQuality={78}
                className="w-full max-h-[340px] object-cover"
              />
              {canPlayVideo && (
                <button
                  type="button"
                  onClick={() => setPlayingVideo(true)}
                  aria-label="Play video"
                  className="absolute inset-0 flex items-center justify-center bg-black/20 hover:bg-black/30 transition-colors"
                >
                  <span className="w-12 h-12 rounded-full bg-black/65 backdrop-blur-sm text-white flex items-center justify-center">
                    <Play className="w-5 h-5 fill-current ml-0.5" />
                  </span>
                </button>
              )}
            </div>
          )}

          {slides.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => setSlideIdx(i => Math.max(0, i - 1))}
                disabled={slideIdx === 0}
                aria-label="Previous slide"
                className="absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/55 text-white flex items-center justify-center disabled:opacity-30"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setSlideIdx(i => Math.min(slides.length - 1, i + 1))}
                disabled={slideIdx >= slides.length - 1}
                aria-label="Next slide"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/55 text-white flex items-center justify-center disabled:opacity-30"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/60 text-white text-[10.5px] font-mono tabular-nums inline-flex items-center gap-1">
                <Layers className="w-3 h-3" />
                {slideIdx + 1}/{slides.length}
              </span>
            </>
          )}
        </div>

        {/* Creator + Quick Actions */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSelectCreator?.(handle)}
            className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-80 transition-opacity"
          >
            <CreatorAvatar username={handle} avatarUrl={post.creatorAvatarUrl} sizeClass="w-8 h-8" />
            <div className="min-w-0">
              <div className="text-[13px] font-semibold truncate" style={{ color: 'var(--ios-label)' }}>
                @{handle}
              </div>
              <div className="text-[11px] font-mono tabular-nums truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
                {savedDate}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onUpdatePost({ ...post, isFavorite: !post.isFavorite })}
              aria-label={post.isFavorite ? 'Remove favorite' : 'Favorite'}
              title="Favorite (F)"
              className="w-8 h-8 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
              style={{ color: post.isFavorite ? 'var(--ios-red)' : 'var(--ios-secondary-label)' }}
            >
              <Heart className={`w-4 h-4 ${post.isFavorite ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => onUpdatePost({ ...post, pinnedMedia: !post.pinnedMedia })}
              aria-label={post.pinnedMedia ? 'Unpin media' : 'Pin media'}
              title="Pin offline"
              className="w-8 h-8 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
              style={{ color: post.pinnedMedia ? 'var(--ios-blue)' : 'var(--ios-secondary-label)' }}
            >
              <Pin className={`w-3.5 h-3.5 ${post.pinnedMedia ? 'fill-current' : ''}`} />
            </button>
            {safeExternalUrl && (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open on Instagram"
                title="Open on Instagram"
                className="w-8 h-8 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>

        {/* Caption */}
        {post.caption && (
          <div
            className="text-[12.5px] leading-relaxed whitespace-pre-wrap break-words max-h-[120px] overflow-y-auto pr-1"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            {post.caption}
          </div>
        )}

        {/* Action Status */}
        <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--ios-separator)' }}>
          <div className="text-[11px] font-semibold" style={{ color: 'var(--ios-tertiary-label)' }}>
            Status
          </div>
          <div className="grid grid-cols-3 gap-1">
            {ACTION_OPTIONS.map(opt => {
              const active = (post.actionStatus || 'none') === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdatePost({ ...post, actionStatus: opt.id })}
                  className="px-2 py-1.5 rounded-[7px] text-[11.5px] font-medium border transition-colors truncate"
                  style={{
                    backgroundColor: active ? 'var(--ios-blue-tint)' : 'transparent',
                    borderColor: active ? 'var(--ios-blue)' : 'var(--ios-separator)',
                    color: active ? 'var(--ios-blue)' : 'var(--ios-secondary-label)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Collections */}
        <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--ios-separator)' }}>
          <div className="text-[11px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--ios-tertiary-label)' }}>
            <Folder className="w-3 h-3" />
            <span>Collections</span>
          </div>
          {collections.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
              No collections yet.
            </p>
          ) : (
            <div className="max-h-[148px] overflow-y-auto space-y-0.5 pr-1">
              {collections.map(col => {
                const active = (post.collectionIds || []).includes(col.id);
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => toggleCollection(col.id)}
                    className="w-full px-2.5 py-1.5 rounded-[7px] flex items-center justify-between gap-2 text-xs hover:bg-[var(--ios-fill)] transition-colors text-left"
                    style={{ color: active ? 'var(--ios-label)' : 'var(--ios-secondary-label)' }}
                  >
                    <span className="truncate font-medium">{col.name}</span>
                    {active && <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ios-blue)' }} />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Tags */}
        <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--ios-separator)' }}>
          <div className="text-[11px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--ios-tertiary-label)' }}>
            <Tag className="w-3 h-3" />
            <span>Tags</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {(post.tags || []).map(tag => (
              <button
                key={tag}
                type="button"
                onClick={() => removeTag(tag)}
                title="Remove tag"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] text-[11px] font-medium border hover:opacity-75"
                style={{
                  borderColor: 'var(--ios-separator)',
                  backgroundColor: 'var(--ios-fill)',
                  color: 'var(--ios-label)',
                }}
              >
                <span>#{tag}</span>
                <X className="w-2.5 h-2.5 opacity-60" />
              </button>
            ))}
          </div>
          <form
            onSubmit={e => {
              e.preventDefault();
              addTag(tagDraft);
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              value={tagDraft}
              onChange={e => setTagDraft(e.target.value)}
              placeholder="Add tag…"
              className="ios-input flex-1 min-w-0 px-2.5 py-1.5 rounded-[7px] text-xs"
            />
            <button
              type="submit"
              disabled={!tagDraft.trim()}
              aria-label="Add tag"
              className="ios-btn-secondary w-8 h-8 rounded-[7px] flex items-center justify-center disabled:opacity-35 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>

        {/* Notes */}
        <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--ios-separator)' }}>
          <div className="text-[11px] font-semibold" style={{ color: 'var(--ios-tertiary-label)' }}>
            Notes
          </div>
          <textarea
            value={notesDraft}
            onChange={e => setNotesDraft(e.target.value)}
            onBlur={saveNotes}
            rows={3}
            placeholder="Write a quick note…"
            className="ios-input w-full px-2.5 py-2 rounded-[8px] text-xs resize-none leading-relaxed"
          />
        </div>

        {/* Quiet Metadata Footer */}
        <div
          className="pt-2 border-t space-y-1.5 text-[11.5px] font-mono tabular-nums"
          style={{ borderColor: 'var(--ios-separator)', color: 'var(--ios-tertiary-label)' }}
        >
          <div className="flex items-center justify-between">
            <span>Cache</span>
            <span style={{ color: 'var(--ios-secondary-label)' }}>
              {getFriendlyMediaStatusLabel(post.mediaStatus)}
            </span>
          </div>
          {post.mediaSizeBytes && post.mediaSizeBytes > 0 && (
            <div className="flex items-center justify-between">
              <span>Size</span>
              <span style={{ color: 'var(--ios-secondary-label)' }}>{formatBytes(post.mediaSizeBytes)}</span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span>Type</span>
            <span className="capitalize" style={{ color: 'var(--ios-secondary-label)' }}>
              {isCarousel ? `Carousel (${slides.length})` : isVideo ? (post.isReel ? 'Reel' : 'Video') : 'Photo'}
            </span>
          </div>
        </div>
      </div>

      {/* Inspector Bottom Actions */}
      <div
        className="px-4 py-2.5 border-t flex items-center justify-between gap-2 shrink-0"
        style={{ borderColor: 'var(--ios-separator)' }}
      >
        {onRetryMedia ? (
          <button
            type="button"
            onClick={() => onRetryMedia(post)}
            className="ios-btn-secondary px-3 py-1.5 rounded-[8px] text-xs font-medium inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        ) : (
          <span />
        )}

        {onDeletePost && (
          confirmDelete ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onDeletePost(post.id);
                  setConfirmDelete(false);
                }}
                className="px-2.5 py-1.5 rounded-[8px] text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--ios-red)' }}
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="ios-btn-secondary px-2 py-1.5 rounded-[8px] text-xs"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label="Delete post"
              className="w-8 h-8 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
              style={{ color: 'var(--ios-red)' }}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )
        )}
      </div>
    </aside>
  );
};
