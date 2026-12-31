import { FetchReasonCode, Post } from '../types';
import { isPostDeleted, isPostVideo, isReelPlayable } from './instagram';

export type PostFetchStage =
  | 'saved'
  | 'public_queue'
  | 'public_retry'
  | 'needs_extension'
  | 'deleted';

export const TRANSIENT_PUBLIC_REASONS = new Set<FetchReasonCode>([
  'timeout',
  'network',
  'proxy_failed',
  'rate_limited',
  'cdn_expired',
]);

/**
 * Single source of truth determining which stage of the standardized fetch flow a post is in:
 *   1. public_queue / public_retry -> Handled by the public scraper (no account risk)
 *   2. needs_extension             -> Confirmed unavailable publicly; eligible for safe extension fallback
 *   3. saved                       -> Media saved offline and ready to view
 *   4. deleted                     -> Confirmed deleted/404; skipped permanently
 */
export function classifyPostFetchStage(post: Post): PostFetchStage {
  if (isPostDeleted(post)) return 'deleted';

  if (post.mediaStatus === 'pending' || post.mediaStatus === 'downloading') {
    return 'public_queue';
  }

  const reasonCode = post.fetchDiagnostic?.reasonCode;
  if (post.mediaStatus === 'failed') {
    if (!reasonCode || TRANSIENT_PUBLIC_REASONS.has(reasonCode)) {
      return 'public_retry';
    }
    return 'needs_extension';
  }

  if (post.mediaStatus === 'not_available') {
    return post.canonicalUrl ? 'needs_extension' : 'deleted';
  }

  const unplayableVideoAfterPublic =
    isPostVideo(post) &&
    !isReelPlayable(post) &&
    post.mediaStatus === 'cached' &&
    !post.hasVideoCache;
  if (unplayableVideoAfterPublic) {
    return post.canonicalUrl ? 'needs_extension' : 'saved';
  }

  return 'saved';
}

function extensionPriorityRank(post: Post): number {
  const code = post.fetchDiagnostic?.reasonCode;
  if (code === 'age_restricted') return 0;
  if (code === 'private_or_login') return 1;
  if (code === 'embed_blocked') return 2;
  if (post.mediaStatus === 'not_available') return 3;
  if (isPostVideo(post) && !isReelPlayable(post)) return 4;
  return 5;
}

export interface LibraryFetchFlowSummary {
  total: number;
  saved: number;
  publicQueue: number;
  publicRetry: number;
  needsExtension: number;
  deleted: number;
  waitingForPublic: number;
  eligibleForExtension: Post[];
}

export function summarizeLibraryFetchFlow(posts: Post[]): LibraryFetchFlowSummary {
  let saved = 0;
  let publicQueue = 0;
  let publicRetry = 0;
  let deleted = 0;
  const eligibleForExtension: Post[] = [];

  for (const post of posts) {
    const stage = classifyPostFetchStage(post);
    if (stage === 'saved') saved += 1;
    else if (stage === 'public_queue') publicQueue += 1;
    else if (stage === 'public_retry') publicRetry += 1;
    else if (stage === 'deleted') deleted += 1;
    else if (stage === 'needs_extension' && post.canonicalUrl) {
      eligibleForExtension.push(post);
    }
  }

  eligibleForExtension.sort((a, b) => extensionPriorityRank(a) - extensionPriorityRank(b));

  return {
    total: posts.length,
    saved,
    publicQueue,
    publicRetry,
    needsExtension: eligibleForExtension.length,
    deleted,
    waitingForPublic: publicQueue + publicRetry,
    eligibleForExtension,
  };
}
