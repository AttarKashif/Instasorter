import { Collection, Post } from '../../types';

export type TimeRange = '30d' | '90d' | '1y' | 'all';
export type MediaFilter = 'all' | 'photo' | 'carousel' | 'reel' | 'video';

export const DAY_MS = 24 * 60 * 60 * 1000;

export function getPostTimestampMs(post: Post): number {
  if (typeof post.originalTimestamp === 'number' && post.originalTimestamp > 0) {
    return post.originalTimestamp < 1e12 ? post.originalTimestamp * 1000 : post.originalTimestamp;
  }
  if (post.importedAt && post.importedAt > 0) return post.importedAt;
  return post.createdAt || Date.now();
}

export function getPostMediaBucket(post: Post): Exclude<MediaFilter, 'all'> {
  if (post.mediaType === 'carousel') return 'carousel';
  if (post.isReel) return 'reel';
  if (post.mediaType === 'video') return 'video';
  return 'photo';
}

export function getRangeDurationMs(range: TimeRange): number {
  switch (range) {
    case '30d':
      return 30 * DAY_MS;
    case '90d':
      return 90 * DAY_MS;
    case '1y':
      return 365 * DAY_MS;
    default:
      return 0;
  }
}

export function getRangeLabel(range: TimeRange): string {
  switch (range) {
    case '30d':
      return 'vs prev 30d';
    case '90d':
      return 'vs prev 90d';
    case '1y':
      return 'vs prev 1y';
    default:
      return 'all time';
  }
}

