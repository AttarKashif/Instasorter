import React, { useMemo, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { Post } from '../../types';
import { InstagramImage } from './InstagramImage';
import { getPostDisplayUrl } from '../../utils/instagram';

interface ResurfaceStripProps {
  posts: Post[];
  onSelectPost: (post: Post, contextPosts?: Post[]) => void;
}

export const ResurfaceStrip: React.FC<ResurfaceStripProps> = ({ posts, onSelectPost }) => {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      const key = new Date().toISOString().slice(0, 10);
      return sessionStorage.getItem(`instasorter_resurface_hide_${key}`) === '1';
    } catch {
      return false;
    }
  });

  const { heading, items } = useMemo(() => {
    if (posts.length < 6) return { heading: '', items: [] as Post[] };
    const now = new Date();
    const m = now.getMonth();
    const d = now.getDate();

    const onThisDay = posts.filter(p => {
      const ts = p.originalTimestamp || p.importedAt || p.createdAt;
      if (!ts) return false;
      const dt = new Date(ts);
      return dt.getFullYear() < now.getFullYear() && dt.getMonth() === m && dt.getDate() === d;
    });

    if (onThisDay.length > 0) {
      return { heading: 'On this day in your saves', items: onThisDay.slice(0, 6) };
    }

    // Deterministic daily pick from older unaccessed saves
    const sortedOld = [...posts].sort((a, b) => (a.lastAccessedAt || 0) - (b.lastAccessedAt || 0));
    const seed = now.getFullYear() * 366 + m * 31 + d;
    const pool = sortedOld.slice(0, Math.min(sortedOld.length, 40));
    const picked: Post[] = [];
    for (let i = 0; i < Math.min(5, pool.length); i++) {
      const idx = (seed + i * 7) % pool.length;
      if (!picked.some(x => x.id === pool[idx].id)) picked.push(pool[idx]);
    }
    return { heading: 'Rediscover from your archive', items: picked };
  }, [posts]);

  if (dismissed || items.length === 0) return null;

  return (
    <section
      aria-label={heading}
      className="ios-card rounded-[18px] px-3.5 py-3 space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--ios-label)' }}>
          <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--ios-blue)' }} />
          <span>{heading}</span>
        </div>
        <button
          type="button"
          onClick={() => {
            setDismissed(true);
            try {
              sessionStorage.setItem(`instasorter_resurface_hide_${new Date().toISOString().slice(0, 10)}`, '1');
            } catch {
              // ignore
            }
          }}
          aria-label="Dismiss memory strip"
          className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)]"
          style={{ color: 'var(--ios-tertiary-label)' }}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-stretch gap-2 overflow-x-auto no-scrollbar pb-0.5">
        {items.map(post => (
          <button
            key={post.id}
            type="button"
            onClick={() => onSelectPost(post, items)}
            className="w-[104px] shrink-0 rounded-[12px] overflow-hidden border text-left transition-transform active:scale-[0.97]"
            style={{
              borderColor: 'var(--ios-separator)',
              backgroundColor: 'var(--ios-fill-secondary)',
            }}
          >
            <div className="aspect-square w-full overflow-hidden">
              <InstagramImage
                postId={post.id}
                src={getPostDisplayUrl(post)}
                shortcode={post.shortcode}
                mediaStatus={post.mediaStatus}
                alt={post.caption || `@${post.creatorUsername}`}
                preferThumb
                className="w-full h-full"
              />
            </div>
            <div className="px-2 py-1.5 text-[10.5px] font-medium truncate" style={{ color: 'var(--ios-secondary-label)' }}>
              @{post.creatorUsername || 'user'}
            </div>
          </button>
        ))}
      </div>
    </section>
  );
};
