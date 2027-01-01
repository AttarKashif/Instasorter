import { Post } from '../types';
import { DuplicateGroup, findDuplicatePosts } from '../utils/libraryTools';

let workerInstance: Worker | null = null;
let requestCounter = 1;
const pending = new Map<number, (data: unknown) => void>();

function flushPending(fallbackData?: unknown): void {
  if (pending.size === 0) return;
  const entries = Array.from(pending.values());
  pending.clear();
  for (const resolver of entries) {
    try {
      resolver(fallbackData ?? {});
    } catch {
      // ignore consumer error
    }
  }
}

function getWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  if (!workerInstance) {
    try {
      workerInstance = new Worker(new URL('../workers/libraryWorker.ts', import.meta.url), {
        type: 'module',
      });
      workerInstance.onmessage = (event: MessageEvent<{ id: number }>) => {
        const resolver = pending.get(event.data?.id);
        if (resolver) {
          pending.delete(event.data.id);
          resolver(event.data);
        }
      };
      workerInstance.onerror = () => {
        try {
          workerInstance?.terminate();
        } catch {
          // ignore
        }
        workerInstance = null;
        flushPending({});
      };
      workerInstance.onmessageerror = () => {
        try {
          workerInstance?.terminate();
        } catch {
          // ignore
        }
        workerInstance = null;
        flushPending({});
      };
    } catch {
      return null;
    }
  }
  return workerInstance;
}

export async function runWorkerDuplicateScan(posts: Post[]): Promise<DuplicateGroup[]> {
  if (posts.length < 250) {
    return findDuplicatePosts(posts);
  }
  const w = getWorker();
  if (!w) return findDuplicatePosts(posts);

  // Send only lightweight duplicate-key fields instead of cloning full captions/slides/notes for 10k+ posts
  const lightPosts = posts.map(p => ({
    id: p.id,
    shortcode: p.shortcode,
    canonicalUrl: p.canonicalUrl,
    postUrl: p.postUrl,
    contentHash: p.contentHash,
    importedAt: p.importedAt,
    createdAt: p.createdAt,
  }));
  const postById = new Map<string, Post>();
  for (let i = 0; i < posts.length; i++) {
    postById.set(posts[i].id, posts[i]);
  }

  const id = requestCounter++;
  return new Promise(resolve => {
    pending.set(id, data => {
      const msg = data as { groups?: Array<{ key: string; reason?: 'url' | 'content'; posts: Array<{ id: string }> }> };
      if (!Array.isArray(msg.groups)) {
        resolve(findDuplicatePosts(posts));
        return;
      }
      const hydrated: DuplicateGroup[] = [];
      for (const g of msg.groups) {
        const fullPosts: Post[] = [];
        for (const item of g.posts) {
          const full = postById.get(item.id);
          if (full) fullPosts.push(full);
        }
        if (fullPosts.length > 1) {
          hydrated.push({ key: g.key, reason: g.reason, posts: fullPosts });
        }
      }
      resolve(hydrated);
    });
    try {
      w.postMessage({ id, type: 'duplicates', posts: lightPosts });
    } catch {
      pending.delete(id);
      resolve(findDuplicatePosts(posts));
    }
  });
}

export async function runWorkerSearch(posts: Post[], query: string): Promise<string[]> {
  const q = query.trim().toLowerCase();
  if (!q) return posts.map(p => p.id);
  const w = getWorker();
  if (!w || posts.length < 1000) {
    const tokens = q.split(/\s+/).filter(Boolean);
    return posts
      .filter(p => {
        const hay = [
          p.caption || '',
          p.creatorUsername || '',
          p.creatorFullName || '',
          p.notes || '',
          p.ocrText || '',
          ...(p.tags || []),
          p.shortcode || '',
        ]
          .join(' ')
          .toLowerCase();
        return tokens.every(t => hay.includes(t));
      })
      .map(p => p.id);
  }
  const id = requestCounter++;
  return new Promise(resolve => {
    pending.set(id, data => {
      const msg = data as { matchedIds?: string[] };
      resolve(Array.isArray(msg.matchedIds) ? msg.matchedIds : []);
    });
    try {
      w.postMessage({ id, type: 'search', posts, query });
    } catch {
      pending.delete(id);
      resolve([]);
    }
  });
}
