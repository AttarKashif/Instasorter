export type HelperSafetyPresetId = 'strict' | 'safe' | 'moderate';

export interface HelperSafetyRules {
  preset: HelperSafetyPresetId;
  maxPerBatch: number;
  maxPerHour: number;
  maxPerDay: number;
  minDelaySec: number;
  batchCooldownMin: number;
  errorCooldownMin: number;
}

export type HelperCooldownReason =
  | 'batch'
  | 'hourly'
  | 'daily'
  | 'rate_limit'
  | 'checkpoint'
  | 'errors'
  | null;

export interface HelperSafetyState {
  fetchTimestamps: number[];
  cooldownUntil: number;
  cooldownReason: HelperCooldownReason;
  consecutiveErrors: number;
}

export interface HelperSafetyStatus {
  canFetch: boolean;
  usedHour: number;
  usedDay: number;
  remainingHour: number;
  remainingDay: number;
  remainingBatch: number;
  allowedNow: number;
  cooldownUntil: number;
  cooldownReason: HelperCooldownReason;
  cooldownRemainingMs: number;
  blockMessage: string | null;
}

const RULES_STORAGE_KEY = 'instasorter_helper_safety_rules_v1';
const STATE_STORAGE_KEY = 'instasorter_helper_safety_state_v1';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const HELPER_SAFETY_LIMITS = {
  maxPerBatch: { min: 1, max: 10 },
  maxPerHour: { min: 1, max: 25 },
  maxPerDay: { min: 1, max: 60 },
  minDelaySec: { min: 10, max: 120 },
  batchCooldownMin: { min: 15, max: 240 },
  errorCooldownMin: { min: 60, max: 1440 },
} as const;

export const HELPER_SAFETY_PRESETS: Record<HelperSafetyPresetId, HelperSafetyRules> = {
  strict: {
    preset: 'strict',
    maxPerBatch: 3,
    maxPerHour: 8,
    maxPerDay: 20,
    minDelaySec: 25,
    batchCooldownMin: 30,
    errorCooldownMin: 240,
  },
  safe: {
    preset: 'safe',
    maxPerBatch: 5,
    maxPerHour: 12,
    maxPerDay: 35,
    minDelaySec: 18,
    batchCooldownMin: 20,
    errorCooldownMin: 180,
  },
  moderate: {
    preset: 'moderate',
    maxPerBatch: 8,
    maxPerHour: 20,
    maxPerDay: 50,
    minDelaySec: 12,
    batchCooldownMin: 15,
    errorCooldownMin: 120,
  },
};

export const DEFAULT_HELPER_SAFETY_RULES: HelperSafetyRules = {
  ...HELPER_SAFETY_PRESETS.strict,
};

export const DEFAULT_HELPER_SAFETY_STATE: HelperSafetyState = {
  fetchTimestamps: [],
  cooldownUntil: 0,
  cooldownReason: null,
  consecutiveErrors: 0,
};

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function sanitizeHelperSafetyRules(raw: Partial<HelperSafetyRules> | null | undefined): HelperSafetyRules {
  const preset: HelperSafetyPresetId =
    raw?.preset === 'strict' || raw?.preset === 'moderate' || raw?.preset === 'safe'
      ? raw.preset
      : 'strict';
  const base = HELPER_SAFETY_PRESETS[preset];
  const maxPerBatch = clamp(Number(raw?.maxPerBatch), HELPER_SAFETY_LIMITS.maxPerBatch.min, HELPER_SAFETY_LIMITS.maxPerBatch.max, base.maxPerBatch);
  const maxPerHourRaw = clamp(Number(raw?.maxPerHour), HELPER_SAFETY_LIMITS.maxPerHour.min, HELPER_SAFETY_LIMITS.maxPerHour.max, base.maxPerHour);
  const maxPerHour = Math.max(maxPerBatch, maxPerHourRaw);
  const maxPerDayRaw = clamp(Number(raw?.maxPerDay), HELPER_SAFETY_LIMITS.maxPerDay.min, HELPER_SAFETY_LIMITS.maxPerDay.max, base.maxPerDay);
  const maxPerDay = Math.max(maxPerHour, maxPerDayRaw);
  const minDelaySec = clamp(Number(raw?.minDelaySec), HELPER_SAFETY_LIMITS.minDelaySec.min, HELPER_SAFETY_LIMITS.minDelaySec.max, base.minDelaySec);
  const batchCooldownMin = clamp(Number(raw?.batchCooldownMin), HELPER_SAFETY_LIMITS.batchCooldownMin.min, HELPER_SAFETY_LIMITS.batchCooldownMin.max, base.batchCooldownMin);
  const errorCooldownMin = clamp(Number(raw?.errorCooldownMin), HELPER_SAFETY_LIMITS.errorCooldownMin.min, HELPER_SAFETY_LIMITS.errorCooldownMin.max, base.errorCooldownMin);

  return {
    preset,
    maxPerBatch,
    maxPerHour,
    maxPerDay,
    minDelaySec,
    batchCooldownMin,
    errorCooldownMin,
  };
}

