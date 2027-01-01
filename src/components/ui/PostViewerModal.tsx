import React, { useState, useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Collection, Post } from '../../types';
import { InstagramImage } from './InstagramImage';
import { CreatorAvatar } from './CreatorAvatar';
import {
  SPRING_BOUNCE,
  SPRING_SNAPPY,
  SPRING_SOFT,
  EASE_EXIT,
  collapseVariants,
  directionalPostVariants,
  lightboxBackdropVariants,
  popoverVariants,
} from '../../utils/motion';
import { HighlightedText } from './HighlightedText';
import { PostTemplateCard } from './PostTemplateCard';
import { localDb } from '../../storage/indexedDbStore';
import { mediaPipeline } from '../../media/mediaPipeline';
import {
  extractCdnExpiryMs,
  formatBytes,
  getPostDisplayUrl,
  isCdnUrlExpired,
  isPostCarousel,
  isPostDeleted,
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
  Copy,
  Link2,
  Pin,
  Volume2,
  VolumeX,
  PictureInPicture2,
  ScanText,
  Image as ImageIcon,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  ArrowLeft,
  Puzzle,
} from 'lucide-react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import {
  playVideoWithSessionAudio,
  useSessionVideoAudio,
} from '../../hooks/useSessionVideoAudio';
import { MarkdownNote, MarkdownNoteEditor } from './MarkdownNote';
import { formatPostAsMarkdown } from '../../utils/exportLibrary';
import { downloadCarouselZipToDevice, downloadPostMediaToDevice } from '../../utils/downloadMedia';
import { extractTextWithNativeOcr } from '../../utils/thumbGenerator';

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
  onDeletePost?: (id: string) => void;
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
  autoAdvanceVideos?: boolean;
  onVideoPrefsChange?: (prefs: { videoMutedDefault?: boolean; videoPlaybackRate?: number }) => void;
  allTags?: string[];
  allCreators?: string[];
  helperConnected?: boolean;
  onRecaptureWithHelper?: (post: Post, force?: boolean) => void;
  onMarkReelUnplayable?: (post: Post, options?: { clearCachedBlob?: boolean; triggerHelper?: boolean }) => void;
}

