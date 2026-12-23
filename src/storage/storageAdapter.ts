import { MediaBackendKind } from '../types';

export interface StoredMediaEntry {
  postId: string;
  blob: Blob;
  mimeType: string;
  mediaKind: 'image' | 'video';
  byteSize: number;
  lastAccessedAt: number;
  createdAt: number;
  pinned: boolean;
}

export interface MediaStorageAdapter {
  readonly kind: MediaBackendKind;
  put(entry: StoredMediaEntry): Promise<void>;
  get(postId: string): Promise<StoredMediaEntry | null>;
  has(postId: string): Promise<boolean>;
  delete(postId: string): Promise<void>;
  clear(): Promise<void>;
  listMetadata(): Promise<Omit<StoredMediaEntry, 'blob'>[]>;
}

/**
 * Cache Storage API adapter (used as optional fast HTTP Response cache alongside IDB metadata).
 */
export class CacheApiMediaAdapter implements MediaStorageAdapter {
  public readonly kind: MediaBackendKind = 'cache-api';
  private readonly cacheName = 'instasorter-media-cache-v1';
  private metaIndex = new Map<string, Omit<StoredMediaEntry, 'blob'>>();

  public static isSupported(): boolean {
    return typeof caches !== 'undefined' && typeof Request !== 'undefined' && typeof Response !== 'undefined';
  }

  private getKeyUrl(postId: string): string {
    const safeId = encodeURIComponent(postId);
    return `https://instasorter.local/__media_cache__/${safeId}`;
  }

  public async put(entry: StoredMediaEntry): Promise<void> {
    if (!CacheApiMediaAdapter.isSupported()) return;
    const cache = await caches.open(this.cacheName);
    const headers = new Headers({
      'Content-Type': entry.mimeType || 'application/octet-stream',
      'X-Media-Kind': entry.mediaKind,
      'X-Byte-Size': String(entry.byteSize),
      'X-Last-Accessed': String(entry.lastAccessedAt),
      'X-Created-At': String(entry.createdAt),
      'X-Pinned': entry.pinned ? '1' : '0',
    });
    await cache.put(this.getKeyUrl(entry.postId), new Response(entry.blob, { headers }));
    this.metaIndex.set(entry.postId, {
      postId: entry.postId,
      mimeType: entry.mimeType,
      mediaKind: entry.mediaKind,
      byteSize: entry.byteSize,
      lastAccessedAt: entry.lastAccessedAt,
      createdAt: entry.createdAt,
      pinned: entry.pinned,
    });
  }

  public async get(postId: string): Promise<StoredMediaEntry | null> {
    if (!CacheApiMediaAdapter.isSupported()) return null;
    const cache = await caches.open(this.cacheName);
    const response = await cache.match(this.getKeyUrl(postId));
    if (!response) return null;
    const blob = await response.blob();
    const mimeType = response.headers.get('Content-Type') || blob.type || 'image/jpeg';
    const mediaKind = (response.headers.get('X-Media-Kind') as 'image' | 'video') || 'image';
    const byteSize = Number(response.headers.get('X-Byte-Size')) || blob.size;
    const lastAccessedAt = Number(response.headers.get('X-Last-Accessed')) || Date.now();
    const createdAt = Number(response.headers.get('X-Created-At')) || Date.now();
    const pinned = response.headers.get('X-Pinned') === '1';
    return { postId, blob, mimeType, mediaKind, byteSize, lastAccessedAt, createdAt, pinned };
  }

  public async has(postId: string): Promise<boolean> {
    if (!CacheApiMediaAdapter.isSupported()) return false;
    const cache = await caches.open(this.cacheName);
    const match = await cache.match(this.getKeyUrl(postId));
    return !!match;
  }

  public async delete(postId: string): Promise<void> {
    if (!CacheApiMediaAdapter.isSupported()) return;
    const cache = await caches.open(this.cacheName);
    await cache.delete(this.getKeyUrl(postId));
    this.metaIndex.delete(postId);
  }

  public async clear(): Promise<void> {
    if (!CacheApiMediaAdapter.isSupported()) return;
    await caches.delete(this.cacheName);
    this.metaIndex.clear();
  }

