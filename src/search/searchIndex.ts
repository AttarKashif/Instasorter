import { Collection, Post, SearchFilters } from '../types';
import { isPostCarousel, isPostSinglePic, isPostVideo } from '../utils/instagram';

export interface IndexedFacetStats {
  total: number;
  offlineReady: number;
  favorites: number;
  singlePic: number;
  carousel: number;
  video: number;
  authors: { name: string; count: number }[];
  tags: { name: string; count: number }[];
}

function tokenize(text: string): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .split(/[^a-z0-9_\u00c0-\u024f]+/i)
    .filter(t => t.length >= 2);
}

/**
 * Inverted-index full-text & multi-facet search engine optimized for 25,000+ bookmarks.
 */
export class BookmarkSearchIndex {
  private posts: Post[] = [];
  private invertedIndex = new Map<string, Set<number>>();
  private authorCounts = new Map<string, number>();
  private tagCounts = new Map<string, number>();
  private collectionMap = new Map<string, string>();
  private stats: IndexedFacetStats = {
    total: 0,
    offlineReady: 0,
    favorites: 0,
    singlePic: 0,
    carousel: 0,
    video: 0,
    authors: [],
    tags: [],
  };
  private lastPostCount = -1;
  private lastCollectionCount = -1;

  /**
   * Fast-path update when only non-indexed media fields (status, dims, byteSize, diagnostic)
   * changed during background fetching. Avoids re-tokenizing thousands of captions.
   */
  public syncPostsLight(posts: Post[]): boolean {
    if (posts.length !== this.lastPostCount || this.lastCollectionCount < 0) return false;
    let offlineReady = 0;
    let favorites = 0;
    for (let i = 0; i < posts.length; i++) {
      const prev = this.posts[i];
      const next = posts[i];
      if (!prev || prev.id !== next.id) return false;
      if (
        prev.caption !== next.caption ||
        prev.creatorUsername !== next.creatorUsername ||
        prev.creatorFullName !== next.creatorFullName ||
        prev.notes !== next.notes ||
        prev.mediaType !== next.mediaType ||
        prev.isReel !== next.isReel ||
        prev.actionStatus !== next.actionStatus ||
        prev.pinnedMedia !== next.pinnedMedia ||
        prev.tags !== next.tags ||
        prev.collectionIds !== next.collectionIds
      ) {
        return false;
      }
      if (next.mediaStatus === 'cached' || next.thumbnailUrl?.startsWith('/thumbnails/')) {
        offlineReady += 1;
      }
      if (next.isFavorite) favorites += 1;
    }
    this.posts = posts;
    this.stats = { ...this.stats, offlineReady, favorites };
    return true;
  }

