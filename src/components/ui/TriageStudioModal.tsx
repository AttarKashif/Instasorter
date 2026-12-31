import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Collection, Post } from '../../types';
import { InstagramImage } from './InstagramImage';
import { getPostDisplayUrl, isPostCarousel, isPostVideo } from '../../utils/instagram';
import {
  X,
  Heart,
  SkipForward,
  Trash2,
  Folder,
  Layers,
  Play,
  CheckCircle2,
} from 'lucide-react';

export interface TriageStudioModalProps {
  open: boolean;
  posts: Post[];
  collections: Collection[];
  onClose: () => void;
  onAssignCollection: (postId: string, collectionId: string) => void;
  onToggleFavorite: (postId: string) => void;
  onDeletePost: (postId: string) => void;
}

export const TriageStudioModal: React.FC<TriageStudioModalProps> = ({
  open,
  posts,
  collections,
  onClose,
  onAssignCollection,
  onToggleFavorite,
  onDeletePost,
}) => {
  const [skippedIds, setSkippedIds] = useState<Set<string>>(() => new Set());
  const [processedCount, setProcessedCount] = useState(0);

  const queue = useMemo(() => {
    const unsorted = posts.filter(
      p => (!p.collectionIds || p.collectionIds.length === 0) && !skippedIds.has(p.id)
    );
    return unsorted;
  }, [posts, skippedIds]);

  const current = queue[0] || null;
  const topCollections = useMemo(() => {
    const pinned = collections.filter(c => c.pinned);
    const rest = collections.filter(c => !c.pinned);
    return [...pinned, ...rest].slice(0, 9);
  }, [collections]);

  useEffect(() => {
    if (!open) {
      setSkippedIds(new Set());
      setProcessedCount(0);
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  const handleAssign = (colId: string) => {
    if (!current) return;
    onAssignCollection(current.id, colId);
    setProcessedCount(c => c + 1);
  };

  const handleSkip = () => {
    if (!current) return;
    setSkippedIds(prev => {
      const next = new Set(prev);
      next.add(current.id);
      return next;
    });
  };

  const handleDelete = () => {
    if (!current) return;
    onDeletePost(current.id);
    setProcessedCount(c => c + 1);
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (!current) return;
      const num = Number.parseInt(e.key, 10);
      if (num >= 1 && num <= 9 && topCollections[num - 1]) {
        e.preventDefault();
        handleAssign(topCollections[num - 1].id);
        return;
      }
      if (e.key === 's' || e.key === 'ArrowRight') {
        e.preventDefault();
        handleSkip();
      } else if (e.key === 'f') {
        e.preventDefault();
        onToggleFavorite(current.id);
      } else if (e.key === 'd' || e.key === 'Backspace') {
        e.preventDefault();
        handleDelete();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (typeof document === 'undefined') return null;

  const totalSession = processedCount + queue.length;
  const pct = totalSession > 0 ? Math.round((processedCount / totalSession) * 100) : 100;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          role="dialog"
          aria-modal="true"
          aria-label="Quick triage mode"
          className="fixed inset-0 z-[75] flex flex-col"
          style={{ backgroundColor: 'var(--ios-bg)' }}
        >
          {/* Top Bar */}
          <header
            className="h-[54px] px-4 sm:px-6 border-b flex items-center justify-between gap-4 shrink-0"
            style={{ borderColor: 'var(--ios-separator)', backgroundColor: 'var(--ios-surface)' }}
          >
            <div className="flex items-center gap-3 min-w-0">
              <h2 className="ios-display text-[15px] font-bold whitespace-nowrap" style={{ color: 'var(--ios-label)' }}>
                Quick Triage
              </h2>
              <span className="text-xs font-mono tabular-nums whitespace-nowrap" style={{ color: 'var(--ios-tertiary-label)' }}>
                {queue.length.toLocaleString()} unsorted left
              </span>
            </div>

            <div className="hidden sm:flex items-center gap-2 flex-1 max-w-[240px]">
              <div className="h-1.5 w-full rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ios-fill)' }}>
                <div
                  className="h-full rounded-full transition-[width] duration-300"
                  style={{ width: `${pct}%`, backgroundColor: 'var(--ios-blue)' }}
                />
              </div>
              <span className="text-[11px] font-mono tabular-nums shrink-0" style={{ color: 'var(--ios-tertiary-label)' }}>
                {processedCount}
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="ios-btn-secondary px-3 py-1.5 min-h-[36px] rounded-[8px] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span>Done</span>
            </button>
          </header>

          {/* Main Stage */}
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row items-center justify-center p-4 sm:p-6 gap-6 overflow-y-auto">
            {current ? (
              <>
                <div
                  className="relative w-full max-w-[440px] aspect-[4/5] max-h-[58vh] lg:max-h-[68vh] rounded-[12px] overflow-hidden border shrink-0"
                  style={{
                    borderColor: 'var(--ios-separator)',
                    backgroundColor: 'var(--ios-fill-secondary)',
                  }}
                >
                  <InstagramImage
                    key={current.id}
                    postId={current.id}
                    src={getPostDisplayUrl(current)}
                    alt={current.caption || 'Unsorted post'}
                    shortcode={current.shortcode}
                    mediaStatus={current.mediaStatus}
                    preferThumb={false}
                    className="w-full h-full object-contain"
                  />
                  {(isPostCarousel(current) || isPostVideo(current)) && (
                    <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full bg-black/60 text-white text-[11px] inline-flex items-center gap-1">
                      {isPostCarousel(current) ? <Layers className="w-3 h-3" /> : <Play className="w-3 h-3 fill-current" />}
                      <span>{isPostCarousel(current) ? 'Carousel' : 'Reel'}</span>
                    </span>
                  )}
                  <div className="absolute inset-x-0 bottom-0 p-3 pt-10 bg-gradient-to-t from-black/75 via-black/30 to-transparent text-white">
                    <div className="text-xs font-semibold truncate">
                      @{current.creatorUsername || 'instagram'}
                    </div>
                    {current.caption && (
                      <div className="text-[11.5px] opacity-85 line-clamp-2 mt-0.5">
                        {current.caption}
                      </div>
                    )}
                  </div>
                </div>

                {/* Collection Hotkey Panel */}
                <div className="w-full max-w-[360px] space-y-3">
                  <div className="text-[11px] font-semibold tracking-wide" style={{ color: 'var(--ios-tertiary-label)' }}>
                    Assign to collection {topCollections.length > 0 && <span className="font-mono font-normal">(keys 1–{topCollections.length})</span>}
                  </div>
                  {topCollections.length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--ios-secondary-label)' }}>
                      Create a collection first to sort posts quickly.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5">
                      {topCollections.map((col, idx) => (
                        <button
                          key={col.id}
                          type="button"
                          onClick={() => handleAssign(col.id)}
                          className="w-full px-3 min-h-[42px] rounded-[9px] border flex items-center justify-between gap-2 text-left text-[13px] font-medium hover:bg-[var(--ios-fill)] transition-colors"
                          style={{
                            borderColor: 'var(--ios-separator)',
                            backgroundColor: 'var(--ios-surface)',
                            color: 'var(--ios-label)',
                          }}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ios-tertiary-label)' }} />
                            <span className="truncate">{col.name}</span>
                          </span>
                          <kbd
                            className="hidden sm:inline-flex items-center justify-center w-5 h-5 rounded-[5px] text-[10.5px] font-mono border shrink-0"
                            style={{ borderColor: 'var(--ios-separator)', color: 'var(--ios-tertiary-label)' }}
                          >
                            {idx + 1}
                          </kbd>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Quick Actions */}
                  <div className="pt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleFavorite(current.id)}
                      className="ios-btn-secondary flex-1 min-h-[42px] rounded-[9px] text-xs font-semibold flex items-center justify-center gap-1.5"
                      style={{ color: current.isFavorite ? 'var(--ios-red)' : 'var(--ios-label)' }}
                    >
                      <Heart className={`w-3.5 h-3.5 ${current.isFavorite ? 'fill-current' : ''}`} />
                      <span>Fav (F)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSkip}
                      className="ios-btn-secondary flex-1 min-h-[42px] rounded-[9px] text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <SkipForward className="w-3.5 h-3.5" />
                      <span>Skip (S)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDelete}
                      aria-label="Delete post"
                      className="ios-btn-secondary px-3 min-h-[42px] rounded-[9px] text-xs font-semibold flex items-center justify-center gap-1.5"
                      style={{ color: 'var(--ios-red)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="text-center space-y-3 py-12 max-w-sm">
                <CheckCircle2 className="w-10 h-10 mx-auto" style={{ color: 'var(--ios-green)' }} />
                <h3 className="ios-display text-base font-bold" style={{ color: 'var(--ios-label)' }}>
                  Inbox zero!
                </h3>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--ios-secondary-label)' }}>
                  {processedCount > 0
                    ? `You sorted ${processedCount.toLocaleString()} ${processedCount === 1 ? 'post' : 'posts'} in this session.`
                    : 'Every post is already organized into a collection.'}
                </p>
                <button
                  type="button"
                  onClick={onClose}
                  className="ios-btn-primary px-5 py-2.5 min-h-[42px] rounded-[9px] text-xs font-semibold"
                >
                  Back to Library
                </button>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
