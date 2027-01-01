import { Zip, ZipDeflate, strToU8 } from 'fflate';
import { AutoTagRule, Collection, CreatorMeta, MediaCacheStatus, MediaType, Post, SmartCollection } from '../types';

export type ExportActionStatus = NonNullable<Post['actionStatus']>;
export type ExportFormat = 'full-zip' | 'json' | 'csv' | 'markdown-zip' | 'html';

export interface ExportFilterOptions {
  mediaTypes: MediaType[]; // empty = all types
  mediaStatuses: MediaCacheStatus[]; // empty = all statuses
  actionStatuses?: ExportActionStatus[]; // empty/undefined = all workflow statuses
  favoritesOnly?: boolean;
  collectionId?: string; // 'all' or specific collection ID
}

export function isUnfilteredExport(options: ExportFilterOptions): boolean {
  return (
    options.mediaTypes.length === 0 &&
    options.mediaStatuses.length === 0 &&
    (!options.actionStatuses || options.actionStatuses.length === 0) &&
    !options.favoritesOnly &&
    (!options.collectionId || options.collectionId === 'all')
  );
}

export function filterPostsForExport(posts: Post[], options: ExportFilterOptions): Post[] {
  const typeSet = options.mediaTypes.length > 0 ? new Set<MediaType>(options.mediaTypes) : null;
  const statusSet = options.mediaStatuses.length > 0 ? new Set<MediaCacheStatus>(options.mediaStatuses) : null;
  const actionSet =
    options.actionStatuses && options.actionStatuses.length > 0
      ? new Set<ExportActionStatus>(options.actionStatuses)
      : null;
  const colFilter = options.collectionId && options.collectionId !== 'all' ? options.collectionId : null;

  return posts.filter(post => {
    if (typeSet) {
      const normalizedType: MediaType =
        post.isReel || post.mediaType === 'video' ? 'video' : post.mediaType === 'carousel' ? 'carousel' : 'image';
      if (!typeSet.has(normalizedType) && !typeSet.has(post.mediaType)) return false;
    }
    if (statusSet) {
      // Group 'downloading' with 'pending' when filtering queued/pending posts
      const matchesDirect = statusSet.has(post.mediaStatus);
      const matchesPending = post.mediaStatus === 'downloading' && statusSet.has('pending');
      if (!matchesDirect && !matchesPending) return false;
    }
    if (actionSet && !actionSet.has(post.actionStatus || 'none')) return false;
    if (options.favoritesOnly && !post.isFavorite) return false;
    if (colFilter && !(post.collectionIds || []).includes(colFilter)) return false;
    return true;
  });
}

export function buildExportLabel(options: ExportFilterOptions, baseLabel = 'library'): string {
  if (isUnfilteredExport(options)) return baseLabel;
  const parts: string[] = [];
  if (options.mediaTypes.length > 0) {
    parts.push(
      options.mediaTypes
        .map(t => (t === 'video' ? 'reels' : t === 'image' ? 'photos' : 'carousels'))
        .join('-')
    );
  }
  if (options.mediaStatuses.length > 0) {
    parts.push(options.mediaStatuses.join('-'));
  }
  if (options.favoritesOnly) parts.push('favorites');
  return parts.length > 0 ? parts.join('_') : baseLabel;
}