  public async listMetadata(): Promise<Omit<StoredMediaEntry, 'blob'>[]> {
    return Array.from(this.metaIndex.values());
  }
}

/**
 * Origin Private File System (OPFS) adapter for larger persistent media blobs in modern browsers.
 */
export class OpfsMediaAdapter implements MediaStorageAdapter {
  public readonly kind: MediaBackendKind = 'opfs';
  private readonly dirName = 'instasorter-media';

  public static isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      !!navigator.storage &&
      typeof navigator.storage.getDirectory === 'function'
    );
  }

  private sanitizeFilename(postId: string): string {
    return postId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);
  }

  private async getMediaDir(): Promise<FileSystemDirectoryHandle> {
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle(this.dirName, { create: true });
  }

  public async put(entry: StoredMediaEntry): Promise<void> {
    const dir = await this.getMediaDir();
    const fileName = `${this.sanitizeFilename(entry.postId)}.bin`;
    const fileHandle = await dir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(entry.blob);
    await writable.close();

    const metaHandle = await dir.getFileHandle(`${this.sanitizeFilename(entry.postId)}.meta.json`, { create: true });
    const metaWritable = await metaHandle.createWritable();
    await metaWritable.write(
      JSON.stringify({
        postId: entry.postId,
        mimeType: entry.mimeType,
        mediaKind: entry.mediaKind,
        byteSize: entry.byteSize,
        lastAccessedAt: entry.lastAccessedAt,
        createdAt: entry.createdAt,
        pinned: entry.pinned,
      })
    );
    await metaWritable.close();
  }

  public async get(postId: string): Promise<StoredMediaEntry | null> {
    try {
      const dir = await this.getMediaDir();
      const base = this.sanitizeFilename(postId);
      const fileHandle = await dir.getFileHandle(`${base}.bin`);
      const file = await fileHandle.getFile();
      let meta: Partial<Omit<StoredMediaEntry, 'blob'>> = {};
      try {
        const metaHandle = await dir.getFileHandle(`${base}.meta.json`);
        const metaFile = await metaHandle.getFile();
        meta = JSON.parse(await metaFile.text());
      } catch {
        // ignore missing sidecar
      }
      const mimeType = meta.mimeType || file.type || 'image/jpeg';
      const typedBlob = file.type ? file : new Blob([await file.arrayBuffer()], { type: mimeType });
      return {
        postId,
        blob: typedBlob,
        mimeType,
        mediaKind: meta.mediaKind || (mimeType.startsWith('video/') ? 'video' : 'image'),
        byteSize: meta.byteSize || typedBlob.size,
        lastAccessedAt: meta.lastAccessedAt || Date.now(),
        createdAt: meta.createdAt || Date.now(),
        pinned: !!meta.pinned,
      };
    } catch {
      return null;
    }
  }

  public async has(postId: string): Promise<boolean> {
    try {
      const dir = await this.getMediaDir();
      await dir.getFileHandle(`${this.sanitizeFilename(postId)}.bin`);
      return true;
    } catch {
      return false;
    }
  }

  public async delete(postId: string): Promise<void> {
    try {
      const dir = await this.getMediaDir();
      const base = this.sanitizeFilename(postId);
      await dir.removeEntry(`${base}.bin`).catch(() => undefined);
      await dir.removeEntry(`${base}.meta.json`).catch(() => undefined);
    } catch {
      // ignore missing
    }
  }

  public async clear(): Promise<void> {
    try {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry(this.dirName, { recursive: true });
    } catch {
      // ignore if absent
    }
  }

  public async listMetadata(): Promise<Omit<StoredMediaEntry, 'blob'>[]> {
    const results: Omit<StoredMediaEntry, 'blob'>[] = [];
    try {
      const dir = await this.getMediaDir();
      // @ts-expect-error FileSystemDirectoryHandle async iterator in modern browsers
      for await (const [name, handle] of dir.entries()) {
        if (name.endsWith('.meta.json') && handle.kind === 'file') {
          try {
            const f = await handle.getFile();
            results.push(JSON.parse(await f.text()));
          } catch {
            // skip corrupt meta file
          }
        }
      }
    } catch {
      // ignore
    }
    return results;
  }
}
