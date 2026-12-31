export const HELPER_MSG_SOURCE = 'instasorter-helper-extension' as const;
export const HELPER_APP_SOURCE = 'instasorter-web-app' as const;
export const HELPER_VERSION = 1 as const;
export const HELPER_BUNDLE_VERSION = '4.2.0' as const;
export const HELPER_MAX_BATCH_SIZE = 10;

export type HelperPacingPreset = 'gentle' | 'balanced' | 'fast';
export type HelperQualityPreset = 'saver' | 'balanced' | 'hd';
export type HelperFloatingPosition = 'bottom-right' | 'bottom-left' | 'top-right';
export type HelperBrowserTarget = 'chromium' | 'firefox' | 'safari';
export type HelperCollectFilter = 'all' | 'reels' | 'photos';

export interface HelperCapturedSlide {
  url: string;
  type: 'image' | 'video';
  width?: number;
  height?: number;
  dataUrl?: string;
  posterUrl?: string;
  durationSec?: number;
}

export interface HelperCapturedPost {
  canonicalUrl: string;
  postUrl: string;
  shortcode: string;
  mediaType: 'image' | 'video' | 'carousel';
  isReel?: boolean;
  isHighlight?: boolean;
  creatorUsername?: string;
  creatorFullName?: string;
  creatorAvatarUrl?: string;
  caption?: string;
  altText?: string;
  locationName?: string;
  taggedUsers?: string[];
  collaborators?: string[];
  audioTitle?: string;
  audioArtist?: string;
  audioMuted?: boolean;
  videoDurationSec?: number;
  playsCount?: number;
  aspectRatio?: number;
  mediaUrl?: string;
  thumbnailUrl?: string;
  posterDataUrl?: string;
  avatarDataUrl?: string;
  videoDataUrl?: string;
  slides?: HelperCapturedSlide[];
  collectionHint?: string;
  userTags?: string[];
  userNote?: string;
  originalTimestamp?: number;
  likesCount?: number;
  commentsCount?: number;
  expectedSlides?: number;
  warning?: string;
}

export interface HelperSkippedItem {
  url: string;
  shortcode: string;
  reason: string;
}

export interface HelperSyncProgress {
  active: boolean;
  paused?: boolean;
  pauseReason?: 'user' | 'checkpoint' | 'rate_limit' | 'login_required';
  total: number;
  completed: number;
  captured: number;
  failed: number;
  currentShortcode?: string;
  currentThumbUrl?: string;
  fetchMethod?: 'api' | 'html' | 'tab';
  skipped?: HelperSkippedItem[];
  cooldownUntil?: number;
}

export interface HelperActivityEntry {
  ts: number;
  kind: 'saved' | 'skipped' | 'links' | 'error' | 'info';
  label: string;
  detail?: string;
}

export interface HelperDiagnosticsResult {
  extensionVersion: string;
  appConnected: boolean;
  instagramPermission: boolean;
  clipboardReady: boolean;
  pendingQueueCount: number;
  knownOriginsCount: number;
  checkedAt: number;
}

export interface HelperSettings {
  showFloatingButton: boolean;
  floatingPosition: HelperFloatingPosition;
  passiveSaveCapture: boolean;
  autoFetchUnavailable: boolean;
  pacingPreset: HelperPacingPreset;
  qualityPreset: HelperQualityPreset;
  maxOfflineSlides: number;
  downloadShortVideos: boolean;
  maxVideoSizeMb: number;
  useDedicatedWindow: boolean;
  autoTagPrefix: string;
  allowedOrigins: string[];
  theme: 'auto' | 'light' | 'dark';
  maxPerBatch?: number;
  maxPerHour?: number;
  maxPerDay?: number;
  minDelaySec?: number;
  batchCooldownMin?: number;
  errorCooldownMin?: number;
}
