import {
  Zip,
  ZipDeflate,
  ZipPassThrough,
  Unzip,
  UnzipInflate,
  UnzipPassThrough,
  strFromU8,
  strToU8,
} from 'fflate';
import {
  AutoTagRule,
  Collection,
  CreatorMeta,
  Post,
  SmartCollection,
} from '../types';
import {
  BackupMediaManifestItem,
  BackupPayload,
  parseBackupJson,
} from './exportLibrary';

export type MediaArchiveFolder = 'posts' | 'reels' | 'thumbnails' | 'slides' | 'avatars';

const ALLOWED_MEDIA_FOLDERS = new Set<string>(['posts', 'reels', 'thumbnails', 'slides', 'avatars']);

export type BackupPresetId = 'lite' | 'favorites' | 'incremental' | 'full';

export const DEFAULT_SPLIT_VOLUME_BYTES = 300 * 1024 * 1024; // 300 MB per self-contained ZIP volume

export interface FullBackupScopeOptions {
  includeVideos?: boolean;
  includeThumbs?: boolean;
  includeAvatars?: boolean;
  computeChecksums?: boolean;
  includeCsvCatalog?: boolean;
  /** When true (and includeVideos is true), only include MP4 videos for favorited/pinned posts. */
  favoritesOnlyVideos?: boolean;
  /** When true, skip __thumb/__poster entries whose full primary image is also included in this backup. */
  skipRedundantThumbs?: boolean;
  /** When set (> 0), include only media items created after this epoch ms (full metadata.json is still written). */
  sinceTimestamp?: number;
  /** Deduplicate identical media blobs inside each archive volume using SHA-256 content hashing. */
  dedupeByContent?: boolean;
  /** Maximum media bytes per ZIP volume before auto-splitting into multiple restorable parts (0 = single ZIP). */
  maxVolumeBytes?: number;
  preset?: BackupPresetId;
}

export const DEFAULT_FULL_BACKUP_SCOPE: FullBackupScopeOptions = {
  includeVideos: true,
  includeThumbs: true,
  includeAvatars: true,
  computeChecksums: true,
  includeCsvCatalog: true,
  favoritesOnlyVideos: false,
  skipRedundantThumbs: false,
  sinceTimestamp: 0,
  dedupeByContent: true,
  maxVolumeBytes: DEFAULT_SPLIT_VOLUME_BYTES,
  preset: 'full',
};

export interface BackupSizeEstimate {
  photoCount: number;
  photoBytes: number;
  videoCount: number;
  videoBytes: number;
  thumbCount: number;
  thumbBytes: number;
  slideCount: number;
  slideBytes: number;
  avatarCount: number;
  avatarBytes: number;
  totalCount: number;
  totalBytes: number;
  estimatedVolumes: number;
}

export interface BackupManifestSummary extends BackupSizeEstimate {
  hasChecksums: boolean;
  checksumCount: number;
}

export interface LastFullBackupMeta {
  exportedAt: number;
  postCount: number;
  mediaCount: number;
  archiveBytes: number;
  includedVideos: boolean;
  preset?: BackupPresetId;
  volumeCount?: number;
}

export interface FullBackupProgress {
  phase: 'scanning' | 'packing' | 'reading' | 'restoring' | 'verifying' | 'done';
  current: number;
  total: number;
  bytesProcessed: number;
  volumeIndex?: number;
  volumeTotal?: number;
}

export interface FullBackupMediaMetaInput {
  key: string;
  mimeType: string;
  mediaKind: 'image' | 'video';
  byteSize: number;
  lastAccessedAt: number;
  createdAt: number;
  pinned: boolean;
}

export interface CreateFullBackupOptions {
  posts: Post[];
  collections: Collection[];
  smartCollections?: SmartCollection[];
  creatorProfiles?: Record<string, CreatorMeta>;
  autoRules?: AutoTagRule[];
  mediaItems: FullBackupMediaMetaInput[];
  favoritePostIds?: Set<string>;
  readMediaBlob: (key: string) => Promise<Blob | null>;
  scope?: FullBackupScopeOptions;
  onProgress?: (progress: FullBackupProgress) => void;
  signal?: AbortSignal;
}

export interface CreateSplitFullBackupOptions extends CreateFullBackupOptions {
  baseFilename: string;
  onVolumeReady: (
    blob: Blob,
    volumeIndex: number,
    volumeTotal: number,
    filename: string
  ) => Promise<void> | void;
}

export interface CreateFullBackupResult {
  blob: Blob;
  postCount: number;
  mediaCount: number;
  skippedMediaCount: number;
  dedupedCount: number;
  dedupedBytesSaved: number;
  mediaBytes: number;
  archiveBytes: number;
  manifest: BackupMediaManifestItem[];
  checksumCount: number;
  volumeCount: number;
}

export interface CreateSplitFullBackupResult {
  postCount: number;
  mediaCount: number;
  skippedMediaCount: number;
  dedupedCount: number;
  dedupedBytesSaved: number;
  mediaBytes: number;
  archiveBytes: number;
  checksumCount: number;
  volumeCount: number;
  filenames: string[];
}

export interface InspectFullBackupResult {
  payload: BackupPayload;
  mediaCount: number;
  mediaTotalBytes: number;
  summary: BackupManifestSummary;
}

