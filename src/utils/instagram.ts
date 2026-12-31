import { Post } from '../types';

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

/**
 * Validates that a URL uses http/https and cannot execute javascript:, data:text/html, vbscript:, etc.
 */
export function isSafeHttpUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return ALLOWED_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

import {
  decodeBasicHtmlEntities,
  extractCdnExpiryMs,
  extractIgCacheKey,
  extractInstagramUrlsFromText,
  getMediaDedupeKey,
  inspectMediaMagicBytes,
  isCdnUrlExpired,
  isPlaceholderInstagramMediaUrl,
  isSuspiciousPlaceholderDimensions,
} from '../../shared/instagramConfig';

export {
  extractCdnExpiryMs,
  extractIgCacheKey,
  extractInstagramUrlsFromText,
  getMediaDedupeKey,
  inspectMediaMagicBytes,
  isCdnUrlExpired,
  isPlaceholderInstagramMediaUrl,
  isSuspiciousPlaceholderDimensions,
};

/**
 * Validates safe internal relative paths (/thumbnails/..., blob:..., data:image/...)
 */
export function isSafeMediaSource(src?: string | null): boolean {
  if (!src || typeof src !== 'string') return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/thumbnails/') || trimmed.startsWith('blob:')) {
    return !trimmed.includes('..');
  }
  if (trimmed.startsWith('data:image/') || trimmed.startsWith('data:video/')) {
    return true;
  }
  return isSafeHttpUrl(trimmed);
}

/**
 * Decodes common HTML entities (&amp;, &quot;, &#39;, etc.) and JSON-escaped slashes/ampersands.
 */
export function decodeHtmlEntities(input: string): string {
  return decodeBasicHtmlEntities(input);
}

/**
 * Sanitizes caption/note/tag strings against control chars while preserving UTF-8 emoji/text.
 */
export function sanitizeText(input: unknown, maxLength = 10000): string {
  if (typeof input !== 'string') return '';
  const cleaned = input.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
  if (cleaned.length > maxLength) {
    return cleaned.slice(0, maxLength);
  }
  return cleaned;
}

/**
 * Repairs Meta/Instagram JSON export UTF-8 mojibake (bytes decoded as Latin-1).
 */
export function decodeMetaMojibake(str: string): string {
  if (!str || typeof str !== 'string') return '';
  if (!/[\u0080-\u00ff]/.test(str)) return str;
  try {
    const bytes = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code > 0xff) {
        return str;
      }
      bytes[i] = code;
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return str;
  }
}

