import { Collection, Post, SearchFilters } from '../types';
import { isPostCarousel, isPostSinglePic, isPostVideo } from '../utils/instagram';

export interface IndexedFacetStats {
  total: number;
  offlineReady: number;
  favorites: number;
  unsorted: number;
  singlePic: number;
  carousel: number;
  video: number;
  authors: { name: string; count: number }[];
  tags: { name: string; count: number }[];
}

const TOKEN_SPLIT_RE = /[^a-z0-9_\u00c0-\u024f]+/i;
const MAX_QUERY_CACHE = 24;

function tokenize(text: string): string[] {
  if (!text) return [];
  const raw = text.toLowerCase().split(TOKEN_SPLIT_RE);
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i];
    if (t.length >= 2) out.push(t);
  }
  return out;
}

export interface ParsedSearchOperators {
  freeText: string;
  mediaType?: 'image' | 'carousel' | 'video';
  author?: string;
  tag?: string;
  favoritesOnly?: boolean;
  offlineOnly?: boolean;
  uncollectedOnly?: boolean;
  hasNotesOnly?: boolean;
  hasTagsOnly?: boolean;
  untaggedOnly?: boolean;
  hasCustomCoverOnly?: boolean;
  minSlides?: number;
  dateFrom?: string;
  dateTo?: string;
}

/**
 * Parses structured power operators from a free-text search string while preserving
 * remaining keywords for inverted-index search.
 * Supported: type:reel|video|photo|image|carousel, is:fav|offline|uncollected|untagged,
 * has:notes|tags|cover|pin, slides:N, @creator, #tag, before:YYYY-MM-DD, after:YYYY-MM-DD.
 */
export function parseSearchQueryOperators(raw: string): ParsedSearchOperators {
  const out: ParsedSearchOperators = { freeText: '' };
  if (!raw || !raw.trim()) return out;

  const remaining: string[] = [];
  const parts = raw.trim().split(/\s+/);

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower.startsWith('type:')) {
      const val = lower.slice(5);
      if (val === 'reel' || val === 'reels' || val === 'video' || val === 'videos') {
        out.mediaType = 'video';
      } else if (val === 'photo' || val === 'photos' || val === 'image' || val === 'img') {
        out.mediaType = 'image';
      } else if (val === 'carousel' || val === 'carousels' || val === 'album') {
        out.mediaType = 'carousel';
      } else {
        remaining.push(part);
      }
      continue;
    }
    if (lower.startsWith('is:')) {
      const val = lower.slice(3);
      if (val === 'fav' || val === 'favorite' || val === 'favorites' || val === 'starred') {
        out.favoritesOnly = true;
      } else if (val === 'offline' || val === 'cached' || val === 'saved') {
        out.offlineOnly = true;
      } else if (val === 'uncollected' || val === 'unsorted') {
        out.uncollectedOnly = true;
      } else if (val === 'untagged' || val === 'notags') {
        out.untaggedOnly = true;
      } else {
        remaining.push(part);
      }
      continue;
    }
    if (lower.startsWith('has:')) {
      const val = lower.slice(4);
      if (val === 'note' || val === 'notes') {
        out.hasNotesOnly = true;
      } else if (val === 'tag' || val === 'tags') {
        out.hasTagsOnly = true;
      } else if (val === 'cover' || val === 'pin' || val === 'pinned') {
        out.hasCustomCoverOnly = true;
      } else {
        remaining.push(part);
      }
      continue;
    }
    if (lower.startsWith('slides:')) {
      const parsedSlides = Number.parseInt(lower.slice(7).replace(/^[>=]+/, ''), 10);
      if (Number.isFinite(parsedSlides) && parsedSlides >= 2) {
        out.minSlides = parsedSlides;
        continue;
      }
    }
    if (lower.startsWith('before:') && /^\d{4}-\d{2}-\d{2}$/.test(lower.slice(7))) {
      out.dateTo = lower.slice(7);
      continue;
    }
    if (lower.startsWith('after:') && /^\d{4}-\d{2}-\d{2}$/.test(lower.slice(6))) {
      out.dateFrom = lower.slice(6);
      continue;
    }
    if (lower.startsWith('@') && lower.length > 1) {
      out.author = lower.slice(1).replace(/[^a-z0-9._]/g, '');
      continue;
    }
    if (lower.startsWith('#') && lower.length > 1) {
      out.tag = lower.slice(1).replace(/[^a-z0-9_\u00c0-\u024f]/g, '');
      continue;
    }
    remaining.push(part);
  }

  out.freeText = remaining.join(' ').trim();
  return out;
}

