import type {
  HelperCapturedPost,
  HelperCapturedSlide,
  HelperSkippedItem,
} from './types';

const ALLOWED_MEDIA_HOST_SUFFIXES = [
  '.cdninstagram.com',
  '.fbcdn.net',
  '.instagram.com',
];

const MAX_DATA_URL_CHARS = 8 * 1024 * 1024; // ~6 MB decoded image cap
const MAX_VIDEO_DATA_URL_CHARS = 24 * 1024 * 1024; // ~17.5 MB decoded Reel cap
const MAX_SLIDES = 20;
const SHORTCODE_RE = /^[A-Za-z0-9_-]{5,24}$/;
const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const SAFE_VIDEO_DATA_URL_RE = /^data:video\/(mp4|webm|quicktime)(?:;[a-zA-Z0-9=,."-]+)*;base64,[A-Za-z0-9+/=]+$/;

export function isAllowedInstagramHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'instagram.com' ||
    lower === 'www.instagram.com' ||
    lower === 'm.instagram.com'
  ) {
    return true;
  }
  return ALLOWED_MEDIA_HOST_SUFFIXES.some(suffix => lower.endsWith(suffix));
}

export function sanitizeHelperUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    if (!isAllowedInstagramHost(parsed.hostname)) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function sanitizeImageDataUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_DATA_URL_CHARS) return undefined;
  if (!SAFE_IMAGE_DATA_URL_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function sanitizeVideoDataUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_VIDEO_DATA_URL_CHARS) return undefined;
  if (!SAFE_VIDEO_DATA_URL_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function sanitizeAppOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.protocol === 'http:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isPrivateDevOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.startsWith('ais-dev-') &&
      parsed.hostname.endsWith('.run.app')
    );
  } catch {
    return false;
  }
}



export function sanitizeCollectedLinks(rawLinks: unknown): string[] {
  if (!Array.isArray(rawLinks)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawLinks.slice(0, 500)) {
    const safe = sanitizeHelperUrl(raw);
    if (!safe) continue;
    const sc = extractShortcodeFromUrl(safe);
    if (!sc || seen.has(sc)) continue;
    seen.add(sc);
    const isReel = /\/reels?\//i.test(safe);
    out.push(`https://www.instagram.com/${isReel ? 'reel' : 'p'}/${sc}/`);
  }
  return out;
}

export function sanitizeSkippedItems(raw: unknown): HelperSkippedItem[] {
  if (!Array.isArray(raw)) return [];
  const out: HelperSkippedItem[] = [];
  for (const entry of raw.slice(0, 500)) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const url = sanitizeHelperUrl(rec.url);
    const sc = sanitizeShortcode(rec.shortcode) || (url ? extractShortcodeFromUrl(url) : undefined);
    const reason = sanitizeText(rec.reason, 120) || 'skipped';
    if (!url && !sc) continue;
    out.push({
      url: url || `https://www.instagram.com/p/${sc}/`,
      shortcode: sc || '',
      reason,
    });
  }
  return out;
}

function sanitizeText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(/\0/g, '').trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function sanitizeHandleList(raw: unknown, maxCount = 20): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, maxCount)) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().replace(/^@/, '').replace(/[^A-Za-z0-9_.]/g, '');
    if (!clean || clean.length > 32) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(clean);
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeTagList(raw: unknown, maxCount = 30): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, maxCount)) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().replace(/^#/, '').replace(/\s+/g, '-').slice(0, 48);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(clean);
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeShortcode(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return SHORTCODE_RE.test(trimmed) ? trimmed : undefined;
}

function extractShortcodeFromUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    const m = parsed.pathname.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,24})/);
    return m?.[1];
  } catch {
    return undefined;
  }
}

