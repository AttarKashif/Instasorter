import React, { useState, useEffect, useRef } from 'react';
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
  Film,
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
  downloadProgressPct?: number;
  downloadPaused?: boolean;
  downloadEtaLabel?: string;
  downloadSpeedLabel?: string;
  onToggleDownloadPause?: () => void;
  unsortedCount?: number;
  onOpenTriage?: () => void;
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
  unsortedCount = 0,
  onOpenTriage,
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
          id: 'reels',
          targetView: 'reels',
          activeMatch: ['reels'],
          label: 'Reels',
          icon: <Film className="w-[17px] h-[17px]" strokeWidth={1.8} />,
          activeIcon: <Film className="w-[17px] h-[17px]" strokeWidth={2.2} />,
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
      id: 'reels',
      targetView: 'reels',
      label: 'Reels',
      renderIcon: active => <Film className="w-[19px] h-[19px]" strokeWidth={active ? 2.25 : 1.85} />,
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
    viewMode === 'reels' ||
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
                  className="brand-mark-animated w-7 h-7 rounded-[9px] flex items-center justify-center shrink-0 text-white shadow-sm cursor-pointer"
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
                    const isDownloadsWithActive = item.id === 'downloads' && activeQueueCount > 0;
                    const ringRadius = 11;
                    const ringCirc = 2 * Math.PI * ringRadius;
                    const ringOffset = ringCirc * (1 - Math.max(0.06, Math.min(1, downloadProgressPct / 100)));
                    return (
                      <div key={item.id} className="relative group/dl">
                        <button
                          type="button"
                          data-testid={`nav-${item.id}`}
                          onClick={() => onSelectView(item.targetView)}
                          aria-current={active ? 'page' : undefined}
                          aria-label={collapsed ? item.label : undefined}
                          title={collapsed ? item.label : undefined}
                          className={`group w-full flex items-center rounded-[11px] text-[13.5px] transition-all duration-200 ease-out whitespace-nowrap min-h-[38px] active:scale-[0.97] ${
                            collapsed ? 'justify-center px-0' : 'justify-between gap-2.5 px-3 hover:translate-x-[2px]'
                          }`}
                          style={{
                            backgroundColor: active ? 'var(--ios-blue-tint)' : 'transparent',
                            color: active ? 'var(--ios-blue)' : 'var(--ios-secondary-label)',
                            fontWeight: active ? 600 : 500,
                          }}
                        >
                          <span className={`flex items-center min-w-0 ${collapsed ? '' : 'gap-2.5'}`}>
                            <span
                              key={active ? `${item.id}-on` : `${item.id}-off`}
                              className={`relative shrink-0 flex items-center justify-center transition-transform duration-200 ${
                                active ? 'animate-nav-bounce' : 'group-hover:scale-110'
                              }`}
                            >
                              {isDownloadsWithActive ? (
                                <span className="relative inline-flex items-center justify-center w-[26px] h-[26px]">
                                  <svg
                                    viewBox="0 0 26 26"
                                    className="w-[26px] h-[26px] -rotate-90"
                                    aria-hidden="true"
                                  >
                                    <circle
                                      cx="13"
                                      cy="13"
                                      r={ringRadius}
                                      fill="none"
                                      stroke="var(--ios-fill-secondary)"
                                      strokeWidth="2.2"
                                    />
                                    <circle
                                      cx="13"
                                      cy="13"
                                      r={ringRadius}
                                      fill="none"
                                      stroke="var(--ios-blue)"
                                      strokeWidth="2.2"
                                      strokeLinecap="round"
                                      strokeDasharray={ringCirc}
                                      strokeDashoffset={ringOffset}
                                      className="transition-[stroke-dashoffset] duration-300"
                                    />
                                  </svg>
                                  <Download className="w-[12px] h-[12px] absolute" style={{ color: 'var(--ios-blue)' }} />
                                </span>
                              ) : (
                                <>
                                  {active ? item.activeIcon : item.icon}
                                </>
                              )}
                            </span>
                            {!collapsed && <span className="truncate">{item.label}</span>}
                          </span>
                          {!collapsed && typeof item.count === 'number' && item.count > 0 && (
                            <span
                              className="text-[11px] font-mono tabular-nums shrink-0 transition-transform duration-200 group-hover:scale-105"
                              style={{
                                color: active ? 'var(--ios-blue)' : 'var(--ios-tertiary-label)',
                              }}
                            >
                              {item.count.toLocaleString()}
                            </span>
                          )}
                        </button>

                        {/* Hover popover for live downloads (#34) */}
                        {isDownloadsWithActive && (
                          <div
                            className="hidden group-hover/dl:block absolute left-full top-0 ml-2 w-52 rounded-[14px] p-3 z-50 ios-glass border text-xs space-y-2"
                            style={{ borderColor: 'var(--ios-separator)', boxShadow: 'var(--ios-shadow-sheet)' }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold" style={{ color: 'var(--ios-label)' }}>
                                {downloadPaused ? 'Paused' : 'Downloading'}
                              </span>
                              <span className="font-mono tabular-nums text-[11px]" style={{ color: 'var(--ios-blue)' }}>
                                {Math.round(downloadProgressPct)}%
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ios-fill)' }}>
                              <div
                                className="h-full rounded-full transition-[width] duration-300"
                                style={{
                                  width: `${Math.max(4, Math.min(100, downloadProgressPct))}%`,
                                  backgroundColor: 'var(--ios-blue)',
                                }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                              <span>{activeQueueCount} left</span>
                              <span>{downloadSpeedLabel || downloadEtaLabel || ''}</span>
                            </div>
                            {onToggleDownloadPause && (
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  onToggleDownloadPause();
                                }}
                                className="ios-btn-tinted w-full py-1.5 rounded-[8px] text-[11.5px] font-semibold"
                              >
                                {downloadPaused ? 'Resume queue' : 'Pause queue'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}

              {/* Unsorted Completion Progress Indicator + One-Click Triage (#32) */}
              {!collapsed && totalBookmarks > 0 && unsortedCount > 0 && onOpenTriage && (
                <div
                  className="mx-1 rounded-[12px] p-2.5 border space-y-1.5"
                  style={{
                    backgroundColor: 'var(--ios-surface-solid)',
                    borderColor: 'var(--ios-separator)',
                  }}
                >
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="font-semibold" style={{ color: 'var(--ios-label)' }}>
                      {unsortedCount.toLocaleString()} unsorted
                    </span>
                    <span className="font-mono tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                      {Math.round(((totalBookmarks - unsortedCount) / Math.max(1, totalBookmarks)) * 100)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ios-fill)' }}>
                    <div
                      className="h-full rounded-full transition-[width] duration-300"
                      style={{
                        width: `${Math.round(((totalBookmarks - unsortedCount) / Math.max(1, totalBookmarks)) * 100)}%`,
                        backgroundColor: 'var(--ios-blue)',
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={onOpenTriage}
                    className="text-[11px] font-semibold hover:underline"
                    style={{ color: 'var(--ios-blue)' }}
                  >
                    Launch Triage →
                  </button>
                </div>
              )}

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
            className={`pt-safe border-b ios-material-nav sticky top-0 z-30 shrink-0 transition-[transform,box-shadow] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform ${
              headerHidden ? '-translate-y-full pointer-events-none' : 'translate-y-0'
            }`}
            style={{
              borderColor: 'var(--ios-separator)',
              boxShadow: scrolled && !headerHidden ? 'var(--ios-glass-shadow)' : 'none',
            }}
          >
            <div className="h-[48px] lg:h-[52px] px-3 sm:px-5 lg:px-6 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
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
                  className="brand-mark-animated lg:hidden w-6 h-6 rounded-[7px] flex items-center justify-center shrink-0 text-white shadow-sm"
                  style={{ background: 'var(--ig-gradient)' }}
                  aria-hidden="true"
                >
                  <Bookmark className="w-3 h-3 fill-current" />
                </div>

                <h1
                  key={pageTitle}
                  className="ios-display text-[17px] lg:text-[17.5px] font-bold tracking-tight truncate whitespace-nowrap animate-view-enter"
                  style={{ color: 'var(--ios-label)' }}
                >
                  {pageTitle}
                </h1>
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                {showHeaderSearch && (
                  <button
                    type="button"
                    onClick={onOpenCommandPalette}
                    aria-label="Open quick jump search"
                    title="Quick jump (⌘K)"
                    className="ios-pill-action w-11 h-11 sm:w-auto sm:h-9 sm:px-3 rounded-full flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap animate-pop-in"
                    style={{ color: 'var(--ios-secondary-label)' }}
                  >
                    <Search className="w-[17px] h-[17px] sm:w-[15px] sm:h-[15px]" />
                    <span className="hidden sm:inline text-xs font-medium">Search</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onChangeTheme(theme === 'light' ? 'dark' : 'light')}
                  aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
                  title={theme === 'light' ? 'Dark mode' : 'Light mode'}
                  className="ios-pill-action w-11 h-11 sm:w-9 sm:h-9 rounded-full flex items-center justify-center shrink-0"
                  style={{ color: 'var(--ios-secondary-label)' }}
                >
                  <span key={theme} className="inline-flex animate-theme-swap">
                    {theme === 'light' ? (
                      <Moon className="w-[17px] h-[17px] sm:w-[15px] sm:h-[15px]" />
                    ) : (
                      <Sun className="w-[17px] h-[17px] sm:w-[15px] sm:h-[15px]" />
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="header-save-btn"
                  onClick={onQuickAddUrl}
                  aria-label="Save new Instagram post"
                  className="group ios-pill-primary px-3.5 sm:px-3.5 rounded-full text-[13px] font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 min-h-[40px] sm:min-h-[34px] shadow-sm"
                >
                  <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5 transition-transform duration-200 group-hover:rotate-90" />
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
            className={`flex-1 w-full pb-[calc(94px+env(safe-area-inset-bottom,0px))] lg:pb-10 focus:outline-none ${
              isFullBleedView
                ? 'max-w-[1560px] mx-auto px-2.5 sm:px-5 lg:px-6 pt-2 sm:pt-3'
                : 'max-w-[980px] mx-auto px-4 sm:px-6 lg:px-8 pt-3 sm:pt-4'
            }`}
          >
            {children}
          </main>
        </div>
      </div>

      {/* Compact 5-Tab Floating Frosted-Glass Mobile Dock */}
      <div className="lg:hidden fixed inset-x-0 bottom-0 z-40 pointer-events-none px-3 pb-[calc(10px+env(safe-area-inset-bottom,0px))] flex justify-center">
        <nav
          aria-label="Primary mobile navigation"
          className="pointer-events-auto ios-bottom-nav w-full max-w-[388px] rounded-full p-1"
        >
          <div className="relative grid grid-cols-5 h-[52px] items-center">
            {/* Fluid sliding active frosted thumb with soft spring overshoot */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-1/5 p-0.5 transition-transform duration-300 ease-[cubic-bezier(0.34,1.35,0.64,1)]"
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
                  className="relative z-10 min-h-[44px] h-full flex flex-col items-center justify-center gap-0.5 rounded-full transition-all duration-150 active:scale-90"
                  style={{
                    color: active ? 'var(--ios-blue)' : 'var(--ios-secondary-label)',
                  }}
                >
                  <span
                    key={active ? `${tab.id}-active` : `${tab.id}-idle`}
                    className={`relative flex items-center justify-center ${active ? 'animate-nav-bounce' : ''}`}
                  >
                    {tab.renderIcon(active)}
                    {tab.id === 'settings' && activeQueueCount > 0 && (
                      <span
                        aria-label={`${activeQueueCount} active downloads`}
                        className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full animate-soft-pulse"
                        style={{
                          backgroundColor: 'var(--ios-blue)',
                          boxShadow: '0 0 0 1.5px var(--ios-surface-solid)',
                        }}
                      />
                    )}
                  </span>
                  <span
                    className="text-[10px] tracking-tight leading-none transition-transform duration-200"
                    style={{
                      fontWeight: active ? 600 : 500,
                      transform: active ? 'translateY(-0.5px)' : 'none',
                    }}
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
