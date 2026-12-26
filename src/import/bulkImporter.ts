import {
  Collection,
  ImportHistoryEntry,
  ImportJob,
  ImportRecordError,
  MediaJob,
  Post,
} from '../types';
import { localDb } from '../storage/indexedDbStore';
import { extractSafeInstagramZip, isZipBuffer } from './archiveValidator';
import {
  buildPostFromCandidate,
  ParsedCandidateBookmark,
  parseExportText,
} from './parsers';
import { isSafeHttpUrl } from '../utils/instagram';

export interface ImportProgressSnapshot extends ImportJob {
  etaSeconds: number | null;
  percentComplete: number;
  itemsPerSecond: number;
}

type ImportProgressListener = (snapshot: ImportProgressSnapshot) => void;

const CHECKPOINT_PAYLOAD_PREFIX = 'import_checkpoint_payload_';
const DEFAULT_BATCH_SIZE = 250;

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}

export interface RunImportOptions {
  batchSize?: number;
  existingImportId?: string;
  onMediaJobsCreated?: (jobs: MediaJob[], posts: Post[]) => void;
}

export class BulkImportEngine {
  private activeJobId: string | null = null;
  private isPaused = false;
  private isCancelled = false;
  private listeners = new Set<ImportProgressListener>();
  private lastSnapshot: ImportProgressSnapshot | null = null;

  public subscribe(listener: ImportProgressListener): () => void {
    this.listeners.add(listener);
    if (this.lastSnapshot) listener(this.lastSnapshot);
    return () => this.listeners.delete(listener);
  }

  public getActiveSnapshot(): ImportProgressSnapshot | null {
    return this.lastSnapshot;
  }

