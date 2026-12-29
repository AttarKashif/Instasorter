import 'fake-indexeddb/auto';
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { localDb } from '../src/storage/indexedDbStore';
import { bulkImporter } from '../src/import/bulkImporter';
import { extractSafeInstagramZip } from '../src/import/archiveValidator';
import { parseExportText } from '../src/import/parsers';
import { MediaRetrievalPipeline } from '../src/media/mediaPipeline';
import { BookmarkSearchIndex, parseSearchQueryOperators } from '../src/search/searchIndex';
import { encodeSyncPayloadGzip, decodeSyncPayloadBytes } from '../src/sync/googleDriveSync';
import {
  filterPostsForExport,
  buildExportLabel,
  isUnfilteredExport,
  computeBackupRestorePreview,
} from '../src/utils/exportLibrary';
import {
  matchesAutoRule,
  applyAutoRulesToPost,
  applyAutoRulesToLibrary,
} from '../src/utils/autoRules';
import { findDuplicatePosts } from '../src/utils/libraryTools';
import { evaluateSmartCollection, describeSmartRules } from '../src/utils/smartCollections';
import type { AutoTagRule } from '../src/types';
import {
  isSafeHttpUrl,
  sanitizeText,
  decodeMetaMojibake,
  decodeHtmlEntities,
  canonicalizeInstagramUrl,
  isInstagramPostUrl,
  extractShortcode,
  getPostDisplayUrl,
  isPlaceholderInstagramMediaUrl,
  isVideoMediaUrl,
} from '../src/utils/instagram';
import {
  extractCdnExpiryMs,
  isCdnUrlExpired,
  extractIgCacheKey,
  getMediaDedupeKey,
  isCroppedInstagramUrl,
  estimateInstagramUrlResolution,
  isLikelyAvatarOrMicroThumb,
  scoreInstagramImageCandidate,
  extractInstagramUrlsFromText,
  inspectMediaMagicBytes,
  isLoginOrChallengePath,
  shortcodeToMediaId,
  stripJsonSecurityPrefix,
  isSoftRateLimitMessage,
  decodeBasicHtmlEntities,
} from '../shared/instagramConfig';
import {
  extractJsonLdPost,
  parseEmbedHtml,
  parseGraphQlPostPayload,
  extractAnonTokensFromHtml,
  dedupeSlides,
  getCachedPost,
  setCachedPost,
  clearPostMetadataCache,
  isPolarisShellHtml,
  isEmbedBrokenHtml,
  isPlaceholderMediaUrl,
  isLikelyVideoUrl,
  parseGeoblockPayload,
  parseOEmbedPayload,
  mergePostPayloads,
  validateAllowedUrl,
} from '../server';
import { getFriendlyMediaStatusLabel, getFriendlyMediaError } from '../src/utils/mediaStatus';
import { extractHighlightTerms, splitHighlightedText, hasHiddenCaptionMatch } from '../src/utils/highlightText';
import { MediaJob, Post } from '../src/types';
import {
  createOAuthState,
  consumeOAuthState,
  sanitizeInstagramAuthCode,
  saveInstagramSession,
  getInstagramSession,
  deleteInstagramSession,
  renderOAuthCallbackHtml,
  isAllowedRequestOrigin,
} from '../server/instagramOAuth';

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

    const pipeline = new MediaRetrievalPipeline({
      rateLimitCooldownMs: 80,
      retryBackoffMs: [80, 160, 320, 640],
    });
    try {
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
      await new Promise(resolve => setTimeout(resolve, 1200));

      const snap = pipeline.getSnapshot();
      assert.ok(maxObservedInFlight <= 2);
      assert.equal(snap.cached, 2);
      assert.equal(snap.notAvailable, 1);
      assert.equal(permAttempts, 1);
    } finally {
      pipeline.pause();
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

    const pipeline = new MediaRetrievalPipeline({
      rateLimitCooldownMs: 80,
      retryBackoffMs: [80, 160, 320, 640],
    });
    try {
      pipeline.updateSettings({ concurrencyLimit: 1, batchDelayMs: 10 });

      let emittedEvent: any = null;
      const unsub = pipeline.subscribeComplete(ev => {
        emittedEvent = ev;
      });

      pipeline.enqueuePost(post, 1);
      await new Promise(resolve => setTimeout(resolve, 900));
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
      pipeline.pause();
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

  it('converts Instagram shortcodes to 64-bit numeric media IDs and strips XSSI prefixes cleanly', () => {
    assert.equal(shortcodeToMediaId('B'), '1');
    assert.equal(shortcodeToMediaId('Cz_1aBc'), (() => {
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
      let id = 0n;
      for (const ch of 'Cz_1aBc') id = id * 64n + BigInt(alphabet.indexOf(ch));
      return id.toString(10);
    })());
    assert.equal(shortcodeToMediaId(''), null);
    assert.equal(shortcodeToMediaId('../etc/passwd'), null);

    assert.equal(stripJsonSecurityPrefix('for (;;);{"data":{}}'), '{"data":{}}');
    assert.equal(stripJsonSecurityPrefix('while(1); {"ok":true}'), '{"ok":true}');
    assert.equal(isSoftRateLimitMessage('Please wait a few minutes before you try again.'), true);
    assert.equal(isSoftRateLimitMessage('feedback_required'), true);
    assert.equal(isSoftRateLimitMessage('Normal error'), false);
    assert.equal(decodeBasicHtmlEntities('a\\u003Db\\u0026c\\u003Ctag\\u003E'), 'a=b&c<tag>');
  });

  it('parses GraphQL xdt_shortcode_media and web_info carousel payloads with for(;;); prefix and detects soft rate limits', () => {
    const gqlResponse = `for (;;);${JSON.stringify({
      data: {
        xdt_shortcode_media: {
          __typename: 'GraphSidecar',
          dimensions: { width: 1080, height: 1350 },
          owner: { username: 'design_archive', full_name: 'Design Archive' },
          edge_media_to_caption: { edges: [{ node: { text: 'Brutalist grid study #architecture' } }] },
          taken_at_timestamp: 1710000000,
          edge_sidecar_to_children: {
            edges: [
              { node: { display_url: 'https://scontent.cdninstagram.com/gql_slide_1.jpg', dimensions: { width: 1080, height: 1350 } } },
              { node: { display_url: 'https://scontent.cdninstagram.com/gql_slide_2.jpg', dimensions: { width: 1080, height: 1350 } } },
            ],
          },
        },
      },
    })}`;
    const parsedGql = parseGraphQlPostPayload(
      gqlResponse,
      'GQL123',
      'https://www.instagram.com/p/GQL123/',
      false,
      'graphql'
    );
    assert.ok(parsedGql && parsedGql.success);
    assert.equal(parsedGql.mediaType, 'carousel');
    assert.equal(parsedGql.slides?.length, 2);
    assert.equal(parsedGql.authorName, 'design_archive');
    assert.equal(parsedGql.authorFullName, 'Design Archive');
    assert.equal(parsedGql.width, 1080);
    assert.equal(parsedGql.height, 1350);
    assert.equal(parsedGql.sourceStrategy, 'graphql');

    const webInfoResponse = JSON.stringify({
      data: {
        xdt_api__v1__media__shortcode__web_info: {
          items: [
            {
              media_type: 2,
              user: { username: 'motion_lab' },
              caption: { text: 'Spring animation demo' },
              image_versions2: { candidates: [{ url: 'https://scontent.cdninstagram.com/poster_1.jpg', width: 720, height: 1280 }] },
              video_versions: [{ url: 'https://scontent.cdninstagram.com/reel_1.mp4', width: 720, height: 1280 }],
            },
          ],
        },
      },
    });
    const parsedInfo = parseGraphQlPostPayload(
      webInfoResponse,
      'WEBINFO1',
      'https://www.instagram.com/reel/WEBINFO1/',
      true,
      'media-info'
    );
    assert.ok(parsedInfo && parsedInfo.success);
    assert.equal(parsedInfo.mediaType, 'video');
    assert.equal(parsedInfo.authorName, 'motion_lab');
    assert.equal(parsedInfo.thumbnailUrl, 'https://scontent.cdninstagram.com/poster_1.jpg');
    assert.equal(parsedInfo.mediaUrl, 'https://scontent.cdninstagram.com/reel_1.mp4');

    const softRateLimit = parseGraphQlPostPayload(
      'for (;;);{"message":"Please wait a few minutes before you try again.","status":"fail"}',
      'RL123',
      'https://www.instagram.com/p/RL123/',
      false
    );
    assert.ok(softRateLimit && !softRateLimit.success);
    assert.equal(softRateLimit.statusType, 'rate_limited');
  });

  it('extracts anonymous LSD/CSRF tokens from HTML and aliases cache entries by shortcode across /p/ and /reel/', () => {
    const html = `<script>["LSD",[],{"token":"AVp12345_test"},323]; var c={"csrf_token":"csrfTokenExample99"};</script>`;
    const tokens = extractAnonTokensFromHtml(html);
    assert.equal(tokens.lsdToken, 'AVp12345_test');
    assert.equal(tokens.csrfToken, 'csrfTokenExample99');

    clearPostMetadataCache();
    setCachedPost('https://www.instagram.com/p/ALIAS99/', {
      success: true,
      statusType: 'ok',
      shortcode: 'ALIAS99',
      canonicalUrl: 'https://www.instagram.com/p/ALIAS99/',
      thumbnailUrl: 'https://scontent.cdninstagram.com/alias99.jpg',
      mediaUrl: 'https://scontent.cdninstagram.com/alias99.jpg',
      mediaType: 'image',
    });
    const reelHit = getCachedPost('https://www.instagram.com/reel/ALIAS99/', 'ALIAS99');
    assert.ok(reelHit && reelHit.success);
    assert.equal(reelHit.shortcode, 'ALIAS99');
  });

  it('preserves opaque /share/reel/ links, prefers poster thumbnails for Reels, and unblocks priority-3 Reel jobs', async () => {
    const shareReel = canonicalizeInstagramUrl('https://www.instagram.com/share/reel/BAxyz123456/?utm_source=ig');
    assert.equal(shareReel.canonicalUrl, 'https://www.instagram.com/share/reel/BAxyz123456/');
    assert.equal(shareReel.isReel, true);

    assert.equal(isVideoMediaUrl('https://scontent.cdninstagram.com/v/reel.mp4?oh=1'), true);
    assert.equal(isVideoMediaUrl('https://scontent.cdninstagram.com/v/poster.jpg?oh=1'), false);

    const now = Date.now();
    const reelPost: Post = {
      id: 'bm_REEL_FIX_1',
      instagramPostId: 'REEL_FIX_1',
      canonicalUrl: 'https://www.instagram.com/reel/REEL_FIX_1/',
      postUrl: 'https://www.instagram.com/reel/REEL_FIX_1/',
      shortcode: 'REEL_FIX_1',
      mediaType: 'video',
      isReel: true,
      thumbnailUrl: 'https://scontent.cdninstagram.com/v/reel_poster.jpg?oh=1',
      mediaUrl: 'https://scontent.cdninstagram.com/v/reel_video.mp4?oh=1',
      creatorUsername: 'reel_creator',
      caption: 'Reel test',
      tags: [],
      collectionIds: [],
      mediaRefs: [],
      createdAt: now,
      importedAt: now,
      lastAccessedAt: now,
      bookmarkStatus: 'imported',
      mediaStatus: 'pending',
    };
    assert.equal(
      getPostDisplayUrl(reelPost),
      'https://scontent.cdninstagram.com/v/reel_poster.jpg?oh=1'
    );

    await localDb.putBookmark(reelPost);
    await localDb.putMediaJob({
      postId: reelPost.id,
      shortcode: reelPost.shortcode,
      postUrl: reelPost.postUrl,
      candidateUrls: [],
      mediaType: 'video',
      priority: 3,
      status: 'pending',
      retryCount: 0,
      nextRetryAt: 0,
      createdAt: now,
      updatedAt: now,
    });

    const pipeline = new MediaRetrievalPipeline();
    pipeline.pause();
    await pipeline.init([reelPost]);
    const upgradedJob = (await localDb.getAllMediaJobs()).find(j => j.postId === reelPost.id);
    assert.ok(upgradedJob);
    assert.equal(upgradedJob.priority, 1);

    const newReelPost: Post = {
      ...reelPost,
      id: 'bm_REEL_FIX_2',
      instagramPostId: 'REEL_FIX_2',
      shortcode: 'REEL_FIX_2',
      canonicalUrl: 'https://www.instagram.com/reel/REEL_FIX_2/',
      postUrl: 'https://www.instagram.com/reel/REEL_FIX_2/',
    };
    pipeline.enqueuePost(newReelPost);
    await new Promise(r => setTimeout(r, 20));
    const newJob = (await localDb.getAllMediaJobs()).find(j => j.postId === newReelPost.id);
    assert.ok(newJob);
    assert.equal(newJob.priority, 1);
  });

  it('parses Meta exported collections array (Name/Type/Privacy/Update time/dict) and merges collections onto existing posts', async () => {
    const existingPost: Post = {
      id: 'bm_COL_EXIST',
      instagramPostId: 'COL_EXIST',
      canonicalUrl: 'https://www.instagram.com/p/COL_EXIST/',
      postUrl: 'https://www.instagram.com/p/COL_EXIST/',
      shortcode: 'COL_EXIST',
      mediaType: 'image',
      creatorUsername: 'arch_daily',
      caption: 'Already saved post',
      tags: [],
      collectionIds: [],
      mediaRefs: [],
      createdAt: 1759577272000,
      importedAt: 1759577272000,
      lastAccessedAt: 1759577272000,
      bookmarkStatus: 'imported',
      mediaStatus: 'pending',
    };
    await localDb.putBookmark(existingPost);

    const collectionExportJson = JSON.stringify([
      {
        timestamp: 1759577272,
        media: [],
        label_values: [
          { label: 'Name', value: 'Saved Favorites' },
          { label: 'Type', value: 'Default' },
          { label: 'Privacy', value: 'Private' },
          { label: 'Update time', timestamp_value: 1760038303 },
          {
            dict: [
              {
                dict: [
                  { label: 'URL', value: 'https://www.instagram.com/p/COL_EXIST/' },
                  { label: 'Post Owner', value: 'arch_daily' },
                ],
                title: '',
              },
              {
                dict: [
                  { label: 'URL', value: 'https://www.instagram.com/reel/COL_NEW1/' },
                  { label: 'Post Owner', value: 'motion_lab' },
                ],
                title: '',
              },
            ],
            title: '',
          },
        ],
      },
    ]);

    const parsed = parseExportText(collectionExportJson, 'saved_collections.json');
    assert.equal(parsed.errors.length, 0);
    assert.equal(parsed.discoveredCollections.length, 1);
    assert.equal(parsed.discoveredCollections[0].name, 'Saved Favorites');
    assert.equal(parsed.discoveredCollections[0].createdAt, 1760038303 * 1000);
    assert.equal(parsed.candidates.length, 2);
    assert.deepEqual(parsed.candidates[0].collectionNames, ['Saved Favorites']);
    assert.deepEqual(parsed.candidates[1].collectionNames, ['Saved Favorites']);

    const res = await bulkImporter.importRawBytes(
      'saved_collections.json',
      strToU8(collectionExportJson)
    );
    assert.equal(res.createdCollections.length, 1);
    const colId = res.createdCollections[0].id;
    assert.equal(res.createdPosts.length, 1);
    assert.deepEqual(res.createdPosts[0].collectionIds, [colId]);
    assert.equal(res.updatedPosts.length, 1);
    assert.equal(res.updatedPosts[0].id, 'bm_COL_EXIST');
    assert.deepEqual(res.updatedPosts[0].collectionIds, [colId]);

    const storedExisting = (await localDb.getAllBookmarks()).find(p => p.id === 'bm_COL_EXIST')!;
    assert.deepEqual(storedExisting.collectionIds, [colId]);
  });

  it('filters exported posts accurately by media type, fetch status, workflow status, collection, and favorites', () => {
    const base: Post = {
      id: 'p1',
      instagramPostId: 'P1',
      canonicalUrl: 'https://www.instagram.com/p/P1/',
      postUrl: 'https://www.instagram.com/p/P1/',
      shortcode: 'P1',
      mediaType: 'image',
      creatorUsername: 'u1',
      caption: '',
      tags: [],
      collectionIds: ['c1'],
      mediaRefs: [],
      createdAt: 1,
      importedAt: 1,
      lastAccessedAt: 1,
      bookmarkStatus: 'imported',
      mediaStatus: 'cached',
    };
    const posts: Post[] = [
      { ...base, id: 'img_cached', mediaType: 'image', mediaStatus: 'cached', isFavorite: true },
      { ...base, id: 'reel_unavail', mediaType: 'video', isReel: true, mediaStatus: 'not_available', collectionIds: ['c2'] },
      { ...base, id: 'car_pending', mediaType: 'carousel', mediaStatus: 'downloading', actionStatus: 'to_try' },
      { ...base, id: 'reel_failed', mediaType: 'video', isReel: true, mediaStatus: 'failed' },
    ];

    assert.equal(
      isUnfilteredExport({ mediaTypes: [], mediaStatuses: [] }),
      true
    );
    assert.deepEqual(
      filterPostsForExport(posts, { mediaTypes: ['video'], mediaStatuses: ['not_available'] }).map(p => p.id),
      ['reel_unavail']
    );
    assert.deepEqual(
      filterPostsForExport(posts, { mediaTypes: [], mediaStatuses: ['pending'] }).map(p => p.id),
      ['car_pending']
    );
    assert.deepEqual(
      filterPostsForExport(posts, { mediaTypes: [], mediaStatuses: [], favoritesOnly: true }).map(p => p.id),
      ['img_cached']
    );
    assert.deepEqual(
      filterPostsForExport(posts, { mediaTypes: [], mediaStatuses: [], collectionId: 'c2' }).map(p => p.id),
      ['reel_unavail']
    );
    assert.equal(
      buildExportLabel({ mediaTypes: ['video'], mediaStatuses: ['not_available'] }),
      'reels_not_available'
    );
  });

  it('self-heals misclassified unavailable jobs and treats proxy download failures on public posts as transient', async () => {
    const now = Date.now();
    const post: Post = {
      id: 'bm_HEAL_1',
      instagramPostId: 'HEAL_1',
      canonicalUrl: 'https://www.instagram.com/p/HEAL_1/',
      postUrl: 'https://www.instagram.com/p/HEAL_1/',
      shortcode: 'HEAL_1',
      mediaType: 'image',
      creatorUsername: 'pub_user',
      caption: '',
      tags: [],
      collectionIds: [],
      mediaRefs: [],
      createdAt: now,
      importedAt: now,
      lastAccessedAt: now,
      bookmarkStatus: 'imported',
      mediaStatus: 'not_available',
    };
    await localDb.putBookmark(post);
    await localDb.putMediaJob({
      postId: post.id,
      shortcode: post.shortcode,
      postUrl: post.postUrl,
      candidateUrls: [],
      mediaType: 'image',
      priority: 1,
      status: 'not_available',
      permanentFailure: true,
      reasonCode: 'not_found',
      diagnostic: {
        statusType: 'ok',
        reasonCode: 'ok',
        elapsedMs: 120,
        fetchedAt: now,
      },
      retryCount: 0,
      nextRetryAt: 0,
      createdAt: now,
      updatedAt: now,
    });

    const pipeline = new MediaRetrievalPipeline();
    pipeline.pause();
    await pipeline.init([post]);
    const healed = (await localDb.getAllMediaJobs()).find(j => j.postId === post.id);
    assert.ok(healed);
    assert.equal(healed.status, 'pending');
    assert.equal(healed.permanentFailure, false);

    // Also verify retryUnavailable() re-queues private_or_login jobs
    healed.status = 'not_available';
    healed.permanentFailure = true;
    healed.reasonCode = 'private_or_login';
    healed.diagnostic = {
      statusType: 'private_or_login',
      reasonCode: 'private_or_login',
      elapsedMs: 120,
      fetchedAt: now,
    };
    await localDb.putMediaJob(healed);
    const pipeline2 = new MediaRetrievalPipeline();
    pipeline2.pause();
    await pipeline2.init([post]);
    const requeued = await pipeline2.retryUnavailable();
    assert.equal(requeued, 1);
    pipeline2.pause();
    const afterRetry = (await localDb.getAllMediaJobs()).find(j => j.postId === post.id);
    assert.equal(afterRetry?.status, 'pending');
  });

  it('treats maxCacheBytes <= 0 as Unlimited and preserves all unpinned media blobs without eviction', async () => {
    const now = Date.now();
    const imgBlob = new Blob([new Uint8Array(600).fill(5)], { type: 'image/jpeg' });
    const vidBlob = new Blob([new Uint8Array(1200).fill(6)], { type: 'video/mp4' });

    await localDb.putMediaBlob(
      {
        postId: 'unlim_img',
        blob: imgBlob,
        mimeType: 'image/jpeg',
        mediaKind: 'image',
        byteSize: 600,
        lastAccessedAt: now - 5000,
        createdAt: now - 5000,
        pinned: false,
      },
      0
    );
    await localDb.putMediaBlob(
      {
        postId: 'unlim_vid',
        blob: vidBlob,
        mimeType: 'video/mp4',
        mediaKind: 'video',
        byteSize: 1200,
        lastAccessedAt: now,
        createdAt: now,
        pinned: false,
      },
      0
    );

    const resZero = await localDb.enforceCacheLimit(0);
    assert.equal(resZero.evictedCount, 0);
    assert.equal(resZero.evictedBytes, 0);

    const resNeg = await localDb.enforceCacheLimit(-100);
    assert.equal(resNeg.evictedCount, 0);

    assert.notEqual(await localDb.getMediaBlob('unlim_img'), null);
    assert.notEqual(await localDb.getMediaBlob('unlim_vid'), null);
  });

  it('autoRules matches creator/keywords and tags or files posts retroactively', () => {
    const rule: AutoTagRule = {
      id: 'r1',
      name: 'Coffee spots',
      enabled: true,
      keywords: 'espresso, latte',
      creatorMatch: '',
      addTags: ['coffee', '#cafe'],
      addCollectionId: 'col_coffee',
    };
    const disabledRule: AutoTagRule = {
      id: 'r2',
      name: 'Disabled',
      enabled: false,
      keywords: 'espresso',
      addTags: ['skip'],
    };
    const post: Post = {
      id: 'ar1',
      instagramPostId: 'ar1',
      canonicalUrl: 'https://www.instagram.com/p/AR1/',
      postUrl: 'https://www.instagram.com/p/AR1/',
      shortcode: 'AR1',
      mediaType: 'image',
      creatorUsername: 'barista_daily',
      caption: 'Best morning espresso in town',
      tags: ['morning'],
      collectionIds: [],
      createdAt: 1000,
      importedAt: 1000,
      lastAccessedAt: 1000,
      bookmarkStatus: 'imported',
      mediaStatus: 'pending',
      thumbnailStatus: 'queued',
    };
    const nonMatching: Post = { ...post, id: 'ar2', shortcode: 'AR2', caption: 'Hiking trail' };

    assert.equal(matchesAutoRule(post, rule), true);
    assert.equal(matchesAutoRule(post, disabledRule), false);
    assert.equal(matchesAutoRule(nonMatching, rule), false);

    const applied = applyAutoRulesToPost(post, [rule, disabledRule]);
    assert.equal(applied.changed, true);
    assert.ok(applied.updated.tags.includes('coffee'));
    assert.ok(applied.updated.tags.includes('cafe'));
    assert.ok(!applied.updated.tags.includes('skip'));
    assert.ok(applied.updated.collectionIds.includes('col_coffee'));

    const batch = applyAutoRulesToLibrary([post, nonMatching], [rule]);
    assert.equal(batch.modifiedCount, 1);
  });

  it('findDuplicatePosts detects reposts sharing identical contentHash across distinct shortcodes', () => {
    const p1: Post = {
      id: 'dup_a',
      instagramPostId: 'AAA111',
      canonicalUrl: 'https://www.instagram.com/p/AAA111/',
      postUrl: 'https://www.instagram.com/p/AAA111/',
      shortcode: 'AAA111',
      mediaType: 'image',
      creatorUsername: 'creator1',
      caption: 'Original',
      tags: [],
      collectionIds: [],
      contentHash: 'sha256_same_media_hash',
      createdAt: 1000,
      importedAt: 1000,
      lastAccessedAt: 1000,
      bookmarkStatus: 'imported',
      mediaStatus: 'cached',
      thumbnailStatus: 'loaded',
    };
    const p2: Post = {
      ...p1,
      id: 'dup_b',
      instagramPostId: 'BBB222',
      canonicalUrl: 'https://www.instagram.com/p/BBB222/',
      postUrl: 'https://www.instagram.com/p/BBB222/',
      shortcode: 'BBB222',
      creatorUsername: 'reposter',
    };
    const unique: Post = {
      ...p1,
      id: 'uniq_c',
      instagramPostId: 'CCC333',
      canonicalUrl: 'https://www.instagram.com/p/CCC333/',
      postUrl: 'https://www.instagram.com/p/CCC333/',
      shortcode: 'CCC333',
      contentHash: 'sha256_other_hash',
    };
    const groups = findDuplicatePosts([p1, p2, unique]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].posts.length, 2);
    assert.equal(groups[0].reason, 'content');
  });

  it('computeBackupRestorePreview detects note, tag, and favorite conflicts', () => {
    const local: Post = {
      id: 'cf1',
      instagramPostId: 'CF1',
      canonicalUrl: 'https://www.instagram.com/p/CF1/',
      postUrl: 'https://www.instagram.com/p/CF1/',
      shortcode: 'CF1',
      mediaType: 'image',
      creatorUsername: 'alice',
      caption: 'Hello',
      notes: 'Local note',
      tags: ['local'],
      collectionIds: [],
      isFavorite: false,
      createdAt: 1000,
      importedAt: 1000,
      lastAccessedAt: 1000,
      bookmarkStatus: 'imported',
      mediaStatus: 'cached',
      thumbnailStatus: 'loaded',
    };
    const incoming: Post = {
      ...local,
      notes: 'Cloud note',
      tags: ['cloud'],
      isFavorite: true,
    };
    const preview = computeBackupRestorePreview(
      {
        version: 2,
        posts: [incoming],
        collections: [],
        autoRules: [{ id: 'r1', name: 'Rule', enabled: true, keywords: 'hi', addTags: ['t'] }],
      },
      [local],
      []
    );
    assert.equal(preview.duplicatePostsCount, 1);
    assert.equal(preview.conflicts.length, 1);
    assert.equal(preview.conflicts[0].localNotes, 'Local note');
    assert.equal(preview.conflicts[0].incomingNotes, 'Cloud note');
    assert.equal(preview.autoRulesInFile, 1);
  });

  it('localDb persists autoRules and returns bounded recent bookmarks', async () => {
    const rules: AutoTagRule[] = [
      { id: 'save1', name: 'Design', enabled: true, keywords: 'ui', addTags: ['design'] },
    ];
    await localDb.saveAutoRules(rules);
    const loadedRules = await localDb.getAutoRules();
    assert.equal(loadedRules.length, 1);
    assert.equal(loadedRules[0].name, 'Design');

    const batch: Post[] = Array.from({ length: 5 }, (_, i) => ({
      id: `rec_${i}`,
      instagramPostId: `REC${i}`,
      canonicalUrl: `https://www.instagram.com/p/REC${i}/`,
      postUrl: `https://www.instagram.com/p/REC${i}/`,
      shortcode: `REC${i}`,
      mediaType: 'image',
      creatorUsername: 'tester',
      caption: `Item ${i}`,
      tags: [],
      collectionIds: [],
      createdAt: 1000 + i * 100,
      importedAt: 1000 + i * 100,
      lastAccessedAt: 1000 + i * 100,
      bookmarkStatus: 'imported',
      mediaStatus: 'pending',
      thumbnailStatus: 'queued',
    }));
    await localDb.bulkPutBookmarks(batch);
    const recent = await localDb.getRecentBookmarks(2);
    assert.equal(recent.length, 2);
  });

  it('parseSearchQueryOperators and searchIndex.query support structured operators', () => {
    const parsed = parseSearchQueryOperators(
      'type:reel is:fav has:notes @DesignStudio #minimal after:2025-01-01 before:2025-12-31 lighting tips'
    );
    assert.equal(parsed.mediaType, 'video');
    assert.equal(parsed.favoritesOnly, true);
    assert.equal(parsed.hasNotesOnly, true);
    assert.equal(parsed.author, 'designstudio');
    assert.equal(parsed.tag, 'minimal');
    assert.equal(parsed.dateFrom, '2025-01-01');
    assert.equal(parsed.dateTo, '2025-12-31');
    assert.equal(parsed.freeText, 'lighting tips');

    const posts: Post[] = [
      {
        id: 'op_1',
        instagramPostId: 'OP1',
        canonicalUrl: 'https://www.instagram.com/reel/OP1/',
        postUrl: 'https://www.instagram.com/reel/OP1/',
        shortcode: 'OP1',
        mediaType: 'video',
        isReel: true,
        creatorUsername: 'designstudio',
        caption: 'Warm lighting tips for desks',
        notes: 'Try this setup',
        tags: ['minimal'],
        collectionIds: [],
        isFavorite: true,
        createdAt: Date.UTC(2025, 5, 15),
        importedAt: Date.UTC(2025, 5, 15),
        lastAccessedAt: Date.UTC(2025, 5, 15),
        bookmarkStatus: 'imported',
        mediaStatus: 'cached',
        thumbnailStatus: 'loaded',
      },
      {
        id: 'op_2',
        instagramPostId: 'OP2',
        canonicalUrl: 'https://www.instagram.com/p/OP2/',
        postUrl: 'https://www.instagram.com/p/OP2/',
        shortcode: 'OP2',
        mediaType: 'image',
        creatorUsername: 'otheruser',
        caption: 'Unrelated photo',
        tags: ['travel'],
        collectionIds: ['col_1'],
        isFavorite: false,
        createdAt: Date.UTC(2024, 1, 10),
        importedAt: Date.UTC(2024, 1, 10),
        lastAccessedAt: Date.UTC(2024, 1, 10),
        bookmarkStatus: 'imported',
        mediaStatus: 'pending',
        thumbnailStatus: 'queued',
      },
    ];
    const index = new BookmarkSearchIndex();
    index.rebuild(posts, []);
    const matched = index.query({ query: 'type:reel is:fav has:notes @designstudio #minimal lighting' });
    assert.deepEqual(matched.map(p => p.id), ['op_1']);

    const uncollected = index.query({ query: 'is:uncollected is:offline' });
    assert.deepEqual(uncollected.map(p => p.id), ['op_1']);
  });

  it('encodeSyncPayloadGzip compresses JSON and decodeSyncPayloadBytes handles gzip & legacy plain JSON', () => {
    const sample = JSON.stringify({
      version: 2,
      posts: Array.from({ length: 40 }, (_, i) => ({
        id: `sync_${i}`,
        caption: 'Repeated caption payload for compression test',
      })),
    });
    const rawBytes = strToU8(sample);
    const gzBytes = encodeSyncPayloadGzip(sample);
    // Verify gzip magic header bytes
    assert.equal(gzBytes[0], 0x1f);
    assert.equal(gzBytes[1], 0x8b);
    assert.ok(gzBytes.byteLength < rawBytes.byteLength);
    // Round-trip gzip
    assert.equal(decodeSyncPayloadBytes(gzBytes), sample);
    // Backward-compat legacy plain UTF-8 JSON
    assert.equal(decodeSyncPayloadBytes(rawBytes), sample);
  });

  it('localDb safety snapshot survives deleteAllData and round-trips compressed JSON', async () => {
    const snapshotJson = JSON.stringify({
      version: 2,
      posts: [{ id: 'snap_1', caption: 'Recoverable bookmark' }],
      collections: [],
    });
    await localDb.saveSafetySnapshot('resetting library', snapshotJson, 1);
    await localDb.deleteAllData();

    const meta = await localDb.getSafetySnapshotMeta();
    assert.ok(meta !== null);
    assert.equal(meta.reason, 'resetting library');
    assert.equal(meta.postCount, 1);
    assert.ok(meta.byteSize > 0);

    const restored = await localDb.getSafetySnapshotJson();
    assert.equal(restored, snapshotJson);
  });

  it('parseOEmbedPayload extracts public metadata, detects deleted posts, and transient errors are not cached', async () => {
    const okJson = JSON.stringify({
      version: '1.0',
      title: 'Studio study #lighting',
      author_name: 'design_lab',
      author_url: 'https://www.instagram.com/design_lab/',
      thumbnail_url: 'https://scontent.cdninstagram.com/v/t51/oembed_test.jpg?oh=1&oe=2',
      thumbnail_width: 640,
      thumbnail_height: 800,
    });
    const parsedOk = parseOEmbedPayload(okJson, 'OE1', 'https://www.instagram.com/p/OE1/', false);
    assert.ok(parsedOk);
    assert.equal(parsedOk.success, true);
    assert.equal(parsedOk.statusType, 'ok');
    assert.equal(parsedOk.sourceStrategy, 'oembed');
    assert.equal(parsedOk.authorName, 'design_lab');
    assert.equal(parsedOk.width, 640);
    assert.equal(parsedOk.height, 800);

    const parsed404 = parseOEmbedPayload(
      JSON.stringify({ message: 'No Media Match', status: 'fail' }),
      'OE404',
      'https://www.instagram.com/p/OE404/',
      false
    );
    assert.equal(parsed404?.statusType, 'not_found');

    const parsedRl = parseOEmbedPayload(
      JSON.stringify({ message: 'Please wait a few minutes before you try again.', status: 'fail' }),
      'OERL',
      'https://www.instagram.com/p/OERL/',
      false
    );
    assert.equal(parsedRl?.statusType, 'rate_limited');

    // Transient results must never be persisted to the server metadata cache
    clearPostMetadataCache();
    setCachedPost('https://www.instagram.com/p/TRANS1/', {
      success: false,
      statusType: 'transient',
      shortcode: 'TRANS1',
      canonicalUrl: 'https://www.instagram.com/p/TRANS1/',
      message: 'Timed out',
    });
    assert.equal(getCachedPost('https://www.instagram.com/p/TRANS1/', 'TRANS1'), null);

    // Self-heal non-404 unavailable jobs while keeping confirmed 404 jobs as not_available
    const now = Date.now();
    await localDb.putMediaJob({
      postId: 'heal_non404',
      shortcode: 'HN1',
      postUrl: 'https://www.instagram.com/p/HN1/',
      candidateUrls: [],
      mediaType: 'image',
      priority: 1,
      status: 'not_available',
      permanentFailure: true,
      reasonCode: 'private_or_login',
      diagnostic: { statusType: 'private_or_login', reasonCode: 'private_or_login', httpStatus: 200, fetchedAt: now },
      retryCount: 0,
      nextRetryAt: 0,
      createdAt: now,
      updatedAt: now,
    });
    await localDb.putMediaJob({
      postId: 'keep_404',
      shortcode: 'K404',
      postUrl: 'https://www.instagram.com/p/K404/',
      candidateUrls: [],
      mediaType: 'image',
      priority: 1,
      status: 'not_available',
      permanentFailure: true,
      reasonCode: 'not_found',
      diagnostic: { statusType: 'not_found', reasonCode: 'not_found', httpStatus: 404, fetchedAt: now },
      retryCount: 0,
      nextRetryAt: 0,
      createdAt: now,
      updatedAt: now,
    });

    await localDb.setSettingFlag('self_heal_unavailable_v2', false);
    const p = new MediaRetrievalPipeline();
    p.pause();
    await p.init();
    const list = p.getJobsList();
    assert.equal(list.find(j => j.postId === 'heal_non404')?.status, 'pending');
    assert.equal(list.find(j => j.postId === 'keep_404')?.status, 'not_available');
  });

  it('evicts cached posts whose oe= CDN URL expires within the 120s safety buffer', () => {
    clearPostMetadataCache();
    const soonSec = Math.floor((Date.now() + 60_000) / 1000); // expires in 60s (< 120s buffer)
    const freshSec = Math.floor((Date.now() + 3600_000) / 1000); // expires in 1h

    setCachedPost('https://www.instagram.com/p/EXP_SOON/', {
      success: true,
      statusType: 'ok',
      shortcode: 'EXP_SOON',
      canonicalUrl: 'https://www.instagram.com/p/EXP_SOON/',
      mediaUrl: `https://scontent.cdninstagram.com/v/t51/a.jpg?oe=${soonSec.toString(16)}`,
      thumbnailUrl: `https://scontent.cdninstagram.com/v/t51/a.jpg?oe=${soonSec.toString(16)}`,
    });
    assert.equal(getCachedPost('https://www.instagram.com/p/EXP_SOON/', 'EXP_SOON'), null);

    setCachedPost('https://www.instagram.com/p/EXP_FRESH/', {
      success: true,
      statusType: 'ok',
      shortcode: 'EXP_FRESH',
      canonicalUrl: 'https://www.instagram.com/p/EXP_FRESH/',
      mediaUrl: `https://scontent.cdninstagram.com/v/t51/b.jpg?oe=${freshSec.toString(16)}`,
      thumbnailUrl: `https://scontent.cdninstagram.com/v/t51/b.jpg?oe=${freshSec.toString(16)}`,
    });
    const hit = getCachedPost('https://www.instagram.com/p/EXP_FRESH/', 'EXP_FRESH');
    assert.ok(hit);
    assert.equal(hit.shortcode, 'EXP_FRESH');
  });

  it('tags oEmbed results as isPartialMetadata and clears the flag when merged with full embed data', () => {
    const partial = parseOEmbedPayload(
      JSON.stringify({
        thumbnail_url: 'https://scontent.cdninstagram.com/v/t51/thumb.jpg',
        thumbnail_width: 640,
        thumbnail_height: 800,
        author_name: 'studio_demo',
        title: 'Short caption',
        media_id: '12345_678',
      }),
      'PART1',
      'https://www.instagram.com/p/PART1/',
      false
    );
    assert.ok(partial);
    assert.equal(partial.isPartialMetadata, true);

    const merged = mergePostPayloads(partial, {
      success: true,
      statusType: 'ok',
      shortcode: 'PART1',
      canonicalUrl: 'https://www.instagram.com/p/PART1/',
      resolvedCanonicalUrl: 'https://www.instagram.com/reel/PART1/',
      mediaType: 'video',
      mediaUrl: 'https://scontent.cdninstagram.com/v/t50/full.mp4',
      thumbnailUrl: 'https://scontent.cdninstagram.com/v/t51/thumb.jpg',
      caption: 'Full embed caption with #design',
      sourceStrategy: 'embed',
      isPartialMetadata: false,
    });
    assert.equal(merged.isPartialMetadata, false);
    assert.equal(merged.resolvedCanonicalUrl, 'https://www.instagram.com/reel/PART1/');
    assert.equal(merged.caption, 'Full embed caption with #design');
  });

  it('prioritizes visible posts, tracks reasonCounts/partialCount, upgrades partial posts, and retries failed slides only', async () => {
    const now = Date.now();
    const p = new MediaRetrievalPipeline();
    p.pause();

    await p.enqueueJobs([
      {
        postId: 'bg_old',
        shortcode: 'BG1',
        postUrl: 'https://www.instagram.com/p/BG1/',
        candidateUrls: [],
        mediaType: 'image',
        priority: 2,
        status: 'pending',
        retryCount: 0,
        nextRetryAt: 0,
        createdAt: now - 5000,
        updatedAt: now - 5000,
      },
      {
        postId: 'vis_urgent',
        shortcode: 'VU1',
        postUrl: 'https://www.instagram.com/p/VU1/',
        candidateUrls: [],
        mediaType: 'image',
        priority: 4,
        status: 'pending',
        retryCount: 0,
        nextRetryAt: now + 60_000,
        createdAt: now,
        updatedAt: now,
      },
      {
        postId: 'partial_job',
        shortcode: 'PJ1',
        postUrl: 'https://www.instagram.com/p/PJ1/',
        candidateUrls: [],
        mediaType: 'image',
        priority: 1,
        status: 'cached',
        reasonCode: 'oembed_partial',
        isPartialMetadata: true,
        retryCount: 0,
        nextRetryAt: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        postId: 'blocked_job',
        shortcode: 'BL1',
        postUrl: 'https://www.instagram.com/p/BL1/',
        candidateUrls: [],
        mediaType: 'image',
        priority: 1,
        status: 'not_available',
        permanentFailure: true,
        reasonCode: 'embed_blocked',
        retryCount: 0,
        nextRetryAt: 0,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    p.prioritizeVisiblePosts(['vis_urgent']);
    const snapBefore = p.getSnapshot();
    assert.equal(snapBefore.urgentCount, 1);
    assert.equal(snapBefore.partialCount, 1);
    assert.equal(snapBefore.reasonCounts.oembed_partial, 1);
    assert.equal(snapBefore.reasonCounts.embed_blocked, 1);

    const upgraded = await p.upgradePartialPosts();
    assert.equal(upgraded, 1);
    p.pause();
    assert.equal(p.getJobsList().find(j => j.postId === 'partial_job')?.status, 'pending');

    // Verify retryFailedSlides only fetches failed slide index 2, keeping slide 0 and 1 untouched
    const carouselPost: Post = {
      id: 'car_retry',
      instagramPostId: 'CAR_R',
      canonicalUrl: 'https://www.instagram.com/p/CAR_R/',
      postUrl: 'https://www.instagram.com/p/CAR_R/',
      shortcode: 'CAR_R',
      mediaType: 'carousel',
      creatorUsername: 'car_creator',
      caption: '',
      tags: [],
      collectionIds: [],
      mediaRefs: [],
      additionalSlides: [
        { url: 'https://scontent.cdninstagram.com/s0.jpg', type: 'image' },
        { url: 'https://scontent.cdninstagram.com/s1.jpg', type: 'image' },
        { url: 'https://scontent.cdninstagram.com/s2.jpg', type: 'image' },
      ],
      cachedSlideIndices: [0, 1],
      failedSlideIndices: [2],
      createdAt: now,
      importedAt: now,
      lastAccessedAt: now,
      bookmarkStatus: 'imported',
      mediaStatus: 'cached',
    };
    await localDb.putBookmark(carouselPost);

    const requestedUrls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any) => {
      requestedUrls.push(String(input));
      return new Response(new Uint8Array(256).fill(0xaa), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }) as typeof fetch;

    try {
      const retried = await p.retryFailedSlides('car_retry');
      assert.equal(retried, 1);
      assert.equal(requestedUrls.length, 1);
      assert.ok(requestedUrls[0].includes('s2.jpg'));
      const after = (await localDb.getAllBookmarks()).find(b => b.id === 'car_retry')!;
      assert.deepEqual(after.cachedSlideIndices, [0, 1, 2]);
      assert.deepEqual(after.failedSlideIndices, []);
    } finally {
      p.pause();
      globalThis.fetch = origFetch;
    }
  });

  it('preserves real post URL and owner metadata when Owner/Brand partner dicts contain bio links', () => {
    const sample = JSON.stringify([
      {
        timestamp: 1759577272,
        media: [],
        label_values: [
          { label: 'URL', value: 'https://www.instagram.com/reel/DQ6pIHIjBJa/' },
          { label: 'Caption', value: 'Evening choreography #dance' },
          { label: 'Caption', value: 'Evening choreography #dance' },
          {
            title: 'Hashtags',
            dict: [
              { dict: [{ label: 'Name', value: 'outﬁtinspo' }], title: '' },
              { dict: [{ label: 'Name', value: 'dance' }], title: '' },
            ],
          },
          {
            title: 'Owner',
            dict: [
              {
                dict: [
                  { label: 'URL', value: 'https://link.inpock.co.kr/damb' },
                  { label: 'Name', value: 'Bianca' },
                  { label: 'Username', value: 'biancaanthonyyy' },
                ],
                title: '',
              },
            ],
          },
          {
            title: 'Brand partner',
            dict: [
              {
                dict: [
                  { label: 'URL', value: 'https://linkin.bio/lenskart' },
                  { label: 'Name', value: 'LENSKART' },
                  { label: 'Username', value: 'lenskart' },
                ],
                title: '',
              },
            ],
          },
        ],
      },
      {
        timestamp: 1759577275,
        media: [],
        label_values: [
          { label: 'URL', value: 'https://www.instagram.com/tv/Cf-nIwkgMiC/' },
          {
            title: 'Owner',
            dict: [
              {
                dict: [
                  { label: 'URL', value: 'https://www.instagram.com/berta___cosmo_?igsh=abc' },
                  { label: 'Name', value: '' },
                  { label: 'Username', value: 'calmed_co' },
                ],
                title: '',
              },
            ],
          },
        ],
      },
    ]);

    const parsed = parseExportText(sample, 'saved_posts.json');
    assert.equal(parsed.errors.length, 0);
    assert.equal(parsed.candidates.length, 2);

    const reel = parsed.candidates[0];
    assert.equal(reel.canonicalUrl, 'https://www.instagram.com/reel/DQ6pIHIjBJa/');
    assert.equal(reel.instagramPostId, 'DQ6pIHIjBJa');
    assert.equal(reel.isReel, true);
    assert.equal(reel.mediaType, 'video');
    assert.equal(reel.creatorUsername, 'biancaanthonyyy');
    assert.equal(reel.creatorFullName, 'Bianca');
    assert.equal(reel.caption, 'Evening choreography #dance');
    assert.ok(reel.tags.includes('outﬁtinspo'));
    assert.ok(reel.tags.includes('dance'));

    const tv = parsed.candidates[1];
    assert.equal(tv.canonicalUrl, 'https://www.instagram.com/tv/Cf-nIwkgMiC/');
    assert.equal(tv.instagramPostId, 'Cf-nIwkgMiC');
    assert.equal(tv.mediaType, 'video');
    assert.equal(tv.creatorUsername, 'calmed_co');
  });

  it('distinguishes Instagram post URLs from external bio links and profile/channel URLs', () => {
    assert.equal(isInstagramPostUrl('https://www.instagram.com/p/ABC123/'), true);
    assert.equal(isInstagramPostUrl('https://www.instagram.com/reel/ABC123/'), true);
    assert.equal(isInstagramPostUrl('https://www.instagram.com/tv/ABC123/'), true);
    assert.equal(isInstagramPostUrl('https://www.instagram.com/share/reel/ABC123/'), true);
    assert.equal(isInstagramPostUrl('https://www.instagram.com/berta___cosmo_?igsh=abc'), false);
    assert.equal(isInstagramPostUrl('https://www.instagram.com/channel/AbaUN_I26bD3XohY/'), false);
    assert.equal(isInstagramPostUrl('https://link.inpock.co.kr/damb'), false);

    const bio = canonicalizeInstagramUrl('https://link.inpock.co.kr/damb');
    assert.equal(bio.canonicalUrl, 'https://link.inpock.co.kr/damb/');
    assert.equal(bio.shortcode, '');

    const profile = canonicalizeInstagramUrl('https://www.instagram.com/berta___cosmo_?igsh=abc');
    assert.equal(profile.canonicalUrl, 'https://www.instagram.com/berta___cosmo_/');
    assert.equal(profile.shortcode, '');

    const tv = canonicalizeInstagramUrl('https://www.instagram.com/tv/Cf-nIwkgMiC/');
    assert.equal(tv.canonicalUrl, 'https://www.instagram.com/tv/Cf-nIwkgMiC/');
    assert.equal(tv.shortcode, 'Cf-nIwkgMiC');
  });

  it('classifies Instagram geoblock_required responses as age_restricted and softens web 404 messaging', () => {
    const geoblockJson = JSON.stringify({
      message: 'geoblock_required',
      description: 'This account has set limits on who can see their profile and content.',
      gating_type: 'unappealable',
      title: "People under 18 can't see this content",
      media_igid: 3835442239099795400,
    });

    const parsed = parseGeoblockPayload(geoblockJson, 'DU6OmU6EnfI', 'https://www.instagram.com/p/DU6OmU6EnfI/');
    assert.ok(parsed);
    assert.equal(parsed.success, false);
    assert.equal(parsed.statusType, 'private_or_login');
    assert.equal(parsed.reasonCode, 'age_restricted');
    assert.ok(parsed.message?.includes("People under 18 can't see this content"));
    assert.ok(getFriendlyMediaError(parsed.message).toLowerCase().includes('age- or region-restricted'));

    const viaOEmbed = parseOEmbedPayload(geoblockJson, 'DU6OmU6EnfI', 'https://www.instagram.com/p/DU6OmU6EnfI/', false);
    assert.equal(viaOEmbed?.reasonCode, 'age_restricted');

    const notFound = parseOEmbedPayload(
      JSON.stringify({ status: 'fail', message: 'No Media Match' }),
      'MISSING123',
      'https://www.instagram.com/p/MISSING123/',
      false
    );
    assert.equal(notFound?.statusType, 'not_found');
    assert.ok(notFound?.message?.toLowerCase().includes('instagram app'));
    assert.ok(getFriendlyMediaError(notFound?.message).toLowerCase().includes('instagram app'));
  });

  it('enforces single-use CSRF state+nonce, strips #_ from Meta codes, and manages Instagram OAuth sessions safely', () => {
    const { state, nonce } = createOAuthState();
    assert.equal(consumeOAuthState(state, 'wrong-nonce'), false);
    // Consumed on first attempt (single-use)
    assert.equal(consumeOAuthState(state, nonce), false);

    const pair = createOAuthState();
    assert.equal(consumeOAuthState(pair.state, pair.nonce), true);
    assert.equal(consumeOAuthState(pair.state, pair.nonce), false);

    assert.equal(sanitizeInstagramAuthCode('AQD123456#_'), 'AQD123456');

    const prevAppUrl = process.env['APP_URL'];
    process.env['APP_URL'] = 'https://example-app.run.app';
    try {
      assert.equal(isAllowedRequestOrigin('https://example-app.run.app'), true);
      assert.equal(isAllowedRequestOrigin('https://evil.example.com'), false);
      assert.equal(isAllowedRequestOrigin(undefined), false);
    } finally {
      if (prevAppUrl === undefined) delete process.env['APP_URL'];
      else process.env['APP_URL'] = prevAppUrl;
    }

    const sid = 'test-ig-session';
    saveInstagramSession(sid, 'secret_tok', { id: '42', username: 'creator_demo' }, 120_000);
    const active = getInstagramSession(sid);
    assert.equal(active?.user.username, 'creator_demo');
    deleteInstagramSession(sid);
    assert.equal(getInstagramSession(sid), null);

    const html = renderOAuthCallbackHtml(false, '<script>alert(1)</script>');
    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(html.includes('window.location.origin'));
  });

  it('recognizes newer Reel progressive CDN paths and upgrades thumbnail-only video payloads during merge', () => {
    const progressiveReelUrl =
      'https://scontent.cdninstagram.com/o1/v/t2/f2/m367/AQP12345_video.mp4?_nc_cat=101';
    const progressiveNoExtUrl =
      'https://scontent.cdninstagram.com/o1/v/t2/f2/m367/AQP12345_reel?efg=abc';
    const mimeQueryUrl =
      'https://scontent.cdninstagram.com/v/t50.2886-16/stream?mime_type=video%2Fmp4';
    const posterUrl = 'https://scontent.cdninstagram.com/v/t51.2885-15/cover.jpg';

    assert.equal(isLikelyVideoUrl(progressiveReelUrl), true);
    assert.equal(isLikelyVideoUrl(progressiveNoExtUrl), true);
    assert.equal(isLikelyVideoUrl(mimeQueryUrl), true);
    assert.equal(isLikelyVideoUrl(posterUrl), false);

    assert.equal(isVideoMediaUrl(progressiveReelUrl), true);
    assert.equal(isVideoMediaUrl(progressiveNoExtUrl), true);
    assert.equal(isVideoMediaUrl(mimeQueryUrl), true);
    assert.equal(isVideoMediaUrl(posterUrl), false);

    const merged = mergePostPayloads(
      {
        success: true,
        statusType: 'ok',
        shortcode: 'REEL_UPG',
        canonicalUrl: 'https://www.instagram.com/reel/REEL_UPG/',
        mediaType: 'video',
        thumbnailUrl: posterUrl,
        mediaUrl: posterUrl,
        sourceStrategy: 'oembed',
      },
      {
        success: true,
        statusType: 'ok',
        shortcode: 'REEL_UPG',
        canonicalUrl: 'https://www.instagram.com/reel/REEL_UPG/',
        mediaType: 'video',
        thumbnailUrl: posterUrl,
        mediaUrl: progressiveNoExtUrl,
        sourceStrategy: 'graphql',
      }
    );

    assert.equal(merged.mediaType, 'video');
    assert.equal(merged.mediaUrl, progressiveNoExtUrl);
    assert.equal(merged.thumbnailUrl, posterUrl);
    assert.equal(merged.sourceStrategy, 'graphql');
  });

  it('extracts Reel video URLs from video <source>, playable_url_quality_hd, and video_resources in embed HTML', () => {
    const sourceHtml = `
      <html><body>
        <video poster="https://scontent.cdninstagram.com/v/t51.2885-15/poster.jpg">
          <source src="https://scontent.cdninstagram.com/o1/v/t2/f2/m367/reel_source.mp4" type="video/mp4" />
        </video>
      </body></html>
    `;
    const fromSource = parseEmbedHtml(
      sourceHtml,
      'SRC_REEL',
      'https://www.instagram.com/reel/SRC_REEL/',
      true
    );
    assert.equal(fromSource?.mediaType, 'video');
    assert.equal(
      fromSource?.mediaUrl,
      'https://scontent.cdninstagram.com/o1/v/t2/f2/m367/reel_source.mp4'
    );
    assert.equal(
      fromSource?.thumbnailUrl,
      'https://scontent.cdninstagram.com/v/t51.2885-15/poster.jpg'
    );

    const playableHtml = `
      <html><body>
        <img class="EmbeddedMediaImage" src="https://scontent.cdninstagram.com/v/t51.2885-15/cover2.jpg" />
        <script>
          {"playable_url_quality_hd":"https:\\/\\/scontent.cdninstagram.com\\/v\\/t50.2886-16\\/hd_reel.mp4?bytestart=0"}
        </script>
      </body></html>
    `;
    const fromPlayable = parseEmbedHtml(
      playableHtml,
      'HD_REEL',
      'https://www.instagram.com/reel/HD_REEL/',
      true
    );
    assert.equal(fromPlayable?.mediaType, 'video');
    assert.equal(
      fromPlayable?.mediaUrl,
      'https://scontent.cdninstagram.com/v/t50.2886-16/hd_reel.mp4?bytestart=0'
    );

    const ogVideoHtml = `
      <html><head>
        <meta property="og:video:secure_url" content="https://scontent.cdninstagram.com/v/t50.2886-16/og_reel.mp4" />
      </head><body>
        <img class="EmbeddedMediaImage" src="https://scontent.cdninstagram.com/v/t51.2885-15/cover3.jpg" />
      </body></html>
    `;
    const fromOg = parseEmbedHtml(
      ogVideoHtml,
      'OG_REEL',
      'https://www.instagram.com/reel/OG_REEL/',
      true
    );
    assert.equal(fromOg?.mediaType, 'video');
    assert.equal(
      fromOg?.mediaUrl,
      'https://scontent.cdninstagram.com/v/t50.2886-16/og_reel.mp4'
    );

    const resourcesHtml = `
      <html><body>
        <script>
          window.__additionalDataLoaded('/reel/RES_REEL/', {
            "graphql": {
              "shortcode_media": {
                "is_video": true,
                "display_url": "https://scontent.cdninstagram.com/v/t51.2885-15/cover4.jpg",
                "video_resources": [
                  {"src": "https://scontent.cdninstagram.com/v/t50.2886-16/sd_res.mp4", "config_width": 480, "config_height": 854},
                  {"src": "https://scontent.cdninstagram.com/v/t50.2886-16/hd_res.mp4", "config_width": 1080, "config_height": 1920}
                ]
              }
            }
          });
        </script>
      </body></html>
    `;
    const fromResources = parseEmbedHtml(
      resourcesHtml,
      'RES_REEL',
      'https://www.instagram.com/reel/RES_REEL/',
      true
    );
    assert.equal(fromResources?.mediaType, 'video');
    assert.equal(
      fromResources?.mediaUrl,
      'https://scontent.cdninstagram.com/v/t50.2886-16/hd_res.mp4'
    );
  });

  it('extracts xig_polaris_media video_versions MP4s, decodes \\u0025 escapes, and expires stale thumbnail-only Reel cache entries', () => {
    const polarisHtml = `
      <html><body>
        <meta property="og:image" content="https://scontent.cdninstagram.com/v/t51.2885-15/og_cover.jpg" />
        <script type="application/json" data-sjs>
          {"require":[["ScheduledServerJS","handle",null,[{"__bbox":{"require":[["RelayPrefetchedStreamCache","next",[],["key",{"__bbox":{"result":{"data":{"xig_polaris_media":{"if_not_gated_logged_out":{"code":"POL_REEL","is_video":true,"original_width":720,"original_height":1280,"user":{"username":"reel_creator","full_name":"Reel Creator"},"caption":{"text":"Hello reel"},"image_versions2":{"candidates":[{"url":"https:\\/\\/scontent.cdninstagram.com\\/v\\/t51.2885-15\\/hi_cover.jpg","width":720,"height":1280}]},"video_versions":[{"type":101,"url":"https:\\/\\/scontent-sin11-1.cdninstagram.com\\/o1\\/v\\/t2\\/f2\\/m367\\/AQP_reel.mp4?efg=abc\\u00253D\\u00253D&_nc_cat=103","width":720,"height":1280}]}}}}}}]]}}]]]}
        </script>
      </body></html>
    `;
    const parsed = parseEmbedHtml(
      polarisHtml,
      'POL_REEL',
      'https://www.instagram.com/reel/POL_REEL/',
      true
    );
    assert.equal(parsed?.mediaType, 'video');
    assert.equal(
      parsed?.mediaUrl,
      'https://scontent-sin11-1.cdninstagram.com/o1/v/t2/f2/m367/AQP_reel.mp4?efg=abc%3D%3D&_nc_cat=103'
    );
    assert.equal(
      parsed?.thumbnailUrl,
      'https://scontent.cdninstagram.com/v/t51.2885-15/hi_cover.jpg'
    );
    assert.equal(parsed?.authorName, 'reel_creator');
    assert.equal(parsed?.caption, 'Hello reel');

    assert.equal(
      decodeBasicHtmlEntities('https://cdn.example/a.mp4?efg=xyz\\u00253D\\u00253D\\u0026b=1'),
      'https://cdn.example/a.mp4?efg=xyz%3D%3D&b=1'
    );

    clearPostMetadataCache();
    setCachedPost('https://www.instagram.com/reel/THUMBONLY/', {
      success: true,
      statusType: 'ok',
      shortcode: 'THUMBONLY',
      canonicalUrl: 'https://www.instagram.com/reel/THUMBONLY/',
      mediaType: 'video',
      thumbnailUrl: 'https://scontent.cdninstagram.com/v/t51/poster.jpg',
      mediaUrl: 'https://scontent.cdninstagram.com/v/t51/poster.jpg',
    });
    // Cached briefly (~45s negative TTL) so thumbnail-only Reels quickly re-probe for real MP4s
    const hit = getCachedPost('https://www.instagram.com/reel/THUMBONLY/', 'THUMBONLY');
    assert.equal(hit?.mediaType, 'video');
    clearPostMetadataCache();
  });

  it('supports enhanced sort modes, tag/slide filters, search operators, and smart collection evaluation', () => {
    const base = {
      mediaRefs: [],
      collectionIds: [],
      bookmarkStatus: 'imported' as const,
      mediaStatus: 'cached' as const,
      lastAccessedAt: 1000,
    };
    const posts: Post[] = [
      {
        ...base,
        id: 'p1',
        instagramPostId: 'p1',
        canonicalUrl: 'https://www.instagram.com/p/p1/',
        postUrl: 'https://www.instagram.com/p/p1/',
        shortcode: 'p1',
        mediaType: 'image',
        creatorUsername: 'zoe',
        caption: 'Short',
        tags: ['design'],
        importedAt: 1000,
        createdAt: 1000,
        originalTimestamp: 1000,
        mediaSizeBytes: 500,
      },
      {
        ...base,
        id: 'p2',
        instagramPostId: 'p2',
        canonicalUrl: 'https://www.instagram.com/p/p2/',
        postUrl: 'https://www.instagram.com/p/p2/',
        shortcode: 'p2',
        mediaType: 'carousel',
        creatorUsername: 'anna',
        caption: 'A much longer detailed breakdown caption here',
        tags: [],
        additionalSlides: [
          { url: 'https://cdn.example/1.jpg', type: 'image' },
          { url: 'https://cdn.example/2.jpg', type: 'image' },
          { url: 'https://cdn.example/3.jpg', type: 'image' },
        ],
        importedAt: 3000,
        createdAt: 3000,
        originalTimestamp: 2000,
        mediaSizeBytes: 2500,
      },
      {
        ...base,
        id: 'p3',
        instagramPostId: 'p3',
        canonicalUrl: 'https://www.instagram.com/reel/p3/',
        postUrl: 'https://www.instagram.com/reel/p3/',
        shortcode: 'p3',
        mediaType: 'video',
        isReel: true,
        creatorUsername: 'mike',
        caption: 'Medium length caption',
        tags: ['motion', 'ui'],
        videoDurationSec: 95,
        importedAt: 2000,
        createdAt: 2000,
        originalTimestamp: 3000,
        mediaSizeBytes: 9000,
      },
    ];

    const idx = new BookmarkSearchIndex();
    idx.rebuild(posts, []);
    const baseFilters = {
      query: '',
      mediaType: 'all' as const,
      collectionId: 'all',
      author: 'all',
      tag: 'all',
      favoritesOnly: false,
      offlineOnly: false,
      mediaStatus: 'all' as const,
    };

    assert.deepEqual(
      idx.query({ ...baseFilters, sortBy: 'oldest_added' }).map(p => p.id),
      ['p1', 'p3', 'p2']
    );
    assert.deepEqual(
      idx.query({ ...baseFilters, sortBy: 'author' }).map(p => p.id),
      ['p2', 'p3', 'p1']
    );
    assert.deepEqual(
      idx.query({ ...baseFilters, sortBy: 'author_desc' }).map(p => p.id),
      ['p1', 'p3', 'p2']
    );
    assert.deepEqual(
      idx.query({ ...baseFilters, sortBy: 'most_slides' }).map(p => p.id),
      ['p2', 'p3', 'p1']
    );
    assert.deepEqual(
      idx.query({ ...baseFilters, sortBy: 'longest_video' }).map(p => p.id),
      ['p3', 'p2', 'p1']
    );
    assert.deepEqual(
      idx.query({ ...baseFilters, sortBy: 'media_size' }).map(p => p.id),
      ['p3', 'p2', 'p1']
    );
    assert.deepEqual(
      idx.query({ ...baseFilters, sortBy: 'caption_length' }).map(p => p.id),
      ['p2', 'p3', 'p1']
    );

    // Filter checks
    assert.deepEqual(
      idx.query({ ...baseFilters, hasTagsOnly: true, sortBy: 'recently_added' }).map(p => p.id),
      ['p3', 'p1']
    );
    assert.deepEqual(
      idx.query({ ...baseFilters, untaggedOnly: true, sortBy: 'recently_added' }).map(p => p.id),
      ['p2']
    );
    assert.deepEqual(
      idx.query({ ...baseFilters, minSlides: 3, sortBy: 'recently_added' }).map(p => p.id),
      ['p2']
    );

    // Operator parsing
    const ops = parseSearchQueryOperators('is:untagged slides:3');
    assert.equal(ops.untaggedOnly, true);
    assert.equal(ops.minSlides, 3);
    const opsTags = parseSearchQueryOperators('has:tags');
    assert.equal(opsTags.hasTagsOnly, true);
    assert.deepEqual(
      idx.query({ ...baseFilters, query: 'is:untagged slides:2', sortBy: 'recently_added' }).map(p => p.id),
      ['p2']
    );

    // Smart collection rules parity
    const smartRes = evaluateSmartCollection(
      {
        id: 'sc1',
        name: 'Tagged heavy',
        rules: { hasTagsOnly: true, sortBy: 'media_size' },
        createdAt: 1,
        updatedAt: 1,
      },
      posts
    );
    assert.deepEqual(smartRes.map(p => p.id), ['p3', 'p1']);
    assert.equal(
      describeSmartRules({ hasTagsOnly: true, minSlides: 5 }),
      'Has tags · 5+ slides'
    );
    assert.equal(describeSmartRules({ untaggedOnly: true }), 'Untagged');
  });

  it('scores original-resolution Instagram CDN URLs above cropped variants and micro-avatars', () => {
    const originalE35 =
      'https://scontent.cdninstagram.com/v/t51.2885-15/12345_n.jpg?stp=dst-jpg_e35_tt6&_nc_ht=scontent.cdninstagram.com&ig_cache_key=ABC123.3-ccb7-5';
    const cropped640 =
      'https://scontent.cdninstagram.com/v/t51.2885-15/12345_n.jpg?stp=dst-jpg_e35_s640x640_sh0.08&ig_cache_key=ABC123.3-ccb7-5';
    const croppedPath =
      'https://scontent.cdninstagram.com/v/t51.2885-15/c0.123.1080.1080a/s1080x1080/12345_n.jpg';
    const portraitFull =
      'https://scontent.cdninstagram.com/v/t51.2885-15/12345_n.jpg?stp=dst-jpg_e35';
    const avatar150 =
      'https://scontent.cdninstagram.com/v/t51.2885-19/99999_n.jpg?stp=dst-jpg_s150x150';

    assert.equal(isCroppedInstagramUrl(cropped640), true);
    assert.equal(isCroppedInstagramUrl(croppedPath), true);
    assert.equal(isCroppedInstagramUrl(originalE35), false);

    assert.equal(isLikelyAvatarOrMicroThumb(avatar150), true);
    assert.equal(isLikelyAvatarOrMicroThumb(originalE35), false);

    const estCropped = estimateInstagramUrlResolution(cropped640);
    assert.equal(estCropped.isCropped, true);
    assert.equal(estCropped.width, 640);
    assert.equal(estCropped.height, 640);

    const estOrig = estimateInstagramUrlResolution(originalE35);
    assert.equal(estOrig.isCropped, false);
    assert.equal(estOrig.isOriginalHint, true);

    assert.equal(scoreInstagramImageCandidate({ url: avatar150, width: 150, height: 150 }), -1_000_000);
    assert.ok(
      scoreInstagramImageCandidate({ url: originalE35 }) >
        scoreInstagramImageCandidate({ url: cropped640, width: 640, height: 640 })
    );
    assert.ok(
      scoreInstagramImageCandidate({ url: portraitFull, width: 1080, height: 1350 }) >
        scoreInstagramImageCandidate({ url: croppedPath, width: 1080, height: 1080 })
    );
  });

  it('upgrades a cropped slide to an uncropped original sharing the same ig_cache_key without keeping stale cropped dims', () => {
    const cropped =
      'https://scontent.cdninstagram.com/v/t51.2885-15/s640x640/photo1.jpg?stp=dst-jpg_e35_s640x640&ig_cache_key=SLIDEKEY1.2';
    const original =
      'https://scontent.cdninstagram.com/v/t51.2885-15/photo1.jpg?stp=dst-jpg_e35_tt6&ig_cache_key=SLIDEKEY1.2';

    const deduped = dedupeSlides([
      { url: cropped, type: 'image', width: 640, height: 640 },
      { url: original, type: 'image' },
    ]);
    assert.equal(deduped.length, 1);
    assert.equal(deduped[0].url, original);
    assert.equal(deduped[0].width, undefined);
    assert.equal(deduped[0].height, undefined);
  });

  it('upgrades a cropped oEmbed thumbnail when merging with an uncropped original payload', () => {
    const croppedThumb =
      'https://scontent.cdninstagram.com/v/t51.2885-15/p640x640/post.jpg?stp=dst-jpg_e35_p640x640';
    const originalThumb =
      'https://scontent.cdninstagram.com/v/t51.2885-15/post.jpg?stp=dst-jpg_e35_tt6';

    const merged = mergePostPayloads(
      {
        success: true,
        statusType: 'ok',
        shortcode: 'OrigMerge1',
        canonicalUrl: 'https://www.instagram.com/p/OrigMerge1/',
        thumbnailUrl: croppedThumb,
        mediaUrl: croppedThumb,
        mediaType: 'image',
        width: 640,
        height: 640,
        isPartialMetadata: true,
        sourceStrategy: 'oembed',
      },
      {
        success: true,
        statusType: 'ok',
        shortcode: 'OrigMerge1',
        canonicalUrl: 'https://www.instagram.com/p/OrigMerge1/',
        thumbnailUrl: originalThumb,
        mediaUrl: originalThumb,
        mediaType: 'image',
        sourceStrategy: 'embed',
      }
    );

    assert.equal(merged.thumbnailUrl, originalThumb);
    assert.equal(merged.mediaUrl, originalThumb);
    assert.equal(merged.width, undefined);
    assert.equal(merged.height, undefined);
    assert.equal(merged.sourceStrategy, 'embed');
  });

  it('parseEmbedHtml picks the highest-resolution uncropped image and ignores avatar URLs', () => {
    const avatar = 'https://scontent.cdninstagram.com/v/t51.2885-19/avatar.jpg?stp=dst-jpg_s150x150';
    const smallEmbed = 'https://scontent.cdninstagram.com/v/t51.2885-15/p640x640/pic.jpg?stp=dst-jpg_e35_p640x640';
    const fullDisplay = 'https://scontent.cdninstagram.com/v/t51.2885-15/pic.jpg?stp=dst-jpg_e35_tt6';
    const html = `
      <html>
        <head>
          <meta property="og:image" content="${smallEmbed}" />
          <meta property="og:image:width" content="640" />
          <meta property="og:image:height" content="640" />
        </head>
        <body>
          <img class="EmbeddedMediaImage" src="${smallEmbed}" srcset="${smallEmbed} 640w, ${fullDisplay} 1080w" />
          <script>
            {"display_url":"${avatar}"}
            {"display_url":"${fullDisplay}"}
          </script>
        </body>
      </html>
    `;
    const parsed = parseEmbedHtml(html, 'BestRes1', 'https://www.instagram.com/p/BestRes1/', false);
    assert.ok(parsed?.success);
    assert.equal(parsed?.thumbnailUrl, fullDisplay);
    assert.equal(parsed?.mediaUrl, fullDisplay);
  });

  it('extractJsonLdPost selects the highest-resolution image from an array of image objects', () => {
    const smallImg = 'https://scontent.cdninstagram.com/v/t51.2885-15/s640x640/ld.jpg?stp=dst-jpg_e35_s640x640';
    const origImg = 'https://scontent.cdninstagram.com/v/t51.2885-15/ld.jpg?stp=dst-jpg_e35_tt6';
    const html = `
      <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "headline": "HD Photo",
          "image": [
            { "url": "${smallImg}", "width": 640, "height": 640 },
            { "url": "${origImg}", "width": 1080, "height": 1350 }
          ]
        }
      </script>
    `;
    const parsed = extractJsonLdPost(html, 'LdOrig1', 'https://www.instagram.com/p/LdOrig1/', false);
    assert.ok(parsed?.success);
    assert.equal(parsed?.thumbnailUrl, origImg);
    assert.equal(parsed?.mediaUrl, origImg);
    assert.equal(parsed?.width, 1080);
    assert.equal(parsed?.height, 1350);
  });

  it('parseEmbedHtml and extractJsonLdPost extract creator avatar URLs and prefer HD profile pics', () => {
    const postImg = 'https://scontent.cdninstagram.com/v/t51.2885-15/post.jpg';
    const avatarSd = 'https://scontent.cdninstagram.com/v/t51.2885-19/sd_avatar.jpg';
    const avatarHd = 'https://scontent.cdninstagram.com/v/t51.2885-19/hd_avatar.jpg';
    const embedHtml = `
      <html><body>
        <img class="EmbeddedMediaImage" src="${postImg}" />
        <script>
          {"username":"creator_one","profile_pic_url":"${avatarSd}","profile_pic_url_hd":"${avatarHd}"}
        </script>
      </body></html>
    `;
    const parsedEmbed = parseEmbedHtml(embedHtml, 'AvEmb1', 'https://www.instagram.com/p/AvEmb1/', false);
    assert.ok(parsedEmbed?.success);
    assert.equal(parsedEmbed?.authorAvatarUrl, avatarHd);

    const ldHtml = `
      <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "headline": "Avatar LD",
          "image": "${postImg}",
          "author": {
            "alternateName": "@creator_ld",
            "name": "Creator LD",
            "image": { "url": "${avatarHd}" }
          }
        }
      </script>
    `;
    const parsedLd = extractJsonLdPost(ldHtml, 'AvLd1', 'https://www.instagram.com/p/AvLd1/', false);
    assert.ok(parsedLd?.success);
    assert.equal(parsedLd?.authorAvatarUrl, avatarHd);

    const merged = mergePostPayloads(
      {
        success: true,
        statusType: 'ok',
        shortcode: 'AvM1',
        canonicalUrl: 'https://www.instagram.com/p/AvM1/',
        thumbnailUrl: postImg,
        mediaUrl: postImg,
        mediaType: 'image',
        authorAvatarUrl: avatarSd,
      },
      {
        success: true,
        statusType: 'ok',
        shortcode: 'AvM1',
        canonicalUrl: 'https://www.instagram.com/p/AvM1/',
        thumbnailUrl: postImg,
        mediaUrl: postImg,
        mediaType: 'image',
        authorAvatarUrl: avatarHd,
      }
    );
    assert.equal(merged.authorAvatarUrl, avatarHd);
  });

  it('localDb.runIntegrityCheck does not flag cached avatar__* blobs as orphaned', async () => {
    const avatarBlob = new Blob([new Uint8Array(256).fill(42)], { type: 'image/jpeg' });
    await localDb.saveCreatorAvatarBlob('kept_creator', avatarBlob, 'image/jpeg');
    const report = await localDb.runIntegrityCheck([]);
    assert.equal(
      report.orphanedBlobKeys.some(k => k.startsWith('avatar__')),
      false
    );
  });
});