export interface RestoreFullBackupMediaOptions {
  manifest: BackupMediaManifestItem[];
  writeMediaBlob: (entry: {
    postId: string;
    blob: Blob;
    mimeType: string;
    mediaKind: 'image' | 'video';
    byteSize: number;
    lastAccessedAt: number;
    createdAt: number;
    pinned: boolean;
  }) => Promise<boolean>;
  shouldRestoreKey?: (item: BackupMediaManifestItem) => boolean;
  verifyIntegrity?: boolean;
  onProgress?: (progress: FullBackupProgress) => void;
  signal?: AbortSignal;
}

export interface RestoreFullBackupMediaResult {
  restoredCount: number;
  skippedCount: number;
  failedCount: number;
  corruptedCount: number;
  corruptedKeys: string[];
  verifiedCount: number;
  restoredBytes: number;
  restoredKeys: Set<string>;
}

const STREAM_CHUNK_SIZE = 1024 * 1024; // 1 MB chunks for smooth UI & low peak RAM
const MAX_METADATA_JSON_BYTES = 128 * 1024 * 1024; // 128 MB safety ceiling for metadata.json
const LAST_FULL_BACKUP_STORAGE_KEY = 'instasorter_last_full_backup_v1';

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Backup operation cancelled.', 'AbortError');
  }
}

export function loadLastFullBackupMeta(): LastFullBackupMeta | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LAST_FULL_BACKUP_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastFullBackupMeta>;
    if (typeof parsed.exportedAt !== 'number') return null;
    return {
      exportedAt: parsed.exportedAt,
      postCount: typeof parsed.postCount === 'number' ? parsed.postCount : 0,
      mediaCount: typeof parsed.mediaCount === 'number' ? parsed.mediaCount : 0,
      archiveBytes: typeof parsed.archiveBytes === 'number' ? parsed.archiveBytes : 0,
      includedVideos: Boolean(parsed.includedVideos),
    };
  } catch {
    return null;
  }
}

export function saveLastFullBackupMeta(meta: LastFullBackupMeta): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LAST_FULL_BACKUP_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function isZipFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    lower.endsWith('.zip') ||
    file.type === 'application/zip' ||
    file.type === 'application/x-zip-compressed'
  );
}

export function classifyMediaArchiveFolder(
  key: string,
  mediaKind: 'image' | 'video'
): MediaArchiveFolder {
  if (key.startsWith('avatar__')) return 'avatars';
  if (key.endsWith('__thumb') || key.endsWith('__poster')) return 'thumbnails';
  if (key.includes('__slide_')) return 'slides';
  if (mediaKind === 'video') return 'reels';
  return 'posts';
}

export function getBasePostIdFromMediaKey(key: string): string {
  if (key.startsWith('avatar__')) return key;
  const slideIdx = key.indexOf('__slide_');
  if (slideIdx >= 0) return key.slice(0, slideIdx);
  if (key.endsWith('__thumb')) return key.slice(0, -'__thumb'.length);
  if (key.endsWith('__poster')) return key.slice(0, -'__poster'.length);
  return key;
}

export function buildPresetScope(
  preset: BackupPresetId,
  lastBackupAt?: number,
  maxVolumeBytes: number = DEFAULT_SPLIT_VOLUME_BYTES
): FullBackupScopeOptions {
  switch (preset) {
    case 'lite':
      return {
        preset: 'lite',
        includeVideos: false,
        includeThumbs: true,
        includeAvatars: false,
        favoritesOnlyVideos: false,
        skipRedundantThumbs: true,
        sinceTimestamp: 0,
        dedupeByContent: true,
        computeChecksums: true,
        includeCsvCatalog: true,
        maxVolumeBytes,
      };
    case 'favorites':
      return {
        preset: 'favorites',
        includeVideos: true,
        includeThumbs: true,
        includeAvatars: false,
        favoritesOnlyVideos: true,
        skipRedundantThumbs: true,
        sinceTimestamp: 0,
        dedupeByContent: true,
        computeChecksums: true,
        includeCsvCatalog: true,
        maxVolumeBytes,
      };
    case 'incremental':
      return {
        preset: 'incremental',
        includeVideos: true,
        includeThumbs: true,
        includeAvatars: false,
        favoritesOnlyVideos: false,
        skipRedundantThumbs: true,
        sinceTimestamp: lastBackupAt || 0,
        dedupeByContent: true,
        computeChecksums: true,
        includeCsvCatalog: true,
        maxVolumeBytes,
      };
    case 'full':
    default:
      return {
        preset: 'full',
        includeVideos: true,
        includeThumbs: true,
        includeAvatars: true,
        favoritesOnlyVideos: false,
        skipRedundantThumbs: false,
        sinceTimestamp: 0,
        dedupeByContent: true,
        computeChecksums: true,
        includeCsvCatalog: true,
        maxVolumeBytes,
      };
  }
}

