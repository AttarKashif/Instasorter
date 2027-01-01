import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  SPRING_BOUNCE,
  SPRING_SNAPPY,
  drawerSlideOverVariants,
  popoverVariants,
  EASE_EXIT,
} from '../../utils/motion';
import {
  Play,
  Heart,
  Volume2,
  VolumeX,
  ChevronUp,
  ChevronDown,
  Download,
  ExternalLink,
  X,
  Bookmark,
  Check,
  Loader2,
  Film,
  ListVideo,
  PictureInPicture2,
  Gauge,
} from 'lucide-react';
import { Collection, Post, StorageSettings } from '../../types';
import { localDb } from '../../storage/indexedDbStore';
import {
  getPostDisplayUrl,
  isCdnUrlExpired,
  isPostDeleted,
  isPostVideo,
  isSafeHttpUrl,
  isVideoMediaUrl,
} from '../../utils/instagram';
import { downloadPostMediaToDevice } from '../../utils/downloadMedia';
import { InstagramImage } from '../../components/ui/InstagramImage';
import {
  playVideoWithSessionAudio,
  seedSessionVideoAudio,
  useSessionVideoAudio,
} from '../../hooks/useSessionVideoAudio';

interface ReelsFeedViewProps {
  posts: Post[];
  collections: Collection[];
  settings: StorageSettings;
  onUpdateSettings: (next: Partial<StorageSettings>) => void;
  onUpdatePost: (updated: Post) => void;
  onClose: () => void;
  onNotify?: (message: string, tone?: 'default' | 'success' | 'warning' | 'error') => void;
  contextLabel?: string;
  onClearContext?: () => void;
  helperConnected?: boolean;
  onRequestHelperRecapture?: (post: Post) => void;
  onMarkReelUnplayable?: (post: Post, options?: { clearCachedBlob?: boolean; triggerHelper?: boolean }) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const ReelsFeedView: React.FC<ReelsFeedViewProps> = ({
  posts,
  collections,
  settings,
  onUpdateSettings,
  onUpdatePost,
  onClose,
  onNotify,
  contextLabel,
  onClearContext,
  helperConnected = false,
  onRequestHelperRecapture,
  onMarkReelUnplayable,
}) => {
  const reelPosts = useMemo(
    () => posts.filter(p => isPostVideo(p) || p.isReel),
    [posts]
  );

  const [activeIndex, setActiveIndex] = useState(0);
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
  const [cachedUrls, setCachedUrls] = useState<Record<string, string>>({});
  const [cachedPosterUrls, setCachedPosterUrls] = useState<Record<string, string>>({});
  const [loadingIds, setLoadingIds] = useState<Set<string>>(new Set());
  const [unavailableReasons, setUnavailableReasons] = useState<Record<string, string>>({});
  const [showCollectionsFor, setShowCollectionsFor] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [holdingFast, setHoldingFast] = useState(false);
  const [seekBadge, setSeekBadge] = useState<{ label: string; side: 'left' | 'right' | 'heart'; key: number } | null>(null);
  const [showQueue, setShowQueue] = useState(false);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showVolumePopover, setShowVolumePopover] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [progress, setProgress] = useState({ current: 0, duration: 0 });
  const [scrubHover, setScrubHover] = useState<{ ratio: number; time: number } | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [expandedCaptionId, setExpandedCaptionId] = useState<string | null>(null);
  const [readyVideoIds, setReadyVideoIds] = useState<Set<string>>(new Set());
  const [elementMutedFallbackId, setElementMutedFallbackId] = useState<string | null>(null);

  const {
    isMuted,
    volume,
    setMuted: setSessionMuted,
    toggleMuted: toggleSessionMuted,
    setVolume: setSessionVolume,
  } = useSessionVideoAudio();
  const playbackRate = settings.videoPlaybackRate ?? 1;
  const autoAdvance = Boolean(settings.videoAutoAdvance);

  useEffect(() => {
    seedSessionVideoAudio({ volume: settings.videoVolume });
  }, [settings.videoVolume]);

