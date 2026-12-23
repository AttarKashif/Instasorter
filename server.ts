import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import net from 'net';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import {
  EMBED_UA_LABELS,
  EMBED_USER_AGENTS,
  FETCH_CONFIG,
  decodeBasicHtmlEntities,
  extractCdnExpiryMs,
  getMediaDedupeKey,
  inspectMediaMagicBytes,
  isCroppedInstagramUrl,
  isLoginOrChallengePath,
  isPlaceholderInstagramMediaUrl,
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
  const indices = [0, 1, 2];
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

// Server-side per-origin pacing semaphore + circuit breaker
let upstreamActiveCount = 0;
let lastUpstreamRequestAt = 0;
const upstreamWaiters: (() => void)[] = [];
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
  consecutiveFailureSignals += kind === 'rate_limit' ? 2 : 1;
  if (kind === 'rate_limit' && retryAfterMs && retryAfterMs > 0) {
    serverCircuitOpenUntil = Math.max(serverCircuitOpenUntil, Date.now() + Math.min(retryAfterMs, 120_000));
    return;
  }
  if (consecutiveFailureSignals >= FETCH_CONFIG.CIRCUIT_BREAKER_THRESHOLD) {
    serverCircuitOpenUntil = Date.now() + FETCH_CONFIG.CIRCUIT_BREAKER_COOLDOWN_MS;
    consecutiveFailureSignals = 0;
  }
}

async function acquireUpstreamSlot(): Promise<void> {
  while (upstreamActiveCount >= FETCH_CONFIG.UPSTREAM_MAX_CONCURRENCY) {
    await new Promise<void>(resolve => upstreamWaiters.push(resolve));
  }
  upstreamActiveCount += 1;
  const elapsed = Date.now() - lastUpstreamRequestAt;
  const jitter = Math.floor(Math.random() * 60);
  const wait = Math.max(0, FETCH_CONFIG.UPSTREAM_MIN_SPACING_MS + jitter - elapsed);
  if (wait > 0) {
    await new Promise(resolve => setTimeout(resolve, wait));
  }
  lastUpstreamRequestAt = Date.now();
}

