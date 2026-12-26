import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_DEFAULT_TTL_MS = 60 * 60 * 1000; // 1 hour fallback
const MAX_SESSIONS = 5000;

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

export interface InstagramUserProfile {
  id: string;
  username: string;
  accountType?: string;
  mediaCount?: number;
}

export interface InstagramSessionEntry {
  accessToken: string;
  user: InstagramUserProfile;
  expiresAt: number;
}

interface PendingStateEntry {
  nonceHash: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __igOauthPendingStates?: Map<string, PendingStateEntry>;
  __igOauthSessions?: Map<string, InstagramSessionEntry>;
};

const pendingStates = (globalStore.__igOauthPendingStates ??= new Map());
const sessions = (globalStore.__igOauthSessions ??= new Map());

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  try {
    return new URL(getAppUrl()).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader || typeof originHeader !== 'string') return false;
  return originHeader === getExpectedOrigin();
}

export function getInstagramRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

export function isInstagramOAuthConfigured(): boolean {
  return Boolean(
    process.env['INSTAGRAM_CLIENT_ID']?.trim() &&
      process.env['INSTAGRAM_CLIENT_SECRET']?.trim()
  );
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): boolean {
  if (!incomingState || !cookieNonce) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return false;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  return (
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf)
  );
}

export function saveInstagramSession(
  sessionId: string,
  accessToken: string,
  user: InstagramUserProfile,
  ttlMs = SESSION_DEFAULT_TTL_MS
): InstagramSessionEntry {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  const safeTtl = Number.isFinite(ttlMs) && ttlMs > 60_000 ? ttlMs : SESSION_DEFAULT_TTL_MS;
  const entry: InstagramSessionEntry = {
    accessToken,
    user,
    expiresAt: now + safeTtl,
  };
  sessions.set(sessionId, entry);
  return entry;
}

export function getInstagramSession(sessionId: string | undefined): InstagramSessionEntry | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function deleteInstagramSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function sanitizeInstagramAuthCode(rawCode: string): string {
  // Meta appends "#_" to the end of the authorization code in redirects.
  return rawCode.replace(/#_$/, '').trim();
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Instagram connected. This window should close automatically.'
    : 'Instagram sign-in could not be completed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Instagram Sign-In</title></head>
  <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:24px;text-align:center;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