export function compareSemver(a?: string, b?: string): number {
  const pa = (a || '0.0.0').split('.').map(n => parseInt(n, 10) || 0);
  const pb = (b || '0.0.0').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

/**
 * Strictly validates payloads coming from the Browser Helper extension bridge or
 * pasted JSON / compact share links.
 */
export function validateHelperCapturedPost(raw: unknown): HelperCapturedPost | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const suppliedUrl =
    (typeof obj.postUrl === 'string' && obj.postUrl.trim()) ||
    (typeof obj.canonicalUrl === 'string' && obj.canonicalUrl.trim()) ||
    '';
  const rawPostUrl = sanitizeHelperUrl(obj.postUrl || obj.canonicalUrl);
  if (suppliedUrl && !rawPostUrl) return null;
  const isHighlight =
    obj.isHighlight === true ||
    (typeof rawPostUrl === 'string' && /\/stories\/highlights\//i.test(rawPostUrl));
  const shortcode =
    sanitizeShortcode(obj.shortcode) ||
    (rawPostUrl ? extractShortcodeFromUrl(rawPostUrl) : undefined);
  if (!shortcode) return null;

  const isReelFlag =
    obj.isReel === true ||
    (typeof rawPostUrl === 'string' && /\/reels?\//i.test(rawPostUrl));
  const canonicalUrl = isHighlight
    ? rawPostUrl || `https://www.instagram.com/stories/highlights/${shortcode}/`
    : `https://www.instagram.com/${isReelFlag ? 'reel' : 'p'}/${shortcode}/`;
  const postUrl = rawPostUrl || canonicalUrl;

  const mediaUrl = sanitizeHelperUrl(obj.mediaUrl);
  const thumbnailUrl = sanitizeHelperUrl(obj.thumbnailUrl);
  const posterDataUrl = sanitizeImageDataUrl(obj.posterDataUrl);
  const avatarDataUrl = sanitizeImageDataUrl(obj.avatarDataUrl);
  const videoDataUrl = sanitizeVideoDataUrl(obj.videoDataUrl);
  const creatorAvatarUrl = sanitizeHelperUrl(obj.creatorAvatarUrl);

  const slides: HelperCapturedSlide[] = [];
  if (Array.isArray(obj.slides)) {
    for (const item of obj.slides.slice(0, MAX_SLIDES)) {
      if (!item || typeof item !== 'object') continue;
      const s = item as Record<string, unknown>;
      const sUrl = sanitizeHelperUrl(s.url);
      const sPosterUrl = sanitizeHelperUrl(s.posterUrl);
      const sDataUrl = sanitizeImageDataUrl(s.dataUrl);
      if (!sUrl && !sDataUrl && !sPosterUrl) continue;
      const sType: 'image' | 'video' = s.type === 'video' ? 'video' : 'image';
      slides.push({
        url: sUrl || sPosterUrl || '',
        type: sType,
        width:
          typeof s.width === 'number' && Number.isFinite(s.width) && s.width > 0
            ? Math.round(s.width)
            : undefined,
        height:
          typeof s.height === 'number' && Number.isFinite(s.height) && s.height > 0
            ? Math.round(s.height)
            : undefined,
        durationSec:
          typeof s.durationSec === 'number' && Number.isFinite(s.durationSec) && s.durationSec > 0
            ? Math.round(s.durationSec * 10) / 10
            : undefined,
        ...(sPosterUrl ? { posterUrl: sPosterUrl } : {}),
        ...(sDataUrl ? { dataUrl: sDataUrl } : {}),
      });
    }
  }

  let mediaType: 'image' | 'video' | 'carousel' = 'image';
  if (obj.mediaType === 'carousel' || slides.length > 1) {
    mediaType = 'carousel';
  } else if (obj.mediaType === 'video' || isReelFlag) {
    mediaType = 'video';
  }

  const creatorUsernameRaw = sanitizeText(obj.creatorUsername, 64);
  const creatorUsername = creatorUsernameRaw
    ? creatorUsernameRaw.replace(/^@/, '').replace(/[^A-Za-z0-9_.]/g, '') || undefined
    : undefined;

  const positiveInt = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;

  const videoDurationSec =
    typeof obj.videoDurationSec === 'number' &&
    Number.isFinite(obj.videoDurationSec) &&
    obj.videoDurationSec > 0 &&
    obj.videoDurationSec < 36000
      ? Math.round(obj.videoDurationSec * 10) / 10
      : undefined;

  const aspectRatio =
    typeof obj.aspectRatio === 'number' &&
    Number.isFinite(obj.aspectRatio) &&
    obj.aspectRatio > 0.1 &&
    obj.aspectRatio < 10
      ? Math.round(obj.aspectRatio * 1000) / 1000
      : undefined;

  const originalTimestamp =
    typeof obj.originalTimestamp === 'number' &&
    Number.isFinite(obj.originalTimestamp) &&
    obj.originalTimestamp > 946684800000 &&
    obj.originalTimestamp < Date.now() + 86400000
      ? Math.round(obj.originalTimestamp)
      : undefined;

  return {
    canonicalUrl,
    postUrl,
    shortcode,
    mediaType,
    isReel: isReelFlag || mediaType === 'video',
    isHighlight: isHighlight || undefined,
    creatorUsername,
    creatorFullName: sanitizeText(obj.creatorFullName, 120),
    creatorAvatarUrl,
    caption: sanitizeText(obj.caption, 4000),
    altText: sanitizeText(obj.altText, 1000),
    locationName: sanitizeText(obj.locationName, 120),
    taggedUsers: sanitizeHandleList(obj.taggedUsers),
    collaborators: sanitizeHandleList(obj.collaborators),
    audioTitle: sanitizeText(obj.audioTitle, 140),
    audioArtist: sanitizeText(obj.audioArtist, 120),
    audioMuted: obj.audioMuted === true ? true : undefined,
    videoDurationSec,
    playsCount: positiveInt(obj.playsCount),
    aspectRatio,
    mediaUrl,
    thumbnailUrl,
    posterDataUrl,
    avatarDataUrl,
    videoDataUrl,
    ...(slides.length > 0 ? { slides } : {}),
    collectionHint: sanitizeText(obj.collectionHint, 80),
    userTags: sanitizeTagList(obj.userTags),
    userNote: sanitizeText(obj.userNote, 1000),
    originalTimestamp,
    likesCount: positiveInt(obj.likesCount),
    commentsCount: positiveInt(obj.commentsCount),
    expectedSlides: positiveInt(obj.expectedSlides),
    warning: sanitizeText(obj.warning, 240),
  };
}

/**
 * Accepts standard JSON payloads OR compact `instasorter://helper?d=<base64url>` share strings
 * produced on mobile when clipboard size is constrained.
 */
export function parseHelperJsonPaste(rawText: string): HelperCapturedPost[] {
  let trimmed = rawText.trim();
  if (!trimmed || trimmed.length > 32 * 1024 * 1024) return [];

  if (trimmed.startsWith('instasorter://helper?d=')) {
    const b64url = trimmed.slice('instasorter://helper?d='.length).trim();
    try {
      const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const bin = atob(padded);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      trimmed = new TextDecoder().decode(bytes);
    } catch {
      return [];
    }
  }

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const candidates: unknown[] = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown[] }).items)
      ? (parsed as { items: unknown[] }).items
      : [parsed];
    const results: HelperCapturedPost[] = [];
    const seen = new Set<string>();
    for (const item of candidates.slice(0, 500)) {
      const valid = validateHelperCapturedPost(item);
      if (!valid || seen.has(valid.shortcode)) continue;
      seen.add(valid.shortcode);
      results.push(valid);
    }
    return results;
  } catch {
    return [];
  }
}

