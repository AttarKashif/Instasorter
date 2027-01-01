import { openDB, DBSchema, IDBPDatabase } from 'idb';
import { gzip, gunzipSync, strToU8, strFromU8 } from 'fflate';
import {
  AutoTagRule,
  Collection,
  CreatorMeta,
  ImportHistoryEntry,
  ImportJob,
  MediaBackendKind,
  MediaJob,
  Post,
  SmartCollection,
  StorageSettings,
  StorageStats,
} from '../types';
import {
  CacheApiMediaAdapter,
  OpfsMediaAdapter,
  StoredMediaEntry,
} from './storageAdapter';
import { isPlaceholderInstagramMediaUrl } from '../utils/instagram';

export const DEFAULT_STORAGE_SETTINGS: StorageSettings = {
  maxCacheBytes: 250 * 1024 * 1024, // 250 MB configurable default
  concurrencyLimit: 3,
  batchDelayMs: 300,
  downloadThumbnails: true,
  downloadRecentImages: true,
  downloadVideos: false,
  downloadOlderMedia: false,
  lazyVideoCaching: true,
  generateGridThumbs: true,
  preferredMediaBackend: 'auto',
  density: 'comfortable',
  reducedMotion: false,
  backupReminderDays: 14,
  videoMutedDefault: true,
  videoPlaybackRate: 1,
  accentColor: 'blue',
  darkSurface: 'oled',
  gridColumnsDesktop: 4,
  gridColumnsMobile: 3,
  gridStyle: 'square',
  inspectorWidthPx: 360,
  videoVolume: 0.8,
  hoverVideoPreview: true,
  backgroundFetchEnabled: true,
  keepAwakeWhileFetching: false,
  autoOrganizeByTags: true,
};

interface StoredMediaRow {
  postId: string;
  blobBytes?: ArrayBuffer;
  blob?: Blob;
  mimeType: string;
  mediaKind: 'image' | 'video';
  byteSize: number;
  lastAccessedAt: number;
  createdAt: number;
  pinned: boolean;
  externalBackend?: MediaBackendKind;
}

interface InstaSorterDB extends DBSchema {
  bookmarks: {
    key: string;
    value: Post;
    indexes: {
      canonicalUrl: string;
      instagramPostId: string;
      creatorUsername: string;
      mediaType: string;
      createdAt: number;
      lastAccessedAt: number;
      mediaStatus: string;
      isFavorite: number;
    };
  };
  collections: {
    key: string;
    value: Collection;
  };
  media_blobs: {
    key: string;
    value: StoredMediaRow;
    indexes: {
      lastAccessedAt: number;
      mediaKind: string;
    };
  };
  media_jobs: {
    key: string;
    value: MediaJob;
    indexes: {
      status: string;
      priority: number;
      nextRetryAt: number;
    };
  };
  import_jobs: {
    key: string;
    value: ImportJob;
    indexes: {
      status: string;
      updatedAt: number;
    };
  };
  import_history: {
    key: string;
    value: ImportHistoryEntry;
    indexes: {
      startedAt: number;
    };
  };
  app_settings: {
    key: string;
    value: { key: string; value: unknown };
  };
}

const DB_NAME = 'instasorter-local-db';
const DB_VERSION = 1;

interface MediaMetaRecord {
  postId: string;
  byteSize: number;
  lastAccessedAt: number;
  mediaKind: 'image' | 'video';
  pinned: boolean;
}

const TOUCH_THROTTLE_MS = 5 * 60 * 1000;
const TOUCH_FLUSH_DELAY_MS = 2500;
const MAX_OBJECT_URL_CACHE = 180;

export interface IntegrityReport {
  checkedBookmarks: number;
  missingBlobPostIds: string[];
  orphanedBlobKeys: string[];
  orphanedBytes: number;
}

export class LocalDatabaseStore {
  private dbPromise: Promise<IDBPDatabase<InstaSorterDB>> | null = null;
  private opfsAdapter = new OpfsMediaAdapter();
  private cacheAdapter = new CacheApiMediaAdapter();
  private objectUrlCache = new Map<string, string>();
  private inFlightObjectUrls = new Map<string, Promise<string | null>>();
  private mediaMetaIndex: Map<string, MediaMetaRecord> | null = null;
  private mediaMetaLoading: Promise<Map<string, MediaMetaRecord>> | null = null;
  private lastTouchById = new Map<string, number>();
  private pendingTouchIds = new Set<string>();
  private touchFlushTimer: ReturnType<typeof setTimeout> | null = null;

