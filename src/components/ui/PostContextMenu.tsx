import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Collection, Post } from '../../types';
import { isSafeHttpUrl } from '../../utils/instagram';
import { popoverVariants, collapseVariants } from '../../utils/motion';
import {
  Check,
  Copy,
  ExternalLink,
  FolderPlus,
  Heart,
  ImagePlus,
  RefreshCw,
  Trash2,
} from 'lucide-react';

interface PostContextMenuProps {
  post: Post;
  x: number;
  y: number;
  collections: Collection[];
  onClose: () => void;
  onToggleFavorite: (id: string) => void;
  onUpdateCollections: (postId: string, collectionIds: string[]) => void;
  onRefreshPost?: (post: Post) => void;
  onAttachCover?: (postId: string) => void;
  onDelete: (id: string) => void;
  onNotify?: (message: string) => void;
}

export const PostContextMenu: React.FC<PostContextMenuProps> = ({
  post,
  x,
  y,
  collections,
  onClose,
  onToggleFavorite,
  onUpdateCollections,
  onRefreshPost,
  onAttachCover,
  onDelete,
  onNotify,
}) => {
  const [showCollections, setShowCollections] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [open, setOpen] = useState(true);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const requestClose = () => {
    setOpen(false);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      onClose();
    }, 150);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose();
    };
    const onScroll = () => requestClose();
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const menuW = 224;
  const estH = showCollections ? 360 : 290;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const left = Math.max(8, Math.min(x, vw - menuW - 8));
  const top = Math.max(8, Math.min(y, vh - estH - 8));
  const originX = x > vw - menuW - 24 ? 'right' : 'left';
  const originY = y > vh - estH - 24 ? 'bottom' : 'top';
  const safeExternalUrl = isSafeHttpUrl(post.postUrl) ? post.postUrl : undefined;

  const copyLink = async () => {
    if (!safeExternalUrl) return;
    try {
      await navigator.clipboard.writeText(safeExternalUrl);
      onNotify?.('Link copied');
    } catch {
      onNotify?.('Could not copy link');
    }
    requestClose();
  };

  const toggleCollection = (colId: string) => {
    const curr = post.collectionIds || [];
    const next = curr.includes(colId) ? curr.filter(id => id !== colId) : [...curr, colId];
    onUpdateCollections(post.id, next);
  };

  const handleDeleteClick = () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = setTimeout(() => setConfirmDelete(false), 3000);
      return;
    }
    onDelete(post.id);
    requestClose();
  };

  const node = (
    <AnimatePresence>
      {open && (
        <div
          key="ctx-backdrop"
          className="fixed inset-0 z-[120]"
          onClick={requestClose}
          onContextMenu={e => {
            e.preventDefault();
            requestClose();
          }}
        >
          <motion.div
            key="ctx-menu"
            role="menu"
            aria-label="Post context menu"
            variants={popoverVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="ios-glass fixed rounded-[14px] py-1.5 text-xs"
            style={{
              left,
              top,
              width: menuW,
              transformOrigin: `${originX} ${originY}`,
              boxShadow: 'var(--ios-shadow-sheet)',
            }}
            onClick={e => e.stopPropagation()}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleFavorite(post.id);
                requestClose();
              }}
              className="w-full px-3 min-h-[34px] text-left font-medium flex items-center gap-2.5 hover:bg-[var(--ios-fill)] transition-colors"
              style={{ color: 'var(--ios-label)' }}
            >
              <Heart
                className={`w-3.5 h-3.5 ${post.isFavorite ? 'fill-[#ff3040] text-[#ff3040]' : ''}`}
              />
              <span>{post.isFavorite ? 'Remove favorite' : 'Favorite'}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => setShowCollections(prev => !prev)}
              className="w-full px-3 min-h-[34px] text-left font-medium flex items-center justify-between gap-2 hover:bg-[var(--ios-fill)] transition-colors"
              style={{ color: 'var(--ios-label)' }}
            >
              <span className="flex items-center gap-2.5">
                <FolderPlus className="w-3.5 h-3.5" style={{ color: 'var(--ios-secondary-label)' }} />
                <span>Add to Collection</span>
              </span>
              <span
                className="text-[10px] transition-transform duration-200 inline-block"
                style={{
                  color: 'var(--ios-tertiary-label)',
                  transform: showCollections ? 'rotate(90deg)' : 'rotate(0deg)',
                }}
              >
                ▸
              </span>
            </button>

            <AnimatePresence initial={false}>
              {showCollections && (
                <motion.div
                  key="ctx-collections"
                  variants={collapseVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="mx-2 my-1 rounded-[10px] max-h-40 overflow-y-auto divide-y origin-top"
                  style={{ backgroundColor: 'var(--ios-fill-secondary)', borderColor: 'var(--ios-separator)' }}
                >
                  {collections.length === 0 ? (
                    <div className="px-2.5 py-2 text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                      No collections yet
                    </div>
                  ) : (
                    collections.map(col => {
                      const inCol = post.collectionIds?.includes(col.id);
                      return (
                        <button
                          key={col.id}
                          type="button"
                          onClick={() => toggleCollection(col.id)}
                          className="w-full px-2.5 min-h-[32px] text-left text-[11.5px] flex items-center justify-between gap-2 hover:bg-[var(--ios-fill)] transition-colors"
                          style={{ color: 'var(--ios-label)' }}
                        >
                          <span className="truncate">{col.name}</span>
                          {inCol && (
                            <Check
                              className="w-3.5 h-3.5 shrink-0 animate-check-pop"
                              style={{ color: 'var(--ios-blue)' }}
                            />
                          )}
                        </button>
                      );
                    })
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {safeExternalUrl && (
              <button
                type="button"
                role="menuitem"
                onClick={() => void copyLink()}
                className="w-full px-3 min-h-[34px] text-left font-medium flex items-center gap-2.5 hover:bg-[var(--ios-fill)] transition-colors"
                style={{ color: 'var(--ios-label)' }}
              >
                <Copy className="w-3.5 h-3.5" style={{ color: 'var(--ios-secondary-label)' }} />
                <span>Copy Link</span>
              </button>
            )}

            {onRefreshPost && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onRefreshPost(post);
                  requestClose();
                }}
                className="w-full px-3 min-h-[34px] text-left font-medium flex items-center gap-2.5 hover:bg-[var(--ios-fill)] transition-colors"
                style={{ color: 'var(--ios-label)' }}
              >
                <RefreshCw className="w-3.5 h-3.5" style={{ color: 'var(--ios-secondary-label)' }} />
                <span>Retry Fetch</span>
              </button>
            )}

            {onAttachCover && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onAttachCover(post.id);
                  requestClose();
                }}
                className="w-full px-3 min-h-[34px] text-left font-medium flex items-center gap-2.5 hover:bg-[var(--ios-fill)] transition-colors"
                style={{ color: 'var(--ios-label)' }}
              >
                <ImagePlus className="w-3.5 h-3.5" style={{ color: 'var(--ios-secondary-label)' }} />
                <span>Attach Cover</span>
              </button>
            )}

            {safeExternalUrl && (
              <a
                href={safeExternalUrl}
                role="menuitem"
                target="_blank"
                rel="noopener noreferrer"
                onClick={requestClose}
                className="w-full px-3 min-h-[34px] text-left font-medium flex items-center gap-2.5 hover:bg-[var(--ios-fill)] transition-colors"
                style={{ color: 'var(--ios-label)' }}
              >
                <ExternalLink className="w-3.5 h-3.5" style={{ color: 'var(--ios-secondary-label)' }} />
                <span>Open on Instagram</span>
              </a>
            )}

            <div role="separator" className="my-1 border-t" style={{ borderColor: 'var(--ios-separator)' }} />

            <button
              type="button"
              role="menuitem"
              onClick={handleDeleteClick}
              className="w-full px-3 min-h-[34px] text-left font-medium flex items-center justify-between gap-2.5 transition-colors hover:bg-[var(--ios-red-tint)]"
              style={{
                color: confirmDelete ? '#ffffff' : 'var(--ios-red)',
                backgroundColor: confirmDelete ? 'var(--ios-red)' : undefined,
              }}
            >
              <span className="flex items-center gap-2.5">
                <Trash2 className="w-3.5 h-3.5" />
                <span>{confirmDelete ? 'Confirm delete?' : 'Delete'}</span>
              </span>
            </button>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );

  return typeof document !== 'undefined' ? createPortal(node, document.body) : node;
};

