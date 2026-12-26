import { AutoTagRule, Post } from '../types';

export function matchesAutoRule(post: Post, rule: AutoTagRule): boolean {
  if (!rule.enabled) return false;
  const creatorNeedle = (rule.creatorMatch || '').trim().replace(/^@/, '').toLowerCase();
  const postCreator = (post.creatorUsername || '').trim().toLowerCase();

  const keywords = rule.keywords
    .split(',')
    .map(k => k.trim().toLowerCase())
    .filter(Boolean);

  if (!creatorNeedle && keywords.length === 0) return false;

  if (creatorNeedle && postCreator !== creatorNeedle) {
    return false;
  }

  if (keywords.length === 0) return Boolean(creatorNeedle);

  const haystack = [
    post.caption || '',
    post.notes || '',
    post.ocrText || '',
    ...(post.tags || []),
    postCreator,
  ]
    .join(' ')
    .toLowerCase();

  return keywords.some(kw => haystack.includes(kw));
}

export function applyAutoRulesToPost(
  post: Post,
  rules: AutoTagRule[]
): { updated: Post; changed: boolean } {
  if (!rules.length) return { updated: post, changed: false };
  const tagSet = new Set((post.tags || []).map(t => t.toLowerCase()));
  const colSet = new Set(post.collectionIds || []);
  let changed = false;

  for (const rule of rules) {
    if (!matchesAutoRule(post, rule)) continue;
    for (const rawTag of rule.addTags) {
      const clean = rawTag.replace(/^#/, '').trim().toLowerCase();
      if (clean && !tagSet.has(clean)) {
        tagSet.add(clean);
        changed = true;
      }
    }
    if (rule.addCollectionId && !colSet.has(rule.addCollectionId)) {
      colSet.add(rule.addCollectionId);
      changed = true;
    }
  }

  if (!changed) return { updated: post, changed: false };
  return {
    changed: true,
    updated: {
      ...post,
      tags: Array.from(tagSet),
      collectionIds: Array.from(colSet),
    },
  };
}

export function applyAutoRulesToLibrary(
  posts: Post[],
  rules: AutoTagRule[]
): { updatedPosts: Post[]; modifiedCount: number } {
  let modifiedCount = 0;
  const updatedPosts = posts.map(post => {
    const res = applyAutoRulesToPost(post, rules);
    if (res.changed) modifiedCount++;
    return res.updated;
  });
  return { updatedPosts, modifiedCount };
}
