import 'fake-indexeddb/auto';
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { localDb } from '../src/storage/indexedDbStore';
import { bulkImporter } from '../src/import/bulkImporter';
import { extractSafeInstagramZip } from '../src/import/archiveValidator';
import { parseExportText } from '../src/import/parsers';
import { MediaRetrievalPipeline } from '../src/media/mediaPipeline';
import { BookmarkSearchIndex } from '../src/search/searchIndex';
import {
  isSafeHttpUrl,
  sanitizeText,
  decodeMetaMojibake,
  decodeHtmlEntities,
  canonicalizeInstagramUrl,
  extractShortcode,
  isPlaceholderInstagramMediaUrl,
} from '../src/utils/instagram';
import {
  extractCdnExpiryMs,
  isCdnUrlExpired,
  extractIgCacheKey,
  getMediaDedupeKey,
  isCroppedInstagramUrl,
  extractInstagramUrlsFromText,
  inspectMediaMagicBytes,
  isLoginOrChallengePath,
} from '../shared/instagramConfig';
import {
  extractJsonLdPost,
  parseEmbedHtml,
  dedupeSlides,
  getCachedPost,
  setCachedPost,
  clearPostMetadataCache,
  isPolarisShellHtml,
  isEmbedBrokenHtml,
  isPlaceholderMediaUrl,
  validateAllowedUrl,
} from '../server';
import { getFriendlyMediaStatusLabel, getFriendlyMediaError } from '../src/utils/mediaStatus';
import { extractHighlightTerms, splitHighlightedText, hasHiddenCaptionMatch } from '../src/utils/highlightText';
import { MediaJob, Post } from '../src/types';

function makeSyntheticMetaJsonBytes(count: number, duplicateCount = 0): Uint8Array {
  const items: any[] = [];
  const baseTs = 1700000000;
  for (let i = 0; i < count; i++) {
    const code = `SC_${String(i).padStart(7, '0')}`;
    const creator = `creator_${i % 250}`;
    const topic = i % 3 === 0 ? 'architecture' : i % 3 === 1 ? 'typescript' : 'design';
    items.push({
      title: creator,
      string_map_data: {
        'Saved on': {
          href: `https://www.instagram.com/p/${code}/`,
          timestamp: baseTs + i * 60,
        },
        Caption: {
          value: `Synthetic saved bookmark #${i} about #${topic} engineering and layout workflows.`,
        },
      },
    });
  }
  for (let d = 0; d < duplicateCount; d++) {
    const code = `SC_${String(d).padStart(7, '0')}`;
    items.push({
      title: `creator_${d % 250}`,
      string_map_data: {
        'Saved on': {
          href: `https://instagram.com/p/${code}?utm_source=ig_web_copy_link`,
          timestamp: baseTs + d * 60,
        },
      },
    });
  }
  return strToU8(JSON.stringify({ saved_saved_media: items }));
}