export const PostViewerModal: React.FC<PostViewerModalProps> = ({
  post,
  collections,
  onClose,
  onUpdatePost,
  onDeletePost,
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
  autoAdvanceVideos = false,
  onVideoPrefsChange,
  allTags = [],
  allCreators = [],
  helperConnected = false,
  onRecaptureWithHelper,
  onMarkReelUnplayable,
}) => {
  const isOnline = useOnlineStatus();
  const [activeSlide, setActiveSlide] = useState(0);
  const [cachedVideoUrl, setCachedVideoUrl] = useState<string | null>(null);
  const [cachedPosterUrl, setCachedPosterUrl] = useState<string | null>(null);
  const [showCollectionMenu, setShowCollectionMenu] = useState(false);
  const [showColPickerInline, setShowColPickerInline] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');
  const [editingNote, setEditingNote] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [editingCreator, setEditingCreator] = useState(false);
  const [creatorDraft, setCreatorDraft] = useState('');
  const [showDiag, setShowDiag] = useState(false);
  const [heartBounceKey, setHeartBounceKey] = useState(0);
  const [doubleTapHeartKey, setDoubleTapHeartKey] = useState(0);
  const [zoomScale, setZoomScale] = useState(1);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [videoLoadError, setVideoLoadError] = useState(false);
  const [liveVideoUrl, setLiveVideoUrl] = useState<string | null>(null);
  const [resolvingVideo, setResolvingVideo] = useState(false);
  const [autoplayMutedFallback, setAutoplayMutedFallback] = useState(false);
  const autoResolveAttemptedRef = useRef<Set<string>>(new Set());
  const helperRecaptureAttemptedRef = useRef<Set<string>>(new Set());
  const panDragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [slideDir, setSlideDir] = useState<1 | -1>(1);
  const [postNavDir, setPostNavDir] = useState<1 | -1>(1);
  const [copiedLink, setCopiedLink] = useState(false);
  const [counterBright, setCounterBright] = useState(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const counterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [playbackRate, setPlaybackRate] = useState<number>(() => {
    try {
      return Number(localStorage.getItem('instasorter_vid_rate')) || 1;
    } catch {
      return 1;
    }
  });
  const {
    isMuted,
    volume: sessionVolume,
    setMuted: setSessionMuted,
  } = useSessionVideoAudio();
  const coverInputRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pointerStartXRef = useRef<number | null>(null);
  const pinchStartDistRef = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);

  const primaryUrl = post ? getPostDisplayUrl(post) : '';
  const slides = useMemo(() => {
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
    setShowColPickerInline(false);
    setShowMoreMenu(false);
    setNotesDraft(post.notes || '');
    setEditingNote(false);
    setTagInput('');
    setEditingCreator(false);
    setCreatorDraft((post.creatorUsername || '').replace(/^@/, ''));
    setZoomScale(1);
    setPanOffset({ x: 0, y: 0 });
    setVideoLoadError(false);
    setLiveVideoUrl(null);
    setResolvingVideo(false);
    setAutoplayMutedFallback(false);
    setCopiedLink(false);
    setCounterBright(true);
    void localDb.touchMediaAccess(post.id);
    if (counterTimerRef.current) clearTimeout(counterTimerRef.current);
    counterTimerRef.current = setTimeout(() => setCounterBright(false), 1800);
    return () => {
      if (counterTimerRef.current) clearTimeout(counterTimerRef.current);
    };
  }, [post?.id]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.playbackRate = playbackRate;
    vid.volume = Math.max(0, Math.min(1, sessionVolume));
    vid.muted = isMuted || autoplayMutedFallback;
  }, [playbackRate, isMuted, sessionVolume, autoplayMutedFallback, cachedVideoUrl, liveVideoUrl, post?.id]);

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
    let createdPosterUrl: string | null = null;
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
      localDb.getMediaBlob(`${post.id}__poster`).then(entry => {
        if (!active) return;
        if (entry && entry.blob && entry.blob.size > 0) {
          createdPosterUrl = URL.createObjectURL(entry.blob);
          setCachedPosterUrl(createdPosterUrl);
        } else {
          setCachedPosterUrl(null);
        }
      });
    } else {
      setCachedVideoUrl(null);
      setCachedPosterUrl(null);
    }
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
      if (createdPosterUrl) URL.revokeObjectURL(createdPosterUrl);
    };
  }, [post?.id, post?.hasVideoCache, post?.hasPosterBlob, post?.mediaStatus, slides, activeSlide, isOnline]);

  useEffect(() => {
    if (!post) return;
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        if (e.key === 'Escape') {
          setEditingNote(false);
          setEditingCreator(false);
        }
        return;
      }
      if (e.key === 'Escape') {
        if (showMoreMenu) setShowMoreMenu(false);
        else if (showCollectionMenu) setShowCollectionMenu(false);
        else onClose();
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
        setShowCollectionMenu(prev => !prev);
        return;
      }
      if (lower === 'e') {
        e.preventDefault();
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
          setSessionMuted(nextMuted);
          onVideoPrefsChange?.({ videoMutedDefault: nextMuted });
          if (!nextMuted) {
            vid.muted = false;
            vid.volume = Math.max(0.05, sessionVolume);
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
  }, [post, slides.length, activeSlide, isMuted, autoplayMutedFallback, playbackRate, showMoreMenu, showCollectionMenu, onClose, onPrevPost, onNextPost, onUpdatePost, onVideoPrefsChange]);

  const isVideo = post ? isPostVideo(post) : false;
  const isCarousel = post ? isPostCarousel(post) : false;
  const currentSlide = slides[activeSlide] || slides[0];
  const safeExternalUrl = post && isSafeHttpUrl(post.postUrl) ? post.postUrl : undefined;
  const creatorHandle = (post?.creatorUsername || 'instagram_user').replace(/^@/, '');
  const isFetching = post ? post.mediaStatus === 'downloading' || post.mediaStatus === 'pending' : false;
  const assignedCollections = post ? collections.filter(c => post.collectionIds?.includes(c.id)) : [];

  const tagSuggestions = useMemo(() => {
    const q = tagInput.replace(/^#+/, '').trim().toLowerCase();
    if (!q || !allTags.length || !post) return [];
    return allTags
      .filter(t => t.toLowerCase().includes(q) && !(post.tags || []).includes(t))
      .slice(0, 6);
  }, [tagInput, allTags, post?.tags]);

  const creatorSuggestions = useMemo(() => {
    const q = creatorDraft.replace(/^@/, '').trim().toLowerCase();
    if (!editingCreator || !allCreators.length) return [];
    return allCreators
      .filter(c => !q || c.toLowerCase().includes(q))
      .slice(0, 6);
  }, [creatorDraft, editingCreator, allCreators]);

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
    cachedPosterUrl ||
    (post?.thumbnailUrl &&
    isSafeHttpUrl(post.thumbnailUrl) &&
    !isVideoMediaUrl(post.thumbnailUrl) &&
    !isCdnUrlExpired(post.thumbnailUrl)
      ? `/api/proxy-image?url=${encodeURIComponent(post.thumbnailUrl)}&w=720&q=78`
      : undefined);
  const playableVideoSrc = cachedVideoUrl || (!videoLoadError ? remoteVideoSrc : null);

  // Auto-resolve a fresh playable MP4 URL when opening a Reel whose mediaUrl is missing, expired, or failed
  useEffect(() => {
    const wantsVideo = Boolean(isVideo || currentSlide?.type === 'video');
    if (!post || isPostDeleted(post) || !isOnline || !wantsVideo || cachedVideoUrl) return;
    if (remoteVideoSrc && !videoLoadError) return;
    if (!isSafeHttpUrl(post.postUrl)) return;
    const attemptKey = `${post.id}:${videoLoadError ? 'retry' : 'init'}`;
    if (autoResolveAttemptedRef.current.has(attemptKey)) return;

    let active = true;
    const controller = new AbortController();
    setResolvingVideo(true);
    fetch('/api/fetch-post', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ url: post.postUrl, forceRefresh: videoLoadError }),
      signal: controller.signal,
    })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (!active) return;
        autoResolveAttemptedRef.current.add(attemptKey);
        if (!data) return;
        const freshUrl =
          data.success &&
          typeof data.mediaUrl === 'string' &&
          isSafeHttpUrl(data.mediaUrl) &&
          isVideoMediaUrl(data.mediaUrl)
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
        } else if (helperConnected && onRecaptureWithHelper && !helperRecaptureAttemptedRef.current.has(post.id)) {
          helperRecaptureAttemptedRef.current.add(post.id);
          onRecaptureWithHelper(post);
        }
      })
      .catch(() => {
        if (!active) return;
        if (helperConnected && onRecaptureWithHelper && !helperRecaptureAttemptedRef.current.has(post.id)) {
          helperRecaptureAttemptedRef.current.add(post.id);
          onRecaptureWithHelper(post);
        }
      })
      .finally(() => {
        if (active) setResolvingVideo(false);
      });
    return () => {
      active = false;
      controller.abort();
      setResolvingVideo(false);
    };
  }, [post?.id, isOnline, isVideo, currentSlide?.type, cachedVideoUrl, remoteVideoSrc, videoLoadError, helperConnected, onRecaptureWithHelper]);

  // Gracefully fall back to muted playback if the browser blocks unmuted autoplay
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !playableVideoSrc) return;
    let cancelled = false;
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
    return () => {
      cancelled = true;
    };
  }, [playableVideoSrc]);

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
    onNotify?.('Custom cover updated');
  };

  const handleToggleCollection = (colId: string) => {
    if (!post) return;
    const current = post.collectionIds || [];
    const next = current.includes(colId)
      ? current.filter(id => id !== colId)
      : [...current, colId];
    onUpdatePost({ ...post, collectionIds: next });
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!post) return;
    const cleaned = tagInput.replace(/^#+/, '').trim().toLowerCase();
    if (!cleaned) return;
    if (!(post.tags || []).includes(cleaned)) {
      onUpdatePost({ ...post, tags: [...(post.tags || []), cleaned] });
    }
    setTagInput('');
  };

  const handleRemoveTag = (tag: string) => {
    if (!post) return;
    onUpdatePost({ ...post, tags: (post.tags || []).filter(t => t !== tag) });
  };

  const saveCreatorHandle = (val?: string) => {
    if (!post) return;
    const cleaned = (val ?? creatorDraft).replace(/^@/, '').trim();
    if (cleaned && cleaned !== post.creatorUsername) {
      onUpdatePost({ ...post, creatorUsername: cleaned });
      onNotify?.(`Creator updated to @${cleaned}`);
    }
    setEditingCreator(false);
  };

  const handleSaveNotes = () => {
    if (!post || (post.notes || '') === notesDraft) return;
    onUpdatePost({ ...post, notes: notesDraft.trim() || undefined });
    onNotify?.('Note saved');
  };

  const handleCopyImage = async () => {
    if (!post) return;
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
  };

  const handleDownloadCurrent = async () => {
    if (!post) return;
    const res = await downloadPostMediaToDevice(
      post,
      liveVideoUrl || currentSlide.url || primaryUrl,
      isCarousel
        ? {
            cacheKey: currentSlide.cacheKey,
            mediaKind: currentSlide.type === 'video' ? 'video' : 'image',
            slideIndex: activeSlide,
          }
        : {
            mediaKind: isVideo ? 'video' : 'image',
            forceVideo: isVideo,
          }
    );
    onNotify?.(res.message);
  };

  const handleToggleFavorite = () => {
    if (!post) return;
    if (!post.isFavorite) setHeartBounceKey(k => k + 1);
    onUpdatePost({ ...post, isFavorite: !post.isFavorite });
  };

  const handleMediaDoubleTap = () => {
    if (!post) return;
    if (!post.isFavorite) {
      setHeartBounceKey(k => k + 1);
      onUpdatePost({ ...post, isFavorite: true });
    }
    setDoubleTapHeartKey(k => k + 1);
  };

  const handleSwipeStart = (clientX: number) => {
    pointerStartXRef.current = clientX;
  };

  const handleSwipeEnd = (clientX: number) => {
    const startX = pointerStartXRef.current;
    pointerStartXRef.current = null;
    if (startX === null || zoomScale > 1.02) return;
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
      ? new Date(post.originalTimestamp < 1e12 ? post.originalTimestamp * 1000 : post.originalTimestamp).toLocaleDateString(
          undefined,
          { month: 'short', day: 'numeric', year: 'numeric' }
        )
      : new Date(post.importedAt || post.createdAt).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
    : '';

  const renderCreatorHeader = (isMobile: boolean) => {
    if (!post) return null;
    return (
      <div
        className={`flex items-center justify-between gap-2.5 shrink-0 border-b ${
          isMobile ? 'px-3 h-[54px] pt-safe sticky top-0 z-20 ios-glass' : 'px-4 h-[60px]'
        }`}
        style={{
          borderColor: 'var(--ios-separator)',
          backgroundColor: isMobile ? undefined : 'var(--ios-surface-solid)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {isMobile && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Back to library"
              className="w-9 h-9 -ml-1 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)] shrink-0"
              style={{ color: 'var(--ios-label)' }}
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          {editingCreator ? (
            <form
              onSubmit={e => {
                e.preventDefault();
                saveCreatorHandle();
              }}
              className="relative flex items-center gap-1 flex-1 min-w-0"
            >
              <span className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>@</span>
              <input
                type="text"
                autoFocus
                value={creatorDraft}
                onChange={e => setCreatorDraft(e.target.value)}
                onBlur={() => window.setTimeout(() => saveCreatorHandle(), 120)}
                aria-label="Edit creator username"
                className="ios-input flex-1 min-w-0 rounded-[8px] px-2 py-1 text-[13px] font-medium"
              />
              {creatorSuggestions.length > 0 && (
                <div
                  className="absolute left-0 right-0 top-full mt-1 rounded-[10px] border py-1 z-50 ios-glass max-h-40 overflow-y-auto"
                  style={{ borderColor: 'var(--ios-separator)', boxShadow: 'var(--ios-shadow-sheet)' }}
                >
                  {creatorSuggestions.map(name => (
                    <button
                      key={name}
                      type="button"
                      onMouseDown={e => {
                        e.preventDefault();
                        saveCreatorHandle(name);
                      }}
                      className="w-full px-3 py-1.5 text-left text-[12px] hover:bg-[var(--ios-fill)] truncate"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      @{name}
                    </button>
                  ))}
                </div>
              )}
            </form>
          ) : (
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => {
                  if (onSelectCreator) {
                    onClose();
                    onSelectCreator(creatorHandle);
                  }
                }}
                className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-80 transition-opacity"
              >
                <CreatorAvatar
                  username={post.creatorUsername || creatorHandle}
                  avatarUrl={post.creatorAvatarUrl}
                  sizeClass="w-8 h-8"
                  textClass="text-[11.5px]"
                />
                <span className="min-w-0">
                  <span
                    className="block text-[13.5px] font-semibold truncate leading-tight"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    {creatorHandle}
                  </span>
                  {(post.creatorFullName || postPositionLabel) && (
                    <span
                      className="block text-[11.5px] truncate leading-tight mt-0.5 tabular-nums"
                      style={{ color: 'var(--ios-tertiary-label)' }}
                    >
                      {post.creatorFullName || postPositionLabel}
                    </span>
                  )}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatorDraft(creatorHandle);
                  setEditingCreator(true);
                }}
                aria-label="Edit creator username"
                title="Edit creator"
                className="w-6 h-6 rounded-md flex items-center justify-center opacity-50 hover:opacity-100 hover:bg-[var(--ios-fill)] shrink-0"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                <Pencil className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 relative">
          {isMobile && postPositionLabel && (
            <span
              className="text-[11px] font-mono tabular-nums mr-1"
              style={{ color: 'var(--ios-tertiary-label)' }}
            >
              {postPositionLabel}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setShowCollectionMenu(false);
              setShowMoreMenu(prev => !prev);
            }}
            aria-label="More post options"
            title="More options"
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
            style={{ color: 'var(--ios-label)' }}
          >
            <MoreHorizontal className="w-5 h-5" />
          </button>

          <AnimatePresence>
            {showMoreMenu && (
              <motion.div
                key={`more-menu-${isMobile ? 'm' : 'd'}`}
                variants={popoverVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="absolute right-0 top-full mt-1.5 w-56 rounded-[14px] py-1.5 z-50 border origin-top-right"
                style={{
                  backgroundColor: 'var(--ios-surface-elevated)',
                  backdropFilter: 'blur(16px)',
                  borderColor: 'var(--ios-separator-strong)',
                  boxShadow: 'var(--ios-shadow-sheet)',
                }}
              >
                {safeExternalUrl && (
                  <a
                    href={safeExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setShowMoreMenu(false)}
                    className="w-full px-3.5 py-2.5 text-left text-[13px] flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    <ExternalLink className="w-4 h-4 shrink-0" />
                    <span>Open on Instagram</span>
                  </a>
                )}
                {isOnline && (
                  <button
                    type="button"
                    disabled={isFetching}
                    onClick={() => {
                      setShowMoreMenu(false);
                      onRetryMedia(post);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-[13px] flex items-center gap-2.5 hover:bg-[var(--ios-fill)] disabled:opacity-45"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    <RefreshCw className={`w-4 h-4 shrink-0 ${isFetching ? 'animate-spin' : ''}`} />
                    <span>Refresh media</span>
                  </button>
                )}
                {isOnline && helperConnected && onRecaptureWithHelper && post.canonicalUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false);
                      onRecaptureWithHelper(post, true);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-[13px] flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    <Puzzle className="w-4 h-4 shrink-0" />
                    <span>Re-capture HD via Helper</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    const text = [post.caption?.trim(), post.postUrl].filter(Boolean).join('\n\n');
                    void navigator.clipboard?.writeText(text);
                    onNotify?.('Copied caption + link');
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-[13px] flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                  style={{ color: 'var(--ios-label)' }}
                >
                  <Copy className="w-4 h-4 shrink-0" />
                  <span>Copy caption &amp; link</span>
                </button>
                {!isVideo && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false);
                      void handleCopyImage();
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-[13px] flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    <ImageIcon className="w-4 h-4 shrink-0" />
                    <span>Copy image</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    const md = formatPostAsMarkdown(post, collections);
                    void navigator.clipboard?.writeText(md);
                    onNotify?.('Copied post as Markdown');
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-[13px] flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                  style={{ color: 'var(--ios-label)' }}
                >
                  <Copy className="w-4 h-4 shrink-0" />
                  <span>Copy as Markdown</span>
                </button>
                {isCarousel && slides.length > 1 && (
                  <button
                    type="button"
                    onClick={async () => {
                      setShowMoreMenu(false);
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
                    className="w-full px-3.5 py-2.5 text-left text-[13px] flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span>Download all slides (ZIP)</span>
                  </button>
                )}
                {isCarousel && isOnline && (
                  <button
                    type="button"
                    onClick={async () => {
                      setShowMoreMenu(false);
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
                    className="w-full px-3.5 py-2.5 text-left text-[13px] flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    <RefreshCw className="w-4 h-4 shrink-0" />
                    <span>{activeSlide > 0 ? `Retry slide ${activeSlide + 1}` : 'Retry missing slides'}</span>
                  </button>
                )}
                {isVideo && !cachedVideoUrl && isOnline && (
                  <button
                    type="button"
                    disabled={isFetching}
                    onClick={() => {
                      setShowMoreMenu(false);
                      mediaPipeline.cacheVideoNow(post);
                      onNotify?.('Downloading Reel video for offline use…');
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-[13px] flex items-center gap-2.5 hover:bg-[var(--ios-fill)] disabled:opacity-45"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span>Save Reel offline</span>
                  </button>
                )}
                {!isVideo && (
                  <button
                    type="button"
                    onClick={async () => {
                      setShowMoreMenu(false);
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
                    className="w-full px-3.5 py-2.5 text-left text-[13px] flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    <ScanText className="w-4 h-4 shrink-0" />
                    <span>{post.ocrText ? 'Re-scan text' : 'Scan image text'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    coverInputRef.current?.click();
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-[13px] flex items-center gap-2.5 hover:bg-[var(--ios-fill)]"
                  style={{ color: 'var(--ios-label)' }}
                >
                  <ImagePlus className="w-4 h-4 shrink-0" />
                  <span>Replace cover image</span>
                </button>
                {onDeletePost && (
                  <>
                    <div className="my-1 border-t" style={{ borderColor: 'var(--ios-separator)' }} />
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        const idToDelete = post.id;
                        onClose();
                        onDeletePost(idToDelete);
                      }}
                      className="w-full px-3.5 py-2.5 text-left text-[13px] flex items-center gap-2.5 hover:bg-[var(--ios-red-tint)] font-medium"
                      style={{ color: 'var(--ios-red)' }}
                    >
                      <Trash2 className="w-4 h-4 shrink-0" />
                      <span>Delete post</span>
                    </button>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    );
  };

  const renderMediaStage = (isMobile: boolean) => {
    if (!post) return null;
    return (
      <div
        className={`relative bg-black flex items-center justify-center overflow-hidden select-none ${
          isMobile
            ? 'w-full min-h-[280px] max-h-[75dvh] aspect-[4/5] touch-pan-y'
            : `flex-1 min-w-0 min-h-0 h-full ${zoomScale > 1.02 ? 'cursor-grab active:cursor-grabbing' : ''}`
        }`}
        onWheel={e => {
          if (isMobile || playableVideoSrc) return;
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
          if (e.touches.length === 2) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            pinchStartDistRef.current = Math.hypot(dx, dy);
            return;
          }
          if (e.touches.length === 1) {
            handleSwipeStart(e.touches[0]?.clientX ?? 0);
          }
        }}
        onTouchMove={e => {
          if (e.touches.length === 2 && pinchStartDistRef.current) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const dist = Math.hypot(dx, dy);
            setZoomScale(Math.max(1, Math.min(3, dist / pinchStartDistRef.current)));
          }
        }}
        onTouchEnd={e => {
          if (e.touches.length < 2) pinchStartDistRef.current = null;
          handleSwipeEnd(e.changedTouches[0]?.clientX ?? 0);
          // Double-tap on touch to favorite like Instagram
          if (!playableVideoSrc && e.changedTouches.length === 1) {
            const now = Date.now();
            if (now - lastTapRef.current < 280) {
              handleMediaDoubleTap();
              lastTapRef.current = 0;
            } else {
              lastTapRef.current = now;
            }
          }
        }}
        onDoubleClick={() => {
          if (playableVideoSrc) return;
          if (isMobile) {
            handleMediaDoubleTap();
          } else {
            handleMediaDoubleTap();
          }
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
      >
        {playableVideoSrc ? (
          <div className="relative w-full h-full flex items-center justify-center bg-black">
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
                if (v.videoWidth === 0 && v.readyState >= 1) {
                  // Stream decoded without any video frames — treat as unplayable and re-fetch
                  if (cachedVideoUrl) {
                    setCachedVideoUrl(null);
                    const shouldTriggerHelper = Boolean(helperConnected && !helperRecaptureAttemptedRef.current.has(post.id));
                    if (shouldTriggerHelper) helperRecaptureAttemptedRef.current.add(post.id);
                    onMarkReelUnplayable?.(post, { clearCachedBlob: true, triggerHelper: shouldTriggerHelper });
                  } else {
                    setVideoLoadError(true);
                  }
                  return;
                }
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
                if (cachedVideoUrl) {
                  setCachedVideoUrl(null);
                  const shouldTriggerHelper = Boolean(helperConnected && !helperRecaptureAttemptedRef.current.has(post.id));
                  if (shouldTriggerHelper) helperRecaptureAttemptedRef.current.add(post.id);
                  onMarkReelUnplayable?.(post, { clearCachedBlob: true, triggerHelper: shouldTriggerHelper });
                } else {
                  setLiveVideoUrl(null);
                  setVideoLoadError(true);
                  const retryKey = `${post.id}:retry`;
                  if (autoResolveAttemptedRef.current.has(retryKey) && helperConnected && onRecaptureWithHelper && !helperRecaptureAttemptedRef.current.has(post.id)) {
                    helperRecaptureAttemptedRef.current.add(post.id);
                    onRecaptureWithHelper(post);
                  }
                }
              }}
              onCanPlay={e => {
                const v = e.currentTarget;
                if (v.paused && !document.hidden) {
                  void playVideoWithSessionAudio(v, {
                    muted: isMuted,
                    volume: sessionVolume,
                    playbackRate,
                  }).then(res => {
                    if (res.mutedFallback) setAutoplayMutedFallback(true);
                  });
                }
              }}
              className="w-full h-full max-h-full object-contain bg-black"
            />
            <div className="absolute top-3 left-3 flex items-center gap-1.5 text-[11px] font-mono text-white/90 z-10">
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  const nextMuted = !(isMuted || autoplayMutedFallback);
                  setAutoplayMutedFallback(false);
                  setSessionMuted(nextMuted);
                  onVideoPrefsChange?.({ videoMutedDefault: nextMuted });
                  const vid = videoRef.current;
                  if (vid) {
                    vid.muted = nextMuted;
                    if (!nextMuted) {
                      vid.volume = Math.max(0.05, sessionVolume);
                      if (vid.paused) vid.play().catch(() => {});
                    }
                  }
                }}
                aria-label={isMuted || autoplayMutedFallback ? 'Unmute all videos' : 'Mute all videos'}
                className="w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-sm flex items-center justify-center"
              >
                {isMuted || autoplayMutedFallback ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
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
                className="h-8 px-2.5 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-sm"
              >
                {playbackRate}×
              </button>
              {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                <button
                  type="button"
                  aria-label="Picture in Picture"
                  onClick={e => {
                    e.stopPropagation();
                    const vid = videoRef.current;
                    if (!vid) return;
                    if (document.pictureInPictureElement) {
                      void document.exitPictureInPicture().catch(() => {});
                    } else {
                      void vid.requestPictureInPicture().catch(() => {});
                    }
                  }}
                  className="w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-sm flex items-center justify-center"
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
              initial={{ opacity: 0, x: slideDir * 28 }}
              animate={{
                opacity: 1,
                x: zoomScale > 1 ? panOffset.x : 0,
                y: zoomScale > 1 ? panOffset.y : 0,
                scale: zoomScale > 1 ? zoomScale : 1,
              }}
              exit={{ opacity: 0, x: slideDir * -28 }}
              transition={zoomScale > 1 && panDragRef.current ? { duration: 0 } : SPRING_SOFT}
              className="relative w-full h-full flex items-center justify-center will-change-transform"
            >
              <InstagramImage
                postId={isVideo && !cachedVideoUrl && post.hasPosterBlob ? `${post.id}__poster` : currentSlide.cacheKey}
                src={currentSlide?.url || primaryUrl}
                alt={post.caption || `Instagram post by @${creatorHandle}`}
                className="w-full h-full"
                fit="contain"
                shortcode={activeSlide === 0 ? post.shortcode : undefined}
                mediaStatus={post.mediaStatus}
                initialWidth={currentSlide.width}
                initialHeight={currentSlide.height}
              />

              {isVideo && !playableVideoSrc && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/20">
                  {isOnline ? (
                    <button
                      type="button"
                      onClick={() => {
                        setVideoLoadError(false);
                        setLiveVideoUrl(null);
                        autoResolveAttemptedRef.current.delete(`${post.id}:init`);
                        autoResolveAttemptedRef.current.delete(`${post.id}:retry`);
                        helperRecaptureAttemptedRef.current.delete(post.id);
                        setResolvingVideo(true);
                        fetch('/api/fetch-post', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          credentials: 'include',
                          body: JSON.stringify({ url: post.postUrl, forceRefresh: true }),
                        })
                          .then(r => (r.ok ? r.json() : null))
                          .then(data => {
                            const freshUrl =
                              data?.success &&
                              typeof data.mediaUrl === 'string' &&
                              isSafeHttpUrl(data.mediaUrl) &&
                              isVideoMediaUrl(data.mediaUrl)
                                ? data.mediaUrl
                                : null;
                            if (freshUrl) {
                              setLiveVideoUrl(freshUrl);
                              onUpdatePost({ ...post, mediaUrl: freshUrl });
                            } else if (helperConnected && onRecaptureWithHelper) {
                              helperRecaptureAttemptedRef.current.add(post.id);
                              onRecaptureWithHelper(post);
                            } else {
                              mediaPipeline.cacheVideoNow(post);
                              onUpdatePost({
                                ...post,
                                mediaStatus: 'pending',
                                thumbnailStatus: 'queued',
                                mediaError: undefined,
                              });
                            }
                          })
                          .catch(() => {
                            if (helperConnected && onRecaptureWithHelper) {
                              helperRecaptureAttemptedRef.current.add(post.id);
                              onRecaptureWithHelper(post);
                            } else {
                              mediaPipeline.cacheVideoNow(post);
                            }
                          })
                          .finally(() => setResolvingVideo(false));
                      }}
                      disabled={isFetching || resolvingVideo}
                      className="px-4 py-2.5 rounded-full bg-black/65 backdrop-blur-sm border border-white/25 text-white text-xs font-semibold flex items-center gap-2 hover:bg-black/80"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      <span>
                        {resolvingVideo || isFetching
                          ? 'Loading Reel…'
                          : videoLoadError
                          ? 'Re-fetch Playable Reel'
                          : 'Load Reel Video'}
                      </span>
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

        {/* Instagram-style double-tap heart burst */}
        <AnimatePresence>
          {doubleTapHeartKey > 0 && (
            <motion.div
              key={doubleTapHeartKey}
              initial={{ opacity: 0, scale: 0.45 }}
              animate={{ opacity: [0, 1, 1, 0], scale: [0.45, 1.15, 1, 1.25] }}
              transition={{ duration: 0.72, times: [0, 0.25, 0.72, 1], ease: 'easeOut' }}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center z-20"
            >
              <Heart className="w-24 h-24 text-white fill-white drop-shadow-[0_6px_24px_rgba(0,0,0,0.45)]" />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Carousel slide counter (top-right inside media, gently dims when idle) */}
        {isCarousel && slides.length > 1 && (
          <motion.div
            key={`slide-counter-${activeSlide}`}
            initial={{ opacity: 0.95, scale: 1.08 }}
            animate={{ opacity: counterBright ? 0.95 : 0.48, scale: 1 }}
            transition={{ duration: 0.28 }}
            className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/60 backdrop-blur-sm text-white text-[11px] font-mono tabular-nums z-10 pointer-events-none"
          >
            {activeSlide + 1}/{slides.length}
          </motion.div>
        )}

        {/* Subtle desktop zoom controls on the bottom-right corner of images */}
        {!isMobile && !playableVideoSrc && (
          <div className="absolute bottom-3 right-3 flex items-center gap-1 px-2 py-1 rounded-full bg-black/55 backdrop-blur-sm text-white/85 text-[10.5px] font-mono z-10 opacity-70 hover:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                setZoomScale(s => {
                  const next = Math.max(1, Number((s - 0.5).toFixed(2)));
                  if (next === 1) setPanOffset({ x: 0, y: 0 });
                  return next;
                });
              }}
              aria-label="Zoom out"
              className="p-0.5 hover:text-white"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="tabular-nums min-w-[30px] text-center">{Math.round(zoomScale * 100)}%</span>
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                setZoomScale(s => Math.min(4, Number((s + 0.5).toFixed(2))));
              }}
              aria-label="Zoom in"
              className="p-0.5 hover:text-white"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            {zoomScale > 1.02 && (
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  setZoomScale(1);
                  setPanOffset({ x: 0, y: 0 });
                }}
                aria-label="Reset zoom"
                className="p-0.5 hover:text-white"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {/* Carousel prev/next arrows directly on the media */}
        {isCarousel && slides.length > 1 && activeSlide > 0 && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.88 }}
            whileHover={{ scale: 1.06, x: -2 }}
            transition={SPRING_SNAPPY}
            onClick={e => {
              e.stopPropagation();
              setSlideDir(-1);
              setActiveSlide(prev => prev - 1);
              setCounterBright(true);
              if (counterTimerRef.current) clearTimeout(counterTimerRef.current);
              counterTimerRef.current = setTimeout(() => setCounterBright(false), 1800);
            }}
            aria-label="Previous slide"
            title="Previous slide"
            className="absolute left-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/85 hover:bg-white text-black flex items-center justify-center shadow-md z-10"
          >
            <ChevronLeft className="w-5 h-5" />
          </motion.button>
        )}
        {isCarousel && slides.length > 1 && activeSlide < slides.length - 1 && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.88 }}
            whileHover={{ scale: 1.06, x: 2 }}
            transition={SPRING_SNAPPY}
            onClick={e => {
              e.stopPropagation();
              setSlideDir(1);
              setActiveSlide(prev => prev + 1);
              setCounterBright(true);
              if (counterTimerRef.current) clearTimeout(counterTimerRef.current);
              counterTimerRef.current = setTimeout(() => setCounterBright(false), 1800);
            }}
            aria-label="Next slide"
            title="Next slide"
            className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/85 hover:bg-white text-black flex items-center justify-center shadow-md z-10"
          >
            <ChevronRight className="w-5 h-5" />
          </motion.button>
        )}

        {/* Carousel dots with sliding window for long carousels */}
        {isCarousel && slides.length > 1 && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 z-10">
            {(() => {
              const maxDots = 7;
              let start = 0;
              let end = slides.length;
              if (slides.length > maxDots) {
                start = Math.max(0, Math.min(activeSlide - Math.floor(maxDots / 2), slides.length - maxDots));
                end = start + maxDots;
              }
              return slides.slice(start, end).map((s, offset) => {
                const idx = start + offset;
                const isActive = idx === activeSlide;
                const isEdge =
                  slides.length > maxDots &&
                  ((offset === 0 && start > 0) || (offset === maxDots - 1 && end < slides.length));
                return (
                  <button
                    key={s.cacheKey}
                    type="button"
                    aria-label={`Go to slide ${idx + 1}`}
                    onClick={e => {
                      e.stopPropagation();
                      setSlideDir(idx > activeSlide ? 1 : -1);
                      setActiveSlide(idx);
                      setCounterBright(true);
                      if (counterTimerRef.current) clearTimeout(counterTimerRef.current);
                      counterTimerRef.current = setTimeout(() => setCounterBright(false), 1800);
                    }}
                    className={`rounded-full transition-all duration-250 ease-out ${
                      isActive
                        ? 'w-4 h-1.5 bg-white shadow'
                        : isEdge
                        ? 'w-1 h-1 bg-white/35'
                        : 'w-1.5 h-1.5 bg-white/50 hover:bg-white/80'
                    }`}
                  />
                );
              });
            })()}
          </div>
        )}
      </div>
    );
  };

  const renderActionRow = (isMobile: boolean) => {
    if (!post) return null;
    return (
      <div
        className={`flex items-center justify-between gap-2 shrink-0 ${
          isMobile ? 'px-3 pt-2.5 pb-1.5' : 'px-3.5 py-2.5 border-t'
        }`}
        style={{
          borderColor: 'var(--ios-separator)',
          backgroundColor: 'var(--ios-surface-solid)',
        }}
      >
        <div className="flex items-center gap-0.5">
          <motion.button
            type="button"
            whileTap={{ scale: 0.84 }}
            whileHover={{ scale: 1.08 }}
            transition={SPRING_SNAPPY}
            onClick={handleToggleFavorite}
            aria-label={post.isFavorite ? 'Remove favorite' : 'Favorite post'}
            title="Favorite (F)"
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
            style={{ color: post.isFavorite ? 'var(--ios-red)' : 'var(--ios-label)' }}
          >
            <motion.span
              key={heartBounceKey}
              initial={heartBounceKey > 0 && post.isFavorite ? { scale: 0.6 } : false}
              animate={{ scale: 1 }}
              transition={SPRING_BOUNCE}
              className="inline-flex"
            >
              <Heart className={`w-[22px] h-[22px] ${post.isFavorite ? 'fill-current' : ''}`} />
            </motion.span>
          </motion.button>

          <button
            type="button"
            onClick={() => void handleDownloadCurrent()}
            aria-label={isVideo ? 'Download Reel MP4' : isCarousel ? 'Download current slide' : 'Download media'}
            title={isVideo ? 'Save MP4' : isCarousel ? 'Save slide' : 'Download'}
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
            style={{ color: 'var(--ios-label)' }}
          >
            <Download className="w-[20px] h-[20px]" />
          </button>

          <button
            type="button"
            onClick={() => {
              const nextPinned = !post.pinnedMedia;
              void localDb.setMediaPinned(post.id, nextPinned);
              onUpdatePost({ ...post, pinnedMedia: nextPinned });
              onNotify?.(nextPinned ? 'Pinned offline preview' : 'Unpinned preview');
            }}
            aria-label={post.pinnedMedia ? 'Unpin offline' : 'Pin offline'}
            title={post.pinnedMedia ? 'Pinned offline' : 'Pin offline'}
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
            style={{ color: post.pinnedMedia ? 'var(--ios-blue)' : 'var(--ios-label)' }}
          >
            <Pin className={`w-[19px] h-[19px] ${post.pinnedMedia ? 'fill-current' : ''}`} />
          </button>

          {safeExternalUrl && (
            <>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(safeExternalUrl);
                    setCopiedLink(true);
                    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
                    copyTimerRef.current = setTimeout(() => setCopiedLink(false), 1500);
                  } catch {
                    onNotify?.('Could not copy link');
                  }
                }}
                aria-label={copiedLink ? 'Link copied' : 'Copy Instagram link'}
                title={copiedLink ? 'Copied!' : 'Copy link'}
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
                style={{ color: copiedLink ? 'var(--ios-green)' : 'var(--ios-label)' }}
              >
                <AnimatePresence mode="wait" initial={false}>
                  {copiedLink ? (
                    <motion.span
                      key="copied-ok"
                      initial={{ scale: 0.4, opacity: 0, rotate: -20 }}
                      animate={{ scale: 1, opacity: 1, rotate: 0 }}
                      exit={{ scale: 0.6, opacity: 0 }}
                      transition={SPRING_BOUNCE}
                      className="inline-flex"
                    >
                      <Check className="w-[19px] h-[19px]" />
                    </motion.span>
                  ) : (
                    <motion.span
                      key="copy-link"
                      initial={{ scale: 0.7, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={{ scale: 0.7, opacity: 0 }}
                      transition={{ duration: 0.12 }}
                      className="inline-flex"
                    >
                      <Link2 className="w-[19px] h-[19px]" />
                    </motion.span>
                  )}
                </AnimatePresence>
              </button>
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open on Instagram"
                title="Open on Instagram"
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
                style={{ color: 'var(--ios-label)' }}
              >
                <ExternalLink className="w-[19px] h-[19px]" />
              </a>
            </>
          )}
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setShowMoreMenu(false);
              setShowCollectionMenu(prev => !prev);
            }}
            aria-label="Save to collection"
            title="Save to collection (C)"
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
            style={{ color: (post.collectionIds?.length || 0) > 0 ? 'var(--ios-blue)' : 'var(--ios-label)' }}
          >
            <Bookmark className={`w-[21px] h-[21px] ${(post.collectionIds?.length || 0) > 0 ? 'fill-current' : ''}`} />
          </button>

          <AnimatePresence>
            {showCollectionMenu && (
              <motion.div
                key={`col-pop-${isMobile ? 'm' : 'd'}`}
                variants={popoverVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className={`absolute right-0 w-56 max-w-[calc(100vw-24px)] rounded-[14px] py-1.5 z-50 border ${
                  isMobile ? 'top-full mt-1.5 origin-top-right' : 'bottom-full mb-2 origin-bottom-right'
                }`}
                style={{
                  backgroundColor: 'var(--ios-surface-elevated)',
                  backdropFilter: 'blur(16px)',
                  borderColor: 'var(--ios-separator-strong)',
                  boxShadow: 'var(--ios-shadow-sheet)',
                }}
              >
                <div
                  className="px-3.5 py-1.5 text-[11.5px] font-semibold border-b"
                  style={{ borderColor: 'var(--ios-separator)', color: 'var(--ios-secondary-label)' }}
                >
                  Save to Collection
                </div>
                <div className="max-h-52 overflow-y-auto">
                  {collections.length === 0 ? (
                    <div className="px-3.5 py-3 text-xs text-center" style={{ color: 'var(--ios-tertiary-label)' }}>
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
                          className="w-full px-3.5 min-h-[42px] py-2 text-left text-[13px] hover:bg-[var(--ios-fill)] flex items-center justify-between gap-2"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <span className="truncate font-medium">{col.name}</span>
                          {inCol && <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-blue)' }} />}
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
    );
  };

  const renderDetailsContent = () => {
    if (!post) return null;
    return (
      <div className="px-4 py-3.5 space-y-4">
        {/* Inline Instagram Caption (@username + caption) */}
        <div className="text-[14px] leading-relaxed whitespace-pre-wrap break-words" style={{ color: 'var(--ios-label)' }}>
          <button
            type="button"
            onClick={() => {
              if (onSelectCreator) {
                onClose();
                onSelectCreator(creatorHandle);
              }
            }}
            className="font-semibold mr-1.5 hover:underline"
          >
            {creatorHandle}
          </button>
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
        </div>

        {/* Unboxed Quiet Metadata Line */}
        <div
          className="flex items-center flex-wrap gap-1.5 text-[12px] tabular-nums"
          style={{ color: 'var(--ios-tertiary-label)' }}
        >
          <span>{dateLabel}</span>
          <span aria-hidden="true">·</span>
          <span>{statusLabel}</span>
          {dimensionsLabel && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{dimensionsLabel}</span>
            </>
          )}
          {post.videoDurationSec ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{post.videoDurationSec}s</span>
            </>
          ) : null}
        </div>

        {isPostDeleted(post) && (
          <div
            className="rounded-[10px] px-3 py-2 text-[12px] border"
            style={{
              backgroundColor: 'var(--ios-fill-secondary)',
              borderColor: 'var(--ios-separator)',
              color: 'var(--ios-secondary-label)',
            }}
          >
            Deleted on Instagram — skipped from future syncs
          </div>
        )}

        {/* Collections */}
        <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--ios-separator)' }}>
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold" style={{ color: 'var(--ios-secondary-label)' }}>
              Collections
            </span>
            <button
              type="button"
              aria-expanded={showColPickerInline}
              onClick={() => setShowColPickerInline(v => !v)}
              className="text-[12px] font-semibold hover:opacity-80"
              style={{ color: 'var(--ios-blue)' }}
            >
              {showColPickerInline ? 'Done' : 'Edit'}
            </button>
          </div>
          {!showColPickerInline && (
            <div className="text-[13px]" style={{ color: assignedCollections.length > 0 ? 'var(--ios-label)' : 'var(--ios-tertiary-label)' }}>
              {assignedCollections.length > 0
                ? assignedCollections.map(c => c.name).join(' · ')
                : 'Unsorted'}
            </div>
          )}
          {showColPickerInline && (
            <div
              className="max-h-44 overflow-y-auto rounded-[10px] border divide-y"
              style={{ borderColor: 'var(--ios-separator)' }}
            >
              {collections.length === 0 ? (
                <div className="px-3 py-3 text-xs text-center" style={{ color: 'var(--ios-tertiary-label)' }}>
                  No collections created yet.
                </div>
              ) : (
                collections.map(col => {
                  const active = post.collectionIds?.includes(col.id);
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => handleToggleCollection(col.id)}
                      className="w-full px-3 py-2 text-left text-[13px] flex items-center justify-between hover:bg-[var(--ios-fill)]"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <span className="truncate">{col.name}</span>
                      {active && <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-blue)' }} />}
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Tags */}
        <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--ios-separator)' }}>
          <span className="block text-[12px] font-semibold" style={{ color: 'var(--ios-secondary-label)' }}>
            Tags
          </span>
          {(post.tags || []).length > 0 && (
            <div className="flex flex-wrap gap-x-2.5 gap-y-1">
              {post.tags.map(tag => (
                <span key={tag} className="inline-flex items-center gap-0.5 text-[13px]">
                  <button
                    type="button"
                    onClick={() => {
                      if (onTagClick) {
                        onClose();
                        onTagClick(tag);
                      }
                    }}
                    className="font-medium hover:underline"
                    style={{ color: 'var(--ios-blue)' }}
                  >
                    #{tag}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    aria-label={`Remove tag ${tag}`}
                    className="opacity-45 hover:opacity-100 p-0.5"
                    style={{ color: 'var(--ios-tertiary-label)' }}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <form onSubmit={handleAddTag} className="relative flex items-center gap-1.5">
            <input
              type="text"
              aria-label="New tag name"
              value={tagInput}
              onChange={e => setTagInput(e.target.value)}
              placeholder="Add a tag…"
              className="ios-input flex-1 rounded-[8px] px-2.5 py-1.5 text-[13px] min-h-[36px]"
            />
            <button
              type="submit"
              aria-label="Add tag"
              className="ios-btn-secondary w-9 h-9 rounded-[8px] flex items-center justify-center shrink-0"
            >
              <Plus className="w-4 h-4" />
            </button>
            {tagSuggestions.length > 0 && (
              <div
                className="absolute left-0 right-10 top-full mt-1 rounded-[10px] border py-1 z-40 ios-glass max-h-36 overflow-y-auto"
                style={{ borderColor: 'var(--ios-separator)', boxShadow: 'var(--ios-shadow-sheet)' }}
              >
                {tagSuggestions.map(s => (
                  <button
                    key={s}
                    type="button"
                    onMouseDown={e => {
                      e.preventDefault();
                      if (!(post.tags || []).includes(s)) {
                        onUpdatePost({ ...post, tags: [...(post.tags || []), s] });
                      }
                      setTagInput('');
                    }}
                    className="w-full px-3 py-1.5 text-left text-[12.5px] hover:bg-[var(--ios-fill)] truncate"
                    style={{ color: 'var(--ios-blue)' }}
                  >
                    #{s}
                  </button>
                ))}
              </div>
            )}
          </form>
        </div>

        {/* Status */}
        <div
          className="pt-3 border-t flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          <label
            htmlFor="post-view-status"
            className="text-[12px] font-semibold"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            Status
          </label>
          <select
            id="post-view-status"
            value={post.actionStatus || 'none'}
            onChange={e =>
              onUpdatePost({
                ...post,
                actionStatus: e.target.value as NonNullable<Post['actionStatus']>,
              })
            }
            className="ios-input rounded-[8px] px-2.5 py-1.5 text-[12.5px] font-medium cursor-pointer"
          >
            {ACTION_STATUS_OPTIONS.map(opt => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* Personal Note (Markdown) */}
        <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--ios-separator)' }}>
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold" style={{ color: 'var(--ios-secondary-label)' }}>
              Note
            </span>
            {!editingNote && (
              <button
                type="button"
                onClick={() => {
                  setEditingNote(true);
                  window.setTimeout(() => noteRef.current?.focus(), 20);
                }}
                className="text-[12px] font-semibold hover:opacity-80"
                style={{ color: 'var(--ios-blue)' }}
              >
                {post.notes ? 'Edit' : 'Add'}
              </button>
            )}
          </div>
          <AnimatePresence mode="wait" initial={false}>
            {editingNote ? (
              <motion.div
                key="note-editor"
                variants={collapseVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="origin-top"
              >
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
                  rows={3}
                />
              </motion.div>
            ) : post.notes ? (
              <motion.div
                key="note-preview"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
                role="button"
                tabIndex={0}
                onClick={() => setEditingNote(true)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setEditingNote(true);
                  }
                }}
                className="rounded-[10px] p-2.5 cursor-text hover:bg-[var(--ios-fill-secondary)] transition-colors text-[13px]"
                style={{ color: 'var(--ios-label)' }}
              >
                <MarkdownNote text={post.notes} />
              </motion.div>
            ) : (
              <motion.button
                key="note-empty"
                type="button"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => {
                  setEditingNote(true);
                  window.setTimeout(() => noteRef.current?.focus(), 20);
                }}
                className="text-[12.5px] hover:underline"
                style={{ color: 'var(--ios-tertiary-label)' }}
              >
                Add a note…
              </motion.button>
            )}
          </AnimatePresence>
        </div>

        <PostTemplateCard post={post} />

        {/* More like this */}
        {relatedPosts.length > 0 && onSelectRelatedPost && (
          <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--ios-separator)' }}>
            <div className="text-[12px] font-semibold" style={{ color: 'var(--ios-secondary-label)' }}>
              More like this
            </div>
            <div className="grid grid-cols-3 gap-1">
              {relatedPosts.slice(0, 6).map(rp => (
                <button
                  key={rp.id}
                  type="button"
                  onClick={() => onSelectRelatedPost(rp)}
                  className="aspect-square overflow-hidden bg-black/5 hover:opacity-85 transition-opacity"
                  title={rp.caption || `@${rp.creatorUsername}`}
                >
                  <InstagramImage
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

        {/* Quiet Collapsible Fetch Info */}
        <div className="pt-3 border-t" style={{ borderColor: 'var(--ios-separator)' }}>
          <button
            type="button"
            onClick={() => setShowDiag(prev => !prev)}
            className="w-full flex items-center justify-between text-[12px] py-1 hover:opacity-80 transition-opacity"
            style={{ color: 'var(--ios-tertiary-label)' }}
          >
            <span className="flex items-center gap-2 min-w-0 truncate">
              <span>Fetch info</span>
              {(currentSlide.width && currentSlide.height) || post.mediaSizeBytes ? (
                <span className="font-mono text-[11px] tabular-nums truncate opacity-80">
                  {currentSlide.width && currentSlide.height
                    ? `${currentSlide.width}×${currentSlide.height}`
                    : ''}
                  {currentSlide.width && currentSlide.height && post.mediaSizeBytes ? ' · ' : ''}
                  {post.mediaSizeBytes ? formatBytes(post.mediaSizeBytes) : ''}
                </span>
              ) : null}
            </span>
            <ChevronDown
              className="w-3.5 h-3.5 shrink-0 transition-transform duration-200"
              style={{ transform: showDiag ? 'rotate(180deg)' : 'rotate(0deg)' }}
            />
          </button>
          <AnimatePresence initial={false}>
            {showDiag && (
              <motion.div
                key="fetch-info-body"
                variants={collapseVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="mt-1.5 rounded-[10px] border p-2.5 text-[11px] font-mono space-y-1 origin-top"
                style={{
                  borderColor: 'var(--ios-separator)',
                  backgroundColor: 'var(--ios-fill-secondary)',
                  color: 'var(--ios-secondary-label)',
                }}
              >
                {(currentSlide.width && currentSlide.height) || post.mediaSizeBytes ? (
                  <div>
                    Media: {currentSlide.width && currentSlide.height ? `${currentSlide.width}×${currentSlide.height}px` : 'unknown size'}
                    {post.mediaSizeBytes ? ` · ${formatBytes(post.mediaSizeBytes)}` : ''}
                  </div>
                ) : null}
                <div>Strategy: {post.fetchDiagnostic?.strategy || '—'} ({post.fetchDiagnostic?.uaLabel || 'auto'})</div>
                <div>
                  Status: {post.fetchDiagnostic?.reasonCode || post.mediaStatus}
                  {post.fetchDiagnostic?.httpStatus ? ` · HTTP ${post.fetchDiagnostic.httpStatus}` : ''}
                </div>
                {post.fetchDiagnostic?.elapsedMs !== undefined && (
                  <div>Elapsed: {post.fetchDiagnostic.elapsedMs} ms</div>
                )}
                {isCarousel && (
                  <div>Slides: {post.cachedSlideIndices?.length || 1} / {slides.length} cached</div>
                )}
                {(() => {
                  const exp = post.fetchDiagnostic?.oeExpiryMs ?? extractCdnExpiryMs(post.thumbnailUrl || post.mediaUrl);
                  return exp ? (
                    <div>
                      Link expires: {new Date(exp).toLocaleDateString()} {new Date(exp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  ) : null;
                })()}
                {post.fetchDiagnostic?.errorReason && (
                  <div className="break-words" style={{ color: 'var(--ios-orange)' }}>
                    Note: {post.fetchDiagnostic.errorReason}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    );
  };

  return (
    <AnimatePresence>
      {post && (
        <motion.div
          key="unified-post-view"
          variants={lightboxBackdropVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          role="dialog"
          aria-modal="true"
          aria-label={`Post by @${creatorHandle}`}
          className="fixed inset-0 h-[100dvh] z-50"
          onClick={e => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          {/* Shared hidden file input for custom cover upload */}
          <input
            ref={coverInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={e => void handleUploadCustomCover(e)}
          />

          {/* DESKTOP: Single unified Instagram-style post frame (media + details fused as one object) */}
          <div
            className="hidden lg:flex fixed inset-0 items-center justify-center p-6 xl:p-10 bg-black/75 backdrop-blur-sm"
            onClick={e => {
              if (e.target === e.currentTarget) onClose();
            }}
          >
            <motion.button
              type="button"
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.92 }}
              onClick={onClose}
              aria-label="Close post viewer"
              title="Close (Esc)"
              className="fixed top-5 right-5 z-50 w-10 h-10 rounded-full bg-white/12 hover:bg-white/24 text-white flex items-center justify-center transition-colors"
            >
              <X className="w-5 h-5" />
            </motion.button>

            {onPrevPost && (
              <motion.button
                type="button"
                whileHover={{ scale: 1.08, x: -3 }}
                whileTap={{ scale: 0.92 }}
                onClick={() => {
                  setPostNavDir(-1);
                  onPrevPost();
                }}
                aria-label="Previous post (← or K)"
                title="Previous post (← / K)"
                className="fixed left-5 top-1/2 -translate-y-1/2 z-50 w-10 h-10 rounded-full bg-white/12 hover:bg-white/24 text-white flex items-center justify-center transition-colors"
              >
                <ChevronLeft className="w-6 h-6" />
              </motion.button>
            )}

            {onNextPost && (
              <motion.button
                type="button"
                whileHover={{ scale: 1.08, x: 3 }}
                whileTap={{ scale: 0.92 }}
                onClick={() => {
                  setPostNavDir(1);
                  onNextPost();
                }}
                aria-label="Next post (→ or J)"
                title="Next post (→ / J)"
                className="fixed right-5 top-1/2 -translate-y-1/2 z-50 w-10 h-10 rounded-full bg-white/12 hover:bg-white/24 text-white flex items-center justify-center transition-colors"
              >
                <ChevronRight className="w-6 h-6" />
              </motion.button>
            )}

            <motion.article
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10, transition: { duration: 0.16, ease: EASE_EXIT } }}
              transition={SPRING_SOFT}
              onClick={e => e.stopPropagation()}
              className="flex flex-row w-[min(90vw,1120px)] h-[min(88dvh,860px)] rounded-[14px] overflow-hidden shadow-2xl border relative"
              style={{
                backgroundColor: 'var(--ios-surface-solid)',
                borderColor: 'var(--ios-separator-strong)',
              }}
            >
              <AnimatePresence mode="wait" custom={postNavDir} initial={false}>
                <motion.div
                  key={post.id}
                  custom={postNavDir}
                  variants={directionalPostVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="flex flex-row w-full h-full min-h-0"
                >
                  {/* Left: Seamless Media Canvas */}
                  {renderMediaStage(false)}

                  {/* Right: Integrated Post Details Column (part of the same card) */}
                  <div
                    className="w-[380px] xl:w-[410px] shrink-0 flex flex-col h-full min-h-0 border-l"
                    style={{
                      borderColor: 'var(--ios-separator)',
                      backgroundColor: 'var(--ios-surface-solid)',
                    }}
                  >
                    {renderCreatorHeader(false)}
                    <div className="flex-1 overflow-y-auto min-h-0">
                      {renderDetailsContent()}
                    </div>
                    {renderActionRow(false)}
                  </div>
                </motion.div>
              </AnimatePresence>
            </motion.article>
          </div>

          {/* MOBILE / TABLET: Seamless full-screen scrollable Instagram post view */}
          <div
            className="lg:hidden fixed inset-0 h-[100dvh] overflow-y-auto pb-safe"
            style={{ backgroundColor: 'var(--ios-surface-solid)' }}
          >
            {renderCreatorHeader(true)}
            {renderMediaStage(true)}
            {renderActionRow(true)}
            {renderDetailsContent()}

            {(onPrevPost || onNextPost) && (
              <div
                className="flex items-center justify-between gap-3 px-4 pt-4 pb-[calc(24px+env(safe-area-inset-bottom,0px))] border-t mt-2"
                style={{ borderColor: 'var(--ios-separator)' }}
              >
                <button
                  type="button"
                  disabled={!onPrevPost}
                  onClick={onPrevPost}
                  className="ios-btn-secondary px-5 min-h-[44px] rounded-[12px] text-[13.5px] font-medium flex items-center gap-1.5 disabled:opacity-35"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Previous</span>
                </button>
                <button
                  type="button"
                  disabled={!onNextPost}
                  onClick={onNextPost}
                  className="ios-btn-secondary px-5 min-h-[44px] rounded-[12px] text-[13.5px] font-medium flex items-center gap-1.5 disabled:opacity-35"
                >
                  <span>Next</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