function appendUniqueSorted(bucket: number[], idx: number): void {
  if (bucket.length === 0 || bucket[bucket.length - 1] !== idx) {
    bucket.push(idx);
  }
}

function addSortedToBucket(map: Map<string, number[]>, key: string, idx: number): void {
  let bucket = map.get(key);
  if (!bucket) {
    bucket = [idx];
    map.set(key, bucket);
    return;
  }
  if (bucket[bucket.length - 1] !== idx) {
    bucket.push(idx);
  }
}

function removeFromSortedArray(arr: number[], idx: number): void {
  // Binary search for idx inside ascending array
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = arr[mid];
    if (v === idx) {
      arr.splice(mid, 1);
      return;
    }
    if (v < idx) lo = mid + 1;
    else hi = mid - 1;
  }
}

function insertIntoSortedArray(arr: number[], idx: number): void {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < idx) lo = mid + 1;
    else hi = mid;
  }
  if (arr[lo] !== idx) {
    arr.splice(lo, 0, idx);
  }
}

/**
 * Intersects two sorted ascending number arrays in O(A + B) with zero Set allocations.
 */
function intersectSorted(a: number[], b: number[]): number[] {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  const al = a.length;
  const bl = b.length;
  while (i < al && j < bl) {
    const va = a[i];
    const vb = b[j];
    if (va === vb) {
      out.push(va);
      i += 1;
      j += 1;
    } else if (va < vb) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return out;
}

/**
 * Binary-search lower bound for prefix matching over sorted token keys.
 */
function lowerBoundString(sorted: string[], prefix: string): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < prefix) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function isPostOfflineReady(p: Post): boolean {
  return p.mediaStatus === 'cached' || Boolean(p.thumbnailUrl?.startsWith('/thumbnails/'));
}

function isPostUnsorted(p: Post): boolean {
  return (p.collectionIds?.length || 0) === 0 && !p.isArchived && p.actionStatus !== 'archived';
}

function getPostSortTimestamp(p: Post): number {
  return p.originalTimestamp || p.createdAt || 0;
}

function makeQueryCacheKey(filters: SearchFilters): string {
  return [
    filters.query || '',
    filters.mediaType || 'all',
    filters.collectionId || 'all',
    filters.author || 'all',
    filters.tag || 'all',
    filters.favoritesOnly ? '1' : '0',
    filters.reelsOnly ? '1' : '0',
    filters.offlineOnly ? '1' : '0',
    filters.uncollectedOnly ? '1' : '0',
    filters.hasNotesOnly ? '1' : '0',
    filters.hasTagsOnly ? '1' : '0',
    filters.untaggedOnly ? '1' : '0',
    filters.hasCustomCoverOnly ? '1' : '0',
    filters.actionStatus || 'all',
    filters.minSlides || 0,
    filters.mediaStatus || 'all',
    filters.dateFrom || '',
    filters.dateTo || '',
    filters.sortBy || 'recently_added',
  ].join('\x00');
}

/**
 * Memory-compact inverted-index & secondary-facet search engine optimized for 25,000+ bookmarks.
 * Uses flat sorted number[] posting lists (instead of tens of thousands of Set objects),
 * binary-search prefix matching, O(1) incremental facet updates, and bounded query caching.
 */
export class BookmarkSearchIndex {
  private posts: Post[] = [];
  private invertedIndex = new Map<string, number[]>();
  private sortedTokenKeys: string[] | null = null;

  // Secondary facet posting lists (all strictly ascending post indices)
  private authorBuckets = new Map<string, number[]>();
  private authorDisplayNames = new Map<string, string>();
  private tagBuckets = new Map<string, number[]>();
  private collectionBuckets = new Map<string, number[]>();
  private actionStatusBuckets = new Map<string, number[]>();
  private mediaStatusBuckets = new Map<string, number[]>();
  private favoriteIndices: number[] = [];
  private offlineIndices: number[] = [];
  private imageIndices: number[] = [];
  private carouselIndices: number[] = [];
  private videoIndices: number[] = [];
  private uncollectedIndices: number[] = [];
  private hasNotesIndices: number[] = [];
  private pinnedIndices: number[] = [];

