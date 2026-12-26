import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Collection, Post } from '../../types';
import { InstagramImage } from './InstagramImage';
import { SPRING_BOUNCE, SPRING_SOFT, backdropVariants, dialogDesktopVariants } from '../../utils/motion';
import { getPostDisplayUrl, isPostCarousel, isPostVideo } from '../../utils/instagram';
import {
  X,
  Heart,
  Archive,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Check,
  Sparkles,
  Inbox,
  Plus,
  CheckCircle2,
  Layers,
  Play,
} from 'lucide-react';

export type DeckMode = 'triage' | 'resurface';

interface TriageDeckModalProps {
  open: boolean;
  mode: DeckMode;
  posts: Post[];
  collections: Collection[];
  onClose: () => void;
  onUpdatePost: (updated: Post) => void;
  onDeletePost: (id: string) => void;
  onAddCollection?: (name: string, description: string, initialPostIds?: string[]) => Promise<Collection | void>;
  onSelectCreator?: (username: string) => void;
  onNotify?: (message: string) => void;
}

const STATUS_CHIPS: { id: NonNullable<Post['actionStatus']>; label: string }[] = [
  { id: 'to_try', label: 'To try' },
  { id: 'tried', label: 'Tried' },
  { id: 'reference', label: 'Reference' },
];

