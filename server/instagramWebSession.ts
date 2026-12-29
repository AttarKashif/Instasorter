import crypto from 'node:crypto';
import type { Request, Response } from 'express';

export const IG_WEB_APP_ID = '936619743392459';
export const IG_ASBD_ID = '129477';
export const IG_DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';
export const IG_MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

const IG_SEC_CH_UA = '"Not(A:Brand";v="99", "Google Chrome";v="133", "Chromium";v="133"';

export const IG_WEB_SESSION_COOKIE = 'ig_web_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days in memory
const CHALLENGE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_SESSIONS = 500;
const MAX_CHALLENGES = 500;
const MAX_TWO_FACTOR_ATTEMPTS = 5;
const MAX_AUTH_CONCURRENCY_PER_SESSION = 2;
const AUTH_REQUEST_SPACING_MS = 120;

const RATE_LIMITS = {
  login: { windowMs: 5 * 60 * 1000, maxAttempts: 8 },
  two_factor: { windowMs: 5 * 60 * 1000, maxAttempts: 12 },
  verify: { windowMs: 5 * 60 * 1000, maxAttempts: 12 },
} as const;

const ALLOWED_COOKIE_KEYS = new Set([
  'sessionid',
  'ds_user_id',
  'csrftoken',
  'mid',
  'ig_did',
  'ig_nrcb',
  'rur',
  'datr',
  'wd',
  'shbid',
  'shbts',
]);

export type IgAuthErrorCode = 'session_expired' | 'checkpoint_required' | 'rate_limited';
export type IgVerifyReason = IgAuthErrorCode | 'transient';
export type TwoFactorMethod = 'totp' | 'sms' | 'recovery';

export interface IgWebSessionEntry {
  id: string;
  username: string;
  fullName?: string;
  userId?: string;
  cookieJar: Map<string, string>;
  wwwClaim?: string;
  lsdToken?: string;
  rolloutHash?: string;
  createdAt: number;
  expiresAt: number;
  authMethod: 'password' | 'cookie';
  lastValidatedAt?: number;
  lastSuccessAt?: number;
  lastErrorCode?: IgAuthErrorCode | null;
  needsReconnect?: boolean;
  successfulFetchCount: number;
  authErrorCount: number;
}

interface PendingTwoFactorEntry {
  id: string;
  username: string;
  identifier: string;
  obfuscatedPhone?: string;
  totpRequired: boolean;
  smsRequired: boolean;
  cookieJar: Map<string, string>;
  wwwClaim?: string;
  lsdToken?: string;
  rolloutHash?: string;
  attempts: number;
  expiresAt: number;
}

interface RateLimitBucket {
  timestamps: number[];
}

interface SessionThrottleState {
  active: number;
  queue: Array<() => void>;
  lastStartedAt: number;
  inFlightByKey: Map<string, Promise<unknown>>;
}

const globalStore = globalThis as typeof globalThis & {
  __igWebSessions?: Map<string, IgWebSessionEntry>;
  __igWebTwoFactor?: Map<string, PendingTwoFactorEntry>;
  __igWebLoginRate?: Map<string, RateLimitBucket>;
  __igWebThrottle?: Map<string, SessionThrottleState>;
};

const webSessions = (globalStore.__igWebSessions ??= new Map());
const twoFactorChallenges = (globalStore.__igWebTwoFactor ??= new Map());
const loginRateBuckets = (globalStore.__igWebLoginRate ??= new Map());
const sessionThrottleStates = (globalStore.__igWebThrottle ??= new Map());

function sanitizeCookieValue(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  if (/[\r\n\0;]/.test(trimmed)) return null;
  return trimmed;
}

function getSetCookieHeaders(headers: Headers): string[] {
  const anyHeaders = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof anyHeaders.getSetCookie === 'function') {
    return anyHeaders.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function mergeSetCookiesIntoJar(
  jar: Map<string, string>,
  headers: Headers
): { sessionRevoked: boolean } {
  let sessionRevoked = false;
  const rawList = getSetCookieHeaders(headers);
  for (const header of rawList) {
    // Split combined cookie strings cautiously at comma-space before key=
    const parts = header.split(/,(?=\s*[A-Za-z0-9_.-]+=)/);
    for (const part of parts) {
      const segments = part.split(';');
      const firstSegment = segments[0] || '';
      const eqIdx = firstSegment.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = firstSegment.slice(0, eqIdx).trim().toLowerCase();
      if (!ALLOWED_COOKIE_KEYS.has(key)) continue;
      const rawVal = firstSegment.slice(eqIdx + 1).trim();
      const maxAgeExpired = segments.some(seg => /^max-age\s*=\s*-?\d+$/i.test(seg.trim()) && Number(seg.split('=')[1]) <= 0);
      if (!rawVal || rawVal === '""' || rawVal.toLowerCase() === 'deleted' || maxAgeExpired) {
        if (key === 'sessionid') {
          sessionRevoked = true;
        }
        continue;
      }
      const val = sanitizeCookieValue(rawVal);
      if (!val) continue;
      jar.set(key, val);
    }
  }
  return { sessionRevoked };
}

function captureWwwClaim(headers: Headers): string | undefined {
  const claim = headers.get('x-ig-set-www-claim')?.trim();
  if (!claim || claim.length > 256 || /[\r\n\0]/.test(claim)) return undefined;
  return claim;
}

function extractBootstrapTokensFromHtml(html: string): {
  csrfToken?: string;
  lsdToken?: string;
  rolloutHash?: string;
} {
  const csrfMatch =
    html.match(/"csrf_token"\s*:\s*"([A-Za-z0-9_-]{8,128})"/) ||
    html.match(/"csrftoken"\s*:\s*"([A-Za-z0-9_-]{8,128})"/);
  const lsdMatch =
    html.match(/"LSD"\s*,\s*\[\]\s*,\s*\{"token"\s*:\s*"([A-Za-z0-9_-]{6,128})"/) ||
    html.match(/name="lsd"\s+value="([A-Za-z0-9_-]{6,128})"/);
  const rolloutMatch = html.match(/"rollout_hash"\s*:\s*"([A-Za-z0-9_-]{4,64})"/);
  return {
    csrfToken: csrfMatch?.[1],
    lsdToken: lsdMatch?.[1],
    rolloutHash: rolloutMatch?.[1],
  };
}

function isInstagramChallengeOrLoginLocation(location: string | null): 'checkpoint_required' | 'session_expired' | null {
  if (!location) return null;
  const lower = location.toLowerCase();
  if (lower.includes('/challenge') || lower.includes('/checkpoint') || lower.includes('/consent')) {
    return 'checkpoint_required';
  }
  if (lower.includes('/accounts/login') || lower.includes('/accounts/suspended')) {
    return 'session_expired';
  }
  return null;
}

export function inspectAuthResponseStatus(
  status: number,
  headers: Headers,
  rawText?: string
): IgAuthErrorCode | null {
  if (status === 429) return 'rate_limited';
  if (status >= 300 && status < 400) {
    return isInstagramChallengeOrLoginLocation(headers.get('location'));
  }
  const { sessionRevoked } = mergeSetCookiesIntoJar(new Map(), headers);
  if (sessionRevoked) return 'session_expired';

  if (rawText) {
    const trimmed = rawText.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as {
          message?: string;
          error_type?: string;
          checkpoint_url?: string;
          require_login?: boolean;
          status?: string;
        };
        const msg = String(parsed.message || '').toLowerCase();
        const errType = String(parsed.error_type || '').toLowerCase();
        if (
          parsed.checkpoint_url ||
          msg.includes('checkpoint_required') ||
          msg.includes('challenge_required') ||
          errType.includes('checkpoint') ||
          msg.includes('consent_required')
        ) {
          return 'checkpoint_required';
        }
        if (
          parsed.require_login === true ||
          msg.includes('login_required') ||
          msg.includes('user_has_logged_out') ||
          errType.includes('login_required')
        ) {
          return 'session_expired';
        }
        if (msg.includes('please wait a few minutes') || msg.includes('rate_limit')) {
          return 'rate_limited';
        }
      } catch {
        // Ignore non-JSON body
      }
    } else if (/^<!doctype html|^<html/i.test(trimmed)) {
      const hasPostMarkers =
        trimmed.includes('shortcode_media') ||
        trimmed.includes('xig_polaris_media') ||
        trimmed.includes('xdt_api__v1__media') ||
        trimmed.includes('video_versions') ||
        trimmed.includes('og:image') ||
        trimmed.includes('contextJSON') ||
        trimmed.includes('EmbeddedMedia');
      if (!hasPostMarkers) {
        const lower = trimmed.slice(0, 12000).toLowerCase();
        if (
          lower.includes('/challenge/') ||
          lower.includes('checkpoint_required') ||
          lower.includes('action="/challenge')
        ) {
          return 'checkpoint_required';
        }
        if (
          lower.includes('action="/accounts/login') ||
          lower.includes('id="loginform"') ||
          lower.includes('<title>login • instagram</title>') ||
          lower.includes('login • instagram')
        ) {
          return 'session_expired';
        }
      }
    }
  }

  if (status === 401) return 'session_expired';
  return null;
}

