import React, { useState, useEffect } from 'react';
import { Collection, ViewMode } from '../../types';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { PWAInstallButton } from '../pwa/PWAInstallButton';
import { OfflineIndicator } from '../pwa/OfflineIndicator';
import { isPostDragEvent, readDraggedPostIds } from '../../utils/dragDrop';
import {
  Bookmark,
  Folder,
  Settings,
  Plus,
  Sun,
  Moon,
  WifiOff,
  Pin,
  PanelLeftClose,
  PanelLeftOpen,
  Users,
  Download,
  HardDrive,
  Search,
  BarChart3,
} from 'lucide-react';

export type IosTheme = 'light' | 'dark';

const SIDEBAR_STORAGE_KEY = 'instasorter_sidebar_collapsed';

interface WorkspaceShellProps {
  viewMode: ViewMode;
  onSelectView: (mode: ViewMode) => void;
  theme: IosTheme;
  onChangeTheme: (next: IosTheme) => void;
  totalBookmarks: number;
  offlineReadyCount: number;
  activeQueueCount: number;
  onQuickAddUrl: () => void;
  onQuickImportArchive: () => void;
  collections?: Collection[];
  onDropPostsToCollection?: (collectionId: string, postIds: string[]) => void;
  onSelectCollectionShortcut?: (collectionId: string) => void;
  onOpenCommandPalette?: () => void;
  children: React.ReactNode;
}

type MobileTab = 'library' | 'collections' | 'insights' | 'settings';

function getActiveMobileTab(viewMode: ViewMode): MobileTab {
  if (viewMode === 'collections') return 'collections';
  if (viewMode === 'insights') return 'insights';
  if (
    viewMode === 'settings' ||
    viewMode === 'storage' ||
    viewMode === 'media-queue' ||
    viewMode === 'import' ||
    viewMode === 'history'
  ) {
    return 'settings';
  }
  return 'library';
}

function getPageTitle(viewMode: ViewMode): string {
  switch (viewMode) {
    case 'offline':
      return 'Offline';
    case 'creators':
      return 'Creators';
    case 'collections':
      return 'Collections';
    case 'insights':
      return 'Insights';
    case 'import':
    case 'history':
      return 'Import';
    case 'media-queue':
      return 'Downloads';
    case 'storage':
      return 'Storage';
    case 'settings':
      return 'Settings';
    default:
      return 'Library';
  }
}

