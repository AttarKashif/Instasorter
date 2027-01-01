import React, { useMemo } from 'react';
import { Command } from 'cmdk';
import { AnimatePresence, motion } from 'framer-motion';
import { Collection, ViewMode } from '../../types';
import { backdropVariants, dialogDesktopVariants } from '../../utils/motion';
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

/**
 * Powered by cmdk for fast fuzzy search, accessible keyboard navigation,
 * and smooth spring modal transitions.
 */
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
  const groups = useMemo<{ name: string; items: CommandItem[] }[]>(() => {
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
        label: 'Keyboard shortcuts',
        hint: '?',
        icon: <Keyboard className="w-4 h-4" />,
        onSelect: onOpenShortcuts,
      },
    ];

    const navigate: CommandItem[] = [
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
        label: 'Insights',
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

    return [
      { name: 'Recent posts', items: recentItems },
      { name: 'Actions', items: actions },
      { name: 'Navigate', items: navigate },
      { name: 'Collections', items: colItems },
      { name: 'Creators', items: creatorItems },
      { name: 'Tags', items: tagItems },
    ].filter(g => g.items.length > 0);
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
            className="w-full max-w-lg rounded-[20px] overflow-hidden will-change-transform"
            style={{
              backgroundColor: 'var(--ios-surface-solid)',
              border: '1px solid var(--ios-separator)',
              boxShadow: 'var(--ios-shadow-sheet)',
            }}
            onClick={e => e.stopPropagation()}
          >
            <Command
              label="Command menu"
              loop
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  onClose();
                }
              }}
            >
              <div
                className="flex items-center gap-2.5 px-4 py-3 border-b"
                style={{ borderColor: 'var(--ios-separator)' }}
              >
                <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-tertiary-label)' }} />
                <Command.Input
                  autoFocus
                  placeholder="Jump to collections, @creators, #tags, or actions…"
                  className="flex-1 bg-transparent text-sm focus:outline-none placeholder:text-[var(--ios-tertiary-label)]"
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

              <Command.List className="max-h-[60dvh] sm:max-h-[52vh] overflow-y-auto py-1.5 px-1.5">
                <Command.Empty
                  className="py-10 text-center text-xs"
                  style={{ color: 'var(--ios-tertiary-label)' }}
                >
                  No matching commands or items.
                </Command.Empty>

                {groups.map(group => (
                  <Command.Group
                    key={group.name}
                    heading={group.name}
                    className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-[var(--ios-tertiary-label)]"
                  >
                    {group.items.map(item => (
                      <Command.Item
                        key={item.id}
                        value={`${item.group} ${item.label}`}
                        onSelect={() => {
                          item.onSelect();
                          onClose();
                        }}
                        className="group w-full px-3 py-2 min-h-[40px] rounded-[10px] flex items-center justify-between gap-3 text-left text-[13px] cursor-pointer transition-colors select-none text-[var(--ios-label)] data-[selected=true]:bg-[var(--ios-blue-tint)] data-[selected=true]:text-[var(--ios-blue)]"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <span className="shrink-0 opacity-75 group-data-[selected=true]:opacity-100">
                            {item.icon}
                          </span>
                          <span className="truncate font-medium">{item.label}</span>
                        </span>
                        {item.hint && (
                          <span
                            className="text-[11px] font-mono tabular-nums shrink-0"
                            style={{ color: 'var(--ios-tertiary-label)' }}
                          >
                            {item.hint}
                          </span>
                        )}
                      </Command.Item>
                    ))}
                  </Command.Group>
                ))}
              </Command.List>
            </Command>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