export function buildCookieHeader(jar: Map<string, string>): string {
  const pairs: string[] = [];
  for (const [k, v] of jar.entries()) {
    if (!ALLOWED_COOKIE_KEYS.has(k)) continue;
    const safeVal = sanitizeCookieValue(v);
    if (safeVal) pairs.push(`${k}=${safeVal}`);
  }
  return pairs.join('; ');
}

export function getCsrfFromJar(jar: Map<string, string>): string {
  return jar.get('csrftoken') || '';
}

export function buildAuthenticatedHeaders(
  entry: IgWebSessionEntry,
  options?: {
    referer?: string;
    accept?: string;
    mode?: 'api' | 'graphql' | 'html';
    friendlyName?: string;
  }
): Record<string, string> {
  const mode = options?.mode || 'api';
  const cookieHeader = buildCookieHeader(entry.cookieJar);
  const csrf = getCsrfFromJar(entry.cookieJar);

  const headers: Record<string, string> = {
    'User-Agent': IG_DESKTOP_UA,
    Accept:
      options?.accept ||
      (mode === 'html'
        ? 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8'
        : '*/*'),
    'Accept-Language': 'en-US,en;q=0.9',
    'Sec-CH-UA': IG_SEC_CH_UA,
    'Sec-CH-UA-Mobile': '?0',
    'Sec-CH-UA-Platform': '"Windows"',
  };

  if (cookieHeader) headers.Cookie = cookieHeader;

  if (mode === 'html') {
    headers['Sec-Fetch-Site'] = 'none';
    headers['Sec-Fetch-Mode'] = 'navigate';
    headers['Sec-Fetch-Dest'] = 'document';
    headers['Upgrade-Insecure-Requests'] = '1';
    return headers;
  }

  headers['X-IG-App-ID'] = IG_WEB_APP_ID;
  headers['X-ASBD-ID'] = IG_ASBD_ID;
  headers['X-IG-WWW-Claim'] = entry.wwwClaim || '0';
  headers['X-Requested-With'] = 'XMLHttpRequest';
  headers.Origin = 'https://www.instagram.com';
  headers.Referer = options?.referer || 'https://www.instagram.com/';
  headers['Sec-Fetch-Site'] = 'same-origin';
  headers['Sec-Fetch-Mode'] = 'cors';
  headers['Sec-Fetch-Dest'] = 'empty';
  if (csrf) headers['X-CSRFToken'] = csrf;
  if (entry.rolloutHash) headers['X-Instagram-AJAX'] = entry.rolloutHash;
  if (entry.lsdToken) headers['X-FB-LSD'] = entry.lsdToken;
  if (mode === 'graphql') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (options?.friendlyName) headers['X-FB-Friendly-Name'] = options.friendlyName;
  }
  return headers;
}

function cleanupMaps(): void {
  const now = Date.now();
  for (const [k, v] of webSessions.entries()) {
    if (v.expiresAt <= now) {
      webSessions.delete(k);
      sessionThrottleStates.delete(k);
    }
  }
  for (const [k, v] of twoFactorChallenges.entries()) {
    if (v.expiresAt <= now) twoFactorChallenges.delete(k);
  }
  while (webSessions.size > MAX_SESSIONS) {
    const oldest = webSessions.keys().next().value;
    if (!oldest) break;
    webSessions.delete(oldest);
    sessionThrottleStates.delete(oldest);
  }
  while (twoFactorChallenges.size > MAX_CHALLENGES) {
    const oldest = twoFactorChallenges.keys().next().value;
    if (!oldest) break;
    twoFactorChallenges.delete(oldest);
  }
}

export function checkLoginRateLimit(
  ipKey: string,
  action: keyof typeof RATE_LIMITS = 'login'
): { allowed: boolean; retryAfterSec?: number } {
  const cfg = RATE_LIMITS[action];
  const now = Date.now();
  const safeKey = `${action}:${(ipKey || 'unknown').slice(0, 64)}`;
  const bucket = loginRateBuckets.get(safeKey) || { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter(ts => now - ts < cfg.windowMs);
  if (bucket.timestamps.length >= cfg.maxAttempts) {
    const oldest = bucket.timestamps[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((cfg.windowMs - (now - oldest)) / 1000));
    loginRateBuckets.set(safeKey, bucket);
    return { allowed: false, retryAfterSec };
  }
  bucket.timestamps.push(now);
  loginRateBuckets.set(safeKey, bucket);
  return { allowed: true };
}

export function isAllowedWebOrigin(req: Request): boolean {
  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== 'string') {
    return req.headers['x-requested-with'] === 'XMLHttpRequest';
  }
  let originHost = '';
  try {
    originHost = new URL(originHeader).host.toLowerCase();
  } catch {
    return false;
  }
  if (!originHost) return false;

  const appUrlRaw = process.env['APP_URL'];
  if (appUrlRaw) {
    try {
      if (new URL(appUrlRaw).host.toLowerCase() === originHost) return true;
    } catch {
      // ignore invalid APP_URL
    }
  }

  const forwardedHost = req.headers['x-forwarded-host'];
  const hostCandidates = [
    ...(Array.isArray(forwardedHost)
      ? forwardedHost
      : typeof forwardedHost === 'string'
      ? forwardedHost.split(',')
      : []),
    typeof req.headers.host === 'string' ? req.headers.host : '',
  ]
    .map(h => h.trim().toLowerCase())
    .filter(Boolean);

  return hostCandidates.includes(originHost);
}

