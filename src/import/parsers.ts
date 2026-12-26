import { Collection, ImportRecordError, MediaReference, MediaType, Post } from '../types';
import {
  canonicalizeInstagramUrl,
  decodeMetaMojibake,
  extractHashtags,
  isInstagramPostUrl,
  isSafeHttpUrl,
  sanitizeText,
} from '../utils/instagram';

export interface ParsedCandidateBookmark {
  rawIndex: number;
  sourcePath?: string;
  postUrl: string;
  canonicalUrl: string;
  instagramPostId: string;
  mediaType: MediaType;
  isReel: boolean;
  creatorUsername: string;
  creatorFullName?: string;
  caption: string;
  originalTimestamp?: number;
  timestampIso?: string;
  tags: string[];
  notes?: string;
  isFavorite?: boolean;
  collectionNames: string[];
  collectionIds: string[];
  mediaRefs: MediaReference[];
  thumbnailUrl?: string;
  mediaUrl?: string;
  additionalSlides?: { url: string; type: 'image' | 'video' }[];
}

export interface ParsedSourceResult {
  candidates: ParsedCandidateBookmark[];
  discoveredCollections: Collection[];
  errors: ImportRecordError[];
  detectedFormat: 'json' | 'backup-json' | 'url-list';
}

function normalizeTimestampMs(rawTs: unknown): number | undefined {
  if (typeof rawTs === 'number' && Number.isFinite(rawTs)) {
    // Instagram uses Unix seconds (~1.7e9) whereas JS uses ms (~1.7e12)
    return rawTs < 1e12 ? rawTs * 1000 : rawTs;
  }
  if (typeof rawTs === 'string' && rawTs.trim()) {
    const asNum = Number(rawTs);
    if (Number.isFinite(asNum)) {
      return asNum < 1e12 ? asNum * 1000 : asNum;
    }
    const parsed = Date.parse(rawTs);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return undefined;
}

function inferMediaTypeFromRecord(url: string, rawType?: string, mediaRefs?: MediaReference[]): MediaType {
  const t = (rawType || '').toLowerCase();
  if (
    t === 'video' ||
    t === 'reel' ||
    url.includes('/reel/') ||
    url.includes('/reels/') ||
    url.includes('/tv/')
  ) {
    return 'video';
  }
  if (t === 'carousel' || t === 'sidecar') return 'carousel';
  if (mediaRefs && mediaRefs.length > 1) return 'carousel';
  if (mediaRefs && mediaRefs.length === 1 && mediaRefs[0].type === 'video') return 'video';
  return 'image';
}

function pickPreferredHref(current: string | undefined, candidate: string | undefined): string | undefined {
  if (!candidate || typeof candidate !== 'string') return current;
  const trimmed = candidate.trim();
  if (!isSafeHttpUrl(trimmed)) return current;
  if (!current || !isSafeHttpUrl(current)) return trimmed;
  const currentIsIgPost = isInstagramPostUrl(current);
  const candidateIsIgPost = isInstagramPostUrl(trimmed);
  if (candidateIsIgPost && !currentIsIgPost) return trimmed;
  if (currentIsIgPost && !candidateIsIgPost) return current;
  const currentIsShare = /\/share\//i.test(current);
  const candidateIsShare = /\/share\//i.test(trimmed);
  if (candidateIsIgPost && currentIsIgPost && currentIsShare && !candidateIsShare) return trimmed;
  return current;
}

function collectMediaRefsFromAny(item: any): MediaReference[] {
  const refs: MediaReference[] = [];
  const pushRef = (rawPathOrUrl: unknown, hintType?: 'image' | 'video') => {
    if (typeof rawPathOrUrl !== 'string' || !rawPathOrUrl.trim()) return;
    const val = rawPathOrUrl.trim();
    const isVideo =
      hintType === 'video' ||
      /\.(mp4|mov|webm)(\?|$)/i.test(val);
    if (isSafeHttpUrl(val) || val.startsWith('/thumbnails/')) {
      refs.push({ url: val, type: isVideo ? 'video' : 'image' });
    } else if (!val.includes('..') && !val.startsWith('javascript:')) {
      refs.push({ localZipPath: val.replace(/^\/+/, ''), type: isVideo ? 'video' : 'image' });
    }
  };

  pushRef(item.thumbnailUrl);
  pushRef(item.mediaUrl);
  pushRef(item.uri);
  pushRef(item.media_url);
  pushRef(item.image_url, 'image');
  pushRef(item.video_url, 'video');

  if (Array.isArray(item.media)) {
    for (const m of item.media) {
      if (typeof m === 'string') pushRef(m);
      else if (m && typeof m === 'object') pushRef(m.uri || m.url || m.src);
    }
  }
  if (Array.isArray(item.mediaRefs)) {
    for (const m of item.mediaRefs) {
      if (m?.url) pushRef(m.url, m.type);
      else if (m?.localZipPath) pushRef(m.localZipPath, m.type);
    }
  }
  if (Array.isArray(item.additionalSlides)) {
    for (const s of item.additionalSlides) {
      if (s?.url) pushRef(s.url, s.type);
    }
  }

  return refs;
}

/**
 * Parses a Meta Accounts Center `string_map_data` or `label_values` entry.
 */
function parseMetaSavedItem(
  raw: any,
  index: number,
  sourcePath: string | undefined,
  defaultCollectionName?: string
): ParsedCandidateBookmark | null {
  if (!raw || typeof raw !== 'object') return null;

  let href: string | undefined;
  let creator: string | undefined;
  let ownerUsername: string | undefined;
  let ownerFullName: string | undefined;
  let captionParts: string[] = [];
  const exportHashtags: string[] = [];
  let timestampMs: number | undefined;

  const pushUniqueCaptionPart = (text: string) => {
    const cleaned = text.trim();
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (captionParts.some(existing => existing.trim().toLowerCase() === key)) return;
    captionParts.push(cleaned);
  };

  if (typeof raw.title === 'string' && raw.title.trim()) {
    const t = sanitizeText(decodeMetaMojibake(raw.title));
    if (t && !t.startsWith('http')) {
      creator = t.replace(/^@/, '');
    } else if (isSafeHttpUrl(t)) {
      href = pickPreferredHref(href, t);
    }
  }

  // Classic Meta string_map_data format
  if (raw.string_map_data && typeof raw.string_map_data === 'object') {
    for (const [key, val] of Object.entries<any>(raw.string_map_data)) {
      if (!val || typeof val !== 'object') continue;
      const keyLower = key.toLowerCase();
      if (typeof val.href === 'string' && isSafeHttpUrl(val.href)) {
        href = pickPreferredHref(href, val.href);
      } else if (typeof val.value === 'string' && isSafeHttpUrl(val.value) && keyLower.includes('url')) {
        href = pickPreferredHref(href, val.value);
      }
      if (typeof val.timestamp === 'number' && !timestampMs) {
        timestampMs = normalizeTimestampMs(val.timestamp);
      }
      if (typeof val.value === 'string' && val.value.trim()) {
        const cleanVal = sanitizeText(decodeMetaMojibake(val.value));
        if (keyLower.includes('shared by') || keyLower.includes('author') || keyLower.includes('owner') || keyLower.includes('username')) {
          creator = cleanVal.replace(/^@/, '');
        } else if (keyLower.includes('caption') || keyLower.includes('title') || keyLower.includes('text')) {
          pushUniqueCaptionPart(cleanVal);
        }
      }
    }
  }

  // New Meta Accounts Center label_values / dict format (supports nested dict arrays).
  // Track section context so Owner bio links, Brand partner links, and Hashtags never overwrite the post URL or creator.
  type LabelSection = 'root' | 'owner' | 'brand_partner' | 'hashtags' | 'other';
  const resolveSection = (titleRaw: unknown, parent: LabelSection): LabelSection => {
    const title = String(titleRaw || '').trim().toLowerCase();
    if (title === 'owner' || title === 'post owner') return 'owner';
    if (title === 'brand partner' || title === 'brand_partner') return 'brand_partner';
    if (title === 'hashtags' || title === 'hashtag') return 'hashtags';
    return parent;
  };

  const consumeLabelValueList = (list: any[], section: LabelSection = 'root') => {
    for (const lv of list) {
      if (!lv || typeof lv !== 'object') continue;
      const labelLower = String(lv.label || lv.title || '').trim().toLowerCase();
      const nextSection = resolveSection(lv.title, section);

      if (Array.isArray(lv.dict)) {
        consumeLabelValueList(lv.dict, nextSection);
      }
      if (Array.isArray(lv.label_values)) {
        consumeLabelValueList(lv.label_values, nextSection);
      }

      if (nextSection === 'root' || nextSection === 'other') {
        if (typeof lv.href === 'string' && isSafeHttpUrl(lv.href)) {
          href = pickPreferredHref(href, lv.href);
        } else if (typeof lv.value === 'string' && isSafeHttpUrl(lv.value)) {
          href = pickPreferredHref(href, lv.value);
        } else if (typeof lv.url === 'string' && isSafeHttpUrl(lv.url)) {
          href = pickPreferredHref(href, lv.url);
        }
      }

      if (lv.timestamp_value && !timestampMs) {
        timestampMs = normalizeTimestampMs(lv.timestamp_value);
      } else if (lv.timestamp && !timestampMs) {
        timestampMs = normalizeTimestampMs(lv.timestamp);
      }

      if (typeof lv.value === 'string' && lv.value.trim() && !isSafeHttpUrl(lv.value)) {
        const cleanVal = sanitizeText(decodeMetaMojibake(lv.value));
        if (!cleanVal) continue;

        if (nextSection === 'hashtags') {
          if (labelLower === 'name' || labelLower === 'hashtag' || labelLower === 'tag') {
            const normalized = sanitizeText(cleanVal.replace(/^#+/, '').toLowerCase(), 60);
            if (normalized) exportHashtags.push(normalized);
          }
          continue;
        }

        if (nextSection === 'owner') {
          if (labelLower === 'username' || labelLower === 'owner' || labelLower === 'post owner') {
            ownerUsername = cleanVal.replace(/^@/, '');
          } else if (labelLower === 'name' || labelLower === 'full name' || labelLower === 'full_name') {
            ownerFullName = cleanVal;
          }
          continue;
        }

        if (nextSection === 'brand_partner') {
          continue;
        }

        if (labelLower.includes('owner') || labelLower.includes('author') || labelLower.includes('shared') || labelLower.includes('username')) {
          if (!creator) creator = cleanVal.replace(/^@/, '');
        } else if (labelLower.includes('caption') || labelLower.includes('title') || labelLower.includes('description')) {
          pushUniqueCaptionPart(cleanVal);
        } else if (
          !labelLower.includes('name') &&
          !labelLower.includes('privacy') &&
          labelLower !== 'type' &&
          labelLower !== 'url' &&
          cleanVal.length > 3
        ) {
          pushUniqueCaptionPart(cleanVal);
        }
      }
    }
  };
  if (Array.isArray(raw.label_values)) {
    consumeLabelValueList(raw.label_values, 'root');
  }
  if (Array.isArray(raw.dict)) {
    consumeLabelValueList(raw.dict, 'root');
  }

  if (typeof raw.href === 'string') href = pickPreferredHref(href, raw.href);
  if (typeof raw.url === 'string') href = pickPreferredHref(href, raw.url);
  if (typeof raw.postUrl === 'string') href = pickPreferredHref(href, raw.postUrl);
  if (typeof raw.permalink === 'string') href = pickPreferredHref(href, raw.permalink);
  if (typeof raw.link === 'string') href = pickPreferredHref(href, raw.link);

  if (!href && typeof raw.shortcode === 'string' && raw.shortcode.trim()) {
    href = `https://www.instagram.com/p/${raw.shortcode.trim()}/`;
  }

  if (!href || !isSafeHttpUrl(href)) return null;

  const { canonicalUrl, shortcode, isReel } = canonicalizeInstagramUrl(href);
  const instagramPostId = sanitizeText(String(raw.instagramPostId || raw.id_str || shortcode || canonicalUrl), 120);
  if (!instagramPostId) return null;

  if (!timestampMs) {
    timestampMs = normalizeTimestampMs(raw.originalTimestamp ?? raw.timestamp ?? raw.createdAt ?? raw.saved_at);
  }

  const rawCaption = sanitizeText(
    decodeMetaMojibake(
      raw.caption || raw.description || captionParts.join(' · ') || ''
    )
  );

  const mediaRefs = collectMediaRefsFromAny(raw);
  const mediaType = inferMediaTypeFromRecord(href, raw.mediaType || raw.media_type, mediaRefs);

  const collectionNames: string[] = [];
  if (defaultCollectionName) collectionNames.push(defaultCollectionName);
  if (typeof raw.collection === 'string' && raw.collection.trim()) {
    collectionNames.push(sanitizeText(decodeMetaMojibake(raw.collection), 120));
  }
  if (Array.isArray(raw.collections)) {
    for (const c of raw.collections) {
      if (typeof c === 'string' && c.trim()) collectionNames.push(sanitizeText(decodeMetaMojibake(c), 120));
    }
  }

  const explicitTags: string[] = Array.isArray(raw.tags)
    ? raw.tags.map((t: unknown) => sanitizeText(decodeMetaMojibake(String(t)), 60).toLowerCase()).filter(Boolean)
    : [];
  const mergedTags = Array.from(new Set([...explicitTags, ...exportHashtags, ...extractHashtags(rawCaption)]));

  const primaryThumb =
    (isSafeHttpUrl(raw.thumbnailUrl) || raw.thumbnailUrl?.startsWith('/thumbnails/') ? raw.thumbnailUrl : undefined) ||
    mediaRefs.find(r => r.url)?.url;

  const resolvedCreator = ownerUsername || creator || raw.creatorUsername || raw.username || raw.owner_username || 'instagram_user';
  const resolvedCreatorFullName = ownerFullName || (raw.creatorFullName ? String(raw.creatorFullName) : undefined);

  return {
    rawIndex: index,
    sourcePath,
    postUrl: href,
    canonicalUrl,
    instagramPostId,
    mediaType,
    isReel: Boolean(raw.isReel || isReel || mediaType === 'video'),
    creatorUsername: sanitizeText(decodeMetaMojibake(resolvedCreator), 80).replace(/^@/, '') || 'instagram_user',
    creatorFullName: resolvedCreatorFullName ? sanitizeText(decodeMetaMojibake(resolvedCreatorFullName), 120) : undefined,
    caption: rawCaption,
    originalTimestamp: timestampMs,
    timestampIso: timestampMs ? new Date(timestampMs).toISOString() : undefined,
    tags: mergedTags,
    notes: raw.notes ? sanitizeText(decodeMetaMojibake(String(raw.notes)), 5000) : undefined,
    isFavorite: Boolean(raw.isFavorite),
    collectionNames: Array.from(new Set(collectionNames.filter(Boolean))),
    collectionIds: Array.isArray(raw.collectionIds) ? raw.collectionIds.map(String) : [],
    mediaRefs,
    thumbnailUrl: primaryThumb,
    mediaUrl: (isSafeHttpUrl(raw.mediaUrl) || raw.mediaUrl?.startsWith('/thumbnails/') ? raw.mediaUrl : primaryThumb),
    additionalSlides: Array.isArray(raw.additionalSlides) ? raw.additionalSlides : undefined,
  };
}

function hasDirectSafeUrl(entry: any): boolean {
  if (!entry || typeof entry !== 'object') return false;
  return Boolean(
    (typeof entry.href === 'string' && isSafeHttpUrl(entry.href)) ||
      (typeof entry.url === 'string' && isSafeHttpUrl(entry.url)) ||
      (typeof entry.postUrl === 'string' && isSafeHttpUrl(entry.postUrl)) ||
      (typeof entry.permalink === 'string' && isSafeHttpUrl(entry.permalink)) ||
      (typeof entry.link === 'string' && isSafeHttpUrl(entry.link)) ||
      (typeof entry.value === 'string' && isSafeHttpUrl(entry.value))
  );
}

/**
 * Unpacks a Meta `dict` array inside a collection's `label_values` into individual item entries.
 * Handles nested `{ dict: [...] }`, `{ label_values: [...] }`, `{ string_map_data }`, multi-URL arrays,
 * and single-item flat `{ label, value }` lists.
 */
function unpackMetaCollectionDict(dict: any[]): any[] {
  if (!Array.isArray(dict) || dict.length === 0) return [];
  const hasStructuredItems = dict.some(
    el =>
      el &&
      typeof el === 'object' &&
      (Array.isArray(el.dict) || Array.isArray(el.label_values) || (el.string_map_data && typeof el.string_map_data === 'object'))
  );
  if (hasStructuredItems) {
    return dict.filter(el => el && typeof el === 'object');
  }

  const urlElements = dict.filter(el => hasDirectSafeUrl(el));
  if (urlElements.length === 0) return [];

  // Single post represented as a flat list of { label, value / href / timestamp_value } pairs
  if (urlElements.length === 1 && dict.length > 1 && dict.every(el => el && typeof el === 'object' && ('label' in el || 'timestamp_value' in el))) {
    return [{ label_values: dict }];
  }

  return urlElements;
}

/**
 * Detects an Instagram exported collection wrapper:
 * `{ timestamp, media: [], label_values: [{ label: "Name", value }, { label: "Type", value: "Default" }, { label: "Privacy", value: "Private" }, { label: "Update time", timestamp_value }, { dict: [...] }] }`
 */
function extractMetaCollectionWrapper(entry: any): {
  name: string;
  collectionType?: string;
  privacy?: string;
  createdAt?: number;
  items: any[];
} | null {
  if (!entry || typeof entry !== 'object' || !Array.isArray(entry.label_values)) return null;
  const lvs: any[] = entry.label_values;

  const findLv = (target: string) =>
    lvs.find(lv => lv && typeof lv === 'object' && String(lv.label || '').trim().toLowerCase() === target);

  const nameLv = findLv('name');
  const typeLv = findLv('type');
  const privacyLv = findLv('privacy');
  const updateLv = findLv('update time') || findLv('updated') || findLv('update_time');
  const dictLvs = lvs.filter(lv => lv && typeof lv === 'object' && Array.isArray(lv.dict));
  const hasDirectPostUrl = lvs.some(lv => hasDirectSafeUrl(lv));

  const looksLikeCollection =
    (dictLvs.length > 0 && Boolean(nameLv || typeLv || privacyLv || updateLv)) ||
    (Boolean(nameLv) && Boolean(typeLv || privacyLv) && !hasDirectPostUrl);

  if (!looksLikeCollection) return null;

  const rawName = typeof nameLv?.value === 'string' ? sanitizeText(decodeMetaMojibake(nameLv.value), 120) : '';
  const collectionType = typeof typeLv?.value === 'string' ? sanitizeText(decodeMetaMojibake(typeLv.value), 60) : undefined;
  const privacy = typeof privacyLv?.value === 'string' ? sanitizeText(decodeMetaMojibake(privacyLv.value), 60) : undefined;
  const resolvedName = rawName || collectionType || 'Default';
  const createdAt =
    normalizeTimestampMs(updateLv?.timestamp_value ?? updateLv?.value) ??
    normalizeTimestampMs(entry.timestamp);

  const items: any[] = [];
  for (const dlv of dictLvs) {
    items.push(...unpackMetaCollectionDict(dlv.dict));
  }
  if (Array.isArray(entry.media)) {
    for (const m of entry.media) {
      if (m && typeof m === 'object' && (hasDirectSafeUrl(m) || Array.isArray(m.label_values) || Array.isArray(m.dict) || m.string_map_data)) {
        items.push(m);
      }
    }
  }
  if (Array.isArray(entry.posts)) {
    for (const p of entry.posts) {
      if (p) items.push(p);
    }
  }

  return {
    name: resolvedName,
    collectionType,
    privacy,
    createdAt,
    items,
  };
}

/**
 * Parses any Instagram export JSON (saved_posts.json, saved_collections.json, backup JSON) or URL text file.
 */
export function parseExportText(
  content: string,
  sourcePath?: string
): ParsedSourceResult {
  const trimmed = (content || '').trim();
  if (!trimmed) {
    return {
      candidates: [],
      discoveredCollections: [],
      errors: [{ index: 0, sourcePath, reason: 'File is empty.' }],
      detectedFormat: 'json',
    };
  }

  // Try JSON first
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: any;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err: any) {
      return {
        candidates: [],
        discoveredCollections: [],
        errors: [{ index: 0, sourcePath, reason: `Malformed JSON: ${err?.message || 'parse error'}` }],
        detectedFormat: 'json',
      };
    }

    const candidates: ParsedCandidateBookmark[] = [];
    const errors: ImportRecordError[] = [];
    const discoveredCollections: Collection[] = [];
    const collectionMap = new Map<string, Collection>();
    let detectedFormat: ParsedSourceResult['detectedFormat'] = 'json';

    const ensureCollection = (
      name: string,
      idOverride?: string,
      desc?: string,
      createdAtOverride?: number
    ): Collection => {
      const cleanName = sanitizeText(decodeMetaMojibake(name), 120) || 'Default';
      const key = cleanName.toLowerCase();
      const existing = collectionMap.get(key);
      if (existing) return existing;
      const col: Collection = {
        id: idOverride || `col_imp_${Math.random().toString(36).slice(2, 9)}_${Date.now()}`,
        name: cleanName,
        description: desc ? sanitizeText(decodeMetaMojibake(desc), 300) : 'Imported from Instagram export',
        createdAt: createdAtOverride || Date.now(),
      };
      collectionMap.set(key, col);
      discoveredCollections.push(col);
      return col;
    };

    const buildCollectionDescription = (collectionType?: string, privacy?: string): string => {
      const parts = [privacy, collectionType ? `${collectionType} collection` : 'collection'].filter(Boolean);
      return parts.length > 0
        ? `${parts.join(' · ')} · Imported from Instagram`
        : 'Imported from Instagram export';
    };

    const pushArray = (items: any[], defaultCollectionName?: string) => {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        try {
          if (typeof item === 'string') {
            if (isSafeHttpUrl(item)) {
              const { canonicalUrl, shortcode, isReel } = canonicalizeInstagramUrl(item);
              candidates.push({
                rawIndex: i,
                sourcePath,
                postUrl: item,
                canonicalUrl,
                instagramPostId: shortcode || canonicalUrl,
                mediaType: isReel ? 'video' : 'image',
                isReel,
                creatorUsername: 'instagram_user',
                caption: '',
                tags: [],
                collectionNames: defaultCollectionName ? [defaultCollectionName] : [],
                collectionIds: [],
                mediaRefs: [],
              });
            } else {
              errors.push({ index: i, sourcePath, rawSnippet: item.slice(0, 80), reason: 'Invalid URL string' });
            }
            continue;
          }

          const candidate = parseMetaSavedItem(item, i, sourcePath, defaultCollectionName);
          if (!candidate) {
            errors.push({
              index: i,
              sourcePath,
              rawSnippet: JSON.stringify(item).slice(0, 120),
              reason: 'Missing valid Instagram URL or post identifier',
            });
          } else {
            candidates.push(candidate);
          }
        } catch (err: any) {
          errors.push({
            index: i,
            sourcePath,
            reason: err?.message || 'Unexpected record parse failure',
          });
        }
      }
    };

    if (Array.isArray(parsed)) {
      // Detect Instagram exported collections array (label_values with Name / Type / Privacy / Update time / dict)
      const hasCollectionWrappers = parsed.some(entry => Boolean(extractMetaCollectionWrapper(entry)));
      if (hasCollectionWrappers) {
        for (let i = 0; i < parsed.length; i++) {
          const entry = parsed[i];
          const wrapper = extractMetaCollectionWrapper(entry);
          if (wrapper) {
            const col = ensureCollection(
              wrapper.name,
              undefined,
              buildCollectionDescription(wrapper.collectionType, wrapper.privacy),
              wrapper.createdAt
            );
            if (wrapper.items.length > 0) {
              pushArray(wrapper.items, col.name);
            }
            continue;
          }
          pushArray([entry]);
        }
        return { candidates, discoveredCollections, errors, detectedFormat };
      }
      // Could be backup array of Posts, Meta label_values array, or URL array
      pushArray(parsed);
      return { candidates, discoveredCollections, errors, detectedFormat };
    }

    if (parsed && typeof parsed === 'object') {
      // 1. Instasorter Backup format { posts: [...], collections?: [...] }
      if (Array.isArray(parsed.posts)) {
        detectedFormat = 'backup-json';
        if (Array.isArray(parsed.collections)) {
          for (const c of parsed.collections) {
            if (c?.name) ensureCollection(c.name, c.id ? String(c.id) : undefined, c.description);
          }
        }
        pushArray(parsed.posts);
        return { candidates, discoveredCollections, errors, detectedFormat };
      }

      // 2. Instagram saved_saved_media
      if (Array.isArray(parsed.saved_saved_media)) {
        pushArray(parsed.saved_saved_media);
      }

      // 3. Instagram saved_saved_collections
      if (Array.isArray(parsed.saved_saved_collections)) {
        let currentCollectionName: string | undefined;
        for (let i = 0; i < parsed.saved_saved_collections.length; i++) {
          const entry = parsed.saved_saved_collections[i];
          if (!entry || typeof entry !== 'object') continue;

          // Meta collections often list header entry with string_map_data.Name before items, or nested items
          const mapName = entry.string_map_data?.Name?.value || entry.title;
          const hasHref = Boolean(
            entry.string_map_data?.Name?.href ||
              entry.string_map_data?.['Saved on']?.href ||
              entry.href ||
              entry.url
          );

          if (mapName && !hasHref && !Array.isArray(entry.label_values)) {
            currentCollectionName = sanitizeText(decodeMetaMojibake(String(mapName)), 120);
            ensureCollection(currentCollectionName);
            continue;
          }

          if (Array.isArray(entry.label_values)) {
            const wrapper = extractMetaCollectionWrapper(entry);
            if (wrapper) {
              const col = ensureCollection(
                wrapper.name,
                undefined,
                buildCollectionDescription(wrapper.collectionType, wrapper.privacy),
                wrapper.createdAt
              );
              currentCollectionName = col.name;
              if (wrapper.items.length > 0) {
                pushArray(wrapper.items, col.name);
              }
              continue;
            }
            // Look for Collection Name label without url
            const colLabel = entry.label_values.find((lv: any) =>
              String(lv?.label || '').toLowerCase().includes('collection')
            );
            const nameFromLv = colLabel?.value ? sanitizeText(decodeMetaMojibake(String(colLabel.value)), 120) : undefined;
            if (nameFromLv) ensureCollection(nameFromLv);
            const parsedItem = parseMetaSavedItem(entry, i, sourcePath, nameFromLv || currentCollectionName);
            if (parsedItem) candidates.push(parsedItem);
            continue;
          }

          if (Array.isArray(entry.media) || Array.isArray(entry.posts)) {
            const cName = mapName ? sanitizeText(decodeMetaMojibake(String(mapName)), 120) : 'Saved Collection';
            ensureCollection(cName);
            pushArray(entry.media || entry.posts, cName);
            continue;
          }

          const parsedItem = parseMetaSavedItem(entry, i, sourcePath, currentCollectionName);
          if (parsedItem) candidates.push(parsedItem);
        }
      }

      // 4. Generic top-level array keys (items, bookmarks, data, saved)
      if (candidates.length === 0) {
        for (const key of ['items', 'bookmarks', 'data', 'saved', 'edges', 'nodes']) {
          if (Array.isArray(parsed[key])) {
            pushArray(parsed[key]);
          }
        }
      }

      // 5. Fallback: if single post object
      if (candidates.length === 0 && (parsed.postUrl || parsed.url || parsed.href || parsed.shortcode)) {
        pushArray([parsed]);
      }

      if (candidates.length === 0 && errors.length === 0) {
        errors.push({
          index: 0,
          sourcePath,
          reason: 'Could not recognize the JSON structure. Please ensure it is an Instagram export or Instasorter backup JSON.',
        });
      }

      return { candidates, discoveredCollections, errors, detectedFormat };
    }
  }

  // Plain text / CSV URL list fallback
  const lines = trimmed
    .split(/[\r\n,;]+/)
    .map(l => l.trim())
    .filter(Boolean);
  const candidates: ParsedCandidateBookmark[] = [];
  const errors: ImportRecordError[] = [];

  lines.forEach((line, idx) => {
    if (isSafeHttpUrl(line)) {
      const { canonicalUrl, shortcode, isReel } = canonicalizeInstagramUrl(line);
      candidates.push({
        rawIndex: idx,
        sourcePath,
        postUrl: line,
        canonicalUrl,
        instagramPostId: shortcode || canonicalUrl,
        mediaType: isReel ? 'video' : 'image',
        isReel,
        creatorUsername: 'instagram_user',
        caption: '',
        tags: [],
        collectionNames: [],
        collectionIds: [],
        mediaRefs: [],
      });
    } else {
      errors.push({ index: idx, sourcePath, rawSnippet: line.slice(0, 80), reason: 'Line is not a valid http/https URL' });
    }
  });

  return {
    candidates,
    discoveredCollections: [],
    errors,
    detectedFormat: 'url-list',
  };
}