  private collectionMap = new Map<string, string>();
  private queryCache = new Map<string, Post[]>();
  private version = 0;

  private stats: IndexedFacetStats = {
    total: 0,
    offlineReady: 0,
    favorites: 0,
    unsorted: 0,
    singlePic: 0,
    carousel: 0,
    video: 0,
    authors: [],
    tags: [],
  };
  private lastPostCount = -1;
  private lastCollectionCount = -1;

  public getVersion(): number {
    return this.version;
  }

  private invalidateQueryCache(): void {
    if (this.queryCache.size > 0) this.queryCache.clear();
    this.version += 1;
  }

  /**
   * Fast-path incremental update when post count & collection list are unchanged.
   * Handles background media-fetch completions, favorite toggles, pins, archive flags,
   * action status changes, and collection reassignments WITHOUT re-tokenizing 20k captions.
   */
  public syncPostsLight(posts: Post[]): boolean {
    if (posts.length !== this.lastPostCount || this.lastCollectionCount < 0) return false;

    const changedIndices: number[] = [];
    for (let i = 0; i < posts.length; i++) {
      const prev = this.posts[i];
      const next = posts[i];
      if (!prev || prev.id !== next.id) return false;
      if (prev === next) continue;
      // Full rebuild only when full-text or media-type/tag/author identity fields change
      if (
        prev.caption !== next.caption ||
        prev.creatorUsername !== next.creatorUsername ||
        prev.creatorFullName !== next.creatorFullName ||
        prev.notes !== next.notes ||
        prev.ocrText !== next.ocrText ||
        prev.mediaType !== next.mediaType ||
        prev.isReel !== next.isReel ||
        prev.tags !== next.tags
      ) {
        return false;
      }
      changedIndices.push(i);
    }

    if (changedIndices.length === 0) {
      this.posts = posts;
      return true;
    }

    let offlineReady = this.stats.offlineReady;
    let favorites = this.stats.favorites;
    let unsorted = this.stats.unsorted;
    let facetChanged = false;

    for (let k = 0; k < changedIndices.length; k++) {
      const idx = changedIndices[k];
      const prev = this.posts[idx];
      const next = posts[idx];

      // Favorite toggle
      if (Boolean(prev.isFavorite) !== Boolean(next.isFavorite)) {
        facetChanged = true;
        if (next.isFavorite) {
          insertIntoSortedArray(this.favoriteIndices, idx);
          favorites += 1;
        } else {
          removeFromSortedArray(this.favoriteIndices, idx);
          favorites -= 1;
        }
      }

      // Offline availability
      const prevOffline = isPostOfflineReady(prev);
      const nextOffline = isPostOfflineReady(next);
      if (prevOffline !== nextOffline) {
        facetChanged = true;
        if (nextOffline) {
          insertIntoSortedArray(this.offlineIndices, idx);
          offlineReady += 1;
        } else {
          removeFromSortedArray(this.offlineIndices, idx);
          offlineReady -= 1;
        }
      }

      // Media status bucket
      if (prev.mediaStatus !== next.mediaStatus) {
        facetChanged = true;
        const oldB = this.mediaStatusBuckets.get(prev.mediaStatus);
        if (oldB) removeFromSortedArray(oldB, idx);
        let newB = this.mediaStatusBuckets.get(next.mediaStatus);
        if (!newB) {
          newB = [idx];
          this.mediaStatusBuckets.set(next.mediaStatus, newB);
        } else {
          insertIntoSortedArray(newB, idx);
        }
      }

      // Pinned / custom cover
      if (Boolean(prev.pinnedMedia) !== Boolean(next.pinnedMedia)) {
        facetChanged = true;
        if (next.pinnedMedia) insertIntoSortedArray(this.pinnedIndices, idx);
        else removeFromSortedArray(this.pinnedIndices, idx);
      }

      // Action status
      const prevAct = prev.actionStatus || 'none';
      const nextAct = next.actionStatus || 'none';
      if (prevAct !== nextAct) {
        facetChanged = true;
        const oldA = this.actionStatusBuckets.get(prevAct);
        if (oldA) removeFromSortedArray(oldA, idx);
        let newA = this.actionStatusBuckets.get(nextAct);
        if (!newA) {
          newA = [idx];
          this.actionStatusBuckets.set(nextAct, newA);
        } else {
          insertIntoSortedArray(newA, idx);
        }
      }

      // Collection membership
      if (prev.collectionIds !== next.collectionIds) {
        facetChanged = true;
        const prevCols = prev.collectionIds || [];
        const nextCols = next.collectionIds || [];
        for (const cid of prevCols) {
          const b = this.collectionBuckets.get(cid);
          if (b) removeFromSortedArray(b, idx);
        }
        for (const cid of nextCols) {
          let b = this.collectionBuckets.get(cid);
          if (!b) {
            b = [idx];
            this.collectionBuckets.set(cid, b);
          } else {
            insertIntoSortedArray(b, idx);
          }
        }
        const prevUnc = prevCols.length === 0;
        const nextUnc = nextCols.length === 0;
        if (prevUnc !== nextUnc) {
          if (nextUnc) insertIntoSortedArray(this.uncollectedIndices, idx);
          else removeFromSortedArray(this.uncollectedIndices, idx);
        }
      }

      // Unsorted count (uncollected + not archived)
      const prevUnsorted = isPostUnsorted(prev);
      const nextUnsorted = isPostUnsorted(next);
      if (prevUnsorted !== nextUnsorted) {
        unsorted += nextUnsorted ? 1 : -1;
      }

      if (prev.lastAccessedAt !== next.lastAccessedAt || prev.originalTimestamp !== next.originalTimestamp) {
        facetChanged = true;
      }
    }

    this.posts = posts;
    this.stats = { ...this.stats, offlineReady, favorites, unsorted };
    if (facetChanged || changedIndices.length > 0) {
      this.invalidateQueryCache();
    }
    return true;
  }