export function extractShortcode(urlOrShortcode: string): string {
  if (!urlOrShortcode) return '';
  const clean = urlOrShortcode.trim();
  if (!clean.includes('/')) return clean.replace(/[^A-Za-z0-9_-]/g, '');
  // Supports /p/CODE, /reel/CODE, /reels/CODE, /tv/CODE, /share/p/CODE, /share/reel/CODE, and /username/p/CODE
  const match = clean.match(/(?:^|\/)(?:share\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  if (match && match[1]) return match[1];
  const shareMatch = clean.match(/(?:^|\/)share\/([A-Za-z0-9_-]+)/i);
  if (shareMatch && shareMatch[1]) return shareMatch[1];
  const parts = clean.split('?')[0].split('#')[0].split('/');
  const last = parts.filter(Boolean).pop() || '';
  return last.replace(/[^A-Za-z0-9_-]/g, '');
}

/**
 * Returns true if the URL is a valid http(s) URL pointing to an Instagram domain.
 */
export function isInstagramUrl(rawUrl?: string | null): boolean {
  if (!isSafeHttpUrl(rawUrl)) return false;
  try {
    const host = new URL(rawUrl!.trim()).hostname.toLowerCase();
    return (
      host === 'instagram.com' ||
      host.endsWith('.instagram.com') ||
      host === 'instagr.am' ||
      host.endsWith('.instagr.am')
    );
  } catch {
    return false;
  }
}

/**
 * Returns true if the URL points to an Instagram post, reel, TV video, or share link
 * (and excludes profile pages, bio links, and broadcast channels).
 */
export function isInstagramPostUrl(rawUrl?: string | null): boolean {
  if (!isInstagramUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl!.trim());
    return /^\/(?:[^/]+\/)?(?:share\/)?(?:p|reel|reels|tv|share)\/[A-Za-z0-9_-]+(?:\/|$)/i.test(
      parsed.pathname
    );
  } catch {
    return false;
  }
}

/**
 * Produces a stable canonical Instagram URL for deduplication and clean fetching.
 */
export function canonicalizeInstagramUrl(rawUrl: string): {
  canonicalUrl: string;
  shortcode: string;
  isReel: boolean;
} {
  const trimmed = (rawUrl || '').trim();
  const hasScheme = /^https?:\/\//i.test(trimmed);
  const isIg = isInstagramUrl(trimmed);
  const isIgPost = isInstagramPostUrl(trimmed);
  const lower = trimmed.toLowerCase();
  const isReel = lower.includes('/reel/') || lower.includes('/reels/') || lower.includes('/share/reel/');
  const isTv = lower.includes('/tv/');
  const isShareLink = /\/share\/(?:p\/|reel\/)?[A-Za-z0-9_-]+/i.test(trimmed);

  // Never fabricate fake instagram.com/p/<slug>/ URLs from external bio links or IG profile/channel URLs.
  if (hasScheme && (!isIg || !isIgPost)) {
    try {
      const parsed = new URL(trimmed);
      const cleanPath = parsed.pathname.replace(/\/+$/, '') + '/';
      const host = isIg ? parsed.hostname.replace(/^m\./, 'www.') : parsed.hostname;
      return {
        canonicalUrl: `https://${host}${cleanPath}`,
        shortcode: '',
        isReel: false,
      };
    } catch {
      return {
        canonicalUrl: trimmed,
        shortcode: '',
        isReel: false,
      };
    }
  }

  const shortcode = extractShortcode(trimmed);

  // Preserve opaque /share/ URLs intact so the server can follow Instagram's redirect to the real shortcode
  if (isShareLink) {
    try {
      const parsed = new URL(trimmed);
      const cleanPath = parsed.pathname.replace(/\/+$/, '') + '/';
      return {
        canonicalUrl: `https://www.instagram.com${cleanPath}`,
        shortcode,
        isReel,
      };
    } catch {
      // fall through
    }
  }

  if (shortcode) {
    const kind = isReel ? 'reel' : isTv ? 'tv' : 'p';
    return {
      canonicalUrl: `https://www.instagram.com/${kind}/${shortcode}/`,
      shortcode,
      isReel,
    };
  }

  try {
    const parsed = new URL(trimmed);
    const cleanPath = parsed.pathname.replace(/\/+$/, '') + '/';
    return {
      canonicalUrl: `https://${parsed.hostname.replace(/^m\./, 'www.')}${cleanPath}`,
      shortcode: '',
      isReel,
    };
  } catch {
    return {
      canonicalUrl: trimmed,
      shortcode: '',
      isReel,
    };
  }
}

export function extractHashtags(caption?: string): string[] {
  if (!caption) return [];
  const matches = caption.match(/#([A-Za-z0-9_\u00C0-\u024F]+)/g);
  if (!matches) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const m of matches) {
    const tag = m.slice(1).toLowerCase();
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
    if (tags.length >= 25) break;
  }
  return tags;
}

export function isPostVideo(post: Post): boolean {
  if (post.mediaType === 'video') return true;
  if (post.isReel) return true;
  if (post.postUrl && (post.postUrl.includes('/reel/') || post.postUrl.includes('/reels/'))) return true;
  return false;
}

export function isPostCarousel(post: Post): boolean {
  if (isPostVideo(post)) return false;
  if (post.mediaType === 'carousel') return true;
  if (post.additionalSlides && post.additionalSlides.length > 0) return true;
  return false;
}

export function isPostSinglePic(post: Post): boolean {
  return !isPostVideo(post) && !isPostCarousel(post);
}

export function isVideoMediaUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  if (/\.(jpe?g|png|webp|avif|gif)(\?|$)/i.test(url)) return false;
  return (
    /\.(mp4|mov|webm|m4v)(\?|$)/i.test(url) ||
    /video_dashinit|xpv_progressive|mime_type=video/i.test(url) ||
    /\/o1\/v\/t\d+\/f\d+\/m\d+\//i.test(url) ||
    /\/v\/t50\.|\/v\/t66\.|\/v\/t16\./i.test(url)
  );
}

/**
 * Determines whether a Reel / video post currently has a playable media source
 * (either a cached local video blob or a non-expired HTTPS video stream URL).
 */
export function isReelPlayable(post: Post): boolean {
  if (!isPostVideo(post)) return true;
  if (post.hasVideoCache) return true;
  if (
    post.mediaUrl &&
    isSafeHttpUrl(post.mediaUrl) &&
    isVideoMediaUrl(post.mediaUrl) &&
    !isCdnUrlExpired(post.mediaUrl)
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true if the post has been confirmed deleted on Instagram (HTTP 404 / "page isn't available")
 * so the app and Browser Helper skip it instead of retrying on every sync.
 */
export function isPostDeleted(post: Post): boolean {
  const code = post.fetchDiagnostic?.reasonCode;
  const statusType = post.fetchDiagnostic?.statusType;
  return code === 'deleted_404' || statusType === 'deleted';
}

export function getPostDisplayUrl(post: Post): string {
  const isVideo = isPostVideo(post);
  if (isVideo && isSafeMediaSource(post.thumbnailUrl) && !isVideoMediaUrl(post.thumbnailUrl)) {
    return post.thumbnailUrl!;
  }
  if (isSafeMediaSource(post.mediaUrl) && (!isVideo || !isVideoMediaUrl(post.mediaUrl))) {
    return post.mediaUrl!;
  }
  if (isSafeMediaSource(post.thumbnailUrl)) {
    return post.thumbnailUrl!;
  }
  if (isSafeMediaSource(post.mediaUrl)) {
    return post.mediaUrl!;
  }
  if (post.additionalSlides && post.additionalSlides.length > 0 && isSafeMediaSource(post.additionalSlides[0].url)) {
    return post.additionalSlides[0].url;
  }
  if (post.shortcode) {
    return `/thumbnails/${post.shortcode}.jpg`;
  }
  return '';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}
