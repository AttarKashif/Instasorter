import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import path from 'path';
import fs from 'fs';
import net from 'net';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteInstagramSession,
  getInstagramRedirectUri,
  getInstagramSession,
  isAllowedRequestOrigin,
  isInstagramOAuthConfigured,
  renderOAuthCallbackHtml,
  sanitizeInstagramAuthCode,
  saveInstagramSession,
} from './server/instagramOAuth.ts';
import {
  IG_MOBILE_UA,
  IG_WEB_SESSION_COOKIE,
  type IgAuthErrorCode,
  type IgWebSessionEntry,
  type TwoFactorMethod,
  buildAuthenticatedHeaders,
  buildCookieHeader,
  checkLoginRateLimit,
  clearWebSessionCookie,
  deleteWebSessionById,
  getCsrfFromJar,
  getPublicSessionInfo,
  getWebSessionFromRequest,
  inspectAuthResponseStatus,
  isAllowedWebOrigin,
  loginInstagramWithCookies,
  loginInstagramWithPassword,
  recordWebSessionAuthIssue,
  recordWebSessionSuccess,
  refreshWebSessionHealth,
  runWithWebSessionThrottle,
  setWebSessionCookie,
  updateWebSessionCookies,
  updateWebSessionTokensFromHtml,
  verifyInstagramTwoFactor,
} from './server/instagramWebSession.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import {
  EMBED_UA_LABELS,
  EMBED_USER_AGENTS,
  FETCH_CONFIG,
  IG_GRAPHQL_QUERIES,
  IG_WEB_APP_ID,
  decodeBasicHtmlEntities,
  estimateInstagramUrlResolution,
  extractCdnExpiryMs,
  getMediaDedupeKey,
  inspectMediaMagicBytes,
  isCroppedInstagramUrl,
  isLikelyAvatarOrMicroThumb,
  isLoginOrChallengePath,
  isPlaceholderInstagramMediaUrl,
  isSoftRateLimitMessage,
  scoreInstagramImageCandidate,
  shortcodeToMediaId,
  stripJsonSecurityPrefix,
} from './shared/instagramConfig.ts';

const ALLOWED_PROXY_HOST_SUFFIXES = [
  'cdninstagram.com',
  'fbcdn.net',
  'instagram.com',
  'instagr.am',
];

const ALLOWED_OEMBED_HOSTS = new Set([
  'instagram.com',
  'www.instagram.com',
  'm.instagram.com',
  'instagr.am',
]);

const MAX_PROXY_BYTES = FETCH_CONFIG.MAX_PROXY_BYTES;
const MAX_REDIRECTS = FETCH_CONFIG.MAX_REDIRECTS;
const POST_CACHE_TTL_MS = FETCH_CONFIG.POST_CACHE_TTL_MS;
const NEGATIVE_CACHE_TTL_MS = FETCH_CONFIG.NEGATIVE_CACHE_TTL_MS;
const NOT_FOUND_CACHE_TTL_MS = FETCH_CONFIG.NOT_FOUND_CACHE_TTL_MS;
const RATE_LIMIT_CACHE_TTL_MS = FETCH_CONFIG.RATE_LIMIT_CACHE_TTL_MS;
const POST_FETCH_DEADLINE_MS = FETCH_CONFIG.POST_FETCH_DEADLINE_MS;
const POST_CACHE_MAX_ENTRIES = FETCH_CONFIG.POST_CACHE_MAX_ENTRIES;

export function isPlaceholderMediaUrl(rawUrl: string): boolean {
  return isPlaceholderInstagramMediaUrl(rawUrl);
}

function isLoginRedirectUrl(url: URL): boolean {
  return isLoginOrChallengePath(url.pathname);
}

export function isPolarisShellHtml(html: string): boolean {
  if (!html) return false;
  const hasEmbedData =
    html.includes('contextJSON') ||
    html.includes('gql_data') ||
    html.includes('EmbeddedMedia') ||
    html.includes('EmbedBrokenMedia') ||
    html.includes('shortcode_media') ||
    html.includes('og:image');
  if (hasEmbedData) return false;
  return (
    html.includes('ScheduledServerJS') ||
    html.includes('data-sjs') ||
    html.includes('Polaris') ||
    html.length > 250000
  );
}

export function isEmbedBrokenHtml(html: string): boolean {
  return html.includes('EmbedBrokenMedia') || html.includes('The link to this photo or video may be broken');
}

const CACHE_FILE_PATH = path.join(__dirname, '.cache', 'post_metadata_cache.json');
const postMetadataCache = new Map<string, { expiresAt: number; payload: ParsedPostPayload }>();
const inFlightPostFetches = new Map<string, Promise<ParsedPostPayload>>();
let persistCacheTimer: ReturnType<typeof setTimeout> | null = null;
let diskCacheLoaded = false;

// Adaptive UA health tracker: promotes whichever UA is currently returning real embed payloads
const uaHealthStats = EMBED_UA_LABELS.map(label => ({
  label,
  ok: 0,
  shell: 0,
  fail: 0,
  lastOkAt: 0,
  lastShellAt: 0,
}));

// Adaptive strategy health tracker: promotes GraphQL when embed starts returning Polaris shells
export type FetchStrategyId = 'embed' | 'oembed' | 'graphql' | 'media-info' | 'html-og';
const strategyHealthStats: Record<FetchStrategyId, { ok: number; fail: number; shell: number; lastOkAt: number; lastFailAt: number; lastShellAt: number }> = {
  embed: { ok: 0, fail: 0, shell: 0, lastOkAt: 0, lastFailAt: 0, lastShellAt: 0 },
  oembed: { ok: 0, fail: 0, shell: 0, lastOkAt: 0, lastFailAt: 0, lastShellAt: 0 },
  graphql: { ok: 0, fail: 0, shell: 0, lastOkAt: 0, lastFailAt: 0, lastShellAt: 0 },
  'media-info': { ok: 0, fail: 0, shell: 0, lastOkAt: 0, lastFailAt: 0, lastShellAt: 0 },
  'html-og': { ok: 0, fail: 0, shell: 0, lastOkAt: 0, lastFailAt: 0, lastShellAt: 0 },
};

const docIdHealthStats = IG_GRAPHQL_QUERIES.map(q => ({
  id: q.id,
  docId: q.docId,
  ok: 0,
  fail: 0,
  lastOkAt: 0,
  lastFailAt: 0,
}));

function recordStrategyOutcome(strategy: FetchStrategyId, outcome: 'ok' | 'fail' | 'shell'): void {
  const s = strategyHealthStats[strategy];
  if (!s) return;
  const now = Date.now();
  if (outcome === 'ok') {
    s.ok += 1;
    s.lastOkAt = now;
  } else if (outcome === 'shell') {
    s.shell += 1;
    s.lastShellAt = now;
  } else {
    s.fail += 1;
    s.lastFailAt = now;
  }
}

function recordDocIdOutcome(queryId: string, ok: boolean): void {
  const entry = docIdHealthStats.find(d => d.id === queryId);
  if (!entry) return;
  const now = Date.now();
  if (ok) {
    entry.ok += 1;
    entry.lastOkAt = now;
  } else {
    entry.fail += 1;
    entry.lastFailAt = now;
  }
}

export function shouldPreferGraphQlFirst(): boolean {
  const now = Date.now();
  const embed = strategyHealthStats.embed;
  const gql = strategyHealthStats.graphql;
  const embedRecentlyShelled =
    embed.shell >= 2 && embed.lastShellAt > embed.lastOkAt && now - embed.lastShellAt < 5 * 60 * 1000;
  const gqlHealthy = gql.ok >= 1 && gql.lastOkAt >= gql.lastFailAt;
  return embedRecentlyShelled && gqlHealthy;
}

export function getPreferredGraphQlOrder(): number[] {
  const now = Date.now();
  const indices = IG_GRAPHQL_QUERIES.map((_, i) => i);
  indices.sort((a, b) => {
    const sa = docIdHealthStats[a];
    const sb = docIdHealthStats[b];
    const aRecentFail = sa.lastFailAt > sa.lastOkAt && now - sa.lastFailAt < 5 * 60 * 1000 ? 1 : 0;
    const bRecentFail = sb.lastFailAt > sb.lastOkAt && now - sb.lastFailAt < 5 * 60 * 1000 ? 1 : 0;
    if (aRecentFail !== bRecentFail) return aRecentFail - bRecentFail;
    const scoreA = sa.ok - sa.fail;
    const scoreB = sb.ok - sb.fail;
    if (scoreA !== scoreB && (sa.ok + sa.fail >= 2 || sb.ok + sb.fail >= 2)) {
      return scoreB - scoreA;
    }
    return a - b;
  });
  return indices;
}

// Short-lived in-memory anonymous CSRF/LSD token context captured opportunistically from public responses.
// Never persisted to disk, never logged, and never exposed in API responses.
let anonSessionTokens: { csrfToken?: string; lsdToken?: string; updatedAt: number } = { updatedAt: 0 };

function captureAnonTokensFromHeaders(headers?: Headers | null): void {
  if (!headers) return;
  try {
    const setCookies: string[] =
      typeof (headers as any).getSetCookie === 'function'
        ? (headers as any).getSetCookie()
        : headers.get('set-cookie')
        ? [headers.get('set-cookie') as string]
        : [];
    for (const cookieStr of setCookies) {
      const m = cookieStr.match(/(?:^|[,;\s])csrftoken=([A-Za-z0-9_-]{8,128})/i);
      if (m?.[1]) {
        anonSessionTokens = {
          ...anonSessionTokens,
          csrfToken: m[1],
          updatedAt: Date.now(),
        };
        break;
      }
    }
  } catch {
    // Ignore non-standard header shapes in mocks
  }
}

export function extractAnonTokensFromHtml(html: string): { csrfToken?: string; lsdToken?: string } {
  if (!html) return {};
  const result: { csrfToken?: string; lsdToken?: string } = {};
  const lsdMatch =
    html.match(/"LSD"\s*,\s*\[\]\s*,\s*\{"token"\s*:\s*"([A-Za-z0-9_-]{6,128})"/i) ||
    html.match(/name=["']lsd["']\s+value=["']([A-Za-z0-9_-]{6,128})["']/i);
  if (lsdMatch?.[1]) result.lsdToken = lsdMatch[1];

  const csrfMatch = html.match(/"csrf_token"\s*:\s*"([A-Za-z0-9_-]{8,128})"/i);
  if (csrfMatch?.[1]) result.csrfToken = csrfMatch[1];
  return result;
}

function captureAnonTokensFromHtml(html: string): void {
  const found = extractAnonTokensFromHtml(html);
  if (found.csrfToken || found.lsdToken) {
    anonSessionTokens = {
      csrfToken: found.csrfToken || anonSessionTokens.csrfToken,
      lsdToken: found.lsdToken || anonSessionTokens.lsdToken,
      updatedAt: Date.now(),
    };
  }
}

function getActiveAnonTokens(): { csrfToken?: string; lsdToken?: string } {
  if (!anonSessionTokens.updatedAt || Date.now() - anonSessionTokens.updatedAt > FETCH_CONFIG.ANON_TOKEN_TTL_MS) {
    return {};
  }
  return {
    csrfToken: anonSessionTokens.csrfToken,
    lsdToken: anonSessionTokens.lsdToken,
  };
}

function recordUaOutcome(uaIdx: number, outcome: 'ok' | 'shell' | 'fail'): void {
  const entry = uaHealthStats[uaIdx];
  if (!entry) return;
  const now = Date.now();
  if (outcome === 'ok') {
    entry.ok += 1;
    entry.lastOkAt = now;
  } else if (outcome === 'shell') {
    entry.shell += 1;
    entry.lastShellAt = now;
  } else {
    entry.fail += 1;
  }
}

export function getPreferredUaOrder(): number[] {
  const now = Date.now();
  const indices = EMBED_USER_AGENTS.map((_, i) => i);
  indices.sort((a, b) => {
    const sa = uaHealthStats[a];
    const sb = uaHealthStats[b];
    // Temporarily penalize any UA that recently hit Polaris shells without subsequent success
    const aShellPenalty = sa.lastShellAt > sa.lastOkAt && now - sa.lastShellAt < 5 * 60 * 1000 ? 1 : 0;
    const bShellPenalty = sb.lastShellAt > sb.lastOkAt && now - sb.lastShellAt < 5 * 60 * 1000 ? 1 : 0;
    if (aShellPenalty !== bShellPenalty) return aShellPenalty - bShellPenalty;
    const scoreA = sa.ok - sa.shell * 2;
    const scoreB = sb.ok - sb.shell * 2;
    if (scoreA !== scoreB && (sa.ok + sa.shell >= 2 || sb.ok + sb.shell >= 2)) {
      return scoreB - scoreA;
    }
    return a - b;
  });
  return indices;
}

// Separate per-endpoint pacing semaphores so slow embed HTML never stalls fast oEmbed JSON lookups
export type UpstreamEndpointKind = 'embed' | 'oembed' | 'other';
interface EndpointSemaphoreState {
  active: number;
  lastRequestAt: number;
  waiters: (() => void)[];
  maxConcurrency: number;
  minSpacingMs: number;
}
const endpointSemaphores: Record<UpstreamEndpointKind, EndpointSemaphoreState> = {
  embed: {
    active: 0,
    lastRequestAt: 0,
    waiters: [],
    maxConcurrency: FETCH_CONFIG.EMBED_UPSTREAM_CONCURRENCY,
    minSpacingMs: FETCH_CONFIG.UPSTREAM_MIN_SPACING_MS,
  },
  oembed: {
    active: 0,
    lastRequestAt: 0,
    waiters: [],
    maxConcurrency: FETCH_CONFIG.OEMBED_UPSTREAM_CONCURRENCY,
    minSpacingMs: 80,
  },
  other: {
    active: 0,
    lastRequestAt: 0,
    waiters: [],
    maxConcurrency: FETCH_CONFIG.OTHER_UPSTREAM_CONCURRENCY,
    minSpacingMs: 140,
  },
};
let consecutiveFailureSignals = 0;
let serverCircuitOpenUntil = 0;

function isServerCircuitOpen(): boolean {
  return Date.now() < serverCircuitOpenUntil;
}

function recordServerSignal(kind: 'ok' | 'rate_limit' | 'shell', retryAfterMs?: number): void {
  if (kind === 'ok') {
    consecutiveFailureSignals = 0;
    return;
  }
  // Polaris shells happen routinely on unauthenticated embed requests — never trip the global
  // rate-limit circuit breaker just from shells; only true HTTP 429 / soft rate limits count.
  if (kind === 'shell') {
    return;
  }
  consecutiveFailureSignals += 2;
  if (retryAfterMs && retryAfterMs > 0) {
    serverCircuitOpenUntil = Math.max(serverCircuitOpenUntil, Date.now() + Math.min(retryAfterMs, 120_000));
    return;
  }
  if (consecutiveFailureSignals >= FETCH_CONFIG.CIRCUIT_BREAKER_THRESHOLD) {
    serverCircuitOpenUntil = Date.now() + FETCH_CONFIG.CIRCUIT_BREAKER_COOLDOWN_MS;
    consecutiveFailureSignals = 0;
  }
}

async function acquireUpstreamSlot(kind: UpstreamEndpointKind = 'other'): Promise<void> {
  const sem = endpointSemaphores[kind] || endpointSemaphores.other;
  while (sem.active >= sem.maxConcurrency) {
    await new Promise<void>(resolve => sem.waiters.push(resolve));
  }
  sem.active += 1;
  const elapsed = Date.now() - sem.lastRequestAt;
  const jitter = Math.floor(Math.random() * 50);
  const wait = Math.max(0, sem.minSpacingMs + jitter - elapsed);
  if (wait > 0) {
    await new Promise(resolve => setTimeout(resolve, wait));
  }
  sem.lastRequestAt = Date.now();
}

function releaseUpstreamSlot(kind: UpstreamEndpointKind = 'other'): void {
  const sem = endpointSemaphores[kind] || endpointSemaphores.other;
  sem.active = Math.max(0, sem.active - 1);
  const next = sem.waiters.shift();
  if (next) next();
}

function parseRetryAfterMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const num = Number(headerVal.trim());
  if (Number.isFinite(num) && num > 0) return Math.round(num * 1000);
  const dateMs = Date.parse(headerVal.trim());
  if (Number.isFinite(dateMs) && dateMs > Date.now()) return dateMs - Date.now();
  return undefined;
}

function loadDiskCacheOnce(): void {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  try {
    if (!fs.existsSync(CACHE_FILE_PATH)) return;
    const raw = fs.readFileSync(CACHE_FILE_PATH, 'utf8');
    const entries = JSON.parse(raw) as [string, { expiresAt: number; payload: ParsedPostPayload }][];
    if (!Array.isArray(entries)) return;
    const now = Date.now();
    for (const [k, v] of entries) {
      if (v && v.expiresAt > now && v.payload) {
        postMetadataCache.set(k, v);
      }
    }
  } catch {
    // Ignore missing/unreadable cache file
  }
}

let persistInFlight = false;
let persistDirty = false;

function scheduleDiskCachePersist(): void {
  if (persistCacheTimer) return;
  persistCacheTimer = setTimeout(() => {
    persistCacheTimer = null;
    if (persistInFlight) {
      persistDirty = true;
      return;
    }
    persistInFlight = true;
    void (async () => {
      try {
        const dir = path.dirname(CACHE_FILE_PATH);
        await fs.promises.mkdir(dir, { recursive: true });
        const now = Date.now();
        const serializable = Array.from(postMetadataCache.entries())
          .filter(([, v]) => v.expiresAt > now)
          .slice(-POST_CACHE_MAX_ENTRIES);
        await fs.promises.writeFile(CACHE_FILE_PATH, JSON.stringify(serializable));
      } catch {
        // Non-fatal in read-only environments
      } finally {
        persistInFlight = false;
        if (persistDirty) {
          persistDirty = false;
          scheduleDiskCachePersist();
        }
      }
    })();
  }, 2000);
  if (typeof (persistCacheTimer as any)?.unref === 'function') {
    (persistCacheTimer as any).unref();
  }
}

// In-flight coalescing + short-TTL tiny LRU for non-Range image proxy requests
const inFlightProxyBuffers = new Map<string, Promise<{ status: number; contentType: string; body: Buffer; etag?: string; lastModified?: string } | null>>();
const recentProxyImages = new Map<string, { expiresAt: number; contentType: string; body: Buffer; etag?: string; lastModified?: string }>();

export function clearPostMetadataCache(): void {
  postMetadataCache.clear();
  inFlightPostFetches.clear();
  recentProxyImages.clear();
  anonSessionTokens = { updatedAt: 0 };
  consecutiveFailureSignals = 0;
  serverCircuitOpenUntil = 0;
  for (const key of Object.keys(strategyHealthStats) as FetchStrategyId[]) {
    strategyHealthStats[key] = { ok: 0, fail: 0, shell: 0, lastOkAt: 0, lastFailAt: 0, lastShellAt: 0 };
  }
  for (const d of docIdHealthStats) {
    d.ok = 0;
    d.fail = 0;
    d.lastOkAt = 0;
    d.lastFailAt = 0;
  }
}

export function decodeHtmlEntities(input: string): string {
  return decodeBasicHtmlEntities(input);
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s+/g, '\n')
      .trim()
  );
}

export function isShareInstagramUrl(rawUrl: string): boolean {
  return /\/share\/(?:p\/|reel\/)?[A-Za-z0-9_-]+/i.test(rawUrl);
}

export function extractShortcodeFromUrl(rawUrl: string): {
  shortcode: string;
  isReel: boolean;
  canonicalUrl: string;
} {
  const match = rawUrl.match(/(?:^|\/)(?:share\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  const kind =
    match && (match[1].toLowerCase() === 'reel' || match[1].toLowerCase() === 'reels')
      ? 'reel'
      : 'p';
  const shortcode = match?.[2] || rawUrl.match(/(?:^|\/)share\/([A-Za-z0-9_-]+)/i)?.[1] || '';
  if (isShareInstagramUrl(rawUrl)) {
    try {
      const parsed = new URL(rawUrl);
      const cleanPath = parsed.pathname.replace(/\/+$/, '') + '/';
      return {
        shortcode,
        isReel: kind === 'reel',
        canonicalUrl: `https://www.instagram.com${cleanPath}`,
      };
    } catch {
      // fall through
    }
  }
  return {
    shortcode,
    isReel: kind === 'reel',
    canonicalUrl: shortcode ? `https://www.instagram.com/${kind}/${shortcode}/` : rawUrl,
  };
}

/**
 * Resolves Instagram mobile /share/p/... and /share/reel/... redirect links to their real /p/CODE/ URL.
 */
async function resolveShareRedirectIfNeeded(
  url: URL,
  timeoutMs: number
): Promise<{ shortcode: string; isReel: boolean; canonicalUrl: string; blocked?: boolean }> {
  const initial = extractShortcodeFromUrl(url.toString());
  if (!isShareInstagramUrl(url.toString())) return initial;

  let current = url;
  for (let hop = 0; hop < 3; hop++) {
    try {
      const res = await fetch(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': EMBED_USER_AGENTS[0],
          Accept: 'text/html,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(Math.max(800, timeoutMs)),
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) break;
        const resolved = new URL(loc, current);
        if (isLoginRedirectUrl(resolved)) {
          return { ...initial, blocked: true };
        }
        const safeNext = validateAllowedUrl(resolved.toString(), 'instagram');
        if (!safeNext) break;
        if (!isShareInstagramUrl(safeNext.toString())) {
          return extractShortcodeFromUrl(safeNext.toString());
        }
        current = safeNext;
        continue;
      }
      if (res.ok) {
        const html = await res.text();
        const ogUrl = extractMetaTag(html, ['og:url', 'al:ios:url']);
        if (ogUrl && !isShareInstagramUrl(ogUrl)) {
          return extractShortcodeFromUrl(ogUrl);
        }
      }
      break;
    } catch {
      break;
    }
  }
  return initial;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === '0.0.0.0' ||
    lower === '::1'
  ) {
    return true;
  }

  if (net.isIPv4(lower)) {
    const parts = lower.split('.').map(Number);
    if (
      parts[0] === 10 ||
      parts[0] === 127 ||
      parts[0] === 0 ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168)
    ) {
      return true;
    }
  }

  if (net.isIPv6(lower)) {
    const normalized = lower.replace(/^\[|\]$/g, '');
    if (
      normalized === '::1' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80')
    ) {
      return true;
    }
  }

  return false;
}

export function validateAllowedUrl(rawUrl: string, mode: 'proxy' | 'instagram'): URL | null {
  try {
    const parsed = new URL(decodeHtmlEntities(rawUrl).trim());
    if (parsed.protocol !== 'https:') return null;
    if (isPrivateOrLocalHostname(parsed.hostname)) return null;

    const host = parsed.hostname.toLowerCase();
    if (mode === 'instagram') {
      return ALLOWED_OEMBED_HOSTS.has(host) ? parsed : null;
    }

    if (mode === 'proxy' && isPlaceholderMediaUrl(parsed.toString())) {
      return null;
    }

    const allowed = ALLOWED_PROXY_HOST_SUFFIXES.some(
      suffix => host === suffix || host.endsWith(`.${suffix}`)
    );
    return allowed ? parsed : null;
  } catch {
    return null;
  }
}

