import { zipSync } from 'fflate';
import { Post } from '../types';
import { localDb } from '../storage/indexedDbStore';
import { isCdnUrlExpired, isPostVideo, isSafeHttpUrl, isVideoMediaUrl } from './instagram';

export interface DownloadMediaOptions {
  /** Specific IndexedDB cache key (e.g. carousel slide `${postId}__slide_2`). */
  cacheKey?: string;
  /** Expected media kind for the active item/slide. */
  mediaKind?: 'image' | 'video';
  /** Zero-based slide index when downloading a single slide from a carousel. */
  slideIndex?: number;
  /** When true, attempts to refresh metadata from Instagram for a real MP4 if only a thumbnail is cached. */
  forceVideo?: boolean;
}

interface RefreshedPostResponse {
  success?: boolean;
  mediaUrl?: string;
  thumbnailUrl?: string;
  mediaType?: 'image' | 'video' | 'carousel';
  slides?: { url: string; type: 'image' | 'video' }[];
}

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

function isLikelyMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
}

async function saveBlobToDevice(blob: Blob, filename: string): Promise<'shared' | 'downloaded'> {
  // On mobile Safari/Chrome, native Share Sheet lets users save directly to Photos/Gallery.
  if (
    isLikelyMobileDevice() &&
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    typeof navigator.share === 'function' &&
    typeof File !== 'undefined'
  ) {
    try {
      const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return 'shared';
      }
    } catch (err: any) {
      // User dismissed share sheet — do not pop an unwanted second download.
      if (err?.name === 'AbortError') return 'shared';
    }
  }
  triggerFileSave(blob, filename);
  return 'downloaded';
}

function guessExtension(mimeType: string, fallback: string, urlHint?: string | null): string {
  const mime = (mimeType || '').toLowerCase();
  if (mime.includes('quicktime')) return 'mov';
  if (mime.includes('mp4')) return 'mp4';
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('x-m4v') || mime.includes('m4v')) return 'm4v';
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('avif')) return 'avif';
  if (mime.includes('heic')) return 'heic';
  if (mime.includes('gif')) return 'gif';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';

  if (urlHint) {
    const extMatch = urlHint.split('?')[0].match(/\.(mp4|mov|webm|m4v|png|webp|avif|gif|jpe?g)$/i);
    if (extMatch?.[1]) {
      const raw = extMatch[1].toLowerCase();
      return raw === 'jpeg' ? 'jpg' : raw;
    }
    if (isVideoMediaUrl(urlHint)) return 'mp4';
  }
  return fallback;
}

