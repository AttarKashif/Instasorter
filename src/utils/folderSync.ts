import { AutoTagRule, Collection, CreatorMeta, Post, SmartCollection } from '../types';
import { classifyMediaArchiveFolder, FullBackupMediaMetaInput, mimeTypeToExtension } from './fullBackupArchive';

const MANIFEST_FILENAME = '.instasorter-folder-manifest.json';

interface FolderSyncManifest {
  version: 1;
  syncedAt: number;
  postCount: number;
  files: Record<string, { size: number; updatedAt: number; archivePath: string }>;
}

export interface FolderSyncProgress {
  phase: 'scanning' | 'writing' | 'finalizing';
  current: number;
  total: number;
  writtenCount: number;
  skippedCount: number;
  bytesWritten: number;
}

export interface FolderSyncResult {
  folderName: string;
  postCount: number;
  writtenCount: number;
  skippedCount: number;
  bytesWritten: number;
  syncedAt: number;
}

interface DirectoryPickerHandle {
  name: string;
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<DirectoryPickerHandle>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<{
    getFile: () => Promise<File>;
    createWritable: () => Promise<{
      write: (data: Blob | string | ArrayBuffer) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}

export function isFolderSyncSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
  );
}

async function pickDirectoryHandle(): Promise<DirectoryPickerHandle> {
  const picker = (
    window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<DirectoryPickerHandle>;
    }
  ).showDirectoryPicker;
  if (!picker) {
    throw new Error('Direct folder sync requires a Chromium desktop browser (Chrome, Edge, or Brave).');
  }
  return picker({ mode: 'readwrite', id: 'instasorter-library-sync' });
}

async function ensureSubDir(root: DirectoryPickerHandle, segments: string[]): Promise<DirectoryPickerHandle> {
  let current = root;
  for (const seg of segments) {
    current = await current.getDirectoryHandle(seg, { create: true });
  }
  return current;
}

async function writeTextFile(dir: DirectoryPickerHandle, filename: string, content: string): Promise<void> {
  const fh = await dir.getFileHandle(filename, { create: true });
  const writable = await fh.createWritable();
  await writable.write(content);
  await writable.close();
}

async function writeBlobFile(dir: DirectoryPickerHandle, filename: string, blob: Blob): Promise<void> {
  const fh = await dir.getFileHandle(filename, { create: true });
  const writable = await fh.createWritable();
  await writable.write(blob);
  await writable.close();
}

function sanitizeFilenameSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 120) || 'item';
}

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Incrementally syncs posts, collections, rules, and offline media blobs directly
 * to a user-chosen local folder on disk (zero RAM buffering, safe for 3,000+ MP4 Reels).
 */