  private emit(job: ImportJob) {
    const processed = job.processedCount;
    const total = job.totalDiscovered;
    const percentComplete = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
    const elapsedSec = Math.max(job.elapsedMs / 1000, 0.001);
    const itemsPerSecond = processed > 0 ? Math.round(processed / elapsedSec) : 0;

    // Only estimate remaining time when sufficient data exists
    let etaSeconds: number | null = null;
    const remaining = Math.max(0, total - processed);
    if (
      job.status === 'importing' &&
      remaining > 0 &&
      job.elapsedMs >= 600 &&
      (processed >= 100 || processed / Math.max(1, total) >= 0.05) &&
      itemsPerSecond > 0
    ) {
      etaSeconds = Math.ceil(remaining / itemsPerSecond);
    }

    const snap: ImportProgressSnapshot = {
      ...job,
      percentComplete,
      itemsPerSecond,
      etaSeconds,
    };
    this.lastSnapshot = snap;
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch (e) {
        console.error('Import listener error:', e);
      }
    }
  }

  public pauseImport(): void {
    if (this.activeJobId) {
      this.isPaused = true;
    }
  }

  public async cancelImport(): Promise<void> {
    if (this.activeJobId) {
      this.isCancelled = true;
      this.isPaused = false;
    }
  }

  public async resumeCheckpoint(
    jobId: string,
    options: RunImportOptions = {}
  ): Promise<{ job: ImportJob; createdPosts: Post[]; updatedPosts: Post[]; createdCollections: Collection[]; createdJobs: MediaJob[] }> {
    const existingJob = await localDb.getImportJob(jobId);
    if (!existingJob) {
      throw new Error('Import checkpoint not found.');
    }
    const db = await localDb.getDb();
    const payloadRow = await db.get('app_settings', `${CHECKPOINT_PAYLOAD_PREFIX}${jobId}`);
    const payload = payloadRow?.value as
      | { candidates: ParsedCandidateBookmark[]; discoveredCollections: Collection[] }
      | undefined;

    if (!payload || !Array.isArray(payload.candidates)) {
      throw new Error('Checkpoint payload is missing or expired. Please re-select the export file.');
    }

    return this.executeCandidatePipeline(
      existingJob,
      payload.candidates,
      payload.discoveredCollections || [],
      new Map(),
      options
    );
  }

  public async discardCheckpoint(jobId: string): Promise<void> {
    const job = await localDb.getImportJob(jobId);
    if (job) {
      job.status = 'cancelled';
      job.updatedAt = Date.now();
      job.statusMessage = 'Discarded checkpoint';
      await localDb.putImportJob(job);
    }
    const db = await localDb.getDb();
    await db.delete('app_settings', `${CHECKPOINT_PAYLOAD_PREFIX}${jobId}`);
  }

  /**
   * Entry point for browser File upload (.zip, .json, .txt, .csv)
   */
  public async importFile(
    file: File,
    options: RunImportOptions = {}
  ): Promise<{ job: ImportJob; createdPosts: Post[]; updatedPosts: Post[]; createdCollections: Collection[]; createdJobs: MediaJob[] }> {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    return this.importRawBytes(file.name, bytes, options);
  }

  /**
   * Processes raw bytes (ZIP or JSON/text) — usable both from UI and automated benchmarks.
   */
  public async importRawBytes(
    fileName: string,
    bytes: Uint8Array,
    options: RunImportOptions = {}
  ): Promise<{ job: ImportJob; createdPosts: Post[]; updatedPosts: Post[]; createdCollections: Collection[]; createdJobs: MediaJob[] }> {
    const now = Date.now();
    const jobId = options.existingImportId || `imp_${now}_${Math.random().toString(36).slice(2, 7)}`;
    const isZip = isZipBuffer(bytes) || fileName.toLowerCase().endsWith('.zip');

    const job: ImportJob = {
      id: jobId,
      fileName,
      fileSizeBytes: bytes.byteLength,
      format: isZip ? 'zip' : 'json',
      status: 'parsing',
      totalDiscovered: 0,
      processedCount: 0,
      importedCount: 0,
      duplicateCount: 0,
      failedCount: 0,
      mediaJobsCreated: 0,
      cursorIndex: 0,
      startedAt: now,
      updatedAt: now,
      elapsedMs: 0,
      errors: [],
      statusMessage: isZip ? 'Validating & extracting ZIP archive locally...' : 'Parsing export data...',
    };

    this.activeJobId = jobId;
    this.isPaused = false;
    this.isCancelled = false;
    await localDb.putImportJob(job);
    this.emit(job);

    let allCandidates: ParsedCandidateBookmark[] = [];
    let allCollections: Collection[] = [];
    let parseErrors: ImportRecordError[] = [];
    let mediaFiles = new Map<string, { path: string; bytes: Uint8Array; mimeType: string }>();

    try {
      if (isZip) {
        const extracted = extractSafeInstagramZip(bytes);
        mediaFiles = extracted.mediaFiles;
        if (extracted.jsonFiles.length === 0) {
          throw new Error('No saved-post JSON files were found inside this ZIP archive.');
        }
        for (const jf of extracted.jsonFiles) {
          const parsed = parseExportText(jf.text, jf.path);
          allCandidates.push(...parsed.candidates);
          allCollections.push(...parsed.discoveredCollections);
          parseErrors.push(...parsed.errors);
        }
      } else {
        const text = new TextDecoder('utf-8').decode(bytes);
        const parsed = parseExportText(text, fileName);
        job.format = parsed.detectedFormat;
        allCandidates = parsed.candidates;
        allCollections = parsed.discoveredCollections;
        parseErrors = parsed.errors;
      }
    } catch (err: any) {
      job.status = 'failed';
      job.updatedAt = Date.now();
      job.completedAt = Date.now();
      job.elapsedMs = Date.now() - now;
      job.statusMessage = err?.message || 'Archive validation failed';
      job.errors.push({ index: 0, reason: job.statusMessage });
      await localDb.putImportJob(job);
      await this.recordHistory(job);
      this.emit(job);
      this.activeJobId = null;
      throw err;
    }

    job.totalDiscovered = allCandidates.length + parseErrors.length;
    job.failedCount = parseErrors.length;
    job.processedCount = parseErrors.length;
    job.errors = parseErrors.slice(0, 200);

    if (allCandidates.length === 0 && parseErrors.length > 0) {
      job.status = 'failed';
      job.updatedAt = Date.now();
      job.completedAt = Date.now();
      job.elapsedMs = Date.now() - now;
      job.statusMessage = parseErrors[0].reason;
      await localDb.putImportJob(job);
      await this.recordHistory(job);
      this.emit(job);
      this.activeJobId = null;
      throw new Error(parseErrors[0].reason);
    }

    // Save resumable checkpoint payload only if dataset is large enough to benefit (> 200 items) and no huge binary blobs
    if (allCandidates.length > 200 && allCandidates.length <= 60_000) {
      try {
        const db = await localDb.getDb();
        await db.put('app_settings', {
          key: `${CHECKPOINT_PAYLOAD_PREFIX}${jobId}`,
          value: { candidates: allCandidates, discoveredCollections: allCollections },
        });
      } catch {
        // Non-fatal if payload checkpoint skips
      }
    }

    return this.executeCandidatePipeline(job, allCandidates, allCollections, mediaFiles, options);
  }

  private async executeCandidatePipeline(
    job: ImportJob,
    candidates: ParsedCandidateBookmark[],
    discoveredCollections: Collection[],
    mediaFiles: Map<string, { path: string; bytes: Uint8Array; mimeType: string }>,
    options: RunImportOptions
  ): Promise<{ job: ImportJob; createdPosts: Post[]; updatedPosts: Post[]; createdCollections: Collection[]; createdJobs: MediaJob[] }> {
    const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    this.activeJobId = job.id;
    this.isPaused = false;
    this.isCancelled = false;
    job.status = 'importing';
    job.statusMessage = 'Importing bookmark metadata into local database...';
    const runStart = Date.now() - job.elapsedMs;

    // Load existing collections & identity set for deduplication
    const existingCollections = await localDb.getAllCollections();
    const collectionByName = new Map<string, Collection>();
    for (const c of existingCollections) {
      collectionByName.set(c.name.toLowerCase(), c);
    }

    const newlyCreatedCollections: Collection[] = [];
    for (const col of discoveredCollections) {
      const key = col.name.toLowerCase();
      if (!collectionByName.has(key)) {
        collectionByName.set(key, col);
        newlyCreatedCollections.push(col);
      }
    }
    if (newlyCreatedCollections.length > 0) {
      await localDb.bulkPutCollections(newlyCreatedCollections);
    }

    const { canonicalUrls, postIds } = await localDb.getBookmarkIdentitySet();
    const hasCollectionAssignments = candidates.some(
      c => c.collectionNames.length > 0 || c.collectionIds.length > 0
    );
    const existingByCanonical = new Map<string, Post>();
    const existingByPostId = new Map<string, Post>();
    if (hasCollectionAssignments) {
      const existingBookmarks = await localDb.getAllBookmarks();
      for (const bm of existingBookmarks) {
        if (bm.canonicalUrl) existingByCanonical.set(bm.canonicalUrl, bm);
        if (bm.instagramPostId) existingByPostId.set(bm.instagramPostId, bm);
      }
    }

    const createdPosts: Post[] = [];
    const updatedPostsMap = new Map<string, Post>();
    const createdJobs: MediaJob[] = [];

    for (let i = job.cursorIndex; i < candidates.length; i += batchSize) {
      if (this.isCancelled) {
        job.status = 'cancelled';
        job.updatedAt = Date.now();
        job.completedAt = Date.now();
        job.elapsedMs = Date.now() - runStart;
        job.statusMessage = `Import cancelled after ${job.importedCount.toLocaleString()} bookmarks.`;
        await localDb.putImportJob(job);
        await this.cleanupPayload(job.id);
        await this.recordHistory(job);
        this.emit(job);
        this.activeJobId = null;
        return { job, createdPosts, updatedPosts: Array.from(updatedPostsMap.values()), createdCollections: newlyCreatedCollections, createdJobs };
      }

      if (this.isPaused) {
        job.status = 'paused';
        job.updatedAt = Date.now();
        job.elapsedMs = Date.now() - runStart;
        job.statusMessage = `Paused at ${job.processedCount.toLocaleString()} / ${job.totalDiscovered.toLocaleString()} records.`;
        await localDb.putImportJob(job);
        this.emit(job);
        this.activeJobId = null;
        return { job, createdPosts, updatedPosts: Array.from(updatedPostsMap.values()), createdCollections: newlyCreatedCollections, createdJobs };
      }

      const slice = candidates.slice(i, i + batchSize);
      const batchPosts: Post[] = [];
      const batchUpdatedPosts: Post[] = [];
      const batchJobs: MediaJob[] = [];

      for (let j = 0; j < slice.length; j++) {
        const candidate = slice[j];
        try {
          if (!candidate.canonicalUrl || !candidate.instagramPostId) {
            job.failedCount += 1;
            if (job.errors.length < 200) {
              job.errors.push({
                index: i + j,
                sourcePath: candidate.sourcePath,
                reason: 'Missing canonical URL or Instagram post ID',
              });
            }
            continue;
          }

          // Resolve or auto-create named collections
          const resolvedColIds = new Set<string>(candidate.collectionIds);
          for (const colName of candidate.collectionNames) {
            const key = colName.toLowerCase();
            let col = collectionByName.get(key);
            if (!col) {
              col = {
                id: `col_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                name: colName,
                description: 'Imported Instagram collection',
                createdAt: Date.now(),
              };
              collectionByName.set(key, col);
              newlyCreatedCollections.push(col);
              await localDb.putCollection(col);
            }
            resolvedColIds.add(col.id);
          }

          if (
            canonicalUrls.has(candidate.canonicalUrl) ||
            postIds.has(candidate.instagramPostId)
          ) {
            // Merge newly imported collection memberships onto the existing bookmark
            if (resolvedColIds.size > 0) {
              const existingPost =
                existingByCanonical.get(candidate.canonicalUrl) ||
                existingByPostId.get(candidate.instagramPostId);
              if (existingPost) {
                const currentIds = new Set<string>(existingPost.collectionIds || []);
                let addedAny = false;
                for (const cid of resolvedColIds) {
                  if (!currentIds.has(cid)) {
                    currentIds.add(cid);
                    addedAny = true;
                  }
                }
                if (addedAny) {
                  const nextPost: Post = {
                    ...existingPost,
                    collectionIds: Array.from(currentIds),
                  };
                  if (nextPost.canonicalUrl) existingByCanonical.set(nextPost.canonicalUrl, nextPost);
                  if (nextPost.instagramPostId) existingByPostId.set(nextPost.instagramPostId, nextPost);
                  updatedPostsMap.set(nextPost.id, nextPost);
                  batchUpdatedPosts.push(nextPost);
                }
              }
            }
            job.duplicateCount += 1;
            continue;
          }

          // Check if ZIP export contained embedded media for this bookmark
          let embeddedMatch: { path: string; bytes: Uint8Array; mimeType: string } | undefined;
          for (const ref of candidate.mediaRefs) {
            if (ref.localZipPath) {
              const found = mediaFiles.get(ref.localZipPath) || mediaFiles.get(ref.localZipPath.split('/').pop() || '');
              if (found) {
                embeddedMatch = found;
                break;
              }
            }
          }

          // Determine candidate URLs strictly from export or safe public retrieval
          const candidateUrls: string[] = [];
          for (const ref of candidate.mediaRefs) {
            if (ref.url && (isSafeHttpUrl(ref.url) || ref.url.startsWith('/thumbnails/'))) {
              candidateUrls.push(ref.url);
            }
          }
          if (candidate.thumbnailUrl && !candidateUrls.includes(candidate.thumbnailUrl)) {
            candidateUrls.push(candidate.thumbnailUrl);
          }
          const hasFetchableCandidate = candidateUrls.length > 0 || isSafeHttpUrl(candidate.postUrl);

          const post = buildPostFromCandidate(
            candidate,
            Array.from(resolvedColIds),
            job.id,
            Boolean(embeddedMatch),
            hasFetchableCandidate
          );

          if (embeddedMatch) {
            const safeBuffer = new Uint8Array(embeddedMatch.bytes).buffer;
            const blob = new Blob([safeBuffer], { type: embeddedMatch.mimeType });
            const isVideo = embeddedMatch.mimeType.startsWith('video/');
            await localDb.putMediaBlob({
              postId: post.id,
              blob,
              mimeType: embeddedMatch.mimeType,
              mediaKind: isVideo ? 'video' : 'image',
              byteSize: blob.size,
              lastAccessedAt: post.lastAccessedAt,
              createdAt: Date.now(),
              pinned: false,
            });
            post.mediaSizeBytes = blob.size;
            post.cachedMimeType = embeddedMatch.mimeType;
            post.hasVideoCache = isVideo;
            post.mediaStatus = 'cached';
            post.thumbnailStatus = 'loaded';
          } else if (hasFetchableCandidate) {
            const nowTs = Date.now();
            const isRecent = post.lastAccessedAt > nowTs - 14 * 24 * 60 * 60 * 1000;
            const priority = isRecent ? 1 : 2;

            batchJobs.push({
              postId: post.id,
              shortcode: post.shortcode,
              postUrl: post.postUrl,
              candidateUrls,
              mediaType: post.mediaType,
              priority,
              status: 'pending',
              retryCount: 0,
              nextRetryAt: 0,
              createdAt: nowTs,
              updatedAt: nowTs,
            });
          }

          canonicalUrls.add(post.canonicalUrl);
          postIds.add(post.instagramPostId);
          batchPosts.push(post);
          createdPosts.push(post);
          job.importedCount += 1;
        } catch (err: any) {
          job.failedCount += 1;
          if (job.errors.length < 200) {
            job.errors.push({
              index: i + j,
              sourcePath: candidate.sourcePath,
              reason: err?.message || 'Record normalization failed',
            });
          }
        }
      }

      if (batchPosts.length > 0) {
        await localDb.bulkPutBookmarks(batchPosts, batchSize);
        if (hasCollectionAssignments) {
          for (const bp of batchPosts) {
            if (bp.canonicalUrl) existingByCanonical.set(bp.canonicalUrl, bp);
            if (bp.instagramPostId) existingByPostId.set(bp.instagramPostId, bp);
          }
        }
      }
      if (batchUpdatedPosts.length > 0) {
        await localDb.bulkPutBookmarks(batchUpdatedPosts, batchSize);
      }
      if (batchJobs.length > 0) {
        await localDb.bulkPutMediaJobs(batchJobs, batchSize);
        createdJobs.push(...batchJobs);
        job.mediaJobsCreated += batchJobs.length;
      }

      job.cursorIndex = Math.min(i + slice.length, candidates.length);
      job.processedCount = Math.min(job.totalDiscovered, job.cursorIndex + (job.errors.length > 0 ? 0 : 0));
      // Keep processedCount exact: imported + duplicate + failed
      job.processedCount = job.importedCount + job.duplicateCount + job.failedCount;
      job.elapsedMs = Date.now() - runStart;
      job.updatedAt = Date.now();
      job.statusMessage = `Imported ${job.importedCount.toLocaleString()} of ${job.totalDiscovered.toLocaleString()} records...`;

      await localDb.putImportJob(job);
      this.emit(job);

      if (batchJobs.length > 0 && options.onMediaJobsCreated) {
        options.onMediaJobsCreated(batchJobs, batchPosts);
      }

      await yieldToEventLoop();
    }

    job.status = 'completed';
    job.updatedAt = Date.now();
    job.completedAt = Date.now();
    job.elapsedMs = Date.now() - runStart;
    job.statusMessage =
      job.mediaJobsCreated > 0
        ? `Bookmark metadata import complete (${job.importedCount.toLocaleString()} saved). ${job.mediaJobsCreated.toLocaleString()} media jobs queued separately.`
        : `Bookmark metadata import complete (${job.importedCount.toLocaleString()} saved).`;

    await localDb.putImportJob(job);
    await this.cleanupPayload(job.id);
    await this.recordHistory(job);
    this.emit(job);
    this.activeJobId = null;

    return {
      job,
      createdPosts,
      updatedPosts: Array.from(updatedPostsMap.values()),
      createdCollections: newlyCreatedCollections,
      createdJobs,
    };
  }

  private async cleanupPayload(jobId: string): Promise<void> {
    try {
      const db = await localDb.getDb();
      await db.delete('app_settings', `${CHECKPOINT_PAYLOAD_PREFIX}${jobId}`);
    } catch {
      // ignore
    }
  }

  private async recordHistory(job: ImportJob): Promise<void> {
    if (job.status !== 'completed' && job.status !== 'cancelled' && job.status !== 'failed') {
      return;
    }
    const entry: ImportHistoryEntry = {
      id: job.id,
      fileName: job.fileName,
      fileSizeBytes: job.fileSizeBytes,
      format: job.format,
      status: job.status,
      totalDiscovered: job.totalDiscovered,
      importedCount: job.importedCount,
      duplicateCount: job.duplicateCount,
      failedCount: job.failedCount,
      mediaJobsCreated: job.mediaJobsCreated,
      startedAt: job.startedAt,
      completedAt: job.completedAt || Date.now(),
      durationMs: job.elapsedMs,
      errorCount: job.failedCount,
      sampleErrors: job.errors.slice(0, 20),
    };
    await localDb.addImportHistory(entry);
  }
}

export const bulkImporter = new BulkImportEngine();
