import {
  FetchDiagnostic,
  FetchReasonCode,
  MediaJob,
  MediaPriority,
  MediaType,
  Post,
  StorageSettings,
} from '../types';
import { DEFAULT_STORAGE_SETTINGS, localDb } from '../storage/indexedDbStore';
import {
  decodeHtmlEntities,
  extractCdnExpiryMs,
  extractHashtags,
  isCdnUrlExpired,
  isPlaceholderInstagramMediaUrl,
  isSafeHttpUrl,
  isSuspiciousPlaceholderDimensions,
} from '../utils/instagram';
import { fetchWithTimeout } from '../utils/mediaStatus';
import { FETCH_CONFIG } from '../../shared/instagramConfig';

export interface MediaQueueSnapshot {
  total: number;
  pending: number;
  downloading: number;
  cached: number;
  failed: number;
  notAvailable: number;
  cancelled: number;
  byPriority: Record<MediaPriority, number>;
  isProcessing: boolean;
  isPaused: boolean;
  isOnline: boolean;
  isRateLimited: boolean;
  cooldownUntil: number;
  totalDownloadedBytes: number;
  activePostIds: string[];
  avgFetchMs: number | null;
  etaSeconds: number | null;
  itemsPerMinute: number | null;
  circuitBreakerOpen: boolean;
  incompleteCarouselCount: number;
  suspectedPlaceholderCount: number;
  timeoutCount: number;
  dataSaverActive: boolean;
}

export interface MediaCompletionEvent {
  postId: string;
  mediaStatus: Post['mediaStatus'];
  thumbnailStatus: Post['thumbnailStatus'];
  byteSize?: number;
  mimeType?: string;
  hasVideoCache?: boolean;
  hasPosterBlob?: boolean;
  hasThumbBlob?: boolean;
  videoDurationSec?: number;
  width?: number;
  height?: number;
  error?: string;
  reasonCode?: FetchReasonCode;
  caption?: string;
  authorName?: string;
  authorFullName?: string;
  takenAt?: number;
  mediaType?: MediaType;
  additionalSlides?: { url: string; type: 'image' | 'video'; width?: number; height?: number }[];
  cachedSlideIndices?: number[];
  failedSlideIndices?: number[];
  expectedCarouselSlides?: number;
  contentHash?: string;
  fetchDiagnostic?: FetchDiagnostic;
  tags?: string[];
}

export interface BatchStreamItem {
  index: number;
  url: string;
  result: any;
}

type SnapshotListener = (snapshot: MediaQueueSnapshot) => void;
type CompleteListener = (event: MediaCompletionEvent) => void;

const MAX_TRANSIENT_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 1200;
const FETCH_POST_TIMEOUT_MS = 7500;
const PROXY_MEDIA_TIMEOUT_MS = 8500;
const LOCAL_CHECK_TIMEOUT_MS = 1500;
const RATE_LIMIT_COOLDOWN_MS = 30000;
const MAX_CACHED_CAROUSEL_SLIDES = FETCH_CONFIG.MAX_CACHED_CAROUSEL_SLIDES;
const SLIDE_CACHE_CONCURRENCY = FETCH_CONFIG.SLIDE_CACHE_CONCURRENCY;
const GRID_THUMB_MAX_DIM = 480;

function isDataSaverEnabled(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as any).connection;
  if (!conn) return false;
  return Boolean(conn.saveData || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g');
}

function isLikelyHtmlOrJsonBytes(bytes: Uint8Array): boolean {
  let i = 0;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) {
    i++;
  }
  if (i >= bytes.length) return false;
  // '<' (HTML/XML/SVG) or '{' (JSON error)
  return bytes[i] === 0x3c || bytes[i] === 0x7b;
}

async function computeBlobSha256Hex(blob: Blob): Promise<string | null> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle?.digest) return null;
    const buf = await blob.arrayBuffer();
    const hashBuf = await crypto.subtle.digest('SHA-256', buf);
    const arr = new Uint8Array(hashBuf);
    let hex = '';
    for (let i = 0; i < arr.length; i++) {
      hex += arr[i].toString(16).padStart(2, '0');
    }
    return hex;
  } catch {
    return null;
  }
}

async function extractBlobDimensions(
  blob: Blob,
  mimeType: string
): Promise<{ width: number; height: number } | null> {
  if (!mimeType.startsWith('image/')) return null;
  if (typeof createImageBitmap !== 'function') return null;
  try {
    const bitmap = await createImageBitmap(blob);
    const width = bitmap.width;
    const height = bitmap.height;
    if (typeof bitmap.close === 'function') {
      bitmap.close();
    }
    if (width > 0 && height > 0) {
      return { width, height };
    }
    return null;
  } catch {
    return null;
  }
}

async function generateGridThumbnailBlob(
  blob: Blob,
  mimeType: string,
  width?: number,
  height?: number
): Promise<Blob | null> {
  if (!mimeType.startsWith('image/')) return null;
  if (width && height && Math.max(width, height) <= GRID_THUMB_MAX_DIM + 80) return null;
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') return null;
  try {
    const bitmap = await createImageBitmap(blob);
    const maxDim = Math.max(bitmap.width, bitmap.height);
    if (maxDim <= GRID_THUMB_MAX_DIM + 80) {
      bitmap.close?.();
      return null;
    }
    const scale = GRID_THUMB_MAX_DIM / maxDim;
    const tw = Math.max(1, Math.round(bitmap.width * scale));
    const th = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(tw, th);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close?.();
      return null;
    }
    ctx.drawImage(bitmap, 0, 0, tw, th);
    bitmap.close?.();
    const thumb = await canvas.convertToBlob({ type: 'image/webp', quality: 0.78 });
    return thumb && thumb.size > 0 && thumb.size < blob.size ? thumb : null;
  } catch {
    return null;
  }
}

export class MediaRetrievalPipeline {
  private jobs = new Map<string, MediaJob>();
  private inFlight = new Set<string>();
  private jobControllers = new Map<string, AbortController>();
  private forceRefreshSet = new Set<string>();
  private forceVideoDownloadSet = new Set<string>();
  private isPaused = false;
  private isDispatching = false;
  private cooldownUntil = 0;
  private consecutiveTransientFailures = 0;
  private circuitBreakerOpen = false;
  private settings: StorageSettings = { ...DEFAULT_STORAGE_SETTINGS };
  private snapshotListeners = new Set<SnapshotListener>();
  private completeListeners = new Set<CompleteListener>();
  private totalDownloadedBytes = 0;
  private recentDurationsMs: number[] = [];
  // Tracks SHA-256 -> Set<postId> for small image blobs to auto-detect new Instagram placeholder logos
  private hashOccurrences = new Map<string, Set<string>>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private cooldownTimer: ReturnType<typeof setTimeout> | null = null;
  private snapshotEmitTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSnapshotEmitAt = 0;
  private rateLimitCooldownMs: number;
  private initialized = false;

