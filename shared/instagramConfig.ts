export const PLACEHOLDER_MEDIA_HOSTS = new Set([
  'static.cdninstagram.com',
  'static.xx.fbcdn.net',
  'static.instagram.com',
]);

export const PLACEHOLDER_PATH_SUBSTRINGS = [
  '/rsrc.php/',
  '/static/images/',
  '/images/instagram/',
  '/sprites/',
  '/accounts/login',
  '/consent/',
  '/privacy/checks/',
];

export const EMBED_USER_AGENTS = [
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'curl/8.4.0',
] as const;

export const EMBED_UA_LABELS = [
  'mobile-safari',
  'facebookexternalhit',
  'googlebot',
  'curl',
] as const;

export const IG_WEB_APP_ID = '936619743392459';

export interface GraphQLQuerySpec {
  id: string;
  friendlyName: string;
  docId: string;
  buildVariables: (shortcode: string) => Record<string, unknown>;
}

export const IG_GRAPHQL_QUERIES: readonly GraphQLQuerySpec[] = [
  {
    id: 'load-post',
    friendlyName: 'PolarisPostActionLoadPostQueryQuery',
    docId: '8845758582119845',
    buildVariables: (shortcode: string) => ({
      shortcode,
      fetch_tagged_user_count: null,
      hoisted_comment_id: null,
      hoisted_reply_id: null,
    }),
  },
  {
    id: 'post-root-v2',
    friendlyName: 'PolarisPostRootQuery',
    docId: '27128499623469141',
    buildVariables: (shortcode: string) => ({
      shortcode,
      fetch_tagged_user_count: null,
      hoisted_comment_id: null,
      has_threaded_comments: false,
    }),
  },
  {
    id: 'post-root-v1',
    friendlyName: 'PolarisPostRootQuery',
    docId: '26130443479876713',
    buildVariables: (shortcode: string) => ({
      shortcode,
      fetch_tagged_user_count: null,
      hoisted_comment_id: null,
      has_threaded_comments: false,
    }),
  },
];

export const FETCH_CONFIG = {
  MAX_PROXY_BYTES: 35 * 1024 * 1024, // 35 MB cap to prevent runaway Reel transfers
  MAX_COALESCED_PROXY_BYTES: 6 * 1024 * 1024, // Coalesce images up to 6 MB
  MAX_REDIRECTS: 4,
  POST_CACHE_TTL_MS: 15 * 60 * 1000,
  NEGATIVE_CACHE_TTL_MS: 45 * 1000,
  NOT_FOUND_CACHE_TTL_MS: 30 * 60 * 1000,
  RATE_LIMIT_CACHE_TTL_MS: 45 * 1000,
  POST_FETCH_DEADLINE_MS: 12500,
  EMBED_FIRST_TIMEOUT_MS: 3800,
  GRAPHQL_TIMEOUT_MS: 2400,
  MEDIA_INFO_TIMEOUT_MS: 2200,
  ANON_TOKEN_TTL_MS: 20 * 60 * 1000,
  MAX_GRAPHQL_JSON_BYTES: 1_800_000,
  POST_CACHE_MAX_ENTRIES: 1500,
  MAX_BALANCED_SLICE_LEN: 1_500_000,
  MAX_CACHED_CAROUSEL_SLIDES: 99999,
  SLIDE_CACHE_CONCURRENCY: 3,
  UPSTREAM_MAX_CONCURRENCY: 3,
  UPSTREAM_MIN_SPACING_MS: 120,
  EMBED_UPSTREAM_CONCURRENCY: 3,
  OEMBED_UPSTREAM_CONCURRENCY: 4,
  OTHER_UPSTREAM_CONCURRENCY: 2,
  OEMBED_HEDGE_DELAY_MS: 650,
  OE_CACHE_EXPIRY_BUFFER_MS: 120_000,
  PROXY_UPSTREAM_RETRY_COUNT: 2,
  PROXY_CONNECT_TIMEOUT_MS: 10_000,
  PROXY_STREAM_IDLE_TIMEOUT_MS: 25_000,
  CIRCUIT_BREAKER_THRESHOLD: 8,
  CIRCUIT_BREAKER_COOLDOWN_MS: 25_000,
  PLACEHOLDER_HASH_REPEAT_THRESHOLD: 3,
  PLACEHOLDER_HASH_MAX_BYTES: 64 * 1024,
  EXPIRY_SKEW_MS: 60_000,
} as const;