  public rebuild(posts: Post[], collections: Collection[] = []): void {
    this.posts = posts;
    this.lastPostCount = posts.length;
    this.lastCollectionCount = collections.length;
    this.invertedIndex.clear();
    this.authorCounts.clear();
    this.tagCounts.clear();
    this.collectionMap.clear();

    for (const c of collections) {
      this.collectionMap.set(c.id, c.name);
    }

    let offlineReady = 0;
    let favorites = 0;
    let singlePic = 0;
    let carousel = 0;
    let video = 0;

    for (let idx = 0; idx < posts.length; idx++) {
      const p = posts[idx];
      if (p.mediaStatus === 'cached' || p.thumbnailUrl?.startsWith('/thumbnails/')) {
        offlineReady += 1;
      }
      if (p.isFavorite) favorites += 1;
      if (isPostVideo(p)) video += 1;
      else if (isPostCarousel(p)) carousel += 1;
      else singlePic += 1;

      const author = p.creatorUsername || 'instagram_user';
      this.authorCounts.set(author, (this.authorCounts.get(author) || 0) + 1);

      for (const tag of p.tags || []) {
        const cleanTag = tag.toLowerCase();
        this.tagCounts.set(cleanTag, (this.tagCounts.get(cleanTag) || 0) + 1);
      }

      const colNames = (p.collectionIds || [])
        .map(cid => this.collectionMap.get(cid) || '')
        .filter(Boolean)
        .join(' ');

      const combinedText = `${p.caption || ''} ${author} ${p.creatorFullName || ''} ${(p.tags || []).join(' ')} ${p.notes || ''} ${p.shortcode || ''} ${colNames}`;
      const tokens = tokenize(combinedText);
      for (const token of tokens) {
        let bucket = this.invertedIndex.get(token);
        if (!bucket) {
          bucket = new Set<number>();
          this.invertedIndex.set(token, bucket);
        }
        bucket.add(idx);
      }
    }

    const authors = Array.from(this.authorCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

    const tags = Array.from(this.tagCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

    this.stats = {
      total: posts.length,
      offlineReady,
      favorites,
      singlePic,
      carousel,
      video,
      authors,
      tags,
    };
  }

  public getStats(): IndexedFacetStats {
    return this.stats;
  }

  public query(filters: SearchFilters): Post[] {
    let candidateIndices: number[] | null = null;
    const rawQuery = (filters.query || '').trim().toLowerCase();

    if (rawQuery) {
      const queryTokens = tokenize(rawQuery);
      if (queryTokens.length > 0) {
        // Intersect matching sets across tokens (supports exact & prefix match on inverted index)
        const tokenMatchSets: Set<number>[] = [];
        for (const qt of queryTokens) {
          const matched = new Set<number>();
          const exact = this.invertedIndex.get(qt);
          if (exact) {
            for (const i of exact) matched.add(i);
          }
          // Prefix scan for partial words >= 3 chars
          if (qt.length >= 3) {
            for (const [key, set] of this.invertedIndex.entries()) {
              if (key.startsWith(qt) && key !== qt) {
                for (const i of set) matched.add(i);
              }
            }
          }
          tokenMatchSets.push(matched);
        }

        // Start from smallest set for fast intersection
        tokenMatchSets.sort((a, b) => a.size - b.size);
        const first = tokenMatchSets[0];
        const intersected: number[] = [];
        for (const idx of first) {
          let allMatch = true;
          for (let k = 1; k < tokenMatchSets.length; k++) {
            if (!tokenMatchSets[k].has(idx)) {
              allMatch = false;
              break;
            }
          }
          if (allMatch) intersected.push(idx);
        }
        candidateIndices = intersected;
      }
    }

    const dateFromMs = filters.dateFrom ? Date.parse(filters.dateFrom) : NaN;
    const dateToMs = filters.dateTo ? Date.parse(filters.dateTo) + 86399999 : NaN;
    const authorFilter = filters.author && filters.author !== 'all' ? filters.author.toLowerCase() : null;
    const tagFilter = filters.tag && filters.tag !== 'all' ? filters.tag.toLowerCase() : null;

    const results: Post[] = [];
    const iterableCount = candidateIndices ? candidateIndices.length : this.posts.length;

    for (let n = 0; n < iterableCount; n++) {
      const post = this.posts[candidateIndices ? candidateIndices[n] : n];
      if (!post) continue;

      if (rawQuery && (!candidateIndices || candidateIndices.length === 0)) {
        // Fallback substring check for single-char or special symbol queries (e.g., "@u", "#")
        const haystack = `${post.caption || ''} ${post.creatorUsername || ''} ${post.notes || ''} ${(post.tags || []).join(' ')} ${post.shortcode || ''}`.toLowerCase();
        if (!haystack.includes(rawQuery)) continue;
      }

      if (filters.mediaType === 'image' && !isPostSinglePic(post)) continue;
      if (filters.mediaType === 'carousel' && !isPostCarousel(post)) continue;
      if (filters.mediaType === 'video' && !isPostVideo(post)) continue;

      if (filters.collectionId && filters.collectionId !== 'all') {
        if (!post.collectionIds?.includes(filters.collectionId)) continue;
      }

      if (authorFilter && (post.creatorUsername || '').toLowerCase() !== authorFilter) continue;
      if (tagFilter && !(post.tags || []).some(t => t.toLowerCase() === tagFilter)) continue;

      if (filters.favoritesOnly && !post.isFavorite) continue;
      if (filters.reelsOnly && !isPostVideo(post)) continue;

      if (filters.offlineOnly) {
        const isOfflineReady =
          post.mediaStatus === 'cached' || Boolean(post.thumbnailUrl?.startsWith('/thumbnails/'));
        if (!isOfflineReady) continue;
      }

      if (filters.mediaStatus && filters.mediaStatus !== 'all') {
        if (post.mediaStatus !== filters.mediaStatus) continue;
      }

      if (filters.uncollectedOnly && (post.collectionIds?.length || 0) > 0) continue;
      if (filters.hasNotesOnly && !(post.notes && post.notes.trim().length > 0)) continue;
      if (filters.hasCustomCoverOnly && !post.pinnedMedia) continue;
      if (filters.actionStatus && filters.actionStatus !== 'all') {
        if ((post.actionStatus || 'none') !== filters.actionStatus) continue;
      }
      if (filters.minSlides && filters.minSlides > 1) {
        if ((post.additionalSlides?.length || 0) < filters.minSlides) continue;
      }

      const ts = post.originalTimestamp || post.createdAt || 0;
      if (!Number.isNaN(dateFromMs) && ts < dateFromMs) continue;
      if (!Number.isNaN(dateToMs) && ts > dateToMs) continue;

      results.push(post);
    }

    if (filters.sortBy === 'recently_added') {
      results.sort((a, b) => {
        const impDiff = (b.importedAt || b.createdAt || 0) - (a.importedAt || a.createdAt || 0);
        if (impDiff !== 0) return impDiff;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
    } else if (filters.sortBy === 'oldest') {
      results.sort((a, b) => (a.originalTimestamp || a.createdAt) - (b.originalTimestamp || b.createdAt));
    } else if (filters.sortBy === 'recent_access') {
      results.sort((a, b) => (b.lastAccessedAt || 0) - (a.lastAccessedAt || 0));
    } else if (filters.sortBy === 'author') {
      results.sort((a, b) => (a.creatorUsername || '').localeCompare(b.creatorUsername || ''));
    } else {
      results.sort((a, b) => (b.originalTimestamp || b.createdAt) - (a.originalTimestamp || a.createdAt));
    }

    return results;
  }
}
