export function buildIgCaptureJs(): string {
  return `(() => {
  if (window.__instasorterHelperLoaded) return;
  window.__instasorterHelperLoaded = true;

  const FLOAT_WRAP_ID = 'instasorter-float-wrap';
  const FLOAT_BTN_ID = 'instasorter-float-save-btn';
  const FLOAT_PICKER_ID = 'instasorter-float-picker';

  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  const lowMemDevice =
    (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 3) || isMobileUa;

  let settings = {
    showFloatingButton: true,
    floatingPosition: 'bottom-right',
    passiveSaveCapture: false,
    qualityPreset: 'balanced',
    maxOfflineSlides: lowMemDevice ? 4 : 6,
    downloadShortVideos: false,
    maxVideoSizeMb: 6,
    autoTagPrefix: '',
    theme: 'auto',
  };
  let knownShortcodes = new Set();
  let collectionNames = [];
  let lastUrl = location.href;
  let saveBusy = false;
  let collectCancelled = false;
  let touchPausedCollect = false;
  const fetchedAvatarCache = new Set();

  const MAX_IMG_BYTES = lowMemDevice ? 1 * 1024 * 1024 : 1.5 * 1024 * 1024;

  async function fetchWithTimeout(url, init, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, Object.assign({}, init || {}, { signal: controller.signal }));
    } finally {
      clearTimeout(timer);
    }
  }

  const endpointState = {
    media_info: { fails: 0, cooldownUntil: 0 },
    a_json: { fails: 0, cooldownUntil: 0 },
  };

  function isEndpointCoolingDown(key) {
    const entry = endpointState[key];
    return Boolean(entry && entry.cooldownUntil > Date.now());
  }

  function recordEndpointFailure(key, hard) {
    const entry = endpointState[key];
    if (!entry) return;
    entry.fails += 1;
    if (hard) {
      entry.cooldownUntil = Date.now() + 10 * 60 * 1000;
    } else if (entry.fails >= 2) {
      entry.cooldownUntil = Date.now() + 5 * 60 * 1000;
    }
  }

  function recordEndpointSuccess(key) {
    const entry = endpointState[key];
    if (!entry) return;
    entry.fails = 0;
    entry.cooldownUntil = 0;
  }

  async function compressImageBlobToDataUrl(blob, maxDim, quality) {
    if (!blob || !blob.type.startsWith('image/') || blob.type.includes('gif')) return null;
    if (typeof createImageBitmap !== 'function' || !maxDim) return null;
    let bitmap = null;
    try {
      bitmap = await createImageBitmap(blob);
      const w = bitmap.width || 0;
      const h = bitmap.height || 0;
      if (w <= 0 || h <= 0) return null;
      const scale = Math.min(1, maxDim / Math.max(w, h));
      // Skip re-encoding if already small and compact
      if (scale >= 1 && blob.size <= 65 * 1024) return null;
      const tw = Math.max(1, Math.round(w * scale));
      const th = Math.max(1, Math.round(h * scale));
      let outBlob = null;
      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(tw, th);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, tw, th);
          try {
            outBlob = await canvas.convertToBlob({ type: 'image/webp', quality });
          } catch (_) {
            outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
          }
        }
      } else if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, tw, th);
          outBlob = await new Promise(resolve => {
            canvas.toBlob(b => resolve(b || null), 'image/webp', quality);
          });
        }
      }
      if (!outBlob || outBlob.size === 0 || outBlob.size >= blob.size) return null;
      return await new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(outBlob);
      });
    } catch {
      return null;
    } finally {
      try { if (bitmap && typeof bitmap.close === 'function') bitmap.close(); } catch (_) {}
    }
  }

  function cleanUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    return raw
      .replace(/\\\\u0026/g, '&')
      .replace(/\\\\u0025/g, '%')
      .replace(/\\\\\\//g, '/')
      .trim();
  }

  function isSafeMediaUrl(url) {
    if (!url || url.startsWith('blob:')) return false;
    try {
      const p = new URL(url);
      if (p.protocol !== 'https:') return false;
      const h = p.hostname.toLowerCase();
      return (
        h.endsWith('.cdninstagram.com') ||
        h.endsWith('.fbcdn.net') ||
        h === 'instagram.com' ||
        h.endsWith('.instagram.com')
      );
    } catch {
      return false;
    }
  }

  function isLikelyPlaceholderUrl(url) {
    if (!url) return true;
    const lower = url.toLowerCase();
    return lower.includes('s150x150') || lower.includes('s64x64') || lower.includes('p64x64');
  }

  function isLikelyVideoUrl(url) {
    if (!url || typeof url !== 'string') return false;
    if (/\\.(jpe?g|png|webp|avif|gif)(\\?|$)/i.test(url)) return false;
    return (
      /\\.(mp4|mov|webm|m4v)(\\?|$)/i.test(url) ||
      /video_dashinit|xpv_progressive|mime_type=video/i.test(url) ||
      /\\/o1\\/v\\/t\\d+\\/f\\d+\\/m\\d+\\//i.test(url) ||
      /\\/v\\/t50\\.|\\/v\\/t66\\.|\\/v\\/t16\\./i.test(url)
    );
  }

  function collectVideoCandidates(media) {
    const out = [];
    const seen = new Set();
    const push = (url, w, h) => {
      const cleaned = cleanUrl(url || '');
      if (!cleaned || !isSafeMediaUrl(cleaned) || seen.has(cleaned)) return;
      if (/\\.(jpe?g|png|webp|avif|gif)(\\?|$)/i.test(cleaned)) return;
      seen.add(cleaned);
      out.push({ url: cleaned, width: Number(w) || 0, height: Number(h) || 0 });
    };
    if (Array.isArray(media.video_versions)) {
      for (const v of media.video_versions) {
        if (v && v.url) push(v.url, v.width, v.height);
      }
    }
    push(media.playable_url_quality_hd);
    push(media.video_url);
    push(media.playable_url);
    // Fallback: inspect DASH manifest for a progressive/video MP4 BaseURL
    const manifest = typeof media.video_dash_manifest === 'string'
      ? media.video_dash_manifest
      : typeof media.dash_manifest === 'string'
      ? media.dash_manifest
      : '';
    if (manifest && out.length === 0) {
      const matches = manifest.match(/https:[^<"\\s]+/g) || [];
      for (const raw of matches.slice(0, 12)) {
        const decoded = raw.replace(/&amp;/g, '&');
        if (isLikelyVideoUrl(decoded) && !decoded.toLowerCase().includes('audio')) {
          push(decoded);
        }
      }
    }
    return out;
  }

  function extractShortcode(urlStr) {
    try {
      const p = new URL(urlStr || location.href);
      const hm = p.pathname.match(/\\/stories\\/highlights\\/(\\d{5,24})/);
      if (hm) return { shortcode: hm[1], isReel: false, isHighlight: true };
      const m = p.pathname.match(/\\/(p|reel|reels|tv)\\/([A-Za-z0-9_-]{5,24})/);
      return m ? { shortcode: m[2], isReel: m[1] === 'reel' || m[1] === 'reels', isHighlight: false } : null;
    } catch {
      return null;
    }
  }

  function detectCollectionHintFromUrl() {
    try {
      const m = location.pathname.match(/\\/saved\\/([^/]+)(?:\\/|$)/i);
      if (!m || !m[1] || m[1] === 'all-posts' || m[1] === 'audio') return undefined;
      return decodeURIComponent(m[1]).replace(/[-_]+/g, ' ').trim().slice(0, 60) || undefined;
    } catch {
      return undefined;
    }
  }

  function detectLoginOrCheckpointState() {
    const href = location.href.toLowerCase();
    if (href.includes('/challenge') || href.includes('/checkpoint')) return 'checkpoint';
    if (href.includes('/accounts/login')) return 'login_required';
    const hasMediaEl = Boolean(
      document.querySelector('article video, main video') ||
      Array.from(document.querySelectorAll('article img[src], main img[src]')).some(
        el => (el.naturalWidth || 0) >= 200
      )
    );
    if (hasMediaEl) return null;
    const bodyText = (document.body?.innerText || '').slice(0, 2500).toLowerCase();
    if (
      bodyText.includes('please wait a few minutes before you try again') ||
      bodyText.includes('we restrict certain activity to protect our community') ||
      bodyText.includes('try again later') ||
      bodyText.includes('action blocked')
    ) {
      return 'rate_limit';
    }
    if (
      bodyText.includes('automated behavior') ||
      bodyText.includes('automated behaviour') ||
      bodyText.includes('we suspect automated') ||
      bodyText.includes('suspicious activity') ||
      bodyText.includes('account has been compromised')
    ) {
      return 'checkpoint';
    }
    if (
      bodyText.includes("sorry, this page isn't available") ||
      bodyText.includes('the link you followed may be broken')
    ) {
      return 'deleted';
    }
    if (bodyText.includes('this account is private')) {
      return 'private_or_login';
    }
    return null;
  }

  function tryClickAgeGateButton() {
    try {
      const buttons = Array.from(document.querySelectorAll('button, div[role="button"]'));
      for (const btn of buttons) {
        const label = (btn.textContent || '').trim().toLowerCase();
        if (
          label === 'see post' ||
          label === 'see photo' ||
          label === 'see video' ||
          label === 'see reel' ||
          label === 'view post' ||
          label === 'view photo' ||
          label === 'watch reel' ||
          label === 'see why'
        ) {
          if (label === 'see why') continue;
          btn.click();
          return true;
        }
      }
    } catch (_) {}
    return false;
  }

  const IG_B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

  function shortcodeToMediaId(shortcode) {
    if (!shortcode || typeof shortcode !== 'string') return '';
    // Instagram shortcodes are base64-encoded numeric IDs (strip trailing suffix after 11 chars if present)
    const clean = shortcode.slice(0, 11);
    try {
      let id = 0n;
      for (let i = 0; i < clean.length; i++) {
        const idx = IG_B64_ALPHABET.indexOf(clean[i]);
        if (idx < 0) return '';
        id = id * 64n + BigInt(idx);
      }
      return id > 0n ? id.toString() : '';
    } catch {
      return '';
    }
  }

  function pickLargestSrcsetUrl(srcset) {
    if (!srcset || typeof srcset !== 'string') return '';
    let bestUrl = '';
    let bestWidth = -1;
    for (const part of srcset.split(',')) {
      const tokens = part.trim().split(/\\s+/);
      if (!tokens[0]) continue;
      const wMatch = (tokens[1] || '').match(/^(\\d+)w$/);
      const width = wMatch ? Number(wMatch[1]) : 0;
      if (width >= bestWidth) {
        bestWidth = width;
        bestUrl = tokens[0];
      }
    }
    return bestUrl;
  }

  function walkJsonForMedia(node, targetShortcode, depth) {
    if (!node || typeof node !== 'object' || depth > 16) return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = walkJsonForMedia(child, targetShortcode, depth + 1);
        if (found) return found;
      }
      return null;
    }
    const code = node.shortcode || node.code;
    if (
      (!targetShortcode || code === targetShortcode) &&
      (node.image_versions2 ||
        node.video_versions ||
        node.playable_url ||
        node.playable_url_quality_hd ||
        node.display_url ||
        node.carousel_media ||
        node.edge_sidecar_to_children)
    ) {
      return node;
    }
    for (const key of Object.keys(node)) {
      if (key === 'extensions' || key === '__typename') continue;
      const found = walkJsonForMedia(node[key], targetShortcode, depth + 1);
      if (found) return found;
    }
    return null;
  }

  function scoreCandidateByQuality(c, preset, isVideo) {
    const w = Number(c.width) || 0;
    const h = Number(c.height) || 0;
    const pixels = w * h;
    const shortEdge = w > 0 && h > 0 ? Math.min(w, h) : (w || h);
    const url = cleanUrl(c.url || '');
    const isCropped = /\\/[sp]\\d+x\\d+\\//.test(url) || /_s\\d+x\\d+/.test(url);
    if (isVideo) {
      if (shortEdge <= 0) return 1;
      if (preset === 'hd') return pixels;
      if (preset === 'saver') {
        return shortEdge <= 540 ? 1000000 - Math.abs(480 - shortEdge) : 500000 - shortEdge;
      }
      // Balanced videos: prefer crisp progressive 540p-720p to save ~60-75% data
      if (shortEdge >= 480 && shortEdge <= 720) return 1000000 - Math.abs(720 - shortEdge) * 10;
      if (shortEdge > 720 && shortEdge <= 900) return 800000 - (shortEdge - 720) * 20;
      return 600000 - Math.abs(720 - shortEdge) * 5;
    }
    if (preset === 'saver') {
      if (pixels === 0) return 1;
      return w <= 640 ? 1000000 - Math.abs(w - 480) : 500000 - Math.abs(w - 640);
    }
    if (preset === 'balanced') {
      const target = 1080;
      return (isCropped ? -500000 : 0) + (pixels > 0 ? 1000000 - Math.abs((w || target) - target) * 200 : 1);
    }
    return (isCropped ? -10000000 : 0) + pixels;
  }

  function bestFromVersions(candidates, preset, isVideo) {
    if (!Array.isArray(candidates) || candidates.length === 0) return null;
    let best = null;
    let bestScore = -Infinity;
    for (const c of candidates) {
      if (!c || typeof c.url !== 'string') continue;
      const url = cleanUrl(c.url);
      if (!isSafeMediaUrl(url)) continue;
      const score = scoreCandidateByQuality(c, preset, Boolean(isVideo));
      if (score > bestScore) {
        bestScore = score;
        best = {
          url,
          width: Number(c.width) || undefined,
          height: Number(c.height) || undefined,
        };
      }
    }
    return best;
  }

  function extractHandles(rawList) {
    if (!Array.isArray(rawList)) return undefined;
    const seen = new Set();
    const out = [];
    for (const entry of rawList.slice(0, 20)) {
      const uname =
        entry?.user?.username ||
        entry?.node?.user?.username ||
        entry?.username ||
        '';
      const clean = String(uname).trim().replace(/^@/, '').replace(/[^A-Za-z0-9_.]/g, '');
      if (!clean || seen.has(clean.toLowerCase())) continue;
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
    return out.length > 0 ? out : undefined;
  }

  function extractFromStructuredNode(media, scInfo) {
    const preset = settings.qualityPreset || 'balanced';
    const owner = media.owner || media.user || {};
    const creatorUsername = owner.username || '';
    const creatorFullName = owner.full_name || '';
    const creatorAvatarUrl = cleanUrl(owner.profile_pic_url_hd || owner.profile_pic_url || '');

    let caption = '';
    if (typeof media.caption === 'string') {
      caption = media.caption;
    } else if (media.caption && typeof media.caption.text === 'string') {
      caption = media.caption.text;
    } else if (media.edge_media_to_caption?.edges?.[0]?.node?.text) {
      caption = String(media.edge_media_to_caption.edges[0].node.text);
    }

    const altText =
      typeof media.accessibility_caption === 'string'
        ? media.accessibility_caption.trim()
        : undefined;
    const locationName =
      typeof media.location?.name === 'string' ? media.location.name.trim() : undefined;

    const collaborators = extractHandles(media.coauthor_producers);
    const taggedUsers = extractHandles(
      media.usertags?.in || media.edge_media_to_tagged_user?.edges
    );

    // Audio / music metadata
    const musicMeta = media.clips_metadata?.music_info?.music_asset_info;
    const origAudio = media.clips_metadata?.original_sound_info;
    const audioTitle = musicMeta?.title || origAudio?.original_audio_title || undefined;
    const audioArtist =
      musicMeta?.display_artist || origAudio?.ig_artist?.username || undefined;
    const audioMuted =
      media.clips_metadata?.music_info?.music_consumption_info?.should_mute_audio === true ||
      media.video_audio_muted === true
        ? true
        : undefined;

    const slides = [];
    const carouselList = Array.isArray(media.carousel_media)
      ? media.carousel_media
      : Array.isArray(media.edge_sidecar_to_children?.edges)
      ? media.edge_sidecar_to_children.edges.map(e => e && e.node).filter(Boolean)
      : [];

    for (const item of carouselList.slice(0, 20)) {
      const vid = bestFromVersions(item.video_versions, preset, true);
      const img = bestFromVersions(item.image_versions2?.candidates, preset, false);
      const rawVidUrl = cleanUrl(
        item.video_url || item.playable_url_quality_hd || item.playable_url || ''
      );
      const imgUrl = cleanUrl(item.display_url || '') || img?.url || '';
      const w = vid?.width || img?.width || Number(item.original_width) || undefined;
      const h = vid?.height || img?.height || Number(item.original_height) || undefined;

      if (isSafeMediaUrl(rawVidUrl) || vid) {
        slides.push({
          type: 'video',
          url: (preset !== 'hd' && vid && isSafeMediaUrl(vid.url)) ? vid.url : (isSafeMediaUrl(rawVidUrl) ? rawVidUrl : vid.url),
          posterUrl: isSafeMediaUrl(imgUrl) ? imgUrl : undefined,
          width: w,
          height: h,
          durationSec: Number(item.video_duration) > 0 ? Number(item.video_duration) : undefined,
        });
      } else if (isSafeMediaUrl(imgUrl)) {
        slides.push({
          type: 'image',
          url: imgUrl,
          width: w,
          height: h,
        });
      }
    }

    const mainVideo = bestFromVersions(media.video_versions, preset, true);
    const mainImage = bestFromVersions(media.image_versions2?.candidates, preset, false);
    const videoCandidates = collectVideoCandidates(media).sort(
      (a, b) => scoreCandidateByQuality(b, preset, true) - scoreCandidateByQuality(a, preset, true)
    );
    const hdVideoUrl = cleanUrl(
      media.playable_url_quality_hd || media.video_url || media.playable_url || ''
    );
    const primaryVideoUrl =
      preset === 'hd'
        ? (isSafeMediaUrl(hdVideoUrl) && isLikelyVideoUrl(hdVideoUrl) ? hdVideoUrl : '') ||
          (mainVideo && isSafeMediaUrl(mainVideo.url) ? mainVideo.url : '') ||
          (videoCandidates[0] ? videoCandidates[0].url : '')
        : (mainVideo && isSafeMediaUrl(mainVideo.url) ? mainVideo.url : '') ||
          (videoCandidates[0] ? videoCandidates[0].url : '') ||
          (isSafeMediaUrl(hdVideoUrl) && isLikelyVideoUrl(hdVideoUrl) ? hdVideoUrl : '');
    const isVideo = Boolean(scInfo.isReel || media.is_video || primaryVideoUrl);
    // Never overwrite a video/Reel's mediaUrl with a thumbnail JPEG
    const mediaUrl = isVideo
      ? primaryVideoUrl
      : (slides[0] && slides[0].url) ||
        cleanUrl(media.display_url || '') ||
        mainImage?.url ||
        '';
    const thumbnailUrl =
      cleanUrl(media.thumbnail_src || media.display_url || '') ||
      mainImage?.url ||
      (slides[0] ? slides[0].posterUrl || (slides[0].type === 'image' ? slides[0].url : '') : '');

    const wMain = mainVideo?.width || mainImage?.width || Number(media.original_width) || 0;
    const hMain = mainVideo?.height || mainImage?.height || Number(media.original_height) || 0;
    const aspectRatio = wMain > 0 && hMain > 0 ? Math.round((wMain / hMain) * 1000) / 1000 : undefined;

    const rawTs = media.taken_at || media.taken_at_timestamp;
    const originalTimestamp =
      rawTs && Number.isFinite(Number(rawTs)) ? Number(rawTs) * 1000 : undefined;
    const likesCount =
      typeof media.like_count === 'number'
        ? media.like_count
        : typeof media.edge_media_preview_like?.count === 'number'
        ? media.edge_media_preview_like.count
        : undefined;
    const commentsCount =
      typeof media.comment_count === 'number'
        ? media.comment_count
        : typeof media.edge_media_to_parent_comment?.count === 'number'
        ? media.edge_media_to_parent_comment.count
        : undefined;
    const playsCount =
      typeof media.play_count === 'number'
        ? media.play_count
        : typeof media.video_view_count === 'number'
        ? media.video_view_count
        : undefined;
    const videoDurationSec =
      Number(media.video_duration) > 0 ? Math.round(Number(media.video_duration) * 10) / 10 : undefined;

    return {
      canonicalUrl:
        'https://www.instagram.com/' + (scInfo.isReel ? 'reel' : 'p') + '/' + scInfo.shortcode + '/',
      postUrl: location.href,
      shortcode: scInfo.shortcode,
      mediaType: slides.length > 1 ? 'carousel' : isVideo ? 'video' : 'image',
      isReel: isVideo && scInfo.isReel,
      creatorUsername,
      creatorFullName,
      creatorAvatarUrl: isSafeMediaUrl(creatorAvatarUrl) ? creatorAvatarUrl : undefined,
      caption,
      altText,
      locationName,
      collaborators,
      taggedUsers,
      audioTitle,
      audioArtist,
      audioMuted,
      videoDurationSec,
      playsCount,
      aspectRatio,
      mediaUrl: isSafeMediaUrl(mediaUrl) ? mediaUrl : undefined,
      thumbnailUrl: isSafeMediaUrl(thumbnailUrl) ? thumbnailUrl : undefined,
      __videoCandidates: isVideo && videoCandidates.length > 0 ? videoCandidates.map(c => c.url) : undefined,
      slides: slides.length > 0 ? slides : undefined,
      expectedSlides: slides.length > 1 ? slides.length : undefined,
      originalTimestamp,
      likesCount,
      commentsCount,
      collectionHint: detectCollectionHintFromUrl(),
    };
  }

  function collectVisibleSlideImages(scope, seenUrls, outSlides) {
    let avatarUrl = '';
    let altText = '';
    const imgs = Array.from(scope.querySelectorAll('img'));
    for (const img of imgs) {
      const rect = img.getBoundingClientRect();
      const natW = img.naturalWidth || 0;
      const alt = (img.getAttribute('alt') || '').trim();
      const altLower = alt.toLowerCase();
      const src =
        pickLargestSrcsetUrl(img.getAttribute('srcset') || '') ||
        img.currentSrc ||
        img.getAttribute('src') ||
        '';
      if (!src || !isSafeMediaUrl(src) || isLikelyPlaceholderUrl(src)) continue;
      if (altLower.includes('profile picture')) {
        if (!avatarUrl) avatarUrl = src;
        continue;
      }
      if ((natW > 0 && natW < 200) || (rect.width > 0 && rect.width < 120)) continue;
      if (!altText && alt.length > 12) altText = alt;
      if (seenUrls.has(src)) continue;
      seenUrls.add(src);
      outSlides.push({
        type: 'image',
        url: src,
        width: natW || undefined,
        height: img.naturalHeight || undefined,
      });
    }
    return { avatarUrl, altText };
  }

  async function walkCarouselDomIfNeeded(scope, seenUrls, slides) {
    const nextBtnSelector = 'button[aria-label="Next"], button[aria-label*="Next slide"]';
    const prevBtnSelector = 'button[aria-label="Go back"], button[aria-label*="Previous"]';
    const maxSteps = Math.max(2, Math.min(18, (settings.maxOfflineSlides || 10) - 1));
    let steps = 0;
    for (let i = 0; i < maxSteps; i++) {
      const nextBtn = scope.querySelector(nextBtnSelector);
      if (!nextBtn || nextBtn.disabled) break;
      const beforeCount = slides.length;
      nextBtn.click();
      steps += 1;
      await new Promise(r => setTimeout(r, 400));
      collectVisibleSlideImages(scope, seenUrls, slides);
      if (slides.length === beforeCount && i >= 1) break;
    }
    for (let j = 0; j < steps; j++) {
      const prevBtn = scope.querySelector(prevBtnSelector);
      if (!prevBtn) break;
      prevBtn.click();
      await new Promise(r => setTimeout(r, 110));
    }
  }

  async function trySharpVideoFrameDataUrl(videoEl) {
    if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
      return undefined;
    }
    try {
      const prevTime = videoEl.currentTime;
      if (videoEl.paused && videoEl.duration && videoEl.duration > 1 && prevTime < 0.2) {
        videoEl.currentTime = Math.min(0.5, videoEl.duration * 0.2);
        await new Promise(r => setTimeout(r, 150));
      }
      const maxDim = 720;
      const scale = Math.min(1, maxDim / Math.max(videoEl.videoWidth, videoEl.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(videoEl.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(videoEl.videoHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;
      ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      const out = canvas.toDataURL('image/jpeg', 0.86);
      if (prevTime !== videoEl.currentTime && videoEl.paused) {
        videoEl.currentTime = prevTime;
      }
      return out && out.startsWith('data:image/jpeg;base64,') ? out : undefined;
    } catch {
      return undefined;
    }
  }

  async function extractFromDom(scInfo, walkCarousels) {
    const scope = document.querySelector('article') || document.querySelector('main') || document.body;
    const ogImage = document.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
    const ogDesc = document.querySelector('meta[property="og:description"]')?.getAttribute('content') || '';

    const videoEl = scope.querySelector('video');
    const videoSrc = videoEl ? videoEl.currentSrc || videoEl.getAttribute('src') || '' : '';
    const videoPoster = videoEl ? videoEl.getAttribute('poster') || '' : '';
    const videoDurationSec =
      videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0
        ? Math.round(videoEl.duration * 10) / 10
        : undefined;

    const slides = [];
    const seenUrls = new Set();
    const { avatarUrl, altText } = collectVisibleSlideImages(scope, seenUrls, slides);

    if (
      walkCarousels &&
      scope.querySelector('button[aria-label="Next"], button[aria-label*="Next slide"]')
    ) {
      await walkCarouselDomIfNeeded(scope, seenUrls, slides);
    }

    let creatorUsername = '';
    const headerLink = scope.querySelector('header a[href^="/"]');
    if (headerLink) {
      const href = headerLink.getAttribute('href') || '';
      const uMatch = href.match(/^\\/([A-Za-z0-9_.]{1,30})\\/?$/);
      if (
        uMatch &&
        !['explore', 'reels', 'p', 'reel', 'stories', 'direct', 'accounts'].includes(
          uMatch[1].toLowerCase()
        )
      ) {
        creatorUsername = uMatch[1];
      }
    }

    let locationName = undefined;
    const locLink = scope.querySelector('header a[href*="/explore/locations/"]');
    if (locLink && locLink.textContent) locationName = locLink.textContent.trim();

    let originalTimestamp = undefined;
    const timeEl = scope.querySelector('time[datetime]');
    if (timeEl) {
      const parsedTs = Date.parse(timeEl.getAttribute('datetime') || '');
      if (Number.isFinite(parsedTs)) originalTimestamp = parsedTs;
    }

    let caption = '';
    const h1 = scope.querySelector('h1');
    if (h1 && h1.innerText) {
      caption = h1.innerText.trim();
    } else if (ogDesc) {
      const q = ogDesc.match(/:\\s*["“]([\\s\\S]+)["”]\\.?$/);
      caption = q ? q[1].trim() : ogDesc.trim();
    }

    const ogVideo =
      document.querySelector('meta[property="og:video:secure_url"]')?.getAttribute('content') ||
      document.querySelector('meta[property="og:video"]')?.getAttribute('content') ||
      '';
    const safeDomVideoUrl =
      (videoSrc && isSafeMediaUrl(videoSrc) && isLikelyVideoUrl(videoSrc) ? videoSrc : '') ||
      (ogVideo && isSafeMediaUrl(ogVideo) && isLikelyVideoUrl(ogVideo) ? ogVideo : '');
    const bestThumb =
      (videoPoster && isSafeMediaUrl(videoPoster) ? videoPoster : '') ||
      (slides[0] ? slides[0].url : '') ||
      (isSafeMediaUrl(ogImage) && !isLikelyPlaceholderUrl(ogImage) ? ogImage : '');
    const isVideo = Boolean(scInfo.isReel || safeDomVideoUrl);
    // Never set a video/Reel's mediaUrl to a thumbnail JPEG
    const mediaUrl = isVideo ? safeDomVideoUrl : bestThumb;

    const frameFallback = !bestThumb && videoEl ? await trySharpVideoFrameDataUrl(videoEl) : undefined;

    return {
      canonicalUrl: scInfo.isHighlight
        ? 'https://www.instagram.com/stories/highlights/' + scInfo.shortcode + '/'
        : 'https://www.instagram.com/' + (scInfo.isReel ? 'reel' : 'p') + '/' + scInfo.shortcode + '/',
      postUrl: location.href,
      shortcode: scInfo.shortcode,
      mediaType: slides.length > 1 ? 'carousel' : isVideo ? 'video' : 'image',
      isReel: Boolean(scInfo.isReel),
      isHighlight: scInfo.isHighlight || undefined,
      warning: scInfo.isHighlight ? 'Instagram Highlight links expire over time.' : undefined,
      creatorUsername: creatorUsername || undefined,
      creatorAvatarUrl: avatarUrl || undefined,
      caption: caption || undefined,
      altText: altText || undefined,
      locationName,
      videoDurationSec,
      originalTimestamp,
      mediaUrl: mediaUrl || undefined,
      thumbnailUrl: bestThumb || undefined,
      posterDataUrl: frameFallback,
      slides: slides.length > 1 ? slides : undefined,
      expectedSlides: slides.length > 1 ? slides.length : undefined,
      collectionHint: detectCollectionHintFromUrl(),
    };
  }

  async function fetchAsDataUrl(url, allowVideo, maxBytes, timeoutMs, maxImgDim) {
    if (!url || !isSafeMediaUrl(url)) return undefined;
    try {
      const resp = await fetchWithTimeout(
        url,
        { credentials: 'omit' },
        timeoutMs || (allowVideo ? 10000 : 4000)
      );
      if (!resp.ok) return undefined;
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      const validHeaderType = allowVideo
        ? ct.startsWith('video/') || ct.startsWith('image/') || ct === ''
        : ct.startsWith('image/') || ct === '';
      if (!validHeaderType) {
        try { await resp.body?.cancel(); } catch (_) {}
        return undefined;
      }
      const clHeader = resp.headers.get('content-length');
      const cl = clHeader ? Number(clHeader) : 0;
      if (Number.isFinite(cl) && cl > maxBytes) {
        try { await resp.body?.cancel(); } catch (_) {}
        return undefined;
      }
      let blob;
      if (resp.body && typeof resp.body.getReader === 'function') {
        const reader = resp.body.getReader();
        const chunks = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > maxBytes) {
              try { await reader.cancel(); } catch (_) {}
              return undefined;
            }
            chunks.push(value);
          }
        }
        blob = new Blob(chunks, { type: ct || (allowVideo ? 'video/mp4' : 'image/jpeg') });
      } else {
        blob = await resp.blob();
      }
      const validType = allowVideo
        ? blob.type.startsWith('video/') || blob.type.startsWith('image/')
        : blob.type.startsWith('image/');
      if (!validType || blob.size === 0 || blob.size > maxBytes) return undefined;
      if (!allowVideo && blob.type.startsWith('image/')) {
        const targetDim = maxImgDim || (lowMemDevice ? 600 : 720);
        const compressed = await compressImageBlobToDataUrl(blob, targetDim, targetDim <= 200 ? 0.74 : 0.78);
        if (compressed) return compressed;
      }
      return await new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
        reader.onerror = () => resolve(undefined);
        reader.readAsDataURL(blob);
      });
    } catch {
      return undefined;
    }
  }

  async function hydratePostMediaDataUrls(result, opts) {
    if (!result) return result;
    const isBatch = Boolean(opts && opts.batch);
    const thumbCandidate =
      result.thumbnailUrl || (result.mediaType === 'image' ? result.mediaUrl : '');
    const avatarKey = result.creatorUsername ? result.creatorUsername.toLowerCase() : '';

    // Fetch thumbnail and avatar in parallel (skip avatars already cached this session)
    const tasks = [];
    if (thumbCandidate && !result.posterDataUrl) {
      tasks.push(
        fetchAsDataUrl(thumbCandidate, false, MAX_IMG_BYTES, 4000, lowMemDevice ? 600 : 720).then(dUrl => {
          if (dUrl) result.posterDataUrl = dUrl;
        })
      );
    }
    if (result.creatorAvatarUrl && (!avatarKey || !fetchedAvatarCache.has(avatarKey))) {
      tasks.push(
        fetchAsDataUrl(result.creatorAvatarUrl, false, 300 * 1024, 3000, 160).then(aUrl => {
          if (aUrl) {
            result.avatarDataUrl = aUrl;
            if (avatarKey) {
              if (fetchedAvatarCache.size > 300) fetchedAvatarCache.clear();
              fetchedAvatarCache.add(avatarKey);
            }
          }
        })
      );
    }
    if (tasks.length > 0) await Promise.all(tasks);

    // Cap offline slide thumbnails during batch sync (full slide URLs remain in metadata)
    const configuredSlideCap = Math.min(20, Math.max(1, Number(settings.maxOfflineSlides) || 6));
    const slideCap = isBatch ? Math.min(4, configuredSlideCap) : configuredSlideCap;
    if (Array.isArray(result.slides) && result.slides.length > 1) {
      const pendingSlideIndices = [];
      for (let i = 0; i < result.slides.length && i < slideCap; i++) {
        const sl = result.slides[i];
        if (!sl) continue;
        const fetchTarget = sl.type === 'video' ? sl.posterUrl : sl.url;
        if (!fetchTarget) continue;
        if (i === 0 && result.posterDataUrl && fetchTarget === thumbCandidate) {
          sl.dataUrl = result.posterDataUrl;
          continue;
        }
        pendingSlideIndices.push(i);
      }
      let cursor = 0;
      const slideWorker = async () => {
        while (cursor < pendingSlideIndices.length) {
          const idx = pendingSlideIndices[cursor++];
          const sl = result.slides[idx];
          const target = sl.type === 'video' ? sl.posterUrl : sl.url;
          const slDataUrl = await fetchAsDataUrl(target, false, MAX_IMG_BYTES, 4000);
          if (slDataUrl) sl.dataUrl = slDataUrl;
        }
      };
      const workerCount = Math.min(3, pendingSlideIndices.length);
      if (workerCount > 0) {
        await Promise.all(Array.from({ length: workerCount }, () => slideWorker()));
      }
    }

    // Stream Reels on demand by default (saves ~90% data & removes 20MB Base64 IPC stalls)
    if (settings.downloadShortVideos === true && result.mediaType === 'video') {
      const capMb = lowMemDevice
        ? Math.min(8, Math.max(2, Number(settings.maxVideoSizeMb) || 6))
        : Math.min(16, Math.max(2, Number(settings.maxVideoSizeMb) || 6));
      const capBytes = capMb * 1024 * 1024;
      const candidates = [];
      if (result.mediaUrl && isSafeMediaUrl(result.mediaUrl)) candidates.push(result.mediaUrl);
      if (Array.isArray(result.__videoCandidates)) {
        for (const u of result.__videoCandidates) {
          if (u && isSafeMediaUrl(u) && !candidates.includes(u)) candidates.push(u);
        }
      }
      for (const vidUrl of candidates.slice(0, 2)) {
        const vidDataUrl = await fetchAsDataUrl(vidUrl, true, capBytes, 10000);
        if (vidDataUrl && vidDataUrl.startsWith('data:video/')) {
          result.videoDataUrl = vidDataUrl;
          result.mediaUrl = vidUrl;
          break;
        }
      }
    }
    delete result.__videoCandidates;
    return result;
  }

  function checkRedirectPauseReason(urlStr) {
    const lower = String(urlStr || '').toLowerCase();
    if (lower.includes('/challenge') || lower.includes('/checkpoint')) return 'checkpoint';
    if (lower.includes('/accounts/login')) return 'login_required';
    return null;
  }

  function inspectApiErrorPayload(json) {
    if (!json || typeof json !== 'object') return null;
    if (json.login_required === true || json.require_login === true) return 'login_required';
    if (json.spam === true) return 'checkpoint';
    const msg = String(
      (json.message || '') + ' ' +
      (json.error_type || '') + ' ' +
      (json.feedback_title || '') + ' ' +
      (json.feedback_message || '')
    ).toLowerCase();
    if (
      msg.includes('checkpoint') ||
      msg.includes('challenge') ||
      msg.includes('feedback_required') ||
      msg.includes('sentry_block') ||
      msg.includes('automated') ||
      msg.includes('suspicious') ||
      msg.includes('compromised') ||
      msg.includes('restrict certain activity') ||
      msg.includes('action blocked')
    ) {
      return 'checkpoint';
    }
    if (msg.includes('login_required') || msg.includes('user_not_logged_in')) {
      return 'login_required';
    }
    if (msg.includes('please wait a few minutes') || msg.includes('rate_limit') || msg.includes('try again later')) {
      return 'rate_limit';
    }
    return null;
  }

  async function fetchPostViaLoggedInSession(urlStr, opts) {
    const scInfo = extractShortcode(urlStr);
    if (!scInfo) {
      return { ok: false, reason: 'not_a_post', error: 'Invalid Instagram post link.' };
    }
    if (scInfo.isHighlight) {
      return { ok: false, reason: 'needs_tab', error: 'Highlights use tab capture.' };
    }

    const pageIssue = detectLoginOrCheckpointState();
    if (pageIssue === 'checkpoint' || pageIssue === 'login_required' || pageIssue === 'rate_limit') {
      return {
        ok: false,
        reason: pageIssue,
        pauseQueue: true,
        error: 'Instagram showed a verification or automated-behavior warning. Paused immediately to protect your account.',
      };
    }

    // Use only ONE normal same-origin HTML page request (never burst /api/v1/media/*/info or ?__a=1&__d=dis).
    const pathPrefix = scInfo.isReel ? 'reel' : 'p';
    try {
      const resp = await fetchWithTimeout(
        'https://www.instagram.com/' + pathPrefix + '/' + scInfo.shortcode + '/',
        { credentials: 'include' },
        5000
      );
      const redirectReason = checkRedirectPauseReason(resp.url);
      if (redirectReason) {
        return { ok: false, reason: redirectReason, pauseQueue: true, error: 'Instagram asked to verify your session.' };
      }
      if (resp.status === 429) {
        return { ok: false, reason: 'rate_limit', pauseQueue: true, error: 'Instagram temporarily slowed down requests.' };
      }
      if (resp.status === 404) {
        return { ok: false, reason: 'deleted', error: 'Post was deleted or no longer exists.' };
      }
      if (resp.status === 401 || resp.status === 403) {
        return { ok: false, reason: 'checkpoint', pauseQueue: true, error: 'Instagram blocked this request. Pausing to protect your account.' };
      }
      if (resp.ok) {
        const html = await resp.text();
        const htmlLower = html.toLowerCase();
        if (
          htmlLower.includes('automated behavior') ||
          htmlLower.includes('automated behaviour') ||
          htmlLower.includes('we suspect automated') ||
          htmlLower.includes('we restrict certain activity') ||
          htmlLower.includes('action="/challenge')
        ) {
          return {
            ok: false,
            reason: 'checkpoint',
            pauseQueue: true,
            error: 'Instagram displayed an automated-behavior warning. Paused immediately to protect your account.',
          };
        }
        if (
          htmlLower.includes("sorry, this page isn't available") &&
          !html.includes('image_versions2') &&
          !html.includes('video_versions') &&
          !html.includes('display_url') &&
          !html.includes('og:image')
        ) {
          return { ok: false, reason: 'deleted', error: 'Post unavailable or deleted.' };
        }
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const scripts = Array.from(doc.querySelectorAll('script[type="application/json"]'));
        for (const s of scripts) {
          const text = s.textContent || '';
          if (!text.includes(scInfo.shortcode)) continue;
          if (
            !text.includes('image_versions2') &&
            !text.includes('video_versions') &&
            !text.includes('playable_url') &&
            !text.includes('display_url') &&
            !text.includes('carousel_media')
          ) {
            continue;
          }
          try {
            const parsed = JSON.parse(text);
            const found = walkJsonForMedia(parsed, scInfo.shortcode, 0);
            if (found) {
              const post = extractFromStructuredNode(found, scInfo);
              post.postUrl = urlStr;
              if (settings.autoTagPrefix) post.userTags = [settings.autoTagPrefix];
              const hasPlayableVideo = post.mediaType !== 'video' || Boolean(post.mediaUrl && isLikelyVideoUrl(post.mediaUrl));
              if (hasPlayableVideo && (post.thumbnailUrl || post.mediaUrl)) {
                await hydratePostMediaDataUrls(post, opts);
                return { ok: true, method: 'html', post };
              }
            }
          } catch (_) {}
        }
        const ogVideo =
          doc.querySelector('meta[property="og:video:secure_url"]')?.getAttribute('content') ||
          doc.querySelector('meta[property="og:video"]')?.getAttribute('content') ||
          '';
        const ogImage = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
        const ogDesc = doc.querySelector('meta[property="og:description"]')?.getAttribute('content') || '';
        const safeOgVideo = ogVideo && isSafeMediaUrl(ogVideo) && isLikelyVideoUrl(ogVideo) ? ogVideo : '';
        if (scInfo.isReel && !safeOgVideo) {
          return { ok: false, reason: 'needs_tab', error: 'Reel HTML had only a thumbnail — loading full Reel page.' };
        }
        if (safeOgVideo || (ogImage && isSafeMediaUrl(ogImage) && !isLikelyPlaceholderUrl(ogImage))) {
          const q = ogDesc.match(/:\\s*["“]([\\s\\S]+)["”]\\.?$/);
          const post = {
            canonicalUrl: 'https://www.instagram.com/' + pathPrefix + '/' + scInfo.shortcode + '/',
            postUrl: urlStr,
            shortcode: scInfo.shortcode,
            mediaType: scInfo.isReel || safeOgVideo ? 'video' : 'image',
            isReel: Boolean(scInfo.isReel),
            caption: q ? q[1].trim() : undefined,
            thumbnailUrl: isSafeMediaUrl(ogImage) ? ogImage : undefined,
            mediaUrl: safeOgVideo || (!scInfo.isReel ? ogImage : undefined),
            ...(settings.autoTagPrefix ? { userTags: [settings.autoTagPrefix] } : {}),
          };
          await hydratePostMediaDataUrls(post, opts);
          return { ok: true, method: 'html', post };
        }
        const bodyLower = (doc.body?.textContent || '').toLowerCase();
        if (
          bodyLower.includes("sorry, this page isn't available") &&
          !html.includes('image_versions2') &&
          !html.includes('display_url')
        ) {
          return { ok: false, reason: 'deleted', error: 'Post unavailable or deleted.' };
        }
      }
    } catch (_) {}

    return { ok: false, reason: 'needs_tab', error: 'Needs full page load fallback.' };
  }

  async function waitForPostRender(maxMs) {
    const deadline = Date.now() + maxMs;
    let clickedGate = false;
    while (Date.now() < deadline) {
      if (!clickedGate && tryClickAgeGateButton()) {
        clickedGate = true;
        await new Promise(r => setTimeout(r, 500));
        continue;
      }
      const readyImg = Array.from(document.querySelectorAll('article img[src], main img[src]')).some(
        el => el.complete && (el.naturalWidth || 0) >= 180
      );
      const hasMedia =
        readyImg ||
        document.querySelector('article video, main video') ||
        document.querySelector('meta[property="og:image"]');
      if (hasMedia) {
        await new Promise(r => setTimeout(r, 280));
        return null;
      }
      const issue = detectLoginOrCheckpointState();
      if (issue) return issue;
      await new Promise(r => setTimeout(r, 200));
    }
    return detectLoginOrCheckpointState();
  }

  async function captureCurrentPost(options) {
    const opts = options || {};
    const includeDataUrls = opts.includeDataUrls !== false;
    const walkCarousels = Boolean(opts.walkCarousels);
    const scInfo = extractShortcode(location.href);
    if (!scInfo) {
      return { ok: false, reason: 'not_a_post', error: 'Open an Instagram post or reel first.' };
    }

    const pageIssue = await waitForPostRender(3500);
    if (pageIssue === 'checkpoint' || pageIssue === 'login_required' || pageIssue === 'rate_limit') {
      return { ok: false, reason: pageIssue, pauseQueue: true, error: 'Instagram requested verification (' + pageIssue + ').' };
    }
    if (pageIssue === 'deleted' || pageIssue === 'private_or_login') {
      return { ok: false, reason: pageIssue, error: pageIssue === 'deleted' ? 'Post unavailable or deleted.' : 'Private account not followed.' };
    }

    let result = null;
    if (!scInfo.isHighlight) {
      const scripts = Array.from(document.querySelectorAll('script[type="application/json"]'));
      for (const s of scripts) {
        const text = s.textContent || '';
        if (!text.includes(scInfo.shortcode)) continue;
        if (
          !text.includes('image_versions2') &&
          !text.includes('video_versions') &&
          !text.includes('playable_url') &&
          !text.includes('display_url') &&
          !text.includes('carousel_media')
        ) {
          continue;
        }
        try {
          const parsed = JSON.parse(text);
          const found = walkJsonForMedia(parsed, scInfo.shortcode, 0);
          if (found) {
            const candidate = extractFromStructuredNode(found, scInfo);
            const candidateHasVideo = candidate.mediaType !== 'video' || Boolean(candidate.mediaUrl && isLikelyVideoUrl(candidate.mediaUrl));
            if (!result) {
              result = candidate;
            } else if (candidateHasVideo && (!result.mediaUrl || !isLikelyVideoUrl(result.mediaUrl))) {
              result = candidate;
            }
            if (candidateHasVideo) break;
          }
        } catch (_) {}
      }
    }

    const domResult = await extractFromDom(scInfo, !result && walkCarousels);
    if (!result) {
      result = domResult;
    } else {
      if (!result.creatorUsername && domResult.creatorUsername) result.creatorUsername = domResult.creatorUsername;
      if (!result.creatorAvatarUrl && domResult.creatorAvatarUrl) result.creatorAvatarUrl = domResult.creatorAvatarUrl;
      if (!result.caption && domResult.caption) result.caption = domResult.caption;
      if (!result.altText && domResult.altText) result.altText = domResult.altText;
      if (!result.locationName && domResult.locationName) result.locationName = domResult.locationName;
      if (!result.originalTimestamp && domResult.originalTimestamp) result.originalTimestamp = domResult.originalTimestamp;
      if (!result.thumbnailUrl && domResult.thumbnailUrl) result.thumbnailUrl = domResult.thumbnailUrl;
      if ((!result.mediaUrl || (result.mediaType === 'video' && !isLikelyVideoUrl(result.mediaUrl))) && domResult.mediaUrl && (result.mediaType !== 'video' || isLikelyVideoUrl(domResult.mediaUrl))) {
        result.mediaUrl = domResult.mediaUrl;
      }
      if (!result.slides && domResult.slides) result.slides = domResult.slides;
    }
    if (result && result.mediaType === 'video' && result.mediaUrl && !isLikelyVideoUrl(result.mediaUrl)) {
      delete result.mediaUrl;
    }

    if (opts.collectionHint) result.collectionHint = opts.collectionHint;
    if (opts.userNote) result.userNote = opts.userNote;
    const mergedTags = [];
    if (settings.autoTagPrefix) mergedTags.push(settings.autoTagPrefix);
    if (Array.isArray(opts.userTags)) {
      for (const t of opts.userTags) if (t) mergedTags.push(t);
    }
    if (mergedTags.length > 0) result.userTags = mergedTags;

    if (!result.thumbnailUrl && !result.mediaUrl && !result.posterDataUrl) {
      return { ok: false, reason: 'no_media', error: 'Could not find media yet. Wait for the post to finish loading and try again.' };
    }

    if (includeDataUrls) {
      await hydratePostMediaDataUrls(result);
    }

    return { ok: true, method: 'tab', post: result };
  }

  function grabVisiblePostLinks(seen, outLinks, filterMode, skipKnown) {
    const anchors = Array.from(
      document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"]')
    );
    let added = 0;
    let skippedKnown = 0;
    for (const a of anchors) {
      const rawHref = a.getAttribute('href') || '';
      let full = '';
      try {
        full = new URL(rawHref, location.origin).toString();
      } catch {
        continue;
      }
      const sc = extractShortcode(full);
      if (!sc || sc.isHighlight || seen.has(sc.shortcode)) continue;
      if (filterMode === 'reels' && !sc.isReel) continue;
      if (filterMode === 'photos' && sc.isReel) continue;
      seen.add(sc.shortcode);
      if (skipKnown && knownShortcodes.has(sc.shortcode)) {
        skippedKnown += 1;
        continue;
      }
      outLinks.push(
        'https://www.instagram.com/' + (sc.isReel ? 'reel' : 'p') + '/' + sc.shortcode + '/'
      );
      added += 1;
    }
    return { added, skippedKnown };
  }

  async function collectLinksAutoScroll(opts) {
    const options = opts || {};
    const cap = Math.min(500, Math.max(20, Number(options.maxLinks) || 200));
    const filterMode = options.filterMode || 'all';
    const skipKnown = Boolean(options.skipKnown);
    const seen = new Set();
    const links = [];
    collectCancelled = false;
    touchPausedCollect = false;

    let skippedTotal = grabVisiblePostLinks(seen, links, filterMode, skipKnown).skippedKnown;
    let idlePasses = 0;
    const prevScrollY = window.scrollY;

    const onTouchStop = () => {
      touchPausedCollect = true;
    };
    window.addEventListener('touchmove', onTouchStop, { passive: true, once: true });

    try {
      while (links.length < cap && idlePasses < 3 && !collectCancelled && !touchPausedCollect) {
        try {
          chrome.runtime.sendMessage({
            type: 'collect_progress_from_ig',
            count: links.length,
            skippedKnown: skippedTotal,
            collectionHint: detectCollectionHintFromUrl(),
          }).catch(() => {});
        } catch (_) {}

        window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        await new Promise(r => setTimeout(r, 900));
        const step = grabVisiblePostLinks(seen, links, filterMode, skipKnown);
        skippedTotal += step.skippedKnown;
        if (step.added === 0) {
          idlePasses += 1;
        } else {
          idlePasses = 0;
        }
      }
    } finally {
      window.removeEventListener('touchmove', onTouchStop);
      window.scrollTo({ top: prevScrollY, behavior: 'auto' });
    }

    return {
      ok: true,
      links: links.slice(0, cap),
      skippedKnown: skippedTotal,
      collectionHint: detectCollectionHintFromUrl(),
      stoppedByTouch: touchPausedCollect,
      cancelled: collectCancelled,
    };
  }

  function applyFloatingPosition(wrap) {
    const pos = settings.floatingPosition || 'bottom-right';
    const safeBottom = 'calc(18px + env(safe-area-inset-bottom, 0px))';
    wrap.style.top = '';
    wrap.style.bottom = '';
    wrap.style.left = '';
    wrap.style.right = '';
    if (pos === 'bottom-left') {
      wrap.style.left = '16px';
      wrap.style.bottom = safeBottom;
    } else if (pos === 'top-right') {
      wrap.style.right = '16px';
      wrap.style.top = '72px';
    } else {
      wrap.style.right = '16px';
      wrap.style.bottom = safeBottom;
    }
  }

  function removeFloatingButton() {
    const existing = document.getElementById(FLOAT_WRAP_ID);
    if (existing) existing.remove();
  }

  async function triggerQuickSave(btn, collectionHint) {
    if (saveBusy) return;
    saveBusy = true;
    const prevText = btn.textContent;
    btn.textContent = 'Saving…';
    btn.style.opacity = '0.85';
    try {
      const res = await captureCurrentPost({
        includeDataUrls: true,
        walkCarousels: true,
        collectionHint,
      });
      if (!res || !res.ok || !res.post) {
        btn.textContent = 'Try again';
        setTimeout(() => { btn.textContent = prevText; }, 1800);
        return;
      }
      const sent = await chrome.runtime.sendMessage({ type: 'popup_send_post', post: res.post });
      knownShortcodes.add(res.post.shortcode);
      if (sent && sent.ok) {
        btn.textContent = 'Saved ✓';
      } else {
        await navigator.clipboard.writeText(JSON.stringify({ version: 1, items: [res.post] }));
        btn.textContent = 'Copied JSON ✓';
      }
      setTimeout(() => {
        btn.textContent = 'In Library ✓';
      }, 2200);
    } catch {
      btn.textContent = 'Save failed';
      setTimeout(() => { btn.textContent = prevText; }, 1800);
    } finally {
      saveBusy = false;
      btn.style.opacity = '1';
    }
  }

  function toggleCollectionPicker(wrap, btn) {
    const existing = document.getElementById(FLOAT_PICKER_ID);
    if (existing) {
      existing.remove();
      return;
    }
    const picker = document.createElement('div');
    picker.id = FLOAT_PICKER_ID;
    picker.style.cssText = [
      'display:flex',
      'flex-direction:column',
      'gap:4px',
      'background:#1a1a1a',
      'color:#fff',
      'border:1px solid rgba(255,255,255,0.16)',
      'border-radius:10px',
      'padding:6px',
      'min-width:170px',
      'max-height:220px',
      'overflow-y:auto',
      'box-shadow:0 8px 24px rgba(0,0,0,0.35)',
    ].join(';');

    const title = document.createElement('div');
    title.textContent = 'Save to collection';
    title.style.cssText = 'font-size:11px;font-weight:700;opacity:0.7;padding:2px 6px;';
    picker.appendChild(title);

    const choices = ['(No collection)', ...collectionNames.slice(0, 15)];
    for (const label of choices) {
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = label;
      item.style.cssText = [
        'text-align:left',
        'background:transparent',
        'border:none',
        'color:#fff',
        'font-size:12px',
        'font-weight:600',
        'padding:6px 8px',
        'border-radius:6px',
        'cursor:pointer',
      ].join(';');
      item.addEventListener('click', () => {
        picker.remove();
        triggerQuickSave(btn, label === '(No collection)' ? undefined : label);
      });
      picker.appendChild(item);
    }

    wrap.insertBefore(picker, wrap.firstChild);
  }

  function ensureFloatingButton() {
    const sc = extractShortcode(location.href);
    if (!settings.showFloatingButton || !sc) {
      removeFloatingButton();
      return;
    }

    const alreadySaved = knownShortcodes.has(sc.shortcode);
    const existingWrap = document.getElementById(FLOAT_WRAP_ID);
    if (existingWrap) {
      applyFloatingPosition(existingWrap);
      const existingBtn = document.getElementById(FLOAT_BTN_ID);
      if (existingBtn && !saveBusy) {
        existingBtn.textContent = alreadySaved ? 'In Library ✓' : 'Save to InstaSorter';
      }
      return;
    }

    const wrap = document.createElement('div');
    wrap.id = FLOAT_WRAP_ID;
    wrap.style.cssText = [
      'position:fixed',
      'z-index:2147483640',
      'display:flex',
      'flex-direction:column',
      'align-items:flex-end',
      'gap:6px',
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
    ].join(';');
    applyFloatingPosition(wrap);

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:4px;';

    const btn = document.createElement('button');
    btn.id = FLOAT_BTN_ID;
    btn.type = 'button';
    btn.textContent = alreadySaved ? 'In Library ✓' : 'Save to InstaSorter';
    btn.setAttribute('aria-label', 'Save this Instagram post to InstaSorter');
    btn.style.cssText = [
      'appearance:none',
      'border:none',
      'border-radius:10px',
      isMobileUa ? 'padding:12px 15px' : 'padding:9px 13px',
      isMobileUa ? 'font-size:13.5px' : 'font-size:12.5px',
      'font-weight:700',
      'color:#fff',
      'background:linear-gradient(135deg,#f58529,#dd2a7b,#8134af)',
      'box-shadow:0 6px 20px rgba(0,0,0,0.28)',
      'cursor:pointer',
    ].join(';');
    btn.addEventListener('click', () => triggerQuickSave(btn, detectCollectionHintFromUrl()));
    row.appendChild(btn);

    if (collectionNames.length > 0) {
      const dropBtn = document.createElement('button');
      dropBtn.type = 'button';
      dropBtn.textContent = '▾';
      dropBtn.setAttribute('aria-label', 'Pick a collection');
      dropBtn.style.cssText = [
        'appearance:none',
        'border:none',
        'border-radius:10px',
        isMobileUa ? 'padding:12px 10px' : 'padding:9px 9px',
        'font-size:12px',
        'font-weight:700',
        'color:#fff',
        'background:#262626',
        'box-shadow:0 6px 20px rgba(0,0,0,0.25)',
        'cursor:pointer',
      ].join(';');
      dropBtn.addEventListener('click', () => toggleCollectionPicker(wrap, btn));
      row.appendChild(dropBtn);
    }

    wrap.appendChild(row);
    document.body.appendChild(wrap);
  }

  // Passive "Save while scrolling" listener for Instagram's native Save bookmark button
  document.addEventListener(
    'click',
    event => {
      if (!settings.passiveSaveCapture) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const svgSave = target.closest('svg[aria-label="Save"], button[aria-label="Save"]');
      if (!svgSave) return;
      const sc = extractShortcode(location.href);
      if (!sc) return;
      setTimeout(() => {
        captureCurrentPost({ includeDataUrls: true, walkCarousels: false })
          .then(res => {
            if (res && res.ok && res.post) {
              chrome.runtime.sendMessage({ type: 'popup_send_post', post: res.post }).catch(() => {});
            }
          })
          .catch(() => {});
      }, 600);
    },
    true
  );

  function loadState() {
    try {
      chrome.storage.local.get(
        {
          helperSettings: null,
          showFloatingButton: true,
          knownShortcodes: [],
          collectionNames: [],
        },
        res => {
          if (res.helperSettings && typeof res.helperSettings === 'object') {
            settings = Object.assign({}, settings, res.helperSettings);
          } else {
            settings.showFloatingButton = res.showFloatingButton !== false;
          }
          if (Array.isArray(res.knownShortcodes)) {
            knownShortcodes = new Set(res.knownShortcodes);
          }
          if (Array.isArray(res.collectionNames)) {
            collectionNames = res.collectionNames;
          }
          ensureFloatingButton();
        }
      );
      chrome.storage.onChanged.addListener(changes => {
        if (changes.helperSettings?.newValue) {
          settings = Object.assign({}, settings, changes.helperSettings.newValue);
        }
        if (changes.showFloatingButton) {
          settings.showFloatingButton = changes.showFloatingButton.newValue !== false;
        }
        if (changes.knownShortcodes?.newValue) {
          knownShortcodes = new Set(changes.knownShortcodes.newValue);
        }
        if (changes.collectionNames?.newValue) {
          collectionNames = changes.collectionNames.newValue;
        }
        ensureFloatingButton();
      });
    } catch {
      ensureFloatingButton();
    }
  }

  loadState();

  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      ensureFloatingButton();
    }
  }, 750);

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'ig_capture_post') {
      captureCurrentPost(msg.options || {
        includeDataUrls: msg.includeDataUrls !== false,
        walkCarousels: Boolean(msg.walkCarousels),
      })
        .then(sendResponse)
        .catch(() => sendResponse({ ok: false, reason: 'error', error: 'Capture failed on this page.' }));
      return true;
    }
    if (msg.type === 'ig_fetch_post_fast' && typeof msg.url === 'string') {
      fetchPostViaLoggedInSession(msg.url, msg.options || {})
        .then(sendResponse)
        .catch(() => sendResponse({ ok: false, reason: 'needs_tab', error: 'Fast fetch failed.' }));
      return true;
    }
    if (msg.type === 'ig_grab_links') {
      const seen = new Set();
      const links = [];
      grabVisiblePostLinks(seen, links, msg.filterMode || 'all', Boolean(msg.skipKnown));
      sendResponse({ ok: true, links, collectionHint: detectCollectionHintFromUrl() });
      return false;
    }
    if (msg.type === 'ig_collect_links_autoscroll') {
      collectLinksAutoScroll(msg.options || { maxLinks: msg.maxLinks || 200 })
        .then(sendResponse)
        .catch(() => sendResponse({ ok: false, links: [] }));
      return true;
    }
    if (msg.type === 'ig_cancel_collect') {
      collectCancelled = true;
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });
})();
`;
}