describe('InstaSorter Architecture & Scale Validation', () => {
  beforeEach(async () => {
    await localDb.deleteAllData();
  });

  it('parses Meta Accounts Center label_values, string_map_data, Mojibake, and saved_collections', () => {
    const exportObj = {
      saved_saved_media: [
        {
          label_values: [
            { label: 'Post Owner', value: 'design_arch' },
            { label: 'URL', href: 'https://www.instagram.com/reel/REEL12345/' },
            { label: 'Caption', value: 'Caf\u00c3\u00a9 brutalism \u00e2\u0080\u0094 study #arch' },
          ],
          timestamp: 1710000000,
        },
      ],
      saved_saved_collections: [
        { string_map_data: { Name: { value: 'Architecture Refs' } } },
        {
          string_map_data: {
            'Saved on': { href: 'https://www.instagram.com/p/COL999/', timestamp: 1710000100 },
            'Shared by': { value: '@studio_nord' },
          },
        },
      ],
    };

    const raw = JSON.stringify(exportObj);
    const parsed = parseExportText(raw, 'saved_posts.json');
    assert.equal(parsed.errors.length, 0);
    assert.equal(parsed.candidates.length, 2);
    assert.equal(parsed.candidates[0].mediaType, 'video');
    assert.ok(parsed.candidates[0].caption.includes('Café brutalism — study'));
    assert.ok(parsed.discoveredCollections.some(c => c.name === 'Architecture Refs'));
    assert.ok(parsed.candidates[1].collectionNames.includes('Architecture Refs'));
  });

  it('isolates malformed records without aborting valid imports', async () => {
    const payload = strToU8(
      JSON.stringify({
        saved_saved_media: [
          { string_map_data: { 'Saved on': { href: 'https://www.instagram.com/p/GOOD_1/' } } },
          { broken: true },
          { string_map_data: { 'Saved on': { href: 'javascript:alert(1)' } } },
          { string_map_data: { 'Saved on': { href: 'https://www.instagram.com/p/GOOD_2/' } } },
        ],
      })
    );
    const res = await bulkImporter.importRawBytes('mixed.json', payload);
    assert.equal(res.job.status, 'completed');
    assert.equal(res.job.importedCount, 2);
    assert.equal(res.job.failedCount, 2);
    assert.equal(await localDb.getBookmarkCount(), 2);
  });

  it('extracts valid ZIP exports with bundled media directly into offline cache & rejects path traversal', async () => {
    const fakeJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const zipBytes = zipSync({
      'your_instagram_activity/saved/saved_posts.json': strToU8(
        JSON.stringify({
          saved_saved_media: [
            {
              title: 'zip_creator',
              uri: 'media/saved/zip_thumb.jpg',
              string_map_data: {
                'Saved on': { href: 'https://www.instagram.com/p/ZIP_POST_1/', timestamp: 1712000000 },
              },
            },
          ],
        })
      ),
      'media/saved/zip_thumb.jpg': fakeJpg,
      'your_instagram_activity/messages/inbox/big_chat.json': strToU8('{"messages":[]}'),
    });

    const res = await bulkImporter.importRawBytes('instagram_export.zip', zipBytes);
    assert.equal(res.job.importedCount, 1);
    assert.equal(res.createdPosts[0].mediaStatus, 'cached');
    assert.equal(res.createdJobs.length, 0);

    const blobEntry = await localDb.getMediaBlob(res.createdPosts[0].id);
    assert.notEqual(blobEntry, null);
    assert.equal(blobEntry?.byteSize, fakeJpg.byteLength);

    const maliciousZip = zipSync({
      '../../etc/passwd': strToU8('root:x:0:0:'),
    });
    assert.throws(() => extractSafeInstagramZip(maliciousZip), /Unsafe archive path/i);
  });

  it('supports checkpoint pause and resume after simulated interruption with zero duplicates', async () => {
    const data = makeSyntheticMetaJsonBytes(1200);
    let triggeredPause = false;
    const unsub = bulkImporter.subscribe(snap => {
      if (!triggeredPause && snap.status === 'importing' && snap.importedCount >= 200) {
        triggeredPause = true;
        bulkImporter.pauseImport();
      }
    });

    const pausedResult = await bulkImporter.importRawBytes('checkpoint_test.json', data, {
      batchSize: 200,
    });
    unsub();

    assert.equal(pausedResult.job.status, 'paused');
    assert.ok(pausedResult.job.importedCount > 0);
    assert.ok(pausedResult.job.importedCount < 1200);

    const incomplete = await localDb.getIncompleteImportJobs();
    assert.equal(incomplete.length, 1);

    const resumed = await bulkImporter.resumeCheckpoint(incomplete[0].id, { batchSize: 300 });
    assert.equal(resumed.job.status, 'completed');
    assert.equal(resumed.job.importedCount, 1200);
    assert.equal(resumed.job.duplicateCount, 0);
    assert.equal(await localDb.getBookmarkCount(), 1200);
  });

  it('enforces LRU cache eviction while protecting pinned media and keeping all bookmark metadata intact', async () => {
    const now = Date.now();
    const posts: Post[] = [1, 2, 3].map(i => ({
      id: `lru_${i}`,
      instagramPostId: `LRU_${i}`,
      canonicalUrl: `https://www.instagram.com/p/LRU_${i}/`,
      postUrl: `https://www.instagram.com/p/LRU_${i}/`,
      shortcode: `LRU_${i}`,
      mediaType: 'image',
      creatorUsername: `user_${i}`,
      caption: `Preserved caption ${i}`,
      tags: ['keepme'],
      notes: `User note ${i}`,
      collectionIds: ['col_1'],
      mediaRefs: [],
      createdAt: now,
      importedAt: now,
      lastAccessedAt: now - (4 - i) * 10000,
      bookmarkStatus: 'imported',
      mediaStatus: 'cached',
      pinnedMedia: i === 1,
    }));
    await localDb.bulkPutBookmarks(posts);

    for (const p of posts) {
      await localDb.putMediaBlob(
        {
          postId: p.id,
          blob: new Blob([new Uint8Array(1000)], { type: 'image/jpeg' }),
          mimeType: 'image/jpeg',
          mediaKind: 'image',
          byteSize: 1000,
          lastAccessedAt: p.lastAccessedAt,
          createdAt: now,
          pinned: Boolean(p.pinnedMedia),
        },
        5000
      );
    }

    const evictRes = await localDb.enforceCacheLimit(2000);
    assert.equal(evictRes.evictedCount, 1);

    assert.notEqual(await localDb.getMediaBlob('lru_1'), null);
    assert.equal(await localDb.getMediaBlob('lru_2'), null);
    assert.notEqual(await localDb.getMediaBlob('lru_3'), null);

    const allPosts = await localDb.getAllBookmarks();
    assert.equal(allPosts.length, 3);
    const evictedPost = allPosts.find(p => p.id === 'lru_2')!;
    assert.equal(evictedPost.caption, 'Preserved caption 2');
    assert.equal(evictedPost.notes, 'User note 2');
    assert.deepEqual(evictedPost.tags, ['keepme']);
    assert.deepEqual(evictedPost.collectionIds, ['col_1']);

    const cleared = await localDb.clearMediaCache({ preservePinned: true });
    assert.equal(cleared.removedCount, 1);
    assert.notEqual(await localDb.getMediaBlob('lru_1'), null);
    assert.equal(await localDb.getBookmarkCount(), 3);
  });

  it('enforces media pipeline concurrency limits, retries transient 429/503, and stops on permanent 404', async () => {
    const now = Date.now();
    const posts: Post[] = ['T1', 'T2', 'PERM404'].map((sc, idx) => ({
      id: `mp_${sc}`,
      instagramPostId: sc,
      canonicalUrl: `https://www.instagram.com/p/${sc}/`,
      postUrl: `https://www.instagram.com/p/${sc}/`,
      shortcode: sc,
      mediaType: 'image',
      creatorUsername: 'tester',
      caption: '',
      tags: [],
      collectionIds: [],
      mediaRefs: [{ url: `https://scontent.cdninstagram.com/${sc}.jpg`, type: 'image' }],
      createdAt: now - idx * 1000,
      importedAt: now,
      lastAccessedAt: now,
      bookmarkStatus: 'imported',
      mediaStatus: 'pending',
    }));
    await localDb.bulkPutBookmarks(posts);

    let maxObservedInFlight = 0;
    let currentInFlight = 0;
    let t1Attempts = 0;
    let permAttempts = 0;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = `${String(input)} ${init?.body ? String(init.body) : ''}`;
      currentInFlight += 1;
      maxObservedInFlight = Math.max(maxObservedInFlight, currentInFlight);
      await new Promise(r => setTimeout(r, 15));
      currentInFlight -= 1;

      if (urlStr.includes('T1')) {
        t1Attempts += 1;
        if (t1Attempts === 1) {
          return new Response('Rate limited', { status: 429 });
        }
        return new Response(new Uint8Array(256).fill(1), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      if (urlStr.includes('T2')) {
        return new Response(new Uint8Array(256).fill(2), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      if (urlStr.includes('/api/proxy-image')) {
        return new Response('Not Found', { status: 404 });
      }
      permAttempts += 1;
      return new Response(JSON.stringify({ success: false, message: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const pipeline = new MediaRetrievalPipeline({ rateLimitCooldownMs: 80 });
      pipeline.updateSettings({ concurrencyLimit: 2, batchDelayMs: 10 });

      const jobs: MediaJob[] = posts.map(p => ({
        postId: p.id,
        shortcode: p.shortcode,
        postUrl: p.postUrl,
        candidateUrls: p.mediaRefs.map(r => r.url!).filter(Boolean),
        mediaType: 'image',
        priority: 1,
        status: 'pending',
        retryCount: 0,
        nextRetryAt: 0,
        createdAt: now,
        updatedAt: now,
      }));

      await pipeline.enqueueJobs(jobs);
      await new Promise(resolve => setTimeout(resolve, 1800));

      const snap = pipeline.getSnapshot();
      assert.ok(maxObservedInFlight <= 2);
      assert.equal(snap.cached, 2);
      assert.equal(snap.notAvailable, 1);
      assert.equal(permAttempts, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('benchmarks synthetic imports and indexed search for 1k, 5k, 10k, and 25k bookmarks', async () => {
    const scales = [1000, 5000, 10000, 25000];
    const report: {
      scale: number;
      importMs: number;
      searchMs: number;
      imported: number;
      dupesSkipped: number;
    }[] = [];

    for (const scale of scales) {
      await localDb.deleteAllData();
      const dupes = Math.min(200, Math.floor(scale * 0.05));
      const payload = makeSyntheticMetaJsonBytes(scale, dupes);

      const t0 = performance.now();
      const res = await bulkImporter.importRawBytes(`synthetic_${scale}.json`, payload, {
        batchSize: 1000,
      });
      const importMs = Math.round(performance.now() - t0);

      assert.equal(res.job.status, 'completed');
      assert.equal(res.job.importedCount, scale);
      assert.equal(res.job.duplicateCount, dupes);

      const allPosts = await localDb.getAllBookmarks();
      const index = new BookmarkSearchIndex();
      index.rebuild(allPosts, []);

      const s0 = performance.now();
      const hits = index.query({
        query: 'typescript engineering',
        mediaType: 'all',
        collectionId: 'all',
        author: 'all',
        tag: 'typescript',
        favoritesOnly: false,
        offlineOnly: false,
        mediaStatus: 'all',
        sortBy: 'newest',
      });
      const searchMs = Number((performance.now() - s0).toFixed(2));
      assert.ok(hits.length > 0);
      assert.ok(searchMs < 350);

      report.push({
        scale,
        importMs,
        searchMs,
        imported: res.job.importedCount,
        dupesSkipped: res.job.duplicateCount,
      });
    }

    console.log('BENCHMARK_REPORT:', JSON.stringify(report));
  });

  it('validates security helpers against unsafe URLs and control characters', () => {
    assert.equal(isSafeHttpUrl('https://www.instagram.com/p/C1sGmM6vlgu/'), true);
    assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
    assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(sanitizeText('Hello\x00World\x07!'), 'HelloWorld!');
    assert.equal(decodeMetaMojibake('Caf\u00c3\u00a9'), 'Café');
  });

  it('decodes HTML/JSON entities and canonicalizes /username/p/ and /reels/ URLs', () => {
    assert.equal(
      decodeHtmlEntities('https:\\/\\/scontent.cdninstagram.com\\/v\\/pic.jpg?oh=123&amp;oe=456\\u0026ccb=7'),
      'https://scontent.cdninstagram.com/v/pic.jpg?oh=123&oe=456&ccb=7'
    );

    const userPost = canonicalizeInstagramUrl('https://www.instagram.com/design_arch/p/ABC_123xyz/?igsh=foo');
    assert.equal(userPost.shortcode, 'ABC_123xyz');
    assert.equal(userPost.isReel, false);
    assert.equal(userPost.canonicalUrl, 'https://www.instagram.com/p/ABC_123xyz/');

    const reelPost = canonicalizeInstagramUrl('https://instagram.com/reels/REEL9876/?utm_source=ig');
    assert.equal(reelPost.shortcode, 'REEL9876');
    assert.equal(reelPost.isReel, true);
    assert.equal(reelPost.canonicalUrl, 'https://www.instagram.com/reel/REEL9876/');
  });

  it('propagates rich /api/fetch-post metadata (caption, author, carousel slides, tags) and retries rate_limited responses', async () => {
    const now = Date.now();
    const post: Post = {
      id: 'bm_RICH1',
      instagramPostId: 'RICH1',
      canonicalUrl: 'https://www.instagram.com/p/RICH1/',
      postUrl: 'https://www.instagram.com/p/RICH1/',
      shortcode: 'RICH1',
      mediaType: 'image',
      creatorUsername: 'instagram_user',
      caption: '',
      tags: ['imported'],
      collectionIds: [],
      mediaRefs: [],
      createdAt: now,
      importedAt: now,
      lastAccessedAt: now,
      bookmarkStatus: 'imported',
      mediaStatus: 'pending',
    };
    await localDb.putBookmark(post);

    let fetchPostCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr === '/api/fetch-post') {
        fetchPostCalls += 1;
        if (fetchPostCalls === 1) {
          return new Response(
            JSON.stringify({
              success: false,
              statusType: 'rate_limited',
              message: 'Instagram rate-limited request',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            statusType: 'ok',
            mediaType: 'carousel',
            mediaUrl: 'https://scontent.cdninstagram.com/rich1_0.jpg?oh=1&oe=2',
            thumbnailUrl: 'https://scontent.cdninstagram.com/rich1_0.jpg?oh=1&oe=2',
            authorName: 'arch_studio',
            caption: 'Concrete atrium study #architecture #brutalism',
            slides: [
              { url: 'https://scontent.cdninstagram.com/rich1_0.jpg?oh=1&oe=2', type: 'image' },
              { url: 'https://scontent.cdninstagram.com/rich1_1.jpg?oh=1&oe=2', type: 'image' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.startsWith('/api/proxy-image')) {
        return new Response(new Uint8Array(512).fill(7), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    try {
      const pipeline = new MediaRetrievalPipeline({ rateLimitCooldownMs: 80 });
      pipeline.updateSettings({ concurrencyLimit: 1, batchDelayMs: 10 });

      let emittedEvent: any = null;
      const unsub = pipeline.subscribeComplete(ev => {
        emittedEvent = ev;
      });

      pipeline.enqueuePost(post, 1);
      await new Promise(resolve => setTimeout(resolve, 1600));
      unsub();

      assert.equal(fetchPostCalls, 2);
      assert.ok(emittedEvent);
      assert.equal(emittedEvent.mediaStatus, 'cached');
      assert.equal(emittedEvent.authorName, 'arch_studio');
      assert.equal(emittedEvent.mediaType, 'carousel');
      assert.equal(emittedEvent.additionalSlides?.length, 2);
      assert.deepEqual(emittedEvent.tags, ['architecture', 'brutalism']);

      const stored = (await localDb.getAllBookmarks()).find(p => p.id === 'bm_RICH1')!;
      assert.equal(stored.creatorUsername, 'arch_studio');
      assert.equal(stored.mediaType, 'carousel');
      assert.equal(stored.additionalSlides?.length, 2);
      assert.ok(stored.tags.includes('architecture'));
      assert.ok(!stored.tags.includes('imported'));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('extracts JSON-LD post metadata and mixed sidecar carousels from embed HTML', () => {
    const ldHtml = `
      <html><head>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "VideoObject",
            "thumbnailUrl": "https://scontent.cdninstagram.com/v/t51/ld_thumb.jpg?oh=1&amp;oe=2",
            "contentUrl": "https://scontent.cdninstagram.com/v/t50/ld_reel.mp4?oh=1&amp;oe=2",
            "caption": "Kinetic glass refraction loop #motion #3d",
            "uploadDate": "2025-02-10T14:00:00.000Z",
            "author": {
              "alternateName": "@motion_lab",
              "name": "Motion Lab Studio"
            }
          }
        </script>
      </head></html>
    `;
    const ldParsed = extractJsonLdPost(
      ldHtml,
      'LD_REEL_1',
      'https://www.instagram.com/reel/LD_REEL_1/',
      true
    );
    assert.ok(ldParsed);
    assert.equal(ldParsed?.success, true);
    assert.equal(ldParsed?.sourceStrategy, 'jsonld');
    assert.equal(ldParsed?.mediaType, 'video');
    assert.equal(ldParsed?.authorName, 'motion_lab');
    assert.equal(ldParsed?.authorFullName, 'Motion Lab Studio');
    assert.ok(ldParsed?.caption?.includes('Kinetic glass refraction'));
    assert.ok(typeof ldParsed?.takenAt === 'number' && ldParsed.takenAt > 0);

    const embedHtml = `
      <html><body>
        <span class="UsernameText">design_daily</span>
        <div class="Caption">Brutalist pavilion gallery tour #architecture</div>
        <img class="EmbeddedMediaImage" srcset="https://scontent.cdninstagram.com/slide0_small.jpg 640w, https://scontent.cdninstagram.com/slide0_hd.jpg 1080w" />
        <script>
          window.__additionalData = {
            "full_name": "Design Daily Studio",
            "taken_at_timestamp": 1739196000,
            "edge_sidecar_to_children": {
              "edges": [
                {
                  "node": {
                    "is_video": false,
                    "display_url": "https:\\/\\/scontent.cdninstagram.com\\/slide0_hd.jpg?oh=1\\u0026oe=2"
                  }
                },
                {
                  "node": {
                    "is_video": true,
                    "display_url": "https:\\/\\/scontent.cdninstagram.com\\/slide1_poster.jpg?oh=1\\u0026oe=2",
                    "video_url": "https:\\/\\/scontent.cdninstagram.com\\/slide1.mp4?oh=1\\u0026oe=2"
                  }
                }
              ]
            }
          };
        </script>
      </body></html>
    `;

    const embedParsed = parseEmbedHtml(
      embedHtml,
      'CARO_1',
      'https://www.instagram.com/p/CARO_1/',
      false
    );
    assert.equal(embedParsed.success, true);
    assert.equal(embedParsed.sourceStrategy, 'embed');
    assert.equal(embedParsed.mediaType, 'carousel');
    assert.equal(embedParsed.authorName, 'design_daily');
    assert.equal(embedParsed.authorFullName, 'Design Daily Studio');
    assert.equal(embedParsed.takenAt, 1739196000 * 1000);
    assert.equal(embedParsed.slides?.length, 2);
    assert.equal(embedParsed.slides?.[0].type, 'image');
    assert.equal(embedParsed.slides?.[1].type, 'video');
    assert.ok(embedParsed.slides?.[1].url.includes('slide1.mp4'));
  });

  it('refreshes already-cached bookmarks via forceRefresh without skipping metadata updates', async () => {
    const now = Date.now();
    const cachedPost: Post = {
      id: 'bm_FORCE1',
      instagramPostId: 'FORCE1',
      canonicalUrl: 'https://www.instagram.com/p/FORCE1/',
      postUrl: 'https://www.instagram.com/p/FORCE1/',
      shortcode: 'FORCE1',
      mediaType: 'image',
      creatorUsername: 'old_handle',
      caption: 'Old truncated caption',
      tags: ['oldtag'],
      collectionIds: [],
      mediaRefs: [],
      createdAt: now,
      importedAt: now,
      lastAccessedAt: now,
      bookmarkStatus: 'imported',
      mediaStatus: 'cached',
    };
    await localDb.putBookmark(cachedPost);
    await localDb.putMediaBlob(
      {
        postId: cachedPost.id,
        blob: new Blob([new Uint8Array(128).fill(3)], { type: 'image/jpeg' }),
        mimeType: 'image/jpeg',
        mediaKind: 'image',
        byteSize: 128,
        lastAccessedAt: now,
        createdAt: now,
        pinned: false,
      },
      1024 * 1024
    );

    let receivedForceFlag = false;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      if (urlStr === '/api/fetch-post') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        receivedForceFlag = Boolean(body.forceRefresh);
        return new Response(
          JSON.stringify({
            success: true,
            statusType: 'ok',
            mediaType: 'carousel',
            mediaUrl: 'https://scontent.cdninstagram.com/fresh_0.jpg?oh=1&oe=2',
            thumbnailUrl: 'https://scontent.cdninstagram.com/fresh_0.jpg?oh=1&oe=2',
            authorName: 'fresh_studio',
            authorFullName: 'Fresh Studio',
            caption: 'Updated live Instagram caption #freshdesign #ios',
            takenAt: 1740000000000,
            slides: [
              { url: 'https://scontent.cdninstagram.com/fresh_0.jpg?oh=1&oe=2', type: 'image' },
              { url: 'https://scontent.cdninstagram.com/fresh_1.jpg?oh=1&oe=2', type: 'image' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.startsWith('/api/proxy-image')) {
        return new Response(new Uint8Array(320).fill(9), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    try {
      const pipeline = new MediaRetrievalPipeline();
      pipeline.updateSettings({ concurrencyLimit: 1, batchDelayMs: 10 });

      pipeline.enqueuePost(cachedPost, 1, true);
      await new Promise(resolve => setTimeout(resolve, 600));

      assert.equal(receivedForceFlag, true);
      const updated = (await localDb.getAllBookmarks()).find(p => p.id === 'bm_FORCE1')!;
      assert.equal(updated.creatorUsername, 'fresh_studio');
      assert.equal(updated.creatorFullName, 'Fresh Studio');
      assert.equal(updated.caption, 'Updated live Instagram caption #freshdesign #ios');
      assert.equal(updated.mediaType, 'carousel');
      assert.equal(updated.additionalSlides?.length, 2);
      assert.ok(updated.tags.includes('freshdesign'));
      assert.ok(updated.tags.includes('ios'));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('supports recently_added, oldest, author sorting and reelsOnly/favoritesOnly filters', () => {
    const basePost = (overrides: Partial<Post>): Post => ({
      id: 'id',
      instagramPostId: 'SC',
      canonicalUrl: 'https://www.instagram.com/p/SC/',
      postUrl: 'https://www.instagram.com/p/SC/',
      shortcode: 'SC',
      mediaType: 'image',
      creatorUsername: 'alpha',
      caption: '',
      tags: [],
      collectionIds: [],
      mediaRefs: [],
      createdAt: 1000,
      importedAt: 1000,
      lastAccessedAt: 1000,
      bookmarkStatus: 'imported',
      mediaStatus: 'cached',
      ...overrides,
    });

    const samplePosts: Post[] = [
      basePost({
        id: 'p_old_import_new_orig',
        creatorUsername: 'zeta_studio',
        mediaType: 'image',
        originalTimestamp: 9000,
        createdAt: 1000,
        importedAt: 2000,
        isFavorite: false,
      }),
      basePost({
        id: 'p_new_import_old_orig_reel',
        creatorUsername: 'alpha_creator',
        mediaType: 'video',
        isReel: true,
        originalTimestamp: 2000,
        createdAt: 3000,
        importedAt: 8000,
        isFavorite: true,
      }),
      basePost({
        id: 'p_mid_import_fav_photo',
        creatorUsername: 'beta_arch',
        mediaType: 'image',
        originalTimestamp: 5000,
        createdAt: 4000,
        importedAt: 5000,
        isFavorite: true,
      }),
    ];

    const index = new BookmarkSearchIndex();
    index.rebuild(samplePosts, []);

    const baseFilters = {
      query: '',
      mediaType: 'all' as const,
      collectionId: 'all',
      author: 'all',
      tag: 'all',
      favoritesOnly: false,
      reelsOnly: false,
      offlineOnly: false,
      mediaStatus: 'all' as const,
    };

    const byRecentlyAdded = index.query({ ...baseFilters, sortBy: 'recently_added' });
    assert.deepEqual(
      byRecentlyAdded.map(p => p.id),
      ['p_new_import_old_orig_reel', 'p_mid_import_fav_photo', 'p_old_import_new_orig']
    );

    const byOldest = index.query({ ...baseFilters, sortBy: 'oldest' });
    assert.deepEqual(
      byOldest.map(p => p.id),
      ['p_new_import_old_orig_reel', 'p_mid_import_fav_photo', 'p_old_import_new_orig']
    );

    const byAuthor = index.query({ ...baseFilters, sortBy: 'author' });
    assert.deepEqual(
      byAuthor.map(p => p.creatorUsername),
      ['alpha_creator', 'beta_arch', 'zeta_studio']
    );

    const reelsOnly = index.query({ ...baseFilters, reelsOnly: true, sortBy: 'recently_added' });
    assert.deepEqual(reelsOnly.map(p => p.id), ['p_new_import_old_orig_reel']);

    const favsOnly = index.query({ ...baseFilters, favoritesOnly: true, sortBy: 'author' });
    assert.deepEqual(
      favsOnly.map(p => p.id),
      ['p_new_import_old_orig_reel', 'p_mid_import_fav_photo']
    );
  });

  it('re-checks cached media blobs on pull-to-refresh, restores orphaned statuses, and re-queues missing caches', async () => {
    const now = Date.now();
    const makePost = (id: string, mediaStatus: Post['mediaStatus']): Post => ({
      id,
      instagramPostId: id,
      canonicalUrl: `https://www.instagram.com/p/${id}/`,
      postUrl: `https://www.instagram.com/p/${id}/`,
      shortcode: id,
      mediaType: 'image',
      creatorUsername: 'recheck_creator',
      caption: 'Cache check post',
      tags: [],
      collectionIds: [],
      mediaRefs: [{ url: `https://scontent.cdninstagram.com/${id}.jpg`, type: 'image' }],
      createdAt: now,
      importedAt: now,
      lastAccessedAt: now,
      bookmarkStatus: 'imported',
      mediaStatus,
    });

    const intactCached = makePost('CHK_INTACT', 'cached');
    const missingCached = makePost('CHK_MISSING', 'cached');
    const orphanedFailed = makePost('CHK_ORPHAN', 'failed');

    await localDb.bulkPutBookmarks([intactCached, missingCached, orphanedFailed]);
    await localDb.putMediaBlob(
      {
        postId: intactCached.id,
        blob: new Blob([new Uint8Array(256).fill(1)], { type: 'image/jpeg' }),
        mimeType: 'image/jpeg',
        mediaKind: 'image',
        byteSize: 256,
        lastAccessedAt: now,
        createdAt: now,
        pinned: false,
      },
      1024 * 1024
    );
    await localDb.putMediaBlob(
      {
        postId: orphanedFailed.id,
        blob: new Blob([new Uint8Array(384).fill(2)], { type: 'image/jpeg' }),
        mimeType: 'image/jpeg',
        mediaKind: 'image',
        byteSize: 384,
        lastAccessedAt: now,
        createdAt: now,
        pinned: false,
      },
      1024 * 1024
    );

    const pipeline = new MediaRetrievalPipeline();
    pipeline.pause();
    const res = await pipeline.recheckCachedMediaStatus([
      intactCached.id,
      missingCached.id,
      orphanedFailed.id,
    ]);

    assert.equal(res.verifiedCount, 2);
    assert.equal(res.repairedCount, 2);
    assert.equal(res.requeuedCount, 1);

    const refreshed = await localDb.getAllBookmarks();
    const pIntact = refreshed.find(p => p.id === intactCached.id)!;
    const pMissing = refreshed.find(p => p.id === missingCached.id)!;
    const pOrphan = refreshed.find(p => p.id === orphanedFailed.id)!;

    assert.equal(pIntact.mediaStatus, 'cached');
    assert.equal(pMissing.mediaStatus, 'pending');
    assert.equal(pOrphan.mediaStatus, 'cached');
    assert.equal(pOrphan.mediaSizeBytes, 384);
  });

  it('caches negative server results (private_or_login, not_found, rate_limited) so unavailable posts skip instantly', () => {
    clearPostMetadataCache();
    const privateUrl = 'https://www.instagram.com/p/PRIV_NEG_1/';
    const notFoundUrl = 'https://www.instagram.com/p/DEAD_404_1/';
    const rateLimitedUrl = 'https://www.instagram.com/p/RATE_429_1/';

    setCachedPost(privateUrl, {
      success: false,
      statusType: 'private_or_login',
      shortcode: 'PRIV_NEG_1',
      canonicalUrl: privateUrl,
      message: 'Private on Instagram.',
    });
    setCachedPost(notFoundUrl, {
      success: false,
      statusType: 'not_found',
      shortcode: 'DEAD_404_1',
      canonicalUrl: notFoundUrl,
      message: 'Deleted post.',
    });
    setCachedPost(rateLimitedUrl, {
      success: false,
      statusType: 'rate_limited',
      shortcode: 'RATE_429_1',
      canonicalUrl: rateLimitedUrl,
      message: 'Slow down.',
    });

    assert.equal(getCachedPost(privateUrl)?.statusType, 'private_or_login');
    assert.equal(getCachedPost(notFoundUrl)?.statusType, 'not_found');
    assert.equal(getCachedPost(rateLimitedUrl)?.statusType, 'rate_limited');
    clearPostMetadataCache();
    assert.equal(getCachedPost(privateUrl), null);
  });

  it('runs a non-blocking rolling worker pool so one slow job does not stall fast siblings', async () => {
    const now = Date.now();
    const posts: Post[] = ['SLOW', 'FAST1', 'FAST2', 'FAST3'].map((sc, idx) => ({
      id: `pool_${sc}`,
      instagramPostId: sc,
      canonicalUrl: `https://www.instagram.com/p/${sc}/`,
      postUrl: `https://www.instagram.com/p/${sc}/`,
      shortcode: sc,
      mediaType: 'image',
      creatorUsername: 'pool_tester',
      caption: '',
      tags: [],
      collectionIds: [],
      mediaRefs: [{ url: `https://scontent.cdninstagram.com/${sc}.jpg`, type: 'image' }],
      createdAt: now - idx * 100,
      importedAt: now,
      lastAccessedAt: now,
      bookmarkStatus: 'imported',
      mediaStatus: 'pending',
    }));
    await localDb.bulkPutBookmarks(posts);

    const finishedOrder: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes('SLOW')) {
        await new Promise(r => setTimeout(r, 450));
        finishedOrder.push('SLOW');
      } else {
        await new Promise(r => setTimeout(r, 15));
        const match = urlStr.match(/(FAST\d)/);
        if (match) finishedOrder.push(match[1]);
      }
      return new Response(new Uint8Array(128).fill(5), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }) as typeof fetch;

    try {
      const pipeline = new MediaRetrievalPipeline();
      pipeline.updateSettings({ concurrencyLimit: 2, batchDelayMs: 0 });
      const jobs: MediaJob[] = posts.map((p, idx) => ({
        postId: p.id,
        shortcode: p.shortcode,
        postUrl: p.postUrl,
        candidateUrls: p.mediaRefs.map(r => r.url!).filter(Boolean),
        mediaType: 'image',
        priority: 1,
        status: 'pending',
        retryCount: 0,
        nextRetryAt: 0,
        createdAt: now + idx,
        updatedAt: now + idx,
      }));

      await pipeline.enqueueJobs(jobs);
      // After 220ms, FAST1, FAST2, and FAST3 must ALL have finished even though SLOW (450ms) is still running!
      await new Promise(r => setTimeout(r, 220));
      assert.ok(finishedOrder.includes('FAST1'));
      assert.ok(finishedOrder.includes('FAST2'));
      assert.ok(finishedOrder.includes('FAST3'));
      assert.ok(!finishedOrder.includes('SLOW'));

      await new Promise(r => setTimeout(r, 350));
      assert.equal(pipeline.getSnapshot().cached, 4);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('maps internal media statuses and errors to calm plain-English labels', () => {
    assert.equal(getFriendlyMediaStatusLabel('cached'), 'Saved offline');
    assert.equal(getFriendlyMediaStatusLabel('pending'), 'Queued');
    assert.equal(getFriendlyMediaStatusLabel('downloading'), 'Fetching preview');
    assert.equal(getFriendlyMediaStatusLabel('not_available'), 'Unavailable on Instagram');
    assert.equal(getFriendlyMediaStatusLabel('failed'), 'Needs retry');
    assert.equal(getFriendlyMediaStatusLabel('cancelled'), 'Skipped');

    assert.ok(getFriendlyMediaError('HTTP 429 rate limited').includes('temporarily paused'));
    assert.ok(getFriendlyMediaError('Preview timed out').includes('took too long'));
    assert.ok(getFriendlyMediaError('login-gated').includes('Private'));
  });

  it('extracts and splits caption highlight segments safely in real time', () => {
    assert.deepEqual(extractHighlightTerms('   '), []);
    assert.deepEqual(extractHighlightTerms('designing design #ux @studio'), [
      'designing',
      'design',
      'studio',
      'ux',
    ]);

    const segments = splitHighlightedText(
      'Designing a minimal design system for #UX in 2026!',
      'design #ux'
    );
    assert.deepEqual(
      segments.filter(s => s.match).map(s => s.text),
      ['Design', 'design', 'UX']
    );

    const escaped = splitHighlightedText('Cost is $10 (net) + c++', 'c++ (net)');
    assert.deepEqual(
      escaped.filter(s => s.match).map(s => s.text),
      ['(net)', 'c++']
    );

    assert.deepEqual(splitHighlightedText('Plain caption', ''), [
      { text: 'Plain caption', match: false },
    ]);
  });

  it('detects hidden caption matches beyond the clamped preview and auto-retries transient failures on init', async () => {
    const longCaption =
      'First line introducing a clean editorial layout.\nSecond line covering typography scale.\nThird line finally mentions secretkeyword deep in the caption.';
    assert.equal(hasHiddenCaptionMatch(longCaption, 'secretkeyword', 90, 2), true);
    assert.equal(hasHiddenCaptionMatch(longCaption, 'editorial', 90, 2), false);
    assert.equal(hasHiddenCaptionMatch(longCaption, 'missingword', 90, 2), false);

    const now = Date.now();
    await localDb.putMediaJob({
      postId: 'retry_transient',
      shortcode: 'RT1',
      postUrl: 'https://www.instagram.com/p/RT1/',
      candidateUrls: [],
      mediaType: 'image',
      priority: 1,
      status: 'failed',
      permanentFailure: false,
      retryCount: 2,
      nextRetryAt: now + 99999,
      createdAt: now,
      updatedAt: now,
    });
    await localDb.putMediaJob({
      postId: 'stay_unavailable',
      shortcode: 'NA1',
      postUrl: 'https://www.instagram.com/p/NA1/',
      candidateUrls: [],
      mediaType: 'image',
      priority: 1,
      status: 'not_available',
      permanentFailure: true,
      retryCount: 0,
      nextRetryAt: 0,
      createdAt: now,
      updatedAt: now,
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ success: false, statusType: 'not_found' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      const pipeline = new MediaRetrievalPipeline();
      pipeline.pause();
      await pipeline.init();
      const jobs = pipeline.getJobsList();
      const transientJob = jobs.find(j => j.postId === 'retry_transient');
      const permanentJob = jobs.find(j => j.postId === 'stay_unavailable');
      assert.equal(transientJob?.status, 'pending');
      assert.equal(transientJob?.retryCount, 0);
      assert.equal(permanentJob?.status, 'not_available');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('extracts JS-escaped contextJSON carousels with highest-res display_resources and exact dimensions', () => {
    const contextObj = {
      gql_data: {
        shortcode_media: {
          __typename: 'GraphSidecar',
          dimensions: { width: 1080, height: 1350 },
          owner: { username: 'editorial_press', full_name: 'Editorial Press' },
          edge_media_to_caption: {
            edges: [{ node: { text: 'Original 4:5 portrait carousel #editorial #design' } }],
          },
          taken_at_timestamp: 1741000000,
          edge_sidecar_to_children: {
            edges: [
              {
                node: {
                  is_video: false,
                  dimensions: { width: 1080, height: 1350 },
                  display_url: 'https://scontent.cdninstagram.com/v/t51/c0_fallback.jpg?oh=1&oe=2',
                  display_resources: [
                    { src: 'https://scontent.cdninstagram.com/v/t51/c0_640.jpg?oh=1&oe=2', config_width: 640, config_height: 800 },
                    { src: 'https://scontent.cdninstagram.com/v/t51/c0_1080.jpg?oh=1&oe=2', config_width: 1080, config_height: 1350 },
                  ],
                },
              },
              {
                node: {
                  is_video: false,
                  dimensions: { width: 1440, height: 960 },
                  display_resources: [
                    { src: 'https://scontent.cdninstagram.com/v/t51/c1_720.jpg?oh=1&oe=2', config_width: 720, config_height: 480 },
                    { src: 'https://scontent.cdninstagram.com/v/t51/c1_1440.jpg?oh=1&oe=2', config_width: 1440, config_height: 960 },
                  ],
                },
              },
            ],
          },
        },
      },
    };

    const escapedContext = JSON.stringify(JSON.stringify(contextObj));
    const embedHtml = `<html><body><script>window.__additional = {"contextJSON":${escapedContext}};</script></body></html>`;

    const parsed = parseEmbedHtml(
      embedHtml,
      'CTX_CARO',
      'https://www.instagram.com/p/CTX_CARO/',
      false
    );
    assert.ok(parsed);
    assert.equal(parsed?.success, true);
    assert.equal(parsed?.mediaType, 'carousel');
    assert.equal(parsed?.width, 1080);
    assert.equal(parsed?.height, 1350);
    assert.equal(parsed?.authorName, 'editorial_press');
    assert.equal(parsed?.slides?.length, 2);
    assert.ok(parsed?.slides?.[0].url.includes('c0_1080.jpg'));
    assert.equal(parsed?.slides?.[0].width, 1080);
    assert.equal(parsed?.slides?.[0].height, 1350);
    assert.ok(parsed?.slides?.[1].url.includes('c1_1440.jpg'));
    assert.equal(parsed?.slides?.[1].width, 1440);
    assert.equal(parsed?.slides?.[1].height, 960);
  });

  it('extracts carousel_media arrays with image_versions2/video_versions and deduplicates slides by CDN path', () => {
    const html = `
      <html><body><script>
        var data = {
          "carousel_media": [
            {
              "original_width": 1080,
              "original_height": 1440,
              "image_versions2": {
                "candidates": [
                  { "url": "https://scontent.cdninstagram.com/v/slide_a.jpg?oh=low", "width": 540, "height": 720 },
                  { "url": "https://scontent.cdninstagram.com/v/slide_a.jpg?oh=high", "width": 1080, "height": 1440 }
                ]
              }
            },
            {
              "original_width": 720,
              "original_height": 1280,
              "video_versions": [
                { "url": "https://scontent.cdninstagram.com/v/slide_b.mp4?oh=sd", "width": 360, "height": 640 },
                { "url": "https://scontent.cdninstagram.com/v/slide_b.mp4?oh=hd", "width": 720, "height": 1280 }
              ]
            }
          ]
        };
      </script></body></html>
    `;

    const parsed = parseEmbedHtml(html, 'CM_1', 'https://www.instagram.com/p/CM_1/', false);
    assert.ok(parsed);
    assert.equal(parsed?.mediaType, 'carousel');
    assert.equal(parsed?.slides?.length, 2);
    assert.ok(parsed?.slides?.[0].url.includes('oh=high'));
    assert.equal(parsed?.slides?.[0].width, 1080);
    assert.equal(parsed?.slides?.[0].height, 1440);
    assert.equal(parsed?.slides?.[1].type, 'video');
    assert.ok(parsed?.slides?.[1].url.includes('oh=hd'));

    const deduped = dedupeSlides([
      { url: 'https://scontent.cdninstagram.com/v/dup.jpg?sig=old', type: 'image', width: 640, height: 640 },
      { url: 'https://scontent.cdninstagram.com/v/dup.jpg?sig=new', type: 'image', width: 1080, height: 1350 },
      { url: 'https://scontent.cdninstagram.com/v/other.jpg?sig=1', type: 'image', width: 800, height: 1000 },
    ]);
    assert.equal(deduped.length, 2);
    assert.ok(deduped[0].url.includes('sig=new'));
    assert.equal(deduped[0].width, 1080);
    assert.equal(deduped[0].height, 1350);
  });

  it('caches secondary carousel slides offline under postId__slide_idx and persists image dimensions', async () => {
    const now = Date.now();
    const post: Post = {
      id: 'bm_CARO_CACHE',
      instagramPostId: 'CARO_CACHE',
      canonicalUrl: 'https://www.instagram.com/p/CARO_CACHE/',
      postUrl: 'https://www.instagram.com/p/CARO_CACHE/',
      shortcode: 'CARO_CACHE',
      mediaType: 'image',
      creatorUsername: 'studio',
      caption: '',
      tags: [],
      collectionIds: [],
      mediaRefs: [],
      createdAt: now,
      importedAt: now,
      lastAccessedAt: now,
      bookmarkStatus: 'imported',
      mediaStatus: 'pending',
    };
    await localDb.putBookmark(post);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr === '/api/fetch-post') {
        return new Response(
          JSON.stringify({
            success: true,
            statusType: 'ok',
            mediaType: 'carousel',
            width: 1080,
            height: 1350,
            thumbnailUrl: 'https://scontent.cdninstagram.com/s0.jpg',
            mediaUrl: 'https://scontent.cdninstagram.com/s0.jpg',
            slides: [
              { url: 'https://scontent.cdninstagram.com/s0.jpg', type: 'image', width: 1080, height: 1350 },
              { url: 'https://scontent.cdninstagram.com/s1.jpg', type: 'image', width: 1440, height: 1080 },
              { url: 'https://scontent.cdninstagram.com/s2.jpg', type: 'image', width: 1080, height: 1080 },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.startsWith('/api/proxy-image')) {
        if (urlStr.includes('s2.jpg')) {
          return new Response('Upstream error', { status: 404 });
        }
        return new Response(new Uint8Array(256).fill(4), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    try {
      const pipeline = new MediaRetrievalPipeline();
      pipeline.updateSettings({ concurrencyLimit: 1, batchDelayMs: 0 });
      pipeline.enqueuePost(post, 1);
      await new Promise(resolve => setTimeout(resolve, 600));

      const storedPost = (await localDb.getAllBookmarks()).find(p => p.id === post.id)!;
      assert.equal(storedPost.mediaStatus, 'cached');
      assert.equal(storedPost.mediaType, 'carousel');
      assert.equal(storedPost.mediaRefs[0]?.width, 1080);
      assert.equal(storedPost.mediaRefs[0]?.height, 1350);
      assert.equal(storedPost.additionalSlides?.length, 3);
      assert.notEqual(await localDb.getMediaBlob(post.id), null);
      assert.notEqual(await localDb.getMediaBlob(`${post.id}__slide_1`), null);
      // Slide 2 failed with 404 but must NOT fail the whole post
      assert.equal(await localDb.getMediaBlob(`${post.id}__slide_2`), null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('detects empty Polaris JS shells and EmbedBrokenMedia HTML so crawler UAs trigger cleanly', () => {
    const polarisShell =
      '<html><head><title>Instagram</title></head><body><script type="application/json" data-sjs>{"require":[["ScheduledServerJS","handle",null,[{"Polaris":true}]]]}</script></body></html>';
    assert.equal(isPolarisShellHtml(polarisShell), true);

    const validEmbed =
      '<html><body><script>window.__additionalDataLoaded({"contextJSON":"{\\"gql_data\\":{}}"})</script></body></html>';
    assert.equal(isPolarisShellHtml(validEmbed), false);

    const brokenEmbed =
      '<div class="EmbedBrokenMedia"><p>The link to this photo or video may be broken</p></div>';
    assert.equal(isEmbedBrokenHtml(brokenEmbed), true);
    assert.equal(isPolarisShellHtml(brokenEmbed), false);
  });

  it('removes built-in sample posts (p1-p8) and unused default collections without touching user-saved posts', async () => {
    const now = Date.now();
    await localDb.bulkPutCollections([
      { id: 'c1', name: 'UI & Design Inspiration', createdAt: now },
      { id: 'c2', name: 'Reels & Videos', createdAt: now },
      { id: 'custom_1', name: 'My Real Collection', createdAt: now },
    ]);
    await localDb.bulkPutBookmarks([
      {
        id: 'p1',
        instagramPostId: 'C1sGmM6vlgu',
        canonicalUrl: 'https://www.instagram.com/p/C1sGmM6vlgu/',
        postUrl: 'https://www.instagram.com/p/C1sGmM6vlgu/',
        shortcode: 'C1sGmM6vlgu',
        mediaType: 'carousel',
        thumbnailUrl: '/thumbnails/C1sGmM6vlgu.jpg',
        creatorUsername: 'uiux_daily',
        caption: 'sample',
        tags: [],
        collectionIds: ['c1'],
        mediaRefs: [],
        createdAt: now,
        importedAt: now,
        lastAccessedAt: now,
        bookmarkStatus: 'imported',
        mediaStatus: 'cached',
      },
      {
        id: 'bm_user_real',
        instagramPostId: 'USER123',
        canonicalUrl: 'https://www.instagram.com/p/USER123/',
        postUrl: 'https://www.instagram.com/p/USER123/',
        shortcode: 'USER123',
        mediaType: 'image',
        thumbnailUrl: 'https://scontent.cdninstagram.com/real.jpg',
        creatorUsername: 'real_creator',
        caption: 'real user post',
        tags: ['real'],
        collectionIds: ['custom_1', 'c2'],
        mediaRefs: [],
        createdAt: now,
        importedAt: now,
        lastAccessedAt: now,
        bookmarkStatus: 'imported',
        mediaStatus: 'cached',
      },
    ]);

    const res = await localDb.removeSeededSampleData();
    assert.equal(res.removedPosts, 1);
    assert.equal(res.removedCollections, 1); // c1 removed (unused), c2 kept (referenced by user post!)

    const remainingPosts = await localDb.getAllBookmarks();
    assert.equal(remainingPosts.length, 1);
    assert.equal(remainingPosts[0].id, 'bm_user_real');

    const remainingCols = await localDb.getAllCollections();
    const colIds = remainingCols.map(c => c.id).sort();
    assert.deepEqual(colIds, ['c2', 'custom_1']);
  });

  it('blocks static Instagram logo/rsrc.php placeholder assets and cleans up previously saved placeholder blobs', async () => {
    const logoUrl = 'https://static.cdninstagram.com/rsrc.php/yO/r/Ny6hrBVLYjl.webp';
    const pngIcon = 'https://www.instagram.com/static/images/ico/favicon-192.png';
    const realMedia = 'https://scontent-sin6-3.cdninstagram.com/v/t51.75761-15/real_photo.jpg?oh=1&oe=2';

    assert.equal(isPlaceholderMediaUrl(logoUrl), true);
    assert.equal(isPlaceholderMediaUrl(pngIcon), true);
    assert.equal(isPlaceholderInstagramMediaUrl(logoUrl), true);
    assert.equal(isPlaceholderMediaUrl(realMedia), false);
    assert.equal(isPlaceholderInstagramMediaUrl(realMedia), false);
    assert.equal(validateAllowedUrl(logoUrl, 'proxy'), null);
    assert.equal(validateAllowedUrl(pngIcon, 'proxy'), null);
    assert.notEqual(validateAllowedUrl(realMedia, 'proxy'), null);

    const now = Date.now();
    await localDb.putBookmark({
      id: 'bm_logo',
      instagramPostId: 'LOGO1',
      canonicalUrl: 'https://www.instagram.com/p/LOGO1/',
      postUrl: 'https://www.instagram.com/p/LOGO1/',
      shortcode: 'LOGO1',
      mediaType: 'image',
      thumbnailUrl: logoUrl,
      mediaUrl: logoUrl,
      creatorUsername: 'instagram_user',
      caption: '',
      tags: [],
      collectionIds: [],
      mediaRefs: [{ url: logoUrl, type: 'image' }],
      createdAt: now,
      importedAt: now,
      lastAccessedAt: now,
      bookmarkStatus: 'imported',
      mediaStatus: 'cached',
    });
    await localDb.putMediaBlob({
      postId: 'bm_logo',
      blob: new Blob([new Uint8Array(2712)], { type: 'image/webp' }),
      mimeType: 'image/webp',
      mediaKind: 'image',
      byteSize: 2712,
      lastAccessedAt: now,
      createdAt: now,
      pinned: false,
    });

    const cleaned = await localDb.cleanupPlaceholderMedia();
    assert.equal(cleaned.cleanedCount, 1);

    const updated = (await localDb.getAllBookmarks()).find(p => p.id === 'bm_logo')!;
    assert.equal(updated.thumbnailUrl, undefined);
    assert.equal(updated.mediaUrl, undefined);
    assert.equal(updated.mediaRefs.length, 0);
    assert.equal(updated.mediaStatus, 'pending');
    assert.equal(await localDb.getMediaBlob('bm_logo'), null);
  });

  it('parses oe= CDN expiry timestamps, ig_cache_key dedup keys, crop flags, and magic bytes', () => {
    const pastSec = Math.floor((Date.now() - 3600_000) / 1000);
    const futureSec = Math.floor((Date.now() + 7200_000) / 1000);
    const expiredUrl = `https://scontent-sin6-2.cdninstagram.com/v/t51.2885-15/abc.jpg?oe=${pastSec.toString(16).toUpperCase()}&ig_cache_key=MTIzNDU2`;
    const freshUrl = `https://scontent-hkg1-1.cdninstagram.com/v/t51.2885-15/abc.jpg?oe=${futureSec.toString(16).toUpperCase()}&ig_cache_key=MTIzNDU2`;

    assert.equal(extractCdnExpiryMs(expiredUrl), pastSec * 1000);
    assert.equal(isCdnUrlExpired(expiredUrl), true);
    assert.equal(isCdnUrlExpired(freshUrl), false);

    assert.equal(extractIgCacheKey(expiredUrl), 'MTIzNDU2');
    assert.equal(getMediaDedupeKey(expiredUrl), getMediaDedupeKey(freshUrl));

    assert.equal(isCroppedInstagramUrl('https://scontent.cdninstagram.com/v/t51/s640x640/p.jpg'), true);
    assert.equal(isCroppedInstagramUrl('https://scontent.cdninstagram.com/v/t51/c0.120.720.720a/p.jpg'), true);
    assert.equal(isCroppedInstagramUrl('https://scontent.cdninstagram.com/v/t51/p.jpg'), false);

    // Magic bytes
    assert.equal(inspectMediaMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])).detectedMime, 'image/jpeg');
    assert.equal(inspectMediaMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])).detectedMime, 'image/png');
    assert.equal(inspectMediaMagicBytes(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0])).detectedMime, 'image/gif');
    assert.equal(
      inspectMediaMagicBytes(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])).detectedMime,
      'image/webp'
    );
    assert.equal(
      inspectMediaMagicBytes(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32])).detectedMime,
      'video/mp4'
    );
    assert.equal(
      inspectMediaMagicBytes(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66])).detectedMime,
      'image/avif'
    );
    assert.equal(inspectMediaMagicBytes(new TextEncoder().encode('<!DOCTYPE html><html>')).valid, false);
  });

  it('extracts Instagram URLs from messy text including /share/ links and detects login/challenge paths', () => {
    const text =
      'Check out https://www.instagram.com/p/DLQJnnqu4eH/?igsh=abc, also this reel https://instagram.com/share/reel/XYZ987654/ and dupe https://www.instagram.com/p/DLQJnnqu4eH/';
    const urls = extractInstagramUrlsFromText(text);
    assert.equal(urls.length, 2);
    assert.ok(urls.some(u => u.includes('/p/DLQJnnqu4eH')));
    assert.ok(urls.some(u => u.includes('/share/reel/XYZ987654')));

    const shareUrl = 'https://www.instagram.com/share/p/ABC12345/?utm_source=ig_web';
    assert.equal(extractShortcode(shareUrl), 'ABC12345');
    assert.equal(canonicalizeInstagramUrl(shareUrl)?.canonicalUrl, 'https://www.instagram.com/share/p/ABC12345/');

    assert.equal(isLoginOrChallengePath('/accounts/login/?next=/p/abc'), true);
    assert.equal(isLoginOrChallengePath('/consent/?flow=ig'), true);
    assert.equal(isLoginOrChallengePath('/privacy/checks/'), true);
    assert.equal(isLoginOrChallengePath('/sorry/index'), true);
    assert.equal(isLoginOrChallengePath('/p/DLQJnnqu4eH/'), false);
  });

  it('cascades deleteBookmark to poster, thumb, and slide blobs and evicts unpinned videos before thumbnails', async () => {
    const now = Date.now();
    const post: Post = {
      id: 'bm_casc',
      instagramPostId: 'CASC1',
      canonicalUrl: 'https://www.instagram.com/p/CASC1/',
      postUrl: 'https://www.instagram.com/p/CASC1/',
      shortcode: 'CASC1',
      mediaType: 'carousel',
      creatorUsername: 'tester',
      caption: '',
      tags: [],
      collectionIds: [],
      mediaRefs: [],
      createdAt: now,
      importedAt: now,
      lastAccessedAt: now,
      bookmarkStatus: 'imported',
      mediaStatus: 'cached',
    };
    await localDb.putBookmark(post);
    const smallBlob = new Blob([new Uint8Array(400).fill(1)], { type: 'image/jpeg' });
    for (const key of ['bm_casc', 'bm_casc__poster', 'bm_casc__thumb', 'bm_casc__slide_1']) {
      await localDb.putMediaBlob(
        {
          postId: key,
          blob: smallBlob,
          mimeType: 'image/jpeg',
          mediaKind: 'image',
          byteSize: 400,
          lastAccessedAt: now,
          createdAt: now,
          pinned: false,
        },
        10 * 1024 * 1024
      );
    }

    await localDb.deleteBookmark('bm_casc');
    assert.equal(await localDb.getMediaBlob('bm_casc'), null);
    assert.equal(await localDb.getMediaBlob('bm_casc__poster'), null);
    assert.equal(await localDb.getMediaBlob('bm_casc__thumb'), null);
    assert.equal(await localDb.getMediaBlob('bm_casc__slide_1'), null);

    // LRU video-first eviction: older image thumbnail should survive while newer unpinned video is evicted
    await localDb.putMediaBlob(
      {
        postId: 'old_thumb',
        blob: new Blob([new Uint8Array(300).fill(2)], { type: 'image/webp' }),
        mimeType: 'image/webp',
        mediaKind: 'image',
        byteSize: 300,
        lastAccessedAt: now - 10_000,
        createdAt: now - 10_000,
        pinned: false,
      },
      10 * 1024 * 1024
    );
    await localDb.putMediaBlob(
      {
        postId: 'new_video',
        blob: new Blob([new Uint8Array(700).fill(3)], { type: 'video/mp4' }),
        mimeType: 'video/mp4',
        mediaKind: 'video',
        byteSize: 700,
        lastAccessedAt: now,
        createdAt: now,
        pinned: false,
      },
      10 * 1024 * 1024
    );

    await localDb.enforceCacheLimit(500);
    assert.equal(await localDb.getMediaBlob('new_video'), null);
    assert.notEqual(await localDb.getMediaBlob('old_thumb'), null);
  });

  it('auto-flags repeated identical small image blobs (>= 3 distinct posts) as placeholder_suspected', async () => {
    const now = Date.now();
    const identicalBytes = new Uint8Array(2048).fill(77);
    const posts: Post[] = ['DUP_P1', 'DUP_P2', 'DUP_P3'].map(sc => ({
      id: `dup_${sc}`,
      instagramPostId: sc,
      canonicalUrl: `https://www.instagram.com/p/${sc}/`,
      postUrl: `https://www.instagram.com/p/${sc}/`,
      shortcode: sc,
      mediaType: 'image',
      creatorUsername: 'tester',
      caption: '',
      tags: [],
      collectionIds: [],
      mediaRefs: [{ url: `https://scontent.cdninstagram.com/${sc}.jpg`, type: 'image' }],
      createdAt: now,
      importedAt: now,
      lastAccessedAt: now,
      bookmarkStatus: 'imported',
      mediaStatus: 'pending',
    }));
    await localDb.bulkPutBookmarks(posts);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(identicalBytes, {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      })) as typeof fetch;

    try {
      const pipeline = new MediaRetrievalPipeline();
      pipeline.updateSettings({ concurrencyLimit: 1, batchDelayMs: 0 });
      await pipeline.enqueueJobs(
        posts.map(p => ({
          postId: p.id,
          shortcode: p.shortcode,
          postUrl: p.postUrl,
          candidateUrls: p.mediaRefs.map(r => r.url!).filter(Boolean),
          mediaType: 'image',
          priority: 1,
          status: 'pending',
          retryCount: 0,
          nextRetryAt: 0,
          createdAt: now,
          updatedAt: now,
        }))
      );
      await new Promise(r => setTimeout(r, 350));

      const jobs = pipeline.getJobsList();
      const third = jobs.find(j => j.postId === 'dup_DUP_P3');
      assert.equal(third?.reasonCode, 'placeholder_suspected');
      assert.ok(pipeline.getSnapshot().suspectedPlaceholderCount >= 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('retries aborted/timed-out fetches transiently instead of marking them permanently unavailable', async () => {
    const now = Date.now();
    const post: Post = {
      id: 'timeout_p1',
      instagramPostId: 'TMO1',
      canonicalUrl: 'https://www.instagram.com/p/TMO1/',
      postUrl: 'https://www.instagram.com/p/TMO1/',
      shortcode: 'TMO1',
      mediaType: 'image',
      creatorUsername: 'tester',
      caption: '',
      tags: [],
      collectionIds: [],
      mediaRefs: [{ url: 'https://scontent.cdninstagram.com/TMO1.jpg', type: 'image' }],
      createdAt: now,
      importedAt: now,
      lastAccessedAt: now,
      bookmarkStatus: 'imported',
      mediaStatus: 'pending',
    };
    await localDb.putBookmark(post);

    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      if (calls === 1) {
        const err = new Error('Request timed out');
        err.name = 'TimeoutError';
        throw err;
      }
      return new Response(new Uint8Array(512).fill(9), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }) as typeof fetch;

    try {
      const pipeline = new MediaRetrievalPipeline();
      pipeline.updateSettings({ concurrencyLimit: 1, batchDelayMs: 0 });
      await pipeline.enqueueJobs([
        {
          postId: post.id,
          shortcode: post.shortcode,
          postUrl: post.postUrl,
          candidateUrls: ['https://scontent.cdninstagram.com/TMO1.jpg'],
          mediaType: 'image',
          priority: 1,
          status: 'pending',
          retryCount: 0,
          nextRetryAt: 0,
          createdAt: now,
          updatedAt: now,
        },
      ]);
      await new Promise(r => setTimeout(r, 200));
      const job = pipeline.getJobsList().find(j => j.postId === post.id);
      assert.ok(job && job.status !== 'not_available');
      assert.ok(!job?.permanentFailure);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});