  public async getDb(): Promise<IDBPDatabase<InstaSorterDB>> {
    if (!this.dbPromise) {
      this.dbPromise = openDB<InstaSorterDB>(DB_NAME, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('bookmarks')) {
            const store = db.createObjectStore('bookmarks', { keyPath: 'id' });
            store.createIndex('canonicalUrl', 'canonicalUrl', { unique: false });
            store.createIndex('instagramPostId', 'instagramPostId', { unique: false });
            store.createIndex('creatorUsername', 'creatorUsername', { unique: false });
            store.createIndex('mediaType', 'mediaType', { unique: false });
            store.createIndex('createdAt', 'createdAt', { unique: false });
            store.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
            store.createIndex('mediaStatus', 'mediaStatus', { unique: false });
            store.createIndex('isFavorite', 'isFavorite', { unique: false });
          }
          if (!db.objectStoreNames.contains('collections')) {
            db.createObjectStore('collections', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('media_blobs')) {
            const mStore = db.createObjectStore('media_blobs', { keyPath: 'postId' });
            mStore.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
            mStore.createIndex('mediaKind', 'mediaKind', { unique: false });
          }
          if (!db.objectStoreNames.contains('media_jobs')) {
            const jStore = db.createObjectStore('media_jobs', { keyPath: 'postId' });
            jStore.createIndex('status', 'status', { unique: false });
            jStore.createIndex('priority', 'priority', { unique: false });
            jStore.createIndex('nextRetryAt', 'nextRetryAt', { unique: false });
          }
          if (!db.objectStoreNames.contains('import_jobs')) {
            const iStore = db.createObjectStore('import_jobs', { keyPath: 'id' });
            iStore.createIndex('status', 'status', { unique: false });
            iStore.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
          if (!db.objectStoreNames.contains('import_history')) {
            const hStore = db.createObjectStore('import_history', { keyPath: 'id' });
            hStore.createIndex('startedAt', 'startedAt', { unique: false });
          }
          if (!db.objectStoreNames.contains('app_settings')) {
            db.createObjectStore('app_settings', { keyPath: 'key' });
          }
        },
      });
    }
    return this.dbPromise;
  }

  public async resetConnectionForTests(): Promise<void> {
    if (this.dbPromise) {
      const db = await this.dbPromise;
      db.close();
      this.dbPromise = null;
    }
    if (this.touchFlushTimer) {
      clearTimeout(this.touchFlushTimer);
      this.touchFlushTimer = null;
    }
    this.pendingTouchIds.clear();
    this.lastTouchById.clear();
    this.inFlightObjectUrls.clear();
    this.mediaMetaIndex = null;
    this.mediaMetaLoading = null;
    for (const url of this.objectUrlCache.values()) {
      URL.revokeObjectURL(url);
    }
    this.objectUrlCache.clear();
  }

  /**
   * Loads a lightweight metadata index of media_blobs once using a cursor, avoiding
   * repeated full binary ArrayBuffer deserialization via getAll() on every write.
   */
  private async ensureMediaMetaIndex(): Promise<Map<string, MediaMetaRecord>> {
    if (this.mediaMetaIndex) return this.mediaMetaIndex;
    if (this.mediaMetaLoading) return this.mediaMetaLoading;
    this.mediaMetaLoading = (async () => {
      const map = new Map<string, MediaMetaRecord>();
      try {
        const db = await this.getDb();
        let cursor = await db.transaction('media_blobs', 'readonly').store.openCursor();
        while (cursor) {
          const r = cursor.value;
          map.set(r.postId, {
            postId: r.postId,
            byteSize: r.byteSize || 0,
            lastAccessedAt: r.lastAccessedAt || 0,
            mediaKind: r.mediaKind,
            pinned: Boolean(r.pinned),
          });
          cursor = await cursor.continue();
        }
      } catch {
        // Leave partial/empty index; will be populated incrementally on writes
      }
      this.mediaMetaIndex = map;
      this.mediaMetaLoading = null;
      return map;
    })();
    return this.mediaMetaLoading;
  }

  // -------------------- Bookmarks --------------------

  public async getAllBookmarks(): Promise<Post[]> {
    const db = await this.getDb();
    const all = await db.getAll('bookmarks');
    all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return all;
  }

  /**
   * Cursor-loads only the most recent bookmarks for fast first paint on huge libraries.
   */
  public async getRecentBookmarks(limit = 150): Promise<Post[]> {
    const db = await this.getDb();
    const tx = db.transaction('bookmarks', 'readonly');
    const idx = tx.store.index('createdAt');
    const out: Post[] = [];
    let cursor = await idx.openCursor(null, 'prev');
    while (cursor && out.length < limit) {
      out.push(cursor.value);
      cursor = await cursor.continue();
    }
    return out;
  }

  public async getBookmarkCount(): Promise<number> {
    const db = await this.getDb();
    return db.count('bookmarks');
  }

  public async putBookmark(post: Post): Promise<void> {
    const db = await this.getDb();
    await db.put('bookmarks', post);
  }

  /**
   * Batched IndexedDB write with yielding between chunks so 25k+ records do not lock UI.
   */
  public async bulkPutBookmarks(posts: Post[], chunkSize = 500): Promise<void> {
    if (posts.length === 0) return;
    const db = await this.getDb();
    for (let i = 0; i < posts.length; i += chunkSize) {
      const slice = posts.slice(i, i + chunkSize);
      const tx = db.transaction('bookmarks', 'readwrite');
      for (const item of slice) {
        tx.store.put(item);
      }
      await tx.done;
    }
  }

  public async deleteBookmark(postId: string): Promise<void> {
    const db = await this.getDb();
    await db.delete('bookmarks', postId);
    await db.delete('media_jobs', postId);
    await this.deleteMediaBlob(postId);
    await this.deleteMediaBlob(`${postId}__poster`);
    await this.deleteMediaBlob(`${postId}__thumb`);
    // Clean up only this post's cached carousel slide blobs via key range (O(slides), not O(totalBlobs))
    const prefix = `${postId}__slide_`;
    let slideKeys: string[] = [];
    if (this.mediaMetaIndex) {
      for (const k of this.mediaMetaIndex.keys()) {
        if (k.startsWith(prefix)) slideKeys.push(k);
      }
    } else if (typeof IDBKeyRange !== 'undefined') {
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const matched = await db.getAllKeys('media_blobs', range);
      slideKeys = matched.filter((k): k is string => typeof k === 'string');
    } else {
      const allKeys = await db.getAllKeys('media_blobs');
      slideKeys = allKeys.filter((k): k is string => typeof k === 'string' && k.startsWith(prefix));
    }
    for (const k of slideKeys) {
      await this.deleteMediaBlob(k);
    }
  }

  /**
   * Batched delete for multiple bookmarks using chunked transactions and targeted key-range slide cleanup.
   */
  public async bulkDeleteBookmarks(postIds: string[], chunkSize = 250): Promise<void> {
    if (postIds.length === 0) return;
    const db = await this.getDb();

    // 1. Delete bookmark & media_job rows in chunked transactions
    for (let i = 0; i < postIds.length; i += chunkSize) {
      const slice = postIds.slice(i, i + chunkSize);
      const tx = db.transaction(['bookmarks', 'media_jobs'], 'readwrite');
      const bmStore = tx.objectStore('bookmarks');
      const jobStore = tx.objectStore('media_jobs');
      for (const id of slice) {
        bmStore.delete(id);
        jobStore.delete(id);
      }
      await tx.done;
    }

    // 2. Collect all associated media blob keys cleanly
    const keysToDelete: string[] = [];
    for (const id of postIds) {
      keysToDelete.push(id, `${id}__poster`, `${id}__thumb`);
      const prefix = `${id}__slide_`;
      if (this.mediaMetaIndex) {
        for (const k of this.mediaMetaIndex.keys()) {
          if (k.startsWith(prefix)) keysToDelete.push(k);
        }
      } else if (typeof IDBKeyRange !== 'undefined') {
        const matched = await db.getAllKeys('media_blobs', IDBKeyRange.bound(prefix, `${prefix}\uffff`));
        for (const k of matched) {
          if (typeof k === 'string') keysToDelete.push(k);
        }
      }
    }

    // 3. Delete external backend entries only for keys that actually exist, then clear IDB rows in chunks
    const existingKeys: { key: string; backend?: MediaBackendKind }[] = [];
    for (let i = 0; i < keysToDelete.length; i += chunkSize) {
      const slice = keysToDelete.slice(i, i + chunkSize);
      const tx = db.transaction('media_blobs', 'readwrite');
      const rows = await Promise.all(slice.map(k => tx.store.get(k)));
      for (let j = 0; j < slice.length; j++) {
        const k = slice[j];
        const row = rows[j];
        if (row) {
          existingKeys.push({ key: k, backend: row.externalBackend });
          tx.store.delete(k);
        }
        this.mediaMetaIndex?.delete(k);
        const oldUrl = this.objectUrlCache.get(k);
        if (oldUrl) {
          URL.revokeObjectURL(oldUrl);
          this.objectUrlCache.delete(k);
        }
      }
      await tx.done;
    }

    for (const entry of existingKeys) {
      if (entry.backend === 'opfs') {
        await this.opfsAdapter.delete(entry.key);
      } else if (entry.backend === 'cache-api') {
        await this.cacheAdapter.delete(entry.key);
      }
    }
  }

  public async getBookmarkIdentitySet(): Promise<{
    canonicalUrls: Set<string>;
    postIds: Set<string>;
  }> {
    const db = await this.getDb();
    const canonicalUrls = new Set<string>();
    const postIds = new Set<string>();
    let cursor = await db.transaction('bookmarks', 'readonly').store.openCursor();
    while (cursor) {
      const val = cursor.value;
      if (val.canonicalUrl) canonicalUrls.add(val.canonicalUrl);
      if (val.instagramPostId) postIds.add(val.instagramPostId);
      if (val.shortcode) postIds.add(val.shortcode);
      cursor = await cursor.continue();
    }
    return { canonicalUrls, postIds };
  }

  // -------------------- Collections --------------------

  public async getAllCollections(): Promise<Collection[]> {
    const db = await this.getDb();
    const list = await db.getAll('collections');
    return list.sort((a, b) => {
      const aHas = typeof a.order === 'number';
      const bHas = typeof b.order === 'number';
      if (aHas && bHas && a.order !== b.order) return a.order! - b.order!;
      if (aHas !== bHas) return aHas ? -1 : 1;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
  }

  public async putCollection(col: Collection): Promise<void> {
    const db = await this.getDb();
    await db.put('collections', col);
  }

  public async bulkPutCollections(cols: Collection[]): Promise<void> {
    if (cols.length === 0) return;
    const db = await this.getDb();
    const tx = db.transaction('collections', 'readwrite');
    for (const col of cols) {
      tx.store.put(col);
    }
    await tx.done;
  }

  public async deleteCollection(colId: string, options?: { skipBookmarkScan?: boolean }): Promise<void> {
    const db = await this.getDb();
    await db.delete('collections', colId);
    if (options?.skipBookmarkScan) return;
    const tx = db.transaction('bookmarks', 'readwrite');
    let cursor = await tx.store.openCursor();
    while (cursor) {
      const post = cursor.value;
      if (post.collectionIds?.includes(colId)) {
        await cursor.update({
          ...post,
          collectionIds: post.collectionIds.filter(id => id !== colId),
        });
      }
      cursor = await cursor.continue();
    }
    await tx.done;
  }

  // -------------------- Media Blobs & Cache Management --------------------

  public getActiveMediaBackend(preferred: StorageSettings['preferredMediaBackend'] = 'auto'): MediaBackendKind {
    if (preferred === 'opfs' && OpfsMediaAdapter.isSupported()) return 'opfs';
    if (preferred === 'cache-api' && CacheApiMediaAdapter.isSupported()) return 'cache-api';
    if (preferred === 'indexeddb') return 'indexeddb';
    if (OpfsMediaAdapter.isSupported()) return 'opfs';
    return 'indexeddb';
  }

  /**
   * Stores media blob separately from bookmark metadata, enforcing configured maxCacheBytes via LRU eviction.
   * Pinned media and bookmark metadata are NEVER deleted by cache eviction.
   */
  public async putMediaBlob(
    entry: StoredMediaEntry,
    maxCacheBytes?: number,
    preferredBackend: StorageSettings['preferredMediaBackend'] = 'auto'
  ): Promise<{ stored: boolean; evictedCount: number; evictedBytes: number }> {
    const settings = await this.getSettings();
    const limit = maxCacheBytes ?? settings.maxCacheBytes;
    const db = await this.getDb();

    // Enforce LRU budget before writing if a finite limit (> 0) is configured.
    // A limit of 0 or less means Unlimited browser storage.
    let evictedCount = 0;
    let evictedBytes = 0;
    if (Number.isFinite(limit) && limit > 0) {
      const targetBudget = Math.max(1, limit - entry.byteSize);
      const evictRes = await this.enforceCacheLimit(targetBudget, entry.postId);
      evictedCount = evictRes.evictedCount;
      evictedBytes = evictRes.evictedBytes;
    }

    const backend = this.getActiveMediaBackend(preferredBackend);
    let storedExternally = false;
    if (backend === 'opfs' && OpfsMediaAdapter.isSupported()) {
      try {
        await this.opfsAdapter.put(entry);
        storedExternally = true;
      } catch {
        storedExternally = false;
      }
    } else if (backend === 'cache-api' && CacheApiMediaAdapter.isSupported()) {
      try {
        await this.cacheAdapter.put(entry);
        storedExternally = true;
      } catch {
        storedExternally = false;
      }
    }

    // Store row in IndexedDB (index + fallback binary bytes for cross-browser / test reliability)
    const buffer = storedExternally ? undefined : await entry.blob.arrayBuffer();
    try {
      await db.put('media_blobs', {
        postId: entry.postId,
        blobBytes: buffer,
        mimeType: entry.mimeType,
        mediaKind: entry.mediaKind,
        byteSize: entry.byteSize,
        lastAccessedAt: entry.lastAccessedAt,
        createdAt: entry.createdAt,
        pinned: entry.pinned,
        externalBackend: storedExternally ? backend : 'indexeddb',
      });
    } catch (err) {
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'QuotaExceededError') {
        if (storedExternally) {
          try {
            if (backend === 'opfs') await this.opfsAdapter.delete(entry.postId);
            else if (backend === 'cache-api') await this.cacheAdapter.delete(entry.postId);
          } catch {
            // ignore rollback failure
          }
        }
        return { stored: false, evictedCount, evictedBytes };
      }
      throw err;
    }

    // Keep lightweight metadata index in sync without re-scanning all binary blobs
    if (this.mediaMetaIndex) {
      this.mediaMetaIndex.set(entry.postId, {
        postId: entry.postId,
        byteSize: entry.byteSize || 0,
        lastAccessedAt: entry.lastAccessedAt || 0,
        mediaKind: entry.mediaKind,
        pinned: Boolean(entry.pinned),
      });
    }

    // Clear stale object URL cache entry so next read reflects fresh blob
    const oldUrl = this.objectUrlCache.get(entry.postId);
    if (oldUrl) {
      URL.revokeObjectURL(oldUrl);
      this.objectUrlCache.delete(entry.postId);
    }

    return { stored: true, evictedCount, evictedBytes };
  }

  /**
   * Lightweight metadata lookup that avoids deserializing full binary media blobs.
   */
  public async getMediaMeta(postId: string): Promise<MediaMetaRecord | null> {
    const index = await this.ensureMediaMetaIndex();
    return index.get(postId) ?? null;
  }

  /**
   * Lists lightweight metadata for all cached media blobs (never deserializes binary bytes).
   * Optionally filters to a subset of postIds and/or excludes creator avatars.
   */
  public async listMediaBlobsMeta(options?: {
    postIds?: Set<string>;
    includeAvatars?: boolean;
  }): Promise<
    Array<{
      key: string;
      mimeType: string;
      mediaKind: 'image' | 'video';
      byteSize: number;
      lastAccessedAt: number;
      createdAt: number;
      pinned: boolean;
    }>
  > {
    const db = await this.getDb();
    const out: Array<{
      key: string;
      mimeType: string;
      mediaKind: 'image' | 'video';
      byteSize: number;
      lastAccessedAt: number;
      createdAt: number;
      pinned: boolean;
    }> = [];
    let cursor = await db.transaction('media_blobs', 'readonly').store.openCursor();
    while (cursor) {
      const r = cursor.value;
      const isAvatar = r.postId.startsWith('avatar__');
      const include = isAvatar
        ? options?.includeAvatars !== false
        : !options?.postIds || options.postIds.has(r.postId.split('__')[0]);
      if (include && r.byteSize > 0) {
        out.push({
          key: r.postId,
          mimeType: r.mimeType || (r.mediaKind === 'video' ? 'video/mp4' : 'image/jpeg'),
          mediaKind: r.mediaKind,
          byteSize: r.byteSize,
          lastAccessedAt: r.lastAccessedAt || r.createdAt || Date.now(),
          createdAt: r.createdAt || r.lastAccessedAt || Date.now(),
          pinned: Boolean(r.pinned),
        });
      }
      cursor = await cursor.continue();
    }
    return out;
  }

  public async getMediaBlobKeySet(): Promise<Set<string>> {
    const index = await this.ensureMediaMetaIndex();
    return new Set(index.keys());
  }

  public async getMediaBlob(postId: string): Promise<StoredMediaEntry | null> {
    const db = await this.getDb();
    const row = await db.get('media_blobs', postId);
    if (!row) return null;

    if (row.externalBackend === 'opfs' && OpfsMediaAdapter.isSupported()) {
      const fromOpfs = await this.opfsAdapter.get(postId);
      if (fromOpfs) return fromOpfs;
    } else if (row.externalBackend === 'cache-api' && CacheApiMediaAdapter.isSupported()) {
      const fromCache = await this.cacheAdapter.get(postId);
      if (fromCache) return fromCache;
    }

    if (row.blob) {
      return {
        postId: row.postId,
        blob: row.blob,
        mimeType: row.mimeType,
        mediaKind: row.mediaKind,
        byteSize: row.byteSize,
        lastAccessedAt: row.lastAccessedAt,
        createdAt: row.createdAt,
        pinned: row.pinned,
      };
    }

    if (row.blobBytes) {
      const blob = new Blob([row.blobBytes], { type: row.mimeType });
      return {
        postId: row.postId,
        blob,
        mimeType: row.mimeType,
        mediaKind: row.mediaKind,
        byteSize: row.byteSize,
        lastAccessedAt: row.lastAccessedAt,
        createdAt: row.createdAt,
        pinned: row.pinned,
      };
    }

    return null;
  }

  public async getMediaObjectUrl(postId: string, options?: { preferThumb?: boolean }): Promise<string | null> {
    if (options?.preferThumb) {
      const thumbKey = `${postId}__thumb`;
      const cachedThumb = this.objectUrlCache.get(thumbKey);
      if (cachedThumb) return cachedThumb;
      const thumbEntry = await this.loadObjectUrlDeduped(thumbKey);
      if (thumbEntry) return thumbEntry;

      const posterKey = `${postId}__poster`;
      const cachedPoster = this.objectUrlCache.get(posterKey);
      if (cachedPoster) return cachedPoster;
      const posterEntry = await this.loadObjectUrlDeduped(posterKey);
      if (posterEntry) return posterEntry;
    }
    const cached = this.objectUrlCache.get(postId);
    if (cached) {
      this.scheduleTouchMediaAccess(postId);
      return cached;
    }
    const url = await this.loadObjectUrlDeduped(postId);
    if (url) {
      this.scheduleTouchMediaAccess(postId);
    }
    return url;
  }

  private touchObjectUrlCache(key: string, url: string): void {
    // Re-insert so Map iteration order tracks LRU recency
    if (this.objectUrlCache.has(key)) {
      this.objectUrlCache.delete(key);
    }
    this.objectUrlCache.set(key, url);
    while (this.objectUrlCache.size > MAX_OBJECT_URL_CACHE) {
      const oldestKey = this.objectUrlCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestUrl = this.objectUrlCache.get(oldestKey);
      this.objectUrlCache.delete(oldestKey);
      if (oldestUrl) {
        try {
          URL.revokeObjectURL(oldestUrl);
        } catch {
          // ignore
        }
      }
    }
  }

  private async loadObjectUrlDeduped(key: string): Promise<string | null> {
    const existing = this.objectUrlCache.get(key);
    if (existing) {
      this.touchObjectUrlCache(key, existing);
      return existing;
    }
    const inflight = this.inFlightObjectUrls.get(key);
    if (inflight) return inflight;

    const promise = this.getMediaBlob(key)
      .then(entry => {
        if (!entry) return null;
        const alreadyCached = this.objectUrlCache.get(key);
        if (alreadyCached) {
          this.touchObjectUrlCache(key, alreadyCached);
          return alreadyCached;
        }
        const url = URL.createObjectURL(entry.blob);
        this.touchObjectUrlCache(key, url);
        return url;
      })
      .finally(() => {
        this.inFlightObjectUrls.delete(key);
      });

    this.inFlightObjectUrls.set(key, promise);
    return promise;
  }

  /**
   * Scans bookmark statuses against the lightweight media metadata index to find
   * posts missing cached blobs and orphaned blobs with no matching bookmark.
   */
  public async runIntegrityCheck(posts: Post[]): Promise<IntegrityReport> {
    const index = await this.ensureMediaMetaIndex();
    const postIds = new Set(posts.map(p => p.id));
    const missingBlobPostIds: string[] = [];

    for (const p of posts) {
      if (p.mediaStatus === 'cached') {
        const hasMain =
          index.has(p.id) || index.has(`${p.id}__thumb`) || index.has(`${p.id}__poster`);
        if (!hasMain) {
          missingBlobPostIds.push(p.id);
        }
      }
    }

    const orphanedBlobKeys: string[] = [];
    let orphanedBytes = 0;
    for (const [key, meta] of index.entries()) {
      if (key.startsWith('avatar__')) continue;
      const baseId = key.split('__')[0];
      if (!postIds.has(baseId)) {
        orphanedBlobKeys.push(key);
        orphanedBytes += meta.byteSize || 0;
      }
    }

    return {
      checkedBookmarks: posts.length,
      missingBlobPostIds,
      orphanedBlobKeys,
      orphanedBytes,
    };
  }

  public async cleanupOrphanedBlobs(keys: string[]): Promise<number> {
    let freed = 0;
    const index = await this.ensureMediaMetaIndex();
    for (const key of keys) {
      freed += index.get(key)?.byteSize || 0;
      await this.deleteMediaBlob(key);
    }
    return freed;
  }

  private scheduleTouchMediaAccess(postId: string): void {
    const now = Date.now();
    const last = this.lastTouchById.get(postId) || 0;
    if (now - last < TOUCH_THROTTLE_MS) return;
    this.lastTouchById.set(postId, now);
    this.pendingTouchIds.add(postId);
    if (this.touchFlushTimer) return;
    this.touchFlushTimer = setTimeout(() => {
      this.touchFlushTimer = null;
      const ids = Array.from(this.pendingTouchIds);
      this.pendingTouchIds.clear();
      if (ids.length === 0) return;
      void this.flushMediaAccessTouches(ids);
    }, TOUCH_FLUSH_DELAY_MS);
  }

  private async flushMediaAccessTouches(postIds: string[]): Promise<void> {
    try {
      const now = Date.now();
      const db = await this.getDb();
      const tx = db.transaction('media_blobs', 'readwrite');
      for (const id of postIds) {
        const mediaRow = await tx.store.get(id);
        if (mediaRow) {
          mediaRow.lastAccessedAt = now;
          await tx.store.put(mediaRow);
          const meta = this.mediaMetaIndex?.get(id);
          if (meta) meta.lastAccessedAt = now;
        }
      }
      await tx.done;
    } catch {
      // Non-critical LRU timestamp update
    }
  }

  /**
   * Saves a user-supplied image file as the local cover preview for a private or deleted post.
   */
  public async setCustomCoverBlob(
    postId: string,
    file: Blob,
    dimensions?: { width: number; height: number }
  ): Promise<void> {
    const now = Date.now();
    const mimeType = file.type || 'image/jpeg';
    await this.putMediaBlob({
      postId,
      blob: file,
      mimeType,
      mediaKind: 'image',
      byteSize: file.size,
      lastAccessedAt: now,
      createdAt: now,
      pinned: true,
    });
    const db = await this.getDb();
    const post = await db.get('bookmarks', postId);
    if (post) {
      post.mediaStatus = 'cached';
      post.thumbnailStatus = 'loaded';
      post.mediaSizeBytes = file.size;
      post.cachedMimeType = mimeType;
      post.pinnedMedia = true;
      post.mediaError = undefined;
      if (dimensions && dimensions.width > 0 && dimensions.height > 0) {
        post.mediaRefs = [
          {
            ...(post.mediaRefs?.[0] || { type: 'image' }),
            type: 'image',
            width: dimensions.width,
            height: dimensions.height,
          },
          ...(post.mediaRefs?.slice(1) || []),
        ];
      }
      await db.put('bookmarks', post);
    }
  }

  public async touchMediaAccess(postId: string): Promise<void> {
    const now = Date.now();
    this.lastTouchById.set(postId, now);
    const db = await this.getDb();
    const mediaRow = await db.get('media_blobs', postId);
    if (mediaRow) {
      mediaRow.lastAccessedAt = now;
      await db.put('media_blobs', mediaRow);
      const meta = this.mediaMetaIndex?.get(postId);
      if (meta) meta.lastAccessedAt = now;
    }
    const post = await db.get('bookmarks', postId);
    if (post) {
      post.lastAccessedAt = now;
      await db.put('bookmarks', post);
    }
  }

  public async setMediaPinned(postId: string, pinned: boolean): Promise<void> {
    const db = await this.getDb();
    const row = await db.get('media_blobs', postId);
    if (row) {
      row.pinned = pinned;
      await db.put('media_blobs', row);
      const meta = this.mediaMetaIndex?.get(postId);
      if (meta) meta.pinned = pinned;
    }
    const post = await db.get('bookmarks', postId);
    if (post) {
      post.pinnedMedia = pinned;
      await db.put('bookmarks', post);
    }
  }

  /**
   * Updates the pinned flag on media_blobs in a single chunked transaction
   * (call after bulkPutBookmarks has already updated bookmark records).
   */
  public async bulkSetMediaPinned(postIds: string[], pinned: boolean, chunkSize = 250): Promise<void> {
    if (postIds.length === 0) return;
    const db = await this.getDb();
    for (let i = 0; i < postIds.length; i += chunkSize) {
      const slice = postIds.slice(i, i + chunkSize);
      const tx = db.transaction('media_blobs', 'readwrite');
      for (const id of slice) {
        const row = await tx.store.get(id);
        if (row && row.pinned !== pinned) {
          row.pinned = pinned;
          tx.store.put(row);
          const meta = this.mediaMetaIndex?.get(id);
          if (meta) meta.pinned = pinned;
        }
      }
      await tx.done;
    }
  }

  public async deleteMediaBlob(postId: string): Promise<void> {
    const db = await this.getDb();
    const row = await db.get('media_blobs', postId);
    if (row?.externalBackend === 'opfs') {
      await this.opfsAdapter.delete(postId);
    } else if (row?.externalBackend === 'cache-api') {
      await this.cacheAdapter.delete(postId);
    }
    await db.delete('media_blobs', postId);
    this.mediaMetaIndex?.delete(postId);
    const oldUrl = this.objectUrlCache.get(postId);
    if (oldUrl) {
      URL.revokeObjectURL(oldUrl);
      this.objectUrlCache.delete(postId);
    }
  }

  /**
   * Evicts least-recently-used unpinned media blobs until cached media fits targetMaxBytes.
   * Uses the lightweight in-memory metadata index so writes never deserialize all binary blobs.
   * Bookmark metadata, tags, notes, and collections are NEVER deleted.
   */
  public async enforceCacheLimit(
    targetMaxBytes: number,
    skipPostId?: string
  ): Promise<{ evictedCount: number; evictedBytes: number }> {
    // 0 (or non-positive / non-finite) represents Unlimited browser storage — never evict.
    if (!Number.isFinite(targetMaxBytes) || targetMaxBytes <= 0) {
      return { evictedCount: 0, evictedBytes: 0 };
    }
    const db = await this.getDb();
    const metaIndex = await this.ensureMediaMetaIndex();
    let totalBytes = 0;
    for (const r of metaIndex.values()) {
      totalBytes += r.byteSize || 0;
    }

    if (totalBytes <= Math.max(0, targetMaxBytes)) {
      return { evictedCount: 0, evictedBytes: 0 };
    }

    const allRows = Array.from(metaIndex.values());

    // Evict oldest unpinned VIDEO blobs first to preserve lightweight thumbnails, then oldest images.
    const evictable = allRows
      .filter(r => !r.pinned && !r.postId.startsWith('avatar__') && r.postId !== skipPostId)
      .sort((a, b) => {
        const aIsVid = a.mediaKind === 'video' ? 0 : 1;
        const bIsVid = b.mediaKind === 'video' ? 0 : 1;
        if (aIsVid !== bIsVid) return aIsVid - bIsVid;
        return (a.lastAccessedAt || 0) - (b.lastAccessedAt || 0);
      });

    let evictedCount = 0;
    let evictedBytes = 0;

    for (const row of evictable) {
      if (totalBytes <= Math.max(0, targetMaxBytes)) break;
      await this.deleteMediaBlob(row.postId);
      const post = await db.get('bookmarks', row.postId);
      if (post) {
        post.mediaStatus = post.mediaRefs?.length || post.thumbnailUrl ? 'pending' : 'not_available';
        post.mediaSizeBytes = 0;
        post.hasVideoCache = false;
        post.thumbnailStatus = 'idle';
        await db.put('bookmarks', post);
      }
      totalBytes -= row.byteSize || 0;
      evictedBytes += row.byteSize || 0;
      evictedCount += 1;
    }

    return { evictedCount, evictedBytes };
  }

  /**
   * Clears cached media files while preserving all bookmark metadata, tags, notes, and collections.
   */
  public async clearMediaCache(options: { preservePinned?: boolean } = {}): Promise<{
    removedCount: number;
    freedBytes: number;
  }> {
    const preservePinned = options.preservePinned ?? true;
    const db = await this.getDb();
    const metaIndex = await this.ensureMediaMetaIndex();
    const rows = Array.from(metaIndex.values());
    let removedCount = 0;
    let freedBytes = 0;

    for (const row of rows) {
      if (preservePinned && row.pinned) continue;
      await this.deleteMediaBlob(row.postId);
      removedCount += 1;
      freedBytes += row.byteSize || 0;

      const post = await db.get('bookmarks', row.postId);
      if (post) {
        post.mediaStatus = post.mediaRefs?.length || post.thumbnailUrl ? 'pending' : 'not_available';
        post.mediaSizeBytes = 0;
        post.hasVideoCache = false;
        post.thumbnailStatus = 'idle';
        await db.put('bookmarks', post);
      }
    }

    if (!preservePinned) {
      await this.opfsAdapter.clear();
      await this.cacheAdapter.clear();
      this.mediaMetaIndex = new Map();
    }

    return { removedCount, freedBytes };
  }

  // -------------------- Media Jobs --------------------

  public async bulkPutMediaJobs(jobs: MediaJob[], chunkSize = 500): Promise<void> {
    if (jobs.length === 0) return;
    const db = await this.getDb();
    for (let i = 0; i < jobs.length; i += chunkSize) {
      const slice = jobs.slice(i, i + chunkSize);
      const tx = db.transaction('media_jobs', 'readwrite');
      for (const job of slice) {
        tx.store.put(job);
      }
      await tx.done;
    }
  }

  public async getAllMediaJobs(): Promise<MediaJob[]> {
    const db = await this.getDb();
    return db.getAll('media_jobs');
  }

  public async putMediaJob(job: MediaJob): Promise<void> {
    const db = await this.getDb();
    await db.put('media_jobs', job);
  }

  public async clearMediaJobs(): Promise<void> {
    const db = await this.getDb();
    await db.clear('media_jobs');
  }

  // -------------------- Import Jobs & History --------------------

  public async putImportJob(job: ImportJob): Promise<void> {
    const db = await this.getDb();
    await db.put('import_jobs', job);
  }

  public async getImportJob(id: string): Promise<ImportJob | undefined> {
    const db = await this.getDb();
    return db.get('import_jobs', id);
  }

  public async getIncompleteImportJobs(): Promise<ImportJob[]> {
    const db = await this.getDb();
    const all = await db.getAll('import_jobs');
    return all.filter(j => j.status === 'importing' || j.status === 'paused' || j.status === 'parsing');
  }

  public async addImportHistory(entry: ImportHistoryEntry): Promise<void> {
    const db = await this.getDb();
    await db.put('import_history', entry);
  }

  public async getImportHistory(): Promise<ImportHistoryEntry[]> {
    const db = await this.getDb();
    const items = await db.getAll('import_history');
    items.sort((a, b) => b.startedAt - a.startedAt);
    return items;
  }

  // -------------------- Settings & Stats --------------------

  public async getSettings(): Promise<StorageSettings> {
    const db = await this.getDb();
    const row = await db.get('app_settings', 'storage_settings');
    return {
      ...DEFAULT_STORAGE_SETTINGS,
      ...((row?.value as Partial<StorageSettings>) || {}),
    };
  }

  public async saveSettings(settings: Partial<StorageSettings>): Promise<StorageSettings> {
    const current = await this.getSettings();
    const next = { ...current, ...settings };
    const db = await this.getDb();
    await db.put('app_settings', { key: 'storage_settings', value: next });
    return next;
  }

  public async getSmartCollections(): Promise<SmartCollection[]> {
    const db = await this.getDb();
    const row = await db.get('app_settings', 'smart_collections');
    return Array.isArray(row?.value) ? (row.value as SmartCollection[]) : [];
  }

  public async saveSmartCollections(list: SmartCollection[]): Promise<void> {
    const db = await this.getDb();
    await db.put('app_settings', { key: 'smart_collections', value: list });
  }

  public async getAutoRules(): Promise<AutoTagRule[]> {
    const db = await this.getDb();
    const row = await db.get('app_settings', 'auto_tag_rules');
    return Array.isArray(row?.value) ? (row.value as AutoTagRule[]) : [];
  }

  public async saveAutoRules(rules: AutoTagRule[]): Promise<void> {
    const db = await this.getDb();
    await db.put('app_settings', { key: 'auto_tag_rules', value: rules });
  }

  public async getCreatorProfiles(): Promise<Record<string, CreatorMeta>> {
    const db = await this.getDb();
    const row = await db.get('app_settings', 'creator_profiles');
    if (row?.value && typeof row.value === 'object' && !Array.isArray(row.value)) {
      return row.value as Record<string, CreatorMeta>;
    }
    return {};
  }

  public async saveCreatorProfiles(profiles: Record<string, CreatorMeta>): Promise<void> {
    const db = await this.getDb();
    await db.put('app_settings', { key: 'creator_profiles', value: profiles });
  }

  public async saveCreatorAvatarMeta(username: string, avatarUrl: string): Promise<CreatorMeta> {
    const key = username.trim().replace(/^@/, '').toLowerCase();
    const profiles = await this.getCreatorProfiles();
    const existing = profiles[key];
    const now = Date.now();
    const updated: CreatorMeta = {
      ...(existing || { username: key }),
      username: existing?.username || key,
      avatarUrl,
      avatarUpdatedAt: now,
      updatedAt: now,
    };
    profiles[key] = updated;
    await this.saveCreatorProfiles(profiles);
    return updated;
  }

  public async getCreatorAvatarBlobUrl(username: string): Promise<string | null> {
    const key = username.trim().replace(/^@/, '').toLowerCase();
    if (!key) return null;
    return this.getMediaObjectUrl(`avatar__${key}`);
  }

  public async saveCreatorAvatarBlob(
    username: string,
    blob: Blob,
    mimeType?: string
  ): Promise<boolean> {
    const key = username.trim().replace(/^@/, '').toLowerCase();
    if (!key || !blob || blob.size === 0) return false;
    const now = Date.now();
    await this.putMediaBlob({
      postId: `avatar__${key}`,
      blob,
      mimeType: mimeType || blob.type || 'image/jpeg',
      mediaKind: 'image',
      byteSize: blob.size,
      lastAccessedAt: now,
      createdAt: now,
      pinned: true,
    });
    return true;
  }

  public async getSettingFlag(key: string): Promise<boolean> {
    const db = await this.getDb();
    const row = await db.get('app_settings', key);
    return Boolean(row?.value);
  }

  public async setSettingFlag(key: string, value = true): Promise<void> {
    const db = await this.getDb();
    await db.put('app_settings', { key, value });
  }

  /**
   * Persists a gzip-compressed recovery snapshot in app_settings (survives deleteAllData)
   * right before destructive actions such as Replace Library, Reset Library, or Merge Duplicates.
   */
  public async saveSafetySnapshot(
    reason: string,
    jsonPayload: string,
    postCount: number
  ): Promise<void> {
    const db = await this.getDb();
    const rawBytes = strToU8(jsonPayload);
    const compressed = await new Promise<Uint8Array>((resolve, reject) => {
      gzip(rawBytes, { level: 5 }, (err, data) => {
        if (err) reject(err);
        else resolve(data);
      });
    });
    await db.put('app_settings', {
      key: 'safety_snapshot_v1',
      value: {
        createdAt: Date.now(),
        reason,
        postCount,
        byteSize: compressed.byteLength,
        gzipBytes: compressed,
      },
    });
  }

  public async getSafetySnapshotMeta(): Promise<{
    createdAt: number;
    reason: string;
    postCount: number;
    byteSize: number;
  } | null> {
    const db = await this.getDb();
    const row = await db.get('app_settings', 'safety_snapshot_v1');
    const val = row?.value as
      | { createdAt?: number; reason?: string; postCount?: number; byteSize?: number }
      | undefined;
    if (!val || typeof val.createdAt !== 'number') return null;
    return {
      createdAt: val.createdAt,
      reason: val.reason || 'Safety snapshot',
      postCount: val.postCount || 0,
      byteSize: val.byteSize || 0,
    };
  }

  public async getSafetySnapshotJson(): Promise<string | null> {
    const db = await this.getDb();
    const row = await db.get('app_settings', 'safety_snapshot_v1');
    const val = row?.value as { gzipBytes?: Uint8Array | ArrayBuffer } | undefined;
    if (!val?.gzipBytes) return null;
    const bytes =
      val.gzipBytes instanceof Uint8Array
        ? val.gzipBytes
        : new Uint8Array(val.gzipBytes);
    try {
      return strFromU8(gunzipSync(bytes));
    } catch {
      return null;
    }
  }

  public async clearSafetySnapshot(): Promise<void> {
    const db = await this.getDb();
    await db.delete('app_settings', 'safety_snapshot_v1');
  }

  public async requestPersistentStorage(): Promise<boolean> {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
      try {
        return await navigator.storage.persist();
      } catch {
        return false;
      }
    }
    return false;
  }

  public async getStorageStats(): Promise<StorageStats> {
    const db = await this.getDb();
    const [settings, totalBookmarks] = await Promise.all([
      this.getSettings(),
      db.count('bookmarks'),
    ]);

    // Sample only up to 200 bookmarks instead of scanning all 20k+ records
    let metadataUsageBytes = 0;
    if (totalBookmarks > 0) {
      let bookmarkCursor = await db.transaction('bookmarks', 'readonly').store.openCursor();
      let sampleCount = 0;
      let sampleBytes = 0;
      while (bookmarkCursor && sampleCount < 200) {
        sampleBytes += JSON.stringify(bookmarkCursor.value).length * 2;
        sampleCount += 1;
        bookmarkCursor = await bookmarkCursor.continue();
      }
      if (sampleCount > 0) {
        metadataUsageBytes = Math.round((sampleBytes / sampleCount) * totalBookmarks);
      }
    }

    const metaIndex = await this.ensureMediaMetaIndex();
    const mediaRows = Array.from(metaIndex.values());
    let cachedImageBytes = 0;
    let cachedVideoBytes = 0;
    let cachedImageCount = 0;
    let cachedVideoCount = 0;
    let pinnedCount = 0;
    let pinnedBytes = 0;

    for (const row of mediaRows) {
      const size = row.byteSize || 0;
      if (row.mediaKind === 'video') {
        cachedVideoBytes += size;
        cachedVideoCount += 1;
      } else {
        cachedImageBytes += size;
        cachedImageCount += 1;
      }
      if (row.pinned) {
        pinnedCount += 1;
        pinnedBytes += size;
      }
    }

    const cachedMediaBytes = cachedImageBytes + cachedVideoBytes;

    let browserQuotaBytes: number | null = null;
    let browserUsageBytes: number | null = null;
    let isPersisted: boolean | null = null;

    if (typeof navigator !== 'undefined' && navigator.storage) {
      if (typeof navigator.storage.estimate === 'function') {
        try {
          const est = await navigator.storage.estimate();
          browserQuotaBytes = typeof est.quota === 'number' ? est.quota : null;
          browserUsageBytes = typeof est.usage === 'number' ? est.usage : null;
        } catch {
          // ignore
        }
      }
      if (typeof navigator.storage.persisted === 'function') {
        try {
          isPersisted = await navigator.storage.persisted();
        } catch {
          // ignore
        }
      }
    }

    return {
      totalUsageBytes: metadataUsageBytes + cachedMediaBytes,
      metadataUsageBytes,
      cachedMediaBytes,
      cachedImageBytes,
      cachedVideoBytes,
      cachedImageCount,
      cachedVideoCount,
      pinnedCount,
      pinnedBytes,
      browserQuotaBytes,
      browserUsageBytes,
      isPersisted,
      activeMediaBackend: this.getActiveMediaBackend(settings.preferredMediaBackend),
      opfsSupported: OpfsMediaAdapter.isSupported(),
      cacheApiSupported: CacheApiMediaAdapter.isSupported(),
    };
  }

  /**
   * Explicit full wipe of all local bookmark metadata, collections, jobs, history, and media caches.
   */
  public async deleteAllData(): Promise<void> {
    const db = await this.getDb();
    await Promise.all([
      db.clear('bookmarks'),
      db.clear('collections'),
      db.clear('media_blobs'),
      db.clear('media_jobs'),
      db.clear('import_jobs'),
      db.clear('import_history'),
    ]);
    await this.opfsAdapter.clear();
    await this.cacheAdapter.clear();
    if (this.touchFlushTimer) {
      clearTimeout(this.touchFlushTimer);
      this.touchFlushTimer = null;
    }
    this.pendingTouchIds.clear();
    this.lastTouchById.clear();
    this.mediaMetaIndex = new Map();
    for (const url of this.objectUrlCache.values()) {
      URL.revokeObjectURL(url);
    }
    this.objectUrlCache.clear();
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('instasorter_posts');
      localStorage.removeItem('instasorter_collections');
    }
  }

  /**
   * Surgically removes previously seeded built-in sample posts (p1–p8) and empty default
   * collections (c1–c4) from existing IndexedDB installs without touching user-imported posts.
   */
  public async removeSeededSampleData(): Promise<{ removedPosts: number; removedCollections: number }> {
    const db = await this.getDb();
    const SAMPLE_POST_PAIRS: Record<string, string> = {
      p1: 'C1sGmM6vlgu',
      p2: 'C7wYQ5uqVWf',
      p3: 'C1wtUnvgBMr',
      p4: 'C1y5rPVPsck',
      p5: 'DLQJnnqu4eH',
      p6: 'DZ8yBDskbGV',
      p7: 'C7y6ZpzSVK6',
      p8: 'C1wk2csIzjU',
    };
    const SAMPLE_COLLECTION_NAMES: Record<string, string> = {
      c1: 'UI & Design Inspiration',
      c2: 'Reels & Videos',
      c3: 'Architecture & Spaces',
      c4: 'Tech & Engineering',
    };

    const allBookmarks = await db.getAll('bookmarks');
    const removedPostIds: string[] = [];
    const remainingBookmarks: Post[] = [];

    for (const bm of allBookmarks) {
      const expectedShortcode = SAMPLE_POST_PAIRS[bm.id];
      const isBuiltInSample =
        Boolean(expectedShortcode) &&
        bm.shortcode === expectedShortcode &&
        (bm.thumbnailUrl?.startsWith('/thumbnails/') || bm.mediaUrl?.startsWith('/thumbnails/'));

      if (isBuiltInSample) {
        removedPostIds.push(bm.id);
      } else {
        remainingBookmarks.push(bm);
      }
    }

    if (removedPostIds.length > 0) {
      const tx = db.transaction(['bookmarks', 'media_blobs', 'media_jobs'], 'readwrite');
      for (const id of removedPostIds) {
        await tx.objectStore('bookmarks').delete(id);
        await tx.objectStore('media_blobs').delete(id);
        await tx.objectStore('media_jobs').delete(id);
        const url = this.objectUrlCache.get(id);
        if (url) {
          URL.revokeObjectURL(url);
          this.objectUrlCache.delete(id);
        }
      }
      await tx.done;
    }

    const usedCollectionIds = new Set<string>();
    for (const bm of remainingBookmarks) {
      for (const cid of bm.collectionIds || []) {
        usedCollectionIds.add(cid);
      }
    }

    const allCollections = await db.getAll('collections');
    let removedCollections = 0;
    for (const col of allCollections) {
      const expectedName = SAMPLE_COLLECTION_NAMES[col.id];
      if (expectedName && col.name === expectedName && !usedCollectionIds.has(col.id)) {
        await db.delete('collections', col.id);
        removedCollections += 1;
      }
    }

    return { removedPosts: removedPostIds.length, removedCollections };
  }

  /**
   * Cleans up any previously cached Instagram static logo / rsrc.php placeholder media
   * so affected posts never display the generic Instagram app icon as their photo.
   */
  public async cleanupPlaceholderMedia(): Promise<{ cleanedCount: number }> {
    const db = await this.getDb();
    const allBookmarks = await db.getAll('bookmarks');
    const toClean: Post[] = [];

    for (const bm of allBookmarks) {
      const hasPlaceholderUrl =
        isPlaceholderInstagramMediaUrl(bm.thumbnailUrl) ||
        isPlaceholderInstagramMediaUrl(bm.mediaUrl) ||
        Boolean(bm.mediaRefs?.some(r => isPlaceholderInstagramMediaUrl(r.url))) ||
        Boolean(bm.additionalSlides?.some(s => isPlaceholderInstagramMediaUrl(s.url)));

      if (!hasPlaceholderUrl) continue;

      const cleanThumb = isPlaceholderInstagramMediaUrl(bm.thumbnailUrl) ? undefined : bm.thumbnailUrl;
      const cleanMedia = isPlaceholderInstagramMediaUrl(bm.mediaUrl) ? undefined : bm.mediaUrl;
      const cleanRefs = (bm.mediaRefs || []).filter(r => !isPlaceholderInstagramMediaUrl(r.url));
      const cleanSlides = bm.additionalSlides?.filter(s => !isPlaceholderInstagramMediaUrl(s.url));

      toClean.push({
        ...bm,
        thumbnailUrl: cleanThumb,
        mediaUrl: cleanMedia,
        mediaRefs: cleanRefs,
        additionalSlides: cleanSlides && cleanSlides.length > 0 ? cleanSlides : undefined,
        mediaStatus: 'pending',
        thumbnailStatus: 'queued',
        mediaSizeBytes: 0,
        hasVideoCache: false,
        mediaError: undefined,
      });
    }

    if (toClean.length > 0) {
      const tx = db.transaction(['bookmarks', 'media_blobs', 'media_jobs'], 'readwrite');
      for (const bm of toClean) {
        await tx.objectStore('bookmarks').put(bm);
        await tx.objectStore('media_blobs').delete(bm.id);
        await tx.objectStore('media_jobs').delete(bm.id);
        const url = this.objectUrlCache.get(bm.id);
        if (url) {
          URL.revokeObjectURL(url);
          this.objectUrlCache.delete(bm.id);
        }
      }
      await tx.done;
    }

    return { cleanedCount: toClean.length };
  }

  /**
   * One-time migration from legacy localStorage into IndexedDB (no sample posts seeded).
   */
  public async migrateLegacyLocalStorage(
    fallbackInitialPosts: Post[] = [],
    fallbackInitialCollections: Collection[] = []
  ): Promise<{ migrated: boolean }> {
    const db = await this.getDb();
    const existingCount = await db.count('bookmarks');
    const existingCols = await db.count('collections');
    if (existingCount > 0 || existingCols > 0) {
      return { migrated: false };
    }

    let postsToSeed: Post[] = [];
    let colsToSeed: Collection[] = [];

    if (typeof localStorage !== 'undefined') {
      const legacyPostsRaw = localStorage.getItem('instasorter_posts');
      const legacyColsRaw = localStorage.getItem('instasorter_collections');
      if (legacyPostsRaw) {
        try {
          const parsed = JSON.parse(legacyPostsRaw);
          if (Array.isArray(parsed)) {
            postsToSeed = parsed.map(normalizeLegacyPost);
          }
        } catch {
          // ignore malformed legacy storage
        }
      }
      if (legacyColsRaw) {
        try {
          const parsed = JSON.parse(legacyColsRaw);
          if (Array.isArray(parsed)) {
            colsToSeed = parsed;
          }
        } catch {
          // ignore
        }
      }
      localStorage.removeItem('instasorter_posts');
      localStorage.removeItem('instasorter_collections');
    }

    if (postsToSeed.length === 0 && fallbackInitialPosts.length > 0) {
      postsToSeed = fallbackInitialPosts;
    }
    if (colsToSeed.length === 0 && fallbackInitialCollections.length > 0) {
      colsToSeed = fallbackInitialCollections;
    }

    if (colsToSeed.length > 0) {
      await this.bulkPutCollections(colsToSeed);
    }
    if (postsToSeed.length > 0) {
      await this.bulkPutBookmarks(postsToSeed);
    }
    return { migrated: postsToSeed.length > 0 || colsToSeed.length > 0 };
  }
}