export const WorkspaceShell: React.FC<WorkspaceShellProps> = ({
  viewMode,
  onSelectView,
  theme,
  onChangeTheme,
  totalBookmarks,
  offlineReadyCount,
  activeQueueCount,
  onQuickAddUrl,
  collections = [],
  onDropPostsToCollection,
  onSelectCollectionShortcut,
  onOpenCommandPalette,
  children,
}) => {
  const isOnline = useOnlineStatus();
  const activeMobileTab = getActiveMobileTab(viewMode);
  const pageTitle = getPageTitle(viewMode);

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const [dropColId, setDropColId] = useState<string | null>(null);
  const [dropToast, setDropToast] = useState<string | null>(null);
  const [isDraggingPost, setIsDraggingPost] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      const next = window.scrollY > 24;
      setScrolled(prev => (prev === next ? prev : next));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const toggleCollapsed = () => {
    setCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  };

  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (isPostDragEvent(e.dataTransfer)) setIsDraggingPost(true);
    };
    const onDragEnd = () => {
      setIsDraggingPost(false);
      setDropColId(null);
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragend', onDragEnd);
    window.addEventListener('drop', onDragEnd);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragend', onDragEnd);
      window.removeEventListener('drop', onDragEnd);
    };
  }, []);

  const pinnedCollections = collections.filter(c => c.pinned);
  const sidebarCollections = isDraggingPost
    ? [...pinnedCollections, ...collections.filter(c => !c.pinned)].slice(0, 8)
    : pinnedCollections.slice(0, 6);

  const handleSidebarDrop = (e: React.DragEvent, col: Collection) => {
    if (!isPostDragEvent(e.dataTransfer)) return;
    e.preventDefault();
    setDropColId(null);
    setIsDraggingPost(false);
    const ids = readDraggedPostIds(e.dataTransfer);
    if (ids.length > 0 && onDropPostsToCollection) {
      onDropPostsToCollection(col.id, ids);
      setDropToast(`Added ${ids.length} ${ids.length === 1 ? 'post' : 'posts'} to ${col.name}`);
      setTimeout(() => setDropToast(null), 2200);
    }
  };

  const navGroups: {
    label: string;
    items: {
      id: string;
      targetView: ViewMode;
      activeMatch: ViewMode[];
      label: string;
      icon: React.ReactNode;
      activeIcon: React.ReactNode;
      count?: number;
    }[];
  }[] = [
    {
      label: 'Browse',
      items: [
        {
          id: 'library',
          targetView: 'dashboard',
          activeMatch: ['dashboard'],
          label: 'Library',
          icon: <Bookmark className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <Bookmark className="w-[17px] h-[17px]" strokeWidth={2.2} />,
          count: totalBookmarks,
        },
        {
          id: 'offline',
          targetView: 'offline',
          activeMatch: ['offline'],
          label: 'Offline',
          icon: <HardDrive className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <HardDrive className="w-[17px] h-[17px]" strokeWidth={2.2} />,
          count: offlineReadyCount > 0 ? offlineReadyCount : undefined,
        },
        {
          id: 'creators',
          targetView: 'creators',
          activeMatch: ['creators'],
          label: 'Creators',
          icon: <Users className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <Users className="w-[17px] h-[17px]" strokeWidth={2.2} />,
        },
        {
          id: 'collections',
          targetView: 'collections',
          activeMatch: ['collections'],
          label: 'Collections',
          icon: <Folder className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <Folder className="w-[17px] h-[17px]" strokeWidth={2.2} />,
          count: collections.length > 0 ? collections.length : undefined,
        },
        {
          id: 'insights',
          targetView: 'insights',
          activeMatch: ['insights'],
          label: 'Insights',
          icon: <BarChart3 className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <BarChart3 className="w-[17px] h-[17px]" strokeWidth={2.2} />,
        },
      ],
    },
    {
      label: 'System',
      items: [
        {
          id: 'downloads',
          targetView: 'media-queue',
          activeMatch: ['media-queue'],
          label: 'Downloads',
          icon: <Download className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <Download className="w-[17px] h-[17px]" strokeWidth={2.2} />,
          count: activeQueueCount > 0 ? activeQueueCount : undefined,
        },
        {
          id: 'settings',
          targetView: 'settings',
          activeMatch: ['settings', 'storage', 'import', 'history'],
          label: 'Settings',
          icon: <Settings className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <Settings className="w-[17px] h-[17px]" strokeWidth={2.2} />,
        },
      ],
    },
  ];

  const mobileTabs: {
    id: MobileTab;
    targetView: ViewMode;
    label: string;
    renderIcon: (active: boolean) => React.ReactNode;
  }[] = [
    {
      id: 'library',
      targetView: 'dashboard',
      label: 'Library',
      renderIcon: active => <Bookmark className="w-[19px] h-[19px]" strokeWidth={active ? 2.25 : 1.85} />,
    },
    {
      id: 'collections',
      targetView: 'collections',
      label: 'Saved',
      renderIcon: active => <Folder className="w-[19px] h-[19px]" strokeWidth={active ? 2.25 : 1.85} />,
    },
    {
      id: 'insights',
      targetView: 'insights',
      label: 'Insights',
      renderIcon: active => <BarChart3 className="w-[19px] h-[19px]" strokeWidth={active ? 2.25 : 1.85} />,
    },
    {
      id: 'settings',
      targetView: 'settings',
      label: 'Settings',
      renderIcon: active => <Settings className="w-[19px] h-[19px]" strokeWidth={active ? 2.25 : 1.85} />,
    },
  ];

  const isFullBleedView =
    viewMode === 'dashboard' ||
    viewMode === 'offline' ||
    viewMode === 'creators' ||
    viewMode === 'collections' ||
    viewMode === 'insights';

  return (
    <div className="min-h-dvh flex flex-col" data-view={viewMode}>
      <div className="flex-1 flex min-w-0">
        {/* Categorized Collapsible Translucent Glass Sidebar (lg+) */}
        <aside
          aria-label="Sidebar"
          className={`hidden lg:flex lg:flex-col lg:shrink-0 ios-glass-rail transition-[width] duration-200 ease-out ${
            collapsed ? 'lg:w-[68px]' : 'lg:w-[232px]'
          }`}
        >
          <div className="sticky top-0 h-screen flex flex-col">
            {/* Brand Header */}
            <div
              className={`h-[56px] flex items-center shrink-0 ${
                collapsed ? 'justify-center px-2' : 'justify-between px-4'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectView('dashboard')}
                aria-label="Instasorter — Go to Library"
                className="flex items-center gap-2.5 min-w-0 text-left"
                title="Instasorter"
              >
                <div
                  className="w-7 h-7 rounded-[9px] flex items-center justify-center shrink-0 text-white shadow-sm"
                  style={{ background: 'var(--ig-gradient)' }}
                >
                  <Bookmark className="w-3.5 h-3.5 fill-current" />
                </div>
                {!collapsed && (
                  <span
                    className="ios-display text-[16.5px] font-bold tracking-tight whitespace-nowrap shrink-0"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    Instasorter
                  </span>
                )}
              </button>

              {!collapsed && (
                <button
                  type="button"
                  onClick={toggleCollapsed}
                  className="w-8 h-8 rounded-[10px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors shrink-0"
                  style={{ color: 'var(--ios-secondary-label)' }}
                  aria-label="Collapse sidebar"
                  aria-expanded={!collapsed}
                  aria-controls="sidebar-nav"
                  title="Collapse sidebar"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Categorized Navigation */}
            <nav
              id="sidebar-nav"
              aria-label="Primary navigation"
              className={`flex-1 py-2 overflow-y-auto no-scrollbar ${
                collapsed ? 'px-2.5 space-y-2' : 'px-3 space-y-5'
              }`}
            >
              {navGroups.map((group, groupIdx) => (
                <div
                  key={group.label}
                  className={
                    groupIdx > 0 && collapsed
                      ? 'pt-2 border-t space-y-1'
                      : 'space-y-1'
                  }
                  style={groupIdx > 0 && collapsed ? { borderColor: 'var(--ios-separator)' } : undefined}
                >
                  {!collapsed && (
                    <div
                      className="px-3 pb-1 text-[11px] font-semibold tracking-wide"
                      style={{ color: 'var(--ios-tertiary-label)' }}
                    >
                      {group.label}
                    </div>
                  )}

                  {group.items.map(item => {
                    const active = item.activeMatch.includes(viewMode);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`nav-${item.id}`}
                        onClick={() => onSelectView(item.targetView)}
                        aria-current={active ? 'page' : undefined}
                        aria-label={collapsed ? item.label : undefined}
                        title={collapsed ? item.label : undefined}
                        className={`w-full flex items-center rounded-[11px] text-[13.5px] transition-colors whitespace-nowrap min-h-[38px] ${
                          collapsed ? 'justify-center px-0' : 'justify-between gap-2.5 px-3'
                        }`}
                        style={{
                          backgroundColor: active ? 'var(--ios-blue-tint)' : 'transparent',
                          color: active ? 'var(--ios-blue)' : 'var(--ios-secondary-label)',
                          fontWeight: active ? 600 : 500,
                        }}
                      >
                        <span className={`flex items-center min-w-0 ${collapsed ? '' : 'gap-2.5'}`}>
                          <span className="relative shrink-0">
                            {active ? item.activeIcon : item.icon}
                            {collapsed && item.id === 'downloads' && activeQueueCount > 0 && (
                              <span
                                className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full"
                                style={{ backgroundColor: 'var(--ios-blue)' }}
                              />
                            )}
                          </span>
                          {!collapsed && <span className="truncate">{item.label}</span>}
                        </span>
                        {!collapsed && typeof item.count === 'number' && item.count > 0 && (
                          <span
                            className="text-[11px] font-mono tabular-nums shrink-0"
                            style={{
                              color: active ? 'var(--ios-blue)' : 'var(--ios-tertiary-label)',
                            }}
                          >
                            {item.count.toLocaleString()}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}

              {/* Pinned Collections & Live Drop Targets */}
              {sidebarCollections.length > 0 && (
                <div
                  className={`pt-3 border-t space-y-1 ${collapsed ? 'flex flex-col items-center' : ''}`}
                  style={{ borderColor: 'var(--ios-separator)' }}
                >
                  {!collapsed && (
                    <div
                      className="px-3 pb-1 text-[11px] font-semibold flex items-center gap-1.5"
                      style={{ color: isDraggingPost ? 'var(--ios-blue)' : 'var(--ios-tertiary-label)' }}
                    >
                      <Pin className="w-3 h-3" />
                      <span>{isDraggingPost ? 'Drop to collect' : 'Pinned'}</span>
                    </div>
                  )}

                  {sidebarCollections.map(col => {
                    const isOver = dropColId === col.id;
                    return (
                      <button
                        key={col.id}
                        type="button"
                        title={isDraggingPost ? `Drop to add to ${col.name}` : col.name}
                        onClick={() => {
                          if (onSelectCollectionShortcut) {
                            onSelectCollectionShortcut(col.id);
                          } else {
                            onSelectView('collections');
                          }
                        }}
                        onDragOver={e => {
                          if (!isPostDragEvent(e.dataTransfer)) return;
                          e.preventDefault();
                          if (dropColId !== col.id) setDropColId(col.id);
                        }}
                        onDragLeave={() => {
                          if (dropColId === col.id) setDropColId(null);
                        }}
                        onDrop={e => handleSidebarDrop(e, col)}
                        className={`flex items-center rounded-[10px] text-[13px] transition-all text-left ${
                          collapsed
                            ? 'w-10 h-10 justify-center p-0'
                            : 'w-full gap-2.5 px-3 py-1.5 min-h-[34px]'
                        }`}
                        style={{
                          backgroundColor: isOver ? 'var(--ios-blue-tint)' : 'transparent',
                          color: isOver ? 'var(--ios-blue)' : 'var(--ios-secondary-label)',
                          outline: isOver ? '1.5px dashed var(--ios-blue)' : 'none',
                        }}
                      >
                        {col.coverImageUrl ? (
                          <img
                            src={col.coverImageUrl}
                            alt=""
                            className={`rounded-[6px] object-cover shrink-0 ${
                              collapsed ? 'w-6 h-6' : 'w-5 h-5'
                            }`}
                          />
                        ) : (
                          <Folder
                            className="w-4 h-4 shrink-0"
                            style={{ color: isOver ? 'var(--ios-blue)' : 'var(--ios-tertiary-label)' }}
                          />
                        )}
                        {!collapsed && <span className="truncate font-medium">{col.name}</span>}
                      </button>
                    );
                  })}
                </div>
              )}

              {dropToast && !collapsed && (
                <div
                  role="status"
                  className="mx-1 mt-2 px-3 py-2 rounded-[10px] text-[11.5px] font-medium"
                  style={{
                    backgroundColor: 'var(--ios-blue-tint)',
                    color: 'var(--ios-blue)',
                  }}
                >
                  {dropToast}
                </div>
              )}
            </nav>

            {/* Quiet Footer (no duplicate Save Post or theme segmented bar) */}
            {!collapsed && (
              <div
                className="px-3.5 py-3 border-t shrink-0 space-y-2 empty:hidden"
                style={{ borderColor: 'var(--ios-separator)' }}
              >
                <PWAInstallButton />
                {!isOnline && (
                  <div
                    className="flex items-center gap-1.5 text-xs px-1"
                    style={{ color: 'var(--ios-orange)' }}
                  >
                    <WifiOff className="w-3.5 h-3.5 shrink-0" />
                    <span>Offline mode</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Translucent Frosted Glass Top Navigation Bar */}
          <header
            className="pt-safe border-b ios-material-nav sticky top-0 z-30 shrink-0 transition-shadow duration-200"
            style={{
              borderColor: 'var(--ios-separator)',
              boxShadow: scrolled ? 'var(--ios-glass-shadow)' : 'none',
            }}
          >
            <div
              className={`px-3.5 sm:px-5 lg:px-6 flex items-center justify-between gap-4 transition-[height] duration-200 ${
                scrolled ? 'h-[44px] lg:h-[48px]' : 'h-[50px] lg:h-[56px]'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {collapsed && (
                  <button
                    type="button"
                    onClick={toggleCollapsed}
                    className="hidden lg:flex w-9 h-9 rounded-[10px] items-center justify-center hover:bg-[var(--ios-fill)] transition-colors shrink-0"
                    style={{ color: 'var(--ios-secondary-label)' }}
                    aria-label="Expand sidebar"
                    aria-expanded={!collapsed}
                    aria-controls="sidebar-nav"
                    title="Expand sidebar"
                  >
                    <PanelLeftOpen className="w-4 h-4" />
                  </button>
                )}

                <div
                  className="lg:hidden w-6 h-6 rounded-[7px] flex items-center justify-center shrink-0 text-white shadow-sm"
                  style={{ background: 'var(--ig-gradient)' }}
                >
                  <Bookmark className="w-3 h-3 fill-current" />
                </div>

                <h1
                  className={`ios-display font-bold tracking-tight truncate whitespace-nowrap transition-[font-size] duration-200 ${
                    scrolled ? 'text-[15.5px] lg:text-[16px]' : 'text-[17px] lg:text-[18px]'
                  }`}
                  style={{ color: 'var(--ios-label)' }}
                >
                  {pageTitle}
                </h1>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {onOpenCommandPalette && (
                  <button
                    type="button"
                    onClick={onOpenCommandPalette}
                    aria-label="Open command palette"
                    title="Quick jump (⌘K)"
                    className="ios-pill-action w-9 h-9 sm:w-auto sm:px-3 sm:py-1.5 rounded-full flex items-center justify-center gap-1.5 transition-all hover:scale-[1.02] active:scale-98 shrink-0"
                    style={{ color: 'var(--ios-secondary-label)' }}
                  >
                    <Search className="w-[16px] h-[16px]" />
                    <span className="hidden sm:inline text-xs font-medium">Search</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onChangeTheme(theme === 'light' ? 'dark' : 'light')}
                  aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
                  title={theme === 'light' ? 'Dark mode' : 'Light mode'}
                  className="ios-pill-action w-9 h-9 rounded-full flex items-center justify-center transition-all hover:scale-[1.02] active:scale-98 shrink-0"
                  style={{ color: 'var(--ios-secondary-label)' }}
                >
                  {theme === 'light' ? (
                    <Moon className="w-[16px] h-[16px]" />
                  ) : (
                    <Sun className="w-[16px] h-[16px]" />
                  )}
                </button>

                <button
                  type="button"
                  data-testid="header-save-btn"
                  onClick={onQuickAddUrl}
                  aria-label="Save new Instagram post"
                  className="ios-pill-primary px-3 sm:px-4 py-1.5 rounded-full text-[13px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[36px] transition-all hover:scale-[1.02] active:scale-98 shadow-sm"
                >
                  <Plus className="w-4 h-4" />
                  <span>Save</span>
                </button>
              </div>
            </div>
          </header>

          <OfflineIndicator />

          <main
            id="main-content"
            tabIndex={-1}
            className={`flex-1 w-full pb-[calc(94px+env(safe-area-inset-bottom,0px))] lg:pb-10 focus:outline-none ${
              isFullBleedView
                ? 'max-w-[1560px] mx-auto px-2.5 sm:px-5 lg:px-6 pt-3 sm:pt-4'
                : 'max-w-[980px] mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6'
            }`}
          >
            {children}
          </main>
        </div>
      </div>

      {/* Compact 4-Tab Floating Frosted-Glass Mobile Dock */}
      <div className="lg:hidden fixed inset-x-0 bottom-0 z-40 pointer-events-none px-4 pb-[calc(10px+env(safe-area-inset-bottom,0px))] flex justify-center">
        <nav
          aria-label="Primary mobile navigation"
          className="pointer-events-auto ios-bottom-nav w-full max-w-[336px] rounded-full p-1"
        >
          <div className="relative grid grid-cols-4 h-[50px] items-center">
            {/* Fluid sliding active frosted thumb */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-1/4 p-0.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{
                transform: `translate3d(${Math.max(0, mobileTabs.findIndex(t => t.id === activeMobileTab)) * 100}%, 0, 0)`,
              }}
            >
              <span
                className="block w-full h-full rounded-full"
                style={{ backgroundColor: 'var(--ios-blue-tint)' }}
              />
            </div>
            {mobileTabs.map(tab => {
              const active = activeMobileTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`mobile-nav-${tab.id}`}
                  aria-current={active ? 'page' : undefined}
                  aria-label={tab.label}
                  onClick={() => onSelectView(tab.targetView)}
                  className="relative z-10 min-h-[44px] h-full flex flex-col items-center justify-center gap-0.5 rounded-full transition-colors active:scale-95"
                  style={{
                    color: active ? 'var(--ios-blue)' : 'var(--ios-secondary-label)',
                  }}
                >
                  <span className="relative flex items-center justify-center">
                    {tab.renderIcon(active)}
                    {tab.id === 'settings' && activeQueueCount > 0 && (
                      <span
                        aria-label={`${activeQueueCount} active downloads`}
                        className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full"
                        style={{
                          backgroundColor: 'var(--ios-blue)',
                          boxShadow: '0 0 0 1.5px var(--ios-surface-solid)',
                        }}
                      />
                    )}
                  </span>
                  <span
                    className="text-[10px] tracking-tight leading-none"
                    style={{ fontWeight: active ? 600 : 500 }}
                  >
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
};
