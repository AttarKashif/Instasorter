import React, { useMemo, useState } from 'react';
import { Calendar, Heart, Inbox, X } from 'lucide-react';
import { Post } from '../../types';

interface RediscoverStripProps {
  posts: Post[];
  unsortedCount: number;
  onSelectPost: (post: Post, contextPosts?: Post[]) => void;
  onOpenTriage?: () => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export const RediscoverStrip: React.FC<RediscoverStripProps> = ({
  posts,
  unsortedCount,
  onSelectPost,
  onOpenTriage,
}) => {
  const [dismissed, setDismissed] = useState(false);

  const insights = useMemo(() => {
    const now = new Date();
    const month = now.getMonth();
    const day = now.getDate();
    const year = now.getFullYear();
    const thirtyDaysAgo = now.getTime() - 30 * DAY_MS;

    const onThisDay: Post[] = [];
    const forgottenFavorites: Post[] = [];

    const getPostTs = (p: Post): number => {
      if (p.timestamp) {
        const parsed = Date.parse(p.timestamp);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
      return p.importedAt || p.createdAt || 0;
    };

    for (let i = 0; i < posts.length; i++) {
      const p = posts[i];
      const ts = getPostTs(p);
      if (ts) {
        const d = new Date(ts);
        if (d.getMonth() === month && d.getDate() === day && d.getFullYear() < year) {
          onThisDay.push(p);
        }
      }
      if (p.isFavorite) {
        const lastTouch = p.lastOpenedAt || p.lastAccessedAt || p.importedAt || p.createdAt || 0;
        if (lastTouch > 0 && lastTouch < thirtyDaysAgo) {
          forgottenFavorites.push(p);
        }
      }
    }

    onThisDay.sort((a, b) => getPostTs(b) - getPostTs(a));
    forgottenFavorites.sort(
      (a, b) => (a.lastOpenedAt || a.lastAccessedAt || 0) - (b.lastOpenedAt || b.lastAccessedAt || 0)
    );

    return { onThisDay, forgottenFavorites };
  }, [posts]);

  const hasCards =
    insights.onThisDay.length > 0 ||
    insights.forgottenFavorites.length > 0 ||
    (Boolean(onOpenTriage) && unsortedCount > 0);

  if (dismissed || !hasCards || posts.length < 10) return null;

  const firstMemory = insights.onThisDay[0];
  const firstMemoryTs = firstMemory
    ? (firstMemory.timestamp ? Date.parse(firstMemory.timestamp) : 0) ||
      firstMemory.importedAt ||
      firstMemory.createdAt ||
      0
    : 0;
  const firstMemoryYear = firstMemoryTs > 0 ? new Date(firstMemoryTs).getFullYear() : null;
  const firstForgotten = insights.forgottenFavorites[0];

  return (
    <section
      aria-label="Rediscover saved posts"
      className="rounded-[12px] border px-3 py-2.5 sm:px-3.5 sm:py-3"
      style={{
        backgroundColor: 'var(--ios-surface)',
        borderColor: 'var(--ios-separator)',
      }}
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <span
          className="text-[11.5px] font-semibold tracking-[0.01em]"
          style={{ color: 'var(--ios-secondary-label)' }}
        >
          Rediscover
        </span>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss rediscover strip"
          className="p-1 -m-1 rounded-md hover:bg-[var(--ios-fill)] transition-colors"
          style={{ color: 'var(--ios-tertiary-label)' }}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-stretch gap-2 overflow-x-auto no-scrollbar pb-0.5">
        {firstMemory && (
          <button
            type="button"
            onClick={() => onSelectPost(firstMemory, insights.onThisDay)}
            className="min-w-[200px] sm:min-w-[220px] flex-1 text-left rounded-[10px] border px-3 py-2.5 min-h-[56px] flex items-center gap-2.5 transition-colors hover:bg-[var(--ios-fill-secondary)] active:scale-[0.98]"
            style={{ borderColor: 'var(--ios-separator)' }}
          >
            <Calendar className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-blue)' }} />
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold truncate" style={{ color: 'var(--ios-label)' }}>
                On this day{firstMemoryYear ? ` · ${firstMemoryYear}` : ''}
              </div>
              <div className="text-[11.5px] truncate tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                {insights.onThisDay.length} {insights.onThisDay.length === 1 ? 'post' : 'posts'} from prior years
              </div>
            </div>
          </button>
        )}

        {firstForgotten && (
          <button
            type="button"
            onClick={() => onSelectPost(firstForgotten, insights.forgottenFavorites)}
            className="min-w-[200px] sm:min-w-[220px] flex-1 text-left rounded-[10px] border px-3 py-2.5 min-h-[56px] flex items-center gap-2.5 transition-colors hover:bg-[var(--ios-fill-secondary)] active:scale-[0.98]"
            style={{ borderColor: 'var(--ios-separator)' }}
          >
            <Heart className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-red)' }} />
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold truncate" style={{ color: 'var(--ios-label)' }}>
                Forgotten favorites
              </div>
              <div className="text-[11.5px] truncate tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                {insights.forgottenFavorites.length} saved gems unopened 30d+
              </div>
            </div>
          </button>
        )}

        {onOpenTriage && unsortedCount > 0 && (
          <button
            type="button"
            onClick={onOpenTriage}
            className="min-w-[190px] sm:min-w-[210px] flex-1 text-left rounded-[10px] border px-3 py-2.5 min-h-[56px] flex items-center gap-2.5 transition-colors hover:bg-[var(--ios-fill-secondary)] active:scale-[0.98]"
            style={{ borderColor: 'var(--ios-separator)' }}
          >
            <Inbox className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-orange)' }} />
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold truncate" style={{ color: 'var(--ios-label)' }}>
                Unsorted backlog
              </div>
              <div className="text-[11.5px] truncate tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                {unsortedCount.toLocaleString()} ready for quick triage
              </div>
            </div>
          </button>
        )}
      </div>
    </section>
  );
};