  public rebuild(posts: Post[], collections: Collection[] = []): void {
    this.posts = posts;
    this.lastPostCount = posts.length;
    this.lastCollectionCount = collections.length;
    this.invertedIndex.clear();
    this.sortedTokenKeys = null;
    this.authorBuckets.clear();
    this.authorDisplayNames.clear();
    this.tagBuckets.clear();
    this.collectionBuckets.clear();
    this.actionStatusBuckets.clear();
    this.mediaStatusBuckets.clear();
    this.collectionMap.clear();
    this.favoriteIndices = [];
    this.offlineIndices = [];
    this.imageIndices = [];
    this.carouselIndices = [];
    this.videoIndices = [];
    this.uncollectedIndices = [];
    this.hasNotesIndices = [];
    this.pinnedIndices = [];

    for (let i = 0; i < collections.length; i++) {
      const c = collections[i];
      this.collectionMap.set(c.id, c.name);
    }

    let offlineReady = 0;
    let favorites = 0;
    let unsorted = 0;
    let singlePic = 0;
    let carousel = 0;
    let video = 0;

    for (let idx = 0; idx < posts.length; idx++) {
      const p = posts[idx];

      if (isPostOfflineReady(p)) {
        offlineReady += 1;
        this.offlineIndices.push(idx);
      }
      if (p.isFavorite) {
        favorites += 1;
        this.favoriteIndices.push(idx);
      }
      if (isPostUnsorted(p)) {
        unsorted += 1;
      }
      if (isPostVideo(p)) {
        video += 1;
        this.videoIndices.push(idx);
      } else if (isPostCarousel(p)) {
        carousel += 1;
        this.carouselIndices.push(idx);
      } else {
        singlePic += 1;
        this.imageIndices.push(idx);
      }

      if (p.pinnedMedia) this.pinnedIndices.push(idx);
      if (p.notes && p.notes.trim().length > 0) this.hasNotesIndices.push(idx);

      addSortedToBucket(this.actionStatusBuckets, p.actionStatus || 'none', idx);
      addSortedToBucket(this.mediaStatusBuckets, p.mediaStatus, idx);

      const author = p.creatorUsername || 'instagram_user';
      const authorKey = author.toLowerCase();
      if (!this.authorDisplayNames.has(authorKey)) {
        this.authorDisplayNames.set(authorKey, author);
      }
      addSortedToBucket(this.authorBuckets, authorKey, idx);

      const tags = p.tags;
      if (tags && tags.length > 0) {
        for (let t = 0; t < tags.length; t++) {
          const cleanTag = tags[t].toLowerCase();
          addSortedToBucket(this.tagBuckets, cleanTag, idx);
        }
      }

      const colIds = p.collectionIds;
      let colNames = '';
      if (colIds && colIds.length > 0) {
        for (let c = 0; c < colIds.length; c++) {
          const cid = colIds[c];
          addSortedToBucket(this.collectionBuckets, cid, idx);
          const cname = this.collectionMap.get(cid);
          if (cname) colNames += cname + ' ';
        }
      } else {
        this.uncollectedIndices.push(idx);
      }

      // Build text tokens without allocating intermediate arrays for tags/collections
      const textParts: string[] = [];
      if (p.caption) textParts.push(p.caption);
      textParts.push(author);
      if (p.creatorFullName) textParts.push(p.creatorFullName);
      if (tags && tags.length > 0) textParts.push(tags.join(' '));
      if (p.notes) textParts.push(p.notes);
      if (p.ocrText) textParts.push(p.ocrText);
      if (p.shortcode) textParts.push(p.shortcode);
      if (colNames) textParts.push(colNames);

      const tokens = tokenize(textParts.join(' '));
      for (let k = 0; k < tokens.length; k++) {
        const token = tokens[k];
        let bucket = this.invertedIndex.get(token);
        if (!bucket) {
          this.invertedIndex.set(token, [idx]);
        } else {
          appendUniqueSorted(bucket, idx);
        }
      }
    }

    const authors = Array.from(this.authorBuckets.entries())
      .map(([key, bucket]) => ({
        name: this.authorDisplayNames.get(key) || key,
        count: bucket.length,
      }))
      .sort((a, b) => b.count - a.count);

    const tags = Array.from(this.tagBuckets.entries())
      .map(([name, bucket]) => ({ name, count: bucket.length }))
      .sort((a, b) => b.count - a.count);

    this.stats = {
      total: posts.length,
      offlineReady,
      favorites,
      unsorted,
      singlePic,
      carousel,
      video,
      authors,
      tags,
    };

    this.invalidateQueryCache();
  }

