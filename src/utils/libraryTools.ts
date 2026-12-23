import { Post } from '../types';

export interface DuplicateGroup {
  key: string;
  posts: Post[];
}

/**
 * Finds duplicate bookmarks sharing the same shortcode or canonical URL.
 */
export function findDuplicatePosts(posts: Post[]): DuplicateGroup[] {
  const groups = new Map<string, Post[]>();
  for (const post of posts) {
    const cleanUrl = (post.canonicalUrl || post.postUrl || '').split('?')[0].replace(/\/+$/, '').toLowerCase();
    const key = (post.shortcode && post.shortcode.trim().toLowerCase()) || cleanUrl;
    if (!key) continue;
    const list = groups.get(key) || [];
    list.push(post);
    groups.set(key, list);
  }
  return Array.from(groups.entries())
    .filter(([, list]) => list.length > 1)
    .map(([key, list]) => ({
      key,
      posts: list.sort((a, b) => (a.importedAt || a.createdAt) - (b.importedAt || b.createdAt)),
    }));
}

/**
 * Merges a duplicate group into a single canonical post keeping all tags, collections, notes, and best media status.
 */
export function mergeDuplicateGroup(groupPosts: Post[]): { kept: Post; removeIds: string[] } {
  const sorted = [...groupPosts].sort((a, b) => {
    const aCached = a.mediaStatus === 'cached' ? 1 : 0;
    const bCached = b.mediaStatus === 'cached' ? 1 : 0;
    if (aCached !== bCached) return bCached - aCached;
    return (b.caption?.length || 0) - (a.caption?.length || 0);
  });
  const base = sorted[0];
  const mergedCollections = Array.from(
    new Set(groupPosts.flatMap(p => p.collectionIds || []))
  );
  const mergedTags = Array.from(
    new Set(groupPosts.flatMap(p => p.tags || []).map(t => t.toLowerCase()))
  );
  const mergedNotes = Array.from(
    new Set(groupPosts.map(p => (p.notes || '').trim()).filter(Boolean))
  ).join('\n\n');
  const isFavorite = groupPosts.some(p => p.isFavorite);
  const pinnedMedia = groupPosts.some(p => p.pinnedMedia);

  const kept: Post = {
    ...base,
    collectionIds: mergedCollections,
    tags: mergedTags,
    notes: mergedNotes || undefined,
    isFavorite,
    pinnedMedia,
    actionStatus: groupPosts.find(p => p.actionStatus && p.actionStatus !== 'none')?.actionStatus || base.actionStatus,
  };
  return {
    kept,
    removeIds: groupPosts.filter(p => p.id !== base.id).map(p => p.id),
  };
}

/**
 * Very simple lightweight text helper for rendering clickable URLs inside notes safely.
 */
export function splitTextWithLinks(text: string): { type: 'text' | 'link'; value: string }[] {
  const urlRe = /(https?:\/\/[^\s<>"{}|\\^`[\]]+)/gi;
  const parts: { type: 'text' | 'link'; value: string }[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = urlRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }
    parts.push({ type: 'link', value: match[0] });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    parts.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return parts;
}