function normalizeLegacyPost(raw: any): Post {
  const shortcode = raw.shortcode || '';
  const postUrl = raw.postUrl || (shortcode ? `https://www.instagram.com/p/${shortcode}/` : '');
  const now = Date.now();
  return {
    id: raw.id || `legacy_${now}_${Math.random().toString(36).slice(2, 7)}`,
    instagramPostId: raw.instagramPostId || shortcode,
    canonicalUrl: raw.canonicalUrl || postUrl,
    postUrl,
    shortcode,
    mediaType: raw.mediaType || 'image',
    thumbnailUrl: raw.thumbnailUrl,
    mediaUrl: raw.mediaUrl,
    caption: raw.caption || '',
    creatorUsername: raw.creatorUsername || 'instagram_user',
    creatorFullName: raw.creatorFullName,
    timestamp: raw.timestamp,
    originalTimestamp: raw.originalTimestamp,
    importedAt: raw.importedAt || raw.createdAt || now,
    lastAccessedAt: raw.lastAccessedAt || raw.createdAt || now,
    additionalSlides: raw.additionalSlides,
    mediaRefs: Array.isArray(raw.mediaRefs)
      ? raw.mediaRefs
      : raw.thumbnailUrl
      ? [{ url: raw.thumbnailUrl, type: raw.mediaType === 'video' ? 'video' : 'image' }]
      : [],
    collectionIds: Array.isArray(raw.collectionIds) ? raw.collectionIds : [],
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    notes: raw.notes || '',
    isFavorite: !!raw.isFavorite,
    isArchived: !!raw.isArchived,
    isReel: !!raw.isReel,
    bookmarkStatus: 'imported',
    mediaStatus: raw.mediaStatus || (raw.thumbnailUrl?.startsWith('/thumbnails/') ? 'pending' : 'not_available'),
    thumbnailStatus: raw.thumbnailStatus || 'idle',
    createdAt: raw.createdAt || now,
  };
}

export const localDb = new LocalDatabaseStore();
