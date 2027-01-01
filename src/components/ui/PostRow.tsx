import React, { useState, useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Post, Collection } from '../../types';
import { popoverUpVariants, popoverVariants } from '../../utils/motion';
import { InstagramImage } from './InstagramImage';
import { CreatorAvatar } from './CreatorAvatar';
import { HighlightedText } from './HighlightedText';
import { hasHiddenCaptionMatch } from '../../utils/highlightText';
import { writeDraggedPostIds } from '../../utils/dragDrop';
import { localDb } from '../../storage/indexedDbStore';
import { getPostDisplayUrl, isPostCarousel, isPostVideo, isSafeHttpUrl } from '../../utils/instagram';
import {
  claimActiveFeedVideo,
  playVideoWithSessionAudio,
  releaseActiveFeedVideo,
  useSessionVideoAudio,
} from '../../hooks/useSessionVideoAudio';
import {
  Heart,
  Play,
  Bookmark,
  ExternalLink,
  Trash2,
  Pin,
  Check,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  Maximize2,
  MessageCircle,
  Send,
} from 'lucide-react';

interface PostRowProps {
  post: Post;
  collections: Collection[];
  onToggleFavorite: (id: string) => void;
  onDelete: (id: string) => void;
  onUpdateCollections: (postId: string, collectionIds: string[]) => void;
  onSelect?: (post: Post) => void;
  onSelectCreator?: (creatorUsername: string) => void;
  onRefreshPost?: (post: Post) => void;
  highlightQuery?: string;
  onTagClick?: (tag: string) => void;
  selectionMode?: boolean;
  selected?: boolean;
  dragSelectedIds?: string[];
  onToggleSelect?: (id: string, shiftKey?: boolean) => void;
}

interface SlideItem {
  url: string;
  type: 'image' | 'video' | 'carousel';
  width?: number;
  height?: number;
  cacheKey: string;
}

