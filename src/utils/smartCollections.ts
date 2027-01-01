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
  if (rules.hasTagsOnly && (post.tags?.length || 0) === 0) return false;
  if (rules.untaggedOnly && (post.tags?.length || 0) > 0) return false;
  if (rules.unopenedOnly && typeof post.lastOpenedAt === 'number' && post.lastOpenedAt > 0) {
    return false;
  }
  if (rules.savedWithinDays && rules.savedWithinDays > 0) {
    const savedAt = post.importedAt || post.createdAt || 0;
    const cutoff = Date.now() - rules.savedWithinDays * 24 * 60 * 60 * 1000;
    if (savedAt < cutoff) return false;
  }
  if (rules.minSlides && rules.minSlides > 1 && (post.additionalSlides?.length || 0) < rules.minSlides) {
    return false;
  }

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
  const getTs = (p: Post) => p.originalTimestamp || p.createdAt || 0;
  return [...matched].sort((a, b) => {
    switch (sortBy) {
      case 'oldest_added':
        return (a.importedAt || a.createdAt || 0) - (b.importedAt || b.createdAt || 0);
      case 'oldest':
        return getTs(a) - getTs(b);
      case 'newest':
        return getTs(b) - getTs(a);
      case 'author': {
        const aa = (a.creatorUsername || '').toLowerCase();
        const bb = (b.creatorUsername || '').toLowerCase();
        if (!aa && bb) return 1;
        if (aa && !bb) return -1;
        return aa < bb ? -1 : aa > bb ? 1 : getTs(b) - getTs(a);
      }
      case 'author_desc': {
        const aa = (a.creatorUsername || '').toLowerCase();
        const bb = (b.creatorUsername || '').toLowerCase();
        if (!aa && bb) return 1;
        if (aa && !bb) return -1;
        return aa > bb ? -1 : aa < bb ? 1 : getTs(b) - getTs(a);
      }
      case 'most_slides':
        return (b.additionalSlides?.length || 0) - (a.additionalSlides?.length || 0) || getTs(b) - getTs(a);
      case 'longest_video':
        return (b.videoDurationSec || 0) - (a.videoDurationSec || 0) || getTs(b) - getTs(a);
      case 'media_size':
        return (b.mediaSizeBytes || 0) - (a.mediaSizeBytes || 0) || getTs(b) - getTs(a);
      case 'caption_length':
        return (b.caption?.length || 0) - (a.caption?.length || 0) || getTs(b) - getTs(a);
      case 'recent_access':
        return (b.lastAccessedAt || 0) - (a.lastAccessedAt || 0);
      case 'recently_added':
      default:
        return (b.importedAt || b.createdAt || 0) - (a.importedAt || a.createdAt || 0);
    }
  });
}

export function describeSmartRules(rules: SmartCollectionRules): string {
  const parts: string[] = [];
  if (rules.favoritesOnly) parts.push('Favorites');
  if (rules.uncollectedOnly) parts.push('Unsorted');
  if (rules.offlineOnly) parts.push('Offline');
  if (rules.hasNotesOnly) parts.push('Has notes');
  if (rules.hasTagsOnly) parts.push('Has tags');
  if (rules.untaggedOnly) parts.push('Untagged');
  if (rules.unopenedOnly) parts.push('Never opened');
  if (rules.savedWithinDays && rules.savedWithinDays > 0) {
    parts.push(`Last ${rules.savedWithinDays}d`);
  }
  if (rules.minSlides && rules.minSlides > 1) parts.push(`${rules.minSlides}+ slides`);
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

export interface SmartCollectionTemplate {
  id: string;
  name: string;
  description: string;
  rules: SmartCollectionRules;
}

export const SMART_COLLECTION_TEMPLATES: SmartCollectionTemplate[] = [
  {
    id: 'tpl_never_opened',
    name: 'Never opened',
    description: 'Saved posts you have not opened yet',
    rules: { unopenedOnly: true, sortBy: 'recently_added' },
  },
  {
    id: 'tpl_saved_this_week',
    name: 'Saved this week',
    description: 'Everything added in the last 7 days',
    rules: { savedWithinDays: 7, sortBy: 'recently_added' },
  },
  {
    id: 'tpl_offline_reels',
    name: 'Offline Reels',
    description: 'Reels saved on this device',
    rules: { reelsOnly: true, offlineOnly: true, sortBy: 'recently_added' },
  },
  {
    id: 'tpl_unsorted',
    name: 'Unsorted posts',
    description: 'Posts not placed in any collection yet',
    rules: { uncollectedOnly: true, sortBy: 'recently_added' },
  },
  {
    id: 'tpl_guides',
    name: 'Multi-slide guides',
    description: 'Carousels with 4 or more slides',
    rules: { mediaType: 'carousel', minSlides: 4, sortBy: 'most_slides' },
  },
  {
    id: 'tpl_to_try',
    name: 'To try soon',
    description: 'Posts marked to try later',
    rules: { actionStatus: 'to_try', sortBy: 'recently_added' },
  },
];
