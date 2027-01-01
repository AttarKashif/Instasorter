import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  AreaChart,
  Area,
} from 'recharts';
import { Collection, Post, StorageSettings, StorageStats } from '../../types';
import { localDb } from '../../storage/indexedDbStore';
import { formatBytes, getPostDisplayUrl } from '../../utils/instagram';
import { EASE_SMOOTH } from '../../utils/motion';
import { AnimatedNumber } from '../../components/ui/AnimatedNumber';
import { InstagramImage } from '../../components/ui/InstagramImage';
import { IosSegmentedControl } from '../../components/ios/IosSegmentedControl';
import {
  ArrowUpRight,
  BarChart3,
  Calendar,
  Download,
  EyeOff,
  Folder,
  Hash,
  Plus,
  TrendingDown,
  TrendingUp,
  UploadCloud,
  Wand2,
  X,
} from 'lucide-react';
import {
  DAY_MS,
  MediaFilter,
  TimeRange,
  buildActivityHeatmapAndHabits,
  buildWeeklyDigest,
  computeDeltaPct,
  exportInsightsReportCsv,
  formatBucketKey,
  getPostMediaBucket,
  getPostTimestampMs,
  getRangeDurationMs,
  getRangeLabel,
  getUnopenedPosts,
} from './insightsMetrics';

type CreatorChartMode = 'trend' | 'ranking' | 'mix';
type ActivityChartMode = 'periodic' | 'cumulative';
type RhythmMode = 'heatmap' | 'weekday';

interface InsightsViewProps {
  posts: Post[];
  collections: Collection[];
  settings: StorageSettings;
  theme: 'light' | 'dark';
  onSelectCreator: (username: string) => void;
  onSelectCollection: (collectionId: string) => void;
  onSelectTag: (tag: string) => void;
  onOpenOffline: () => void;
  onOpenLibrary: () => void;
  onOpenStorage: () => void;
  onQuickAddUrl: () => void;
  onOpenImport: () => void;
  onSelectPost?: (post: Post) => void;
  onOpenAutoRules?: () => void;
  onExportFeedback?: (message: string) => void;
  onDrillDownLabel?: (label: string) => void;
}

const SERIES_COLORS_LIGHT = ['#0095f6', '#0d9488', '#833ab4', '#fd1d1d', '#f77737'];
const SERIES_COLORS_DARK = ['#38a5ff', '#2dd4bf', '#c084fc', '#fb7185', '#fbbf24'];

const MEDIA_META: Record<
  Exclude<MediaFilter, 'all'>,
  { label: string; light: string; dark: string }
> = {
  photo: { label: 'Photos', light: '#0095f6', dark: '#38a5ff' },
  carousel: { label: 'Carousels', light: '#833ab4', dark: '#c084fc' },
  reel: { label: 'Reels', light: '#0d9488', dark: '#2dd4bf' },
  video: { label: 'Videos', light: '#f77737', dark: '#fbbf24' },
};

const HEATMAP_COLORS_LIGHT = ['rgba(0,0,0,0.05)', '#bae6fd', '#38bdf8', '#0095f6', '#0064b7'];
const HEATMAP_COLORS_DARK = ['rgba(255,255,255,0.07)', '#0c4a6e', '#0284c7', '#38a5ff', '#7dd3fc'];

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number | string;
    color?: string;
    payload?: Record<string, unknown>;
  }>;
  label?: string;
  valueFormatter?: (value: number) => string;
}

const ChartTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  label,
  valueFormatter,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.14, ease: EASE_SMOOTH }}
      className="rounded-[12px] px-3 py-2 text-[12px] space-y-1 max-w-[240px]"
      style={{
        backgroundColor: 'var(--ios-surface-solid)',
        border: '1px solid var(--ios-separator-strong)',
        boxShadow: 'var(--ios-shadow-sm)',
        color: 'var(--ios-label)',
      }}
    >
      {label && (
        <div
          className="font-semibold pb-0.5 border-b"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          {label}
        </div>
      )}
      {payload.map((entry, idx) => {
        const rawVal = typeof entry.value === 'number' ? entry.value : Number(entry.value ?? 0);
        const formatted = valueFormatter ? valueFormatter(rawVal) : rawVal.toLocaleString();
        return (
          <div key={`${entry.name}-${idx}`} className="flex items-center justify-between gap-4">
            <span
              className="flex items-center gap-1.5 min-w-0"
              style={{ color: 'var(--ios-secondary-label)' }}
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: entry.color || 'var(--ios-blue)' }}
              />
              <span className="truncate">{entry.name}</span>
            </span>
            <span
              className="font-mono tabular-nums font-medium shrink-0"
              style={{ color: 'var(--ios-label)' }}
            >
              {formatted}
            </span>
          </div>
        );
      })}
    </motion.div>
  );
};