async function fetchWithSafeRedirects(
  initialUrl: URL,
  headers: Record<string, string>,
  mode: 'proxy' | 'instagram',
  timeoutMs = 8000,
  externalSignal?: AbortSignal,
  connectOnlyTimeout = false
): Promise<Response> {
  let current = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const timeoutController = new AbortController();
    const connectTimer = setTimeout(() => {
      timeoutController.abort(new DOMException('Upstream request timed out', 'TimeoutError'));
    }, Math.max(400, timeoutMs));
    const signal =
      externalSignal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([externalSignal, timeoutController.signal])
        : externalSignal || timeoutController.signal;

    let res: Response;
    try {
      res = await fetch(current.toString(), {
        headers,
        redirect: 'manual',
        signal,
      });
    } catch (err) {
      clearTimeout(connectTimer);
      throw err;
    }

    if (res.status >= 300 && res.status < 400) {
      clearTimeout(connectTimer);
      const location = res.headers.get('location');
      if (!location) return res;
      const resolved = new URL(location, current);
      if (mode === 'instagram' && isLoginRedirectUrl(resolved)) {
        // Stop immediately on login/challenge redirects instead of downloading login HTML
        return res;
      }
      const nextUrl = validateAllowedUrl(resolved.toString(), mode);
      if (!nextUrl) {
        throw new Error('Blocked unsafe redirect target');
      }
      current = nextUrl;
      continue;
    }
    if (connectOnlyTimeout) {
      // Headers arrived; clear the connect timer so large HD Reels/originals stream unimpeded.
      clearTimeout(connectTimer);
    }
    return res;
  }
  throw new Error('Too many upstream redirects');
}

function extractMetaTag(html: string, names: string[]): string | undefined {
  for (const name of names) {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const p1 = new RegExp(`<meta[^>]+(?:property|name)=["']${esc}["'][^>]+content=["']([^"']+)["']`, 'i');
    const p2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${esc}["']`, 'i');
    const m = html.match(p1) || html.match(p2);
    if (m?.[1]) {
      return decodeHtmlEntities(m[1]).trim();
    }
  }
  return undefined;
}

export interface ParsedSlide {
  url: string;
  type: 'image' | 'video';
  width?: number;
  height?: number;
}

export interface ServerFetchDiagnostic {
  strategy?: string;
  uaLabel?: string;
  httpStatus?: number;
  statusType?: string;
  reasonCode?: string;
  elapsedMs?: number;
  resolvedUrl?: string;
  slidesFound?: number;
  oeExpiryMs?: number | null;
  errorReason?: string;
  fetchedAt: number;
  isPartialMetadata?: boolean;
}

export interface ParsedPostPayload {
  success: boolean;
  statusType: 'ok' | 'private_or_login' | 'not_found' | 'rate_limited' | 'transient';
  reasonCode?: string;
  shortcode: string;
  canonicalUrl: string;
  resolvedCanonicalUrl?: string;
  isPartialMetadata?: boolean;
  thumbnailUrl?: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'video' | 'carousel';
  width?: number;
  height?: number;
  videoDurationSec?: number;
  slides?: ParsedSlide[];
  hasCarouselHint?: boolean;
  caption?: string;
  title?: string;
  description?: string;
  authorName?: string;
  authorFullName?: string;
  authorAvatarUrl?: string;
  authorUrl?: string;
  takenAt?: number;
  sourceStrategy?: 'embed' | 'jsonld' | 'opengraph' | 'oembed' | 'graphql' | 'media-info' | 'auth-html' | 'auth-json' | 'auth-embed';
  usedAuth?: boolean;
  authErrorCode?: IgAuthErrorCode;
  retryAfterMs?: number;
  diagnostic?: ServerFetchDiagnostic;
  message?: string;
}

function normalizePositiveDim(value: unknown): number | undefined {
  const num = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(num) || num <= 0 || num > 20000) return undefined;
  return Math.round(num);
}

function normalizeMediaKey(rawUrl: string): string {
  return getMediaDedupeKey(rawUrl);
}

function parseUrlDimensionTuple(
  rawUrl: unknown,
  rawWidth?: unknown,
  rawHeight?: unknown
): { url: string; width?: number; height?: number } | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  const decoded = decodeHtmlEntities(rawUrl.trim());
  if (!validateAllowedUrl(decoded, 'proxy')) return null;
  return {
    url: decoded,
    width: normalizePositiveDim(rawWidth),
    height: normalizePositiveDim(rawHeight),
  };
}

export function isLikelyVideoUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  return (
    /\.(mp4|mov|webm|m4v)(\?|$)/i.test(rawUrl) ||
    /video_dashinit|xpv_progressive|mime_type=video/i.test(rawUrl) ||
    /\/o1\/v\/t2\/f2\/m\d+\//i.test(rawUrl)
  );
}

function getVideoQualityHintScore(rawUrl: string): number {
  let hintText = rawUrl.toLowerCase();
  try {
    const parsed = new URL(rawUrl);
    const efg = parsed.searchParams.get('efg');
    if (efg) {
      const normalized = efg.replace(/-/g, '+').replace(/_/g, '/');
      hintText += ' ' + Buffer.from(normalized, 'base64').toString('utf8').toLowerCase();
    }
  } catch {
    // ignore malformed efg hints
  }
  let score = 0;
  if (isLikelyVideoUrl(rawUrl)) score += 100;
  if (/1080|fhd|full_hd/.test(hintText)) score += 40;
  else if (/720|hd/.test(hintText)) score += 25;
  else if (/540|480/.test(hintText)) score += 10;
  if (/xpv_progressive|progressive/.test(hintText)) score += 15;
  if (/dash_baseline/.test(hintText)) score += 5;
  if (/\bsd\b|_sd\b|browser_native_sd/.test(hintText)) score -= 5;
  return score;
}

function pickBestCandidate(
  candidates: { url: string; width?: number; height?: number }[],
  preferVideoHints = false
): { url: string; width?: number; height?: number } | undefined {
  if (candidates.length === 0) return undefined;
  if (!preferVideoHints) {
    const nonMicro = candidates.filter(c => !isLikelyAvatarOrMicroThumb(c.url));
    const pool = nonMicro.length > 0 ? nonMicro : candidates;
    const sorted = [...pool].sort((a, b) => {
      const scoreDiff = scoreInstagramImageCandidate(b) - scoreInstagramImageCandidate(a);
      if (scoreDiff !== 0) return scoreDiff;
      const areaA = (a.width || 0) * (a.height || 0);
      const areaB = (b.width || 0) * (b.height || 0);
      if (areaB !== areaA) return areaB - areaA;
      return (b.width || 0) - (a.width || 0);
    });
    return sorted[0];
  }
  const sorted = [...candidates].sort((a, b) => {
    const vidA = isLikelyVideoUrl(a.url) ? 1 : 0;
    const vidB = isLikelyVideoUrl(b.url) ? 1 : 0;
    if (vidB !== vidA) return vidB - vidA;
    const areaA = (a.width || 0) * (a.height || 0);
    const areaB = (b.width || 0) * (b.height || 0);
    if (areaB !== areaA) return areaB - areaA;
    if ((b.width || 0) !== (a.width || 0)) return (b.width || 0) - (a.width || 0);
    const hintDiff = getVideoQualityHintScore(b.url) - getVideoQualityHintScore(a.url);
    if (hintDiff !== 0) return hintDiff;
    return (isCroppedInstagramUrl(a.url) ? 1 : 0) - (isCroppedInstagramUrl(b.url) ? 1 : 0);
  });
  return sorted[0];
}

function pickBestDisplayResource(node: any): { url: string; width?: number; height?: number } | undefined {
  if (!node || typeof node !== 'object') return undefined;
  const pool: { url: string; width?: number; height?: number }[] = [];

  if (Array.isArray(node.display_resources)) {
    for (const res of node.display_resources) {
      const parsed = parseUrlDimensionTuple(
        res?.src || res?.url,
        res?.config_width ?? res?.width,
        res?.config_height ?? res?.height
      );
      if (parsed) pool.push(parsed);
    }
  }

  if (Array.isArray(node.thumbnail_resources)) {
    for (const res of node.thumbnail_resources) {
      const parsed = parseUrlDimensionTuple(
        res?.src || res?.url,
        res?.config_width ?? res?.width,
        res?.config_height ?? res?.height
      );
      if (parsed) pool.push(parsed);
    }
  }

  if (Array.isArray(node.image_versions2?.candidates)) {
    for (const cand of node.image_versions2.candidates) {
      const parsed = parseUrlDimensionTuple(cand?.url, cand?.width, cand?.height);
      if (parsed) pool.push(parsed);
    }
  }

  const directW = node.dimensions?.width ?? node.original_width ?? node.width;
  const directH = node.dimensions?.height ?? node.original_height ?? node.height;
  for (const field of [
    node.display_url,
    node.display_src,
    node.cover_frame_url,
    node.thumbnail_src,
    node.thumbnail_url,
  ]) {
    const parsed = parseUrlDimensionTuple(field, directW, directH);
    if (parsed) pool.push(parsed);
  }

  const nonMicro = pool.filter(c => !isLikelyAvatarOrMicroThumb(c.url));
  return pickBestCandidate(nonMicro.length > 0 ? nonMicro : pool);
}

function pickBestVideoCandidate(node: any): { url: string; width?: number; height?: number } | undefined {
  if (!node || typeof node !== 'object') return undefined;
  const pool: { url: string; width?: number; height?: number }[] = [];

  if (Array.isArray(node.video_versions)) {
    for (const v of node.video_versions) {
      const parsed = parseUrlDimensionTuple(v?.url, v?.width, v?.height);
      if (parsed) pool.push(parsed);
    }
  }

  if (Array.isArray(node.video_resources)) {
    for (const v of node.video_resources) {
      const parsed = parseUrlDimensionTuple(
        v?.src || v?.url,
        v?.config_width ?? v?.width,
        v?.config_height ?? v?.height
      );
      if (parsed) pool.push(parsed);
    }
  }

  const defaultW = node.dimensions?.width ?? node.original_width ?? node.width;
  const defaultH = node.dimensions?.height ?? node.original_height ?? node.height;
  const directFields = [
    node.video_url,
    node.playable_url_quality_hd,
    node.browser_native_hd_url,
    node.playable_url,
    node.browser_native_sd_url,
    node.contentUrl,
    node.content_url,
  ];
  for (const field of directFields) {
    const parsed = parseUrlDimensionTuple(field, defaultW, defaultH);
    if (parsed) pool.push(parsed);
  }

  return pickBestCandidate(pool, true);
}

export function dedupeSlides(slides: ParsedSlide[]): ParsedSlide[] {
  const orderedKeys: string[] = [];
  const byKey = new Map<string, ParsedSlide>();
  for (const slide of slides) {
    if (!slide?.url || !validateAllowedUrl(slide.url, 'proxy')) continue;
    const key = normalizeMediaKey(slide.url);
    const prev = byKey.get(key);
    const nextW = normalizePositiveDim(slide.width);
    const nextH = normalizePositiveDim(slide.height);
    if (!prev) {
      orderedKeys.push(key);
      byKey.set(key, {
        url: slide.url,
        type: slide.type,
        width: nextW,
        height: nextH,
      });
      continue;
    }
    let preferNext = false;
    if (slide.type === 'video' && prev.type !== 'video') {
      preferNext = true;
    } else if (slide.type === 'video' && prev.type === 'video') {
      const prevArea = (prev.width || 0) * (prev.height || 0);
      const nextArea = (nextW || 0) * (nextH || 0);
      if (nextArea > prevArea) {
        preferNext = true;
      } else if (nextArea === prevArea) {
        preferNext = getVideoQualityHintScore(slide.url) > getVideoQualityHintScore(prev.url);
      }
    } else if (slide.type === 'image' && prev.type === 'image') {
      const prevScore = scoreInstagramImageCandidate({ url: prev.url, width: prev.width, height: prev.height });
      const nextScore = scoreInstagramImageCandidate({ url: slide.url, width: nextW, height: nextH });
      preferNext = nextScore > prevScore;
    }
    if (preferNext) {
      const keepPrevDims =
        !nextW &&
        prev.width &&
        prev.height &&
        isCroppedInstagramUrl(prev.url) === isCroppedInstagramUrl(slide.url);
      byKey.set(key, {
        url: slide.url,
        type: slide.type === 'video' || prev.type === 'video' ? 'video' : 'image',
        width: nextW ?? (keepPrevDims ? prev.width : undefined),
        height: nextH ?? (keepPrevDims ? prev.height : undefined),
      });
    } else if (!prev.width && nextW && nextH && isCroppedInstagramUrl(prev.url) === isCroppedInstagramUrl(slide.url)) {
      prev.width = nextW;
      prev.height = nextH;
    }
  }
  return orderedKeys.map(k => byKey.get(k)!);
}

function extractBalancedSlice(
  input: string,
  startIdx: number,
  openChar: '{' | '[',
  closeChar: '}' | ']',
  maxLen: number = FETCH_CONFIG.MAX_BALANCED_SLICE_LEN
): string | null {
  if (startIdx < 0 || startIdx >= input.length || input[startIdx] !== openChar) return null;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  const endLimit = Math.min(input.length, startIdx + maxLen);
  for (let i = startIdx; i < endLimit; i++) {
    const ch = input[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inStr) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (!inStr) {
      if (ch === openChar) depth += 1;
      else if (ch === closeChar) {
        depth -= 1;
        if (depth === 0) {
          return input.slice(startIdx, i + 1);
        }
      }
    }
  }
  return null;
}

function extractJsonStringLiteral(input: string, quoteStartIdx: number, maxLen = 400000): string | null {
  if (quoteStartIdx < 0 || input[quoteStartIdx] !== '"') return null;
  let escaped = false;
  const endLimit = Math.min(input.length, quoteStartIdx + maxLen);
  for (let i = quoteStartIdx + 1; i < endLimit; i++) {
    const ch = input[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      return input.slice(quoteStartIdx, i + 1);
    }
  }
  return null;
}

interface ExtractedStructuredData {
  slides: ParsedSlide[];
  width?: number;
  height?: number;
  videoDurationSec?: number;
  thumbnailUrl?: string;
  mediaUrl?: string;
  caption?: string;
  authorName?: string;
  authorFullName?: string;
  authorAvatarUrl?: string;
  takenAt?: number;
  isVideo?: boolean;
  hasCarouselHint?: boolean;
}

function isValidCreatorAvatarUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const decoded = decodeHtmlEntities(raw.trim());
  if (!decoded || /rsrc\.php|static\.cdninstagram\.com|default_profile|anonymous/i.test(decoded)) {
    return undefined;
  }
  return validateAllowedUrl(decoded, 'proxy') ? decoded : undefined;
}

function extractMediaFromObject(root: any): ExtractedStructuredData {
  const result: ExtractedStructuredData = { slides: [] };
  if (!root || typeof root !== 'object') return result;

  const candidateNodes: any[] = [];
  const queue: { obj: any; depth: number }[] = [{ obj: root, depth: 0 }];
  const visited = new Set<any>();

  while (queue.length > 0 && candidateNodes.length < 40) {
    const { obj, depth } = queue.shift()!;
    if (!obj || typeof obj !== 'object' || visited.has(obj) || depth > 10) continue;
    visited.add(obj);

    if (
      obj.edge_sidecar_to_children ||
      Array.isArray(obj.carousel_media) ||
      obj.display_url ||
      obj.display_resources ||
      obj.image_versions2 ||
      obj.video_versions ||
      obj.video_resources ||
      obj.video_url ||
      obj.playable_url_quality_hd ||
      obj.playable_url ||
      obj.browser_native_hd_url
    ) {
      candidateNodes.push(obj);
    }

    const priorityKeys = [
      'gql_data',
      'xig_polaris_media',
      'if_not_gated_logged_out',
      'if_is_crawler',
      'xdt_api__v1__media__shortcode__web_info',
      'xdt_api__v1__media__info',
      'shortcode_media',
      'xdt_shortcode_media',
      'data',
      'graphql',
      'media',
      'item',
      'context',
      'items',
      'result',
    ];
    for (const key of priorityKeys) {
      const val = (obj as any)[key];
      if (!val || typeof val !== 'object') continue;
      if (Array.isArray(val)) {
        for (const el of val.slice(0, 5)) {
          if (el && typeof el === 'object') queue.push({ obj: el, depth: depth + 1 });
        }
      } else {
        queue.push({ obj: val, depth: depth + 1 });
      }
    }
  }

  // Pick richest top-level media node (prefers sidecar / carousel_media, then video-bearing nodes)
  const mainNode =
    candidateNodes.find(
      n =>
        Array.isArray(n.edge_sidecar_to_children?.edges) &&
        n.edge_sidecar_to_children.edges.length > 0
    ) ||
    candidateNodes.find(n => Array.isArray(n.carousel_media) && n.carousel_media.length > 0) ||
    candidateNodes.find(
      n =>
        (Array.isArray(n.video_versions) && n.video_versions.length > 0) ||
        (Array.isArray(n.video_resources) && n.video_resources.length > 0) ||
        typeof n.video_url === 'string' ||
        typeof n.playable_url_quality_hd === 'string' ||
        typeof n.playable_url === 'string' ||
        typeof n.browser_native_hd_url === 'string'
    ) ||
    candidateNodes[0];

  if (!mainNode) return result;

  if (
    mainNode.__typename === 'GraphSidecar' ||
    mainNode.media_type === 8 ||
    mainNode.is_sidecar === true ||
    Number(mainNode.carousel_media_count) > 1
  ) {
    result.hasCarouselHint = true;
  }

  const parsedSlides: ParsedSlide[] = [];

  // Format A: GraphQL edge_sidecar_to_children.edges[].node
  if (Array.isArray(mainNode.edge_sidecar_to_children?.edges)) {
    for (const edge of mainNode.edge_sidecar_to_children.edges) {
      const node = edge?.node || edge;
      if (!node || typeof node !== 'object') continue;
      const bestVid = pickBestVideoCandidate(node);
      const bestImg = pickBestDisplayResource(node);
      if (bestVid) {
        parsedSlides.push({
          url: bestVid.url,
          type: 'video',
          width: bestVid.width ?? bestImg?.width,
          height: bestVid.height ?? bestImg?.height,
        });
      } else if (bestImg) {
        parsedSlides.push({
          url: bestImg.url,
          type: 'image',
          width: bestImg.width,
          height: bestImg.height,
        });
      }
    }
  }

  // Format B: Mobile/Web API carousel_media[]
  if (parsedSlides.length === 0 && Array.isArray(mainNode.carousel_media)) {
    for (const item of mainNode.carousel_media) {
      if (!item || typeof item !== 'object') continue;
      const bestVid = pickBestVideoCandidate(item);
      const bestImg = pickBestDisplayResource(item);
      if (bestVid) {
        parsedSlides.push({
          url: bestVid.url,
          type: 'video',
          width: bestVid.width ?? bestImg?.width,
          height: bestVid.height ?? bestImg?.height,
        });
      } else if (bestImg) {
        parsedSlides.push({
          url: bestImg.url,
          type: 'image',
          width: bestImg.width,
          height: bestImg.height,
        });
      }
    }
  }

  result.slides = dedupeSlides(parsedSlides);

  const primaryBestImg = pickBestDisplayResource(mainNode);
  const primaryBestVid = pickBestVideoCandidate(mainNode);

  result.isVideo = Boolean(mainNode.is_video || primaryBestVid || mainNode.media_type === 2);
  const thumbCandidates: { url: string; width?: number; height?: number }[] = [];
  if (primaryBestImg) thumbCandidates.push(primaryBestImg);
  const firstImageSlide = result.slides.find(s => s.type === 'image');
  if (firstImageSlide) thumbCandidates.push(firstImageSlide);
  const bestThumb = pickBestCandidate(thumbCandidates);
  result.thumbnailUrl = bestThumb?.url || result.slides[0]?.url;
  result.mediaUrl =
    result.slides.length > 1
      ? result.thumbnailUrl || result.slides[0]?.url
      : primaryBestVid?.url || bestThumb?.url;

  const firstSlide = result.slides[0];
  result.width =
    normalizePositiveDim(mainNode.dimensions?.width ?? mainNode.original_width) ??
    primaryBestImg?.width ??
    primaryBestVid?.width ??
    firstSlide?.width;
  result.height =
    normalizePositiveDim(mainNode.dimensions?.height ?? mainNode.original_height) ??
    primaryBestImg?.height ??
    primaryBestVid?.height ??
    firstSlide?.height;

  const rawCaption =
    mainNode.edge_media_to_caption?.edges?.[0]?.node?.text ||
    (typeof mainNode.caption?.text === 'string' && mainNode.caption.text) ||
    (typeof mainNode.caption === 'string' && mainNode.caption) ||
    undefined;
  if (typeof rawCaption === 'string' && rawCaption.trim()) {
    result.caption = decodeHtmlEntities(rawCaption).trim();
  }

  const owner = mainNode.owner || mainNode.user || {};
  if (typeof owner.username === 'string' && owner.username.trim()) {
    result.authorName = decodeHtmlEntities(owner.username).replace(/^@/, '').trim();
  }
  if (typeof owner.full_name === 'string' && owner.full_name.trim()) {
    result.authorFullName = decodeHtmlEntities(owner.full_name).trim();
  }
  const avatarCandidate =
    isValidCreatorAvatarUrl(owner.profile_pic_url_hd) ||
    isValidCreatorAvatarUrl(owner.hd_profile_pic_url_info?.url) ||
    isValidCreatorAvatarUrl(owner.profile_pic_url) ||
    isValidCreatorAvatarUrl(mainNode.user?.profile_pic_url_hd) ||
    isValidCreatorAvatarUrl(mainNode.user?.hd_profile_pic_url_info?.url) ||
    isValidCreatorAvatarUrl(mainNode.user?.profile_pic_url);
  if (avatarCandidate) {
    result.authorAvatarUrl = avatarCandidate;
  }

  const ts = mainNode.taken_at_timestamp ?? mainNode.taken_at;
  if (typeof ts === 'number' && ts > 100000000) {
    result.takenAt = ts < 1e12 ? ts * 1000 : ts;
  }

  const dur = mainNode.video_duration;
  if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0 && dur < 36000) {
    result.videoDurationSec = Math.round(dur * 10) / 10;
  }

  return result;
}