  constructor(options?: { rateLimitCooldownMs?: number }) {
    this.rateLimitCooldownMs = options?.rateLimitCooldownMs ?? RATE_LIMIT_COOLDOWN_MS;
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.emitSnapshot();
        if (!this.isPaused) {
          void this.processLoop();
        }
      });
      window.addEventListener('offline', () => {
        this.emitSnapshot();
      });
    }
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    try {
      this.settings = await localDb.getSettings();
      const persistedJobs = await localDb.getAllMediaJobs();
      const now = Date.now();
      const jobsToPersist: MediaJob[] = [];
      for (const job of persistedJobs) {
        if (job.status === 'downloading') {
          job.status = 'pending';
          job.nextRetryAt = now;
          job.updatedAt = now;
          jobsToPersist.push(job);
        } else if (job.status === 'failed' && !job.permanentFailure) {
          job.status = 'pending';
          job.retryCount = 0;
          job.nextRetryAt = now;
          job.updatedAt = now;
          jobsToPersist.push(job);
        }
        this.jobs.set(job.postId, job);
      }
      if (jobsToPersist.length > 0) {
        await Promise.all(jobsToPersist.map(j => localDb.putMediaJob(j)));
      }
      // Seed placeholder hash map from existing bookmarks
      const db = await localDb.getDb();
      const bookmarks = await db.getAll('bookmarks');
      for (const bm of bookmarks) {
        if (bm.contentHash && (bm.mediaSizeBytes || 0) >= 1024 && (bm.mediaSizeBytes || 0) <= FETCH_CONFIG.PLACEHOLDER_HASH_MAX_BYTES) {
          let set = this.hashOccurrences.get(bm.contentHash);
          if (!set) {
            set = new Set();
            this.hashOccurrences.set(bm.contentHash, set);
          }
          set.add(bm.id);
        }
      }
      this.emitSnapshot();
      if (this.hasRunnableJobs() && !this.isPaused && this.checkOnline()) {
        void this.processLoop();
      }
    } catch (err) {
      console.warn('MediaRetrievalPipeline init warning:', err);
    }
  }

  public updateSettings(next: Partial<StorageSettings>): void {
    this.settings = { ...this.settings, ...next };
    this.emitSnapshot();
    if (!this.isPaused && this.checkOnline() && this.hasRunnableJobs()) {
      void this.processLoop();
    }
  }

  public getSettings(): StorageSettings {
    return { ...this.settings };
  }

  private checkOnline(): boolean {
    if (typeof navigator === 'undefined') return true;
    return navigator.onLine !== false;
  }

  public subscribeSnapshot(listener: SnapshotListener): () => void {
    this.snapshotListeners.add(listener);
    listener(this.getSnapshot());
    return () => this.snapshotListeners.delete(listener);
  }

  public subscribeComplete(listener: CompleteListener): () => void {
    this.completeListeners.add(listener);
    return () => this.completeListeners.delete(listener);
  }

  private recordFetchDuration(ms: number): void {
    if (!Number.isFinite(ms) || ms <= 0) return;
    this.recentDurationsMs.push(ms);
    if (this.recentDurationsMs.length > 25) {
      this.recentDurationsMs.shift();
    }
  }

  public getSnapshot(): MediaQueueSnapshot {
    let pending = 0;
    let downloading = 0;
    let cached = 0;
    let failed = 0;
    let notAvailable = 0;
    let cancelled = 0;
    let incompleteCarouselCount = 0;
    let suspectedPlaceholderCount = 0;
    let timeoutCount = 0;
    const byPriority: Record<MediaPriority, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };

    for (const job of this.jobs.values()) {
      if (job.status === 'pending') {
        pending += 1;
        byPriority[job.priority] = (byPriority[job.priority] || 0) + 1;
      } else if (job.status === 'downloading') {
        downloading += 1;
      } else if (job.status === 'cached') {
        cached += 1;
      } else if (job.status === 'failed') {
        failed += 1;
      } else if (job.status === 'not_available') {
        notAvailable += 1;
      } else if (job.status === 'cancelled') {
        cancelled += 1;
      }
      if (job.reasonCode === 'incomplete_carousel') incompleteCarouselCount += 1;
      if (job.reasonCode === 'placeholder_suspected' || job.diagnostic?.suspectedPlaceholder) {
        suspectedPlaceholderCount += 1;
      }
      if (job.reasonCode === 'timeout') timeoutCount += 1;
    }

    const avgFetchMs =
      this.recentDurationsMs.length > 0
        ? Math.round(
            this.recentDurationsMs.reduce((a, b) => a + b, 0) / this.recentDurationsMs.length
          )
        : null;
    const effectiveConcurrency = Math.max(1, Math.min(8, this.settings.concurrencyLimit || 3));
    const remaining = pending + downloading;
    const etaSeconds =
      avgFetchMs && remaining > 0
        ? Math.max(1, Math.round(((avgFetchMs * remaining) / effectiveConcurrency) / 1000))
        : null;
    const itemsPerMinute =
      avgFetchMs && avgFetchMs > 0
        ? Math.round((60_000 / avgFetchMs) * effectiveConcurrency)
        : null;

    const isRateLimited = Date.now() < this.cooldownUntil;
    if (!isRateLimited && this.circuitBreakerOpen) {
      this.circuitBreakerOpen = false;
    }

    return {
      total: this.jobs.size,
      pending,
      downloading,
      cached,
      failed,
      notAvailable,
      cancelled,
      byPriority,
      isProcessing:
        downloading > 0 || (pending > 0 && !this.isPaused && this.checkOnline() && !isRateLimited),
      isPaused: this.isPaused,
      isOnline: this.checkOnline(),
      isRateLimited,
      cooldownUntil: isRateLimited ? this.cooldownUntil : 0,
      totalDownloadedBytes: this.totalDownloadedBytes,
      activePostIds: Array.from(this.inFlight),
      avgFetchMs,
      etaSeconds,
      itemsPerMinute,
      circuitBreakerOpen: this.circuitBreakerOpen && isRateLimited,
      incompleteCarouselCount,
      suspectedPlaceholderCount,
      timeoutCount,
      dataSaverActive: isDataSaverEnabled(),
    };
  }

  public getJobsList(): MediaJob[] {
    return Array.from(this.jobs.values()).sort((a, b) => {
      if (a.status === 'downloading' && b.status !== 'downloading') return -1;
      if (b.status === 'downloading' && a.status !== 'downloading') return 1;
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (b.status === 'pending' && a.status !== 'pending') return 1;
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.updatedAt - a.updatedAt;
    });
  }

  private flushSnapshot(): void {
    this.snapshotEmitTimer = null;
    this.lastSnapshotEmitAt = Date.now();
    const snap = this.getSnapshot();
    for (const listener of this.snapshotListeners) {
      try {
        listener(snap);
      } catch (e) {
        console.error('Media snapshot listener error:', e);
      }
    }
  }

  private emitSnapshot(immediate = false): void {
    if (this.snapshotListeners.size === 0) return;
    const elapsed = Date.now() - this.lastSnapshotEmitAt;
    if (immediate || elapsed >= 220) {
      if (this.snapshotEmitTimer) {
        clearTimeout(this.snapshotEmitTimer);
        this.snapshotEmitTimer = null;
      }
      this.flushSnapshot();
      return;
    }
    if (!this.snapshotEmitTimer) {
      this.snapshotEmitTimer = setTimeout(() => {
        this.flushSnapshot();
      }, 220 - elapsed);
    }
  }

  private emitComplete(event: MediaCompletionEvent): void {
    for (const listener of this.completeListeners) {
      try {
        listener(event);
      } catch (e) {
        console.error('Media complete listener error:', e);
      }
    }
  }

  private isPriorityAllowed(priority: MediaPriority): boolean {
    if (priority === 1) return this.settings.downloadThumbnails;
    if (priority === 2) return this.settings.downloadRecentImages;
    if (priority === 3) return this.settings.downloadVideos && !isDataSaverEnabled();
    if (priority === 4) return this.settings.downloadOlderMedia;
    return true;
  }

  private hasRunnableJobs(): boolean {
    const now = Date.now();
    for (const job of this.jobs.values()) {
      if (
        job.status === 'pending' &&
        job.nextRetryAt <= now &&
        this.isPriorityAllowed(job.priority)
      ) {
        return true;
      }
    }
    return false;
  }

  public async enqueueJobs(newJobs: MediaJob[], forceRefresh = false): Promise<void> {
    if (!newJobs || newJobs.length === 0) return;
    const toPersist: MediaJob[] = [];

    for (const job of newJobs) {
      const existing = this.jobs.get(job.postId);
      if (
        !forceRefresh &&
        existing &&
        (existing.status === 'cached' ||
          existing.status === 'downloading' ||
          existing.status === 'pending')
      ) {
        continue;
      }
      if (forceRefresh) {
        this.forceRefreshSet.add(job.postId);
      }
      this.jobs.set(job.postId, job);
      toPersist.push(job);
    }

    if (toPersist.length > 0) {
      await localDb.bulkPutMediaJobs(toPersist);
      this.emitSnapshot();
      if (!this.isPaused && this.checkOnline()) {
        void this.processLoop();
      }
    }
  }

  public enqueuePost(post: Post, priorityOverride?: MediaPriority, forceRefresh = false): void {
    const now = Date.now();
    const candidateUrls = (post.mediaRefs || [])
      .map(r => r.url)
      .filter((u): u is string => Boolean(u) && !isCdnUrlExpired(u));
    if (
      post.thumbnailUrl &&
      !isCdnUrlExpired(post.thumbnailUrl) &&
      !candidateUrls.includes(post.thumbnailUrl)
    ) {
      candidateUrls.unshift(post.thumbnailUrl);
    }

    const priority: MediaPriority =
      priorityOverride ??
      (post.mediaType === 'video'
        ? 3
        : post.lastAccessedAt > now - 14 * 24 * 60 * 60 * 1000
        ? 1
        : 2);

    const job: MediaJob = {
      postId: post.id,
      shortcode: post.shortcode,
      postUrl: post.postUrl,
      candidateUrls,
      mediaType: post.mediaType,
      priority,
      status: 'pending',
      retryCount: 0,
      nextRetryAt: 0,
      createdAt: now,
      updatedAt: now,
    };
    void this.enqueueJobs([job], forceRefresh);
  }

  /**
   * Explicitly downloads & caches the full MP4 video for a Reel/video post when the user chooses
   * "Save Video Offline" under lazy video caching mode.
   */
  public cacheVideoNow(post: Post): void {
    this.forceVideoDownloadSet.add(post.id);
    this.forceRefreshSet.add(post.id);
    this.enqueuePost(post, 1, true);
  }

  /**
   * Bumps a currently visible card or opened post to the front of the pending queue.
   */
  public prioritizePost(postId: string, priority: MediaPriority = 1): void {
    const job = this.jobs.get(postId);
    if (!job || job.status !== 'pending') return;
    if (job.priority <= priority && job.nextRetryAt <= Date.now()) return;
    job.priority = priority;
    job.nextRetryAt = 0;
    job.updatedAt = Date.now();
    void localDb.putMediaJob(job);
    if (!this.isPaused && this.checkOnline()) {
      void this.processLoop();
    }
  }

  /**
   * Immediately fetches and caches a specific carousel slide when the user swipes to it in the viewer.
   */
  public async prioritizeSlide(postId: string, slideIdx: number): Promise<boolean> {
    if (slideIdx <= 0 || !this.checkOnline()) return false;
    const cacheKey = `${postId}__slide_${slideIdx}`;
    const existing = await localDb.getMediaBlob(cacheKey);
    if (existing) return true;

    const db = await localDb.getDb();
    const post = await db.get('bookmarks', postId);
    const slide = post?.additionalSlides?.[slideIdx];
    if (!post || !slide?.url || !isSafeHttpUrl(slide.url) || isPlaceholderInstagramMediaUrl(slide.url)) {
      return false;
    }
    if (isCdnUrlExpired(slide.url)) return false;

    const proxied = `/api/proxy-image?url=${encodeURIComponent(decodeHtmlEntities(slide.url))}`;
    const blob = await this.tryFetchBinary(proxied, false, PROXY_MEDIA_TIMEOUT_MS);
    if (!blob) return false;

    const mime = blob.type || (slide.type === 'video' ? 'video/mp4' : 'image/jpeg');
    const isVideo = mime.startsWith('video/') || slide.type === 'video';
    if (!isVideo && (!slide.width || !slide.height)) {
      const dims = await extractBlobDimensions(blob, mime);
      if (dims) {
        slide.width = dims.width;
        slide.height = dims.height;
      }
    }

    await localDb.putMediaBlob(
      {
        postId: cacheKey,
        blob,
        mimeType: mime,
        mediaKind: isVideo ? 'video' : 'image',
        byteSize: blob.size,
        lastAccessedAt: Date.now(),
        createdAt: Date.now(),
        pinned: Boolean(post.pinnedMedia),
      },
      this.settings.maxCacheBytes,
      this.settings.preferredMediaBackend
    );

    const cachedSet = new Set(post.cachedSlideIndices || [0]);
    cachedSet.add(slideIdx);
    post.cachedSlideIndices = Array.from(cachedSet).sort((a, b) => a - b);
    post.failedSlideIndices = (post.failedSlideIndices || []).filter(i => i !== slideIdx);
    if (post.additionalSlides) {
      post.additionalSlides[slideIdx] = slide;
    }
    await db.put('bookmarks', post);
    this.totalDownloadedBytes += blob.size;
    this.emitComplete({
      postId,
      mediaStatus: post.mediaStatus,
      thumbnailStatus: post.thumbnailStatus,
      additionalSlides: post.additionalSlides,
      cachedSlideIndices: post.cachedSlideIndices,
      failedSlideIndices: post.failedSlideIndices,
    });
    return true;
  }

  /**
   * Aborts an in-flight job immediately (e.g. when the user deletes a post mid-fetch).
   */
  public cancelJob(postId: string): void {
    const ctrl = this.jobControllers.get(postId);
    if (ctrl) {
      ctrl.abort(new DOMException('Cancelled by user', 'AbortError'));
      this.jobControllers.delete(postId);
    }
    this.jobs.delete(postId);
    this.inFlight.delete(postId);
    this.forceRefreshSet.delete(postId);
    this.forceVideoDownloadSet.delete(postId);
    this.emitSnapshot();
  }

  /**
   * Marks a post as cached with a user-supplied custom cover image (or matched local archive file)
   * without triggering a remote re-fetch that would overwrite it.
   */
  public notifyCustomCoverSaved(
    postId: string,
    byteSize: number,
    mimeType: string,
    dims?: { width: number; height: number }
  ): void {
    const ctrl = this.jobControllers.get(postId);
    if (ctrl) {
      ctrl.abort(new DOMException('Superseded by custom cover', 'AbortError'));
      this.jobControllers.delete(postId);
    }
    this.inFlight.delete(postId);
    this.forceRefreshSet.delete(postId);
    this.forceVideoDownloadSet.delete(postId);

    const existing = this.jobs.get(postId);
    if (existing) {
      existing.status = 'cached';
      existing.byteSize = byteSize;
      existing.lastError = undefined;
      existing.permanentFailure = false;
      existing.reasonCode = undefined;
      existing.updatedAt = Date.now();
      void localDb.putMediaJob(existing);
    }

    this.emitComplete({
      postId,
      mediaStatus: 'cached',
      thumbnailStatus: 'loaded',
      byteSize,
      mimeType,
      width: dims?.width,
      height: dims?.height,
      error: undefined,
      reasonCode: undefined,
    });
    this.emitSnapshot();
  }

  public pause(): void {
    this.isPaused = true;
    // Abort active network fetches so slots & bandwidth are released immediately
    for (const [id, ctrl] of this.jobControllers.entries()) {
      ctrl.abort(new DOMException('Queue paused', 'AbortError'));
      const job = this.jobs.get(id);
      if (job && job.status === 'downloading') {
        job.status = 'pending';
        job.nextRetryAt = 0;
        job.updatedAt = Date.now();
        void localDb.putMediaJob(job);
      }
    }
    this.jobControllers.clear();
    this.emitSnapshot(true);
  }

  public resume(): void {
    this.isPaused = false;
    this.cooldownUntil = 0;
    this.circuitBreakerOpen = false;
    this.consecutiveTransientFailures = 0;
    if (this.cooldownTimer) {
      clearTimeout(this.cooldownTimer);
      this.cooldownTimer = null;
    }
    this.emitSnapshot(true);
    void this.processLoop();
  }

  public async cancelPending(): Promise<void> {
    this.pause();
    const changed: MediaJob[] = [];
    for (const job of this.jobs.values()) {
      if (job.status === 'pending') {
        job.status = 'cancelled';
        job.updatedAt = Date.now();
        changed.push(job);
      }
    }
    if (changed.length > 0) {
      await localDb.bulkPutMediaJobs(changed);
    }
    this.emitSnapshot();
  }

  public async retryFailed(includeNotAvailable = false): Promise<void> {
    const changed: MediaJob[] = [];
    for (const job of this.jobs.values()) {
      const canRetry =
        job.status === 'failed' ||
        job.status === 'cancelled' ||
        (includeNotAvailable && job.status === 'not_available');
      if (canRetry && (!job.permanentFailure || includeNotAvailable)) {
        job.status = 'pending';
        job.permanentFailure = false;
        job.retryCount = 0;
        job.nextRetryAt = 0;
        job.lastError = undefined;
        job.reasonCode = undefined;
        job.updatedAt = Date.now();
        changed.push(job);
      }
    }
    if (changed.length > 0) {
      await localDb.bulkPutMediaJobs(changed);
    }
    this.isPaused = false;
    this.emitSnapshot();
    void this.processLoop();
  }

  public async retryByReason(reason: FetchReasonCode): Promise<number> {
    const changed: MediaJob[] = [];
    for (const job of this.jobs.values()) {
      if (job.reasonCode === reason) {
        job.status = 'pending';
        job.permanentFailure = false;
        job.retryCount = 0;
        job.nextRetryAt = 0;
        job.lastError = undefined;
        job.updatedAt = Date.now();
        if (reason === 'incomplete_carousel' || reason === 'placeholder_suspected') {
          this.forceRefreshSet.add(job.postId);
        }
        changed.push(job);
      }
    }
    if (changed.length > 0) {
      await localDb.bulkPutMediaJobs(changed);
      this.isPaused = false;
      this.emitSnapshot();
      void this.processLoop();
    }
    return changed.length;
  }

  /**
   * Scans library for carousels with missing/failed slides or only 1 slide found, and re-queues them.
   */
  public async retryIncompleteCarousels(): Promise<number> {
    const db = await localDb.getDb();
    const bookmarks = await db.getAll('bookmarks');
    let count = 0;
    for (const post of bookmarks) {
      const isIncomplete =
        (post.mediaType === 'carousel' && (!post.additionalSlides || post.additionalSlides.length <= 1)) ||
        (post.failedSlideIndices && post.failedSlideIndices.length > 0) ||
        (post.expectedCarouselSlides && (post.cachedSlideIndices?.length || 1) < post.expectedCarouselSlides);
      if (isIncomplete && isSafeHttpUrl(post.postUrl)) {
        this.enqueuePost(post, 1, true);
        count += 1;
      }
    }
    return count;
  }

  /**
   * Re-fetches fresh signed CDN URLs for posts whose stored media URLs have expired (`oe=` timestamp passed).
   */
  public async refreshExpiredLinks(): Promise<number> {
    const db = await localDb.getDb();
    const bookmarks = await db.getAll('bookmarks');
    let count = 0;
    for (const post of bookmarks) {
      const hasExpiredPrimary =
        (post.mediaUrl && isCdnUrlExpired(post.mediaUrl)) ||
        (post.thumbnailUrl && isCdnUrlExpired(post.thumbnailUrl));
      const hasExpiredSlides = Boolean(post.additionalSlides?.some(s => isCdnUrlExpired(s.url)));
      if ((hasExpiredPrimary || hasExpiredSlides) && isSafeHttpUrl(post.postUrl)) {
        this.enqueuePost(post, 2, true);
        count += 1;
      }
    }
    return count;
  }

  /**
   * Streams batch metadata resolution via /api/fetch-posts-batch (NDJSON) for fast paced bulk imports.
   */
  public async fetchBatchStreaming(
    urls: string[],
    onItem: (item: BatchStreamItem) => void,
    options?: { forceRefresh?: boolean; signal?: AbortSignal }
  ): Promise<number> {
    if (!urls.length || !this.checkOnline()) return 0;
    let received = 0;
    const res = await fetch('/api/fetch-posts-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls, forceRefresh: Boolean(options?.forceRefresh) }),
      signal: options?.signal,
    });
    if (!res.ok || !res.body) return 0;

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed) as BatchStreamItem;
            received += 1;
            onItem(parsed);
          } catch {
            // Skip malformed NDJSON line
          }
        }
      }
      if (buffer.trim()) {
        try {
          const parsed = JSON.parse(buffer.trim()) as BatchStreamItem;
          received += 1;
          onItem(parsed);
        } catch {
          // ignore
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    }
    return received;
  }

  public async clearCompletedAndFailed(): Promise<void> {
    for (const [id, job] of this.jobs.entries()) {
      if (job.status !== 'pending' && job.status !== 'downloading') {
        this.jobs.delete(id);
      }
    }
    await localDb.clearMediaJobs();
    const remaining = Array.from(this.jobs.values());
    if (remaining.length > 0) {
      await localDb.bulkPutMediaJobs(remaining);
    }
    this.emitSnapshot();
  }

  public async recheckCachedMediaStatus(targetPostIds?: string[]): Promise<{
    checkedCount: number;
    verifiedCount: number;
    repairedCount: number;
    requeuedCount: number;
    updatedPosts: Post[];
  }> {
    const db = await localDb.getDb();
    const allBookmarks = await db.getAll('bookmarks');
    const targetSet = targetPostIds && targetPostIds.length > 0 ? new Set(targetPostIds) : null;
    const candidates = targetSet
      ? allBookmarks.filter(p => targetSet.has(p.id))
      : allBookmarks;

    let checkedCount = 0;
    let verifiedCount = 0;
    let repairedCount = 0;
    let requeuedCount = 0;
    const modifiedBookmarks: Post[] = [];
    const jobsToEnqueue: MediaJob[] = [];
    const jobsToUpdate: MediaJob[] = [];
    const now = Date.now();

    for (const post of candidates) {
      const isMarkedCached = post.mediaStatus === 'cached';
      if (!isMarkedCached && post.mediaStatus !== 'pending' && post.mediaStatus !== 'failed') {
        continue;
      }

      if (isMarkedCached) {
        checkedCount += 1;
      }

      const storedBlob = await localDb.getMediaBlob(post.id);
      if (storedBlob && storedBlob.byteSize > 0) {
        if (isMarkedCached) {
          verifiedCount += 1;
          if (
            post.mediaSizeBytes !== storedBlob.byteSize ||
            post.thumbnailStatus !== 'loaded' ||
            post.mediaError
          ) {
            modifiedBookmarks.push({
              ...post,
              mediaSizeBytes: storedBlob.byteSize,
              cachedMimeType: storedBlob.mimeType,
              hasVideoCache: storedBlob.mediaKind === 'video',
              thumbnailStatus: 'loaded',
              mediaError: undefined,
            });
            repairedCount += 1;
          }
        } else {
          checkedCount += 1;
          verifiedCount += 1;
          repairedCount += 1;
          modifiedBookmarks.push({
            ...post,
            mediaStatus: 'cached',
            thumbnailStatus: 'loaded',
            mediaSizeBytes: storedBlob.byteSize,
            cachedMimeType: storedBlob.mimeType,
            hasVideoCache: storedBlob.mediaKind === 'video',
            mediaError: undefined,
          });
          const existingJob = this.jobs.get(post.id);
          if (existingJob && existingJob.status !== 'cached') {
            existingJob.status = 'cached';
            existingJob.byteSize = storedBlob.byteSize;
            existingJob.lastError = undefined;
            existingJob.updatedAt = now;
            jobsToUpdate.push(existingJob);
          }
        }
        continue;
      }

      if (isMarkedCached && post.thumbnailUrl?.startsWith('/thumbnails/') && typeof window !== 'undefined') {
        let thumbExists = false;
        try {
          const res = await fetchWithTimeout(post.thumbnailUrl, { method: 'HEAD' }, LOCAL_CHECK_TIMEOUT_MS);
          thumbExists = res.ok;
        } catch {
          thumbExists = false;
        }
        if (thumbExists) {
          verifiedCount += 1;
          continue;
        }
      }

      if (isMarkedCached) {
        requeuedCount += 1;
        const updatedPost: Post = {
          ...post,
          mediaStatus: 'pending',
          thumbnailStatus: 'queued',
          mediaSizeBytes: 0,
          hasVideoCache: false,
          mediaError: undefined,
        };
        modifiedBookmarks.push(updatedPost);

        const candidateUrls = (post.mediaRefs || [])
          .map(r => r.url)
          .filter((u): u is string => Boolean(u) && !isCdnUrlExpired(u));
        if (post.thumbnailUrl && !isCdnUrlExpired(post.thumbnailUrl) && !candidateUrls.includes(post.thumbnailUrl)) {
          candidateUrls.unshift(post.thumbnailUrl);
        }

        jobsToEnqueue.push({
          postId: post.id,
          shortcode: post.shortcode,
          postUrl: post.postUrl,
          candidateUrls,
          mediaType: post.mediaType,
          priority: 1,
          status: 'pending',
          retryCount: 0,
          nextRetryAt: 0,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    if (modifiedBookmarks.length > 0) {
      await localDb.bulkPutBookmarks(modifiedBookmarks);
    }
    if (jobsToUpdate.length > 0) {
      await localDb.bulkPutMediaJobs(jobsToUpdate);
    }
    if (jobsToEnqueue.length > 0) {
      await this.enqueueJobs(jobsToEnqueue, true);
    } else {
      this.emitSnapshot();
    }

    const updatedPosts = await localDb.getAllBookmarks();
    return {
      checkedCount,
      verifiedCount,
      repairedCount,
      requeuedCount,
      updatedPosts,
    };
  }

  private pickNextBatch(maxCount: number): MediaJob[] {
    const now = Date.now();
    const eligible: MediaJob[] = [];
    for (const job of this.jobs.values()) {
      if (
        job.status === 'pending' &&
        !this.inFlight.has(job.postId) &&
        job.nextRetryAt <= now &&
        this.isPriorityAllowed(job.priority)
      ) {
        eligible.push(job);
      }
    }
    eligible.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.createdAt - b.createdAt;
    });
    return eligible.slice(0, maxCount);
  }

  private scheduleRetryCheck(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const now = Date.now();
    let earliest = Infinity;
    for (const job of this.jobs.values()) {
      if (job.status === 'pending' && job.nextRetryAt > now && this.isPriorityAllowed(job.priority)) {
        earliest = Math.min(earliest, job.nextRetryAt);
      }
    }
    if (Number.isFinite(earliest)) {
      const waitMs = Math.max(200, earliest - now + 25);
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        if (!this.isPaused && this.checkOnline()) {
          void this.processLoop();
        }
      }, waitMs);
    }
  }

  private triggerRateLimitCooldown(retryAfterMs?: number, isCircuitBreaker = false): void {
    const waitMs = retryAfterMs && retryAfterMs > 0
      ? Math.min(120_000, Math.max(2000, retryAfterMs))
      : this.rateLimitCooldownMs;
    this.cooldownUntil = Date.now() + waitMs;
    if (isCircuitBreaker) this.circuitBreakerOpen = true;
    if (this.cooldownTimer) {
      clearTimeout(this.cooldownTimer);
    }
    this.cooldownTimer = setTimeout(() => {
      this.cooldownTimer = null;
      this.cooldownUntil = 0;
      this.circuitBreakerOpen = false;
      this.consecutiveTransientFailures = 0;
      this.emitSnapshot(true);
      if (!this.isPaused && this.checkOnline()) {
        void this.processLoop();
      }
    }, waitMs + 25);
    this.emitSnapshot(true);
  }

  private async processLoop(): Promise<void> {
    if (this.isDispatching) return;
    if (this.isPaused || !this.checkOnline()) {
      this.emitSnapshot();
      return;
    }
    if (Date.now() < this.cooldownUntil) {
      this.emitSnapshot();
      return;
    }

    this.isDispatching = true;
    try {
      const baseLimit = Math.max(1, Math.min(8, this.settings.concurrencyLimit || 3));
      const limit = isDataSaverEnabled() ? Math.min(2, baseLimit) : baseLimit;
      const slots = limit - this.inFlight.size;
      if (slots <= 0) return;

      const nextJobs = this.pickNextBatch(slots);
      if (nextJobs.length === 0) {
        if (this.inFlight.size === 0) {
          this.scheduleRetryCheck();
        }
        return;
      }

      for (const job of nextJobs) {
        const controller = new AbortController();
        this.jobControllers.set(job.postId, controller);
        this.inFlight.add(job.postId);
        job.status = 'downloading';
        job.updatedAt = Date.now();
        void this.runWorker(job, controller.signal);
      }
      this.emitSnapshot();
    } finally {
      this.isDispatching = false;
    }
  }

  private async runWorker(job: MediaJob, signal: AbortSignal): Promise<void> {
    const startMs = Date.now();
    try {
      await this.executeJob(job, signal);
    } finally {
      this.recordFetchDuration(Date.now() - startMs);
      this.inFlight.delete(job.postId);
      this.jobControllers.delete(job.postId);
      const delay = Math.max(0, Math.min(1000, this.settings.batchDelayMs || 0));
      if (delay > 0 && !this.isPaused && this.checkOnline() && Date.now() >= this.cooldownUntil) {
        await new Promise(resolve => setTimeout(resolve, delay));
      }
      this.emitSnapshot();
      if (!this.isPaused && this.checkOnline() && Date.now() >= this.cooldownUntil) {
        if (this.hasRunnableJobs()) {
          void this.processLoop();
        } else if (this.inFlight.size === 0) {
          this.scheduleRetryCheck();
        }
      }
    }
  }

  private async executeJob(job: MediaJob, signal: AbortSignal): Promise<void> {
    const isForceRefresh = this.forceRefreshSet.delete(job.postId);
    const forceVideoNow = this.forceVideoDownloadSet.delete(job.postId);
    const startedAt = Date.now();

    try {
      if (signal.aborted) return;

      const existingBlob = !isForceRefresh ? await localDb.getMediaBlob(job.postId) : null;
      if (existingBlob) {
        job.status = 'cached';
        job.byteSize = existingBlob.byteSize;
        job.reasonCode = 'ok';
        job.updatedAt = Date.now();
        await localDb.putMediaJob(job);
        this.emitComplete({
          postId: job.postId,
          mediaStatus: 'cached',
          thumbnailStatus: 'loaded',
          byteSize: existingBlob.byteSize,
          mimeType: existingBlob.mimeType,
          hasVideoCache: existingBlob.mediaKind === 'video',
        });
        return;
      }

      let resolvedBlob: Blob | null = null;
      let resolvedMime = 'image/jpeg';
      let posterBlob: Blob | null = null;
      let posterMime = 'image/jpeg';
      let captionUpdate: string | undefined;
      let authorUpdate: string | undefined;
      let authorFullNameUpdate: string | undefined;
      let takenAtUpdate: number | undefined;
      let mediaTypeUpdate: MediaType | undefined;
      let mediaWidth: number | undefined;
      let mediaHeight: number | undefined;
      let videoDurationSec: number | undefined;
      let resolvedMediaUrl: string | undefined;
      let resolvedThumbUrl: string | undefined;
      let serverDiag: FetchDiagnostic | undefined;
      let slidesUpdate:
        | { url: string; type: 'image' | 'video'; width?: number; height?: number }[]
        | undefined;
      let hasCarouselHint = false;

      const shouldDownloadVideoBinary =
        forceVideoNow ||
        (this.settings.downloadVideos &&
          !this.settings.lazyVideoCaching &&
          !isDataSaverEnabled());

      // 1. Try export/prefetch-supplied candidate URLs (skipping placeholder & expired oe= URLs)
      if (!resolvedBlob && !isForceRefresh && job.candidateUrls.length > 0 && this.checkOnline()) {
        for (const rawCandidate of job.candidateUrls) {
          if (signal.aborted) return;
          const candidateUrl = decodeHtmlEntities(rawCandidate);
          if (isPlaceholderInstagramMediaUrl(candidateUrl) || isCdnUrlExpired(candidateUrl)) continue;
          if (candidateUrl.startsWith('/thumbnails/')) {
            const blob = await this.tryFetchBinary(candidateUrl, false, LOCAL_CHECK_TIMEOUT_MS, signal);
            if (blob) {
              resolvedBlob = blob;
              resolvedMime = blob.type || 'image/jpeg';
              break;
            }
          } else if (isSafeHttpUrl(candidateUrl)) {
            // Respect lazy video caching even if a candidate URL points directly to .mp4
            if (
              !shouldDownloadVideoBinary &&
              (job.mediaType === 'video' || /\.mp4(?:\?|$)/i.test(candidateUrl))
            ) {
              continue;
            }
            const proxied = `/api/proxy-image?url=${encodeURIComponent(candidateUrl)}`;
            const blob = await this.tryFetchBinary(proxied, true, PROXY_MEDIA_TIMEOUT_MS, signal);
            if (blob) {
              resolvedBlob = blob;
              resolvedMime = blob.type || 'image/jpeg';
              resolvedThumbUrl = candidateUrl;
              break;
            }
          }
        }
      }

      // 2. Try enhanced public post resolver (/api/fetch-post)
      if ((!resolvedBlob || isForceRefresh) && isSafeHttpUrl(job.postUrl) && this.checkOnline()) {
        if (signal.aborted) return;
        let metaRes: Response;
        try {
          metaRes = await fetchWithTimeout(
            '/api/fetch-post',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: job.postUrl, forceRefresh: isForceRefresh }),
              signal,
            },
            FETCH_POST_TIMEOUT_MS
          );
        } catch (fetchErr: any) {
          if (this.isPaused || !this.jobs.has(job.postId)) return;
          if (fetchErr?.name === 'TimeoutError' || fetchErr?.name === 'AbortError') {
            throw new TransientMediaError('Preview timed out — retrying shortly', 'timeout');
          }
          throw new TransientMediaError(fetchErr?.message || 'Network error', 'network');
        }

        if (metaRes.status === 429) {
          const retryAfterHeader = metaRes.headers?.get?.('retry-after');
          const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : undefined;
          this.triggerRateLimitCooldown(retryAfterMs, true);
          throw new TransientMediaError('Instagram temporarily paused requests (429)', 'rate_limited');
        }

        if (!metaRes.ok) {
          if (metaRes.status >= 500) {
            throw new TransientMediaError(`HTTP ${metaRes.status}`, 'network');
          }
          throw new PermanentMediaError('Preview unavailable on Instagram', 'not_found');
        }

        const data = await metaRes.json();
        if (data.statusType === 'rate_limited') {
          this.triggerRateLimitCooldown(data.retryAfterMs, true);
          throw new TransientMediaError(
            data.message || 'Instagram temporarily paused requests',
            'rate_limited'
          );
        }

        if (data.diagnostic && typeof data.diagnostic === 'object') {
          serverDiag = data.diagnostic as FetchDiagnostic;
        }
        hasCarouselHint = Boolean(data.hasCarouselHint);
        captionUpdate = data.caption || data.title || data.description;
        authorUpdate = data.authorName;
        authorFullNameUpdate = data.authorFullName;
        takenAtUpdate = typeof data.takenAt === 'number' ? data.takenAt : undefined;
        videoDurationSec =
          typeof data.videoDurationSec === 'number' && data.videoDurationSec > 0
            ? data.videoDurationSec
            : undefined;
        if (typeof data.width === 'number' && data.width > 0) mediaWidth = Math.round(data.width);
        if (typeof data.height === 'number' && data.height > 0) mediaHeight = Math.round(data.height);
        if (data.mediaType === 'video' || data.mediaType === 'carousel' || data.mediaType === 'image') {
          mediaTypeUpdate = data.mediaType;
        }
        if (Array.isArray(data.slides) && data.slides.length > 0) {
          slidesUpdate = data.slides
            .filter((s: any) => s && typeof s.url === 'string' && s.url.trim())
            .map((s: any) => ({
              url: decodeHtmlEntities(s.url),
              type: s.type === 'video' ? 'video' : 'image',
              width: typeof s.width === 'number' && s.width > 0 ? Math.round(s.width) : undefined,
              height: typeof s.height === 'number' && s.height > 0 ? Math.round(s.height) : undefined,
            }));
        }

        const isVideoPost = data.mediaType === 'video' || mediaTypeUpdate === 'video';
        resolvedMediaUrl = data.mediaUrl;
        resolvedThumbUrl = data.thumbnailUrl;

        const safePosterUrl =
          data.thumbnailUrl &&
          isSafeHttpUrl(data.thumbnailUrl) &&
          !isPlaceholderInstagramMediaUrl(data.thumbnailUrl)
            ? decodeHtmlEntities(data.thumbnailUrl)
            : undefined;
        const safePrimaryUrl =
          data.mediaUrl &&
          isSafeHttpUrl(data.mediaUrl) &&
          !isPlaceholderInstagramMediaUrl(data.mediaUrl)
            ? decodeHtmlEntities(data.mediaUrl)
            : undefined;

        if (data.success) {
          // For videos/Reels: always prefer caching a tiny poster separately when lazyVideoCaching is on
          if (isVideoPost && !shouldDownloadVideoBinary && safePosterUrl) {
            const posterProxied = `/api/proxy-image?url=${encodeURIComponent(safePosterUrl)}`;
            const fetchedPoster = await this.tryFetchBinary(posterProxied, true, PROXY_MEDIA_TIMEOUT_MS, signal);
            if (fetchedPoster) {
              resolvedBlob = fetchedPoster;
              resolvedMime = fetchedPoster.type || 'image/jpeg';
              posterBlob = fetchedPoster;
              posterMime = resolvedMime;
            }
          } else {
            const targetUrl = safePrimaryUrl || safePosterUrl;
            if (targetUrl) {
              const proxied = `/api/proxy-image?url=${encodeURIComponent(targetUrl)}`;
              const fetchedBlob = await this.tryFetchBinary(proxied, true, PROXY_MEDIA_TIMEOUT_MS, signal);
              if (fetchedBlob) {
                resolvedBlob = fetchedBlob;
                resolvedMime = fetchedBlob.type || 'image/jpeg';
              }
            }
            // Fallback to poster URL if full video failed
            if (!resolvedBlob && safePosterUrl && safePosterUrl !== safePrimaryUrl) {
              const thumbProxied = `/api/proxy-image?url=${encodeURIComponent(safePosterUrl)}`;
              const thumbBlob = await this.tryFetchBinary(thumbProxied, true, PROXY_MEDIA_TIMEOUT_MS, signal);
              if (thumbBlob) {
                resolvedBlob = thumbBlob;
                resolvedMime = thumbBlob.type || 'image/jpeg';
              }
            }
            // If we downloaded a full MP4 video, also grab its lightweight poster blob for smooth grids!
            if (resolvedBlob && resolvedMime.startsWith('video/') && safePosterUrl && !isDataSaverEnabled()) {
              const pRes = await this.tryFetchBinary(
                `/api/proxy-image?url=${encodeURIComponent(safePosterUrl)}`,
                false,
                PROXY_MEDIA_TIMEOUT_MS,
                signal
              );
              if (pRes && (pRes.type || '').startsWith('image/')) {
                posterBlob = pRes;
                posterMime = pRes.type || 'image/jpeg';
              }
            }
          }
        }

        if (!resolvedBlob && isForceRefresh) {
          resolvedBlob = (await localDb.getMediaBlob(job.postId))?.blob ?? null;
        }

        if (!resolvedBlob) {
          const reason: FetchReasonCode =
            data.statusType === 'not_found'
              ? 'not_found'
              : data.statusType === 'private_or_login'
              ? 'private_or_login'
              : 'not_found';
          throw new PermanentMediaError(
            data.message || 'No public preview available from Instagram',
            reason,
            serverDiag
          );
        }
      }

      if (!resolvedBlob) {
        if (!this.checkOnline()) {
          throw new TransientMediaError('Offline — waiting for connection', 'network');
        }
        throw new PermanentMediaError(
          'Media not included in export and no public preview available',
          'not_found'
        );
      }

      const isVideo = resolvedMime.startsWith('video/');
      if (!isVideo && (!mediaWidth || !mediaHeight)) {
        const measured = await extractBlobDimensions(resolvedBlob, resolvedMime);
        if (measured) {
          mediaWidth = measured.width;
          mediaHeight = measured.height;
        }
      }

      // Auto-detect repeated unknown placeholder images via SHA-256 content hashing
      let contentHash: string | undefined;
      let suspectedPlaceholder = false;
      if (
        !isVideo &&
        resolvedBlob.size >= 1024 &&
        resolvedBlob.size <= FETCH_CONFIG.PLACEHOLDER_HASH_MAX_BYTES
      ) {
        contentHash = (await computeBlobSha256Hex(resolvedBlob)) || undefined;
        if (contentHash) {
          let seenPosts = this.hashOccurrences.get(contentHash);
          if (!seenPosts) {
            seenPosts = new Set();
            this.hashOccurrences.set(contentHash, seenPosts);
          }
          seenPosts.add(job.postId);
          if (seenPosts.size >= FETCH_CONFIG.PLACEHOLDER_HASH_REPEAT_THRESHOLD) {
            suspectedPlaceholder = true;
          }
        }
      }

      if (!isVideo && isSuspiciousPlaceholderDimensions(mediaWidth, mediaHeight, resolvedBlob.size)) {
        if (mediaWidth && mediaHeight && mediaWidth === mediaHeight && mediaWidth <= 160 && resolvedBlob.size < 6000) {
          suspectedPlaceholder = true;
        }
      }

      if (suspectedPlaceholder) {
        const diag: FetchDiagnostic = {
          ...(serverDiag || {}),
          elapsedMs: Date.now() - startedAt,
          reasonCode: 'placeholder_suspected',
          suspectedPlaceholder: true,
          errorReason: 'Repeated tiny image detected across multiple posts (suspected placeholder)',
          fetchedAt: Date.now(),
        };
        throw new PermanentMediaError(
          'Suspected Instagram placeholder image — skipped so your library stays clean.',
          'placeholder_suspected',
          diag
        );
      }

      this.consecutiveTransientFailures = 0;

      // Persist primary media blob
      await localDb.putMediaBlob(
        {
          postId: job.postId,
          blob: resolvedBlob,
          mimeType: resolvedMime,
          mediaKind: isVideo ? 'video' : 'image',
          byteSize: resolvedBlob.size,
          lastAccessedAt: Date.now(),
          createdAt: Date.now(),
          pinned: false,
        },
        this.settings.maxCacheBytes,
        this.settings.preferredMediaBackend
      );

      // Persist separate lightweight poster blob for videos/Reels
      let hasPosterBlob = false;
      if (posterBlob) {
        await localDb.putMediaBlob(
          {
            postId: `${job.postId}__poster`,
            blob: posterBlob,
            mimeType: posterMime,
            mediaKind: 'image',
            byteSize: posterBlob.size,
            lastAccessedAt: Date.now(),
            createdAt: Date.now(),
            pinned: false,
          },
          this.settings.maxCacheBytes,
          this.settings.preferredMediaBackend
        );
        hasPosterBlob = true;
      }

      // Generate optional dual-tier WebP grid thumbnail (~480px) for fast smooth masonry scrolling
      let hasThumbBlob = false;
      if (this.settings.generateGridThumbs && !isVideo) {
        const thumbBlob = await generateGridThumbnailBlob(
          resolvedBlob,
          resolvedMime,
          mediaWidth,
          mediaHeight
        );
        if (thumbBlob) {
          await localDb.putMediaBlob(
            {
              postId: `${job.postId}__thumb`,
              blob: thumbBlob,
              mimeType: 'image/webp',
              mediaKind: 'image',
              byteSize: thumbBlob.size,
              lastAccessedAt: Date.now(),
              createdAt: Date.now(),
              pinned: false,
            },
            this.settings.maxCacheBytes,
            this.settings.preferredMediaBackend
          );
          hasThumbBlob = true;
        }
      }

      // Cache additional carousel slides & persist their measured dimensions + per-slide status
      const db = await localDb.getDb();
      const existingPost = await db.get('bookmarks', job.postId);
      const slidesToCache =
        slidesUpdate && slidesUpdate.length > 1
          ? slidesUpdate
          : existingPost?.additionalSlides;

      let extraBytes = 0;
      let cachedSlideIndices: number[] = [0];
      let failedSlideIndices: number[] = [];
      let updatedSlidesArray = slidesUpdate;

      if (slidesToCache && slidesToCache.length > 1 && this.checkOnline() && !signal.aborted) {
        const slideRes = await this.cacheAdditionalSlides(
          job.postId,
          slidesToCache,
          isForceRefresh,
          signal
        );
        extraBytes = slideRes.cachedBytes;
        cachedSlideIndices = slideRes.cachedSlideIndices;
        failedSlideIndices = slideRes.failedSlideIndices;
        updatedSlidesArray = slideRes.slides;
      }

      const isIncompleteCarousel =
        (mediaTypeUpdate === 'carousel' || hasCarouselHint || existingPost?.mediaType === 'carousel') &&
        (!updatedSlidesArray || updatedSlidesArray.length <= 1) &&
        (!existingPost?.additionalSlides || existingPost.additionalSlides.length <= 1);
      const finalReasonCode: FetchReasonCode = isIncompleteCarousel ? 'incomplete_carousel' : 'ok';

      const finalDiagnostic: FetchDiagnostic = {
        ...(serverDiag || {}),
        elapsedMs: Date.now() - startedAt,
        reasonCode: finalReasonCode,
        slidesFound: updatedSlidesArray?.length || existingPost?.additionalSlides?.length || 1,
        slidesCached: cachedSlideIndices.length,
        oeExpiryMs: extractCdnExpiryMs(resolvedThumbUrl || resolvedMediaUrl || job.candidateUrls[0]),
        fetchedAt: Date.now(),
      };

      this.totalDownloadedBytes += resolvedBlob.size + extraBytes + (posterBlob && posterBlob !== resolvedBlob ? posterBlob.size : 0);
      job.status = 'cached';
      job.byteSize = resolvedBlob.size;
      job.lastError = undefined;
      job.reasonCode = finalReasonCode;
      job.diagnostic = finalDiagnostic;
      job.updatedAt = Date.now();
      await localDb.putMediaJob(job);

      const post = await db.get('bookmarks', job.postId);
      const extractedTags = captionUpdate ? extractHashtags(captionUpdate) : [];
      if (post) {
        post.mediaStatus = 'cached';
        post.thumbnailStatus = 'loaded';
        post.mediaSizeBytes = resolvedBlob.size;
        post.cachedMimeType = resolvedMime;
        post.hasVideoCache = isVideo;
        post.hasPosterBlob = hasPosterBlob || post.hasPosterBlob;
        post.hasThumbBlob = hasThumbBlob || post.hasThumbBlob;
        post.mediaError = undefined;
        post.contentHash = contentHash || post.contentHash;
        post.fetchDiagnostic = finalDiagnostic;
        if (videoDurationSec) post.videoDurationSec = videoDurationSec;
        if (resolvedMediaUrl && isForceRefresh) post.mediaUrl = resolvedMediaUrl;
        if (resolvedThumbUrl && isForceRefresh) post.thumbnailUrl = resolvedThumbUrl;
        if (resolvedMediaUrl && !post.mediaUrl) post.mediaUrl = resolvedMediaUrl;
        if (resolvedThumbUrl && !post.thumbnailUrl) post.thumbnailUrl = resolvedThumbUrl;
        if (mediaWidth && mediaHeight) {
          if (post.mediaRefs && post.mediaRefs.length > 0) {
            post.mediaRefs[0] = {
              ...post.mediaRefs[0],
              width: mediaWidth,
              height: mediaHeight,
            };
          } else {
            post.mediaRefs = [
              {
                url: post.mediaUrl || post.thumbnailUrl,
                type: isVideo ? 'video' : 'image',
                width: mediaWidth,
                height: mediaHeight,
              },
            ];
          }
        }
        if (mediaTypeUpdate) {
          post.mediaType = mediaTypeUpdate;
          if (mediaTypeUpdate === 'video') post.isReel = true;
        }
        if (updatedSlidesArray && updatedSlidesArray.length > 0) {
          const existingLen = post.additionalSlides?.length || 0;
          const existingHasDims = Boolean(post.additionalSlides?.some(s => s.width && s.height));
          const incomingHasDims = updatedSlidesArray.some(s => s.width && s.height);
          if (
            isForceRefresh ||
            updatedSlidesArray.length > existingLen ||
            (updatedSlidesArray.length === existingLen && incomingHasDims && !existingHasDims) ||
            slidesToCache === post.additionalSlides
          ) {
            post.additionalSlides = updatedSlidesArray;
            if (updatedSlidesArray.length > 1) {
              post.mediaType = 'carousel';
            }
          }
          post.cachedSlideIndices = cachedSlideIndices;
          post.failedSlideIndices = failedSlideIndices;
          post.expectedCarouselSlides = updatedSlidesArray.length;
        }
        if (captionUpdate && (isForceRefresh || !post.caption || post.caption.startsWith('Imported'))) {
          post.caption = captionUpdate;
        }
        if (authorUpdate && (isForceRefresh || !post.creatorUsername || post.creatorUsername === 'instagram_user')) {
          post.creatorUsername = authorUpdate;
        }
        if (authorFullNameUpdate) {
          post.creatorFullName = authorFullNameUpdate;
        }
        if (takenAtUpdate && !post.originalTimestamp) {
          post.originalTimestamp = takenAtUpdate;
        }
        if (extractedTags.length > 0) {
          const merged = Array.from(new Set([...(post.tags || []).filter(t => t !== 'imported'), ...extractedTags]));
          post.tags = merged;
        }
        await db.put('bookmarks', post);
      }

      this.emitComplete({
        postId: job.postId,
        mediaStatus: 'cached',
        thumbnailStatus: 'loaded',
        byteSize: resolvedBlob.size,
        mimeType: resolvedMime,
        hasVideoCache: isVideo,
        hasPosterBlob,
        hasThumbBlob,
        videoDurationSec,
        width: mediaWidth,
        height: mediaHeight,
        reasonCode: finalReasonCode,
        caption: captionUpdate,
        authorName: authorUpdate,
        authorFullName: authorFullNameUpdate,
        takenAt: takenAtUpdate,
        mediaType: updatedSlidesArray && updatedSlidesArray.length > 1 ? 'carousel' : mediaTypeUpdate,
        additionalSlides: updatedSlidesArray,
        cachedSlideIndices,
        failedSlideIndices,
        expectedCarouselSlides: updatedSlidesArray?.length,
        contentHash,
        fetchDiagnostic: finalDiagnostic,
        tags: extractedTags.length > 0 ? extractedTags : undefined,
      });
    } catch (err: any) {
      if (this.isPaused || !this.jobs.has(job.postId)) return;

      const isPermanent = err instanceof PermanentMediaError;
      const reasonCode: FetchReasonCode = err?.reasonCode || (isPermanent ? 'not_found' : 'network');
      const diag: FetchDiagnostic = err?.diagnostic || {
        elapsedMs: Date.now() - startedAt,
        reasonCode,
        errorReason: err?.message || 'Media unavailable',
        fetchedAt: Date.now(),
      };

      if (!isPermanent) {
        this.consecutiveTransientFailures += 1;
        if (this.consecutiveTransientFailures >= FETCH_CONFIG.CIRCUIT_BREAKER_THRESHOLD * 2) {
          this.triggerRateLimitCooldown(this.rateLimitCooldownMs, true);
        }
      }

      if (!isPermanent && job.retryCount < MAX_TRANSIENT_RETRIES) {
        job.retryCount += 1;
        const jitter = Math.floor(Math.random() * 450);
        const backoff = RETRY_BASE_DELAY_MS * Math.pow(2, job.retryCount - 1) + jitter;
        job.status = 'pending';
        job.nextRetryAt = Date.now() + backoff;
        job.reasonCode = reasonCode;
        job.diagnostic = diag;
        job.lastError = `${err?.message || 'Transient failure'} (retry ${job.retryCount}/${MAX_TRANSIENT_RETRIES})`;
        job.updatedAt = Date.now();
        await localDb.putMediaJob(job);
      } else {
        job.status = isPermanent ? 'not_available' : 'failed';
        job.permanentFailure = isPermanent;
        job.reasonCode = reasonCode;
        job.diagnostic = diag;
        job.lastError = err?.message || 'Media unavailable';
        job.updatedAt = Date.now();
        await localDb.putMediaJob(job);

        const nextMediaStatus: Post['mediaStatus'] = isPermanent ? 'not_available' : 'failed';
        const db = await localDb.getDb();
        const post = await db.get('bookmarks', job.postId);
        if (post) {
          post.mediaStatus = nextMediaStatus;
          post.thumbnailStatus = 'failed';
          post.mediaError = job.lastError;
          post.fetchDiagnostic = diag;
          await db.put('bookmarks', post);
        }

        this.emitComplete({
          postId: job.postId,
          mediaStatus: nextMediaStatus,
          thumbnailStatus: 'failed',
          error: job.lastError,
          reasonCode,
          fetchDiagnostic: diag,
        });
      }
    }
  }

  private async cacheAdditionalSlides(
    postId: string,
    slides: { url: string; type: 'image' | 'video'; width?: number; height?: number }[],
    forceRefresh: boolean,
    signal?: AbortSignal
  ): Promise<{
    cachedBytes: number;
    cachedSlideIndices: number[];
    failedSlideIndices: number[];
    slides: { url: string; type: 'image' | 'video'; width?: number; height?: number }[];
  }> {
    const clonedSlides = slides.map(s => ({ ...s }));
    const targets = clonedSlides.slice(1, MAX_CACHED_CAROUSEL_SLIDES);
    if (targets.length === 0) {
      return {
        cachedBytes: 0,
        cachedSlideIndices: [0],
        failedSlideIndices: [],
        slides: clonedSlides,
      };
    }

    let cachedBytes = 0;
    let cursor = 0;
    const cachedSet = new Set<number>([0]);
    const failedSet = new Set<number>();

    const worker = async () => {
      while (cursor < targets.length) {
        if (!this.checkOnline() || this.isPaused || signal?.aborted) return;
        const localIdx = cursor++;
        const slideIdx = localIdx + 1;
        const slide = targets[localIdx];
        if (!slide?.url || !isSafeHttpUrl(slide.url) || isPlaceholderInstagramMediaUrl(slide.url)) {
          failedSet.add(slideIdx);
          continue;
        }
        if (isCdnUrlExpired(slide.url)) {
          failedSet.add(slideIdx);
          continue;
        }

        const cacheKey = `${postId}__slide_${slideIdx}`;
        try {
          if (!forceRefresh) {
            const existing = await localDb.getMediaBlob(cacheKey);
            if (existing) {
              cachedSet.add(slideIdx);
              continue;
            }
          }
          const proxied = `/api/proxy-image?url=${encodeURIComponent(decodeHtmlEntities(slide.url))}`;
          const blob = await this.tryFetchBinary(proxied, false, PROXY_MEDIA_TIMEOUT_MS, signal);
          if (!blob) {
            failedSet.add(slideIdx);
            continue;
          }

          const mime = blob.type || (slide.type === 'video' ? 'video/mp4' : 'image/jpeg');
          const isVideo = mime.startsWith('video/') || slide.type === 'video';
          if (!isVideo && (!slide.width || !slide.height)) {
            const dims = await extractBlobDimensions(blob, mime);
            if (dims) {
              slide.width = dims.width;
              slide.height = dims.height;
              clonedSlides[slideIdx] = slide;
            }
          }

          await localDb.putMediaBlob(
            {
              postId: cacheKey,
              blob,
              mimeType: mime,
              mediaKind: isVideo ? 'video' : 'image',
              byteSize: blob.size,
              lastAccessedAt: Date.now(),
              createdAt: Date.now(),
              pinned: false,
            },
            this.settings.maxCacheBytes,
            this.settings.preferredMediaBackend
          );
          cachedBytes += blob.size;
          cachedSet.add(slideIdx);
        } catch {
          failedSet.add(slideIdx);
        }
      }
    };

    const workerCount = Math.min(SLIDE_CACHE_CONCURRENCY, targets.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return {
      cachedBytes,
      cachedSlideIndices: Array.from(cachedSet).sort((a, b) => a - b),
      failedSlideIndices: Array.from(failedSet).sort((a, b) => a - b),
      slides: clonedSlides,
    };
  }

  private async tryFetchBinary(
    url: string,
    throwOnTransient = false,
    timeoutMs = PROXY_MEDIA_TIMEOUT_MS,
    signal?: AbortSignal
  ): Promise<Blob | null> {
    try {
      const res = await fetchWithTimeout(url, { signal }, timeoutMs);
      if (!res.ok) {
        if (res.status === 429) {
          const retryAfterHeader = res.headers?.get?.('retry-after');
          const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : undefined;
          this.triggerRateLimitCooldown(retryAfterMs, true);
          if (throwOnTransient) throw new TransientMediaError('HTTP 429', 'rate_limited');
          return null;
        }
        if (throwOnTransient && res.status >= 500) {
          throw new TransientMediaError(`HTTP ${res.status}`, 'network');
        }
        return null;
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/') && !ct.startsWith('video/') && !ct.includes('octet-stream')) {
        return null;
      }
      const blob = await res.blob();
      if (blob.size < 64) return null;
      // Reject disguised HTML/XML/JSON error pages returned with image/* headers
      try {
        const headBytes = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
        if (isLikelyHtmlOrJsonBytes(headBytes)) {
          return null;
        }
      } catch {
        // Ignore slice read failures on polyfilled blobs
      }
      return blob;
    } catch (err) {
      if (throwOnTransient && err instanceof TransientMediaError) throw err;
      return null;
    }
  }
}

class TransientMediaError extends Error {
  reasonCode: FetchReasonCode;
  constructor(message: string, reasonCode: FetchReasonCode = 'network') {
    super(message);
    this.reasonCode = reasonCode;
  }
}

class PermanentMediaError extends Error {
  reasonCode: FetchReasonCode;
  diagnostic?: FetchDiagnostic;
  constructor(message: string, reasonCode: FetchReasonCode = 'not_found', diagnostic?: FetchDiagnostic) {
    super(message);
    this.reasonCode = reasonCode;
    this.diagnostic = diagnostic;
  }
}

export const mediaPipeline = new MediaRetrievalPipeline();