export function loadHelperSafetyRules(): HelperSafetyRules {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_HELPER_SAFETY_RULES };
  try {
    const raw = localStorage.getItem(RULES_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_HELPER_SAFETY_RULES };
    return sanitizeHelperSafetyRules(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_HELPER_SAFETY_RULES };
  }
}

export function saveHelperSafetyRules(rules: HelperSafetyRules): HelperSafetyRules {
  const clean = sanitizeHelperSafetyRules(rules);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(clean));
    } catch {}
  }
  return clean;
}

export function pruneHelperSafetyState(state: HelperSafetyState, now = Date.now()): HelperSafetyState {
  const cutoff = now - DAY_MS;
  const fetchTimestamps = (Array.isArray(state.fetchTimestamps) ? state.fetchTimestamps : [])
    .filter(ts => typeof ts === 'number' && Number.isFinite(ts) && ts > cutoff && ts <= now + 60_000)
    .sort((a, b) => a - b);
  const activeCooldown = state.cooldownUntil > now;
  return {
    fetchTimestamps,
    cooldownUntil: activeCooldown ? state.cooldownUntil : 0,
    cooldownReason: activeCooldown ? state.cooldownReason : null,
    consecutiveErrors: Math.max(0, Number(state.consecutiveErrors) || 0),
  };
}

export function loadHelperSafetyState(now = Date.now()): HelperSafetyState {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_HELPER_SAFETY_STATE };
  try {
    const raw = localStorage.getItem(STATE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_HELPER_SAFETY_STATE };
    const parsed = JSON.parse(raw) as Partial<HelperSafetyState>;
    return pruneHelperSafetyState(
      {
        fetchTimestamps: Array.isArray(parsed?.fetchTimestamps) ? parsed.fetchTimestamps : [],
        cooldownUntil: Number(parsed?.cooldownUntil) || 0,
        cooldownReason:
          parsed?.cooldownReason === 'batch' ||
          parsed?.cooldownReason === 'hourly' ||
          parsed?.cooldownReason === 'daily' ||
          parsed?.cooldownReason === 'rate_limit' ||
          parsed?.cooldownReason === 'checkpoint' ||
          parsed?.cooldownReason === 'errors'
            ? parsed.cooldownReason
            : null,
        consecutiveErrors: Number(parsed?.consecutiveErrors) || 0,
      },
      now
    );
  } catch {
    return { ...DEFAULT_HELPER_SAFETY_STATE };
  }
}

export function saveHelperSafetyState(state: HelperSafetyState, now = Date.now()): HelperSafetyState {
  const clean = pruneHelperSafetyState(state, now);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(clean));
    } catch {}
  }
  return clean;
}

export function formatCooldownDuration(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  if (totalSec <= 0) return '0s';
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  if (mins > 0) return secs > 0 && mins < 10 ? `${mins}m ${secs}s` : `${mins}m`;
  return `${secs}s`;
}