export function setWebSessionCookie(
  res: Response,
  sessionId: string,
  maxAgeSec = Math.floor(SESSION_TTL_MS / 1000)
): void {
  const safeId = /^[a-f0-9]{32,128}$/.test(sessionId) ? sessionId : '';
  if (!safeId) return;
  const cookieStr = `${IG_WEB_SESSION_COOKIE}=${safeId}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`;
  res.append('Set-Cookie', cookieStr);
}

export function clearWebSessionCookie(res: Response): void {
  const cookieStr = `${IG_WEB_SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`;
  res.append('Set-Cookie', cookieStr);
}

export function getWebSessionFromRequest(req: Request): IgWebSessionEntry | null {
  const sid =
    typeof req.cookies?.[IG_WEB_SESSION_COOKIE] === 'string'
      ? req.cookies[IG_WEB_SESSION_COOKIE]
      : undefined;
  if (!sid || !/^[a-f0-9]{32,128}$/.test(sid)) return null;
  const entry = webSessions.get(sid);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    webSessions.delete(sid);
    sessionThrottleStates.delete(sid);
    return null;
  }
  if (!entry.cookieJar.get('sessionid')) {
    webSessions.delete(sid);
    sessionThrottleStates.delete(sid);
    return null;
  }
  return entry;
}

export function deleteWebSessionById(sessionId: string | undefined): void {
  if (!sessionId) return;
  webSessions.delete(sessionId);
  sessionThrottleStates.delete(sessionId);
}

export function updateWebSessionCookies(entry: IgWebSessionEntry, headers: Headers): void {
  const { sessionRevoked } = mergeSetCookiesIntoJar(entry.cookieJar, headers);
  const claim = captureWwwClaim(headers);
  if (claim) entry.wwwClaim = claim;
  if (sessionRevoked) {
    entry.needsReconnect = true;
    entry.lastErrorCode = 'session_expired';
    entry.authErrorCount += 1;
  }
}

export function updateWebSessionTokensFromHtml(entry: IgWebSessionEntry, html: string): void {
  if (!html) return;
  const extracted = extractBootstrapTokensFromHtml(html);
  if (extracted.csrfToken) {
    const safeCsrf = sanitizeCookieValue(extracted.csrfToken);
    if (safeCsrf) entry.cookieJar.set('csrftoken', safeCsrf);
  }
  if (extracted.lsdToken) entry.lsdToken = extracted.lsdToken;
  if (extracted.rolloutHash) entry.rolloutHash = extracted.rolloutHash;
}

export function recordWebSessionSuccess(entry: IgWebSessionEntry, headers?: Headers): void {
  if (headers) updateWebSessionCookies(entry, headers);
  entry.lastSuccessAt = Date.now();
  entry.lastValidatedAt = Date.now();
  entry.lastErrorCode = null;
  entry.needsReconnect = false;
  entry.successfulFetchCount += 1;
}

export function recordWebSessionAuthIssue(
  entry: IgWebSessionEntry,
  code: IgAuthErrorCode,
  headers?: Headers
): void {
  if (headers) updateWebSessionCookies(entry, headers);
  entry.lastErrorCode = code;
  entry.authErrorCount += 1;
  if (code === 'session_expired' || code === 'checkpoint_required') {
    entry.needsReconnect = true;
  }
}

/**
 * Per-session concurrency cap, light pacing, and identical-flight deduplication.
 * Prevents a single user's batch retry from blasting Instagram with parallel requests
 * while keeping every session strictly isolated from other users and anonymous cache.
 */
export async function runWithWebSessionThrottle<T>(
  sessionId: string,
  dedupeKey: string,
  fn: () => Promise<T>
): Promise<T> {
  let state = sessionThrottleStates.get(sessionId);
  if (!state) {
    state = { active: 0, queue: [], lastStartedAt: 0, inFlightByKey: new Map() };
    sessionThrottleStates.set(sessionId, state);
  }

  const existing = state.inFlightByKey.get(dedupeKey);
  if (existing) {
    return existing as Promise<T>;
  }

  const acquire = async () => {
    if (state!.active >= MAX_AUTH_CONCURRENCY_PER_SESSION) {
      await new Promise<void>(resolve => state!.queue.push(resolve));
    }
    state!.active += 1;
    const elapsed = Date.now() - state!.lastStartedAt;
    if (elapsed < AUTH_REQUEST_SPACING_MS) {
      await new Promise<void>(resolve => setTimeout(resolve, AUTH_REQUEST_SPACING_MS - elapsed));
    }
    state!.lastStartedAt = Date.now();
  };

  const release = () => {
    state!.active = Math.max(0, state!.active - 1);
    const next = state!.queue.shift();
    if (next) next();
  };

  const promise = (async () => {
    await acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  })();

  state.inFlightByKey.set(dedupeKey, promise);
  try {
    return await promise;
  } finally {
    if (state.inFlightByKey.get(dedupeKey) === promise) {
      state.inFlightByKey.delete(dedupeKey);
    }
  }
}

export function getPublicSessionInfo(entry: IgWebSessionEntry | null) {
  if (!entry) {
    return { connected: false as const };
  }
  return {
    connected: true as const,
    username: entry.username,
    fullName: entry.fullName,
    authMethod: entry.authMethod,
    expiresAt: entry.expiresAt,
    lastValidatedAt: entry.lastValidatedAt,
    lastSuccessAt: entry.lastSuccessAt,
    lastErrorCode: entry.lastErrorCode || null,
    needsReconnect: Boolean(entry.needsReconnect),
    successfulFetchCount: entry.successfulFetchCount,
  };
}

function storeNewWebSession(
  jar: Map<string, string>,
  username: string,
  authMethod: 'password' | 'cookie',
  meta?: {
    fullName?: string;
    userId?: string;
    wwwClaim?: string;
    lsdToken?: string;
    rolloutHash?: string;
  }
): IgWebSessionEntry {
  cleanupMaps();
  const id = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const entry: IgWebSessionEntry = {
    id,
    username: username.replace(/^@/, '').trim() || 'instagram_user',
    fullName: meta?.fullName?.trim() || undefined,
    userId: meta?.userId || jar.get('ds_user_id'),
    cookieJar: jar,
    wwwClaim: meta?.wwwClaim,
    lsdToken: meta?.lsdToken,
    rolloutHash: meta?.rolloutHash,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    authMethod,
    lastValidatedAt: now,
    lastSuccessAt: now,
    lastErrorCode: null,
    needsReconnect: false,
    successfulFetchCount: 0,
    authErrorCount: 0,
  };
  webSessions.set(id, entry);
  return entry;
}

function sanitizeCheckpointUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const resolved = new URL(raw.trim(), 'https://www.instagram.com/');
    if (resolved.protocol !== 'https:') return undefined;
    const host = resolved.hostname.toLowerCase();
    if (host !== 'www.instagram.com' && host !== 'instagram.com' && host !== 'm.instagram.com') {
      return undefined;
    }
    return resolved.toString();
  } catch {
    return undefined;
  }
}

function buildLoginHeaders(
  jar: Map<string, string>,
  meta?: { wwwClaim?: string; lsdToken?: string; rolloutHash?: string },
  referer = 'https://www.instagram.com/accounts/login/',
  profile: 'desktop' | 'mobile' = 'desktop'
): Record<string, string> {
  const csrf = getCsrfFromJar(jar);
  const cookieHeader = buildCookieHeader(jar);
  const headers: Record<string, string> = {
    'User-Agent': profile === 'mobile' ? IG_MOBILE_UA : IG_DESKTOP_UA,
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Content-Type': 'application/x-www-form-urlencoded',
    'X-IG-App-ID': IG_WEB_APP_ID,
    'X-ASBD-ID': IG_ASBD_ID,
    'X-IG-WWW-Claim': meta?.wwwClaim || '0',
    'X-Requested-With': 'XMLHttpRequest',
    Origin: 'https://www.instagram.com',
    Referer: referer,
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'empty',
  };
  if (profile === 'desktop') {
    headers['Sec-CH-UA'] = IG_SEC_CH_UA;
    headers['Sec-CH-UA-Mobile'] = '?0';
    headers['Sec-CH-UA-Platform'] = '"Windows"';
  }
  if (csrf) headers['X-CSRFToken'] = csrf;
  if (meta?.rolloutHash) headers['X-Instagram-AJAX'] = meta.rolloutHash;
  if (meta?.lsdToken) headers['X-FB-LSD'] = meta.lsdToken;
  if (cookieHeader) headers.Cookie = cookieHeader;
  return headers;
}

