import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Post, Collection } from '../../types';
import { mobileSheetVariants, popoverVariants, popoverUpVariants } from '../../utils/motion';
import { InstagramImage } from './InstagramImage';
import { CreatorAvatar } from './CreatorAvatar';
import { HighlightedText } from './HighlightedText';
import { hasHiddenCaptionMatch } from '../../utils/highlightText';
import { writeDraggedPostIds } from '../../utils/dragDrop';
import { localDb } from '../../storage/indexedDbStore';
import { mediaPipeline } from '../../media/mediaPipeline';
import {
  claimActiveFeedVideo,
  playVideoWithSessionAudio,
  releaseActiveFeedVideo,
  useSessionVideoAudio,
} from '../../hooks/useSessionVideoAudio';
import {
  formatBytes,
  getPostDisplayUrl,
  isCdnUrlExpired,
  isPostCarousel,
  isPostVideo,
  isSafeHttpUrl,
  isVideoMediaUrl,
} from '../../utils/instagram';
import {
  Heart,
  Play,
  Bookmark,
  ExternalLink,
  RefreshCw,
  Check,
  ChevronLeft,
  ChevronRight,
  Trash2,
  MoreHorizontal,
  ImagePlus,
  Share2,
  Volume2,
  VolumeX,
  StickyNote,
  Pin,
  Plus,
  X,
  MapPin,
  Music2,
} from 'lucide-react';

interface PostCardProps {
  post: Post;
  collections: Collection[];
  onToggleFavorite: (id: string) => void;
  onDelete: (id: string) => void;
  onUpdateCollections: (postId: string, collectionIds: string[]) => void;
  onUpdatePost?: (updated: Post) => void;
  onSelect?: (post: Post) => void;
  onSelectCreator?: (creatorUsername: string) => void;
  onRefreshPost?: (post: Post) => void;
  highlightQuery?: string;
  onTagClick?: (tag: string) => void;
  selectionMode?: boolean;
  selected?: boolean;
  dragSelectedIds?: string[];
  onToggleSelect?: (id: string) => void;
  onContextMenu?: (e: React.MouseEvent, post: Post) => void;
}

const ACTION_STATUS_OPTIONS: { id: NonNullable<Post['actionStatus']>; label: string }[] = [
  { id: 'none', label: 'No status' },
  { id: 'to_try', label: 'To try' },
  { id: 'tried', label: 'Tried' },
  { id: 'reference', label: 'Reference' },
  { id: 'archived', label: 'Archived' },
];

interface SlideItem {
  url: string;
  type: 'image' | 'video' | 'carousel';
  width?: number;
  height?: number;
  cacheKey: string;
}

