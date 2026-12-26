import { zipSync } from 'fflate';
import { Post } from '../types';
import { localDb } from '../storage/indexedDbStore';
import { isSafeHttpUrl, isVideoMediaUrl } from './instagram';

function triggerFileSave(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function guessExtension(mimeType: string, fallback: string): string {
  if (mimeType.includes('mp4')) return 'mp4';
  if (mimeType.includes('webm')) return 'webm';
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('gif')) return 'gif';
  if (mimeType.includes('jpeg') || mimeType.includes('jpg')) return 'jpg';
  return fallback;
}

/**
 * Downloads the post's primary cached or proxied media file directly to the user's device.
 */
export async function downloadPostMediaToDevice(
  post: Post,
  preferredUrl?: string
): Promise<{ ok: boolean; message: string }> {
  const baseName = `${(post.creatorUsername || 'instagram').replace(/[^a-zA-Z0-9_-]/g, '_')}_${
    post.shortcode || post.id
  }`;

  try {
    // 1. Check cached local blob first (instant offline save)
    const cached = await localDb.getMediaBlob(post.id);
    if (cached && cached.blob && cached.blob.size > 0) {
      const ext = guessExtension(cached.mimeType, cached.mediaKind === 'video' ? 'mp4' : 'jpg');
      triggerFileSave(cached.blob, `${baseName}.${ext}`);
      return { ok: true, message: `Saved ${baseName}.${ext}` };
    }

    // 2. Fallback to proxy stream for live URL
    const candidate =
      preferredUrl && isSafeHttpUrl(preferredUrl)
        ? preferredUrl
        : post.mediaUrl && isSafeHttpUrl(post.mediaUrl)
        ? post.mediaUrl
        : post.thumbnailUrl && isSafeHttpUrl(post.thumbnailUrl)
        ? post.thumbnailUrl
        : null;

    if (!candidate) {
      return { ok: false, message: 'No downloadable media URL available yet.' };
    }

    const res = await fetch(`/api/proxy-image?url=${encodeURIComponent(candidate)}`);
    if (!res.ok) {
      return { ok: false, message: 'Could not download media right now. Try refreshing it first.' };
    }
    const blob = await res.blob();
    const isVid = blob.type.startsWith('video/') || isVideoMediaUrl(candidate);
    const ext = guessExtension(blob.type, isVid ? 'mp4' : 'jpg');
    triggerFileSave(blob, `${baseName}.${ext}`);
    return { ok: true, message: `Saved ${baseName}.${ext}` };
  } catch {
    return { ok: false, message: 'Download failed. Check your connection and try again.' };
  }
}

/**
 * Downloads all slides of a carousel post as a single ZIP archive.
 */
export async function downloadCarouselZipToDevice(
  post: Post,
  slides: { url: string; cacheKey: string; type: 'image' | 'video' }[]
): Promise<{ ok: boolean; message: string; savedCount: number }> {
  const files: Record<string, Uint8Array> = {};
  let savedCount = 0;

  for (let i = 0; i < slides.length; i++) {
    const slide = slides[i];
    try {
      let blob: Blob | null = null;
      const cached = await localDb.getMediaBlob(slide.cacheKey);
      if (cached?.blob && cached.blob.size > 0) {
        blob = cached.blob;
      } else if (slide.url && isSafeHttpUrl(slide.url)) {
        const res = await fetch(`/api/proxy-image?url=${encodeURIComponent(slide.url)}`);
        if (res.ok) blob = await res.blob();
      }
      if (!blob) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const ext = guessExtension(blob.type, slide.type === 'video' ? 'mp4' : 'jpg');
      files[`slide_${String(i + 1).padStart(2, '0')}.${ext}`] = bytes;
      savedCount++;
    } catch {
      // Continue with remaining slides
    }
  }

  if (savedCount === 0) {
    return { ok: false, message: 'No carousel slides could be downloaded.', savedCount: 0 };
  }

  const baseName = `${(post.creatorUsername || 'carousel').replace(/[^a-zA-Z0-9_-]/g, '_')}_${
    post.shortcode || post.id
  }_slides.zip`;
  const zipped = zipSync(files, { level: 0 });
  triggerFileSave(new Blob([zipped.slice()], { type: 'application/zip' }), baseName);
  return { ok: true, message: `Downloaded ${savedCount} slides as ZIP`, savedCount };
}