function findStructuredDataInHtml(html: string): ExtractedStructuredData {
  const candidates: ExtractedStructuredData[] = [];

  // 1. Check JS-escaped "contextJSON":"{...}" strings used by /embed/captioned/
  const contextMatches = Array.from(html.matchAll(/"contextJSON"\s*:\s*/gi));
  for (const m of contextMatches) {
    if (m.index === undefined) continue;
    let pos = m.index + m[0].length;
    while (pos < html.length && /\s/.test(html[pos])) pos += 1;
    if (html[pos] === '"') {
      const jsonLiteral = extractJsonStringLiteral(html, pos);
      if (jsonLiteral) {
        try {
          const innerStr = JSON.parse(jsonLiteral);
          if (typeof innerStr === 'string' && innerStr.trim().startsWith('{')) {
            const parsedObj = JSON.parse(innerStr);
            candidates.push(extractMediaFromObject(parsedObj));
          }
        } catch {
          // Continue scanning other script blocks
        }
      }
    } else if (html[pos] === '{') {
      const objSlice = extractBalancedSlice(html, pos, '{', '}');
      if (objSlice) {
        try {
          candidates.push(extractMediaFromObject(JSON.parse(objSlice)));
        } catch {
          // Ignore malformed slice
        }
      }
    }
  }

  // 2. Check inline script blocks for xig_polaris_media / if_not_gated_logged_out / web_info / gql_data / shortcode_media
  const keyPatterns = [
    /"xig_polaris_media"\s*:\s*/gi,
    /"if_not_gated_logged_out"\s*:\s*/gi,
    /"xdt_api__v1__media__shortcode__web_info"\s*:\s*/gi,
    /"xdt_shortcode_media"\s*:\s*/gi,
    /"shortcode_media"\s*:\s*/gi,
    /"gql_data"\s*:\s*/gi,
  ];
  for (const pat of keyPatterns) {
    const matches = Array.from(html.matchAll(pat));
    for (const m of matches.slice(0, 4)) {
      if (m.index === undefined) continue;
      let pos = m.index + m[0].length;
      while (pos < html.length && /\s/.test(html[pos])) pos += 1;
      if (html[pos] === '{') {
        const objSlice = extractBalancedSlice(html, pos, '{', '}');
        if (objSlice) {
          try {
            candidates.push(extractMediaFromObject(JSON.parse(objSlice)));
          } catch {
            // Ignore malformed JSON
          }
        }
      }
    }
  }

  // 3. Direct balanced scan of edge_sidecar_to_children.edges[]
  const sidecarMatches = Array.from(
    html.matchAll(/"edge_sidecar_to_children"\s*:\s*\{\s*"edges"\s*:\s*/gi)
  );
  for (const m of sidecarMatches.slice(0, 3)) {
    if (m.index === undefined) continue;
    let pos = m.index + m[0].length;
    while (pos < html.length && /\s/.test(html[pos])) pos += 1;
    const arrSlice = extractBalancedSlice(html, pos, '[', ']');
    if (arrSlice) {
      try {
        const edges = JSON.parse(arrSlice);
        if (Array.isArray(edges)) {
          candidates.push(extractMediaFromObject({ edge_sidecar_to_children: { edges } }));
        }
      } catch {
        // Regex node fallback
        const nodeBlocks = arrSlice.match(/\{[^{}]*"display_url"[^{}]*\}/gi) || [];
        const fallbackSlides: ParsedSlide[] = [];
        for (const block of nodeBlocks) {
          const vidM = block.match(/"video_url"\s*:\s*"([^"]+)"/i);
          const imgM = block.match(/"display_url"\s*:\s*"([^"]+)"/i);
          const vid = vidM?.[1] ? decodeHtmlEntities(vidM[1]) : undefined;
          const img = imgM?.[1] ? decodeHtmlEntities(imgM[1]) : undefined;
          if (vid && validateAllowedUrl(vid, 'proxy')) {
            fallbackSlides.push({ url: vid, type: 'video' });
          } else if (img && validateAllowedUrl(img, 'proxy')) {
            fallbackSlides.push({ url: img, type: 'image' });
          }
        }
        if (fallbackSlides.length > 0) {
          candidates.push({ slides: dedupeSlides(fallbackSlides) });
        }
      }
    }
  }

  // 4. Direct balanced scan of carousel_media[]
  const carouselMediaMatches = Array.from(html.matchAll(/"carousel_media"\s*:\s*/gi));
  for (const m of carouselMediaMatches.slice(0, 3)) {
    if (m.index === undefined) continue;
    let pos = m.index + m[0].length;
    while (pos < html.length && /\s/.test(html[pos])) pos += 1;
    const arrSlice = extractBalancedSlice(html, pos, '[', ']');
    if (arrSlice) {
      try {
        const items = JSON.parse(arrSlice);
        if (Array.isArray(items)) {
          candidates.push(extractMediaFromObject({ carousel_media: items }));
        }
      } catch {
        // Ignore malformed array
      }
    }
  }

  // 5. Direct balanced scan of video_versions[] (resilient fallback for Polaris/Reel HTML payloads)
  const videoVersionsMatches = Array.from(html.matchAll(/"video_versions"\s*:\s*/gi));
  for (const m of videoVersionsMatches.slice(0, 4)) {
    if (m.index === undefined) continue;
    let pos = m.index + m[0].length;
    while (pos < html.length && /\s/.test(html[pos])) pos += 1;
    if (html[pos] !== '[') continue;
    const arrSlice = extractBalancedSlice(html, pos, '[', ']');
    if (!arrSlice) continue;
    try {
      const items = JSON.parse(arrSlice);
      if (Array.isArray(items) && items.length > 0) {
        candidates.push(extractMediaFromObject({ video_versions: items, is_video: true }));
      }
    } catch {
      // Ignore malformed array
    }
  }

  // Merge all structured discoveries, favoring the one with most slides, real video URLs, and sharpest uncropped images
  const merged: ExtractedStructuredData = { slides: [] };
  const allSlides: ParsedSlide[] = [];
  for (const c of candidates) {
    if (c.slides.length > 0) {
      allSlides.push(...c.slides);
    }
    if (c.hasCarouselHint) merged.hasCarouselHint = true;
    if (c.isVideo) merged.isVideo = true;
    if (c.thumbnailUrl) {
      if (
        !merged.thumbnailUrl ||
        scoreInstagramImageCandidate({ url: c.thumbnailUrl, width: c.width, height: c.height }) >
          scoreInstagramImageCandidate({ url: merged.thumbnailUrl, width: merged.width, height: merged.height })
      ) {
        merged.thumbnailUrl = c.thumbnailUrl;
      }
    }
    if (c.mediaUrl) {
      const nextIsVid = isLikelyVideoUrl(c.mediaUrl);
      const curIsVid = isLikelyVideoUrl(merged.mediaUrl);
      if (
        !merged.mediaUrl ||
        (nextIsVid && !curIsVid) ||
        (!nextIsVid &&
          !curIsVid &&
          scoreInstagramImageCandidate({ url: c.mediaUrl, width: c.width, height: c.height }) >
            scoreInstagramImageCandidate({ url: merged.mediaUrl, width: merged.width, height: merged.height }))
      ) {
        merged.mediaUrl = c.mediaUrl;
      }
    }
    if (c.width && c.height) {
      const curArea = (merged.width || 0) * (merged.height || 0);
      if (c.width * c.height > curArea) {
        merged.width = c.width;
        merged.height = c.height;
      }
    }
    if (c.caption && (!merged.caption || c.caption.length > merged.caption.length)) {
      merged.caption = c.caption;
    }
    if (!merged.authorName && c.authorName) merged.authorName = c.authorName;
    if (!merged.authorFullName && c.authorFullName) merged.authorFullName = c.authorFullName;
    if (!merged.authorAvatarUrl && c.authorAvatarUrl) merged.authorAvatarUrl = c.authorAvatarUrl;
    if (!merged.takenAt && c.takenAt) merged.takenAt = c.takenAt;
    if (!merged.videoDurationSec && c.videoDurationSec) merged.videoDurationSec = c.videoDurationSec;
  }
  merged.slides = dedupeSlides(allSlides);
  return merged;
}

export function mergePostPayloads(
  base: ParsedPostPayload | null,
  incoming: ParsedPostPayload
): ParsedPostPayload {
  if (!base || !base.success) return incoming;
  if (!incoming.success) return base;

  const combinedSlides = dedupeSlides([...(base.slides || []), ...(incoming.slides || [])]);
  const primaryArea = (base.width || 0) * (base.height || 0);
  const incomingArea = (incoming.width || 0) * (incoming.height || 0);

  const thumbCandidates: { url: string; width?: number; height?: number }[] = [];
  if (base.thumbnailUrl) thumbCandidates.push({ url: base.thumbnailUrl, width: base.width, height: base.height });
  if (incoming.thumbnailUrl) {
    thumbCandidates.push({ url: incoming.thumbnailUrl, width: incoming.width, height: incoming.height });
  }
  const bestThumbCand = pickBestCandidate(thumbCandidates);
  const bestThumbUrl = bestThumbCand?.url || base.thumbnailUrl || incoming.thumbnailUrl;
  const thumbPickedIncoming = Boolean(bestThumbCand?.url && bestThumbCand.url === incoming.thumbnailUrl && incoming.thumbnailUrl !== base.thumbnailUrl);

  const bestWidth =
    thumbPickedIncoming && incoming.width
      ? incoming.width
      : incomingArea > primaryArea
      ? incoming.width
      : thumbPickedIncoming && !incoming.width && isCroppedInstagramUrl(base.thumbnailUrl || '')
      ? undefined
      : base.width ?? incoming.width;
  const bestHeight =
    thumbPickedIncoming && incoming.height
      ? incoming.height
      : incomingArea > primaryArea
      ? incoming.height
      : thumbPickedIncoming && !incoming.height && isCroppedInstagramUrl(base.thumbnailUrl || '')
      ? undefined
      : base.height ?? incoming.height;

  const bestCaption =
    incoming.caption && (!base.caption || incoming.caption.length > base.caption.length)
      ? incoming.caption
      : base.caption;

  const baseHasVideo = isLikelyVideoUrl(base.mediaUrl);
  const incomingHasVideo = isLikelyVideoUrl(incoming.mediaUrl);
  const useIncomingVideo = incomingHasVideo && !baseHasVideo;

  const imageMediaCandidates: { url: string; width?: number; height?: number }[] = [];
  if (base.mediaUrl && !baseHasVideo) {
    imageMediaCandidates.push({ url: base.mediaUrl, width: base.width, height: base.height });
  }
  if (incoming.mediaUrl && !incomingHasVideo) {
    imageMediaCandidates.push({ url: incoming.mediaUrl, width: incoming.width, height: incoming.height });
  }
  const bestImageMediaUrl = pickBestCandidate(imageMediaCandidates)?.url;

  const mediaType: ParsedPostPayload['mediaType'] =
    combinedSlides.length > 1
      ? 'carousel'
      : base.mediaType === 'video' || incoming.mediaType === 'video' || incomingHasVideo || baseHasVideo
      ? 'video'
      : base.mediaType || incoming.mediaType || 'image';

  return {
    ...base,
    thumbnailUrl: bestThumbUrl,
    mediaUrl:
      combinedSlides.length > 1
        ? bestThumbUrl || combinedSlides[0]?.url
        : useIncomingVideo
        ? incoming.mediaUrl
        : baseHasVideo
        ? base.mediaUrl
        : base.mediaType === 'video'
        ? base.mediaUrl || incoming.mediaUrl
        : incoming.mediaType === 'video'
        ? incoming.mediaUrl
        : bestImageMediaUrl || bestThumbUrl || base.mediaUrl || incoming.mediaUrl,
    mediaType,
    width: bestWidth,
    height: bestHeight,
    videoDurationSec: base.videoDurationSec ?? incoming.videoDurationSec,
    slides: combinedSlides.length > 1 ? combinedSlides : undefined,
    hasCarouselHint: base.hasCarouselHint || incoming.hasCarouselHint,
    caption: bestCaption,
    title: bestCaption || base.title || incoming.title,
    description: base.description || incoming.description,
    authorName: base.authorName || incoming.authorName,
    authorFullName: base.authorFullName || incoming.authorFullName,
    authorAvatarUrl: incoming.authorAvatarUrl || base.authorAvatarUrl,
    authorUrl: base.authorUrl || incoming.authorUrl,
    takenAt: base.takenAt ?? incoming.takenAt,
    sourceStrategy:
      combinedSlides.length > 1 && (incoming.slides?.length || 0) > (base.slides?.length || 0)
        ? incoming.sourceStrategy
        : useIncomingVideo
        ? incoming.sourceStrategy
        : thumbPickedIncoming && !incoming.isPartialMetadata
        ? incoming.sourceStrategy
        : base.isPartialMetadata && !incoming.isPartialMetadata
        ? incoming.sourceStrategy
        : base.sourceStrategy,
    isPartialMetadata: Boolean(base.isPartialMetadata && incoming.isPartialMetadata),
    resolvedCanonicalUrl: incoming.resolvedCanonicalUrl || base.resolvedCanonicalUrl,
    diagnostic: incoming.diagnostic || base.diagnostic,
  };
}

function pickBestSrcsetUrl(srcset?: string): { url: string; width?: number } | undefined {
  if (!srcset) return undefined;
  const parts = srcset
    .split(',')
    .map(p => p.trim())
    .map(entry => {
      const [u, size] = entry.split(/\s+/);
      const width = size ? parseInt(size.replace(/[^0-9]/g, ''), 10) || 0 : 0;
      return { url: decodeHtmlEntities(u || ''), width: width > 0 ? width : undefined };
    })
    .filter(item => item.url && validateAllowedUrl(item.url, 'proxy') !== null);

  if (parts.length === 0) return undefined;
  parts.sort((a, b) => (b.width || 0) - (a.width || 0));
  return parts[0];
}

export function extractJsonLdPost(
  html: string,
  shortcode: string,
  canonicalUrl: string,
  isReel: boolean
): ParsedPostPayload | null {
  const scriptMatches = Array.from(
    html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  );
  for (const m of scriptMatches) {
    try {
      const parsedRaw = JSON.parse(m[1].trim());
      const items = Array.isArray(parsedRaw) ? parsedRaw : [parsedRaw];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const imgPool: { url: string; width?: number; height?: number }[] = [];
        const addImg = (raw: unknown, w?: unknown, h?: unknown) => {
          const parsed = parseUrlDimensionTuple(raw, w, h);
          if (parsed) imgPool.push(parsed);
        };
        if (typeof item.thumbnailUrl === 'string') addImg(item.thumbnailUrl);
        else if (Array.isArray(item.thumbnailUrl)) {
          for (const t of item.thumbnailUrl) addImg(typeof t === 'string' ? t : t?.url, t?.width, t?.height);
        }
        if (typeof item.image === 'string') {
          addImg(item.image, item.width, item.height);
        } else if (Array.isArray(item.image)) {
          for (const imgEntry of item.image) {
            if (typeof imgEntry === 'string') addImg(imgEntry);
            else if (imgEntry && typeof imgEntry === 'object') {
              addImg(imgEntry.url || imgEntry.contentUrl, imgEntry.width, imgEntry.height);
            }
          }
        } else if (item.image && typeof item.image === 'object') {
          addImg(
            item.image.url || item.image.contentUrl,
            item.image.width ?? item.width,
            item.image.height ?? item.height
          );
        }
        if (item.video && typeof item.video.thumbnailUrl === 'string') {
          addImg(item.video.thumbnailUrl);
        }

        const bestImg = pickBestCandidate(imgPool);
        const rawVideo =
          (typeof item.contentUrl === 'string' && item.contentUrl) ||
          (item.video && typeof item.video.contentUrl === 'string' && item.video.contentUrl) ||
          undefined;

        const safeVideo = rawVideo ? decodeHtmlEntities(rawVideo) : undefined;
        const validThumb = bestImg?.url;
        const validVideo = safeVideo && validateAllowedUrl(safeVideo, 'proxy') ? safeVideo : undefined;

        if (!validThumb && !validVideo) continue;

        const authorObj = item.author || {};
        const rawHandle =
          (typeof authorObj.alternateName === 'string' && authorObj.alternateName) ||
          (typeof authorObj.identifier?.value === 'string' && authorObj.identifier.value) ||
          undefined;
        const authorName = rawHandle ? decodeHtmlEntities(rawHandle).replace(/^@/, '').trim() : undefined;
        const authorFullName =
          typeof authorObj.name === 'string' ? decodeHtmlEntities(authorObj.name).trim() : undefined;
        const authorAvatarUrl =
          isValidCreatorAvatarUrl(
            typeof authorObj.image === 'string'
              ? authorObj.image
              : authorObj.image && typeof authorObj.image === 'object'
              ? authorObj.image.url
              : undefined
          );

        const captionRaw =
          (typeof item.caption === 'string' && item.caption) ||
          (typeof item.articleBody === 'string' && item.articleBody) ||
          (typeof item.description === 'string' && item.description) ||
          (typeof item.headline === 'string' && item.headline) ||
          undefined;
        const caption = captionRaw ? decodeHtmlEntities(captionRaw).trim() : undefined;

        const dateStr = item.uploadDate || item.dateCreated || item.datePublished;
        const parsedDate = typeof dateStr === 'string' ? Date.parse(dateStr) : NaN;

        const width =
          bestImg?.width ??
          normalizePositiveDim(
            (typeof item.width === 'number' || typeof item.width === 'string' ? item.width : undefined) ??
              (item.image && typeof item.image === 'object' && !Array.isArray(item.image) ? item.image.width : undefined)
          );
        const height =
          bestImg?.height ??
          normalizePositiveDim(
            (typeof item.height === 'number' || typeof item.height === 'string' ? item.height : undefined) ??
              (item.image && typeof item.image === 'object' && !Array.isArray(item.image) ? item.image.height : undefined)
          );

        return {
          success: true,
          statusType: 'ok',
          shortcode,
          canonicalUrl,
          thumbnailUrl: validThumb,
          mediaUrl: validVideo || validThumb,
          mediaType: isReel || validVideo ? 'video' : 'image',
          width,
          height,
          caption,
          title: caption,
          authorName,
          authorFullName,
          authorAvatarUrl,
          authorUrl: authorName ? `https://www.instagram.com/${authorName}/` : undefined,
          takenAt: Number.isFinite(parsedDate) ? parsedDate : undefined,
          sourceStrategy: 'jsonld',
        };
      }
    } catch {
      // Ignore malformed ld+json block
    }
  }
  return null;
}

