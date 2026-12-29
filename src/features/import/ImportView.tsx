import React, { useState, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ImportJob, ImportHistoryEntry, Post, Collection, MediaJob } from '../../types';
import { bulkImporter, ImportProgressSnapshot } from '../../import/bulkImporter';
import { mediaPipeline, MediaQueueSnapshot } from '../../media/mediaPipeline';
import { localDb } from '../../storage/indexedDbStore';
import { EASE_SMOOTH, SPRING_BOUNCE, SPRING_SNAPPY } from '../../utils/motion';
import { AnimatedNumber } from '../../components/ui/AnimatedNumber';
import {
  canonicalizeInstagramUrl,
  extractHashtags,
  extractInstagramUrlsFromText,
  formatBytes,
  isPlaceholderInstagramMediaUrl,
  isSafeHttpUrl,
} from '../../utils/instagram';
import { IosSegmentedControl } from '../../components/ios/IosSegmentedControl';
import {
  UploadCloud,
  FileArchive,
  Pause,
  Play,
  XCircle,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Trash2,
  Link2,
  History,
  Bookmark,
  Copy,
  Check,
  FolderOpen,
} from 'lucide-react';

const BOOKMARKLET_SNIPPET = `javascript:(()=>{const toast=(msg,bg='#111318')=>{const el=document.createElement('div');el.textContent=msg;el.style.cssText='position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:999999;background:'+bg+';color:#fff;padding:10px 18px;border-radius:999px;font:600 13px -apple-system,sans-serif;box-shadow:0 12px 32px rgba(0,0,0,.35)';document.body.appendChild(el);setTimeout(()=>el.remove(),2800);};try{const seen=new Set();const out=[];const add=(url,img,alt)=>{if(!url||seen.has(url))return;seen.add(url);const m={url:url.split('?')[0],caption:alt||''};if(img&&/^https:/.test(img)&&!/rsrc\\.php/.test(img)){m.thumbnailUrl=img;m.mediaUrl=img;}out.push(m);};const ogImg=document.querySelector('meta[property="og:image"]')?.content;const ogDesc=document.querySelector('meta[property="og:description"]')?.content;const cur=location.href;if(/\\/(p|reel|reels|tv)\\//.test(cur)){const imgs=[...document.querySelectorAll('article img')].map(i=>i.src).filter(s=>s&&/^https:/.test(s)&&!/rsrc\\.php/.test(s)&&!/150x150/.test(s));const vids=[...document.querySelectorAll('article video')].map(v=>v.currentSrc||v.src).filter(Boolean);const uniqueImgs=[...new Set(imgs)];const h=document.querySelector('header a[href^="/"]')?.textContent?.trim();const item={url:cur.split('?')[0],caption:ogDesc||'',authorName:h||''};if(uniqueImgs.length>1){item.mediaType='carousel';item.thumbnailUrl=uniqueImgs[0];item.mediaUrl=uniqueImgs[0];item.slides=uniqueImgs.map(u=>({url:u,type:'image'}));}else if(vids[0]){item.mediaType='video';item.mediaUrl=vids[0];item.thumbnailUrl=uniqueImgs[0]||ogImg||'';}else{item.mediaUrl=uniqueImgs[0]||ogImg||'';item.thumbnailUrl=uniqueImgs[0]||ogImg||'';}out.push(item);}else{document.querySelectorAll('a[href*="/p/"],a[href*="/reel/"]').forEach(a=>{const img=a.querySelector('img');add(a.href,img?.src,img?.alt);});}const json=JSON.stringify(out,null,2);navigator.clipboard.writeText(json).then(()=>toast('Copied '+out.length+' item(s) for Instasorter')).catch(()=>toast('Clipboard blocked — copy from console','#b45309'));}catch(e){toast('Bookmarklet error: '+e.message,'#cf222e');}})();`;

interface BookmarkletItem {
  url?: string;
  caption?: string;
  authorName?: string;
  authorFullName?: string;
  mediaUrl?: string;
  thumbnailUrl?: string;
  mediaType?: 'image' | 'video' | 'carousel';
  slides?: { url: string; type?: 'image' | 'video' }[];
}

type ImportTab = 'upload' | 'paste' | 'tools';

