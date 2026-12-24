// Pixiv ajax client for finding shinagaki (お品書き) artworks from user profile or direct artwork URLs
import { sleep, jitter } from './constants.js';
import { extractPixivUserId, extractPixivArtworkId, scoreShinagakiCandidate } from './scoring.js';

async function fetchPixivJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      credentials: 'include',
      headers: {
        Accept: 'application/json'
      },
      signal: controller.signal
    });
    if (res.status === 429) {
      const err = new Error('pixiv 요청 제한(429)이 감지되었습니다.');
      err.code = 'RATE_LIMIT';
      throw err;
    }
    if (!res.ok) {
      const err = new Error(`pixiv HTTP ${res.status}`);
      err.code = `HTTP_${res.status}`;
      throw err;
    }
    const json = await res.json();
    if (json.error) {
      throw new Error(json.message || 'pixiv API error');
    }
    return json.body;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Inspect a booth's pixiv links (user profile and/or direct artwork links).
 * Returns { images: [], status: 'found'|'candidate'|'missing'|'error', detail: string }
 */
export async function collectFromPixiv(booth, settings, onLog = () => {}) {
  const pixivLinks = booth.links?.pixiv || [];
  if (pixivLinks.length === 0) {
    return { images: [], status: 'skipped', detail: 'pixiv 링크 없음' };
  }

  const opts = settings.pixiv || {};
  const maxRecent = opts.maxRecentWorks ?? 10;
  const maxPages = opts.maxPagesPerWork ?? 4;
  const minScore = opts.minScore ?? 4;
  const delayMs = opts.delayMs ?? 750;
  const recencyDays = opts.recencyDays ?? 60;
  const preferOriginal = Boolean(opts.preferOriginal);

  const artworkIds = new Set();
  const userIds = new Set();

  for (const url of pixivLinks) {
    const aid = extractPixivArtworkId(url);
    if (aid) artworkIds.add(aid);
    const uid = extractPixivUserId(url);
    if (uid) userIds.add(uid);
  }

  // Pull recent illust IDs from each linked user profile
  for (const uid of userIds) {
    try {
      const profile = await fetchPixivJson(`https://www.pixiv.net/ajax/user/${uid}/profile/all`);
      const illustObj = profile?.illusts || {};
      const mangaObj = profile?.manga || {};
      const ids = [...Object.keys(illustObj), ...Object.keys(mangaObj)]
        .filter((id) => /^\d+$/.test(id))
        .sort((a, b) => Number(b) - Number(a))
        .slice(0, maxRecent);
      for (const id of ids) artworkIds.add(id);
      await sleep(jitter(delayMs));
    } catch (err) {
      if (err.code === 'RATE_LIMIT') throw err;
      onLog('warn', `[pixiv] 프로필 조회 실패 (${booth.circleName}, uid=${uid}): ${err.message}`, booth.id);
    }
  }

  const sortedIds = [...artworkIds].sort((a, b) => Number(b) - Number(a)).slice(0, maxRecent + 4);
  if (sortedIds.length === 0) {
    return { images: [], status: 'missing', detail: '조회 가능한 pixiv 작품 없음' };
  }

  const candidates = [];
  for (const aid of sortedIds) {
    try {
      const detail = await fetchPixivJson(`https://www.pixiv.net/ajax/illust/${aid}`);
      const tags = (detail?.tags?.tags || []).map((t) => t.tag).filter(Boolean);
      const plainDesc = stripHtml(detail?.description || '');
      const text = `${detail?.title || ''} ${plainDesc}`;
      const postedAt = detail?.uploadDate || detail?.createDate || null;
      const pageCount = Number(detail?.pageCount || 1);

      const evalResult = scoreShinagakiCandidate({
        text,
        tags,
        eventCode: settings.eventCode,
        space: booth.space,
        circleName: booth.circleName,
        pageCount,
        postedAt,
        recencyDays,
        source: 'pixiv'
      });

      if (evalResult.score >= minScore) {
        candidates.push({
          aid,
          title: detail?.title || '',
          description: plainDesc.slice(0, 240),
          postedAt,
          pageCount,
          isR18: Boolean(detail?.xRestrict && detail.xRestrict > 0),
          score: evalResult.score,
          confidence: evalResult.confidence,
          reasons: evalResult.reasons,
          defaultUrl: preferOriginal
            ? detail?.urls?.original || detail?.urls?.regular
            : detail?.urls?.regular || detail?.urls?.original,
          thumbUrl: detail?.urls?.small || detail?.urls?.thumb || detail?.urls?.regular
        });
      }
      await sleep(jitter(delayMs));
    } catch (err) {
      if (err.code === 'RATE_LIMIT') throw err;
      onLog('warn', `[pixiv] 작품 조회 실패 (id=${aid}): ${err.message}`, booth.id);
    }
  }

  if (candidates.length === 0) {
    return { images: [], status: 'missing', detail: `최근 ${sortedIds.length}개 작품 중 시나가키 후보 없음` };
  }

  // Sort best match first, fetch pages for top 2 matching works
  candidates.sort((a, b) => b.score - a.score);
  const topWorks = candidates.slice(0, 2);
  const images = [];

  for (const work of topWorks) {
    let pageUrls = [];
    if (work.pageCount > 1) {
      try {
        const pages = await fetchPixivJson(`https://www.pixiv.net/ajax/illust/${work.aid}/pages`);
        if (Array.isArray(pages)) {
          pageUrls = pages.slice(0, maxPages).map((p) => ({
            url: preferOriginal ? p?.urls?.original || p?.urls?.regular : p?.urls?.regular || p?.urls?.original,
            thumbUrl: p?.urls?.small || p?.urls?.thumb_mini || p?.urls?.regular
          }));
        }
        await sleep(jitter(delayMs));
      } catch (err) {
        if (err.code === 'RATE_LIMIT') throw err;
        onLog('warn', `[pixiv] 멀티페이지 조회 실패 (id=${work.aid}): ${err.message}`, booth.id);
      }
    }

    if (pageUrls.length === 0 && work.defaultUrl) {
      pageUrls.push({ url: work.defaultUrl, thumbUrl: work.thumbUrl });
    }

    pageUrls.forEach((p, idx) => {
      if (!p.url) return;
      const isExplicitShinagaki = /お品書き|おしながき|品書き|しながき|頒布物一覧|頒布リスト|oshinagaki|shinagaki|시나가키|품목표|가격표/i.test(
        `${work.title || ''}`
      );
      images.push({
        url: p.url,
        thumbUrl: p.thumbUrl || p.url,
        source: 'pixiv',
        sourceUrl: `https://www.pixiv.net/artworks/${work.aid}`,
        title: pageUrls.length > 1 ? `${work.title} (${idx + 1}/${pageUrls.length})` : work.title,
        caption: work.description,
        postedAt: work.postedAt,
        score: work.score,
        confidence: isExplicitShinagaki ? 'high' : work.confidence,
        reasons: work.reasons,
        isR18: work.isR18,
        // Only auto-approve when the title explicitly says お品書き/品書き/etc.; otherwise wait for user click
        approved: isExplicitShinagaki
      });
    });
  }

  const bestConf = images.some((i) => i.confidence === 'high') ? 'found' : 'candidate';
  return {
    images,
    status: bestConf,
    detail: `pixiv ${topWorks.length}건 / 이미지 ${images.length}장 확보 (최고점 ${topWorks[0].score})`
  };
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}