export function decodeBasicHtmlEntities(input: string): string {
  if (!input || typeof input !== 'string') return '';
  return input
    .replace(/\\u0025/gi, '%')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002B/gi, '+')
    .replace(/\\u002F/gi, '/')
    .replace(/\\u003A/gi, ':')
    .replace(/\\u003C/gi, '<')
    .replace(/\\u003E/gi, '>')
    .replace(/\\u003D/gi, '=')
    .replace(/\\u003F/gi, '?')
    .replace(/\\u0022/gi, '"')
    .replace(/\\u0027/gi, "'")
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#039;|&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

const IG_SHORTCODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * Converts a public Instagram shortcode (e.g. "CxYz123") into its exact 64-bit numeric media ID.
 */
export function shortcodeToMediaId(shortcode?: string | null): string | null {
  if (!shortcode || typeof shortcode !== 'string') return null;
  const trimmed = shortcode.trim();
  if (!trimmed || trimmed.length > 14 || !/^[A-Za-z0-9_-]+$/.test(trimmed)) return null;
  let id = 0n;
  for (let i = 0; i < trimmed.length; i++) {
    const idx = IG_SHORTCODE_ALPHABET.indexOf(trimmed[i]);
    if (idx < 0) return null;
    id = id * 64n + BigInt(idx);
  }
  return id > 0n ? id.toString(10) : null;
}

/**
 * Strips Meta's anti-XSSI prefix (`for (;;);` or `while(1);`) before JSON.parse.
 */
export function stripJsonSecurityPrefix(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw.replace(/^\uFEFF?\s*(?:for\s*\(\s*;\s*;\s*\)\s*;?|while\s*\(\s*1\s*\)\s*;?)\s*/i, '').trim();
}

/**
 * Detects soft rate-limit / action-block responses returned by Instagram with HTTP 200 JSON payloads.
 */
export function isSoftRateLimitMessage(message?: string | null): boolean {
  if (!message || typeof message !== 'string') return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('please wait a few minutes') ||
    lower.includes('try again later') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('feedback_required') ||
    lower.includes('throttled')
  );
}

/**
 * Returns true if a URL points to an Instagram static logo, icon, sprite, or login-page asset
 * rather than actual post media.
 */
export function isPlaceholderInstagramMediaUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(decodeBasicHtmlEntities(rawUrl).trim());
    const host = parsed.hostname.toLowerCase();
    if (PLACEHOLDER_MEDIA_HOSTS.has(host)) return true;
    const p = parsed.pathname.toLowerCase();
    if (PLACEHOLDER_PATH_SUBSTRINGS.some(sub => p.includes(sub))) return true;
    if (p.endsWith('.svg') || p.endsWith('.ico')) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Checks whether a redirect URL points to Instagram login, challenge, consent, or bot check walls.
 */
export function isLoginOrChallengePath(pathname: string): boolean {
  const p = (pathname || '').toLowerCase();
  return (
    p.startsWith('/accounts/login') ||
    p.startsWith('/challenge') ||
    p.startsWith('/checkpoint') ||
    p.startsWith('/consent') ||
    p.startsWith('/privacy/checks') ||
    p.startsWith('/sorry')
  );
}

/**
 * Extracts Instagram CDN signed expiry timestamp (`oe=<hex>` query param) in epoch milliseconds.
 */
export function extractCdnExpiryMs(rawUrl?: string | null): number | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(decodeBasicHtmlEntities(rawUrl).trim());
    const oe = parsed.searchParams.get('oe');
    if (!oe || !/^[0-9a-fA-F]{6,10}$/.test(oe)) return null;
    const seconds = parseInt(oe, 16);
    if (!Number.isFinite(seconds) || seconds < 1_000_000_000) return null;
    return seconds * 1000;
  } catch {
    return null;
  }
}

/**
 * Returns true if the signed Instagram CDN URL has expired (or is within `skewMs` of expiring).
 */
export function isCdnUrlExpired(
  rawUrl?: string | null,
  skewMs: number = FETCH_CONFIG.EXPIRY_SKEW_MS,
  nowMs: number = Date.now()
): boolean {
  const expiryMs = extractCdnExpiryMs(rawUrl);
  if (expiryMs === null) return false;
  return expiryMs <= nowMs + skewMs;
}

/**
 * Extracts Instagram's stable `ig_cache_key` (if present) so identical images served from different
 * edge POPs or sizes collapse cleanly during carousel deduplication.
 */
