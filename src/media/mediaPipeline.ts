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
import { generateDownscaledThumb } from '../utils/thumbGenerator';
import {
  decodeHtmlEntities,
  extractCdnExpiryMs,
  extractHashtags,
  extractShortcode,
  isCdnUrlExpired,
  isPlaceholderInstagramMediaUrl,
  isSafeHttpUrl,
  isSuspiciousPlaceholderDimensions,
  isVideoMediaUrl,
} from '../utils/instagram';
import { fetchWithTimeout } from '../utils/mediaStatus';
import {
  FETCH_CONFIG,
  getMediaDedupeKey,
  isLikelyAvatarOrMicroThumb,
  scoreInstagramImageCandidate,
} from '../../shared/instagramConfig';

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
  reasonCounts: Partial<Record<FetchReasonCode, number>>;
  partialCount: number;
  followerTabActive: boolean;
  urgentCount: number;
  backgroundStatus: 'idle' | 'background_tab' | 'enriching_avatars' | 'upgrading_partial' | 'refreshing_expiring' | 'recovering';
  pendingAvatarCount: number;
  activeAvatarUsername?: string;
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
  mediaUrl?: string;
  thumbnailUrl?: string;
  resolvedCanonicalUrl?: string;
  isPartialMetadata?: boolean;
  authorAvatarUrl?: string;
}

export interface BatchStreamItem {
  index: number;
  url: string;
  result: any;
}

type BinaryFailureReason =
  | 'cdn_expired'
  | 'rate_limited'
  | 'timeout'
  | 'bad_content_type'
  | 'proxy_failed';

interface BinaryFetchResult {
  blob: Blob | null;
  status?: number;
  failureReason?: BinaryFailureReason;
}

type SnapshotListener = (snapshot: MediaQueueSnapshot) => void;
type CompleteListener = (event: MediaCompletionEvent) => void;
export type AvatarUpdateEvent = { username: string; avatarUrl?: string };
type AvatarUpdateListener = (event: AvatarUpdateEvent) => void;

const RETRY_BACKOFF_MS = [2_000, 8_000, 30_000, 120_000];
const MAX_TRANSIENT_RETRIES = RETRY_BACKOFF_MS.length;
const QUIET_SWEEP_DELAY_MS = 120_000;
const MAX_URGENT_POST_IDS = 40;
const FETCH_POST_TIMEOUT_MS = 18500;
const PROXY_MEDIA_TIMEOUT_MS = 12000;
const PROXY_VIDEO_TIMEOUT_MS = 45000;
const STALLED_JOB_TIMEOUT_MS = 75_000;
const WATCHDOG_INTERVAL_MS = 25_000;
const AVATAR_RETRY_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const EXPIRING_SOON_WINDOW_MS = 2 * 60 * 60 * 1000;
const ENRICHMENT_IDLE_DELAY_MS = 2500;
const ENRICHMENT_STEP_DELAY_MS = 900;
const LOCAL_CHECK_TIMEOUT_MS = 1500;
const RATE_LIMIT_COOLDOWN_MS = 30000;
const AIMD_RECOVERY_SUCCESS_THRESHOLD = 8;
const MAX_CACHED_CAROUSEL_SLIDES = FETCH_CONFIG.MAX_CACHED_CAROUSEL_SLIDES;
const SLIDE_CACHE_CONCURRENCY = FETCH_CONFIG.SLIDE_CACHE_CONCURRENCY;
const GRID_THUMB_MAX_DIM = 480;
const LEADER_LOCK_NAME = 'instasorter-media-pipeline';
const SYNC_CHANNEL_NAME = 'instasorter-media-sync';

function isDataSaverEnabled(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as any).connection;
  if (!conn) return false;
  const eff = conn.effectiveType;
  const slowDownlink = typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.5;
  return Boolean(conn.saveData || eff === '2g' || eff === 'slow-2g' || eff === '3g' || slowDownlink);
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

function detectBlobMimeFromMagicBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  // GIF: 47 49 46 38
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // WebM / MKV: 1A 45 DF A3
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  // MP4 / MOV / AVIF / HEIC: ....ftyp<brand>
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (brand === 'heic' || brand === 'heix' || brand === 'mif1' || brand === 'hevc') return 'image/heic';
    if (brand === 'qt  ') return 'video/quicktime';
    return 'video/mp4';
  }
  return null;
}

function resolveRealMimeType(blob: Blob | null, fallback: string): string {
  const raw = (blob?.type || '').toLowerCase().split(';')[0].trim();
  if (raw && raw !== 'application/octet-stream' && raw !== 'binary/octet-stream') {
    return raw;
  }
  return fallback;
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
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') {
    return generateDownscaledThumb(blob, GRID_THUMB_MAX_DIM, 0.78);
  }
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
      return generateDownscaledThumb(blob, GRID_THUMB_MAX_DIM, 0.78);
    }
    ctx.drawImage(bitmap, 0, 0, tw, th);
    bitmap.close?.();
    const thumb = await canvas.convertToBlob({ type: 'image/webp', quality: 0.78 });
    return thumb && thumb.size > 0 && thumb.size < blob.size ? thumb : null;
  } catch {
    return generateDownscaledThumb(blob, GRID_THUMB_MAX_DIM, 0.78);
  }
}

export class MediaRetrievalPipeline {
  private jobs = new Map<string, MediaJob>();
  private inFlight = new Set<string>();
  private inFlightHeavy = new Set<string>();
  private urgentPostIds = new Set<string>();
  private prefetchedMetaMap = new Map<string, any>();
  private prefetchedWaiters = new Map<string, Promise<any>>();
  private jobControllers = new Map<string, AbortController>();
  private forceRefreshSet = new Set<string>();
  private forceVideoDownloadSet = new Set<string>();
  private creatorAffinityMap = new Map<string, number>();
  private postAuthorMap = new Map<string, string>();
  private isPaused = false;
  private isDispatching = false;
  private cooldownUntil = 0;
  private consecutiveTransientFailures = 0;
  private consecutiveRateLimits = 0;
  private consecutiveSuccesses = 0;
  private aimdConcurrencyCap: number | null = null;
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
  private quietSweepTimer: ReturnType<typeof setTimeout> | null = null;
  private quietSweepScheduled = false;
  private quietSweepDone = false;
  private leaderRecheckTimer: ReturnType<typeof setTimeout> | null = null;
  private hasLeaderLock = false;
  private leaderLockRelease: (() => void) | null = null;
  private followerTabActive = false;
  private syncChannel: BroadcastChannel | null = null;
  private snapshotEmitTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSnapshotEmitAt = 0;
  private rateLimitCooldownMs: number;
  private retryBackoffMs: number[];
  private initialized = false;
  private jobStartedAt = new Map<string, number>();
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private leaderHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private enrichmentTimer: ReturnType<typeof setTimeout> | null = null;
  private isEnriching = false;
  private backgroundStatus: MediaQueueSnapshot['backgroundStatus'] = 'idle';
  private activeAvatarUsername: string | undefined;
  private avatarQueue: string[] = [];
  private avatarQueueSet = new Set<string>();
  private avatarAttemptedAt = new Map<string, number>();
  private avatarListeners = new Set<AvatarUpdateListener>();
  private wakeLockSentinel: any = null;
  private upgradedPartialIds = new Set<string>();
  private refreshedExpiringIds = new Set<string>();
  private lastLeaderHeartbeatAt = 0;

