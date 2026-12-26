import React, { useState, useEffect, useCallback } from 'react';
import { User } from 'firebase/auth';
import {
  Cloud,
  CloudUpload,
  CloudDownload,
  RefreshCw,
  Trash2,
  LogOut,
  AlertTriangle,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import {
  googleSignInForDrive,
  googleSignOutFromDrive,
  initGoogleAuth,
  clearCachedDriveToken,
} from '../../sync/googleAuth';
import {
  buildSyncPayload,
  deleteDriveBackup,
  downloadDriveBackup,
  DriveAuthExpiredError,
  DriveBackupFile,
  listDriveBackups,
  uploadDriveBackup,
} from '../../sync/googleDriveSync';
import { AutoTagRule, Collection, CreatorMeta, Post, SmartCollection, StorageSettings } from '../../types';
import { BackupRestorePreview, parseBackupJson } from '../../utils/exportLibrary';
import { formatBytes } from '../../utils/instagram';
import { IosSwitch } from '../ios/IosInsetGroup';

interface GoogleDriveSyncCardProps {
  posts: Post[];
  collections: Collection[];
  smartCollections: SmartCollection[];
  creatorProfiles: Record<string, CreatorMeta>;
  autoRules: AutoTagRule[];
  settings: StorageSettings;
  onUpdateSettings: (next: Partial<StorageSettings>) => void;
  onPreviewRestore: (rawJson: string) => BackupRestorePreview | null;
  onOpenDiffModal: (preview: BackupRestorePreview, sourceLabel: string) => void;
  onNotify?: (message: string, tone?: 'default' | 'success' | 'warning' | 'error') => void;
}

export const GoogleDriveSyncCard: React.FC<GoogleDriveSyncCardProps> = ({
  posts,
  collections,
  smartCollections,
  creatorProfiles,
  autoRules,
  settings,
  onUpdateSettings,
  onPreviewRestore,
  onOpenDiffModal,
  onNotify,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [files, setFiles] = useState<DriveBackupFile[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Explicit user confirmation dialogs required before mutating/deleting Drive files
  const [confirmOverwrite, setConfirmOverwrite] = useState<DriveBackupFile | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<DriveBackupFile | null>(null);

  const loadFiles = useCallback(async (activeToken: string) => {
    setLoadingFiles(true);
    setErrorMsg(null);
    try {
      const list = await listDriveBackups(activeToken);
      setFiles(list);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        clearCachedDriveToken();
        setToken(null);
        setErrorMsg(err.message);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Could not load Google Drive backups.');
      }
    } finally {
      setLoadingFiles(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setIsCheckingAuth(false);
        void loadFiles(accessToken);
      },
      existingUser => {
        setUser(existingUser || null);
        setToken(null);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, [loadFiles]);

  const handleSignIn = async () => {
    setIsSigningIn(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await googleSignInForDrive();
      setUser(res.user);
      setToken(res.accessToken);
      setStatusMsg('Connected to Google Drive.');
      await loadFiles(res.accessToken);
    } catch {
      setErrorMsg('Sign-in was cancelled or blocked. Please allow pop-ups and try again.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await googleSignOutFromDrive();
    setUser(null);
    setToken(null);
    setFiles([]);
    setConfirmOverwrite(null);
    setConfirmDelete(null);
    setStatusMsg('Disconnected from Google Drive.');
  };

  const executeUpload = async (targetFile?: DriveBackupFile) => {
    if (!token) return;
    setConfirmOverwrite(null);
    setBusyAction('upload');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const payload = buildSyncPayload(posts, collections, {
        smartCollections,
        creatorProfiles,
        autoRules,
      });
      const saved = await uploadDriveBackup(token, payload, targetFile?.id);
      onUpdateSettings({
        driveBackupFileId: saved.id,
        lastDriveSyncAt: Date.now(),
        lastBackupAt: Date.now(),
      });
      setStatusMsg(
        targetFile
          ? `Updated "${saved.name}" on Google Drive.`
          : `Saved "${saved.name}" to Google Drive.`
      );
      onNotify?.('Library synced to Google Drive.', 'success');
      await loadFiles(token);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        clearCachedDriveToken();
        setToken(null);
      }
      setErrorMsg(err instanceof Error ? err.message : 'Upload to Google Drive failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveClick = () => {
    const existing = files.find(f => f.id === settings.driveBackupFileId) || files[0];
    if (existing) {
      setConfirmOverwrite(existing);
    } else {
      void executeUpload();
    }
  };

  const handleDownloadPreview = async (file: DriveBackupFile) => {
    if (!token) return;
    setBusyAction(`dl:${file.id}`);
    setErrorMsg(null);
    try {
      const raw = await downloadDriveBackup(token, file.id);
      const parsed = parseBackupJson(raw);
      if (!parsed) {
        setErrorMsg('That Google Drive file is not a valid InstaSorter backup.');
        return;
      }
      const preview = onPreviewRestore(raw);
      if (preview) {
        onOpenDiffModal(preview, `Google Drive · ${file.name}`);
      }
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        clearCachedDriveToken();
        setToken(null);
      }
      setErrorMsg(err instanceof Error ? err.message : 'Could not download backup.');
    } finally {
      setBusyAction(null);
    }
  };

  const executeDeleteFile = async () => {
    if (!token || !confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    setBusyAction(`del:${target.id}`);
    setErrorMsg(null);
    try {
      await deleteDriveBackup(token, target.id);
      if (settings.driveBackupFileId === target.id) {
        onUpdateSettings({ driveBackupFileId: undefined });
      }
      setStatusMsg(`Deleted "${target.name}" from Google Drive.`);
      await loadFiles(token);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        clearCachedDriveToken();
        setToken(null);
      }
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete Drive backup.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="px-4 py-4 space-y-3.5" style={{ borderColor: 'var(--ios-separator)' }}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--ios-label)' }}>
            <Cloud className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-blue)' }} />
            <span>Google Drive Sync</span>
          </div>
          <p className="text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
            {token && user
              ? `Connected as ${user.email || user.displayName || 'Google user'}${
                  settings.lastDriveSyncAt
                    ? ` · Last sync ${new Date(settings.lastDriveSyncAt).toLocaleString()}`
                    : ''
                } · Compressed (.gz)`
              : 'Save and restore compressed backups across devices using only app-created Google Drive files.'}
          </p>
        </div>

        {token &&
          files.length > 0 &&
          files[0].modifiedTime &&
          Date.parse(files[0].modifiedTime) > (settings.lastDriveSyncAt || 0) + 15000 && (
            <div
              className="w-full sm:w-auto flex items-center gap-2 rounded-[10px] px-3 py-1.5 text-[11px] font-medium"
              style={{ backgroundColor: 'var(--ios-blue-tint)', color: 'var(--ios-blue)' }}
            >
              <span>Newer backup on Drive</span>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleDownloadPreview(files[0])}
                className="font-semibold underline underline-offset-2 whitespace-nowrap"
              >
                Review diff
              </button>
            </div>
          )}

        {!isCheckingAuth && !token && (
          <button
            type="button"
            onClick={() => void handleSignIn()}
            disabled={isSigningIn}
            className="gsi-material-button shrink-0 self-start sm:self-auto flex items-center gap-2.5 px-4 py-2 min-h-[40px] rounded-[10px] border text-xs font-semibold transition-all active:scale-[0.98]"
            style={{
              backgroundColor: 'var(--ios-surface-solid)',
              borderColor: 'var(--ios-separator-strong)',
              color: 'var(--ios-label)',
            }}
          >
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            <span>{isSigningIn ? 'Connecting…' : 'Sign in with Google'}</span>
          </button>
        )}

        {token && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadFiles(token)}
              disabled={loadingFiles || busyAction !== null}
              aria-label="Refresh Drive backups"
              className="ios-btn-secondary w-9 h-9 rounded-[10px] flex items-center justify-center"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="ios-btn-secondary px-3 py-2 min-h-[36px] rounded-[10px] text-xs font-medium flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Disconnect</span>
            </button>
          </div>
        )}
      </div>

      {isCheckingAuth && (
        <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--ios-tertiary-label)' }}>
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Checking Google Drive connection…</span>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-[10px] px-3 py-2 text-xs flex items-center gap-2"
          style={{ backgroundColor: 'var(--ios-red-tint)', color: 'var(--ios-red)' }}
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusMsg && !errorMsg && (
        <div
          role="status"
          className="rounded-[10px] px-3 py-2 text-xs flex items-center gap-2"
          style={{ backgroundColor: 'var(--ios-green-tint, var(--ios-blue-tint))', color: 'var(--ios-green)' }}
        >
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {token && (
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSaveClick}
              disabled={busyAction !== null}
              className="ios-btn-primary px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-semibold flex items-center gap-1.5"
            >
              {busyAction === 'upload' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CloudUpload className="w-3.5 h-3.5" />
              )}
              <span>{files.length > 0 ? 'Sync library to Drive' : 'Save backup to Drive'}</span>
            </button>
            <button
              type="button"
              onClick={() => void executeUpload()}
              disabled={busyAction !== null}
              className="ios-btn-secondary px-3.5 py-2 min-h-[38px] rounded-[10px] text-xs font-medium"
            >
              Save as new snapshot
            </button>
          </div>

          <div
            className="flex items-center justify-between gap-3 rounded-[11px] px-3 py-2.5"
            style={{ backgroundColor: 'var(--ios-fill-secondary)' }}
          >
            <div>
              <div className="text-xs font-medium" style={{ color: 'var(--ios-label)' }}>
                Auto-reminder for Drive sync
              </div>
              <div className="text-[11px]" style={{ color: 'var(--ios-tertiary-label)' }}>
                Notify when local edits are newer than your last cloud sync
              </div>
            </div>
            <IosSwitch
              checked={Boolean(settings.autoSyncDrive)}
              onChange={checked => onUpdateSettings({ autoSyncDrive: checked })}
              ariaLabel="Auto-reminder for Drive sync"
            />
          </div>

          {loadingFiles ? (
            <div className="text-xs py-2" style={{ color: 'var(--ios-tertiary-label)' }}>
              Loading backups from Google Drive…
            </div>
          ) : files.length === 0 ? (
            <div
              className="rounded-[11px] px-3 py-3 text-xs text-center"
              style={{ backgroundColor: 'var(--ios-fill-secondary)', color: 'var(--ios-tertiary-label)' }}
            >
              No InstaSorter backups found on Google Drive yet. Save your first snapshot above.
            </div>
          ) : (
            <div className="divide-y rounded-[12px] border overflow-hidden" style={{ borderColor: 'var(--ios-separator)' }}>
              {files.map(file => (
                <div
                  key={file.id}
                  className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  style={{ backgroundColor: 'var(--ios-surface-solid)' }}
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate" style={{ color: 'var(--ios-label)' }}>
                      {file.name}
                    </div>
                    <div className="text-[11px] tabular-nums" style={{ color: 'var(--ios-tertiary-label)' }}>
                      {file.modifiedTime ? new Date(file.modifiedTime).toLocaleString() : 'Unknown date'}
                      {file.size ? ` · ${formatBytes(Number(file.size))}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleDownloadPreview(file)}
                      className="ios-btn-tinted px-3 py-1.5 min-h-[32px] rounded-[8px] text-[11px] font-semibold flex items-center gap-1"
                    >
                      <CloudDownload className="w-3.5 h-3.5" />
                      <span>{busyAction === `dl:${file.id}` ? 'Loading…' : 'Review & Restore'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => setConfirmDelete(file)}
                      aria-label={`Delete ${file.name} from Google Drive`}
                      className="w-8 h-8 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-red-tint)]"
                      style={{ color: 'var(--ios-red)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Confirmation dialog before overwriting existing Drive sync file */}
      {confirmOverwrite && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Google Drive backup update"
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setConfirmOverwrite(null)}
        >
          <div
            className="ios-card rounded-[20px] p-5 max-w-sm w-full space-y-3.5"
            onClick={e => e.stopPropagation()}
          >
            <h4 className="text-sm font-bold" style={{ color: 'var(--ios-label)' }}>
              Update "{confirmOverwrite.name}" on Google Drive?
            </h4>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--ios-secondary-label)' }}>
              This will replace the saved snapshot on Google Drive with your current local library ({posts.length.toLocaleString()} posts, {collections.length.toLocaleString()} collections).
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmOverwrite(null)}
                className="ios-btn-secondary px-3.5 py-2 rounded-[10px] text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeUpload(confirmOverwrite)}
                className="ios-btn-primary px-3.5 py-2 rounded-[10px] text-xs font-semibold"
              >
                Confirm update
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation dialog before deleting a Drive backup file */}
      {confirmDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Google Drive backup deletion"
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setConfirmDelete(null)}
        >
          <div
            className="ios-card rounded-[20px] p-5 max-w-sm w-full space-y-3.5"
            onClick={e => e.stopPropagation()}
          >
            <h4 className="text-sm font-bold" style={{ color: 'var(--ios-label)' }}>
              Delete "{confirmDelete.name}" from Google Drive?
            </h4>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--ios-secondary-label)' }}>
              This removes the backup file from your Google Drive. Your local library on this device will not be changed.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="ios-btn-secondary px-3.5 py-2 rounded-[10px] text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeDeleteFile()}
                className="px-3.5 py-2 rounded-[10px] text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--ios-red)' }}
              >
                Delete from Drive
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
