export type MediaType = 'image' | 'video' | 'carousel';

export type BookmarkStatus = 'imported' | 'failed' | 'duplicate';

export type MediaCacheStatus =
  | 'not_available'
  | 'pending'
  | 'downloading'
  | 'cached'
  | 'failed';

export type FetchReasonCode =
  | 'ok'
  | 'private_or_login'
  | 'age_restricted'
  | 'not_found'
  | 'deleted_404'
  | 'embed_blocked'
  | 'rate_limited'
  | 'timeout'
  | 'network'
  | 'cdn_expired'
  | 'proxy_failed'
  | 'oembed_partial'
  | 'placeholder_suspected'
  | 'incomplete_carousel'
  | 'challenge';

export interface FetchDiagnostic {
  strategy?: string;
  uaLabel?: string;
  httpStatus?: number;
  statusType?: string;
  reasonCode?: FetchReasonCode;
  elapsedMs?: number;
  resolvedUrl?: string;
  slidesFound?: number;
  slidesCached?: number;
  oeExpiryMs?: number | null;
  errorReason?: string;
  fetchedAt: number;
  suspectedPlaceholder?: boolean;
  isPartialMetadata?: boolean;
}

export interface MediaReference {
  url?: string;
  localZipPath?: string;
  type: 'image' | 'video';
  width?: number;
  height?: number;
}

export interface Post {
  id: string;
  instagramPostId: string;
  canonicalUrl: string;
  postUrl: string;
  shortcode: string;
  mediaType: MediaType;
  thumbnailUrl?: string;
  mediaUrl?: string;
  caption?: string;
  creatorUsername?: string;
  creatorFullName?: string;
  creatorAvatarUrl?: string;
  timestamp?: string;
  originalTimestamp?: number;
  importedAt: number;
  lastAccessedAt: number;
  /** Timestamp of the last time the user explicitly opened this post */
  lastOpenedAt?: number;
  likesCount?: number;
  commentsCount?: number;
  additionalSlides?: { url: string; type: 'image' | 'video'; width?: number; height?: number }[];
  mediaRefs: MediaReference[];
  collectionIds: string[];
  tags: string[];
  notes?: string;
  isFavorite?: boolean;
  isArchived?: boolean;
  isReel?: boolean;
  actionStatus?: 'none' | 'to_try' | 'tried' | 'reference' | 'archived';
  bookmarkStatus: BookmarkStatus;
  mediaStatus: MediaCacheStatus;
  mediaError?: string;
  mediaSizeBytes?: number;
  cachedMimeType?: string;
  pinnedMedia?: boolean;
  hasVideoCache?: boolean;
  hasPosterBlob?: boolean;
  hasThumbBlob?: boolean;
  videoDurationSec?: number;
  cachedSlideIndices?: number[];
  failedSlideIndices?: number[];
  expectedCarouselSlides?: number;
  contentHash?: string;
  fetchDiagnostic?: FetchDiagnostic;
  isPartialMetadata?: boolean;
  sourceImportId?: string;
  /** Optional OCR / extracted image text indexed in search */
  ocrText?: string;
  /** Optional play count for Reels imported via Browser Helper */
  playsCount?: number;
  /** Optional location tag captured from Instagram */
  locationName?: string;
  /** Optional audio track label captured from Reels */
  audioTitle?: string;
  /** Legacy compatibility status field */
  thumbnailStatus?: 'idle' | 'queued' | 'loading' | 'loaded' | 'failed';
  createdAt: number;
}

export interface Collection {
  id: string;
  name: string;
  description?: string;
  color?: string;
  icon?: string;
  pinned?: boolean;
  pinnedOrder?: number;
  parentId?: string;
  order?: number;
  coverImageUrl?: string;
  pinnedCoverPostId?: string;
  coverPostIds?: string[];
  createdAt: number;
}

export interface SmartCollectionRules {
  query?: string;
  mediaType?: PostFilterType;
  author?: string;
  tag?: string;
  favoritesOnly?: boolean;
  reelsOnly?: boolean;
  offlineOnly?: boolean;
  uncollectedOnly?: boolean;
  hasNotesOnly?: boolean;
  hasTagsOnly?: boolean;
  untaggedOnly?: boolean;
  unopenedOnly?: boolean;
  savedWithinDays?: number;
  minSlides?: number;
  actionStatus?: 'all' | 'to_try' | 'tried' | 'reference' | 'archived';
  mediaStatus?: 'all' | MediaCacheStatus;
  dateFrom?: string;
  dateTo?: string;
  sortBy?: SortOption;
}

export interface SmartCollection {
  id: string;
  name: string;
  description?: string;
  rules: SmartCollectionRules;
  createdAt: number;
  updatedAt: number;
}

export interface CreatorMeta {
  username: string;
  note?: string;
  isFavorite?: boolean;
  avatarUrl?: string;
  avatarUpdatedAt?: number;
  updatedAt: number;
}

export interface AutoTagRule {
  id: string;
  name: string;
  enabled: boolean;
  /** Comma-separated keywords matched against caption, notes, OCR, location, audio, or tags */
  keywords: string;
  /** Match any keyword (default) or require all keywords */
  matchMode?: 'any' | 'all';
  /** Optional comma-separated keywords that exclude a post from matching */
  excludeKeywords?: string;
  /** Optional media type restriction */
  mediaTypeFilter?: 'all' | 'image' | 'video' | 'carousel';
  /** Optional creator username (without @) */
  creatorMatch?: string;
  /** Tags to add when rule matches */
  addTags: string[];
  /** Optional collection ID to assign when rule matches */
  addCollectionId?: string;
  /** If true and no addCollectionId is set, create/reuse a folder named after the rule */
  autoCreateFolder?: boolean;
  createdAt: number;
}

