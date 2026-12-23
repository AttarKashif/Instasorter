import React, { useState, useEffect, useRef } from 'react';
import { Collection, Post } from '../../types';
import { InstagramImage } from './InstagramImage';
import { HighlightedText } from './HighlightedText';
import { localDb } from '../../storage/indexedDbStore';
import { mediaPipeline } from '../../media/mediaPipeline';
import {
  extractCdnExpiryMs,
  getPostDisplayUrl,
  isPostCarousel,
  isPostVideo,
  isSafeHttpUrl,
} from '../../utils/instagram';
import { getFriendlyMediaStatusLabel } from '../../utils/mediaStatus';
import {
  X,
  Heart,
  ExternalLink,
  Bookmark,
  Check,
  RefreshCw,
  Play,
  Download,
  ImagePlus,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  PanelRightClose,
  PanelRightOpen,
  Copy,
  Pin,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { MarkdownNote } from './MarkdownNote';
import { formatPostAsMarkdown } from '../../utils/exportLibrary';
import { InstagramImage as ThumbImg } from './InstagramImage';

const DRAWER_PREF_KEY = 'instasorter_lightbox_drawer_open';
const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];
const ACTION_STATUS_OPTIONS: { id: NonNullable<Post['actionStatus']>; label: string }[] = [
  { id: 'none', label: 'No status' },
  { id: 'to_try', label: 'To try' },
  { id: 'tried', label: 'Tried' },
  { id: 'reference', label: 'Reference' },
  { id: 'archived', label: 'Archived' },
];

interface PostViewerModalProps {
  post: Post | null;
  collections: Collection[];
  onClose: () => void;
  onUpdatePost: (updated: Post) => void;
  onSelectCreator?: (creatorUsername: string) => void;
  onRetryMedia: (post: Post) => void;
  highlightQuery?: string;
  onTagClick?: (tag: string) => void;
  onPrevPost?: () => void;
  onNextPost?: () => void;
  postPositionLabel?: string;
  relatedPosts?: Post[];
  onSelectRelatedPost?: (post: Post) => void;
  onNotify?: (message: string) => void;
}

