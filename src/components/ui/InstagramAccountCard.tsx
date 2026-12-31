import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  Instagram,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Monitor,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  User,
} from 'lucide-react';
import { IosInsetGroup, IosListRow } from '../ios/IosInsetGroup';

export interface ImportedInstagramApiMediaItem {
  id: string;
  permalink: string;
  mediaType: 'image' | 'video' | 'carousel';
  mediaUrl?: string;
  thumbnailUrl?: string;
  slides?: { url: string; type: 'image' | 'video' }[];
  caption: string;
  username: string;
  timestampMs?: number;
}

interface InstagramStatusResponse {
  configured: boolean;
  connected: boolean;
  redirectUri: string;
  user?: {
    id: string;
    username: string;
    accountType?: string;
    mediaCount?: number;
  };
  expiresAt?: number;
}

export interface WebSessionStatusResponse {
  connected: boolean;
  username?: string;
  fullName?: string;
  authMethod?: 'password' | 'cookie';
  expiresAt?: number;
  lastValidatedAt?: number;
  lastSuccessAt?: number;
  lastErrorCode?: 'session_expired' | 'checkpoint_required' | 'rate_limited' | null;
  needsReconnect?: boolean;
  successfulFetchCount?: number;
}

interface TwoFactorState {
  challengeId: string;
  username: string;
  obfuscatedPhone?: string;
  totpRequired: boolean;
  smsRequired: boolean;
  message: string;
}

interface CheckpointPromptState {
  message: string;
  checkpointUrl?: string;
}

function normalizeSafeCheckpointUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return undefined;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'www.instagram.com' && host !== 'instagram.com' && host !== 'm.instagram.com') {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

interface InstagramAccountCardProps {
  onImportItems?: (items: ImportedInstagramApiMediaItem[], username: string) => Promise<{
    added: number;
    updated: number;
  }>;
  onRetryRestrictedPosts?: () => Promise<number>;
  onSessionChange?: (status: WebSessionStatusResponse) => void;
  onConnected?: (username: string) => void;
  onNotify: (message: string, tone?: 'default' | 'success' | 'error') => void;
  compact?: boolean;
}

export const InstagramAccountCard: React.FC<InstagramAccountCardProps> = ({
  onImportItems,
  onRetryRestrictedPosts,
  onSessionChange,
  onConnected,
  onNotify,
  compact = false,
}) => {
  // Web login session state (used for age-restricted & login-gated posts)
  const [webSession, setWebSession] = useState<WebSessionStatusResponse | null>(null);
  const [loadingWebSession, setLoadingWebSession] = useState(true);
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [webError, setWebError] = useState<string | null>(null);
  const [checkpointPrompt, setCheckpointPrompt] = useState<CheckpointPromptState | null>(null);
  const [twoFactor, setTwoFactor] = useState<TwoFactorState | null>(null);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [twoFactorMethod, setTwoFactorMethod] = useState<'totp' | 'sms' | 'recovery'>('totp');
  const [showCookieSection, setShowCookieSection] = useState(false);
  const [cookieGuideMode, setCookieGuideMode] = useState<'phone' | 'desktop'>(() => {
    if (typeof navigator === 'undefined') return 'desktop';
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ? 'phone' : 'desktop';
  });
  const [cookieInput, setCookieInput] = useState('');
  const [retryingRestricted, setRetryingRestricted] = useState(false);
  const [verifyingSession, setVerifyingSession] = useState(false);
  const [loggingOutWeb, setLoggingOutWeb] = useState(false);

  // Official Meta OAuth state (optional developer connection)
  const [status, setStatus] = useState<InstagramStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(!compact);
  const [showAdvancedOAuth, setShowAdvancedOAuth] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);
  const [showOAuthDetails, setShowOAuthDetails] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const callbackUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/auth/callback`
      : status?.redirectUri || '';

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const applyWebSessionUpdate = useCallback(
    (next: WebSessionStatusResponse) => {
      setWebSession(next);
      onSessionChange?.(next);
    },
    [onSessionChange]
  );

  const fetchWebSessionStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/instagram-web/status', {
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) throw new Error('status error');
      const data = (await res.json()) as WebSessionStatusResponse;
      applyWebSessionUpdate(data);
    } catch {
      setWebSession(prev => prev ?? { connected: false });
    } finally {
      setLoadingWebSession(false);
    }
  }, [applyWebSessionUpdate]);

  const fetchStatus = useCallback(async () => {
    if (compact) return;
    try {
      const res = await fetch('/api/auth/instagram/status', {
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) throw new Error('Could not check Instagram connection status.');
      const data = (await res.json()) as InstagramStatusResponse;
      setStatus(data);
    } catch {
      setStatus(prev => prev ?? { configured: false, connected: false, redirectUri: callbackUrl });
    } finally {
      setLoadingStatus(false);
    }
  }, [callbackUrl, compact]);

  useEffect(() => {
    void fetchWebSessionStatus();
    if (!compact) {
      void fetchStatus();
    }
  }, [fetchWebSessionStatus, fetchStatus, compact]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      const data = event.data as { type?: string; error?: string } | null;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'OAUTH_AUTH_SUCCESS') {
        clearPollTimer();
        popupRef.current = null;
        setConnecting(false);
        setError(null);
        void fetchStatus();
        onNotify('Instagram account connected.', 'success');
      } else if (data.type === 'OAUTH_AUTH_ERROR') {
        clearPollTimer();
        popupRef.current = null;
        setConnecting(false);
        const msg = data.error || 'Instagram sign-in was not completed.';
        setError(msg);
        onNotify(msg, 'error');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      clearPollTimer();
    };
  }, [clearPollTimer, fetchStatus, onNotify]);

  const handleAfterWebConnected = async (username: string) => {
    setLoginPassword('');
    setTwoFactor(null);
    setTwoFactorCode('');
    setCookieInput('');
    setCheckpointPrompt(null);
    setShowCookieSection(false);
    setWebError(null);
    onConnected?.(username);
    if (onRetryRestrictedPosts) {
      try {
        const queued = await onRetryRestrictedPosts();
        if (queued > 0) {
          onNotify(
            `Signed in as @${username}. Re-fetching ${queued} blocked ${queued === 1 ? 'post' : 'posts'} now.`,
            'success'
          );
          return;
        }
      } catch {
        // Ignore retry error; still report login success
      }
    }
    onNotify(`Signed in as @${username}. Age-restricted posts are now unlocked.`, 'success');
  };

  const submitPasswordLogin = async () => {
    if (!loginUsername.trim() || !loginPassword) {
      setWebError('Please enter your Instagram username and password.');
      return;
    }
    setLoggingIn(true);
    setWebError(null);
    setCheckpointPrompt(null);
    try {
      const res = await fetch('/api/auth/instagram-web/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        credentials: 'include',
        body: JSON.stringify({
          username: loginUsername.trim(),
          password: loginPassword,
        }),
      });
      const data = await res.json();
      if (data?.twoFactorRequired && data?.challengeId) {
        setTwoFactor({
          challengeId: data.challengeId,
          username: data.username || loginUsername.trim(),
          obfuscatedPhone: data.obfuscatedPhone,
          totpRequired: Boolean(data.totpRequired),
          smsRequired: Boolean(data.smsRequired),
          message: data.message || 'Enter your 2-factor verification code.',
        });
        setTwoFactorCode('');
        setTwoFactorMethod(data.totpRequired ? 'totp' : data.smsRequired ? 'sms' : 'recovery');
        setLoginPassword('');
        return;
      }
      if (!res.ok || !data?.connected) {
        if (data?.checkpointRequired) {
          setCheckpointPrompt({
            message:
              data?.error ||
              'Instagram wants to confirm this login before allowing access.',
            checkpointUrl: normalizeSafeCheckpointUrl(data?.checkpointUrl),
          });
          setShowCookieSection(false);
          return;
        }
        if (data?.rateLimited) {
          setShowCookieSection(true);
        }
        setWebError(data?.error || 'Could not sign in to Instagram.');
        return;
      }
      applyWebSessionUpdate(data as WebSessionStatusResponse);
      await handleAfterWebConnected(data.username || loginUsername.trim());
    } catch {
      setWebError('Could not reach the server to sign in. Please try again.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleWebPasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitPasswordLogin();
  };

  const handlePasteTwoFactorCode = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const cleaned = text.replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
      if (cleaned) {
        setTwoFactorCode(cleaned);
        setWebError(null);
      }
    } catch {
      onNotify('Paste your code into the box above.');
    }
  };

  const handleVerifyTwoFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!twoFactor || !twoFactorCode.trim()) {
      setWebError('Please enter your verification code.');
      return;
    }
    setLoggingIn(true);
    setWebError(null);
    try {
      const res = await fetch('/api/auth/instagram-web/two-factor', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        credentials: 'include',
        body: JSON.stringify({
          challengeId: twoFactor.challengeId,
          code: twoFactorCode.trim(),
          method: twoFactorMethod,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.connected) {
        if (data?.checkpointRequired) {
          setTwoFactor(null);
          setTwoFactorCode('');
          setCheckpointPrompt({
            message:
              data?.error ||
              'Instagram requested a security check after 2FA. Open the verification link below or check Accounts Center in Instagram.',
            checkpointUrl: normalizeSafeCheckpointUrl(data?.checkpointUrl),
          });
          return;
        }
        setWebError(data?.error || 'Invalid verification code.');
        return;
      }
      applyWebSessionUpdate(data as WebSessionStatusResponse);
      await handleAfterWebConnected(data.username || twoFactor.username);
    } catch {
      setWebError('Could not verify code right now. Please try again.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleCookieLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cookieInput.trim()) {
      setWebError('Please paste your Instagram sessionid cookie.');
      return;
    }
    setLoggingIn(true);
    setWebError(null);
    setCheckpointPrompt(null);
    try {
      const res = await fetch('/api/auth/instagram-web/cookie-login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        credentials: 'include',
        body: JSON.stringify({ cookie: cookieInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data?.connected) {
        setWebError(data?.error || 'Could not verify that sessionid cookie.');
        return;
      }
      applyWebSessionUpdate(data as WebSessionStatusResponse);
      await handleAfterWebConnected(data.username || 'instagram_user');
    } catch {
      setWebError('Could not verify the cookie right now. Please try again.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handlePasteCookie = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        setCookieInput(text.trim());
        setWebError(null);
      }
    } catch {
      onNotify('Long-press inside the box to paste your cookie.');
    }
  };

  const handleWebLogout = async () => {
    setLoggingOutWeb(true);
    setWebError(null);
    setCheckpointPrompt(null);
    try {
      await fetch('/api/auth/instagram-web/logout', {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
      });
      applyWebSessionUpdate({ connected: false });
      setTwoFactor(null);
      setLoginPassword('');
      onNotify('Signed out of Instagram.');
    } catch {
      setWebError('Could not sign out right now.');
    } finally {
      setLoggingOutWeb(false);
    }
  };

  const handleVerifyWebSession = async () => {
    setVerifyingSession(true);
    setWebError(null);
    try {
      const res = await fetch('/api/auth/instagram-web/verify', {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        setWebError(data?.error || 'Could not test your Instagram session right now.');
        return;
      }
      applyWebSessionUpdate(data as WebSessionStatusResponse);
      if (data?.valid) {
        onNotify(`Session for @${data.username || webSession?.username || 'instagram_user'} is active and healthy.`, 'success');
      } else if (data?.reason === 'checkpoint_required') {
        setWebError('Instagram requested a security check. Approve the login in your Instagram app or paste a fresh cookie.');
      } else if (data?.reason === 'rate_limited') {
        setWebError('Instagram temporarily paused checks. Wait a minute and test again.');
      } else if (data?.reason === 'transient') {
        setWebError('Could not reach Instagram right now to verify your session. Your saved session was kept — try again shortly.');
      } else {
        setWebError('Your Instagram session expired. Sign out and log in again or paste a fresh sessionid cookie.');
      }
    } catch {
      setWebError('Could not reach the server to test your session.');
    } finally {
      setVerifyingSession(false);
    }
  };

  const handleRetryRestricted = async () => {
    if (!onRetryRestrictedPosts) return;
    setRetryingRestricted(true);
    try {
      const queued = await onRetryRestrictedPosts();
      if (queued > 0) {
        onNotify(`Re-queued ${queued} age-restricted / login-only ${queued === 1 ? 'post' : 'posts'}.`, 'success');
      } else {
        onNotify('No age-restricted or login-only posts waiting to retry.');
      }
    } finally {
      setRetryingRestricted(false);
    }
  };

  const handleConnect = async () => {
    setError(null);
    setConnecting(true);
    try {
      const res = await fetch('/api/auth/instagram/url', {
        credentials: 'include',
        cache: 'no-store',
      });
      const data = (await res.json()) as {
        configured?: boolean;
        url?: string;
        error?: string;
      };
      if (!res.ok || !data.url) {
        setConnecting(false);
        const msg = data.error || 'Instagram sign-in is not configured yet.';
        setError(msg);
        return;
      }

      const authWindow = window.open(
        data.url,
        'instagram_oauth_popup',
        'width=600,height=720,menubar=no,toolbar=no,status=no'
      );

      if (!authWindow) {
        setConnecting(false);
        setError('Popup blocked by your browser. Allow popups for this site and try again.');
        return;
      }

      popupRef.current = authWindow;
      clearPollTimer();
      pollTimerRef.current = window.setInterval(() => {
        if (!popupRef.current || popupRef.current.closed) {
          clearPollTimer();
          popupRef.current = null;
          setConnecting(false);
          void fetchStatus();
        }
      }, 500);
    } catch {
      setConnecting(false);
      setError('Could not start Instagram sign-in. Please try again.');
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/instagram/logout', {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Could not disconnect account.');
      setStatus(prev =>
        prev ? { ...prev, connected: false, user: undefined, expiresAt: undefined } : prev
      );
      onNotify('Instagram account disconnected.');
    } catch {
      setError('Could not disconnect Instagram. Please try again.');
    } finally {
      setDisconnecting(false);
    }
  };

  const handleImportMedia = async () => {
    setImporting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/instagram/import-media', {
        method: 'POST',
        credentials: 'include',
      });
      const data = (await res.json()) as {
        items?: ImportedInstagramApiMediaItem[];
        username?: string;
        hasMore?: boolean;
        error?: string;
      };
      if (res.status === 401) {
        void fetchStatus();
        throw new Error('Your Instagram session expired. Please reconnect.');
      }
      if (!res.ok || !Array.isArray(data.items)) {
        throw new Error(data.error || 'Could not fetch posts from Instagram.');
      }
      if (!onImportItems) return;
      const { added, updated } = await onImportItems(
        data.items,
        data.username || status?.user?.username || 'instagram_user'
      );
      const summary =
        added === 0 && updated === 0
          ? 'Your published posts & reels are already up to date.'
          : `Synced ${added} new and updated ${updated} existing ${added + updated === 1 ? 'post' : 'posts'}.`;
      onNotify(data.hasMore ? `${summary} (Latest 100 items fetched.)` : summary, 'success');
    } catch (err: any) {
      const msg = err?.message || 'Failed to import media from Instagram.';
      setError(msg);
      onNotify(msg, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleCopyCallback = async () => {
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      onNotify('Could not copy callback URL.', 'error');
    }
  };

  const loginBody = (
    <>
      {loadingWebSession ? (
        <IosListRow
          icon={<Loader2 className="w-4 h-4 animate-spin" style={{ color: 'var(--ios-secondary-label)' }} />}
          label="Checking Instagram session…"
        />
      ) : webSession?.connected ? (
        <>
          <IosListRow
            icon={
              webSession.needsReconnect ? (
                <ShieldAlert className="w-4 h-4" style={{ color: 'var(--ios-orange)' }} />
              ) : (
                <ShieldCheck className="w-4 h-4" style={{ color: 'var(--ios-green)' }} />
              )
            }
            label={`Signed in as @${webSession.username || 'instagram_user'}`}
            subtitle={
              webSession.needsReconnect
                ? webSession.lastErrorCode === 'checkpoint_required'
                  ? 'Security check needed — approve in Instagram or sign in again'
                  : 'Session expired — sign in again to unlock restricted posts'
                : `${webSession.authMethod === 'cookie' ? 'Browser session cookie' : 'Instagram account'}${
                    typeof webSession.successfulFetchCount === 'number' && webSession.successfulFetchCount > 0
                      ? ` · ${webSession.successfulFetchCount} fetched`
                      : ''
                  }`
            }
            trailing={
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={verifyingSession || loggingOutWeb}
                  onClick={() => void handleVerifyWebSession()}
                  className="ios-btn-secondary px-2.5 min-h-[34px] rounded-[8px] text-xs font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-60"
                >
                  {verifyingSession ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  <span>Test</span>
                </button>
                <button
                  type="button"
                  disabled={loggingOutWeb}
                  onClick={() => void handleWebLogout()}
                  className="ios-btn-secondary px-2.5 min-h-[34px] rounded-[8px] text-xs font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-60"
                >
                  {loggingOutWeb ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <LogOut className="w-3.5 h-3.5" />
                  )}
                  <span>Sign out</span>
                </button>
              </div>
            }
          />
          {onRetryRestrictedPosts && (
            <IosListRow
              icon={<RefreshCw className="w-4 h-4" style={{ color: 'var(--ios-label)' }} />}
              label="Unlock blocked posts"
              subtitle="Re-fetch any age-restricted or login-only bookmarks now"
              trailing={
                <button
                  type="button"
                  disabled={retryingRestricted}
                  onClick={() => void handleRetryRestricted()}
                  className="ios-btn-primary px-3 min-h-[34px] rounded-[8px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                >
                  {retryingRestricted ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>Retry now</span>
                </button>
              }
            />
          )}
        </>
      ) : twoFactor ? (
        <form onSubmit={e => void handleVerifyTwoFactor(e)} className="px-4 py-4 space-y-3">
          <div className="space-y-1">
            <div className="text-[13px] font-semibold" style={{ color: 'var(--ios-label)' }}>
              Enter verification code for @{twoFactor.username}
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--ios-secondary-label)' }}>
              {twoFactorMethod === 'recovery'
                ? 'Enter one of your 8-digit backup recovery codes.'
                : twoFactorMethod === 'sms' && twoFactor.obfuscatedPhone
                ? `Enter the SMS code sent to ${twoFactor.obfuscatedPhone}.`
                : twoFactorMethod === 'totp'
                ? 'Enter the 6-digit code from your authenticator app.'
                : twoFactor.message}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(twoFactor.totpRequired || (!twoFactor.smsRequired && !twoFactor.totpRequired)) && (
              <button
                type="button"
                onClick={() => {
                  setTwoFactorMethod('totp');
                  setTwoFactorCode('');
                }}
                className={`px-3 min-h-[32px] rounded-[8px] text-xs font-semibold transition-colors ${
                  twoFactorMethod === 'totp' ? 'ios-btn-primary' : 'ios-btn-secondary'
                }`}
              >
                Authenticator
              </button>
            )}
            {twoFactor.smsRequired && (
              <button
                type="button"
                onClick={() => {
                  setTwoFactorMethod('sms');
                  setTwoFactorCode('');
                }}
                className={`px-3 min-h-[32px] rounded-[8px] text-xs font-semibold transition-colors ${
                  twoFactorMethod === 'sms' ? 'ios-btn-primary' : 'ios-btn-secondary'
                }`}
              >
                SMS
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setTwoFactorMethod('recovery');
                setTwoFactorCode('');
              }}
              className={`px-3 min-h-[32px] rounded-[8px] text-xs font-semibold transition-colors ${
                twoFactorMethod === 'recovery' ? 'ios-btn-primary' : 'ios-btn-secondary'
              }`}
            >
              Backup code
            </button>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={twoFactorCode}
              onChange={e => setTwoFactorCode(e.target.value)}
              placeholder={twoFactorMethod === 'recovery' ? 'Backup code' : '6-digit code'}
              className="ios-input flex-1 px-3 min-h-[42px] rounded-[8px] text-sm font-mono tracking-wider"
              disabled={loggingIn}
              autoFocus
            />
            <button
              type="button"
              onClick={() => void handlePasteTwoFactorCode()}
              className="ios-btn-secondary px-3 min-h-[42px] rounded-[8px] text-xs font-semibold whitespace-nowrap"
            >
              Paste
            </button>
          </div>

          <div className="flex items-center justify-end gap-2 pt-0.5">
            <button
              type="button"
              disabled={loggingIn}
              onClick={() => {
                setTwoFactor(null);
                setTwoFactorCode('');
                setWebError(null);
              }}
              className="ios-btn-secondary px-3 min-h-[38px] rounded-[8px] text-xs font-semibold"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={loggingIn || !twoFactorCode.trim()}
              className="ios-btn-primary px-4 min-h-[38px] rounded-[8px] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              {loggingIn && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Verify & continue</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="px-4 py-4 space-y-3">
          {!compact && (
            <p className="text-xs leading-relaxed" style={{ color: 'var(--ios-secondary-label)' }}>
              Sign in with your Instagram account to view age-restricted and login-only posts seamlessly.
            </p>
          )}

          {checkpointPrompt && (
            <div
              className="rounded-[10px] p-3 space-y-2.5 border"
              style={{
                backgroundColor: 'var(--ios-orange-tint)',
                borderColor: 'var(--ios-separator)',
              }}
            >
              <div className="flex items-start gap-2 text-xs leading-relaxed" style={{ color: 'var(--ios-label)' }}>
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--ios-orange)' }} />
                <span>{checkpointPrompt.message}</span>
              </div>
              <ul className="text-[11.5px] leading-relaxed list-disc pl-5 space-y-0.5" style={{ color: 'var(--ios-secondary-label)' }}>
                <li>Instagram often skips push pop-ups for server logins. Tap <strong>Open verification link</strong> below while signed in.</li>
                <li>Or in the Instagram app: <strong>Profile → Menu → Accounts Center → Password and security → Where you&apos;re logged in</strong>.</li>
                <li>Also check your email or SMS from Instagram for a security link.</li>
              </ul>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={checkpointPrompt.checkpointUrl || 'https://www.instagram.com/accounts/login_activity/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ios-btn-secondary px-3 min-h-[36px] rounded-[8px] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>1. Open verification link</span>
                </a>
                {loginUsername.trim() && loginPassword && (
                  <button
                    type="button"
                    disabled={loggingIn}
                    onClick={() => void submitPasswordLogin()}
                    className="ios-btn-primary px-3 min-h-[36px] rounded-[8px] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {loggingIn ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>2. I approved it — Log in</span>
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowCookieSection(true)}
                className="text-[11.5px] font-medium underline"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                No prompt showing? Sign in with your browser cookie instead
              </button>
            </div>
          )}

          <form onSubmit={e => void handleWebPasswordLogin(e)} className="space-y-2.5">
            <div className={compact ? 'space-y-2.5' : 'grid grid-cols-1 sm:grid-cols-2 gap-2.5'}>
              <div className="relative">
                <User
                  className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--ios-tertiary-label)' }}
                />
                <input
                  type="text"
                  name="instagram_username"
                  autoComplete="username"
                  placeholder="Username, email, or phone"
                  aria-label="Instagram username or ID"
                  value={loginUsername}
                  onChange={e => setLoginUsername(e.target.value)}
                  disabled={loggingIn}
                  className="ios-input w-full pl-9 pr-3 min-h-[42px] rounded-[10px] text-[13.5px]"
                />
              </div>
              <div className="relative">
                <Lock
                  className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--ios-tertiary-label)' }}
                />
                <input
                  type={showPassword ? 'text' : 'password'}
                  name="instagram_password"
                  autoComplete="current-password"
                  placeholder="Password"
                  aria-label="Instagram password"
                  value={loginPassword}
                  onChange={e => setLoginPassword(e.target.value)}
                  disabled={loggingIn}
                  className="ios-input w-full pl-9 pr-10 min-h-[42px] rounded-[10px] text-[13.5px]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(prev => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-[7px] hover:bg-[var(--ios-fill)]"
                  style={{ color: 'var(--ios-tertiary-label)' }}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loggingIn || !loginUsername.trim() || !loginPassword}
              className="ios-btn-primary w-full min-h-[42px] rounded-[10px] text-[13.5px] font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {loggingIn ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Connecting to Instagram…</span>
                </>
              ) : (
                <span>Log in to Instagram</span>
              )}
            </button>

            <div className="flex items-center justify-center pt-0.5">
              <button
                type="button"
                onClick={() => setShowCookieSection(prev => !prev)}
                className="inline-flex items-center gap-1 text-xs font-medium hover:underline py-1"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>{showCookieSection ? 'Hide cookie option' : 'Having trouble? Use browser cookie'}</span>
                {showCookieSection ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>
          </form>

          {showCookieSection && (
            <form
              onSubmit={e => void handleCookieLogin(e)}
              className="pt-3 border-t space-y-2.5"
              style={{ borderColor: 'var(--ios-separator)' }}
            >
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCookieGuideMode('phone')}
                  className={`px-3 min-h-[30px] rounded-[8px] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                    cookieGuideMode === 'phone' ? 'ios-btn-primary' : 'ios-btn-secondary'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>On Phone</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCookieGuideMode('desktop')}
                  className={`px-3 min-h-[30px] rounded-[8px] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                    cookieGuideMode === 'desktop' ? 'ios-btn-primary' : 'ios-btn-secondary'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>On Computer</span>
                </button>
              </div>

              {cookieGuideMode === 'phone' ? (
                <div className="text-[11.5px] leading-relaxed space-y-1.5" style={{ color: 'var(--ios-secondary-label)' }}>
                  <p>
                    Regular mobile Chrome and Safari hide <code className="font-mono text-[11px]">sessionid</code> because Instagram marks it HttpOnly. Use one of these instead:
                  </p>
                  <ol className="list-decimal pl-4 space-y-1">
                    <li>
                      <strong>Android:</strong> Open <code className="font-mono text-[11px]">instagram.com</code> in <strong>Kiwi Browser</strong> or <strong>Firefox</strong> with the free <strong>Cookie-Editor</strong> extension, then tap <strong>Export</strong> (copies JSON) or copy <code className="font-mono text-[11px]">sessionid</code>.
                    </li>
                    <li>
                      <strong>iPhone / iPad:</strong> Use a Safari extension like <strong>Cookie Editor</strong> on <code className="font-mono text-[11px]">instagram.com</code> to copy <code className="font-mono text-[11px]">sessionid</code> or export JSON.
                    </li>
                    <li>
                      <strong>Easiest shortcut:</strong> Copy <code className="font-mono text-[11px]">sessionid</code> once on a laptop, paste it below on your phone, and delete the message afterward.
                    </li>
                  </ol>
                </div>
              ) : (
                <ol className="text-[11.5px] leading-relaxed list-decimal pl-4 space-y-0.5" style={{ color: 'var(--ios-secondary-label)' }}>
                  <li>Sign in at <strong>instagram.com</strong> in your browser.</li>
                  <li>Press <code className="font-mono text-[11px]">F12</code> → <strong>Application → Cookies → instagram.com</strong>.</li>
                  <li>Copy the <code className="font-mono text-[11px]">sessionid</code> value (or paste Cookie-Editor JSON export) below.</li>
                </ol>
              )}

              <div className="flex items-center gap-2">
                <input
                  type="password"
                  placeholder="Paste sessionid, Cookie header, or JSON"
                  aria-label="Instagram sessionid cookie"
                  value={cookieInput}
                  onChange={e => setCookieInput(e.target.value)}
                  disabled={loggingIn}
                  className="ios-input flex-1 px-3 min-h-[40px] rounded-[8px] text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => void handlePasteCookie()}
                  disabled={loggingIn}
                  className="ios-btn-secondary px-3 min-h-[40px] rounded-[8px] text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                >
                  Paste
                </button>
                <button
                  type="submit"
                  disabled={loggingIn || !cookieInput.trim()}
                  className="ios-btn-primary px-3.5 min-h-[40px] rounded-[8px] text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                >
                  Connect
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {webError && (
        <div
          className="px-4 py-2.5 text-xs font-medium"
          style={{
            backgroundColor: 'var(--ios-red-tint)',
            color: 'var(--ios-red)',
          }}
          role="alert"
        >
          {webError}
        </div>
      )}

      <div
        className="px-4 py-2.5 flex items-start gap-2 text-[11.5px] leading-relaxed border-t"
        style={{
          color: 'var(--ios-tertiary-label)',
          borderColor: 'var(--ios-separator)',
        }}
      >
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span>
          Your password is never saved, logged, or stored in your browser — it is discarded right after signing in.
        </span>
      </div>
    </>
  );

  if (compact) {
    return (
      <div
        className="rounded-[12px] overflow-hidden border"
        style={{
          backgroundColor: 'var(--ios-surface)',
          borderColor: 'var(--ios-separator)',
        }}
      >
        {loginBody}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Direct Instagram Login for Age-Restricted & Login-Only Posts */}
      <IosInsetGroup title="Instagram Account">{loginBody}</IosInsetGroup>

      {/* Optional Official Meta OAuth Connection (collapsed when unconfigured so everyday users see a clean UI) */}
      {(status?.connected || status?.configured || showAdvancedOAuth) ? (
        <IosInsetGroup title="Developer Option: Meta OAuth">
          <IosListRow
            icon={<Instagram className="w-4 h-4" style={{ color: 'var(--ios-label)' }} />}
            label={
              status?.connected && status.user
                ? `@${status.user.username}`
                : 'Connect with Meta OAuth'
            }
            subtitle={
              loadingStatus
                ? 'Checking connection…'
                : status?.connected && status.user
                ? `${status.user.accountType || 'Professional'} account${
                    typeof status.user.mediaCount === 'number'
                      ? ` · ${status.user.mediaCount} posts`
                      : ''
                  }`
                : status?.configured
                ? 'Sync your own Business/Creator posts & reels'
                : 'Optional: requires Meta app credentials'
            }
            trailing={
              status?.connected ? (
                <button
                  type="button"
                  disabled={disconnecting}
                  onClick={() => void handleDisconnect()}
                  className="ios-btn-secondary px-3 min-h-[34px] rounded-[8px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                >
                  {disconnecting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <LogOut className="w-3.5 h-3.5" />
                  )}
                  <span>Disconnect</span>
                </button>
              ) : status?.configured ? (
                <button
                  type="button"
                  disabled={connecting || loadingStatus}
                  onClick={() => void handleConnect()}
                  className="ios-btn-primary px-3.5 min-h-[34px] rounded-[8px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  {connecting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Waiting…</span>
                    </>
                  ) : (
                    <>
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Connect</span>
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowAdvancedOAuth(false)}
                  className="ios-btn-secondary px-3 min-h-[34px] rounded-[8px] text-xs font-semibold whitespace-nowrap"
                >
                  Hide
                </button>
              )
            }
          />

          {status?.connected && (
            <IosListRow
              icon={<Download className="w-4 h-4" style={{ color: 'var(--ios-green)' }} />}
              label="Sync my posts & reels"
              subtitle="Fetch your latest published media directly from Instagram Graph API"
              trailing={
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handleImportMedia()}
                  className="ios-btn-secondary px-3 min-h-[34px] rounded-[8px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                >
                  {importing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>{importing ? 'Syncing…' : 'Sync now'}</span>
                </button>
              }
            />
          )}

          {!loadingStatus && !status?.configured && showAdvancedOAuth && (
            <div
              className="px-4 py-3 space-y-2 text-xs border-t"
              style={{
                backgroundColor: 'var(--ios-fill-secondary)',
                borderColor: 'var(--ios-separator)',
                color: 'var(--ios-secondary-label)',
              }}
            >
              <p className="leading-relaxed">
                Optional for importing your own Business/Creator posts. Add <code className="font-mono text-[11px]">INSTAGRAM_CLIENT_ID</code> and <code className="font-mono text-[11px]">INSTAGRAM_CLIENT_SECRET</code> in Secrets and register this callback URI:
              </p>
              <div className="flex items-center gap-2">
                <code
                  className="flex-1 truncate px-2.5 py-1.5 rounded-[8px] font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--ios-bg)',
                    color: 'var(--ios-label)',
                  }}
                >
                  {callbackUrl}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyCallback()}
                  className="ios-btn-secondary px-2.5 min-h-[32px] rounded-[8px] text-[11px] font-semibold flex items-center gap-1 shrink-0"
                  aria-label="Copy OAuth callback URL"
                >
                  {copiedUri ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedUri ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          )}

          {error && (
            <div
              className="px-4 py-2.5 text-xs font-medium"
              style={{
                backgroundColor: 'var(--ios-red-tint)',
                color: 'var(--ios-red)',
              }}
              role="alert"
            >
              {error}
            </div>
          )}
        </IosInsetGroup>
      ) : (
        <div className="px-1">
          <button
            type="button"
            onClick={() => setShowAdvancedOAuth(true)}
            className="text-xs font-medium inline-flex items-center gap-1 hover:underline"
            style={{ color: 'var(--ios-tertiary-label)' }}
          >
            <ChevronDown className="w-3.5 h-3.5" />
            <span>Developer option: Meta OAuth setup</span>
          </button>
        </div>
      )}
    </div>
  );
};