  const containerRef = useRef<HTMLDivElement>(null);
  const slideElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const videoElsRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const resolvingRef = useRef<Set<string>>(new Set());
  const videoErrorRetriedRef = useRef<Set<string>>(new Set());
  const helperRequestedRef = useRef<Set<string>>(new Set());
  const cachedUrlsRef = useRef<Record<string, string>>({});
  cachedUrlsRef.current = cachedUrls;
  const cachedPosterUrlsRef = useRef<Record<string, string>>({});
  cachedPosterUrlsRef.current = cachedPosterUrls;
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const lastTapRef = useRef<{ time: number; side: 'left' | 'center' | 'right' }>({ time: 0, side: 'center' });
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdActivatedRef = useRef(false);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chromeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrubTrackRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setActiveIndex(0);
    setProgress({ current: 0, duration: 0 });
    if (containerRef.current) containerRef.current.scrollTop = 0;
  }, [contextLabel]);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
      if (chromeTimerRef.current) clearTimeout(chromeTimerRef.current);
    };
  }, []);

  // Auto-hide desktop chrome after ~2.5s of mouse inactivity while playing (#27)
  const bumpChrome = useCallback(() => {
    setChromeVisible(true);
    if (chromeTimerRef.current) clearTimeout(chromeTimerRef.current);
    chromeTimerRef.current = setTimeout(() => {
      setChromeVisible(false);
    }, 2500);
  }, []);

  useEffect(() => {
    if (paused || showQueue || showSpeedMenu || showCollectionsFor || isScrubbing) {
      setChromeVisible(true);
      if (chromeTimerRef.current) clearTimeout(chromeTimerRef.current);
      return;
    }
    bumpChrome();
  }, [paused, showQueue, showSpeedMenu, showCollectionsFor, isScrubbing, activeIndex, bumpChrome]);

  // Evict distant blob object URLs when scrolling through thousands of Reels to keep RAM bounded
  useEffect(() => {
    const windowIds = new Set<string>();
    const start = Math.max(0, activeIndex - 4);
    const end = Math.min(reelPosts.length, activeIndex + 6);
    for (let i = start; i < end; i++) {
      windowIds.add(reelPosts[i].id);
    }
    setCachedUrls(prev => {
      const keys = Object.keys(prev);
      if (keys.length <= 16) return prev;
      const next: Record<string, string> = {};
      let changed = false;
      for (const k of keys) {
        if (windowIds.has(k)) {
          next[k] = prev[k];
        } else {
          changed = true;
          try {
            URL.revokeObjectURL(prev[k]);
          } catch {
            // ignore
          }
        }
      }
      return changed ? next : prev;
    });
    setCachedPosterUrls(prev => {
      const keys = Object.keys(prev);
      if (keys.length <= 24) return prev;
      const next: Record<string, string> = {};
      let changed = false;
      for (const k of keys) {
        if (windowIds.has(k)) {
          next[k] = prev[k];
        } else {
          changed = true;
          try {
            URL.revokeObjectURL(prev[k]);
          } catch {
            // ignore
          }
        }
      }
      return changed ? next : prev;
    });
  }, [activeIndex, reelPosts]);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      for (const u of Object.values(cachedUrlsRef.current)) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore
        }
      }
      for (const u of Object.values(cachedPosterUrlsRef.current)) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const ensurePlayableUrl = useCallback(
    async (post: Post, forceRefresh = false) => {
      if (!cachedPosterUrlsRef.current[post.id]) {
        try {
          const posterEntry = await localDb.getMediaBlob(`${post.id}__poster`);
          if (posterEntry && posterEntry.blob && posterEntry.blob.size > 0) {
            const pUrl = URL.createObjectURL(posterEntry.blob);
            setCachedPosterUrls(prev => (prev[post.id] ? prev : { ...prev, [post.id]: pUrl }));
          }
        } catch {
          // ignore
        }
      }

      if (!forceRefresh && !cachedUrlsRef.current[post.id]) {
        try {
          const entry = await localDb.getMediaBlob(post.id);
          if (entry && (entry.mediaKind === 'video' || entry.mimeType?.startsWith('video/'))) {
            const objUrl = URL.createObjectURL(entry.blob);
            setCachedUrls(prev => (prev[post.id] ? prev : { ...prev, [post.id]: objUrl }));
            return;
          }
        } catch {
          // ignore
        }
      }

      if (
        !forceRefresh &&
        post.mediaUrl &&
        isSafeHttpUrl(post.mediaUrl) &&
        isVideoMediaUrl(post.mediaUrl) &&
        !isCdnUrlExpired(post.mediaUrl)
      ) {
        return;
      }

      if (!forceRefresh && isPostDeleted(post)) {
        setUnavailableReasons(prev => ({
          ...prev,
          [post.id]: 'Deleted on Instagram — skipped from future syncs.',
        }));
        return;
      }

      if (
        (!forceRefresh && resolvedUrls[post.id]) ||
        resolvingRef.current.has(post.id) ||
        !isSafeHttpUrl(post.postUrl)
      ) {
        return;
      }

      resolvingRef.current.add(post.id);
      setLoadingIds(prev => new Set(prev).add(post.id));
      try {
        const res = await fetch('/api/fetch-post', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ url: post.postUrl, forceRefresh }),
        });
        const data = res.ok ? await res.json() : null;
        if (
          data?.success &&
          typeof data.mediaUrl === 'string' &&
          isSafeHttpUrl(data.mediaUrl) &&
          isVideoMediaUrl(data.mediaUrl)
        ) {
          setUnavailableReasons(prev => {
            if (!(post.id in prev)) return prev;
            const next = { ...prev };
            delete next[post.id];
            return next;
          });
          if (resolvedUrls[post.id] !== data.mediaUrl) {
            videoErrorRetriedRef.current.delete(post.id);
          }
          setResolvedUrls(prev => ({ ...prev, [post.id]: data.mediaUrl }));
          onUpdatePost({
            ...post,
            mediaUrl: data.mediaUrl,
            thumbnailUrl:
              typeof data.thumbnailUrl === 'string' && !isVideoMediaUrl(data.thumbnailUrl)
                ? data.thumbnailUrl
                : post.thumbnailUrl,
          });
        } else {
          if (helperConnected && onRequestHelperRecapture && !helperRequestedRef.current.has(post.id)) {
            helperRequestedRef.current.add(post.id);
            onRequestHelperRecapture(post);
            setUnavailableReasons(prev => ({
              ...prev,
              [post.id]: 'Fetching playable Reel via Browser Helper…',
            }));
          } else {
            const msg =
              data?.diagnostic?.reasonCode === 'age_restricted' || data?.reasonCode === 'age_restricted'
                ? 'Age-restricted on Instagram — connect Browser Helper or open on IG.'
                : data?.diagnostic?.reasonCode === 'login_required' || data?.statusType === 'private_or_login'
                ? 'Instagram requires login to play this Reel.'
                : 'Video stream unavailable from Instagram.';
            setUnavailableReasons(prev => ({ ...prev, [post.id]: msg }));
          }
        }
      } catch {
        if (helperConnected && onRequestHelperRecapture && !helperRequestedRef.current.has(post.id)) {
          helperRequestedRef.current.add(post.id);
          onRequestHelperRecapture(post);
          setUnavailableReasons(prev => ({
            ...prev,
            [post.id]: 'Fetching playable Reel via Browser Helper…',
          }));
        } else {
          setUnavailableReasons(prev => ({ ...prev, [post.id]: 'Could not fetch Reel video right now.' }));
        }
      } finally {
        resolvingRef.current.delete(post.id);
        setLoadingIds(prev => {
          const next = new Set(prev);
          next.delete(post.id);
          return next;
        });
      }
    },
    [resolvedUrls, onUpdatePost, helperConnected, onRequestHelperRecapture]
  );

  // Wider preload window: previous 1 + current + next 3 so swiping feels instant
  useEffect(() => {
    const start = Math.max(0, activeIndex - 1);
    const targets = reelPosts.slice(start, activeIndex + 4);
    for (const p of targets) {
      void ensurePlayableUrl(p);
    }
  }, [activeIndex, reelPosts, ensurePlayableUrl]);

  // Accurate IntersectionObserver: play the Reel occupying >=65% of the viewport, immediately pause others
  useEffect(() => {
    const root = containerRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          const idx = Number(el.dataset.reelIndex);
          const id = el.dataset.reelId;
          if (!Number.isFinite(idx) || !id) continue;

          if (entry.intersectionRatio < 0.35) {
            const vid = videoElsRef.current.get(id);
            if (vid && !vid.paused) vid.pause();
          } else if (entry.intersectionRatio >= 0.6 && entry.intersectionRatio > bestRatio) {
            bestRatio = entry.intersectionRatio;
            bestIdx = idx;
          }
        }
        if (bestIdx >= 0 && bestIdx !== activeIndexRef.current && bestIdx < reelPosts.length) {
          setActiveIndex(bestIdx);
        }
      },
      {
        root,
        threshold: [0.1, 0.35, 0.6, 0.85],
      }
    );

    for (const el of slideElsRef.current.values()) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [reelPosts.length, activeIndex]);

  // Pause automatically when switching browser tabs / backgrounding, resume cleanly on return
  useEffect(() => {
    const onVisibility = () => {
      const activePost = reelPosts[activeIndexRef.current];
      const activeVid = activePost ? videoElsRef.current.get(activePost.id) : undefined;
      if (document.hidden) {
        for (const el of videoElsRef.current.values()) {
          if (!el.paused) el.pause();
        }
      } else if (activeVid && !pausedRef.current) {
        void playVideoWithSessionAudio(activeVid, {
          muted: isMuted,
          volume,
          playbackRate,
        }).then(res => {
          setElementMutedFallbackId(res.mutedFallback && activePost ? activePost.id : null);
        });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [reelPosts, isMuted, volume, playbackRate]);

  // Reset manual pause/progress ONLY when scrolling to a different Reel
  useEffect(() => {
    setPaused(false);
    setProgress({ current: 0, duration: 0 });
    setElementMutedFallbackId(null);
  }, [activeIndex]);

  // Play active video, pause every other video immediately, and apply session-wide mute/volume/speed
  useEffect(() => {
    const activePost = reelPosts[activeIndex];
    let cancelled = false;
    for (const [id, el] of videoElsRef.current.entries()) {
      if (activePost && id === activePost.id) {
        el.muted = isMuted;
        el.volume = Math.max(0, Math.min(1, volume));
        el.playbackRate = playbackRate;
        if (!pausedRef.current) {
          void playVideoWithSessionAudio(el, {
            muted: isMuted,
            volume,
            playbackRate,
          }).then(res => {
            if (!cancelled) {
              setElementMutedFallbackId(res.mutedFallback ? activePost.id : null);
            }
          });
        }
      } else {
        if (!el.paused) el.pause();
        // Reset offscreen clips that have finished or progressed far so re-entering feels crisp
        if (el.currentTime > 0 && el.duration > 0 && el.currentTime >= el.duration - 0.5) {
          el.currentTime = 0;
        }
      }
    }
    return () => {
      cancelled = true;
    };
  }, [activeIndex, reelPosts, isMuted, volume, playbackRate, resolvedUrls, cachedUrls]);

  const scrollToIndex = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(reelPosts.length - 1, nextIdx));
      setActiveIndex(clamped);
      const container = containerRef.current;
      if (container) {
        container.scrollTo({
          top: clamped * container.clientHeight,
          behavior: 'smooth',
        });
      }
    },
    [reelPosts.length]
  );

  // OS Media Session API
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const activePost = reelPosts[activeIndex];
    if (!activePost) return;
    try {
      const MediaMeta = (window as unknown as { MediaMetadata?: typeof MediaMetadata }).MediaMetadata;
      if (MediaMeta) {
        navigator.mediaSession.metadata = new MediaMeta({
          title: activePost.caption ? activePost.caption.slice(0, 80) : `Reel by @${activePost.creatorUsername || 'instagram'}`,
          artist: `@${activePost.creatorUsername || 'instagram'}`,
          album: contextLabel ? `Instasorter · ${contextLabel}` : 'Instasorter Reels',
        });
      }
      navigator.mediaSession.setActionHandler('play', () => {
        const el = videoElsRef.current.get(activePost.id);
        el?.play().catch(() => {});
        setPaused(false);
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        const el = videoElsRef.current.get(activePost.id);
        el?.pause();
        setPaused(true);
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        scrollToIndex(activeIndex - 1);
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        scrollToIndex(activeIndex + 1);
      });
    } catch {
      // ignore unsupported action handlers
    }
  }, [activeIndex, reelPosts, contextLabel, scrollToIndex]);

  const showSeekFeedback = (label: string, side: 'left' | 'right' | 'heart') => {
    const key = Date.now();
    setSeekBadge({ label, side, key });
    setTimeout(() => {
      setSeekBadge(curr => (curr && curr.key === key ? null : curr));
    }, 680);
  };

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showQueue) setShowQueue(false);
        else onClose();
      } else if (e.key === 'ArrowDown' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        scrollToIndex(activeIndex + 1);
      } else if (e.key === 'ArrowUp' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        scrollToIndex(activeIndex - 1);
      } else if (e.key.toLowerCase() === 'm') {
        const nextMuted = toggleSessionMuted();
        onUpdateSettings({ videoMutedDefault: nextMuted });
        if (!nextMuted) {
          setElementMutedFallbackId(null);
          const post = reelPosts[activeIndex];
          const el = post ? videoElsRef.current.get(post.id) : undefined;
          if (el) {
            el.muted = false;
            el.volume = Math.max(0.05, volume);
            el.play().catch(() => {});
          }
        }
      } else if (e.key.toLowerCase() === 'p') {
        const post = reelPosts[activeIndex];
        const el = post ? videoElsRef.current.get(post.id) : undefined;
        if (el && document.pictureInPictureEnabled) {
          if (document.pictureInPictureElement) {
            void document.exitPictureInPicture().catch(() => {});
          } else {
            void el.requestPictureInPicture().catch(() => {});
          }
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        const post = reelPosts[activeIndex];
        const el = post ? videoElsRef.current.get(post.id) : undefined;
        if (el) {
          if (el.paused) {
            el.muted = isMuted;
            el.play().catch(() => {});
            setPaused(false);
          } else {
            el.pause();
            setPaused(true);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, isMuted, volume, onClose, onUpdateSettings, reelPosts, scrollToIndex, showQueue, toggleSessionMuted]);

  const handleScroll = () => {
    const container = containerRef.current;
    if (!container || container.clientHeight === 0) return;
    const nextIdx = Math.round(container.scrollTop / container.clientHeight);
    if (nextIdx !== activeIndex && nextIdx >= 0 && nextIdx < reelPosts.length) {
      setActiveIndex(nextIdx);
    }
  };

  const applyScrubClientX = (clientX: number, commit: boolean) => {
    const track = scrubTrackRef.current;
    const activePost = reelPosts[activeIndex];
    const el = activePost ? videoElsRef.current.get(activePost.id) : undefined;
    if (!track || !el || !Number.isFinite(el.duration) || el.duration <= 0) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const targetTime = ratio * el.duration;
    setScrubHover({ ratio, time: targetTime });
    if (commit) {
      el.currentTime = targetTime;
      setProgress({ current: targetTime, duration: el.duration });
    }
  };

  if (reelPosts.length === 0) {
    return (
      <div className="ios-grouped p-12 text-center space-y-3">
        <Film className="w-10 h-10 mx-auto" style={{ color: 'var(--ios-tertiary-label)' }} />
        <h2 className="text-base font-semibold" style={{ color: 'var(--ios-label)' }}>
          No Reels saved yet
        </h2>
        <p className="text-xs max-w-sm mx-auto" style={{ color: 'var(--ios-secondary-label)' }}>
          Import or save Instagram Reels to watch them here in a full-screen vertical feed.
        </p>
        <button
          type="button"
          onClick={onClose}
          className="ios-btn-primary px-4 py-2 rounded-full text-xs font-semibold"
        >
          Back to Library
        </button>
      </div>
    );
  }

  const activePost = reelPosts[activeIndex];
  const activeRatio =
    progress.duration > 0 ? Math.max(0, Math.min(1, progress.current / progress.duration)) : 0;
  const chromeOpacityClass = chromeVisible
    ? 'opacity-100 transition-opacity duration-200'
    : 'sm:opacity-0 sm:pointer-events-none transition-opacity duration-300';

  return (
    <div
      className="fixed inset-0 z-50 bg-black text-white flex flex-col"
      onMouseMove={bumpChrome}
      onTouchStart={() => setChromeVisible(true)}
    >
      {/* Top Overlay Header (auto-hides on desktop inactivity) */}
      <div
        className={`absolute inset-x-0 top-0 z-20 flex items-center justify-between px-4 py-3 pt-safe bg-gradient-to-b from-black/75 to-transparent pointer-events-none ${chromeOpacityClass}`}
      >
        <div className="flex items-center gap-2.5 pointer-events-auto">
          <button
            type="button"
            onClick={onClose}
            aria-label="Exit Reels feed"
            className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-sm flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
          <div>
            <div className="text-sm font-bold leading-tight flex items-center gap-2">
              <span>{contextLabel || 'Reels'}</span>
              {contextLabel && onClearContext && (
                <button
                  type="button"
                  onClick={onClearContext}
                  className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25"
                >
                  All Reels
                </button>
              )}
            </div>
            <div className="text-[11px] text-white/70 font-mono tabular-nums">
              {activeIndex + 1} / {reelPosts.length}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 pointer-events-auto">
          <button
            type="button"
            onClick={() => onUpdateSettings({ videoAutoAdvance: !autoAdvance })}
            className={`hidden sm:inline-flex px-3 py-1.5 rounded-full text-[11px] font-semibold backdrop-blur-sm border ${
              autoAdvance
                ? 'bg-white text-black border-white'
                : 'bg-white/12 text-white border-white/20'
            }`}
          >
            Auto-next {autoAdvance ? 'On' : 'Off'}
          </button>

          {/* Playback Speed Selector (#26) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowSpeedMenu(v => !v)}
              aria-label="Playback speed"
              title="Playback speed"
              className="h-10 px-2.5 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-sm flex items-center gap-1 text-[11.5px] font-mono font-semibold"
            >
              <Gauge className="w-3.5 h-3.5" />
              <span>{playbackRate}×</span>
            </button>
            <AnimatePresence>
              {showSpeedMenu && (
                <motion.div
                  key="reel-speed-menu"
                  variants={popoverVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="absolute right-0 top-12 w-24 origin-top-right rounded-2xl bg-neutral-900/95 border border-white/15 p-1 shadow-2xl z-30"
                >
                  {SPEED_OPTIONS.map(rate => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => {
                        onUpdateSettings({ videoPlaybackRate: rate });
                        setShowSpeedMenu(false);
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-xl text-xs font-mono flex items-center justify-between hover:bg-white/10 transition-colors ${
                        playbackRate === rate ? 'text-sky-400 font-semibold' : 'text-white/85'
                      }`}
                    >
                      <span>{rate}×</span>
                      {playbackRate === rate && <Check className="w-3 h-3 animate-check-pop" />}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Picture-in-Picture (#26) */}
          {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
            <button
              type="button"
              onClick={() => {
                const el = activePost ? videoElsRef.current.get(activePost.id) : undefined;
                if (!el) return;
                if (document.pictureInPictureElement) {
                  void document.exitPictureInPicture().catch(() => {});
                } else {
                  void el.requestPictureInPicture().catch(() => {});
                }
              }}
              aria-label="Picture in Picture"
              title="Picture in Picture (P)"
              className="hidden sm:flex w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-sm items-center justify-center"
            >
              <PictureInPicture2 className="w-4 h-4" />
            </button>
          )}

          {/* Up-Next Queue Drawer Toggle (#25) */}
          <button
            type="button"
            onClick={() => setShowQueue(v => !v)}
            aria-label="Open up-next queue"
            title="Up next queue"
            className={`w-10 h-10 rounded-full backdrop-blur-sm flex items-center justify-center ${
              showQueue ? 'bg-white text-black' : 'bg-white/15 hover:bg-white/25'
            }`}
          >
            <ListVideo className="w-4 h-4" />
          </button>

          {/* Mute + Desktop Hover Volume Slider Popover (#24) */}
          <div
            className="relative"
            onMouseEnter={() => setShowVolumePopover(true)}
            onMouseLeave={() => setShowVolumePopover(false)}
          >
            <motion.button
              type="button"
              whileTap={{ scale: 0.88 }}
              onClick={() => {
                const nextMuted = toggleSessionMuted();
                onUpdateSettings({ videoMutedDefault: nextMuted });
                const el = activePost ? videoElsRef.current.get(activePost.id) : undefined;
                if (el) {
                  el.muted = nextMuted;
                  if (!nextMuted) {
                    el.volume = Math.max(0.05, volume);
                    setElementMutedFallbackId(null);
                    if (el.paused && !paused) el.play().catch(() => {});
                  }
                }
              }}
              aria-label={isMuted ? 'Unmute all Reels' : 'Mute all Reels'}
              title={isMuted ? 'Unmute all Reels (M)' : 'Mute all Reels (M)'}
              className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-sm flex items-center justify-center transition-colors"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={isMuted || volume === 0 ? 'muted' : 'unmuted'}
                  initial={{ scale: 0.65, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.65, opacity: 0 }}
                  transition={{ duration: 0.14 }}
                  className="inline-flex"
                >
                  {isMuted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </motion.span>
              </AnimatePresence>
            </motion.button>
            <AnimatePresence>
              {showVolumePopover && (
                <motion.div
                  key="reel-vol-pop"
                  variants={popoverVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="hidden sm:flex flex-col items-center gap-2 absolute right-0 top-12 w-10 py-3 px-2 origin-top rounded-2xl bg-neutral-900/95 border border-white/15 shadow-2xl z-30"
                >
                  <span className="text-[10px] font-mono tabular-nums text-white/75">
                    {Math.round((isMuted ? 0 : volume) * 100)}
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={isMuted ? 0 : volume}
                    aria-label="Reel volume"
                    onChange={e => {
                      const nextVol = Number(e.target.value);
                      setSessionVolume(nextVol);
                      setElementMutedFallbackId(null);
                      onUpdateSettings({
                        videoVolume: nextVol,
                        videoMutedDefault: nextVol === 0,
                      });
                    }}
                    className="w-20 -rotate-90 my-7 accent-white cursor-pointer"
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Scroll-Snap Vertical Feed (windowed so 10,000+ Reels mount only ~6 DOM slides) */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-scroll snap-y snap-mandatory overscroll-y-contain touch-pan-y no-scrollbar"
      >
        {(() => {
          const windowStart = Math.max(0, activeIndex - 2);
          const windowEnd = Math.min(reelPosts.length, activeIndex + 4);
          const topSpacerSlides = windowStart;
          const bottomSpacerSlides = Math.max(0, reelPosts.length - windowEnd);
          return (
            <>
              {topSpacerSlides > 0 && (
                <div
                  aria-hidden="true"
                  style={{ height: `${topSpacerSlides * 100}dvh` }}
                  className="w-full shrink-0"
                />
              )}
              {reelPosts.slice(windowStart, windowEnd).map((post, offset) => {
          const idx = windowStart + offset;
          const isNear = idx >= activeIndex - 1 && idx <= activeIndex + 2;
          const isVideoReady = readyVideoIds.has(post.id);
          const localSrc = cachedUrls[post.id];
          const remoteUrl =
            resolvedUrls[post.id] ||
            (post.mediaUrl && isSafeHttpUrl(post.mediaUrl) && isVideoMediaUrl(post.mediaUrl) && !isCdnUrlExpired(post.mediaUrl)
              ? post.mediaUrl
              : null);
          const videoSrc = localSrc || (remoteUrl ? `/api/proxy-image?url=${encodeURIComponent(remoteUrl)}` : null);
          const posterSrc =
            cachedPosterUrls[post.id] ||
            (post.thumbnailUrl && isSafeHttpUrl(post.thumbnailUrl) && !isVideoMediaUrl(post.thumbnailUrl)
              ? `/api/proxy-image?url=${encodeURIComponent(post.thumbnailUrl)}`
              : undefined);
          const isLoading = loadingIds.has(post.id);

          return (
            <section
              key={post.id}
              data-reel-id={post.id}
              data-reel-index={idx}
              ref={el => {
                if (el) slideElsRef.current.set(post.id, el);
                else slideElsRef.current.delete(post.id);
              }}
              className="relative h-[100dvh] w-full snap-start snap-always flex items-center justify-center bg-black overflow-hidden"
            >
              {isNear && videoSrc ? (
                <div className="relative h-full w-full flex items-center justify-center bg-black">
                  {posterSrc && !isVideoReady && (
                    <img
                      src={posterSrc}
                      alt=""
                      aria-hidden="true"
                      className="absolute inset-0 h-full w-full object-contain pointer-events-none select-none opacity-95"
                    />
                  )}
                  <video
                    ref={el => {
                      if (el) videoElsRef.current.set(post.id, el);
                      else videoElsRef.current.delete(post.id);
                    }}
                    src={videoSrc}
                    poster={posterSrc}
                    playsInline
                    loop={!autoAdvance}
                    muted={isMuted || elementMutedFallbackId === post.id}
                    preload={idx === activeIndex || idx === activeIndex + 1 ? 'auto' : 'metadata'}
                    autoPlay={idx === activeIndex}
                    onLoadedData={() => {
                      setReadyVideoIds(prev => {
                        if (prev.has(post.id)) return prev;
                        const next = new Set(prev);
                        next.add(post.id);
                        return next;
                      });
                    }}
                    onCanPlay={e => {
                      if (idx === activeIndex && !pausedRef.current) {
                        const v = e.currentTarget;
                        if (v.paused) {
                          void playVideoWithSessionAudio(v, {
                            muted: isMuted,
                            volume,
                            playbackRate,
                          }).then(res => {
                            setElementMutedFallbackId(res.mutedFallback ? post.id : null);
                          });
                        }
                      }
                    }}
                  onLoadedMetadata={e => {
                    const v = e.currentTarget;
                    if (v.videoWidth === 0 && v.readyState >= 1) {
                      if (localSrc) {
                        try {
                          URL.revokeObjectURL(localSrc);
                        } catch {
                          // ignore
                        }
                        setCachedUrls(prev => {
                          const next = { ...prev };
                          delete next[post.id];
                          return next;
                        });
                        const triggerHelper = Boolean(helperConnected && !helperRequestedRef.current.has(post.id));
                        if (triggerHelper) helperRequestedRef.current.add(post.id);
                        onMarkReelUnplayable?.(post, { clearCachedBlob: true, triggerHelper });
                      }
                      if (!videoErrorRetriedRef.current.has(post.id)) {
                        videoErrorRetriedRef.current.add(post.id);
                        void ensurePlayableUrl(post, true);
                      }
                      return;
                    }
                    if (idx === activeIndex) {
                      setProgress({
                        current: v.currentTime,
                        duration: v.duration || 0,
                      });
                    }
                  }}
                  onTimeUpdate={e => {
                    if (idx === activeIndex && !isScrubbing) {
                      setProgress({
                        current: e.currentTarget.currentTime,
                        duration: e.currentTarget.duration || 0,
                      });
                    }
                  }}
                  onEnded={() => {
                    if (autoAdvance && idx < reelPosts.length - 1) {
                      scrollToIndex(idx + 1);
                    }
                  }}
                  onError={() => {
                    if (localSrc) {
                      try {
                        URL.revokeObjectURL(localSrc);
                      } catch {
                        // ignore
                      }
                      setCachedUrls(prev => {
                        const next = { ...prev };
                        delete next[post.id];
                        return next;
                      });
                      const triggerHelper = Boolean(helperConnected && !helperRequestedRef.current.has(post.id));
                      if (triggerHelper) helperRequestedRef.current.add(post.id);
                      onMarkReelUnplayable?.(post, { clearCachedBlob: true, triggerHelper });
                    }
                    if (!videoErrorRetriedRef.current.has(post.id)) {
                      videoErrorRetriedRef.current.add(post.id);
                      void ensurePlayableUrl(post, true);
                    } else if (helperConnected && onRequestHelperRecapture && !helperRequestedRef.current.has(post.id)) {
                      helperRequestedRef.current.add(post.id);
                      onRequestHelperRecapture(post);
                      setUnavailableReasons(prev => ({
                        ...prev,
                        [post.id]: 'Re-fetching playable Reel via Browser Helper…',
                      }));
                    } else {
                      setUnavailableReasons(prev => ({
                        ...prev,
                        [post.id]: 'Video stream failed to load — tap Retry.',
                      }));
                    }
                  }}
                  onPointerDown={e => {
                    const v = e.currentTarget;
                    holdActivatedRef.current = false;
                    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
                    holdTimerRef.current = setTimeout(() => {
                      holdActivatedRef.current = true;
                      v.playbackRate = 2;
                      setHoldingFast(true);
                    }, 240);
                  }}
                  onPointerUp={e => {
                    const v = e.currentTarget;
                    if (holdTimerRef.current) {
                      clearTimeout(holdTimerRef.current);
                      holdTimerRef.current = null;
                    }
                    if (holdActivatedRef.current) {
                      v.playbackRate = playbackRate;
                      setHoldingFast(false);
                    }
                  }}
                  onPointerLeave={e => {
                    if (holdTimerRef.current) {
                      clearTimeout(holdTimerRef.current);
                      holdTimerRef.current = null;
                    }
                    if (holdActivatedRef.current) {
                      e.currentTarget.playbackRate = playbackRate;
                      setHoldingFast(false);
                      holdActivatedRef.current = false;
                    }
                  }}
                  onPointerCancel={e => {
                    if (holdTimerRef.current) {
                      clearTimeout(holdTimerRef.current);
                      holdTimerRef.current = null;
                    }
                    if (holdActivatedRef.current) {
                      e.currentTarget.playbackRate = playbackRate;
                      setHoldingFast(false);
                      holdActivatedRef.current = false;
                    }
                  }}
                  onClick={e => {
                    if (holdActivatedRef.current) {
                      holdActivatedRef.current = false;
                      return;
                    }
                    const v = e.currentTarget;
                    const rect = v.getBoundingClientRect();
                    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
                    const zone: 'left' | 'center' | 'right' =
                      relX < 0.3 ? 'left' : relX > 0.7 ? 'right' : 'center';
                    const now = Date.now();
                    if (now - lastTapRef.current.time < 280 && lastTapRef.current.side === zone) {
                      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
                      if (zone === 'center') {
                        if (!post.isFavorite) {
                          onUpdatePost({ ...post, isFavorite: true });
                        }
                        showSeekFeedback('', 'heart');
                      } else {
                        const delta = zone === 'left' ? -5 : 5;
                        v.currentTime = Math.max(0, Math.min(v.duration || Infinity, v.currentTime + delta));
                        showSeekFeedback(delta < 0 ? '−5s' : '+5s', zone);
                      }
                      lastTapRef.current = { time: 0, side: zone };
                      return;
                    }
                    lastTapRef.current = { time: now, side: zone };
                    if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
                    tapTimerRef.current = setTimeout(() => {
                      if (v.paused) {
                        v.play().catch(() => {});
                        setPaused(false);
                      } else {
                        v.pause();
                        setPaused(true);
                      }
                    }, 220);
                  }}
                  className={`h-full w-auto max-w-full object-contain cursor-pointer select-none touch-manipulation transition-opacity duration-200 ${
                    isVideoReady ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                  {idx === activeIndex && elementMutedFallbackId === post.id && !isMuted && (
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        setSessionMuted(false);
                        setElementMutedFallbackId(null);
                        onUpdateSettings({ videoMutedDefault: false });
                        const el = videoElsRef.current.get(post.id);
                        if (el) {
                          el.muted = false;
                          el.volume = Math.max(0.05, volume);
                          el.play().catch(() => {});
                        }
                      }}
                      className="absolute top-20 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-full bg-black/70 backdrop-blur-md border border-white/20 text-xs font-semibold flex items-center gap-1.5 hover:bg-black/85 transition-colors z-20"
                    >
                      <VolumeX className="w-3.5 h-3.5" />
                      <span>Tap for sound</span>
                    </button>
                  )}
                </div>
              ) : posterSrc ? (
                <div className="relative h-full w-full flex items-center justify-center">
                  <img
                    src={posterSrc}
                    alt={post.caption || `Reel by @${post.creatorUsername}`}
                    className="h-full w-auto max-w-full object-contain opacity-80"
                  />
                  {idx === activeIndex && !isLoading && unavailableReasons[post.id] && (
                    <div className="absolute inset-0 flex items-center justify-center p-6 pointer-events-none">
                      <div className="pointer-events-auto max-w-[260px] rounded-2xl bg-black/70 backdrop-blur-md border border-white/15 px-4 py-3 text-center space-y-2.5">
                        <p className="text-xs text-white/90 leading-snug">{unavailableReasons[post.id]}</p>
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              videoErrorRetriedRef.current.delete(post.id);
                              helperRequestedRef.current.delete(post.id);
                              setUnavailableReasons(prev => {
                                const next = { ...prev };
                                delete next[post.id];
                                return next;
                              });
                              void ensurePlayableUrl(post, true);
                            }}
                            className="px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-[11px] font-semibold text-white"
                          >
                            Retry
                          </button>
                          {isSafeHttpUrl(post.postUrl) && (
                            <a
                              href={post.postUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3 py-1.5 rounded-full bg-white text-black text-[11px] font-semibold"
                            >
                              Open on IG
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2 text-white/60 text-xs">
                  <Film className="w-8 h-8" />
                  <span>{isLoading ? 'Loading Reel…' : 'Preview unavailable'}</span>
                </div>
              )}

              <AnimatePresence>
                {idx === activeIndex && holdingFast && (
                  <motion.div
                    key="holding-2x"
                    initial={{ opacity: 0, scale: 0.86, y: -8 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.9, y: -6 }}
                    transition={SPRING_SNAPPY}
                    className="absolute top-20 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/65 backdrop-blur-sm text-xs font-semibold pointer-events-none"
                  >
                    2x speed
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Double-tap seek & heart burst overlays (#23) */}
              <AnimatePresence>
                {idx === activeIndex && seekBadge && (
                  <motion.div
                    key={seekBadge.key}
                    initial={{ opacity: 0, scale: 0.65 }}
                    animate={{ opacity: [0, 1, 1, 0], scale: [0.65, 1.08, 1, 1.18] }}
                    transition={{ duration: 0.68, times: [0, 0.22, 0.72, 1], ease: 'easeOut' }}
                    className={`absolute inset-y-0 flex items-center pointer-events-none ${
                      seekBadge.side === 'left'
                        ? 'left-6 sm:left-16'
                        : seekBadge.side === 'right'
                        ? 'right-6 sm:right-16'
                        : 'inset-x-0 justify-center'
                    }`}
                  >
                    {seekBadge.side === 'heart' ? (
                      <Heart className="w-24 h-24 fill-[#ff3b5c] text-[#ff3b5c] drop-shadow-2xl" />
                    ) : (
                      <div className="px-4 py-2 rounded-full bg-black/65 backdrop-blur-sm text-sm font-bold font-mono">
                        {seekBadge.label}
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              {idx === activeIndex && isLoading && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="w-12 h-12 rounded-full bg-black/55 backdrop-blur-sm flex items-center justify-center">
                    <Loader2 className="w-5 h-5 animate-spin" />
                  </div>
                </div>
              )}

              <AnimatePresence>
                {idx === activeIndex && paused && !isLoading && (
                  <motion.div
                    key="reel-paused"
                    initial={{ opacity: 0, scale: 0.68 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 1.18 }}
                    transition={SPRING_BOUNCE}
                    className="absolute inset-0 flex items-center justify-center pointer-events-none"
                  >
                    <div className="w-14 h-14 rounded-full bg-black/55 backdrop-blur-sm flex items-center justify-center shadow-lg">
                      <Play className="w-6 h-6 fill-current ml-0.5" />
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Bottom Caption Overlay (tap caption to expand/collapse) */}
              <div
                className={`absolute inset-x-0 bottom-0 px-4 pb-[calc(32px+env(safe-area-inset-bottom,0px))] pt-16 bg-gradient-to-t from-black/80 via-black/35 to-transparent pointer-events-none transition-[opacity,transform] duration-250 ${chromeOpacityClass}`}
              >
                <div className="max-w-lg pr-16 space-y-1.5 pointer-events-auto">
                  <div className="text-sm font-bold">
                    @{post.creatorUsername || 'instagram_user'}
                  </div>
                  {post.caption && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedCaptionId(prev => (prev === post.id ? null : post.id))
                      }
                      aria-expanded={expandedCaptionId === post.id}
                      title={expandedCaptionId === post.id ? 'Collapse caption' : 'Expand caption'}
                      className={`text-left text-xs text-white/85 leading-relaxed transition-all hover:text-white ${
                        expandedCaptionId === post.id ? 'max-h-[42dvh] overflow-y-auto pr-1' : 'line-clamp-3'
                      }`}
                    >
                      {post.caption}
                    </button>
                  )}
                </div>
              </div>

              {/* Right Action Rail */}
              <div
                className={`absolute right-3 bottom-[calc(96px+env(safe-area-inset-bottom,0px))] z-10 flex flex-col items-center gap-3 ${chromeOpacityClass}`}
              >
                <button
                  type="button"
                  onClick={() => onUpdatePost({ ...post, isFavorite: !post.isFavorite })}
                  aria-label={post.isFavorite ? 'Remove favorite' : 'Favorite Reel'}
                  className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-sm flex items-center justify-center"
                >
                  <Heart
                    className={`w-5 h-5 ${post.isFavorite ? 'fill-[#ff3b5c] text-[#ff3b5c]' : 'text-white'}`}
                  />
                </button>

                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowCollectionsFor(prev => (prev === post.id ? null : post.id))}
                    aria-label="Save Reel to collection"
                    className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-sm flex items-center justify-center"
                  >
                    <Bookmark
                      className={`w-5 h-5 ${(post.collectionIds?.length || 0) > 0 ? 'fill-white' : ''}`}
                    />
                  </button>
                  <AnimatePresence>
                    {showCollectionsFor === post.id && (
                      <motion.div
                        key={`reel-col-${post.id}`}
                        variants={popoverVariants}
                        initial="hidden"
                        animate="visible"
                        exit="exit"
                        className="absolute right-13 bottom-0 w-48 origin-bottom-right rounded-2xl bg-neutral-900/95 border border-white/15 p-1.5 shadow-2xl max-h-56 overflow-y-auto"
                      >
                        {collections.length === 0 ? (
                          <div className="text-[11px] text-white/60 p-2 text-center">No collections</div>
                        ) : (
                          collections.map(col => {
                            const inCol = post.collectionIds?.includes(col.id);
                            return (
                              <button
                                key={col.id}
                                type="button"
                                onClick={() => {
                                  const current = post.collectionIds || [];
                                  const next = inCol
                                    ? current.filter(id => id !== col.id)
                                    : [...current, col.id];
                                  onUpdatePost({ ...post, collectionIds: next });
                                }}
                                className="w-full px-2.5 py-2 rounded-xl text-left text-xs hover:bg-white/10 flex items-center justify-between gap-2 transition-colors"
                              >
                                <span className="truncate">{col.name}</span>
                                {inCol && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0 animate-check-pop" />}
                              </button>
                            );
                          })
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                <button
                  type="button"
                  onClick={async () => {
                    const res = await downloadPostMediaToDevice(post, remoteUrl || undefined, {
                      mediaKind: 'video',
                      forceVideo: true,
                    });
                    onNotify?.(res.message, res.ok ? 'success' : 'warning');
                  }}
                  aria-label="Download Reel MP4"
                  className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-sm flex items-center justify-center"
                >
                  <Download className="w-5 h-5" />
                </button>

                {isSafeHttpUrl(post.postUrl) && (
                  <a
                    href={post.postUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open on Instagram"
                    className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-sm flex items-center justify-center"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                )}

                <div className="hidden sm:flex flex-col gap-1.5 pt-2">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => scrollToIndex(idx - 1)}
                    aria-label="Previous Reel"
                    className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-30 flex items-center justify-center"
                  >
                    <ChevronUp className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === reelPosts.length - 1}
                    onClick={() => scrollToIndex(idx + 1)}
                    aria-label="Next Reel"
                    className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-30 flex items-center justify-center"
                  >
                    <ChevronDown className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </section>
          );
              })}
              {bottomSpacerSlides > 0 && (
                <div
                  aria-hidden="true"
                  style={{ height: `${bottomSpacerSlides * 100}dvh` }}
                  className="w-full shrink-0"
                />
              )}
            </>
          );
        })()}
      </div>

      {/* Scrubbing Progress Bar with Hover/Drag Thickening & Timestamp Tooltip (#22) */}
      <div
        ref={scrubTrackRef}
        role="slider"
        aria-label="Reel timeline scrubber"
        aria-valuemin={0}
        aria-valuemax={Math.round(progress.duration || 0)}
        aria-valuenow={Math.round(progress.current || 0)}
        tabIndex={0}
        onPointerDown={e => {
          setIsScrubbing(true);
          e.currentTarget.setPointerCapture(e.pointerId);
          applyScrubClientX(e.clientX, true);
        }}
        onPointerMove={e => {
          applyScrubClientX(e.clientX, isScrubbing);
        }}
        onPointerUp={() => setIsScrubbing(false)}
        onPointerLeave={() => {
          if (!isScrubbing) setScrubHover(null);
        }}
        className="group absolute inset-x-0 bottom-0 pb-safe h-6 flex items-end z-20 cursor-pointer select-none px-3"
      >
        <AnimatePresence>
          {scrubHover && progress.duration > 0 && (
            <motion.div
              key="scrub-tooltip"
              initial={{ opacity: 0, y: 4, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 3, scale: 0.92 }}
              transition={{ duration: 0.14 }}
              style={{ left: `${Math.max(4, Math.min(96, scrubHover.ratio * 100))}%` }}
              className="absolute bottom-6 -translate-x-1/2 px-2 py-0.5 rounded-md bg-black/80 text-white text-[10.5px] font-mono tabular-nums pointer-events-none border border-white/15"
            >
              {formatSec(scrubHover.time)} / {formatSec(progress.duration)}
            </motion.div>
          )}
        </AnimatePresence>
        <div
          className={`w-full rounded-full bg-white/25 overflow-hidden transition-[height] duration-150 ${
            isScrubbing || scrubHover ? 'h-2' : 'h-1 group-hover:h-2'
          }`}
        >
          <div
            className="h-full bg-white rounded-full"
            style={{ width: `${activeRatio * 100}%` }}
          />
        </div>
      </div>

      {/* Up-Next Queue Drawer (#25) */}
      <AnimatePresence>
        {showQueue && (
          <React.Fragment key="reel-queue-wrap">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: EASE_EXIT }}
              className="fixed inset-0 z-30 bg-black/45 backdrop-blur-[2px]"
              onClick={() => setShowQueue(false)}
            />
            <motion.aside
              variants={drawerSlideOverVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              aria-label="Up next Reels queue"
              className="fixed right-0 top-0 bottom-0 z-40 w-[300px] max-w-[85vw] bg-neutral-950/95 backdrop-blur-xl border-l border-white/12 flex flex-col pt-safe pb-safe"
            >
              <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between">
                <div className="text-sm font-bold">Up next ({reelPosts.length})</div>
                <button
                  type="button"
                  onClick={() => setShowQueue(false)}
                  aria-label="Close queue"
                  className="w-8 h-8 rounded-full hover:bg-white/10 flex items-center justify-center transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-white/8">
                {(() => {
                  const qStart = Math.max(0, activeIndex - 10);
                  const qEnd = Math.min(reelPosts.length, qStart + 60);
                  return reelPosts.slice(qStart, qEnd).map((item, qOffset) => {
                  const qIdx = qStart + qOffset;
                  const isCurrent = qIdx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        scrollToIndex(qIdx);
                        setShowQueue(false);
                      }}
                      className={`w-full px-3.5 py-2.5 flex items-center gap-3 text-left transition-colors ${
                        isCurrent ? 'bg-white/14' : 'hover:bg-white/8'
                      }`}
                    >
                      <div className="w-11 h-14 rounded-[8px] overflow-hidden bg-white/10 shrink-0">
                        <InstagramImage
                          postId={item.id}
                          src={getPostDisplayUrl(item)}
                          alt=""
                          preferThumb
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">
                          @{item.creatorUsername || 'instagram_user'}
                        </div>
                        <div className="text-[11px] text-white/60 truncate">
                          {item.caption || 'Saved Reel'}
                        </div>
                        <div className="text-[10.5px] font-mono text-white/45 mt-0.5">
                          {isCurrent ? 'Playing' : item.videoDurationSec ? formatSec(item.videoDurationSec) : `#${qIdx + 1}`}
                        </div>
                      </div>
                    </button>
                  );
                });
                })()}
              </div>
            </motion.aside>
          </React.Fragment>
        )}
      </AnimatePresence>
    </div>
  );
};