export const PostCard: React.FC<PostCardProps> = React.memo(({
  post,
  collections,
  onToggleFavorite,
  onDelete,
  onUpdateCollections,
  onUpdatePost,
  onSelect,
  onSelectCreator,
  onRefreshPost,
  highlightQuery,
  onTagClick,
  selectionMode = false,
  selected = false,
  dragSelectedIds,
  onToggleSelect,
  onContextMenu,
}) => {
  const isCarousel = isPostCarousel(post);
  const isVideo = isPostVideo(post);

  const [showCollectionMenu, setShowCollectionMenu] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const confirmDeleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeSlide, setActiveSlide] = useState(0);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [playingInline, setPlayingInline] = useState(false);
  const {
    isMuted: sessionMuted,
    volume: sessionVolume,
    activeFeedVideoId,
    toggleMuted: toggleSessionMuted,
  } = useSessionVideoAudio();
  const [linkCopied, setLinkCopied] = useState(false);
  const [cachedVideoUrl, setCachedVideoUrl] = useState<string | null>(null);
  const [showHeartPop, setShowHeartPop] = useState(false);
  const [heartBounceKey, setHeartBounceKey] = useState(0);
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState(post.notes || '');
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');

  useEffect(() => {
    if (!editingNote) {
      setNoteDraft(post.notes || '');
    }
  }, [post.notes, editingNote]);
  const touchStartXRef = useRef<number | null>(null);
  const swipedRef = useRef(false);
  const lastTapRef = useRef<number>(0);
  const singleTapTimerRef = useRef<number | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const inlineVideoRef = useRef<HTMLVideoElement>(null);
  const userPausedInlineRef = useRef(false);
  const canAutoPlayVideo = Boolean(
    isVideo &&
      (post.hasVideoCache ||
        (isSafeHttpUrl(post.mediaUrl) &&
          isVideoMediaUrl(post.mediaUrl) &&
          !isCdnUrlExpired(post.mediaUrl)))
  );

  // Instagram-style feed auto-play when >=60% visible and instant stop when scrolled away
  useEffect(() => {
    if (!canAutoPlayVideo || selectionMode || typeof IntersectionObserver === 'undefined') return;
    const node = articleRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      entries => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.intersectionRatio >= 0.6) {
          if (!userPausedInlineRef.current) {
            claimActiveFeedVideo(post.id);
            setPlayingInline(true);
          }
        } else if (entry.intersectionRatio < 0.3) {
          userPausedInlineRef.current = false;
          setPlayingInline(false);
          releaseActiveFeedVideo(post.id);
        }
      },
      { threshold: [0.15, 0.3, 0.6, 0.85] }
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      releaseActiveFeedVideo(post.id);
    };
  }, [canAutoPlayVideo, selectionMode, post.id]);

  // Pause immediately when another feed card becomes the active playing video
  useEffect(() => {
    if (playingInline && activeFeedVideoId && activeFeedVideoId !== post.id) {
      setPlayingInline(false);
    }
  }, [playingInline, activeFeedVideoId, post.id]);

  // Sync live session mute & volume changes to the playing inline video
  useEffect(() => {
    const vid = inlineVideoRef.current;
    if (!vid || !playingInline) return;
    vid.volume = Math.max(0, Math.min(1, sessionVolume));
    vid.muted = sessionMuted;
    if (!sessionMuted && vid.paused) {
      void playVideoWithSessionAudio(vid, { muted: false, volume: sessionVolume });
    }
  }, [playingInline, sessionMuted, sessionVolume]);

  const handleCoverFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !file.type.startsWith('image/')) return;
    let dims: { width: number; height: number } | undefined;
    try {
      if (typeof createImageBitmap === 'function') {
        const bm = await createImageBitmap(file);
        dims = { width: bm.width, height: bm.height };
        bm.close?.();
      }
    } catch {
      // ignore
    }
    await localDb.setCustomCoverBlob(post.id, file, dims);
    mediaPipeline.notifyCustomCoverSaved(post.id, file.size, file.type || 'image/jpeg', dims);
  };

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!showMoreMenu && !showCollectionMenu) return;
    const prevOverflow =
      typeof window !== 'undefined' && window.innerWidth < 640
        ? document.body.style.overflow
        : null;
    if (prevOverflow !== null) document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShowMoreMenu(false);
        setShowCollectionMenu(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      if (prevOverflow !== null) document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showMoreMenu, showCollectionMenu]);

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
        if (entry && (entry.mediaKind === 'video' || entry.mimeType?.startsWith('video/'))) {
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
  const isFetching = post.mediaStatus === 'downloading';
  const creatorHandle = post.creatorUsername || 'instagram_user';
  const hasLongCaption = (post.caption?.length || 0) > 380;
  const inCollection = (post.collectionIds?.length || 0) > 0;

  const postTimeLabel = (() => {
    const rawTs = post.originalTimestamp || post.importedAt || post.createdAt;
    if (!rawTs) return '';
    const ms = rawTs < 1e12 ? rawTs * 1000 : rawTs;
    const diffSec = Math.floor((Date.now() - ms) / 1000);
    if (diffSec < 60) return 'now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 7) return `${diffDay}d`;
    const diffWk = Math.floor(diffDay / 7);
    if (diffWk < 5) return `${diffWk}w`;
    return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  })();

  const handleCopyLink = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!safeExternalUrl || typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard
      .writeText(safeExternalUrl)
      .then(() => {
        setLinkCopied(true);
        setTimeout(() => setLinkCopied(false), 1600);
      })
      .catch(() => {});
  };

  const remoteVideoSrc =
    currentSlide?.type === 'video' &&
    isSafeHttpUrl(currentSlide.url) &&
    isVideoMediaUrl(currentSlide.url) &&
    !isCdnUrlExpired(currentSlide.url)
      ? `/api/proxy-image?url=${encodeURIComponent(currentSlide.url)}`
      : isVideo &&
        isSafeHttpUrl(post.mediaUrl) &&
        isVideoMediaUrl(post.mediaUrl) &&
        !isCdnUrlExpired(post.mediaUrl)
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

  const triggerHeartPop = () => {
    setShowHeartPop(true);
    setTimeout(() => setShowHeartPop(false), 720);
  };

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
      triggerHeartPop();
      return;
    }
    lastTapRef.current = now;
    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
    }
    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      if ((isVideo || currentSlide?.type === 'video') && playableVideoSrc) {
        setPlayingInline(prev => !prev);
      }
    }, 240);
  };

  const commitInlineNote = () => {
    setEditingNote(false);
    const trimmed = noteDraft.trim();
    if ((post.notes || '').trim() !== trimmed) {
      onUpdatePost?.({ ...post, notes: trimmed || undefined });
    }
  };

  const handleAddInlineTag = (raw: string) => {
    const clean = raw.trim().replace(/^#+/, '').toLowerCase();
    if (!clean || !onUpdatePost) return;
    if (!(post.tags || []).includes(clean)) {
      onUpdatePost({ ...post, tags: [...(post.tags || []), clean] });
    }
    setTagDraft('');
    setAddingTag(false);
  };

  const handleRemoveInlineTag = (tag: string) => {
    if (!onUpdatePost) return;
    onUpdatePost({ ...post, tags: (post.tags || []).filter(t => t !== tag) });
  };

  const captionText = post.caption || 'Saved Instagram post';
  const autoExpandedForMatch = hasHiddenCaptionMatch(captionText, highlightQuery, 320, 6);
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
      ref={articleRef}
      draggable
      data-post-id={post.id}
      onDragStart={handleDragStart}
      onContextMenu={onContextMenu ? e => onContextMenu(e, post) : undefined}
      onClick={selectionMode && onToggleSelect ? () => onToggleSelect(post.id) : undefined}
      className={`flex flex-col relative transition-[border-color,box-shadow] sm:rounded-[18px] sm:border sm:overflow-hidden sm:ios-card ${
        selectionMode ? 'cursor-pointer select-none' : ''
      } ${showCollectionMenu || showMoreMenu ? 'z-20' : ''} border-b sm:border-b`}
      style={
        selected
          ? {
              borderColor: 'var(--ios-blue)',
              boxShadow: '0 0 0 2px var(--ios-blue)',
              backgroundColor: 'var(--ios-surface)',
            }
          : {
              borderColor: 'var(--ios-separator)',
              backgroundColor: 'var(--ios-surface)',
            }
      }
    >
      {/* Authentic Instagram Post Header */}
      <div className="px-3.5 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {selectionMode && onToggleSelect && (
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                onToggleSelect(post.id);
              }}
              aria-label={selected ? 'Deselect post' : 'Select post'}
              className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 border transition-colors"
              style={{
                backgroundColor: selected ? 'var(--ios-blue)' : 'var(--ios-surface-solid)',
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
              sizeClass="w-[34px] h-[34px]"
              textClass="text-[11px]"
            />

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="text-[13.5px] font-semibold truncate leading-tight group-hover/creator:underline"
                  style={{ color: 'var(--ios-label)' }}
                >
                  {creatorHandle}
                </span>
                {postTimeLabel && (
                  <span
                    className="text-[12px] shrink-0 tabular-nums"
                    style={{ color: 'var(--ios-tertiary-label)' }}
                  >
                    · {postTimeLabel}
                  </span>
                )}
              </div>
              {post.isPartialMetadata ? (
                <span className="text-[11px] block leading-tight" style={{ color: 'var(--ios-tertiary-label)' }}>
                  Partial preview
                </span>
              ) : post.creatorFullName && post.creatorFullName.toLowerCase() !== creatorHandle.toLowerCase() ? (
                <span className="text-[11px] truncate block leading-tight" style={{ color: 'var(--ios-tertiary-label)' }}>
                  {post.creatorFullName}
                </span>
              ) : null}
            </div>
          </button>
        </div>

        <div className="relative shrink-0" onClick={e => selectionMode && e.stopPropagation()}>
          <button
            type="button"
            onClick={() => {
              setShowCollectionMenu(false);
              setShowMoreMenu(prev => !prev);
            }}
            className="w-11 h-11 sm:w-8 sm:h-8 -mr-1.5 sm:-mr-1 rounded-full flex items-center justify-center transition-colors hover:bg-[var(--ios-fill)]"
            style={{ color: 'var(--ios-secondary-label)' }}
            aria-label="Post options"
            aria-haspopup="menu"
            aria-expanded={showMoreMenu}
          >
            <MoreHorizontal className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
          </button>

          {(() => {
            const isMobileSheet = typeof window !== 'undefined' && window.innerWidth < 640;
            const node = (
              <AnimatePresence>
                {showMoreMenu && (
                  <React.Fragment key="more-menu-wrap">
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.16 }}
                      className="fixed inset-0 z-[60] bg-black/45 backdrop-blur-[2px] sm:bg-transparent sm:backdrop-blur-none sm:z-20"
                      onClick={e => {
                        e.stopPropagation();
                        setShowMoreMenu(false);
                        setConfirmDelete(false);
                      }}
                    />
                    <motion.div
                      role="menu"
                      aria-label="Post actions"
                      variants={isMobileSheet ? mobileSheetVariants : popoverVariants}
                      initial="hidden"
                      animate="visible"
                      exit="exit"
                      className="ios-glass fixed inset-x-0 bottom-0 z-[65] rounded-t-[20px] px-2 pt-2 pb-[calc(18px+env(safe-area-inset-bottom,0px))] sm:inset-auto sm:absolute sm:right-0 sm:top-full sm:mt-1 sm:w-48 sm:rounded-[12px] sm:p-0 sm:py-1 sm:z-30 origin-top-right"
                      style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
                      onClick={e => e.stopPropagation()}
                    >
                      <div className="sm:hidden flex justify-center pt-1 pb-2">
                        <div className="w-9 h-1 rounded-full" style={{ backgroundColor: 'var(--ios-separator-strong)' }} />
                      </div>
                      {onUpdatePost && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowMoreMenu(false);
                            setConfirmDelete(false);
                            onUpdatePost({ ...post, pinnedMedia: !post.pinnedMedia });
                          }}
                          className="w-full px-3.5 min-h-[48px] sm:min-h-[38px] text-left text-[14px] sm:text-xs font-medium rounded-[10px] sm:rounded-none hover:bg-[var(--ios-fill)] flex items-center gap-3 sm:gap-2.5 transition-colors"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <Pin className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${post.pinnedMedia ? 'fill-current' : ''}`} style={{ color: post.pinnedMedia ? 'var(--ios-blue)' : 'var(--ios-secondary-label)' }} />
                          <span>{post.pinnedMedia ? 'Unpin offline media' : 'Pin offline media'}</span>
                        </button>
                      )}
                      {onRefreshPost && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowMoreMenu(false);
                            setConfirmDelete(false);
                            onRefreshPost(post);
                          }}
                          className="w-full px-3.5 min-h-[48px] sm:min-h-[38px] text-left text-[14px] sm:text-xs font-medium rounded-[10px] sm:rounded-none hover:bg-[var(--ios-fill)] flex items-center gap-3 sm:gap-2.5 transition-colors"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <RefreshCw
                            className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${isFetching ? 'animate-spin' : ''}`}
                            style={{ color: 'var(--ios-secondary-label)' }}
                          />
                          <span>Refresh preview</span>
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowMoreMenu(false);
                          setConfirmDelete(false);
                          coverInputRef.current?.click();
                        }}
                        className="w-full px-3.5 min-h-[48px] sm:min-h-[38px] text-left text-[14px] sm:text-xs font-medium rounded-[10px] sm:rounded-none hover:bg-[var(--ios-fill)] flex items-center gap-3 sm:gap-2.5 transition-colors"
                        style={{ color: 'var(--ios-label)' }}
                      >
                        <ImagePlus className="w-4 h-4 sm:w-3.5 sm:h-3.5" style={{ color: 'var(--ios-secondary-label)' }} />
                        <span>Upload custom cover</span>
                      </button>
                      {safeExternalUrl && (
                        <a
                          href={safeExternalUrl}
                          role="menuitem"
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            setShowMoreMenu(false);
                            setConfirmDelete(false);
                          }}
                          className="w-full px-3.5 min-h-[48px] sm:min-h-[38px] text-left text-[14px] sm:text-xs font-medium rounded-[10px] sm:rounded-none hover:bg-[var(--ios-fill)] flex items-center gap-3 sm:gap-2.5 transition-colors"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <ExternalLink className="w-4 h-4 sm:w-3.5 sm:h-3.5" style={{ color: 'var(--ios-secondary-label)' }} />
                          <span>View on Instagram</span>
                        </a>
                      )}
                      <div role="separator" className="my-1 border-t" style={{ borderColor: 'var(--ios-separator)' }} />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          if (!confirmDelete) {
                            setConfirmDelete(true);
                            if (confirmDeleteTimerRef.current) clearTimeout(confirmDeleteTimerRef.current);
                            confirmDeleteTimerRef.current = setTimeout(() => setConfirmDelete(false), 3000);
                            return;
                          }
                          setShowMoreMenu(false);
                          setConfirmDelete(false);
                          onDelete(post.id);
                        }}
                        className="w-full px-3.5 min-h-[48px] sm:min-h-[38px] text-left text-[14px] sm:text-xs font-medium rounded-[10px] sm:rounded-none hover:bg-[var(--ios-red-tint)] flex items-center gap-3 sm:gap-2.5 transition-colors"
                        style={{
                          color: confirmDelete ? '#ffffff' : 'var(--ios-red)',
                          backgroundColor: confirmDelete ? 'var(--ios-red)' : undefined,
                        }}
                      >
                        <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        <span>{confirmDelete ? 'Confirm delete?' : 'Delete post'}</span>
                      </button>
                    </motion.div>
                  </React.Fragment>
                )}
              </AnimatePresence>
            );
            return isMobileSheet && typeof document !== 'undefined'
              ? createPortal(node, document.body)
              : node;
          })()}
        </div>
      </div>

      {/* Edge-to-Edge Original Resolution Media Frame */}
      <div
        role="button"
        tabIndex={0}
        aria-label={
          selectionMode
            ? selected
              ? `Deselect post by @${creatorHandle}`
              : `Select post by @${creatorHandle}`
            : isVideo || currentSlide?.type === 'video'
            ? `Play video by @${creatorHandle}`
            : `Double-tap to favorite post by @${creatorHandle}`
        }
        className={`relative w-full overflow-hidden group select-none touch-pan-y ${
          selectionMode || isVideo || currentSlide?.type === 'video' ? 'cursor-pointer' : 'cursor-default'
        }`}
        style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
        onClick={handleMediaClick}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (selectionMode && onToggleSelect) onToggleSelect(post.id);
            else if ((isVideo || currentSlide?.type === 'video') && playableVideoSrc) setPlayingInline(prev => !prev);
          }
        }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {playingInline && playableVideoSrc ? (
          <div className="relative bg-black" onClick={e => e.stopPropagation()}>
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
                if (v.paused && !userPausedInlineRef.current) {
                  void playVideoWithSessionAudio(v, {
                    muted: sessionMuted,
                    volume: sessionVolume,
                  });
                }
              }}
              onPause={() => {
                const v = inlineVideoRef.current;
                if (v && v.paused && activeFeedVideoId === post.id) {
                  userPausedInlineRef.current = true;
                }
              }}
              onPlay={() => {
                userPausedInlineRef.current = false;
                claimActiveFeedVideo(post.id);
              }}
              className="w-full h-auto max-h-[85vh] block object-contain bg-black"
            />
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                const nextMuted = toggleSessionMuted();
                const v = inlineVideoRef.current;
                if (v) {
                  v.muted = nextMuted;
                  if (!nextMuted) {
                    v.volume = Math.max(0.05, sessionVolume);
                    if (v.paused) v.play().catch(() => {});
                  }
                }
              }}
              aria-label={sessionMuted ? 'Unmute all Reels' : 'Mute all Reels'}
              title={sessionMuted ? 'Unmute for session' : 'Mute for session'}
              className="absolute bottom-3 right-3 w-8 h-8 rounded-full bg-black/65 text-white flex items-center justify-center backdrop-blur-sm transition-transform active:scale-90"
            >
              {sessionMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>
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
              preferThumb={false}
              initialWidth={currentSlide.width}
              initialHeight={currentSlide.height}
              onVisible={() => {
                if (post.mediaStatus === 'pending') {
                  mediaPipeline.prioritizePost(post.id, 1);
                }
              }}
            />
          </div>
        )}

        <input
          ref={coverInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={e => void handleCoverFilePicked(e)}
        />

        {/* Double-tap heart animation */}
        {showHeartPop && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20">
            <Heart className="w-20 h-20 text-white fill-white drop-shadow-2xl animate-ig-heart-pop" />
          </div>
        )}

        {/* Interactive Reel Play Overlay */}
        {(isVideo || currentSlide?.type === 'video') && !playingInline && (
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              if (playableVideoSrc) {
                setPlayingInline(true);
              } else {
                onRefreshPost?.(post);
              }
            }}
            aria-label={playableVideoSrc ? 'Play reel' : 'Refresh reel preview'}
            className="absolute inset-0 flex items-center justify-center bg-black/10 transition-colors hover:bg-black/20"
          >
            <div className="w-12 h-12 rounded-full bg-black/50 backdrop-blur-md border border-white/25 flex items-center justify-center text-white shadow-lg transition-transform duration-150 group-hover:scale-105">
              {playableVideoSrc ? (
                <Play className="w-5 h-5 fill-current ml-0.5" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
            </div>
          </button>
        )}

        {/* Carousel Slide Counter & Arrows */}
        {isCarousel && slides.length > 1 && (
          <>
            <div className="absolute top-3 right-3 px-2.5 py-0.5 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-white text-[11px] font-mono tabular-nums pointer-events-none flex items-center gap-1.5">
              <span>{activeSlide + 1}/{slides.length}</span>
              {isFetching && post.cachedSlideIndices && post.cachedSlideIndices.length < slides.length && (
                <span className="text-white/80 text-[10px]">
                  ({post.cachedSlideIndices.length} saved)
                </span>
              )}
            </div>
            <div className="hidden sm:flex absolute inset-x-2.5 top-1/2 -translate-y-1/2 justify-between pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-200">
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  setActiveSlide(prev => (prev > 0 ? prev - 1 : slides.length - 1));
                }}
                className="w-8 h-8 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-white flex items-center justify-center pointer-events-auto -translate-x-1 group-hover:translate-x-0 active:scale-95 transition-[transform,background-color] duration-200 ease-out hover:bg-black/75"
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
                className="w-8 h-8 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-white flex items-center justify-center pointer-events-auto translate-x-1 group-hover:translate-x-0 active:scale-95 transition-[transform,background-color] duration-200 ease-out hover:bg-black/75"
                aria-label="Next slide"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Classic Instagram Action Bar (Favorite, Expand/Details, Copy Link, External, Bookmark) */}
      <div className="px-2.5 sm:px-3 pt-1.5 pb-0.5 flex items-center justify-between">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              if (!post.isFavorite) setHeartBounceKey(k => k + 1);
              onToggleFavorite(post.id);
            }}
            className="relative w-10 h-10 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-[transform,background-color] active:scale-90 hover:bg-[var(--ios-fill)]"
            style={{ color: post.isFavorite ? '#ff3040' : 'var(--ios-label)' }}
            title="Favorite"
            aria-label={post.isFavorite ? 'Remove favorite' : 'Favorite post'}
            aria-pressed={Boolean(post.isFavorite)}
          >
            {heartBounceKey > 0 && post.isFavorite && (
              <span key={`ring-${heartBounceKey}`} aria-hidden="true" className="heart-burst-ring" />
            )}
            <Heart
              key={heartBounceKey}
              className={`w-[21px] h-[21px] ${post.isFavorite ? 'fill-current' : ''} ${
                heartBounceKey > 0 && post.isFavorite ? 'animate-heart-bounce' : ''
              }`}
              strokeWidth={post.isFavorite ? 2 : 1.85}
            />
          </button>

          {onUpdatePost && (
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                onUpdatePost({ ...post, pinnedMedia: !post.pinnedMedia });
              }}
              className="w-10 h-10 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-[transform,background-color] active:scale-90 hover:bg-[var(--ios-fill)]"
              style={{ color: post.pinnedMedia ? 'var(--ios-blue)' : 'var(--ios-label)' }}
              title={post.pinnedMedia ? 'Unpin offline media' : 'Pin offline media'}
              aria-label={post.pinnedMedia ? 'Unpin offline media' : 'Pin offline media'}
              aria-pressed={Boolean(post.pinnedMedia)}
            >
              <Pin className={`w-[18px] h-[18px] ${post.pinnedMedia ? 'fill-current' : ''}`} strokeWidth={1.85} />
            </button>
          )}

          {safeExternalUrl && (
            <button
              type="button"
              onClick={handleCopyLink}
              className="w-10 h-10 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-[transform,background-color] active:scale-90 hover:bg-[var(--ios-fill)]"
              style={{ color: linkCopied ? 'var(--ios-blue)' : 'var(--ios-label)' }}
              title={linkCopied ? 'Link copied' : 'Copy Instagram link'}
              aria-label={linkCopied ? 'Link copied' : 'Copy Instagram link'}
            >
              {linkCopied ? (
                <Check className="w-[18px] h-[18px]" strokeWidth={2.25} />
              ) : (
                <Share2 className="w-[18px] h-[18px]" strokeWidth={1.85} />
              )}
            </button>
          )}

          {safeExternalUrl && (
            <a
              href={safeExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={e => e.stopPropagation()}
              className="hidden sm:flex w-9 h-9 rounded-full items-center justify-center transition-[transform,background-color] active:scale-90 hover:bg-[var(--ios-fill)]"
              style={{ color: 'var(--ios-secondary-label)' }}
              title="Open on Instagram"
              aria-label="Open on Instagram"
            >
              <ExternalLink className="w-[17px] h-[17px]" strokeWidth={1.85} />
            </a>
          )}
        </div>

        {/* Centered Carousel Pagination Dots */}
        {isCarousel && slides.length > 1 && (
          <div className="flex items-center gap-1">
            {slides.slice(0, 7).map((_, idx) => (
              <span
                key={idx}
                className={`h-1.5 rounded-full transition-all duration-200 ${
                  idx === activeSlide ? 'w-3' : 'w-1.5'
                }`}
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
            onClick={e => {
              e.stopPropagation();
              setShowMoreMenu(false);
              setShowCollectionMenu(prev => !prev);
            }}
            className="w-11 h-11 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-[transform,background-color] active:scale-90 hover:bg-[var(--ios-fill)]"
            style={{ color: 'var(--ios-label)' }}
            title="Save to collection"
            aria-label="Save to collection"
            aria-haspopup="dialog"
            aria-expanded={showCollectionMenu}
          >
            <Bookmark
              key={inCollection ? 'saved' : 'unsaved'}
              className={`w-[22px] h-[22px] sm:w-[20px] sm:h-[20px] ${inCollection ? 'fill-current animate-check-pop' : ''}`}
              strokeWidth={1.85}
            />
          </button>

          {(() => {
            const isMobileSheet = typeof window !== 'undefined' && window.innerWidth < 640;
            const node = (
              <AnimatePresence>
                {showCollectionMenu && (
                  <React.Fragment key="col-menu-wrap">
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.16 }}
                      className="fixed inset-0 z-[60] bg-black/45 backdrop-blur-[2px] sm:bg-transparent sm:backdrop-blur-none sm:z-20"
                      onClick={e => {
                        e.stopPropagation();
                        setShowCollectionMenu(false);
                      }}
                    />
                    <motion.div
                      variants={isMobileSheet ? mobileSheetVariants : popoverUpVariants}
                      initial="hidden"
                      animate="visible"
                      exit="exit"
                      className="ios-glass fixed inset-x-0 bottom-0 z-[65] rounded-t-[20px] px-2 pt-2 pb-[calc(18px+env(safe-area-inset-bottom,0px))] sm:origin-bottom-right sm:inset-auto sm:absolute sm:right-0 sm:bottom-full sm:mb-1.5 sm:w-52 sm:max-w-[calc(100vw-24px)] sm:rounded-[12px] sm:p-0 sm:py-1.5 sm:z-30"
                      style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
                      onClick={e => e.stopPropagation()}
                    >
                      <div className="sm:hidden flex justify-center pt-1 pb-2">
                        <div className="w-9 h-1 rounded-full" style={{ backgroundColor: 'var(--ios-separator-strong)' }} />
                      </div>
                      <div
                        className="px-3.5 py-2 sm:py-1.5 text-xs sm:text-[11px] font-semibold border-b"
                        style={{ color: 'var(--ios-tertiary-label)', borderColor: 'var(--ios-separator)' }}
                      >
                        Save to Collection
                      </div>
                      <div className="max-h-60 sm:max-h-48 overflow-y-auto divide-y" style={{ borderColor: 'var(--ios-separator)' }}>
                        {collections.length === 0 ? (
                          <div className="px-3 py-4 text-xs text-center" style={{ color: 'var(--ios-tertiary-label)' }}>
                            No collections yet
                          </div>
                        ) : (
                          collections.map(col => {
                            const inCol = post.collectionIds?.includes(col.id);
                            return (
                              <button
                                key={col.id}
                                type="button"
                                onClick={() => toggleCollection(col.id)}
                                className="w-full px-3.5 min-h-[48px] sm:min-h-[40px] py-2 text-left text-[14px] sm:text-xs hover:bg-[var(--ios-fill)] flex items-center justify-between gap-2 transition-colors"
                                style={{ color: 'var(--ios-label)', borderColor: 'var(--ios-separator)' }}
                              >
                                <span className="truncate font-medium">{col.name}</span>
                                {inCol && <Check className="w-4 h-4 shrink-0 animate-check-pop" style={{ color: 'var(--ios-blue)' }} />}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </motion.div>
                  </React.Fragment>
                )}
              </AnimatePresence>
            );
            return isMobileSheet && typeof document !== 'undefined'
              ? createPortal(node, document.body)
              : node;
          })()}
        </div>
      </div>

      {/* Caption */}
      <div className="px-3.5 sm:px-4 pb-3.5 space-y-1">
        <p className="text-[13.5px] leading-[1.52]" style={{ color: 'var(--ios-label)' }}>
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
            className={effectiveExpanded ? 'whitespace-pre-wrap break-words' : 'line-clamp-6 whitespace-pre-wrap break-words'}
            style={{ color: 'var(--ios-label)' }}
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
            className="text-xs font-medium py-0.5 pr-3"
            style={{ color: 'var(--ios-tertiary-label)' }}
          >
            {captionExpanded ? 'Show less' : 'Read full caption'}
          </button>
        )}
      </div>
    </article>
  );
});
