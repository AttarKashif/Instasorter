import { gzipSync, gunzipSync, strToU8, strFromU8 } from 'fflate';
import { AutoTagRule, Collection, CreatorMeta, Post, SmartCollection } from '../types';
import { BackupPayload } from '../utils/exportLibrary';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const DEFAULT_SYNC_FILENAME = 'instasorter-library-sync.json.gz';
const APP_PROPERTY_KEY = 'instasorterSync';

export interface DriveBackupFile {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
  mimeType?: string;
  description?: string;
}

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Your Google Drive session expired. Please reconnect.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

/**
 * Compresses a JSON sync payload to gzip bytes for ~70-85% smaller Drive transfers.
 */
export function encodeSyncPayloadGzip(jsonString: string): Uint8Array {
  return gzipSync(strToU8(jsonString), { level: 6 });
}

/**
 * Decodes either a gzip-compressed (.json.gz) buffer or plain UTF-8 JSON buffer back to text.
 */
export function decodeSyncPayloadBytes(bytes: Uint8Array): string {
  // Check gzip magic header 0x1f 0x8b
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return strFromU8(gunzipSync(bytes));
  }
  return strFromU8(bytes);
}

async function driveFetch(url: string, accessToken: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    throw new DriveAuthExpiredError();
  }
  return res;
}

/**
 * Lists InstaSorter backup/sync files created by this app (drive.file least-privilege scope).
 * Includes both modern gzipped (.json.gz) and legacy plain .json backups.
 */
export async function listDriveBackups(accessToken: string): Promise<DriveBackupFile[]> {
  const q = encodeURIComponent(
    `trashed = false and (mimeType = 'application/json' or mimeType = 'application/gzip' or mimeType = 'application/x-gzip') and (name contains 'instasorter' or appProperties has { key='${APP_PROPERTY_KEY}' and value='true' })`
  );
  const fields = encodeURIComponent('files(id,name,modifiedTime,size,mimeType,description)');
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files?q=${q}&orderBy=modifiedTime%20desc&pageSize=20&fields=${fields}`,
    accessToken
  );
  if (!res.ok) {
    throw new Error(`Could not list Google Drive backups (${res.status}).`);
  }
  const data = (await res.json()) as { files?: DriveBackupFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

/**
 * Downloads and transparently decompresses a .json or .json.gz backup file from Google Drive.
 */
export async function downloadDriveBackup(accessToken: string, fileId: string): Promise<string> {
  const res = await driveFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`, accessToken);
  if (!res.ok) {
    throw new Error(`Could not download backup from Google Drive (${res.status}).`);
  }
  const buf = await res.arrayBuffer();
  return decodeSyncPayloadBytes(new Uint8Array(buf));
}

export interface ExtendedSyncPayload extends BackupPayload {
  autoRules?: AutoTagRule[];
  deviceLabel?: string;
}

/**
 * Uploads or updates a gzip-compressed InstaSorter sync file in Google Drive via multipart upload.
 */
export async function uploadDriveBackup(
  accessToken: string,
  payload: ExtendedSyncPayload,
  existingFileId?: string,
  fileName = DEFAULT_SYNC_FILENAME
): Promise<DriveBackupFile> {
  const normalizedName = fileName.endsWith('.gz') ? fileName : `${fileName}.gz`;
  const metadata: Record<string, unknown> = {
    name: normalizedName,
    mimeType: 'application/gzip',
    description: `InstaSorter cross-device sync (${payload.posts.length} posts, ${payload.collections.length} collections, gzip)`,
    appProperties: {
      [APP_PROPERTY_KEY]: 'true',
      postCount: String(payload.posts.length),
      encoding: 'gzip',
      updatedAt: new Date().toISOString(),
    },
  };

  // Don't send immutable parents/name conflict issues on PATCH; keep clean update payload
  const bodyMetadata = existingFileId
    ? {
        name: normalizedName,
        description: metadata.description,
        appProperties: metadata.appProperties,
      }
    : metadata;

  const jsonContent = JSON.stringify({
    ...payload,
    exportedAt: new Date().toISOString(),
    version: 3,
  });
  const compressedBytes = encodeSyncPayloadGzip(jsonContent);

  const boundary = `-------instasorter_${Date.now()}`;
  const headerPart = strToU8(
    [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(bodyMetadata),
      `--${boundary}`,
      'Content-Type: application/gzip',
      'Content-Transfer-Encoding: binary',
      '',
      '',
    ].join('\r\n')
  );
  const footerPart = strToU8(`\r\n--${boundary}--`);

  const multipartBody = new Uint8Array(headerPart.length + compressedBytes.length + footerPart.length);
  multipartBody.set(headerPart, 0);
  multipartBody.set(compressedBytes, headerPart.length);
  multipartBody.set(footerPart, headerPart.length + compressedBytes.length);

  const url = existingFileId
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,name,modifiedTime,size,mimeType,description`
    : `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,modifiedTime,size,mimeType,description`;

  const res = await driveFetch(url, accessToken, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Could not save backup to Google Drive (${res.status}). ${errText.slice(0, 120)}`);
  }
  return (await res.json()) as DriveBackupFile;
}

/**
 * Deletes a specific InstaSorter sync file from Google Drive.
 */
export async function deleteDriveBackup(accessToken: string, fileId: string): Promise<void> {
  const res = await driveFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, accessToken, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 204) {
    throw new Error(`Could not delete Google Drive backup (${res.status}).`);
  }
}

export function buildSyncPayload(
  posts: Post[],
  collections: Collection[],
  extras?: {
    smartCollections?: SmartCollection[];
    creatorProfiles?: Record<string, CreatorMeta>;
    autoRules?: AutoTagRule[];
  }
): ExtendedSyncPayload {
  return {
    exportedAt: new Date().toISOString(),
    version: 3,
    posts,
    collections,
    ...(extras?.smartCollections ? { smartCollections: extras.smartCollections } : {}),
    ...(extras?.creatorProfiles ? { creatorProfiles: extras.creatorProfiles } : {}),
    ...(extras?.autoRules ? { autoRules: extras.autoRules } : {}),
  };
}
