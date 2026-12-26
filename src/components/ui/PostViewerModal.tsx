import React, { useState, useEffect, useRef } from 'react';
import { AnimatePresence, motion, useTransform } from 'framer-motion';
import { Collection, Post } from '../../types';
import { InstagramImage } from './InstagramImage';
import { useEdgeSwipeDismiss } from '../../hooks/useEdgeSwipeDismiss';
import {
  SPRING_BOUNCE,
  SPRING_DRAWER,
  SPRING_SHEET,
  SPRING_SNAPPY,
  SPRING_SOFT,
  lightboxBackdropVariants,
  popoverVariants,
} from '../../utils/motion';
import { HighlightedText } from './HighlightedText';
import { localDb } from '../../storage/indexedDbStore';
import { mediaPipeline } from '../../media/mediaPipeline';
import {
  extractCdnExpiryMs,
  getPostDisplayUrl,
  isCdnUrlExpired,
  isPostCarousel,
  isPostVideo,
  isSafeHttpUrl,
  isVideoMediaUrl,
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
  PictureInPicture2,
  ScanText,
  Image as ImageIcon,
  ZoomIn,
  ZoomOut,
  RotateCcw,
} from 'lucide-react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { MarkdownNote, MarkdownNoteEditor } from './MarkdownNote';
import { formatPostAsMarkdown } from '../../utils/exportLibrary';
import { downloadCarouselZipToDevice, downloadPostMediaToDevice } from '../../utils/downloadMedia';
import { extractTextWithNativeOcr } from '../../utils/thumbGenerator';
import { InstagramImage as ThumbImg } from './InstagramImage';

