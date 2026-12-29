import React, { useState, useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Collection, ViewMode } from '../../types';
import { backdropVariants, dialogDesktopVariants, SPRING_SNAPPY } from '../../utils/motion';
import {
  Search,
  Folder,
  Hash,
  User,
  Bookmark,
  HardDrive,
  UploadCloud,
  Settings,
  Download,
  Plus,
  Keyboard,
  Sun,
  Moon,
  BarChart3,
  Clock,
} from 'lucide-react';

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  collections: Collection[];
  authors: { name: string; count: number }[];
  tags: { name: string; count: number }[];
  recentPosts?: { id: string; label: string; hint?: string }[];
  onSelectRecentPost?: (id: string) => void;
  theme: 'light' | 'dark';
  onSelectView: (view: ViewMode) => void;
  onSelectCollection: (collectionId: string) => void;
  onSelectCreator: (username: string) => void;
  onSelectTag: (tag: string) => void;
  onQuickAddUrl: () => void;
  onToggleTheme: () => void;
  onOpenShortcuts: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  onClose,
  collections,
  authors,
  tags,
  recentPosts = [],
  onSelectRecentPost,
  theme,
  onSelectView,
  onSelectCollection,
  onSelectCreator,
  onSelectTag,
  onQuickAddUrl,
  onToggleTheme,
  onOpenShortcuts,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const prevFocus = document.activeElement as HTMLElement | null;
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      window.clearTimeout(t);
      prevFocus?.focus?.();
    };
  }, [open]);

  const allItems = useMemo<CommandItem[]>(() => {
    const actions: CommandItem[] = [
      {
        id: 'act-add',
        group: 'Actions',
        label: 'Save new Instagram URL',
        hint: 'Add',
        icon: <Plus className="w-4 h-4" />,
        onSelect: onQuickAddUrl,
      },
      {
        id: 'act-theme',
        group: 'Actions',
        label: theme === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode',
        icon: theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />,
        onSelect: onToggleTheme,
      },
      {
        id: 'act-shortcuts',
        group: 'Actions',
        label: 'Keyboard shortcuts cheat sheet',
        hint: '?',
        icon: <Keyboard className="w-4 h-4" />,
        onSelect: onOpenShortcuts,
      },
      {
        id: 'nav-library',
        group: 'Navigate',
        label: 'Library',
        icon: <Bookmark className="w-4 h-4" />,
        onSelect: () => onSelectView('dashboard'),
      },
      {
        id: 'nav-offline',
        group: 'Navigate',
        label: 'Offline posts',
        icon: <HardDrive className="w-4 h-4" />,
        onSelect: () => onSelectView('offline'),
      },
      {
        id: 'nav-collections',
        group: 'Navigate',
        label: 'Collections',
        icon: <Folder className="w-4 h-4" />,
        onSelect: () => onSelectView('collections'),
      },
      {
        id: 'nav-creators',
        group: 'Navigate',
        label: 'Creators',
        icon: <User className="w-4 h-4" />,
        onSelect: () => onSelectView('creators'),
      },
      {
        id: 'nav-insights',
        group: 'Navigate',
        label: 'Library insights & charts',
        icon: <BarChart3 className="w-4 h-4" />,
        onSelect: () => onSelectView('insights'),
      },
      {
        id: 'nav-import',
        group: 'Navigate',
        label: 'Import data',
        icon: <UploadCloud className="w-4 h-4" />,
        onSelect: () => onSelectView('import'),
      },
      {
        id: 'nav-downloads',
        group: 'Navigate',
        label: 'Downloads queue',
        icon: <Download className="w-4 h-4" />,
        onSelect: () => onSelectView('media-queue'),
      },
      {
        id: 'nav-settings',
        group: 'Navigate',
        label: 'Settings & Storage',
        icon: <Settings className="w-4 h-4" />,
        onSelect: () => onSelectView('settings'),
      },
    ];

    const colItems: CommandItem[] = collections.map(c => ({
      id: `col-${c.id}`,
      group: 'Collections',
      label: c.name,
      icon: <Folder className="w-4 h-4" />,
      onSelect: () => onSelectCollection(c.id),
    }));

    const creatorItems: CommandItem[] = authors.slice(0, 60).map(a => ({
      id: `author-${a.name}`,
      group: 'Creators',
      label: `@${a.name}`,
      hint: `${a.count}`,
      icon: <User className="w-4 h-4" />,
      onSelect: () => onSelectCreator(a.name),
    }));

    const tagItems: CommandItem[] = tags.slice(0, 60).map(t => ({
      id: `tag-${t.name}`,
      group: 'Tags',
      label: `#${t.name}`,
      hint: `${t.count}`,
      icon: <Hash className="w-4 h-4" />,
      onSelect: () => onSelectTag(t.name),
    }));

    const recentItems: CommandItem[] = onSelectRecentPost
      ? recentPosts.slice(0, 6).map(rp => ({
          id: `recent-${rp.id}`,
          group: 'Recent posts',
          label: rp.label,
          hint: rp.hint,
          icon: <Clock className="w-4 h-4" />,
          onSelect: () => onSelectRecentPost(rp.id),
        }))
      : [];

    return [...recentItems, ...actions, ...colItems, ...creatorItems, ...tagItems];
  }, [
    recentPosts,
    onSelectRecentPost,
    collections,
    authors,
    tags,
    theme,
    onQuickAddUrl,
    onToggleTheme,
    onOpenShortcuts,
    onSelectView,
    onSelectCollection,
    onSelectCreator,
    onSelectTag,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems.slice(0, 16);
    return allItems
      .filter(item => item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q))
      .slice(0, 24);
  }, [allItems, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const item = filtered[activeIndex];
    if (!item) return;
    document
      .getElementById(`cmd-opt-${item.id}`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, filtered]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(i => (i + 1) % Math.max(1, filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(i => (i - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length));
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      filtered[activeIndex].onSelect();
      onClose();
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="cmd-backdrop"
          variants={backdropVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="fixed inset-0 z-[75] bg-black/50 backdrop-blur-sm flex items-start justify-center pt-[6vh] sm:pt-[12vh] px-3"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label="Command palette"
        >
          <motion.div
            key="cmd-panel"
            variants={dialogDesktopVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="w-full max-w-lg rounded-[22px] overflow-hidden will-change-transform"
            style={{
              backgroundColor: 'var(--ios-surface-solid)',
              border: '1px solid var(--ios-separator)',
              boxShadow: 'var(--ios-shadow-sheet)',
            }}
            onClick={e => e.stopPropagation()}
            onKeyDown={handleKeyDown}
          >
        <div
          className="flex items-center gap-2.5 px-4 py-3 border-b"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-tertiary-label)' }} />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-list"
            aria-autocomplete="list"
            aria-activedescendant={
              filtered[activeIndex] ? `cmd-opt-${filtered[activeIndex].id}` : undefined
            }
            aria-label="Search commands, collections, creators, and tags"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Jump to collections, @creators, #tags, or actions…"
            className="flex-1 bg-transparent text-sm focus:outline-none"
            style={{ color: 'var(--ios-label)' }}
          />
          <button
            type="button"
            onClick={onClose}
            className="sm:hidden text-xs font-semibold px-2 py-1.5 min-h-[36px] shrink-0"
            style={{ color: 'var(--ios-blue)' }}
          >
            Cancel
          </button>
          <kbd
            className="hidden sm:inline-block px-1.5 py-0.5 rounded text-[10px] font-mono"
            style={{ backgroundColor: 'var(--ios-fill)', color: 'var(--ios-tertiary-label)' }}
          >
            ESC
          </kbd>
        </div>

        <div
          id="command-palette-list"
          role="listbox"
          aria-label="Command palette results"
          className="max-h-[60dvh] sm:max-h-[52vh] overflow-y-auto py-1.5"
        >
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
              No matching commands or items.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === activeIndex;
              const prevGroup = idx > 0 ? filtered[idx - 1].group : null;
              return (
                <React.Fragment key={item.id}>
                  {item.group !== prevGroup && (
                    <div
                      role="presentation"
                      className="px-4 pt-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wider"
                      style={{ color: 'var(--ios-tertiary-label)' }}
                    >
                      {item.group}
                    </div>
                  )}
                  <button
                    id={`cmd-opt-${item.id}`}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      item.onSelect();
                      onClose();
                    }}
                    className="relative w-full px-4 py-2 min-h-[40px] flex items-center justify-between gap-3 text-left text-[13px] transition-colors duration-150 active:scale-[0.99]"
                    style={{
                      color: active ? 'var(--ios-blue)' : 'var(--ios-label)',
                    }}
                  >
                    {active && (
                      <motion.span
                        layoutId="cmd-active-row"
                        transition={SPRING_SNAPPY}
                        className="absolute inset-x-1.5 inset-y-0.5 rounded-[10px] pointer-events-none"
                        style={{ backgroundColor: 'var(--ios-blue-tint)' }}
                      />
                    )}
                    <span className={`relative z-10 flex items-center gap-2.5 min-w-0 transition-transform duration-150 ${active ? 'translate-x-0.5' : ''}`}>
                      <span className="shrink-0 opacity-75">{item.icon}</span>
                      <span className="truncate font-medium">{item.label}</span>
                    </span>
                    {item.hint && (
                      <span
                        className="relative z-10 text-[11px] font-mono tabular-nums shrink-0"
                        style={{ color: 'var(--ios-tertiary-label)' }}
                      >
                        {item.hint}
                      </span>
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
