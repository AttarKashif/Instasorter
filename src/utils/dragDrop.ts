export const POST_DRAG_MIME = 'application/x-instasorter-post-ids';

export function writeDraggedPostIds(dataTransfer: DataTransfer, postIds: string[]): void {
  const unique = Array.from(new Set(postIds.filter(Boolean)));
  if (unique.length === 0) return;
  dataTransfer.setData(POST_DRAG_MIME, JSON.stringify(unique));
  dataTransfer.setData('text/plain', unique.join(','));
  dataTransfer.effectAllowed = 'copy';
}

export function isPostDragEvent(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false;
  return Array.from(dataTransfer.types || []).includes(POST_DRAG_MIME);
}

export function readDraggedPostIds(dataTransfer: DataTransfer | null): string[] {
  if (!dataTransfer) return [];
  const raw = dataTransfer.getData(POST_DRAG_MIME);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((id): id is string => typeof id === 'string' && id.length > 0);
    }
  } catch {
    return [];
  }
  return [];
}