export function buildPostFromCandidate(
  candidate: ParsedCandidateBookmark,
  resolvedCollectionIds: string[],
  importId: string,
  hasEmbeddedMedia: boolean,
  hasFetchableCandidate: boolean
): Post {
  const now = Date.now();
  return {
    id: `bm_${candidate.instagramPostId}_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    instagramPostId: candidate.instagramPostId,
    canonicalUrl: candidate.canonicalUrl,
    postUrl: candidate.postUrl,
    shortcode: candidate.instagramPostId,
    mediaType: candidate.mediaType,
    thumbnailUrl: candidate.thumbnailUrl,
    mediaUrl: candidate.mediaUrl,
    caption: candidate.caption,
    creatorUsername: candidate.creatorUsername || 'instagram_user',
    creatorFullName: candidate.creatorFullName,
    timestamp: candidate.timestampIso,
    originalTimestamp: candidate.originalTimestamp,
    importedAt: now,
    lastAccessedAt: candidate.originalTimestamp || now,
    additionalSlides: candidate.additionalSlides,
    mediaRefs: candidate.mediaRefs,
    collectionIds: resolvedCollectionIds,
    tags: candidate.tags,
    notes: candidate.notes || '',
    isFavorite: Boolean(candidate.isFavorite),
    isReel: candidate.isReel,
    bookmarkStatus: 'imported',
    mediaStatus: hasEmbeddedMedia ? 'cached' : hasFetchableCandidate ? 'pending' : 'not_available',
    thumbnailStatus: hasEmbeddedMedia ? 'loaded' : hasFetchableCandidate ? 'queued' : 'idle',
    sourceImportId: importId,
    createdAt: candidate.originalTimestamp || now,
  };
}
