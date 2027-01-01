import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { Collection, ViewMode } from '../../types';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { PWAInstallButton } from '../pwa/PWAInstallButton';
import { OfflineIndicator } from '../pwa/OfflineIndicator';
import { isPostDragEvent, readDraggedPostIds } from '../../utils/dragDrop';
import { SPRING_SNAPPY } from '../../utils/motion';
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
  Film,
  Instagram,
  Loader2,
  Heart,
  Inbox,
  AlertCircle,
  MoreHorizontal,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';

export type IosTheme = 'light' | 'dark';

const SIDEBAR_STORAGE_KEY = 'instasorter_sidebar_collapsed';

function viewHasLocalSearch(viewMode: ViewMode): boolean {
  return (
    viewMode === 'dashboard' ||
    viewMode === 'offline' ||
    viewMode === 'creators' ||
    viewMode === 'collections'
  );
}

export type InboxPreset = 'all' | 'unsorted' | 'favorites' | 'offline' | 'needs_refresh';

interface WorkspaceShellProps {
  viewMode: ViewMode;
  onSelectView: (mode: ViewMode) => void;
  theme: IosTheme;
  onChangeTheme: (next: IosTheme) => void;
  totalBookmarks: number;
  offlineReadyCount: number;
  unsortedCount?: number;
  favoritesCount?: number;
  needsRefreshCount?: number;
  activeInboxPreset?: InboxPreset;
  onSelectInboxPreset?: (preset: InboxPreset) => void;
  activeQueueCount: number;
  onQuickAddUrl: () => void;
  onQuickImportArchive: () => void;
  collections?: Collection[];
  onDropPostsToCollection?: (collectionId: string, postIds: string[]) => void;
  onSelectCollectionShortcut?: (collectionId: string) => void;
  onOpenCommandPalette?: () => void;
  downloadProgressPct?: number;
  downloadPaused?: boolean;
  downloadEtaLabel?: string;
  downloadSpeedLabel?: string;
  onToggleDownloadPause?: () => void;
  igSession?: { connected: boolean; username?: string; needsReconnect?: boolean } | null;
  helperConnected?: boolean;
  onOpenInstagramLogin?: () => void;
  onOpenSyncHub?: () => void;
  inspectorNode?: React.ReactNode;
  children: React.ReactNode;
}

type MobileTab = 'library' | 'collections' | 'reels' | 'insights' | 'settings';

