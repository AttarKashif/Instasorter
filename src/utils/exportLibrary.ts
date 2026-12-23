import { zipSync, strToU8 } from 'fflate';
import { Collection, CreatorMeta, Post, SmartCollection } from '../types';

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

export function formatPostAsMarkdown(post: Post, collections: Collection[] = []): string {
  const colNames = (post.collectionIds || [])
    .map(id => collections.find(c => c.id === id)?.name)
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

export interface BackupPayload {
  exportedAt?: string;
  version: number;
  collections: Collection[];
  posts: Post[];
  smartCollections?: SmartCollection[];
  creatorProfiles?: Record<string, CreatorMeta>;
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
  payload: BackupPayload;
}

export function exportPostsAsJson(
  posts: Post[],
  collections: Collection[],
  label = 'library',
  extras?: {
    smartCollections?: SmartCollection[];
    creatorProfiles?: Record<string, CreatorMeta>;
  }
): void {
  const payload = JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      version: 2,
      collections,
      posts,
      ...(extras?.smartCollections ? { smartCollections: extras.smartCollections } : {}),
      ...(extras?.creatorProfiles ? { creatorProfiles: extras.creatorProfiles } : {}),
    },
    null,
    2
  );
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
    return {
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : undefined,
      version: typeof obj.version === 'number' ? obj.version : 1,
      collections,
      posts,
      smartCollections,
      creatorProfiles,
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
  const existingKeys = new Set<string>();
  for (const p of existingPosts) {
    existingKeys.add(p.id);
    if (p.canonicalUrl) existingKeys.add(p.canonicalUrl);
    if (p.shortcode) existingKeys.add(p.shortcode);
  }
  let newPostsCount = 0;
  let duplicatePostsCount = 0;
  for (const p of payload.posts) {
    const isDup =
      existingKeys.has(p.id) ||
      Boolean(p.canonicalUrl && existingKeys.has(p.canonicalUrl)) ||
      Boolean(p.shortcode && existingKeys.has(p.shortcode));
    if (isDup) duplicatePostsCount++;
    else newPostsCount++;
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
    payload,
  };
}

export function exportPostsAsCsv(posts: Post[], collections: Collection[], label = 'library'): void {
  const colMap = new Map(collections.map(c => [c.id, c.name]));
  const headers = [
    'URL',
    'Creator',
    'Type',
    'Favorite',
    'Status',
    'Collections',
    'Tags',
    'Caption',
    'Notes',
    'Saved Date',
  ];
  const rows = posts.map(p => [
    p.postUrl,
    p.creatorUsername || '',
    p.mediaType,
    p.isFavorite ? 'yes' : 'no',
    p.actionStatus || 'none',
    (p.collectionIds || []).map(id => colMap.get(id) || '').filter(Boolean).join('; '),
    (p.tags || []).join('; '),
    p.caption || '',
    p.notes || '',
    new Date(p.importedAt || p.createdAt).toISOString().slice(0, 10),
  ]);
  const csv = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map(r => r.map(escapeCsvCell).join(',')),
  ].join('\n');
  triggerDownload(
    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    `instasorter_${label}_${new Date().toISOString().slice(0, 10)}.csv`
  );
}

export function exportPostsAsMarkdownZip(
  posts: Post[],
  collections: Collection[],
  label = 'vault'
): void {
  const files: Record<string, Uint8Array> = {};
  const indexLines: string[] = [
    '# Instasorter Markdown Vault',
    '',
    `Exported ${posts.length} posts on ${new Date().toLocaleDateString()}.`,
    '',
  ];
  const usedNames = new Set<string>();

  for (const post of posts) {
    const safeAuthor = (post.creatorUsername || 'user').replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeCode = (post.shortcode || post.id).replace(/[^a-zA-Z0-9_-]/g, '_');
    let fileName = `posts/${safeAuthor}_${safeCode}.md`;
    let counter = 1;
    while (usedNames.has(fileName)) {
      fileName = `posts/${safeAuthor}_${safeCode}_${counter++}.md`;
    }
    usedNames.add(fileName);
    files[fileName] = strToU8(formatPostAsMarkdown(post, collections));
    const snippet = (post.caption || 'Saved post').replace(/\r?\n/g, ' ').slice(0, 80);
    indexLines.push(`- [[${fileName.replace(/\.md$/, '')}|@${post.creatorUsername || 'user'}]] — ${snippet}`);
  }

  files['INDEX.md'] = strToU8(indexLines.join('\n'));
  const zipped = zipSync(files, { level: 6 });
  triggerDownload(
    new Blob([zipped.slice()], { type: 'application/zip' }),
    `instasorter_${label}_${new Date().toISOString().slice(0, 10)}.zip`
  );
}

export function exportPostsAsHtmlGallery(
  posts: Post[],
  collections: Collection[],
  label = 'gallery'
): void {
  const colMap = new Map(collections.map(c => [c.id, c.name]));
  const cards = posts
    .map(p => {
      const cols = (p.collectionIds || []).map(id => colMap.get(id)).filter(Boolean).join(' · ');
      const tags = (p.tags || []).map(t => `#${escapeHtml(t)}`).join(' ');
      return `<article class="card">
        <div class="meta"><strong>@${escapeHtml(p.creatorUsername || 'instagram_user')}</strong> · ${escapeHtml(p.mediaType)}${p.isFavorite ? ' · ★' : ''}</div>
        <p class="cap">${escapeHtml(p.caption || 'Saved Instagram post')}</p>
        ${p.notes ? `<p class="note">${escapeHtml(p.notes)}</p>` : ''}
        ${cols ? `<div class="sub">${escapeHtml(cols)}</div>` : ''}
        ${tags ? `<div class="tags">${tags}</div>` : ''}
        <a href="${escapeHtml(p.postUrl)}" target="_blank" rel="noopener noreferrer">Open on Instagram →</a>
      </article>`;
    })
    .join('\n');

  const html = `<!doctype html>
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
  .card { background: #fff; border: 1px solid #e2e6ee; border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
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
  <main class="grid">${cards}</main>
</body>
</html>`;

  triggerDownload(
    new Blob([html], { type: 'text/html;charset=utf-8' }),
    `instasorter_${label}_${new Date().toISOString().slice(0, 10)}.html`
  );
}
