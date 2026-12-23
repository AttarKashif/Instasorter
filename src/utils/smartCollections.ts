import { Post, SmartCollection, SmartCollectionRules } from '../types';
import { isPostCarousel, isPostSinglePic, isPostVideo } from './instagram';

export function matchesSmartRules(post: Post, rules: SmartCollectionRules): boolean {
  if (rules.favoritesOnly && !post.isFavorite) return false;
  if (rules.reelsOnly && !isPostVideo(post)) return false;
  if (
    rules.offlineOnly &&
    post.mediaStatus !== 'cached' &&
    !(post.shortcode && post.thumbnailUrl?.startsWith('/thumbnails/'))
  ) {
    return false;
  }
  if (rules.uncollectedOnly && (post.collectionIds?.length || 0) > 0) return false;
  if (rules.hasNotesOnly && !(post.notes && post.notes.trim().length > 0)) return false;

  if (rules.mediaType && rules.mediaType !== 'all') {
    if (rules.mediaType === 'image' && !isPostSinglePic(post)) return false;
    if (rules.mediaType === 'carousel' && !isPostCarousel(post)) return false;
    if (rules.mediaType === 'video' && !isPostVideo(post)) return false;
  }

  if (rules.author && rules.author !== 'all') {
    const norm = rules.author.replace(/^@/, '').toLowerCase();
    if ((post.creatorUsername || '').toLowerCase() !== norm) return false;
  }

  if (rules.tag && rules.tag !== 'all') {
    const norm = rules.tag.replace(/^#+/, '').toLowerCase();
    if (!(post.tags || []).some(t => t.toLowerCase() === norm)) return false;
  }

  if (rules.actionStatus && rules.actionStatus !== 'all') {
    if ((post.actionStatus || 'none') !== rules.actionStatus) return false;
  }

  if (rules.mediaStatus && rules.mediaStatus !== 'all') {
    if (post.mediaStatus !== rules.mediaStatus) return false;
  }

  const ts = post.originalTimestamp || post.importedAt || post.createdAt;
  if (rules.dateFrom) {
    const fromMs = new Date(`${rules.dateFrom}T00:00:00`).getTime();
    if (Number.isFinite(fromMs) && ts < fromMs) return false;
  }
  if (rules.dateTo) {
    const toMs = new Date(`${rules.dateTo}T23:59:59.999`).getTime();
    if (Number.isFinite(toMs) && ts > toMs) return false;
  }

  if (rules.query && rules.query.trim()) {
    const q = rules.query.trim().toLowerCase();
    const hay = [
      post.caption || '',
      post.creatorUsername || '',
      post.creatorFullName || '',
      post.notes || '',
      ...(post.tags || []),
    ]
      .join(' ')
      .toLowerCase();
    if (!hay.includes(q)) return false;
  }

  return true;
}

export function evaluateSmartCollection(sc: SmartCollection, posts: Post[]): Post[] {
  const matched = posts.filter(p => matchesSmartRules(p, sc.rules));
  const sortBy = sc.rules.sortBy || 'recently_added';
  return [...matched].sort((a, b) => {
    switch (sortBy) {
      case 'oldest':
        return (a.importedAt || a.createdAt) - (b.importedAt || b.createdAt);
      case 'newest':
        return (
          (b.originalTimestamp || b.importedAt || b.createdAt) -
          (a.originalTimestamp || a.importedAt || a.createdAt)
        );
      case 'author':
        return (a.creatorUsername || '').localeCompare(b.creatorUsername || '');
      case 'recent_access':
        return (b.lastAccessedAt || 0) - (a.lastAccessedAt || 0);
      case 'recently_added':
      default:
        return (b.createdAt || 0) - (a.createdAt || 0);
    }
  });
}

export function describeSmartRules(rules: SmartCollectionRules): string {
  const parts: string[] = [];
  if (rules.favoritesOnly) parts.push('Favorites');
  if (rules.uncollectedOnly) parts.push('Unsorted');
  if (rules.offlineOnly) parts.push('Offline');
  if (rules.hasNotesOnly) parts.push('Has notes');
  if (rules.reelsOnly || rules.mediaType === 'video') parts.push('Reels');
  else if (rules.mediaType === 'image') parts.push('Photos');
  else if (rules.mediaType === 'carousel') parts.push('Carousels');
  if (rules.actionStatus && rules.actionStatus !== 'all') {
    parts.push(rules.actionStatus.replace('_', ' '));
  }
  if (rules.author && rules.author !== 'all') parts.push(`@${rules.author.replace(/^@/, '')}`);
  if (rules.tag && rules.tag !== 'all') parts.push(`#${rules.tag.replace(/^#+/, '')}`);
  if (rules.query?.trim()) parts.push(`"${rules.query.trim()}"`);
  if (rules.dateFrom || rules.dateTo) parts.push('Date range');
  return parts.length > 0 ? parts.join(' · ') : 'All saved posts';
}

export function getUnsortedPosts(posts: Post[]): Post[] {
  return posts.filter(
    p =>
      (p.collectionIds?.length || 0) === 0 &&
      !p.isArchived &&
      p.actionStatus !== 'archived'
  );
}

export function getWeeklyResurfacePosts(posts: Post[], limit = 12): Post[] {
  const now = Date.now();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const active = posts.filter(p => !p.isArchived && p.actionStatus !== 'archived');
  if (active.length === 0) return [];
  const older = active.filter(p => now - (p.lastAccessedAt || p.createdAt) >= sevenDaysMs);
  const pool = older.length >= 4 ? older : active;
  return [...pool]
    .sort((a, b) => (a.lastAccessedAt || a.createdAt) - (b.lastAccessedAt || b.createdAt))
    .slice(0, limit);
}