function escapeCsvCell(value: string): string {
  const safe = value.replace(/\r?\n/g, ' ').replace(/"/g, '""');
  return `"${safe}"`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function formatPostAsMarkdown(
  post: Post,
  collections: Collection[] = [],
  colNameMap?: Map<string, string>
): string {
  const colNames = (post.collectionIds || [])
    .map(id => (colNameMap ? colNameMap.get(id) : collections.find(c => c.id === id)?.name))
    .filter((n): n is string => Boolean(n));
  const dateStr = new Date(post.originalTimestamp || post.importedAt || post.createdAt)
    .toISOString()
    .slice(0, 10);
  const tagsList = (post.tags || []).map(t => `"${t.replace(/"/g, '')}"`).join(', ');
  const colsList = colNames.map(c => `"${c.replace(/"/g, '')}"`).join(', ');

  const lines = [
    '---',
    `url: "${post.postUrl}"`,
    `creator: "@${post.creatorUsername || 'instagram_user'}"`,
    `type: ${post.mediaType}`,
    `date: ${dateStr}`,
    `favorite: ${Boolean(post.isFavorite)}`,
    ...(post.actionStatus && post.actionStatus !== 'none' ? [`status: ${post.actionStatus}`] : []),
    ...(tagsList ? [`tags: [${tagsList}]`] : []),
    ...(colsList ? [`collections: [${colsList}]`] : []),
    '---',
    '',
    `# @${post.creatorUsername || 'instagram_user'} (${post.shortcode || post.id})`,
    '',
    post.caption || '',
    '',
    ...(post.notes ? ['## Notes', '', post.notes, ''] : []),
    `[View on Instagram](${post.postUrl})`,
  ];
  return lines.join('\n');
}

export interface BackupMediaManifestItem {
  key: string;
  path: string;
  mimeType: string;
  mediaKind: 'image' | 'video';
  byteSize: number;
  pinned: boolean;
  createdAt: number;
  lastAccessedAt: number;
  sha256?: string;
}

export interface BackupPayload {
  exportedAt?: string;
  version: number;
  collections: Collection[];
  posts: Post[];
  smartCollections?: SmartCollection[];
  creatorProfiles?: Record<string, CreatorMeta>;
  autoRules?: AutoTagRule[];
  mediaManifest?: BackupMediaManifestItem[];
  encrypted?: false;
}

export interface BackupConflictItem {
  postId: string;
  label: string;
  localNotes?: string;
  incomingNotes?: string;
  localTags: string[];
  incomingTags: string[];
  localFavorite: boolean;
  incomingFavorite: boolean;
  localCollectionCount: number;
  incomingCollectionCount: number;
  localPost: Post;
  incomingPost: Post;
}

export interface BackupRestorePreview {
  exportedAt?: string;
  totalPostsInFile: number;
  newPostsCount: number;
  duplicatePostsCount: number;
  collectionsInFile: number;
  newCollectionsCount: number;
  smartCollectionsInFile: number;
  creatorProfilesInFile: number;
  autoRulesInFile?: number;
  mediaCount?: number;
  mediaTotalBytes?: number;
  mediaManifest?: BackupMediaManifestItem[];
  mediaZipFile?: File;
  conflicts: BackupConflictItem[];
  payload: BackupPayload;
}

export function exportPostsAsJson(
  posts: Post[],
  collections: Collection[],
  label = 'library',
  extras?: {
    smartCollections?: SmartCollection[];
    creatorProfiles?: Record<string, CreatorMeta>;
    autoRules?: AutoTagRule[];
  }
): void {
  const payloadObj = {
    exportedAt: new Date().toISOString(),
    version: 2,
    collections,
    posts,
    ...(extras?.smartCollections ? { smartCollections: extras.smartCollections } : {}),
    ...(extras?.creatorProfiles ? { creatorProfiles: extras.creatorProfiles } : {}),
    ...(extras?.autoRules ? { autoRules: extras.autoRules } : {}),
  };
  // Compact JSON cuts backup size ~45% and serialization time ~3x for 20k+ post libraries
  const payload = posts.length > 2000 ? JSON.stringify(payloadObj) : JSON.stringify(payloadObj, null, 2);
  triggerDownload(
    new Blob([payload], { type: 'application/json' }),
    `instasorter_${label}_${new Date().toISOString().slice(0, 10)}.json`
  );
}

export function parseBackupJson(rawText: string): BackupPayload | null {
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    if (!Array.isArray(obj.posts)) return null;
    const posts = obj.posts.filter(
      (p): p is Post => Boolean(p && typeof p === 'object' && typeof (p as Post).id === 'string' && typeof (p as Post).postUrl === 'string')
    );
    const collections = Array.isArray(obj.collections)
      ? obj.collections.filter(
          (c): c is Collection =>
            Boolean(c && typeof c === 'object' && typeof (c as Collection).id === 'string' && typeof (c as Collection).name === 'string')
        )
      : [];
    const smartCollections = Array.isArray(obj.smartCollections)
      ? (obj.smartCollections.filter(
          (s): s is SmartCollection =>
            Boolean(s && typeof s === 'object' && typeof (s as SmartCollection).id === 'string' && typeof (s as SmartCollection).name === 'string')
        ))
      : undefined;
    const creatorProfiles =
      obj.creatorProfiles && typeof obj.creatorProfiles === 'object' && !Array.isArray(obj.creatorProfiles)
        ? (obj.creatorProfiles as Record<string, CreatorMeta>)
        : undefined;
    const autoRules = Array.isArray(obj.autoRules)
      ? (obj.autoRules.filter(
          (r): r is AutoTagRule =>
            Boolean(r && typeof r === 'object' && typeof (r as AutoTagRule).id === 'string' && typeof (r as AutoTagRule).name === 'string')
        ))
      : undefined;
    const mediaManifest = Array.isArray(obj.mediaManifest)
      ? obj.mediaManifest.filter((item): item is BackupMediaManifestItem => {
          if (!item || typeof item !== 'object') return false;
          const m = item as Record<string, unknown>;
          if (
            typeof m.key !== 'string' ||
            m.key.length === 0 ||
            typeof m.path !== 'string' ||
            !m.path.startsWith('media/') ||
            m.path.includes('..') ||
            m.path.includes('\\') ||
            m.path.includes('\0')
          ) {
            return false;
          }
          const rel = m.path.slice('media/'.length);
          const segments = rel.split('/');
          const validLayout =
            (segments.length === 1 && segments[0].length > 0) ||
            (segments.length === 2 &&
              ['posts', 'reels', 'thumbnails', 'slides', 'avatars'].includes(segments[0]) &&
              segments[1].length > 0);
          return (
            validLayout &&
            typeof m.mimeType === 'string' &&
            (m.mediaKind === 'image' || m.mediaKind === 'video') &&
            typeof m.byteSize === 'number' &&
            m.byteSize >= 0 &&
            (m.sha256 === undefined || (typeof m.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(m.sha256)))
          );
        })
      : undefined;
    return {
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : undefined,
      version: typeof obj.version === 'number' ? obj.version : 1,
      collections,
      posts,
      smartCollections,
      creatorProfiles,
      autoRules,
      mediaManifest,
      encrypted: false,
    };
  } catch {
    return null;
  }
}

export function computeBackupRestorePreview(
  payload: BackupPayload,
  existingPosts: Post[],
  existingCollections: Collection[]
): BackupRestorePreview {
  const existingByKey = new Map<string, Post>();
  for (const p of existingPosts) {
    existingByKey.set(p.id, p);
    if (p.canonicalUrl) existingByKey.set(p.canonicalUrl, p);
    if (p.shortcode) existingByKey.set(p.shortcode, p);
  }
  let newPostsCount = 0;
  let duplicatePostsCount = 0;
  const conflicts: BackupConflictItem[] = [];

  for (const incoming of payload.posts) {
    const local =
      existingByKey.get(incoming.id) ||
      (incoming.canonicalUrl ? existingByKey.get(incoming.canonicalUrl) : undefined) ||
      (incoming.shortcode ? existingByKey.get(incoming.shortcode) : undefined);
    if (local) {
      duplicatePostsCount++;
      const localNotes = (local.notes || '').trim();
      const incomingNotes = (incoming.notes || '').trim();
      const localTags = [...(local.tags || [])].sort();
      const incomingTags = [...(incoming.tags || [])].sort();
      const notesDiff = localNotes !== incomingNotes && (localNotes.length > 0 || incomingNotes.length > 0);
      const tagsDiff = localTags.join('|') !== incomingTags.join('|');
      const favDiff = Boolean(local.isFavorite) !== Boolean(incoming.isFavorite);
      const colDiff =
        [...(local.collectionIds || [])].sort().join('|') !==
        [...(incoming.collectionIds || [])].sort().join('|');
      if ((notesDiff || tagsDiff || favDiff || colDiff) && conflicts.length < 100) {
        conflicts.push({
          postId: local.id,
          label: `@${local.creatorUsername || 'user'} · ${local.shortcode || local.id.slice(0, 8)}`,
          localNotes: localNotes || undefined,
          incomingNotes: incomingNotes || undefined,
          localTags,
          incomingTags,
          localFavorite: Boolean(local.isFavorite),
          incomingFavorite: Boolean(incoming.isFavorite),
          localCollectionCount: local.collectionIds?.length || 0,
          incomingCollectionCount: incoming.collectionIds?.length || 0,
          localPost: local,
          incomingPost: incoming,
        });
      }
    } else {
      newPostsCount++;
    }
  }
  const existingColIds = new Set(existingCollections.map(c => c.id));
  const newCollectionsCount = payload.collections.filter(c => !existingColIds.has(c.id)).length;
  return {
    exportedAt: payload.exportedAt,
    totalPostsInFile: payload.posts.length,
    newPostsCount,
    duplicatePostsCount,
    collectionsInFile: payload.collections.length,
    newCollectionsCount,
    smartCollectionsInFile: payload.smartCollections?.length || 0,
    creatorProfilesInFile: payload.creatorProfiles ? Object.keys(payload.creatorProfiles).length : 0,
    autoRulesInFile: payload.autoRules?.length || 0,
    conflicts,
    payload,
  };
}

export function exportPostsAsCsv(posts: Post[], collections: Collection[], label = 'library'): void {
  const colMap = new Map(collections.map(c => [c.id, c.name]));
  const headers = [
    'URL',
    'Creator',
    'Type',
    'Media Status',
    'Error / Reason',
    'Favorite',
    'Status',
    'Collections',
    'Tags',
    'Caption',
    'Notes',
    'Saved Date',
  ];
  // Build Blob chunks instead of one giant concatenated string to scale cleanly past 20k+ posts
  const parts: BlobPart[] = [headers.map(escapeCsvCell).join(',')];
  const CHUNK_SIZE = 1000;
  for (let i = 0; i < posts.length; i += CHUNK_SIZE) {
    const end = Math.min(posts.length, i + CHUNK_SIZE);
    const lines: string[] = [];
    for (let j = i; j < end; j++) {
      const p = posts[j];
      const cols = (p.collectionIds || []).map(id => colMap.get(id) || '').filter(Boolean).join('; ');
      const row = [
        p.postUrl,
        p.creatorUsername || '',
        p.mediaType,
        p.mediaStatus || '',
        p.mediaError || p.fetchDiagnostic?.errorReason || '',
        p.isFavorite ? 'yes' : 'no',
        p.actionStatus || 'none',
        cols,
        (p.tags || []).join('; '),
        p.caption || '',
        p.notes || '',
        new Date(p.importedAt || p.createdAt).toISOString().slice(0, 10),
      ];
      lines.push('\n' + row.map(escapeCsvCell).join(','));
    }
    parts.push(lines.join(''));
  }
  triggerDownload(
    new Blob(parts, { type: 'text/csv;charset=utf-8' }),
    `instasorter_${label}_${new Date().toISOString().slice(0, 10)}.csv`
  );
}

export async function exportPostsAsMarkdownZip(
  posts: Post[],
  collections: Collection[],
  label = 'vault'
): Promise<void> {
  const colMap = new Map(collections.map(c => [c.id, c.name]));
  const chunks: Uint8Array[] = [];
  let zipErr: unknown = null;
  const zip = new Zip((err, data) => {
    if (err) {
      zipErr = err;
      return;
    }
    if (data && data.byteLength > 0) chunks.push(data);
  });

  const indexParts: string[] = [
    '# Instasorter Markdown Vault\n\n',
    `Exported ${posts.length} posts on ${new Date().toLocaleDateString()}.\n\n`,
  ];
  const usedNames = new Set<string>();

  for (let i = 0; i < posts.length; i++) {
    if (zipErr) throw zipErr;
    const post = posts[i];
    const safeAuthor = (post.creatorUsername || 'user').replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeCode = (post.shortcode || post.id).replace(/[^a-zA-Z0-9_-]/g, '_');
    let fileName = `posts/${safeAuthor}_${safeCode}.md`;
    let counter = 1;
    while (usedNames.has(fileName)) {
      fileName = `posts/${safeAuthor}_${safeCode}_${counter++}.md`;
    }
    usedNames.add(fileName);
    const mdEntry = new ZipDeflate(fileName, { level: 5 });
    zip.add(mdEntry);
    mdEntry.push(strToU8(formatPostAsMarkdown(post, collections, colMap)), true);

    const snippet = (post.caption || 'Saved post').replace(/\r?\n/g, ' ').slice(0, 80);
    indexParts.push(`- [[${fileName.replace(/\.md$/, '')}|@${post.creatorUsername || 'user'}]] — ${snippet}\n`);

    if ((i + 1) % 250 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }

  const indexEntry = new ZipDeflate('INDEX.md', { level: 5 });
  zip.add(indexEntry);
  indexEntry.push(strToU8(indexParts.join('')), true);
  zip.end();
  if (zipErr) throw zipErr;

  triggerDownload(
    new Blob(chunks as BlobPart[], { type: 'application/zip' }),
    `instasorter_${label}_${new Date().toISOString().slice(0, 10)}.zip`
  );
}

export function exportPostsAsHtmlGallery(
  posts: Post[],
  collections: Collection[],
  label = 'gallery'
): void {
  const colMap = new Map(collections.map(c => [c.id, c.name]));
  const parts: BlobPart[] = [
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Instasorter Archive (${posts.length} posts)</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f3f5f9; color: #12151c; margin: 0; padding: 24px; }
  header { max-width: 1120px; margin: 0 auto 20px; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  .grid { max-width: 1120px; margin: 0 auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 14px; }
  .card { background: #fff; border: 1px solid #e2e6ee; border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 8px; content-visibility: auto; contain-intrinsic-size: 220px; }
  .meta { font-size: 12px; color: #566070; }
  .cap { margin: 0; font-size: 13px; line-height: 1.45; white-space: pre-wrap; max-height: 160px; overflow: auto; }
  .note { margin: 0; font-size: 12px; padding: 8px; background: #f6f8fc; border-radius: 8px; }
  .sub { font-size: 11px; color: #6b7280; }
  .tags { font-size: 11px; color: #1d5fe0; }
  a { margin-top: auto; font-size: 12px; font-weight: 600; color: #1d5fe0; text-decoration: none; }
</style>
</head>
<body>
  <header>
    <h1>Instasorter Archive</h1>
    <div style="font-size:13px;color:#566070">${posts.length} saved posts · Exported ${escapeHtml(new Date().toLocaleDateString())}</div>
  </header>
  <main class="grid">`,
  ];

  const CHUNK_SIZE = 500;
  for (let i = 0; i < posts.length; i += CHUNK_SIZE) {
    const end = Math.min(posts.length, i + CHUNK_SIZE);
    const chunk: string[] = [];
    for (let j = i; j < end; j++) {
      const p = posts[j];
      const cols = (p.collectionIds || []).map(id => colMap.get(id)).filter(Boolean).join(' · ');
      const tags = (p.tags || []).map(t => `#${escapeHtml(t)}`).join(' ');
      chunk.push(`<article class="card">
        <div class="meta"><strong>@${escapeHtml(p.creatorUsername || 'instagram_user')}</strong> · ${escapeHtml(p.mediaType)}${p.isFavorite ? ' · ★' : ''}</div>
        <p class="cap">${escapeHtml(p.caption || 'Saved Instagram post')}</p>
        ${p.notes ? `<p class="note">${escapeHtml(p.notes)}</p>` : ''}
        ${cols ? `<div class="sub">${escapeHtml(cols)}</div>` : ''}
        ${tags ? `<div class="tags">${tags}</div>` : ''}
        <a href="${escapeHtml(p.postUrl)}" target="_blank" rel="noopener noreferrer">Open on Instagram →</a>
      </article>\n`);
    }
    parts.push(chunk.join(''));
  }

  parts.push(`</main>
</body>
</html>`);

  triggerDownload(
    new Blob(parts, { type: 'text/html;charset=utf-8' }),
    `instasorter_${label}_${new Date().toISOString().slice(0, 10)}.html`
  );
}

/**
 * Exports a single collection as a self-contained offline HTML lookbook with embedded thumbnail data URLs.
 */
export async function exportCollectionLookbookHtml(
  collection: Collection,
  posts: Post[],
  getThumbBlob: (postId: string) => Promise<Blob | null>
): Promise<void> {
  const embeddedMap = new Map<string, string>();
  const slice = posts.slice(0, 120);

  for (const p of slice) {
    try {
      const blob = await getThumbBlob(p.id);
      if (!blob || !blob.type.startsWith('image/') || blob.size > 400_000) continue;
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('read failed'));
        reader.readAsDataURL(blob);
      });
      if (dataUrl.startsWith('data:image/')) {
        embeddedMap.set(p.id, dataUrl);
      }
    } catch {
      // Skip unreadable thumbnail
    }
  }

  const cards = posts
    .map(p => {
      const imgData = embeddedMap.get(p.id);
      const tags = (p.tags || []).map(t => `<span class="tag">#${escapeHtml(t)}</span>`).join('');
      return `<article class="card">
        ${
          imgData
            ? `<div class="media"><img src="${imgData}" alt="${escapeHtml(p.caption || p.creatorUsername || 'Saved post')}" loading="lazy" /></div>`
            : `<div class="media placeholder"><span>${escapeHtml(p.mediaType.toUpperCase())}</span></div>`
        }
        <div class="body">
          <div class="meta"><strong>@${escapeHtml(p.creatorUsername || 'instagram_user')}</strong> · ${escapeHtml(p.isReel ? 'Reel' : p.mediaType)}${p.isFavorite ? ' · ★' : ''}</div>
          ${p.caption ? `<p class="cap">${escapeHtml(p.caption)}</p>` : ''}
          ${p.notes ? `<div class="note">${escapeHtml(p.notes)}</div>` : ''}
          ${tags ? `<div class="tags">${tags}</div>` : ''}
          <a href="${escapeHtml(p.postUrl)}" target="_blank" rel="noopener noreferrer">Open on Instagram →</a>
        </div>
      </article>`;
    })
    .join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(collection.name)} — InstaSorter Lookbook</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif; background: #f4f6fa; color: #111318; margin: 0; padding: 32px 20px; }
  @media (prefers-color-scheme: dark) {
    body { background: #0a0b0e; color: #f2f4f8; }
    .card { background: #14171f !important; border-color: rgba(255,255,255,0.1) !important; }
    .note { background: rgba(255,255,255,0.06) !important; }
    .media.placeholder { background: #1e222d !important; color: #8c95a6 !important; }
  }
  header { max-width: 1180px; margin: 0 auto 28px; }
  h1 { margin: 0 0 6px; font-size: 28px; letter-spacing: -0.03em; }
  .desc { margin: 0 0 8px; opacity: 0.72; font-size: 14px; }
  .sub { font-size: 12px; opacity: 0.56; }
  .grid { max-width: 1180px; margin: 0 auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 18px; }
  .card { background: #fff; border: 1px solid rgba(0,0,0,0.08); border-radius: 18px; overflow: hidden; display: flex; flex-direction: column; }
  .media { aspect-ratio: 4 / 5; overflow: hidden; background: #e8ecf2; }
  .media img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .media.placeholder { display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; color: #6c7484; }
  .body { padding: 14px; display: flex; flex-direction: column; gap: 8px; flex: 1; }
  .meta { font-size: 12px; opacity: 0.72; }
  .cap { margin: 0; font-size: 13px; line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
  .note { font-size: 12px; padding: 8px 10px; border-radius: 10px; background: #f2f5fa; }
  .tags { display: flex; flex-wrap: wrap; gap: 6px; }
  .tag { font-size: 11px; color: #1b63e6; font-weight: 600; }
  a { margin-top: auto; padding-top: 6px; font-size: 12px; font-weight: 600; color: #1b63e6; text-decoration: none; }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(collection.name)}</h1>
    ${collection.description ? `<p class="desc">${escapeHtml(collection.description)}</p>` : ''}
    <div class="sub">${posts.length} curated posts · ${embeddedMap.size} offline previews embedded · Exported ${escapeHtml(new Date().toLocaleDateString())}</div>
  </header>
  <main class="grid">${cards}</main>
</body>
</html>`;

  const slug = collection.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'collection';
  triggerDownload(
    new Blob([html], { type: 'text/html;charset=utf-8' }),
    `instasorter_lookbook_${slug}_${new Date().toISOString().slice(0, 10)}.html`
  );
}