async function bootstrapCookiesAndTokens(
  jar: Map<string, string>,
  initialPath = 'https://www.instagram.com/accounts/login/',
  profile: 'desktop' | 'mobile' = 'desktop'
): Promise<{ lsdToken?: string; rolloutHash?: string; wwwClaim?: string }> {
  let lsdToken: string | undefined;
  let rolloutHash: string | undefined;
  let wwwClaim: string | undefined;

  let currentUrl = initialPath;
  for (let hop = 0; hop <= 2; hop++) {
    try {
      const existingCookie = buildCookieHeader(jar);
      const reqHeaders: Record<string, string> = {
        'User-Agent': profile === 'mobile' ? IG_MOBILE_UA : IG_DESKTOP_UA,
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Sec-Fetch-Site': 'none',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'document',
        'Upgrade-Insecure-Requests': '1',
        ...(existingCookie ? { Cookie: existingCookie } : {}),
      };
      if (profile === 'desktop') {
        reqHeaders['Sec-CH-UA'] = IG_SEC_CH_UA;
        reqHeaders['Sec-CH-UA-Mobile'] = '?0';
        reqHeaders['Sec-CH-UA-Platform'] = '"Windows"';
      }
      const resp = await fetch(currentUrl, {
        method: 'GET',
        headers: reqHeaders,
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      mergeSetCookiesIntoJar(jar, resp.headers);
      wwwClaim = captureWwwClaim(resp.headers) || wwwClaim;

      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        if (!loc) break;
        const resolved = new URL(loc, currentUrl);
        if (resolved.hostname.endsWith('instagram.com') && resolved.protocol === 'https:') {
          currentUrl = resolved.toString();
          continue;
        }
        break;
      }

      if (resp.ok) {
        const html = await resp.text();
        const extracted = extractBootstrapTokensFromHtml(html);
        if (!jar.get('csrftoken') && extracted.csrfToken) {
          jar.set('csrftoken', extracted.csrfToken);
        }
        lsdToken = extracted.lsdToken || lsdToken;
        rolloutHash = extracted.rolloutHash || rolloutHash;
      }
      break;
    } catch {
      break;
    }
  }

  // Fallback probe on shared_data endpoint if csrftoken is still missing
  if (!jar.get('csrftoken')) {
    try {
      const existingCookie = buildCookieHeader(jar);
      const sd = await fetch('https://www.instagram.com/api/v1/web/data/shared_data/', {
        method: 'GET',
        headers: {
          'User-Agent': IG_DESKTOP_UA,
          'X-IG-App-ID': IG_WEB_APP_ID,
          'X-ASBD-ID': IG_ASBD_ID,
          Accept: 'application/json',
          ...(existingCookie ? { Cookie: existingCookie } : {}),
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(7_000),
      });
      mergeSetCookiesIntoJar(jar, sd.headers);
      wwwClaim = captureWwwClaim(sd.headers) || wwwClaim;
      if (sd.ok) {
        try {
          const json = (await sd.json()) as {
            config?: { csrf_token?: string };
            rollout_hash?: string;
          };
          if (!jar.get('csrftoken') && json?.config?.csrf_token) {
            const safeCsrf = sanitizeCookieValue(json.config.csrf_token);
            if (safeCsrf) jar.set('csrftoken', safeCsrf);
          }
          if (!rolloutHash && json?.rollout_hash) {
            rolloutHash = String(json.rollout_hash);
          }
        } catch {
          // ignore invalid json
        }
      }
    } catch {
      // continue with available cookies
    }
  }

  return { lsdToken, rolloutHash, wwwClaim };
}

async function verifyAuthenticatedSession(
  jar: Map<string, string>,
  meta?: { wwwClaim?: string; lsdToken?: string; rolloutHash?: string }
): Promise<{
  valid: boolean;
  username?: string;
  fullName?: string;
  userId?: string;
  wwwClaim?: string;
  lsdToken?: string;
  rolloutHash?: string;
  reason?: IgVerifyReason;
}> {
  if (!jar.get('sessionid')) {
    return { valid: false, reason: 'session_expired' };
  }

  let wwwClaim = meta?.wwwClaim;
  let lsdToken = meta?.lsdToken;
  let rolloutHash = meta?.rolloutHash;

  // Bare sessionid pasted without csrftoken/mid/ig_did: bootstrap coherent web tokens first using their session
  if (!jar.get('csrftoken') || !jar.get('mid') || !jar.get('ig_did')) {
    const boot = await bootstrapCookiesAndTokens(jar, 'https://www.instagram.com/');
    wwwClaim = boot.wwwClaim || wwwClaim;
    lsdToken = boot.lsdToken || lsdToken;
    rolloutHash = boot.rolloutHash || rolloutHash;
  }

  const cookieHeader = buildCookieHeader(jar);
  if (!cookieHeader) {
    return { valid: false, reason: 'session_expired' };
  }

  let lastReason: IgVerifyReason | undefined;
  let sawExplicitRejection = false;

  // Primary live check: current_user/?edit=true
  try {
    const resp = await fetch('https://www.instagram.com/api/v1/accounts/current_user/?edit=true', {
      method: 'GET',
      headers: {
        'User-Agent': IG_DESKTOP_UA,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        'X-IG-App-ID': IG_WEB_APP_ID,
        'X-ASBD-ID': IG_ASBD_ID,
        'X-IG-WWW-Claim': wwwClaim || '0',
        ...(getCsrfFromJar(jar) ? { 'X-CSRFToken': getCsrfFromJar(jar) } : {}),
        ...(rolloutHash ? { 'X-Instagram-AJAX': rolloutHash } : {}),
        'X-Requested-With': 'XMLHttpRequest',
        'Sec-CH-UA': IG_SEC_CH_UA,
        'Sec-CH-UA-Mobile': '?0',
        'Sec-CH-UA-Platform': '"Windows"',
        Origin: 'https://www.instagram.com',
        Referer: 'https://www.instagram.com/',
        Cookie: cookieHeader,
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(9_000),
    });

    const { sessionRevoked } = mergeSetCookiesIntoJar(jar, resp.headers);
    wwwClaim = captureWwwClaim(resp.headers) || wwwClaim;

    if (sessionRevoked) {
      return { valid: false, reason: 'session_expired' };
    }
    if (resp.status >= 300 && resp.status < 400) {
      const redirReason = isInstagramChallengeOrLoginLocation(resp.headers.get('location'));
      if (redirReason) return { valid: false, reason: redirReason };
    }
    if (resp.status === 429) {
      lastReason = 'rate_limited';
    } else if (resp.ok) {
      const rawText = await resp.text();
      const bodyIssue = inspectAuthResponseStatus(resp.status, resp.headers, rawText);
      if (bodyIssue === 'checkpoint_required' || bodyIssue === 'session_expired') {
        return { valid: false, reason: bodyIssue };
      }
      try {
        const json = JSON.parse(rawText) as {
          user?: { username?: string; full_name?: string; pk?: string | number; pk_id?: string };
        };
        if (json?.user?.username) {
          return {
            valid: true,
            username: String(json.user.username).replace(/^@/, ''),
            fullName: json.user.full_name ? String(json.user.full_name) : undefined,
            userId: json.user.pk_id
              ? String(json.user.pk_id)
              : json.user.pk
              ? String(json.user.pk)
              : jar.get('ds_user_id'),
            wwwClaim,
            lsdToken,
            rolloutHash,
          };
        }
      } catch {
        // Fallback check below
      }
    } else if (resp.status === 401 || resp.status === 403) {
      sawExplicitRejection = true;
      const rawText = await resp.text().catch(() => '');
      lastReason = inspectAuthResponseStatus(resp.status, resp.headers, rawText) || 'session_expired';
    }
  } catch {
    // Fall back to secondary check below
  }

  // Secondary check: lookup own numeric ds_user_id info if available
  const dsUserId = jar.get('ds_user_id');
  if (dsUserId && /^\d{4,20}$/.test(dsUserId) && lastReason !== 'rate_limited') {
    try {
      const resp = await fetch(`https://www.instagram.com/api/v1/users/${dsUserId}/info/`, {
        method: 'GET',
        headers: {
          'User-Agent': IG_MOBILE_UA,
          Accept: 'application/json',
          'X-IG-App-ID': IG_WEB_APP_ID,
          ...(getCsrfFromJar(jar) ? { 'X-CSRFToken': getCsrfFromJar(jar) } : {}),
          'X-Requested-With': 'XMLHttpRequest',
          Cookie: buildCookieHeader(jar),
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(8_000),
      });
      mergeSetCookiesIntoJar(jar, resp.headers);
      wwwClaim = captureWwwClaim(resp.headers) || wwwClaim;
      if (resp.status >= 300 && resp.status < 400) {
        const redirReason = isInstagramChallengeOrLoginLocation(resp.headers.get('location'));
        if (redirReason) return { valid: false, reason: redirReason };
      }
      if (resp.ok) {
        const json = (await resp.json()) as {
          user?: { username?: string; full_name?: string; pk?: string | number };
        };
        if (json?.user?.username) {
          return {
            valid: true,
            username: String(json.user.username).replace(/^@/, ''),
            fullName: json.user.full_name ? String(json.user.full_name) : undefined,
            userId: dsUserId,
            wwwClaim,
            lsdToken,
            rolloutHash,
          };
        }
      }
    } catch {
      // Fallback check below
    }
  }

  // Tertiary check: web_profile_info probe (confirms session works for web API calls)
  if (lastReason !== 'checkpoint_required') {
    try {
      const resp = await fetch(
        'https://www.instagram.com/api/v1/users/web_profile_info/?username=instagram',
        {
          method: 'GET',
          headers: {
            'User-Agent': IG_DESKTOP_UA,
            Accept: 'application/json',
            'X-IG-App-ID': IG_WEB_APP_ID,
            'X-ASBD-ID': IG_ASBD_ID,
            'X-IG-WWW-Claim': wwwClaim || '0',
            ...(getCsrfFromJar(jar) ? { 'X-CSRFToken': getCsrfFromJar(jar) } : {}),
            'X-Requested-With': 'XMLHttpRequest',
            Referer: 'https://www.instagram.com/instagram/',
            Cookie: buildCookieHeader(jar),
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(8_000),
        }
      );
      mergeSetCookiesIntoJar(jar, resp.headers);
      wwwClaim = captureWwwClaim(resp.headers) || wwwClaim;
      if (resp.status >= 300 && resp.status < 400) {
        const redirReason = isInstagramChallengeOrLoginLocation(resp.headers.get('location'));
        if (redirReason) return { valid: false, reason: redirReason };
      }
      if (resp.status === 429) {
        return { valid: false, reason: 'rate_limited' };
      }
      if (resp.ok) {
        return {
          valid: true,
          username: dsUserId ? `user_${dsUserId}` : 'instagram_user',
          userId: dsUserId,
          wwwClaim,
          lsdToken,
          rolloutHash,
        };
      }
      if (resp.status === 401 || resp.status === 403) {
        sawExplicitRejection = true;
      }
    } catch {
      // fall through
    }
  }

  // Only report session_expired when Instagram explicitly rejected the session; otherwise mark transient
  return {
    valid: false,
    reason: lastReason || (sawExplicitRejection ? 'session_expired' : 'transient'),
  };
}

export async function refreshWebSessionHealth(entry: IgWebSessionEntry): Promise<{
  valid: boolean;
  reason?: IgVerifyReason;
}> {
  const check = await verifyAuthenticatedSession(entry.cookieJar, {
    wwwClaim: entry.wwwClaim,
    lsdToken: entry.lsdToken,
    rolloutHash: entry.rolloutHash,
  });
  entry.lastValidatedAt = Date.now();
  if (check.wwwClaim) entry.wwwClaim = check.wwwClaim;
  if (check.lsdToken) entry.lsdToken = check.lsdToken;
  if (check.rolloutHash) entry.rolloutHash = check.rolloutHash;
  if (check.valid) {
    if (check.username && !check.username.startsWith('user_')) {
      entry.username = check.username;
    }
    if (check.fullName) entry.fullName = check.fullName;
    if (check.userId) entry.userId = check.userId;
    entry.needsReconnect = false;
    entry.lastErrorCode = null;
    entry.lastSuccessAt = Date.now();
    return { valid: true };
  }
  if (check.reason === 'transient') {
    // Do not poison an active session during a temporary network timeout or 5xx blip
    return { valid: false, reason: 'transient' };
  }
  entry.lastErrorCode = check.reason || 'session_expired';
  if (check.reason === 'session_expired' || check.reason === 'checkpoint_required') {
    entry.needsReconnect = true;
  }
  return { valid: false, reason: check.reason || 'session_expired' };
}

export type LoginResult =
  | { status: 'authenticated'; session: IgWebSessionEntry }
  | {
      status: 'two_factor_required';
      challengeId: string;
      username: string;
      obfuscatedPhone?: string;
      totpRequired: boolean;
      smsRequired: boolean;
      message: string;
    }
  | {
      status: 'checkpoint_required';
      message: string;
      checkpointUrl?: string;
    }
  | {
      status: 'error';
      code: 'invalid_credentials' | 'rate_limited' | 'upstream_blocked' | 'bad_request';
      message: string;
      httpStatus: number;
    };

export async function loginInstagramWithPassword(
  rawUsername: string,
  rawPassword: string
): Promise<LoginResult> {
  const username = rawUsername.trim().replace(/^@/, '');
  const password = rawPassword;

  if (!username || username.length > 64 || !/^[A-Za-z0-9_.@+\- ]{1,64}$/.test(username)) {
    return {
      status: 'error',
      code: 'bad_request',
      message: 'Please enter a valid Instagram username, email, or phone number.',
      httpStatus: 400,
    };
  }
  if (!password || password.length < 4 || password.length > 256) {
    return {
      status: 'error',
      code: 'bad_request',
      message: 'Please enter your Instagram password.',
      httpStatus: 400,
    };
  }

  const attemptLoginWithProfile = async (
    profile: 'desktop' | 'mobile'
  ): Promise<{ outcome: LoginResult; retryWithAlternateProfile: boolean }> => {
    const jar = new Map<string, string>();
    const boot = await bootstrapCookiesAndTokens(jar, 'https://www.instagram.com/accounts/login/', profile);
    let wwwClaim = boot.wwwClaim;
    let lsdToken = boot.lsdToken;
    let rolloutHash = boot.rolloutHash;

    // Pre-warm home page if mid/ig_did/csrftoken are still incomplete so Instagram sees a coherent browser jar
    if (!jar.get('csrftoken') || (!jar.get('mid') && !jar.get('ig_did'))) {
      const homeBoot = await bootstrapCookiesAndTokens(jar, 'https://www.instagram.com/', profile);
      wwwClaim = homeBoot.wwwClaim || wwwClaim;
      lsdToken = homeBoot.lsdToken || lsdToken;
      rolloutHash = homeBoot.rolloutHash || rolloutHash;
    }

    const ts = Math.floor(Date.now() / 1000);
    const encPassword = `#PWD_INSTAGRAM_BROWSER:0:${ts}:${password}`;
    const body = new URLSearchParams({
      enc_password: encPassword,
      optIntoOneTap: 'false',
      queryParams: '{}',
      trustedDeviceRecords: '{}',
      username,
    });

    const loginEndpoints = [
      'https://www.instagram.com/api/v1/web/accounts/login/ajax/',
      'https://www.instagram.com/accounts/login/ajax/',
    ];

    let data: any = null;
    let sawRateLimit = false;
    let sawCheckpoint = false;
    let checkpointUrl: string | undefined;

    for (let idx = 0; idx < loginEndpoints.length; idx++) {
      const endpoint = loginEndpoints[idx];
      if (idx > 0 && !jar.get('csrftoken')) {
        const retryBoot = await bootstrapCookiesAndTokens(jar, 'https://www.instagram.com/', profile);
        wwwClaim = retryBoot.wwwClaim || wwwClaim;
        lsdToken = retryBoot.lsdToken || lsdToken;
        rolloutHash = retryBoot.rolloutHash || rolloutHash;
      }

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: buildLoginHeaders(
          jar,
          { wwwClaim, lsdToken, rolloutHash },
          'https://www.instagram.com/accounts/login/',
          profile
        ),
        body: body.toString(),
        redirect: 'manual',
        signal: AbortSignal.timeout(12_000),
      });

      mergeSetCookiesIntoJar(jar, resp.headers);
      wwwClaim = captureWwwClaim(resp.headers) || wwwClaim;

      if (resp.status === 429) {
        sawRateLimit = true;
        break;
      }

      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        const redir = isInstagramChallengeOrLoginLocation(loc);
        if (redir === 'checkpoint_required') {
          checkpointUrl = sanitizeCheckpointUrl(loc);
          sawCheckpoint = true;
          break;
        }
        continue;
      }

      const rawText = await resp.text();
      try {
        const parsed = JSON.parse(rawText);
        const msg = String(parsed?.message || '').toLowerCase();
        if (idx === 0 && (msg.includes('csrf') || parsed?.error_type === 'csrf_token_mismatch')) {
          const retryBoot = await bootstrapCookiesAndTokens(jar, 'https://www.instagram.com/', profile);
          wwwClaim = retryBoot.wwwClaim || wwwClaim;
          lsdToken = retryBoot.lsdToken || lsdToken;
          rolloutHash = retryBoot.rolloutHash || rolloutHash;
          continue;
        }
        data = parsed;
        break;
      } catch {
        continue;
      }
    }

    if (sawRateLimit) {
      return {
        retryWithAlternateProfile: false,
        outcome: {
          status: 'error',
          code: 'rate_limited',
          message:
            'Instagram asked to pause login attempts for a few minutes. Wait briefly and tap Log in again, or paste your browser cookie below.',
          httpStatus: 429,
        },
      };
    }

    if (sawCheckpoint) {
      return {
        retryWithAlternateProfile: false,
        outcome: {
          status: 'checkpoint_required',
          checkpointUrl,
          message:
            'Instagram wants to confirm this login. If you did not get a push notification, open the verification link below or check Settings → Accounts Center → Password and security in the Instagram app.',
        },
      };
    }

    if (!data || typeof data !== 'object') {
      return {
        retryWithAlternateProfile: true,
        outcome: {
          status: 'error',
          code: 'upstream_blocked',
          message:
            'Instagram blocked the sign-in request from this server right now. Approve any prompt in the Instagram app and retry, or use your browser cookie.',
          httpStatus: 502,
        },
      };
    }

    if (data?.authenticated === true && jar.get('sessionid')) {
      const check = await verifyAuthenticatedSession(jar, { wwwClaim, lsdToken, rolloutHash });
      if (!check.valid && check.reason === 'checkpoint_required') {
        return {
          retryWithAlternateProfile: false,
          outcome: {
            status: 'checkpoint_required',
            checkpointUrl,
            message:
              'Instagram signed in but asked you to confirm this login. Approve the prompt in the Instagram app, then tap Log in again.',
          },
        };
      }
      const resolvedUsername = check.username || username;
      const session = storeNewWebSession(jar, resolvedUsername, 'password', {
        fullName: check.fullName,
        userId: check.userId || (data.userId ? String(data.userId) : undefined),
        wwwClaim: check.wwwClaim || wwwClaim,
        lsdToken: check.lsdToken || lsdToken,
        rolloutHash: check.rolloutHash || rolloutHash,
      });
      return {
        retryWithAlternateProfile: false,
        outcome: { status: 'authenticated', session },
      };
    }

    if (data?.two_factor_required && data?.two_factor_info?.two_factor_identifier) {
      cleanupMaps();
      const info = data.two_factor_info;
      const challengeId = crypto.randomBytes(24).toString('hex');
      const challenge: PendingTwoFactorEntry = {
        id: challengeId,
        username: String(info.username || username).replace(/^@/, ''),
        identifier: String(info.two_factor_identifier),
        obfuscatedPhone: info.obfuscated_phone_number
          ? String(info.obfuscated_phone_number)
          : undefined,
        totpRequired: Boolean(info.totp_two_factor_on),
        smsRequired: Boolean(info.sms_two_factor_on),
        cookieJar: jar,
        wwwClaim,
        lsdToken,
        rolloutHash,
        attempts: 0,
        expiresAt: Date.now() + CHALLENGE_TTL_MS,
      };
      twoFactorChallenges.set(challengeId, challenge);
      return {
        retryWithAlternateProfile: false,
        outcome: {
          status: 'two_factor_required',
          challengeId,
          username: challenge.username,
          obfuscatedPhone: challenge.obfuscatedPhone,
          totpRequired: challenge.totpRequired,
          smsRequired: challenge.smsRequired,
          message: challenge.totpRequired
            ? 'Enter the 6-digit code from your authenticator app.'
            : challenge.obfuscatedPhone
            ? `Enter the verification code sent to ${challenge.obfuscatedPhone}.`
            : 'Enter your Instagram 2-factor verification code.',
        },
      };
    }

    const msgLower = String(data?.message || '').toLowerCase();
    const errTypeLower = String(data?.error_type || '').toLowerCase();

    if (
      data?.checkpoint_url ||
      msgLower.includes('checkpoint_required') ||
      msgLower.includes('challenge_required') ||
      msgLower.includes('consent_required') ||
      errTypeLower.includes('checkpoint') ||
      errTypeLower.includes('challenge')
    ) {
      return {
        retryWithAlternateProfile: false,
        outcome: {
          status: 'checkpoint_required',
          checkpointUrl: sanitizeCheckpointUrl(data?.checkpoint_url),
          message:
            'Instagram wants to confirm this login. If you did not get a push notification, open the verification link below or check Settings → Accounts Center → Password and security in the Instagram app.',
        },
      };
    }

    if (data?.spam === true || msgLower.includes('please wait a few minutes') || errTypeLower.includes('sentry')) {
      return {
        retryWithAlternateProfile: false,
        outcome: {
          status: 'error',
          code: 'rate_limited',
          message:
            'Instagram asked to pause login attempts for a few minutes. Wait briefly and try again, or use your browser cookie below.',
          httpStatus: 429,
        },
      };
    }

    if (data?.user === false) {
      return {
        retryWithAlternateProfile: false,
        outcome: {
          status: 'error',
          code: 'invalid_credentials',
          message: 'No Instagram account matched that username, email, or phone number.',
          httpStatus: 401,
        },
      };
    }

    if (data?.user === true && data?.authenticated === false) {
      return {
        retryWithAlternateProfile: false,
        outcome: {
          status: 'error',
          code: 'invalid_credentials',
          message: 'That password does not match this Instagram account. Please double-check and try again.',
          httpStatus: 401,
        },
      };
    }

    const upstreamMsg =
      typeof data?.message === 'string' && data.message.trim() && data.message.length < 220
        ? data.message.trim()
        : 'Instagram declined this sign-in attempt right now. Try again shortly or use your browser cookie below.';

    return {
      retryWithAlternateProfile: true,
      outcome: {
        status: 'error',
        code: 'upstream_blocked',
        message: upstreamMsg,
        httpStatus: 401,
      },
    };
  };

  try {
    const first = await attemptLoginWithProfile('desktop');
    if (!first.retryWithAlternateProfile) return first.outcome;
    // Retry once with a clean mobile Safari session if desktop web login was rejected non-fatally
    const second = await attemptLoginWithProfile('mobile');
    return second.outcome;
  } catch {
    return {
      status: 'error',
      code: 'upstream_blocked',
      message:
        'Could not reach Instagram login right now. Try again shortly or paste your browser cookie instead.',
      httpStatus: 502,
    };
  }
}

export async function verifyInstagramTwoFactor(
  challengeId: string,
  rawCode: string,
  methodOrUseRecovery: TwoFactorMethod | boolean = false
): Promise<LoginResult> {
  if (!challengeId || !/^[a-f0-9]{32,96}$/.test(challengeId)) {
    return {
      status: 'error',
      code: 'bad_request',
      message: 'Two-factor session expired. Please log in again.',
      httpStatus: 400,
    };
  }
  const challenge = twoFactorChallenges.get(challengeId);
  if (!challenge || challenge.expiresAt <= Date.now()) {
    twoFactorChallenges.delete(challengeId);
    return {
      status: 'error',
      code: 'bad_request',
      message: 'Two-factor session expired. Please log in again.',
      httpStatus: 400,
    };
  }

  const code = rawCode.replace(/\s+/g, '').trim();
  if (!/^[A-Za-z0-9]{4,12}$/.test(code)) {
    return {
      status: 'error',
      code: 'bad_request',
      message: 'Please enter a valid verification code.',
      httpStatus: 400,
    };
  }

  const chosenMethod: TwoFactorMethod =
    typeof methodOrUseRecovery === 'string'
      ? methodOrUseRecovery
      : methodOrUseRecovery
      ? 'recovery'
      : challenge.totpRequired
      ? 'totp'
      : 'sms';

  const verificationMethodCode =
    chosenMethod === 'recovery' ? '2' : chosenMethod === 'totp' ? '3' : '1';

  challenge.attempts += 1;
  const body = new URLSearchParams({
    username: challenge.username,
    verificationCode: code,
    identifier: challenge.identifier,
    queryParams: '{"next":"/"}',
    verification_method: verificationMethodCode,
  });

  try {
    const twoFactorEndpoints = [
      'https://www.instagram.com/api/v1/web/accounts/login/ajax/two_factor/',
      'https://www.instagram.com/accounts/login/ajax/two_factor/',
    ];

    let data: any = null;
    for (const endpoint of twoFactorEndpoints) {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: buildLoginHeaders(
          challenge.cookieJar,
          {
            wwwClaim: challenge.wwwClaim,
            lsdToken: challenge.lsdToken,
            rolloutHash: challenge.rolloutHash,
          },
          'https://www.instagram.com/accounts/login/two_factor/'
        ),
        body: body.toString(),
        redirect: 'manual',
        signal: AbortSignal.timeout(12_000),
      });

      mergeSetCookiesIntoJar(challenge.cookieJar, resp.headers);
      challenge.wwwClaim = captureWwwClaim(resp.headers) || challenge.wwwClaim;

      if (resp.status === 429) {
        return {
          status: 'error',
          code: 'rate_limited',
          message: 'Instagram rate-limited verification attempts. Please wait a minute and try again.',
          httpStatus: 429,
        };
      }

      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        const redir = isInstagramChallengeOrLoginLocation(loc);
        if (redir === 'checkpoint_required') {
          twoFactorChallenges.delete(challengeId);
          return {
            status: 'checkpoint_required',
            checkpointUrl: sanitizeCheckpointUrl(loc),
            message:
              'Instagram requested a security check after 2FA. Open the verification link below (or check Accounts Center in Instagram), or paste your browser cookie instead.',
          };
        }
        continue;
      }

      const rawText = await resp.text();
      try {
        data = JSON.parse(rawText);
        break;
      } catch {
        continue;
      }
    }

    if (!data || typeof data !== 'object') {
      return {
        status: 'error',
        code: 'upstream_blocked',
        message: 'Unexpected response from Instagram verification.',
        httpStatus: 502,
      };
    }

    if (data?.authenticated === true && challenge.cookieJar.get('sessionid')) {
      twoFactorChallenges.delete(challengeId);
      const check = await verifyAuthenticatedSession(challenge.cookieJar, {
        wwwClaim: challenge.wwwClaim,
        lsdToken: challenge.lsdToken,
        rolloutHash: challenge.rolloutHash,
      });
      if (!check.valid && check.reason === 'checkpoint_required') {
        return {
          status: 'checkpoint_required',
          message:
            'Instagram requested a security checkpoint after 2FA. Approve the login in your Instagram app or paste your browser sessionid cookie instead.',
        };
      }
      const session = storeNewWebSession(
        challenge.cookieJar,
        check.username || challenge.username,
        'password',
        {
          fullName: check.fullName,
          userId: check.userId,
          wwwClaim: check.wwwClaim || challenge.wwwClaim,
          lsdToken: check.lsdToken || challenge.lsdToken,
          rolloutHash: check.rolloutHash || challenge.rolloutHash,
        }
      );
      return { status: 'authenticated', session };
    }

    const msgLower = String(data?.message || '').toLowerCase();
    if (data?.checkpoint_url || msgLower.includes('checkpoint_required') || msgLower.includes('challenge_required')) {
      twoFactorChallenges.delete(challengeId);
      return {
        status: 'checkpoint_required',
        checkpointUrl: sanitizeCheckpointUrl(data?.checkpoint_url),
        message:
          'Instagram requested a security check after 2FA. Open the verification link below (or check Accounts Center in Instagram), or paste your browser cookie instead.',
      };
    }

    if (challenge.attempts >= MAX_TWO_FACTOR_ATTEMPTS) {
      twoFactorChallenges.delete(challengeId);
      return {
        status: 'error',
        code: 'invalid_credentials',
        message: 'Too many invalid verification attempts. Please start login again.',
        httpStatus: 401,
      };
    }

    return {
      status: 'error',
      code: 'invalid_credentials',
      message:
        typeof data?.message === 'string' && data.message.trim()
          ? data.message.trim()
          : 'Invalid verification code. Please check the code and try again.',
      httpStatus: 401,
    };
  } catch {
    return {
      status: 'error',
      code: 'upstream_blocked',
      message: 'Could not verify the code with Instagram right now.',
      httpStatus: 502,
    };
  }
}