  public getStats(): IndexedFacetStats {
    return this.stats;
  }

  /**
   * Instant O(matches) related-post lookup using creator & tag secondary buckets.
   */
  public getRelatedPosts(target: Post, limit = 6): Post[] {
    const scores = new Map<number, number>();
    const authorKey = (target.creatorUsername || '').toLowerCase();
    if (authorKey) {
      const bucket = this.authorBuckets.get(authorKey);
      if (bucket) {
        const cap = Math.min(bucket.length, limit * 4 + 2);
        for (let i = 0; i < cap; i++) {
          const idx = bucket[i];
          const p = this.posts[idx];
          if (p && p.id !== target.id) {
            scores.set(idx, (scores.get(idx) || 0) + 3);
          }
        }
      }
    }

    const tags = target.tags || [];
    for (let t = 0; t < tags.length; t++) {
      const bucket = this.tagBuckets.get(tags[t].toLowerCase());
      if (!bucket) continue;
      const cap = Math.min(bucket.length, 40);
      for (let i = 0; i < cap; i++) {
        const idx = bucket[i];
        const p = this.posts[idx];
        if (p && p.id !== target.id) {
          scores.set(idx, (scores.get(idx) || 0) + 1);
        }
      }
    }

    if (scores.size === 0) return [];
    const ranked = Array.from(scores.entries()).sort((a, b) => b[1] - a[1]);
    const out: Post[] = [];
    for (let i = 0; i < ranked.length && out.length < limit; i++) {
      const p = this.posts[ranked[i][0]];
      if (p) out.push(p);
    }
    return out;
  }

  private ensureSortedTokenKeys(): string[] {
    if (!this.sortedTokenKeys) {
      this.sortedTokenKeys = Array.from(this.invertedIndex.keys()).sort();
    }
    return this.sortedTokenKeys;
  }

