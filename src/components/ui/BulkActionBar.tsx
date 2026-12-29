import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Collection } from '../../types';
import { floatingBarVariants, popoverUpVariants, SPRING_SNAPPY } from '../../utils/motion';
import {
  Check,
  Download,
  FolderPlus,
  Heart,
  Pin,
  Tag,
  Trash2,
  X,
} from 'lucide-react';

interface BulkActionBarProps {
  selectedIds: string[];
  totalVisibleCount: number;
  collections: Collection[];
  onSelectAll: () => void;
  onInvertSelection?: () => void;
  onClearSelection: () => void;
  onBulkAddToCollection: (collectionId: string) => void;
  onBulkAddTags: (tags: string[]) => void;
  onBulkFavorite: () => void;
  onBulkPin?: () => void;
  onBulkExport?: () => void;
  onBulkDelete: () => void;
}

export const BulkActionBar: React.FC<BulkActionBarProps> = ({
  selectedIds,
  totalVisibleCount,
  collections,
  onSelectAll,
  onInvertSelection,
  onClearSelection,
  onBulkAddToCollection,
  onBulkAddTags,
  onBulkFavorite,
  onBulkPin,
  onBulkExport,
  onBulkDelete,
}) => {
  const [openMenu, setOpenMenu] = useState<'none' | 'move' | 'tag' | 'delete'>('none');
  const [tagInput, setTagInput] = useState('');

  useEffect(() => {
    if (selectedIds.length === 0) {
      setOpenMenu('none');
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (openMenu !== 'none') setOpenMenu('none');
        else onClearSelection();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedIds.length, openMenu, onClearSelection]);

  if (typeof document === 'undefined') return null;

  const allSelected = totalVisibleCount > 0 && selectedIds.length >= totalVisibleCount;

  const submitTags = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = tagInput
      .split(/[\s,]+/)
      .map(t => t.replace(/^#+/, '').trim().toLowerCase())
      .filter(Boolean);
    if (parsed.length === 0) return;
    onBulkAddTags(Array.from(new Set(parsed)));
    setTagInput('');
    setOpenMenu('none');
  };

  return createPortal(
    <AnimatePresence>
      {selectedIds.length > 0 && (
        <motion.div
          key="bulk-action-bar"
          variants={floatingBarVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="fixed left-1/2 -translate-x-1/2 z-[55] w-[calc(100%-24px)] max-w-[700px] bottom-[calc(86px+env(safe-area-inset-bottom,0px))] lg:bottom-6"
          role="region"
          aria-label="Bulk actions"
        >
          {/* Popover Panels above bar */}
          <AnimatePresence mode="wait">
            {openMenu === 'move' && (
              <motion.div
                key="bulk-move"
                variants={popoverUpVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="ios-glass origin-bottom mb-2 rounded-[20px] p-2 max-h-60 overflow-y-auto"
                style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
              >
                <div
                  className="px-3 py-1.5 text-[11px] font-semibold flex items-center justify-between border-b"
                  style={{ color: 'var(--ios-tertiary-label)', borderColor: 'var(--ios-separator)' }}
                >
                  <span>Add {selectedIds.length} posts to collection</span>
                  <button
                    type="button"
                    onClick={() => setOpenMenu('none')}
                    className="p-1 rounded-full hover:bg-[var(--ios-fill)] transition-colors"
                    aria-label="Close collection menu"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {collections.length === 0 ? (
                  <div className="px-3 py-4 text-xs text-center" style={{ color: 'var(--ios-tertiary-label)' }}>
                    No collections yet. Create one in Collections.
                  </div>
                ) : (
                  <div className="divide-y" style={{ borderColor: 'var(--ios-separator)' }}>
                    {collections.map(col => (
                      <button
                        key={col.id}
                        type="button"
                        onClick={() => {
                          onBulkAddToCollection(col.id);
                          setOpenMenu('none');
                        }}
                        className="w-full px-3 py-2.5 min-h-[42px] text-left text-xs font-medium hover:bg-[var(--ios-fill)] flex items-center justify-between gap-2 rounded-[10px] transition-colors"
                        style={{ color: 'var(--ios-label)' }}
                      >
                        <span className="truncate">{col.name}</span>
                        <Check className="w-3.5 h-3.5 opacity-0" />
                      </button>
                    ))}
                  </div>
                )}
              </motion.div>
            )}

            {openMenu === 'tag' && (
              <motion.form
                key="bulk-tag"
                variants={popoverUpVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                onSubmit={submitTags}
                className="ios-glass origin-bottom mb-2 rounded-[20px] p-3 flex items-center gap-2"
                style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
              >
                <input
                  type="text"
                  autoFocus
                  aria-label="Tags to add to selected posts"
                  value={tagInput}
                  onChange={e => setTagInput(e.target.value)}
                  placeholder="Add tags (e.g. minimal, inspo, ui)"
                  className="ios-input flex-1 rounded-[12px] px-3 py-2 text-xs min-h-[40px]"
                />
                <button
                  type="submit"
                  className="ios-btn-primary px-3.5 min-h-[40px] rounded-full text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  Apply
                </button>
                <button
                  type="button"
                  onClick={() => setOpenMenu('none')}
                  className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)] shrink-0 transition-colors"
                  style={{ color: 'var(--ios-secondary-label)' }}
                  aria-label="Cancel tagging"
                >
                  <X className="w-4 h-4" />
                </button>
              </motion.form>
            )}

            {openMenu === 'delete' && (
              <motion.div
                key="bulk-delete"
                variants={popoverUpVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="ios-glass origin-bottom mb-2 rounded-[20px] p-3 flex items-center justify-between gap-3 flex-wrap"
                style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
              >
                <span className="text-xs font-medium" style={{ color: 'var(--ios-label)' }}>
                  Delete {selectedIds.length.toLocaleString()} {selectedIds.length === 1 ? 'post' : 'posts'} from your library?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setOpenMenu('none')}
                    className="ios-btn-secondary px-3 py-1.5 min-h-[36px] rounded-full text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.94 }}
                    onClick={() => {
                      onBulkDelete();
                      setOpenMenu('none');
                    }}
                    className="px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-semibold text-white"
                    style={{ backgroundColor: 'var(--ios-red)' }}
                  >
                    Delete
                  </motion.button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Main Docked Bar */}
          <div
            className="ios-glass rounded-[22px] px-2.5 sm:px-3 py-2 flex items-center justify-between gap-1.5 sm:gap-2"
            style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
          >
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <button
                type="button"
                onClick={onClearSelection}
                className="w-10 h-10 sm:w-9 sm:h-9 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)] shrink-0 transition-colors"
                style={{ color: 'var(--ios-secondary-label)' }}
                aria-label="Clear selection"
                title="Clear selection (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
              <motion.span
                key={selectedIds.length}
                initial={{ scale: 0.8, opacity: 0.6 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={SPRING_SNAPPY}
                className="text-xs sm:text-[13px] font-semibold tabular-nums whitespace-nowrap truncate"
                style={{ color: 'var(--ios-label)' }}
              >
                {selectedIds.length.toLocaleString()}
                <span className="hidden xs:inline sm:inline"> selected</span>
              </motion.span>
              <button
                type="button"
                onClick={allSelected ? onClearSelection : onSelectAll}
                className="text-xs font-semibold hover:underline whitespace-nowrap shrink-0 hidden sm:inline"
                style={{ color: 'var(--ios-blue)' }}
              >
                {allSelected ? 'Clear all' : 'Select all'}
              </button>
              {onInvertSelection && totalVisibleCount > 0 && !allSelected && (
                <>
                  <span aria-hidden="true" className="hidden md:inline text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>·</span>
                  <button
                    type="button"
                    onClick={onInvertSelection}
                    className="text-xs font-medium hover:underline whitespace-nowrap shrink-0 hidden md:inline"
                    style={{ color: 'var(--ios-secondary-label)' }}
                    title="Invert selection among visible posts"
                  >
                    Invert
                  </button>
                </>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setOpenMenu(prev => (prev === 'move' ? 'none' : 'move'))}
                className={`min-w-[40px] px-2.5 sm:px-3 min-h-[40px] sm:min-h-[36px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                  openMenu === 'move' ? 'ios-btn-tinted' : 'ios-btn-secondary'
                }`}
                title="Move to collection"
                aria-label="Move to collection"
                aria-expanded={openMenu === 'move'}
              >
                <FolderPlus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                <span className="hidden sm:inline">Move</span>
              </button>

              <button
                type="button"
                onClick={() => setOpenMenu(prev => (prev === 'tag' ? 'none' : 'tag'))}
                className={`min-w-[40px] px-2.5 sm:px-3 min-h-[40px] sm:min-h-[36px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                  openMenu === 'tag' ? 'ios-btn-tinted' : 'ios-btn-secondary'
                }`}
                title="Add tags"
                aria-label="Add tags"
                aria-expanded={openMenu === 'tag'}
              >
                <Tag className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                <span className="hidden sm:inline">Tag</span>
              </button>

              <button
                type="button"
                onClick={onBulkFavorite}
                className="ios-btn-secondary min-w-[40px] px-2.5 sm:px-3 min-h-[40px] sm:min-h-[36px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-1.5"
                title="Favorite selected"
                aria-label="Favorite selected"
              >
                <Heart className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                <span className="hidden md:inline">Favorite</span>
              </button>

              {onBulkPin && (
                <button
                  type="button"
                  onClick={onBulkPin}
                  className="ios-btn-secondary min-w-[40px] px-2.5 sm:px-3 min-h-[40px] sm:min-h-[36px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-1.5"
                  title="Pin offline previews"
                  aria-label="Pin selected offline previews"
                >
                  <Pin className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                </button>
              )}

              {onBulkExport && (
                <button
                  type="button"
                  onClick={onBulkExport}
                  className="ios-btn-secondary min-w-[40px] px-2.5 sm:px-3 min-h-[40px] sm:min-h-[36px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-1.5"
                  title="Export selected as JSON"
                  aria-label="Export selected"
                >
                  <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setOpenMenu(prev => (prev === 'delete' ? 'none' : 'delete'))}
                className="min-w-[40px] px-2.5 sm:px-3 min-h-[40px] sm:min-h-[36px] rounded-[10px] text-xs font-semibold flex items-center justify-center gap-1.5 transition-transform active:scale-95"
                style={{
                  backgroundColor: 'var(--ios-red-tint)',
                  color: 'var(--ios-red)',
                }}
                title="Delete selected"
                aria-label="Delete selected"
                aria-expanded={openMenu === 'delete'}
              >
                <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                <span className="hidden sm:inline">Delete</span>
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