export function filterMediaItemsForBackup(
  mediaItems: FullBackupMediaMetaInput[],
  scope: FullBackupScopeOptions = {},
  favoritePostIds?: Set<string>
): FullBackupMediaMetaInput[] {
  const includeVideos = scope.includeVideos !== false;
  const includeThumbs = scope.includeThumbs !== false;
  const includeAvatars = scope.includeAvatars !== false;
  const favoritesOnlyVideos = Boolean(scope.favoritesOnlyVideos);
  const skipRedundantThumbs = Boolean(scope.skipRedundantThumbs);
  const sinceTimestamp = scope.sinceTimestamp && scope.sinceTimestamp > 0 ? scope.sinceTimestamp : 0;

  // Build set of base post IDs that will have their full primary media included
  const includedFullImagePostIds = new Set<string>();
  const includedVideoPostIds = new Set<string>();
  if (skipRedundantThumbs) {
    for (const item of mediaItems) {
      if (sinceTimestamp && (item.createdAt || 0) <= sinceTimestamp) continue;
      const folder = classifyMediaArchiveFolder(item.key, item.mediaKind);
      if (folder === 'posts' && item.mediaKind === 'image' && item.byteSize > 0) {
        includedFullImagePostIds.add(item.key);
      } else if (folder === 'reels' && item.mediaKind === 'video' && includeVideos && item.byteSize > 0) {
        if (!favoritesOnlyVideos || item.pinned || favoritePostIds?.has(item.key)) {
          includedVideoPostIds.add(item.key);
        }
      }
    }
  }

  return mediaItems.filter(item => {
    if (sinceTimestamp && (item.createdAt || 0) <= sinceTimestamp) return false;
    const folder = classifyMediaArchiveFolder(item.key, item.mediaKind);
    if (folder === 'avatars' && !includeAvatars) return false;
    if (folder === 'thumbnails') {
      if (!includeThumbs) return false;
      if (skipRedundantThumbs) {
        const baseId = getBasePostIdFromMediaKey(item.key);
        if (includedFullImagePostIds.has(baseId) || includedVideoPostIds.has(baseId)) {
          return false;
        }
      }
    }
    if (item.mediaKind === 'video') {
      if (!includeVideos) return false;
      if (favoritesOnlyVideos) {
        const baseId = getBasePostIdFromMediaKey(item.key);
        if (!item.pinned && !favoritePostIds?.has(baseId)) return false;
      }
    }
    return true;
  });
}

export function computeBackupSizeEstimate(
  mediaItems: FullBackupMediaMetaInput[],
  scope: FullBackupScopeOptions = {},
  favoritePostIds?: Set<string>
): BackupSizeEstimate {
  const filtered = filterMediaItemsForBackup(mediaItems, scope, favoritePostIds);
  const est: BackupSizeEstimate = {
    photoCount: 0,
    photoBytes: 0,
    videoCount: 0,
    videoBytes: 0,
    thumbCount: 0,
    thumbBytes: 0,
    slideCount: 0,
    slideBytes: 0,
    avatarCount: 0,
    avatarBytes: 0,
    totalCount: 0,
    totalBytes: 0,
    estimatedVolumes: 1,
  };
  for (const item of filtered) {
    const size = Math.max(0, item.byteSize || 0);
    const folder = classifyMediaArchiveFolder(item.key, item.mediaKind);
    if (folder === 'avatars') {
      est.avatarCount += 1;
      est.avatarBytes += size;
    } else if (folder === 'thumbnails') {
      est.thumbCount += 1;
      est.thumbBytes += size;
    } else if (folder === 'slides') {
      est.slideCount += 1;
      est.slideBytes += size;
    } else if (item.mediaKind === 'video') {
      est.videoCount += 1;
      est.videoBytes += size;
    } else {
      est.photoCount += 1;
      est.photoBytes += size;
    }
    est.totalCount += 1;
    est.totalBytes += size;
  }
  const maxVol = scope.maxVolumeBytes;
  if (maxVol && maxVol > 0 && est.totalBytes > maxVol) {
    est.estimatedVolumes = partitionItemsIntoVolumes(filtered, maxVol).length;
  }
  return est;
}

function partitionItemsIntoVolumes(
  items: FullBackupMediaMetaInput[],
  maxVolumeBytes: number
): FullBackupMediaMetaInput[][] {
  if (!maxVolumeBytes || maxVolumeBytes <= 0 || items.length === 0) {
    return [items];
  }
  const volumes: FullBackupMediaMetaInput[][] = [];
  let current: FullBackupMediaMetaInput[] = [];
  let currentBytes = 0;

  for (const item of items) {
    const size = Math.max(0, item.byteSize || 0);
    if (current.length > 0 && currentBytes + size > maxVolumeBytes) {
      volumes.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(item);
    currentBytes += size;
  }
  if (current.length > 0) volumes.push(current);
  return volumes;
}

export function summarizeBackupManifest(
  manifest: BackupMediaManifestItem[]
): BackupManifestSummary {
  const base = computeBackupSizeEstimate(manifest);
  let checksumCount = 0;
  for (const item of manifest) {
    if (item.sha256 && /^[a-f0-9]{64}$/i.test(item.sha256)) {
      checksumCount += 1;
    }
  }
  return {
    ...base,
    hasChecksums: checksumCount > 0,
    checksumCount,
  };
}

export function mimeTypeToExtension(mimeType: string, mediaKind: 'image' | 'video'): string {
  const base = (mimeType || '').toLowerCase().split(';')[0].trim();
  switch (base) {
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/gif':
      return 'gif';
    case 'image/avif':
      return 'avif';
    case 'image/heic':
    case 'image/heif':
      return 'heic';
    case 'video/mp4':
      return 'mp4';
    case 'video/webm':
      return 'webm';
    case 'video/quicktime':
      return 'mov';
    case 'video/x-m4v':
      return 'm4v';
    default:
      return mediaKind === 'video' ? 'mp4' : 'jpg';
  }
}

/**
 * Accepts both the legacy flat `media/<file>` layout and the organized
 * single-level `media/<posts|reels|thumbnails|slides|avatars>/<file>` layout.
 * Strictly rejects path traversal, backslashes, null bytes, and deeper nesting.
 */
export function isSafeMediaArchivePath(entryPath: string): boolean {
  if (!entryPath || !entryPath.startsWith('media/')) return false;
  if (entryPath.includes('..') || entryPath.includes('\\') || entryPath.includes('\0')) return false;
  const rel = entryPath.slice('media/'.length);
  const parts = rel.split('/');
  if (parts.length === 1) {
    return parts[0].length > 0;
  }
  if (parts.length === 2) {
    return ALLOWED_MEDIA_FOLDERS.has(parts[0]) && parts[1].length > 0;
  }
  return false;
}

function buildSafeMediaPath(
  key: string,
  mimeType: string,
  mediaKind: 'image' | 'video',
  usedPaths: Set<string>
): string {
  const folder = classifyMediaArchiveFolder(key, mediaKind);
  const ext = mimeTypeToExtension(mimeType, mediaKind);
  const safeBase =
    key
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/\.{2,}/g, '_')
      .slice(0, 120) || 'media';
  let candidate = `media/${folder}/${safeBase}.${ext}`;
  let counter = 1;
  while (usedPaths.has(candidate)) {
    candidate = `media/${folder}/${safeBase}_${counter++}.${ext}`;
  }
  usedPaths.add(candidate);
  return candidate;
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string | undefined> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return undefined;
    // Copy to a fresh ArrayBuffer so SharedArrayBuffer / offset views are accepted everywhere
    const buf = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.slice().buffer;
    const digest = await subtle.digest('SHA-256', buf as ArrayBuffer);
    const arr = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < arr.length; i++) {
      hex += arr[i].toString(16).padStart(2, '0');
    }
    return hex;
  } catch {
    return undefined;
  }
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  if (chunks.length === 1) return chunks[0];
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function escapeCsvCell(value: string): string {
  return `"${String(value ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '""')}"`;
}