function stripSurroundingQuotes(raw: string): string {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

export function parseRawInstagramCookieInput(rawInput: string): Map<string, string> | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 16_384) return null;
  if (trimmed.includes('\0')) return null;

  const jar = new Map<string, string>();

  // 1) Support Cookie-Editor JSON array export (popular on Android Kiwi/Firefox & iOS Safari)
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (!item || typeof item !== 'object') continue;
          const record = item as { name?: unknown; value?: unknown };
          if (typeof record.name !== 'string' || typeof record.value !== 'string') continue;
          const key = record.name.trim().toLowerCase();
          if (!ALLOWED_COOKIE_KEYS.has(key)) continue;
          const val = sanitizeCookieValue(stripSurroundingQuotes(record.value));
          if (val) jar.set(key, val);
        }
      }
    } catch {
      return null;
    }
  } else if (trimmed.includes('=')) {
    // 2) Support full Cookie header, Netscape/multi-line pastes, or sessionid=...
    const normalized = trimmed.replace(/^cookie:\s*/i, '').replace(/[\r\n]+/g, '; ');
    for (const part of normalized.split(';')) {
      const eqIdx = part.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = part.slice(0, eqIdx).trim().toLowerCase();
      if (!ALLOWED_COOKIE_KEYS.has(key)) continue;
      const val = sanitizeCookieValue(stripSurroundingQuotes(part.slice(eqIdx + 1)));
      if (val) jar.set(key, val);
    }
  } else {
    // 3) Support bare sessionid value (rejecting raw CR/LF inside the value)
    if (/[\r\n]/.test(trimmed)) return null;
    const safeSession = sanitizeCookieValue(stripSurroundingQuotes(trimmed));
    if (!safeSession || safeSession.length < 16) return null;
    jar.set('sessionid', safeSession);
  }

  const sessionId = jar.get('sessionid');
  if (!sessionId || sessionId.length < 16) return null;

  if (!jar.get('ds_user_id')) {
    const decoded = (() => {
      try {
        return decodeURIComponent(sessionId);
      } catch {
        return sessionId;
      }
    })();
    const idMatch = decoded.match(/^(\d{4,20}):/);
    if (idMatch?.[1]) {
      jar.set('ds_user_id', idMatch[1]);
    }
  }

  return jar;
}

