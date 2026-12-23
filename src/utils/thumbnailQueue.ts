import { mediaPipeline, MediaQueueSnapshot } from '../media/mediaPipeline';
import { Post } from '../types';

export interface QueueProgress {
  total: number;
  completed: number;
  failed: number;
  inFlight: number;
  queued: number;
  isProcessing: boolean;
}

function toLegacyProgress(snap: MediaQueueSnapshot): QueueProgress {
  return {
    total: snap.total,
    completed: snap.cached,
    failed: snap.failed + snap.notAvailable,
    inFlight: snap.downloading,
    queued: snap.pending,
    isProcessing: snap.isProcessing,
  };
}

/**
 * Compatibility adapter preserving the thumbnailQueue API while delegating to MediaRetrievalPipeline.
 */
export const thumbnailQueue = {
  subscribeProgress(listener: (progress: QueueProgress) => void): () => void {
    return mediaPipeline.subscribeSnapshot(snap => listener(toLegacyProgress(snap)));
  },
  subscribeComplete(
    listener: (result: {
      postId: string;
      thumbnailUrl?: string;
      mediaUrl?: string;
      title?: string;
      authorName?: string;
      success: boolean;
      error?: string;
    }) => void
  ): () => void {
    return mediaPipeline.subscribeComplete(ev =>
      listener({
        postId: ev.postId,
        title: ev.caption,
        authorName: ev.authorName,
        success: ev.mediaStatus === 'cached',
        error: ev.error,
      })
    );
  },
  getProgress(): QueueProgress {
    return toLegacyProgress(mediaPipeline.getSnapshot());
  },
  enqueue(postId: string, url: string, shortcode?: string): void {
    const now = Date.now();
    const dummyPost: Post = {
      id: postId,
      instagramPostId: shortcode || postId,
      canonicalUrl: url,
      postUrl: url,
      shortcode: shortcode || '',
      mediaType: url.includes('/reel/') ? 'video' : 'image',
      importedAt: now,
      lastAccessedAt: now,
      mediaRefs: [],
      collectionIds: [],
      tags: [],
      bookmarkStatus: 'imported',
      mediaStatus: 'pending',
      createdAt: now,
    };
    mediaPipeline.enqueuePost(dummyPost, 1);
  },
  enqueueBatch(items: { postId: string; url: string; shortcode?: string }[]): void {
    for (const item of items) {
      this.enqueue(item.postId, item.url, item.shortcode);
    }
  },
  clearQueue(): void {
    void mediaPipeline.cancelPending();
  },
};