function buildReadmeText(
  postCount: number,
  collectionCount: number,
  summary: BackupManifestSummary,
  exportedAtIso: string,
  volumeInfo?: { index: number; total: number; dedupedCount: number }
): string {
  const volLine =
    volumeInfo && volumeInfo.total > 1
      ? [`Volume:      Part ${volumeInfo.index} of ${volumeInfo.total} (each part is independently restorable)`]
      : [];
  const dedupeLine =
    volumeInfo && volumeInfo.dedupedCount > 0
      ? [`Dedupe:      ${volumeInfo.dedupedCount} duplicate media references shared inside archive`]
      : [];
  return [
    'InstaSorter Full Library Backup (Unencrypted)',
    '=============================================',
    '',
    `Exported:    ${exportedAtIso}`,
    ...volLine,
    `Posts:       ${postCount}`,
    `Collections: ${collectionCount}`,
    `Media files: ${summary.totalCount} (${summary.photoCount} photos, ${summary.videoCount} videos, ${summary.thumbCount} thumbnails/posters, ${summary.slideCount} carousel slides, ${summary.avatarCount} avatars)`,
    ...dedupeLine,
    `Checksums:   ${summary.hasChecksums ? `${summary.checksumCount} SHA-256 verified entries` : 'None'}`,
    'Encrypted:   No (standard unencrypted ZIP archive)',
    '',
    'Contents:',
    '- metadata.json     : Full backup data (posts, captions, tags, notes, collections,',
    '                      smart collections, creator notes, auto-tag rules, media index).',
    '- catalog.csv       : Human-readable spreadsheet of all backed-up posts.',
    '- media/posts/      : Saved full-resolution photos.',
    '- media/reels/      : Saved full MP4/WebM Reels and videos.',
    '- media/thumbnails/ : Lightweight grid thumbnails and video posters.',
    '- media/slides/     : Additional carousel slide images and videos.',
    '- media/avatars/    : Cached creator profile photos.',
    '',
    'How to restore:',
    '1. Open InstaSorter -> Settings -> Storage -> Backup & Restore.',
    '2. Click "Restore Backup (.zip / .json)" or drag & drop this .zip file onto the card.',
    '3. Review differences and optionally verify SHA-256 checksums, then merge or replace.',
    '4. For multi-volume backups, restore each part in any order using "Merge into library".',
    '',
    'Because this archive is not encrypted, you can also unzip it anytime to browse',
    'your saved photos, videos, catalog.csv, and metadata.json directly on any device.',
    '',
  ].join('\n');
}

