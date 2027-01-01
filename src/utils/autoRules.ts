import { AutoTagRule, Collection, Post } from '../types';
import {
  resolveBroadCategory,
  resolveCategoryForCollectionName,
  TagCategoryDefinition,
} from './tagCategories';

export { TAG_CATEGORIES, resolveBroadCategory, resolveCategoryForCollectionName } from './tagCategories';
export type { TagCategoryDefinition } from './tagCategories';

/** Generic/meta tags that should not generate standalone folders or auto-tag noise. */
export const IGNORED_NOISE_TAGS = new Set<string>([
  'imported',
  'saved',
  'helper',
  'bookmark',
  'bookmarks',
  'misc',
  'other',
  'all',
  'favorite',
  'favorites',
  'post',
  'newpost',
  'new',
  'daily',
  'ig',
  'insta',
  'instagram',
  'instagood',
  'instadaily',
  'photo',
  'image',
  'video',
  'reel',
  'reels',
  'reelsinstagram',
  'reelitfeelit',
  'carousel',
  'shorts',
  'fyp',
  'foryou',
  'foryoupage',
  'viral',
  'viralpost',
  'trending',
  'explore',
  'explorepage',
  'follow',
  'followme',
  'followforfollow',
  'f4f',
  'like',
  'likes',
  'likeforlike',
  'l4l',
  'share',
  'love',
  'picoftheday',
  'photooftheday',
  'reelvideo',
  'instagramreels',
  'instareels',
  'trendingreels',
  'viralvideo',
  'viralreels',
  'instamood',
  'instapic',
  'instacool',
  'instalike',
  'vibes',
  'mood',
  'today',
  'life',
  'lifestyle',
  'amazing',
  'awesome',
  'cool',
  'good',
  'best',
  'beautiful',
  'cute',
  'happy',
  'fun',
  'followback',
  'tagsforlikes',
  'tbt',
  'throwback',
  'repost',
  'content',
  'creator',
  'videooftheday',
  'shot',
  'shots',
  'clip',
  'clips',
  'mustwatch',
  'watch',
  'save',
  'savethis',
]);

const ACRONYMS = new Set([
  'ui',
  'ux',
  'ai',
  'ml',
  'css',
  'html',
  'js',
  'ts',
  'api',
  'seo',
  'diy',
  'ootd',
  'asmr',
  'hiit',
  'nyc',
  'la',
  'uk',
  'usa',
  'tv',
  '3d',
  'ar',
  'vr',
  'nft',
  'saas',
  'b2b',
  'b2c',
  'pdf',
  'faq',
  'grwm',
  'pov',
]);

