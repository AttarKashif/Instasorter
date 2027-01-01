import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { MediaJob, Post } from '../../types';
import {
  AlertTriangle,
  Ban,
  ExternalLink,
  Lock,
  ShieldOff,
  Trash2,
  Upload,
} from 'lucide-react';

export type UnavailableBucket = 'all' | 'deleted' | 'private' | 'age_gated' | 'blocked';

export function classifyUnavailableJob(job: MediaJob): Exclude<UnavailableBucket, 'all'> {
  const err = (job.lastError || '').toLowerCase();
  if (
    job.reasonCode === 'deleted_404' ||
    job.reasonCode === 'not_found' ||
    err.includes('deleted') ||
    err.includes('removed') ||
    err.includes('not found') ||
    err.includes('404')
  ) {
    return 'deleted';
  }
  if (
    job.reasonCode === 'age_restricted' ||
    err.includes('age') ||
    err.includes('18+') ||
    err.includes('sensitive')
  ) {
    return 'age_gated';
  }
  if (
    job.reasonCode === 'private_or_login' ||
    err.includes('private') ||
    err.includes('login') ||
    err.includes('sign in')
  ) {
    return 'private';
  }
  return 'blocked';
}

const BUCKET_META: Record<
  Exclude<UnavailableBucket, 'all'>,
  { label: string; shortLabel: string; description: string; color: string; icon: React.ComponentType<{ className?: string }> }
> = {
  deleted: {
    label: 'Deleted',
    shortLabel: 'Deleted',
    description: 'Likely removed on Instagram. Safe to bulk remove so they stop using sync quota.',
    color: 'var(--ios-red)',
    icon: Ban,
  },
  private: {
    label: 'Private / Login',
    shortLabel: 'Private',
    description: 'Requires your logged-in browser or a manual file upload.',
    color: 'var(--ios-orange)',
    icon: Lock,
  },
  age_gated: {
    label: 'Age-gated',
    shortLabel: 'Age-gated',
    description: 'Restricted by Instagram until viewed while signed in.',
    color: 'var(--ios-blue)',
    icon: ShieldOff,
  },
  blocked: {
    label: 'Blocked / Retry',
    shortLabel: 'Blocked',
    description: 'Temporarily blocked by Instagram public previews. Try later or add manually.',
    color: 'var(--ios-secondary-label)',
    icon: AlertTriangle,
  },
};

interface UnavailableReviewQueueProps {
  jobs: MediaJob[];
  posts?: Post[];
  onAttachManualMedia?: (postId: string) => void;
  onMarkDeleted?: (postId: string) => Promise<void> | void;
  onDeletePosts?: (postIds: string[]) => Promise<void> | void;
}