export function getHelperSafetyStatus(
  rawState: HelperSafetyState,
  rules: HelperSafetyRules,
  now = Date.now()
): HelperSafetyStatus {
  const state = pruneHelperSafetyState(rawState, now);
  const hourCutoff = now - HOUR_MS;
  const usedDay = state.fetchTimestamps.length;
  const usedHour = state.fetchTimestamps.filter(ts => ts > hourCutoff).length;
  const remainingHour = Math.max(0, rules.maxPerHour - usedHour);
  const remainingDay = Math.max(0, rules.maxPerDay - usedDay);
  const remainingBatch = Math.max(0, rules.maxPerBatch);

  let cooldownUntil = state.cooldownUntil;
  let cooldownReason: HelperCooldownReason = state.cooldownReason;

  // Enforce minimum spacing between consecutive requests (including single-post manual recaptures)
  if (state.fetchTimestamps.length > 0 && rules.minDelaySec > 0) {
    const lastTs = state.fetchTimestamps[state.fetchTimestamps.length - 1];
    const gapUntil = lastTs + rules.minDelaySec * 1000;
    if (gapUntil > now && gapUntil > cooldownUntil) {
      cooldownUntil = gapUntil;
      cooldownReason = 'batch';
    }
  }

  if (remainingDay <= 0 && state.fetchTimestamps.length > 0) {
    const dayResetAt = state.fetchTimestamps[0] + DAY_MS;
    if (dayResetAt > cooldownUntil) {
      cooldownUntil = dayResetAt;
      cooldownReason = 'daily';
    }
  } else if (remainingHour <= 0) {
    const hourTimestamps = state.fetchTimestamps.filter(ts => ts > hourCutoff);
    if (hourTimestamps.length > 0) {
      const hourResetAt = hourTimestamps[0] + HOUR_MS;
      if (hourResetAt > cooldownUntil) {
        cooldownUntil = hourResetAt;
        cooldownReason = 'hourly';
      }
    }
  }

  const cooldownRemainingMs = Math.max(0, cooldownUntil - now);
  const allowedNow = cooldownRemainingMs > 0 ? 0 : Math.min(remainingBatch, remainingHour, remainingDay);
  const canFetch = allowedNow > 0;

  let blockMessage: string | null = null;
  if (!canFetch && cooldownRemainingMs > 0) {
    const waitText = formatCooldownDuration(cooldownRemainingMs);
    if (cooldownReason === 'daily') {
      blockMessage = `Daily safety limit reached (${usedDay}/${rules.maxPerDay}). Ready in ${waitText}.`;
    } else if (cooldownReason === 'hourly') {
      blockMessage = `Hourly safety limit reached (${usedHour}/${rules.maxPerHour}). Ready in ${waitText}.`;
    } else if (cooldownReason === 'rate_limit') {
      blockMessage = `Paused after Instagram slow-down notice. Ready in ${waitText}.`;
    } else if (cooldownReason === 'checkpoint') {
      blockMessage = `Paused for 24h after Instagram verification or automated-behavior warning. Confirm your account in the Instagram app first. Ready in ${waitText}.`;
    } else if (cooldownReason === 'errors') {
      blockMessage = `Cooling down after repeated errors. Ready in ${waitText}.`;
    } else {
      blockMessage = `Resting between requests to protect your account. Ready in ${waitText}.`;
    }
  }

  return {
    canFetch,
    usedHour,
    usedDay,
    remainingHour,
    remainingDay,
    remainingBatch,
    allowedNow,
    cooldownUntil: cooldownRemainingMs > 0 ? cooldownUntil : 0,
    cooldownReason: cooldownRemainingMs > 0 ? cooldownReason : null,
    cooldownRemainingMs,
    blockMessage,
  };
}

export function recordHelperFetchAttempt(
  state: HelperSafetyState,
  count = 1,
  now = Date.now()
): HelperSafetyState {
  const clean = pruneHelperSafetyState(state, now);
  const n = Math.max(0, Math.round(count));
  if (n <= 0) return clean;
  const nextTimestamps = [...clean.fetchTimestamps];
  for (let i = 0; i < n; i++) {
    nextTimestamps.push(now);
  }
  return saveHelperSafetyState(
    {
      ...clean,
      fetchTimestamps: nextTimestamps,
    },
    now
  );
}

export function recordHelperBatchCompleted(
  state: HelperSafetyState,
  rules: HelperSafetyRules,
  attemptedCount: number,
  failedCount: number,
  now = Date.now()
): HelperSafetyState {
  const clean = pruneHelperSafetyState(state, now);
  if (attemptedCount <= 0) return clean;
  const nextCooldown = now + rules.batchCooldownMin * 60 * 1000;
  const allFailed = failedCount >= attemptedCount && attemptedCount >= 2;
  const nextErrorCooldown = now + rules.errorCooldownMin * 60 * 1000;
  const useErrorCooldown = allFailed && nextErrorCooldown > nextCooldown;

  return saveHelperSafetyState(
    {
      ...clean,
      cooldownUntil: Math.max(
        clean.cooldownUntil,
        useErrorCooldown ? nextErrorCooldown : nextCooldown
      ),
      cooldownReason: useErrorCooldown ? 'errors' : 'batch',
      consecutiveErrors: allFailed ? clean.consecutiveErrors + failedCount : 0,
    },
    now
  );
}

export function recordHelperRiskCooldown(
  state: HelperSafetyState,
  rules: HelperSafetyRules,
  reason: 'rate_limit' | 'checkpoint' | 'errors',
  now = Date.now()
): HelperSafetyState {
  const clean = pruneHelperSafetyState(state, now);
  const baseMs = rules.errorCooldownMin * 60 * 1000;
  const cooldownMs = reason === 'checkpoint' ? Math.max(baseMs, DAY_MS) : baseMs;
  return saveHelperSafetyState(
    {
      ...clean,
      cooldownUntil: Math.max(clean.cooldownUntil, now + cooldownMs),
      cooldownReason: reason,
      consecutiveErrors: clean.consecutiveErrors + 1,
    },
    now
  );
}

export function clearHelperCooldown(
  state: HelperSafetyState,
  now = Date.now()
): HelperSafetyState {
  const clean = pruneHelperSafetyState(state, now);
  return saveHelperSafetyState(
    {
      ...clean,
      cooldownUntil: 0,
      cooldownReason: null,
      consecutiveErrors: 0,
    },
    now
  );
}

export function describeHelperSafetyRules(rules: HelperSafetyRules): string {
  return `Max ${rules.maxPerBatch} per run · ${rules.maxPerHour}/hour · ${rules.maxPerDay}/day · ${rules.minDelaySec}s+ gap · ${rules.batchCooldownMin}m rest`;
}
