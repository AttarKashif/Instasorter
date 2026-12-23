import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Collection, Post } from '../../types';
import { InstagramImage } from './InstagramImage';
import { HighlightedText } from './HighlightedText';
import { MarkdownNote } from './MarkdownNote';
import { localDb } from '../../storage/indexedDbStore';
import { formatPostAsMarkdown } from '../../utils/exportLibrary';
import { getPostDisplayUrl, isPostCarousel, isPostVideo, isSafeHttpUrl } from '../../utils/instagram';
import { getFriendlyMediaStatusLabel } from '../../utils/mediaStatus';
import {
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Heart,
  Maximize2,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';

const ACTION_STATUS_OPTIONS: { id: NonNullable<Post['actionStatus']>; label: string }[] = [
  { id: 'none', label: 'No status' },
  { id: 'to_try', label: 'To try' },
  { id: 'tried', label: 'Tried' },
  { id: 'reference', label: 'Reference' },
  { id: 'archived', label: 'Archived' },
];

interface PostInspectorDrawerProps {
  post: Post | null;
  collections: Collection[];
  onClose: () => void;
  onExpandLightbox: () => void;
  onUpdatePost: (updated: Post) => void;
  onDeletePost?: (id: string) => void;
  onSelectCreator?: (username: string) => void;
  onRetryMedia: (post: Post) => void;
  onTagClick?: (tag: string) => void;
  highlightQuery?: string;
  onPrevPost?: () => void;
  onNextPost?: () => void;
  postPositionLabel?: string;
  relatedPosts?: Post[];
  onSelectRelatedPost?: (post: Post) => void;
  onNotify?: (message: string) => void;
}

export const PostInspectorDrawer: React.FC<PostInspectorDrawerProps> = ({
  post,
  collections,
  onClose,
  onExpandLightbox,
  onUpdatePost,
  onDeletePost,
  onSelectCreator,
  onRetryMedia,
  onTagClick,
  highlightQuery,
  onPrevPost,
  onNextPost,
  postPositionLabel,
  relatedPosts = [],
  onSelectRelatedPost,
  onNotify,
}) => {
  const [activeSlide, setActiveSlide] = useState(0);
  const [editingNote, setEditingNote] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');
  const [showColPicker, setShowColPicker] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [cachedVideoUrl, setCachedVideoUrl] = useState<string | null>(null);
  const noteInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setActiveSlide(0);
    setEditingNote(false);
    setShowColPicker(false);
    setNotesDraft(post?.notes || '');
    setTagInput('');
  }, [post?.id]);

  useEffect(() => {
    let active = true;
    let url: string | null = null;
    if (!post || !isPostVideo(post) || !post.hasVideoCache) {
      setCachedVideoUrl(null);
      return;
    }
    localDb
      .getMediaBlob(post.id)
      .then(entry => {
        if (!active) return;
        if (entry && entry.mediaKind === 'video') {
          url = URL.createObjectURL(entry.blob);
          setCachedVideoUrl(url);
        } else {
          setCachedVideoUrl(null);
        }
      })
      .catch(() => {
        if (active) setCachedVideoUrl(null);
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [post?.id, post?.hasVideoCache]);

  // Keyboard triage shortcuts (J/K, F, E, Esc)
  useEffect(() => {
    if (!post) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (e.key === 'Escape') {
        if (editingNote) {
          setEditingNote(false);
        } else {
          onClose();
        }
        return;
      }
      if (inInput) return;
      if (e.key === 'j' || e.key === 'J') {
        onNextPost?.();
      } else if (e.key === 'k' || e.key === 'K') {
        onPrevPost?.();
      } else if (e.key === 'f' || e.key === 'F') {
        onUpdatePost({ ...post, isFavorite: !post.isFavorite });
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        setEditingNote(true);
        window.setTimeout(() => noteInputRef.current?.focus(), 20);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [post, editingNote, onClose, onNextPost, onPrevPost, onUpdatePost]);

  const slides = useMemo(() => {
    if (!post) return [];
    const primaryUrl = getPostDisplayUrl(post);
    const extra = (post.additionalSlides || []).filter(s => Boolean(s?.url));
    if (extra.length > 1) {
      return extra.map((s, idx) => ({
        url: s.url,
        type: s.type,
        cacheKey: idx === 0 ? post.id : `${post.id}__slide_${idx}`,
      }));
    }
    if (primaryUrl) {
      return [
        { url: primaryUrl, type: isPostVideo(post) ? 'video' : 'image', cacheKey: post.id },
        ...extra
          .filter(s => s.url !== primaryUrl)
          .map((s, idx) => ({ url: s.url, type: s.type, cacheKey: `${post.id}__slide_${idx + 1}` })),
      ];
    }
    return [];
  }, [post]);

  if (!post) return null;

  const isCarousel = isPostCarousel(post) && slides.length > 1;
  const safeSlide = Math.min(activeSlide, Math.max(0, slides.length - 1));
  const currentSlide = slides[safeSlide];
  const isVideo = isPostVideo(post);
  const creatorHandle = (post.creatorUsername || 'instagram').replace(/^@/, '');
  const creatorInitial = creatorHandle.slice(0, 1).toUpperCase();

  const handleToggleCollection = (colId: string) => {
    const exists = post.collectionIds.includes(colId);
    const next = exists
      ? post.collectionIds.filter(id => id !== colId)
      : [...post.collectionIds, colId];
    onUpdatePost({ ...post, collectionIds: next });
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = tagInput.replace(/^#+/, '').trim().toLowerCase();
    if (!cleaned) return;
    if (!post.tags.includes(cleaned)) {
      onUpdatePost({ ...post, tags: [...post.tags, cleaned] });
    }
    setTagInput('');
  };

  const handleRemoveTag = (tag: string) => {
    onUpdatePost({ ...post, tags: post.tags.filter(t => t !== tag) });
  };

  const handleSaveNote = () => {
    const trimmed = notesDraft.trim();
    if (trimmed !== (post.notes || '').trim()) {
      onUpdatePost({ ...post, notes: trimmed });
      onNotify?.('Note saved');
    }
    setEditingNote(false);
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(formatPostAsMarkdown(post, collections));
      onNotify?.('Copied as Markdown');
    } catch {
      onNotify?.('Could not copy to clipboard');
    }
  };

  const handleTogglePin = async () => {
    const next = !post.pinnedMedia;
    await localDb.setMediaPinned(post.id, next);
    onUpdatePost({ ...post, pinnedMedia: next });
    onNotify?.(next ? 'Pinned for offline' : 'Unpinned offline media');
  };

  const handleDownload = async () => {
    let url = cachedVideoUrl;
    let shouldRevoke = false;
    if (!url) {
      const entry = await localDb.getMediaBlob(post.id);
      if (!entry) {
        onNotify?.('No offline file cached yet');
        return;
      }
      url = URL.createObjectURL(entry.blob);
      shouldRevoke = true;
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = `${creatorHandle}-${post.shortcode || post.id}.${isVideo && cachedVideoUrl ? 'mp4' : 'jpg'}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    if (shouldRevoke) {
      window.setTimeout(() => URL.revokeObjectURL(url!), 1000);
    }
  };

  const savedDateLabel = post.originalTimestamp
    ? new Date(post.originalTimestamp < 1e12 ? post.originalTimestamp * 1000 : post.originalTimestamp).toLocaleDateString(
        undefined,
        { month: 'short', day: 'numeric', year: 'numeric' }
      )
    : new Date(post.importedAt || post.createdAt).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });

  return (
    <aside
      aria-label="Post inspector"
      className="hidden lg:flex flex-col fixed top-0 right-0 bottom-0 z-30 w-[390px] xl:w-[420px] ios-glass animate-inspector-in"
      style={{
        borderTop: 'none',
        borderRight: 'none',
        borderBottom: 'none',
        borderLeft: '1px solid var(--ios-separator)',
      }}
    >
      {/* Inspector Header */}
      <div
        className="h-[54px] px-4 flex items-center justify-between gap-2 shrink-0 border-b"
        style={{ borderColor: 'var(--ios-separator)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => onSelectCreator?.(creatorHandle)}
            className="flex items-center gap-2 min-w-0 text-left hover:opacity-80 transition-opacity"
          >
            <span className="ig-avatar-ring w-7 h-7 shrink-0">
              <span className="ig-avatar-inner text-[11px] font-bold">{creatorInitial}</span>
            </span>
            <span className="min-w-0">
              <span
                className="block text-[13px] font-semibold truncate"
                style={{ color: 'var(--ios-label)' }}
              >
                @{creatorHandle}
              </span>
              {postPositionLabel && (
                <span
                  className="block text-[11px] font-mono tabular-nums"
                  style={{ color: 'var(--ios-tertiary-label)' }}
                >
                  {postPositionLabel}
                </span>
              )}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {onPrevPost && (
            <button
              type="button"
              onClick={onPrevPost}
              aria-label="Previous post (K)"
              title="Previous post (K)"
              className="w-8 h-8 rounded-[9px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
              style={{ color: 'var(--ios-secondary-label)' }}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
          {onNextPost && (
            <button
              type="button"
              onClick={onNextPost}
              aria-label="Next post (J)"
              title="Next post (J)"
              className="w-8 h-8 rounded-[9px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
              style={{ color: 'var(--ios-secondary-label)' }}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onExpandLightbox}
            aria-label="Expand to full-screen viewer"
            title="Expand viewer"
            className="w-8 h-8 rounded-[9px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            title="Close (Esc)"
            className="w-8 h-8 rounded-[9px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {/* Media Preview Stage */}
        <div
          className="relative rounded-[14px] overflow-hidden aspect-[4/5] bg-black/90 group cursor-zoom-in"
          onDoubleClick={onExpandLightbox}
        >
          {isVideo && cachedVideoUrl && safeSlide === 0 ? (
            <video
              src={cachedVideoUrl}
              controls
              playsInline
              className="w-full h-full object-contain bg-black"
            />
          ) : currentSlide ? (
            <div
              role="button"
              tabIndex={0}
              aria-label="Expand image in full-screen viewer"
              className="w-full h-full focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
              onClick={onExpandLightbox}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onExpandLightbox();
                }
              }}
            >
              <InstagramImage
                src={currentSlide.url}
                alt={post.caption || `Post by @${creatorHandle}`}
                postId={currentSlide.cacheKey}
                shortcode={post.shortcode}
                mediaStatus={post.mediaStatus}
                className="w-full h-full object-cover"
              />
            </div>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center text-white/60 gap-2 text-xs">
              {isVideo && <Play className="w-6 h-6" />}
              <span>{getFriendlyMediaStatusLabel(post.mediaStatus)}</span>
            </div>
          )}

          {isCarousel && (
            <>
              <button
                type="button"
                aria-label="Previous slide"
                onClick={e => {
                  e.stopPropagation();
                  setActiveSlide(s => (s - 1 + slides.length) % slides.length);
                }}
                className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/55 backdrop-blur-sm text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Next slide"
                onClick={e => {
                  e.stopPropagation();
                  setActiveSlide(s => (s + 1) % slides.length);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/55 backdrop-blur-sm text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-sm text-white text-[11px] font-mono tabular-nums">
                {safeSlide + 1} / {slides.length}
              </div>
            </>
          )}
        </div>

        {/* Filmstrip Thumbnails */}
        {isCarousel && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {slides.map((s, idx) => (
              <button
                key={s.cacheKey}
                type="button"
                onClick={() => setActiveSlide(idx)}
                className={`w-11 h-11 rounded-[8px] overflow-hidden shrink-0 transition-opacity ${
                  idx === safeSlide ? 'ring-2 opacity-100' : 'opacity-55 hover:opacity-85'
                }`}
                style={{ '--tw-ring-color': 'var(--ios-blue)' } as React.CSSProperties}
                aria-label={`Slide ${idx + 1}`}
              >
                <InstagramImage
                  src={s.url}
                  alt=""
                  postId={s.cacheKey}
                  preferThumb
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>
        )}

        {/* Quick Actions Row */}
        <div
          className="flex items-center justify-between gap-1 pb-3 border-b"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onUpdatePost({ ...post, isFavorite: !post.isFavorite })}
              aria-label={post.isFavorite ? 'Remove favorite' : 'Favorite post'}
              title="Favorite (F)"
              className="w-9 h-9 rounded-[10px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
              style={{ color: post.isFavorite ? 'var(--ios-red)' : 'var(--ios-label)' }}
            >
              <Heart className={`w-[18px] h-[18px] ${post.isFavorite ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => void handleTogglePin()}
              aria-label={post.pinnedMedia ? 'Unpin offline' : 'Pin offline'}
              title={post.pinnedMedia ? 'Pinned offline' : 'Pin offline'}
              className="w-9 h-9 rounded-[10px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
              style={{ color: post.pinnedMedia ? 'var(--ios-blue)' : 'var(--ios-label)' }}
            >
              <Pin className={`w-[17px] h-[17px] ${post.pinnedMedia ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => void handleCopyMarkdown()}
              aria-label="Copy as Markdown"
              title="Copy Markdown"
              className="w-9 h-9 rounded-[10px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
              style={{ color: 'var(--ios-label)' }}
            >
              <Copy className="w-[16px] h-[16px]" />
            </button>
            <button
              type="button"
              onClick={() => void handleDownload()}
              aria-label="Download offline media"
              title="Download media"
              className="w-9 h-9 rounded-[10px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
              style={{ color: 'var(--ios-label)' }}
            >
              <Download className="w-[17px] h-[17px]" />
            </button>
            <button
              type="button"
              onClick={() => onRetryMedia(post)}
              aria-label="Refresh media preview"
              title="Refresh preview"
              className="w-9 h-9 rounded-[10px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
              style={{ color: 'var(--ios-label)' }}
            >
              <RefreshCw className="w-[16px] h-[16px]" />
            </button>
          </div>

          <div className="flex items-center gap-1">
            {isSafeHttpUrl(post.postUrl) && (
              <a
                href={post.postUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open on Instagram"
                title="Open on Instagram"
                className="w-9 h-9 rounded-[10px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
                style={{ color: 'var(--ios-label)' }}
              >
                <ExternalLink className="w-[16px] h-[16px]" />
              </a>
            )}
            {onDeletePost && (
              <button
                type="button"
                onClick={() => onDeletePost(post.id)}
                aria-label="Delete post"
                title="Delete post"
                className="w-9 h-9 rounded-[10px] flex items-center justify-center hover:bg-[var(--ios-red-tint)] transition-colors"
                style={{ color: 'var(--ios-red)' }}
              >
                <Trash2 className="w-[16px] h-[16px]" />
              </button>
            )}
          </div>
        </div>

        {/* Status & Meta */}
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span style={{ color: 'var(--ios-tertiary-label)' }}>
            {savedDateLabel} · {getFriendlyMediaStatusLabel(post.mediaStatus)}
          </span>
          <select
            aria-label="Action status"
            value={post.actionStatus || 'none'}
            onChange={e =>
              onUpdatePost({
                ...post,
                actionStatus: e.target.value as NonNullable<Post['actionStatus']>,
              })
            }
            className="ios-input rounded-[8px] px-2.5 py-1 text-[12px] font-medium focus:outline-none cursor-pointer"
          >
            {ACTION_STATUS_OPTIONS.map(opt => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* Caption */}
        {post.caption && (
          <div className="text-[13.5px] leading-relaxed whitespace-pre-wrap break-words" style={{ color: 'var(--ios-label)' }}>
            <HighlightedText text={post.caption} query={highlightQuery || ''} />
          </div>
        )}

        {/* Collections */}
        <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--ios-separator)' }}>
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold" style={{ color: 'var(--ios-secondary-label)' }}>
              Collections
            </span>
            <button
              type="button"
              aria-expanded={showColPicker}
              onClick={() => setShowColPicker(v => !v)}
              className="text-[12px] font-semibold flex items-center gap-1 hover:opacity-80"
              style={{ color: 'var(--ios-blue)' }}
            >
              <Bookmark className="w-3.5 h-3.5" />
              <span>{showColPicker ? 'Done' : 'Edit'}</span>
            </button>
          </div>
          {post.collectionIds.length > 0 && !showColPicker && (
            <div className="text-[12.5px]" style={{ color: 'var(--ios-label)' }}>
              {post.collectionIds
                .map(id => collections.find(c => c.id === id)?.name)
                .filter(Boolean)
                .join(' · ')}
            </div>
          )}
          {post.collectionIds.length === 0 && !showColPicker && (
            <div className="text-[12px]" style={{ color: 'var(--ios-tertiary-label)' }}>
              Unsorted
            </div>
          )}
          {showColPicker && (
            <div className="max-h-44 overflow-y-auto rounded-[12px] border divide-y" style={{ borderColor: 'var(--ios-separator)' }}>
              {collections.length === 0 ? (
                <div className="px-3 py-3 text-xs text-center" style={{ color: 'var(--ios-tertiary-label)' }}>
                  No collections created yet.
                </div>
              ) : (
                collections.map(col => {
                  const active = post.collectionIds.includes(col.id);
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => handleToggleCollection(col.id)}
                      className="w-full px-3 py-2 text-left text-[12.5px] flex items-center justify-between hover:bg-[var(--ios-fill)] transition-colors"
                      style={{ color: 'var(--ios-label)' }}
                    >
                      <span className="truncate">{col.name}</span>
                      {active && <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ios-blue)' }} />}
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Tags */}
        <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--ios-separator)' }}>
          <span className="block text-[12px] font-semibold" style={{ color: 'var(--ios-secondary-label)' }}>
            Tags
          </span>
          {post.tags.length > 0 && (
            <div className="flex flex-wrap gap-x-2.5 gap-y-1">
              {post.tags.map(tag => (
                <span key={tag} className="inline-flex items-center gap-1 text-[12.5px]">
                  <button
                    type="button"
                    onClick={() => onTagClick?.(tag)}
                    className="font-medium hover:underline"
                    style={{ color: 'var(--ios-blue)' }}
                  >
                    #{tag}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    aria-label={`Remove tag ${tag}`}
                    className="opacity-50 hover:opacity-100"
                    style={{ color: 'var(--ios-tertiary-label)' }}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <form onSubmit={handleAddTag} className="flex items-center gap-1.5">
            <input
              type="text"
              aria-label="New tag name"
              value={tagInput}
              onChange={e => setTagInput(e.target.value)}
              placeholder="Add tag…"
              className="ios-input flex-1 rounded-[9px] px-2.5 py-1.5 text-[12.5px] min-h-[34px]"
            />
            <button
              type="submit"
              className="ios-btn-secondary w-9 h-[34px] rounded-[9px] flex items-center justify-center shrink-0"
              aria-label="Add tag"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>

        {/* Notes (Markdown preview + click-to-edit) */}
        <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--ios-separator)' }}>
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold" style={{ color: 'var(--ios-secondary-label)' }}>
              Notes
            </span>
            {!editingNote && (
              <button
                type="button"
                onClick={() => {
                  setEditingNote(true);
                  window.setTimeout(() => noteInputRef.current?.focus(), 20);
                }}
                className="text-[12px] font-semibold hover:opacity-80"
                style={{ color: 'var(--ios-blue)' }}
              >
                {post.notes ? 'Edit' : 'Add'}
              </button>
            )}
          </div>
          {editingNote ? (
            <div className="space-y-2">
              <textarea
                ref={noteInputRef}
                value={notesDraft}
                onChange={e => setNotesDraft(e.target.value)}
                onBlur={handleSaveNote}
                rows={4}
                placeholder="Supports **bold**, `code`, - bullets, and - [ ] tasks…"
                className="ios-input w-full rounded-[10px] p-2.5 text-[13px] resize-y focus:outline-none"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onMouseDown={e => {
                    e.preventDefault();
                    setNotesDraft(post.notes || '');
                    setEditingNote(false);
                  }}
                  className="ios-btn-secondary px-3 py-1.5 rounded-[8px] text-[12px] font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onMouseDown={e => {
                    e.preventDefault();
                    handleSaveNote();
                  }}
                  className="ios-btn-primary px-3 py-1.5 rounded-[8px] text-[12px] font-semibold"
                >
                  Save
                </button>
              </div>
            </div>
          ) : post.notes ? (
            <div
              role="button"
              tabIndex={0}
              aria-label="Edit personal note"
              onClick={() => {
                setEditingNote(true);
                window.setTimeout(() => noteInputRef.current?.focus(), 20);
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setEditingNote(true);
                  window.setTimeout(() => noteInputRef.current?.focus(), 20);
                }
              }}
              className="rounded-[10px] p-2.5 cursor-text hover:bg-[var(--ios-fill-secondary)] transition-colors text-[13px]"
            >
              <MarkdownNote text={post.notes} />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditingNote(true);
                window.setTimeout(() => noteInputRef.current?.focus(), 20);
              }}
              className="text-[12px] hover:underline"
              style={{ color: 'var(--ios-tertiary-label)' }}
            >
              Press E or click to jot down a note…
            </button>
          )}
        </div>

        {/* Related Posts */}
        {relatedPosts.length > 0 && (
          <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--ios-separator)' }}>
            <span className="block text-[12px] font-semibold" style={{ color: 'var(--ios-secondary-label)' }}>
              More like this
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {relatedPosts.slice(0, 6).map(rel => (
                <button
                  key={rel.id}
                  type="button"
                  aria-label={`Open related post by @${(rel.creatorUsername || 'instagram').replace(/^@/, '')}`}
                  onClick={() => onSelectRelatedPost?.(rel)}
                  className="aspect-[4/5] rounded-[8px] overflow-hidden bg-black/5 hover:opacity-85 transition-opacity"
                >
                  <InstagramImage
                    src={getPostDisplayUrl(rel)}
                    alt={rel.caption || ''}
                    postId={rel.id}
                    shortcode={rel.shortcode}
                    preferThumb
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
