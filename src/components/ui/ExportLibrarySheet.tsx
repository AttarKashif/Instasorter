import React, { useEffect, useMemo, useState } from 'react';
import { Collection, MediaCacheStatus, MediaType, Post } from '../../types';
import {
  ExportActionStatus,
  ExportFilterOptions,
  ExportFormat,
  filterPostsForExport,
  isUnfilteredExport,
} from '../../utils/exportLibrary';
import { IosSheet } from '../ios/IosSheet';
import {
  Download,
  FileArchive,
  FileJson,
  FileSpreadsheet,
  FolderArchive,
  Globe,
  Star,
} from 'lucide-react';

interface ExportLibrarySheetProps {
  open: boolean;
  onClose: () => void;
  posts: Post[];
  collections: Collection[];
  initialFormat?: ExportFormat;
  onConfirmExport: (format: ExportFormat, options: ExportFilterOptions, matchedPosts: Post[]) => void;
}

const FORMAT_OPTIONS: {
  id: ExportFormat;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'full-zip', label: 'Full ZIP', desc: 'Posts + media', icon: FolderArchive },
  { id: 'json', label: 'JSON', desc: 'Metadata only', icon: FileJson },
  { id: 'csv', label: 'CSV', desc: 'Spreadsheet', icon: FileSpreadsheet },
  { id: 'markdown-zip', label: 'Markdown', desc: 'Notes ZIP', icon: FileArchive },
  { id: 'html', label: 'HTML', desc: 'Web gallery', icon: Globe },
];

const MEDIA_TYPE_OPTIONS: { id: MediaType; label: string }[] = [
  { id: 'image', label: 'Photos' },
  { id: 'video', label: 'Reels & Videos' },
  { id: 'carousel', label: 'Carousels' },
];

const MEDIA_STATUS_OPTIONS: { id: MediaCacheStatus; label: string; hint: string }[] = [
  { id: 'cached', label: 'Saved offline', hint: 'Fetched' },
  { id: 'pending', label: 'Queued', hint: 'Pending' },
  { id: 'not_available', label: 'Unavailable', hint: 'Not fetched' },
  { id: 'failed', label: 'Needs retry', hint: 'Failed' },
];

const ACTION_STATUS_OPTIONS: { id: ExportActionStatus; label: string }[] = [
  { id: 'to_try', label: 'To try' },
  { id: 'tried', label: 'Tried' },
  { id: 'reference', label: 'Reference' },
  { id: 'archived', label: 'Archived' },
];

function toggleInList<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter(x => x !== item) : [...list, item];
}