  constructor(options?: { rateLimitCooldownMs?: number; retryBackoffMs?: number[] }) {
    this.rateLimitCooldownMs = options?.rateLimitCooldownMs ?? RATE_LIMIT_COOLDOWN_MS;
    this.retryBackoffMs =
      options?.retryBackoffMs && options.retryBackoffMs.length > 0
        ? options.retryBackoffMs
        : RETRY_BACKOFF_MS;
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.resetTransientFailedRetriesOnReconnect();
        this.emitSnapshot();
        if (!this.isPaused) {
          void this.processLoop();
          this.scheduleEnrichment(1500);
        }
      });
      window.addEventListener('offline', () => {
        void this.syncWakeLock();
        this.emitSnapshot();
      });
      const handleWakeSignal = () => {
        this.checkStalledJobs();
        void this.syncWakeLock();
        if (typeof document !== 'undefined' && document.hidden) {
          this.tryRegisterBackgroundSync();
          this.emitSnapshot();
          return;
        }
        if (this.backgroundStatus === 'background_tab') {
          this.backgroundStatus = 'idle';
        }
        if (!this.isPaused && this.checkOnline()) {
          void this.processLoop();
          this.scheduleEnrichment(1500);
        }
        this.emitSnapshot();
      };
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', handleWakeSignal);
      }
      window.addEventListener('focus', handleWakeSignal);
      window.addEventListener('pageshow', handleWakeSignal);
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          this.syncChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
          this.syncChannel.addEventListener('message', event => {
            const msg = event.data;
            if (!msg || typeof msg !== 'object') return;
            if ((msg.type === 'leader_active' || msg.type === 'leader_heartbeat') && !this.hasLeaderLock) {
              this.lastLeaderHeartbeatAt = Date.now();
              if (!this.followerTabActive) {
                this.followerTabActive = true;
                this.emitSnapshot();
              }
            } else if (msg.type === 'leader_idle' && !this.hasLeaderLock) {
              if (this.followerTabActive) {
                this.followerTabActive = false;
                this.emitSnapshot();
                if (!this.isPaused && this.checkOnline() && this.hasRunnableJobs()) {
                  void this.processLoop();
                }
              }
            }
          });
        } catch {
          this.syncChannel = null;
        }
      }
    }
  }

  public async init(preloadedBookmarks?: Post[]): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    try {
      this.settings = await localDb.getSettings();
      const [persistedJobs, alreadyHealedV2] = await Promise.all([
        localDb.getAllMediaJobs(),
        localDb.getSettingFlag('self_heal_unavailable_v2'),
      ]);
      const now = Date.now();
      const jobsToPersist: MediaJob[] = [];
      let didHealNon404V2 = false;
      for (const job of persistedJobs) {
        let modified = false;
        if (job.status === 'downloading') {
          job.status = 'pending';
          job.nextRetryAt = now;
          job.updatedAt = now;
          modified = true;
        } else if (job.status === 'failed' && !job.permanentFailure) {
          job.status = 'pending';
          job.retryCount = 0;
          job.nextRetryAt = now;
          job.updatedAt = now;
          modified = true;
        }
        // Unstick previously imported Reels that were blocked at priority 3 when downloadVideos is off
        if (job.mediaType === 'video' && job.priority === 3 && job.status === 'pending') {
          job.priority = 1;
          job.nextRetryAt = Math.min(job.nextRetryAt || 0, now);
          job.updatedAt = now;
          modified = true;
        }
        // Always self-heal posts that were wrongly marked permanently unavailable after /api/fetch-post succeeded.
        // On the first launch after upgrading to the oEmbed + transient-aware fetcher, also self-heal
        // previously misclassified non-404 unavailable jobs once without endlessly looping genuinely private posts.
        const isProxyFailOnPublicPost = job.diagnostic?.statusType === 'ok';
        const isNon404LegacyUnavailable =
          !alreadyHealedV2 &&
          Boolean(job.diagnostic) &&
          job.diagnostic?.statusType !== 'not_found' &&
          job.diagnostic?.httpStatus !== 404;
        if (
          job.status === 'not_available' &&
          job.reasonCode !== 'placeholder_suspected' &&
          (isProxyFailOnPublicPost || isNon404LegacyUnavailable)
        ) {
          job.status = 'pending';
          job.permanentFailure = false;
          job.retryCount = 0;
          job.nextRetryAt = now;
          job.lastError = undefined;
          job.updatedAt = now;
          this.forceRefreshSet.add(job.postId);
          modified = true;
          if (isNon404LegacyUnavailable) didHealNon404V2 = true;
        }
        if (modified) {
          jobsToPersist.push(job);
        }
        this.jobs.set(job.postId, job);
      }
      if (jobsToPersist.length > 0) {
        await localDb.bulkPutMediaJobs(jobsToPersist);
      }
      if (!alreadyHealedV2 && (didHealNon404V2 || persistedJobs.length > 0)) {
        await localDb.setSettingFlag('self_heal_unavailable_v2', true);
      }
      // Seed placeholder hash map from preloaded bookmarks (avoids a duplicate 20k IndexedDB scan on startup)
      const bookmarks =
        preloadedBookmarks ?? (await (await localDb.getDb()).getAll('bookmarks'));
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
    void this.syncWakeLock();
    this.emitSnapshot();
    if (!this.isPaused && this.checkOnline()) {
      if (this.hasRunnableJobs()) {
        void this.processLoop();
      } else if (this.settings.backgroundFetchEnabled !== false) {
        this.scheduleEnrichment(1500);
      }
    }
  }

  public getSettings(): StorageSettings {
    return { ...this.settings };
  }

  private checkOnline(): boolean {
    if (typeof navigator === 'undefined') return true;
    return navigator.onLine !== false;
  }

  private isTabHidden(): boolean {
    return typeof document !== 'undefined' && Boolean(document.hidden);
  }

  private tryRegisterBackgroundSync(): void {
    if (!this.hasRunnableJobs() && this.avatarQueue.length === 0) return;
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    try {
      void navigator.serviceWorker.ready
        .then(reg => {
          const sync = (reg as any)?.sync;
          if (sync && typeof sync.register === 'function') {
            return sync.register('instasorter-bg-fetch');
          }
          return undefined;
        })
        .catch(() => {
          // Unsupported or permission denied — safe no-op
        });
    } catch {
      // safe no-op
    }
  }

  private async syncWakeLock(): Promise<void> {
    if (typeof navigator === 'undefined') return;
    const shouldHold =
      Boolean(this.settings.keepAwakeWhileFetching) &&
      !this.isTabHidden() &&
      !this.isPaused &&
      this.checkOnline() &&
      (this.inFlight.size > 0 || this.hasRunnableJobs());
    if (!shouldHold) {
      if (this.wakeLockSentinel) {
        try {
          await this.wakeLockSentinel.release();
        } catch {
          // ignore
        }
        this.wakeLockSentinel = null;
      }
      return;
    }
    if (this.wakeLockSentinel) return;
    const wakeLockApi = (navigator as any).wakeLock;
    if (!wakeLockApi || typeof wakeLockApi.request !== 'function') return;
    try {
      const sentinel = await wakeLockApi.request('screen');
      this.wakeLockSentinel = sentinel;
      sentinel.addEventListener?.('release', () => {
        if (this.wakeLockSentinel === sentinel) {
          this.wakeLockSentinel = null;
        }
      });
    } catch {
      // Browser declined wake lock (e.g. battery saver)
    }
  }

  private resetTransientFailedRetriesOnReconnect(): void {
    const now = Date.now();
    let recovered = 0;
    for (const job of this.jobs.values()) {
      if (
        job.status === 'failed' &&
        !job.permanentFailure &&
        (job.reasonCode === 'timeout' || job.reasonCode === 'network' || job.reasonCode === 'proxy_failed')
      ) {
        job.status = 'pending';
        job.nextRetryAt = now;
        job.updatedAt = now;
        recovered += 1;
        void localDb.putMediaJob(job);
      }
    }
    if (recovered > 0) {
      this.backgroundStatus = 'recovering';
      setTimeout(() => {
        if (this.backgroundStatus === 'recovering') {
          this.backgroundStatus = 'idle';
          this.emitSnapshot();
        }
      }, 3000);
    }
  }

  private startWatchdog(): void {
    if (this.watchdogTimer || typeof setInterval === 'undefined') return;
    this.watchdogTimer = setInterval(() => {
      this.checkStalledJobs();
      if (this.inFlight.size === 0 && !this.hasRunnableJobs() && !this.isEnriching) {
        this.stopWatchdog();
      }
    }, WATCHDOG_INTERVAL_MS);
    (this.watchdogTimer as any)?.unref?.();
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private checkStalledJobs(): void {
    const now = Date.now();
    let recovered = 0;
    for (const [postId, startedAt] of Array.from(this.jobStartedAt.entries())) {
      if (now - startedAt <= STALLED_JOB_TIMEOUT_MS) continue;
      const controller = this.jobControllers.get(postId);
      if (controller) {
        try {
          controller.abort(new DOMException('Stalled job watchdog abort', 'TimeoutError'));
        } catch {
          // ignore
        }
      }
      this.jobStartedAt.delete(postId);
      this.jobControllers.delete(postId);
      this.inFlight.delete(postId);
      this.inFlightHeavy.delete(postId);
      const job = this.jobs.get(postId);
      if (job && job.status === 'downloading') {
        job.status = 'pending';
        job.nextRetryAt = now + 1000;
        job.updatedAt = now;
        void localDb.putMediaJob(job);
        recovered += 1;
      }
    }
    if (recovered > 0) {
      this.backgroundStatus = 'recovering';
      this.emitSnapshot(true);
      setTimeout(() => {
        if (this.backgroundStatus === 'recovering') {
          this.backgroundStatus = 'idle';
          this.emitSnapshot();
        }
      }, 3000);
      if (!this.isPaused && this.checkOnline()) {
        void this.processLoop();
      }
    }
  }

  public onAvatarUpdated(listener: AvatarUpdateListener): () => void {
    this.avatarListeners.add(listener);
    return () => this.avatarListeners.delete(listener);
  }

  private emitAvatarUpdated(event: AvatarUpdateEvent): void {
    for (const listener of this.avatarListeners) {
      try {
        listener(event);
      } catch (e) {
        console.error('Avatar listener error:', e);
      }
    }
  }

  public requestCreatorAvatar(username: string): void {
    const clean = (username || '').trim().replace(/^@/, '').toLowerCase();
    if (!clean || clean === 'instagram_user' || !/^[a-z0-9_.]{1,30}$/.test(clean)) return;
    const lastAttempt = this.avatarAttemptedAt.get(clean) || 0;
    if (Date.now() - lastAttempt < AVATAR_RETRY_COOLDOWN_MS) return;
    if (this.avatarQueueSet.has(clean)) return;
    this.avatarQueueSet.add(clean);
    this.avatarQueue.push(clean);
    this.scheduleEnrichment(1000);
  }

  public queueMissingCreatorAvatars(usernames: string[]): void {
    if (this.settings.backgroundFetchEnabled === false) return;
    let added = 0;
    const now = Date.now();
    for (const raw of usernames) {
      const clean = (raw || '').trim().replace(/^@/, '').toLowerCase();
      if (!clean || clean === 'instagram_user' || !/^[a-z0-9_.]{1,30}$/.test(clean)) continue;
      if (this.avatarQueueSet.has(clean)) continue;
      const lastAttempt = this.avatarAttemptedAt.get(clean) || 0;
      if (now - lastAttempt < AVATAR_RETRY_COOLDOWN_MS) continue;
      this.avatarQueueSet.add(clean);
      this.avatarQueue.push(clean);
      added += 1;
    }
    if (added > 0) {
      this.emitSnapshot();
      this.scheduleEnrichment(ENRICHMENT_IDLE_DELAY_MS);
    }
  }

  private async cacheCreatorAvatarBlob(username: string, avatarUrl: string): Promise<void> {
    const clean = username.trim().replace(/^@/, '').toLowerCase();
    if (!clean || !isSafeHttpUrl(avatarUrl)) return;
    try {
      const existing = await localDb.getMediaBlob(`avatar__${clean}`);
      if (existing && existing.byteSize > 64) return;
      const proxied = `/api/proxy-image?url=${encodeURIComponent(avatarUrl)}&w=160&q=74`;
      const blob = await this.tryFetchBinary(proxied, false, 9000);
      if (blob && blob.size > 64) {
        await localDb.saveCreatorAvatarBlob(clean, blob, blob.type || 'image/jpeg');
      }
    } catch {
      // Non-fatal: remote proxy fallback still works
    }
  }

  private scheduleEnrichment(delayMs = ENRICHMENT_IDLE_DELAY_MS): void {
    if (this.settings.backgroundFetchEnabled === false) return;
    if (this.enrichmentTimer || this.isEnriching) return;
    if (typeof setTimeout === 'undefined') return;
    this.enrichmentTimer = setTimeout(() => {
      this.enrichmentTimer = null;
      void this.runBackgroundEnrichment();
    }, delayMs);
    (this.enrichmentTimer as any)?.unref?.();
  }

  private async runBackgroundEnrichment(): Promise<void> {
    if (this.isEnriching) return;
    if (this.settings.backgroundFetchEnabled === false) return;
    if (this.isPaused || !this.checkOnline() || Date.now() < this.cooldownUntil || this.circuitBreakerOpen) {
      return;
    }
    if (this.inFlight.size > 0 || this.hasRunnableJobs()) {
      return;
    }
    this.isEnriching = true;
    try {
      // 1. Gently fetch missing creator profile pictures one at a time
      if (this.avatarQueue.length > 0) {
        const username = this.avatarQueue.shift()!;
        this.avatarQueueSet.delete(username);
        const lastAttempt = this.avatarAttemptedAt.get(username) || 0;
        if (Date.now() - lastAttempt >= AVATAR_RETRY_COOLDOWN_MS) {
          this.avatarAttemptedAt.set(username, Date.now());
          this.activeAvatarUsername = username;
          this.backgroundStatus = 'enriching_avatars';
          this.emitSnapshot();
          try {
            const res = await fetchWithTimeout(
              '/api/fetch-creator-avatar',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ username }),
              },
              10000
            );
            if (res.status === 429) {
              this.triggerRateLimitCooldown(undefined, true);
              this.avatarQueue.unshift(username);
              this.avatarQueueSet.add(username);
              return;
            }
            if (res.ok) {
              const data = await res.json();
              if (data?.success && typeof data.avatarUrl === 'string' && isSafeHttpUrl(data.avatarUrl)) {
                await localDb.saveCreatorAvatarMeta(username, data.avatarUrl);
                await this.cacheCreatorAvatarBlob(username, data.avatarUrl);
                this.emitAvatarUpdated({ username, avatarUrl: data.avatarUrl });
              }
            }
          } catch {
            // Leave timestamp set to avoid hammering on offline/transient failures
          } finally {
            this.activeAvatarUsername = undefined;
          }
        }
        return;
      }

      // 2. Gently upgrade a small batch of partial oEmbed posts when completely idle
      const bookmarks = await localDb.getAllBookmarks();
      const partialCandidates = bookmarks
        .filter(
          p =>
            p.isPartialMetadata &&
            !this.upgradedPartialIds.has(p.id) &&
            isSafeHttpUrl(p.postUrl) &&
            p.mediaStatus !== 'downloading'
        )
        .slice(0, 4);
      if (partialCandidates.length > 0) {
        this.backgroundStatus = 'upgrading_partial';
        this.emitSnapshot();
        for (const post of partialCandidates) {
          this.upgradedPartialIds.add(post.id);
          this.enqueuePost(post, 4, true);
        }
        return;
      }

      // 3. Gently refresh CDN URLs expiring within 2 hours
      const now = Date.now();
      const expiringCandidates = bookmarks
        .filter(p => {
          if (this.refreshedExpiringIds.has(p.id) || p.mediaStatus !== 'cached') return false;
          const url = p.mediaUrl || p.thumbnailUrl;
          if (!url) return false;
          const exp = extractCdnExpiryMs(url);
          return typeof exp === 'number' && exp > now && exp - now < EXPIRING_SOON_WINDOW_MS;
        })
        .slice(0, 4);
      if (expiringCandidates.length > 0) {
        this.backgroundStatus = 'refreshing_expiring';
        this.emitSnapshot();
        for (const post of expiringCandidates) {
          this.refreshedExpiringIds.add(post.id);
          this.enqueuePost(post, 4, true);
        }
      }
    } finally {
      this.isEnriching = false;
      this.activeAvatarUsername = undefined;
      if (this.avatarQueue.length > 0 && !this.isPaused && this.checkOnline() && Date.now() >= this.cooldownUntil) {
        this.scheduleEnrichment(ENRICHMENT_STEP_DELAY_MS);
      } else if (
        this.backgroundStatus === 'enriching_avatars' ||
        this.backgroundStatus === 'upgrading_partial' ||
        this.backgroundStatus === 'refreshing_expiring'
      ) {
        this.backgroundStatus = this.isTabHidden() && this.inFlight.size > 0 ? 'background_tab' : 'idle';
      }
      this.emitSnapshot();
    }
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
    let partialCount = 0;
    const reasonCounts: Partial<Record<FetchReasonCode, number>> = {};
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
      if (job.reasonCode && job.reasonCode !== 'ok') {
        reasonCounts[job.reasonCode] = (reasonCounts[job.reasonCode] || 0) + 1;
      }
      if (job.isPartialMetadata || job.reasonCode === 'oembed_partial') {
        partialCount += 1;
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
      reasonCounts,
      partialCount,
      followerTabActive: this.followerTabActive,
      urgentCount: this.urgentPostIds.size,
      backgroundStatus:
        this.backgroundStatus !== 'idle'
          ? this.backgroundStatus
          : this.isTabHidden() && (this.inFlight.size > 0 || pending > 0)
          ? 'background_tab'
          : 'idle',
      pendingAvatarCount: this.avatarQueue.length,
      activeAvatarUsername: this.activeAvatarUsername,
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
    const throttleMs = this.jobs.size > 2000 ? 600 : 220;
    const elapsed = Date.now() - this.lastSnapshotEmitAt;
    if (immediate || elapsed >= throttleMs) {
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
      }, throttleMs - elapsed);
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
      (post.lastAccessedAt > now - 14 * 24 * 60 * 60 * 1000 ? 1 : 2);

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
    this.inFlightHeavy.clear();
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.quietSweepTimer) {
      clearTimeout(this.quietSweepTimer);
      this.quietSweepTimer = null;
      this.quietSweepScheduled = false;
    }
    if (this.leaderRecheckTimer) {
      clearTimeout(this.leaderRecheckTimer);
      this.leaderRecheckTimer = null;
    }
    this.releaseLeaderLock();
    this.emitSnapshot(true);
  }

  public resume(): void {
    this.isPaused = false;
    this.cooldownUntil = 0;
    this.circuitBreakerOpen = false;
    this.consecutiveTransientFailures = 0;
    this.consecutiveRateLimits = 0;
    this.consecutiveSuccesses = 0;
    this.aimdConcurrencyCap = null;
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

  /**
   * Moves currently visible / user-opened post IDs to the front of the download queue
   * so thumbnails and previews in the viewport resolve ahead of background backlog.
   */
  public prioritizeVisiblePosts(postIds: string[]): void {
    if (!postIds || postIds.length === 0) return;
    let promoted = false;
    for (const id of postIds) {
      if (!id) continue;
      if (this.urgentPostIds.has(id)) {
        // Refresh insertion order
        this.urgentPostIds.delete(id);
      }
      this.urgentPostIds.add(id);
      const job = this.jobs.get(id);
      if (job && job.status === 'pending' && job.nextRetryAt > Date.now()) {
        job.nextRetryAt = 0;
        promoted = true;
      } else if (job && job.status === 'pending') {
        promoted = true;
      }
    }
    while (this.urgentPostIds.size > MAX_URGENT_POST_IDS) {
      const oldest = this.urgentPostIds.values().next().value;
      if (oldest === undefined) break;
      this.urgentPostIds.delete(oldest);
    }
    if (promoted) {
      this.emitSnapshot();
      if (!this.isPaused && this.checkOnline()) {
        void this.processLoop();
      }
    }
  }

  /**
   * Requests a lazy background upgrade for an oEmbed-partial post so full caption,
   * HD video URL, and carousel slides fill in without resetting cached media.
   */
  public requestMetadataUpgrade(postId: string): void {
    const job = this.jobs.get(postId);
    if (!job || this.inFlight.has(postId)) return;
    if (!job.isPartialMetadata && job.reasonCode !== 'oembed_partial') return;
    job.status = 'pending';
    job.permanentFailure = false;
    job.retryCount = 0;
    job.nextRetryAt = 0;
    job.priority = 1;
    job.updatedAt = Date.now();
    this.forceRefreshSet.add(postId);
    this.urgentPostIds.add(postId);
    void localDb.putMediaJob(job);
    this.emitSnapshot();
    if (!this.isPaused && this.checkOnline()) {
      void this.processLoop();
    }
  }

  /**
   * Queues all posts that currently only have partial oEmbed metadata for a full embed upgrade.
   */
  public async upgradePartialPosts(): Promise<number> {
    const changed: MediaJob[] = [];
    for (const job of this.jobs.values()) {
      if (job.isPartialMetadata || job.reasonCode === 'oembed_partial') {
        job.status = 'pending';
        job.permanentFailure = false;
        job.retryCount = 0;
        job.nextRetryAt = 0;
        job.updatedAt = Date.now();
        this.forceRefreshSet.add(job.postId);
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
   * Retries ONLY the missing/failed slide indices of carousels without resetting slide 0.
   */
  public async retryFailedSlides(postId?: string): Promise<number> {
    const db = await localDb.getDb();
    const targets: Post[] = [];
    if (postId) {
      const single = await db.get('bookmarks', postId);
      if (single) targets.push(single);
    } else {
      const all = await db.getAll('bookmarks');
      for (const p of all) {
        if (p.failedSlideIndices && p.failedSlideIndices.length > 0 && p.additionalSlides?.length) {
          targets.push(p);
        }
      }
    }
    let retriedSlides = 0;
    for (const post of targets) {
      const failedIndices = (post.failedSlideIndices || []).filter(
        idx => idx > 0 && idx < (post.additionalSlides?.length || 0)
      );
      if (failedIndices.length === 0 || !post.additionalSlides) continue;
      const res = await this.cacheAdditionalSlides(
        post.id,
        post.additionalSlides,
        false,
        undefined,
        failedIndices,
        true
      );
      const mergedCached = new Set([...(post.cachedSlideIndices || [0]), ...res.cachedSlideIndices]);
      post.cachedSlideIndices = Array.from(mergedCached).sort((a, b) => a - b);
      post.failedSlideIndices = res.failedSlideIndices;
      post.additionalSlides = res.slides;
      await db.put('bookmarks', post);
      retriedSlides += res.cachedSlideIndices.filter(idx => failedIndices.includes(idx)).length;
      const job = this.jobs.get(post.id);
      if (job && res.failedSlideIndices.length === 0 && job.reasonCode === 'incomplete_carousel') {
        job.reasonCode = 'ok';
        job.updatedAt = Date.now();
        await localDb.putMediaJob(job);
      }
      this.emitComplete({
        postId: post.id,
        mediaStatus: post.mediaStatus,
        thumbnailStatus: post.thumbnailStatus,
        additionalSlides: post.additionalSlides,
        cachedSlideIndices: post.cachedSlideIndices,
        failedSlideIndices: post.failedSlideIndices,
        expectedCarouselSlides: post.additionalSlides.length,
        reasonCode: res.failedSlideIndices.length === 0 ? 'ok' : 'incomplete_carousel',
      });
    }
    if (targets.length > 0) this.emitSnapshot();
    return retriedSlides;
  }

  public async retryByReason(reason: FetchReasonCode): Promise<number> {
    if (reason === 'oembed_partial') {
      return this.upgradePartialPosts();
    }
    const changed: MediaJob[] = [];
    for (const job of this.jobs.values()) {
      if (job.reasonCode === reason) {
        job.status = 'pending';
        job.permanentFailure = false;
        job.retryCount = 0;
        job.nextRetryAt = 0;
        job.lastError = undefined;
        job.updatedAt = Date.now();
        if (
          reason === 'incomplete_carousel' ||
          reason === 'placeholder_suspected' ||
          reason === 'cdn_expired' ||
          reason === 'embed_blocked' ||
          reason === 'age_restricted' ||
          reason === 'deleted_404'
        ) {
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
   * Re-checks all posts previously marked unavailable (excluding detected placeholders),
   * bypassing the server negative cache so public posts with updated embed/OpenGraph availability recover.
   */
  public async retryUnavailable(): Promise<number> {
    const changed: MediaJob[] = [];
    for (const job of this.jobs.values()) {
      if (job.status === 'not_available' && job.reasonCode !== 'placeholder_suspected') {
        job.status = 'pending';
        job.permanentFailure = false;
        job.retryCount = 0;
        job.nextRetryAt = 0;
        job.lastError = undefined;
        job.reasonCode = undefined;
        job.updatedAt = Date.now();
        this.forceRefreshSet.add(job.postId);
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
   * Proactively refreshes signed CDN URLs expiring within the next `withinHours` hours
   * so media keeps playing smoothly before links break.
   */
  public async refreshExpiringLinks(withinHours = 4): Promise<number> {
    const db = await localDb.getDb();
    const bookmarks = await db.getAll('bookmarks');
    const thresholdMs = Date.now() + withinHours * 3600_000;
    let count = 0;
    for (const post of bookmarks) {
      if (!isSafeHttpUrl(post.postUrl)) continue;
      const urls = [post.mediaUrl, post.thumbnailUrl, ...(post.additionalSlides || []).map(s => s.url)];
      const expiringSoon = urls.some(u => {
        if (!u) return false;
        const exp = extractCdnExpiryMs(u);
        return typeof exp === 'number' && exp > 0 && exp <= thresholdMs;
      });
      if (expiringSoon) {
        this.enqueuePost(post, 3, true);
        count += 1;
      }
    }
    return count;
  }

  /**
   * Records a user interaction (open/favorite/pin) to boost predictive pre-fetching for that creator.
   */
  public recordCreatorInteraction(username?: string | null, weight = 1): void {
    const clean = (username || '').trim().replace(/^@/, '').toLowerCase();
    if (!clean) return;
    const prev = this.creatorAffinityMap.get(clean) || 0;
    this.creatorAffinityMap.set(clean, prev + Math.max(0.5, weight));
    this.persistCreatorAffinity();
  }

  public getCreatorAffinity(postIdOrUsername: string): number {
    const mapped = this.postAuthorMap.get(postIdOrUsername) || postIdOrUsername;
    const clean = (mapped || '').trim().replace(/^@/, '').toLowerCase();
    return clean ? this.creatorAffinityMap.get(clean) || 0 : 0;
  }

  private persistCreatorAffinity(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const top = Array.from(this.creatorAffinityMap.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 200);
      localStorage.setItem('instasorter_creator_affinity', JSON.stringify(top));
    } catch {
      // ignore storage errors
    }
  }

  private recomputeCreatorAffinity(bookmarks: Post[]): void {
    const now = Date.now();
    const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;
    const scores = new Map<string, number>();
    for (let i = 0; i < bookmarks.length; i++) {
      const p = bookmarks[i];
      const handle = (p.creatorUsername || '').trim().replace(/^@/, '').toLowerCase();
      if (!handle) continue;
      this.postAuthorMap.set(p.id, handle);
      let s = scores.get(handle) || 0;
      s += 0.25;
      if (p.isFavorite) s += 3;
      if (p.pinnedMedia) s += 2;
      const lastTouch = p.lastOpenedAt || p.lastAccessedAt || 0;
      if (lastTouch >= thirtyDaysAgo) s += 2.5;
      else if (lastTouch > 0) s += 1;
      scores.set(handle, s);
    }
    this.creatorAffinityMap = scores;
    this.persistCreatorAffinity();
  }

  private dedupeCandidateUrls(urls: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const u of urls) {
      if (!u) continue;
      const key = getMediaDedupeKey(u);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(u);
    }
    return out;
  }

  /**
   * Queues full MP4 video caching for Reels (all, favorites-only, or favorites+pinned),
   * prioritized by creator affinity so your most-opened/favorited creators load first.
   */
  public async cacheAllReelVideos(options?: {
    favoritesOnly?: boolean;
    pinnedOrFavoritesOnly?: boolean;
  }): Promise<number> {
    const db = await localDb.getDb();
    const bookmarks = await db.getAll('bookmarks');
    this.recomputeCreatorAffinity(bookmarks);
    const now = Date.now();
    const batch: MediaJob[] = [];
    for (let i = 0; i < bookmarks.length; i++) {
      const post = bookmarks[i];
      const isReelOrVid = post.isReel || post.mediaType === 'video';
      if (!isReelOrVid || post.hasVideoCache) continue;
      if (options?.favoritesOnly && !post.isFavorite) continue;
      if (options?.pinnedOrFavoritesOnly && !post.isFavorite && !post.pinnedMedia) continue;
      if (!isSafeHttpUrl(post.postUrl)) continue;
      this.forceVideoDownloadSet.add(post.id);
      this.forceRefreshSet.add(post.id);
      const rawCandidates = (post.mediaRefs || [])
        .map(r => r.url)
        .filter((u): u is string => Boolean(u) && !isCdnUrlExpired(u));
      if (
        post.thumbnailUrl &&
        !isCdnUrlExpired(post.thumbnailUrl) &&
        !rawCandidates.includes(post.thumbnailUrl)
      ) {
        rawCandidates.unshift(post.thumbnailUrl);
      }
      const candidateUrls = this.dedupeCandidateUrls(rawCandidates);
      batch.push({
        postId: post.id,
        shortcode: post.shortcode,
        postUrl: post.postUrl,
        candidateUrls,
        mediaType: post.mediaType,
        priority: post.isFavorite || post.pinnedMedia ? 1 : 2,
        status: 'pending',
        retryCount: 0,
        nextRetryAt: 0,
        createdAt: now,
        updatedAt: now,
      });
    }
    // Order by creator affinity descending so favorite/most-opened creators cache first
    batch.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return this.getCreatorAffinity(b.postId) - this.getCreatorAffinity(a.postId);
    });
    if (batch.length > 0) {
      await this.enqueueJobs(batch, true);
    }
    return batch.length;
  }

  /**
   * Queues posts that are pending, failed (retryable), or missing their local media blob
   * before running a full backup archive. Leaves unavailable/deleted posts untouched to
   * preserve account safety.
   */
  public async queueMissingPostsForBackup(posts: Post[]): Promise<number> {
    const existingKeys = await localDb.getMediaBlobKeySet();
    const now = Date.now();
    const normalBatch: MediaJob[] = [];
    const forceBatch: MediaJob[] = [];
    for (let i = 0; i < posts.length; i++) {
      const post = posts[i];
      if (post.mediaStatus === 'not_available' || post.mediaStatus === 'downloading') continue;
      if (!isSafeHttpUrl(post.postUrl)) continue;
      const hasAnyLocal =
        existingKeys.has(post.id) ||
        existingKeys.has(`${post.id}__poster`) ||
        existingKeys.has(`${post.id}__thumb`);
      const needsFetch =
        post.mediaStatus === 'pending' ||
        post.mediaStatus === 'failed' ||
        !hasAnyLocal;
      if (!needsFetch) continue;
      const existingJob = this.jobs.get(post.id);
      if (existingJob?.permanentFailure && post.mediaStatus !== 'cached') continue;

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
      const job: MediaJob = {
        postId: post.id,
        shortcode: post.shortcode,
        postUrl: post.postUrl,
        candidateUrls,
        mediaType: post.mediaType,
        priority: 3,
        status: 'pending',
        retryCount: 0,
        nextRetryAt: 0,
        createdAt: now,
        updatedAt: now,
      };
      if (!hasAnyLocal && post.mediaStatus === 'cached') {
        forceBatch.push(job);
      } else {
        normalBatch.push(job);
      }
    }
    const total = normalBatch.length + forceBatch.length;
    if (normalBatch.length > 0) {
      await this.enqueueJobs(normalBatch, false);
    }
    if (forceBatch.length > 0) {
      await this.enqueueJobs(forceBatch, true);
    }
    if (total > 0) {
      this.isPaused = false;
      this.emitSnapshot();
      void this.processLoop();
    }
    return total;
  }

  /**
   * Audits all media jobs & bookmarks to distinguish temporary blocks/rate limits
   * from truly unavailable posts and expiring CDN links.
   */
  public async auditLinkHealth(): Promise<{
    healthy: number;
    expiringSoon: number;
    rateLimited: number;
    transientFailed: number;
    unavailable: number;
  }> {
    const db = await localDb.getDb();
    const bookmarks = await db.getAll('bookmarks');
    const thresholdMs = Date.now() + 6 * 3600_000;
    let healthy = 0;
    let expiringSoon = 0;
    let rateLimited = 0;
    let transientFailed = 0;
    let unavailable = 0;

    for (const post of bookmarks) {
      const job = this.jobs.get(post.id);
      if (job?.reasonCode === 'rate_limited' || job?.reasonCode === 'challenge') {
        rateLimited++;
      } else if (post.mediaStatus === 'not_available') {
        unavailable++;
      } else if (post.mediaStatus === 'failed') {
        transientFailed++;
      } else {
        healthy++;
      }
      const urls = [post.mediaUrl, post.thumbnailUrl];
      if (
        urls.some(u => {
          const exp = u ? extractCdnExpiryMs(u) : null;
          return typeof exp === 'number' && exp > Date.now() && exp <= thresholdMs;
        })
      ) {
        expiringSoon++;
      }
    }

    return { healthy, expiringSoon, rateLimited, transientFailed, unavailable };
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
      credentials: 'include',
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

      const meta = await localDb.getMediaMeta(post.id);
      if (meta && meta.byteSize > 0) {
        if (isMarkedCached) {
          verifiedCount += 1;
          if (
            post.mediaSizeBytes !== meta.byteSize ||
            post.thumbnailStatus !== 'loaded' ||
            post.mediaError
          ) {
            modifiedBookmarks.push({
              ...post,
              mediaSizeBytes: meta.byteSize,
              cachedMimeType: post.cachedMimeType || (meta.mediaKind === 'video' ? 'video/mp4' : 'image/jpeg'),
              hasVideoCache: meta.mediaKind === 'video',
              thumbnailStatus: 'loaded',
              mediaError: undefined,
            });
            repairedCount += 1;
          }
        } else {
          checkedCount += 1;
          verifiedCount += 1;
          repairedCount += 1;
          const storedBlob = await localDb.getMediaBlob(post.id);
          const mimeType = storedBlob?.mimeType || post.cachedMimeType || (meta.mediaKind === 'video' ? 'video/mp4' : 'image/jpeg');
          modifiedBookmarks.push({
            ...post,
            mediaStatus: 'cached',
            thumbnailStatus: 'loaded',
            mediaSizeBytes: meta.byteSize,
            cachedMimeType: mimeType,
            hasVideoCache: meta.mediaKind === 'video',
            mediaError: undefined,
          });
          const existingJob = this.jobs.get(post.id);
          if (existingJob && existingJob.status !== 'cached') {
            existingJob.status = 'cached';
            existingJob.byteSize = meta.byteSize;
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

  private isHeavyJob(job: MediaJob): boolean {
    if (this.forceVideoDownloadSet.has(job.postId)) return true;
    return (
      job.mediaType === 'video' &&
      this.settings.downloadVideos &&
      !this.settings.lazyVideoCaching &&
      !isDataSaverEnabled()
    );
  }

  /**
   * Single-pass O(N) top-K selection with viewport urgency priority and dedicated
   * fast thumbnail vs. heavy video lane separation.
   */
  private pickNextBatch(maxCount: number, totalLimit: number): MediaJob[] {
    if (maxCount <= 0) return [];
    const now = Date.now();
    const maxHeavy = totalLimit >= 2 ? totalLimit - 1 : 1;
    let activeHeavy = this.inFlightHeavy.size;

    const scoreCmp = (a: MediaJob, b: MediaJob): number => {
      const aUrgent = this.urgentPostIds.has(a.postId) ? 0 : 1;
      const bUrgent = this.urgentPostIds.has(b.postId) ? 0 : 1;
      if (aUrgent !== bUrgent) return aUrgent - bUrgent;
      const aHeavy = this.isHeavyJob(a) ? 1 : 0;
      const bHeavy = this.isHeavyJob(b) ? 1 : 0;
      if (aHeavy !== bHeavy) return aHeavy - bHeavy;
      if (a.priority !== b.priority) return a.priority - b.priority;
      // Predictive pre-fetch boost: prioritize high-affinity creators within the same tier
      const affDiff = this.getCreatorAffinity(b.postId) - this.getCreatorAffinity(a.postId);
      if (Math.abs(affDiff) >= 1) return affDiff;
      return a.createdAt - b.createdAt;
    };

    const top: MediaJob[] = [];
    const heavyTop: MediaJob[] = [];

    for (const job of this.jobs.values()) {
      if (
        job.status !== 'pending' ||
        this.inFlight.has(job.postId) ||
        job.nextRetryAt > now ||
        !this.isPriorityAllowed(job.priority)
      ) {
        continue;
      }

      const bucket = this.isHeavyJob(job) && totalLimit >= 2 ? heavyTop : top;
      const cap = maxCount;
      if (bucket.length < cap) {
        bucket.push(job);
        bucket.sort(scoreCmp);
        continue;
      }
      const worst = bucket[bucket.length - 1];
      if (scoreCmp(job, worst) < 0) {
        bucket[bucket.length - 1] = job;
        bucket.sort(scoreCmp);
      }
    }

    // Prioritize urgent/lightweight jobs first, reserving at least 1 slot for thumbnails when limit >= 2
    const picked: MediaJob[] = [];
    const combined = [...top];
    for (const hj of heavyTop) {
      if (this.urgentPostIds.has(hj.postId)) {
        combined.unshift(hj);
      }
    }
    const seen = new Set<string>();
    for (const candidate of combined) {
      if (picked.length >= maxCount) break;
      if (seen.has(candidate.postId)) continue;
      const heavy = this.isHeavyJob(candidate);
      if (heavy && activeHeavy >= maxHeavy) continue;
      if (heavy) activeHeavy += 1;
      seen.add(candidate.postId);
      picked.push(candidate);
    }
    for (const hj of heavyTop) {
      if (picked.length >= maxCount) break;
      if (seen.has(hj.postId)) continue;
      if (activeHeavy >= maxHeavy) break;
      activeHeavy += 1;
      seen.add(hj.postId);
      picked.push(hj);
    }

    return picked;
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
    } else {
      this.scheduleQuietCleanupSweep();
    }
  }

  private scheduleQuietCleanupSweep(): void {
    if (this.quietSweepDone || this.quietSweepScheduled || this.isPaused) return;
    let hasRetryableFailure = false;
    for (const job of this.jobs.values()) {
      if (
        job.status === 'failed' ||
        (job.status === 'pending' && job.nextRetryAt > Date.now()) ||
        job.reasonCode === 'timeout' ||
        job.reasonCode === 'rate_limited'
      ) {
        hasRetryableFailure = true;
        break;
      }
    }
    if (!hasRetryableFailure) return;
    this.quietSweepScheduled = true;
    this.quietSweepTimer = setTimeout(() => {
      this.quietSweepTimer = null;
      this.quietSweepScheduled = false;
      this.quietSweepDone = true;
      if (this.isPaused || !this.checkOnline()) return;
      const changed: MediaJob[] = [];
      for (const job of this.jobs.values()) {
        if (
          job.status === 'failed' &&
          !job.permanentFailure &&
          (job.reasonCode === 'timeout' ||
            job.reasonCode === 'network' ||
            job.reasonCode === 'rate_limited' ||
            job.reasonCode === 'proxy_failed')
        ) {
          job.status = 'pending';
          job.retryCount = 0;
          job.nextRetryAt = 0;
          job.updatedAt = Date.now();
          changed.push(job);
        }
      }
      if (changed.length > 0) {
        void localDb.bulkPutMediaJobs(changed).then(() => {
          this.emitSnapshot();
          void this.processLoop();
        });
      }
    }, QUIET_SWEEP_DELAY_MS);
    (this.quietSweepTimer as any)?.unref?.();
  }

  private async ensureLeaderLock(): Promise<boolean> {
    if (this.hasLeaderLock) return true;
    const locksApi = typeof navigator !== 'undefined' ? (navigator as any).locks : undefined;
    if (!locksApi || typeof locksApi.request !== 'function') {
      return true;
    }
    return new Promise<boolean>(resolve => {
      let settled = false;
      try {
        void locksApi.request(LEADER_LOCK_NAME, { ifAvailable: true }, async (lock: any) => {
          if (!lock) {
            if (!settled) {
              settled = true;
              this.followerTabActive = true;
              this.emitSnapshot();
              if (!this.leaderRecheckTimer) {
                this.leaderRecheckTimer = setTimeout(() => {
                  this.leaderRecheckTimer = null;
                  if (!this.isPaused && this.checkOnline() && this.hasRunnableJobs()) {
                    void this.processLoop();
                  }
                }, 3500);
                (this.leaderRecheckTimer as any)?.unref?.();
              }
              resolve(false);
            }
            return;
          }
          this.hasLeaderLock = true;
          this.followerTabActive = false;
          try {
            this.syncChannel?.postMessage({ type: 'leader_active', ts: Date.now() });
          } catch {
            // ignore
          }
          if (!this.leaderHeartbeatTimer && typeof setInterval !== 'undefined') {
            this.leaderHeartbeatTimer = setInterval(() => {
              if (!this.hasLeaderLock) return;
              try {
                this.syncChannel?.postMessage({ type: 'leader_heartbeat', ts: Date.now() });
              } catch {
                // ignore
              }
            }, 12_000);
            (this.leaderHeartbeatTimer as any)?.unref?.();
          }
          await new Promise<void>(release => {
            this.leaderLockRelease = () => {
              this.leaderLockRelease = null;
              this.hasLeaderLock = false;
              if (this.leaderHeartbeatTimer) {
                clearInterval(this.leaderHeartbeatTimer);
                this.leaderHeartbeatTimer = null;
              }
              try {
                this.syncChannel?.postMessage({ type: 'leader_idle', ts: Date.now() });
              } catch {
                // ignore
              }
              release();
            };
            if (!settled) {
              settled = true;
              resolve(true);
            }
          });
        });
      } catch {
        if (!settled) {
          settled = true;
          resolve(true);
        }
      }
    });
  }

  private releaseLeaderLock(): void {
    if (this.leaderLockRelease) {
      this.leaderLockRelease();
    }
  }

  private resolveBatchMetadata(jobs: MediaJob[]): void {
    const urlsToPrefetch: string[] = [];
    for (const job of jobs) {
      if (this.forceRefreshSet.has(job.postId)) continue;
      if (!isSafeHttpUrl(job.postUrl)) continue;
      if (this.prefetchedMetaMap.has(job.postUrl) || this.prefetchedWaiters.has(job.postUrl)) {
        continue;
      }
      const hasValidCandidate = job.candidateUrls.some(
        u => !isPlaceholderInstagramMediaUrl(u) && !isCdnUrlExpired(u)
      );
      if (!hasValidCandidate) {
        urlsToPrefetch.push(job.postUrl);
      }
    }
    if (urlsToPrefetch.length < 2) return;

    const resolvers = new Map<string, (val: any) => void>();
    for (const url of urlsToPrefetch) {
      const waiter = new Promise<any>(resolve => {
        resolvers.set(url, resolve);
      });
      this.prefetchedWaiters.set(url, waiter);
    }

    void this.fetchBatchStreaming(urlsToPrefetch, item => {
      if (item?.url && item.result) {
        this.prefetchedMetaMap.set(item.url, item.result);
        const resolve = resolvers.get(item.url);
        if (resolve) {
          resolvers.delete(item.url);
          resolve(item.result);
        }
        this.prefetchedWaiters.delete(item.url);
      }
    })
      .catch(() => {
        // Fallback to per-job /api/fetch-post inside executeJob
      })
      .finally(() => {
        for (const [url, resolve] of resolvers.entries()) {
          this.prefetchedWaiters.delete(url);
          resolve(null);
        }
      });
  }

  private getEffectiveConcurrencyLimit(): number {
    const baseLimit = Math.max(1, Math.min(8, this.settings.concurrencyLimit || 3));
    const tabLimit = this.isTabHidden() ? Math.min(2, baseLimit) : baseLimit;
    const networkLimit = isDataSaverEnabled() ? Math.min(2, tabLimit) : tabLimit;
    if (this.aimdConcurrencyCap !== null) {
      return Math.max(1, Math.min(networkLimit, this.aimdConcurrencyCap));
    }
    return networkLimit;
  }

  private triggerRateLimitCooldown(retryAfterMs?: number, isCircuitBreaker = false): void {
    this.consecutiveRateLimits += 1;
    this.consecutiveSuccesses = 0;
    // AIMD multiplicative decrease: halve active concurrency on congestion signals
    const currentLimit = this.getEffectiveConcurrencyLimit();
    this.aimdConcurrencyCap = Math.max(1, Math.floor(currentLimit / 2));

    const backoffMultiplier = Math.pow(2, Math.min(this.consecutiveRateLimits - 1, 3));
    const computedBackoffMs = Math.min(120_000, this.rateLimitCooldownMs * backoffMultiplier);
    const waitMs =
      retryAfterMs && retryAfterMs > 0
        ? Math.min(120_000, Math.max(2000, retryAfterMs))
        : computedBackoffMs;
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
      const limit = this.getEffectiveConcurrencyLimit();
      const slots = limit - this.inFlight.size;
      if (slots <= 0) return;

      const nextJobs = this.pickNextBatch(slots, limit);
      if (nextJobs.length === 0) {
        if (this.inFlight.size === 0) {
          this.releaseLeaderLock();
          this.scheduleRetryCheck();
        }
        return;
      }

      const isLeader = await this.ensureLeaderLock();
      if (!isLeader || this.isPaused || !this.checkOnline()) {
        return;
      }

      // Stream metadata for multi-job batches via /api/fetch-posts-batch (NDJSON)
      if (nextJobs.length >= 2) {
        this.resolveBatchMetadata(nextJobs);
      }

      for (const job of nextJobs) {
        const controller = new AbortController();
        this.jobControllers.set(job.postId, controller);
        this.jobStartedAt.set(job.postId, Date.now());
        this.inFlight.add(job.postId);
        if (this.isHeavyJob(job)) {
          this.inFlightHeavy.add(job.postId);
        }
        job.status = 'downloading';
        job.updatedAt = Date.now();
        void this.runWorker(job, controller.signal);
      }
      this.startWatchdog();
      void this.syncWakeLock();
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
      this.inFlightHeavy.delete(job.postId);
      this.urgentPostIds.delete(job.postId);
      this.jobControllers.delete(job.postId);
      this.jobStartedAt.delete(job.postId);
      const baseDelay = Math.max(0, Math.min(1000, this.settings.batchDelayMs || 0));
      const delay = this.isTabHidden() ? Math.max(baseDelay, 600) : baseDelay;
      if (delay > 0 && !this.isPaused && this.checkOnline() && Date.now() >= this.cooldownUntil) {
        await new Promise(resolve => setTimeout(resolve, delay));
      }
      this.emitSnapshot();
      if (!this.isPaused && this.checkOnline() && Date.now() >= this.cooldownUntil) {
        if (this.hasRunnableJobs()) {
          void this.processLoop();
        } else if (this.inFlight.size === 0) {
          this.releaseLeaderLock();
          this.scheduleRetryCheck();
          this.scheduleEnrichment(ENRICHMENT_IDLE_DELAY_MS);
          void this.syncWakeLock();
        }
      } else if (this.inFlight.size === 0) {
        this.releaseLeaderLock();
        void this.syncWakeLock();
      }
    }
  }

  private async executeJob(job: MediaJob, signal: AbortSignal): Promise<void> {
    const isForceRefresh = this.forceRefreshSet.delete(job.postId);
    const forceVideoNow = this.forceVideoDownloadSet.delete(job.postId);
    const startedAt = Date.now();

    try {
      if (signal.aborted) return;

      const existingBlob = !isForceRefresh && !forceVideoNow ? await localDb.getMediaBlob(job.postId) : null;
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
      let authorAvatarUrlUpdate: string | undefined;
      let takenAtUpdate: number | undefined;
      let mediaTypeUpdate: MediaType | undefined;
      let mediaWidth: number | undefined;
      let mediaHeight: number | undefined;
      let videoDurationSec: number | undefined;
      let resolvedMediaUrl: string | undefined;
      let resolvedThumbUrl: string | undefined;
      let resolvedCanonicalUrl: string | undefined;
      let isPartialMetadata = false;
      let serverDiag: FetchDiagnostic | undefined;
      let slidesUpdate:
        | { url: string; type: 'image' | 'video'; width?: number; height?: number }[]
        | undefined;
      let hasCarouselHint = false;
      let didForceRefreshOnExpiry = false;

      const shouldDownloadVideoBinary =
        forceVideoNow ||
        (this.settings.downloadVideos &&
          !this.settings.lazyVideoCaching &&
          !isDataSaverEnabled());

      // 1. Try export/prefetch-supplied candidate URLs ranked by original resolution (skipping placeholder, micro-thumb when better exists, & expired oe= URLs)
      if (!resolvedBlob && !isForceRefresh && job.candidateUrls.length > 0 && this.checkOnline()) {
        const decodedCandidates = job.candidateUrls
          .map(raw => decodeHtmlEntities(raw))
          .filter(u => u && !isPlaceholderInstagramMediaUrl(u) && !isCdnUrlExpired(u));
        const hasNonMicroCandidate = decodedCandidates.some(
          u => u.startsWith('/thumbnails/') || isVideoMediaUrl(u) || !isLikelyAvatarOrMicroThumb(u)
        );
        const orderedCandidates = decodedCandidates
          .filter(u => !hasNonMicroCandidate || u.startsWith('/thumbnails/') || isVideoMediaUrl(u) || !isLikelyAvatarOrMicroThumb(u))
          .sort((a, b) => {
            const aLocal = a.startsWith('/thumbnails/') ? 1 : 0;
            const bLocal = b.startsWith('/thumbnails/') ? 1 : 0;
            if (bLocal !== aLocal) return bLocal - aLocal;
            if (shouldDownloadVideoBinary && job.mediaType === 'video') {
              const aVid = isVideoMediaUrl(a) ? 1 : 0;
              const bVid = isVideoMediaUrl(b) ? 1 : 0;
              if (bVid !== aVid) return bVid - aVid;
            }
            return scoreInstagramImageCandidate({ url: b }) - scoreInstagramImageCandidate({ url: a });
          });

        for (const candidateUrl of orderedCandidates) {
          if (signal.aborted) return;
          if (candidateUrl.startsWith('/thumbnails/')) {
            const blob = await this.tryFetchBinary(candidateUrl, false, LOCAL_CHECK_TIMEOUT_MS, signal);
            if (blob) {
              resolvedBlob = blob;
              resolvedMime = blob.type || 'image/jpeg';
              break;
            }
          } else if (isSafeHttpUrl(candidateUrl)) {
            // Respect lazy video caching even if a candidate URL points directly to .mp4,
            // and conversely skip thumbnail-only candidates when full video download is requested.
            if (
              !shouldDownloadVideoBinary &&
              (job.mediaType === 'video' || /\.mp4(?:\?|$)/i.test(candidateUrl))
            ) {
              continue;
            }
            if (
              shouldDownloadVideoBinary &&
              job.mediaType === 'video' &&
              !isVideoMediaUrl(candidateUrl)
            ) {
              continue;
            }
            const proxied = `/api/proxy-image?url=${encodeURIComponent(candidateUrl)}`;
            const timeoutMs = isVideoMediaUrl(candidateUrl) ? PROXY_VIDEO_TIMEOUT_MS : PROXY_MEDIA_TIMEOUT_MS;
            const blob = await this.tryFetchBinary(proxied, true, timeoutMs, signal);
            if (blob) {
              resolvedBlob = blob;
              resolvedMime = blob.type || 'image/jpeg';
              resolvedThumbUrl = candidateUrl;
              break;
            }
          }
        }
      }

      // 2. Try enhanced public post resolver (using NDJSON batch prefetch when available, with 403/410 auto-refresh)
      if ((!resolvedBlob || isForceRefresh) && isSafeHttpUrl(job.postUrl) && this.checkOnline()) {
        const fetchMetadata = async (forceRefreshFlag: boolean): Promise<any> => {
          if (!forceRefreshFlag) {
            const prefetched = this.prefetchedMetaMap.get(job.postUrl);
            if (prefetched) {
              this.prefetchedMetaMap.delete(job.postUrl);
              return prefetched;
            }
            const waiter = this.prefetchedWaiters.get(job.postUrl);
            if (waiter) {
              const awaited = await waiter;
              if (awaited) {
                this.prefetchedMetaMap.delete(job.postUrl);
                return awaited;
              }
            }
          }
          let metaRes: Response;
          try {
            metaRes = await fetchWithTimeout(
              '/api/fetch-post',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ url: job.postUrl, forceRefresh: forceRefreshFlag }),
                signal,
              },
              FETCH_POST_TIMEOUT_MS
            );
          } catch (fetchErr: any) {
            if (this.isPaused || !this.jobs.has(job.postId)) return null;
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
            if (metaRes.status >= 500 || metaRes.status === 408 || metaRes.status === 425) {
              throw new TransientMediaError(`HTTP ${metaRes.status}`, metaRes.status === 408 ? 'timeout' : 'network');
            }
            throw new PermanentMediaError('Preview unavailable on Instagram', 'not_found');
          }

          return metaRes.json();
        };

        let requestForceRefresh = isForceRefresh;
        let data: any = null;
        let lastBinaryFailureReason: BinaryFailureReason | undefined;

        for (let attempt = 0; attempt < 2; attempt++) {
          if (signal.aborted) return;
          data = await fetchMetadata(requestForceRefresh);
          if (!data) return;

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
          if (typeof data.authorAvatarUrl === 'string' && isSafeHttpUrl(data.authorAvatarUrl)) {
            authorAvatarUrlUpdate = data.authorAvatarUrl;
          }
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
          if (typeof data.resolvedCanonicalUrl === 'string' && isSafeHttpUrl(data.resolvedCanonicalUrl)) {
            resolvedCanonicalUrl = data.resolvedCanonicalUrl;
          }
          isPartialMetadata = Boolean(data.isPartialMetadata || serverDiag?.isPartialMetadata);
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
          lastBinaryFailureReason = undefined;

          const safePosterUrl =
            data.thumbnailUrl &&
            isSafeHttpUrl(data.thumbnailUrl) &&
            !isPlaceholderInstagramMediaUrl(data.thumbnailUrl) &&
            !isVideoMediaUrl(data.thumbnailUrl)
              ? decodeHtmlEntities(data.thumbnailUrl)
              : undefined;
          const safePrimaryUrl =
            data.mediaUrl &&
            isSafeHttpUrl(data.mediaUrl) &&
            !isPlaceholderInstagramMediaUrl(data.mediaUrl)
              ? decodeHtmlEntities(data.mediaUrl)
              : undefined;

          if (data.success) {
            const slideImageFallbacks = (slidesUpdate || [])
              .filter(s => s.type === 'image' && isSafeHttpUrl(s.url) && !isPlaceholderInstagramMediaUrl(s.url))
              .map(s => s.url);
            const slideVideoFallbacks = (slidesUpdate || [])
              .filter(s => s.type === 'video' && isSafeHttpUrl(s.url) && !isPlaceholderInstagramMediaUrl(s.url))
              .map(s => s.url);

            // For videos/Reels: always prefer caching a tiny poster separately when lazyVideoCaching is on
            if (
              isVideoPost &&
              !shouldDownloadVideoBinary &&
              (safePosterUrl || (safePrimaryUrl && !isVideoMediaUrl(safePrimaryUrl)) || slideImageFallbacks.length > 0)
            ) {
              const posterCandidates = Array.from(
                new Set(
                  [
                    safePosterUrl,
                    safePrimaryUrl && !isVideoMediaUrl(safePrimaryUrl) ? safePrimaryUrl : undefined,
                    ...slideImageFallbacks,
                  ].filter((u): u is string => Boolean(u))
                )
              );
              for (const candidate of posterCandidates) {
                if (signal.aborted) break;
                const resizedUrl = `/api/proxy-image?url=${encodeURIComponent(candidate)}&w=720&q=78`;
                let res = await this.tryFetchBinaryDetailed(resizedUrl, true, PROXY_MEDIA_TIMEOUT_MS, signal);
                // If server-side resize failed for a non-rate-limit/expiry reason, retry raw URL once
                if (
                  !res.blob &&
                  res.failureReason !== 'rate_limited' &&
                  res.failureReason !== 'cdn_expired' &&
                  !signal.aborted
                ) {
                  const rawUrl = `/api/proxy-image?url=${encodeURIComponent(candidate)}`;
                  res = await this.tryFetchBinaryDetailed(rawUrl, true, PROXY_MEDIA_TIMEOUT_MS, signal);
                }
                lastBinaryFailureReason = res.failureReason;
                if (res.blob) {
                  resolvedBlob = res.blob;
                  resolvedMime = resolveRealMimeType(res.blob, 'image/jpeg');
                  posterBlob = res.blob;
                  posterMime = resolvedMime;
                  break;
                }
                if (res.failureReason === 'rate_limited') break;
              }
            } else {
              const targetUrl = safePrimaryUrl || safePosterUrl || slideVideoFallbacks[0] || slideImageFallbacks[0];
              const targetIsVideo = Boolean(targetUrl && isVideoMediaUrl(targetUrl));
              const shouldFetchPosterInParallel = Boolean(
                targetIsVideo &&
                  safePosterUrl &&
                  safePosterUrl !== targetUrl &&
                  !isDataSaverEnabled()
              );

              if (targetUrl && shouldFetchPosterInParallel && safePosterUrl) {
                const videoProxied = `/api/proxy-image?url=${encodeURIComponent(targetUrl)}`;
                const posterProxied = `/api/proxy-image?url=${encodeURIComponent(safePosterUrl)}&w=720&q=78`;
                const [vidRes, pBlob] = await Promise.all([
                  this.tryFetchBinaryDetailed(videoProxied, true, PROXY_VIDEO_TIMEOUT_MS, signal),
                  this.tryFetchBinary(posterProxied, false, PROXY_MEDIA_TIMEOUT_MS, signal),
                ]);
                lastBinaryFailureReason = vidRes.failureReason;
                if (vidRes.blob) {
                  resolvedBlob = vidRes.blob;
                  resolvedMime = resolveRealMimeType(vidRes.blob, 'video/mp4');
                  if (pBlob && resolveRealMimeType(pBlob, '').startsWith('image/')) {
                    posterBlob = pBlob;
                    posterMime = resolveRealMimeType(pBlob, 'image/jpeg');
                  }
                } else if (pBlob && resolveRealMimeType(pBlob, '').startsWith('image/')) {
                  // Gracefully fall back to the already-fetched poster if full video failed
                  resolvedBlob = pBlob;
                  resolvedMime = resolveRealMimeType(pBlob, 'image/jpeg');
                  posterBlob = pBlob;
                  posterMime = resolvedMime;
                }
              } else {
                const fallbackChain = Array.from(
                  new Set(
                    [
                      targetUrl,
                      safePosterUrl,
                      ...slideImageFallbacks,
                      ...(isVideoPost ? slideVideoFallbacks : []),
                    ].filter((u): u is string => Boolean(u))
                  )
                );
                for (const candidate of fallbackChain) {
                  if (signal.aborted) break;
                  const candIsVideo = isVideoMediaUrl(candidate);
                  const proxied = candIsVideo
                    ? `/api/proxy-image?url=${encodeURIComponent(candidate)}`
                    : `/api/proxy-image?url=${encodeURIComponent(candidate)}`;
                  const timeoutMs = candIsVideo ? PROXY_VIDEO_TIMEOUT_MS : PROXY_MEDIA_TIMEOUT_MS;
                  const res = await this.tryFetchBinaryDetailed(proxied, true, timeoutMs, signal);
                  if (!lastBinaryFailureReason || res.blob) lastBinaryFailureReason = res.failureReason;
                  if (res.blob) {
                    resolvedBlob = res.blob;
                    resolvedMime = resolveRealMimeType(res.blob, candIsVideo ? 'video/mp4' : 'image/jpeg');
                    // Preserve poster blob when falling back from a video to its cover image
                    if (isVideoPost && !resolvedMime.startsWith('video/')) {
                      posterBlob = res.blob;
                      posterMime = resolvedMime;
                    }
                    break;
                  }
                  if (res.failureReason === 'rate_limited') break;
                }
                // If we downloaded a full MP4 video, also grab its lightweight poster blob for smooth grids!
                if (resolvedBlob && resolvedMime.startsWith('video/') && safePosterUrl && !isDataSaverEnabled()) {
                  const pRes = await this.tryFetchBinary(
                    `/api/proxy-image?url=${encodeURIComponent(safePosterUrl)}&w=720&q=78`,
                    false,
                    PROXY_MEDIA_TIMEOUT_MS,
                    signal
                  );
                  if (pRes && resolveRealMimeType(pRes, '').startsWith('image/')) {
                    posterBlob = pRes;
                    posterMime = resolveRealMimeType(pRes, 'image/jpeg');
                  }
                }
              }
            }
          }

          if (
            !resolvedBlob &&
            data.success &&
            lastBinaryFailureReason === 'cdn_expired' &&
            !requestForceRefresh &&
            !didForceRefreshOnExpiry
          ) {
            // Auto-refresh expired signed CDN URLs (403/410) once before failing
            didForceRefreshOnExpiry = true;
            requestForceRefresh = true;
            continue;
          }
          break;
        }

        if (!resolvedBlob && isForceRefresh) {
          resolvedBlob = (await localDb.getMediaBlob(job.postId))?.blob ?? null;
        }

        if (!resolvedBlob) {
          // If /api/fetch-post succeeded, the post IS public — a missing binary means the CDN/proxy failed transiently.
          if (data?.success) {
            const failReason: FetchReasonCode =
              lastBinaryFailureReason === 'cdn_expired'
                ? 'cdn_expired'
                : lastBinaryFailureReason === 'proxy_failed'
                ? 'proxy_failed'
                : 'network';
            throw new TransientMediaError(
              lastBinaryFailureReason === 'cdn_expired'
                ? 'Signed media link expired — refreshing shortly.'
                : 'Public post found, but preview media could not be downloaded right now. Retrying shortly.',
              failReason
            );
          }
          if (data?.statusType === 'transient' || data?.authErrorCode === 'rate_limited') {
            throw new TransientMediaError(
              data.message || 'Instagram did not return a preview in time — retrying automatically.',
              data?.authErrorCode === 'rate_limited'
                ? 'rate_limited'
                : serverDiag?.reasonCode === 'embed_blocked'
                ? 'embed_blocked'
                : 'timeout'
            );
          }
          const reason: FetchReasonCode =
            serverDiag?.reasonCode === 'age_restricted'
              ? 'age_restricted'
              : serverDiag?.reasonCode === 'deleted_404'
              ? 'deleted_404'
              : serverDiag?.reasonCode === 'embed_blocked'
              ? 'embed_blocked'
              : data?.statusType === 'not_found'
              ? 'not_found'
              : data?.statusType === 'private_or_login'
              ? 'private_or_login'
              : 'not_found';
          throw new PermanentMediaError(
            data?.message || 'No public preview available from Instagram',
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
      this.consecutiveSuccesses += 1;
      if (this.consecutiveSuccesses >= AIMD_RECOVERY_SUCCESS_THRESHOLD) {
        this.consecutiveSuccesses = 0;
        this.consecutiveRateLimits = 0;
        if (this.aimdConcurrencyCap !== null) {
          const baseLimit = Math.max(1, Math.min(8, this.settings.concurrencyLimit || 3));
          const nextCap = this.aimdConcurrencyCap + 1;
          this.aimdConcurrencyCap = nextCap >= baseLimit ? null : nextCap;
        }
      }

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
      const finalReasonCode: FetchReasonCode = isIncompleteCarousel
        ? 'incomplete_carousel'
        : isPartialMetadata
        ? 'oembed_partial'
        : 'ok';

      const finalDiagnostic: FetchDiagnostic = {
        ...(serverDiag || {}),
        elapsedMs: Date.now() - startedAt,
        reasonCode: finalReasonCode,
        isPartialMetadata,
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
      job.isPartialMetadata = isPartialMetadata;
      job.diagnostic = finalDiagnostic;
      if (resolvedCanonicalUrl && job.postUrl !== resolvedCanonicalUrl) {
        job.postUrl = resolvedCanonicalUrl;
        const nextShortcode = extractShortcode(resolvedCanonicalUrl);
        if (nextShortcode) job.shortcode = nextShortcode;
      }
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
        post.isPartialMetadata = isPartialMetadata;
        post.fetchDiagnostic = finalDiagnostic;
        if (resolvedCanonicalUrl && post.postUrl !== resolvedCanonicalUrl) {
          post.canonicalUrl = resolvedCanonicalUrl;
          post.postUrl = resolvedCanonicalUrl;
          const nextShortcode = extractShortcode(resolvedCanonicalUrl);
          if (nextShortcode) post.shortcode = nextShortcode;
        }
        if (videoDurationSec) post.videoDurationSec = videoDurationSec;
        const existingRefW = post.mediaRefs?.[0]?.width;
        const existingRefH = post.mediaRefs?.[0]?.height;
        const hasFreshVideoUpgrade =
          Boolean(resolvedMediaUrl) &&
          isVideoMediaUrl(resolvedMediaUrl) &&
          !isVideoMediaUrl(post.mediaUrl);
        const hasSharperImageMedia =
          Boolean(resolvedMediaUrl) &&
          !isVideoMediaUrl(resolvedMediaUrl) &&
          Boolean(post.mediaUrl) &&
          !isVideoMediaUrl(post.mediaUrl) &&
          scoreInstagramImageCandidate({ url: resolvedMediaUrl!, width: mediaWidth, height: mediaHeight }) >
            scoreInstagramImageCandidate({ url: post.mediaUrl!, width: existingRefW, height: existingRefH });
        if (
          resolvedMediaUrl &&
          (isForceRefresh ||
            !post.mediaUrl ||
            isCdnUrlExpired(post.mediaUrl) ||
            hasFreshVideoUpgrade ||
            hasSharperImageMedia)
        ) {
          post.mediaUrl = resolvedMediaUrl;
        }
        const hasSharperThumb =
          Boolean(resolvedThumbUrl) &&
          !isVideoMediaUrl(resolvedThumbUrl) &&
          Boolean(post.thumbnailUrl) &&
          !isVideoMediaUrl(post.thumbnailUrl) &&
          scoreInstagramImageCandidate({ url: resolvedThumbUrl!, width: mediaWidth, height: mediaHeight }) >
            scoreInstagramImageCandidate({ url: post.thumbnailUrl!, width: existingRefW, height: existingRefH });
        if (
          resolvedThumbUrl &&
          !isVideoMediaUrl(resolvedThumbUrl) &&
          (isForceRefresh ||
            !post.thumbnailUrl ||
            isCdnUrlExpired(post.thumbnailUrl) ||
            isVideoMediaUrl(post.thumbnailUrl) ||
            hasSharperThumb)
        ) {
          post.thumbnailUrl = resolvedThumbUrl;
        } else if (resolvedThumbUrl && !post.thumbnailUrl) {
          post.thumbnailUrl = resolvedThumbUrl;
        }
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
        if (authorAvatarUrlUpdate) {
          post.creatorAvatarUrl = authorAvatarUrlUpdate;
          const avatarHandle = authorUpdate || post.creatorUsername;
          if (avatarHandle && avatarHandle !== 'instagram_user') {
            void localDb
              .saveCreatorAvatarMeta(avatarHandle, authorAvatarUrlUpdate)
              .then(() => this.cacheCreatorAvatarBlob(avatarHandle, authorAvatarUrlUpdate!))
              .then(() => this.emitAvatarUpdated({ username: avatarHandle.toLowerCase(), avatarUrl: authorAvatarUrlUpdate }))
              .catch(() => undefined);
          }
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
        authorAvatarUrl: authorAvatarUrlUpdate,
        takenAt: takenAtUpdate,
        mediaType: updatedSlidesArray && updatedSlidesArray.length > 1 ? 'carousel' : mediaTypeUpdate,
        additionalSlides: updatedSlidesArray,
        cachedSlideIndices,
        failedSlideIndices,
        expectedCarouselSlides: updatedSlidesArray?.length,
        contentHash,
        fetchDiagnostic: finalDiagnostic,
        tags: extractedTags.length > 0 ? extractedTags : undefined,
        mediaUrl: post?.mediaUrl || resolvedMediaUrl,
        thumbnailUrl: post?.thumbnailUrl || resolvedThumbUrl,
        resolvedCanonicalUrl,
        isPartialMetadata,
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

      if (!isPermanent && job.retryCount < this.retryBackoffMs.length) {
        job.retryCount += 1;
        const baseBackoff = this.retryBackoffMs[Math.min(job.retryCount - 1, this.retryBackoffMs.length - 1)];
        const jitter = Math.floor(Math.random() * Math.min(2000, Math.round(baseBackoff * 0.25)));
        const backoff = baseBackoff + jitter;
        job.status = 'pending';
        job.nextRetryAt = Date.now() + backoff;
        job.reasonCode = reasonCode;
        job.diagnostic = diag;
        job.lastError = `${err?.message || 'Transient failure'} (retry ${job.retryCount}/${this.retryBackoffMs.length})`;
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
    signal?: AbortSignal,
    onlyIndices?: number[],
    ignorePause = false
  ): Promise<{
    cachedBytes: number;
    cachedSlideIndices: number[];
    failedSlideIndices: number[];
    slides: { url: string; type: 'image' | 'video'; width?: number; height?: number }[];
  }> {
    const clonedSlides = slides.map(s => ({ ...s }));
    const isExplicitSlideRequest = Boolean(onlyIndices && onlyIndices.length > 0);
    if (!isExplicitSlideRequest && isDataSaverEnabled()) {
      return {
        cachedBytes: 0,
        cachedSlideIndices: [0],
        failedSlideIndices: [],
        slides: clonedSlides,
      };
    }
    const allowEagerVideoSlides =
      this.settings.downloadVideos && !this.settings.lazyVideoCaching && !isDataSaverEnabled();
    const candidateIndices = isExplicitSlideRequest
      ? onlyIndices!.filter(
          idx => idx > 0 && idx < Math.min(clonedSlides.length, MAX_CACHED_CAROUSEL_SLIDES)
        )
      : Array.from(
          { length: Math.max(0, Math.min(clonedSlides.length, MAX_CACHED_CAROUSEL_SLIDES) - 1) },
          (_, i) => i + 1
        ).filter(idx => {
          const slide = clonedSlides[idx];
          if (!slide) return false;
          const slideIsVideo = slide.type === 'video' || isVideoMediaUrl(slide.url);
          return !slideIsVideo || allowEagerVideoSlides;
        });
    if (candidateIndices.length === 0) {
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
    // Pre-download ig_cache_key deduplication: skip identical edge CDN URLs before opening any stream
    const seenSlideKeys = new Set<string>();
    if (clonedSlides[0]?.url) {
      seenSlideKeys.add(getMediaDedupeKey(clonedSlides[0].url));
    }

    const worker = async () => {
      while (cursor < candidateIndices.length) {
        if (!this.checkOnline() || (!ignorePause && this.isPaused) || signal?.aborted) return;
        const slideIdx = candidateIndices[cursor++];
        const slide = clonedSlides[slideIdx];
        if (!slide?.url || !isSafeHttpUrl(slide.url) || isPlaceholderInstagramMediaUrl(slide.url)) {
          failedSet.add(slideIdx);
          continue;
        }
        if (isCdnUrlExpired(slide.url)) {
          failedSet.add(slideIdx);
          continue;
        }
        const dedupeKey = getMediaDedupeKey(slide.url);
        if (seenSlideKeys.has(dedupeKey)) {
          cachedSet.add(slideIdx);
          continue;
        }
        seenSlideKeys.add(dedupeKey);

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
          const slideIsVideo = slide.type === 'video' || isVideoMediaUrl(slide.url);
          const slideTimeoutMs = slideIsVideo ? PROXY_VIDEO_TIMEOUT_MS : PROXY_MEDIA_TIMEOUT_MS;
          const slideMaxBytes = slideIsVideo ? (isExplicitSlideRequest ? 35 * 1024 * 1024 : 20 * 1024 * 1024) : 8 * 1024 * 1024;
          let slideRes = await this.tryFetchBinaryDetailed(proxied, false, slideTimeoutMs, signal, slideMaxBytes);
          if (
            !slideRes.blob &&
            !signal?.aborted &&
            (slideRes.failureReason === 'timeout' ||
              slideRes.failureReason === 'proxy_failed' ||
              (slideRes.status !== undefined && slideRes.status >= 500))
          ) {
            await new Promise(resolve => setTimeout(resolve, 350));
            if (!signal?.aborted) {
              slideRes = await this.tryFetchBinaryDetailed(proxied, false, slideTimeoutMs, signal, slideMaxBytes);
            }
          }
          const blob = slideRes.blob;
          if (!blob) {
            failedSet.add(slideIdx);
            continue;
          }

          const mime = resolveRealMimeType(blob, slide.type === 'video' ? 'video/mp4' : 'image/jpeg');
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

    const workerCount = Math.min(SLIDE_CACHE_CONCURRENCY, candidateIndices.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return {
      cachedBytes,
      cachedSlideIndices: Array.from(cachedSet).sort((a, b) => a - b),
      failedSlideIndices: Array.from(failedSet).sort((a, b) => a - b),
      slides: clonedSlides,
    };
  }

  private async tryFetchBinaryDetailed(
    url: string,
    throwOnTransient = false,
    timeoutMs = PROXY_MEDIA_TIMEOUT_MS,
    signal?: AbortSignal,
    maxBytes?: number
  ): Promise<BinaryFetchResult> {
    const maxAttempts = 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const res = await fetchWithTimeout(url, { signal }, timeoutMs);
        if (!res.ok) {
          if (res.status === 429) {
            const retryAfterHeader = res.headers?.get?.('retry-after');
            const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : undefined;
            this.triggerRateLimitCooldown(retryAfterMs, true);
            if (throwOnTransient) throw new TransientMediaError('HTTP 429', 'rate_limited');
            return { blob: null, status: 429, failureReason: 'rate_limited' };
          }
          if (res.status === 403 || res.status === 410) {
            return { blob: null, status: res.status, failureReason: 'cdn_expired' };
          }
          if (res.status >= 500) {
            if (attempt + 1 < maxAttempts && !signal?.aborted) {
              await new Promise(resolve => setTimeout(resolve, 350 + Math.floor(Math.random() * 250)));
              continue;
            }
            if (throwOnTransient) throw new TransientMediaError(`HTTP ${res.status}`, 'network');
            return { blob: null, status: res.status, failureReason: 'proxy_failed' };
          }
          return { blob: null, status: res.status, failureReason: 'proxy_failed' };
        }
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (!ct.startsWith('image/') && !ct.startsWith('video/') && !ct.includes('octet-stream')) {
          return { blob: null, status: res.status, failureReason: 'bad_content_type' };
        }
        if (maxBytes && maxBytes > 0) {
          const clHeader = res.headers.get('content-length');
          const cl = clHeader ? Number(clHeader) : 0;
          if (Number.isFinite(cl) && cl > maxBytes) {
            try { await res.body?.cancel(); } catch {}
            return { blob: null, status: res.status, failureReason: 'proxy_failed' };
          }
        }
        const rawBlob = await res.blob();
        if (rawBlob.size < 64) {
          return { blob: null, status: res.status, failureReason: 'bad_content_type' };
        }
        if (maxBytes && maxBytes > 0 && rawBlob.size > maxBytes) {
          return { blob: null, status: res.status, failureReason: 'proxy_failed' };
        }
        // Reject disguised HTML/XML/JSON error pages and infer real MIME for octet-stream payloads
        let blob = rawBlob;
        try {
          const headBytes = new Uint8Array(await rawBlob.slice(0, 16).arrayBuffer());
          if (isLikelyHtmlOrJsonBytes(headBytes)) {
            return { blob: null, status: res.status, failureReason: 'bad_content_type' };
          }
          const currentType = (rawBlob.type || '').toLowerCase();
          if (!currentType || currentType.includes('octet-stream')) {
            const detected = detectBlobMimeFromMagicBytes(headBytes);
            if (detected) {
              blob = rawBlob.slice(0, rawBlob.size, detected);
            }
          }
        } catch {
          // Ignore slice read failures on polyfilled blobs
        }
        return { blob, status: res.status };
      } catch (err: any) {
        if (throwOnTransient && err instanceof TransientMediaError) throw err;
        if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
          return { blob: null, failureReason: 'timeout' };
        }
        if (attempt + 1 < maxAttempts && !signal?.aborted) {
          await new Promise(resolve => setTimeout(resolve, 350 + Math.floor(Math.random() * 250)));
          continue;
        }
        return { blob: null, failureReason: 'proxy_failed' };
      }
    }
    return { blob: null, failureReason: 'proxy_failed' };
  }

  private async tryFetchBinary(
    url: string,
    throwOnTransient = false,
    timeoutMs = PROXY_MEDIA_TIMEOUT_MS,
    signal?: AbortSignal
  ): Promise<Blob | null> {
    const res = await this.tryFetchBinaryDetailed(url, throwOnTransient, timeoutMs, signal);
    return res.blob;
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