export const PostRow: React.FC<PostRowProps> = React.memo(({
  post,
  collections,
  onToggleFavorite,
  onDelete,
  onUpdateCollections,
  onSelect,
  onSelectCreator,
  onRefreshPost,
  highlightQuery,
  onTagClick,
  selectionMode = false,
  selected = false,
  dragSelectedIds,
  onToggleSelect,
}) => {
  const isCarousel = isPostCarousel(post);
  const isVideo = isPostVideo(post);

  const [showCollectionMenu, setShowCollectionMenu] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const confirmDeleteTimerRef = useRef<number | null>(null);
  const [activeSlide, setActiveSlide] = useState(0);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [playingInline, setPlayingInline] = useState(false);
  const {
    isMuted: sessionMuted,
    volume: sessionVolume,
    activeFeedVideoId,
    setMuted: setSessionMuted,
  } = useSessionVideoAudio();
  const inlineVideoRef = useRef<HTMLVideoElement>(null);
  const mutedFallbackRef = useRef(false);
  const [cachedVideoUrl, setCachedVideoUrl] = useState<string | null>(null);
  const [heartPopKey, setHeartPopKey] = useState(0);
  const [heartBounceKey, setHeartBounceKey] = useState(0);
  const touchStartXRef = useRef<number | null>(null);
  const swipedRef = useRef(false);
  const lastTapRef = useRef<number>(0);
  const singleTapTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (playingInline && activeFeedVideoId && activeFeedVideoId !== post.id) {
      setPlayingInline(false);
    }
  }, [playingInline, activeFeedVideoId, post.id]);

  useEffect(() => {
    const vid = inlineVideoRef.current;
    if (!vid || !playingInline) return;
    vid.volume = Math.max(0, Math.min(1, sessionVolume));
    vid.muted = sessionMuted;
  }, [playingInline, sessionMuted, sessionVolume]);

  useEffect(() => {
    const vid = inlineVideoRef.current;
    if (!playingInline || !vid || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      entries => {
        const entry = entries[0];
        if (entry && entry.intersectionRatio < 0.25) {
          setPlayingInline(false);
          releaseActiveFeedVideo(post.id);
        }
      },
      { threshold: [0.1, 0.25, 0.5] }
    );
    obs.observe(vid);
    return () => obs.disconnect();
  }, [playingInline, post.id]);

  const primaryUrl = getPostDisplayUrl(post);
  const primaryRef = post.mediaRefs?.[0];
  const slides: SlideItem[] = React.useMemo(() => {
    const rawAdditional = (post.additionalSlides || []).filter(s => Boolean(s?.url));
    if (rawAdditional.length > 1) {
      return rawAdditional.map((s, idx) => ({
        url: s.url,
        type: s.type,
        width: s.width ?? (idx === 0 ? primaryRef?.width : undefined),
        height: s.height ?? (idx === 0 ? primaryRef?.height : undefined),
        cacheKey: idx === 0 ? post.id : `${post.id}__slide_${idx}`,
      }));
    }
    const extraSlides = rawAdditional.filter(s => s.url !== primaryUrl);
    if (primaryUrl) {
      return [
        {
          url: primaryUrl,
          type: post.mediaType,
          width: primaryRef?.width,
          height: primaryRef?.height,
          cacheKey: post.id,
        },
        ...extraSlides.map((s, idx) => ({
          url: s.url,
          type: s.type,
          width: s.width,
          height: s.height,
          cacheKey: `${post.id}__slide_${idx + 1}`,
        })),
      ];
    }
    return [{ url: '', type: post.mediaType, width: primaryRef?.width, height: primaryRef?.height, cacheKey: post.id }];
  }, [post.id, post.additionalSlides, post.mediaType, primaryUrl, primaryRef?.width, primaryRef?.height]);

  const currentSlide = slides[activeSlide] || slides[0];
  const currentMediaUrl = currentSlide?.url || primaryUrl;

  useEffect(() => {
    setActiveSlide(0);
    setPlayingInline(false);
  }, [post.id, isVideo]);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    if (playingInline && (isVideo || currentSlide?.type === 'video')) {
      localDb.getMediaBlob(currentSlide.cacheKey).then(entry => {
        if (!active) return;
        if (entry && entry.mediaKind === 'video') {
          createdUrl = URL.createObjectURL(entry.blob);
          setCachedVideoUrl(createdUrl);
        } else {
          setCachedVideoUrl(null);
        }
      });
    } else {
      setCachedVideoUrl(null);
    }
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [playingInline, currentSlide?.cacheKey, currentSlide?.type, isVideo]);

  const safeExternalUrl = isSafeHttpUrl(post.postUrl) ? post.postUrl : undefined;
  const creatorHandle = post.creatorUsername || 'instagram_user';
  const hasLongCaption = (post.caption?.length || 0) > 130;

  const remoteVideoSrc =
    currentSlide?.type === 'video' && isSafeHttpUrl(currentSlide.url)
      ? `/api/proxy-image?url=${encodeURIComponent(currentSlide.url)}`
      : isVideo && isSafeHttpUrl(post.mediaUrl) && /\.mp4/i.test(post.mediaUrl!)
      ? `/api/proxy-image?url=${encodeURIComponent(post.mediaUrl!)}`
      : null;

  const playableVideoSrc = cachedVideoUrl || remoteVideoSrc;

  const toggleCollection = (collectionId: string) => {
    const current = post.collectionIds || [];
    const updated = current.includes(collectionId)
      ? current.filter(id => id !== collectionId)
      : [...current, collectionId];
    onUpdateCollections(post.id, updated);
  };

  const assignedCollections = collections.filter(c => post.collectionIds?.includes(c.id));

  const handleTouchStart = (e: React.TouchEvent) => {
    if (slides.length <= 1) return;
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
    swipedRef.current = false;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null || slides.length <= 1) return;
    const endX = e.changedTouches[0]?.clientX;
    if (typeof endX !== 'number') return;
    const dx = endX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(dx) > 36) {
      swipedRef.current = true;
      if (dx < 0) {
        setActiveSlide(prev => (prev < slides.length - 1 ? prev + 1 : 0));
      } else {
        setActiveSlide(prev => (prev > 0 ? prev - 1 : slides.length - 1));
      }
    }
  };

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      if (confirmDeleteTimerRef.current !== null) {
        window.clearTimeout(confirmDeleteTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!showMoreMenu) {
      setConfirmDelete(false);
      if (confirmDeleteTimerRef.current !== null) {
        window.clearTimeout(confirmDeleteTimerRef.current);
        confirmDeleteTimerRef.current = null;
      }
    }
  }, [showMoreMenu]);

  const handleMediaClick = () => {
    if (swipedRef.current) {
      swipedRef.current = false;
      return;
    }
    if (selectionMode && onToggleSelect) {
      onToggleSelect(post.id);
      return;
    }
    const now = Date.now();
    if (now - lastTapRef.current < 260) {
      lastTapRef.current = 0;
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      if (!post.isFavorite) {
        onToggleFavorite(post.id);
      }
      setHeartPopKey(k => k + 1);
      return;
    }
    lastTapRef.current = now;
    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
    }
    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      onSelect?.(post);
    }, 240);
  };

  const captionText = post.caption || 'Saved Instagram post';
  const autoExpandedForMatch = hasHiddenCaptionMatch(captionText, highlightQuery, 150, 3);
  const effectiveExpanded = captionExpanded || autoExpandedForMatch;

  const handleDragStart = (e: React.DragEvent<HTMLElement>) => {
    const ids =
      selected && dragSelectedIds && dragSelectedIds.length > 0
        ? dragSelectedIds
        : [post.id];
    writeDraggedPostIds(e.dataTransfer, ids);
  };

  return (
    <article
      draggable
      onDragStart={handleDragStart}
      onClick={selectionMode && onToggleSelect ? () => onToggleSelect(post.id) : undefined}
      className={`ios-card ios-card-spring card-hover-lift rounded-[16px] overflow-hidden relative ${
        selectionMode ? 'cursor-pointer select-none' : ''
      } ${showCollectionMenu || showMoreMenu ? 'z-20' : ''}`}
      style={
        selected
          ? {
              boxShadow: '0 0 0 2px var(--ios-blue), var(--ios-shadow-sm)',
            }
          : undefined
      }
    >
      {/* Instagram Feed Post Header */}
      <div className="px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {selectionMode && onToggleSelect && (
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                onToggleSelect(post.id, e.shiftKey);
              }}
              aria-label={selected ? 'Deselect post' : 'Select post'}
              className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 border transition-colors"
              style={{
                backgroundColor: selected ? 'var(--ios-blue)' : 'var(--ios-surface)',
                borderColor: selected ? 'var(--ios-blue)' : 'var(--ios-separator-strong)',
                color: '#ffffff',
              }}
            >
              {selected && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
            </button>
          )}
          <button
            type="button"
            onClick={e => {
              if (selectionMode && onToggleSelect) {
                e.stopPropagation();
                onToggleSelect(post.id);
                return;
              }
              if (onSelectCreator) onSelectCreator(creatorHandle);
              else onSelect?.(post);
            }}
            className="flex items-center gap-2.5 min-w-0 text-left group/creator"
          >
          <CreatorAvatar
            username={post.creatorUsername || creatorHandle}
            avatarUrl={post.creatorAvatarUrl}
            sizeClass="w-9 h-9"
            textClass="text-xs"
          />
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold truncate leading-tight group-hover/creator:underline" style={{ color: 'var(--ios-label)' }}>
              {creatorHandle}
            </div>
            {(post.creatorFullName || post.pinnedMedia) && (
              <div className="text-[11px] truncate leading-tight flex items-center gap-1" style={{ color: 'var(--ios-tertiary-label)' }}>
                {post.creatorFullName && <span>{post.creatorFullName}</span>}
                {post.pinnedMedia && (
                  <span className="inline-flex items-center gap-0.5" style={{ color: 'var(--ios-blue)' }}>
                    {post.creatorFullName ? '· ' : ''}<Pin className="w-2.5 h-2.5" /> Pinned
                  </span>
                )}
              </div>
            )}
          </div>
        </button>
        </div>

        <div className="relative shrink-0" onClick={e => selectionMode && e.stopPropagation()}>
          <button
            type="button"
            onClick={() => setShowMoreMenu(prev => !prev)}
            className="w-10 h-10 sm:w-8 sm:h-8 -mr-1.5 rounded-full flex items-center justify-center transition-colors hover:bg-[var(--ios-fill)]"
            style={{ color: 'var(--ios-secondary-label)' }}
            aria-label="Post options"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          <AnimatePresence>
            {showMoreMenu && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setShowMoreMenu(false)}
                />
                <motion.div
                  variants={popoverVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="ios-glass origin-top-right absolute right-0 top-full mt-1 w-48 rounded-[14px] py-1 z-30 will-change-transform"
                  style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
                >
                  {onSelect && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        onSelect(post);
                      }}
                      className="w-full px-3.5 min-h-[42px] sm:min-h-[36px] text-left text-xs font-medium hover:bg-[var(--ios-fill)] flex items-center gap-2.5"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <Maximize2 className="w-3.5 h-3.5" style={{ color: 'var(--ios-secondary-label)' }} />
                      <span>Open details</span>
                    </button>
                  )}
                  {onRefreshPost && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        onRefreshPost(post);
                      }}
                      className="w-full px-3.5 min-h-[42px] sm:min-h-[36px] text-left text-xs font-medium hover:bg-[var(--ios-fill)] flex items-center gap-2.5"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${post.mediaStatus === 'downloading' ? 'animate-spin' : ''}`} style={{ color: 'var(--ios-secondary-label)' }} />
                      <span>Refresh preview</span>
                    </button>
                  )}
                  {safeExternalUrl && (
                    <a
                      href={safeExternalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setShowMoreMenu(false)}
                      className="w-full px-3.5 min-h-[42px] sm:min-h-[36px] text-left text-xs font-medium hover:bg-[var(--ios-fill)] flex items-center gap-2.5"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <ExternalLink className="w-3.5 h-3.5" style={{ color: 'var(--ios-secondary-label)' }} />
                      <span>View on Instagram</span>
                    </a>
                  )}
                  <div className="my-1 border-t" style={{ borderColor: 'var(--ios-separator)' }} />
                  <button
                    type="button"
                    onClick={() => {
                      if (!confirmDelete) {
                        setConfirmDelete(true);
                        if (confirmDeleteTimerRef.current !== null) {
                          window.clearTimeout(confirmDeleteTimerRef.current);
                        }
                        confirmDeleteTimerRef.current = window.setTimeout(() => {
                          setConfirmDelete(false);
                        }, 3000);
                        return;
                      }
                      setShowMoreMenu(false);
                      onDelete(post.id);
                    }}
                    className="w-full px-3.5 min-h-[42px] sm:min-h-[36px] text-left text-xs font-medium flex items-center gap-2.5 transition-colors"
                    style={{
                      color: confirmDelete ? '#ffffff' : 'var(--ios-red)',
                      backgroundColor: confirmDelete ? 'var(--ios-red)' : 'transparent',
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{confirmDelete ? 'Confirm delete?' : 'Delete post'}</span>
                  </button>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Instagram Feed Original Resolution Media Viewport */}
      <div
        className="relative w-full cursor-pointer overflow-hidden select-none touch-pan-y"
        style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
        onClick={handleMediaClick}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {playingInline && playableVideoSrc ? (
          <video
            ref={inlineVideoRef}
            key={playableVideoSrc}
            src={playableVideoSrc}
            controls
            autoPlay
            muted={sessionMuted}
            loop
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
            onPlay={() => claimActiveFeedVideo(post.id)}
            onVolumeChange={e => {
              const v = e.currentTarget;
              if (mutedFallbackRef.current && v.muted) return;
              mutedFallbackRef.current = false;
              if (v.muted !== sessionMuted) {
                setSessionMuted(v.muted);
              }
            }}
            onClick={e => e.stopPropagation()}
            className="w-full h-auto max-h-[85vh] block object-contain bg-black"
          />
        ) : (
          <div
            key={slides.length > 1 ? currentSlide.cacheKey : undefined}
            className={slides.length > 1 ? 'animate-slide-fade' : undefined}
          >
            <InstagramImage
              postId={currentSlide.cacheKey}
              src={currentMediaUrl}
              alt={post.caption || `Instagram post by @${creatorHandle}`}
              className="w-full"
              shortcode={activeSlide === 0 ? post.shortcode : undefined}
              mediaStatus={post.mediaStatus}
              naturalAspect
              initialWidth={currentSlide.width}
              initialHeight={currentSlide.height}
            />
          </div>
        )}

        {heartPopKey > 0 && (
          <div
            key={heartPopKey}
            className="pointer-events-none absolute inset-0 flex items-center justify-center z-10"
          >
            <Heart className="w-20 h-20 text-white fill-white drop-shadow-[0_6px_18px_rgba(0,0,0,0.45)] animate-ig-heart-pop" />
          </div>
        )}

        {(isVideo || currentSlide?.type === 'video') && !playingInline && (
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              if (playableVideoSrc) {
                setPlayingInline(true);
              } else {
                onSelect?.(post);
              }
            }}
            aria-label="Play reel"
            className="absolute inset-0 flex items-center justify-center bg-black/15 transition-colors hover:bg-black/25"
          >
            <div className="w-12 h-12 rounded-full bg-black/60 border border-white/25 flex items-center justify-center text-white">
              <Play className="w-5 h-5 fill-current ml-0.5" />
            </div>
          </button>
        )}

        {isCarousel && slides.length > 1 && (
          <>
            <div className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/60 text-white text-[11px] font-mono tabular-nums pointer-events-none">
              {activeSlide + 1}/{slides.length}
            </div>
            <div className="absolute inset-x-2.5 top-1/2 -translate-y-1/2 flex justify-between pointer-events-none">
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  setActiveSlide(prev => (prev > 0 ? prev - 1 : slides.length - 1));
                }}
                className="w-10 h-10 sm:w-8 sm:h-8 rounded-full bg-black/60 text-white flex items-center justify-center pointer-events-auto active:scale-95 transition-transform"
                aria-label="Previous slide"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  setActiveSlide(prev => (prev < slides.length - 1 ? prev + 1 : 0));
                }}
                className="w-10 h-10 sm:w-8 sm:h-8 rounded-full bg-black/60 text-white flex items-center justify-center pointer-events-auto active:scale-95 transition-transform"
                aria-label="Next slide"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Instagram Feed Action Row */}
      <div className="px-3.5 pt-2 pb-1 flex items-center justify-between">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              if (!post.isFavorite) setHeartBounceKey(k => k + 1);
              onToggleFavorite(post.id);
            }}
            className="w-11 h-11 sm:w-9 sm:h-9 -ml-2 sm:-ml-1.5 rounded-full flex items-center justify-center transition-transform active:scale-90 hover:bg-[var(--ios-fill)]"
            style={{ color: post.isFavorite ? '#ff3040' : 'var(--ios-label)' }}
            title="Favorite"
          >
            <Heart
              key={heartBounceKey}
              className={`w-5 h-5 ${post.isFavorite ? 'fill-current' : ''} ${
                heartBounceKey > 0 ? 'animate-heart-bounce' : ''
              }`}
            />
          </button>

          {onSelect && (
            <button
              type="button"
              onClick={() => onSelect(post)}
              className="w-11 h-11 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-colors hover:bg-[var(--ios-fill)]"
              style={{ color: 'var(--ios-label)' }}
              title="Open details & notes"
              aria-label="Open details and notes"
            >
              <MessageCircle className="w-[19px] h-[19px]" />
            </button>
          )}

          {safeExternalUrl && (
            <a
              href={safeExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-11 h-11 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-colors hover:bg-[var(--ios-fill)]"
              style={{ color: 'var(--ios-label)' }}
              title="Open on Instagram"
              aria-label="Open on Instagram"
            >
              <Send className="w-[18px] h-[18px]" />
            </a>
          )}
        </div>

        {/* Carousel dot indicators centered like Instagram */}
        {isCarousel && slides.length > 1 && (
          <div className="flex items-center gap-1">
            {slides.slice(0, 7).map((_, idx) => (
              <span
                key={idx}
                className="w-1.5 h-1.5 rounded-full transition-colors"
                style={{
                  backgroundColor:
                    idx === activeSlide ? 'var(--ios-blue)' : 'var(--ios-separator-strong)',
                }}
              />
            ))}
          </div>
        )}

        <div className="relative">
          <button
            type="button"
            onClick={() => setShowCollectionMenu(prev => !prev)}
            className="w-11 h-11 sm:w-9 sm:h-9 -mr-2 sm:-mr-1.5 rounded-full flex items-center justify-center transition-colors hover:bg-[var(--ios-fill)]"
            style={{
              color: (post.collectionIds?.length || 0) > 0 ? 'var(--ios-blue)' : 'var(--ios-label)',
            }}
            title="Save to collection"
          >
            <Bookmark
              className={`w-5 h-5 ${(post.collectionIds?.length || 0) > 0 ? 'fill-current' : ''}`}
            />
          </button>

          <AnimatePresence>
            {showCollectionMenu && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setShowCollectionMenu(false)}
                />
                <motion.div
                  variants={popoverUpVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="ios-glass origin-bottom-right absolute right-0 bottom-full mb-2 w-56 max-w-[calc(100vw-24px)] rounded-2xl py-1.5 z-30 will-change-transform"
                  style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
                >
                  <div
                    className="px-3.5 py-1.5 text-[11px] font-semibold border-b"
                    style={{ color: 'var(--ios-tertiary-label)', borderColor: 'var(--ios-separator)' }}
                  >
                    Collections
                  </div>
                  <div className="max-h-48 overflow-y-auto divide-y" style={{ borderColor: 'var(--ios-separator)' }}>
                    {collections.map(col => {
                      const inCol = post.collectionIds?.includes(col.id);
                      return (
                        <button
                          key={col.id}
                          type="button"
                          onClick={() => toggleCollection(col.id)}
                          className="w-full px-3.5 min-h-[44px] py-2.5 text-left text-xs hover:bg-[var(--ios-fill)] flex items-center justify-between gap-2"
                          style={{ color: 'var(--ios-label)', borderColor: 'var(--ios-separator)' }}
                        >
                          <span className="truncate font-medium">{col.name}</span>
                          {inCol && <Check className="w-4 h-4 shrink-0 animate-check-pop" style={{ color: 'var(--ios-blue)' }} />}
                        </button>
                      );
                    })}
                  </div>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Instagram Feed Caption & Creator Name */}
      <div className="px-3.5 pb-3.5 space-y-1.5">
        <p className="text-[13px] leading-snug" style={{ color: 'var(--ios-label)' }}>
          <button
            type="button"
            onClick={e => {
              if (selectionMode && onToggleSelect) {
                e.stopPropagation();
                onToggleSelect(post.id);
                return;
              }
              if (onSelectCreator) onSelectCreator(creatorHandle);
              else onSelect?.(post);
            }}
            className="font-semibold mr-1.5 hover:underline inline"
          >
            {creatorHandle}
          </button>
          <span
            className={effectiveExpanded ? 'whitespace-pre-wrap' : 'line-clamp-3'}
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            <HighlightedText
              text={captionText}
              query={highlightQuery}
              onTagClick={selectionMode ? undefined : onTagClick}
            />
          </span>
        </p>

        {hasLongCaption && !autoExpandedForMatch && (
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              setCaptionExpanded(prev => !prev);
            }}
            className="text-[11px] font-semibold"
            style={{ color: 'var(--ios-tertiary-label)' }}
          >
            {captionExpanded ? 'less' : 'more'}
          </button>
        )}

        {(assignedCollections.length > 0 || (post.tags && post.tags.length > 0)) && (
          <p className="text-xs truncate flex items-center gap-1.5 flex-wrap" style={{ color: 'var(--ios-blue)' }}>
            {assignedCollections.length > 0 && (
              <span className="font-medium mr-1" style={{ color: 'var(--ios-tertiary-label)' }}>
                Saved in {assignedCollections.map(c => c.name).join(', ')}
              </span>
            )}
            {post.tags?.slice(0, 5).map(t =>
              onTagClick && !selectionMode ? (
                <button
                  key={t}
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    onTagClick(t);
                  }}
                  className="hover:underline font-medium"
                  style={{ color: 'var(--ios-blue)' }}
                  title={`Filter by #${t}`}
                >
                  #{t}
                </button>
              ) : (
                <span key={t}>#{t}</span>
              )
            )}
          </p>
        )}
      </div>
    </article>
  );
});