export const ExportLibrarySheet: React.FC<ExportLibrarySheetProps> = ({
  open,
  onClose,
  posts,
  collections,
  initialFormat = 'json',
  onConfirmExport,
}) => {
  const [format, setFormat] = useState<ExportFormat>(initialFormat);
  const [mediaTypes, setMediaTypes] = useState<MediaType[]>([]);
  const [mediaStatuses, setMediaStatuses] = useState<MediaCacheStatus[]>([]);
  const [actionStatuses, setActionStatuses] = useState<ExportActionStatus[]>([]);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [collectionId, setCollectionId] = useState<string>('all');

  useEffect(() => {
    if (open) {
      setFormat(initialFormat);
    }
  }, [open, initialFormat]);

  const options: ExportFilterOptions = useMemo(
    () => ({
      mediaTypes,
      mediaStatuses,
      actionStatuses,
      favoritesOnly,
      collectionId,
    }),
    [mediaTypes, mediaStatuses, actionStatuses, favoritesOnly, collectionId]
  );

  const typeCounts = useMemo(() => {
    let image = 0;
    let video = 0;
    let carousel = 0;
    for (const p of posts) {
      if (p.isReel || p.mediaType === 'video') video += 1;
      else if (p.mediaType === 'carousel') carousel += 1;
      else image += 1;
    }
    return { image, video, carousel };
  }, [posts]);

  const statusCounts = useMemo(() => {
    let cached = 0;
    let pending = 0;
    let not_available = 0;
    let failed = 0;
    for (const p of posts) {
      if (p.mediaStatus === 'cached') cached += 1;
      else if (p.mediaStatus === 'pending' || p.mediaStatus === 'downloading') pending += 1;
      else if (p.mediaStatus === 'not_available') not_available += 1;
      else if (p.mediaStatus === 'failed') failed += 1;
    }
    return { cached, pending, not_available, failed };
  }, [posts]);

  const hasAnyActionStatus = useMemo(
    () => posts.some(p => p.actionStatus && p.actionStatus !== 'none'),
    [posts]
  );

  const matchedPosts = useMemo(() => filterPostsForExport(posts, options), [posts, options]);
  const isFullBackup = (format === 'json' || format === 'full-zip') && isUnfilteredExport(options);

  const handleResetFilters = () => {
    setMediaTypes([]);
    setMediaStatuses([]);
    setActionStatuses([]);
    setFavoritesOnly(false);
    setCollectionId('all');
  };

  return (
    <IosSheet
      open={open}
      onClose={onClose}
      title="Export Library"
      maxWidthClass="max-w-lg"
      leftAction={
        <button
          type="button"
          onClick={onClose}
          className="text-sm font-medium px-1 py-1"
          style={{ color: 'var(--ios-blue)' }}
        >
          Cancel
        </button>
      }
      rightAction={
        !isUnfilteredExport(options) ? (
          <button
            type="button"
            onClick={handleResetFilters}
            className="text-xs font-semibold px-1 py-1"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            Reset
          </button>
        ) : undefined
      }
      footer={
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs px-0.5">
            <span className="tabular-nums font-medium" style={{ color: 'var(--ios-secondary-label)' }}>
              {matchedPosts.length.toLocaleString()} of {posts.length.toLocaleString()} posts selected
            </span>
            {format === 'full-zip' ? (
              <span style={{ color: 'var(--ios-blue)' }} className="font-medium">
                Unencrypted ZIP · metadata + saved media
              </span>
            ) : isFullBackup ? (
              <span style={{ color: 'var(--ios-blue)' }} className="font-medium">
                Includes full backup metadata
              </span>
            ) : null}
          </div>
          <button
            type="button"
            disabled={matchedPosts.length === 0}
            onClick={() => {
              onConfirmExport(format, options, matchedPosts);
              onClose();
            }}
            className="ios-btn-primary w-full min-h-[44px] rounded-[12px] text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Download className="w-4 h-4" />
            <span>
              Export {matchedPosts.length.toLocaleString()} {matchedPosts.length === 1 ? 'post' : 'posts'}
            </span>
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Format Selection */}
        <section className="space-y-2">
          <div
            className="text-xs font-semibold uppercase tracking-wide"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            Format
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {FORMAT_OPTIONS.map(opt => {
              const Icon = opt.icon;
              const active = format === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFormat(opt.id)}
                  className="rounded-[12px] p-2.5 text-left transition-all border flex flex-col gap-1"
                  style={{
                    backgroundColor: active ? 'var(--ios-blue-tint)' : 'var(--ios-fill-secondary)',
                    borderColor: active ? 'var(--ios-blue)' : 'transparent',
                    color: active ? 'var(--ios-blue)' : 'var(--ios-label)',
                  }}
                >
                  <Icon className="w-4 h-4" />
                  <span className="text-xs font-semibold leading-tight">{opt.label}</span>
                  <span
                    className="text-[11px] leading-tight"
                    style={{ color: active ? 'var(--ios-blue)' : 'var(--ios-tertiary-label)' }}
                  >
                    {opt.desc}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Post Type Filter */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <div
              className="text-xs font-semibold uppercase tracking-wide"
              style={{ color: 'var(--ios-secondary-label)' }}
            >
              Post Type
            </div>
            <button
              type="button"
              onClick={() => setMediaTypes([])}
              className="text-[11px] font-semibold"
              style={{
                color: mediaTypes.length === 0 ? 'var(--ios-blue)' : 'var(--ios-tertiary-label)',
              }}
            >
              All types
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setMediaTypes([])}
              className="px-3 min-h-[34px] rounded-[10px] text-xs font-semibold border transition-all tabular-nums"
              style={{
                backgroundColor: mediaTypes.length === 0 ? 'var(--ios-blue)' : 'var(--ios-fill-secondary)',
                borderColor: mediaTypes.length === 0 ? 'var(--ios-blue)' : 'var(--ios-separator)',
                color: mediaTypes.length === 0 ? '#ffffff' : 'var(--ios-label)',
              }}
            >
              All ({posts.length.toLocaleString()})
            </button>
            {MEDIA_TYPE_OPTIONS.map(opt => {
              const active = mediaTypes.includes(opt.id);
              const count = typeCounts[opt.id];
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMediaTypes(prev => toggleInList(prev, opt.id))}
                  className="px-3 min-h-[34px] rounded-[10px] text-xs font-semibold border transition-all tabular-nums"
                  style={{
                    backgroundColor: active ? 'var(--ios-blue)' : 'var(--ios-fill-secondary)',
                    borderColor: active ? 'var(--ios-blue)' : 'var(--ios-separator)',
                    color: active ? '#ffffff' : 'var(--ios-label)',
                  }}
                >
                  {opt.label} ({count.toLocaleString()})
                </button>
              );
            })}
          </div>
        </section>

        {/* Post Fetch / Availability Status Filter */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <div
              className="text-xs font-semibold uppercase tracking-wide"
              style={{ color: 'var(--ios-secondary-label)' }}
            >
              Post Status
            </div>
            <button
              type="button"
              onClick={() => setMediaStatuses([])}
              className="text-[11px] font-semibold"
              style={{
                color: mediaStatuses.length === 0 ? 'var(--ios-blue)' : 'var(--ios-tertiary-label)',
              }}
            >
              All statuses
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setMediaStatuses([])}
              className="px-3 min-h-[34px] rounded-[10px] text-xs font-semibold border transition-all tabular-nums"
              style={{
                backgroundColor: mediaStatuses.length === 0 ? 'var(--ios-blue)' : 'var(--ios-fill-secondary)',
                borderColor: mediaStatuses.length === 0 ? 'var(--ios-blue)' : 'var(--ios-separator)',
                color: mediaStatuses.length === 0 ? '#ffffff' : 'var(--ios-label)',
              }}
            >
              All ({posts.length.toLocaleString()})
            </button>
            {MEDIA_STATUS_OPTIONS.map(opt => {
              const active = mediaStatuses.includes(opt.id);
              const count = statusCounts[opt.id as keyof typeof statusCounts] ?? 0;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMediaStatuses(prev => toggleInList(prev, opt.id))}
                  className="px-3 min-h-[34px] rounded-[10px] text-xs font-semibold border transition-all tabular-nums"
                  style={{
                    backgroundColor: active ? 'var(--ios-blue)' : 'var(--ios-fill-secondary)',
                    borderColor: active ? 'var(--ios-blue)' : 'var(--ios-separator)',
                    color: active ? '#ffffff' : 'var(--ios-label)',
                  }}
                >
                  {opt.label} ({count.toLocaleString()})
                </button>
              );
            })}
          </div>
        </section>

        {/* Optional Bookmark Workflow Status */}
        {hasAnyActionStatus && (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <div
                className="text-xs font-semibold uppercase tracking-wide"
                style={{ color: 'var(--ios-secondary-label)' }}
              >
                Action Status
              </div>
              {actionStatuses.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActionStatuses([])}
                  className="text-[11px] font-semibold"
                  style={{ color: 'var(--ios-blue)' }}
                >
                  Clear
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {ACTION_STATUS_OPTIONS.map(opt => {
                const active = actionStatuses.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setActionStatuses(prev => toggleInList(prev, opt.id))}
                    className="px-2.5 min-h-[30px] rounded-[9px] text-xs font-medium border transition-all"
                    style={{
                      backgroundColor: active ? 'var(--ios-blue-tint)' : 'var(--ios-fill-secondary)',
                      borderColor: active ? 'var(--ios-blue)' : 'transparent',
                      color: active ? 'var(--ios-blue)' : 'var(--ios-label)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Collection & Favorites */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div className="space-y-1.5">
            <label
              htmlFor="export-collection-select"
              className="block text-xs font-semibold uppercase tracking-wide"
              style={{ color: 'var(--ios-secondary-label)' }}
            >
              Collection
            </label>
            <select
              id="export-collection-select"
              value={collectionId}
              onChange={e => setCollectionId(e.target.value)}
              className="ios-input w-full px-3 min-h-[38px] text-xs font-medium"
            >
              <option value="all">All collections</option>
              {collections.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col justify-end">
            <button
              type="button"
              onClick={() => setFavoritesOnly(prev => !prev)}
              className="px-3 min-h-[38px] rounded-[10px] text-xs font-semibold border transition-all flex items-center justify-center gap-1.5"
              style={{
                backgroundColor: favoritesOnly ? 'var(--ios-orange-tint)' : 'var(--ios-fill-secondary)',
                borderColor: favoritesOnly ? 'var(--ios-orange)' : 'var(--ios-separator)',
                color: favoritesOnly ? 'var(--ios-orange)' : 'var(--ios-label)',
              }}
            >
              <Star className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-current' : ''}`} />
              <span>Favorites only</span>
            </button>
          </div>
        </section>

        {matchedPosts.length === 0 && (
          <div
            className="rounded-[12px] p-3 text-xs text-center"
            style={{
              backgroundColor: 'var(--ios-fill-secondary)',
              color: 'var(--ios-secondary-label)',
            }}
          >
            No posts match this combination. Adjust the type or status filters to continue.
          </div>
        )}
      </div>
    </IosSheet>
  );
};