function getActiveMobileTab(viewMode: ViewMode): MobileTab {
  if (viewMode === 'collections') return 'collections';
  if (viewMode === 'reels') return 'reels';
  if (viewMode === 'insights') return 'insights';
  if (
    viewMode === 'settings' ||
    viewMode === 'storage' ||
    viewMode === 'media-queue' ||
    viewMode === 'import' ||
    viewMode === 'history' ||
    viewMode === 'creators'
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
    case 'reels':
      return 'Reels';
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
  unsortedCount = 0,
  favoritesCount = 0,
  needsRefreshCount = 0,
  activeInboxPreset = 'all',
  onSelectInboxPreset,
  activeQueueCount,
  onQuickAddUrl,
  collections = [],
  onDropPostsToCollection,
  onSelectCollectionShortcut,
  onOpenCommandPalette,
  downloadProgressPct = 0,
  downloadPaused = false,
  downloadEtaLabel,
  downloadSpeedLabel,
  onToggleDownloadPause,
  igSession,
  helperConnected = false,
  onOpenInstagramLogin,
  onOpenSyncHub,
  inspectorNode,
  children,
}) => {
  const isOnline = useOnlineStatus();
  const activeMobileTab = getActiveMobileTab(viewMode);
  const pageTitle = getPageTitle(viewMode);
  const showHeaderSearch = Boolean(onOpenCommandPalette) && !viewHasLocalSearch(viewMode);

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
  const [headerHidden, setHeaderHidden] = useState(false);
  const headerRef = useRef<HTMLElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const lastScrollYRef = useRef(0);
  const headerFocusRef = useRef(false);

  useEffect(() => {
    setHeaderHidden(false);
    lastScrollYRef.current = typeof window !== 'undefined' ? window.scrollY : 0;
    if (progressBarRef.current) {
      progressBarRef.current.style.transform = 'scaleX(0)';
    }
  }, [viewMode]);

  useEffect(() => {
    let rafId = 0;

    const isReducedMotion = () =>
      document.documentElement.classList.contains('reduce-motion') ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const isHeaderLockedVisible = () => {
      if (headerFocusRef.current) return true;
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return true;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return true;
      return false;
    };

    const update = () => {
      rafId = 0;
      const y = Math.max(0, window.scrollY);
      const nextScrolled = y > 24;
      setScrolled(prev => (prev === nextScrolled ? prev : nextScrolled));

      if (progressBarRef.current) {
        const docHeight = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        const pct = Math.min(1, Math.max(0, y / docHeight));
        progressBarRef.current.style.transform = `scaleX(${pct.toFixed(4)})`;
      }

      if (isReducedMotion() || y <= 16 || isHeaderLockedVisible()) {
        setHeaderHidden(prev => (prev ? false : prev));
        lastScrollYRef.current = y;
        return;
      }

      const delta = y - lastScrollYRef.current;
      if (delta > 12 && y > 72) {
        setHeaderHidden(prev => (prev ? prev : true));
        lastScrollYRef.current = y;
      } else if (delta < -8) {
        setHeaderHidden(prev => (prev ? false : prev));
        lastScrollYRef.current = y;
      }
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(update);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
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
      inboxPreset?: InboxPreset;
      isActive: boolean;
      label: string;
      icon: React.ReactNode;
      activeIcon: React.ReactNode;
      count?: number;
    }[];
  }[] = [
    {
      label: 'Library',
      items: [
        {
          id: 'library',
          targetView: 'dashboard',
          inboxPreset: 'all',
          isActive: viewMode === 'dashboard' && activeInboxPreset === 'all',
          label: 'All Posts',
          icon: <Bookmark className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <Bookmark className="w-[17px] h-[17px] fill-current" strokeWidth={2} />,
          count: totalBookmarks,
        },
        ...(onSelectInboxPreset
          ? [
              {
                id: 'unsorted',
                targetView: 'dashboard' as ViewMode,
                inboxPreset: 'unsorted' as InboxPreset,
                isActive: viewMode === 'dashboard' && activeInboxPreset === 'unsorted',
                label: 'Unsorted',
                icon: <Inbox className="w-[17px] h-[17px]" strokeWidth={1.8} />,
                activeIcon: <Inbox className="w-[17px] h-[17px]" strokeWidth={2.2} />,
                count: unsortedCount > 0 ? unsortedCount : undefined,
              },
              {
                id: 'favorites',
                targetView: 'dashboard' as ViewMode,
                inboxPreset: 'favorites' as InboxPreset,
                isActive: viewMode === 'dashboard' && activeInboxPreset === 'favorites',
                label: 'Favorites',
                icon: <Heart className="w-[17px] h-[17px]" strokeWidth={1.8} />,
                activeIcon: <Heart className="w-[17px] h-[17px] fill-current" strokeWidth={2} />,
                count: favoritesCount > 0 ? favoritesCount : undefined,
              },
            ]
          : []),
        {
          id: 'offline',
          targetView: 'offline',
          inboxPreset: 'offline',
          isActive: viewMode === 'offline',
          label: 'Offline Ready',
          icon: <HardDrive className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <HardDrive className="w-[17px] h-[17px]" strokeWidth={2.2} />,
          count: offlineReadyCount > 0 ? offlineReadyCount : undefined,
        },
        ...(onSelectInboxPreset && needsRefreshCount > 0
          ? [
              {
                id: 'needs-refresh',
                targetView: 'dashboard' as ViewMode,
                inboxPreset: 'needs_refresh' as InboxPreset,
                isActive: viewMode === 'dashboard' && activeInboxPreset === 'needs_refresh',
                label: 'Needs Refresh',
                icon: <AlertCircle className="w-[17px] h-[17px]" strokeWidth={1.8} style={{ color: 'var(--ios-orange)' }} />,
                activeIcon: <AlertCircle className="w-[17px] h-[17px]" strokeWidth={2.2} style={{ color: 'var(--ios-orange)' }} />,
                count: needsRefreshCount,
              },
            ]
          : []),
      ],
    },
    {
      label: 'Organize',
      items: [
        {
          id: 'collections',
          targetView: 'collections',
          isActive: viewMode === 'collections',
          label: 'Collections',
          icon: <Folder className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <Folder className="w-[17px] h-[17px] fill-current" strokeWidth={2} />,
          count: collections.length > 0 ? collections.length : undefined,
        },
        {
          id: 'creators',
          targetView: 'creators',
          isActive: viewMode === 'creators',
          label: 'Creators',
          icon: <Users className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <Users className="w-[17px] h-[17px]" strokeWidth={2.2} />,
        },
        {
          id: 'reels',
          targetView: 'reels',
          isActive: viewMode === 'reels',
          label: 'Reels',
          icon: <Film className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <Film className="w-[17px] h-[17px]" strokeWidth={2.2} />,
        },
        {
          id: 'insights',
          targetView: 'insights',
          isActive: viewMode === 'insights',
          label: 'Insights',
          icon: <BarChart3 className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <BarChart3 className="w-[17px] h-[17px]" strokeWidth={2.2} />,
        },
      ],
    },
  ];

  // Clean 4-tab mobile navigation bar (keeping Collections right in the nav bar!)
  const mobileTabs: {
    id: MobileTab;
    targetView?: ViewMode;
    opensSyncHub?: boolean;
    label: string;
    renderIcon: (active: boolean) => React.ReactNode;
  }[] = [
    {
      id: 'library',
      targetView: 'dashboard',
      label: 'Library',
      renderIcon: active => <Bookmark className={`w-[21px] h-[21px] ${active ? 'fill-current' : ''}`} strokeWidth={active ? 2 : 1.75} />,
    },
    {
      id: 'collections',
      targetView: 'collections',
      label: 'Collections',
      renderIcon: active => <Folder className={`w-[21px] h-[21px] ${active ? 'fill-current' : ''}`} strokeWidth={active ? 2 : 1.75} />,
    },
    {
      id: 'reels',
      targetView: 'reels',
      label: 'Reels',
      renderIcon: active => <Film className="w-[21px] h-[21px]" strokeWidth={active ? 2.25 : 1.75} />,
    },
    {
      id: 'insights',
      targetView: 'insights',
      label: 'Analysis',
      renderIcon: active => <BarChart3 className={`w-[21px] h-[21px] ${active ? 'fill-current' : ''}`} strokeWidth={active ? 2 : 1.75} />,
    },
    {
      id: 'settings',
      targetView: 'settings',
      label: 'Settings',
      renderIcon: active => <Settings className="w-[21px] h-[21px]" strokeWidth={active ? 2.35 : 1.75} />,
    },
  ];

  const isFullBleedView =
    viewMode === 'dashboard' ||
    viewMode === 'offline' ||
    viewMode === 'creators' ||
    viewMode === 'collections' ||
    viewMode === 'reels' ||
    viewMode === 'insights';

  return (
    <div className="min-h-dvh flex flex-col" data-view={viewMode}>
      <div className="flex-1 flex min-w-0">
        {/* Categorized Collapsible Translucent Glass Sidebar (lg+) */}
        <aside
          aria-label="Sidebar"
          className={`hidden lg:flex lg:flex-col lg:shrink-0 ios-glass-rail transition-[width] duration-200 ease-out ${
            collapsed ? 'lg:w-[64px]' : 'lg:w-[232px]'
          }`}
        >
          <div className="sticky top-0 h-screen flex flex-col">
            {/* Brand Header */}
            <div
              className={`h-[54px] flex items-center shrink-0 ${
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
                  className="brand-mark-animated w-7 h-7 rounded-[10px] flex items-center justify-center shrink-0 text-white cursor-pointer shadow-sm"
                  style={{ background: 'var(--ig-gradient)' }}
                >
                  <Bookmark className="w-3.5 h-3.5 fill-current" />
                </div>
                {!collapsed && (
                  <span
                    className="ios-display text-[16.5px] font-bold tracking-[-0.02em] whitespace-nowrap shrink-0"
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
                  className="w-8 h-8 rounded-[10px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-all duration-200 hover:scale-105 active:scale-90 shrink-0"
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
              className={`flex-1 py-2 no-scrollbar ${
                collapsed ? 'px-2.5 space-y-2 overflow-visible' : 'px-3 space-y-5 overflow-y-auto'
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
                    const active = item.isActive;
                    return (
                      <div key={item.id} className="relative group/dl">
                        <button
                          type="button"
                          data-testid={`nav-${item.id}`}
                          onClick={() => {
                            if (item.inboxPreset && onSelectInboxPreset) {
                              onSelectInboxPreset(item.inboxPreset);
                            } else {
                              onSelectView(item.targetView);
                            }
                          }}
                          aria-current={active ? 'page' : undefined}
                          aria-label={collapsed ? item.label : undefined}
                          title={collapsed ? item.label : undefined}
                          className={`group relative w-full flex items-center rounded-[11px] text-[13px] transition-colors duration-150 ease-out whitespace-nowrap min-h-[38px] ${
                            active ? '' : 'hover:bg-[var(--ios-fill)]'
                          } active:opacity-75 ${
                            collapsed ? 'justify-center px-0' : 'justify-between gap-2.5 px-3'
                          }`}
                          style={{
                            color: active ? 'var(--ios-label)' : 'var(--ios-secondary-label)',
                            fontWeight: active ? 600 : 500,
                          }}
                        >
                          {active && (
                            <motion.span
                              layoutId="sidebar-active-pill"
                              transition={SPRING_SNAPPY}
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0 rounded-[11px] -z-10"
                              style={{
                                backgroundColor: 'var(--ios-fill)',
                                boxShadow: 'inset 0 0 0 1px var(--ios-separator)',
                              }}
                            />
                          )}
                          <span className={`flex items-center min-w-0 ${collapsed ? '' : 'gap-3'}`}>
                            <span
                              key={active ? `${item.id}-on` : `${item.id}-off`}
                              className={`relative shrink-0 flex items-center justify-center transition-transform duration-150 ${
                                active ? 'scale-[1.03]' : 'group-hover:scale-105'
                              }`}
                            >
                              {active ? item.activeIcon : item.icon}
                            </span>
                            {!collapsed && <span className="truncate">{item.label}</span>}
                          </span>
                          {!collapsed && typeof item.count === 'number' && item.count > 0 && (
                            <span
                              className="text-[11px] font-mono tabular-nums shrink-0"
                              style={{
                                color: active ? 'var(--ios-label)' : 'var(--ios-tertiary-label)',
                              }}
                            >
                              {item.count.toLocaleString()}
                            </span>
                          )}
                        </button>

                        {/* Floating label tooltip when rail is collapsed */}
                        {collapsed && (
                          <div
                            role="tooltip"
                            className="pointer-events-none opacity-0 -translate-x-1 group-hover/dl:opacity-100 group-hover/dl:translate-x-0 transition-[opacity,transform] duration-150 absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 rounded-[10px] text-[12px] font-medium whitespace-nowrap z-50 ios-glass border"
                            style={{
                              borderColor: 'var(--ios-separator)',
                              color: 'var(--ios-label)',
                              boxShadow: 'var(--ios-shadow-sm)',
                            }}
                          >
                            {item.label}
                          </div>
                        )}
                      </div>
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
                        className={`flex items-center rounded-[8px] text-[13px] transition-all text-left ${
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
                  className="mx-1 mt-2 px-3 py-2 rounded-[10px] text-[11.5px] font-medium animate-badge-pop"
                  style={{
                    backgroundColor: 'var(--ios-blue-tint)',
                    color: 'var(--ios-blue)',
                  }}
                >
                  {dropToast}
                </div>
              )}
            </nav>

            {/* Unified Sync & Data Footer */}
            <div
              className={`border-t shrink-0 ${collapsed ? 'p-2 flex flex-col items-center gap-1.5' : 'px-3 py-2.5 space-y-2'}`}
              style={{ borderColor: 'var(--ios-separator)' }}
            >
              {!collapsed && <PWAInstallButton />}
              <button
                type="button"
                data-testid="sidebar-sync-hub-btn"
                onClick={() => (onOpenSyncHub ? onOpenSyncHub() : onSelectView('settings'))}
                title="Sync & Data Hub"
                aria-label="Open Sync and Data Hub"
                className={`w-full rounded-[9px] hover:bg-[var(--ios-fill)] transition-colors flex items-center ${
                  collapsed ? 'w-10 h-10 justify-center p-0' : 'justify-between gap-2 px-2.5 py-2'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {activeQueueCount > 0 && !downloadPaused ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" style={{ color: 'var(--ios-blue)' }} />
                  ) : !isOnline ? (
                    <WifiOff className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-orange)' }} />
                  ) : helperConnected ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-green)' }} />
                  ) : (
                    <RefreshCw className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-tertiary-label)' }} />
                  )}
                  {!collapsed && (
                    <span className="text-[12.5px] font-medium truncate" style={{ color: 'var(--ios-label)' }}>
                      {activeQueueCount > 0
                        ? downloadPaused
                          ? `Paused · ${activeQueueCount}`
                          : `Syncing · ${Math.round(downloadProgressPct)}%`
                        : !isOnline
                        ? 'Offline mode'
                        : 'Sync & Data'}
                    </span>
                  )}
                </span>
                {!collapsed && (
                  <Settings className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ios-tertiary-label)' }} />
                )}
              </button>
              {!collapsed && activeQueueCount > 0 && (
                <div className="h-1 rounded-full overflow-hidden mx-1" style={{ backgroundColor: 'var(--ios-fill)' }}>
                  <div
                    className="h-full rounded-full transition-[width] duration-300"
                    style={{
                      width: `${Math.max(4, Math.min(100, downloadProgressPct))}%`,
                      backgroundColor: downloadPaused ? 'var(--ios-orange)' : 'var(--ios-blue)',
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Translucent Frosted Glass Top Navigation Bar (auto-hides on scroll down) */}
          <header
            ref={headerRef}
            onFocusCapture={() => {
              headerFocusRef.current = true;
              setHeaderHidden(false);
            }}
            onBlurCapture={e => {
              if (!headerRef.current?.contains(e.relatedTarget as Node | null)) {
                headerFocusRef.current = false;
              }
            }}
            className={`pt-safe border-b ios-material-nav sticky top-0 z-30 shrink-0 transition-[transform,box-shadow,border-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform ${
              headerHidden ? '-translate-y-full pointer-events-none' : 'translate-y-0'
            }`}
            style={{
              borderColor: scrolled ? 'var(--ios-separator-strong)' : 'var(--ios-separator)',
              boxShadow: scrolled ? 'var(--ios-shadow-sm)' : 'none',
            }}
          >
            <div className="h-[54px] lg:h-[56px] px-3.5 sm:px-6 lg:px-8 flex items-center justify-between gap-2.5 sm:gap-3">
              <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
                {collapsed && (
                  <button
                    type="button"
                    onClick={toggleCollapsed}
                    className="hidden lg:flex w-9 h-9 rounded-[11px] items-center justify-center hover:bg-[var(--ios-fill)] transition-colors shrink-0"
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
                  className="brand-mark-animated lg:hidden w-7 h-7 rounded-[9px] flex items-center justify-center shrink-0 text-white shadow-sm"
                  style={{ background: 'var(--ig-gradient)' }}
                  aria-hidden="true"
                >
                  <Bookmark className="w-3.5 h-3.5 fill-current" />
                </div>

                <h1
                  key={pageTitle}
                  className="ios-display text-[17.5px] sm:text-[18px] lg:text-[18.5px] font-semibold tracking-[-0.02em] truncate whitespace-nowrap animate-view-enter"
                  style={{ color: 'var(--ios-label)' }}
                >
                  {pageTitle}
                </h1>
              </div>

              <div className="flex items-center gap-0.5 sm:gap-1.5 shrink-0">
                {showHeaderSearch && (
                  <button
                    type="button"
                    onClick={onOpenCommandPalette}
                    aria-label="Open quick jump search"
                    title="Quick jump (⌘K)"
                    className="ios-pill-action w-11 h-11 sm:w-auto sm:h-9 sm:px-3 rounded-[10px] flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    <Search className="w-[19px] h-[19px] sm:w-[16px] sm:h-[16px]" />
                    <span className="hidden sm:inline text-xs font-medium">Search</span>
                  </button>
                )}

                {onOpenInstagramLogin && (
                  <button
                    type="button"
                    data-testid="header-ig-login-btn"
                    onClick={onOpenInstagramLogin}
                    aria-label={
                      helperConnected
                        ? 'Instagram Browser Helper connected'
                        : igSession?.connected && !igSession.needsReconnect
                        ? `Instagram signed in${igSession.username ? ` as @${igSession.username}` : ''}`
                        : igSession?.needsReconnect
                        ? 'Reconnect Instagram account'
                        : 'Connect Instagram'
                    }
                    title={
                      helperConnected
                        ? 'Browser Helper connected'
                        : igSession?.connected && !igSession.needsReconnect
                        ? `Signed in${igSession.username ? ` as @${igSession.username}` : ''}`
                        : igSession?.needsReconnect
                        ? 'Reconnect Instagram'
                        : 'Connect Instagram'
                    }
                    className="ios-pill-action relative w-11 h-11 sm:w-9 sm:h-9 rounded-[10px] flex items-center justify-center shrink-0"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    <Instagram className="w-[19px] h-[19px] sm:w-[16px] sm:h-[16px]" />
                    {(helperConnected || igSession?.connected) && (
                      <span
                        aria-hidden="true"
                        className="absolute top-2 right-2 sm:top-1.5 sm:right-1.5 w-2 h-2 rounded-full ring-2"
                        style={{
                          backgroundColor:
                            !helperConnected && igSession?.needsReconnect ? 'var(--ios-orange)' : 'var(--ios-green)',
                          ['--tw-ring-color' as string]: 'var(--ios-surface)',
                        }}
                      />
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onChangeTheme(theme === 'light' ? 'dark' : 'light')}
                  aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
                  title={theme === 'light' ? 'Dark mode' : 'Light mode'}
                  className="ios-pill-action w-11 h-11 sm:w-9 sm:h-9 rounded-[10px] flex items-center justify-center shrink-0"
                  style={{ color: 'var(--ios-label)' }}
                >
                  <span key={theme} className="inline-flex animate-theme-swap">
                    {theme === 'light' ? (
                      <Moon className="w-[19px] h-[19px] sm:w-[16px] sm:h-[16px]" />
                    ) : (
                      <Sun className="w-[19px] h-[19px] sm:w-[16px] sm:h-[16px]" />
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="header-save-btn"
                  onClick={onQuickAddUrl}
                  aria-label="Save new Instagram post"
                  className="ios-pill-primary ml-0.5 px-3 sm:px-3.5 rounded-[11px] text-[13px] font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 min-h-[40px] sm:min-h-[34px]"
                >
                  <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5" strokeWidth={2.5} />
                  <span>Save</span>
                </button>
              </div>
            </div>
            <div ref={progressBarRef} aria-hidden="true" className="scroll-progress-bar" />
          </header>

          <OfflineIndicator />

          <main
            id="main-content"
            tabIndex={-1}
            className={`flex-1 w-full pb-[calc(98px+env(safe-area-inset-bottom,0px))] lg:pb-10 focus:outline-none ${
              isFullBleedView
                ? 'max-w-[1440px] mx-auto px-3.5 sm:px-6 lg:px-8 pt-3 sm:pt-5'
                : 'max-w-[1040px] mx-auto px-3.5 sm:px-6 lg:px-8 pt-3.5 sm:pt-5'
            }`}
          >
            {children}
          </main>
        </div>

        {/* Optional Docked Right Post Inspector (xl+ desktop 3-pane studio) */}
        {inspectorNode}
      </div>

      {/* Floating Pill-Shaped Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Primary mobile navigation"
        className="lg:hidden fixed inset-x-0 bottom-2 z-40 px-2.5 sm:px-3.5 pb-safe pointer-events-none"
      >
        <div
          className="max-w-[420px] mx-auto ios-glass rounded-full px-1 py-1 pointer-events-auto grid grid-cols-5 items-center"
          style={{
            boxShadow: 'var(--ios-shadow-bottom-nav)',
          }}
        >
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
                className="relative min-w-0 h-12 min-h-[48px] px-0.5 flex flex-col items-center justify-center gap-0.5 rounded-full transition-colors duration-150 active:scale-95"
                style={{
                  color: active ? 'var(--ios-blue)' : 'var(--ios-secondary-label)',
                }}
              >
                {active && (
                  <motion.span
                    layoutId="mobile-nav-pill"
                    transition={SPRING_SNAPPY}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-full -z-10"
                    style={{ backgroundColor: 'var(--ios-blue-tint)' }}
                  />
                )}
                <span
                  key={active ? `${tab.id}-active` : `${tab.id}-idle`}
                  className={`relative flex items-center justify-center ${active ? 'animate-nav-bounce' : ''}`}
                >
                  {tab.renderIcon(active)}
                  {tab.id === 'settings' && activeQueueCount > 0 && (
                    <span
                      aria-label={`${activeQueueCount} active downloads`}
                      className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full"
                      style={{
                        backgroundColor: 'var(--ios-blue)',
                        boxShadow: '0 0 0 1.5px var(--ios-surface)',
                      }}
                    />
                  )}
                </span>
                <span className={`max-w-full truncate text-[10px] leading-none tracking-[-0.01em] ${active ? 'font-semibold' : 'font-medium'}`}>
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