export function extractIgCacheKey(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(decodeBasicHtmlEntities(rawUrl).trim());
    const key = parsed.searchParams.get('ig_cache_key');
    if (!key) return null;
    return key.split('.')[0] || key;
  } catch {
    return null;
  }
}

/**
 * Builds a stable deduplication key ignoring varying `scontent-*` edge hostnames and signed query params.
 */
export function getMediaDedupeKey(rawUrl: string): string {
  const cacheKey = extractIgCacheKey(rawUrl);
  if (cacheKey) return `ig:${cacheKey}`;
  try {
    const u = new URL(decodeBasicHtmlEntities(rawUrl).trim());
    return `path:${u.pathname.toLowerCase()}`;
  } catch {
    return rawUrl;
  }
}

/**
 * Returns true if an Instagram CDN URL appears to be cropped/resized (e.g. s640x640, c0.123.640.640, p750x750).
 */
export function isCroppedInstagramUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    const p = u.pathname;
    if (/\/(?:s\d{2,4}x\d{2,4}|p\d{2,4}x\d{2,4})\//i.test(p)) return true;
    if (/\/c\d+\.\d+\.\d+\.\d+[a-z]?\//i.test(p)) return true;
    const stp = u.searchParams.get('stp') || '';
    if (/(?:^|_)(?:s\d{2,4}x\d{2,4}|p\d{2,4}x\d{2,4}|c\d+\.\d+\.\d+\.\d+[a-z]?)(?:_|$)/i.test(stp)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export interface UrlResolutionEstimate {
  width: number;
  height: number;
  area: number;
  isCropped: boolean;
  isMicroThumb: boolean;
  isOriginalHint: boolean;
}

/**
 * Estimates image resolution and original-vs-cropped status directly from Instagram CDN URL tokens
 * (path segments like `/p1080x1350/` or `stp=dst-jpg_e35_p640x640_sh0.08`).
 */
export function estimateInstagramUrlResolution(rawUrl?: string | null): UrlResolutionEstimate {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { width: 0, height: 0, area: 0, isCropped: false, isMicroThumb: false, isOriginalHint: false };
  }
  try {
    const u = new URL(decodeBasicHtmlEntities(rawUrl).trim());
    const p = u.pathname;
    const stp = u.searchParams.get('stp') || '';
    const hasExplicitCrop =
      /\/c\d+\.\d+\.\d+\.\d+[a-z]?\//i.test(p) ||
      /(?:^|_)c\d+\.\d+\.\d+\.\d+[a-z]?(?:_|$)/i.test(stp);

    let width = 0;
    let height = 0;
    const pathSize = p.match(/\/(?:s|p)(\d{2,4})x(\d{2,4})\//i);
    const stpSize = stp.match(/(?:^|_)(?:s|p)(\d{2,4})x(\d{2,4})(?:_|$)/i);
    const sizeMatch = stpSize || pathSize;
    if (sizeMatch) {
      width = parseInt(sizeMatch[1], 10) || 0;
      height = parseInt(sizeMatch[2], 10) || 0;
    }

    const isCropped = hasExplicitCrop || Boolean(sizeMatch);
    const isMicroThumb =
      (width > 0 && height > 0 && Math.max(width, height) <= 320) ||
      /\/(?:s150x150|s100x100|s240x240|s320x320|t51\.2885-19)\//i.test(p) ||
      /(?:^|_)(?:s150x150|s100x100|s240x240|s320x320)(?:_|$)/i.test(stp);
    // Explicit e35 / tt6 stp tokens without s/p/c resize tokens denote Instagram's full unscaled upload
    const isOriginalHint =
      !isCropped &&
      !isMicroThumb &&
      /(?:^|_)(?:e35|tt6|e35_tt6)(?:_|$)/i.test(stp);

    return {
      width,
      height,
      area: width * height,
      isCropped,
      isMicroThumb,
      isOriginalHint,
    };
  } catch {
    return { width: 0, height: 0, area: 0, isCropped: false, isMicroThumb: false, isOriginalHint: false };
  }
}

/**
 * Flags tiny profile avatars / micro-thumbnails that should not overwrite post media.
 */
export function isLikelyAvatarOrMicroThumb(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  return estimateInstagramUrlResolution(rawUrl).isMicroThumb;
}

/**
 * Scores an image candidate for original-resolution preference.
 * Higher score = sharper, uncropped, non-thumbnail, closer to original upload quality.
 */
export function scoreInstagramImageCandidate(candidate: {
  url: string;
  width?: number;
  height?: number;
}): number {
  const est = estimateInstagramUrlResolution(candidate.url);
  if (est.isMicroThumb) return -1_000_000;

  const explicitW = candidate.width && candidate.width > 0 ? candidate.width : 0;
  const explicitH = candidate.height && candidate.height > 0 ? candidate.height : 0;
  const effW = explicitW || est.width;
  const effH = explicitH || est.height;
  // Cap effective area calculation so bad metadata can't overflow
  const area = effW > 0 && effH > 0 ? Math.min(effW * effH, 40_000_000) : 0;

  let score = 0;
  if (area > 0) {
    // Normalize pixel area cleanly (1080x1350 ≈ 1.46M -> +1460, 640x640 ≈ 0.41M -> +410)
    score += area / 1000;
  } else {
    // Unknown dimensions: strongly prefer explicit e35/tt6 originals, keep un-dimensioned fallbacks below verified HD images
    score += est.isOriginalHint ? 1600 : est.isCropped ? 300 : 800;
  }

  // Reward uncropped originals and penalize cropped/downscaled variants
  if (!est.isCropped) score += 350;
  else score -= 180;

  if (est.isOriginalHint) score += 250;

  // Slightly prefer higher max dimension (e.g. 1080x1350 > 1080x1080)
  if (effW > 0 && effH > 0) {
    score += Math.max(effW, effH) * 0.1;
  }

  // Avoid known downscaled JPEG quality hint (e15 is lower quality than e35)
  if (/[?&]stp=[^&]*_e15(?:_|$)/i.test(candidate.url)) score -= 90;
  else if (/[?&]stp=[^&]*_e35(?:_|$)/i.test(candidate.url)) score += 60;

  return score;
}

/**
 * Extracts, deduplicates, and lightly cleans Instagram post/reel/share URLs from any free-form text.
 */
export function extractInstagramUrlsFromText(text: string): string[] {
  if (!text || typeof text !== 'string') return [];
  const regex =
    /https?:\/\/(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/(?:[A-Za-z0-9_.]+\/)?(?:p|reel|reels|tv|share\/p|share\/reel|share)\/[A-Za-z0-9_-]+\/?(?:\?[^\s"'<>)]*)?/gi;
  const rawMatches = text.match(regex) || [];
  const seen = new Set<string>();
  const results: string[] = [];
  for (const m of rawMatches) {
    const cleaned = m.replace(/[),.;]+$/, '');
    try {
      const parsed = new URL(cleaned);
      const key = `${parsed.pathname.replace(/\/+$/, '')}/`.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        results.push(cleaned);
      }
    } catch {
      // Ignore malformed URL match
    }
  }
  return results;
}

/**
 * Inspects magic bytes of the first 16 bytes of a binary response to reject disguised HTML/text errors.
 */
export function inspectMediaMagicBytes(bytes: Uint8Array): { valid: boolean; detectedMime?: string } {
  if (!bytes || bytes.length < 12) return { valid: false };

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { valid: true, detectedMime: 'image/jpeg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return { valid: true, detectedMime: 'image/png' };
  }
  // GIF: GIF8
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return { valid: true, detectedMime: 'image/gif' };
  }
  // WEBP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { valid: true, detectedMime: 'image/webp' };
  }
  // ISO BMFF (MP4 / MOV / M4V / AVIF / HEIC): bytes[4..7] == "ftyp"
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8] || 0, bytes[9] || 0, bytes[10] || 0, bytes[11] || 0).toLowerCase();
    if (brand === 'avif' || brand === 'avis') {
      return { valid: true, detectedMime: 'image/avif' };
    }
    if (brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'mif1') {
      return { valid: true, detectedMime: 'image/heic' };
    }
    return { valid: true, detectedMime: 'video/mp4' };
  }
  // WebM / Matroska: 1A 45 DF A3
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { valid: true, detectedMime: 'video/webm' };
  }

  return { valid: false };
}

/**
 * Flags tiny square assets (icons/logos/error pixels) that should not silently overwrite real post media.
 */
export function isSuspiciousPlaceholderDimensions(
  width?: number,
  height?: number,
  byteSize?: number
): boolean {
  if (typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0) {
    if (width < 120 && height < 120) return true;
    if (width === height && width <= 160 && typeof byteSize === 'number' && byteSize < 6000) return true;
  }
  if (typeof byteSize === 'number' && byteSize > 0 && byteSize < 1200) return true;
  return false;
}
