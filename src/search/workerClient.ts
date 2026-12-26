import { Post } from '../types';
import { DuplicateGroup, findDuplicatePosts } from '../utils/libraryTools';

let workerInstance: Worker | null = null;
let requestCounter = 1;
const pending = new Map<number, (data: unknown) => void>();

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
        workerInstance = null;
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

  const id = requestCounter++;
  return new Promise(resolve => {
    pending.set(id, data => {
      const msg = data as { groups?: DuplicateGroup[] };
      resolve(Array.isArray(msg.groups) ? msg.groups : findDuplicatePosts(posts));
    });
    w.postMessage({ id, type: 'duplicates', posts });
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
    w.postMessage({ id, type: 'search', posts, query });
  });
}