export function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function packSingleVolumeZip(params: {
  posts: Post[];
  collections: Collection[];
  smartCollections?: SmartCollection[];
  creatorProfiles?: Record<string, CreatorMeta>;
  autoRules?: AutoTagRule[];
  volumeItems: FullBackupMediaMetaInput[];
  readMediaBlob: (key: string) => Promise<Blob | null>;
  resolvedScope: FullBackupScopeOptions;
  volumeIndex: number;
  volumeTotal: number;
  globalOffset: number;
  globalTotal: number;
  globalBytesStart: number;
  onProgress?: (progress: FullBackupProgress) => void;
  signal?: AbortSignal;
}): Promise<Omit<CreateFullBackupResult, 'volumeCount'>> {
  const {
    posts,
    collections,
    smartCollections,
    creatorProfiles,
    autoRules,
    volumeItems,
    readMediaBlob,
    resolvedScope,
    volumeIndex,
    volumeTotal,
    globalOffset,
    globalTotal,
    globalBytesStart,
    onProgress,
    signal,
  } = params;

  const chunks: Uint8Array[] = [];
  let zipError: unknown = null;
  let archiveBytes = 0;

  const zip = new Zip((err, data) => {
    if (err) {
      zipError = err;
      return;
    }
    if (data && data.byteLength > 0) {
      chunks.push(data);
      archiveBytes += data.byteLength;
    }
  });

  const usedPaths = new Set<string>();
  const shaToPath = new Map<string, string>();
  const manifest: BackupMediaManifestItem[] = [];
  const shouldDedupe = resolvedScope.dedupeByContent !== false;
  const shouldHash = Boolean(resolvedScope.computeChecksums || shouldDedupe);

  let mediaBytes = 0;
  let skippedMediaCount = 0;
  let dedupedCount = 0;
  let dedupedBytesSaved = 0;
  let checksumCount = 0;

  for (let i = 0; i < volumeItems.length; i++) {
    throwIfAborted(signal);
    if (zipError) throw zipError;

    const item = volumeItems[i];
    try {
      const blob = await readMediaBlob(item.key);
      if (!blob || blob.size === 0) {
        skippedMediaCount += 1;
      } else {
        const arrayBuf = await blob.arrayBuffer();
        const bytes = new Uint8Array(arrayBuf);
        const rawMime = item.mimeType || blob.type || '';
        const mimeType =
          rawMime && !rawMime.includes('octet-stream')
            ? rawMime
            : item.mediaKind === 'video'
            ? 'video/mp4'
            : 'image/jpeg';

        const sha256 = shouldHash ? await computeSha256Hex(bytes) : undefined;
        if (sha256 && resolvedScope.computeChecksums) checksumCount += 1;

        const existingPath = shouldDedupe && sha256 ? shaToPath.get(sha256) : undefined;
        if (existingPath) {
          // Content-addressable deduplication: reuse existing archive entry without duplicating bytes
          manifest.push({
            key: item.key,
            path: existingPath,
            mimeType,
            mediaKind: item.mediaKind,
            byteSize: bytes.byteLength,
            pinned: item.pinned,
            createdAt: item.createdAt,
            lastAccessedAt: item.lastAccessedAt,
            ...(sha256 && resolvedScope.computeChecksums ? { sha256 } : {}),
          });
          dedupedCount += 1;
          dedupedBytesSaved += bytes.byteLength;
        } else {
          const archivePath = buildSafeMediaPath(item.key, mimeType, item.mediaKind, usedPaths);
          if (shouldDedupe && sha256) {
            shaToPath.set(sha256, archivePath);
          }
          // STORE (uncompressed) for already-compressed images/videos: ~20x faster than DEFLATE
          const entry = new ZipPassThrough(archivePath);
          zip.add(entry);
          entry.push(bytes, true);

          manifest.push({
            key: item.key,
            path: archivePath,
            mimeType,
            mediaKind: item.mediaKind,
            byteSize: bytes.byteLength,
            pinned: item.pinned,
            createdAt: item.createdAt,
            lastAccessedAt: item.lastAccessedAt,
            ...(sha256 && resolvedScope.computeChecksums ? { sha256 } : {}),
          });
          mediaBytes += bytes.byteLength;
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      skippedMediaCount += 1;
    }

    if ((i + 1) % 4 === 0 || i === volumeItems.length - 1) {
      onProgress?.({
        phase: 'packing',
        current: globalOffset + i + 1,
        total: globalTotal,
        bytesProcessed: globalBytesStart + mediaBytes,
        volumeIndex,
        volumeTotal,
      });
      await yieldToEventLoop();
    }
  }

  throwIfAborted(signal);
  if (zipError) throw zipError;

  const exportedAt = new Date().toISOString();
  const payloadObj: BackupPayload = {
    exportedAt,
    version: 3,
    encrypted: false,
    collections,
    posts,
    ...(smartCollections ? { smartCollections } : {}),
    ...(creatorProfiles ? { creatorProfiles } : {}),
    ...(autoRules ? { autoRules } : {}),
    mediaManifest: manifest,
  };

  const metadataBytes = strToU8(
    posts.length > 2000 ? JSON.stringify(payloadObj) : JSON.stringify(payloadObj, null, 2)
  );
  const metadataEntry = new ZipDeflate('metadata.json', { level: 6 });
  zip.add(metadataEntry);
  metadataEntry.push(metadataBytes, true);

  if (resolvedScope.includeCsvCatalog) {
    const csvEntry = new ZipDeflate('catalog.csv', { level: 6 });
    zip.add(csvEntry);
    const colMap = new Map(collections.map(c => [c.id, c.name]));
    const headers = [
      'ID',
      'URL',
      'Creator',
      'Type',
      'Media Status',
      'Favorite',
      'Collections',
      'Tags',
      'Caption',
      'Notes',
      'Saved Date',
    ];
    csvEntry.push(strToU8(headers.map(escapeCsvCell).join(',')), posts.length === 0);
    const CSV_CHUNK = 500;
    for (let i = 0; i < posts.length; i += CSV_CHUNK) {
      throwIfAborted(signal);
      const end = Math.min(posts.length, i + CSV_CHUNK);
      const lines: string[] = [];
      for (let j = i; j < end; j++) {
        const p = posts[j];
        const cols = (p.collectionIds || []).map(id => colMap.get(id) || '').filter(Boolean).join('; ');
        const row = [
          p.id,
          p.postUrl,
          p.creatorUsername || '',
          p.isReel ? 'reel' : p.mediaType,
          p.mediaStatus || '',
          p.isFavorite ? 'yes' : 'no',
          cols,
          (p.tags || []).join('; '),
          p.caption || '',
          p.notes || '',
          new Date(p.importedAt || p.createdAt).toISOString().slice(0, 10),
        ];
        lines.push('\n' + row.map(escapeCsvCell).join(','));
      }
      csvEntry.push(strToU8(lines.join('')), end >= posts.length);
      if (end < posts.length) {
        await yieldToEventLoop();
      }
    }
  }

  const summary = summarizeBackupManifest(manifest);
  const readmeEntry = new ZipDeflate('README.txt', { level: 6 });
  zip.add(readmeEntry);
  readmeEntry.push(
    strToU8(
      buildReadmeText(posts.length, collections.length, summary, exportedAt, {
        index: volumeIndex,
        total: volumeTotal,
        dedupedCount,
      })
    ),
    true
  );

  zip.end();
  if (zipError) throw zipError;

  const blob = new Blob(chunks as BlobPart[], { type: 'application/zip' });
  chunks.length = 0;

  return {
    blob,
    postCount: posts.length,
    mediaCount: manifest.length,
    skippedMediaCount,
    dedupedCount,
    dedupedBytesSaved,
    mediaBytes,
    archiveBytes: blob.size || archiveBytes,
    manifest,
    checksumCount,
  };
}

/**
 * Packs posts, collections, rules, smart collections, creator notes, catalog.csv,
 * and all matching cached media blobs into a single unencrypted organized .zip archive.
 * Media files are stored without re-compression (STORE / level 0) for speed and low CPU usage;
 * identical blobs are deduplicated by SHA-256 hash when dedupeByContent is enabled.
 */
export async function createFullBackupZip(
  options: CreateFullBackupOptions
): Promise<CreateFullBackupResult> {
  const {
    posts,
    collections,
    smartCollections,
    creatorProfiles,
    autoRules,
    mediaItems,
    favoritePostIds,
    readMediaBlob,
    scope,
    onProgress,
    signal,
  } = options;

  throwIfAborted(signal);

  const resolvedScope = { ...DEFAULT_FULL_BACKUP_SCOPE, ...(scope || {}) };
  const selectedItems = filterMediaItemsForBackup(mediaItems, resolvedScope, favoritePostIds);

  onProgress?.({
    phase: 'packing',
    current: 0,
    total: selectedItems.length,
    bytesProcessed: 0,
    volumeIndex: 1,
    volumeTotal: 1,
  });

  const result = await packSingleVolumeZip({
    posts,
    collections,
    smartCollections,
    creatorProfiles,
    autoRules,
    volumeItems: selectedItems,
    readMediaBlob,
    resolvedScope,
    volumeIndex: 1,
    volumeTotal: 1,
    globalOffset: 0,
    globalTotal: selectedItems.length,
    globalBytesStart: 0,
    onProgress,
    signal,
  });

  onProgress?.({
    phase: 'done',
    current: selectedItems.length,
    total: selectedItems.length,
    bytesProcessed: result.mediaBytes,
    volumeIndex: 1,
    volumeTotal: 1,
  });

  return {
    ...result,
    volumeCount: 1,
  };
}

/**
 * Exports large libraries (10,000+ posts / multi-GB media) as bounded, self-contained
 * ZIP volumes. Each volume is handed off to `onVolumeReady` and immediately freed from
 * RAM before packing the next volume so the browser tab never runs out of memory.
 */
export async function createSplitFullBackupZips(
  options: CreateSplitFullBackupOptions
): Promise<CreateSplitFullBackupResult> {
  const {
    posts,
    collections,
    smartCollections,
    creatorProfiles,
    autoRules,
    mediaItems,
    favoritePostIds,
    readMediaBlob,
    scope,
    onProgress,
    signal,
    baseFilename,
    onVolumeReady,
  } = options;

  throwIfAborted(signal);

  const resolvedScope = { ...DEFAULT_FULL_BACKUP_SCOPE, ...(scope || {}) };
  const selectedItems = filterMediaItemsForBackup(mediaItems, resolvedScope, favoritePostIds);
  const maxVolumeBytes =
    resolvedScope.maxVolumeBytes !== undefined
      ? resolvedScope.maxVolumeBytes
      : DEFAULT_SPLIT_VOLUME_BYTES;

  const volumes = partitionItemsIntoVolumes(selectedItems, maxVolumeBytes);
  const volumeTotal = Math.max(1, volumes.length);
  const filenames: string[] = [];

  let globalOffset = 0;
  let totalMediaCount = 0;
  let totalSkipped = 0;
  let totalDeduped = 0;
  let totalDedupedSaved = 0;
  let totalMediaBytes = 0;
  let totalArchiveBytes = 0;
  let totalChecksums = 0;

  for (let v = 0; v < volumeTotal; v++) {
    throwIfAborted(signal);
    const volumeItems = volumes[v] || [];
    const volumeIndex = v + 1;

    onProgress?.({
      phase: 'packing',
      current: globalOffset,
      total: selectedItems.length,
      bytesProcessed: totalMediaBytes,
      volumeIndex,
      volumeTotal,
    });

    const volResult = await packSingleVolumeZip({
      posts,
      collections,
      smartCollections,
      creatorProfiles,
      autoRules,
      volumeItems,
      readMediaBlob,
      resolvedScope,
      volumeIndex,
      volumeTotal,
      globalOffset,
      globalTotal: selectedItems.length,
      globalBytesStart: totalMediaBytes,
      onProgress,
      signal,
    });

    const filename =
      volumeTotal > 1
        ? `${baseFilename}_part${volumeIndex}of${volumeTotal}.zip`
        : `${baseFilename}.zip`;
    filenames.push(filename);

    await onVolumeReady(volResult.blob, volumeIndex, volumeTotal, filename);

    globalOffset += volumeItems.length;
    totalMediaCount += volResult.mediaCount;
    totalSkipped += volResult.skippedMediaCount;
    totalDeduped += volResult.dedupedCount;
    totalDedupedSaved += volResult.dedupedBytesSaved;
    totalMediaBytes += volResult.mediaBytes;
    totalArchiveBytes += volResult.archiveBytes;
    totalChecksums += volResult.checksumCount;

    if (v < volumeTotal - 1) {
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }

  onProgress?.({
    phase: 'done',
    current: selectedItems.length,
    total: selectedItems.length,
    bytesProcessed: totalMediaBytes,
    volumeIndex: volumeTotal,
    volumeTotal,
  });

  return {
    postCount: posts.length,
    mediaCount: totalMediaCount,
    skippedMediaCount: totalSkipped,
    dedupedCount: totalDeduped,
    dedupedBytesSaved: totalDedupedSaved,
    mediaBytes: totalMediaBytes,
    archiveBytes: totalArchiveBytes,
    checksumCount: totalChecksums,
    volumeCount: volumeTotal,
    filenames,
  };
}

/**
 * Streams a Blob/File through an fflate Unzip instance in bounded slices so huge backups
 * never require loading the entire archive into RAM at once.
 */
async function feedBlobToUnzip(
  file: Blob,
  unzip: Unzip,
  options?: {
    onChunkRead?: (bytesRead: number) => void;
    signal?: AbortSignal;
  }
): Promise<void> {
  const totalSize = file.size;
  let offset = 0;

  while (offset < totalSize) {
    throwIfAborted(options?.signal);
    const end = Math.min(totalSize, offset + STREAM_CHUNK_SIZE);
    const sliceBuf = await file.slice(offset, end).arrayBuffer();
    const isFinal = end >= totalSize;
    unzip.push(new Uint8Array(sliceBuf), isFinal);
    offset = end;
    options?.onChunkRead?.(offset);
    if (!isFinal) {
      await yieldToEventLoop();
    }
  }
  if (totalSize === 0) {
    unzip.push(new Uint8Array(0), true);
  }
}

/**
 * Fast streaming inspection of an unencrypted full backup .zip.
 * Extracts and validates only metadata.json while skipping media payloads.
 */
export async function inspectFullBackupZip(
  file: Blob,
  signal?: AbortSignal
): Promise<InspectFullBackupResult | null> {
  let metadataChunks: Uint8Array[] | null = null;
  let metadataBytes = 0;
  let metadataComplete = false;
  let foundMetadata = false;
  let unzipError: unknown = null;

  const unzip = new Unzip(stream => {
    if (stream.name !== 'metadata.json') {
      return;
    }
    foundMetadata = true;
    const chunks: Uint8Array[] = [];
    stream.ondata = (err, chunk, final) => {
      if (err) {
        unzipError = err;
        return;
      }
      if (chunk && chunk.byteLength > 0) {
        metadataBytes += chunk.byteLength;
        if (metadataBytes > MAX_METADATA_JSON_BYTES) {
          unzipError = new Error('Backup metadata.json exceeds maximum allowed size.');
          return;
        }
        chunks.push(chunk);
      }
      if (final) {
        metadataChunks = chunks;
        metadataComplete = true;
      }
    };
    stream.start();
  });
  unzip.register(UnzipPassThrough);
  unzip.register(UnzipInflate);

  try {
    await feedBlobToUnzip(file, unzip, { signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return null;
  }

  if (unzipError || !foundMetadata || !metadataComplete || !metadataChunks) {
    return null;
  }

  const rawJson = strFromU8(concatChunks(metadataChunks));
  const payload = parseBackupJson(rawJson);
  if (!payload) return null;

  const manifest = payload.mediaManifest || [];
  const summary = summarizeBackupManifest(manifest);

  return {
    payload,
    mediaCount: summary.totalCount,
    mediaTotalBytes: summary.totalBytes,
    summary,
  };
}

/**
 * Streams media files out of an unencrypted full backup .zip and writes each matching
 * entry through writeMediaBlob one at a time (keeping peak memory bounded).
 * When verifyIntegrity is enabled and a manifest entry includes a sha256 checksum,
 * verifies the bytes before saving and skips corrupted files cleanly.
 */
export async function restoreMediaFromFullBackupZip(
  file: Blob,
  options: RestoreFullBackupMediaOptions
): Promise<RestoreFullBackupMediaResult> {
  const { manifest, writeMediaBlob, shouldRestoreKey, verifyIntegrity = true, onProgress, signal } = options;

  const manifestByPath = new Map<string, BackupMediaManifestItem[]>();
  let totalToRestore = 0;
  for (const item of manifest) {
    if (!isSafeMediaArchivePath(item.path)) continue;
    if (shouldRestoreKey && !shouldRestoreKey(item)) continue;
    const list = manifestByPath.get(item.path);
    if (list) list.push(item);
    else manifestByPath.set(item.path, [item]);
    totalToRestore += 1;
  }

  const restoredKeys = new Set<string>();
  const corruptedKeys: string[] = [];
  let restoredCount = 0;
  let skippedCount = Math.max(0, manifest.length - totalToRestore);
  let failedCount = 0;
  let corruptedCount = 0;
  let verifiedCount = 0;
  let restoredBytes = 0;

  if (totalToRestore === 0) {
    onProgress?.({
      phase: 'done',
      current: 0,
      total: 0,
      bytesProcessed: 0,
    });
    return {
      restoredCount,
      skippedCount,
      failedCount,
      corruptedCount,
      corruptedKeys,
      verifiedCount,
      restoredBytes,
      restoredKeys,
    };
  }

  const pendingWrites: Array<() => Promise<void>> = [];
  let completed = 0;
  let activeWriteError: unknown = null;

  const unzip = new Unzip(stream => {
    const metas = manifestByPath.get(stream.name);
    if (!metas || metas.length === 0) return;

    const chunks: Uint8Array[] = [];
    let collectedBytes = 0;
    let failed = false;

    stream.ondata = (err, chunk, final) => {
      if (err) {
        failed = true;
        return;
      }
      if (chunk && chunk.byteLength > 0) {
        chunks.push(chunk);
        collectedBytes += chunk.byteLength;
      }
      if (final) {
        const entryChunks = chunks.slice();
        chunks.length = 0;
        pendingWrites.push(async () => {
          if (failed || collectedBytes === 0) {
            failedCount += metas.length;
            completed += metas.length;
            onProgress?.({
              phase: verifyIntegrity ? 'verifying' : 'restoring',
              current: completed,
              total: totalToRestore,
              bytesProcessed: restoredBytes,
            });
            return;
          }
          try {
            const expectedSha = metas.find(m => m.sha256)?.sha256;
            if (verifyIntegrity && expectedSha) {
              const mergedBytes = concatChunks(entryChunks);
              const actualHash = await computeSha256Hex(mergedBytes);
              if (actualHash && actualHash.toLowerCase() !== expectedSha.toLowerCase()) {
                corruptedCount += metas.length;
                for (const m of metas) corruptedKeys.push(m.key);
                completed += metas.length;
                onProgress?.({
                  phase: 'verifying',
                  current: completed,
                  total: totalToRestore,
                  bytesProcessed: restoredBytes,
                });
                return;
              }
              if (actualHash) {
                verifiedCount += metas.length;
              }
            }
            // Restore one ZIP entry to every manifest key referencing it (supports SHA-256 deduplication)
            for (const meta of metas) {
              try {
                const blob = new Blob(entryChunks as BlobPart[], { type: meta.mimeType });
                const ok = await writeMediaBlob({
                  postId: meta.key,
                  blob,
                  mimeType: meta.mimeType,
                  mediaKind: meta.mediaKind,
                  byteSize: blob.size,
                  lastAccessedAt: meta.lastAccessedAt || Date.now(),
                  createdAt: meta.createdAt || Date.now(),
                  pinned: Boolean(meta.pinned),
                });
                if (ok) {
                  restoredCount += 1;
                  restoredBytes += blob.size;
                  restoredKeys.add(meta.key);
                } else {
                  failedCount += 1;
                }
              } catch (innerErr) {
                if (innerErr instanceof DOMException && innerErr.name === 'AbortError') {
                  activeWriteError = innerErr;
                  break;
                }
                failedCount += 1;
              } finally {
                completed += 1;
                if (completed % 4 === 0 || completed === totalToRestore) {
                  onProgress?.({
                    phase: verifyIntegrity && expectedSha ? 'verifying' : 'restoring',
                    current: completed,
                    total: totalToRestore,
                    bytesProcessed: restoredBytes,
                  });
                }
              }
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              activeWriteError = err;
            } else {
              failedCount += metas.length;
              completed += metas.length;
            }
          }
        });
      }
    };
    stream.start();
  });
  unzip.register(UnzipPassThrough);
  unzip.register(UnzipInflate);

  onProgress?.({
    phase: 'restoring',
    current: 0,
    total: totalToRestore,
    bytesProcessed: 0,
  });

  // Drain completed entries after each 1 MB slice so decoded media buffers never pile up in RAM
  const totalSize = file.size;
  let offset = 0;
  while (offset < totalSize) {
    throwIfAborted(signal);
    const end = Math.min(totalSize, offset + STREAM_CHUNK_SIZE);
    const sliceBuf = await file.slice(offset, end).arrayBuffer();
    const isFinal = end >= totalSize;
    unzip.push(new Uint8Array(sliceBuf), isFinal);

    while (pendingWrites.length > 0) {
      throwIfAborted(signal);
      const task = pendingWrites.shift()!;
      await task();
      if (activeWriteError) throw activeWriteError;
    }

    offset = end;
    if (!isFinal) {
      await yieldToEventLoop();
    }
  }

  while (pendingWrites.length > 0) {
    throwIfAborted(signal);
    const task = pendingWrites.shift()!;
    await task();
    if (activeWriteError) throw activeWriteError;
  }

  onProgress?.({
    phase: 'done',
    current: totalToRestore,
    total: totalToRestore,
    bytesProcessed: restoredBytes,
  });

  return {
    restoredCount,
    skippedCount,
    failedCount,
    corruptedCount,
    corruptedKeys,
    verifiedCount,
    restoredBytes,
    restoredKeys,
  };
}
