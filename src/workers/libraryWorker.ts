/// <reference lib="webworker" />
import { Post } from '../types';
import { findDuplicatePosts } from '../utils/libraryTools';

type WorkerRequest =
  | { id: number; type: 'search'; posts: Post[]; query: string }
  | { id: number; type: 'duplicates'; posts: Post[] };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  if (!req || typeof req !== 'object') return;

  if (req.type === 'search') {
    const q = (req.query || '').trim().toLowerCase();
    if (!q) {
      self.postMessage({ id: req.id, type: 'search', matchedIds: req.posts.map(p => p.id) });
      return;
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    const matchedIds: string[] = [];
    for (const p of req.posts) {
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
      if (tokens.every(t => hay.includes(t))) {
        matchedIds.push(p.id);
      }
    }
    self.postMessage({ id: req.id, type: 'search', matchedIds });
    return;
  }

  if (req.type === 'duplicates') {
    const groups = findDuplicatePosts(req.posts);
    self.postMessage({ id: req.id, type: 'duplicates', groups });
  }
};