const RESUME_MAP_KEY = 'instasorter_vid_resume_v1';
function loadResumeTime(postId: string): number {
  try {
    const raw = localStorage.getItem(RESUME_MAP_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, number>;
    return typeof map[postId] === 'number' && Number.isFinite(map[postId]) ? map[postId] : 0;
  } catch {
    return 0;
  }
}
function saveResumeTime(postId: string, timeSec: number, durationSec: number): void {
  try {
    if (!Number.isFinite(durationSec) || durationSec < 12) return;
    const raw = localStorage.getItem(RESUME_MAP_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    if (timeSec < 2 || timeSec >= durationSec - 2) {
      delete map[postId];
    } else {
      map[postId] = Math.floor(timeSec);
    }
    const keys = Object.keys(map);
    if (keys.length > 100) {
      delete map[keys[0]];
    }
    localStorage.setItem(RESUME_MAP_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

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
  prevPostPreview?: Post | null;
  nextPostPreview?: Post | null;
  postPositionLabel?: string;
  relatedPosts?: Post[];
  onSelectRelatedPost?: (post: Post) => void;
  onNotify?: (message: string) => void;
  autoAdvanceVideos?: boolean;
  onVideoPrefsChange?: (prefs: { videoMutedDefault?: boolean; videoPlaybackRate?: number }) => void;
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
  prevPostPreview = null,
  nextPostPreview = null,
  postPositionLabel,
  relatedPosts = [],
  onSelectRelatedPost,
  onNotify,
  autoAdvanceVideos = false,
  onVideoPrefsChange,
}) => {
  const isOnline = useOnlineStatus();
  const [activeSlide, setActiveSlide] = useState(0);
  const [cachedVideoUrl, setCachedVideoUrl] = useState<string | null>(null);
  const [showCollectionMenu, setShowCollectionMenu] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(() => {
    try {
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        return false;
      }
      const saved = localStorage.getItem(DRAWER_PREF_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return typeof window !== 'undefined' ? window.innerWidth >= 1024 : true;
    }
  });
  const [notesDraft, setNotesDraft] = useState('');
  const [editingNote, setEditingNote] = useState(false);
  const [showDiag, setShowDiag] = useState(false);
  const [heartBounceKey, setHeartBounceKey] = useState(0);
  const [zoomScale, setZoomScale] = useState(1);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [ambientRgb, setAmbientRgb] = useState<string | null>(null);
  const [videoLoadError, setVideoLoadError] = useState(false);
  const [liveVideoUrl, setLiveVideoUrl] = useState<string | null>(null);
  const [resolvingVideo, setResolvingVideo] = useState(false);
  const [autoplayMutedFallback, setAutoplayMutedFallback] = useState(false);
  const autoResolveAttemptedRef = useRef<Set<string>>(new Set());
  const panDragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [slideDir, setSlideDir] = useState<1 | -1>(1);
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
  const pinchStartDistRef = useRef<number | null>(null);

  const viewerSwipe = useEdgeSwipeDismiss({
    onClose,
    disabled: zoomScale > 1.02 || editingNote,
    allowSwipeDown: true,
    thresholdPx: 92,
  });
  const drawerSwipe = useEdgeSwipeDismiss({
    onClose: () => setDrawerOpen(false),
    disabled: editingNote,
    allowFullSurfaceRight: true,
    allowSwipeDown: true,
    thresholdPx: 72,
  });

  const dragBackdropOpacity = useTransform(
    [viewerSwipe.x, viewerSwipe.y] as const,
    ([vx, vy]: number[]) => {
      const safeX = Number.isFinite(vx) ? vx : 0;
      const safeY = Number.isFinite(vy) ? vy : 0;
      const progress = Math.min(1, Math.max(Math.abs(safeX) / 340, Math.max(0, safeY) / 300));
      return Math.min(1, Math.max(0.15, 1 - progress * 0.85));
    }
  );
  const mediaDragScale = useTransform(
    [viewerSwipe.x, viewerSwipe.y] as const,
    ([vx, vy]: number[]) => {
      const safeX = Number.isFinite(vx) ? vx : 0;
      const safeY = Number.isFinite(vy) ? vy : 0;
      const progress = Math.min(1, Math.max(Math.abs(safeX) / 500, Math.max(0, safeY) / 420));
      return Math.min(1, Math.max(0.88, 1 - progress * 0.12));
    }
  );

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
      if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
        try {
          localStorage.setItem(DRAWER_PREF_KEY, String(next));
        } catch {
          // Ignore storage write errors
        }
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
    setPanOffset({ x: 0, y: 0 });
    setAmbientRgb(null);
    setVideoLoadError(false);
    setLiveVideoUrl(null);
    setResolvingVideo(false);
    setAutoplayMutedFallback(false);
    viewerSwipe.x.set(0);
    viewerSwipe.y.set(0);
    drawerSwipe.x.set(0);
    drawerSwipe.y.set(0);
    void localDb.touchMediaAccess(post.id);
  }, [post?.id]);

  // Ambient dominant-color sampling from active cached blob or proxy image
  useEffect(() => {
    if (!post) return;
    let active = true;
    const sample = async () => {
      try {
        const key = slides[activeSlide]?.cacheKey || post.id;
        const entry = await localDb.getMediaBlob(key);
        let blob: Blob | null = entry && entry.mediaKind !== 'video' ? entry.blob : null;
        if (!blob) {
          const thumbEntry =
            (await localDb.getMediaBlob(`${key}__thumb`)) ||
            (await localDb.getMediaBlob(`${key}__poster`));
          if (thumbEntry && thumbEntry.mediaKind !== 'video') blob = thumbEntry.blob;
        }
        if (!blob || !active || typeof createImageBitmap !== 'function') return;
        const bm = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          bm.close?.();
          return;
        }
        ctx.drawImage(bm, 0, 0, 16, 16);
        bm.close?.();
        const data = ctx.getImageData(0, 0, 16, 16).data;
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue;
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          count += 1;
        }
        if (count > 0 && active) {
          setAmbientRgb(`${Math.round(r / count)}, ${Math.round(g / count)}, ${Math.round(b / count)}`);
        }
      } catch {
        // Fallback to neutral black backdrop
      }
    };
    void sample();
    return () => {
      active = false;
    };
  }, [post?.id, activeSlide, slides]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.playbackRate = playbackRate;
    vid.muted = isMuted || autoplayMutedFallback;
  }, [playbackRate, isMuted, autoplayMutedFallback, cachedVideoUrl, liveVideoUrl, post?.id]);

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
  }, [post?.id, post?.hasVideoCache, post?.mediaStatus, slides, activeSlide, isOnline]);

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
      if (lower === 'm') {
        const vid = videoRef.current;
        if (vid) {
          e.preventDefault();
          const nextMuted = !(isMuted || autoplayMutedFallback);
          setAutoplayMutedFallback(false);
          setIsMuted(nextMuted);
          onVideoPrefsChange?.({ videoMutedDefault: nextMuted });
          try {
            localStorage.setItem('instasorter_vid_muted', String(nextMuted));
          } catch {
            // ignore
          }
          return;
        }
      }
      if (e.key === ' ') {
        const vid = videoRef.current;
        if (vid) {
          e.preventDefault();
          if (vid.paused) vid.play().catch(() => {});
          else vid.pause();
          return;
        }
      }
      if (lower === 'p') {
        const vid = videoRef.current;
        if (vid && document.pictureInPictureEnabled) {
          e.preventDefault();
          if (document.pictureInPictureElement) {
            void document.exitPictureInPicture().catch(() => {});
          } else {
            void vid.requestPictureInPicture().catch(() => {});
          }
          return;
        }
      }
      if (e.key === '[' || e.key === ']') {
        const vid = videoRef.current;
        if (vid) {
          e.preventDefault();
          const idx = SPEED_OPTIONS.indexOf(playbackRate);
          const nextIdx = e.key === ']'
            ? Math.min(SPEED_OPTIONS.length - 1, idx + 1)
            : Math.max(0, idx - 1);
          const nextRate = SPEED_OPTIONS[nextIdx];
          setPlaybackRate(nextRate);
          onVideoPrefsChange?.({ videoPlaybackRate: nextRate });
          try {
            localStorage.setItem('instasorter_vid_rate', String(nextRate));
          } catch {
            // ignore
          }
          return;
        }
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoomScale(s => Math.min(4, Number((s + 0.5).toFixed(2))));
        return;
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setZoomScale(s => {
          const next = Math.max(1, Number((s - 0.5).toFixed(2)));
          if (next === 1) setPanOffset({ x: 0, y: 0 });
          return next;
        });
        return;
      }
      if (e.key === '0') {
        e.preventDefault();
        setZoomScale(1);
        setPanOffset({ x: 0, y: 0 });
        return;
      }
      if (e.key === 'ArrowLeft') {
        const vid = videoRef.current;
        if (vid && e.shiftKey) {
          e.preventDefault();
          vid.currentTime = Math.max(0, vid.currentTime - 5);
          return;
        }
        if (slides.length > 1 && activeSlide > 0) {
          setSlideDir(-1);
          setActiveSlide(prev => prev - 1);
        } else if (onPrevPost) {
          onPrevPost();
        } else if (slides.length > 1) {
          setSlideDir(-1);
          setActiveSlide(slides.length - 1);
        }
      } else if (e.key === 'ArrowRight') {
        const vid = videoRef.current;
        if (vid && e.shiftKey) {
          e.preventDefault();
          vid.currentTime = Math.min(vid.duration || vid.currentTime + 5, vid.currentTime + 5);
          return;
        }
        if (slides.length > 1 && activeSlide < slides.length - 1) {
          setSlideDir(1);
          setActiveSlide(prev => prev + 1);
        } else if (onNextPost) {
          onNextPost();
        } else if (slides.length > 1) {
          setSlideDir(1);
          setActiveSlide(0);
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [post, slides.length, activeSlide, isMuted, autoplayMutedFallback, playbackRate, onClose, onPrevPost, onNextPost, onUpdatePost, onVideoPrefsChange]);

  const isVideo = post ? isPostVideo(post) : false;
  const isCarousel = post ? isPostCarousel(post) : false;
  const currentSlide = slides[activeSlide] || slides[0];
  const safeExternalUrl = post && isSafeHttpUrl(post.postUrl) ? post.postUrl : undefined;
  const creatorHandle = post?.creatorUsername || 'instagram_user';
  const avatarInitial = creatorHandle.charAt(0).toUpperCase();
  const isFetching = post ? post.mediaStatus === 'downloading' || post.mediaStatus === 'pending' : false;
  const assignedCollections = post ? collections.filter(c => post.collectionIds?.includes(c.id)) : [];

  const remoteVideoSrc =
    liveVideoUrl && isSafeHttpUrl(liveVideoUrl) && isVideoMediaUrl(liveVideoUrl) && !isCdnUrlExpired(liveVideoUrl)
      ? `/api/proxy-image?url=${encodeURIComponent(liveVideoUrl)}`
      : post &&
        currentSlide?.type === 'video' &&
        isSafeHttpUrl(currentSlide.url) &&
        isVideoMediaUrl(currentSlide.url) &&
        !isCdnUrlExpired(currentSlide.url)
      ? `/api/proxy-image?url=${encodeURIComponent(currentSlide.url)}`
      : post &&
        isVideo &&
        isSafeHttpUrl(post.mediaUrl) &&
        isVideoMediaUrl(post.mediaUrl) &&
        !isCdnUrlExpired(post.mediaUrl)
      ? `/api/proxy-image?url=${encodeURIComponent(post.mediaUrl!)}`
      : null;
  const videoPosterSrc =
    post?.thumbnailUrl &&
    isSafeHttpUrl(post.thumbnailUrl) &&
    !isVideoMediaUrl(post.thumbnailUrl) &&
    !isCdnUrlExpired(post.thumbnailUrl)
      ? `/api/proxy-image?url=${encodeURIComponent(post.thumbnailUrl)}`
      : undefined;
  const playableVideoSrc = cachedVideoUrl || (!videoLoadError ? remoteVideoSrc : null);

  // Auto-resolve a fresh playable MP4 URL when opening a Reel whose mediaUrl is missing, expired, or failed
  useEffect(() => {
    if (!post || !isOnline || !isVideo || cachedVideoUrl) return;
    if (remoteVideoSrc && !videoLoadError) return;
    if (!isSafeHttpUrl(post.postUrl)) return;
    const attemptKey = `${post.id}:${videoLoadError ? 'retry' : 'init'}`;
    if (autoResolveAttemptedRef.current.has(attemptKey)) return;
    autoResolveAttemptedRef.current.add(attemptKey);

    let active = true;
    setResolvingVideo(true);
    fetch('/api/fetch-post', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: post.postUrl, forceRefresh: videoLoadError }),
    })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (!active || !data?.success) return;
        const freshUrl =
          typeof data.mediaUrl === 'string' && isSafeHttpUrl(data.mediaUrl) && isVideoMediaUrl(data.mediaUrl)
            ? data.mediaUrl
            : null;
        if (freshUrl) {
          setVideoLoadError(false);
          setLiveVideoUrl(freshUrl);
          onUpdatePost({
            ...post,
            mediaUrl: freshUrl,
            thumbnailUrl:
              typeof data.thumbnailUrl === 'string' && !isVideoMediaUrl(data.thumbnailUrl)
                ? data.thumbnailUrl
                : post.thumbnailUrl,
            videoDurationSec:
              typeof data.videoDurationSec === 'number' && data.videoDurationSec > 0
                ? data.videoDurationSec
                : post.videoDurationSec,
          });
        }
      })
      .catch(() => {
        // Keep poster + manual Load Reel button
      })
      .finally(() => {
        if (active) setResolvingVideo(false);
      });
    return () => {
      active = false;
      setResolvingVideo(false);
    };
  }, [post?.id, isOnline, isVideo, cachedVideoUrl, remoteVideoSrc, videoLoadError]);

  // Gracefully fall back to muted playback if the browser blocks unmuted autoplay
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !playableVideoSrc) return;
    let cancelled = false;
    const tryPlay = () => {
      const p = vid.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err: any) => {
          if (cancelled) return;
          if (err?.name === 'NotAllowedError' && !vid.muted) {
            setAutoplayMutedFallback(true);
            vid.muted = true;
            vid.play().catch(() => {});
          }
        });
      }
    };
    tryPlay();
    return () => {
      cancelled = true;
    };
  }, [playableVideoSrc]);

  const handleToggleCollection = (colId: string) => {
    if (!post) return;
    const current = post.collectionIds || [];
    const next = current.includes(colId)
      ? current.filter(id => id !== colId)
      : [...current, colId];
    onUpdatePost({ ...post, collectionIds: next });
  };

  const handleSaveNotes = () => {
    if (!post || (post.notes || '') === notesDraft) return;
    onUpdatePost({ ...post, notes: notesDraft.trim() || undefined });
  };

  const handleSwipeStart = (clientX: number) => {
    pointerStartXRef.current = clientX;
  };

  const handleSwipeEnd = (clientX: number) => {
    const startX = pointerStartXRef.current;
    pointerStartXRef.current = null;
    if (startX === null || zoomScale > 1.02) return;
    // Left-edge swipe is dedicated to closing the lightbox
    if (startX <= 40) return;
    const dx = clientX - startX;
    if (Math.abs(dx) > 48) {
      if (dx < 0) {
        setSlideDir(1);
        if (slides.length > 1 && activeSlide < slides.length - 1) {
          setActiveSlide(prev => prev + 1);
        } else if (onNextPost) {
          onNextPost();
        } else if (slides.length > 1) {
          setActiveSlide(0);
        }
      } else {
        setSlideDir(-1);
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

  const statusLabel = post ? getFriendlyMediaStatusLabel(post.mediaStatus) : '';
  const dateLabel = post
    ? post.originalTimestamp
      ? new Date(post.originalTimestamp).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      : new Date(post.importedAt || post.createdAt).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
    : '';

  return (
    <AnimatePresence>
      {post && (
    <motion.div
      key="lightbox-root"
      variants={lightboxBackdropVariants}
      initial="hidden"
      animate="visible"
      exit="exit"
      className="fixed inset-0 h-[100dvh] z-50 flex flex-col lg:flex-row overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`Post by @${creatorHandle}`}
      onClick={onClose}
      onTouchStart={e => {
        if (e.touches.length === 2) {
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          pinchStartDistRef.current = Math.hypot(dx, dy);
          return;
        }
        viewerSwipe.handlers.onTouchStart(e);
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
        viewerSwipe.handlers.onTouchMove(e);
      }}
      onTouchEnd={e => {
        if (e.touches.length < 2) pinchStartDistRef.current = null;
        viewerSwipe.handlers.onTouchEnd();
      }}
      onTouchCancel={viewerSwipe.handlers.onTouchCancel}
    >
      {/* Live drag-synced ambient color-tinted backdrop */}
      <motion.div
        aria-hidden="true"
        style={{
          opacity: dragBackdropOpacity,
          background: ambientRgb
            ? `radial-gradient(ellipse at center, rgba(${ambientRgb}, 0.38) 0%, rgba(10, 12, 16, 0.94) 68%, rgba(6, 7, 10, 0.97) 100%)`
            : 'rgba(8, 9, 12, 0.93)',
        }}
        className="absolute inset-0 backdrop-blur-md pointer-events-none transition-[background] duration-500"
      />
      {/* Subtle left-edge swipe-to-close affordance on mobile */}
      <div
        aria-hidden="true"
        className="lg:hidden fixed left-1 top-1/2 -translate-y-1/2 w-1 h-14 rounded-full bg-white/25 pointer-events-none z-30"
      />
      {/* Full-Bleed Immersive Media Stage */}
      <motion.div
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, x: '18%', scale: 0.92 }}
        transition={SPRING_DRAWER}
        className="relative z-10 flex-1 flex flex-col min-w-0 min-h-0"
        onClick={e => e.stopPropagation()}
      >
        <motion.div
          style={{
            x: viewerSwipe.x,
            y: viewerSwipe.y,
            scale: mediaDragScale,
          }}
          className="relative flex-1 flex flex-col min-w-0 min-h-0 will-change-transform"
        >
        {/* Floating Translucent Top Controls */}
        <div className="absolute inset-x-0 top-0 z-20 pt-safe px-3 sm:px-5 py-3 flex items-center justify-between gap-2 pointer-events-none">
          <div className="flex items-center gap-2 pointer-events-auto">
            <motion.button
              type="button"
              whileTap={{ scale: 0.88 }}
              whileHover={{ scale: 1.06 }}
              transition={SPRING_SNAPPY}
              onClick={onClose}
              aria-label="Close viewer"
              className="w-11 h-11 sm:w-10 sm:h-10 rounded-full bg-white/12 hover:bg-white/22 backdrop-blur-sm border border-white/18 text-white flex items-center justify-center transition-colors"
            >
              <X className="w-5 h-5" />
            </motion.button>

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
              className="flex w-11 h-11 sm:w-10 sm:h-10 rounded-full bg-white/12 hover:bg-white/22 backdrop-blur-sm border border-white/18 text-white items-center justify-center transition-colors active:scale-95"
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
          className={`flex-1 flex items-center justify-center relative overflow-hidden select-none touch-pan-y px-2 sm:px-14 pt-16 pb-10 lg:py-16 min-h-[42vh] ${
            zoomScale > 1.02 ? 'cursor-grab active:cursor-grabbing' : ''
          }`}
          onWheel={e => {
            if (playableVideoSrc) return;
            if (!e.ctrlKey && Math.abs(e.deltaY) < 4) return;
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.25 : -0.25;
            setZoomScale(prev => {
              const next = Math.max(1, Math.min(4, Number((prev + delta).toFixed(2))));
              if (next === 1) setPanOffset({ x: 0, y: 0 });
              return next;
            });
          }}
          onTouchStart={e => {
            if (e.touches.length === 1) {
              handleSwipeStart(e.touches[0]?.clientX ?? 0);
            }
          }}
          onTouchEnd={e => {
            handleSwipeEnd(e.changedTouches[0]?.clientX ?? 0);
          }}
          onDoubleClick={() => {
            setZoomScale(s => {
              const next = s > 1 ? 1 : 2;
              if (next === 1) setPanOffset({ x: 0, y: 0 });
              return next;
            });
          }}
          onPointerDown={e => {
            if (e.pointerType === 'mouse' && zoomScale > 1.02) {
              panDragRef.current = { x: e.clientX, y: e.clientY, ox: panOffset.x, oy: panOffset.y };
              return;
            }
            if (e.pointerType === 'mouse') handleSwipeStart(e.clientX);
          }}
          onPointerMove={e => {
            if (!panDragRef.current || zoomScale <= 1.02) return;
            setPanOffset({
              x: panDragRef.current.ox + (e.clientX - panDragRef.current.x),
              y: panDragRef.current.oy + (e.clientY - panDragRef.current.y),
            });
          }}
          onPointerUp={e => {
            if (panDragRef.current) {
              panDragRef.current = null;
              return;
            }
            if (e.pointerType === 'mouse') handleSwipeEnd(e.clientX);
          }}
          onClick={e => {
            if (e.target === e.currentTarget && zoomScale <= 1.02) onClose();
          }}
        >
          {/* Peeking Previous Post Edge Card (Wide Desktop) */}
          {prevPostPreview && onPrevPost && (
            <button
              type="button"
              onClick={onPrevPost}
              aria-label={`Preview previous post by @${prevPostPreview.creatorUsername}`}
              className="hidden xl:block absolute -left-8 top-1/2 -translate-y-1/2 w-24 h-44 rounded-[14px] overflow-hidden opacity-25 hover:opacity-55 transition-all hover:-translate-x-0 hover:left-2 border border-white/15 shadow-xl z-10"
            >
              <ThumbImg
                postId={prevPostPreview.id}
                src={getPostDisplayUrl(prevPostPreview)}
                alt=""
                preferThumb
                className="w-full h-full object-cover"
              />
            </button>
          )}
          {/* Peeking Next Post Edge Card (Wide Desktop) */}
          {nextPostPreview && onNextPost && (
            <button
              type="button"
              onClick={onNextPost}
              aria-label={`Preview next post by @${nextPostPreview.creatorUsername}`}
              className="hidden xl:block absolute -right-8 top-1/2 -translate-y-1/2 w-24 h-44 rounded-[14px] overflow-hidden opacity-25 hover:opacity-55 transition-all hover:right-2 border border-white/15 shadow-xl z-10"
            >
              <ThumbImg
                postId={nextPostPreview.id}
                src={getPostDisplayUrl(nextPostPreview)}
                alt=""
                preferThumb
                className="w-full h-full object-cover"
              />
            </button>
          )}
          {playableVideoSrc ? (
            <div className="relative flex flex-col items-center gap-2 max-w-full">
              <video
                ref={videoRef}
                key={playableVideoSrc}
                src={playableVideoSrc}
                poster={videoPosterSrc}
                preload="auto"
                controls
                autoPlay
                playsInline
                loop={!autoAdvanceVideos}
                muted={isMuted || autoplayMutedFallback}
                onLoadedMetadata={e => {
                  const v = e.currentTarget;
                  const saved = loadResumeTime(post.id);
                  if (saved > 2 && saved < (v.duration || 0) - 2) {
                    v.currentTime = saved;
                  }
                }}
                onTimeUpdate={e => {
                  const v = e.currentTarget;
                  if (Math.floor(v.currentTime) % 3 === 0) {
                    saveResumeTime(post.id, v.currentTime, v.duration);
                  }
                }}
                onEnded={() => {
                  saveResumeTime(post.id, 0, 20);
                  if (autoAdvanceVideos && onNextPost) {
                    onNextPost();
                  }
                }}
                onError={() => {
                  if (!cachedVideoUrl) setVideoLoadError(true);
                }}
                className={`max-w-full w-auto h-auto rounded-[12px] object-contain shadow-2xl bg-black ${
                  drawerOpen ? 'max-h-[46dvh] lg:max-h-[82dvh]' : 'max-h-[78dvh] lg:max-h-[84dvh]'
                }`}
              />
              <div className="flex items-center gap-1.5 text-[11px] font-mono text-white/85">
                <button
                  type="button"
                  onClick={() => {
                    const currentlyMuted = isMuted || autoplayMutedFallback;
                    const nextMuted = !currentlyMuted;
                    setAutoplayMutedFallback(false);
                    setIsMuted(nextMuted);
                    onVideoPrefsChange?.({ videoMutedDefault: nextMuted });
                    try {
                      localStorage.setItem('instasorter_vid_muted', String(nextMuted));
                    } catch {
                      // ignore
                    }
                  }}
                  className="px-2.5 py-1 rounded-full bg-white/12 hover:bg-white/22 flex items-center gap-1"
                >
                  {isMuted || autoplayMutedFallback ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  <span>{isMuted || autoplayMutedFallback ? 'Muted' : 'Sound'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const idx = SPEED_OPTIONS.indexOf(playbackRate);
                    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
                    setPlaybackRate(next);
                    onVideoPrefsChange?.({ videoPlaybackRate: next });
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
                {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                  <button
                    type="button"
                    aria-label="Picture in Picture"
                    title="Picture in Picture (P)"
                    onClick={() => {
                      const vid = videoRef.current;
                      if (!vid) return;
                      if (document.pictureInPictureElement) {
                        void document.exitPictureInPicture().catch(() => {});
                      } else {
                        void vid.requestPictureInPicture().catch(() => {});
                      }
                    }}
                    className="px-2 py-1 rounded-full bg-white/12 hover:bg-white/22 flex items-center"
                  >
                    <PictureInPicture2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ) : (
            <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={isCarousel ? currentSlide.cacheKey : post.id}
              initial={{ opacity: 0, x: slideDir * 36, scale: 0.94 }}
              animate={{
                opacity: 1,
                x: zoomScale > 1 ? panOffset.x : 0,
                y: zoomScale > 1 ? panOffset.y : 0,
                scale: zoomScale > 1 ? zoomScale : 1,
              }}
              exit={{ opacity: 0, x: slideDir * -36, scale: 0.94 }}
              transition={zoomScale > 1 && panDragRef.current ? { duration: 0 } : SPRING_SOFT}
              className={`relative max-w-full flex items-center justify-center will-change-transform ${
                drawerOpen ? 'max-h-[50dvh] lg:max-h-[86dvh]' : 'max-h-[82dvh] lg:max-h-[88dvh]'
              }`}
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
                      onClick={() => {
                        setVideoLoadError(false);
                        setLiveVideoUrl(null);
                        autoResolveAttemptedRef.current.delete(`${post.id}:init`);
                        autoResolveAttemptedRef.current.delete(`${post.id}:retry`);
                        if (isVideo) {
                          mediaPipeline.cacheVideoNow(post);
                          onUpdatePost({
                            ...post,
                            mediaStatus: 'pending',
                            thumbnailStatus: 'queued',
                            mediaError: undefined,
                          });
                        } else {
                          onRetryMedia(post);
                        }
                      }}
                      disabled={isFetching || resolvingVideo}
                      className="px-4 py-2.5 rounded-full bg-black/65 backdrop-blur-sm border border-white/25 text-white text-xs font-semibold flex items-center gap-2 hover:bg-black/80"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      <span>{resolvingVideo || isFetching ? 'Loading Reel...' : 'Load Reel Video'}</span>
                    </button>
                  ) : (
                    <div className="w-12 h-12 rounded-full bg-black/55 backdrop-blur-sm border border-white/25 flex items-center justify-center text-white">
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </div>
                  )}
                </div>
              )}
            </motion.div>
            </AnimatePresence>
          )}

          {/* Left Navigation Arrow (Carousel slide or previous post) */}
          {((isCarousel && slides.length > 1) || onPrevPost) && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.88 }}
              whileHover={{ scale: 1.08 }}
              transition={SPRING_SNAPPY}
              onClick={() => {
                setSlideDir(-1);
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
            </motion.button>
          )}

          {/* Right Navigation Arrow (Carousel slide or next post) */}
          {((isCarousel && slides.length > 1) || onNextPost) && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.88 }}
              whileHover={{ scale: 1.08 }}
              transition={SPRING_SNAPPY}
              onClick={() => {
                setSlideDir(1);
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
            </motion.button>
          )}

          {/* Carousel Filmstrip Thumbnail Strip */}
          {isCarousel && slides.length > 1 && (
            <div data-swipe-ignore="true" className="absolute bottom-7 lg:bottom-9 left-1/2 -translate-x-1/2 max-w-[calc(100%-24px)] overflow-x-auto no-scrollbar flex items-center gap-1.5 px-2 py-1.5 rounded-[14px] bg-black/55 backdrop-blur-sm border border-white/14">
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

          {/* Subtle Desktop Zoom + Shortcut Hint Strip */}
          <div className="hidden lg:flex items-center gap-3 absolute bottom-2 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/45 backdrop-blur-sm border border-white/10 text-[10.5px] font-mono text-white/60 whitespace-nowrap">
            <span>J/K next/prev</span>
            <span>F favorite</span>
            <span>C collect</span>
            <span>←/→ slide</span>
            {!playableVideoSrc && (
              <span className="inline-flex items-center gap-1 pl-1.5 border-l border-white/15">
                <button
                  type="button"
                  onClick={() =>
                    setZoomScale(s => {
                      const next = Math.max(1, Number((s - 0.5).toFixed(2)));
                      if (next === 1) setPanOffset({ x: 0, y: 0 });
                      return next;
                    })
                  }
                  aria-label="Zoom out"
                  className="hover:text-white"
                >
                  <ZoomOut className="w-3 h-3" />
                </button>
                <span className="tabular-nums min-w-[30px] text-center">{Math.round(zoomScale * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setZoomScale(s => Math.min(4, Number((s + 0.5).toFixed(2))))}
                  aria-label="Zoom in"
                  className="hover:text-white"
                >
                  <ZoomIn className="w-3 h-3" />
                </button>
                {zoomScale > 1.02 && (
                  <button
                    type="button"
                    onClick={() => {
                      setZoomScale(1);
                      setPanOffset({ x: 0, y: 0 });
                    }}
                    aria-label="Reset zoom"
                    className="hover:text-white ml-0.5"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
              </span>
            )}
          </div>
        </div>
        </motion.div>
      </motion.div>

      {/* Collapsible Translucent Glass Detail Drawer (Right on desktop, swipeable bottom sheet on mobile) */}
      <AnimatePresence initial={false}>
      {drawerOpen && (
      <motion.aside
        key="lightbox-detail-drawer"
        initial={{ opacity: 0, x: 24, y: 24 }}
        animate={{ opacity: 1, x: 0, y: 0 }}
        exit={{ opacity: 0, x: 32, y: 28 }}
        transition={SPRING_SHEET}
        className="relative z-10 w-full lg:w-[360px] lg:shrink-0 flex flex-col max-h-[62dvh] lg:max-h-none"
        onClick={e => e.stopPropagation()}
        {...drawerSwipe.handlers}
      >
        <motion.div
          className="w-full flex-1 min-h-0 border-t lg:border-t-0 lg:border-l rounded-t-[26px] lg:rounded-none flex flex-col pb-safe will-change-transform"
          style={{
            x: drawerSwipe.x,
            y: drawerSwipe.y,
            backgroundColor: 'rgba(18, 21, 29, 0.9)',
            backdropFilter: 'saturate(150%) blur(18px)',
            WebkitBackdropFilter: 'saturate(150%) blur(18px)',
            borderColor: 'rgba(255, 255, 255, 0.14)',
            color: '#f4f6fa',
          }}
        >
        {/* Mobile grabber bar */}
        <div className="lg:hidden flex justify-center pt-2.5 pb-0.5 shrink-0 cursor-grab active:cursor-grabbing">
          <div className="w-9 h-1 rounded-full bg-white/30" />
        </div>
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
            <motion.button
              type="button"
              whileTap={{ scale: 0.88 }}
              whileHover={{ scale: 1.04 }}
              transition={SPRING_SNAPPY}
              onClick={() => {
                if (!post.isFavorite) setHeartBounceKey(k => k + 1);
                onUpdatePost({ ...post, isFavorite: !post.isFavorite });
              }}
              className="relative px-3 min-h-[44px] sm:min-h-0 sm:h-9 rounded-full hover:bg-white/10 flex items-center gap-1.5 text-xs font-medium"
              style={{ color: post.isFavorite ? '#ff4558' : '#e5e9f2' }}
            >
              <motion.span
                key={heartBounceKey}
                initial={heartBounceKey > 0 && post.isFavorite ? { scale: 0.6 } : false}
                animate={{ scale: 1 }}
                transition={SPRING_BOUNCE}
                className="inline-flex"
              >
                <Heart className={`w-4 h-4 ${post.isFavorite ? 'fill-current' : ''}`} />
              </motion.span>
              <span>{post.isFavorite ? 'Favorited' : 'Favorite'}</span>
            </motion.button>

            {safeExternalUrl && (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 min-h-[44px] sm:min-h-0 sm:h-9 rounded-full hover:bg-white/10 flex items-center gap-1.5 text-xs font-medium text-white/85"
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
              className="px-3 min-h-[44px] sm:min-h-0 sm:h-9 rounded-full hover:bg-white/10 flex items-center gap-1.5 text-xs font-medium"
              style={{ color: (post.collectionIds?.length || 0) > 0 ? '#7ab0ff' : '#e5e9f2' }}
            >
              <Bookmark
                className={`w-4 h-4 ${(post.collectionIds?.length || 0) > 0 ? 'fill-current' : ''}`}
              />
              <span>Collect</span>
            </button>

            <AnimatePresence>
            {showCollectionMenu && (
              <motion.div
                key="lightbox-col-popover"
                variants={popoverVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="absolute right-0 top-full mt-1.5 w-56 max-w-[calc(100vw-24px)] rounded-2xl py-1.5 z-30 border origin-top-right"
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
                          className="w-full px-3.5 min-h-[44px] sm:min-h-[40px] py-2 text-left text-xs hover:bg-white/10 flex items-center justify-between gap-2 text-white"
                        >
                          <span className="truncate font-medium">{col.name}</span>
                          {inCol && <Check className="w-4 h-4 shrink-0 text-[#7ab0ff]" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </motion.div>
            )}
            </AnimatePresence>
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
            {editingNote ? (
              <MarkdownNoteEditor
                inputRef={noteRef}
                value={notesDraft}
                onChange={setNotesDraft}
                onSave={() => {
                  handleSaveNotes();
                  setEditingNote(false);
                }}
                onCancel={() => {
                  setNotesDraft(post.notes || '');
                  setEditingNote(false);
                }}
                darkSurface
                rows={3}
              />
            ) : post.notes ? (
              <div
                onClick={() => setEditingNote(true)}
                className="rounded-[12px] px-3 py-2.5 bg-white/6 border border-white/10 text-white/90 cursor-text"
              >
                <MarkdownNote text={post.notes} />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingNote(true)}
                className="w-full text-left rounded-[12px] px-3 py-2 bg-white/5 border border-white/10 text-xs text-white/45 hover:text-white/75"
              >
                Add a note with formatting, checklists, or links…
              </button>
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
                const text = [post.caption?.trim(), post.postUrl].filter(Boolean).join('\n\n');
                void navigator.clipboard?.writeText(text);
                onNotify?.('Copied caption + link');
              }}
              className="px-3 py-1.5 rounded-full bg-white/8 hover:bg-white/16 border border-white/12 text-xs font-medium text-white/85 flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Caption + link</span>
            </button>

            {!isVideo && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
                      onNotify?.('Image copy not supported in this browser');
                      return;
                    }
                    const entry = await localDb.getMediaBlob(currentSlide.cacheKey);
                    let blob: Blob | null = entry && entry.mediaKind !== 'video' ? entry.blob : null;
                    if (!blob && currentSlide.url) {
                      const res = await fetch(`/api/proxy-image?url=${encodeURIComponent(currentSlide.url)}`);
                      if (res.ok) blob = await res.blob();
                    }
                    if (!blob) {
                      onNotify?.('No image cached to copy yet');
                      return;
                    }
                    let pngBlob: Blob = blob;
                    if (blob.type !== 'image/png') {
                      const bm = await createImageBitmap(blob);
                      const canvas = document.createElement('canvas');
                      canvas.width = bm.width;
                      canvas.height = bm.height;
                      canvas.getContext('2d')?.drawImage(bm, 0, 0);
                      bm.close?.();
                      pngBlob = await new Promise<Blob>((resolve, reject) =>
                        canvas.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/png')
                      );
                    }
                    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
                    onNotify?.('Copied image to clipboard');
                  } catch {
                    onNotify?.('Could not copy image');
                  }
                }}
                className="px-3 py-1.5 rounded-full bg-white/8 hover:bg-white/16 border border-white/12 text-xs font-medium text-white/85 flex items-center gap-1.5"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Copy image</span>
              </button>
            )}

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
                const res = await downloadPostMediaToDevice(post, liveVideoUrl || currentSlide.url || primaryUrl);
                onNotify?.(res.message);
              }}
              className="px-3 py-1.5 rounded-full bg-white/8 hover:bg-white/16 border border-white/12 text-xs font-medium text-white/85 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isVideo ? 'Save MP4' : 'Download'}</span>
            </button>

            {isCarousel && slides.length > 1 && (
              <button
                type="button"
                onClick={async () => {
                  onNotify?.('Bundling carousel slides…');
                  const res = await downloadCarouselZipToDevice(
                    post,
                    slides.map(s => ({
                      url: s.url,
                      cacheKey: s.cacheKey,
                      type: s.type === 'video' ? 'video' : 'image',
                    }))
                  );
                  onNotify?.(res.message);
                }}
                className="px-3 py-1.5 rounded-full bg-white/8 hover:bg-white/16 border border-white/12 text-xs font-medium text-white/85 flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>All ZIP</span>
              </button>
            )}

            {isCarousel && isOnline && (
              <button
                type="button"
                onClick={async () => {
                  onNotify?.(
                    activeSlide > 0
                      ? `Retrying slide ${activeSlide + 1}…`
                      : 'Retrying missing carousel slides…'
                  );
                  if (activeSlide > 0) {
                    const ok = await mediaPipeline.prioritizeSlide(post.id, activeSlide);
                    onNotify?.(ok ? `Slide ${activeSlide + 1} updated` : 'Could not fetch this slide yet');
                  } else {
                    const count = await mediaPipeline.retryFailedSlides(post.id);
                    onNotify?.(count > 0 ? `Retrying ${count} slide(s)…` : 'All slides look up to date');
                  }
                }}
                className="px-3 py-1.5 rounded-full bg-white/8 hover:bg-white/16 border border-white/12 text-xs font-medium text-white/85 flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{activeSlide > 0 ? `Retry slide ${activeSlide + 1}` : 'Retry slides'}</span>
              </button>
            )}

            {!isVideo && (
              <button
                type="button"
                onClick={async () => {
                  const entry = await localDb.getMediaBlob(currentSlide.cacheKey);
                  if (!entry?.blob) {
                    onNotify?.('Save the image offline first to scan text.');
                    return;
                  }
                  const text = await extractTextWithNativeOcr(entry.blob);
                  if (text) {
                    onUpdatePost({ ...post, ocrText: text });
                    onNotify?.('Image text indexed for search.');
                  } else {
                    onNotify?.('No readable text detected (or OCR is unavailable in this browser).');
                  }
                }}
                className="px-3 py-1.5 rounded-full bg-white/8 hover:bg-white/16 border border-white/12 text-xs font-medium text-white/85 flex items-center gap-1.5"
              >
                <ScanText className="w-3.5 h-3.5" />
                <span>{post.ocrText ? 'Re-scan text' : 'Scan text'}</span>
              </button>
            )}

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
        </motion.div>
      </motion.aside>
      )}
      </AnimatePresence>
    </motion.div>
      )}
    </AnimatePresence>
  );
};
