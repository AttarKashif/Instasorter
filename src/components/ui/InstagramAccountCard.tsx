import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Info,
  Instagram,
  Loader2,
  LogOut,
  RefreshCw,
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

interface InstagramAccountCardProps {
  onImportItems: (items: ImportedInstagramApiMediaItem[], username: string) => Promise<{
    added: number;
    updated: number;
  }>;
  onNotify: (message: string, tone?: 'default' | 'success' | 'error') => void;
}

export const InstagramAccountCard: React.FC<InstagramAccountCardProps> = ({
  onImportItems,
  onNotify,
}) => {
  const [status, setStatus] = useState<InstagramStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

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

  const fetchStatus = useCallback(async () => {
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
  }, [callbackUrl]);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      // Strict exact same-origin check and tracked popup source validation.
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

  return (
    <IosInsetGroup title="Instagram Account">
      <IosListRow
        icon={<Instagram className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />}
        label={
          status?.connected && status.user
            ? `@${status.user.username}`
            : 'Connect Instagram'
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
            ? 'Sign in with Meta OAuth to import your own posts & reels with MP4 video'
            : 'Add INSTAGRAM_CLIENT_ID and INSTAGRAM_CLIENT_SECRET in Settings > Secrets'
        }
        trailing={
          status?.connected ? (
            <button
              type="button"
              disabled={disconnecting}
              onClick={() => void handleDisconnect()}
              className="ios-btn-secondary px-3 min-h-[32px] rounded-[9px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              {disconnecting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <LogOut className="w-3.5 h-3.5" />
              )}
              <span>Disconnect</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={connecting || loadingStatus || !status?.configured}
              onClick={() => void handleConnect()}
              className="ios-btn-primary px-3.5 min-h-[32px] rounded-[9px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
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
          )
        }
      />

      {status?.connected && (
        <IosListRow
          icon={<Download className="w-4 h-4" style={{ color: 'var(--ios-green)' }} />}
          label="Sync my posts & reels"
          subtitle="Fetch your latest published media directly from Instagram Graph API (includes MP4 videos)"
          trailing={
            <button
              type="button"
              disabled={importing}
              onClick={() => void handleImportMedia()}
              className="ios-btn-secondary px-3 min-h-[32px] rounded-[9px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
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

      {!loadingStatus && !status?.configured && (
        <div
          className="px-4 py-3 space-y-2 text-xs"
          style={{
            backgroundColor: 'var(--ios-fill-secondary)',
            color: 'var(--ios-secondary-label)',
          }}
        >
          <p className="leading-relaxed">
            Register this OAuth redirect URI in your Meta Developer App (Instagram API with Instagram Login):
          </p>
          <div className="flex items-center gap-2">
            <code
              className="flex-1 truncate px-2.5 py-1.5 rounded-[8px] font-mono text-[11px]"
              style={{
                backgroundColor: 'var(--ios-surface)',
                color: 'var(--ios-label)',
              }}
            >
              {callbackUrl}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyCallback()}
              className="ios-btn-secondary px-2.5 min-h-[30px] rounded-[8px] text-[11px] font-semibold flex items-center gap-1 shrink-0"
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
            backgroundColor: 'rgba(255, 59, 48, 0.08)',
            color: 'var(--ios-red)',
          }}
          role="alert"
        >
          {error}
        </div>
      )}

      <div
        className="px-4 py-2.5 flex items-start gap-2 text-[11.5px] leading-relaxed"
        style={{ color: 'var(--ios-tertiary-label)' }}
      >
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span>
          Meta&apos;s official Instagram Login supports Business &amp; Creator accounts and imports your own published posts, reels, and carousels. It does not grant access to other creators&apos; saved posts, private accounts, or age-restricted profiles.
        </span>
      </div>
    </IosInsetGroup>
  );
};
