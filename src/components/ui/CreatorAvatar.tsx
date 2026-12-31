import React, { useEffect, useState } from 'react';
import { localDb } from '../../storage/indexedDbStore';
import { mediaPipeline } from '../../media/mediaPipeline';
import { isSafeHttpUrl } from '../../utils/instagram';

export interface CreatorAvatarProps {
  username?: string;
  avatarUrl?: string;
  sizeClass?: string;
  textClass?: string;
  className?: string;
}

export const CreatorAvatar: React.FC<CreatorAvatarProps> = ({
  username,
  avatarUrl,
  sizeClass = 'w-8 h-8',
  textClass = 'text-xs',
  className = '',
}) => {
  const cleanHandle = (username || '').trim().replace(/^@/, '').toLowerCase();
  const initial = (cleanHandle || 'I').charAt(0).toUpperCase();
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    setLoaded(false);

    if (!cleanHandle || cleanHandle === 'instagram_user') {
      setResolvedSrc(null);
      return () => {
        active = false;
      };
    }

    const resolveAvatar = async () => {
      try {
        const blobUrl = await localDb.getCreatorAvatarBlobUrl(cleanHandle);
        if (active && blobUrl) {
          setResolvedSrc(blobUrl);
          return;
        }
      } catch {
        // Fallback to remote proxy URL below
      }
      if (!active) return;
      if (avatarUrl && isSafeHttpUrl(avatarUrl)) {
        setResolvedSrc(`/api/proxy-image?url=${encodeURIComponent(avatarUrl)}&w=128&q=74`);
      } else {
        setResolvedSrc(null);
      }
    };

    void resolveAvatar();

    const unsubscribe = mediaPipeline.onAvatarUpdated(event => {
      if (!active || event.username !== cleanHandle) return;
      setFailed(false);
      void (async () => {
        try {
          const blobUrl = await localDb.getCreatorAvatarBlobUrl(cleanHandle);
          if (active && blobUrl) {
            setResolvedSrc(blobUrl);
            return;
          }
        } catch {
          // ignore
        }
        if (active && event.avatarUrl && isSafeHttpUrl(event.avatarUrl)) {
          setResolvedSrc(`/api/proxy-image?url=${encodeURIComponent(event.avatarUrl)}&w=128&q=74`);
        }
      })();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [cleanHandle, avatarUrl]);

  const showImage = Boolean(resolvedSrc && !failed);

  return (
    <div
      className={`ig-avatar-ring ${sizeClass} shrink-0 ${className}`}
      aria-hidden="true"
    >
      <div
        className={`ig-avatar-inner w-full h-full flex items-center justify-center font-bold uppercase ${textClass} relative overflow-hidden`}
        style={{ color: 'var(--ios-label)' }}
      >
        <span className={showImage && loaded ? 'opacity-0' : 'opacity-100'}>{initial}</span>
        {showImage && (
          <img
            src={resolvedSrc!}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
              loaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}
      </div>
    </div>
  );
};
