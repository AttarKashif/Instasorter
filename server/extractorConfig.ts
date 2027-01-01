import { EMBED_UA_LABELS, EMBED_USER_AGENTS, type GraphQLQuerySpec, IG_GRAPHQL_QUERIES } from '../shared/instagramConfig.ts';

export interface RemoteExtractorConfigRaw {
  version?: number;
  updatedAt?: string;
  docIds?: Array<{
    id: string;
    friendlyName: string;
    docId: string;
  }>;
  userAgents?: Array<{
    label: string;
    value: string;
  }>;
  hedgeDelayMs?: number;
}

export interface ActiveExtractorConfig {
  source: 'bundled' | 'remote';
  remoteUrl: string | null;
  version: number;
  lastRefreshedAt: number;
  lastError: string | null;
  graphqlQueries: readonly GraphQLQuerySpec[];
  userAgents: readonly string[];
  uaLabels: readonly string[];
  hedgeDelayMs: number;
}

const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_HEDGE_DELAY_MS = 650;

let activeConfig: ActiveExtractorConfig = {
  source: 'bundled',
  remoteUrl: null,
  version: 1,
  lastRefreshedAt: 0,
  lastError: null,
  graphqlQueries: IG_GRAPHQL_QUERIES,
  userAgents: EMBED_USER_AGENTS,
  uaLabels: EMBED_UA_LABELS,
  hedgeDelayMs: DEFAULT_HEDGE_DELAY_MS,
};

let refreshTimer: ReturnType<typeof setInterval> | null = null;

function isValidNumericDocId(raw: unknown): raw is string {
  return typeof raw === 'string' && /^\d{10,24}$/.test(raw.trim());
}

function isSafeString(raw: unknown, maxLen: number): raw is string {
  return typeof raw === 'string' && raw.trim().length >= 2 && raw.trim().length <= maxLen;
}

/**
 * Validates and merges a remote read-only JSON extractor config on top of bundled defaults.
 */
export function applyRemoteExtractorConfig(raw: unknown, remoteUrl: string): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const parsed = raw as RemoteExtractorConfigRaw;

  const mergedQueries: GraphQLQuerySpec[] = [];
  if (Array.isArray(parsed.docIds)) {
    for (const item of parsed.docIds.slice(0, 8)) {
      if (
        !item ||
        !isSafeString(item.id, 48) ||
        !isSafeString(item.friendlyName, 120) ||
        !isValidNumericDocId(item.docId)
      ) {
        continue;
      }
      const cleanId = item.id.trim();
      const cleanFriendly = item.friendlyName.trim();
      const cleanDocId = item.docId.trim();
      mergedQueries.push({
        id: cleanId,
        friendlyName: cleanFriendly,
        docId: cleanDocId,
        buildVariables: (shortcode: string) => ({
          shortcode,
          fetch_tagged_user_count: null,
          hoisted_comment_id: null,
          has_threaded_comments: false,
        }),
      });
    }
  }

  // Keep bundled queries as fallbacks behind any remote-supplied doc_ids
  const seenDocIds = new Set(mergedQueries.map(q => q.docId));
  for (const bundled of IG_GRAPHQL_QUERIES) {
    if (!seenDocIds.has(bundled.docId)) {
      mergedQueries.push(bundled);
    }
  }

  let nextUas: readonly string[] = EMBED_USER_AGENTS;
  let nextLabels: readonly string[] = EMBED_UA_LABELS;
  if (Array.isArray(parsed.userAgents) && parsed.userAgents.length > 0) {
    const uas: string[] = [];
    const labels: string[] = [];
    for (const ua of parsed.userAgents.slice(0, 8)) {
      if (!ua || !isSafeString(ua.label, 32) || !isSafeString(ua.value, 320)) continue;
      if (/[\r\n]/.test(ua.value)) continue;
      labels.push(ua.label.trim());
      uas.push(ua.value.trim());
    }
    if (uas.length >= 2) {
      nextUas = uas;
      nextLabels = labels;
    }
  }

  const nextHedge =
    typeof parsed.hedgeDelayMs === 'number' &&
    parsed.hedgeDelayMs >= 300 &&
    parsed.hedgeDelayMs <= 2500
      ? Math.round(parsed.hedgeDelayMs)
      : DEFAULT_HEDGE_DELAY_MS;

  activeConfig = {
    source: 'remote',
    remoteUrl,
    version: typeof parsed.version === 'number' ? parsed.version : 1,
    lastRefreshedAt: Date.now(),
    lastError: null,
    graphqlQueries: mergedQueries.length > 0 ? mergedQueries : IG_GRAPHQL_QUERIES,
    userAgents: nextUas,
    uaLabels: nextLabels,
    hedgeDelayMs: nextHedge,
  };
  return true;
}

export function getActiveExtractorConfig(): ActiveExtractorConfig {
  return activeConfig;
}

export async function refreshRemoteExtractorConfig(): Promise<boolean> {
  const url = (process.env.EXTRACTOR_CONFIG_URL || '').trim();
  if (!url) return false;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
    if (parsedUrl.protocol !== 'https:') return false;
  } catch {
    activeConfig = { ...activeConfig, lastError: 'Invalid EXTRACTOR_CONFIG_URL' };
    return false;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(parsedUrl.toString(), {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      activeConfig = { ...activeConfig, lastError: `HTTP ${res.status}` };
      return false;
    }
    const text = await res.text();
    if (text.length > 64_000) {
      activeConfig = { ...activeConfig, lastError: 'Config exceeded 64KB cap' };
      return false;
    }
    const json = JSON.parse(text);
    const applied = applyRemoteExtractorConfig(json, parsedUrl.toString());
    if (!applied) {
      activeConfig = { ...activeConfig, lastError: 'Config schema validation failed' };
    }
    return applied;
  } catch (err) {
    activeConfig = {
      ...activeConfig,
      lastError: err instanceof Error ? err.message : 'Refresh failed',
    };
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function startRemoteExtractorConfigScheduler(): void {
  if (!(process.env.EXTRACTOR_CONFIG_URL || '').trim()) return;
  if (refreshTimer) return;
  void refreshRemoteExtractorConfig();
  refreshTimer = setInterval(() => {
    void refreshRemoteExtractorConfig();
  }, REFRESH_INTERVAL_MS);
  if (typeof refreshTimer.unref === 'function') refreshTimer.unref();
}