export function parseEmbedHtml(
  html: string,
  shortcode: string,
  canonicalUrl: string,
  isReel: boolean
): ParsedPostPayload | null {
  if (
    html.includes('Page Not Found') ||
    html.includes('Sorry, this page isn&#39;t available') ||
    html.includes("Sorry, this page isn't available")
  ) {
    return {
      success: false,
      statusType: 'not_found',
      shortcode,
      canonicalUrl,
      message: 'Unavailable on Instagram web — it may be deleted, archived, or only viewable in the Instagram app.',
    };
  }

  // Structured extraction: handles contextJSON (escaped), gql_data, xdt_shortcode_media,
  // edge_sidecar_to_children, carousel_media, display_resources, image_versions2, and video_versions
  const structured = findStructuredDataInHtml(html);

  // Extract EmbeddedMediaImage / Content img + srcset + video tags
  const embedImgTagMatch =
    html.match(/<img[^>]+class=["'][^"']*EmbeddedMediaImage[^"']*["'][^>]*>/i) ||
    html.match(/<img[^>]+class=["'][^"']*Content[^"']*["'][^>]*>/i);
  const embedImgSrc = embedImgTagMatch?.[0]?.match(/\bsrc=["']([^"']+)["']/i)?.[1];
  const embedImgSrcset = embedImgTagMatch?.[0]?.match(/\bsrcset=["']([^"']+)["']/i)?.[1];
  const embedImgWidth = normalizePositiveDim(embedImgTagMatch?.[0]?.match(/\bwidth=["'](\d+)["']/i)?.[1]);
  const embedImgHeight = normalizePositiveDim(embedImgTagMatch?.[0]?.match(/\bheight=["'](\d+)["']/i)?.[1]);
  const bestSrcset = pickBestSrcsetUrl(embedImgSrcset);

  const videoBlockMatch = html.match(/<video[^>]*>([\s\S]*?)<\/video>/i);
  const videoTagMatch = videoBlockMatch || html.match(/<video[^>]*>/i);
  const videoTagSrc = videoTagMatch?.[0]?.match(/\bsrc=["']([^"']+)["']/i)?.[1];
  const videoPoster = videoTagMatch?.[0]?.match(/\bposter=["']([^"']+)["']/i)?.[1];
  const videoSourceSrc =
    videoBlockMatch?.[1]?.match(/<source[^>]+src=["']([^"']+)["'][^>]*>/i)?.[1] ||
    html.match(/<source[^>]+src=["']([^"']+)["'][^>]+type=["']video\/[^"']+["'][^>]*>/i)?.[1] ||
    html.match(/<source[^>]+type=["']video\/[^"']+["'][^>]+src=["']([^"']+)["'][^>]*>/i)?.[1];

  const htmlVideoCandidates: string[] = [];
  if (structured.isVideo && structured.mediaUrl && structured.slides.length <= 1) {
    htmlVideoCandidates.push(structured.mediaUrl);
  }
  if (videoTagSrc) htmlVideoCandidates.push(decodeHtmlEntities(videoTagSrc));
  if (videoSourceSrc) htmlVideoCandidates.push(decodeHtmlEntities(videoSourceSrc));

  const jsonVideoPattern =
    /"(?:playable_url_quality_hd|browser_native_hd_url|video_url|playable_url|browser_native_sd_url)"\s*:\s*"([^"]+)"/gi;
  for (const m of html.matchAll(jsonVideoPattern)) {
    const decoded = decodeHtmlEntities(m[1]).trim();
    if (decoded) htmlVideoCandidates.push(decoded);
  }

  const metaVideoUrl = extractMetaTag(html, [
    'og:video:secure_url',
    'og:video:url',
    'og:video',
    'twitter:player:stream',
  ]);
  if (metaVideoUrl) htmlVideoCandidates.push(metaVideoUrl);

  const validVideoCandidates = htmlVideoCandidates.filter(u => validateAllowedUrl(u, 'proxy') !== null);
  const rawVideo =
    validVideoCandidates.find(u => isLikelyVideoUrl(u)) ||
    validVideoCandidates[0];

  const displayUrlMatches = Array.from(
    html.matchAll(/"display_url"\s*:\s*"([^"]+)"/gi)
  ).map(m => decodeHtmlEntities(m[1]));

  const imageCandidates: { url: string; width?: number; height?: number }[] = [];
  if (structured.thumbnailUrl && validateAllowedUrl(structured.thumbnailUrl, 'proxy')) {
    imageCandidates.push({
      url: structured.thumbnailUrl,
      width: structured.width,
      height: structured.height,
    });
  }
  if (embedImgSrcset) {
    for (const entry of embedImgSrcset.split(',')) {
      const [rawU, size] = entry.trim().split(/\s+/);
      const parsedW = size ? parseInt(size.replace(/[^0-9]/g, ''), 10) || 0 : 0;
      const decodedU = decodeHtmlEntities(rawU || '');
      if (decodedU && validateAllowedUrl(decodedU, 'proxy')) {
        imageCandidates.push({ url: decodedU, width: parsedW > 0 ? parsedW : undefined });
      }
    }
  } else if (bestSrcset?.url) {
    imageCandidates.push(bestSrcset);
  }
  if (embedImgSrc) {
    const decoded = decodeHtmlEntities(embedImgSrc);
    if (validateAllowedUrl(decoded, 'proxy')) {
      imageCandidates.push({ url: decoded, width: embedImgWidth, height: embedImgHeight });
    }
  }
  if (videoPoster) {
    const decoded = decodeHtmlEntities(videoPoster);
    if (validateAllowedUrl(decoded, 'proxy')) {
      imageCandidates.push({ url: decoded });
    }
  }
  const ogImg = extractMetaTag(html, ['og:image:secure_url', 'og:image', 'twitter:image']);
  const ogW = normalizePositiveDim(extractMetaTag(html, ['og:image:width']));
  const ogH = normalizePositiveDim(extractMetaTag(html, ['og:image:height']));
  if (ogImg && validateAllowedUrl(ogImg, 'proxy')) {
    imageCandidates.push({ url: ogImg, width: ogW, height: ogH });
  }
  for (const dUrl of displayUrlMatches) {
    if (validateAllowedUrl(dUrl, 'proxy') && !isLikelyAvatarOrMicroThumb(dUrl)) {
      imageCandidates.push({ url: dUrl });
    }
  }
  const bestImageCandidate = pickBestCandidate(imageCandidates);
  const rawImage = bestImageCandidate?.url;

  if (!rawImage && !rawVideo && structured.slides.length === 0) {
    return extractJsonLdPost(html, shortcode, canonicalUrl, isReel);
  }

  // Author username & full name
  const usernameMatch =
    html.match(/class=["'][^"']*UsernameText[^"']*["'][^>]*>([^<]+)</i) ||
    html.match(/"username"\s*:\s*"([A-Za-z0-9_.]+)"/i);
  const authorName =
    structured.authorName ||
    (usernameMatch?.[1] ? decodeHtmlEntities(usernameMatch[1]).replace(/^@/, '').trim() : undefined);
  const fullNameMatch = html.match(/"full_name"\s*:\s*"([^"]+)"/i);
  const authorFullName =
    structured.authorFullName ||
    (fullNameMatch?.[1] ? decodeHtmlEntities(fullNameMatch[1]).trim() : undefined);
  const avatarImgMatch =
    html.match(/<img[^>]+class=["'][^"']*(?:ProfilePicture|Avatar|HeaderProfile)[^"']*["'][^>]+src=["']([^"']+)["']/i) ||
    html.match(/<img[^>]+src=["']([^"']+)["'][^>]+class=["'][^"']*(?:ProfilePicture|Avatar|HeaderProfile)[^"']*["']/i);
  const jsonAvatarHdMatch = html.match(/"profile_pic_url_hd"\s*:\s*"([^"]+)"/i);
  const jsonAvatarMatch = html.match(/"profile_pic_url"\s*:\s*"([^"]+)"/i);
  const authorAvatarUrl =
    structured.authorAvatarUrl ||
    isValidCreatorAvatarUrl(jsonAvatarHdMatch?.[1]) ||
    isValidCreatorAvatarUrl(avatarImgMatch?.[1]) ||
    isValidCreatorAvatarUrl(jsonAvatarMatch?.[1]);

  // Timestamp
  const tsMatch = html.match(/"taken_at_timestamp"\s*:\s*(\d{9,12})/i);
  const takenAt = structured.takenAt ?? (tsMatch?.[1] ? Number(tsMatch[1]) * 1000 : undefined);

  // Caption block or edge_media_to_caption JSON, with img alt / og:image:alt fallback
  const captionBlockMatch = html.match(/<div[^>]+class=["'][^"']*Caption[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  const jsonCaptionMatch = html.match(
    /"edge_media_to_caption"\s*:\s*\{"edges"\s*:\s*\[\s*\{"node"\s*:\s*\{"text"\s*:\s*"([^"]*)"/i
  );
  const embedImgAlt = embedImgTagMatch?.[0]?.match(/\balt=["']([^"']+)["']/i)?.[1];
  const ogImgAlt = extractMetaTag(html, ['og:image:alt', 'twitter:image:alt']);
  let caption =
    structured.caption ||
    (captionBlockMatch?.[1]
      ? stripTags(captionBlockMatch[1])
      : jsonCaptionMatch?.[1]
      ? decodeHtmlEntities(jsonCaptionMatch[1].replace(/\\n/g, '\n')).trim()
      : embedImgAlt
      ? decodeHtmlEntities(embedImgAlt).trim()
      : ogImgAlt
      ? decodeHtmlEntities(ogImgAlt).trim()
      : undefined);

  if (caption && authorName) {
    caption = caption
      .replace(new RegExp(`^@?${authorName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*`, 'i'), '')
      .trim();
  }
  if (caption) {
    caption = caption.replace(/View all \d+ comments?[\s\S]*$/i, '').trim();
  }

  const uniqueDisplayUrls = dedupeSlides(
    displayUrlMatches
      .filter(u => validateAllowedUrl(u, 'proxy') !== null)
      .map(u => ({ url: u, type: 'image' as const }))
  );

  const resolvedSlides: ParsedSlide[] =
    structured.slides.length > 1
      ? structured.slides
      : uniqueDisplayUrls.length > 1
      ? uniqueDisplayUrls
      : [];

  const mediaType: 'image' | 'video' | 'carousel' =
    resolvedSlides.length > 1 || structured.hasCarouselHint
      ? 'carousel'
      : isReel || structured.isVideo || rawVideo
      ? 'video'
      : 'image';

  const safeThumb =
    rawImage && validateAllowedUrl(rawImage, 'proxy')
      ? rawImage
      : uniqueDisplayUrls[0]?.url || resolvedSlides[0]?.url;
  const safeMedia =
    resolvedSlides.length > 1
      ? safeThumb || resolvedSlides[0]?.url
      : rawVideo && validateAllowedUrl(rawVideo, 'proxy')
      ? rawVideo
      : safeThumb;

  if (!safeThumb && !safeMedia) return null;

  const width =
    structured.width ??
    resolvedSlides[0]?.width ??
    (embedImgWidth && embedImgHeight ? embedImgWidth : undefined);
  const height =
    structured.height ??
    resolvedSlides[0]?.height ??
    (embedImgWidth && embedImgHeight ? embedImgHeight : undefined);

  return {
    success: true,
    statusType: 'ok',
    shortcode,
    canonicalUrl,
    thumbnailUrl: safeThumb,
    mediaUrl: safeMedia || safeThumb,
    mediaType,
    width,
    height,
    videoDurationSec: structured.videoDurationSec,
    slides: resolvedSlides.length > 1 ? resolvedSlides : undefined,
    hasCarouselHint: structured.hasCarouselHint,
    caption: caption || undefined,
    title: caption || undefined,
    authorName,
    authorFullName,
    authorAvatarUrl,
    authorUrl: authorName ? `https://www.instagram.com/${authorName}/` : undefined,
    takenAt,
    sourceStrategy: 'embed',
  };
}

function getShortcodeCacheKey(shortcode?: string): string | null {
  const clean = (shortcode || '').trim();
  return clean && /^[A-Za-z0-9_-]{4,20}$/.test(clean) ? `sc:${clean}` : null;
}

export function getCachedPost(canonicalUrl: string, shortcode?: string): ParsedPostPayload | null {
  loadDiskCacheOnce();
  const keys = [canonicalUrl];
  const scKey = getShortcodeCacheKey(shortcode);
  if (scKey) keys.push(scKey);
  const now = Date.now();
  for (const key of keys) {
    const entry = postMetadataCache.get(key);
    if (!entry) continue;
    if (now > entry.expiresAt) {
      postMetadataCache.delete(key);
      continue;
    }
    // Validate signed CDN expiry (oe=) so we never hand back a stale URL about to 403
    if (entry.payload.success) {
      const checkUrl = entry.payload.mediaUrl || entry.payload.thumbnailUrl || entry.payload.slides?.[0]?.url;
      const expiryMs = extractCdnExpiryMs(checkUrl);
      if (expiryMs !== null && expiryMs <= now + FETCH_CONFIG.OE_CACHE_EXPIRY_BUFFER_MS) {
        postMetadataCache.delete(key);
        continue;
      }
      // Do not serve stale long-TTL thumbnail-only entries for Reels/videos — re-probe for the real MP4
      const looksLikeReelOrVideo =
        Boolean(entry.payload.canonicalUrl?.includes('/reel/')) || entry.payload.mediaType === 'video';
      if (
        looksLikeReelOrVideo &&
        !isLikelyVideoUrl(entry.payload.mediaUrl) &&
        entry.payload.reasonCode !== 'age_restricted' &&
        entry.expiresAt - now > FETCH_CONFIG.NEGATIVE_CACHE_TTL_MS
      ) {
        postMetadataCache.delete(key);
        continue;
      }
    }
    return entry.payload;
  }
  return null;
}

export function parseGeoblockPayload(
  rawJson: string,
  shortcode: string,
  canonicalUrl: string
): ParsedPostPayload | null {
  try {
    const cleaned = stripJsonSecurityPrefix(rawJson);
    const data = JSON.parse(cleaned) as Record<string, any>;
    if (!data || typeof data !== 'object') return null;
    const msg = typeof data.message === 'string' ? data.message : '';
    const title = typeof data.title === 'string' ? decodeHtmlEntities(data.title).trim() : '';
    const desc = typeof data.description === 'string' ? decodeHtmlEntities(data.description).trim() : '';
    const isGeoblock =
      msg === 'geoblock_required' ||
      Boolean(data.gating_type) ||
      /people under \d+ can'?t see this content/i.test(title) ||
      /set limits on who can see their profile/i.test(desc);
    if (!isGeoblock) return null;
    return {
      success: false,
      statusType: 'private_or_login',
      reasonCode: 'age_restricted',
      shortcode,
      canonicalUrl,
      message: title
        ? `Age- or region-restricted on Instagram (${title}). Open in the Instagram app while signed in to view, or attach a local cover.`
        : 'Age- or region-restricted on Instagram. Open in the Instagram app while signed in to view, or attach a local cover.',
      sourceStrategy: 'oembed',
    };
  } catch {
    return null;
  }
}

export function parseOEmbedPayload(
  rawJson: string,
  shortcode: string,
  canonicalUrl: string,
  isReel: boolean
): ParsedPostPayload | null {
  try {
    const cleaned = stripJsonSecurityPrefix(rawJson);
    const data = JSON.parse(cleaned) as Record<string, any>;
    if (!data || typeof data !== 'object') return null;

    const geoblock = parseGeoblockPayload(cleaned, shortcode, canonicalUrl);
    if (geoblock) return geoblock;

    if (data.status === 'fail') {
      const msg = typeof data.message === 'string' ? data.message : '';
      if (isSoftRateLimitMessage(msg)) {
        return {
          success: false,
          statusType: 'rate_limited',
          shortcode,
          canonicalUrl,
          message: 'Instagram temporarily paused requests. Retrying automatically shortly.',
          sourceStrategy: 'oembed',
        };
      }
      if (/no media match|not found/i.test(msg)) {
        return {
          success: false,
          statusType: 'not_found',
          shortcode,
          canonicalUrl,
          message: 'Unavailable on Instagram web — it may be deleted, archived, or only viewable in the Instagram app.',
          sourceStrategy: 'oembed',
        };
      }
      return null;
    }

    const rawThumb = typeof data.thumbnail_url === 'string' ? decodeHtmlEntities(data.thumbnail_url) : undefined;
    const safeThumb = rawThumb && validateAllowedUrl(rawThumb, 'proxy') ? rawThumb : undefined;
    if (!safeThumb) return null;

    const width = normalizePositiveDim(data.thumbnail_width) ?? normalizePositiveDim(data.width);
    const height = normalizePositiveDim(data.thumbnail_height) ?? normalizePositiveDim(data.height);
    const authorName =
      typeof data.author_name === 'string' && data.author_name.trim()
        ? data.author_name.trim().replace(/^@/, '')
        : undefined;
    const authorUrl =
      typeof data.author_url === 'string' && validateAllowedUrl(data.author_url, 'instagram')
        ? data.author_url
        : authorName
        ? `https://www.instagram.com/${authorName}/`
        : undefined;
    const caption =
      typeof data.title === 'string' && data.title.trim()
        ? decodeHtmlEntities(data.title).trim()
        : undefined;

    return {
      success: true,
      statusType: 'ok',
      shortcode,
      canonicalUrl,
      thumbnailUrl: safeThumb,
      mediaUrl: safeThumb,
      mediaType: isReel ? 'video' : 'image',
      width,
      height,
      caption,
      title: caption,
      authorName,
      authorUrl,
      sourceStrategy: 'oembed',
      isPartialMetadata: true,
    };
  } catch {
    return null;
  }
}

export function setCachedPost(canonicalUrl: string, payload: ParsedPostPayload): void {
  // Never cache unconfirmed transient failures so retries can immediately re-probe Instagram
  if (payload.statusType === 'transient') return;
  loadDiskCacheOnce();
  const isIncompleteReel =
    payload.success &&
    (canonicalUrl.includes('/reel/') || payload.mediaType === 'video') &&
    !isLikelyVideoUrl(payload.mediaUrl);
  const ttlMs = payload.success
    ? isIncompleteReel
      ? NEGATIVE_CACHE_TTL_MS
      : POST_CACHE_TTL_MS
    : payload.statusType === 'rate_limited'
    ? RATE_LIMIT_CACHE_TTL_MS
    : payload.statusType === 'not_found'
    ? NOT_FOUND_CACHE_TTL_MS
    : NEGATIVE_CACHE_TTL_MS;

  const expiresAt = Date.now() + ttlMs;
  const writeKey = (key: string) => {
    if (postMetadataCache.has(key)) {
      postMetadataCache.delete(key);
    }
    if (postMetadataCache.size >= POST_CACHE_MAX_ENTRIES) {
      const oldestKey = postMetadataCache.keys().next().value;
      if (oldestKey) postMetadataCache.delete(oldestKey);
    }
    postMetadataCache.set(key, { expiresAt, payload });
  };

  writeKey(canonicalUrl);
  const scKey = getShortcodeCacheKey(payload.shortcode);
  if (scKey) writeKey(scKey);
  scheduleDiskCachePersist();
}

/**
 * Reads a bounded text response safely so malformed or oversized upstream replies cannot spike memory.
 */
async function readTextWithCap(res: Response, maxBytes: number = FETCH_CONFIG.MAX_GRAPHQL_JSON_BYTES): Promise<string> {
  if (!res.body || typeof (res.body as any).getReader !== 'function') {
    const txt = await res.text();
    return txt.length > maxBytes ? txt.slice(0, maxBytes) : txt;
  }
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder('utf-8');
  let out = '';
  let totalBytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      out += decoder.decode(value, { stream: true });
      if (totalBytes >= maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        break;
      }
    }
    out += decoder.decode();
    return out;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

/**
 * Parses Instagram persisted GraphQL or /api/v1/media/{id}/info/ JSON responses safely,
 * stripping Meta's `for (;;);` anti-XSSI prefix and detecting HTTP 200 soft rate limits.
 */
export function parseGraphQlPostPayload(
  rawText: string,
  shortcode: string,
  canonicalUrl: string,
  isReel: boolean,
  sourceStrategy: 'graphql' | 'media-info' = 'graphql'
): ParsedPostPayload | null {
  const cleaned = stripJsonSecurityPrefix(rawText);
  if (!cleaned || (!cleaned.startsWith('{') && !cleaned.startsWith('['))) {
    return null;
  }
  let json: any;
  try {
    json = JSON.parse(cleaned);
  } catch {
    return null;
  }
  if (!json || typeof json !== 'object') return null;

  const messageStr =
    typeof json.message === 'string'
      ? json.message
      : Array.isArray(json.errors) && typeof json.errors[0]?.message === 'string'
      ? json.errors[0].message
      : '';

  if (json.spam === true || json.feedback_required === true || isSoftRateLimitMessage(messageStr)) {
    return {
      success: false,
      statusType: 'rate_limited',
      shortcode,
      canonicalUrl,
      retryAfterMs: FETCH_CONFIG.RATE_LIMIT_CACHE_TTL_MS,
      message: 'Instagram temporarily paused requests. Retrying automatically shortly.',
      sourceStrategy,
    };
  }

  const structured = extractMediaFromObject(json);
  const hasMedia = Boolean(structured.thumbnailUrl || structured.mediaUrl || structured.slides.length > 0);
  if (!hasMedia) {
    if (
      json.require_login === true ||
      messageStr === 'checkpoint_required' ||
      messageStr === 'login_required'
    ) {
      return {
        success: false,
        statusType: 'private_or_login',
        shortcode,
        canonicalUrl,
        message: 'Private or login-only on Instagram. Your bookmark is still saved.',
        sourceStrategy,
      };
    }
    return null;
  }

  const mediaType: ParsedPostPayload['mediaType'] =
    structured.slides.length > 1 || structured.hasCarouselHint
      ? 'carousel'
      : isReel || structured.isVideo
      ? 'video'
      : 'image';

  const safeThumb =
    structured.thumbnailUrl && validateAllowedUrl(structured.thumbnailUrl, 'proxy')
      ? structured.thumbnailUrl
      : structured.slides[0]?.url;
  const safeMedia =
    structured.slides.length > 1
      ? safeThumb || structured.slides[0]?.url
      : structured.mediaUrl && validateAllowedUrl(structured.mediaUrl, 'proxy')
      ? structured.mediaUrl
      : safeThumb;

  if (!safeThumb && !safeMedia) return null;

  return {
    success: true,
    statusType: 'ok',
    shortcode,
    canonicalUrl,
    thumbnailUrl: safeThumb || safeMedia,
    mediaUrl: safeMedia || safeThumb,
    mediaType,
    width: structured.width,
    height: structured.height,
    videoDurationSec: structured.videoDurationSec,
    slides: structured.slides.length > 1 ? structured.slides : undefined,
    hasCarouselHint: structured.hasCarouselHint,
    caption: structured.caption,
    title: structured.caption,
    authorName: structured.authorName,
    authorFullName: structured.authorFullName,
    authorAvatarUrl: structured.authorAvatarUrl,
    authorUrl: structured.authorName ? `https://www.instagram.com/${structured.authorName}/` : undefined,
    takenAt: structured.takenAt,
    sourceStrategy,
  };
}

/**
 * Streams HTML response and aborts early if a giant Polaris shell or EmbedBrokenMedia page is detected.
 */
async function readHtmlWithEarlyExit(
  res: Response,
  maxBytes = 1_800_000,
  skipShellEarlyExit = false
): Promise<string> {
  if (!res.body || typeof (res.body as any).getReader !== 'function') {
    return res.text();
  }
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder('utf-8');
  let html = '';
  let totalBytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      html += decoder.decode(value, { stream: true });
      // Stop reading bloated JS shells once we already exceed 750 KB with zero embed/data markers
      if (
        !skipShellEarlyExit &&
        totalBytes > 750_000 &&
        !html.includes('contextJSON') &&
        !html.includes('gql_data') &&
        !html.includes('EmbeddedMedia') &&
        !html.includes('EmbedBrokenMedia') &&
        !html.includes('og:image') &&
        !html.includes('shortcode_media') &&
        !html.includes('xig_polaris_media') &&
        !html.includes('if_not_gated_logged_out') &&
        !html.includes('video_versions') &&
        !html.includes('xdt_api__v1__media__shortcode__web_info') &&
        (html.includes('ScheduledServerJS') || html.includes('data-sjs') || html.includes('Polaris'))
      ) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        break;
      }
      if (totalBytes >= maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        break;
      }
    }
    html += decoder.decode();
    return html;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

async function fetchPublicInstagramPost(
  safeUrl: URL,
  skipCache = false,
  webSession?: IgWebSessionEntry | null
): Promise<ParsedPostPayload> {
  const startedAt = Date.now();
  const initialInfo = extractShortcodeFromUrl(safeUrl.toString());
  const initialScKey = getShortcodeCacheKey(initialInfo.shortcode);
  const hasAuth = Boolean(webSession && webSession.cookieJar.get('sessionid'));

  if (!skipCache && !hasAuth) {
    const cached = getCachedPost(initialInfo.canonicalUrl, initialInfo.shortcode);
    if (cached) return cached;

    const existingFlight =
      inFlightPostFetches.get(initialInfo.canonicalUrl) ||
      (initialScKey ? inFlightPostFetches.get(initialScKey) : undefined);
    if (existingFlight) return existingFlight;
  }

  const runFetch = async (): Promise<ParsedPostPayload> => {
    // Check anonymous server circuit breaker to protect IP reputation during Instagram blocks
    // Authenticated sessions use their own per-session throttle and stay available for age-restricted posts
    if (!hasAuth && isServerCircuitOpen()) {
      const waitMs = Math.max(2000, serverCircuitOpenUntil - Date.now());
      return {
        success: false,
        statusType: 'rate_limited',
        shortcode: initialInfo.shortcode,
        canonicalUrl: initialInfo.canonicalUrl,
        retryAfterMs: waitMs,
        message: 'Instagram temporarily paused requests. Cooling down automatically.',
        diagnostic: {
          strategy: 'circuit-breaker',
          statusType: 'rate_limited',
          reasonCode: 'rate_limited',
          elapsedMs: Date.now() - startedAt,
          errorReason: 'circuit_breaker_open',
          fetchedAt: Date.now(),
        },
      };
    }

    const deadline = Date.now() + (hasAuth ? POST_FETCH_DEADLINE_MS + 3500 : POST_FETCH_DEADLINE_MS);
    const timeLeft = () => deadline - Date.now();

    // Resolve /share/p/... and /share/reel/... mobile share links first
    let { shortcode, isReel, canonicalUrl } = initialInfo;
    let resolvedFromShare = false;
    if (isShareInstagramUrl(safeUrl.toString()) && timeLeft() > 1500) {
      await acquireUpstreamSlot('other');
      try {
        const resolved = await resolveShareRedirectIfNeeded(safeUrl, Math.min(2500, timeLeft() - 1000));
        if (resolved.blocked) {
          const blockedPayload: ParsedPostPayload = {
            success: false,
            statusType: 'private_or_login',
            shortcode,
            canonicalUrl,
            message: 'Private or login-only on Instagram. Your bookmark is still saved.',
            diagnostic: {
              strategy: 'share-redirect',
              statusType: 'private_or_login',
              reasonCode: 'private_or_login',
              elapsedMs: Date.now() - startedAt,
              fetchedAt: Date.now(),
            },
          };
          if (!hasAuth) setCachedPost(initialInfo.canonicalUrl, blockedPayload);
          return blockedPayload;
        }
        if (resolved.canonicalUrl && resolved.canonicalUrl !== initialInfo.canonicalUrl && !isShareInstagramUrl(resolved.canonicalUrl)) {
          resolvedFromShare = true;
        }
        shortcode = resolved.shortcode;
        isReel = resolved.isReel;
        canonicalUrl = resolved.canonicalUrl;
      } finally {
        releaseUpstreamSlot('other');
      }
      if (!skipCache && !hasAuth) {
        const cachedResolved = getCachedPost(canonicalUrl);
        if (cachedResolved) return cachedResolved;
      }
    }

    const makeHeaders = (userAgent: string) => ({
      'User-Agent': userAgent,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Cache-Control': 'no-cache',
    });

    let bestPayload: ParsedPostPayload | null = null;
    let sawRateLimit = false;
    let sawAuthError: IgAuthErrorCode | null = null;
    let sawEndpointLoginRequired = false;
    let sawPolarisShell = false;
    let sawBrokenEmbed = false;
    let lastHttpStatus: number | undefined;
    let winningUaLabel = EMBED_UA_LABELS[0];
    let winningStrategy = 'embed';
    let winningResolvedUrl = canonicalUrl;
    let fallbackNegative: ParsedPostPayload | null = null;

    const attachDiagnostic = (p: ParsedPostPayload, overrideReason?: string): ParsedPostPayload => {
      const targetUrl = p.mediaUrl || p.thumbnailUrl || p.slides?.[0]?.url;
      const isPartial = Boolean(p.isPartialMetadata || (p.success && p.sourceStrategy === 'oembed'));
      const effectiveReason =
        overrideReason ||
        p.reasonCode ||
        (p.success
          ? isPartial
            ? 'oembed_partial'
            : 'ok'
          : p.statusType === 'not_found'
          ? 'deleted_404'
          : p.statusType === 'private_or_login' && sawBrokenEmbed
          ? 'embed_blocked'
          : p.statusType);
      return {
        ...p,
        isPartialMetadata: isPartial,
        resolvedCanonicalUrl: resolvedFromShare ? canonicalUrl : p.resolvedCanonicalUrl,
        diagnostic: {
          strategy: p.sourceStrategy || winningStrategy,
          uaLabel: winningUaLabel,
          httpStatus: lastHttpStatus,
          statusType: p.statusType,
          reasonCode: effectiveReason,
          elapsedMs: Date.now() - startedAt,
          resolvedUrl: canonicalUrl || winningResolvedUrl,
          slidesFound: p.slides?.length || (p.success ? 1 : 0),
          oeExpiryMs: extractCdnExpiryMs(targetUrl),
          errorReason: p.success ? undefined : p.message,
          fetchedAt: Date.now(),
          isPartialMetadata: isPartial,
        },
      };
    };

    const recordResult = (res: ParsedPostPayload | null, uaLabel: string, resolvedUrl: string) => {
      if (!res) return;
      if (res.success) {
        winningUaLabel = uaLabel;
        winningStrategy = res.sourceStrategy || 'embed';
        winningResolvedUrl = resolvedUrl;
        bestPayload = mergePostPayloads(bestPayload, res);
      } else if (res.statusType === 'rate_limited') {
        sawRateLimit = true;
        if (!fallbackNegative) fallbackNegative = res;
      } else if (!fallbackNegative) {
        fallbackNegative = res;
      }
    };

    let sawConfirmedLoginRedirect = false;
    let sawConfirmedNotFound = false;

    const isLowResOrCroppedPayload = (payload: ParsedPostPayload): boolean => {
      if (payload.isPartialMetadata) return true;
      if (payload.mediaType === 'image' || (!isReel && payload.mediaType !== 'video' && !isLikelyVideoUrl(payload.mediaUrl))) {
        const checkUrl = payload.mediaUrl || payload.thumbnailUrl || '';
        if (!checkUrl) return true;
        const est = estimateInstagramUrlResolution(checkUrl);
        if (est.isMicroThumb || est.isCropped) return true;
        const maxDim = Math.max(payload.width || est.width || 0, payload.height || est.height || 0);
        if (maxDim > 0 && maxDim < 720) return true;
      }
      return false;
    };

    const isPayloadComplete = (payload: ParsedPostPayload | null): boolean => {
      if (!payload?.success) return false;
      const needsCarouselFallback =
        payload.mediaType === 'carousel' && (!payload.slides || payload.slides.length <= 1);
      const needsVideoFallback =
        (isReel || payload.mediaType === 'video') &&
        !isLikelyVideoUrl(payload.mediaUrl);
      // Do NOT require caption: captionless posts are common and requiring it triggered extra redundant upstream calls.
      // Do refuse early-return on partial oEmbed or cropped/low-res images so Googlebot/embed can upgrade them.
      return (
        Boolean(payload.thumbnailUrl) &&
        !needsCarouselFallback &&
        !needsVideoFallback &&
        !isLowResOrCroppedPayload(payload)
      );
    };

    let sawAgeRestricted = false;
    let ageRestrictedPayload: ParsedPostPayload | null = null;
    let oembedAttempted = false;
    let oembedCachedOutcome: 'ok' | 'not_found' | 'rate_limited' | 'age_restricted' | 'miss' | null = null;
    let oembedFlight: Promise<'ok' | 'not_found' | 'rate_limited' | 'age_restricted' | 'miss'> | null = null;

    // Helper: Live official public oEmbed endpoint (/api/v1/oembed/?url=...) — fast tiny JSON,
    // works even when /embed/captioned/ returns a shell or is restricted, and exposes geoblock_required / 404.
    const runOEmbedApi = async (): Promise<'ok' | 'not_found' | 'rate_limited' | 'age_restricted' | 'miss'> => {
      if (oembedCachedOutcome !== null) return oembedCachedOutcome;
      if (oembedFlight) return oembedFlight;
      if (!shortcode || sawRateLimit || timeLeft() < 800) return 'miss';
      oembedAttempted = true;
      oembedFlight = (async () => {
        const targetUrl = `https://www.instagram.com/api/v1/oembed/?url=${encodeURIComponent(canonicalUrl)}`;
        await acquireUpstreamSlot('oembed');
      try {
        const timeoutMs = Math.min(3500, Math.max(700, timeLeft() - 250));
        const res = await fetchWithSafeRedirects(
          new URL(targetUrl),
          {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
            Accept: 'application/json,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
          },
          'instagram',
          timeoutMs
        );
        lastHttpStatus = res.status;
        if (res.status === 429) {
          const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
          recordServerSignal('rate_limit', retryAfterMs);
          recordStrategyOutcome('oembed', 'fail');
          sawRateLimit = true;
          recordResult(
            {
              success: false,
              statusType: 'rate_limited',
              shortcode,
              canonicalUrl,
              retryAfterMs,
              message: 'Instagram temporarily paused requests. Retrying automatically shortly.',
              sourceStrategy: 'oembed',
            },
            'oembed',
            targetUrl
          );
          return 'rate_limited';
        }
        if (res.status === 400 || res.status === 403) {
          const body = await readTextWithCap(res, 16_384);
          const geoblock = parseGeoblockPayload(body, shortcode, canonicalUrl);
          if (geoblock) {
            sawAgeRestricted = true;
            ageRestrictedPayload = geoblock;
            winningStrategy = 'oembed';
            winningUaLabel = 'oembed';
            return 'age_restricted';
          }
          recordStrategyOutcome('oembed', 'fail');
          return 'miss';
        }
        if (res.status === 404) {
          const body = await readTextWithCap(res, 16_384);
          if (/no media match/i.test(body)) {
            sawConfirmedNotFound = true;
            recordStrategyOutcome('oembed', 'fail');
            return 'not_found';
          }
          recordStrategyOutcome('oembed', 'fail');
          return 'miss';
        }
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get('location') || '';
          if (loc && isLoginOrChallengePath(new URL(loc, canonicalUrl).pathname)) {
            sawConfirmedLoginRedirect = true;
          }
          recordStrategyOutcome('oembed', 'fail');
          return 'miss';
        }
        if (!res.ok) {
          recordStrategyOutcome('oembed', 'fail');
          return 'miss';
        }
        const rawText = await readTextWithCap(res, 250_000);
        const parsed = parseOEmbedPayload(rawText, shortcode, canonicalUrl, isReel);
        if (parsed?.reasonCode === 'age_restricted') {
          sawAgeRestricted = true;
          ageRestrictedPayload = parsed;
          winningStrategy = 'oembed';
          winningUaLabel = 'oembed';
          return 'age_restricted';
        }
        if (parsed?.statusType === 'rate_limited') {
          recordServerSignal('rate_limit', parsed.retryAfterMs);
          recordStrategyOutcome('oembed', 'fail');
          sawRateLimit = true;
          recordResult(parsed, 'oembed', targetUrl);
          return 'rate_limited';
        }
        if (parsed?.statusType === 'not_found') {
          sawConfirmedNotFound = true;
          recordStrategyOutcome('oembed', 'fail');
          return 'not_found';
        }
        if (parsed?.success) {
          recordStrategyOutcome('oembed', 'ok');
          recordServerSignal('ok');
          recordResult(parsed, 'oembed', targetUrl);
          return 'ok';
        }
        recordStrategyOutcome('oembed', 'fail');
        return 'miss';
      } catch {
        recordStrategyOutcome('oembed', 'fail');
        return 'miss';
      } finally {
        releaseUpstreamSlot('oembed');
      }
      })();
      const outcome = await oembedFlight;
      oembedCachedOutcome = outcome;
      oembedFlight = null;
      return outcome;
    };

    // Helper: Persisted GraphQL query strategy (uses authenticated session tokens & claim when logged in)
    const runPersistedGraphQl = async (maxQueries = 2): Promise<boolean> => {
      if (!shortcode || sawRateLimit || sawAuthError === 'session_expired' || sawAuthError === 'checkpoint_required' || timeLeft() < 800) {
        return false;
      }
      const queryOrder = getPreferredGraphQlOrder().slice(0, maxQueries);
      const tokens = getActiveAnonTokens();
      const authUserId =
        hasAuth && webSession
          ? webSession.userId || webSession.cookieJar.get('ds_user_id') || '0'
          : '0';

      for (const qIdx of queryOrder) {
        if (timeLeft() < 700 || sawRateLimit || sawAuthError === 'session_expired' || sawAuthError === 'checkpoint_required') break;
        const spec = IG_GRAPHQL_QUERIES[qIdx];
        if (!spec) continue;

        const form = new URLSearchParams({
          av: authUserId,
          __d: 'www',
          __user: authUserId,
          __a: '1',
          dpr: '2',
          fb_api_caller_class: 'RelayModern',
          fb_api_req_friendly_name: spec.friendlyName,
          variables: JSON.stringify(spec.buildVariables(shortcode)),
          server_timestamps: 'true',
          doc_id: spec.docId,
        });
        if (hasAuth && webSession?.lsdToken) {
          form.set('lsd', webSession.lsdToken);
        } else if (tokens.lsdToken) {
          form.set('lsd', tokens.lsdToken);
        }

        const headers: Record<string, string> =
          hasAuth && webSession
            ? buildAuthenticatedHeaders(webSession, {
                referer: canonicalUrl,
                mode: 'graphql',
                friendlyName: spec.friendlyName,
              })
            : {
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
                Accept: '*/*',
                'Accept-Language': 'en-US,en;q=0.9',
                'Content-Type': 'application/x-www-form-urlencoded',
                'X-IG-App-ID': IG_WEB_APP_ID,
                'X-FB-Friendly-Name': spec.friendlyName,
                'X-Requested-With': 'XMLHttpRequest',
                Origin: 'https://www.instagram.com',
                Referer: canonicalUrl,
                'Sec-Fetch-Site': 'same-origin',
                'Sec-Fetch-Mode': 'cors',
                'Sec-Fetch-Dest': 'empty',
                ...(tokens.csrfToken
                  ? {
                      'X-CSRFToken': tokens.csrfToken,
                      Cookie: `csrftoken=${tokens.csrfToken}`,
                    }
                  : {}),
                ...(tokens.lsdToken ? { 'X-FB-LSD': tokens.lsdToken } : {}),
              };

        await acquireUpstreamSlot('other');
        try {
          const timeoutMs = Math.min(FETCH_CONFIG.GRAPHQL_TIMEOUT_MS, Math.max(600, timeLeft() - 250));
          const res = await fetch('https://www.instagram.com/graphql/query', {
            method: 'POST',
            headers,
            body: form.toString(),
            redirect: 'manual',
            signal: AbortSignal.timeout(timeoutMs),
          });
          lastHttpStatus = res.status;
          if (hasAuth && webSession) {
            updateWebSessionCookies(webSession, res.headers);
          } else {
            captureAnonTokensFromHeaders(res.headers);
          }

          if (res.status === 429) {
            const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
            if (hasAuth && webSession) {
              recordWebSessionAuthIssue(webSession, 'rate_limited', res.headers);
              sawAuthError = 'rate_limited';
            } else {
              recordServerSignal('rate_limit', retryAfterMs);
            }
            recordStrategyOutcome('graphql', 'fail');
            recordDocIdOutcome(spec.id, false);
            sawRateLimit = true;
            recordResult(
              {
                success: false,
                statusType: 'rate_limited',
                shortcode,
                canonicalUrl,
                retryAfterMs,
                message: 'Instagram temporarily paused requests. Retrying automatically shortly.',
                sourceStrategy: 'graphql',
              },
              `graphql:${spec.id}`,
              'https://www.instagram.com/graphql/query'
            );
            return false;
          }

          if (hasAuth && webSession && res.status >= 300 && res.status < 400) {
            const issue = inspectAuthResponseStatus(res.status, res.headers);
            if (issue) {
              recordWebSessionAuthIssue(webSession, issue, res.headers);
              sawAuthError = issue;
              return false;
            }
          }

          if (!res.ok) {
            if (hasAuth && webSession) {
              const errBody = await readTextWithCap(res, 16_384).catch(() => '');
              const issue = inspectAuthResponseStatus(res.status, res.headers, errBody);
              if (issue === 'checkpoint_required' || res.status === 401) {
                recordWebSessionAuthIssue(webSession, issue || 'session_expired', res.headers);
                sawAuthError = issue || 'session_expired';
                return false;
              }
              if (issue === 'session_expired') {
                sawEndpointLoginRequired = true;
              }
            }
            recordDocIdOutcome(spec.id, false);
            recordStrategyOutcome('graphql', 'fail');
            continue;
          }

          const rawText = await readTextWithCap(res, FETCH_CONFIG.MAX_GRAPHQL_JSON_BYTES);
          if (hasAuth && webSession) {
            const issue = inspectAuthResponseStatus(res.status, res.headers, rawText);
            if (issue === 'checkpoint_required') {
              recordWebSessionAuthIssue(webSession, issue, res.headers);
              sawAuthError = issue;
              return false;
            }
            if (issue === 'session_expired') {
              sawEndpointLoginRequired = true;
              recordDocIdOutcome(spec.id, false);
              recordStrategyOutcome('graphql', 'fail');
              continue;
            }
          }
          const parsed = parseGraphQlPostPayload(rawText, shortcode, canonicalUrl, isReel, 'graphql');
          if (parsed?.statusType === 'rate_limited') {
            recordServerSignal('rate_limit', parsed.retryAfterMs);
            recordDocIdOutcome(spec.id, false);
            recordStrategyOutcome('graphql', 'fail');
            sawRateLimit = true;
            recordResult(parsed, `graphql:${spec.id}`, 'https://www.instagram.com/graphql/query');
            return false;
          }
          if (parsed?.success) {
            if (hasAuth && webSession) recordWebSessionSuccess(webSession, res.headers);
            recordDocIdOutcome(spec.id, true);
            recordStrategyOutcome('graphql', 'ok');
            recordServerSignal('ok');
            recordResult(parsed, `graphql:${spec.id}`, 'https://www.instagram.com/graphql/query');
            return isPayloadComplete(bestPayload);
          }
          recordDocIdOutcome(spec.id, false);
          recordStrategyOutcome('graphql', 'fail');
        } catch {
          recordDocIdOutcome(spec.id, false);
          recordStrategyOutcome('graphql', 'fail');
        } finally {
          releaseUpstreamSlot('other');
        }
      }
      return isPayloadComplete(bestPayload);
    };

    // Helper: /api/v1/media/{mediaId}/info/ using deterministic shortcode -> BigInt media ID
    // When authenticated, also falls back to Instagram's i.instagram.com mobile API host for age-restricted posts
    const runMediaInfoApi = async (): Promise<boolean> => {
      const mediaId = shortcodeToMediaId(shortcode);
      if (!mediaId || sawRateLimit || sawAuthError === 'session_expired' || sawAuthError === 'checkpoint_required' || timeLeft() < 900) {
        return false;
      }
      const tokens = getActiveAnonTokens();
      const targets: { url: string; headers: Record<string, string>; label: string }[] =
        hasAuth && webSession
          ? [
              {
                url: `https://www.instagram.com/api/v1/media/${mediaId}/info/`,
                headers: buildAuthenticatedHeaders(webSession, {
                  referer: canonicalUrl,
                  mode: 'api',
                }),
                label: 'media-info',
              },
              {
                url: `https://i.instagram.com/api/v1/media/${mediaId}/info/`,
                headers: {
                  'User-Agent': IG_MOBILE_UA,
                  Accept: 'application/json, */*',
                  'Accept-Language': 'en-US,en;q=0.9',
                  'X-IG-App-ID': IG_WEB_APP_ID,
                  'X-IG-WWW-Claim': webSession.wwwClaim || '0',
                  'X-Requested-With': 'XMLHttpRequest',
                  ...(getCsrfFromJar(webSession.cookieJar)
                    ? { 'X-CSRFToken': getCsrfFromJar(webSession.cookieJar) }
                    : {}),
                  Cookie: buildCookieHeader(webSession.cookieJar),
                },
                label: 'media-info-mobile',
              },
            ]
          : [
              {
                url: `https://www.instagram.com/api/v1/media/${mediaId}/info/`,
                headers: {
                  'User-Agent': IG_MOBILE_UA,
                  Accept: '*/*',
                  'Accept-Language': 'en-US,en;q=0.9',
                  'X-IG-App-ID': IG_WEB_APP_ID,
                  'X-Requested-With': 'XMLHttpRequest',
                  Referer: canonicalUrl,
                  ...(tokens.csrfToken
                    ? {
                        'X-CSRFToken': tokens.csrfToken,
                        Cookie: `csrftoken=${tokens.csrfToken}`,
                      }
                    : {}),
                },
                label: 'media-info',
              },
            ];

      for (const target of targets) {
        if (timeLeft() < 800 || sawRateLimit || sawAuthError === 'session_expired' || sawAuthError === 'checkpoint_required') {
          break;
        }
        await acquireUpstreamSlot('other');
        try {
          const timeoutMs = Math.min(
            hasAuth ? FETCH_CONFIG.MEDIA_INFO_TIMEOUT_MS + 1400 : FETCH_CONFIG.MEDIA_INFO_TIMEOUT_MS,
            Math.max(600, timeLeft() - 250)
          );
          // Use redirect: 'manual' directly for the hardcoded i.instagram.com host so user-URL allowlists stay strict
          const res = target.url.startsWith('https://i.instagram.com/')
            ? await fetch(target.url, {
                method: 'GET',
                headers: target.headers,
                redirect: 'manual',
                signal: AbortSignal.timeout(timeoutMs),
              })
            : await fetchWithSafeRedirects(new URL(target.url), target.headers, 'instagram', timeoutMs);

          lastHttpStatus = res.status;
          if (hasAuth && webSession) {
            updateWebSessionCookies(webSession, res.headers);
          } else {
            captureAnonTokensFromHeaders(res.headers);
          }
          if (res.status === 429) {
            const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
            if (hasAuth && webSession) {
              recordWebSessionAuthIssue(webSession, 'rate_limited', res.headers);
              sawAuthError = 'rate_limited';
            } else {
              recordServerSignal('rate_limit', retryAfterMs);
            }
            recordStrategyOutcome('media-info', 'fail');
            sawRateLimit = true;
            return false;
          }
          if (hasAuth && webSession && res.status >= 300 && res.status < 400) {
            const issue = inspectAuthResponseStatus(res.status, res.headers);
            if (issue) {
              recordWebSessionAuthIssue(webSession, issue, res.headers);
              sawAuthError = issue;
              return false;
            }
            continue;
          }
          if (!res.ok) {
            if (hasAuth && webSession) {
              const errBody = await readTextWithCap(res, 16_384).catch(() => '');
              const issue = inspectAuthResponseStatus(res.status, res.headers, errBody);
              if (issue === 'checkpoint_required' || res.status === 401) {
                recordWebSessionAuthIssue(webSession, issue || 'session_expired', res.headers);
                sawAuthError = issue || 'session_expired';
                return false;
              }
              if (issue === 'session_expired') {
                sawEndpointLoginRequired = true;
              }
            }
            recordStrategyOutcome('media-info', 'fail');
            continue;
          }
          const rawText = await readTextWithCap(res, FETCH_CONFIG.MAX_GRAPHQL_JSON_BYTES);
          if (hasAuth && webSession) {
            const issue = inspectAuthResponseStatus(res.status, res.headers, rawText);
            if (issue === 'checkpoint_required') {
              recordWebSessionAuthIssue(webSession, issue, res.headers);
              sawAuthError = issue;
              return false;
            }
            if (issue === 'session_expired') {
              sawEndpointLoginRequired = true;
              recordStrategyOutcome('media-info', 'fail');
              continue;
            }
          }
          const parsed = parseGraphQlPostPayload(rawText, shortcode, canonicalUrl, isReel, 'media-info');
          if (parsed?.statusType === 'rate_limited') {
            if (!hasAuth) recordServerSignal('rate_limit', parsed.retryAfterMs);
            recordStrategyOutcome('media-info', 'fail');
            sawRateLimit = true;
            return false;
          }
          if (parsed?.success) {
            if (hasAuth && webSession) recordWebSessionSuccess(webSession, res.headers);
            recordStrategyOutcome('media-info', 'ok');
            recordServerSignal('ok');
            recordResult(parsed, target.label, target.url);
            if (isPayloadComplete(bestPayload)) return true;
            continue;
          }
          recordStrategyOutcome('media-info', 'fail');
        } catch {
          recordStrategyOutcome('media-info', 'fail');
        } finally {
          releaseUpstreamSlot('other');
        }
      }
      return isPayloadComplete(bestPayload);
    };

    // Helper: Authenticated ?__a=1&__d=dis JSON endpoint (returns original-res media & MP4 video_versions)
    const runAuthLegacyJsonApi = async (): Promise<boolean> => {
      if (!hasAuth || !webSession || !shortcode || sawRateLimit || sawAuthError === 'session_expired' || sawAuthError === 'checkpoint_required' || timeLeft() < 1000) {
        return false;
      }
      const targetUrl = `https://www.instagram.com/${isReel ? 'reel' : 'p'}/${shortcode}/?__a=1&__d=dis`;
      const headers = buildAuthenticatedHeaders(webSession, {
        referer: canonicalUrl,
        mode: 'api',
      });
      await acquireUpstreamSlot('other');
      try {
        const timeoutMs = Math.min(5000, Math.max(700, timeLeft() - 250));
        const res = await fetchWithSafeRedirects(new URL(targetUrl), headers, 'instagram', timeoutMs);
        lastHttpStatus = res.status;
        updateWebSessionCookies(webSession, res.headers);
        if (res.status === 429) {
          const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
          recordWebSessionAuthIssue(webSession, 'rate_limited', res.headers);
          sawAuthError = 'rate_limited';
          sawRateLimit = true;
          return false;
        }
        if (res.status >= 300 && res.status < 400) {
          const issue = inspectAuthResponseStatus(res.status, res.headers);
          if (issue === 'checkpoint_required') {
            recordWebSessionAuthIssue(webSession, issue, res.headers);
            sawAuthError = issue;
          } else if (issue === 'session_expired') {
            // ?__a=1&__d=dis often redirects to login even for valid sessions on cloud IPs; continue to GraphQL/HTML
            sawEndpointLoginRequired = true;
          }
          return false;
        }
        if (!res.ok) return false;
        const rawText = await readTextWithCap(res, FETCH_CONFIG.MAX_GRAPHQL_JSON_BYTES);
        const issue = inspectAuthResponseStatus(res.status, res.headers, rawText);
        if (issue === 'checkpoint_required') {
          recordWebSessionAuthIssue(webSession, issue, res.headers);
          sawAuthError = issue;
          return false;
        }
        if (issue === 'session_expired') {
          sawEndpointLoginRequired = true;
          return false;
        }
        const parsed = parseGraphQlPostPayload(rawText, shortcode, canonicalUrl, isReel, 'graphql');
        if (parsed?.success) {
          recordWebSessionSuccess(webSession, res.headers);
          recordServerSignal('ok');
          recordResult({ ...parsed, sourceStrategy: 'auth-json' }, 'auth-json', targetUrl);
          return isPayloadComplete(bestPayload);
        }
      } catch {
        // continue to next authenticated strategy
      } finally {
        releaseUpstreamSlot('other');
      }
      return isPayloadComplete(bestPayload);
    };

    const cacheAndReturn = (payload: ParsedPostPayload): ParsedPostPayload => {
      const enrichedPayload =
        !hasAuth &&
        (payload.reasonCode === 'age_restricted' || payload.statusType === 'private_or_login') &&
        !payload.success
          ? {
              ...payload,
              message:
                payload.reasonCode === 'age_restricted'
                  ? 'Age-restricted on Instagram. Sign in under Settings → Instagram Account to fetch it.'
                  : payload.message || 'Private or login-only on Instagram. Sign in under Settings → Instagram Account to fetch it.',
            }
          : hasAuth
          ? {
              ...payload,
              usedAuth: true,
              ...(sawAuthError ? { authErrorCode: sawAuthError } : {}),
            }
          : payload;
      const finalPayload = attachDiagnostic(enrichedPayload);
      // Never write authenticated responses into the shared anonymous metadata cache
      if (!hasAuth) {
        setCachedPost(canonicalUrl, finalPayload);
        if (initialInfo.canonicalUrl !== canonicalUrl) setCachedPost(initialInfo.canonicalUrl, finalPayload);
      }
      return finalPayload;
    };

    const triedHtmlUas = new Set<number>();
    let confirmedHtmlNotFound = false;

    // Helper: Public Post HTML crawler (Googlebot receives xig_polaris_media.if_not_gated_logged_out with real MP4 video_versions!)
    const runPublicHtmlCrawler = async (uaIndices: number[]): Promise<boolean> => {
      for (const uaIdx of uaIndices) {
        if (triedHtmlUas.has(uaIdx)) continue;
        if (timeLeft() < 750 || sawRateLimit || isPayloadComplete(bestPayload)) break;
        triedHtmlUas.add(uaIdx);
        const ua = EMBED_USER_AGENTS[uaIdx] || EMBED_USER_AGENTS[2];
        const uaLabel = EMBED_UA_LABELS[uaIdx] || 'googlebot';
        await acquireUpstreamSlot('other');
        try {
          const cleanTarget = new URL(canonicalUrl);
          const htmlTimeout = Math.min(4800, Math.max(900, timeLeft() - 250));
          const htmlRes = await fetchWithSafeRedirects(
            cleanTarget,
            {
              'User-Agent': ua,
              'Accept-Language': 'en-US,en;q=0.9',
            },
            'instagram',
            htmlTimeout
          );
          lastHttpStatus = htmlRes.status;
          captureAnonTokensFromHeaders(htmlRes.headers);

          if (htmlRes.status >= 300 && htmlRes.status < 400) {
            continue;
          }

          if (htmlRes.status === 429) {
            const retryAfterMs = parseRetryAfterMs(htmlRes.headers.get('retry-after'));
            recordServerSignal('rate_limit', retryAfterMs);
            sawRateLimit = true;
            if (!bestPayload?.success) {
              recordResult(
                {
                  success: false,
                  statusType: 'rate_limited',
                  shortcode,
                  canonicalUrl,
                  retryAfterMs,
                  message: 'Instagram temporarily paused requests. Retrying automatically shortly.',
                },
                uaLabel,
                canonicalUrl
              );
            }
            return false;
          }

          if (htmlRes.status === 404) {
            confirmedHtmlNotFound = true;
            break;
          }

          if (htmlRes.ok) {
            const html = await readHtmlWithEarlyExit(htmlRes);
            captureAnonTokensFromHtml(html);

            const hasPostMarkers =
              html.includes('og:image') ||
              html.includes('og:video') ||
              html.includes('shortcode_media') ||
              html.includes('xig_polaris_media') ||
              html.includes('video_versions') ||
              html.includes('contextJSON') ||
              html.includes('application/ld+json') ||
              html.includes('xdt_api__v1__media');

            if (!hasPostMarkers && (html.includes('Login • Instagram') || html.includes('action="/accounts/login/'))) {
              continue;
            }

            const embedded = parseEmbedHtml(html, shortcode, canonicalUrl, isReel);
            if (embedded?.success) {
              recordResult(embedded, uaLabel, canonicalUrl);
            }

            const jsonLd = extractJsonLdPost(html, shortcode, canonicalUrl, isReel);
            if (jsonLd?.success) {
              recordResult(jsonLd, uaLabel, canonicalUrl);
            }

            const ogImage = extractMetaTag(html, ['og:image', 'twitter:image']);
            const ogVideo = extractMetaTag(html, ['og:video:secure_url', 'og:video:url', 'og:video']);
            const ogTitle = extractMetaTag(html, ['og:title', 'twitter:title']);
            const ogDesc = extractMetaTag(html, ['og:description', 'description', 'og:image:alt']);
            const ogWidth = normalizePositiveDim(extractMetaTag(html, ['og:image:width']));
            const ogHeight = normalizePositiveDim(extractMetaTag(html, ['og:image:height']));

            const fallbackImage = ogImage && validateAllowedUrl(ogImage, 'proxy') ? ogImage : undefined;

            let authorName: string | undefined;
            let caption = ogDesc;
            if (ogTitle) {
              const handleMatch = ogTitle.match(/@([A-Za-z0-9_.]+)/);
              if (handleMatch?.[1]) authorName = handleMatch[1];
              const quoteMatch = ogTitle.match(/:\s*["“]([\s\S]+)["”]$/);
              if (quoteMatch?.[1] && (!caption || quoteMatch[1].length > caption.length)) {
                caption = quoteMatch[1];
              }
            }
            if (ogDesc) {
              const descHandle = ogDesc.match(/-\s*([A-Za-z0-9_.]+)\s+on\s+/i);
              if (!authorName && descHandle?.[1]) authorName = descHandle[1];
              const descCaption = ogDesc.match(/:\s*["“]([\s\S]+)["”]$/);
              if (descCaption?.[1]) caption = descCaption[1];
            }

            if (fallbackImage) {
              const ogPayload: ParsedPostPayload = {
                success: true,
                statusType: 'ok',
                shortcode,
                canonicalUrl,
                thumbnailUrl: fallbackImage,
                mediaUrl: ogVideo && validateAllowedUrl(ogVideo, 'proxy') ? ogVideo : fallbackImage,
                mediaType: isReel || ogVideo ? 'video' : 'image',
                width: ogWidth,
                height: ogHeight,
                caption,
                title: caption || ogTitle,
                description: ogDesc,
                authorName,
                authorUrl: authorName ? `https://www.instagram.com/${authorName}/` : undefined,
                sourceStrategy: 'opengraph',
              };
              recordResult(ogPayload, uaLabel, canonicalUrl);
            }

            const isLoggedOutGated = /"if_not_gated_logged_out"\s*:\s*null/.test(html);
            if (isLoggedOutGated && bestPayload?.success && !isLikelyVideoUrl(bestPayload.mediaUrl)) {
              bestPayload = {
                ...bestPayload,
                reasonCode: 'login_required',
                message: 'Instagram requires login to play this Reel. Open it on Instagram to watch.',
              };
            }

            if (isPayloadComplete(bestPayload)) {
              recordStrategyOutcome('html-og', 'ok');
              recordServerSignal('ok');
              return true;
            }
            recordStrategyOutcome('html-og', bestPayload?.success ? 'ok' : 'fail');
          }
        } catch {
          // Try next crawler UA
        } finally {
          releaseUpstreamSlot('other');
        }
      }
      return isPayloadComplete(bestPayload);
    };

    // Helper: Authenticated HTML fetch for age-restricted or followed private posts
    const runAuthenticatedHtmlFetch = async (): Promise<boolean> => {
      if (!hasAuth || !webSession || sawRateLimit || sawAuthError === 'session_expired' || sawAuthError === 'checkpoint_required' || timeLeft() < 1000) {
        return false;
      }
      await acquireUpstreamSlot('other');
      try {
        const cleanTarget = new URL(canonicalUrl);
        const timeoutMs = Math.min(6800, Math.max(900, timeLeft() - 250));
        const htmlRes = await fetchWithSafeRedirects(
          cleanTarget,
          buildAuthenticatedHeaders(webSession, { mode: 'html' }),
          'instagram',
          timeoutMs
        );
        lastHttpStatus = htmlRes.status;
        updateWebSessionCookies(webSession, htmlRes.headers);
        if (htmlRes.status === 429) {
          recordWebSessionAuthIssue(webSession, 'rate_limited', htmlRes.headers);
          sawAuthError = 'rate_limited';
          sawRateLimit = true;
          return false;
        }
        if (htmlRes.status >= 300 && htmlRes.status < 400) {
          const issue = inspectAuthResponseStatus(htmlRes.status, htmlRes.headers);
          if (issue) {
            recordWebSessionAuthIssue(webSession, issue, htmlRes.headers);
            sawAuthError = issue;
          }
          return false;
        }
        if (!htmlRes.ok) return false;
        // Skip the 750 KB early shell bailout and allow up to 2.8 MB so authenticated xdt_api JSON blocks aren't truncated
        const html = await readHtmlWithEarlyExit(htmlRes, 2_800_000, true);
        updateWebSessionTokensFromHtml(webSession, html);

        let foundAuthPostData = false;
        const embedded = parseEmbedHtml(html, shortcode, canonicalUrl, isReel);
        if (embedded?.success) {
          foundAuthPostData = true;
          recordWebSessionSuccess(webSession, htmlRes.headers);
          recordResult({ ...embedded, sourceStrategy: 'auth-html' }, 'auth-html', canonicalUrl);
        }
        const jsonLd = extractJsonLdPost(html, shortcode, canonicalUrl, isReel);
        if (jsonLd?.success) {
          foundAuthPostData = true;
          recordWebSessionSuccess(webSession, htmlRes.headers);
          recordResult({ ...jsonLd, sourceStrategy: 'auth-html' }, 'auth-html', canonicalUrl);
        }
        const ogImage = extractMetaTag(html, ['og:image:secure_url', 'og:image', 'twitter:image']);
        const ogVideo = extractMetaTag(html, ['og:video:secure_url', 'og:video:url', 'og:video']);
        const ogTitle = extractMetaTag(html, ['og:title', 'twitter:title']);
        const ogDesc = extractMetaTag(html, ['og:description', 'description', 'og:image:alt']);
        if (ogImage && validateAllowedUrl(ogImage, 'proxy')) {
          foundAuthPostData = true;
          recordWebSessionSuccess(webSession, htmlRes.headers);
          recordResult(
            {
              success: true,
              statusType: 'ok',
              shortcode,
              canonicalUrl,
              thumbnailUrl: ogImage,
              mediaUrl: ogVideo && validateAllowedUrl(ogVideo, 'proxy') ? ogVideo : ogImage,
              mediaType: isReel || ogVideo ? 'video' : 'image',
              caption: ogDesc,
              title: ogDesc || ogTitle,
              description: ogDesc,
              sourceStrategy: 'auth-html',
            },
            'auth-html',
            canonicalUrl
          );
        }
        // Only check HTML login/checkpoint walls if no actual post media was extracted
        if (!foundAuthPostData) {
          const htmlIssue = inspectAuthResponseStatus(htmlRes.status, htmlRes.headers, html);
          if (htmlIssue === 'checkpoint_required' || htmlIssue === 'session_expired') {
            recordWebSessionAuthIssue(webSession, htmlIssue, htmlRes.headers);
            sawAuthError = htmlIssue;
            return false;
          }
        }
        return isPayloadComplete(bestPayload);
      } catch {
        return false;
      } finally {
        releaseUpstreamSlot('other');
      }
    };

    // Helper: Authenticated /embed/captioned/ fallback (unlocks age-restricted embed previews once cookies are attached)
    const runAuthenticatedEmbedFetch = async (): Promise<boolean> => {
      if (!hasAuth || !webSession || !shortcode || sawRateLimit || sawAuthError === 'session_expired' || sawAuthError === 'checkpoint_required' || timeLeft() < 1000) {
        return false;
      }
      const candidates = isReel
        ? [
            `https://www.instagram.com/reel/${shortcode}/embed/captioned/`,
            `https://www.instagram.com/p/${shortcode}/embed/captioned/`,
          ]
        : [
            `https://www.instagram.com/p/${shortcode}/embed/captioned/`,
            `https://www.instagram.com/reel/${shortcode}/embed/captioned/`,
          ];

      for (const embedUrl of candidates) {
        if (timeLeft() < 800 || sawRateLimit || sawAuthError === 'session_expired' || sawAuthError === 'checkpoint_required') {
          break;
        }
        await acquireUpstreamSlot('embed');
        try {
          const timeoutMs = Math.min(4000, Math.max(700, timeLeft() - 250));
          const res = await fetchWithSafeRedirects(
            new URL(embedUrl),
            buildAuthenticatedHeaders(webSession, { mode: 'html' }),
            'instagram',
            timeoutMs
          );
          lastHttpStatus = res.status;
          updateWebSessionCookies(webSession, res.headers);
          if (res.status === 429) {
            recordWebSessionAuthIssue(webSession, 'rate_limited', res.headers);
            sawAuthError = 'rate_limited';
            sawRateLimit = true;
            return false;
          }
          if (res.status >= 300 && res.status < 400) {
            const issue = inspectAuthResponseStatus(res.status, res.headers);
            if (issue === 'checkpoint_required' || issue === 'session_expired') {
              recordWebSessionAuthIssue(webSession, issue, res.headers);
              sawAuthError = issue;
              return false;
            }
            continue;
          }
          if (!res.ok) continue;
          const html = await readHtmlWithEarlyExit(res, 1_800_000, true);
          const parsed = parseEmbedHtml(html, shortcode, canonicalUrl, isReel);
          if (parsed?.success) {
            recordWebSessionSuccess(webSession, res.headers);
            recordResult({ ...parsed, sourceStrategy: 'auth-embed' }, 'auth-embed', embedUrl);
            if (isPayloadComplete(bestPayload)) return true;
          }
        } catch {
          // try alternate embed path
        } finally {
          releaseUpstreamSlot('embed');
        }
      }
      return isPayloadComplete(bestPayload);
    };

    // Authenticated fast-path: use the user's Instagram web session first to unlock age-restricted & followed posts
    if (hasAuth && webSession && shortcode && timeLeft() > 1000 && !sawRateLimit) {
      const skipStaleAuth = Boolean(webSession.needsReconnect && !skipCache);
      if (skipStaleAuth) {
        sawAuthError = webSession.lastErrorCode || 'session_expired';
      } else {
        const infoDone = await runMediaInfoApi();
        if (infoDone && bestPayload?.success) {
          return cacheAndReturn(bestPayload);
        }
        if (!sawRateLimit && !sawAuthError && !isPayloadComplete(bestPayload) && timeLeft() > 1200) {
          const legacyDone = await runAuthLegacyJsonApi();
          if (legacyDone && bestPayload?.success) {
            return cacheAndReturn(bestPayload);
          }
        }
        if (!sawRateLimit && !sawAuthError && !isPayloadComplete(bestPayload) && timeLeft() > 1200) {
          const gqlDone = await runPersistedGraphQl(3);
          if (gqlDone && bestPayload?.success) {
            return cacheAndReturn(bestPayload);
          }
        }
        if (!sawRateLimit && !sawAuthError && !isPayloadComplete(bestPayload) && timeLeft() > 1000) {
          const htmlAuthDone = await runAuthenticatedHtmlFetch();
          if (htmlAuthDone && bestPayload?.success) {
            return cacheAndReturn(bestPayload);
          }
        }
        if (!sawRateLimit && !sawAuthError && !isPayloadComplete(bestPayload) && timeLeft() > 1000) {
          const embedAuthDone = await runAuthenticatedEmbedFetch();
          if (embedAuthDone && bestPayload?.success) {
            return cacheAndReturn(bestPayload);
          }
        }
      }
      if (bestPayload?.success) {
        return cacheAndReturn(bestPayload);
      }
      if (sawAuthError === 'checkpoint_required' || sawAuthError === 'session_expired') {
        return cacheAndReturn({
          success: false,
          statusType: 'private_or_login',
          shortcode,
          canonicalUrl,
          usedAuth: true,
          authErrorCode: sawAuthError,
          message:
            sawAuthError === 'checkpoint_required'
              ? 'Instagram asked for a security checkpoint on your session. Approve it in the Instagram app or refresh your sessionid cookie in Settings → Instagram Account.'
              : 'Your Instagram session expired. Sign in again or paste a fresh sessionid cookie in Settings → Instagram Account.',
        });
      }
    }

    // Adaptive routing: if embed has repeatedly returned Polaris shells while GraphQL succeeded, try GraphQL first
    if (shortcode && shouldPreferGraphQlFirst() && timeLeft() > 1000) {
      const gqlDone = await runPersistedGraphQl(2);
      if (gqlDone && bestPayload?.success) {
        return cacheAndReturn(bestPayload);
      }
    }

    // Reel fast-path: Instagram now serves xig_polaris_media (with real 720p progressive MP4 video_versions)
    // to Googlebot on /reel/{code}/ while returning empty Polaris shells on /embed/captioned/.
    if (isReel && shortcode && timeLeft() > 1200 && !sawRateLimit) {
      const gotFullReel = await runPublicHtmlCrawler([2]);
      if (gotFullReel && bestPayload?.success) {
        return cacheAndReturn(bestPayload);
      }
    }

    // Strategy 1: Adaptive single-request fast path on /embed/captioned/
    if (shortcode && timeLeft() > 700 && !sawRateLimit) {
      const primaryCandidate = isReel
        ? `https://www.instagram.com/reel/${shortcode}/embed/captioned/`
        : `https://www.instagram.com/p/${shortcode}/embed/captioned/`;
      const alternateTypeCandidate = isReel
        ? `https://www.instagram.com/p/${shortcode}/embed/captioned/`
        : `https://www.instagram.com/reel/${shortcode}/embed/captioned/`;
      const secondaryCandidate = isReel
        ? `https://www.instagram.com/reel/${shortcode}/embed/`
        : `https://www.instagram.com/p/${shortcode}/embed/`;

      const fetchEmbedCandidate = async (
        urlStr: string,
        uaIdx: number,
        timeoutMs: number
      ): Promise<{
        payload: ParsedPostPayload | null;
        shell: boolean;
        broken: boolean;
        rateLimited: boolean;
        httpStatus?: number;
        retryAfterMs?: number;
      }> => {
        const ua = EMBED_USER_AGENTS[uaIdx] || EMBED_USER_AGENTS[0];
        await acquireUpstreamSlot('embed');
        try {
          const res = await fetchWithSafeRedirects(
            new URL(urlStr),
            makeHeaders(ua),
            'instagram',
            timeoutMs
          );
          lastHttpStatus = res.status;
          captureAnonTokensFromHeaders(res.headers);
          if (res.status === 429) {
            const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
            recordServerSignal('rate_limit', retryAfterMs);
            recordStrategyOutcome('embed', 'fail');
            return {
              payload: {
                success: false,
                statusType: 'rate_limited',
                shortcode,
                canonicalUrl,
                retryAfterMs,
                message: 'Instagram temporarily paused requests. Retrying automatically shortly.',
              },
              shell: false,
              broken: false,
              rateLimited: true,
              httpStatus: res.status,
              retryAfterMs,
            };
          }
          if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get('location') || '';
            try {
              if (loc && isLoginOrChallengePath(new URL(loc, urlStr).pathname)) {
                sawConfirmedLoginRedirect = true;
              }
            } catch {
              // ignore
            }
            recordStrategyOutcome('embed', 'fail');
            return {
              payload: {
                success: false,
                statusType: 'private_or_login',
                shortcode,
                canonicalUrl,
                message: 'Private or login-only on Instagram. Your bookmark is still saved.',
              },
              shell: false,
              broken: false,
              rateLimited: false,
              httpStatus: res.status,
            };
          }
          if (res.ok) {
            const html = await readHtmlWithEarlyExit(res);
            captureAnonTokensFromHtml(html);
            if (isPolarisShellHtml(html)) {
              recordUaOutcome(uaIdx, 'shell');
              recordStrategyOutcome('embed', 'shell');
              recordServerSignal('shell');
              return { payload: null, shell: true, broken: false, rateLimited: false, httpStatus: res.status };
            }
            const broken = isEmbedBrokenHtml(html);
            const payload = parseEmbedHtml(html, shortcode, canonicalUrl, isReel);
            if (payload?.success) {
              recordUaOutcome(uaIdx, 'ok');
              recordStrategyOutcome('embed', 'ok');
              recordServerSignal('ok');
            } else {
              recordUaOutcome(uaIdx, 'fail');
              recordStrategyOutcome('embed', 'fail');
            }
            return { payload, shell: false, broken, rateLimited: false, httpStatus: res.status };
          }
          recordUaOutcome(uaIdx, 'fail');
          recordStrategyOutcome('embed', 'fail');
          return { payload: null, shell: false, broken: false, rateLimited: false, httpStatus: res.status };
        } finally {
          releaseUpstreamSlot('embed');
        }
      };

      const uaOrder = getPreferredUaOrder();
      const firstUaIdx = uaOrder[0];
      const shellUasThisFetch = new Set<number>();

      // Hedged request racing: start /embed/captioned/ immediately; if it hasn't settled within
      // OEMBED_HEDGE_DELAY_MS (850ms), start /api/v1/oembed/ in parallel on its own semaphore!
      let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
      let hedgePromise: Promise<'ok' | 'not_found' | 'rate_limited' | 'age_restricted' | 'miss'> | null = null;
      try {
        const firstTimeout = Math.min(FETCH_CONFIG.EMBED_FIRST_TIMEOUT_MS, Math.max(900, timeLeft() - 600));
        hedgeTimer = setTimeout(() => {
          if (!sawRateLimit && timeLeft() > 1000) {
            hedgePromise = runOEmbedApi();
          }
        }, FETCH_CONFIG.OEMBED_HEDGE_DELAY_MS);
        const first = await fetchEmbedCandidate(primaryCandidate, firstUaIdx, firstTimeout);
        if (hedgeTimer) {
          clearTimeout(hedgeTimer);
          hedgeTimer = null;
        }
        if (first.rateLimited) sawRateLimit = true;
        if (first.shell) {
          sawPolarisShell = true;
          shellUasThisFetch.add(firstUaIdx);
        }
        if (first.broken) sawBrokenEmbed = true;
        if (first.payload?.statusType === 'not_found') sawConfirmedNotFound = true;
        recordResult(first.payload, EMBED_UA_LABELS[firstUaIdx], primaryCandidate);
      } catch {
        if (hedgeTimer) {
          clearTimeout(hedgeTimer);
          hedgeTimer = null;
        }
        // Proceed to targeted fallback
      }

      if (isPayloadComplete(bestPayload)) {
        return cacheAndReturn(bestPayload!);
      }

      // If /embed/captioned/ hit a shell, returned only a cropped/low-res image, or partial metadata,
      // jump straight to Googlebot HTML (often yields full original-res media & MP4s in a single shot).
      if (
        !sawRateLimit &&
        !sawAgeRestricted &&
        !triedHtmlUas.has(2) &&
        timeLeft() > 1400 &&
        (sawPolarisShell || (bestPayload?.success && isLowResOrCroppedPayload(bestPayload)))
      ) {
        const htmlUpgradeDone = await runPublicHtmlCrawler([2]);
        if (htmlUpgradeDone && bestPayload?.success) {
          return cacheAndReturn(bestPayload);
        }
      }

      // Fast live fallback: /api/v1/oembed/ (reuse hedged flight if already running!)
      if (!sawRateLimit && !bestPayload?.success && timeLeft() > 1000) {
        const oembedOutcome = hedgePromise ? await hedgePromise : await runOEmbedApi();
        if (oembedOutcome === 'age_restricted' && ageRestrictedPayload && !bestPayload?.success) {
          // Account-level age/region gating cannot be bypassed anonymously; short-circuit immediately to save rate-limit budget.
          return cacheAndReturn(ageRestrictedPayload);
        }
        if (oembedOutcome === 'ok' && isPayloadComplete(bestPayload)) {
          return cacheAndReturn(bestPayload!);
        }
      }

      // Targeted embed fallback cascade using adaptive UA order + /p/ <-> /reel/ swap
      // (runs when embed failed, returned a shell, or returned incomplete/low-res media metadata)
      if (!sawRateLimit && !sawAgeRestricted && (!bestPayload?.success || sawPolarisShell || !isPayloadComplete(bestPayload))) {
        const rawFallbacks: { url: string; uaIdx: number }[] = sawBrokenEmbed
          ? [
              { url: alternateTypeCandidate, uaIdx: uaOrder[1] ?? 1 },
              { url: secondaryCandidate, uaIdx: uaOrder[2] ?? 2 },
            ]
          : [
              { url: alternateTypeCandidate, uaIdx: firstUaIdx },
              { url: secondaryCandidate, uaIdx: uaOrder[1] ?? 1 },
              { url: primaryCandidate, uaIdx: uaOrder[1] ?? 1 },
              { url: secondaryCandidate, uaIdx: uaOrder[2] ?? 2 },
            ];
        const seenStep = new Set<string>([`${primaryCandidate}|${firstUaIdx}`]);
        const fallbacks = rawFallbacks.filter(step => {
          if (shellUasThisFetch.has(step.uaIdx)) return false;
          const key = `${step.url}|${step.uaIdx}`;
          if (seenStep.has(key)) return false;
          seenStep.add(key);
          return true;
        });

        for (const step of fallbacks) {
          if (timeLeft() < 1000) break;
          if (shellUasThisFetch.has(step.uaIdx)) continue;
          try {
            const retryTimeout = Math.min(2800, Math.max(800, timeLeft() - 400));
            const res = await fetchEmbedCandidate(step.url, step.uaIdx, retryTimeout);
            if (res.rateLimited) {
              sawRateLimit = true;
              recordResult(res.payload, EMBED_UA_LABELS[step.uaIdx], step.url);
              break;
            }
            if (res.shell) {
              shellUasThisFetch.add(step.uaIdx);
              continue;
            }
            if (res.broken && !res.payload?.success) sawBrokenEmbed = true;
            recordResult(res.payload, EMBED_UA_LABELS[step.uaIdx], step.url);
            if (isPayloadComplete(bestPayload)) {
              return cacheAndReturn(bestPayload!);
            }
          } catch {
            // Continue to next fallback
          }
        }
      }

      // Only probe GraphQL when we actually have anonymous session tokens or GraphQL has previously succeeded
      const hasAnonTokens = Boolean(getActiveAnonTokens().csrfToken || getActiveAnonTokens().lsdToken);
      if (
        !sawRateLimit &&
        !isPayloadComplete(bestPayload) &&
        timeLeft() > 1400 &&
        (hasAnonTokens || strategyHealthStats.graphql.ok > 0)
      ) {
        const gqlDone = await runPersistedGraphQl(1);
        if (gqlDone && bestPayload?.success) {
          return cacheAndReturn(bestPayload);
        }
      }

      // Try /api/v1/media/{mediaId}/info/ if still incomplete and not rate-limited
      if (!sawRateLimit && !isPayloadComplete(bestPayload) && timeLeft() > 1200) {
        const infoDone = await runMediaInfoApi();
        if (infoDone && bestPayload?.success) {
          return cacheAndReturn(bestPayload);
        }
      }

      if (bestPayload?.success && isPayloadComplete(bestPayload)) {
        return cacheAndReturn(bestPayload);
      } else if (!bestPayload?.success && sawRateLimit && fallbackNegative) {
        const finalNeg = attachDiagnostic(fallbackNegative);
        if (!hasAuth) setCachedPost(canonicalUrl, finalNeg);
        return finalNeg;
      }
    }

    // Strategy 2: Public Post HTML (Googlebot first for full xig_polaris_media MP4s, then facebookexternalhit)
    if (timeLeft() > 900 && !sawRateLimit && !sawAgeRestricted && !isPayloadComplete(bestPayload)) {
      const htmlDone = await runPublicHtmlCrawler([2, 1]);
      if (htmlDone && bestPayload?.success) {
        return cacheAndReturn(bestPayload);
      }
      if (!bestPayload?.success && sawRateLimit && fallbackNegative) {
        const finalNeg = attachDiagnostic(fallbackNegative);
        if (!hasAuth) setCachedPost(canonicalUrl, finalNeg);
        return finalNeg;
      }

      // Cross-verify HTML 404 via /api/v1/oembed/ before committing a permanent not_found status
      if (confirmedHtmlNotFound && !bestPayload?.success && !oembedAttempted && timeLeft() > 900) {
        const verified = await runOEmbedApi();
        if (verified === 'age_restricted' && ageRestrictedPayload && !bestPayload?.success) {
          return cacheAndReturn(ageRestrictedPayload);
        }
        if (verified === 'ok' && bestPayload?.success) {
          return cacheAndReturn(bestPayload);
        }
      }
      if ((confirmedHtmlNotFound || sawConfirmedNotFound) && !bestPayload?.success) {
        const notFound = attachDiagnostic({
          success: false,
          statusType: 'not_found',
          shortcode,
          canonicalUrl,
          message: 'Unavailable on Instagram web — it may be deleted, archived, or only viewable in the Instagram app.',
        });
        if (!hasAuth) setCachedPost(canonicalUrl, notFound);
        return notFound;
      }
    }

    if (bestPayload?.success) {
      return cacheAndReturn(bestPayload);
    }

    if (sawAgeRestricted && ageRestrictedPayload) {
      return cacheAndReturn(ageRestrictedPayload);
    }

    if (sawConfirmedNotFound) {
      const notFound = attachDiagnostic({
        success: false,
        statusType: 'not_found',
        shortcode,
        canonicalUrl,
        ...(hasAuth ? { usedAuth: true } : {}),
        message: 'Unavailable on Instagram web — it may be deleted, archived, or only viewable in the Instagram app.',
      });
      if (!hasAuth) setCachedPost(canonicalUrl, notFound);
      return notFound;
    }

    if (sawRateLimit) {
      const rateLimited = attachDiagnostic({
        success: false,
        statusType: 'rate_limited',
        shortcode,
        canonicalUrl,
        ...(hasAuth ? { usedAuth: true, authErrorCode: 'rate_limited' as const } : {}),
        message: 'Instagram temporarily paused requests. Retrying automatically shortly.',
      });
      if (!hasAuth) setCachedPost(canonicalUrl, rateLimited);
      return rateLimited;
    }

    // Only classify as private_or_login when Instagram actually redirected to login or blocked embed directly.
    // Otherwise return transient so the client retries instead of permanently marking a public post unavailable!
    if (sawConfirmedLoginRedirect || sawBrokenEmbed || (hasAuth && sawEndpointLoginRequired)) {
      const unavailable = attachDiagnostic({
        success: false,
        statusType: 'private_or_login',
        shortcode,
        canonicalUrl,
        ...(hasAuth ? { usedAuth: true, ...(sawAuthError ? { authErrorCode: sawAuthError } : {}) } : {}),
        message:
          hasAuth && sawEndpointLoginRequired && !sawAuthError
            ? 'Instagram restricted this post even with your signed-in session (your account may not meet the age requirement, follow this private account, or Instagram may need a fresh sessionid cookie).'
            : sawBrokenEmbed
            ? 'Instagram blocked embedded preview for this post (embedding may be off or login required). Open on Instagram to view.'
            : 'Private or login-only on Instagram. Your bookmark is still saved.',
      });
      if (!hasAuth) setCachedPost(canonicalUrl, unavailable);
      return unavailable;
    }

    return attachDiagnostic({
      success: false,
      statusType: 'transient',
      shortcode,
      canonicalUrl,
      ...(hasAuth ? { usedAuth: true, ...(sawAuthError ? { authErrorCode: sawAuthError } : {}) } : {}),
      message: 'Instagram did not return a preview in time — retrying automatically.',
    });
  };

  if (hasAuth && webSession) {
    const authDedupeKey = `${initialScKey || initialInfo.canonicalUrl}:${skipCache ? 'fresh' : 'std'}`;
    return runWithWebSessionThrottle(webSession.id, authDedupeKey, runFetch);
  }

  if (skipCache) {
    return runFetch();
  }

  const flight = runFetch().finally(() => {
    inFlightPostFetches.delete(initialInfo.canonicalUrl);
    if (initialScKey) inFlightPostFetches.delete(initialScKey);
  });
  inFlightPostFetches.set(initialInfo.canonicalUrl, flight);
  if (initialScKey) inFlightPostFetches.set(initialScKey, flight);
  return flight;
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  // CRITICAL: Nginx terminates TLS and forwards X-Forwarded-Proto: https.
  app.set('trust proxy', 1);
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        const appUrl = process.env['APP_URL'];
        try {
          const originHost = new URL(origin).host.toLowerCase();
          if (appUrl && new URL(appUrl).host.toLowerCase() === originHost) {
            return callback(null, true);
          }
          if (originHost === 'localhost:3000' || originHost === '127.0.0.1:3000') {
            return callback(null, true);
          }
        } catch {
          return callback(null, false);
        }
        return callback(null, false);
      },
      credentials: true,
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '10mb' }));

  const OAUTH_SESSION_COOKIE_OPTIONS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/',
  };

  const OAUTH_STATE_COOKIE_OPTIONS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/auth/callback',
  };

  const IG_OAUTH_AUTHORIZE_URL = 'https://www.instagram.com/oauth/authorize';
  const IG_OAUTH_TOKEN_URL = 'https://api.instagram.com/oauth/access_token';
  const IG_GRAPH_BASE_URL = 'https://graph.instagram.com/v22.0';
  const IG_OAUTH_SCOPE = 'instagram_business_basic';

  app.get('/api/auth/instagram/status', (req, res) => {
    const sid = typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string'
      ? req.cookies[SESSION_COOKIE_NAME]
      : undefined;
    const session = getInstagramSession(sid);
    res.json({
      configured: isInstagramOAuthConfigured(),
      connected: Boolean(session),
      redirectUri: getInstagramRedirectUri('/auth/callback'),
      ...(session
        ? {
            user: session.user,
            expiresAt: session.expiresAt,
          }
        : {}),
    });
  });

  // Instagram Web Session Login (password, 2FA, or sessionid cookie fallback)
  // Credentials are never stored or logged; only the resulting session cookie jar is kept in server memory.
  app.get('/api/auth/instagram-web/status', (req, res) => {
    const session = getWebSessionFromRequest(req);
    res.json(getPublicSessionInfo(session));
  });

  app.post('/api/auth/instagram-web/login', async (req, res) => {
    if (!isAllowedWebOrigin(req)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const rate = checkLoginRateLimit(req.ip || 'unknown', 'login');
    if (!rate.allowed) {
      if (rate.retryAfterSec) res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: `Too many login attempts. Please wait ${rate.retryAfterSec || 60} seconds and try again.`,
      });
      return;
    }
    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!username.trim() || !password) {
      res.status(400).json({ error: 'Please enter both your Instagram username/ID and password.' });
      return;
    }

    const result = await loginInstagramWithPassword(username, password);
    if (result.status === 'authenticated') {
      const prev = getWebSessionFromRequest(req);
      if (prev) deleteWebSessionById(prev.id);
      setWebSessionCookie(res, result.session.id);
      res.json(getPublicSessionInfo(result.session));
      return;
    }
    if (result.status === 'two_factor_required') {
      res.status(200).json({
        connected: false,
        twoFactorRequired: true,
        challengeId: result.challengeId,
        username: result.username,
        obfuscatedPhone: result.obfuscatedPhone,
        totpRequired: result.totpRequired,
        smsRequired: result.smsRequired,
        message: result.message,
      });
      return;
    }
    if (result.status === 'checkpoint_required') {
      res.status(403).json({
        connected: false,
        checkpointRequired: true,
        ...(result.checkpointUrl ? { checkpointUrl: result.checkpointUrl } : {}),
        error: result.message,
      });
      return;
    }
    res.status(result.httpStatus).json({
      connected: false,
      rateLimited: result.code === 'rate_limited',
      error: result.message,
    });
  });

  app.post('/api/auth/instagram-web/two-factor', async (req, res) => {
    if (!isAllowedWebOrigin(req)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const rate = checkLoginRateLimit(req.ip || 'unknown', 'two_factor');
    if (!rate.allowed) {
      if (rate.retryAfterSec) res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: `Too many verification attempts. Please wait ${rate.retryAfterSec || 60} seconds.`,
      });
      return;
    }
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const rawMethod = typeof req.body?.method === 'string' ? req.body.method : '';
    const methodOrRecovery: TwoFactorMethod | boolean =
      rawMethod === 'totp' || rawMethod === 'sms' || rawMethod === 'recovery'
        ? rawMethod
        : Boolean(req.body?.useRecovery);

    const result = await verifyInstagramTwoFactor(challengeId, code, methodOrRecovery);
    if (result.status === 'authenticated') {
      const prev = getWebSessionFromRequest(req);
      if (prev) deleteWebSessionById(prev.id);
      setWebSessionCookie(res, result.session.id);
      res.json(getPublicSessionInfo(result.session));
      return;
    }
    if (result.status === 'checkpoint_required') {
      res.status(403).json({
        connected: false,
        checkpointRequired: true,
        ...(result.checkpointUrl ? { checkpointUrl: result.checkpointUrl } : {}),
        error: result.message,
      });
      return;
    }
    res.status(result.status === 'error' ? result.httpStatus : 401).json({
      connected: false,
      error: result.status === 'error' ? result.message : 'Verification failed.',
    });
  });

  app.post('/api/auth/instagram-web/cookie-login', async (req, res) => {
    if (!isAllowedWebOrigin(req)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const rate = checkLoginRateLimit(req.ip || 'unknown', 'login');
    if (!rate.allowed) {
      if (rate.retryAfterSec) res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: `Too many attempts. Please wait ${rate.retryAfterSec || 60} seconds.`,
      });
      return;
    }
    const rawCookie = typeof req.body?.cookie === 'string' ? req.body.cookie : '';
    if (!rawCookie.trim()) {
      res.status(400).json({ error: 'Please paste your Instagram sessionid cookie.' });
      return;
    }
    const result = await loginInstagramWithCookies(rawCookie);
    if (result.status === 'authenticated') {
      const prev = getWebSessionFromRequest(req);
      if (prev) deleteWebSessionById(prev.id);
      setWebSessionCookie(res, result.session.id);
      res.json(getPublicSessionInfo(result.session));
      return;
    }
    if (result.status === 'checkpoint_required') {
      res.status(403).json({
        connected: false,
        checkpointRequired: true,
        error: result.message,
      });
      return;
    }
    res.status(result.status === 'error' ? result.httpStatus : 401).json({
      connected: false,
      error: result.status === 'error' ? result.message : 'Could not verify session cookie.',
    });
  });

  app.post('/api/auth/instagram-web/verify', async (req, res) => {
    if (!isAllowedWebOrigin(req)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const rate = checkLoginRateLimit(req.ip || 'unknown', 'verify');
    if (!rate.allowed) {
      if (rate.retryAfterSec) res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: `Too many checks. Please wait ${rate.retryAfterSec || 60} seconds.`,
      });
      return;
    }
    const session = getWebSessionFromRequest(req);
    if (!session) {
      res.json({ connected: false, valid: false });
      return;
    }
    const check = await refreshWebSessionHealth(session);
    res.json({
      ...getPublicSessionInfo(session),
      valid: check.valid,
      ...(check.reason ? { reason: check.reason } : {}),
    });
  });

  app.post('/api/auth/instagram-web/logout', (req, res) => {
    if (!isAllowedWebOrigin(req)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const sid = typeof req.cookies?.[IG_WEB_SESSION_COOKIE] === 'string'
      ? req.cookies[IG_WEB_SESSION_COOKIE]
      : undefined;
    deleteWebSessionById(sid);
    clearWebSessionCookie(res);
    res.json({ ok: true, connected: false });
  });

  app.get('/api/auth/instagram/url', (_req, res) => {
    const clientId = process.env['INSTAGRAM_CLIENT_ID']?.trim();
    const clientSecret = process.env['INSTAGRAM_CLIENT_SECRET']?.trim();
    if (!clientId || !clientSecret) {
      res.status(400).json({
        configured: false,
        redirectUri: getInstagramRedirectUri('/auth/callback'),
        error: 'INSTAGRAM_CLIENT_ID and INSTAGRAM_CLIENT_SECRET are not configured in Settings > Secrets.',
      });
      return;
    }

    const { state, nonce } = createOAuthState();
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...OAUTH_STATE_COOKIE_OPTIONS,
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getInstagramRedirectUri('/auth/callback'),
      response_type: 'code',
      scope: IG_OAUTH_SCOPE,
      state,
    });

    res.json({
      configured: true,
      url: `${IG_OAUTH_AUTHORIZE_URL}?${params.toString()}`,
      redirectUri: getInstagramRedirectUri('/auth/callback'),
    });
  });

  // Register both with and without trailing slash per AI Studio proxy guidance
  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const error = typeof req.query['error_description'] === 'string'
      ? req.query['error_description']
      : typeof req.query['error'] === 'string'
      ? req.query['error']
      : undefined;
    const rawCode = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = typeof req.cookies?.[STATE_COOKIE_NAME] === 'string'
      ? req.cookies[STATE_COOKIE_NAME]
      : undefined;

    res.clearCookie(STATE_COOKIE_NAME, OAUTH_STATE_COOKIE_OPTIONS);

    if (error || !rawCode || !consumeOAuthState(state, stateNonce)) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, error || 'Invalid or expired sign-in state.'));
      return;
    }

    const clientId = process.env['INSTAGRAM_CLIENT_ID']?.trim();
    const clientSecret = process.env['INSTAGRAM_CLIENT_SECRET']?.trim();
    if (!clientId || !clientSecret) {
      res
        .status(500)
        .type('html')
        .send(renderOAuthCallbackHtml(false, 'Instagram OAuth credentials are missing on the server.'));
      return;
    }

    const code = sanitizeInstagramAuthCode(rawCode);
    const redirectUri = getInstagramRedirectUri('/auth/callback');

    try {
      const tokenResp = await fetch(IG_OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
          code,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      const tokenText = await tokenResp.text();
      let tokenData: { access_token?: string; user_id?: string | number; error_message?: string } = {};
      try {
        tokenData = JSON.parse(tokenText);
      } catch {
        throw new Error('Instagram returned an unexpected token response.');
      }

      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_message || 'Instagram token exchange failed.');
      }

      let finalAccessToken = tokenData.access_token;
      let sessionTtlMs = 60 * 60 * 1000;

      // Upgrade short-lived (1h) token to long-lived (60d) token when possible
      try {
        const exchangeUrl = new URL('https://graph.instagram.com/access_token');
        exchangeUrl.searchParams.set('grant_type', 'ig_exchange_token');
        exchangeUrl.searchParams.set('client_secret', clientSecret);
        exchangeUrl.searchParams.set('access_token', tokenData.access_token);
        const longResp = await fetch(exchangeUrl.toString(), {
          signal: AbortSignal.timeout(8_000),
        });
        if (longResp.ok) {
          const longData = (await longResp.json()) as {
            access_token?: string;
            expires_in?: number;
          };
          if (longData.access_token) {
            finalAccessToken = longData.access_token;
            if (typeof longData.expires_in === 'number' && longData.expires_in > 0) {
              sessionTtlMs = longData.expires_in * 1000;
            } else {
              sessionTtlMs = 60 * 24 * 60 * 60 * 1000;
            }
          }
        }
      } catch {
        // Keep short-lived token if long-lived exchange fails
      }

      // Fetch authenticated user's profile info
      let userProfile = {
        id: String(tokenData.user_id || 'me'),
        username: 'instagram_user',
        accountType: undefined as string | undefined,
        mediaCount: undefined as number | undefined,
      };
      try {
        const meUrl = new URL(`${IG_GRAPH_BASE_URL}/me`);
        meUrl.searchParams.set('fields', 'id,username,account_type,media_count');
        meUrl.searchParams.set('access_token', finalAccessToken);
        const meResp = await fetch(meUrl.toString(), {
          signal: AbortSignal.timeout(8_000),
        });
        if (meResp.ok) {
          const me = (await meResp.json()) as {
            id?: string;
            username?: string;
            account_type?: string;
            media_count?: number;
          };
          userProfile = {
            id: me.id ? String(me.id) : userProfile.id,
            username: me.username ? String(me.username).replace(/^@/, '') : userProfile.username,
            accountType: me.account_type ? String(me.account_type) : undefined,
            mediaCount: typeof me.media_count === 'number' ? me.media_count : undefined,
          };
        }
      } catch {
        // Profile metadata is optional; proceed with session creation
      }

      const sessionId = crypto.randomBytes(32).toString('hex');
      saveInstagramSession(sessionId, finalAccessToken, userProfile, sessionTtlMs);
      res.cookie(SESSION_COOKIE_NAME, sessionId, {
        ...OAUTH_SESSION_COOKIE_OPTIONS,
        maxAge: sessionTtlMs,
      });
      res.type('html').send(renderOAuthCallbackHtml(true));
    } catch (err: any) {
      console.error('Instagram OAuth callback error:', err?.message || err);
      // Avoid 502/503/504 because AI Studio's Nginx proxy intercepts them with warmup.html
      res
        .status(500)
        .type('html')
        .send(renderOAuthCallbackHtml(false, err?.message || 'Instagram token exchange failed.'));
    }
  });

  app.post('/api/auth/instagram/logout', (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const sid = typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string'
      ? req.cookies[SESSION_COOKIE_NAME]
      : undefined;
    deleteInstagramSession(sid);
    res.clearCookie(SESSION_COOKIE_NAME, OAUTH_SESSION_COOKIE_OPTIONS);
    res.json({ ok: true });
  });

  app.post('/api/auth/instagram/import-media', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const sid = typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string'
      ? req.cookies[SESSION_COOKIE_NAME]
      : undefined;
    const session = getInstagramSession(sid);
    if (!session) {
      res.status(401).json({ error: 'Not connected to Instagram.' });
      return;
    }

    try {
      const collected: {
        id: string;
        permalink: string;
        mediaType: 'image' | 'video' | 'carousel';
        mediaUrl?: string;
        thumbnailUrl?: string;
        slides?: { url: string; type: 'image' | 'video' }[];
        caption: string;
        username: string;
        timestampMs?: number;
      }[] = [];

      let nextUrl: string | null = (() => {
        const u = new URL(`${IG_GRAPH_BASE_URL}/me/media`);
        u.searchParams.set(
          'fields',
          'id,caption,media_type,media_url,permalink,thumbnail_url,timestamp,username,children{id,media_type,media_url,thumbnail_url}'
        );
        u.searchParams.set('limit', '50');
        u.searchParams.set('access_token', session.accessToken);
        return u.toString();
      })();

      let pages = 0;
      const MAX_PAGES = 2; // Cap at 100 items per sync

      while (nextUrl && pages < MAX_PAGES) {
        pages += 1;
        const parsedNext = new URL(nextUrl);
        if (parsedNext.hostname !== 'graph.instagram.com' || parsedNext.protocol !== 'https:') {
          break;
        }
        const mediaResp = await fetch(parsedNext.toString(), {
          signal: AbortSignal.timeout(12_000),
        });
        if (mediaResp.status === 401) {
          deleteInstagramSession(sid);
          res.clearCookie(SESSION_COOKIE_NAME, OAUTH_SESSION_COOKIE_OPTIONS);
          res.status(401).json({ error: 'Instagram session expired. Please reconnect.' });
          return;
        }
        if (!mediaResp.ok) {
          throw new Error('Instagram Graph API could not return media.');
        }

        const payload = (await mediaResp.json()) as {
          data?: any[];
          paging?: { next?: string };
        };

        const rows = Array.isArray(payload.data) ? payload.data : [];
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const permalink =
            typeof row.permalink === 'string' && validateAllowedUrl(row.permalink, 'instagram')
              ? row.permalink
              : undefined;
          if (!permalink) continue;

          const rawType = String(row.media_type || '').toUpperCase();
          const mediaType: 'image' | 'video' | 'carousel' =
            rawType === 'CAROUSEL_ALBUM'
              ? 'carousel'
              : rawType === 'VIDEO'
              ? 'video'
              : 'image';

          const safeMediaUrl =
            typeof row.media_url === 'string' && validateAllowedUrl(row.media_url, 'proxy')
              ? row.media_url
              : undefined;
          const safeThumbUrl =
            typeof row.thumbnail_url === 'string' && validateAllowedUrl(row.thumbnail_url, 'proxy')
              ? row.thumbnail_url
              : mediaType === 'image'
              ? safeMediaUrl
              : undefined;

          const slides: { url: string; type: 'image' | 'video' }[] = [];
          if (mediaType === 'carousel' && Array.isArray(row.children?.data)) {
            for (const child of row.children.data) {
              const childUrl =
                typeof child?.media_url === 'string' && validateAllowedUrl(child.media_url, 'proxy')
                  ? child.media_url
                  : typeof child?.thumbnail_url === 'string' &&
                    validateAllowedUrl(child.thumbnail_url, 'proxy')
                  ? child.thumbnail_url
                  : undefined;
              if (!childUrl) continue;
              const childType = String(child?.media_type || '').toUpperCase() === 'VIDEO'
                ? 'video'
                : 'image';
              slides.push({ url: childUrl, type: childType });
            }
          }

          const timestampMs =
            typeof row.timestamp === 'string' && !Number.isNaN(Date.parse(row.timestamp))
              ? Date.parse(row.timestamp)
              : undefined;

          collected.push({
            id: String(row.id || ''),
            permalink,
            mediaType,
            mediaUrl: safeMediaUrl || (slides[0]?.url ?? undefined),
            thumbnailUrl: safeThumbUrl || (slides.find(s => s.type === 'image')?.url ?? slides[0]?.url),
            slides: slides.length > 0 ? slides : undefined,
            caption: typeof row.caption === 'string' ? row.caption.slice(0, 10000) : '',
            username:
              typeof row.username === 'string' && row.username.trim()
                ? row.username.trim().replace(/^@/, '')
                : session.user.username,
            timestampMs,
          });
        }

        nextUrl =
          typeof payload.paging?.next === 'string' ? payload.paging.next : null;
      }

      res.json({
        items: collected,
        username: session.user.username,
        hasMore: Boolean(nextUrl),
      });
    } catch (err: any) {
      console.error('Instagram media import error:', err?.message || err);
      res.status(500).json({ error: err?.message || 'Failed to sync media from Instagram.' });
    }
  });

  process.on('unhandledRejection', (reason) => {
    console.warn('Unhandled Rejection:', reason);
  });
  process.on('uncaughtException', (err) => {
    console.warn('Uncaught Exception:', err);
  });

  const thumbnailsDir = path.join(__dirname, 'thumbnails');
  if (!fs.existsSync(thumbnailsDir)) {
    fs.mkdirSync(thumbnailsDir, { recursive: true });
  }
  app.use('/thumbnails', express.static(thumbnailsDir));

  // Hardened Streaming Media Proxy with redirect validation, Range/206, conditional headers,
  // in-flight coalescing for non-Range images, and magic-bytes validation.
  app.get('/api/proxy-image', async (req, res) => {
    const rawUrl = req.query.url as string;
    if (!rawUrl) {
      return res.status(400).send('Missing url parameter');
    }

    const safeUrl = validateAllowedUrl(rawUrl, 'proxy');
    if (!safeUrl) {
      return res.status(400).send('URL is not an allowed HTTPS Instagram media origin');
    }

    const cacheKey = safeUrl.toString();
    const shouldDownload = req.query.download === '1';
    const rawDownloadName = typeof req.query.filename === 'string' ? req.query.filename : '';
    const safeDownloadName = rawDownloadName
      .replace(/[^A-Za-z0-9._-]/g, '_')
      .replace(/^\.+/, '')
      .slice(0, 120) || 'instagram-media';
    const setDownloadHeader = () => {
      if (shouldDownload) {
        res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
      }
    };
    const rangeHeader = typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/.test(req.headers.range.trim())
      ? req.headers.range.trim()
      : undefined;
    const ifNoneMatch = typeof req.headers['if-none-match'] === 'string' ? req.headers['if-none-match'] : undefined;
    const ifModifiedSince = typeof req.headers['if-modified-since'] === 'string' ? req.headers['if-modified-since'] : undefined;

    // Fast path: serve recently coalesced small image from in-memory LRU
    if (!rangeHeader) {
      const memHit = recentProxyImages.get(cacheKey);
      if (memHit && memHit.expiresAt > Date.now()) {
        if (!shouldDownload && ifNoneMatch && memHit.etag && ifNoneMatch === memHit.etag) {
          return res.status(304).end();
        }
        res.status(200);
        res.setHeader('Content-Type', memHit.contentType);
        res.setHeader('Content-Length', String(memHit.body.length));
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        setDownloadHeader();
        if (memHit.etag) res.setHeader('ETag', memHit.etag);
        if (memHit.lastModified) res.setHeader('Last-Modified', memHit.lastModified);
        return res.end(memHit.body);
      }

      const existingFlight = inFlightProxyBuffers.get(cacheKey);
      if (existingFlight) {
        try {
          const coalesced = await existingFlight;
          if (coalesced && coalesced.body.length > 0) {
            res.status(coalesced.status);
            res.setHeader('Content-Type', coalesced.contentType);
            res.setHeader('Content-Length', String(coalesced.body.length));
            res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
            setDownloadHeader();
            if (coalesced.etag) res.setHeader('ETag', coalesced.etag);
            if (coalesced.lastModified) res.setHeader('Last-Modified', coalesced.lastModified);
            return res.end(coalesced.body);
          }
        } catch {
          // fall through to normal fetch
        }
      }
    }

    const upstreamController = new AbortController();
    const onClientClose = () => {
      if (!res.writableEnded) {
        upstreamController.abort();
      }
    };
    res.on('close', onClientClose);
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const clearIdleTimer = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };
    const armIdleTimer = (onStall?: () => void) => {
      clearIdleTimer();
      idleTimer = setTimeout(() => {
        upstreamController.abort(new DOMException('Upstream media stream stalled', 'TimeoutError'));
        if (onStall) onStall();
      }, FETCH_CONFIG.PROXY_STREAM_IDLE_TIMEOUT_MS);
    };

    try {
      const requestHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,video/*,*/*;q=0.8',
        Referer: '',
      };

      if (rangeHeader) requestHeaders.Range = rangeHeader;
      if (ifNoneMatch) requestHeaders['If-None-Match'] = ifNoneMatch;
      if (ifModifiedSince) requestHeaders['If-Modified-Since'] = ifModifiedSince;

      let response: Response | null = null;
      let lastProxyErr: any = null;
      for (let attempt = 0; attempt <= FETCH_CONFIG.PROXY_UPSTREAM_RETRY_COUNT; attempt++) {
        try {
          const r = await fetchWithSafeRedirects(
            safeUrl,
            requestHeaders,
            'proxy',
            FETCH_CONFIG.PROXY_CONNECT_TIMEOUT_MS,
            upstreamController.signal,
            true
          );
          if ((r.status === 502 || r.status === 503 || r.status === 504) && attempt < FETCH_CONFIG.PROXY_UPSTREAM_RETRY_COUNT) {
            await new Promise(resolve => setTimeout(resolve, 250 + Math.floor(Math.random() * 150)));
            continue;
          }
          response = r;
          break;
        } catch (err: any) {
          lastProxyErr = err;
          if (upstreamController.signal.aborted || attempt >= FETCH_CONFIG.PROXY_UPSTREAM_RETRY_COUNT) {
            throw err;
          }
          await new Promise(resolve => setTimeout(resolve, 250 + Math.floor(Math.random() * 150)));
        }
      }
      if (!response) throw lastProxyErr || new Error('Upstream media failed');

      if (response.status === 304) {
        return res.status(304).end();
      }

      if (!response.ok && response.status !== 206) {
        return res.status(response.status).send('Failed to fetch upstream media');
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      const isOctetStream = !contentType || contentType.includes('application/octet-stream') || contentType.includes('binary/octet-stream');
      // Allow application/octet-stream through so magic-byte sniffing below can verify real JPEG/WebP/MP4 payloads!
      if (!contentType.startsWith('image/') && !contentType.startsWith('video/') && !isOctetStream) {
        return res.status(415).send('Unsupported upstream media content type');
      }

      const declaredLength = Number(response.headers.get('content-length') || '0');
      if (declaredLength > MAX_PROXY_BYTES) {
        return res.status(413).send('Media exceeds maximum proxy transfer size');
      }

      const etag = response.headers.get('etag') || undefined;
      const lastModified = response.headers.get('last-modified') || undefined;

      if (!response.body) {
        return res.end();
      }

      const canCoalesce =
        !shouldDownload &&
        !rangeHeader &&
        contentType.startsWith('image/') &&
        response.status === 200 &&
        declaredLength > 0 &&
        declaredLength <= FETCH_CONFIG.MAX_COALESCED_PROXY_BYTES;

      if (canCoalesce) {
        const bufferPromise = (async () => {
          armIdleTimer();
          try {
            const ab = await response.arrayBuffer();
            const buf = Buffer.from(ab);
            if (buf.length < 16) return null;
            const magic = inspectMediaMagicBytes(buf.subarray(0, 16));
            if (!magic.valid) return null;
            if (recentProxyImages.size > 120) {
              const oldest = recentProxyImages.keys().next().value;
              if (oldest) recentProxyImages.delete(oldest);
            }
            recentProxyImages.set(cacheKey, {
              expiresAt: Date.now() + 60_000,
              contentType: magic.detectedMime || contentType,
              body: buf,
              etag,
              lastModified,
            });
            return {
              status: 200,
              contentType: magic.detectedMime || contentType,
              body: buf,
              etag,
              lastModified,
            };
          } finally {
            clearIdleTimer();
          }
        })();
        inFlightProxyBuffers.set(cacheKey, bufferPromise);
        try {
          const result = await bufferPromise;
          if (!result) {
            return res.status(415).send('Invalid upstream media signature');
          }
          res.status(200);
          res.setHeader('Content-Type', result.contentType);
          res.setHeader('Content-Length', String(result.body.length));
          res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
          setDownloadHeader();
          if (etag) res.setHeader('ETag', etag);
          if (lastModified) res.setHeader('Last-Modified', lastModified);
          return res.end(result.body);
        } finally {
          inFlightProxyBuffers.delete(cacheKey);
        }
      }

      // Streaming path with magic-bytes check on the first chunk, idle watchdog, and backpressure support
      const nodeStream = Readable.fromWeb(response.body as any);
      let streamedBytes = 0;
      let checkedMagic = Boolean(rangeHeader);

      const sendHeaders = (effectiveType: string) => {
        res.status(response.status === 206 ? 206 : 200);
        res.setHeader('Content-Type', effectiveType);
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        setDownloadHeader();
        if (etag) res.setHeader('ETag', etag);
        if (lastModified) res.setHeader('Last-Modified', lastModified);
        const acceptRanges = response.headers.get('accept-ranges');
        if (acceptRanges) {
          res.setHeader('Accept-Ranges', acceptRanges);
        } else if (effectiveType.startsWith('video/')) {
          res.setHeader('Accept-Ranges', 'bytes');
        }
        const contentRange = response.headers.get('content-range');
        if (contentRange) res.setHeader('Content-Range', contentRange);
        if (declaredLength > 0) res.setHeader('Content-Length', String(declaredLength));
      };

      await new Promise<void>((resolveStream) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearIdleTimer();
          resolveStream();
        };

        armIdleTimer(() => {
          nodeStream.destroy(new Error('Upstream media stream stalled'));
        });

        nodeStream.on('data', (chunk: Buffer) => {
          armIdleTimer(() => {
            nodeStream.destroy(new Error('Upstream media stream stalled'));
          });
          streamedBytes += chunk.length;
          if (streamedBytes > MAX_PROXY_BYTES) {
            upstreamController.abort();
            nodeStream.destroy(new Error('Stream exceeded max proxy transfer size'));
            finish();
            return;
          }
          if (!checkedMagic) {
            checkedMagic = true;
            const magic = inspectMediaMagicBytes(chunk.subarray(0, 16));
            if (!magic.valid && chunk.length >= 12) {
              upstreamController.abort();
              nodeStream.destroy(new Error('Invalid media signature'));
              if (!res.headersSent) {
                res.status(415).send('Invalid upstream media signature');
              }
              finish();
              return;
            }
            sendHeaders(magic.detectedMime || contentType);
          }
          if (!res.headersSent) {
            sendHeaders(contentType);
          }
          if (!res.write(chunk) && !res.writableEnded) {
            nodeStream.pause();
            res.once('drain', () => {
              if (!nodeStream.destroyed) nodeStream.resume();
            });
          }
        });

        nodeStream.on('end', () => {
          if (!res.headersSent) sendHeaders(contentType);
          if (!res.writableEnded) res.end();
          finish();
        });

        nodeStream.on('error', () => {
          if (!res.headersSent) {
            res.status(502).send('Error streaming media');
          } else if (!res.writableEnded) {
            res.destroy();
          }
          finish();
        });

        res.once('close', finish);
      });
    } catch (error: any) {
      if (upstreamController.signal.aborted && res.writableEnded) {
        return;
      }
      if (!res.headersSent) {
        const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
        res.status(isTimeout ? 504 : 502).send(isTimeout ? 'Upstream media timed out' : 'Error proxying media');
      }
    } finally {
      clearIdleTimer();
      res.off('close', onClientClose);
    }
  });

  // Unified public post metadata + media resolver (with compatible /api/fetch-thumbnail alias)
  const handleFetchPost = async (req: express.Request, res: express.Response) => {
    const { url, forceRefresh } = req.body || {};
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'Missing url' });
    }

    const safeUrl = validateAllowedUrl(url, 'instagram');
    if (!safeUrl) {
      return res.status(400).json({ error: 'Only public HTTPS Instagram post URLs are supported' });
    }

    try {
      const webSession = getWebSessionFromRequest(req);
      const result = await fetchPublicInstagramPost(safeUrl, Boolean(forceRefresh), webSession);
      if (result.statusType === 'rate_limited') {
        if (result.retryAfterMs) {
          res.setHeader('Retry-After', String(Math.ceil(result.retryAfterMs / 1000)));
        }
        return res.status(429).json(result);
      }
      return res.json(result);
    } catch (err: any) {
      return res.status(502).json({ error: err?.message || 'Upstream request failed' });
    }
  };

  app.post('/api/fetch-post', handleFetchPost);
  app.post('/api/fetch-thumbnail', handleFetchPost);

  // Cached creator profile picture resolver with in-flight deduplication
  interface CreatorAvatarResult {
    success: boolean;
    username: string;
    avatarUrl?: string;
    fullName?: string;
    statusType: 'ok' | 'not_found' | 'rate_limited' | 'error';
  }
  const creatorAvatarCache = new Map<string, { expiresAt: number; result: CreatorAvatarResult }>();
  const creatorAvatarInFlight = new Map<string, Promise<CreatorAvatarResult>>();
  const AVATAR_CACHE_HIT_TTL_MS = 24 * 60 * 60 * 1000;
  const AVATAR_CACHE_MISS_TTL_MS = 60 * 60 * 1000;

  async function resolveCreatorAvatar(
    username: string,
    forceRefresh = false,
    webSession?: IgWebSessionEntry | null
  ): Promise<CreatorAvatarResult> {
    const clean = username.trim().replace(/^@/, '').toLowerCase();
    const hasAuth = Boolean(webSession && webSession.cookieJar.get('sessionid'));
    const now = Date.now();
    if (!forceRefresh && !hasAuth) {
      const cached = creatorAvatarCache.get(clean);
      if (cached && cached.expiresAt > now) {
        return cached.result;
      }
      if (cached) creatorAvatarCache.delete(clean);
    }

    if (!hasAuth) {
      const existingFlight = creatorAvatarInFlight.get(clean);
      if (existingFlight) return existingFlight;
    }

    const promise = (async (): Promise<CreatorAvatarResult> => {
      await acquireUpstreamSlot('other');
      try {
        // Strategy 1: Instagram web_profile_info API
        const apiUrl = validateAllowedUrl(
          `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(clean)}`,
          'instagram'
        );
        if (apiUrl) {
          try {
            const avatarHeaders: Record<string, string> =
              hasAuth && webSession
                ? buildAuthenticatedHeaders(webSession, {
                    referer: `https://www.instagram.com/${clean}/`,
                    mode: 'api',
                  })
                : {
                    'User-Agent':
                      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
                    Accept: 'application/json, text/plain, */*',
                    'Accept-Language': 'en-US,en;q=0.9',
                    'X-IG-App-ID': '936619743392459',
                    'X-Requested-With': 'XMLHttpRequest',
                    Referer: `https://www.instagram.com/${clean}/`,
                  };
            const res = await fetchWithSafeRedirects(
              apiUrl,
              avatarHeaders,
              'instagram',
              7000
            );
            if (hasAuth && webSession) {
              updateWebSessionCookies(webSession, res.headers);
              const issue = inspectAuthResponseStatus(res.status, res.headers);
              if (issue === 'session_expired' || issue === 'checkpoint_required') {
                recordWebSessionAuthIssue(webSession, issue, res.headers);
              }
            }
            if (res.status === 429) {
              if (hasAuth && webSession) recordWebSessionAuthIssue(webSession, 'rate_limited', res.headers);
              const result: CreatorAvatarResult = { success: false, username: clean, statusType: 'rate_limited' };
              if (!hasAuth) creatorAvatarCache.set(clean, { expiresAt: Date.now() + 5 * 60 * 1000, result });
              return result;
            }
            if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
              const json = (await res.json()) as any;
              const user = json?.data?.user;
              const avatarUrl =
                isValidCreatorAvatarUrl(user?.profile_pic_url_hd) ||
                isValidCreatorAvatarUrl(user?.profile_pic_url);
              const fullName =
                typeof user?.full_name === 'string' && user.full_name.trim()
                  ? decodeHtmlEntities(user.full_name).trim()
                  : undefined;
              if (avatarUrl) {
                if (hasAuth && webSession) recordWebSessionSuccess(webSession, res.headers);
                const result: CreatorAvatarResult = {
                  success: true,
                  username: clean,
                  avatarUrl,
                  fullName,
                  statusType: 'ok',
                };
                creatorAvatarCache.set(clean, { expiresAt: Date.now() + AVATAR_CACHE_HIT_TTL_MS, result });
                return result;
              }
            }
          } catch {
            // Fall through to public profile HTML crawler
          }
        }

        // Strategy 2: Public profile HTML og:image / embedded JSON
        const profileUrl = validateAllowedUrl(`https://www.instagram.com/${encodeURIComponent(clean)}/`, 'instagram');
        if (profileUrl) {
          try {
            const res = await fetchWithSafeRedirects(
              profileUrl,
              {
                'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
              },
              'instagram',
              7500
            );
            if (res.status === 429) {
              const result: CreatorAvatarResult = { success: false, username: clean, statusType: 'rate_limited' };
              creatorAvatarCache.set(clean, { expiresAt: Date.now() + 5 * 60 * 1000, result });
              return result;
            }
            if (res.ok && !isLoginRedirectUrl(new URL(res.url || profileUrl.toString()))) {
              const html = await readHtmlWithEarlyExit(res, 600_000);
              const ogImg = extractMetaTag(html, ['og:image:secure_url', 'og:image', 'twitter:image']);
              const hdMatch = html.match(/"profile_pic_url_hd"\s*:\s*"([^"]+)"/i);
              const picMatch = html.match(/"profile_pic_url"\s*:\s*"([^"]+)"/i);
              const fullNameMatch = html.match(/"full_name"\s*:\s*"([^"]+)"/i);
              const avatarUrl =
                isValidCreatorAvatarUrl(hdMatch?.[1]) ||
                isValidCreatorAvatarUrl(picMatch?.[1]) ||
                isValidCreatorAvatarUrl(ogImg);
              const fullName = fullNameMatch?.[1] ? decodeHtmlEntities(fullNameMatch[1]).trim() : undefined;
              if (avatarUrl) {
                const result: CreatorAvatarResult = {
                  success: true,
                  username: clean,
                  avatarUrl,
                  fullName,
                  statusType: 'ok',
                };
                creatorAvatarCache.set(clean, { expiresAt: Date.now() + AVATAR_CACHE_HIT_TTL_MS, result });
                return result;
              }
            }
          } catch {
            // Fall through to miss
          }
        }

        const miss: CreatorAvatarResult = { success: false, username: clean, statusType: 'not_found' };
        creatorAvatarCache.set(clean, { expiresAt: Date.now() + AVATAR_CACHE_MISS_TTL_MS, result: miss });
        return miss;
      } finally {
        releaseUpstreamSlot('other');
        creatorAvatarInFlight.delete(clean);
      }
    })();

    creatorAvatarInFlight.set(clean, promise);
    return promise;
  }

  app.post('/api/fetch-creator-avatar', async (req, res) => {
    const rawUsername = req.body?.username;
    const forceRefresh = Boolean(req.body?.forceRefresh);
    if (typeof rawUsername !== 'string') {
      return res.status(400).json({ success: false, statusType: 'error', error: 'Missing username' });
    }
    const clean = rawUsername.trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9_.]{1,30}$/.test(clean)) {
      return res.status(400).json({ success: false, statusType: 'error', error: 'Invalid Instagram username' });
    }
    try {
      const webSession = getWebSessionFromRequest(req);
      const result = await resolveCreatorAvatar(clean, forceRefresh, webSession);
      if (result.statusType === 'rate_limited') {
        return res.status(429).json(result);
      }
      return res.json(result);
    } catch {
      return res.status(502).json({ success: false, username: clean.toLowerCase(), statusType: 'error' });
    }
  });

  // Streaming NDJSON batch resolver for fast paced bulk imports
  app.post('/api/fetch-posts-batch', async (req, res) => {
    const rawUrls = req.body?.urls;
    const forceRefresh = Boolean(req.body?.forceRefresh);
    if (!Array.isArray(rawUrls) || rawUrls.length === 0) {
      return res.status(400).json({ error: 'Expected non-empty urls array' });
    }

    const limitedUrls = rawUrls.slice(0, 100).filter((u): u is string => typeof u === 'string' && u.trim().length > 0);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
      }
    });

    // Group duplicate URLs/shortcodes inside the batch so each post is fetched once upstream
    const uniqueTasks: { safeUrl: URL; targets: { index: number; rawUrl: string }[] }[] = [];
    const taskByKey = new Map<string, number>();

    for (let index = 0; index < limitedUrls.length; index++) {
      const rawUrl = limitedUrls[index];
      const safeUrl = validateAllowedUrl(rawUrl, 'instagram');
      if (!safeUrl) {
        if (!res.writableEnded) {
          res.write(
            JSON.stringify({
              index,
              url: rawUrl,
              result: {
                success: false,
                statusType: 'not_found',
                shortcode: '',
                canonicalUrl: rawUrl,
                message: 'Unsupported URL',
              },
            }) + '\n'
          );
        }
        continue;
      }
      const info = extractShortcodeFromUrl(safeUrl.toString());
      const dedupeKey = getShortcodeCacheKey(info.shortcode) || info.canonicalUrl;
      const existingIdx = taskByKey.get(dedupeKey);
      if (existingIdx !== undefined) {
        uniqueTasks[existingIdx].targets.push({ index, rawUrl });
      } else {
        taskByKey.set(dedupeKey, uniqueTasks.length);
        uniqueTasks.push({ safeUrl, targets: [{ index, rawUrl }] });
      }
    }

    const batchWebSession = getWebSessionFromRequest(req);
    const workers = Math.min(FETCH_CONFIG.UPSTREAM_MAX_CONCURRENCY, Math.max(1, uniqueTasks.length));
    let cursor = 0;

    const runWorker = async () => {
      while (cursor < uniqueTasks.length && !clientClosed) {
        const task = uniqueTasks[cursor++];
        if (!task) break;
        try {
          const result = await fetchPublicInstagramPost(task.safeUrl, forceRefresh, batchWebSession);
          if (!clientClosed && !res.writableEnded) {
            for (const target of task.targets) {
              res.write(JSON.stringify({ index: target.index, url: target.rawUrl, result }) + '\n');
            }
          }
        } catch (err: any) {
          if (!clientClosed && !res.writableEnded) {
            for (const target of task.targets) {
              res.write(
                JSON.stringify({
                  index: target.index,
                  url: target.rawUrl,
                  result: {
                    success: false,
                    statusType: 'private_or_login',
                    shortcode: '',
                    canonicalUrl: target.rawUrl,
                    message: err?.message || 'Fetch error',
                  },
                }) + '\n'
              );
            }
          }
        }
      }
    };

    if (uniqueTasks.length > 0) {
      await Promise.all(Array.from({ length: workers }, () => runWorker()));
    }
    if (!res.writableEnded) {
      res.end();
    }
  });

  // Lightweight health endpoint for server fetch engine status (no tokens or secrets exposed)
  app.get('/api/fetch-health', (_req, res) => {
    const activeTokens = getActiveAnonTokens();
    const strategySummary = Object.fromEntries(
      (Object.keys(strategyHealthStats) as FetchStrategyId[]).map(k => {
        const s = strategyHealthStats[k];
        const total = s.ok + s.fail + s.shell;
        return [
          k,
          {
            ...s,
            successRate: total > 0 ? Math.round((s.ok / total) * 100) : null,
          },
        ];
      })
    );
    res.json({
      circuitBreakerOpen: isServerCircuitOpen(),
      circuitOpenUntil: isServerCircuitOpen() ? serverCircuitOpenUntil : 0,
      cacheEntries: postMetadataCache.size,
      uaStats: uaHealthStats,
      preferredUaOrder: getPreferredUaOrder().map(i => EMBED_UA_LABELS[i]),
      strategyStats: strategySummary,
      endpointQueues: {
        embed: endpointSemaphores.embed.active,
        oembed: endpointSemaphores.oembed.active,
        other: endpointSemaphores.other.active,
      },
      preferredFirstStrategy: shouldPreferGraphQlFirst() ? 'graphql' : 'embed',
      docIdStats: docIdHealthStats,
      preferredGraphQlOrder: getPreferredGraphQlOrder().map(i => IG_GRAPHQL_QUERIES[i]?.id),
      hasAnonTokens: Boolean(activeTokens.csrfToken || activeTokens.lsdToken),
    });
  });

  const distDir = path.join(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    const nestedAppletDist = path.join(distDir, 'app', 'applet');
    if (fs.existsSync(nestedAppletDist)) {
      app.use(express.static(nestedAppletDist));
    }

    app.get('*', (_req, res) => {
      const candidates = [
        path.join(distDir, 'index.html'),
        path.join(distDir, 'app', 'applet', 'index.html'),
      ];
      for (const c of candidates) {
        if (fs.existsSync(c)) return res.sendFile(c);
      }
      return res.sendFile(path.join(__dirname, 'index.html'));
    });
  }

  app.listen(Number(PORT), '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === __filename;

if (isMainModule) {
  startServer();
}
