import { MediaJob, Post } from '../types';

export function getFriendlyMediaStatusLabel(status: Post['mediaStatus'] | MediaJob['status']): string {
  switch (status) {
    case 'cached':
      return 'Saved offline';
    case 'downloading':
      return 'Fetching preview';
    case 'pending':
      return 'Queued';
    case 'not_available':
      return 'Unavailable on Instagram';
    case 'failed':
      return 'Needs retry';
    case 'cancelled':
      return 'Skipped';
    default:
      return 'Queued';
  }
}

export function getFriendlyMediaError(rawError?: string): string {
  if (!rawError) return 'Preview unavailable on Instagram.';
  const lower = rawError.toLowerCase();
  if (lower.includes('429') || lower.includes('rate')) {
    return 'Instagram temporarily paused requests.';
  }
  if (lower.includes('timed out') || lower.includes('timeout') || lower.includes('abort')) {
    return 'Preview took too long and was skipped.';
  }
  if (lower.includes('404') || lower.includes('deleted')) {
    return 'This post may be deleted or unavailable.';
  }
  if (lower.includes('placeholder') || lower.includes('logo')) {
    return 'Instagram returned a placeholder image instead of post media.';
  }
  if (lower.includes('challenge') || lower.includes('consent')) {
    return 'Instagram asked for a security check. Open on Instagram to view.';
  }
  if (lower.includes('private') || lower.includes('login')) {
    return 'Private or login-only on Instagram.';
  }
  if (lower.includes('offline') || lower.includes('connection')) {
    return 'Waiting for an internet connection.';
  }
  return 'Preview unavailable. Open on Instagram to view.';
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 8000
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