export function encodeCompactShareLink(posts: HelperCapturedPost[]): string {
  const slim = posts.slice(0, 20).map(p => ({
    postUrl: p.canonicalUrl,
    shortcode: p.shortcode,
    mediaType: p.mediaType,
    isReel: p.isReel,
    creatorUsername: p.creatorUsername,
    caption: p.caption?.slice(0, 400),
    mediaUrl: p.mediaUrl,
    thumbnailUrl: p.thumbnailUrl,
    collectionHint: p.collectionHint,
    userTags: p.userTags,
  }));
  const bytes = new TextEncoder().encode(JSON.stringify({ version: 1, items: slim }));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const b64url = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `instasorter://helper?d=${b64url}`;
}

export function dataUrlToBlob(dataUrl: string, allowVideo = false): Blob | null {
  const safe = allowVideo
    ? sanitizeVideoDataUrl(dataUrl) || sanitizeImageDataUrl(dataUrl)
    : sanitizeImageDataUrl(dataUrl);
  if (!safe) return null;
  const commaIdx = safe.indexOf(',');
  if (commaIdx <= 0) return null;
  const header = safe.slice(5, commaIdx);
  const mime = header.split(';')[0] || 'image/jpeg';
  const base64 = safe.slice(commaIdx + 1);
  try {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}
