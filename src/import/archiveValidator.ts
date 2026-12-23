import { unzipSync, Unzipped } from 'fflate';

export interface ValidatedArchiveEntry {
  path: string;
  size: number;
  bytes: Uint8Array;
}

export interface ExtractedArchive {
  jsonFiles: { path: string; text: string; size: number }[];
  mediaFiles: Map<string, { path: string; bytes: Uint8Array; mimeType: string }>;
  skippedIrrelevantCount: number;
}

const MAX_SINGLE_JSON_BYTES = 150 * 1024 * 1024; // 150 MB
const MAX_SINGLE_MEDIA_BYTES = 80 * 1024 * 1024; // 80 MB
const MAX_TOTAL_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024; // 1 GB safety cap
const MAX_ZIP_ENTRIES = 100_000;

/**
 * Checks for path traversal, absolute paths, drive letters, and null bytes.
 */
export function isSafeArchivePath(entryPath: string): boolean {
  if (!entryPath || typeof entryPath !== 'string') return false;
  if (entryPath.includes('\0')) return false;
  const normalized = entryPath.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return false;
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (seg === '..') return false;
  }
  return true;
}

export function isZipBuffer(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  // Standard ZIP signatures: PK\x03\x04 (local header), PK\x05\x06 (empty archive), PK\x07\x08
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  );
}

function getMimeTypeFromPath(filePath: string): string | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.webm')) return 'video/webm';
  return null;
}

function isRelevantSavedJson(filePath: string): boolean {
  const lower = filePath.toLowerCase().replace(/\\/g, '/');
  if (!lower.endsWith('.json')) return false;
  if (lower.includes('__macosx/')) return false;
  const base = lower.split('/').pop() || '';
  if (
    base.includes('saved') ||
    base.includes('collection') ||
    base.includes('bookmark') ||
    base.includes('instasorter') ||
    lower.includes('/saved/')
  ) {
    return true;
  }
  return false;
}

/**
 * Validates and selectively extracts Instagram ZIP exports without decompressing unrelated folders
 * and enforces path traversal + decompression-bomb limits.
 */
export function extractSafeInstagramZip(zipBytes: Uint8Array): ExtractedArchive {
  if (!isZipBuffer(zipBytes)) {
    throw new Error('Invalid ZIP archive header. Please select a valid .zip export.');
  }

  let totalBytes = 0;
  let entryCount = 0;
  let skippedIrrelevantCount = 0;

  let unzipped: Unzipped;
  try {
    unzipped = unzipSync(zipBytes, {
      filter(file) {
        entryCount += 1;
        if (entryCount > MAX_ZIP_ENTRIES) {
          throw new Error('Archive exceeds maximum supported entry count.');
        }
        if (!isSafeArchivePath(file.name)) {
          throw new Error(`Unsafe archive path detected: ${file.name}`);
        }
        // Directory entries end with /
        if (file.name.endsWith('/')) return false;

        const lower = file.name.toLowerCase();
        const isJson = lower.endsWith('.json');
        const mime = getMimeTypeFromPath(lower);

        if (!isJson && !mime) {
          skippedIrrelevantCount += 1;
          return false;
        }

        // Skip huge unrelated JSON files (e.g. inbox messages, ads) unless saved-related or small root JSON
        if (isJson && !isRelevantSavedJson(file.name)) {
          const depth = file.name.split('/').length;
          if (depth > 2 || file.originalSize > 25 * 1024 * 1024) {
            skippedIrrelevantCount += 1;
            return false;
          }
        }

        const cap = isJson ? MAX_SINGLE_JSON_BYTES : MAX_SINGLE_MEDIA_BYTES;
        if (file.originalSize > cap) {
          throw new Error(`Archive entry "${file.name}" exceeds allowed size limit.`);
        }
        totalBytes += file.originalSize || 0;
        if (totalBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
          throw new Error('Archive uncompressed size exceeds safe browser memory limit.');
        }
        return true;
      },
    });
  } catch (err: any) {
    throw new Error(err?.message || 'Failed to read ZIP archive.');
  }

  const jsonFiles: { path: string; text: string; size: number }[] = [];
  const fallbackJsonFiles: { path: string; text: string; size: number }[] = [];
  const mediaFiles = new Map<string, { path: string; bytes: Uint8Array; mimeType: string }>();
  const decoder = new TextDecoder('utf-8');

  let actualTotal = 0;
  for (const [entryPath, bytes] of Object.entries(unzipped)) {
    if (!isSafeArchivePath(entryPath)) {
      throw new Error(`Unsafe archive path detected: ${entryPath}`);
    }
    actualTotal += bytes.byteLength;
    if (actualTotal > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('Archive uncompressed size exceeded safety threshold.');
    }

    const normalized = entryPath.replace(/\\/g, '/');
    const lower = normalized.toLowerCase();

    if (lower.endsWith('.json')) {
      const text = decoder.decode(bytes);
      const item = { path: normalized, text, size: bytes.byteLength };
      if (isRelevantSavedJson(normalized)) {
        jsonFiles.push(item);
      } else {
        fallbackJsonFiles.push(item);
      }
      continue;
    }

    const mime = getMimeTypeFromPath(lower);
    if (mime) {
      mediaFiles.set(normalized, { path: normalized, bytes, mimeType: mime });
      const baseName = normalized.split('/').pop();
      if (baseName && !mediaFiles.has(baseName)) {
        mediaFiles.set(baseName, { path: normalized, bytes, mimeType: mime });
      }
    }
  }

  return {
    jsonFiles: jsonFiles.length > 0 ? jsonFiles : fallbackJsonFiles,
    mediaFiles,
    skippedIrrelevantCount,
  };
}