export async function loginInstagramWithCookies(rawCookieInput: string): Promise<LoginResult> {
  const jar = parseRawInstagramCookieInput(rawCookieInput);
  if (!jar) {
    return {
      status: 'error',
      code: 'bad_request',
      message: 'Please paste a valid Instagram sessionid cookie value.',
      httpStatus: 400,
    };
  }

  const check = await verifyAuthenticatedSession(jar);
  if (!check.valid) {
    if (check.reason === 'checkpoint_required') {
      return {
        status: 'checkpoint_required',
        message:
          'Instagram flagged that session for a security checkpoint. Open instagram.com in your browser, clear the prompt, and paste the fresh sessionid cookie.',
      };
    }
    if (check.reason === 'rate_limited') {
      return {
        status: 'error',
        code: 'rate_limited',
        message: 'Instagram temporarily rate-limited verification requests. Please wait a minute and try again.',
        httpStatus: 429,
      };
    }
    if (check.reason === 'transient') {
      return {
        status: 'error',
        code: 'upstream_blocked',
        message: 'Could not reach Instagram to verify that session cookie right now. Please try again in a moment.',
        httpStatus: 502,
      };
    }
    return {
      status: 'error',
      code: 'invalid_credentials',
      message:
        'That Instagram session cookie appears invalid or expired. Please sign in to Instagram in your browser and copy a fresh sessionid.',
      httpStatus: 401,
    };
  }

  const session = storeNewWebSession(
    jar,
    check.username || (jar.get('ds_user_id') ? `user_${jar.get('ds_user_id')}` : 'instagram_user'),
    'cookie',
    {
      fullName: check.fullName,
      userId: check.userId,
      wwwClaim: check.wwwClaim,
      lsdToken: check.lsdToken,
      rolloutHash: check.rolloutHash,
    }
  );
  return { status: 'authenticated', session };
}
