export const COMPANION_PORT = 47621;
export const COMPANION_BASE_URL = `http://127.0.0.1:${COMPANION_PORT}`;

export interface CompanionHealth {
  online: boolean;
  version?: string;
  storageDir?: string;
  freeBytes?: number;
}

export async function pingLocalCompanion(timeoutMs = 1800): Promise<CompanionHealth> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${COMPANION_BASE_URL}/health`, {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) return { online: false };
    const data = (await res.json()) as { version?: string; storageDir?: string; freeBytes?: number };
    return {
      online: true,
      version: data.version,
      storageDir: data.storageDir,
      freeBytes: data.freeBytes,
    };
  } catch {
    return { online: false };
  } finally {
    clearTimeout(timer);
  }
}

export function downloadCompanionScript(): void {
  const script = `#!/usr/bin/env node
/**
 * InstaSorter Local Companion (Zero external dependencies, Node 18+)
 * Run: node instasorter-companion.mjs
 * Gives your browser app unlimited local disk storage & uninterrupted saves on 127.0.0.1:${COMPANION_PORT}.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = ${COMPANION_PORT};
const STORAGE_DIR = process.env.INSTASORTER_DIR || path.join(os.homedir(), 'InstaSorter-Library');
fs.mkdirSync(path.join(STORAGE_DIR, 'media'), { recursive: true });

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(data));
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});
  const url = new URL(req.url || '/', 'http://127.0.0.1:' + PORT);

  if (req.method === 'GET' && url.pathname === '/health') {
    return sendJson(res, 200, {
      ok: true,
      version: '1.0.0',
      storageDir: STORAGE_DIR,
    });
  }

  if (req.method === 'POST' && url.pathname === '/backup-json') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const body = Buffer.concat(chunks);
        const dest = path.join(STORAGE_DIR, 'metadata-latest.json');
        fs.writeFileSync(dest, body);
        return sendJson(res, 200, { ok: true, savedTo: dest, bytes: body.byteLength });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: String(err) });
      }
    });
    return;
  }

  return sendJson(res, 404, { ok: false, error: 'Not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('InstaSorter Local Companion running at http://127.0.0.1:' + PORT);
  console.log('Storage folder:', STORAGE_DIR);
});
`;

  const blob = new Blob([script], { type: 'text/javascript' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'instasorter-companion.mjs';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
