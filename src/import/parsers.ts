import { Collection, ImportRecordError, MediaReference, MediaType, Post } from '../types';
import {
  canonicalizeInstagramUrl,
  decodeMetaMojibake,
  extractHashtags,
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
  if (t === 'video' || t === 'reel' || url.includes('/reel/') || url.includes('/reels/')) return 'video';
  if (t === 'carousel' || t === 'sidecar') return 'carousel';
  if (mediaRefs && mediaRefs.length > 1) return 'carousel';
  if (mediaRefs && mediaRefs.length === 1 && mediaRefs[0].type === 'video') return 'video';
  return 'image';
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
  let captionParts: string[] = [];
  let timestampMs: number | undefined;

  if (typeof raw.title === 'string' && raw.title.trim()) {
    const t = sanitizeText(decodeMetaMojibake(raw.title));
    if (t && !t.startsWith('http')) {
      creator = t.replace(/^@/, '');
    } else if (isSafeHttpUrl(t)) {
      href = t;
    }
  }

  // Classic Meta string_map_data format
  if (raw.string_map_data && typeof raw.string_map_data === 'object') {
    for (const [key, val] of Object.entries<any>(raw.string_map_data)) {
      if (!val || typeof val !== 'object') continue;
      const keyLower = key.toLowerCase();
      if (typeof val.href === 'string' && isSafeHttpUrl(val.href)) {
        href = val.href;
      } else if (typeof val.value === 'string' && isSafeHttpUrl(val.value) && keyLower.includes('url')) {
        href = val.value;
      }
      if (typeof val.timestamp === 'number' && !timestampMs) {
        timestampMs = normalizeTimestampMs(val.timestamp);
      }
      if (typeof val.value === 'string' && val.value.trim()) {
        const cleanVal = sanitizeText(decodeMetaMojibake(val.value));
        if (keyLower.includes('shared by') || keyLower.includes('author') || keyLower.includes('owner') || keyLower.includes('username')) {
          creator = cleanVal.replace(/^@/, '');
        } else if (keyLower.includes('caption') || keyLower.includes('title') || keyLower.includes('text')) {
          captionParts.push(cleanVal);
        }
      }
    }
  }

  // New Meta Accounts Center label_values format
  if (Array.isArray(raw.label_values)) {
    for (const lv of raw.label_values) {
      if (!lv || typeof lv !== 'object') continue;
      const labelLower = String(lv.label || '').toLowerCase();
      if (typeof lv.href === 'string' && isSafeHttpUrl(lv.href)) {
        href = lv.href;
      } else if (typeof lv.value === 'string' && isSafeHttpUrl(lv.value)) {
        href = lv.value;
      }
      if (lv.timestamp_value && !timestampMs) {
        timestampMs = normalizeTimestampMs(lv.timestamp_value);
      }
      if (typeof lv.value === 'string' && lv.value.trim() && !isSafeHttpUrl(lv.value)) {
        const cleanVal = sanitizeText(decodeMetaMojibake(lv.value));
        if (labelLower.includes('owner') || labelLower.includes('author') || labelLower.includes('shared') || labelLower.includes('username')) {
          creator = cleanVal.replace(/^@/, '');
        } else if (labelLower.includes('caption') || labelLower.includes('title') || labelLower.includes('description')) {
          captionParts.push(cleanVal);
        } else if (!labelLower.includes('name') && cleanVal.length > 3) {
          captionParts.push(cleanVal);
        }
      }
    }
  }

  if (!href && typeof raw.href === 'string' && isSafeHttpUrl(raw.href)) href = raw.href;
  if (!href && typeof raw.url === 'string' && isSafeHttpUrl(raw.url)) href = raw.url;
  if (!href && typeof raw.postUrl === 'string' && isSafeHttpUrl(raw.postUrl)) href = raw.postUrl;
  if (!href && typeof raw.permalink === 'string' && isSafeHttpUrl(raw.permalink)) href = raw.permalink;
  if (!href && typeof raw.link === 'string' && isSafeHttpUrl(raw.link)) href = raw.link;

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
  const mergedTags = Array.from(new Set([...explicitTags, ...extractHashtags(rawCaption)]));

  const primaryThumb =
    (isSafeHttpUrl(raw.thumbnailUrl) || raw.thumbnailUrl?.startsWith('/thumbnails/') ? raw.thumbnailUrl : undefined) ||
    mediaRefs.find(r => r.url)?.url;

  return {
    rawIndex: index,
    sourcePath,
    postUrl: href,
    canonicalUrl,
    instagramPostId,
    mediaType,
    isReel: Boolean(raw.isReel || isReel || mediaType === 'video'),
    creatorUsername: sanitizeText(
      decodeMetaMojibake(
        creator || raw.creatorUsername || raw.username || raw.owner_username || 'instagram_user'
      ),
      80
    ).replace(/^@/, '') || 'instagram_user',
    creatorFullName: raw.creatorFullName ? sanitizeText(decodeMetaMojibake(String(raw.creatorFullName)), 120) : undefined,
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

    const ensureCollection = (name: string, idOverride?: string, desc?: string): Collection => {
      const cleanName = sanitizeText(decodeMetaMojibake(name), 120) || 'Saved Collection';
      const key = cleanName.toLowerCase();
      const existing = collectionMap.get(key);
      if (existing) return existing;
      const col: Collection = {
        id: idOverride || `col_imp_${Math.random().toString(36).slice(2, 9)}_${Date.now()}`,
        name: cleanName,
        description: desc ? sanitizeText(decodeMetaMojibake(desc), 300) : 'Imported from Instagram export',
        createdAt: Date.now(),
      };
      collectionMap.set(key, col);
      discoveredCollections.push(col);
      return col;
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