function buildSafeBaseName(post: Post, suffix?: string): string {
  const creator = (post.creatorUsername || 'instagram').replace(/[^a-zA-Z0-9_-]/g, '_');
  const id = (post.shortcode || post.id).replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${creator}_${id}${suffix || ''}`;
}

async function fetchFreshPostMetadata(postUrl: string, forceRefresh = true): Promise<RefreshedPostResponse | null> {
  if (!isSafeHttpUrl(postUrl)) return null;
  try {
    const res = await fetch('/api/fetch-post', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ url: postUrl, forceRefresh }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as RefreshedPostResponse;
    return data?.success ? data : null;
  } catch {
    return null;
  }
}

async function fetchProxiedBlob(url: string): Promise<Blob | null> {
  if (!isSafeHttpUrl(url)) return null;
  try {
    const res = await fetch(`/api/proxy-image?url=${encodeURIComponent(url)}`);
    if (!res.ok) return null;
    const blob = await res.blob();
    return blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
}

/**
 * Downloads any post type (photo, Reel/video MP4, or active carousel slide) to the user's device.
 * Automatically prefers full MP4 videos over cached poster thumbnails and refreshes expired CDN links.
 */
export async function downloadPostMediaToDevice(
  post: Post,
  preferredUrl?: string,
  options?: DownloadMediaOptions
): Promise<{ ok: boolean; message: string }> {
  const isActiveCarouselSlide =
    typeof options?.slideIndex === 'number' && options.slideIndex >= 0;
  const targetCacheKey = options?.cacheKey || post.id;
  const expectsVideo =
    Boolean(options?.forceVideo) ||
    options?.mediaKind === 'video' ||
    (!isActiveCarouselSlide && isPostVideo(post)) ||
    isVideoMediaUrl(preferredUrl);

  const slideSuffix = isActiveCarouselSlide
    ? `_slide_${String(options!.slideIndex! + 1).padStart(2, '0')}`
    : '';
  const baseName = buildSafeBaseName(post, slideSuffix);

  try {
    const cached = await localDb.getMediaBlob(targetCacheKey);
    const hasUsableCachedBlob = Boolean(cached?.blob && cached.blob.size > 0);
    const cachedIsVideo = cached?.mediaKind === 'video' || (cached?.mimeType || '').startsWith('video/');

    // 1. Instant offline save when cached blob already matches the requested type
    //    (never serve a cached poster image when a video/MP4 is expected if we can fetch the real MP4!).
    if (hasUsableCachedBlob && cached && (!expectsVideo || cachedIsVideo)) {
      const ext = guessExtension(cached.mimeType, cachedIsVideo ? 'mp4' : 'jpg', preferredUrl);
      const action = await saveBlobToDevice(cached.blob, `${baseName}.${ext}`);
      return {
        ok: true,
        message: action === 'shared' ? `Ready to save ${baseName}.${ext}` : `Saved ${baseName}.${ext}`,
      };
    }

    // 2. Build prioritized live URL candidates (preferring real video URLs when expectsVideo is true).
    const candidates: string[] = [];
    const pushCandidate = (u?: string | null) => {
      if (u && isSafeHttpUrl(u) && !isCdnUrlExpired(u) && !candidates.includes(u)) {
        candidates.push(u);
      }
    };

    if (expectsVideo) {
      if (isVideoMediaUrl(preferredUrl)) pushCandidate(preferredUrl);
      if (isVideoMediaUrl(post.mediaUrl)) pushCandidate(post.mediaUrl);
    } else {
      pushCandidate(preferredUrl);
      pushCandidate(post.mediaUrl);
      pushCandidate(post.thumbnailUrl);
    }

    for (const url of candidates) {
      const blob = await fetchProxiedBlob(url);
      if (blob) {
        const isVid = blob.type.startsWith('video/') || isVideoMediaUrl(url);
        const ext = guessExtension(blob.type, isVid ? 'mp4' : 'jpg', url);
        const action = await saveBlobToDevice(blob, `${baseName}.${ext}`);
        return {
          ok: true,
          message: action === 'shared' ? `Ready to save ${baseName}.${ext}` : `Saved ${baseName}.${ext}`,
        };
      }
    }

    // 3. Auto-refresh from Instagram when URLs are missing, expired, or only a thumbnail was available for a video.
    if (isSafeHttpUrl(post.postUrl)) {
      const fresh = await fetchFreshPostMetadata(post.postUrl, true);
      if (fresh) {
        let freshUrl: string | undefined;
        if (isActiveCarouselSlide && fresh.slides?.[options!.slideIndex!]) {
          freshUrl = fresh.slides[options!.slideIndex!].url;
        } else if (expectsVideo && isVideoMediaUrl(fresh.mediaUrl)) {
          freshUrl = fresh.mediaUrl;
        } else if (!expectsVideo) {
          freshUrl = fresh.mediaUrl || fresh.thumbnailUrl;
        }

        if (freshUrl) {
          const blob = await fetchProxiedBlob(freshUrl);
          if (blob) {
            const isVid = blob.type.startsWith('video/') || isVideoMediaUrl(freshUrl);
            const ext = guessExtension(blob.type, isVid ? 'mp4' : 'jpg', freshUrl);
            const action = await saveBlobToDevice(blob, `${baseName}.${ext}`);
            return {
              ok: true,
              message: action === 'shared' ? `Ready to save ${baseName}.${ext}` : `Saved ${baseName}.${ext}`,
            };
          }
        }
      }
    }

    // 4. Fallback: try non-video preferred/thumbnail URL if video wasn't exposed by Instagram
    const fallbackUrl =
      !isVideoMediaUrl(preferredUrl) && preferredUrl && isSafeHttpUrl(preferredUrl) && !isCdnUrlExpired(preferredUrl)
        ? preferredUrl
        : post.thumbnailUrl && isSafeHttpUrl(post.thumbnailUrl) && !isCdnUrlExpired(post.thumbnailUrl)
        ? post.thumbnailUrl
        : null;
    if (fallbackUrl) {
      const blob = await fetchProxiedBlob(fallbackUrl);
      if (blob) {
        const isVid = blob.type.startsWith('video/') || isVideoMediaUrl(fallbackUrl);
        const ext = guessExtension(blob.type, isVid ? 'mp4' : 'jpg', fallbackUrl);
        const action = await saveBlobToDevice(blob, `${baseName}.${ext}`);
        return {
          ok: true,
          message:
            expectsVideo && !isVid
              ? `Saved cover image (${baseName}.${ext}) — Instagram did not expose a public MP4`
              : action === 'shared'
              ? `Ready to save ${baseName}.${ext}`
              : `Saved ${baseName}.${ext}`,
        };
      }
    }

    // 5. Final offline fallback: save cached poster/thumbnail if one exists
    if (hasUsableCachedBlob && cached) {
      const ext = guessExtension(cached.mimeType, cachedIsVideo ? 'mp4' : 'jpg');
      const action = await saveBlobToDevice(cached.blob, `${baseName}.${ext}`);
      return {
        ok: true,
        message:
          expectsVideo && !cachedIsVideo
            ? `Saved cover image (${baseName}.${ext}) — no MP4 stream available`
            : action === 'shared'
            ? `Ready to save ${baseName}.${ext}`
            : `Saved ${baseName}.${ext}`,
      };
    }

    return { ok: false, message: 'No downloadable media available right now. Try refreshing the post first.' };
  } catch {
    return { ok: false, message: 'Download failed. Check your connection and try again.' };
  }
}

/**
 * Downloads all slides (photos and videos) of a carousel post as a single ZIP archive.
 * Automatically refreshes expired CDN slide URLs once if any slide fails to download.
 */
export async function downloadCarouselZipToDevice(
  post: Post,
  slides: { url: string; cacheKey: string; type: 'image' | 'video' }[]
): Promise<{ ok: boolean; message: string; savedCount: number }> {
  const files: Record<string, Uint8Array> = {};
  const missingIndices: number[] = [];
  let savedCount = 0;

  const storeSlide = async (index: number, blob: Blob, typeHint: 'image' | 'video', urlHint?: string) => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const ext = guessExtension(blob.type, typeHint === 'video' ? 'mp4' : 'jpg', urlHint);
    files[`slide_${String(index + 1).padStart(2, '0')}.${ext}`] = bytes;
    savedCount++;
  };

  for (let i = 0; i < slides.length; i++) {
    const slide = slides[i];
    try {
      let blob: Blob | null = null;
      const cached = await localDb.getMediaBlob(slide.cacheKey);
      if (cached?.blob && cached.blob.size > 0) {
        const cachedIsVideo = cached.mediaKind === 'video' || cached.mimeType.startsWith('video/');
        if (slide.type !== 'video' || cachedIsVideo) {
          blob = cached.blob;
        }
      }
      if (!blob && slide.url && isSafeHttpUrl(slide.url) && !isCdnUrlExpired(slide.url)) {
        blob = await fetchProxiedBlob(slide.url);
      }
      if (!blob) {
        missingIndices.push(i);
        continue;
      }
      await storeSlide(i, blob, slide.type, slide.url);
    } catch {
      missingIndices.push(i);
    }
  }

  // Retry missing/expired slides once via fresh Instagram metadata fetch
  if (missingIndices.length > 0 && isSafeHttpUrl(post.postUrl)) {
    const fresh = await fetchFreshPostMetadata(post.postUrl, true);
    if (fresh?.slides && fresh.slides.length > 0) {
      for (const i of missingIndices) {
        const freshSlide = fresh.slides[i];
        if (!freshSlide?.url) continue;
        try {
          const blob = await fetchProxiedBlob(freshSlide.url);
          if (blob) {
            await storeSlide(i, blob, freshSlide.type || slides[i].type, freshSlide.url);
          }
        } catch {
          // Leave missing slide skipped
        }
      }
    }
  }

  if (savedCount === 0) {
    return { ok: false, message: 'No carousel slides could be downloaded.', savedCount: 0 };
  }

  const baseName = `${buildSafeBaseName(post)}_slides.zip`;
  const zipped = zipSync(files, { level: 0 });
  const zipBlob = new Blob([zipped.slice()], { type: 'application/zip' });
  await saveBlobToDevice(zipBlob, baseName);
  const partialNote = savedCount < slides.length ? ` (${savedCount} of ${slides.length})` : '';
  return {
    ok: true,
    message: `Downloaded ${savedCount} slides as ZIP${partialNote}`,
    savedCount,
  };
}