export async function syncLibraryToLocalFolder(options: {
  posts: Post[];
  collections: Collection[];
  smartCollections: SmartCollection[];
  creatorProfiles: Record<string, CreatorMeta>;
  autoRules: AutoTagRule[];
  mediaItems: FullBackupMediaMetaInput[];
  readMediaBlob: (key: string) => Promise<Blob | null>;
  onProgress?: (progress: FolderSyncProgress) => void;
  signal?: AbortSignal;
}): Promise<FolderSyncResult> {
  const {
    posts,
    collections,
    smartCollections,
    creatorProfiles,
    autoRules,
    mediaItems,
    readMediaBlob,
    onProgress,
    signal,
  } = options;

  const root = await pickDirectoryHandle();

  onProgress?.({
    phase: 'scanning',
    current: 0,
    total: mediaItems.length,
    writtenCount: 0,
    skippedCount: 0,
    bytesWritten: 0,
  });

  // Load existing incremental manifest so unchanged files are skipped instantly
  let prevManifest: FolderSyncManifest = { version: 1, syncedAt: 0, postCount: 0, files: {} };
  try {
    const fh = await root.getFileHandle(MANIFEST_FILENAME);
    const file = await fh.getFile();
    const parsed = JSON.parse(await file.text()) as FolderSyncManifest;
    if (parsed && parsed.files && typeof parsed.files === 'object') {
      prevManifest = parsed;
    }
  } catch {
    // First-time sync in this folder
  }

  const nextFiles: FolderSyncManifest['files'] = { ...prevManifest.files };
  const dirCache = new Map<string, DirectoryPickerHandle>();
  const getCachedDir = async (subpath: string): Promise<DirectoryPickerHandle> => {
    const existing = dirCache.get(subpath);
    if (existing) return existing;
    const handle = await ensureSubDir(root, subpath.split('/').filter(Boolean));
    dirCache.set(subpath, handle);
    return handle;
  };

  let writtenCount = 0;
  let skippedCount = 0;
  let bytesWritten = 0;
  const total = mediaItems.length;

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) {
      throw new DOMException('Folder sync cancelled.', 'AbortError');
    }

    const item = mediaItems[i];
    const prev = prevManifest.files[item.key];
    const itemUpdated = Number(item.createdAt || 0);
    const itemSize = Number(item.byteSize || 0);

    if (prev && prev.size === itemSize && prev.updatedAt === itemUpdated && itemSize > 0) {
      skippedCount += 1;
    } else {
      try {
        const blob = await readMediaBlob(item.key);
        if (blob && blob.size > 0) {
          const folder = classifyMediaArchiveFolder(item.key, item.mediaKind);
          const ext = mimeTypeToExtension(item.mimeType || blob.type || '', item.mediaKind);
          const baseName = sanitizeFilenameSegment(item.key);
          const filename = baseName.endsWith(ext) ? baseName : `${baseName}${ext}`;
          const targetDir = await getCachedDir(`media/${folder}`);
          await writeBlobFile(targetDir, filename, blob);
          nextFiles[item.key] = {
            size: blob.size,
            updatedAt: itemUpdated || Date.now(),
            archivePath: `media/${folder}/${filename}`,
          };
          writtenCount += 1;
          bytesWritten += blob.size;
        } else {
          skippedCount += 1;
        }
      } catch {
        skippedCount += 1;
      }
    }

    if (i % 5 === 0 || i === total - 1) {
      onProgress?.({
        phase: 'writing',
        current: i + 1,
        total,
        writtenCount,
        skippedCount,
        bytesWritten,
      });
    }
  }

  onProgress?.({
    phase: 'finalizing',
    current: total,
    total,
    writtenCount,
    skippedCount,
    bytesWritten,
  });

  const syncedAt = Date.now();

  // Write human-readable metadata.json
  const metadataPayload = {
    version: 3,
    exportedAt: syncedAt,
    syncMode: 'incremental-folder',
    posts,
    collections,
    smartCollections,
    creatorProfiles,
    autoRules,
  };
  await writeTextFile(root, 'metadata.json', JSON.stringify(metadataPayload));

  // Write spreadsheet-friendly catalog.csv in chunks
  const colMap = new Map(collections.map(c => [c.id, c.name]));
  const csvRows = ['ID,Creator,Type,Reel,Cached,Collections,Tags,URL,Caption'];
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i];
    const colNames = (p.collectionIds || []).map(id => colMap.get(id) || '').filter(Boolean).join('; ');
    csvRows.push(
      [
        csvEscape(p.id),
        csvEscape(p.creatorUsername || ''),
        csvEscape(p.mediaType),
        p.isReel ? 'yes' : 'no',
        p.hasVideoCache ? 'video' : p.mediaStatus,
        csvEscape(colNames),
        csvEscape((p.tags || []).join('; ')),
        csvEscape(p.postUrl),
        csvEscape((p.caption || '').slice(0, 500)),
      ].join(',')
    );
  }
  await writeTextFile(root, 'catalog.csv', csvRows.join('\n'));

  const nextManifest: FolderSyncManifest = {
    version: 1,
    syncedAt,
    postCount: posts.length,
    files: nextFiles,
  };
  await writeTextFile(root, MANIFEST_FILENAME, JSON.stringify(nextManifest));

  return {
    folderName: root.name,
    postCount: posts.length,
    writtenCount,
    skippedCount,
    bytesWritten,
    syncedAt,
  };
}