function releaseUpstreamSlot(): void {
  upstreamActiveCount = Math.max(0, upstreamActiveCount - 1);
  const next = upstreamWaiters.shift();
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
  consecutiveFailureSignals = 0;
  serverCircuitOpenUntil = 0;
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
  externalSignal?: AbortSignal
): Promise<Response> {
  let current = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const timeoutSignal = AbortSignal.timeout(Math.max(400, timeoutMs));
    const signal =
      externalSignal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([externalSignal, timeoutSignal])
        : externalSignal || timeoutSignal;

    const res = await fetch(current.toString(), {
      headers,
      redirect: 'manual',
      signal,
    });

    if (res.status >= 300 && res.status < 400) {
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
}

export interface ParsedPostPayload {
  success: boolean;
  statusType: 'ok' | 'private_or_login' | 'not_found' | 'rate_limited';
  shortcode: string;
  canonicalUrl: string;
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
  authorUrl?: string;
  takenAt?: number;
  sourceStrategy?: 'embed' | 'jsonld' | 'opengraph' | 'oembed';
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

function pickBestCandidate(
  candidates: { url: string; width?: number; height?: number }[]
): { url: string; width?: number; height?: number } | undefined {
  if (candidates.length === 0) return undefined;
  const sorted = [...candidates].sort((a, b) => {
    const cropA = isCroppedInstagramUrl(a.url) ? 1 : 0;
    const cropB = isCroppedInstagramUrl(b.url) ? 1 : 0;
    const areaA = (a.width || 0) * (a.height || 0);
    const areaB = (b.width || 0) * (b.height || 0);
    // Prefer uncropped URLs when both have comparable area or unknown dimensions
    if (cropA !== cropB && Math.abs(areaA - areaB) <= Math.max(areaA, areaB) * 0.15) {
      return cropA - cropB;
    }
    if (areaB !== areaA) return areaB - areaA;
    if ((b.width || 0) !== (a.width || 0)) return (b.width || 0) - (a.width || 0);
    return cropA - cropB;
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

  if (Array.isArray(node.image_versions2?.candidates)) {
    for (const cand of node.image_versions2.candidates) {
      const parsed = parseUrlDimensionTuple(cand?.url, cand?.width, cand?.height);
      if (parsed) pool.push(parsed);
    }
  }

  const directImg = parseUrlDimensionTuple(
    node.display_url || node.thumbnail_src || node.thumbnail_url,
    node.dimensions?.width ?? node.original_width ?? node.width,
    node.dimensions?.height ?? node.original_height ?? node.height
  );
  if (directImg) pool.push(directImg);

  return pickBestCandidate(pool);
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

  const directVid = parseUrlDimensionTuple(
    node.video_url,
    node.dimensions?.width ?? node.original_width ?? node.width,
    node.dimensions?.height ?? node.original_height ?? node.height
  );
  if (directVid) pool.push(directVid);

  return pickBestCandidate(pool);
}

export function dedupeSlides(slides: ParsedSlide[]): ParsedSlide[] {
  const orderedKeys: string[] = [];
  const byKey = new Map<string, ParsedSlide>();
  for (const slide of slides) {
    if (!slide?.url || !validateAllowedUrl(slide.url, 'proxy')) continue;
    const key = normalizeMediaKey(slide.url);
    const prev = byKey.get(key);
    if (!prev) {
      orderedKeys.push(key);
      byKey.set(key, {
        url: slide.url,
        type: slide.type,
        width: normalizePositiveDim(slide.width),
        height: normalizePositiveDim(slide.height),
      });
      continue;
    }
    const prevArea = (prev.width || 0) * (prev.height || 0);
    const nextArea = (slide.width || 0) * (slide.height || 0);
    const preferNext =
      (slide.type === 'video' && prev.type !== 'video') ||
      nextArea > prevArea ||
      (!prev.width && Boolean(slide.width));
    if (preferNext) {
      byKey.set(key, {
        url: slide.url,
        type: slide.type === 'video' || prev.type === 'video' ? 'video' : 'image',
        width: normalizePositiveDim(slide.width) ?? prev.width,
        height: normalizePositiveDim(slide.height) ?? prev.height,
      });
    } else if (!prev.width && slide.width && slide.height) {
      prev.width = normalizePositiveDim(slide.width);
      prev.height = normalizePositiveDim(slide.height);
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
  takenAt?: number;
  isVideo?: boolean;
  hasCarouselHint?: boolean;
}

function extractMediaFromObject(root: any): ExtractedStructuredData {
  const result: ExtractedStructuredData = { slides: [] };
  if (!root || typeof root !== 'object') return result;

  const candidateNodes: any[] = [];
  const queue: { obj: any; depth: number }[] = [{ obj: root, depth: 0 }];
  const visited = new Set<any>();

  while (queue.length > 0 && candidateNodes.length < 40) {
    const { obj, depth } = queue.shift()!;
    if (!obj || typeof obj !== 'object' || visited.has(obj) || depth > 7) continue;
    visited.add(obj);

    if (
      obj.edge_sidecar_to_children ||
      Array.isArray(obj.carousel_media) ||
      obj.display_url ||
      obj.display_resources ||
      obj.image_versions2 ||
      obj.video_versions ||
      obj.video_url
    ) {
      candidateNodes.push(obj);
    }

    const priorityKeys = [
      'gql_data',
      'shortcode_media',
      'xdt_shortcode_media',
      'data',
      'graphql',
      'media',
      'item',
      'context',
      'items',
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

  // Pick richest top-level media node (prefers sidecar / carousel_media)
  const mainNode =
    candidateNodes.find(
      n =>
        Array.isArray(n.edge_sidecar_to_children?.edges) &&
        n.edge_sidecar_to_children.edges.length > 0
    ) ||
    candidateNodes.find(n => Array.isArray(n.carousel_media) && n.carousel_media.length > 0) ||
    candidateNodes[0];

  if (!mainNode) return result;

  if (
    mainNode.__typename === 'GraphSidecar' ||
    mainNode.media_type === 8 ||
    mainNode.is_sidecar === true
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
  result.thumbnailUrl =
    primaryBestImg?.url || result.slides.find(s => s.type === 'image')?.url || result.slides[0]?.url;
  result.mediaUrl =
    result.slides.length > 1
      ? result.thumbnailUrl || result.slides[0]?.url
      : primaryBestVid?.url || primaryBestImg?.url;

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

  // 2. Check inline script blocks for gql_data / xdt_shortcode_media / shortcode_media / carousel_media
  const keyPatterns = [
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

  // Merge all structured discoveries, favoring the one with most slides and dimensions
  const merged: ExtractedStructuredData = { slides: [] };
  const allSlides: ParsedSlide[] = [];
  for (const c of candidates) {
    if (c.slides.length > 0) {
      allSlides.push(...c.slides);
    }
    if (c.hasCarouselHint) merged.hasCarouselHint = true;
    if (c.isVideo) merged.isVideo = true;
    if (!merged.thumbnailUrl && c.thumbnailUrl) merged.thumbnailUrl = c.thumbnailUrl;
    if (!merged.mediaUrl && c.mediaUrl) merged.mediaUrl = c.mediaUrl;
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
  const useIncomingDims = incomingArea > primaryArea;
  const bestWidth = useIncomingDims ? incoming.width : base.width ?? incoming.width;
  const bestHeight = useIncomingDims ? incoming.height : base.height ?? incoming.height;

  const bestCaption =
    incoming.caption && (!base.caption || incoming.caption.length > base.caption.length)
      ? incoming.caption
      : base.caption;

  const mediaType: ParsedPostPayload['mediaType'] =
    combinedSlides.length > 1
      ? 'carousel'
      : base.mediaType === 'video' || incoming.mediaType === 'video'
      ? 'video'
      : base.mediaType || incoming.mediaType || 'image';

  return {
    ...base,
    thumbnailUrl: useIncomingDims && incoming.thumbnailUrl ? incoming.thumbnailUrl : base.thumbnailUrl || incoming.thumbnailUrl,
    mediaUrl:
      combinedSlides.length > 1
        ? base.thumbnailUrl || incoming.thumbnailUrl || combinedSlides[0]?.url
        : base.mediaType === 'video'
        ? base.mediaUrl
        : incoming.mediaType === 'video'
        ? incoming.mediaUrl
        : useIncomingDims && incoming.mediaUrl
        ? incoming.mediaUrl
        : base.mediaUrl || incoming.mediaUrl,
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
    authorUrl: base.authorUrl || incoming.authorUrl,
    takenAt: base.takenAt ?? incoming.takenAt,
    sourceStrategy:
      combinedSlides.length > 1 && (incoming.slides?.length || 0) > (base.slides?.length || 0)
        ? incoming.sourceStrategy
        : base.sourceStrategy,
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
        const rawImage =
          (typeof item.thumbnailUrl === 'string' && item.thumbnailUrl) ||
          (typeof item.image === 'string' && item.image) ||
          (Array.isArray(item.image) && typeof item.image[0] === 'string' && item.image[0]) ||
          (item.image && typeof item.image.url === 'string' && item.image.url) ||
          undefined;
        const rawVideo =
          (typeof item.contentUrl === 'string' && item.contentUrl) ||
          (item.video && typeof item.video.contentUrl === 'string' && item.video.contentUrl) ||
          undefined;

        const safeThumb = rawImage ? decodeHtmlEntities(rawImage) : undefined;
        const safeVideo = rawVideo ? decodeHtmlEntities(rawVideo) : undefined;
        const validThumb = safeThumb && validateAllowedUrl(safeThumb, 'proxy') ? safeThumb : undefined;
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

        const captionRaw =
          (typeof item.caption === 'string' && item.caption) ||
          (typeof item.articleBody === 'string' && item.articleBody) ||
          (typeof item.description === 'string' && item.description) ||
          (typeof item.headline === 'string' && item.headline) ||
          undefined;
        const caption = captionRaw ? decodeHtmlEntities(captionRaw).trim() : undefined;

        const dateStr = item.uploadDate || item.dateCreated || item.datePublished;
        const parsedDate = typeof dateStr === 'string' ? Date.parse(dateStr) : NaN;

        const width = normalizePositiveDim(
          (typeof item.width === 'number' || typeof item.width === 'string' ? item.width : undefined) ??
            (item.image && typeof item.image === 'object' ? item.image.width : undefined)
        );
        const height = normalizePositiveDim(
          (typeof item.height === 'number' || typeof item.height === 'string' ? item.height : undefined) ??
            (item.image && typeof item.image === 'object' ? item.image.height : undefined)
        );

        return {
          success: true,
          statusType: 'ok',
          shortcode,
          canonicalUrl,
          thumbnailUrl: validThumb || validVideo,
          mediaUrl: validVideo || validThumb,
          mediaType: isReel || validVideo ? 'video' : 'image',
          width,
          height,
          caption,
          title: caption,
          authorName,
          authorFullName,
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
      message: 'Post is deleted or unavailable on Instagram.',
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

  const videoTagMatch = html.match(/<video[^>]*>/i);
  const videoTagSrc = videoTagMatch?.[0]?.match(/\bsrc=["']([^"']+)["']/i)?.[1];
  const videoPoster = videoTagMatch?.[0]?.match(/\bposter=["']([^"']+)["']/i)?.[1];
  const jsonVideoMatch = html.match(/"video_url"\s*:\s*"([^"]+)"/i);

  const displayUrlMatches = Array.from(
    html.matchAll(/"display_url"\s*:\s*"([^"]+)"/gi)
  ).map(m => decodeHtmlEntities(m[1]));

  const rawImage =
    structured.thumbnailUrl ||
    bestSrcset?.url ||
    (embedImgSrc ? decodeHtmlEntities(embedImgSrc) : undefined) ||
    (videoPoster ? decodeHtmlEntities(videoPoster) : undefined) ||
    displayUrlMatches[0];
  const rawVideo =
    (structured.isVideo && structured.mediaUrl && structured.slides.length <= 1
      ? structured.mediaUrl
      : undefined) ||
    (videoTagSrc ? decodeHtmlEntities(videoTagSrc) : undefined) ||
    (jsonVideoMatch?.[1] ? decodeHtmlEntities(jsonVideoMatch[1]) : undefined);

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
    thumbnailUrl: safeThumb || safeMedia,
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
    authorUrl: authorName ? `https://www.instagram.com/${authorName}/` : undefined,
    takenAt,
    sourceStrategy: 'embed',
  };
}

export function getCachedPost(canonicalUrl: string): ParsedPostPayload | null {
  loadDiskCacheOnce();
  const entry = postMetadataCache.get(canonicalUrl);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    postMetadataCache.delete(canonicalUrl);
    return null;
  }
  return entry.payload;
}

export function setCachedPost(canonicalUrl: string, payload: ParsedPostPayload): void {
  loadDiskCacheOnce();
  const ttlMs = payload.success
    ? POST_CACHE_TTL_MS
    : payload.statusType === 'rate_limited'
    ? RATE_LIMIT_CACHE_TTL_MS
    : payload.statusType === 'not_found'
    ? NOT_FOUND_CACHE_TTL_MS
    : NEGATIVE_CACHE_TTL_MS;

  if (postMetadataCache.has(canonicalUrl)) {
    postMetadataCache.delete(canonicalUrl);
  }
  if (postMetadataCache.size >= POST_CACHE_MAX_ENTRIES) {
    const oldestKey = postMetadataCache.keys().next().value;
    if (oldestKey) postMetadataCache.delete(oldestKey);
  }
  postMetadataCache.set(canonicalUrl, {
    expiresAt: Date.now() + ttlMs,
    payload,
  });
  scheduleDiskCachePersist();
}

/**
 * Streams HTML response and aborts early if a giant Polaris shell or EmbedBrokenMedia page is detected.
 */
async function readHtmlWithEarlyExit(res: Response, maxBytes = 1_800_000): Promise<string> {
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
      // Stop reading bloated JS shells once we already exceed 320 KB with zero embed markers
      if (
        totalBytes > 320_000 &&
        !html.includes('contextJSON') &&
        !html.includes('gql_data') &&
        !html.includes('EmbeddedMedia') &&
        !html.includes('EmbedBrokenMedia') &&
        !html.includes('og:image') &&
        !html.includes('shortcode_media') &&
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

async function fetchPublicInstagramPost(safeUrl: URL, skipCache = false): Promise<ParsedPostPayload> {
  const startedAt = Date.now();
  const initialInfo = extractShortcodeFromUrl(safeUrl.toString());

  if (!skipCache) {
    const cached = getCachedPost(initialInfo.canonicalUrl);
    if (cached) return cached;

    const existingFlight = inFlightPostFetches.get(initialInfo.canonicalUrl);
    if (existingFlight) return existingFlight;
  }

  const runFetch = async (): Promise<ParsedPostPayload> => {
    // Check server circuit breaker to protect IP reputation during Instagram blocks
    if (isServerCircuitOpen()) {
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

    const deadline = Date.now() + POST_FETCH_DEADLINE_MS;
    const timeLeft = () => deadline - Date.now();

    // Resolve /share/p/... and /share/reel/... mobile share links first
    let { shortcode, isReel, canonicalUrl } = initialInfo;
    if (isShareInstagramUrl(safeUrl.toString()) && timeLeft() > 1500) {
      await acquireUpstreamSlot();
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
          setCachedPost(initialInfo.canonicalUrl, blockedPayload);
          return blockedPayload;
        }
        shortcode = resolved.shortcode;
        isReel = resolved.isReel;
        canonicalUrl = resolved.canonicalUrl;
      } finally {
        releaseUpstreamSlot();
      }
      if (!skipCache) {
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
    let sawPolarisShell = false;
    let sawBrokenEmbed = false;
    let lastHttpStatus: number | undefined;
    let winningUaLabel = EMBED_UA_LABELS[0];
    let winningStrategy = 'embed';
    let winningResolvedUrl = canonicalUrl;
    let fallbackNegative: ParsedPostPayload | null = null;

    const attachDiagnostic = (p: ParsedPostPayload, overrideReason?: string): ParsedPostPayload => {
      const targetUrl = p.mediaUrl || p.thumbnailUrl || p.slides?.[0]?.url;
      return {
        ...p,
        diagnostic: {
          strategy: p.sourceStrategy || winningStrategy,
          uaLabel: winningUaLabel,
          httpStatus: lastHttpStatus,
          statusType: p.statusType,
          reasonCode: overrideReason || (p.success ? 'ok' : p.statusType),
          elapsedMs: Date.now() - startedAt,
          resolvedUrl: winningResolvedUrl,
          slidesFound: p.slides?.length || (p.success ? 1 : 0),
          oeExpiryMs: extractCdnExpiryMs(targetUrl),
          errorReason: p.success ? undefined : p.message,
          fetchedAt: Date.now(),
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

    const isPayloadComplete = (payload: ParsedPostPayload | null): boolean => {
      if (!payload?.success) return false;
      const needsCarouselFallback =
        payload.mediaType === 'carousel' && (!payload.slides || payload.slides.length <= 1);
      return Boolean(payload.caption) && Boolean(payload.thumbnailUrl) && !needsCarouselFallback;
    };

    // Strategy 1: Adaptive single-request fast path on /embed/captioned/
    if (shortcode && timeLeft() > 700) {
      const primaryCandidate = isReel
        ? `https://www.instagram.com/reel/${shortcode}/embed/captioned/`
        : `https://www.instagram.com/p/${shortcode}/embed/captioned/`;
      const secondaryCandidate = isReel
        ? `https://www.instagram.com/p/${shortcode}/embed/captioned/`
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
        await acquireUpstreamSlot();
        try {
          const res = await fetchWithSafeRedirects(
            new URL(urlStr),
            makeHeaders(ua),
            'instagram',
            timeoutMs
          );
          lastHttpStatus = res.status;
          if (res.status === 429) {
            const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
            recordServerSignal('rate_limit', retryAfterMs);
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
            return {
              payload: {
                success: false,
                statusType: 'private_or_login',
                shortcode,
                canonicalUrl,
                message: 'Private or login-only on Instagram. Your bookmark is still saved.',
              },
              shell: false,
              broken: true,
              rateLimited: false,
              httpStatus: res.status,
            };
          }
          if (res.ok) {
            const html = await readHtmlWithEarlyExit(res);
            if (isPolarisShellHtml(html)) {
              recordUaOutcome(uaIdx, 'shell');
              recordServerSignal('shell');
              return { payload: null, shell: true, broken: false, rateLimited: false, httpStatus: res.status };
            }
            const broken = isEmbedBrokenHtml(html);
            const payload = parseEmbedHtml(html, shortcode, canonicalUrl, isReel);
            if (payload?.success) {
              recordUaOutcome(uaIdx, 'ok');
              recordServerSignal('ok');
            } else {
              recordUaOutcome(uaIdx, 'fail');
            }
            return { payload, shell: false, broken, rateLimited: false, httpStatus: res.status };
          }
          recordUaOutcome(uaIdx, 'fail');
          return { payload: null, shell: false, broken: false, rateLimited: false, httpStatus: res.status };
        } finally {
          releaseUpstreamSlot();
        }
      };

      const uaOrder = getPreferredUaOrder();
      const firstUaIdx = uaOrder[0];

      try {
        const firstTimeout = Math.min(4200, Math.max(900, timeLeft() - 600));
        const first = await fetchEmbedCandidate(primaryCandidate, firstUaIdx, firstTimeout);
        if (first.rateLimited) sawRateLimit = true;
        if (first.shell) sawPolarisShell = true;
        if (first.broken) sawBrokenEmbed = true;
        recordResult(first.payload, EMBED_UA_LABELS[firstUaIdx], primaryCandidate);
      } catch {
        // Proceed to targeted fallback
      }

      if (isPayloadComplete(bestPayload)) {
        const finalPayload = attachDiagnostic(bestPayload!);
        setCachedPost(canonicalUrl, finalPayload);
        if (initialInfo.canonicalUrl !== canonicalUrl) setCachedPost(initialInfo.canonicalUrl, finalPayload);
        return finalPayload;
      }

      // Targeted fallback cascade using adaptive UA order
      if (!sawRateLimit && (!bestPayload?.success || sawPolarisShell || !isPayloadComplete(bestPayload))) {
        const fallbacks: { url: string; uaIdx: number }[] = sawBrokenEmbed
          ? [{ url: secondaryCandidate, uaIdx: uaOrder[1] ?? 1 }]
          : [
              { url: secondaryCandidate, uaIdx: firstUaIdx },
              { url: primaryCandidate, uaIdx: uaOrder[1] ?? 1 },
              { url: secondaryCandidate, uaIdx: uaOrder[2] ?? 2 },
            ];

        for (const step of fallbacks) {
          if (timeLeft() < 900) break;
          try {
            const retryTimeout = Math.min(2800, Math.max(700, timeLeft() - 350));
            const res = await fetchEmbedCandidate(step.url, step.uaIdx, retryTimeout);
            if (res.rateLimited) {
              sawRateLimit = true;
              recordResult(res.payload, EMBED_UA_LABELS[step.uaIdx], step.url);
              break;
            }
            if (res.shell) continue;
            if (res.broken && !res.payload?.success) sawBrokenEmbed = true;
            recordResult(res.payload, EMBED_UA_LABELS[step.uaIdx], step.url);
            if (isPayloadComplete(bestPayload)) {
              const finalPayload = attachDiagnostic(bestPayload!);
              setCachedPost(canonicalUrl, finalPayload);
              if (initialInfo.canonicalUrl !== canonicalUrl) setCachedPost(initialInfo.canonicalUrl, finalPayload);
              return finalPayload;
            }
            if (sawBrokenEmbed && res.broken && !bestPayload?.success) {
              break;
            }
          } catch {
            // Continue to next fallback
          }
        }
      }

      if (bestPayload?.success && isPayloadComplete(bestPayload)) {
        const finalPayload = attachDiagnostic(bestPayload);
        setCachedPost(canonicalUrl, finalPayload);
        if (initialInfo.canonicalUrl !== canonicalUrl) setCachedPost(initialInfo.canonicalUrl, finalPayload);
        return finalPayload;
      } else if (!bestPayload?.success && sawRateLimit && fallbackNegative) {
        const finalNeg = attachDiagnostic(fallbackNegative);
        setCachedPost(canonicalUrl, finalNeg);
        return finalNeg;
      } else if (!bestPayload?.success && fallbackNegative?.statusType === 'not_found') {
        const finalNeg = attachDiagnostic(fallbackNegative);
        setCachedPost(canonicalUrl, finalNeg);
        return finalNeg;
      }
    }

    // Strategy 2: Public Post HTML (stops immediately on login/challenge redirect)
    if (timeLeft() > 900 && !sawBrokenEmbed && !sawRateLimit) {
      await acquireUpstreamSlot();
      try {
        const cleanTarget = new URL(canonicalUrl);
        const htmlTimeout = Math.min(2800, Math.max(700, timeLeft() - 250));
        const htmlRes = await fetchWithSafeRedirects(
          cleanTarget,
          {
            'User-Agent': EMBED_USER_AGENTS[2],
            'Accept-Language': 'en-US,en;q=0.9',
          },
          'instagram',
          htmlTimeout
        );
        lastHttpStatus = htmlRes.status;

        if (htmlRes.status >= 300 && htmlRes.status < 400) {
          if (bestPayload?.success) {
            const finalOk = attachDiagnostic(bestPayload);
            setCachedPost(canonicalUrl, finalOk);
            return finalOk;
          }
          const privatePayload = attachDiagnostic({
            success: false,
            statusType: 'private_or_login',
            shortcode,
            canonicalUrl,
            message: 'Private or login-only on Instagram. Your bookmark is still saved.',
          });
          setCachedPost(canonicalUrl, privatePayload);
          return privatePayload;
        }

        if (htmlRes.status === 429) {
          const retryAfterMs = parseRetryAfterMs(htmlRes.headers.get('retry-after'));
          recordServerSignal('rate_limit', retryAfterMs);
          if (bestPayload?.success) {
            const finalOk = attachDiagnostic(bestPayload);
            setCachedPost(canonicalUrl, finalOk);
            return finalOk;
          }
          const rateLimited = attachDiagnostic({
            success: false,
            statusType: 'rate_limited',
            shortcode,
            canonicalUrl,
            retryAfterMs,
            message: 'Instagram temporarily paused requests. Retrying automatically shortly.',
          });
          setCachedPost(canonicalUrl, rateLimited);
          return rateLimited;
        }

        if (htmlRes.status === 404 && !bestPayload?.success) {
          const notFound = attachDiagnostic({
            success: false,
            statusType: 'not_found',
            shortcode,
            canonicalUrl,
            message: 'This post looks deleted or unavailable on Instagram.',
          });
          setCachedPost(canonicalUrl, notFound);
          return notFound;
        }

        if (htmlRes.ok) {
          const html = await readHtmlWithEarlyExit(htmlRes);

          if (html.includes('/accounts/login') || html.includes('Login • Instagram')) {
            const privatePayload = attachDiagnostic({
              success: false,
              statusType: 'private_or_login',
              shortcode,
              canonicalUrl,
              message: 'Private or login-only on Instagram. Your bookmark is still saved.',
            });
            setCachedPost(canonicalUrl, privatePayload);
            return privatePayload;
          }

          const embedded = parseEmbedHtml(html, shortcode, canonicalUrl, isReel);
          if (embedded?.success) {
            recordResult(embedded, 'googlebot', canonicalUrl);
          }

          const jsonLd = extractJsonLdPost(html, shortcode, canonicalUrl, isReel);
          if (jsonLd?.success) {
            recordResult(jsonLd, 'googlebot', canonicalUrl);
          }

          const ogImage = extractMetaTag(html, ['og:image', 'twitter:image']);
          const ogVideo = extractMetaTag(html, ['og:video', 'og:video:secure_url']);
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
            recordResult(ogPayload, 'googlebot', canonicalUrl);
          }

          if (bestPayload?.success) {
            recordServerSignal('ok');
            const finalOk = attachDiagnostic(bestPayload);
            setCachedPost(canonicalUrl, finalOk);
            if (initialInfo.canonicalUrl !== canonicalUrl) setCachedPost(initialInfo.canonicalUrl, finalOk);
            return finalOk;
          }
        }
      } catch {
        // Return bestPayload or unavailable
      } finally {
        releaseUpstreamSlot();
      }
    }

    if (bestPayload?.success) {
      const finalOk = attachDiagnostic(bestPayload);
      setCachedPost(canonicalUrl, finalOk);
      if (initialInfo.canonicalUrl !== canonicalUrl) setCachedPost(initialInfo.canonicalUrl, finalOk);
      return finalOk;
    }

    const unavailable = attachDiagnostic({
      success: false,
      statusType: 'private_or_login',
      shortcode,
      canonicalUrl,
      message: 'Preview unavailable on Instagram right now. Use Open on Instagram to view it.',
    });
    setCachedPost(canonicalUrl, unavailable);
    return unavailable;
  };

  if (skipCache) {
    return runFetch();
  }

  const flight = runFetch().finally(() => {
    inFlightPostFetches.delete(initialInfo.canonicalUrl);
  });
  inFlightPostFetches.set(initialInfo.canonicalUrl, flight);
  return flight;
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(cors());
  app.use(express.json({ limit: '10mb' }));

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
    const rangeHeader = typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/.test(req.headers.range.trim())
      ? req.headers.range.trim()
      : undefined;
    const ifNoneMatch = typeof req.headers['if-none-match'] === 'string' ? req.headers['if-none-match'] : undefined;
    const ifModifiedSince = typeof req.headers['if-modified-since'] === 'string' ? req.headers['if-modified-since'] : undefined;

    // Fast path: serve recently coalesced small image from in-memory LRU
    if (!rangeHeader) {
      const memHit = recentProxyImages.get(cacheKey);
      if (memHit && memHit.expiresAt > Date.now()) {
        if (ifNoneMatch && memHit.etag && ifNoneMatch === memHit.etag) {
          return res.status(304).end();
        }
        res.status(200);
        res.setHeader('Content-Type', memHit.contentType);
        res.setHeader('Content-Length', String(memHit.body.length));
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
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
    req.on('close', onClientClose);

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

      const response = await fetchWithSafeRedirects(
        safeUrl,
        requestHeaders,
        'proxy',
        10000,
        upstreamController.signal
      );

      if (response.status === 304) {
        return res.status(304).end();
      }

      if (!response.ok && response.status !== 206) {
        return res.status(response.status).send('Failed to fetch upstream media');
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('image/') && !contentType.startsWith('video/')) {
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
        !rangeHeader &&
        contentType.startsWith('image/') &&
        response.status === 200 &&
        declaredLength > 0 &&
        declaredLength <= FETCH_CONFIG.MAX_COALESCED_PROXY_BYTES;

      if (canCoalesce) {
        const bufferPromise = (async () => {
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
          if (etag) res.setHeader('ETag', etag);
          if (lastModified) res.setHeader('Last-Modified', lastModified);
          return res.end(result.body);
        } finally {
          inFlightProxyBuffers.delete(cacheKey);
        }
      }

      // Streaming path with magic-bytes check on the very first chunk
      const nodeStream = Readable.fromWeb(response.body as any);
      let streamedBytes = 0;
      let checkedMagic = Boolean(rangeHeader);

      const sendHeaders = (effectiveType: string) => {
        res.status(response.status === 206 ? 206 : 200);
        res.setHeader('Content-Type', effectiveType);
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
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

      nodeStream.on('data', (chunk: Buffer) => {
        streamedBytes += chunk.length;
        if (streamedBytes > MAX_PROXY_BYTES) {
          upstreamController.abort();
          nodeStream.destroy(new Error('Stream exceeded max proxy transfer size'));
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
            return;
          }
          sendHeaders(magic.detectedMime || contentType);
        }
        if (!res.headersSent) {
          sendHeaders(contentType);
        }
        res.write(chunk);
      });

      nodeStream.on('end', () => {
        if (!res.headersSent) sendHeaders(contentType);
        if (!res.writableEnded) res.end();
      });

      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).send('Error streaming media');
        } else if (!res.writableEnded) {
          res.destroy();
        }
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
      req.off('close', onClientClose);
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
      const result = await fetchPublicInstagramPost(safeUrl, Boolean(forceRefresh));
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

    const workers = Math.min(FETCH_CONFIG.UPSTREAM_MAX_CONCURRENCY, limitedUrls.length);
    let cursor = 0;

    const runWorker = async () => {
      while (cursor < limitedUrls.length && !clientClosed) {
        const index = cursor++;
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
        try {
          const result = await fetchPublicInstagramPost(safeUrl, forceRefresh);
          if (!clientClosed && !res.writableEnded) {
            res.write(JSON.stringify({ index, url: rawUrl, result }) + '\n');
          }
        } catch (err: any) {
          if (!clientClosed && !res.writableEnded) {
            res.write(
              JSON.stringify({
                index,
                url: rawUrl,
                result: {
                  success: false,
                  statusType: 'private_or_login',
                  shortcode: '',
                  canonicalUrl: rawUrl,
                  message: err?.message || 'Fetch error',
                },
              }) + '\n'
            );
          }
        }
      }
    };

    await Promise.all(Array.from({ length: workers }, () => runWorker()));
    if (!res.writableEnded) {
      res.end();
    }
  });

  // Lightweight health endpoint for server fetch engine status
  app.get('/api/fetch-health', (_req, res) => {
    res.json({
      circuitBreakerOpen: isServerCircuitOpen(),
      circuitOpenUntil: isServerCircuitOpen() ? serverCircuitOpenUntil : 0,
      cacheEntries: postMetadataCache.size,
      uaStats: uaHealthStats,
      preferredUaOrder: getPreferredUaOrder().map(i => EMBED_UA_LABELS[i]),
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
