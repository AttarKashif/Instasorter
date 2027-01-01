import React, { useMemo, useState } from 'react';
import { X, GitMerge, AlertTriangle, Check, FolderArchive, ShieldCheck } from 'lucide-react';
import { BackupRestorePreview } from '../../utils/exportLibrary';
import { summarizeBackupManifest } from '../../utils/fullBackupArchive';
import { formatBytes } from '../../utils/instagram';

export type ConflictResolution = 'merge' | 'local' | 'incoming';

export interface BackupRestoreOptions {
  verifyIntegrity?: boolean;
  restoreMissingMedia?: boolean;
}

interface BackupDiffModalProps {
  preview: BackupRestorePreview | null;
  sourceLabel?: string;
  onClose: () => void;
  onApply: (
    preview: BackupRestorePreview,
    mode: 'merge' | 'replace',
    resolutions: Record<string, ConflictResolution>,
    options?: BackupRestoreOptions
  ) => Promise<void>;
}

export const BackupDiffModal: React.FC<BackupDiffModalProps> = ({
  preview,
  sourceLabel = 'Backup file',
  onClose,
  onApply,
}) => {
  const [resolutions, setResolutions] = useState<Record<string, ConflictResolution>>({});
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [verifyIntegrity, setVerifyIntegrity] = useState(true);
  const [restoreMissingMedia, setRestoreMissingMedia] = useState(true);

  const mediaSummary = useMemo(
    () => (preview?.mediaManifest ? summarizeBackupManifest(preview.mediaManifest) : null),
    [preview?.mediaManifest]
  );

  if (!preview) return null;

  const setAll = (choice: ConflictResolution) => {
    const next: Record<string, ConflictResolution> = {};
    for (const c of preview.conflicts) {
      next[c.postId] = choice;
    }
    setResolutions(next);
  };

  const handleRun = async (mode: 'merge' | 'replace') => {
    setBusy(true);
    try {
      await onApply(preview, mode, resolutions, {
        verifyIntegrity: Boolean(mediaSummary?.hasChecksums && verifyIntegrity),
        restoreMissingMedia,
      });
      setConfirmReplace(false);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Backup restore diff preview"
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="ios-card rounded-[24px] w-full max-w-2xl max-h-[88dvh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div
          className="px-5 py-4 border-b flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          <div className="min-w-0">
            <h3 className="text-[15px] font-bold flex items-center gap-2" style={{ color: 'var(--ios-label)' }}>
              <GitMerge className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-blue)' }} />
              <span className="truncate">Restore &amp; Diff Preview</span>
            </h3>
            <p className="text-xs truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
              {sourceLabel}
              {preview.exportedAt ? ` · ${new Date(preview.exportedAt).toLocaleString()}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close diff preview"
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)]"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
            <div className="rounded-[12px] p-2.5" style={{ backgroundColor: 'var(--ios-fill-secondary)' }}>
              <div className="text-lg font-bold font-mono tabular-nums" style={{ color: 'var(--ios-green)' }}>
                +{preview.newPostsCount}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>New posts</div>
            </div>
            <div className="rounded-[12px] p-2.5" style={{ backgroundColor: 'var(--ios-fill-secondary)' }}>
              <div className="text-lg font-bold font-mono tabular-nums" style={{ color: 'var(--ios-label)' }}>
                {preview.duplicatePostsCount}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>Already saved</div>
            </div>
            <div className="rounded-[12px] p-2.5" style={{ backgroundColor: 'var(--ios-fill-secondary)' }}>
              <div className="text-lg font-bold font-mono tabular-nums" style={{ color: 'var(--ios-blue)' }}>
                +{preview.newCollectionsCount}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>New folders</div>
            </div>
            <div className="rounded-[12px] p-2.5" style={{ backgroundColor: 'var(--ios-fill-secondary)' }}>
              <div className="text-lg font-bold font-mono tabular-nums" style={{ color: 'var(--ios-orange)' }}>
                {preview.conflicts.length}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>Differences</div>
            </div>
          </div>

          {typeof preview.mediaCount === 'number' && preview.mediaCount > 0 && (
            <div
              className="rounded-[12px] px-3.5 py-3 space-y-2.5 text-xs border"
              style={{
                backgroundColor: 'var(--ios-blue-tint)',
                borderColor: 'var(--ios-blue)',
                color: 'var(--ios-label)',
              }}
            >
              <div className="flex items-start gap-2.5">
                <FolderArchive className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--ios-blue)' }} />
                <div className="min-w-0 space-y-0.5">
                  <div>
                    <span className="font-semibold" style={{ color: 'var(--ios-blue)' }}>
                      Includes {preview.mediaCount.toLocaleString()} offline media{' '}
                      {preview.mediaCount === 1 ? 'file' : 'files'}
                    </span>
                    {typeof preview.mediaTotalBytes === 'number' && preview.mediaTotalBytes > 0 && (
                      <span className="tabular-nums font-mono ml-1" style={{ color: 'var(--ios-secondary-label)' }}>
                        ({formatBytes(preview.mediaTotalBytes)})
                      </span>
                    )}
                  </div>
                  {mediaSummary && (
                    <div className="text-[11px] tabular-nums" style={{ color: 'var(--ios-secondary-label)' }}>
                      {[
                        mediaSummary.photoCount > 0 ? `${mediaSummary.photoCount} photos` : '',
                        mediaSummary.videoCount > 0 ? `${mediaSummary.videoCount} videos` : '',
                        mediaSummary.thumbCount > 0 ? `${mediaSummary.thumbCount} thumbnails` : '',
                        mediaSummary.slideCount > 0 ? `${mediaSummary.slideCount} slides` : '',
                        mediaSummary.avatarCount > 0 ? `${mediaSummary.avatarCount} avatars` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-1.5 pt-1 border-t text-[11px]" style={{ borderColor: 'rgba(0, 149, 246, 0.22)' }}>
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={restoreMissingMedia}
                    onChange={e => setRestoreMissingMedia(e.target.checked)}
                    className="rounded accent-[var(--ios-blue)]"
                  />
                  <span style={{ color: 'var(--ios-label)' }}>
                    Fill in missing offline media for already-saved posts (merge mode)
                  </span>
                </label>
                {mediaSummary?.hasChecksums && (
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={verifyIntegrity}
                      onChange={e => setVerifyIntegrity(e.target.checked)}
                      className="rounded accent-[var(--ios-blue)]"
                    />
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ios-blue)' }} />
                    <span style={{ color: 'var(--ios-label)' }}>
                      Verify file integrity (SHA-256 · {mediaSummary.checksumCount.toLocaleString()} checksums)
                    </span>
                  </label>
                )}
              </div>
            </div>
          )}

          {preview.conflicts.length > 0 ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--ios-label)' }}>
                  <AlertTriangle className="w-3.5 h-3.5" style={{ color: 'var(--ios-orange)' }} />
                  <span>Posts with differences ({preview.conflicts.length})</span>
                </span>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <button type="button" onClick={() => setAll('merge')} className="ios-btn-tinted px-2.5 py-1 rounded-[7px] font-semibold">
                    Merge all
                  </button>
                  <button type="button" onClick={() => setAll('local')} className="ios-btn-secondary px-2.5 py-1 rounded-[7px] font-medium">
                    Keep local
                  </button>
                  <button type="button" onClick={() => setAll('incoming')} className="ios-btn-secondary px-2.5 py-1 rounded-[7px] font-medium">
                    Use backup
                  </button>
                </div>
              </div>

              <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                {preview.conflicts.map(conflict => {
                  const chosen = resolutions[conflict.postId] || 'merge';
                  return (
                    <div
                      key={conflict.postId}
                      className="rounded-[12px] border p-3 space-y-2 text-xs"
                      style={{
                        borderColor: 'var(--ios-separator)',
                        backgroundColor: 'var(--ios-surface-solid)',
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-semibold" style={{ color: 'var(--ios-label)' }}>
                          {conflict.label}
                        </span>
                        <div className="flex items-center gap-1 text-[11px]">
                          {(['merge', 'local', 'incoming'] as ConflictResolution[]).map(opt => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() =>
                                setResolutions(prev => ({ ...prev, [conflict.postId]: opt }))
                              }
                              className={`px-2 py-1 rounded-[7px] font-medium flex items-center gap-1 ${
                                chosen === opt ? 'ios-btn-primary' : 'ios-btn-secondary'
                              }`}
                            >
                              {chosen === opt && <Check className="w-3 h-3" />}
                              <span>{opt === 'merge' ? 'Merge' : opt === 'local' ? 'Local' : 'Backup'}</span>
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        <div className="rounded-[8px] p-2" style={{ backgroundColor: 'var(--ios-fill-secondary)' }}>
                          <div className="font-semibold mb-0.5" style={{ color: 'var(--ios-tertiary-label)' }}>
                            This device
                          </div>
                          <div>Tags: {conflict.localTags.join(', ') || '—'}</div>
                          <div>Favorite: {conflict.localFavorite ? 'Yes' : 'No'} · Folders: {conflict.localCollectionCount}</div>
                          {conflict.localNotes && (
                            <div className="mt-1 line-clamp-2 italic">"{conflict.localNotes}"</div>
                          )}
                        </div>
                        <div className="rounded-[8px] p-2" style={{ backgroundColor: 'var(--ios-blue-tint)' }}>
                          <div className="font-semibold mb-0.5" style={{ color: 'var(--ios-blue)' }}>
                            Incoming backup
                          </div>
                          <div>Tags: {conflict.incomingTags.join(', ') || '—'}</div>
                          <div>Favorite: {conflict.incomingFavorite ? 'Yes' : 'No'} · Folders: {conflict.incomingCollectionCount}</div>
                          {conflict.incomingNotes && (
                            <div className="mt-1 line-clamp-2 italic">"{conflict.incomingNotes}"</div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="rounded-[12px] p-3 text-xs text-center" style={{ backgroundColor: 'var(--ios-fill-secondary)', color: 'var(--ios-secondary-label)' }}>
              No conflicting edits found between this device and the backup.
            </div>
          )}
        </div>

        <div
          className="px-5 py-3.5 border-t flex flex-wrap items-center justify-between gap-2 shrink-0"
          style={{ borderColor: 'var(--ios-separator)' }}
        >
          <div className="flex items-center gap-2">
            {!confirmReplace ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmReplace(true)}
                className="px-3.5 py-2 rounded-[10px] text-xs font-semibold"
                style={{ backgroundColor: 'var(--ios-red-tint)', color: 'var(--ios-red)' }}
              >
                Replace entire library
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRun('replace')}
                className="px-3.5 py-2 rounded-[10px] text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--ios-red)' }}
              >
                Confirm replace
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="ios-btn-secondary px-3.5 py-2 rounded-[10px] text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRun('merge')}
              className="ios-btn-primary px-4 py-2 rounded-[10px] text-xs font-semibold"
            >
              {busy
                ? preview.mediaCount && preview.mediaCount > 0
                  ? 'Restoring media…'
                  : 'Applying…'
                : 'Apply merge'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
