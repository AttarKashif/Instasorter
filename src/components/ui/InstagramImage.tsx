import React, { useState, useEffect, useRef } from 'react';
import { localDb } from '../../storage/indexedDbStore';
import { isCdnUrlExpired, isSafeMediaSource } from '../../utils/instagram';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { ImageOff, WifiOff } from 'lucide-react';

interface InstagramImageProps {
  postId?: string;
  src?: string;
  alt?: string;
  className?: string;
  shortcode?: string;
  mediaStatus?: string;
  fit?: 'cover' | 'contain';
  /** Render the image in its true natural aspect ratio without forcing a square or cropping */
  naturalAspect?: boolean;
  /** Prefer lightweight cached grid thumbnail / video poster when available */
  preferThumb?: boolean;
  /** Known natural dimensions used to reserve exact space before load (zero layout shift) */
  initialWidth?: number;
  initialHeight?: number;
  onDimensions?: (width: number, height: number) => void;
  /** Called once when the image enters the viewport (used to boost fetch queue priority) */
  onVisible?: () => void;
  /** Optional target width for server-side WebP resizing when loading uncached remote images */
  thumbWidth?: number;
  /** Optional WebP quality (40-90) when loading uncached remote images */
  thumbQuality?: number;
}

export const InstagramImage: React.FC<InstagramImageProps> = ({
  postId,
  src,
  alt,
  className = '',
  shortcode,
  mediaStatus,
  fit = 'cover',
  naturalAspect = false,
  preferThumb = false,
  initialWidth,
  initialHeight,
  onDimensions,
  onVisible,
  thumbWidth,
  thumbQuality,
}) => {
  const isOnline = useOnlineStatus();
  const containerRef = useRef<HTMLDivElement>(null);
  const visibleNotifiedRef = useRef(false);
  const onVisibleRef = useRef(onVisible);
  onVisibleRef.current = onVisible;
  const hasOnVisible = Boolean(onVisible);
  const [cachedObjectUrl, setCachedObjectUrl] = useState<string | null>(null);
  const [resolvedFromCache, setResolvedFromCache] = useState(false);

  useEffect(() => {
    visibleNotifiedRef.current = false;
  }, [postId]);

  useEffect(() => {
    if (!hasOnVisible || visibleNotifiedRef.current || typeof IntersectionObserver === 'undefined') return;
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting) && !visibleNotifiedRef.current) {
          visibleNotifiedRef.current = true;
          onVisibleRef.current?.();
          observer.disconnect();
        }
      },
      { rootMargin: '200px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasOnVisible, postId]);

  useEffect(() => {
    let active = true;

    if (!postId) {
      setCachedObjectUrl(null);
      setResolvedFromCache(true);
      return;
    }

    localDb
      .getMediaObjectUrl(postId, { preferThumb })
      .then(url => {
        if (!active) return;
        setCachedObjectUrl(prev => (prev === url ? prev : url));
        setResolvedFromCache(true);
      })
      .catch(() => {
        if (!active) return;
        setCachedObjectUrl(null);
        setResolvedFromCache(true);
      });

    return () => {
      active = false;
    };
  }, [postId, mediaStatus, preferThumb]);

  const candidates = React.useMemo(() => {
    const list: string[] = [];
    if (cachedObjectUrl) {
      list.push(cachedObjectUrl);
    }
    if (src?.startsWith('/thumbnails/')) {
      list.push(src);
    } else if (isOnline && isSafeMediaSource(src) && !isCdnUrlExpired(src)) {
      if (src!.includes('cdninstagram.com') || src!.includes('instagram.') || src!.includes('fbcdn.net')) {
        const params = new URLSearchParams({ url: src! });
        if (thumbWidth && thumbWidth > 0) {
          params.set('w', String(Math.round(Math.max(64, Math.min(1280, thumbWidth)))));
          params.set('q', String(Math.round(Math.max(40, Math.min(90, thumbQuality ?? 76)))));
        }
        list.push(`/api/proxy-image?${params.toString()}`);
      } else {
        list.push(src!);
      }
    }
    return Array.from(new Set(list));
  }, [cachedObjectUrl, src, isOnline, thumbWidth, thumbQuality]);

  const [candidateIndex, setCandidateIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [allFailed, setAllFailed] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(() =>
    initialWidth && initialHeight && initialWidth > 0 && initialHeight > 0
      ? { w: initialWidth, h: initialHeight }
      : null
  );

  useEffect(() => {
    if (initialWidth && initialHeight && initialWidth > 0 && initialHeight > 0) {
      setNaturalSize({ w: initialWidth, h: initialHeight });
    }
  }, [initialWidth, initialHeight]);

  useEffect(() => {
    setCandidateIndex(0);
    if (candidates.length === 0) {
      setIsLoading(false);
      setAllFailed(true);
    } else {
      setIsLoading(true);
      setAllFailed(false);
    }
  }, [candidates]);

  const currentUrl = candidates[candidateIndex];

  const handleError = () => {
    if (candidateIndex < candidates.length - 1) {
      setCandidateIndex(prev => prev + 1);
    } else {
      setAllFailed(true);
      setIsLoading(false);
    }
  };

  const handleLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
      onDimensions?.(img.naturalWidth, img.naturalHeight);
    }
    const reveal = () => {
      setIsLoading(false);
      setAllFailed(false);
    };
    if (typeof img.decode === 'function') {
      img.decode().then(reveal).catch(reveal);
    } else {
      reveal();
    }
  };

  const showFallback = !currentUrl || allFailed || (!resolvedFromCache && candidates.length === 0);

  const containerStyle: React.CSSProperties = {
    backgroundColor: 'var(--ios-fill-secondary)',
  };

  if (naturalAspect && !showFallback && naturalSize) {
    containerStyle.aspectRatio = `${naturalSize.w} / ${naturalSize.h}`;
  } else if (naturalAspect) {
    containerStyle.aspectRatio = '4 / 5';
  }

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden select-none ${naturalAspect ? 'w-full' : ''} ${className}`}
      style={containerStyle}
    >
      {isLoading && currentUrl && (
        <div
          className="absolute inset-0 z-10 ios-shimmer transition-opacity duration-300"
        />
      )}

      {!showFallback && currentUrl ? (
        <img
          src={currentUrl}
          alt={alt || 'Saved Instagram post'}
          referrerPolicy="no-referrer"
          decoding="async"
          className={
            naturalAspect
              ? `w-full h-auto block object-contain transition-[opacity,filter,transform] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${isLoading ? 'opacity-0 blur-[6px] scale-[1.03]' : 'opacity-100 blur-0 scale-100'}`
              : `w-full h-full ${fit === 'contain' ? 'object-contain' : 'object-cover'} transition-[opacity,filter,transform] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${isLoading ? 'opacity-0 blur-[6px] scale-[1.03]' : 'opacity-100 blur-0 scale-100'}`
          }
          onLoad={handleLoad}
          onError={handleError}
          loading="lazy"
        />
      ) : (
        <div
          className={`w-full flex flex-col items-center justify-center p-6 text-center gap-1.5 ${
            naturalAspect ? 'min-h-[200px]' : 'h-full'
          }`}
          style={{ backgroundColor: 'var(--ios-fill-secondary)', color: 'var(--ios-secondary-label)' }}
        >
          {!isOnline ? (
            <WifiOff className="w-5 h-5" style={{ color: 'var(--ios-tertiary-label)' }} />
          ) : (
            <ImageOff className="w-5 h-5" style={{ color: 'var(--ios-tertiary-label)' }} />
          )}
          <span className="text-xs font-medium" style={{ color: 'var(--ios-secondary-label)' }}>
            {!isOnline
              ? 'Not saved offline'
              : mediaStatus === 'downloading'
              ? 'Loading preview…'
              : mediaStatus === 'pending'
              ? 'Queued for preview'
              : 'Preview unavailable'}
          </span>
        </div>
      )}
    </div>
  );
};