  private getTokenMatches(qt: string): number[] {
    const exact = this.invertedIndex.get(qt);
    if (qt.length < 3) {
      return exact ? exact : [];
    }

    // Binary-search prefix scan over sorted keys: O(log V + prefixMatches)
    const keys = this.ensureSortedTokenKeys();
    const start = lowerBoundString(keys, qt);
    const matchedSets: number[][] = [];
    if (exact) matchedSets.push(exact);

    const maxPrefixKeys = 240;
    let prefixKeys = 0;
    for (let i = start; i < keys.length && prefixKeys < maxPrefixKeys; i++) {
      const key = keys[i];
      if (!key.startsWith(qt)) break;
      if (key === qt) continue;
      const list = this.invertedIndex.get(key);
      if (list && list.length > 0) {
        matchedSets.push(list);
        prefixKeys += 1;
      }
    }

    if (matchedSets.length === 0) return [];
    if (matchedSets.length === 1) return matchedSets[0];

    // Deduplicate & sort union of prefix posting lists
    const union = new Set<number>();
    for (let s = 0; s < matchedSets.length; s++) {
      const list = matchedSets[s];
      for (let j = 0; j < list.length; j++) {
        union.add(list[j]);
      }
    }
    return Array.from(union).sort((a, b) => a - b);
  }