const AUTO_FOLDER_COLORS = [
  '#007AFF',
  '#34C759',
  '#FF9500',
  '#AF52DE',
  '#FF2D55',
  '#5856D6',
  '#00C7BE',
  '#FF3B30',
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseKeywordList(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map(k => k.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Normalizes a tag or collection name for duplicate-free matching.
 * e.g., "Meal_Prep" -> "meal prep", "UI-UX" -> "ui ux", "  Travel & Places " -> "travel and places"
 */
export function normalizeLabel(raw: string): string {
  return raw
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Light singularization so #recipe matches "Recipes" and #workouts matches "Workout". */
export function singularizeToken(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith('sses') || word.endsWith('shes') || word.endsWith('ches') || word.endsWith('xes')) {
    return word.slice(0, -2);
  }
  if (word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us') && !word.endsWith('is')) {
    return word.slice(0, -1);
  }
  return word;
}

export function normalizeMatchKey(raw: string): string {
  const norm = normalizeLabel(raw);
  if (!norm) return '';
  return norm.split(' ').map(singularizeToken).join(' ');
}

export function isIgnoredNoiseTag(tag: string): boolean {
  const clean = tag.replace(/^#+/, '').trim().toLowerCase();
  if (!clean || clean.length < 2 || /^\d+$/.test(clean)) return true;
  if (IGNORED_NOISE_TAGS.has(clean)) return true;
  return false;
}

export function formatTagAsCollectionName(tag: string): string {
  const clean = tag
    .replace(/^#+/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  return clean
    .split(' ')
    .map(word => {
      const lower = word.toLowerCase();
      if (ACRONYMS.has(lower)) return lower.toUpperCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ')
    .slice(0, 60);
}

function pickFolderColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AUTO_FOLDER_COLORS[hash % AUTO_FOLDER_COLORS.length];
}

interface CompiledKeyword {
  raw: string;
  isSubstring: boolean;
  regex: RegExp | null;
}

interface CompiledAutoRule {
  rule: AutoTagRule;
  creatorNeedle: string;
  keywords: CompiledKeyword[];
  excludes: CompiledKeyword[];
  cleanAddTags: string[];
}

function compileKeyword(keyword: string): CompiledKeyword {
  if (keyword.includes(' ') || keyword.startsWith('#') || keyword.startsWith('@')) {
    return { raw: keyword, isSubstring: true, regex: null };
  }
  return {
    raw: keyword,
    isSubstring: false,
    regex: new RegExp(`(^|[^a-z0-9])${escapeRegex(keyword)}($|[^a-z0-9])`, 'i'),
  };
}

function compileAutoRule(rule: AutoTagRule): CompiledAutoRule {
  return {
    rule,
    creatorNeedle: (rule.creatorMatch || '').trim().replace(/^@/, '').toLowerCase(),
    keywords: parseKeywordList(rule.keywords).map(compileKeyword),
    excludes: parseKeywordList(rule.excludeKeywords).map(compileKeyword),
    cleanAddTags: (rule.addTags || [])
      .map(t => t.replace(/^#/, '').trim().toLowerCase())
      .filter(Boolean),
  };
}

function compiledKeywordMatches(kw: CompiledKeyword, haystack: string): boolean {
  if (kw.isSubstring || !kw.regex) {
    return haystack.includes(kw.raw);
  }
  return kw.regex.test(haystack);
}

/**
 * Smart keyword matching: uses word boundaries for single words so short terms
 * like "ui", "ux", "ai", "app", "gym" don't falsely match "build", "said", or "apply".
 */
function keywordMatchesText(keyword: string, haystack: string): boolean {
  if (!keyword) return false;
  if (keyword.includes(' ') || keyword.startsWith('#') || keyword.startsWith('@')) {
    return haystack.includes(keyword);
  }
  const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegex(keyword)}($|[^a-z0-9])`, 'i');
  return pattern.test(haystack);
}

function buildPostHaystack(post: Post): string {
  const tagsStr = post.tags && post.tags.length > 0 ? post.tags.join(' ') : '';
  return `${post.caption || ''} ${post.notes || ''} ${post.ocrText || ''} ${post.locationName || ''} ${post.audioTitle || ''} ${tagsStr} ${post.creatorUsername || ''} ${post.creatorFullName || ''}`.toLowerCase();
}

function matchesCompiledRule(
  post: Post,
  compiled: CompiledAutoRule,
  haystack: string,
  ignoreEnabled = false
): boolean {
  const rule = compiled.rule;
  if (!ignoreEnabled && !rule.enabled) return false;

  if (rule.mediaTypeFilter && rule.mediaTypeFilter !== 'all') {
    const isVideo = post.mediaType === 'video' || Boolean(post.isReel);
    if (rule.mediaTypeFilter === 'video' && !isVideo) return false;
    if (rule.mediaTypeFilter === 'image' && (post.mediaType !== 'image' || isVideo)) return false;
    if (rule.mediaTypeFilter === 'carousel' && post.mediaType !== 'carousel') return false;
  }

  if (!compiled.creatorNeedle && compiled.keywords.length === 0) return false;

  if (compiled.creatorNeedle) {
    const postCreator = (post.creatorUsername || '').trim().replace(/^@/, '').toLowerCase();
    if (postCreator !== compiled.creatorNeedle) return false;
  }

  if (compiled.excludes.length > 0 && compiled.excludes.some(ex => compiledKeywordMatches(ex, haystack))) {
    return false;
  }

  if (compiled.keywords.length === 0) return Boolean(compiled.creatorNeedle);

  if (rule.matchMode === 'all') {
    return compiled.keywords.every(kw => compiledKeywordMatches(kw, haystack));
  }
  return compiled.keywords.some(kw => compiledKeywordMatches(kw, haystack));
}

export function matchesAutoRule(post: Post, rule: AutoTagRule, ignoreEnabled = false): boolean {
  if (!ignoreEnabled && !rule.enabled) return false;

  if (rule.mediaTypeFilter && rule.mediaTypeFilter !== 'all') {
    const isVideo = post.mediaType === 'video' || Boolean(post.isReel);
    if (rule.mediaTypeFilter === 'video' && !isVideo) return false;
    if (rule.mediaTypeFilter === 'image' && (post.mediaType !== 'image' || isVideo)) return false;
    if (rule.mediaTypeFilter === 'carousel' && post.mediaType !== 'carousel') return false;
  }

  const creatorNeedle = (rule.creatorMatch || '').trim().replace(/^@/, '').toLowerCase();
  const postCreator = (post.creatorUsername || '').trim().replace(/^@/, '').toLowerCase();

  const keywords = parseKeywordList(rule.keywords);
  const excludes = parseKeywordList(rule.excludeKeywords);

  if (!creatorNeedle && keywords.length === 0) return false;

  if (creatorNeedle && postCreator !== creatorNeedle) {
    return false;
  }

  const haystack = buildPostHaystack(post);

  if (excludes.length > 0 && excludes.some(ex => keywordMatchesText(ex, haystack))) {
    return false;
  }

  if (keywords.length === 0) return Boolean(creatorNeedle);

  if (rule.matchMode === 'all') {
    return keywords.every(kw => keywordMatchesText(kw, haystack));
  }
  return keywords.some(kw => keywordMatchesText(kw, haystack));
}

export function countRuleMatches(
  posts: Post[],
  rule: AutoTagRule,
  ignoreEnabled = true
): number {
  const compiled = compileAutoRule(rule);
  if (!ignoreEnabled && !rule.enabled) return 0;
  if (!compiled.creatorNeedle && compiled.keywords.length === 0) return 0;

  let count = 0;
  for (let i = 0; i < posts.length; i++) {
    const post = posts[i];
    if (rule.mediaTypeFilter && rule.mediaTypeFilter !== 'all') {
      const isVideo = post.mediaType === 'video' || Boolean(post.isReel);
      if (rule.mediaTypeFilter === 'video' && !isVideo) continue;
      if (rule.mediaTypeFilter === 'image' && (post.mediaType !== 'image' || isVideo)) continue;
      if (rule.mediaTypeFilter === 'carousel' && post.mediaType !== 'carousel') continue;
    }
    if (compiled.creatorNeedle) {
      const postCreator = (post.creatorUsername || '').trim().replace(/^@/, '').toLowerCase();
      if (postCreator !== compiled.creatorNeedle) continue;
    }
    const haystack = compiled.keywords.length > 0 || compiled.excludes.length > 0 ? buildPostHaystack(post) : '';
    if (matchesCompiledRule(post, compiled, haystack, ignoreEnabled)) count++;
  }
  return count;
}

export function applyAutoRulesToPost(
  post: Post,
  rules: AutoTagRule[]
): { updated: Post; changed: boolean } {
  if (!rules.length) return { updated: post, changed: false };
  const active = rules.filter(r => r.enabled).map(compileAutoRule);
  if (active.length === 0) return { updated: post, changed: false };
  const haystack = buildPostHaystack(post);
  return applyCompiledRulesToPost(post, active, haystack);
}

function applyCompiledRulesToPost(
  post: Post,
  compiledRules: CompiledAutoRule[],
  haystack: string
): { updated: Post; changed: boolean } {
  let tagSet: Set<string> | null = null;
  let colSet: Set<string> | null = null;
  let changed = false;
  let addedRealTag = false;

  for (let r = 0; r < compiledRules.length; r++) {
    const compiled = compiledRules[r];
    if (!matchesCompiledRule(post, compiled, haystack, true)) continue;
    const rule = compiled.rule;

    for (let t = 0; t < compiled.cleanAddTags.length; t++) {
      const clean = compiled.cleanAddTags[t];
      if (!tagSet) {
        const orig = (post.tags || []).map(x => x.replace(/^#/, '').trim().toLowerCase()).filter(Boolean);
        tagSet = new Set(orig);
      }
      if (!tagSet.has(clean)) {
        tagSet.add(clean);
        changed = true;
        if (!isIgnoredNoiseTag(clean)) addedRealTag = true;
      }
    }
    if (rule.addCollectionId) {
      if (!colSet) colSet = new Set(post.collectionIds || []);
      if (!colSet.has(rule.addCollectionId)) {
        colSet.add(rule.addCollectionId);
        changed = true;
      }
    }
  }

  if (addedRealTag && tagSet && tagSet.has('imported') && tagSet.size > 1) {
    tagSet.delete('imported');
    changed = true;
  }

  if (!changed) return { updated: post, changed: false };
  return {
    changed: true,
    updated: {
      ...post,
      tags: tagSet ? Array.from(tagSet) : post.tags,
      collectionIds: colSet ? Array.from(colSet) : post.collectionIds,
    },
  };
}

export function applyAutoRulesToLibrary(
  posts: Post[],
  rules: AutoTagRule[]
): { updatedPosts: Post[]; modifiedCount: number } {
  const compiledRules = rules.filter(r => r.enabled).map(compileAutoRule);
  if (compiledRules.length === 0 || posts.length === 0) {
    return { updatedPosts: posts, modifiedCount: 0 };
  }
  let modifiedCount = 0;
  const updatedPosts = new Array<Post>(posts.length);
  for (let i = 0; i < posts.length; i++) {
    const post = posts[i];
    const haystack = buildPostHaystack(post);
    const res = applyCompiledRulesToPost(post, compiledRules, haystack);
    if (res.changed) modifiedCount++;
    updatedPosts[i] = res.updated;
  }
  return { updatedPosts, modifiedCount };
}

export interface AutoRulePreset {
  id: string;
  name: string;
  keywords: string;
  addTags: string[];
  description: string;
}

/**
 * Starter presets aligned 1-to-1 with canonical TAG_CATEGORIES names so presets
 * and broad tag-based folder filing never create competing duplicate folders.
 */
export const BUILT_IN_AUTO_RULE_PRESETS: AutoRulePreset[] = [
  {
    id: 'preset_fitness',
    name: 'Fitness',
    keywords: 'fitness, gym, bodybuilding, workout, exercise, sets, reps, stretch, mobility, cardio, squat, deadlift, pushup, protein, pilates, yoga, running, hypertrophy, fat loss',
    addTags: ['fitness', 'workout'],
    description: 'Groups gym, bodybuilding, workouts, cardio, yoga, and nutrition',
  },
  {
    id: 'preset_recipes',
    name: 'Food & Recipes',
    keywords: 'recipe, ingredients, tbsp, tsp, preheat, cook, cooking, bake, pasta, salad, dinner, breakfast, lunch, dessert, meal prep, kitchen, soup, smoothie, coffee, baking',
    addTags: ['recipes', 'food'],
    description: 'Groups cooking guides, meal prep, desserts, and coffee',
  },
  {
    id: 'preset_travel',
    name: 'Travel',
    keywords: 'itinerary, travel, flight, hotel, hidden gem, trip, vacation, japan, tokyo, europe, beach, airbnb, hiking, nature, mountain, destination, backpacking',
    addTags: ['travel'],
    description: 'Groups destinations, itineraries, trips, and nature spots',
  },
  {
    id: 'preset_tech',
    name: 'Tech & Coding',
    keywords: 'coding, programming, react, javascript, typescript, python, css, html, ai, chatgpt, prompt, software, developer, github, automation, app, gadget, desk setup',
    addTags: ['tech', 'coding'],
    description: 'Groups AI tools, programming, apps, and tech setups',
  },
  {
    id: 'preset_design',
    name: 'Design & Art',
    keywords: 'figma, ui, ux, typography, branding, logo, design, illustration, drawing, painting, blender, 3d, minimal, aesthetic, tattoo, procreate, architecture',
    addTags: ['design', 'art'],
    description: 'Groups UI/UX, branding, art, drawing, and creative inspo',
  },
  {
    id: 'preset_finance',
    name: 'Finance & Business',
    keywords: 'budget, invest, investing, stocks, savings, salary, resume, interview, tax, career, money, side hustle, freelance, startup, business, marketing, ecommerce',
    addTags: ['finance', 'business'],
    description: 'Groups investing, money tips, startups, marketing, and careers',
  },
  {
    id: 'preset_fashion',
    name: 'Fashion & Style',
    keywords: 'outfit, ootd, styling, wardrobe, fashion, streetwear, lookbook, sneakers, menswear, womenswear, thrift, vintage, watch, accessories, grooming',
    addTags: ['fashion', 'style'],
    description: 'Groups outfits, streetwear, sneakers, watches, and styling',
  },
  {
    id: 'preset_beauty',
    name: 'Beauty & Skincare',
    keywords: 'skincare, makeup, serum, sunscreen, retinol, moisturizer, haircare, curly hair, nails, manicure, beauty, glowing skin, routine, kbeauty',
    addTags: ['beauty', 'skincare'],
    description: 'Groups skincare routines, makeup, haircare, and nails',
  },
  {
    id: 'preset_growth',
    name: 'Self-Growth',
    keywords: 'productivity, habits, discipline, focus, mindset, motivation, mental health, meditation, journaling, psychology, stoicism, quote, study tips, morning routine',
    addTags: ['self-growth', 'productivity'],
    description: 'Groups habits, mindset, study tips, quotes, and mindfulness',
  },
  {
    id: 'preset_books',
    name: 'Books & Reading',
    keywords: 'book, books, reading, novel, author, podcast, chapter, booktok, bookstagram, literature, writing, poetry, history, documentary',
    addTags: ['books', 'reading'],
    description: 'Groups reading lists, book reviews, writing, and podcasts',
  },
  {
    id: 'preset_home',
    name: 'Home & Decor',
    keywords: 'interior, decor, apartment, living room, bedroom, organize, declutter, furniture, minimalist home, houseplants, gardening, renovation, room makeover',
    addTags: ['home', 'decor'],
    description: 'Groups interiors, organization, room makeovers, and plants',
  },
  {
    id: 'preset_photo',
    name: 'Photography & Video',
    keywords: 'lightroom, preset, camera, lens, editing, color grading, cinematography, portrait, photography, filming, transition, b-roll, capcut, davinci, drone',
    addTags: ['photography', 'video'],
    description: 'Groups camera gear, editing tricks, presets, and filmmaking',
  },
  {
    id: 'preset_music',
    name: 'Music & Audio',
    keywords: 'playlist, album, song, vinyl, concert, producer, guitar, piano, synth, chords, mixing, mastering, soundtrack, hiphop, lofi',
    addTags: ['music', 'audio'],
    description: 'Groups playlists, instruments, production, and concerts',
  },
  {
    id: 'preset_cars',
    name: 'Cars & Vehicles',
    keywords: 'car, supercar, jdm, porsche, ferrari, bmw, mustang, f1, formula 1, motorcycle, bike, detailing, racing, drift, automotive, offroad',
    addTags: ['cars', 'automotive'],
    description: 'Groups cars, motorsport, motorcycles, and detailing',
  },
  {
    id: 'preset_pets',
    name: 'Pets & Animals',
    keywords: 'puppy, dog, kitten, cat, golden retriever, husky, corgi, pet care, dog training, wildlife, adopt, animal',
    addTags: ['pets', 'animals'],
    description: 'Groups dogs, cats, training tips, and wildlife',
  },
  {
    id: 'preset_entertainment',
    name: 'Entertainment',
    keywords: 'movie, tv show, netflix, anime, manga, gaming, ps5, comedy, meme, standup, kpop, kdrama, marvel, cinema',
    addTags: ['entertainment'],
    description: 'Groups movies, anime, gaming, comedy, and pop culture',
  },
  {
    id: 'preset_tutorials',
    name: 'Tutorials & Tips',
    keywords: 'how to, tutorial, step by step, tips, hacks, cheat sheet, guide, beginner, checklist, walkthrough, diy',
    addTags: ['tutorial', 'tips'],
    description: 'Groups step-by-step guides, hacks, and cheat sheets',
  },
];

const HASHTAG_RE = /#([a-zA-Z0-9_]{2,32})/g;

export function extractHashtagsFromText(text: string | undefined, maxTags = 8): string[] {
  if (!text) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  HASHTAG_RE.lastIndex = 0;
  while ((match = HASHTAG_RE.exec(text)) !== null) {
    const clean = match[1].toLowerCase();
    if (isIgnoredNoiseTag(clean) || seen.has(clean)) continue;
    seen.add(clean);
    found.push(clean);
    if (found.length >= maxTags) break;
  }
  return found;
}

export function extractCaptionHashtagsToLibrary(
  posts: Post[],
  maxTagsPerPost = 6
): { updatedPosts: Post[]; modifiedCount: number; tagsAddedCount: number } {
  let modifiedCount = 0;
  let tagsAddedCount = 0;

  const updatedPosts = posts.map(post => {
    const extracted = extractHashtagsFromText(post.caption, maxTagsPerPost);
    if (extracted.length === 0) return post;
    const tagSet = new Set(
      (post.tags || []).map(t => t.replace(/^#/, '').trim().toLowerCase()).filter(Boolean)
    );
    let addedHere = 0;
    for (const tag of extracted) {
      if (!tagSet.has(tag)) {
        tagSet.add(tag);
        addedHere += 1;
      }
    }
    if (addedHere === 0) return post;
    if (tagSet.has('imported') && tagSet.size > 1) {
      tagSet.delete('imported');
    }
    modifiedCount += 1;
    tagsAddedCount += addedHere;
    return {
      ...post,
      tags: Array.from(tagSet),
    };
  });

  return { updatedPosts, modifiedCount, tagsAddedCount };
}

export function createRuleFromPreset(preset: AutoRulePreset): AutoTagRule {
  return {
    id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: preset.name,
    enabled: true,
    matchMode: 'any',
    keywords: preset.keywords,
    addTags: [...preset.addTags],
    autoCreateFolder: true,
    createdAt: Date.now(),
  };
}

/**
 * Finds the best existing collection folder for a canonical category.
 * Prefers exact canonical name (e.g. "Fitness") over synonym folders (e.g. "Gym").
 */
export function findCollectionForCategory(
  category: TagCategoryDefinition,
  collections: Collection[]
): Collection | undefined {
  const canonicalNorm = normalizeLabel(category.name);
  for (const col of collections) {
    if (normalizeLabel(col.name) === canonicalNorm) return col;
  }
  const aliasNorms = new Set(category.aliases.map(normalizeLabel));
  for (const col of collections) {
    if (aliasNorms.has(normalizeLabel(col.name))) return col;
  }
  for (const col of collections) {
    const colCat = resolveCategoryForCollectionName(col.name);
    if (colCat && colCat.id === category.id) return col;
  }
  return undefined;
}

/**
 * Matches a tag against an existing collection folder:
 * 1) Exact normalized name match
 * 2) Singular/plural stem match
 * 3) Broad canonical category match (e.g., #bodybuilding / #gym -> "Fitness")
 * 4) Single-tag token match inside compound folder names
 */
export function findMatchingCollectionForTag(
  tag: string,
  collections: Collection[]
): Collection | undefined {
  const normTag = normalizeLabel(tag);
  const stemTag = normalizeMatchKey(tag);
  if (!normTag || !stemTag) return undefined;

  for (const col of collections) {
    if (normalizeLabel(col.name) === normTag) return col;
  }
  for (const col of collections) {
    if (normalizeMatchKey(col.name) === stemTag) return col;
  }
  const category = resolveBroadCategory(tag);
  if (category) {
    const byCategory = findCollectionForCategory(category, collections);
    if (byCategory) return byCategory;
  }
  if (!stemTag.includes(' ')) {
    for (const col of collections) {
      const colStem = normalizeMatchKey(col.name);
      const tokens = colStem.split(' ').filter(t => t && t !== 'and');
      if (tokens.includes(stemTag)) return col;
    }
  }
  return undefined;
}

/**
 * Infers the single strongest broad category from post caption/notes/location/OCR
 * when a post has no category-matching tags yet.
 */
export function detectCategoryFromPostContent(post: Post): TagCategoryDefinition | null {
  const raw = [post.caption || '', post.notes || '', post.ocrText || '', post.locationName || '']
    .join(' ')
    .trim();
  if (raw.length < 4) return null;

  const words = raw
    .toLowerCase()
    .replace(/#([a-z0-9_]+)/g, ' $1 ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !IGNORED_NOISE_TAGS.has(w));

  if (words.length === 0) return null;

  const scores = new Map<string, { category: TagCategoryDefinition; score: number }>();
  const seenWordPerCat = new Map<string, Set<string>>();

  for (const word of words) {
    const cat = resolveBroadCategory(word);
    if (!cat) continue;
    let seen = seenWordPerCat.get(cat.id);
    if (!seen) {
      seen = new Set();
      seenWordPerCat.set(cat.id, seen);
    }
    if (seen.has(word)) continue;
    seen.add(word);
    const current = scores.get(cat.id);
    if (current) {
      current.score += 1;
    } else {
      scores.set(cat.id, { category: cat, score: 1 });
    }
  }

  let best: { category: TagCategoryDefinition; score: number } | null = null;
  for (const entry of scores.values()) {
    if (!best || entry.score > best.score) best = entry;
  }
  return best ? best.category : null;
}

export interface OrganizeByTagsOptions {
  /** Active auto-tag rules whose target folders should be reused or created */
  rules?: AutoTagRule[];
  /** Create broad category / rule folders when no existing matching folder exists */
  createMissingFolders?: boolean;
  /**
   * If false (DEFAULT), unknown/niche tags that do NOT belong to a broad category
   * or an existing folder will NOT spawn 100s of single-tag folders.
   */
  allowUncategorizedTagFolders?: boolean;
  /** Minimum posts required before creating a brand-new folder for an uncategorized tag */
  minPostsForNewFolder?: number;
  /** Also check caption/notes/location when a post's tags don't match any category */
  detectCategoryFromCaption?: boolean;
  /** If true, also remove generic 'imported' tag when a post has real tags */
  cleanImportedTag?: boolean;
  /** Maximum new folders created in a single automatic pass */
  maxNewFolders?: number;
}

export interface OrganizeByTagsResult {
  updatedPosts: Post[];
  createdCollections: Collection[];
  modifiedPostsCount: number;
  assignedLinksCount: number;
}

/**
 * Ensures posts are filed into a SMALL, clean set of broad category folders
 * based on their tags (e.g., fitness, gym, bodybuilding, legday -> "Fitness").
 * Pure & idempotent: never removes manual folders.
 */
export function organizePostsByTags(
  posts: Post[],
  existingCollections: Collection[],
  options: OrganizeByTagsOptions = {}
): OrganizeByTagsResult {
  const {
    rules = [],
    createMissingFolders = true,
    allowUncategorizedTagFolders = false,
    minPostsForNewFolder = 2,
    detectCategoryFromCaption = true,
    cleanImportedTag = false,
    maxNewFolders = 40,
  } = options;

  const workingCollections: Collection[] = [...existingCollections];
  const createdCollections: Collection[] = [];
  const collectionIdSet = new Set(workingCollections.map(c => c.id));
  const enabledRules = rules.filter(r => r.enabled);
  const compiledExplicitRules = enabledRules
    .filter(r => r.addCollectionId && collectionIdSet.has(r.addCollectionId))
    .map(compileAutoRule);

  // O(1) lookup indexes to avoid scanning collections per tag/post on 10k+ libraries
  const colByNormName = new Map<string, Collection>();
  const colByStem = new Map<string, Collection>();
  const colByCategoryId = new Map<string, Collection>();
  const colByToken = new Map<string, Collection>();

  const registerCollectionIndex = (col: Collection) => {
    const norm = normalizeLabel(col.name);
    if (norm && !colByNormName.has(norm)) colByNormName.set(norm, col);
    const stem = normalizeMatchKey(col.name);
    if (stem) {
      if (!colByStem.has(stem)) colByStem.set(stem, col);
      const tokens = stem.split(' ');
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok && tok !== 'and' && !colByToken.has(tok)) {
          colByToken.set(tok, col);
        }
      }
    }
    const cat = resolveCategoryForCollectionName(col.name);
    if (cat) {
      const existing = colByCategoryId.get(cat.id);
      const canonNorm = normalizeLabel(cat.name);
      if (!existing || (norm === canonNorm && normalizeLabel(existing.name) !== canonNorm)) {
        colByCategoryId.set(cat.id, col);
      }
    }
  };
  for (let i = 0; i < workingCollections.length; i++) {
    registerCollectionIndex(workingCollections[i]);
  }

  const tagToCollectionCache = new Map<string, string | null>();
  const ruleTagKeys = new Set<string>();
  const ruleFolderByTagKey = new Map<string, string>();

  const getOrCreateCollectionByName = (
    rawName: string,
    description: string,
    preferredColor?: string
  ): Collection | null => {
    const cleanName = rawName.trim().slice(0, 60);
    if (!cleanName) return null;

    // 1. Direct name match (O(1))
    const norm = normalizeLabel(cleanName);
    const direct = colByNormName.get(norm);
    if (direct) return direct;

    // 2. Category match (O(1), prevents "Workouts & Fitness" and "Fitness" coexisting)
    const category = resolveCategoryForCollectionName(cleanName);
    if (category) {
      const existingCatCol = colByCategoryId.get(category.id);
      if (existingCatCol) return existingCatCol;
    }

    if (!createMissingFolders || createdCollections.length >= maxNewFolders) return null;

    const finalName = category ? category.name : cleanName;
    const newCol: Collection = {
      id: `col_${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${createdCollections.length}`,
      name: finalName,
      description,
      color: preferredColor || category?.color || pickFolderColor(finalName),
      order: workingCollections.length,
      createdAt: Date.now(),
    };
    workingCollections.push(newCol);
    createdCollections.push(newCol);
    collectionIdSet.add(newCol.id);
    registerCollectionIndex(newCol);
    return newCol;
  };

  // Resolve explicit rule folders first (never spawns competing sibling folders for same category)
  for (const rule of enabledRules) {
    let targetColId: string | undefined;
    if (rule.addCollectionId && collectionIdSet.has(rule.addCollectionId)) {
      targetColId = rule.addCollectionId;
    } else if (rule.autoCreateFolder !== false && rule.name.trim()) {
      const ruleCat = resolveCategoryForCollectionName(rule.name);
      const col = getOrCreateCollectionByName(
        ruleCat ? ruleCat.name : rule.name.trim(),
        `Auto-organized category folder`,
        ruleCat?.color
      );
      targetColId = col?.id;
    }
    if (targetColId) {
      for (const t of rule.addTags) {
        const key = normalizeMatchKey(t);
        if (key) {
          ruleTagKeys.add(key);
          if (!ruleFolderByTagKey.has(key)) ruleFolderByTagKey.set(key, targetColId);
        }
      }
    }
  }

  // Only count frequency if uncategorized folder creation is explicitly turned on
  const tagCounts = new Map<string, number>();
  if (allowUncategorizedTagFolders && createMissingFolders && minPostsForNewFolder > 1) {
    for (const post of posts) {
      const seenInPost = new Set<string>();
      for (const rawTag of post.tags || []) {
        if (isIgnoredNoiseTag(rawTag)) continue;
        const key = normalizeMatchKey(rawTag);
        if (!key || seenInPost.has(key)) continue;
        seenInPost.add(key);
        tagCounts.set(key, (tagCounts.get(key) || 0) + 1);
      }
    }
  }

  const resolveCollectionForTag = (rawTag: string): string | null => {
    if (isIgnoredNoiseTag(rawTag)) return null;
    const key = normalizeMatchKey(rawTag);
    if (!key) return null;
    if (tagToCollectionCache.has(key)) return tagToCollectionCache.get(key) || null;

    // 1. Prefer folder mapped from an active auto-tag rule
    const fromRule = ruleFolderByTagKey.get(key);
    if (fromRule && collectionIdSet.has(fromRule)) {
      tagToCollectionCache.set(key, fromRule);
      return fromRule;
    }

    // 2. Match exact existing user collection by name/stem (O(1))
    const normTag = normalizeLabel(rawTag);
    const exactManual = colByNormName.get(normTag) || colByStem.get(key);
    if (exactManual) {
      tagToCollectionCache.set(key, exactManual.id);
      return exactManual.id;
    }

    // 3. Broad semantic category grouping (fitness, gym, bodybuilding, legday -> "Fitness")
    const category = resolveBroadCategory(rawTag);
    if (category) {
      const existingCatCol = colByCategoryId.get(category.id);
      if (existingCatCol) {
        tagToCollectionCache.set(key, existingCatCol.id);
        return existingCatCol.id;
      }
      if (!createMissingFolders) {
        tagToCollectionCache.set(key, null);
        return null;
      }
      const created = getOrCreateCollectionByName(
        category.name,
        `Auto-organized category folder`,
        category.color
      );
      const id = created?.id || null;
      tagToCollectionCache.set(key, id);
      return id;
    }

    // 4. Match existing compound folder token overlap (O(1))
    if (!key.includes(' ')) {
      const fuzzyExisting = colByToken.get(key);
      if (fuzzyExisting) {
        tagToCollectionCache.set(key, fuzzyExisting.id);
        return fuzzyExisting.id;
      }
    }

    // 5. Strict anti-fragmentation: do NOT create single-tag folders for unknown hashtags
    // unless explicitly requested or linked to an active user rule.
    const freq = minPostsForNewFolder <= 1 ? 999 : tagCounts.get(key) || 0;
    const allowCreate =
      createMissingFolders &&
      (ruleTagKeys.has(key) || (allowUncategorizedTagFolders && freq >= minPostsForNewFolder));

    if (!allowCreate) {
      tagToCollectionCache.set(key, null);
      return null;
    }

    const folderName = formatTagAsCollectionName(rawTag);
    if (!folderName) {
      tagToCollectionCache.set(key, null);
      return null;
    }

    const created = getOrCreateCollectionByName(
      folderName,
      `Auto-organized from #${rawTag.replace(/^#+/, '').toLowerCase()}`
    );
    const id = created?.id || null;
    tagToCollectionCache.set(key, id);
    return id;
  };

  let modifiedPostsCount = 0;
  let assignedLinksCount = 0;
  const updatedPosts = new Array<Post>(posts.length);

  for (let i = 0; i < posts.length; i++) {
    const post = posts[i];
    const origCols = post.collectionIds || [];
    let colSet: Set<string> | null = null;
    let changed = false;
    let matchedAnyCategoryOrFolder = false;

    const tags = post.tags || [];
    for (let t = 0; t < tags.length; t++) {
      const colId = resolveCollectionForTag(tags[t]);
      if (colId) {
        matchedAnyCategoryOrFolder = true;
        if (!colSet) colSet = new Set(origCols);
        if (!colSet.has(colId)) {
          colSet.add(colId);
          assignedLinksCount++;
          changed = true;
        }
      }
    }

    // Also attach explicit rule destination folders for matching posts (precompiled rules)
    if (compiledExplicitRules.length > 0) {
      const haystack = buildPostHaystack(post);
      for (let r = 0; r < compiledExplicitRules.length; r++) {
        const compiled = compiledExplicitRules[r];
        const targetId = compiled.rule.addCollectionId;
        if (!targetId) continue;
        if (matchesCompiledRule(post, compiled, haystack, true)) {
          matchedAnyCategoryOrFolder = true;
          if (!colSet) colSet = new Set(origCols);
          if (!colSet.has(targetId)) {
            colSet.add(targetId);
            assignedLinksCount++;
            changed = true;
          }
        }
      }
    }

    // Fallback: if no tag matched a category folder, classify from caption/notes/location/OCR
    const currentColCount = colSet ? colSet.size : origCols.length;
    if (!matchedAnyCategoryOrFolder && detectCategoryFromCaption && currentColCount === 0) {
      const inferred = detectCategoryFromPostContent(post);
      if (inferred) {
        const col =
          colByCategoryId.get(inferred.id) ||
          getOrCreateCollectionByName(
            inferred.name,
            `Auto-organized category folder`,
            inferred.color
          );
        if (col) {
          if (!colSet) colSet = new Set(origCols);
          if (!colSet.has(col.id)) {
            colSet.add(col.id);
            assignedLinksCount++;
            changed = true;
          }
        }
      }
    }

    let nextTags = tags;
    if (cleanImportedTag && tags.length > 1 && tags.some(t => t.toLowerCase() === 'imported')) {
      const hasRealTag = tags.some(t => !isIgnoredNoiseTag(t));
      if (hasRealTag) {
        nextTags = tags.filter(t => t.toLowerCase() !== 'imported');
        changed = true;
      }
    }

    if (!changed) {
      updatedPosts[i] = post;
    } else {
      modifiedPostsCount++;
      updatedPosts[i] = {
        ...post,
        tags: nextTags,
        collectionIds: colSet ? Array.from(colSet) : origCols,
      };
    }
  }

  return {
    updatedPosts,
    createdCollections,
    modifiedPostsCount,
    assignedLinksCount,
  };
}

export interface FolderConsolidationGroup {
  categoryId: string;
  categoryName: string;
  keeperId: string;
  keeperName: string;
  renameKeeperToCanonical: boolean;
  mergedIds: string[];
  mergedNames: string[];
}

export interface ConsolidateFoldersResult {
  updatedPosts: Post[];
  updatedCollections: Collection[];
  removedCollectionIds: string[];
  groups: FolderConsolidationGroup[];
  mergedFoldersCount: number;
  movedPostsCount: number;
}

/**
 * Merges fragmented similar collection folders (e.g. "Gym", "Workout", "Bodybuilding", "Legday")
 * into a single canonical broad category folder ("Fitness") while preserving pinned/parent folders.
 */
export function consolidateSimilarFolders(
  posts: Post[],
  collections: Collection[],
  options: {
    /** If true, only merge auto-generated folders (description starts with "Auto-organized") */
    autoFoldersOnly?: boolean;
    /** If true, rename the surviving folder to the canonical broad category name (e.g. "Fitness") */
    renameToCanonical?: boolean;
  } = {}
): ConsolidateFoldersResult {
  const { autoFoldersOnly = false, renameToCanonical = true } = options;

  // Count how many posts belong to each collection so we can pick the best keeper
  const postCountByCol = new Map<string, number>();
  for (const post of posts) {
    for (const cid of post.collectionIds || []) {
      postCountByCol.set(cid, (postCountByCol.get(cid) || 0) + 1);
    }
  }

  // Never delete a folder that serves as a parent folder for nested sub-collections
  const parentIds = new Set<string>();
  for (const col of collections) {
    if (col.parentId) parentIds.add(col.parentId);
  }

  const byCategory = new Map<string, { category: TagCategoryDefinition; cols: Collection[] }>();
  for (const col of collections) {
    if (autoFoldersOnly && !(col.description || '').startsWith('Auto-organized')) continue;
    const cat = resolveCategoryForCollectionName(col.name);
    if (!cat) continue;
    let bucket = byCategory.get(cat.id);
    if (!bucket) {
      bucket = { category: cat, cols: [] };
      byCategory.set(cat.id, bucket);
    }
    bucket.cols.push(col);
  }

  const redirectMap = new Map<string, string>();
  const removedSet = new Set<string>();
  const renameMap = new Map<string, { name: string; color?: string }>();
  const groups: FolderConsolidationGroup[] = [];

  for (const { category, cols } of byCategory.values()) {
    if (cols.length < 2) {
      // Optionally rename a single auto-organized synonym folder (e.g. "Bodybuilding" -> "Fitness")
      const single = cols[0];
      if (
        single &&
        renameToCanonical &&
        (single.description || '').startsWith('Auto-organized') &&
        normalizeLabel(single.name) !== normalizeLabel(category.name)
      ) {
        renameMap.set(single.id, { name: category.name, color: category.color });
      }
      continue;
    }

    const canonicalNorm = normalizeLabel(category.name);
    const ranked = [...cols].sort((a, b) => {
      // 1. Exact canonical name wins
      const aCanon = normalizeLabel(a.name) === canonicalNorm ? 1 : 0;
      const bCanon = normalizeLabel(b.name) === canonicalNorm ? 1 : 0;
      if (aCanon !== bCanon) return bCanon - aCanon;
      // 2. Parent folder wins (never orphan sub-collections)
      const aParent = parentIds.has(a.id) ? 1 : 0;
      const bParent = parentIds.has(b.id) ? 1 : 0;
      if (aParent !== bParent) return bParent - aParent;
      // 3. Pinned folder wins
      const aPin = a.pinned ? 1 : 0;
      const bPin = b.pinned ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      // 4. Most posts wins
      const aCount = postCountByCol.get(a.id) || 0;
      const bCount = postCountByCol.get(b.id) || 0;
      if (aCount !== bCount) return bCount - aCount;
      // 5. Oldest wins
      return (a.createdAt || 0) - (b.createdAt || 0);
    });

    const keeper = ranked[0];
    const mergeTargets = ranked
      .slice(1)
      .filter(c => !c.pinned && !parentIds.has(c.id));

    if (mergeTargets.length === 0) continue;

    for (const victim of mergeTargets) {
      redirectMap.set(victim.id, keeper.id);
      removedSet.add(victim.id);
    }

    const shouldRename =
      renameToCanonical && normalizeLabel(keeper.name) !== canonicalNorm && !keeper.pinned;
    if (shouldRename) {
      renameMap.set(keeper.id, { name: category.name, color: keeper.color || category.color });
    }

    groups.push({
      categoryId: category.id,
      categoryName: category.name,
      keeperId: keeper.id,
      keeperName: shouldRename ? category.name : keeper.name,
      renameKeeperToCanonical: shouldRename,
      mergedIds: mergeTargets.map(c => c.id),
      mergedNames: mergeTargets.map(c => c.name),
    });
  }

  let movedPostsCount = 0;
  const updatedPosts =
    redirectMap.size === 0
      ? posts
      : posts.map(post => {
          const orig = post.collectionIds || [];
          let changed = false;
          const nextSet = new Set<string>();
          for (const cid of orig) {
            const target = redirectMap.get(cid);
            if (target) {
              nextSet.add(target);
              changed = true;
            } else {
              nextSet.add(cid);
            }
          }
          if (!changed) return post;
          movedPostsCount++;
          return { ...post, collectionIds: Array.from(nextSet) };
        });

  const updatedCollections = collections
    .filter(c => !removedSet.has(c.id))
    .map(c => {
      const rename = renameMap.get(c.id);
      if (!rename) return c;
      return { ...c, name: rename.name, color: rename.color ?? c.color };
    });

  return {
    updatedPosts,
    updatedCollections,
    removedCollectionIds: Array.from(removedSet),
    groups,
    mergedFoldersCount: removedSet.size,
    movedPostsCount,
  };
}

export interface AutoTagAndOrganizeResult {
  updatedPosts: Post[];
  updatedCollections: Collection[];
  createdCollections: Collection[];
  removedCollectionIds: string[];
  mergedFoldersCount: number;
  hashtagsAddedCount: number;
  tagsModifiedPostsCount: number;
  filedPostsCount: number;
  assignedLinksCount: number;
  totalModifiedPostsCount: number;
}

/**
 * Full one-tap offline organization pass:
 * 1) Consolidates any duplicate/similar category folders (e.g. Gym + Bodybuilding -> Fitness)
 * 2) Extracts clean caption hashtags into post tags
 * 3) Applies all enabled auto-tag rules (word-boundary, exclude, media filter, creator)
 * 4) Files every post into the broad canonical category folder(s) (never spawns 100s of tag folders)
 */
export function autoTagAndOrganizeLibrary(
  posts: Post[],
  existingCollections: Collection[],
  rules: AutoTagRule[],
  options: {
    extractHashtags?: boolean;
    createMissingFolders?: boolean;
    consolidateFolders?: boolean;
    allowUncategorizedTagFolders?: boolean;
    minPostsForNewFolder?: number;
  } = {}
): AutoTagAndOrganizeResult {
  const {
    extractHashtags = true,
    createMissingFolders = true,
    consolidateFolders = true,
    allowUncategorizedTagFolders = false,
    minPostsForNewFolder = 2,
  } = options;

  let workingPosts = posts;
  let workingCollections = existingCollections;
  let removedCollectionIds: string[] = [];
  let mergedFoldersCount = 0;

  // Step 1: Merge any existing fragmented similar folders first
  if (consolidateFolders && workingCollections.length > 1) {
    const consRes = consolidateSimilarFolders(workingPosts, workingCollections, {
      autoFoldersOnly: false,
      renameToCanonical: true,
    });
    workingPosts = consRes.updatedPosts;
    workingCollections = consRes.updatedCollections;
    removedCollectionIds = consRes.removedCollectionIds;
    mergedFoldersCount = consRes.mergedFoldersCount;
  }

  // Step 2: Pull clean caption hashtags
  let hashtagsAddedCount = 0;
  if (extractHashtags) {
    const hashRes = extractCaptionHashtagsToLibrary(workingPosts);
    workingPosts = hashRes.updatedPosts;
    hashtagsAddedCount = hashRes.tagsAddedCount;
  }

  // Step 3: Apply enabled auto-tag rules
  const ruleRes = applyAutoRulesToLibrary(workingPosts, rules);
  workingPosts = ruleRes.updatedPosts;

  // Step 4: File posts into broad canonical category folders
  const orgRes = organizePostsByTags(workingPosts, workingCollections, {
    rules,
    createMissingFolders,
    allowUncategorizedTagFolders,
    minPostsForNewFolder,
    detectCategoryFromCaption: true,
    cleanImportedTag: true,
  });

  const finalCollections =
    orgRes.createdCollections.length > 0
      ? [...workingCollections, ...orgRes.createdCollections]
      : workingCollections;

  let totalModifiedPostsCount = 0;
  for (let i = 0; i < posts.length; i++) {
    if (orgRes.updatedPosts[i] !== posts[i]) totalModifiedPostsCount++;
  }

  return {
    updatedPosts: orgRes.updatedPosts,
    updatedCollections: finalCollections,
    createdCollections: orgRes.createdCollections,
    removedCollectionIds,
    mergedFoldersCount,
    hashtagsAddedCount,
    tagsModifiedPostsCount: ruleRes.modifiedCount,
    filedPostsCount: orgRes.modifiedPostsCount,
    assignedLinksCount: orgRes.assignedLinksCount,
    totalModifiedPostsCount,
  };
}
