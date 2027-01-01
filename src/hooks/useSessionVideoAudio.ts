import { useSyncExternalStore } from 'react';

interface SessionVideoAudioState {
  /** Session-wide mute state. Starts muted for reliable autoplay; once unmuted, stays unmuted across all Reels/videos for the session. */
  isMuted: boolean;
  /** Session-wide volume (0..1). */
  volume: number;
  /** Tracks whether the user has explicitly toggled mute/unmute during this session. */
  hasUserToggledInSession: boolean;
  /** Ensures at most one inline feed video plays simultaneously while scrolling. */
  activeFeedVideoId: string | null;
}

const state: SessionVideoAudioState = {
  isMuted: true,
  volume: 0.8,
  hasUserToggledInSession: false,
  activeFeedVideoId: null,
};

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let cachedSnapshot: SessionVideoAudioState = { ...state };

function getSnapshot(): SessionVideoAudioState {
  return cachedSnapshot;
}

function commit(patch: Partial<SessionVideoAudioState>) {
  let changed = false;
  if (typeof patch.isMuted === 'boolean' && patch.isMuted !== state.isMuted) {
    state.isMuted = patch.isMuted;
    changed = true;
  }
  if (typeof patch.volume === 'number') {
    const nextVol = Math.max(0, Math.min(1, patch.volume));
    if (nextVol !== state.volume) {
      state.volume = nextVol;
      changed = true;
    }
  }
  if (
    typeof patch.hasUserToggledInSession === 'boolean' &&
    patch.hasUserToggledInSession !== state.hasUserToggledInSession
  ) {
    state.hasUserToggledInSession = patch.hasUserToggledInSession;
    changed = true;
  }
  if (
    patch.activeFeedVideoId !== undefined &&
    patch.activeFeedVideoId !== state.activeFeedVideoId
  ) {
    state.activeFeedVideoId = patch.activeFeedVideoId;
    changed = true;
  }
  if (changed) {
    cachedSnapshot = { ...state };
    emit();
  }
}

/**
 * Sets the session-wide mute flag. Once unmuted in a session, all Reels and videos
 * across the entire app stay unmuted until the user explicitly mutes them.
 */
export function setSessionVideoMuted(muted: boolean) {
  commit({
    isMuted: muted,
    hasUserToggledInSession: true,
    // Ensure raising out of mute always has audible volume
    ...(!muted && state.volume === 0 ? { volume: 0.8 } : {}),
  });
}

export function toggleSessionVideoMuted(): boolean {
  const next = !state.isMuted;
  setSessionVideoMuted(next);
  return next;
}

export function setSessionVideoVolume(volume: number) {
  const clamped = Math.max(0, Math.min(1, volume));
  commit({
    volume: clamped,
    isMuted: clamped === 0,
    hasUserToggledInSession: true,
  });
}

/**
 * Seeds initial volume/mute preference from persisted settings ONLY before the user
 * has explicitly toggled sound during the current browser session.
 */
export function seedSessionVideoAudio(opts: { volume?: number }) {
  if (state.hasUserToggledInSession) return;
  if (typeof opts.volume === 'number') {
    commit({ volume: opts.volume });
  }
}

export function claimActiveFeedVideo(postId: string) {
  commit({ activeFeedVideoId: postId });
}

export function releaseActiveFeedVideo(postId: string) {
  if (state.activeFeedVideoId === postId) {
    commit({ activeFeedVideoId: null });
  }
}

/**
 * Safely starts video playback respecting the session's desired mute/volume.
 * If the browser rejects unmuted autoplay on this element, it silently plays muted
 * on THIS element only without overwriting the global session unmute state.
 */
export async function playVideoWithSessionAudio(
  el: HTMLVideoElement,
  opts: { muted: boolean; volume: number; playbackRate?: number }
): Promise<{ playing: boolean; mutedFallback: boolean }> {
  el.volume = Math.max(0, Math.min(1, opts.volume));
  if (typeof opts.playbackRate === 'number' && Number.isFinite(opts.playbackRate)) {
    el.playbackRate = opts.playbackRate;
  }
  el.muted = opts.muted;

  try {
    await el.play();
    return { playing: true, mutedFallback: false };
  } catch {
    if (!opts.muted) {
      // Fall back to muted ONLY on this video element so the visual still plays immediately
      // while keeping session-wide audio preference set to unmuted.
      el.muted = true;
      try {
        await el.play();
        return { playing: true, mutedFallback: true };
      } catch {
        return { playing: false, mutedFallback: true };
      }
    }
    return { playing: false, mutedFallback: false };
  }
}

export function useSessionVideoAudio() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    isMuted: snapshot.isMuted,
    volume: snapshot.volume,
    hasUserToggledInSession: snapshot.hasUserToggledInSession,
    activeFeedVideoId: snapshot.activeFeedVideoId,
    setMuted: setSessionVideoMuted,
    toggleMuted: toggleSessionVideoMuted,
    setVolume: setSessionVideoVolume,
  };
}