interface ImportViewProps {
  importProgress: ImportProgressSnapshot | null;
  mediaSnapshot: MediaQueueSnapshot;
  incompleteCheckpoints: ImportJob[];
  historyEntries?: ImportHistoryEntry[];
  onRefreshHistory?: () => void;
  onImportCompleted: (result: {
    posts: Post[];
    updatedPosts?: Post[];
    collections: Collection[];
    jobs: MediaJob[];
  }) => void;
  onAddSingleOrBatchUrls: (urls: string[]) => void;
  onCheckpointChanged: () => void;
  onNavigateToLibrary: () => void;
  onNavigateToMediaQueue: () => void;
}

export const ImportView: React.FC<ImportViewProps> = ({
  importProgress,
  mediaSnapshot,
  incompleteCheckpoints,
  historyEntries = [],
  onRefreshHistory,
  onImportCompleted,
  onAddSingleOrBatchUrls,
  onCheckpointChanged,
  onNavigateToLibrary,
  onNavigateToMediaQueue,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [activeTab, setActiveTab] = useState<ImportTab>('upload');
  const [isDragging, setIsDragging] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [addedNotice, setAddedNotice] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [copiedBookmarklet, setCopiedBookmarklet] = useState(false);
  const [matchingFolder, setMatchingFolder] = useState(false);

  const showNotice = (msg: string) => {
    setAddedNotice(msg);
    setTimeout(() => setAddedNotice(null), 5000);
  };

  const handleFileSelected = async (file: File) => {
    setImportError(null);
    try {
      const res = await bulkImporter.importFile(file);
      onImportCompleted({
        posts: res.createdPosts,
        updatedPosts: res.updatedPosts,
        collections: res.createdCollections,
        jobs: res.createdJobs,
      });
      onCheckpointChanged();
    } catch (err: any) {
      setImportError(err?.message || 'Could not read that file. Please try an Instagram ZIP or JSON export.');
      onCheckpointChanged();
    }
  };

  const handleResumeCheckpoint = async (jobId: string) => {
    setImportError(null);
    try {
      const res = await bulkImporter.resumeCheckpoint(jobId);
      onImportCompleted({
        posts: res.createdPosts,
        updatedPosts: res.updatedPosts,
        collections: res.createdCollections,
        jobs: res.createdJobs,
      });
      onCheckpointChanged();
    } catch (err: any) {
      setImportError(err?.message || 'Could not resume this import.');
    }
  };

  const handleDiscardCheckpoint = async (jobId: string) => {
    await bulkImporter.discardCheckpoint(jobId);
    onCheckpointChanged();
  };

  const handleBookmarkletJson = async (raw: string): Promise<boolean> => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return false;
    }
    const items: BookmarkletItem[] = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && 'url' in (parsed as Record<string, unknown>)
      ? [parsed as BookmarkletItem]
      : [];
    if (items.length === 0) return false;

    const now = Date.now();
    const newPosts: Post[] = [];
    const newJobs: MediaJob[] = [];
    const existingAll = await (await localDb.getDb()).getAll('bookmarks');
    const existingShortcodes = new Set(existingAll.map(b => b.shortcode || b.id));

    for (const item of items) {
      if (!item?.url || typeof item.url !== 'string') continue;
      const canon = canonicalizeInstagramUrl(item.url);
      if (!canon) continue;
      const { canonicalUrl, shortcode: sc, isReel } = canon;
      if (existingShortcodes.has(sc)) continue;
      existingShortcodes.add(sc);

      const safeThumb =
        item.thumbnailUrl && isSafeHttpUrl(item.thumbnailUrl) && !isPlaceholderInstagramMediaUrl(item.thumbnailUrl)
          ? item.thumbnailUrl
          : '';
      const safeMedia =
        item.mediaUrl && isSafeHttpUrl(item.mediaUrl) && !isPlaceholderInstagramMediaUrl(item.mediaUrl)
          ? item.mediaUrl
          : safeThumb;
      const safeSlides = (item.slides || [])
        .filter(s => s?.url && isSafeHttpUrl(s.url) && !isPlaceholderInstagramMediaUrl(s.url))
        .map(s => ({ url: s.url, type: (s.type === 'video' ? 'video' : 'image') as 'image' | 'video' }));

      const mediaType: Post['mediaType'] =
        safeSlides.length > 1 ? 'carousel' : item.mediaType || (isReel ? 'video' : 'image');

      const postId = `bm_${sc}_${Math.random().toString(36).slice(2, 6)}`;
      const caption = typeof item.caption === 'string' ? item.caption.trim() : '';
      const tags = caption ? extractHashtags(caption) : ['imported'];
      const author = (item.authorName || 'instagram').replace(/^@/, '') || 'instagram';

      const post: Post = {
        id: postId,
        instagramPostId: sc,
        canonicalUrl,
        shortcode: sc,
        postUrl: canonicalUrl,
        creatorUsername: author,
        creatorFullName: typeof item.authorFullName === 'string' ? item.authorFullName : undefined,
        caption,
        thumbnailUrl: safeThumb || undefined,
        mediaUrl: safeMedia || undefined,
        mediaType,
        isReel: isReel || mediaType === 'video',
        additionalSlides: safeSlides.length > 1 ? safeSlides : undefined,
        mediaRefs: safeMedia
          ? [{ url: safeMedia, type: mediaType === 'video' ? 'video' : 'image' }]
          : [],
        collectionIds: [],
        tags: tags.length > 0 ? tags : ['imported'],
        createdAt: now,
        importedAt: now,
        lastAccessedAt: now,
        bookmarkStatus: 'imported',
        mediaStatus: 'pending',
        thumbnailStatus: 'queued',
      };
      newPosts.push(post);

      const candidateUrls = [safeMedia, safeThumb, ...safeSlides.map(s => s.url)].filter(Boolean);
      newJobs.push({
        postId,
        shortcode: sc,
        postUrl: canonicalUrl,
        candidateUrls: Array.from(new Set(candidateUrls)),
        mediaType,
        priority: 1,
        status: 'pending',
        retryCount: 0,
        nextRetryAt: 0,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (newPosts.length === 0) {
      showNotice('All posts in that bookmarklet JSON are already in your library.');
      return true;
    }

    await localDb.bulkPutBookmarks(newPosts);
    onImportCompleted({ posts: newPosts, collections: [], jobs: newJobs });
    showNotice(
      `Imported ${newPosts.length} ${newPosts.length === 1 ? 'post' : 'posts'} from bookmarklet JSON.`
    );
    return true;
  };

  const handlePasteUrlsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportError(null);
    const trimmed = urlInput.trim();
    if (!trimmed) return;

    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      const handled = await handleBookmarkletJson(trimmed);
      if (handled) {
        setUrlInput('');
        return;
      }
      setImportError('That looks like JSON, but no valid Instagram post entries were found.');
      return;
    }

    const extracted = extractInstagramUrlsFromText(trimmed);
    const lines =
      extracted.length > 0
        ? extracted
        : trimmed
            .split(/[\n,;]+/)
            .map(s => s.trim())
            .filter(s => s.includes('instagram.com'));

    if (lines.length === 0) {
      setImportError('No Instagram post, reel, or share links were found in that text.');
      return;
    }
    onAddSingleOrBatchUrls(lines);
    setUrlInput('');
    showNotice(
      `Added ${lines.length} ${lines.length === 1 ? 'link' : 'links'} — previews are saving in the background.`
    );
  };

  const handleCopyBookmarklet = async () => {
    try {
      await navigator.clipboard.writeText(BOOKMARKLET_SNIPPET);
      setCopiedBookmarklet(true);
      setTimeout(() => setCopiedBookmarklet(false), 2500);
    } catch {
      setImportError('Could not copy automatically — please copy the code manually.');
    }
  };

  const handleMatchLocalFolder = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setMatchingFolder(true);
    setImportError(null);
    try {
      const db = await localDb.getDb();
      const bookmarks = await db.getAll('bookmarks');
      const byCode = new Map<string, Post>();
      for (const bm of bookmarks) {
        if (bm.shortcode && bm.shortcode.length >= 6) {
          byCode.set(bm.shortcode, bm);
        }
        byCode.set(bm.id, bm);
      }

      let matched = 0;
      const settings = await localDb.getSettings();
      for (const file of Array.from(files)) {
        const isImg = file.type.startsWith('image/') || /\.(jpe?g|png|webp|avif|gif)$/i.test(file.name);
        const isVid = file.type.startsWith('video/') || /\.(mp4|mov|webm)$/i.test(file.name);
        if (!isImg && !isVid) continue;

        let target: Post | undefined;
        for (const [key, bm] of byCode.entries()) {
          if (key.length >= 6 && file.name.includes(key)) {
            target = bm;
            break;
          }
        }
        if (!target) continue;

        if (isImg) {
          let dims: { width: number; height: number } | undefined;
          try {
            if (typeof createImageBitmap === 'function') {
              const bm = await createImageBitmap(file);
              dims = { width: bm.width, height: bm.height };
              bm.close?.();
            }
          } catch {
            // ignore
          }
          await localDb.setCustomCoverBlob(target.id, file, dims);
          mediaPipeline.notifyCustomCoverSaved(target.id, file.size, file.type || 'image/jpeg', dims);
        } else {
          await localDb.putMediaBlob(
            {
              postId: target.id,
              blob: file,
              mimeType: file.type || 'video/mp4',
              mediaKind: 'video',
              byteSize: file.size,
              lastAccessedAt: Date.now(),
              createdAt: Date.now(),
              pinned: true,
            },
            settings.maxCacheBytes,
            settings.preferredMediaBackend
          );
          target.mediaStatus = 'cached';
          target.thumbnailStatus = 'loaded';
          target.hasVideoCache = true;
          target.pinnedMedia = true;
          target.mediaSizeBytes = file.size;
          await db.put('bookmarks', target);
          mediaPipeline.notifyCustomCoverSaved(target.id, file.size, file.type || 'video/mp4');
        }
        matched++;
      }

      showNotice(
        matched > 0
          ? `Matched and saved ${matched} local ${matched === 1 ? 'file' : 'files'} to your library.`
          : 'No filenames matched any saved post shortcodes in that folder.'
      );
    } catch (err: any) {
      setImportError(err?.message || 'Could not scan that folder.');
    } finally {
      setMatchingFolder(false);
    }
  };

  const isRunning =
    importProgress && (importProgress.status === 'parsing' || importProgress.status === 'importing');

  return (
    <div className="space-y-4 w-full">
      {/* Single-Row Categorized Import Tabs */}
      <div className="flex items-center justify-between gap-3">
        <div className="overflow-x-auto no-scrollbar min-w-0">
          <IosSegmentedControl<ImportTab>
            value={activeTab}
            onChange={tab => {
              setActiveTab(tab);
              if (tab === 'tools' && onRefreshHistory) onRefreshHistory();
            }}
            compact
            ariaLabel="Import method"
            options={[
              { id: 'upload', label: 'Upload Export' },
              { id: 'paste', label: 'Paste Links' },
              { id: 'tools', label: 'Tools & History' },
            ]}
          />
        </div>
        <span className="hidden sm:inline text-xs whitespace-nowrap shrink-0" style={{ color: 'var(--ios-tertiary-label)' }}>
          Stored privately on this device
        </span>
      </div>

      {/* Interrupted Import Banner (always visible if pending) */}
      {incompleteCheckpoints.length > 0 && !isRunning && (
        <div className="ios-grouped p-5 space-y-3" style={{ borderColor: 'var(--ios-orange)' }}>
          <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--ios-orange)' }}>
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Resume unfinished import</span>
          </div>
          {incompleteCheckpoints.map(cp => (
            <div
              key={cp.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t text-xs"
              style={{ borderColor: 'var(--ios-separator)' }}
            >
              <div className="space-y-0.5">
                <div className="font-semibold" style={{ color: 'var(--ios-label)' }}>
                  {cp.fileName}
                </div>
                <div className="tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                  {cp.processedCount.toLocaleString()} of {cp.totalDiscovered.toLocaleString()} processed
                  {cp.duplicateCount > 0 ? ` · ${cp.duplicateCount.toLocaleString()} already saved` : ''}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={() => void handleResumeCheckpoint(cp.id)}
                  className="ios-btn-primary px-4 py-2 min-h-[38px] rounded-[10px] font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Resume</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDiscardCheckpoint(cp.id)}
                  className="ios-btn-secondary px-4 py-2 min-h-[38px] rounded-[10px] font-medium flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Discard</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {importError && (
        <div
          className="rounded-[14px] p-3.5 text-xs flex items-start gap-2.5 border"
          style={{
            backgroundColor: 'var(--ios-red-tint)',
            borderColor: 'var(--ios-red)',
            color: 'var(--ios-red)',
          }}
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{importError}</span>
        </div>
      )}

      {addedNotice && (
        <div
          className="rounded-[14px] p-3.5 text-xs font-medium flex items-center gap-2"
          style={{ backgroundColor: 'var(--ios-blue-tint)', color: 'var(--ios-blue)' }}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{addedNotice}</span>
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={activeTab}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={{ duration: 0.18, ease: EASE_SMOOTH }}
      >
      {/* Tab 1: Upload Export */}
      {activeTab === 'upload' && (
        <section className="space-y-4">
          <motion.div
            animate={{
              scale: isDragging ? 1.015 : 1,
            }}
            transition={SPRING_SNAPPY}
            onDragOver={e => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={e => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void handleFileSelected(file);
            }}
            onClick={() => fileInputRef.current?.click()}
            className="ios-card border-2 border-dashed rounded-[20px] p-8 sm:p-12 text-center cursor-pointer transition-colors"
            style={{
              backgroundColor: isDragging ? 'var(--ios-blue-tint)' : 'var(--ios-surface)',
              borderColor: isDragging ? 'var(--ios-blue)' : 'var(--ios-separator-strong)',
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.json,.txt,.csv"
              className="hidden"
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) void handleFileSelected(f);
                e.target.value = '';
              }}
            />
            <motion.div
              animate={{ y: isDragging ? -6 : 0, scale: isDragging ? 1.08 : 1 }}
              transition={SPRING_SNAPPY}
              className="inline-block mb-3"
            >
              <UploadCloud className="w-8 h-8 mx-auto" style={{ color: 'var(--ios-blue)' }} />
            </motion.div>
            <h2 className="ios-display text-[17px] font-bold" style={{ color: 'var(--ios-label)' }}>
              Drop your Instagram export
            </h2>
            <p className="text-[13px] mt-1.5 max-w-md mx-auto leading-relaxed" style={{ color: 'var(--ios-secondary-label)' }}>
              Supports saved posts, collections, or Instasorter backups in <span className="font-medium">.zip</span> or <span className="font-medium">.json</span> format.
            </p>
            <div className="ios-btn-primary mt-5 inline-flex items-center gap-2 px-5 py-2.5 min-h-[40px] rounded-[10px] text-[13px] font-semibold">
              <FileArchive className="w-4 h-4" />
              <span>Choose File</span>
            </div>
          </motion.div>

          <p className="px-1 text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
            Instagram Settings · Download your information · Select Saved (JSON)
          </p>

          {importProgress && (
            <div className="ios-grouped p-5 space-y-4">
              <div
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-4"
                style={{ borderColor: 'var(--ios-separator)' }}
              >
                <div>
                  <div className="flex items-center gap-2">
                    {importProgress.status === 'completed' ? (
                      <motion.span
                        initial={{ scale: 0.4, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={SPRING_BOUNCE}
                        className="inline-flex"
                      >
                        <CheckCircle2 className="w-4 h-4" style={{ color: 'var(--ios-green)' }} />
                      </motion.span>
                    ) : importProgress.status === 'failed' || importProgress.status === 'cancelled' ? (
                      <XCircle className="w-4 h-4" style={{ color: 'var(--ios-red)' }} />
                    ) : null}
                    <h3 className="text-sm font-bold" style={{ color: 'var(--ios-label)' }}>
                      {importProgress.fileName}
                    </h3>
                    <span className="text-xs font-mono tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                      {formatBytes(importProgress.fileSizeBytes)}
                    </span>
                  </div>
                  <p className="text-xs mt-1" style={{ color: 'var(--ios-secondary-label)' }}>
                    {importProgress.statusMessage}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {isRunning && (
                    <>
                      <button
                        type="button"
                        onClick={() => bulkImporter.pauseImport()}
                        className="ios-btn-secondary px-4 py-2 min-h-[38px] rounded-[10px] text-xs font-medium flex items-center gap-1.5"
                      >
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void bulkImporter.cancelImport()}
                        className="px-4 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5"
                        style={{ backgroundColor: 'var(--ios-red-tint)', color: 'var(--ios-red)' }}
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                    </>
                  )}
                  {importProgress.status === 'paused' && (
                    <button
                      type="button"
                      onClick={() => void handleResumeCheckpoint(importProgress.id)}
                      className="ios-btn-primary px-4 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Resume</span>
                    </button>
                  )}
                  {importProgress.status === 'completed' && (
                    <button
                      type="button"
                      onClick={onNavigateToLibrary}
                      className="ios-btn-primary px-4 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold"
                    >
                      View Library
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold" style={{ color: 'var(--ios-label)' }}>
                    Bookmarks imported
                  </span>
                  <span className="font-mono tabular-nums font-semibold" style={{ color: 'var(--ios-blue)' }}>
                    <AnimatedNumber
                      value={importProgress.percentComplete}
                      formatter={v => `${Math.round(v)}%`}
                      durationMs={260}
                    />
                    {importProgress.etaSeconds !== null ? ` · ~${importProgress.etaSeconds}s left` : ''}
                  </span>
                </div>
                <div className="ios-fill w-full h-1.5 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-[width] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] rounded-full ${
                      importProgress.status !== 'completed' && importProgress.status !== 'paused'
                        ? 'progress-sheen'
                        : ''
                    }`}
                    style={{ width: `${importProgress.percentComplete}%`, backgroundColor: 'var(--ios-blue)' }}
                  />
                </div>

                <div className="grid grid-cols-3 gap-4 pt-2 text-xs">
                  <div>
                    <div style={{ color: 'var(--ios-tertiary-label)' }}>Imported</div>
                    <div className="text-base font-bold font-mono tabular-nums" style={{ color: 'var(--ios-green)' }}>
                      {importProgress.importedCount.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--ios-tertiary-label)' }}>Already saved</div>
                    <div className="text-base font-bold font-mono tabular-nums" style={{ color: 'var(--ios-label)' }}>
                      {importProgress.duplicateCount.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--ios-tertiary-label)' }}>Skipped</div>
                    <div className="text-base font-bold font-mono tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                      {importProgress.failedCount.toLocaleString()}
                    </div>
                  </div>
                </div>
              </div>

              <div
                className="pt-3.5 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                style={{ borderColor: 'var(--ios-separator)' }}
              >
                <span className="tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                  Previews: {mediaSnapshot.cached.toLocaleString()} ready
                  {mediaSnapshot.pending + mediaSnapshot.downloading > 0
                    ? ` · ${(mediaSnapshot.pending + mediaSnapshot.downloading).toLocaleString()} saving`
                    : ''}
                </span>
                <button
                  type="button"
                  onClick={onNavigateToMediaQueue}
                  className="font-semibold self-start sm:self-auto hover:underline"
                  style={{ color: 'var(--ios-blue)' }}
                >
                  Open Downloads
                </button>
              </div>

              {importProgress.errors.length > 0 && (
                <div className="pt-2 border-t" style={{ borderColor: 'var(--ios-separator)' }}>
                  <button
                    type="button"
                    onClick={() => setShowErrors(!showErrors)}
                    className="text-xs hover:underline font-medium"
                    style={{ color: 'var(--ios-red)' }}
                  >
                    {showErrors ? 'Hide' : 'Show'} {importProgress.errors.length} skipped item details
                  </button>
                  {showErrors && (
                    <div
                      className="ios-fill mt-2 max-h-40 overflow-y-auto rounded-[12px] p-3 space-y-1 text-[11px] font-mono"
                      style={{ color: 'var(--ios-secondary-label)' }}
                    >
                      {importProgress.errors.slice(0, 50).map((err, idx) => (
                        <div key={idx}>
                          #{err.index} {err.sourcePath ? `[${err.sourcePath}] ` : ''}: {err.reason}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Paste Links or Bookmarklet JSON */}
      {activeTab === 'paste' && (
        <form onSubmit={e => void handlePasteUrlsSubmit(e)} className="ios-grouped p-5 space-y-3.5">
          <div className="flex items-center gap-2 text-[15px] font-bold" style={{ color: 'var(--ios-label)' }}>
            <Link2 className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />
            <span>Paste Links, Notes, or JSON</span>
          </div>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--ios-secondary-label)' }}>
            Paste Instagram post, reel, or <span className="font-mono">/share/</span> links — even mixed inside messages — or paste JSON copied from the companion bookmarklet.
          </p>
          <textarea
            value={urlInput}
            onChange={e => setUrlInput(e.target.value)}
            placeholder={'https://www.instagram.com/p/C1sGmM6vlgu/\nhttps://www.instagram.com/share/reel/...\nOr paste bookmarklet JSON [...]'}
            className="ios-input w-full h-36 rounded-[12px] p-3 text-xs font-mono focus:outline-none"
          />
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setActiveTab('tools')}
              className="text-xs font-medium hover:underline"
              style={{ color: 'var(--ios-secondary-label)' }}
            >
              Need the bookmarklet?
            </button>
            <button
              type="submit"
              disabled={!urlInput.trim()}
              className="ios-btn-primary px-5 py-2.5 min-h-[40px] rounded-[10px] text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
            >
              Add to Library
            </button>
          </div>
        </form>
      )}

      {/* Tab 3: Tools & History */}
      {activeTab === 'tools' && (
        <div className="space-y-4">
          {/* Local Folder Matcher */}
          <section className="ios-grouped p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--ios-label)' }}>
                <FolderOpen className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />
                <span>Match Local Media Folder</span>
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--ios-secondary-label)' }}>
                Attach downloaded images or videos whose filenames contain Instagram post shortcodes directly into offline storage.
              </p>
            </div>
            <input
              ref={folderInputRef}
              type="file"
              multiple
              // @ts-expect-error webkitdirectory is supported in Chromium/Safari
              webkitdirectory=""
              className="hidden"
              onChange={e => {
                void handleMatchLocalFolder(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={matchingFolder}
              onClick={() => folderInputRef.current?.click()}
              className="ios-btn-secondary px-4 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>{matchingFolder ? 'Scanning…' : 'Choose Folder'}</span>
            </button>
          </section>

          {/* Companion Bookmarklet */}
          <section className="ios-grouped p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--ios-label)' }}>
                <Bookmark className="w-4 h-4" style={{ color: 'var(--ios-blue)' }} />
                <span>Companion Bookmarklet</span>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyBookmarklet()}
                className="ios-btn-primary px-4 py-2 min-h-[36px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5 shrink-0"
              >
                {copiedBookmarklet ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedBookmarklet ? 'Copied' : 'Copy Code'}</span>
              </button>
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--ios-secondary-label)' }}>
              Save private or blocked posts without sharing your password. Save the copied code as a browser bookmark, click it while viewing Instagram, then paste the result under <strong>Paste Links</strong>.
            </p>
            <pre
              className="ios-fill rounded-[10px] p-3 text-[10px] font-mono overflow-x-auto whitespace-nowrap"
              style={{ color: 'var(--ios-tertiary-label)' }}
            >
              {BOOKMARKLET_SNIPPET}
            </pre>
          </section>

          {/* Recent Imports */}
          <section className="ios-grouped overflow-hidden">
            <div
              className="px-5 py-3.5 border-b flex items-center gap-2 text-sm font-bold"
              style={{ borderColor: 'var(--ios-separator)', color: 'var(--ios-label)' }}
            >
              <History className="w-4 h-4" style={{ color: 'var(--ios-secondary-label)' }} />
              <span>Recent Imports</span>
            </div>

            {historyEntries.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
                No import history yet.
              </div>
            ) : (
              <div className="divide-y" style={{ borderColor: 'var(--ios-separator)' }}>
                {historyEntries.slice(0, 15).map(entry => (
                  <div
                    key={entry.id}
                    className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                    style={{ borderColor: 'var(--ios-separator)' }}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-semibold truncate" style={{ color: 'var(--ios-label)' }}>
                        {entry.fileName}
                      </div>
                      <div className="tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                        {new Date(entry.startedAt).toLocaleDateString()} ·{' '}
                        {entry.importedCount.toLocaleString()} added
                        {entry.duplicateCount > 0 ? ` · ${entry.duplicateCount.toLocaleString()} skipped` : ''}
                      </div>
                    </div>
                    <span
                      className="font-medium capitalize shrink-0"
                      style={{
                        color:
                          entry.status === 'completed'
                            ? 'var(--ios-green)'
                            : entry.status === 'failed'
                            ? 'var(--ios-red)'
                            : 'var(--ios-secondary-label)',
                      }}
                    >
                      {entry.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
      </motion.div>
      </AnimatePresence>
    </div>
  );
};