export function formatBucketKey(
  ts: number,
  mode: 'day' | 'week' | 'month'
): { key: string; label: string; sortTs: number } {
  const d = new Date(ts);
  if (mode === 'day') {
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    return {
      key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`,
      label: start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      sortTs: start.getTime(),
    };
  }
  if (mode === 'week') {
    const day = d.getDay();
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - day);
    return {
      key: `${start.getFullYear()}-W-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`,
      label: start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      sortTs: start.getTime(),
    };
  }
  const start = new Date(d.getFullYear(), d.getMonth(), 1);
  return {
    key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`,
    label: start.toLocaleDateString(undefined, { month: 'short', year: '2-digit' }),
    sortTs: start.getTime(),
  };
}

export function computeDeltaPct(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? null : 0;
  return Math.round(((current - previous) / previous) * 100);
}

export interface HeatmapCell {
  key: string;
  dateLabel: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface HeatmapStats {
  weeks: HeatmapCell[][];
  activeDays: number;
  longestStreak: number;
  currentStreak: number;
  peakDayCount: number;
  peakWeekdayLabel: string;
  weekdayDistribution: { day: string; count: number }[];
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function buildActivityHeatmapAndHabits(posts: Post[], weekCount = 12): HeatmapStats {
  const countsByDay = new Map<string, number>();
  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];

  const toDayKey = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  for (const p of posts) {
    const d = new Date(getPostTimestampMs(p));
    const key = toDayKey(d);
    countsByDay.set(key, (countsByDay.get(key) || 0) + 1);
    weekdayCounts[d.getDay()] += 1;
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const totalDays = weekCount * 7;
  const endOffsetToSat = 6 - today.getDay();
  const gridEnd = new Date(today.getTime() + endOffsetToSat * DAY_MS);
  const gridStart = new Date(gridEnd.getTime() - (totalDays - 1) * DAY_MS);

  const flatCounts: number[] = [];
  const rawCells: { key: string; dateLabel: string; count: number; isFuture: boolean }[] = [];

  for (let i = 0; i < totalDays; i++) {
    const d = new Date(gridStart.getTime() + i * DAY_MS);
    const key = toDayKey(d);
    const isFuture = d.getTime() > today.getTime();
    const count = isFuture ? 0 : countsByDay.get(key) || 0;
    if (!isFuture && count > 0) flatCounts.push(count);
    rawCells.push({
      key,
      dateLabel: d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
      count,
      isFuture,
    });
  }

  const peakDayCount = flatCounts.length > 0 ? Math.max(...flatCounts) : 0;

  const toLevel = (count: number): 0 | 1 | 2 | 3 | 4 => {
    if (count <= 0 || peakDayCount <= 0) return 0;
    const ratio = count / peakDayCount;
    if (ratio <= 0.25) return 1;
    if (ratio <= 0.5) return 2;
    if (ratio <= 0.75) return 3;
    return 4;
  };

  const weeks: HeatmapCell[][] = [];
  for (let w = 0; w < weekCount; w++) {
    const col: HeatmapCell[] = [];
    for (let dow = 0; dow < 7; dow++) {
      const cell = rawCells[w * 7 + dow];
      col.push({
        key: cell.key,
        dateLabel: cell.dateLabel,
        count: cell.count,
        level: cell.isFuture ? 0 : toLevel(cell.count),
      });
    }
    weeks.push(col);
  }

  let activeDays = 0;
  let longestStreak = 0;
  let running = 0;
  for (const cell of rawCells) {
    if (cell.isFuture) continue;
    if (cell.count > 0) {
      activeDays += 1;
      running += 1;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 0;
    }
  }

  // Current streak ending today (or yesterday if nothing saved today yet)
  let currentStreak = 0;
  const cursor = new Date(today.getTime());
  if ((countsByDay.get(toDayKey(cursor)) || 0) === 0) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while ((countsByDay.get(toDayKey(cursor)) || 0) > 0) {
    currentStreak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  let peakIdx = 0;
  for (let i = 1; i < 7; i++) {
    if (weekdayCounts[i] > weekdayCounts[peakIdx]) peakIdx = i;
  }

  return {
    weeks,
    activeDays,
    longestStreak,
    currentStreak,
    peakDayCount,
    peakWeekdayLabel: posts.length > 0 ? WEEKDAY_FULL[peakIdx] : '—',
    weekdayDistribution: WEEKDAY_SHORT.map((day, idx) => ({ day, count: weekdayCounts[idx] })),
  };
}

function escapeCsvCell(value: string | number): string {
  const s = String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function exportInsightsReportCsv(params: {
  range: TimeRange;
  mediaFilter: MediaFilter;
  total: number;
  cachedCount: number;
  favoritesCount: number;
  uniqueCreators: number;
  topCreators: { username: string; count: number; photo: number; carousel: number; reel: number; video: number }[];
  topTags: { tag: string; count: number }[];
  topCollections: { name: string; count: number }[];
  collections: Collection[];
}) {
  const lines: string[] = [];
  lines.push(['Section', 'Label', 'Count', 'Details'].map(escapeCsvCell).join(','));
  lines.push(['Summary', 'Time range', params.range, `Media filter: ${params.mediaFilter}`].map(escapeCsvCell).join(','));
  lines.push(['Summary', 'Saved posts', params.total, `${params.favoritesCount} favorites`].map(escapeCsvCell).join(','));
  lines.push(['Summary', 'Offline ready', params.cachedCount, `${params.total > 0 ? Math.round((params.cachedCount / params.total) * 100) : 0}%`].map(escapeCsvCell).join(','));
  lines.push(['Summary', 'Unique creators', params.uniqueCreators, ''].map(escapeCsvCell).join(','));
  lines.push(['Summary', 'Total collections', params.collections.length, ''].map(escapeCsvCell).join(','));

  for (const c of params.topCreators) {
    lines.push(
      ['Top Creator', `@${c.username}`, c.count, `photos=${c.photo} carousels=${c.carousel} reels=${c.reel} videos=${c.video}`]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  for (const t of params.topTags) {
    lines.push(['Top Tag', `#${t.tag}`, t.count, ''].map(escapeCsvCell).join(','));
  }
  for (const col of params.topCollections) {
    lines.push(['Top Collection', col.name, col.count, ''].map(escapeCsvCell).join(','));
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `instasorter-insights-${params.range}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export interface WeeklyDigest {
  savedThisWeek: number;
  savedLastWeek: number;
  deltaPct: number | null;
  topCreator: { username: string; count: number } | null;
  topTag: { tag: string; count: number } | null;
  unopenedCount: number;
  untaggedCount: number;
  offlineReadyCount: number;
  offlineReadyPct: number;
}

export function buildWeeklyDigest(posts: Post[]): WeeklyDigest {
  const now = Date.now();
  const weekStart = now - 7 * DAY_MS;
  const prevWeekStart = now - 14 * DAY_MS;

  let savedThisWeek = 0;
  let savedLastWeek = 0;
  let unopenedCount = 0;
  let untaggedCount = 0;
  let offlineReadyCount = 0;

  const creatorCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();

  for (const p of posts) {
    const savedAt = p.importedAt || p.createdAt || 0;
    const isThisWeek = savedAt >= weekStart;
    if (isThisWeek) {
      savedThisWeek += 1;
      const uname = (p.creatorUsername || '').trim();
      if (uname) creatorCounts.set(uname, (creatorCounts.get(uname) || 0) + 1);
      for (const raw of p.tags || []) {
        const tag = raw.trim().toLowerCase();
        if (tag) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
      }
    } else if (savedAt >= prevWeekStart) {
      savedLastWeek += 1;
    }

    if (!(typeof p.lastOpenedAt === 'number' && p.lastOpenedAt > 0)) {
      unopenedCount += 1;
    }
    if ((p.tags?.length || 0) === 0) {
      untaggedCount += 1;
    }
    if (p.mediaStatus === 'cached') {
      offlineReadyCount += 1;
    }
  }

  let topCreator: { username: string; count: number } | null = null;
  for (const [username, count] of creatorCounts.entries()) {
    if (!topCreator || count > topCreator.count) {
      topCreator = { username, count };
    }
  }

  let topTag: { tag: string; count: number } | null = null;
  for (const [tag, count] of tagCounts.entries()) {
    if (!topTag || count > topTag.count) {
      topTag = { tag, count };
    }
  }

  return {
    savedThisWeek,
    savedLastWeek,
    deltaPct: computeDeltaPct(savedThisWeek, savedLastWeek),
    topCreator,
    topTag,
    unopenedCount,
    untaggedCount,
    offlineReadyCount,
    offlineReadyPct: posts.length > 0 ? Math.round((offlineReadyCount / posts.length) * 100) : 0,
  };
}

export function getUnopenedPosts(posts: Post[], limit = 6): Post[] {
  return posts
    .filter(p => !(typeof p.lastOpenedAt === 'number' && p.lastOpenedAt > 0))
    .sort((a, b) => {
      // Show offline-ready posts first so clicking them opens instantly
      const aCached = a.mediaStatus === 'cached' ? 1 : 0;
      const bCached = b.mediaStatus === 'cached' ? 1 : 0;
      if (aCached !== bCached) return bCached - aCached;
      // Show slightly older saves first to resurface forgotten gems
      return (a.importedAt || a.createdAt || 0) - (b.importedAt || b.createdAt || 0);
    })
    .slice(0, limit);
}