export const InsightsView: React.FC<InsightsViewProps> = ({
  posts,
  collections,
  settings,
  theme,
  onSelectCreator,
  onSelectCollection,
  onSelectTag,
  onOpenOffline,
  onOpenLibrary,
  onOpenStorage,
  onQuickAddUrl,
  onOpenImport,
  onSelectPost,
  onOpenAutoRules,
  onExportFeedback,
  onDrillDownLabel,
}) => {
  const [range, setRange] = useState<TimeRange>('all');
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [creatorMode, setCreatorMode] = useState<CreatorChartMode>('trend');
  const [activityMode, setActivityMode] = useState<ActivityChartMode>('periodic');
  const [rhythmMode, setRhythmMode] = useState<RhythmMode>('heatmap');
  const [hoveredHeatCell, setHoveredHeatCell] = useState<{ dateLabel: string; count: number } | null>(null);
  const [stats, setStats] = useState<StorageStats | null>(null);

  useEffect(() => {
    let active = true;
    localDb
      .getStorageStats()
      .then(s => {
        if (active) setStats(s);
      })
      .catch(() => {
        if (active) setStats(null);
      });
    return () => {
      active = false;
    };
  }, [posts.length]);

  const seriesColors = theme === 'dark' ? SERIES_COLORS_DARK : SERIES_COLORS_LIGHT;
  const heatmapColors = theme === 'dark' ? HEATMAP_COLORS_DARK : HEATMAP_COLORS_LIGHT;
  const axisTickColor = theme === 'dark' ? '#969fae' : '#626977';
  const gridStroke = theme === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(18,24,38,0.08)';
  const cursorFill = theme === 'dark' ? 'rgba(255,255,255,0.045)' : 'rgba(18,24,38,0.04)';
  const isAnimDisabled = Boolean(settings.reducedMotion);

  const mediaColor = (key: Exclude<MediaFilter, 'all'>) =>
    theme === 'dark' ? MEDIA_META[key].dark : MEDIA_META[key].light;

  const weeklyDigest = useMemo(() => buildWeeklyDigest(posts), [posts]);
  const unopenedPosts = useMemo(() => getUnopenedPosts(posts, 6), [posts]);

  // Posts filtered only by time range (used for Media Type donut so users can toggle slices cleanly)
  const { timePosts, prevTimePosts } = useMemo(() => {
    if (range === 'all') return { timePosts: posts, prevTimePosts: [] as Post[] };
    const now = Date.now();
    const duration = getRangeDurationMs(range);
    const currentStart = now - duration;
    const prevStart = currentStart - duration;
    const curr: Post[] = [];
    const prev: Post[] = [];
    for (const p of posts) {
      const ts = getPostTimestampMs(p);
      if (ts >= currentStart) curr.push(p);
      else if (ts >= prevStart) prev.push(p);
    }
    return { timePosts: curr, prevTimePosts: prev };
  }, [posts, range]);

  // Posts filtered by both time range and selected media type
  const filteredPosts = useMemo(() => {
    if (mediaFilter === 'all') return timePosts;
    return timePosts.filter(p => getPostMediaBucket(p) === mediaFilter);
  }, [timePosts, mediaFilter]);

  const prevFilteredPosts = useMemo(() => {
    if (mediaFilter === 'all') return prevTimePosts;
    return prevTimePosts.filter(p => getPostMediaBucket(p) === mediaFilter);
  }, [prevTimePosts, mediaFilter]);

  const bucketMode: 'day' | 'week' | 'month' = useMemo(() => {
    if (range === '30d') return 'day';
    if (range === '90d') return 'week';
    if (range === '1y') return 'month';
    if (filteredPosts.length < 2) return 'month';
    let minTs = Infinity;
    let maxTs = -Infinity;
    for (const p of filteredPosts) {
      const ts = getPostTimestampMs(p);
      if (ts < minTs) minTs = ts;
      if (ts > maxTs) maxTs = ts;
    }
    const spanDays = (maxTs - minTs) / DAY_MS;
    if (spanDays <= 45) return 'day';
    if (spanDays <= 180) return 'week';
    return 'month';
  }, [range, filteredPosts]);

  // Summary metrics + period deltas + date span
  const summary = useMemo(() => {
    const total = filteredPosts.length;
    const prevTotal = prevFilteredPosts.length;
    const cachedCount = filteredPosts.filter(p => p.mediaStatus === 'cached').length;
    const favoritesCount = filteredPosts.filter(p => p.isFavorite).length;
    const withNotesCount = filteredPosts.filter(p => Boolean(p.notes && p.notes.trim())).length;
    const collectedCount = filteredPosts.filter(p => p.collectionIds && p.collectionIds.length > 0).length;
    const uncollectedCount = total - collectedCount;

    const creatorSet = new Set<string>();
    const prevCreatorSet = new Set<string>();
    let minTs = Infinity;
    let maxTs = -Infinity;

    for (const p of filteredPosts) {
      const name = (p.creatorUsername || '').trim().toLowerCase();
      if (name) creatorSet.add(name);
      const ts = getPostTimestampMs(p);
      if (ts < minTs) minTs = ts;
      if (ts > maxTs) maxTs = ts;
    }
    for (const p of prevFilteredPosts) {
      const name = (p.creatorUsername || '').trim().toLowerCase();
      if (name) prevCreatorSet.add(name);
    }

    const monthsSpan =
      total > 1 && Number.isFinite(minTs) && Number.isFinite(maxTs)
        ? Math.max(1, (maxTs - minTs) / (30.44 * DAY_MS))
        : 1;

    return {
      total,
      totalDelta: range === 'all' ? null : computeDeltaPct(total, prevTotal),
      avgPerMonth: (total / monthsSpan).toFixed(1),
      cachedCount,
      cachedPct: total > 0 ? Math.round((cachedCount / total) * 100) : 0,
      favoritesCount,
      withNotesCount,
      collectedCount,
      uncollectedCount,
      collectedPct: total > 0 ? Math.round((collectedCount / total) * 100) : 0,
      uniqueCreators: creatorSet.size,
      creatorsDelta: range === 'all' ? null : computeDeltaPct(creatorSet.size, prevCreatorSet.size),
      avgPerCreator: creatorSet.size > 0 ? (total / creatorSet.size).toFixed(1) : '0',
    };
  }, [filteredPosts, prevFilteredPosts, range]);

  // Media type distribution (computed from timePosts so donut remains interactive for cross-filtering)
  const mediaTypeData = useMemo(() => {
    const counts: Record<Exclude<MediaFilter, 'all'>, number> = {
      photo: 0,
      carousel: 0,
      reel: 0,
      video: 0,
    };
    for (const p of timePosts) {
      counts[getPostMediaBucket(p)] += 1;
    }
    return (['photo', 'carousel', 'reel', 'video'] as const)
      .map(key => ({
        key,
        name: MEDIA_META[key].label,
        value: counts[key],
        color: mediaColor(key),
      }))
      .filter(item => item.value > 0);
  }, [timePosts, theme]);

  // Storage usage breakdown (real device cache stats)
  const storageSummary = useMemo(() => {
    if (!stats) return null;
    const isUnlimited = !settings.maxCacheBytes || settings.maxCacheBytes <= 0;
    const totalTracked = stats.cachedImageBytes + stats.cachedVideoBytes + stats.metadataUsageBytes;
    const referenceBytes = isUnlimited
      ? Math.max(1, stats.browserQuotaBytes || totalTracked || 1)
      : Math.max(1, settings.maxCacheBytes);
    const cachedItems = stats.cachedImageCount + stats.cachedVideoCount;
    const avgItemBytes = cachedItems > 0 ? Math.round(stats.cachedMediaBytes / cachedItems) : 0;
    const headroomBytes = isUnlimited
      ? Math.max(0, (stats.browserQuotaBytes || 0) - stats.cachedMediaBytes)
      : Math.max(0, settings.maxCacheBytes - stats.cachedMediaBytes);
    const budgetPct = Math.min(100, Math.round((stats.cachedMediaBytes / referenceBytes) * 100));

    const segments = [
      { label: 'Photos', bytes: stats.cachedImageBytes, color: seriesColors[0] },
      { label: 'Videos', bytes: stats.cachedVideoBytes, color: seriesColors[3] },
      { label: 'Metadata', bytes: stats.metadataUsageBytes, color: seriesColors[2] },
    ].map(s => ({
      ...s,
      pctOfBudget: Math.min(100, (s.bytes / referenceBytes) * 100),
      pctOfTotal: totalTracked > 0 ? Math.round((s.bytes / totalTracked) * 100) : 0,
    }));

    const chartData = [
      {
        name: 'Photos cache',
        bytes: stats.cachedImageBytes,
        count: stats.cachedImageCount,
        color: seriesColors[0],
        mb: Number((stats.cachedImageBytes / (1024 * 1024)).toFixed(2)),
        note: 'Cached image previews',
      },
      {
        name: 'Videos cache',
        bytes: stats.cachedVideoBytes,
        count: stats.cachedVideoCount,
        color: seriesColors[3],
        mb: Number((stats.cachedVideoBytes / (1024 * 1024)).toFixed(2)),
        note: 'Offline video files',
      },
      {
        name: 'Metadata',
        bytes: stats.metadataUsageBytes,
        count: posts.length,
        color: seriesColors[2],
        mb: Number((stats.metadataUsageBytes / (1024 * 1024)).toFixed(2)),
        note: 'Captions, notes, tags & index',
      },
      {
        name: 'Pinned subset',
        bytes: stats.pinnedBytes,
        count: stats.pinnedCount,
        color: seriesColors[1],
        mb: Number((stats.pinnedBytes / (1024 * 1024)).toFixed(2)),
        note: 'Protected from auto-cleanup',
      },
    ];

    return { isUnlimited, budgetPct, headroomBytes, avgItemBytes, segments, chartData };
  }, [stats, settings.maxCacheBytes, seriesColors, posts.length]);

  // Top creators (ranking, stacked time trend, and media mix breakdown)
  const creatorAnalytics = useMemo(() => {
    const map = new Map<
      string,
      { username: string; count: number; photo: number; carousel: number; reel: number; video: number }
    >();
    for (const p of filteredPosts) {
      const name = (p.creatorUsername || '').trim();
      if (!name) continue;
      let entry = map.get(name);
      if (!entry) {
        entry = { username: name, count: 0, photo: 0, carousel: 0, reel: 0, video: 0 };
        map.set(name, entry);
      }
      entry.count += 1;
      entry[getPostMediaBucket(p)] += 1;
    }

    const sorted = Array.from(map.values()).sort((a, b) => b.count - a.count);
    const ranking = sorted.slice(0, 10).map((c, i) => ({
      ...c,
      handle: `@${c.username}`,
      sharePct: summary.total > 0 ? Math.round((c.count / summary.total) * 100) : 0,
      color: seriesColors[i % seriesColors.length],
    }));

    const topFive = sorted.slice(0, 5).map(c => c.username);
    const topFiveSet = new Set(topFive);
    const topFiveTotal = sorted.slice(0, 5).reduce((acc, c) => acc + c.count, 0);
    const concentrationPct = summary.total > 0 ? Math.round((topFiveTotal / summary.total) * 100) : 0;

    const bucketMap = new Map<string, { label: string; sortTs: number; [k: string]: string | number }>();
    for (const p of filteredPosts) {
      const b = formatBucketKey(getPostTimestampMs(p), bucketMode);
      let row = bucketMap.get(b.key);
      if (!row) {
        row = { label: b.label, sortTs: b.sortTs };
        for (const c of topFive) row[c] = 0;
        bucketMap.set(b.key, row);
      }
      const author = (p.creatorUsername || '').trim();
      if (topFiveSet.has(author)) {
        row[author] = Number(row[author] || 0) + 1;
      }
    }

    const trend = Array.from(bucketMap.values())
      .sort((a, b) => a.sortTs - b.sortTs)
      .slice(-18);

    return { topFive, ranking, trend, concentrationPct };
  }, [filteredPosts, bucketMode, seriesColors, summary.total]);

  // Saving activity & cumulative growth
  const activityData = useMemo(() => {
    const bucketMap = new Map<string, { label: string; sortTs: number; posts: number }>();
    for (const p of filteredPosts) {
      const b = formatBucketKey(getPostTimestampMs(p), bucketMode);
      const existing = bucketMap.get(b.key);
      if (existing) existing.posts += 1;
      else bucketMap.set(b.key, { label: b.label, sortTs: b.sortTs, posts: 1 });
    }
    const sorted = Array.from(bucketMap.values()).sort((a, b) => a.sortTs - b.sortTs);
    let cumulative = 0;
    const withCumulative = sorted.map(row => {
      cumulative += row.posts;
      return { ...row, cumulative };
    });
    return withCumulative.slice(-20);
  }, [filteredPosts, bucketMode]);

  // 12-week heatmap & weekday habits
  const rhythm = useMemo(() => buildActivityHeatmapAndHabits(filteredPosts, 12), [filteredPosts]);

  // Top hashtags
  const topTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of filteredPosts) {
      for (const raw of p.tags || []) {
        const tag = raw.replace(/^#/, '').trim().toLowerCase();
        if (!tag) continue;
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([tag, count]) => ({ tag, count }));
  }, [filteredPosts]);

  // Top collections
  const topCollections = useMemo(() => {
    const colMap = new Map(collections.map(c => [c.id, c]));
    const counts = new Map<string, number>();
    for (const p of filteredPosts) {
      for (const cid of p.collectionIds || []) {
        if (!colMap.has(cid)) continue;
        counts.set(cid, (counts.get(cid) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([id, count]) => ({
        id,
        name: colMap.get(id)?.name || 'Collection',
        count,
        pct: summary.total > 0 ? Math.round((count / summary.total) * 100) : 0,
      }));
  }, [filteredPosts, collections, summary.total]);

  // Offline & action breakdowns
  const offlineBreakdown = useMemo(() => {
    let cached = 0;
    let queued = 0;
    let failed = 0;
    let unavailable = 0;
    for (const p of filteredPosts) {
      if (p.mediaStatus === 'cached') cached += 1;
      else if (p.mediaStatus === 'pending' || p.mediaStatus === 'downloading') queued += 1;
      else if (p.mediaStatus === 'failed') failed += 1;
      else unavailable += 1;
    }
    return [
      { label: 'Saved offline', count: cached, color: 'var(--ios-green)' },
      { label: 'Queued', count: queued, color: 'var(--ios-blue)' },
      { label: 'Needs retry', count: failed, color: 'var(--ios-orange)' },
      { label: 'Unavailable', count: unavailable, color: 'var(--ios-tertiary-label)' },
    ];
  }, [filteredPosts]);

  const actionBreakdown = useMemo(() => {
    const map = { to_try: 0, tried: 0, reference: 0, archived: 0 };
    for (const p of filteredPosts) {
      if (p.actionStatus && p.actionStatus !== 'none') map[p.actionStatus] += 1;
    }
    return [
      { label: 'To try', count: map.to_try },
      { label: 'Tried', count: map.tried },
      { label: 'Reference', count: map.reference },
      { label: 'Archived', count: map.archived },
    ];
  }, [filteredPosts]);

  const handleExportReport = () => {
    exportInsightsReportCsv({
      range,
      mediaFilter,
      total: summary.total,
      cachedCount: summary.cachedCount,
      favoritesCount: summary.favoritesCount,
      uniqueCreators: summary.uniqueCreators,
      topCreators: creatorAnalytics.ranking,
      topTags,
      topCollections,
      collections,
    });
    onExportFeedback?.('Exported Insights report CSV');
  };

  if (posts.length === 0) {
    return (
      <div className="py-20 flex flex-col items-center text-center gap-4">
        <div
          className="w-12 h-12 rounded-[14px] flex items-center justify-center"
          style={{ backgroundColor: 'var(--ios-fill)', color: 'var(--ios-secondary-label)' }}
        >
          <BarChart3 className="w-6 h-6" />
        </div>
        <div className="space-y-1 max-w-sm">
          <h2
            className="text-[19px] font-semibold tracking-tight"
            style={{ color: 'var(--ios-label)' }}
          >
            No library insights yet
          </h2>
          <p
            className="text-[13.5px] leading-relaxed"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            Save a few Instagram posts or import your archive to visualize media mix, storage usage, saving streaks, and creator trends.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={onQuickAddUrl}
            className="ios-btn-primary px-4 py-2 rounded-full text-[13px] font-semibold flex items-center gap-1.5 min-h-[40px]"
          >
            <Plus className="w-4 h-4" />
            <span>Save Post</span>
          </button>
          <button
            type="button"
            onClick={onOpenImport}
            className="ios-btn-secondary px-4 py-2 rounded-full text-[13px] font-medium flex items-center gap-1.5 min-h-[40px]"
          >
            <UploadCloud className="w-4 h-4" />
            <span>Import Archive</span>
          </button>
        </div>
      </div>
    );
  }

  const renderDelta = (delta: number | null, fallbackText: string) => {
    if (delta === null) {
      return (
        <span className="text-[12px]" style={{ color: 'var(--ios-tertiary-label)' }}>
          {fallbackText}
        </span>
      );
    }
    const isUp = delta > 0;
    const isDown = delta < 0;
    return (
      <span
        className="inline-flex items-center gap-1 text-[12px] font-medium font-mono tabular-nums"
        style={{
          color: isUp
            ? 'var(--ios-green)'
            : isDown
            ? 'var(--ios-red)'
            : 'var(--ios-tertiary-label)',
        }}
      >
        {isUp && <TrendingUp className="w-3.5 h-3.5" />}
        {isDown && <TrendingDown className="w-3.5 h-3.5" />}
        <span>
          {isUp ? '+' : ''}
          {delta}% {getRangeLabel(range)}
        </span>
      </span>
    );
  };

  return (
    <div className="space-y-3.5 sm:space-y-5">
      {/* Single Unified Insights Toolbar Row */}
      <div className="flex items-center justify-between gap-2 min-h-[44px]">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar min-w-0 flex-1 py-0.5">
          <IosSegmentedControl<TimeRange>
            ariaLabel="Filter insights time range"
            value={range}
            onChange={setRange}
            compact
            options={[
              { id: '30d', label: '30D' },
              { id: '90d', label: '90D' },
              { id: '1y', label: '1Y' },
              { id: 'all', label: 'All' },
            ]}
          />
          <IosSegmentedControl<MediaFilter>
            ariaLabel="Filter insights by media type"
            value={mediaFilter}
            onChange={setMediaFilter}
            compact
            options={[
              { id: 'all', label: 'All types' },
              { id: 'photo', label: 'Photos' },
              { id: 'carousel', label: 'Carousels' },
              { id: 'reel', label: 'Reels' },
              { id: 'video', label: 'Videos' },
            ]}
          />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {(mediaFilter !== 'all' || range !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setMediaFilter('all');
                setRange('all');
              }}
              aria-label="Reset insights filters"
              title="Reset filters"
              className="inline-flex items-center gap-1 text-[12px] font-medium px-2.5 min-h-[44px] sm:min-h-[36px] rounded-[10px] hover:bg-[var(--ios-fill)] transition-colors whitespace-nowrap shrink-0"
              style={{ color: 'var(--ios-blue)' }}
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reset</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportReport}
            title="Export insights report as CSV"
            aria-label="Export insights report as CSV"
            className="ios-btn-secondary w-11 h-11 sm:w-auto sm:h-[36px] sm:px-3 rounded-[11px] sm:rounded-[9px] text-[12.5px] font-medium flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
          >
            <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            <span className="hidden sm:inline">Report</span>
          </button>
        </div>
      </div>

      {/* Quiet Unboxed Insight Summary Line */}
      <p className="text-[12.5px] sm:text-[13px] px-0.5 leading-snug" style={{ color: 'var(--ios-secondary-label)' }}>
        {summary.total > 0 ? (
          <>
            Top 5 creators account for{' '}
            <span className="font-mono tabular-nums font-medium" style={{ color: 'var(--ios-label)' }}>
              {creatorAnalytics.concentrationPct}%
            </span>{' '}
            of saves
            <span aria-hidden="true"> · </span>
            Peak day:{' '}
            <span className="font-medium" style={{ color: 'var(--ios-label)' }}>
              {rhythm.peakWeekdayLabel}
            </span>
            <span aria-hidden="true"> · </span>
            Avg{' '}
            <span className="font-mono tabular-nums font-medium" style={{ color: 'var(--ios-label)' }}>
              {summary.avgPerMonth}
            </span>
            /mo
          </>
        ) : (
          'No posts match the current filters.'
        )}
      </p>

      {/* Weekly Digest & Never-Opened Reminders */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 sm:gap-4">
        <section
          aria-label="Weekly digest"
          className="ios-card rounded-[20px] p-4 sm:p-5 space-y-3.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div
                className="w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0"
                style={{ backgroundColor: 'var(--ios-blue-tint)', color: 'var(--ios-blue)' }}
              >
                <Calendar className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-[14px] font-bold" style={{ color: 'var(--ios-label)' }}>
                  Weekly Digest
                </h3>
                <p className="text-[11.5px]" style={{ color: 'var(--ios-secondary-label)' }}>
                  Last 7 days vs the week before
                </p>
              </div>
            </div>
            {weeklyDigest.deltaPct !== null && (
              <span
                className="text-[11.5px] font-mono tabular-nums font-semibold shrink-0"
                style={{
                  color:
                    weeklyDigest.deltaPct > 0
                      ? 'var(--ios-green)'
                      : weeklyDigest.deltaPct < 0
                      ? 'var(--ios-red)'
                      : 'var(--ios-secondary-label)',
                }}
              >
                {weeklyDigest.deltaPct > 0 ? '+' : ''}
                {weeklyDigest.deltaPct}%
              </span>
            )}
          </div>

          <div
            className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-3 border-t"
            style={{ borderColor: 'var(--ios-separator)' }}
          >
            <div>
              <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                Saved this week
              </div>
              <div className="text-[20px] font-bold font-mono tabular-nums" style={{ color: 'var(--ios-label)' }}>
                <AnimatedNumber value={weeklyDigest.savedThisWeek} />
              </div>
              <div className="text-[10.5px] tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                {weeklyDigest.savedLastWeek} prev week
              </div>
            </div>

            <div>
              <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                Top creator
              </div>
              {weeklyDigest.topCreator ? (
                <button
                  type="button"
                  onClick={() => onSelectCreator(weeklyDigest.topCreator!.username)}
                  className="text-left group min-w-0 max-w-full"
                >
                  <div
                    className="text-[14px] font-semibold truncate group-hover:underline"
                    style={{ color: 'var(--ios-blue)' }}
                  >
                    @{weeklyDigest.topCreator.username}
                  </div>
                  <div className="text-[10.5px] tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                    {weeklyDigest.topCreator.count} saved
                  </div>
                </button>
              ) : (
                <div className="text-[13px] font-medium mt-0.5" style={{ color: 'var(--ios-secondary-label)' }}>
                  —
                </div>
              )}
            </div>

            <div className="col-span-2 sm:col-span-1">
              <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                Top tag
              </div>
              {weeklyDigest.topTag ? (
                <button
                  type="button"
                  onClick={() => onSelectTag(weeklyDigest.topTag!.tag)}
                  className="text-left group min-w-0 max-w-full"
                >
                  <div
                    className="text-[14px] font-semibold truncate group-hover:underline"
                    style={{ color: 'var(--ios-blue)' }}
                  >
                    #{weeklyDigest.topTag.tag}
                  </div>
                  <div className="text-[10.5px] tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                    {weeklyDigest.topTag.count} posts
                  </div>
                </button>
              ) : (
                <div className="text-[13px] font-medium mt-0.5" style={{ color: 'var(--ios-secondary-label)' }}>
                  —
                </div>
              )}
            </div>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t text-[11.5px]"
            style={{ borderColor: 'var(--ios-separator)', color: 'var(--ios-secondary-label)' }}
          >
            <span className="tabular-nums">
              {weeklyDigest.offlineReadyPct}% offline-ready · {weeklyDigest.untaggedCount.toLocaleString()} untagged
            </span>
            {onOpenAutoRules && weeklyDigest.untaggedCount > 0 && (
              <button
                type="button"
                onClick={onOpenAutoRules}
                className="inline-flex items-center gap-1 font-semibold hover:opacity-75"
                style={{ color: 'var(--ios-blue)' }}
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>Auto-tag offline</span>
              </button>
            )}
          </div>
        </section>

        <section
          aria-label="Saved but never opened"
          className="ios-card rounded-[20px] p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div
                className="w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0"
                style={{ backgroundColor: 'var(--ios-fill)', color: 'var(--ios-orange)' }}
              >
                <EyeOff className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-[14px] font-bold" style={{ color: 'var(--ios-label)' }}>
                  Saved but never opened
                </h3>
                <p className="text-[11.5px] tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                  {weeklyDigest.unopenedCount.toLocaleString()}{' '}
                  {weeklyDigest.unopenedCount === 1 ? 'post waiting' : 'posts waiting'} to be rediscovered
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenOffline}
              className="text-[11.5px] font-semibold hover:opacity-75 shrink-0 inline-flex items-center gap-0.5"
              style={{ color: 'var(--ios-blue)' }}
            >
              <span>Browse</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {unopenedPosts.length === 0 ? (
            <div
              className="py-6 text-center text-[12.5px]"
              style={{ color: 'var(--ios-tertiary-label)' }}
            >
              Nice! You&apos;ve opened every saved post at least once.
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-3 gap-2">
              {unopenedPosts.map(post => (
                <button
                  key={post.id}
                  type="button"
                  onClick={() => (onSelectPost ? onSelectPost(post) : onOpenLibrary())}
                  className="group text-left rounded-[10px] overflow-hidden border hover:opacity-90 transition-opacity"
                  style={{
                    borderColor: 'var(--ios-separator)',
                    backgroundColor: 'var(--ios-fill-secondary)',
                  }}
                  title={post.caption || `@${post.creatorUsername || 'instagram'}`}
                >
                  <div className="aspect-square w-full overflow-hidden">
                    <InstagramImage
                      postId={post.id}
                      src={getPostDisplayUrl(post)}
                      shortcode={post.shortcode}
                      mediaStatus={post.mediaStatus}
                      alt={post.caption || `@${post.creatorUsername || 'instagram'}`}
                      preferThumb
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                    />
                  </div>
                  <div className="px-1.5 py-1 text-[10px] font-medium truncate" style={{ color: 'var(--ios-secondary-label)' }}>
                    {post.creatorUsername ? `@${post.creatorUsername}` : 'Saved post'}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* KPI Strip with Sparkline, Deltas, and Progress Hairlines */}
      <section
        aria-label="Key library metrics"
        className="ios-card rounded-[20px] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x overflow-hidden"
        style={{ borderColor: 'var(--ios-separator)' }}
      >
        <div className="p-4 sm:p-5 flex flex-col justify-between gap-2 animate-stagger-item" style={{ ['--stagger-i' as string]: 0 }}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[12.5px]" style={{ color: 'var(--ios-secondary-label)' }}>
                Saved posts
              </div>
              <div
                className="text-[26px] font-bold tracking-tight font-mono tabular-nums mt-0.5"
                style={{ color: 'var(--ios-label)' }}
              >
                <AnimatedNumber value={summary.total} />
              </div>
            </div>
            {activityData.length >= 2 && (
              <div className="w-16 h-9 shrink-0 mt-1" aria-hidden="true">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={activityData.slice(-10)}>
                    <Area
                      type="monotone"
                      dataKey="posts"
                      stroke={seriesColors[0]}
                      strokeWidth={1.75}
                      fill={seriesColors[0]}
                      fillOpacity={0.14}
                      isAnimationActive={!isAnimDisabled}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
          <div>
            {renderDelta(
              summary.totalDelta,
              `${summary.favoritesCount.toLocaleString()} favorited · ${summary.withNotesCount.toLocaleString()} with notes`
            )}
          </div>
        </div>

        <div
          className="p-4 sm:p-5 flex flex-col justify-between gap-2 animate-stagger-item"
          style={{ borderColor: 'var(--ios-separator)', ['--stagger-i' as string]: 1 }}
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px]" style={{ color: 'var(--ios-secondary-label)' }}>
                Offline ready
              </span>
              <button
                type="button"
                onClick={onOpenOffline}
                className="text-[11.5px] font-medium hover:underline"
                style={{ color: 'var(--ios-blue)' }}
              >
                View
              </button>
            </div>
            <div
              className="text-[26px] font-bold tracking-tight font-mono tabular-nums mt-0.5"
              style={{ color: 'var(--ios-label)' }}
            >
              <AnimatedNumber value={summary.cachedPct} formatter={v => `${Math.round(v)}%`} />
            </div>
          </div>
          <div className="space-y-1.5">
            <div
              className="h-1.5 w-full rounded-full overflow-hidden"
              style={{ backgroundColor: 'var(--ios-fill)' }}
            >
              <div
                className="h-full rounded-full progress-sheen transition-[width] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
                style={{ width: `${summary.cachedPct}%`, backgroundColor: 'var(--ios-green)' }}
              />
            </div>
            <div className="text-[12px] font-mono tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
              {summary.cachedCount.toLocaleString()} cached · {stats ? formatBytes(stats.cachedMediaBytes) : '—'}
            </div>
          </div>
        </div>

        <div
          className="p-4 sm:p-5 flex flex-col justify-between gap-2 animate-stagger-item"
          style={{ borderColor: 'var(--ios-separator)', ['--stagger-i' as string]: 2 }}
        >
          <div>
            <div className="text-[12.5px]" style={{ color: 'var(--ios-secondary-label)' }}>
              Creators
            </div>
            <div
              className="text-[26px] font-bold tracking-tight font-mono tabular-nums mt-0.5"
              style={{ color: 'var(--ios-label)' }}
            >
              <AnimatedNumber value={summary.uniqueCreators} />
            </div>
          </div>
          <div>
            {renderDelta(
              summary.creatorsDelta,
              `${summary.avgPerCreator} posts per creator`
            )}
          </div>
        </div>

        <div
          className="p-4 sm:p-5 flex flex-col justify-between gap-2 animate-stagger-item"
          style={{ borderColor: 'var(--ios-separator)', ['--stagger-i' as string]: 3 }}
        >
          <div>
            <div className="text-[12.5px]" style={{ color: 'var(--ios-secondary-label)' }}>
              Organized
            </div>
            <div
              className="text-[26px] font-bold tracking-tight font-mono tabular-nums mt-0.5"
              style={{ color: 'var(--ios-label)' }}
            >
              <AnimatedNumber value={summary.collectedPct} formatter={v => `${Math.round(v)}%`} />
            </div>
          </div>
          <div className="space-y-1.5">
            <div
              className="h-1.5 w-full rounded-full overflow-hidden"
              style={{ backgroundColor: 'var(--ios-fill)' }}
            >
              <div
                className="h-full rounded-full progress-sheen transition-[width] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
                style={{ width: `${summary.collectedPct}%`, backgroundColor: seriesColors[2] }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-[12px]" style={{ color: 'var(--ios-tertiary-label)' }}>
              <span>
                {collections.length.toLocaleString()} collections · {summary.uncollectedCount.toLocaleString()} unsorted
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Primary Charts Row: Interactive Media Donut + Storage Capacity Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="ios-card rounded-[20px] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2
                className="text-[16px] font-semibold tracking-tight"
                style={{ color: 'var(--ios-label)' }}
              >
                Posts by media type
              </h2>
              <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--ios-secondary-label)' }}>
                Click a slice or row to cross-filter the dashboard
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenLibrary}
              className="text-[12.5px] font-medium flex items-center gap-0.5 hover:opacity-80 shrink-0 min-h-[32px]"
              style={{ color: 'var(--ios-blue)' }}
            >
              <span>Browse</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {mediaTypeData.length === 0 ? (
            <div
              className="h-[220px] flex items-center justify-center text-[13px]"
              style={{ color: 'var(--ios-tertiary-label)' }}
            >
              No posts in this time range.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] items-center gap-4">
              <div className="relative h-[220px] min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={mediaTypeData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={62}
                      outerRadius={90}
                      paddingAngle={2.5}
                      stroke="transparent"
                      isAnimationActive={!isAnimDisabled}
                      onClick={(_, idx) => {
                        const clicked = mediaTypeData[idx]?.key;
                        if (!clicked) return;
                        setMediaFilter(curr => (curr === clicked ? 'all' : clicked));
                      }}
                    >
                      {mediaTypeData.map(entry => {
                        const dimmed = mediaFilter !== 'all' && mediaFilter !== entry.key;
                        return (
                          <Cell
                            key={entry.name}
                            fill={entry.color}
                            opacity={dimmed ? 0.28 : 1}
                            style={{ cursor: 'pointer', transition: 'opacity 180ms ease' }}
                          />
                        );
                      })}
                    </Pie>
                    <Tooltip
                      content={<ChartTooltip valueFormatter={v => `${v.toLocaleString()} posts`} />}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span
                    className="text-[24px] font-bold font-mono tabular-nums"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    {summary.total.toLocaleString()}
                  </span>
                  <span className="text-[11.5px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                    {mediaFilter === 'all' ? 'posts' : MEDIA_META[mediaFilter].label.toLowerCase()}
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-1 sm:min-w-[175px]">
                {mediaTypeData.map(item => {
                  const pct = timePosts.length > 0 ? Math.round((item.value / timePosts.length) * 100) : 0;
                  const active = mediaFilter === item.key;
                  const dimmed = mediaFilter !== 'all' && !active;
                  return (
                    <button
                      key={item.name}
                      type="button"
                      onClick={() => setMediaFilter(curr => (curr === item.key ? 'all' : item.key))}
                      className="flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-[10px] text-[13px] transition-colors text-left"
                      style={{
                        backgroundColor: active ? 'var(--ios-fill)' : 'transparent',
                        opacity: dimmed ? 0.55 : 1,
                      }}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-[3px] shrink-0"
                          style={{ backgroundColor: item.color }}
                        />
                        <span
                          className={active ? 'font-semibold' : 'font-medium'}
                          style={{ color: 'var(--ios-label)' }}
                        >
                          {item.name}
                        </span>
                      </span>
                      <span
                        className="font-mono tabular-nums text-[12px]"
                        style={{ color: 'var(--ios-secondary-label)' }}
                      >
                        {item.value.toLocaleString()} · {pct}%
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Storage Usage Breakdown */}
        <section className="ios-card rounded-[20px] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2
                className="text-[16px] font-semibold tracking-tight"
                style={{ color: 'var(--ios-label)' }}
              >
                Storage usage breakdown
              </h2>
              <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--ios-secondary-label)' }}>
                {stats && storageSummary
                  ? storageSummary.isUnlimited
                    ? `${formatBytes(stats.totalUsageBytes)} used · Unlimited cache`
                    : `${formatBytes(stats.totalUsageBytes)} used · ${formatBytes(storageSummary.headroomBytes)} free in budget`
                  : 'Measuring local cache…'}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenStorage}
              className="text-[12.5px] font-medium flex items-center gap-0.5 hover:opacity-80 shrink-0 min-h-[32px]"
              style={{ color: 'var(--ios-blue)' }}
            >
              <span>Manage</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {storageSummary && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11.5px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                <span>{storageSummary.isUnlimited ? 'Browser storage' : 'Cache budget used'}</span>
                <span className="font-mono tabular-nums">
                  {storageSummary.isUnlimited
                    ? stats?.browserQuotaBytes
                      ? `Unlimited (${storageSummary.budgetPct}% of ${formatBytes(stats.browserQuotaBytes)})`
                      : 'Unlimited'
                    : `${storageSummary.budgetPct}% of ${formatBytes(settings.maxCacheBytes)}`}
                </span>
              </div>
              <div
                className="h-2.5 w-full rounded-full overflow-hidden flex gap-px"
                style={{ backgroundColor: 'var(--ios-fill)' }}
                aria-label={
                  storageSummary.isUnlimited
                    ? 'Unlimited storage cache'
                    : `Storage budget ${storageSummary.budgetPct}% used`
                }
              >
                {storageSummary.segments.map(seg =>
                  seg.pctOfBudget > 0 ? (
                    <div
                      key={seg.label}
                      className="h-full transition-[width] duration-300"
                      style={{
                        width: `${Math.max(1.5, seg.pctOfBudget)}%`,
                        backgroundColor: seg.color,
                      }}
                      title={`${seg.label}: ${formatBytes(seg.bytes)}`}
                    />
                  ) : null
                )}
              </div>
            </div>
          )}

          <div className="h-[172px] min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={storageSummary?.chartData || []}
                layout="vertical"
                margin={{ top: 2, right: 18, bottom: 2, left: 4 }}
              >
                <CartesianGrid stroke={gridStroke} horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fill: axisTickColor, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={v => (v === 0 ? '0' : `${v} MB`)}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={98}
                  tick={{ fill: axisTickColor, fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: cursorFill }}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const row = payload[0]?.payload as
                      | { name?: string; bytes?: number; count?: number; color?: string; note?: string }
                      | undefined;
                    if (!row) return null;
                    return (
                      <div
                        className="rounded-[12px] px-3 py-2 text-[12px] space-y-0.5"
                        style={{
                          backgroundColor: 'var(--ios-surface-solid)',
                          border: '1px solid var(--ios-separator-strong)',
                          boxShadow: 'var(--ios-shadow-sm)',
                          color: 'var(--ios-label)',
                        }}
                      >
                        <div className="flex items-center gap-1.5 font-semibold">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: row.color || 'var(--ios-blue)' }}
                          />
                          <span>{row.name}</span>
                        </div>
                        <div className="font-mono tabular-nums" style={{ color: 'var(--ios-label)' }}>
                          {formatBytes(row.bytes ?? 0)} · {(row.count ?? 0).toLocaleString()} items
                        </div>
                        {row.note && (
                          <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                            {row.note}
                          </div>
                        )}
                      </div>
                    );
                  }}
                />
                <Bar dataKey="mb" radius={[0, 8, 8, 0]} maxBarSize={20} isAnimationActive={!isAnimDisabled}>
                  {(storageSummary?.chartData || []).map(entry => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {stats && storageSummary && (
            <div
              className="pt-3 border-t flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[12px]"
              style={{ borderColor: 'var(--ios-separator)', color: 'var(--ios-tertiary-label)' }}
            >
              <span>Backend: {stats.activeMediaBackend}</span>
              <span aria-hidden="true">·</span>
              <span>Avg item: {formatBytes(storageSummary.avgItemBytes)}</span>
              {stats.browserQuotaBytes && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Quota: {formatBytes(stats.browserQuotaBytes)}</span>
                </>
              )}
              {stats.isPersisted !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{stats.isPersisted ? 'Persistent' : 'Best-effort'}</span>
                </>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Top Creators Over Time (Trend | Top 10 | Media Mix) */}
      <section className="ios-card rounded-[20px] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2
              className="text-[16px] font-semibold tracking-tight"
              style={{ color: 'var(--ios-label)' }}
            >
              Top creators over time
            </h2>
            <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--ios-secondary-label)' }}>
              {creatorMode === 'trend'
                ? `Stacked saving trend for your top ${creatorAnalytics.topFive.length} creators`
                : creatorMode === 'ranking'
                ? 'Top 10 accounts by saved count — click any row to browse'
                : 'Format breakdown across your most-saved creators'}
            </p>
          </div>
          <IosSegmentedControl<CreatorChartMode>
            ariaLabel="Creator chart view"
            value={creatorMode}
            onChange={setCreatorMode}
            compact
            options={[
              { id: 'trend', label: 'Trend' },
              { id: 'ranking', label: 'Top 10' },
              { id: 'mix', label: 'Mix' },
            ]}
          />
        </div>

        {creatorAnalytics.topFive.length === 0 ? (
          <div
            className="h-[240px] flex items-center justify-center text-[13px]"
            style={{ color: 'var(--ios-tertiary-label)' }}
          >
            No creator usernames recorded in this selection.
          </div>
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={creatorMode}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: EASE_SMOOTH }}
            >
              {creatorMode === 'trend' ? (
          <>
            <div className="h-[260px] min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={creatorAnalytics.trend}
                  margin={{ top: 8, right: 12, bottom: 0, left: -12 }}
                >
                  <defs>
                    {creatorAnalytics.topFive.map((name, idx) => (
                      <linearGradient key={name} id={`creatorGrad-${idx}`} x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="5%"
                          stopColor={seriesColors[idx % seriesColors.length]}
                          stopOpacity={0.28}
                        />
                        <stop
                          offset="95%"
                          stopColor={seriesColors[idx % seriesColors.length]}
                          stopOpacity={0.02}
                        />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid stroke={gridStroke} vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: axisTickColor, fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={24}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: axisTickColor, fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    content={<ChartTooltip valueFormatter={v => `${v.toLocaleString()} saves`} />}
                  />
                  {creatorAnalytics.topFive.map((name, idx) => (
                    <Area
                      key={name}
                      type="monotone"
                      dataKey={name}
                      name={`@${name}`}
                      stackId="creators"
                      stroke={seriesColors[idx % seriesColors.length]}
                      strokeWidth={2}
                      fill={`url(#creatorGrad-${idx})`}
                      isAnimationActive={!isAnimDisabled}
                    />
                  ))}
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
              {creatorAnalytics.topFive.map((name, idx) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => onSelectCreator(name)}
                  className="flex items-center gap-1.5 text-[12.5px] font-medium hover:underline min-h-[28px]"
                  style={{ color: 'var(--ios-secondary-label)' }}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-[3px] shrink-0"
                    style={{ backgroundColor: seriesColors[idx % seriesColors.length] }}
                  />
                  <span>@{name}</span>
                </button>
              ))}
            </div>
          </>
        ) : creatorMode === 'ranking' ? (
          <div className="space-y-1">
            {creatorAnalytics.ranking.map((creator, idx) => {
              const maxCount = creatorAnalytics.ranking[0]?.count || 1;
              const widthPct = Math.max(4, Math.round((creator.count / maxCount) * 100));
              return (
                <button
                  key={creator.username}
                  type="button"
                  onClick={() => onSelectCreator(creator.username)}
                  className="w-full flex items-center gap-3 px-2 py-2 rounded-[10px] hover:bg-[var(--ios-fill)] transition-colors text-left min-h-[40px]"
                >
                  <span
                    className="w-5 text-[12px] font-mono tabular-nums text-right shrink-0"
                    style={{ color: 'var(--ios-tertiary-label)' }}
                  >
                    {idx + 1}
                  </span>
                  <span
                    className="w-32 sm:w-44 text-[13px] font-medium truncate shrink-0"
                    style={{ color: 'var(--ios-label)' }}
                  >
                    {creator.handle}
                  </span>
                  <span
                    className="flex-1 h-2.5 rounded-full overflow-hidden"
                    style={{ backgroundColor: 'var(--ios-fill)' }}
                  >
                    <span
                      className="block h-full rounded-full transition-[width] duration-300"
                      style={{ width: `${widthPct}%`, backgroundColor: creator.color }}
                    />
                  </span>
                  <span
                    className="w-20 text-right text-[12px] font-mono tabular-nums shrink-0"
                    style={{ color: 'var(--ios-secondary-label)' }}
                  >
                    {creator.count} · {creator.sharePct}%
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full text-left border-collapse min-w-[520px]">
              <thead>
                <tr
                  className="text-[11.5px] font-medium border-b"
                  style={{ color: 'var(--ios-tertiary-label)', borderColor: 'var(--ios-separator)' }}
                >
                  <th className="py-2 pr-3 font-medium">Creator</th>
                  <th className="py-2 px-3 font-medium w-[34%]">Format mix</th>
                  <th className="py-2 px-2 text-right font-medium">Photos</th>
                  <th className="py-2 px-2 text-right font-medium">Carousels</th>
                  <th className="py-2 px-2 text-right font-medium">Reels</th>
                  <th className="py-2 px-2 text-right font-medium">Videos</th>
                  <th className="py-2 pl-3 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--ios-separator)' }}>
                {creatorAnalytics.ranking.slice(0, 8).map(c => (
                  <tr
                    key={c.username}
                    onClick={() => onSelectCreator(c.username)}
                    className="hover:bg-[var(--ios-fill)] transition-colors cursor-pointer text-[12.5px]"
                    style={{ borderColor: 'var(--ios-separator)' }}
                  >
                    <td className="py-2.5 pr-3 font-medium truncate max-w-[160px]" style={{ color: 'var(--ios-label)' }}>
                      {c.handle}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="h-2 rounded-full overflow-hidden flex gap-px" style={{ backgroundColor: 'var(--ios-fill)' }}>
                        {(['photo', 'carousel', 'reel', 'video'] as const).map(kind => {
                          const w = c.count > 0 ? (c[kind] / c.count) * 100 : 0;
                          if (w <= 0) return null;
                          return (
                            <span
                              key={kind}
                              style={{ width: `${w}%`, backgroundColor: mediaColor(kind) }}
                              title={`${MEDIA_META[kind].label}: ${c[kind]}`}
                            />
                          );
                        })}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                      {c.photo || '—'}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                      {c.carousel || '—'}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                      {c.reel || '—'}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                      {c.video || '—'}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono tabular-nums font-semibold" style={{ color: 'var(--ios-label)' }}>
                      {c.count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
            </motion.div>
          </AnimatePresence>
        )}
      </section>

      {/* Row 4: Saving Activity (Periodic / Cumulative) + 12-Week Rhythm */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <section className="ios-card rounded-[20px] p-5 space-y-4 lg:col-span-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2
                className="text-[16px] font-semibold tracking-tight"
                style={{ color: 'var(--ios-label)' }}
              >
                {activityMode === 'periodic' ? 'Saving activity' : 'Cumulative library growth'}
              </h2>
              <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--ios-secondary-label)' }}>
                {activityMode === 'periodic'
                  ? `Posts saved per ${bucketMode}`
                  : `Running total of saved posts by ${bucketMode}`}
              </p>
            </div>
            <IosSegmentedControl<ActivityChartMode>
              ariaLabel="Activity chart mode"
              value={activityMode}
              onChange={setActivityMode}
              compact
              options={[
                { id: 'periodic', label: 'Per period' },
                { id: 'cumulative', label: 'Cumulative' },
              ]}
            />
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activityMode}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: EASE_SMOOTH }}
              className="h-[220px] min-w-0"
            >
            <ResponsiveContainer width="100%" height="100%">
              {activityMode === 'periodic' ? (
                <BarChart data={activityData} margin={{ top: 6, right: 8, bottom: 0, left: -16 }}>
                  <CartesianGrid stroke={gridStroke} vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: axisTickColor, fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={24}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: axisTickColor, fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: cursorFill }}
                    content={<ChartTooltip valueFormatter={v => `${v.toLocaleString()} posts`} />}
                  />
                  <Bar
                    dataKey="posts"
                    name="Saved posts"
                    fill={seriesColors[0]}
                    radius={[6, 6, 0, 0]}
                    maxBarSize={34}
                    isAnimationActive={!isAnimDisabled}
                    className={onDrillDownLabel ? 'cursor-pointer' : undefined}
                    onClick={row => {
                      const lbl = (row as { label?: string })?.label;
                      if (lbl && onDrillDownLabel) onDrillDownLabel(lbl);
                    }}
                  />
                </BarChart>
              ) : (
                <AreaChart data={activityData} margin={{ top: 6, right: 8, bottom: 0, left: -12 }}>
                  <defs>
                    <linearGradient id="growthGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={seriesColors[1]} stopOpacity={0.28} />
                      <stop offset="95%" stopColor={seriesColors[1]} stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={gridStroke} vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: axisTickColor, fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={24}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: axisTickColor, fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    content={<ChartTooltip valueFormatter={v => `${v.toLocaleString()} total`} />}
                  />
                  <Area
                    type="monotone"
                    dataKey="cumulative"
                    name="Library total"
                    stroke={seriesColors[1]}
                    strokeWidth={2.2}
                    fill="url(#growthGrad)"
                    isAnimationActive={!isAnimDisabled}
                  />
                </AreaChart>
              )}
            </ResponsiveContainer>
            </motion.div>
          </AnimatePresence>
        </section>

        {/* Saving Rhythm: 12-week heatmap & weekday bar chart */}
        <section className="ios-card rounded-[20px] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2
                className="text-[16px] font-semibold tracking-tight"
                style={{ color: 'var(--ios-label)' }}
              >
                Saving rhythm
              </h2>
              <p className="text-[12.5px] mt-0.5 min-h-[18px]" style={{ color: 'var(--ios-secondary-label)' }}>
                {hoveredHeatCell && rhythmMode === 'heatmap'
                  ? `${hoveredHeatCell.dateLabel}: ${hoveredHeatCell.count} ${hoveredHeatCell.count === 1 ? 'save' : 'saves'}`
                  : rhythmMode === 'heatmap'
                  ? 'Last 12 weeks of saving activity'
                  : 'Saves by day of the week'}
              </p>
            </div>
            <IosSegmentedControl<RhythmMode>
              ariaLabel="Saving rhythm display mode"
              value={rhythmMode}
              onChange={setRhythmMode}
              compact
              options={[
                { id: 'heatmap', label: '12W' },
                { id: 'weekday', label: 'Days' },
              ]}
            />
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={rhythmMode}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: EASE_SMOOTH }}
            >
          {rhythmMode === 'heatmap' ? (
            <div className="space-y-3">
              <div className="overflow-x-auto no-scrollbar">
                <div className="grid grid-flow-col auto-cols-fr gap-1 min-w-[210px]">
                  {rhythm.weeks.map((week, wIdx) => (
                    <div key={`w-${wIdx}`} className="grid grid-rows-7 gap-1">
                      {week.map(cell => (
                        <button
                          key={cell.key}
                          type="button"
                          onMouseEnter={() => setHoveredHeatCell(cell)}
                          onMouseLeave={() => setHoveredHeatCell(null)}
                          onFocus={() => setHoveredHeatCell(cell)}
                          onBlur={() => setHoveredHeatCell(null)}
                          aria-label={`${cell.dateLabel}: ${cell.count} saves`}
                          className="aspect-square w-full rounded-[4px] transition-transform hover:scale-110 focus-visible:scale-110"
                          style={{ backgroundColor: heatmapColors[cell.level] }}
                        />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                <span>Less</span>
                <div className="flex items-center gap-1">
                  {heatmapColors.map((c, idx) => (
                    <span key={idx} className="w-2.5 h-2.5 rounded-[2px]" style={{ backgroundColor: c }} />
                  ))}
                </div>
                <span>More</span>
              </div>
            </div>
          ) : (
            <div className="h-[155px] min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={rhythm.weekdayDistribution} margin={{ top: 4, right: 4, bottom: 0, left: -24 }}>
                  <XAxis dataKey="day" tick={{ fill: axisTickColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: axisTickColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip cursor={{ fill: cursorFill }} content={<ChartTooltip valueFormatter={v => `${v} saves`} />} />
                  <Bar dataKey="count" name="Saves" fill={seriesColors[2]} radius={[5, 5, 0, 0]} maxBarSize={24} isAnimationActive={!isAnimDisabled} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
            </motion.div>
          </AnimatePresence>

          <div
            className="pt-3 border-t grid grid-cols-3 gap-2 text-left"
            style={{ borderColor: 'var(--ios-separator)' }}
          >
            <div>
              <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                Active days
              </div>
              <div className="text-[15px] font-semibold font-mono tabular-nums" style={{ color: 'var(--ios-label)' }}>
                {rhythm.activeDays}
              </div>
            </div>
            <div>
              <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                Streak
              </div>
              <div className="text-[15px] font-semibold font-mono tabular-nums" style={{ color: 'var(--ios-label)' }}>
                {rhythm.currentStreak}d
              </div>
            </div>
            <div>
              <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                Best streak
              </div>
              <div className="text-[15px] font-semibold font-mono tabular-nums" style={{ color: 'var(--ios-label)' }}>
                {rhythm.longestStreak}d
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Row 5: Top Hashtags + Top Collections + Health & Statuses */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {/* Top Hashtags */}
        <section className="ios-card rounded-[20px] p-5 space-y-3.5">
          <div>
            <h2
              className="text-[16px] font-semibold tracking-tight"
              style={{ color: 'var(--ios-label)' }}
            >
              Top hashtags
            </h2>
            <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--ios-secondary-label)' }}>
              Click a tag to filter your Library
            </p>
          </div>
          {topTags.length === 0 ? (
            <p className="text-[13px] py-6 text-center" style={{ color: 'var(--ios-tertiary-label)' }}>
              No hashtags found in this range.
            </p>
          ) : (
            <div className="space-y-1.5">
              {topTags.map(item => {
                const max = topTags[0]?.count || 1;
                const w = Math.max(6, Math.round((item.count / max) * 100));
                return (
                  <button
                    key={item.tag}
                    type="button"
                    onClick={() => onSelectTag(item.tag)}
                    className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-[10px] hover:bg-[var(--ios-fill)] transition-colors text-left"
                  >
                    <Hash className="w-3.5 h-3.5 shrink-0 opacity-60" style={{ color: 'var(--ios-secondary-label)' }} />
                    <span className="w-28 text-[13px] font-medium truncate shrink-0" style={{ color: 'var(--ios-label)' }}>
                      {item.tag}
                    </span>
                    <span className="flex-1 h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ios-fill)' }}>
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${w}%`, backgroundColor: seriesColors[0] }}
                      />
                    </span>
                    <span className="w-8 text-right text-[12px] font-mono tabular-nums shrink-0" style={{ color: 'var(--ios-secondary-label)' }}>
                      {item.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Top Collections */}
        <section className="ios-card rounded-[20px] p-5 space-y-3.5">
          <div>
            <h2
              className="text-[16px] font-semibold tracking-tight"
              style={{ color: 'var(--ios-label)' }}
            >
              Top collections
            </h2>
            <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--ios-secondary-label)' }}>
              {summary.uncollectedCount.toLocaleString()} unsorted posts in this range
            </p>
          </div>
          {topCollections.length === 0 ? (
            <p className="text-[13px] py-6 text-center" style={{ color: 'var(--ios-tertiary-label)' }}>
              No posts assigned to collections yet.
            </p>
          ) : (
            <div className="space-y-1.5">
              {topCollections.map((col, idx) => (
                <button
                  key={col.id}
                  type="button"
                  onClick={() => onSelectCollection(col.id)}
                  className="w-full flex items-center justify-between gap-3 px-2 py-2 rounded-[10px] hover:bg-[var(--ios-fill)] transition-colors text-left"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Folder
                      className="w-4 h-4 shrink-0"
                      style={{ color: seriesColors[idx % seriesColors.length] }}
                    />
                    <span className="text-[13px] font-medium truncate" style={{ color: 'var(--ios-label)' }}>
                      {col.name}
                    </span>
                  </span>
                  <span className="text-[12px] font-mono tabular-nums shrink-0" style={{ color: 'var(--ios-secondary-label)' }}>
                    {col.count} · {col.pct}%
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Offline Health & Action Statuses */}
        <section className="ios-card rounded-[20px] p-5 space-y-5 md:col-span-2 lg:col-span-1">
          <div className="space-y-2.5">
            <h2
              className="text-[16px] font-semibold tracking-tight"
              style={{ color: 'var(--ios-label)' }}
            >
              Offline cache health
            </h2>
            <div className="space-y-2">
              {offlineBreakdown.map(row => {
                const pct = summary.total > 0 ? Math.round((row.count / summary.total) * 100) : 0;
                return (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="flex items-center gap-2" style={{ color: 'var(--ios-secondary-label)' }}>
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: row.color }}
                        />
                        <span>{row.label}</span>
                      </span>
                      <span className="font-mono tabular-nums text-[12px]" style={{ color: 'var(--ios-label)' }}>
                        {row.count.toLocaleString()} · {pct}%
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div
            className="pt-4 border-t space-y-2.5"
            style={{ borderColor: 'var(--ios-separator)' }}
          >
            <h3 className="text-[13.5px] font-semibold" style={{ color: 'var(--ios-label)' }}>
              Action statuses
            </h3>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12.5px]">
              {actionBreakdown.map(item => (
                <div key={item.label} className="flex items-center justify-between">
                  <span style={{ color: 'var(--ios-secondary-label)' }}>{item.label}</span>
                  <span className="font-mono tabular-nums font-medium" style={{ color: 'var(--ios-label)' }}>
                    {item.count}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