export const UnavailableReviewQueue: React.FC<UnavailableReviewQueueProps> = ({
  jobs,
  posts = [],
  onAttachManualMedia,
  onMarkDeleted,
  onDeletePosts,
}) => {
  const [bucket, setBucket] = useState<UnavailableBucket>('all');
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const postMap = useMemo(() => {
    const map = new Map<string, Post>();
    for (const p of posts) map.set(p.id, p);
    return map;
  }, [posts]);

  const classified = useMemo(() => {
    return jobs.map(job => ({
      job,
      bucket: classifyUnavailableJob(job),
      post: postMap.get(job.postId),
    }));
  }, [jobs, postMap]);

  const counts = useMemo(() => {
    const out = { all: classified.length, deleted: 0, private: 0, age_gated: 0, blocked: 0 };
    for (const item of classified) {
      out[item.bucket] += 1;
    }
    return out;
  }, [classified]);

  const visibleItems = useMemo(() => {
    const filtered = bucket === 'all' ? classified : classified.filter(i => i.bucket === bucket);
    return filtered.slice(0, 60);
  }, [classified, bucket]);

  const deletedPostIds = useMemo(
    () => classified.filter(i => i.bucket === 'deleted').map(i => i.job.postId),
    [classified]
  );

  if (classified.length === 0) return null;

  const handleBulkRemoveDeleted = async () => {
    if (!onDeletePosts || deletedPostIds.length === 0) return;
    setBusy(true);
    try {
      await onDeletePosts(deletedPostIds);
      setConfirmBulkDelete(false);
      if (bucket === 'deleted') setBucket('all');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="rounded-[14px] border p-3.5 space-y-3"
      style={{
        borderColor: 'var(--ios-separator)',
        backgroundColor: 'var(--ios-fill-secondary)',
      }}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold" style={{ color: 'var(--ios-label)' }}>
            Unavailable Posts Review Queue
          </div>
          <p className="text-[11.5px]" style={{ color: 'var(--ios-secondary-label)' }}>
            Clean out dead links so you don&apos;t waste your daily Browser Helper batch.
          </p>
        </div>

        {onDeletePosts && deletedPostIds.length > 0 && (
          <div className="flex items-center gap-2 shrink-0">
            {confirmBulkDelete ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleBulkRemoveDeleted()}
                  className="px-3 min-h-[32px] rounded-[8px] text-[11.5px] font-semibold text-white disabled:opacity-50"
                  style={{ backgroundColor: 'var(--ios-red)' }}
                >
                  {busy ? 'Removing…' : `Confirm (${deletedPostIds.length})`}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmBulkDelete(false)}
                  className="ios-btn-secondary px-2.5 min-h-[32px] rounded-[8px] text-[11.5px] font-medium"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmBulkDelete(true)}
                className="px-3 min-h-[32px] rounded-[8px] text-[11.5px] font-semibold inline-flex items-center gap-1.5 border hover:opacity-85 transition-opacity"
                style={{
                  borderColor: 'var(--ios-red)',
                  color: 'var(--ios-red)',
                  backgroundColor: 'var(--ios-red-tint)',
                }}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove deleted ({deletedPostIds.length})</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Category Filter Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {(['all', 'deleted', 'private', 'age_gated', 'blocked'] as UnavailableBucket[]).map(key => {
          const active = bucket === key;
          const count = counts[key];
          if (key !== 'all' && count === 0) return null;
          const label = key === 'all' ? 'All' : BUCKET_META[key].shortLabel;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setBucket(key)}
              className="shrink-0 px-2.5 min-h-[30px] rounded-[8px] text-[11.5px] font-semibold border transition-colors tabular-nums"
              style={{
                borderColor: active ? 'var(--ios-blue)' : 'var(--ios-separator)',
                backgroundColor: active ? 'var(--ios-blue-tint)' : 'var(--ios-surface-solid)',
                color: active ? 'var(--ios-blue)' : 'var(--ios-secondary-label)',
              }}
            >
              {label} ({count})
            </button>
          );
        })}
      </div>

      {bucket !== 'all' && (
        <p className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
          {BUCKET_META[bucket].description}
        </p>
      )}

      {/* Compact Actionable List */}
      <div
        className="rounded-[10px] border divide-y overflow-hidden max-h-[340px] overflow-y-auto"
        style={{
          borderColor: 'var(--ios-separator)',
          backgroundColor: 'var(--ios-surface-solid)',
        }}
      >
        <AnimatePresence initial={false}>
        {visibleItems.map(({ job, bucket: itemBucket, post }) => {
          const meta = BUCKET_META[itemBucket];
          const Icon = meta.icon;
          const url = post?.postUrl || job.postUrl;
          const label = post?.creatorUsername
            ? `@${post.creatorUsername}`
            : job.shortcode || job.postId.slice(0, 12);
          return (
            <motion.div
              key={job.postId}
              layout="position"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, height: 0, overflow: 'hidden' }}
              transition={{ duration: 0.18 }}
              className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0 flex items-start gap-2.5">
                <div
                  className="w-7 h-7 rounded-[7px] flex items-center justify-center shrink-0 mt-0.5"
                  style={{ backgroundColor: 'var(--ios-fill)', color: meta.color }}
                >
                  <Icon className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold truncate" style={{ color: 'var(--ios-label)' }}>
                      {label}
                    </span>
                    <span className="text-[10.5px] font-medium shrink-0" style={{ color: meta.color }}>
                      {meta.shortLabel}
                    </span>
                  </div>
                  <p className="text-[11px] truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
                    {post?.caption?.trim() || job.shortcode || url}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-9 sm:pl-0">
                {url && (
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className="ios-btn-secondary px-2 min-h-[28px] rounded-[7px] text-[11px] font-medium inline-flex items-center gap-1"
                    title="Open on Instagram"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Open</span>
                  </a>
                )}
                {onAttachManualMedia && (
                  <button
                    type="button"
                    onClick={() => onAttachManualMedia(job.postId)}
                    className="ios-btn-tinted px-2 min-h-[28px] rounded-[7px] text-[11px] font-semibold inline-flex items-center gap-1"
                    title="Attach a saved photo or video file"
                  >
                    <Upload className="w-3 h-3" />
                    <span>Save file</span>
                  </button>
                )}
                {onMarkDeleted && itemBucket !== 'deleted' && (
                  <button
                    type="button"
                    onClick={() => void onMarkDeleted(job.postId)}
                    className="ios-btn-secondary px-2 min-h-[28px] rounded-[7px] text-[11px] font-medium inline-flex items-center gap-1"
                    title="Mark as deleted so Helper skips it"
                  >
                    <Ban className="w-3 h-3" />
                    <span>Deleted</span>
                  </button>
                )}
                {onDeletePosts && (
                  <button
                    type="button"
                    onClick={() => void onDeletePosts([job.postId])}
                    className="w-7 h-7 rounded-[7px] inline-flex items-center justify-center hover:bg-[var(--ios-red-tint)] transition-colors"
                    style={{ color: 'var(--ios-red)' }}
                    aria-label={`Remove ${label}`}
                    title="Remove from library"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </motion.div>
          );
        })}
        </AnimatePresence>
      </div>
    </div>
  );
};
