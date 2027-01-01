import { AutoTagRule, Collection, CreatorMeta, Post, SmartCollection } from '../types';

const LAST_DELTA_SYNC_KEY = 'instasorter_last_delta_sync_at';

export interface LibraryDeltaPayload {
  kind: 'instasorter-delta';
  version: 1;
  exportedAt: number;
  sinceTimestamp: number;
  posts: Post[];
  collections: Collection[];
  smartCollections: SmartCollection[];
  creatorProfiles: Record<string, CreatorMeta>;
  autoRules: AutoTagRule[];
}

export interface DeltaMergeResult {
  mergedPosts: Post[];
  addedCount: number;
  updatedCount: number;
  collections: Collection[];
  smartCollections: SmartCollection[];
  creatorProfiles: Record<string, CreatorMeta>;
  autoRules: AutoTagRule[];
}

export function loadLastDeltaSyncAt(): number {
  try {
    const raw = localStorage.getItem(LAST_DELTA_SYNC_KEY);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

export function saveLastDeltaSyncAt(ts: number): void {
  try {
    localStorage.setItem(LAST_DELTA_SYNC_KEY, String(ts));
  } catch {
    // Ignore storage write issues
  }
}

/**
 * Builds a lightweight metadata-only delta package containing posts created
 * or accessed since the last sync timestamp (tiny KB/MB even on 10k+ libraries).
 */
export function buildDeltaSyncPayload(params: {
  posts: Post[];
  collections: Collection[];
  smartCollections: SmartCollection[];
  creatorProfiles: Record<string, CreatorMeta>;
  autoRules: AutoTagRule[];
  sinceTimestamp?: number;
}): LibraryDeltaPayload {
  const since = params.sinceTimestamp ?? 0;
  const changedPosts =
    since > 0
      ? params.posts.filter(
          p =>
            (p.lastOpenedAt || 0) >= since ||
            (p.lastAccessedAt || 0) >= since ||
            (p.importedAt || 0) >= since ||
            (p.createdAt || 0) >= since
        )
      : params.posts;

  return {
    kind: 'instasorter-delta',
    version: 1,
    exportedAt: Date.now(),
    sinceTimestamp: since,
    posts: changedPosts,
    collections: params.collections,
    smartCollections: params.smartCollections,
    creatorProfiles: params.creatorProfiles,
    autoRules: params.autoRules,
  };
}

export function downloadDeltaSyncFile(payload: LibraryDeltaPayload): number {
  const json = JSON.stringify(payload);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const stamp = new Date(payload.exportedAt).toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `instasorter-delta-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  saveLastDeltaSyncAt(payload.exportedAt);
  return blob.size;
}

export function parseDeltaSyncFile(rawText: string): LibraryDeltaPayload | null {
  try {
    const parsed = JSON.parse(rawText) as Partial<LibraryDeltaPayload>;
    if (!parsed || parsed.kind !== 'instasorter-delta' || !Array.isArray(parsed.posts)) {
      return null;
    }
    return {
      kind: 'instasorter-delta',
      version: 1,
      exportedAt: Number(parsed.exportedAt || Date.now()),
      sinceTimestamp: Number(parsed.sinceTimestamp || 0),
      posts: parsed.posts,
      collections: Array.isArray(parsed.collections) ? parsed.collections : [],
      smartCollections: Array.isArray(parsed.smartCollections) ? parsed.smartCollections : [],
      creatorProfiles: parsed.creatorProfiles || {},
      autoRules: Array.isArray(parsed.autoRules) ? parsed.autoRules : [],
    };
  } catch {
    return null;
  }
}

/**
 * Conflict-safe timestamp merge between local library and incoming device delta.
 */
export function mergeDeltaSyncPayload(
  local: {
    posts: Post[];
    collections: Collection[];
    smartCollections: SmartCollection[];
    creatorProfiles: Record<string, CreatorMeta>;
    autoRules: AutoTagRule[];
  },
  incoming: LibraryDeltaPayload
): DeltaMergeResult {
  const postByKey = new Map<string, Post>();
  const ordered: Post[] = [];

  for (const p of local.posts) {
    const key = p.canonicalUrl || p.shortcode || p.id;
    postByKey.set(key, p);
    ordered.push(p);
  }

  let addedCount = 0;
  let updatedCount = 0;

  for (const inc of incoming.posts) {
    const key = inc.canonicalUrl || inc.shortcode || inc.id;
    const existing = postByKey.get(key);
    if (!existing) {
      postByKey.set(key, inc);
      ordered.push(inc);
      addedCount += 1;
    } else {
      const existingFresh = Math.max(existing.lastAccessedAt || 0, existing.lastOpenedAt || 0, existing.importedAt || 0);
      const incFresh = Math.max(inc.lastAccessedAt || 0, inc.lastOpenedAt || 0, inc.importedAt || 0);
      const mergedTags = Array.from(new Set([...(existing.tags || []), ...(inc.tags || [])]));
      const mergedCols = Array.from(new Set([...(existing.collectionIds || []), ...(inc.collectionIds || [])]));
      const newer = incFresh > existingFresh ? inc : existing;
      const older = incFresh > existingFresh ? existing : inc;
      const merged: Post = {
        ...older,
        ...newer,
        id: existing.id,
        tags: mergedTags,
        collectionIds: mergedCols,
        isFavorite: Boolean(existing.isFavorite || inc.isFavorite),
        pinnedMedia: Boolean(existing.pinnedMedia || inc.pinnedMedia),
        notes: (newer.notes || '').trim() || (older.notes || '').trim() || undefined,
        mediaStatus: existing.mediaStatus === 'cached' ? 'cached' : newer.mediaStatus,
        hasVideoCache: Boolean(existing.hasVideoCache || inc.hasVideoCache),
      };
      postByKey.set(key, merged);
      const idx = ordered.findIndex(p => p.id === existing.id);
      if (idx >= 0) ordered[idx] = merged;
      updatedCount += 1;
    }
  }

  const colMap = new Map(local.collections.map(c => [c.id, c]));
  for (const c of incoming.collections) {
    if (!colMap.has(c.id)) colMap.set(c.id, c);
  }

  const smartMap = new Map(local.smartCollections.map(s => [s.id, s]));
  for (const s of incoming.smartCollections) {
    const prev = smartMap.get(s.id);
    if (!prev || s.updatedAt > prev.updatedAt) smartMap.set(s.id, s);
  }

  const profiles: Record<string, CreatorMeta> = { ...local.creatorProfiles };
  for (const [handle, prof] of Object.entries(incoming.creatorProfiles)) {
    const prev = profiles[handle];
    if (!prev || prof.updatedAt > prev.updatedAt) profiles[handle] = prof;
  }

  const ruleMap = new Map(local.autoRules.map(r => [r.id, r]));
  for (const r of incoming.autoRules) {
    if (!ruleMap.has(r.id)) ruleMap.set(r.id, r);
  }

  return {
    mergedPosts: ordered,
    addedCount,
    updatedCount,
    collections: Array.from(colMap.values()),
    smartCollections: Array.from(smartMap.values()),
    creatorProfiles: profiles,
    autoRules: Array.from(ruleMap.values()),
  };
}