export type MediaPriority = 1 | 2 | 3 | 4;

export interface MediaJob {
  postId: string;
  shortcode: string;
  postUrl: string;
  candidateUrls: string[];
  mediaType: MediaType;
  priority: MediaPriority;
  status: 'pending' | 'downloading' | 'cached' | 'failed' | 'not_available' | 'cancelled';
  retryCount: number;
  nextRetryAt: number;
  lastError?: string;
  reasonCode?: FetchReasonCode;
  diagnostic?: FetchDiagnostic;
  permanentFailure?: boolean;
  isPartialMetadata?: boolean;
  byteSize?: number;
  createdAt: number;
  updatedAt: number;
}

export interface ImportRecordError {
  index: number;
  sourcePath?: string;
  rawSnippet?: string;
  reason: string;
}

export interface ImportJob {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  format: 'zip' | 'json' | 'url-list' | 'backup-json';
  status: 'parsing' | 'importing' | 'paused' | 'completed' | 'cancelled' | 'failed';
  totalDiscovered: number;
  processedCount: number;
  importedCount: number;
  duplicateCount: number;
  failedCount: number;
  mediaJobsCreated: number;
  cursorIndex: number;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  elapsedMs: number;
  errors: ImportRecordError[];
  statusMessage: string;
}

export interface ImportHistoryEntry {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  format: 'zip' | 'json' | 'url-list' | 'backup-json';
  status: 'completed' | 'cancelled' | 'failed';
  totalDiscovered: number;
  importedCount: number;
  duplicateCount: number;
  failedCount: number;
  mediaJobsCreated: number;
  startedAt: number;
  completedAt: number;
  durationMs: number;
  errorCount: number;
  sampleErrors: ImportRecordError[];
}

export type MediaBackendKind = 'indexeddb' | 'opfs' | 'cache-api';

export interface StorageSettings {
  maxCacheBytes: number;
  concurrencyLimit: number;
  batchDelayMs: number;
  downloadThumbnails: boolean;
  downloadRecentImages: boolean;
  downloadVideos: boolean;
  downloadOlderMedia: boolean;
  lazyVideoCaching?: boolean;
  generateGridThumbs?: boolean;
  preferredMediaBackend: 'auto' | MediaBackendKind;
  density?: 'comfortable' | 'compact';
  reducedMotion?: boolean;
  backupReminderDays?: number;
  lastBackupAt?: number;
  videoMutedDefault?: boolean;
  videoPlaybackRate?: number;
  videoAutoAdvance?: boolean;
  autoSyncDrive?: boolean;
  lastDriveSyncAt?: number;
  driveBackupFileId?: string;
  defaultLayout?: LayoutMode;
  accentColor?: 'blue' | 'rose' | 'violet' | 'emerald' | 'amber';
  darkSurface?: 'oled' | 'charcoal';
  gridColumnsDesktop?: number;
  gridColumnsMobile?: number;
  gridStyle?: 'square' | 'masonry';
  inspectorWidthPx?: number;
  videoVolume?: number;
  hoverVideoPreview?: boolean;
  backgroundFetchEnabled?: boolean;
  keepAwakeWhileFetching?: boolean;
  dailyHelperReminder?: boolean;
  dailyHelperReminderNotifications?: boolean;
  /** Automatically file posts into matching collection folders based on their tags */
  autoOrganizeByTags?: boolean;
}

export interface StorageStats {
  totalUsageBytes: number;
  metadataUsageBytes: number;
  cachedMediaBytes: number;
  cachedImageBytes: number;
  cachedVideoBytes: number;
  cachedImageCount: number;
  cachedVideoCount: number;
  pinnedCount: number;
  pinnedBytes: number;
  browserQuotaBytes: number | null;
  browserUsageBytes: number | null;
  isPersisted: boolean | null;
  activeMediaBackend: MediaBackendKind;
  opfsSupported: boolean;
  cacheApiSupported: boolean;
}

export type ViewMode =
  | 'dashboard'
  | 'reels'
  | 'creators'
  | 'offline'
  | 'collections'
  | 'insights'
  | 'grouped'
  | 'import'
  | 'media-queue'
  | 'storage'
  | 'history'
  | 'settings';

export type LayoutMode = 'grid' | 'feed' | 'list';
export type PostFilterType = 'all' | 'image' | 'carousel' | 'video';

export type SortOption =
  | 'recently_added'
  | 'oldest_added'
  | 'newest'
  | 'oldest'
  | 'recent_access'
  | 'author'
  | 'author_desc'
  | 'most_slides'
  | 'longest_video'
  | 'media_size'
  | 'caption_length';

export interface SearchFilters {
  query: string;
  mediaType: PostFilterType;
  collectionId: string;
  author: string;
  tag: string;
  favoritesOnly: boolean;
  reelsOnly?: boolean;
  offlineOnly: boolean;
  uncollectedOnly?: boolean;
  hasNotesOnly?: boolean;
  hasTagsOnly?: boolean;
  untaggedOnly?: boolean;
  hasCustomCoverOnly?: boolean;
  actionStatus?: 'all' | 'to_try' | 'tried' | 'reference' | 'archived';
  minSlides?: number;
  mediaStatus: 'all' | MediaCacheStatus;
  dateFrom?: string;
  dateTo?: string;
  sortBy: SortOption;
}