export const TriageDeckModal: React.FC<TriageDeckModalProps> = ({
  open,
  mode,
  posts,
  collections,
  onClose,
  onUpdatePost,
  onDeletePost,
  onAddCollection,
  onSelectCreator,
  onNotify,
}) => {
  const [queue, setQueue] = useState<Post[]>([]);
  const [index, setIndex] = useState(0);
  const [sortedCount, setSortedCount] = useState(0);
  const [newColName, setNewColName] = useState('');
  const [showNewCol, setShowNewCol] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  // Snapshot queue when opened so sorting a post out doesn't abruptly shift indices mid-session
  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    setQueue(posts);
    setIndex(0);
    setSortedCount(0);
    setShowNewCol(false);
    setNewColName('');
    const t = window.setTimeout(() => closeBtnRef.current?.focus(), 20);
    return () => {
      window.clearTimeout(t);
      prevFocus?.focus?.();
    };
  }, [open, mode]);

  // Keep current post object synced with updates
  const rawCurrent = queue[index] || null;
  const currentPost = rawCurrent
    ? posts.find(p => p.id === rawCurrent.id) || rawCurrent
    : null;

  const advance = (countAsSorted = false) => {
    if (countAsSorted) setSortedCount(c => c + 1);
    setIndex(i => i + 1);
  };

  const goBack = () => {
    setIndex(i => Math.max(0, i - 1));
  };

  const toggleCollection = (colId: string) => {
    if (!currentPost) return;
    const exists = (currentPost.collectionIds || []).includes(colId);
    const nextIds = exists
      ? currentPost.collectionIds.filter(id => id !== colId)
      : [...(currentPost.collectionIds || []), colId];
    onUpdatePost({ ...currentPost, collectionIds: nextIds, lastAccessedAt: Date.now() });
  };

  const handleFavorite = () => {
    if (!currentPost) return;
    onUpdatePost({
      ...currentPost,
      isFavorite: !currentPost.isFavorite,
      lastAccessedAt: Date.now(),
    });
  };

  const handleArchive = () => {
    if (!currentPost) return;
    onUpdatePost({
      ...currentPost,
      isArchived: true,
      actionStatus: 'archived',
      lastAccessedAt: Date.now(),
    });
    onNotify?.('Archived post');
    advance(true);
  };

  const handleDelete = () => {
    if (!currentPost) return;
    const id = currentPost.id;
    onDeletePost(id);
    advance(true);
  };

  const handleKeepAndNext = () => {
    if (!currentPost) return;
    onUpdatePost({ ...currentPost, lastAccessedAt: Date.now() });
    advance(true);
  };

  const handleQuickCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newColName.trim();
    if (!clean || !currentPost || !onAddCollection) return;
    await onAddCollection(clean, '', [currentPost.id]);
    setNewColName('');
    setShowNewCol(false);
    onNotify?.(`Created "${clean}" & added post`);
  };

  const keyHandlersRef = useRef({
    hasPost: Boolean(currentPost),
    onClose,
    handleKeepAndNext,
    goBack,
    handleFavorite,
    handleArchive,
    handleDelete,
    toggleCollection,
    collections,
  });
  keyHandlersRef.current = {
    hasPost: Boolean(currentPost),
    onClose,
    handleKeepAndNext,
    goBack,
    handleFavorite,
    handleArchive,
    handleDelete,
    toggleCollection,
    collections,
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const h = keyHandlersRef.current;
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (e.key === 'Escape') {
        e.preventDefault();
        h.onClose();
        return;
      }
      if (inInput || !h.hasPost) return;

      if (e.key === 'ArrowRight' || e.key.toLowerCase() === 's' || e.key === ' ') {
        e.preventDefault();
        h.handleKeepAndNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        h.goBack();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        h.handleFavorite();
      } else if (e.key.toLowerCase() === 'a') {
        e.preventDefault();
        h.handleArchive();
      } else if (e.key.toLowerCase() === 'd') {
        e.preventDefault();
        h.handleDelete();
      } else if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const targetCol = h.collections[idx];
        if (targetCol) {
          e.preventDefault();
          h.toggleCollection(targetCol.id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (typeof document === 'undefined') return null;

  const isDone = !currentPost || index >= queue.length;
  const pct = queue.length > 0 ? Math.min(100, Math.round((Math.min(index, queue.length) / queue.length) * 100)) : 100;
  const creatorHandle = (currentPost?.creatorUsername || 'instagram_user').replace(/^@/, '');

  return createPortal(
    <AnimatePresence>
      {open && (
    <motion.div
      key="triage-backdrop"
      variants={backdropVariants}
      initial="hidden"
      animate="visible"
      exit="exit"
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-6 bg-black/70 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'triage' ? 'Triage Inbox' : 'Weekly Resurface Deck'}
      onClick={onClose}
    >
      <motion.div
        key="triage-panel"
        variants={dialogDesktopVariants}
        initial="hidden"
        animate="visible"
        exit="exit"
        className="w-full max-w-3xl rounded-t-[28px] sm:rounded-[22px] overflow-hidden flex flex-col max-h-[94dvh] sm:max-h-[92dvh] will-change-transform"
        style={{
          backgroundColor: 'var(--ios-surface-solid)',
          border: '1px solid var(--ios-separator)',
          boxShadow: 'var(--ios-shadow-sheet)',
        }}
        onClick={e => e.stopPropagation()}
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <div className="w-9 h-1 rounded-full" style={{ backgroundColor: 'var(--ios-separator-strong)' }} />
        </div>
        {/* Top Bar */}
        <div
          className="px-4 sm:px-5 py-3.5 border-b flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0"
              style={{ backgroundColor: 'var(--ios-blue-tint)', color: 'var(--ios-blue)' }}
            >
              {mode === 'triage' ? <Inbox className="w-4 h-4" /> : <Sparkles className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <h2 className="ios-display text-[15px] font-bold truncate" style={{ color: 'var(--ios-label)' }}>
                {mode === 'triage' ? 'Triage Inbox' : 'Weekly Resurface Deck'}
              </h2>
              <p className="text-[11.5px] tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                {queue.length === 0
                  ? mode === 'triage'
                    ? 'Everything is already sorted'
                    : 'No older posts to resurface yet'
                  : isDone
                  ? `Session complete · ${sortedCount} reviewed`
                  : `${Math.min(index + 1, queue.length)} of ${queue.length} · ${sortedCount} handled`}
              </p>
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close deck"
            className="w-11 h-11 sm:w-9 sm:h-9 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors shrink-0"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Hairline progress bar */}
        <div className="h-[3px] w-full shrink-0 overflow-hidden" style={{ backgroundColor: 'var(--ios-fill)' }}>
          <div
            className="h-full progress-sheen transition-[width] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{ width: `${pct}%`, backgroundColor: 'var(--ios-blue)' }}
          />
        </div>

        {/* Main Body */}
        {isDone ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={SPRING_SOFT}
            className="py-16 px-6 text-center space-y-4"
          >
            <motion.div
              initial={{ scale: 0.5, rotate: -12 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={SPRING_BOUNCE}
              className="inline-flex"
            >
              <CheckCircle2 className="w-12 h-12 mx-auto" style={{ color: 'var(--ios-green)' }} />
            </motion.div>
            <div className="space-y-1">
              <h3 className="ios-display text-lg font-bold" style={{ color: 'var(--ios-label)' }}>
                {queue.length === 0
                  ? mode === 'triage'
                    ? 'Inbox zero!'
                    : 'All caught up'
                  : 'Nice work — deck complete'}
              </h3>
              <p className="text-sm max-w-sm mx-auto" style={{ color: 'var(--ios-secondary-label)' }}>
                {mode === 'triage'
                  ? 'Every post in this session has been reviewed. Your library stays crisp and organized.'
                  : 'You revisited your forgotten saves for the week. Come back anytime for a fresh deck.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="ios-btn-primary px-6 py-2.5 min-h-[42px] rounded-[10px] text-sm font-semibold"
            >
              Done
            </button>
          </motion.div>
        ) : (
          <>
            <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={currentPost.id}
              initial={{ opacity: 0, x: 28, scale: 0.97, rotate: 0.8 }}
              animate={{ opacity: 1, x: 0, scale: 1, rotate: 0 }}
              exit={{ opacity: 0, x: -32, scale: 0.96, rotate: -0.8 }}
              transition={SPRING_SOFT}
              className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_310px] will-change-transform"
            >
              {/* Left: Clean Instagram-styled Post Stage (creator name + caption) */}
              <div
                className="p-4 sm:p-5 flex flex-col gap-3 border-b md:border-b-0 md:border-r"
                style={{ borderColor: 'var(--ios-separator)' }}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectCreator?.(creatorHandle);
                    onClose();
                  }}
                  className="flex items-center gap-2.5 text-left w-fit group"
                >
                  <div className="ig-avatar-ring shrink-0">
                    <div
                      className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold uppercase"
                      style={{ backgroundColor: 'var(--ios-surface-solid)', color: 'var(--ios-label)' }}
                    >
                      {creatorHandle.charAt(0)}
                    </div>
                  </div>
                  <span
                    className="text-[13.5px] font-semibold group-hover:underline"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    {creatorHandle}
                  </span>
                </button>

                <div className="relative rounded-[14px] overflow-hidden aspect-[4/5] max-h-[300px] sm:max-h-[420px] w-full bg-black/5">
                  <InstagramImage
                    postId={currentPost.id}
                    src={getPostDisplayUrl(currentPost)}
                    shortcode={currentPost.shortcode}
                    mediaStatus={currentPost.mediaStatus}
                    alt={currentPost.caption || `Post by @${creatorHandle}`}
                    className="w-full h-full object-cover"
                  />
                  {(isPostCarousel(currentPost) || isPostVideo(currentPost)) && (
                    <span className="absolute top-2.5 right-2.5 w-7 h-7 rounded-full bg-black/55 backdrop-blur-sm text-white flex items-center justify-center">
                      {isPostCarousel(currentPost) ? (
                        <Layers className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      )}
                    </span>
                  )}
                </div>

                {currentPost.caption && (
                  <p
                    className="text-[13px] leading-relaxed line-clamp-3 sm:line-clamp-4"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    <span className="font-semibold mr-1.5">{creatorHandle}</span>
                    <span>{currentPost.caption}</span>
                  </p>
                )}
              </div>

              {/* Right: Rapid Sorting Controls */}
              <div className="p-4 sm:p-5 flex flex-col gap-4">
                {/* Collections */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold" style={{ color: 'var(--ios-secondary-label)' }}>
                      Assign collections <span className="hidden sm:inline opacity-60 font-normal">(keys 1–9)</span>
                    </span>
                    {onAddCollection && (
                      <button
                        type="button"
                        onClick={() => setShowNewCol(v => !v)}
                        className="text-[12px] font-semibold flex items-center gap-0.5 min-h-[36px] px-1"
                        style={{ color: 'var(--ios-blue)' }}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>New</span>
                      </button>
                    )}
                  </div>

                  {showNewCol && (
                    <form onSubmit={e => void handleQuickCreateCollection(e)} className="flex gap-2 animate-accordion-reveal">
                      <input
                        type="text"
                        value={newColName}
                        onChange={e => setNewColName(e.target.value)}
                        placeholder="Collection name"
                        autoFocus
                        className="ios-input flex-1 min-w-0 rounded-[10px] px-3 py-2 min-h-[44px] sm:min-h-[36px] text-xs focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!newColName.trim()}
                        className="ios-btn-primary px-4 py-2 min-h-[44px] sm:min-h-[36px] rounded-[10px] text-xs font-semibold disabled:opacity-40"
                      >
                        Add
                      </button>
                    </form>
                  )}

                  {collections.length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                      Create a collection above to sort this post.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                      {collections.map((col, i) => {
                        const active = (currentPost.collectionIds || []).includes(col.id);
                        return (
                          <button
                            key={col.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => toggleCollection(col.id)}
                            className={`px-3 py-2 sm:px-2.5 sm:py-1.5 min-h-[40px] sm:min-h-0 rounded-[10px] sm:rounded-[9px] text-xs font-medium flex items-center gap-1.5 transition-colors border ${
                              active ? 'ios-btn-tinted' : 'ios-btn-secondary'
                            }`}
                            style={{
                              borderColor: active ? 'var(--ios-blue)' : 'var(--ios-separator)',
                            }}
                          >
                            {i < 9 && (
                              <span className="hidden sm:inline text-[10px] font-mono opacity-60">{i + 1}</span>
                            )}
                            <span className="truncate max-w-[140px]">{col.name}</span>
                            {active && <Check className="w-3 h-3 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Action Status */}
                <div className="space-y-2">
                  <span className="block text-[12px] font-semibold" style={{ color: 'var(--ios-secondary-label)' }}>
                    Action status
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {STATUS_CHIPS.map(chip => {
                      const active = currentPost.actionStatus === chip.id;
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            onUpdatePost({
                              ...currentPost,
                              actionStatus: active ? 'none' : chip.id,
                              lastAccessedAt: Date.now(),
                            })
                          }
                          className={`px-3.5 py-2 sm:px-3 sm:py-1.5 min-h-[40px] sm:min-h-0 rounded-[10px] sm:rounded-[9px] text-xs font-medium transition-colors ${
                            active ? 'ios-btn-primary' : 'ios-btn-secondary'
                          }`}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Quick Triage Actions */}
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <button
                    type="button"
                    aria-pressed={Boolean(currentPost.isFavorite)}
                    onClick={handleFavorite}
                    className={`min-h-[44px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-1.5 transition-all duration-200 active:scale-95 border ${
                      currentPost.isFavorite ? '' : 'ios-btn-secondary'
                    }`}
                    style={
                      currentPost.isFavorite
                        ? {
                            backgroundColor: 'var(--ios-red-tint)',
                            color: 'var(--ios-red)',
                            borderColor: 'var(--ios-red)',
                          }
                        : { borderColor: 'var(--ios-separator)' }
                    }
                    title="Favorite (F)"
                  >
                    <Heart
                      key={currentPost.isFavorite ? 'liked' : 'unliked'}
                      className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${currentPost.isFavorite ? 'fill-current animate-heart-bounce' : ''}`}
                    />
                    <span>Like</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleArchive}
                    className="ios-btn-secondary min-h-[44px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-1.5"
                    title="Archive (A)"
                  >
                    <Archive className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    <span>Archive</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDelete}
                    className="min-h-[44px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                    style={{ backgroundColor: 'var(--ios-red-tint)', color: 'var(--ios-red)' }}
                    title="Delete (D)"
                  >
                    <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            </motion.div>
            </AnimatePresence>

            {/* Pinned Sticky Deck Navigation Bar (always thumb-reachable on mobile) */}
            <div
              className="shrink-0 px-4 sm:px-5 pt-3 pb-[calc(14px+env(safe-area-inset-bottom,0px))] sm:pb-3.5 border-t flex items-center gap-2"
              style={{
                backgroundColor: 'var(--ios-surface)',
                borderColor: 'var(--ios-separator)',
              }}
            >
              <button
                type="button"
                onClick={goBack}
                disabled={index === 0}
                className="ios-btn-secondary w-12 h-12 sm:w-11 sm:h-11 rounded-[12px] sm:rounded-[10px] flex items-center justify-center disabled:opacity-35 shrink-0"
                aria-label="Previous post"
              >
                <ChevronLeft className="w-5 h-5 sm:w-4 sm:h-4" />
              </button>
              <button
                type="button"
                onClick={handleKeepAndNext}
                className="ios-btn-primary flex-1 h-12 sm:h-11 rounded-[12px] sm:rounded-[10px] text-sm font-semibold flex items-center justify-center gap-1.5"
              >
                <span>{index >= queue.length - 1 ? 'Finish' : mode === 'triage' ? 'Keep & Next' : 'Next Save'}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </>
        )}
      </motion.div>
    </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