export const PostViewerModal: React.FC<PostViewerModalProps> = ({
  post,
  collections,
  onClose,
  onUpdatePost,
  onSelectCreator,
  onRetryMedia,
  highlightQuery,
  onTagClick,
  onPrevPost,
  onNextPost,
  postPositionLabel,
  relatedPosts = [],
  onSelectRelatedPost,
  onNotify,
}) => {
  const isOnline = useOnlineStatus();
  const [activeSlide, setActiveSlide] = useState(0);
  const [cachedVideoUrl, setCachedVideoUrl] = useState<string | null>(null);
  const [showCollectionMenu, setShowCollectionMenu] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(DRAWER_PREF_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [notesDraft, setNotesDraft] = useState('');
  const [editingNote, setEditingNote] = useState(false);
  const [showDiag, setShowDiag] = useState(false);
  const [heartBounceKey, setHeartBounceKey] = useState(0);
  const [zoomScale, setZoomScale] = useState(1);
  const [dragY, setDragY] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(() => {
    try {
      return Number(localStorage.getItem('instasorter_vid_rate')) || 1;
    } catch {
      return 1;
    }
  });
  const [isMuted, setIsMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem('instasorter_vid_muted') === 'true';
    } catch {
      return false;
    }
  });
  const coverInputRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pointerStartXRef = useRef<number | null>(null);
  const pointerStartYRef = useRef<number | null>(null);
  const pinchStartDistRef = useRef<number | null>(null);

  const handleUploadCustomCover = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!post || !file || !file.type.startsWith('image/')) return;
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
    onUpdatePost({
      ...post,
      mediaStatus: 'cached',
      thumbnailStatus: 'loaded',
      pinnedMedia: true,
      mediaError: undefined,
      mediaSizeBytes: file.size,
      mediaRefs: dims
        ? [
            { ...(post.mediaRefs?.[0] || { type: 'image' }), type: 'image', width: dims.width, height: dims.height },
            ...(post.mediaRefs?.slice(1) || []),
          ]
        : post.mediaRefs,
    });
  };

  const toggleDrawer = () => {
    setDrawerOpen(prev => {
      const next = !prev;
      try {
        localStorage.setItem(DRAWER_PREF_KEY, String(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  };

  const primaryUrl = post ? getPostDisplayUrl(post) : '';
  const slides = React.useMemo(() => {
    if (!post) return [];
    const primaryRef = post.mediaRefs?.[0];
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
  }, [post, primaryUrl]);

  useEffect(() => {
    if (!post) return;
    setActiveSlide(0);
    setShowCollectionMenu(false);
    setNotesDraft(post.notes || '');
    setEditingNote(false);
    setZoomScale(1);
    setDragY(0);
    void localDb.touchMediaAccess(post.id);
  }, [post?.id]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
      videoRef.current.muted = isMuted;
    }
  }, [playbackRate, isMuted, cachedVideoUrl, post?.id]);

  useEffect(() => {
    if (!post) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [Boolean(post)]);

  useEffect(() => {
    if (!post) return;
    const slide = slides[activeSlide] || slides[0];
    let active = true;
    let createdUrl: string | null = null;
    // Immediately fetch & cache uncached carousel slides when the user swipes to them
    if (activeSlide > 0 && isOnline && slides.length > 1) {
      void mediaPipeline.prioritizeSlide(post.id, activeSlide);
      if (activeSlide + 1 < slides.length) {
        void mediaPipeline.prioritizeSlide(post.id, activeSlide + 1);
      }
    }
    if (slide && (isPostVideo(post) || slide.type === 'video')) {
      localDb.getMediaBlob(slide.cacheKey).then(entry => {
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
  }, [post, slides, activeSlide, isOnline]);

  useEffect(() => {
    if (!post) return;
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      const lower = e.key.toLowerCase();
      if (lower === 'j' && onNextPost) {
        e.preventDefault();
        onNextPost();
        return;
      }
      if (lower === 'k' && onPrevPost) {
        e.preventDefault();
        onPrevPost();
        return;
      }
      if (lower === 'f') {
        e.preventDefault();
        if (!post.isFavorite) setHeartBounceKey(k => k + 1);
        onUpdatePost({ ...post, isFavorite: !post.isFavorite });
        return;
      }
      if (lower === 'c') {
        e.preventDefault();
        setDrawerOpen(true);
        setShowCollectionMenu(prev => !prev);
        return;
      }
      if (lower === 'e') {
        e.preventDefault();
        setDrawerOpen(true);
        setEditingNote(true);
        window.setTimeout(() => noteRef.current?.focus(), 30);
        return;
      }
      if (e.key === 'ArrowLeft') {
        if (slides.length > 1 && activeSlide > 0) {
          setActiveSlide(prev => prev - 1);
        } else if (onPrevPost) {
          onPrevPost();
        } else if (slides.length > 1) {
          setActiveSlide(slides.length - 1);
        }
      } else if (e.key === 'ArrowRight') {
        if (slides.length > 1 && activeSlide < slides.length - 1) {
          setActiveSlide(prev => prev + 1);
        } else if (onNextPost) {
          onNextPost();
        } else if (slides.length > 1) {
          setActiveSlide(0);
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [post, slides.length, activeSlide, onClose, onPrevPost, onNextPost, onUpdatePost]);

  if (!post) return null;

  const isVideo = isPostVideo(post);
  const isCarousel = isPostCarousel(post);
  const currentSlide = slides[activeSlide] || slides[0];
  const safeExternalUrl = isSafeHttpUrl(post.postUrl) ? post.postUrl : undefined;
  const creatorHandle = post.creatorUsername || 'instagram_user';
  const avatarInitial = creatorHandle.charAt(0).toUpperCase();
  const isFetching = post.mediaStatus === 'downloading' || post.mediaStatus === 'pending';
  const assignedCollections = collections.filter(c => post.collectionIds?.includes(c.id));

  const remoteVideoSrc =
    currentSlide?.type === 'video' && isSafeHttpUrl(currentSlide.url)
      ? `/api/proxy-image?url=${encodeURIComponent(currentSlide.url)}`
      : isVideo && isSafeHttpUrl(post.mediaUrl) && /\.mp4/i.test(post.mediaUrl!)
      ? `/api/proxy-image?url=${encodeURIComponent(post.mediaUrl!)}`
      : null;
  const playableVideoSrc = cachedVideoUrl || remoteVideoSrc;

  const handleToggleCollection = (colId: string) => {
    const current = post.collectionIds || [];
    const next = current.includes(colId)
      ? current.filter(id => id !== colId)
      : [...current, colId];
    onUpdatePost({ ...post, collectionIds: next });
  };

  const handleSaveNotes = () => {
    if ((post.notes || '') === notesDraft) return;
    onUpdatePost({ ...post, notes: notesDraft.trim() || undefined });
  };

  const handleSwipeStart = (clientX: number, clientY?: number) => {
    pointerStartXRef.current = clientX;
    pointerStartYRef.current = typeof clientY === 'number' ? clientY : null;
  };

  const handleSwipeEnd = (clientX: number, clientY?: number) => {
    const startX = pointerStartXRef.current;
    const startY = pointerStartYRef.current;
    pointerStartXRef.current = null;
    pointerStartYRef.current = null;
    if (startY !== null && typeof clientY === 'number' && zoomScale <= 1.02) {
      const dy = clientY - startY;
      if (dy > 110 && Math.abs(clientX - (startX ?? clientX)) < 80) {
        onClose();
        return;
      }
    }
    setDragY(0);
    if (startX === null || zoomScale > 1.02) return;
    const dx = clientX - startX;
    if (Math.abs(dx) > 48) {
      if (dx < 0) {
        if (slides.length > 1 && activeSlide < slides.length - 1) {
          setActiveSlide(prev => prev + 1);
        } else if (onNextPost) {
          onNextPost();
        } else if (slides.length > 1) {
          setActiveSlide(0);
        }
      } else {
        if (slides.length > 1 && activeSlide > 0) {
          setActiveSlide(prev => prev - 1);
        } else if (onPrevPost) {
          onPrevPost();
        } else if (slides.length > 1) {
          setActiveSlide(slides.length - 1);
        }
      }
    }
  };

  const dimensionsLabel =
    currentSlide?.width && currentSlide?.height
      ? `${currentSlide.width} × ${currentSlide.height}`
      : undefined;

  const statusLabel = getFriendlyMediaStatusLabel(post.mediaStatus);
  const dateLabel = post.originalTimestamp
    ? new Date(post.originalTimestamp).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : new Date(post.importedAt || post.createdAt).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });

  return (
    <div
      className="fixed inset-0 h-[100dvh] z-50 bg-black/92 backdrop-blur-md flex flex-col lg:flex-row animate-lightbox-in"
      role="dialog"
      aria-modal="true"
      aria-label={`Post by @${creatorHandle}`}
      onClick={onClose}
    >
      {/* Full-Bleed Immersive Media Stage */}
      <div
        className="relative flex-1 flex flex-col min-w-0 min-h-0"
        onClick={e => e.stopPropagation()}
      >
        {/* Floating Translucent Top Controls */}
        <div className="absolute inset-x-0 top-0 z-20 pt-safe px-3 sm:px-5 py-3 flex items-center justify-between gap-2 pointer-events-none">
          <div className="flex items-center gap-2 pointer-events-auto">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close viewer"
              className="w-10 h-10 rounded-full bg-white/12 hover:bg-white/22 backdrop-blur-sm border border-white/18 text-white flex items-center justify-center transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            {postPositionLabel && (
              <span className="px-3 py-1.5 rounded-full bg-white/10 backdrop-blur-sm border border-white/14 text-white/90 text-xs font-mono tabular-nums">
                {postPositionLabel}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 pointer-events-auto">
            {isCarousel && slides.length > 1 && (
              <span className="px-3 py-1.5 rounded-full bg-white/10 backdrop-blur-sm border border-white/14 text-white text-xs font-mono tabular-nums">
                {activeSlide + 1} / {slides.length}
              </span>
            )}

            <button
              type="button"
              onClick={toggleDrawer}
              aria-label={drawerOpen ? 'Hide details' : 'Show details'}
              title={drawerOpen ? 'Hide details' : 'Show details'}
              className="flex w-10 h-10 rounded-full bg-white/12 hover:bg-white/22 backdrop-blur-sm border border-white/18 text-white items-center justify-center transition-colors"
            >
              {drawerOpen ? (
                <PanelRightClose className="w-4 h-4" />
              ) : (
                <PanelRightOpen className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* Center Unobstructed Artwork Canvas */}
        <div
          className="flex-1 flex items-center justify-center relative overflow-hidden select-none touch-pan-y px-2 sm:px-14 pt-16 pb-4 lg:py-16 min-h-[42vh]"
          onTouchStart={e => {
            if (e.touches.length === 2) {
              const dx = e.touches[0].clientX - e.touches[1].clientX;
              const dy = e.touches[0].clientY - e.touches[1].clientY;
              pinchStartDistRef.current = Math.hypot(dx, dy);
              return;
            }
            handleSwipeStart(e.touches[0]?.clientX ?? 0, e.touches[0]?.clientY ?? 0);
          }}
          onTouchMove={e => {
            if (e.touches.length === 2 && pinchStartDistRef.current) {
              const dx = e.touches[0].clientX - e.touches[1].clientX;
              const dy = e.touches[0].clientY - e.touches[1].clientY;
              const dist = Math.hypot(dx, dy);
              const ratio = dist / pinchStartDistRef.current;
              setZoomScale(Math.max(1, Math.min(3, ratio)));
              return;
            }
            if (pointerStartYRef.current !== null && zoomScale <= 1.02) {
              const dy = (e.touches[0]?.clientY ?? 0) - pointerStartYRef.current;
              if (dy > 0) setDragY(Math.min(140, dy));
            }
          }}
          onTouchEnd={e => {
            if (e.touches.length < 2) pinchStartDistRef.current = null;
            handleSwipeEnd(e.changedTouches[0]?.clientX ?? 0, e.changedTouches[0]?.clientY ?? 0);
          }}
          onDoubleClick={() => setZoomScale(s => (s > 1 ? 1 : 2))}
          onPointerDown={e => {
            if (e.pointerType === 'mouse') handleSwipeStart(e.clientX);
          }}
          onPointerUp={e => {
            if (e.pointerType === 'mouse') handleSwipeEnd(e.clientX);
          }}
          onClick={e => {
            if (e.target === e.currentTarget) onClose();
          }}
          style={{
            transform: dragY > 0 ? `translate3d(0, ${dragY}px, 0)` : undefined,
            transition: dragY === 0 ? 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)' : undefined,
          }}
        >
          {playableVideoSrc ? (
            <div className="relative flex flex-col items-center gap-2 max-w-full">
              <video
                ref={videoRef}
                key={playableVideoSrc}
                src={playableVideoSrc}
                controls
                autoPlay
                playsInline
                loop
                muted={isMuted}
                className={`max-w-full w-auto h-auto rounded-[12px] object-contain shadow-2xl bg-black ${
                  drawerOpen ? 'max-h-[46dvh] lg:max-h-[82dvh]' : 'max-h-[78dvh] lg:max-h-[84dvh]'
                }`}
              />
              <div className="flex items-center gap-1.5 text-[11px] font-mono text-white/85">
                <button
                  type="button"
                  onClick={() => {
                    const nextMuted = !isMuted;
                    setIsMuted(nextMuted);
                    try {
                      localStorage.setItem('instasorter_vid_muted', String(nextMuted));
                    } catch {
                      // ignore
                    }
                  }}
                  className="px-2.5 py-1 rounded-full bg-white/12 hover:bg-white/22 flex items-center gap-1"
                >
                  {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  <span>{isMuted ? 'Muted' : 'Sound'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const idx = SPEED_OPTIONS.indexOf(playbackRate);
                    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
                    setPlaybackRate(next);
                    try {
                      localStorage.setItem('instasorter_vid_rate', String(next));
                    } catch {
                      // ignore
                    }
                  }}
                  className="px-2.5 py-1 rounded-full bg-white/12 hover:bg-white/22"
                >
                  {playbackRate}×
                </button>
              </div>
            </div>
          ) : (
            <div
              key={isCarousel ? currentSlide.cacheKey : post.id}
              className={`relative max-w-full flex items-center justify-center animate-slide-fade ${
                drawerOpen ? 'max-h-[50dvh] lg:max-h-[86dvh]' : 'max-h-[82dvh] lg:max-h-[88dvh]'
              }`}
              style={{
                transform: zoomScale > 1 ? `scale(${zoomScale})` : undefined,
                transition: 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
              }}
            >
              <InstagramImage
                postId={currentSlide.cacheKey}
                src={currentSlide?.url || primaryUrl}
                alt={post.caption || `Instagram post by @${creatorHandle}`}
                className={`max-w-full w-auto rounded-[12px] overflow-hidden shadow-2xl ${
                  drawerOpen ? 'max-h-[50dvh] lg:max-h-[86dvh]' : 'max-h-[82dvh] lg:max-h-[88dvh]'
                }`}
                fit="contain"
                shortcode={activeSlide === 0 ? post.shortcode : undefined}
                mediaStatus={post.mediaStatus}
                initialWidth={currentSlide.width}
                initialHeight={currentSlide.height}
              />

              {isVideo && !playableVideoSrc && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/15 rounded-[12px]">
                  {isOnline ? (
                    <button
                      type="button"
                      onClick={() => onRetryMedia(post)}
                      disabled={isFetching}
                      className="px-4 py-2.5 rounded-full bg-black/65 backdrop-blur-sm border border-white/25 text-white text-xs font-semibold flex items-center gap-2 hover:bg-black/80"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      <span>{isFetching ? 'Loading Reel...' : 'Load Reel Video'}</span>
                    </button>
                  ) : (
                    <div className="w-12 h-12 rounded-full bg-black/55 backdrop-blur-sm border border-white/25 flex items-center justify-center text-white">
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Left Navigation Arrow (Carousel slide or previous post) */}
          {((isCarousel && slides.length > 1) || onPrevPost) && (
            <button
              type="button"
              onClick={() => {
                if (isCarousel && slides.length > 1 && activeSlide > 0) {
                  setActiveSlide(prev => prev - 1);
                } else if (onPrevPost) {
                  onPrevPost();
                } else if (isCarousel && slides.length > 1) {
                  setActiveSlide(slides.length - 1);
                }
              }}
              className="absolute left-3 sm:left-4 top-1/2 -translate-y-1/2 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/12 hover:bg-white/24 backdrop-blur-sm border border-white/18 text-white flex items-center justify-center transition-colors"
              aria-label={isCarousel && activeSlide > 0 ? 'Previous slide' : 'Previous post'}
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}

          {/* Right Navigation Arrow (Carousel slide or next post) */}
          {((isCarousel && slides.length > 1) || onNextPost) && (
            <button
              type="button"
              onClick={() => {
                if (isCarousel && slides.length > 1 && activeSlide < slides.length - 1) {
                  setActiveSlide(prev => prev + 1);
                } else if (onNextPost) {
                  onNextPost();
                } else if (isCarousel && slides.length > 1) {
                  setActiveSlide(0);
                }
              }}
              className="absolute right-3 sm:right-4 top-1/2 -translate-y-1/2 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/12 hover:bg-white/24 backdrop-blur-sm border border-white/18 text-white flex items-center justify-center transition-colors"
              aria-label={isCarousel && activeSlide < slides.length - 1 ? 'Next slide' : 'Next post'}
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}

          {/* Carousel Filmstrip Thumbnail Strip */}
          {isCarousel && slides.length > 1 && (
            <div className="absolute bottom-2.5 lg:bottom-5 left-1/2 -translate-x-1/2 max-w-[calc(100%-24px)] overflow-x-auto no-scrollbar flex items-center gap-1.5 px-2 py-1.5 rounded-[14px] bg-black/55 backdrop-blur-sm border border-white/14">
              {slides.slice(0, 12).map((slide, idx) => (
                <button
                  key={slide.cacheKey}
                  type="button"
                  onClick={() => setActiveSlide(idx)}
                  aria-label={`Go to slide ${idx + 1}`}
                  className={`w-9 h-9 rounded-[8px] overflow-hidden shrink-0 border-2 transition-transform ${
                    idx === activeSlide
                      ? 'border-white scale-105'
                      : 'border-transparent opacity-60 hover:opacity-95'
                  }`}
                >
                  <ThumbImg
                    postId={slide.cacheKey}
                    src={slide.url}
                    alt={`Slide ${idx + 1}`}
                    className="w-full h-full object-cover"
                    mediaStatus={post.mediaStatus}
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Translucent Glass Detail Drawer (Right on desktop, bottom on mobile) */}
      <aside
        className={`w-full lg:shrink-0 border-t lg:border-t-0 lg:border-l flex flex-col max-h-[46dvh] lg:max-h-none pb-safe transition-[width] duration-200 ease-out ${
          drawerOpen ? 'lg:w-[360px]' : 'hidden'
        }`}
        style={{
          backgroundColor: 'rgba(18, 21, 29, 0.86)',
          backdropFilter: 'saturate(150%) blur(16px)',
          WebkitBackdropFilter: 'saturate(150%) blur(16px)',
          borderColor: 'rgba(255, 255, 255, 0.12)',
          color: '#f4f6fa',
        }}
        onClick={e => e.stopPropagation()}
      >
        {/* Creator Header */}
        <div
          className="px-4 py-3.5 border-b flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: 'rgba(255, 255, 255, 0.1)' }}
        >
          <button
            type="button"
            onClick={() => {
              if (onSelectCreator) {
                onClose();
                onSelectCreator(creatorHandle);
              }
            }}
            className="flex items-center gap-2.5 min-w-0 text-left group"
          >
            <div className="ig-avatar-ring w-9 h-9 shrink-0">
              <div
                className="w-full h-full rounded-full flex items-center justify-center text-xs font-bold border"
                style={{
                  backgroundColor: '#14171f',
                  borderColor: 'rgba(18, 21, 29, 0.9)',
                  color: '#f4f6fa',
                }}
              >
                {avatarInitial}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate group-hover:underline text-white">
                {creatorHandle}
              </div>
              {post.creatorFullName && (
                <div className="text-[11.5px] truncate text-white/65">
                  {post.creatorFullName}
                </div>
              )}
            </div>
          </button>

          {isOnline && (
            <button
              type="button"
              onClick={() => onRetryMedia(post)}
              disabled={isFetching}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/85 disabled:opacity-45 shrink-0"
              title="Refresh media"
              aria-label="Refresh media"
            >
              <RefreshCw className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>

        {/* Action Strip */}
        <div
          className="px-4 py-2 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'rgba(255, 255, 255, 0.08)' }}
        >
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                if (!post.isFavorite) setHeartBounceKey(k => k + 1);
                onUpdatePost({ ...post, isFavorite: !post.isFavorite });
              }}
              className="px-3 h-9 rounded-full hover:bg-white/10 flex items-center gap-1.5 text-xs font-medium transition-transform active:scale-95"
              style={{ color: post.isFavorite ? '#ff4558' : '#e5e9f2' }}
            >
              <Heart
                key={heartBounceKey}
                className={`w-4 h-4 ${post.isFavorite ? 'fill-current' : ''} ${
                  heartBounceKey > 0 ? 'animate-heart-bounce' : ''
                }`}
              />
              <span>{post.isFavorite ? 'Favorited' : 'Favorite'}</span>
            </button>

            {safeExternalUrl && (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 h-9 rounded-full hover:bg-white/10 flex items-center gap-1.5 text-xs font-medium text-white/85"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Instagram</span>
              </a>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowCollectionMenu(prev => !prev)}
              className="px-3 h-9 rounded-full hover:bg-white/10 flex items-center gap-1.5 text-xs font-medium"
              style={{ color: (post.collectionIds?.length || 0) > 0 ? '#7ab0ff' : '#e5e9f2' }}
            >
              <Bookmark
                className={`w-4 h-4 ${(post.collectionIds?.length || 0) > 0 ? 'fill-current' : ''}`}
              />
              <span>Collect</span>
            </button>

            {showCollectionMenu && (
              <div
                className="animate-popover-in absolute right-0 top-full mt-1.5 w-56 rounded-2xl py-1.5 z-30 border"
                style={{
                  backgroundColor: 'rgba(24, 28, 38, 0.96)',
                  backdropFilter: 'blur(14px)',
                  borderColor: 'rgba(255, 255, 255, 0.14)',
                  boxShadow: '0 20px 50px rgba(0, 0, 0, 0.55)',
                }}
              >
                <div
                  className="px-3.5 py-1.5 text-[11px] font-semibold border-b text-white/60"
                  style={{ borderColor: 'rgba(255, 255, 255, 0.1)' }}
                >
                  Save to Collection
                </div>
                <div className="max-h-48 overflow-y-auto">
                  {collections.length === 0 ? (
                    <div className="px-3.5 py-3 text-xs text-white/55 text-center">
                      No collections yet
                    </div>
                  ) : (
                    collections.map(col => {
                      const inCol = post.collectionIds?.includes(col.id);
                      return (
                        <button
                          key={col.id}
                          type="button"
                          onClick={() => handleToggleCollection(col.id)}
                          className="w-full px-3.5 min-h-[40px] py-2 text-left text-xs hover:bg-white/10 flex items-center justify-between gap-2 text-white"
                        >
                          <span className="truncate font-medium">{col.name}</span>
                          {inCol && <Check className="w-4 h-4 shrink-0 text-[#7ab0ff]" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Scrollable Caption, Tags, Metadata & Personal Notes */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {/* Unboxed Quiet Metadata Line */}
          <div className="flex items-center flex-wrap gap-1.5 text-[11.5px] text-white/60 tabular-nums">
            <span>{dateLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{statusLabel}</span>
            {dimensionsLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{dimensionsLabel}</span>
              </>
            )}
          </div>

          <p className="scrim-highlight text-[13.5px] leading-relaxed whitespace-pre-wrap text-white/90">
            <HighlightedText
              text={post.caption || 'Saved Instagram post'}
              query={highlightQuery}
              onTagClick={
                onTagClick
                  ? tag => {
                      onClose();
                      onTagClick(tag);
                    }
                  : undefined
              }
            />
          </p>

          {assignedCollections.length > 0 && (
            <div className="text-xs text-white/65">
              <span className="text-white/45 mr-1.5">Collections:</span>
              {assignedCollections.map(c => c.name).join(' · ')}
            </div>
          )}

          {post.tags && post.tags.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap text-xs text-[#7ab0ff]">
              {post.tags.slice(0, 12).map(t =>
                onTagClick ? (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      onClose();
                      onTagClick(t);
                    }}
                    className="hover:underline font-medium"
                  >
                    #{t}
                  </button>
                ) : (
                  <span key={t}>#{t}</span>
                )
              )}
            </div>
          )}

          {/* Action Status Selector */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <label htmlFor="lightbox-status" className="text-[11.5px] font-medium text-white/55">
              Status
            </label>
            <select
              id="lightbox-status"
              value={post.actionStatus || 'none'}
              onChange={e =>
                onUpdatePost({
                  ...post,
                  actionStatus: e.target.value as NonNullable<Post['actionStatus']>,
                })
              }
              className="rounded-full px-3 py-1 text-[11.5px] font-medium bg-white/10 border border-white/14 text-white focus:outline-none focus:border-[#5294ff]"
            >
              {ACTION_STATUS_OPTIONS.map(opt => (
                <option key={opt.id} value={opt.id} className="text-black">
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Lightweight Personal Note with Markdown Preview */}
          <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'rgba(255, 255, 255, 0.09)' }}>
            <div className="flex items-center justify-between">
              <label
                htmlFor="lightbox-notes"
                className="block text-[11.5px] font-medium text-white/55"
              >
                Notes
              </label>
              <button
                type="button"
                onClick={() => {
                  if (editingNote) handleSaveNotes();
                  setEditingNote(prev => !prev);
                }}
                className="text-[11px] font-medium text-[#7ab0ff] hover:underline"
              >
                {editingNote ? 'Done' : post.notes ? 'Edit' : 'Add note'}
              </button>
            </div>
            {editingNote || !post.notes ? (
              <textarea
                ref={noteRef}
                id="lightbox-notes"
                value={notesDraft}
                onChange={e => setNotesDraft(e.target.value)}
                onBlur={handleSaveNotes}
                rows={3}
                placeholder="Add a note (supports **bold**, - bullets, - [ ] tasks, links)…"
                className="w-full rounded-[12px] px-3 py-2 text-[13px] bg-white/8 border border-white/12 text-white placeholder:text-white/40 focus:outline-none focus:border-[#5294ff] resize-none"
              />
            ) : (
              <div
                onClick={() => setEditingNote(true)}
                className="rounded-[12px] px-3 py-2.5 bg-white/6 border border-white/10 text-white/90 cursor-text"
              >
                <MarkdownNote text={post.notes} />
              </div>
            )}
          </div>

          {/* Quick Actions: Pin, Copy Markdown, Download Media, Save Video, Custom Cover */}
          <div className="flex flex-wrap gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => {
                const nextPinned = !post.pinnedMedia;
                void localDb.setMediaPinned(post.id, nextPinned);
                onUpdatePost({ ...post, pinnedMedia: nextPinned });
                onNotify?.(nextPinned ? 'Pinned offline preview' : 'Unpinned preview');
              }}
              className={`px-3 py-1.5 rounded-full border text-xs font-medium flex items-center gap-1.5 ${
                post.pinnedMedia
                  ? 'bg-[#5294ff]/20 border-[#5294ff]/50 text-[#a5c8ff]'
                  : 'bg-white/8 hover:bg-white/16 border-white/12 text-white/85'
              }`}
            >
              <Pin className="w-3.5 h-3.5" />
              <span>{post.pinnedMedia ? 'Pinned' : 'Pin'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const md = formatPostAsMarkdown(post, collections);
                void navigator.clipboard?.writeText(md);
                onNotify?.('Copied post as Markdown');
              }}
              className="px-3 py-1.5 rounded-full bg-white/8 hover:bg-white/16 border border-white/12 text-xs font-medium text-white/85 flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy MD</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                const entry = await localDb.getMediaBlob(currentSlide.cacheKey);
                if (entry) {
                  const url = URL.createObjectURL(entry.blob);
                  const a = document.createElement('a');
                  a.href = url;
                  const ext = entry.mimeType.includes('mp4') ? 'mp4' : entry.mimeType.includes('webp') ? 'webp' : 'jpg';
                  a.download = `${creatorHandle}_${post.shortcode || post.id}.${ext}`;
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 4000);
                } else if (isSafeHttpUrl(currentSlide.url || primaryUrl)) {
                  const a = document.createElement('a');
                  a.href = `/api/proxy-image?url=${encodeURIComponent(currentSlide.url || primaryUrl)}`;
                  a.download = `${creatorHandle}_${post.shortcode || post.id}.jpg`;
                  a.click();
                }
              }}
              className="px-3 py-1.5 rounded-full bg-white/8 hover:bg-white/16 border border-white/12 text-xs font-medium text-white/85 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>

            {isVideo && !cachedVideoUrl && isOnline && (
              <button
                type="button"
                onClick={() => mediaPipeline.cacheVideoNow(post)}
                disabled={isFetching}
                className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 disabled:opacity-45"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isFetching ? 'Saving…' : 'Cache video'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => coverInputRef.current?.click()}
              className="px-3 py-1.5 rounded-full bg-white/8 hover:bg-white/16 border border-white/12 text-xs font-medium text-white/85 flex items-center gap-1.5"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>Cover</span>
            </button>
            <input
              ref={coverInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={e => void handleUploadCustomCover(e)}
            />
          </div>

          {/* Related Posts Strip */}
          {relatedPosts.length > 0 && onSelectRelatedPost && (
            <div className="pt-2 border-t space-y-2" style={{ borderColor: 'rgba(255, 255, 255, 0.08)' }}>
              <div className="text-[11px] font-medium text-white/55">
                More like this
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {relatedPosts.slice(0, 6).map(rp => (
                  <button
                    key={rp.id}
                    type="button"
                    onClick={() => onSelectRelatedPost(rp)}
                    className="aspect-square rounded-[9px] overflow-hidden bg-white/8 hover:opacity-90 transition-opacity"
                    title={rp.caption || `@${rp.creatorUsername}`}
                  >
                    <ThumbImg
                      postId={rp.id}
                      src={getPostDisplayUrl(rp)}
                      alt={rp.caption || `@${rp.creatorUsername}`}
                      className="w-full h-full object-cover"
                      mediaStatus={rp.mediaStatus}
                      preferThumb
                    />
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Quiet Collapsible Fetch Diagnostics */}
          <div className="pt-2 border-t" style={{ borderColor: 'rgba(255, 255, 255, 0.08)' }}>
            <button
              type="button"
              onClick={() => setShowDiag(prev => !prev)}
              className="w-full flex items-center justify-between text-[11px] font-medium text-white/50 hover:text-white/80 py-1"
            >
              <span>Fetch info</span>
              {showDiag ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            {showDiag && (
              <div className="mt-1.5 rounded-[12px] bg-white/5 border border-white/10 p-2.5 text-[11px] font-mono text-white/65 space-y-1">
                <div>Strategy: {post.fetchDiagnostic?.strategy || '—'} ({post.fetchDiagnostic?.uaLabel || 'auto'})</div>
                <div>Status: {post.fetchDiagnostic?.reasonCode || post.mediaStatus} {post.fetchDiagnostic?.httpStatus ? `· HTTP ${post.fetchDiagnostic.httpStatus}` : ''}</div>
                {post.fetchDiagnostic?.elapsedMs !== undefined && (
                  <div>Elapsed: {post.fetchDiagnostic.elapsedMs} ms</div>
                )}
                {isCarousel && (
                  <div>Slides: {post.cachedSlideIndices?.length || 1} / {slides.length} cached</div>
                )}
                {(() => {
                  const exp = post.fetchDiagnostic?.oeExpiryMs ?? extractCdnExpiryMs(post.thumbnailUrl || post.mediaUrl);
                  return exp ? (
                    <div>Link expires: {new Date(exp).toLocaleDateString()} {new Date(exp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                  ) : null;
                })()}
                {post.videoDurationSec ? (
                  <div>Duration: {post.videoDurationSec}s</div>
                ) : null}
                {post.fetchDiagnostic?.errorReason && (
                  <div className="text-amber-300 break-words">Note: {post.fetchDiagnostic.errorReason}</div>
                )}
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};