  public query(filters: SearchFilters): Post[] {
    const cacheKey = makeQueryCacheKey(filters);
    const cached = this.queryCache.get(cacheKey);
    if (cached) {
      // Refresh LRU entry order
      this.queryCache.delete(cacheKey);
      this.queryCache.set(cacheKey, cached);
      return cached;
    }

    const candidateBuckets: number[][] = [];
    const parsedOps = parseSearchQueryOperators(filters.query || '');
    const effectiveFilters: SearchFilters = {
      ...filters,
      mediaType:
        filters.mediaType && filters.mediaType !== 'all'
          ? filters.mediaType
          : parsedOps.mediaType || filters.mediaType,
      author:
        filters.author && filters.author !== 'all'
          ? filters.author
          : parsedOps.author || filters.author,
      tag:
        filters.tag && filters.tag !== 'all'
          ? filters.tag
          : parsedOps.tag || filters.tag,
      favoritesOnly: Boolean(filters.favoritesOnly || parsedOps.favoritesOnly),
      offlineOnly: Boolean(filters.offlineOnly || parsedOps.offlineOnly),
      uncollectedOnly: Boolean(filters.uncollectedOnly || parsedOps.uncollectedOnly),
      hasNotesOnly: Boolean(filters.hasNotesOnly || parsedOps.hasNotesOnly),
      hasTagsOnly: Boolean(filters.hasTagsOnly || parsedOps.hasTagsOnly),
      untaggedOnly: Boolean(filters.untaggedOnly || parsedOps.untaggedOnly),
      hasCustomCoverOnly: Boolean(filters.hasCustomCoverOnly || parsedOps.hasCustomCoverOnly),
      minSlides: Math.max(filters.minSlides || 0, parsedOps.minSlides || 0) || undefined,
      dateFrom: filters.dateFrom || parsedOps.dateFrom,
      dateTo: filters.dateTo || parsedOps.dateTo,
    };
    const rawQuery = parsedOps.freeText.toLowerCase();
    let needsFallbackSubstringScan = false;

    if (rawQuery) {
      const queryTokens = tokenize(rawQuery);
      if (queryTokens.length > 0) {
        // Intersect shortest-first
        const tokenLists = queryTokens.map(qt => this.getTokenMatches(qt));
        tokenLists.sort((a, b) => a.length - b.length);
        if (tokenLists[0].length === 0) {
          // If query had only normal alphanumeric tokens and zero matched, return [] immediately
          if (/^[a-z0-9_\s\u00c0-\u024f]+$/i.test(rawQuery)) {
            this.storeQueryCache(cacheKey, []);
            return [];
          }
          needsFallbackSubstringScan = true;
        } else {
          let acc = tokenLists[0];
          for (let k = 1; k < tokenLists.length; k++) {
            acc = intersectSorted(acc, tokenLists[k]);
            if (acc.length === 0) {
              if (/^[a-z0-9_\s\u00c0-\u024f]+$/i.test(rawQuery)) {
                this.storeQueryCache(cacheKey, []);
                return [];
              }
              needsFallbackSubstringScan = true;
              break;
            }
          }
          if (!needsFallbackSubstringScan) {
            candidateBuckets.push(acc);
          }
        }
      } else {
        needsFallbackSubstringScan = true;
      }
    }

    // Add secondary facet buckets (all sorted ascending) so we intersect smallest-first
    if (effectiveFilters.author && effectiveFilters.author !== 'all') {
      const b = this.authorBuckets.get(effectiveFilters.author.toLowerCase());
      if (!b || b.length === 0) {
        this.storeQueryCache(cacheKey, []);
        return [];
      }
      candidateBuckets.push(b);
    }

    if (effectiveFilters.tag && effectiveFilters.tag !== 'all') {
      const b = this.tagBuckets.get(effectiveFilters.tag.toLowerCase());
      if (!b || b.length === 0) {
        this.storeQueryCache(cacheKey, []);
        return [];
      }
      candidateBuckets.push(b);
    }

    if (effectiveFilters.collectionId && effectiveFilters.collectionId !== 'all') {
      const b = this.collectionBuckets.get(effectiveFilters.collectionId);
      if (!b || b.length === 0) {
        this.storeQueryCache(cacheKey, []);
        return [];
      }
      candidateBuckets.push(b);
    }

    if (effectiveFilters.favoritesOnly) {
      if (this.favoriteIndices.length === 0) {
        this.storeQueryCache(cacheKey, []);
        return [];
      }
      candidateBuckets.push(this.favoriteIndices);
    }

    if (effectiveFilters.offlineOnly) {
      if (this.offlineIndices.length === 0) {
        this.storeQueryCache(cacheKey, []);
        return [];
      }
      candidateBuckets.push(this.offlineIndices);
    }

    if (effectiveFilters.mediaType === 'image') {
      candidateBuckets.push(this.imageIndices);
    } else if (effectiveFilters.mediaType === 'carousel') {
      candidateBuckets.push(this.carouselIndices);
    } else if (effectiveFilters.mediaType === 'video' || effectiveFilters.reelsOnly) {
      candidateBuckets.push(this.videoIndices);
    }

    if (effectiveFilters.uncollectedOnly) {
      candidateBuckets.push(this.uncollectedIndices);
    }

    if (effectiveFilters.hasNotesOnly) {
      candidateBuckets.push(this.hasNotesIndices);
    }

    if (effectiveFilters.hasCustomCoverOnly) {
      candidateBuckets.push(this.pinnedIndices);
    }

    if (effectiveFilters.mediaStatus && effectiveFilters.mediaStatus !== 'all') {
      const b = this.mediaStatusBuckets.get(effectiveFilters.mediaStatus);
      if (!b || b.length === 0) {
        this.storeQueryCache(cacheKey, []);
        return [];
      }
      candidateBuckets.push(b);
    }

    if (effectiveFilters.actionStatus && effectiveFilters.actionStatus !== 'all') {
      const b = this.actionStatusBuckets.get(effectiveFilters.actionStatus);
      if (!b || b.length === 0) {
        this.storeQueryCache(cacheKey, []);
        return [];
      }
      candidateBuckets.push(b);
    }

    // Intersect all active facet buckets starting with the smallest
    let candidateIndices: number[] | null = null;
    if (candidateBuckets.length > 0) {
      candidateBuckets.sort((a, b) => a.length - b.length);
      let acc = candidateBuckets[0];
      if (acc.length === 0) {
        this.storeQueryCache(cacheKey, []);
        return [];
      }
      for (let i = 1; i < candidateBuckets.length; i++) {
        acc = intersectSorted(acc, candidateBuckets[i]);
        if (acc.length === 0) {
          this.storeQueryCache(cacheKey, []);
          return [];
        }
      }
      candidateIndices = acc;
    }

    const dateFromMs = effectiveFilters.dateFrom ? Date.parse(effectiveFilters.dateFrom) : NaN;
    const dateToMs = effectiveFilters.dateTo ? Date.parse(effectiveFilters.dateTo) + 86399999 : NaN;
    const hasDateFrom = !Number.isNaN(dateFromMs);
    const hasDateTo = !Number.isNaN(dateToMs);
    const minSlides = effectiveFilters.minSlides && effectiveFilters.minSlides > 1 ? effectiveFilters.minSlides : 0;

    const results: Post[] = [];
    const iterableCount = candidateIndices ? candidateIndices.length : this.posts.length;

    for (let n = 0; n < iterableCount; n++) {
      const post = this.posts[candidateIndices ? candidateIndices[n] : n];
      if (!post) continue;

      if (needsFallbackSubstringScan) {
        const hay = `${post.caption || ''} ${post.creatorUsername || ''} ${post.notes || ''} ${post.ocrText || ''} ${(post.tags || []).join(' ')} ${post.shortcode || ''}`.toLowerCase();
        if (!hay.includes(rawQuery)) continue;
      }

      if (minSlides > 0 && (post.additionalSlides?.length || 0) < minSlides) continue;

      if (effectiveFilters.hasTagsOnly && (post.tags?.length || 0) === 0) continue;
      if (effectiveFilters.untaggedOnly && (post.tags?.length || 0) > 0) continue;

      if (hasDateFrom || hasDateTo) {
        const ts = getPostSortTimestamp(post);
        if (hasDateFrom && ts < dateFromMs) continue;
        if (hasDateTo && ts > dateToMs) continue;
      }

      results.push(post);
    }

    // Sort results efficiently
    if (results.length > 1) {
      switch (filters.sortBy) {
        case 'recently_added':
          results.sort((a, b) => {
            const impDiff = (b.importedAt || b.createdAt || 0) - (a.importedAt || a.createdAt || 0);
            if (impDiff !== 0) return impDiff;
            return (b.createdAt || 0) - (a.createdAt || 0);
          });
          break;
        case 'oldest_added':
          results.sort((a, b) => {
            const impDiff = (a.importedAt || a.createdAt || 0) - (b.importedAt || b.createdAt || 0);
            if (impDiff !== 0) return impDiff;
            return (a.createdAt || 0) - (b.createdAt || 0);
          });
          break;
        case 'oldest':
          results.sort((a, b) => getPostSortTimestamp(a) - getPostSortTimestamp(b));
          break;
        case 'recent_access':
          results.sort((a, b) => (b.lastAccessedAt || 0) - (a.lastAccessedAt || 0));
          break;
        case 'author':
          results.sort((a, b) => {
            const aa = (a.creatorUsername || '').toLowerCase();
            const bb = (b.creatorUsername || '').toLowerCase();
            if (!aa && bb) return 1;
            if (aa && !bb) return -1;
            return aa < bb ? -1 : aa > bb ? 1 : getPostSortTimestamp(b) - getPostSortTimestamp(a);
          });
          break;
        case 'author_desc':
          results.sort((a, b) => {
            const aa = (a.creatorUsername || '').toLowerCase();
            const bb = (b.creatorUsername || '').toLowerCase();
            if (!aa && bb) return 1;
            if (aa && !bb) return -1;
            return aa > bb ? -1 : aa < bb ? 1 : getPostSortTimestamp(b) - getPostSortTimestamp(a);
          });
          break;
        case 'most_slides':
          results.sort((a, b) => {
            const diff = (b.additionalSlides?.length || 0) - (a.additionalSlides?.length || 0);
            return diff !== 0 ? diff : getPostSortTimestamp(b) - getPostSortTimestamp(a);
          });
          break;
        case 'longest_video':
          results.sort((a, b) => {
            const diff = (b.videoDurationSec || 0) - (a.videoDurationSec || 0);
            return diff !== 0 ? diff : getPostSortTimestamp(b) - getPostSortTimestamp(a);
          });
          break;
        case 'media_size':
          results.sort((a, b) => {
            const diff = (b.mediaSizeBytes || 0) - (a.mediaSizeBytes || 0);
            return diff !== 0 ? diff : getPostSortTimestamp(b) - getPostSortTimestamp(a);
          });
          break;
        case 'caption_length':
          results.sort((a, b) => {
            const diff = (b.caption?.length || 0) - (a.caption?.length || 0);
            return diff !== 0 ? diff : getPostSortTimestamp(b) - getPostSortTimestamp(a);
          });
          break;
        case 'newest':
        default:
          results.sort((a, b) => getPostSortTimestamp(b) - getPostSortTimestamp(a));
          break;
      }
    }

    this.storeQueryCache(cacheKey, results);
    return results;
  }

  private storeQueryCache(key: string, value: Post[]): void {
    if (this.queryCache.size >= MAX_QUERY_CACHE) {
      const oldestKey = this.queryCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.queryCache.delete(oldestKey);
      }
    }
    this.queryCache.set(key, value);
  }
}
