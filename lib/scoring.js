// Scoring heuristics, URL extractors, space sorting, and CSV/text import parsing
import { SHINAGAKI_KEYWORDS, DAY_ORDER } from './constants.js';
import { normalizeDayLabel } from './storage.js';

/**
 * Score a post/artwork/image description to determine likelihood of being お品書き (shinagaki).
 * Returns { score, reasons[], confidence: 'high'|'medium'|'low' }
 */
export function scoreShinagakiCandidate({
  text = '',
  tags = [],
  eventCode = '',
  space = '',
  circleName = '',
  pageCount = 1,
  postedAt = null,
  recencyDays = 60,
  source = ''
}) {
  const combined = [text, ...(tags || [])].join(' ').toLowerCase();
  let score = 0;
  const reasons = [];

  for (const kw of SHINAGAKI_KEYWORDS.strong) {
    if (combined.includes(kw.toLowerCase())) {
      score += 5;
      reasons.push(`핵심키워드:${kw}`);
    }
  }

  let mediumHits = 0;
  for (const kw of SHINAGAKI_KEYWORDS.medium) {
    if (combined.includes(kw.toLowerCase())) {
      mediumHits++;
      if (mediumHits <= 4) {
        score += 2;
        reasons.push(`관련:${kw}`);
      }
    }
  }

  let priceHits = 0;
  for (const kw of SHINAGAKI_KEYWORDS.priceHints) {
    if (combined.includes(kw.toLowerCase())) {
      priceHits++;
      if (priceHits <= 2) {
        score += 1.5;
        reasons.push(`가격힌트:${kw}`);
      }
    }
  }

  // Event code match (e.g. C107, C106, #C107)
  if (eventCode && eventCode.trim()) {
    const code = eventCode.trim().toLowerCase();
    if (combined.includes(code)) {
      score += 4;
      reasons.push(`행사코드:${eventCode}`);
    }
  } else if (/\bc10\d\b|\bc11\d\b/i.test(combined)) {
    score += 3;
    reasons.push('행사코드감지');
  }

  // Space number match (e.g. 東ア-01a -> 東ア01a)
  const normSpace = String(space || '')
    .replace(/[\s\-−ー–—]/g, '')
    .toLowerCase();
  const normCombined = combined.replace(/[\s\-−ー–—]/g, '');
  if (normSpace.length >= 3 && normCombined.includes(normSpace)) {
    score += 4;
    reasons.push(`부스위치일치:${space}`);
  } else if (/[東西南北][1-8]?\s*[ぁ-んァ-ンa-zA-Zあ-ん]\s*-?\s*\d{1,2}\s*[abAB]?/.test(text)) {
    score += 2;
    reasons.push('부스위치패턴');
  }

  if (circleName && circleName.length >= 2 && combined.includes(circleName.toLowerCase())) {
    score += 1;
    reasons.push('서클명일치');
  }

  // Multi-page posts are common for お品書き + sample sheets
  if (pageCount >= 2 && score >= 2) {
    score += 1;
    reasons.push(`멀티페이지(${pageCount})`);
  }

  // Source hint from circle.ms announcement section
  if (source === 'circle.ms-announcement') {
    score += 4;
    reasons.push('circle.ms공지이미지');
  }

  // Recency check
  if (postedAt) {
    const ts = typeof postedAt === 'number' ? postedAt : Date.parse(postedAt);
    if (!Number.isNaN(ts)) {
      const ageDays = (Date.now() - ts) / (1000 * 60 * 60 * 24);
      if (ageDays <= recencyDays && ageDays >= -7) {
        score += 2;
        reasons.push(`최근게시(${Math.max(0, Math.round(ageDays))}일전)`);
      } else if (ageDays > 240) {
        // Older than 8 months — likely previous Comiket
        score -= 4;
        reasons.push(`오래됨(${Math.round(ageDays)}일전)`);
      }
    }
  }

  // Negative hints (reduce noise if not strongly marked as shinagaki)
  if (score < 6) {
    for (const kw of SHINAGAKI_KEYWORDS.negative) {
      if (combined.includes(kw.toLowerCase())) {
        score -= 2;
        reasons.push(`감점:${kw}`);
      }
    }
  }

  let confidence = 'low';
  if (score >= 8) confidence = 'high';
  else if (score >= 4) confidence = 'medium';

  return { score: Math.round(score * 10) / 10, reasons, confidence };
}

export function extractPixivUserId(url) {
  const s = String(url || '');
  let m = s.match(/pixiv\.net\/(?:en\/)?users\/(\d+)/i);
  if (m) return m[1];
  m = s.match(/pixiv\.net\/member(?:_illust)?\.php\?.*?\bid=(\d+)/i);
  if (m) return m[1];
  return null;
}

export function extractPixivArtworkId(url) {
  const m = String(url || '').match(/pixiv\.net\/(?:en\/)?artworks\/(\d+)/i);
  return m ? m[1] : null;
}

export function extractXHandle(urlOrHandle) {
  const s = String(urlOrHandle || '').trim();
  if (!s) return null;
  if (/^@[A-Za-z0-9_]{1,15}$/.test(s)) return s.slice(1);
  const m = s.match(/(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})(?:\/|\?|#|$)/i);
  if (!m) return null;
  const handle = m[1];
  const reserved = new Set([
    'home',
    'explore',
    'notifications',
    'messages',
    'search',
    'settings',
    'i',
    'intent',
    'share',
    'hashtag',
    'compose',
    'login',
    'signup',
    'tos',
    'privacy',
    'about',
    'account'
  ]);
  if (reserved.has(handle.toLowerCase())) return null;
  return handle;
}

export function extractCircleMsId(url) {
  const m = String(url || '').match(/\/Circle\/(\d+)/i);
  return m ? m[1] : null;
}

/**
 * Sort comparator for spaces (Day -> Hall -> Block -> Number -> a/b)
 */
export function compareBoothsBySpace(a, b) {
  const da = DAY_ORDER.indexOf(a.day || '미분류');
  const db = DAY_ORDER.indexOf(b.day || '미분류');
  const dayDiff = (da === -1 ? 99 : da) - (db === -1 ? 99 : db);
  if (dayDiff !== 0) return dayDiff;

  const hallOrder = (s) => {
    if (/東|동/.test(s)) return 1;
    if (/西|서/.test(s)) return 2;
    if (/南|남/.test(s)) return 3;
    return 9;
  };
  const ha = hallOrder(`${a.hall || ''} ${a.space || ''}`);
  const hb = hallOrder(`${b.hall || ''} ${b.space || ''}`);
  if (ha !== hb) return ha - hb;

  return String(a.space || a.circleName || '').localeCompare(
    String(b.space || b.circleName || ''),
    'ja',
    { numeric: true }
  );
}

/**
 * Parse imported CSV (circle.ms Gold CSV, Shift-JIS or UTF-8) or plain URL/text lines.
 * Returns array of booth summary objects ready for mergeBoothRecord.
 */
export function parseImportedText(text, fallbackOrigin = 'https://webcatalog.circle.ms') {
  const cleaned = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];

  const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const results = [];

  // Mode 1: Pure circle.ms URL list
  if (lines.every((l) => /^https?:\/\/.*circle\.ms/i.test(l))) {
    for (const url of lines) {
      const cid = extractCircleMsId(url);
      if (cid) {
        results.push({
          id: cid,
          circleUrl: url,
          circleName: `부스 ${cid}`
        });
      }
    }
    return results;
  }

  // Mode 2: CSV (supports quoted cells)
  const rows = lines.map(parseCsvLine);
  const firstRow = rows[0] || [];
  const hasHeader = firstRow.some((cell) =>
    /circle|サークル|name|space|スペース|day|曜日|url|twitter|x|pixiv|일차|위치|서클/i.test(cell)
  );

  // Check if it looks like circle.ms official WebCatalog CSV (starts with "Header" or "Circle")
  if (rows.some((r) => r[0] === 'Circle' || r[0] === 'Header')) {
    for (const r of rows) {
      if (r[0] !== 'Circle') continue;
      // Typical circle.ms CSV columns:
      // Circle, serial, color, page, cutIdx, day(曜), hall, block, space, genre, circleName, kana, author, book, url, mail, comment, ...
      const colorTag = r[2] || '';
      const dayRaw = r[5] || '';
      const hall = r[6] || '';
      const block = r[7] || '';
      const spaceNum = r[8] || '';
      const genre = r[9] || '';
      const circleName = r[10] || '';
      const authorName = r[12] || '';
      const siteUrl = r[14] || '';
      const memo = r[16] || '';
      const webcatalogId = r[1] || `${dayRaw}_${hall}${block}${spaceNum}_${circleName}`;
      const maybeCircleUrl = r.find((c) => /circle\.ms\/Circle\/\d+/i.test(c || '')) || '';
      const xLinks = r.filter((c) => /(?:x|twitter)\.com\//i.test(c || ''));
      const pixivLinks = r.filter((c) => /pixiv\.net\//i.test(c || ''));
      const otherLinks = [];
      if (siteUrl && /^https?:\/\//i.test(siteUrl) && !/twitter\.com|x\.com|pixiv\.net/i.test(siteUrl)) {
        otherLinks.push(siteUrl);
      }

      results.push({
        id: extractCircleMsId(maybeCircleUrl) || `csv_${safeId(webcatalogId)}`,
        circleUrl: maybeCircleUrl || '',
        circleName: circleName || `부스 ${spaceNum}`,
        authorName,
        day: normalizeDayLabel(dayRaw),
        dayRaw,
        hall,
        space: `${hall}${block}${spaceNum ? '-' + spaceNum : ''}`.trim(),
        genre,
        colorTag,
        memo,
        links: { x: xLinks, pixiv: pixivLinks, other: otherLinks }
      });
    }
    if (results.length > 0) return results;
  }

  // Mode 3: Generic CSV / TSV with headers or simple columns
  if (hasHeader) {
    const header = firstRow.map((h) => h.trim().toLowerCase());
    const findIdx = (re) => header.findIndex((h) => re.test(h));
    const idxId = findIdx(/^(id|circle_?id|번호)$/);
    const idxUrl = findIdx(/circle.*url|^url$|링크|주소/);
    const idxName = findIdx(/circle|サークル|서클|부스명|name/);
    const idxAuthor = findIdx(/author|pen|作家|著者|작가/);
    const idxDay = findIdx(/day|曜日|일차/);
    const idxSpace = findIdx(/space|スペース|위치|부스/);
    const idxHall = findIdx(/hall|ホール|관/);
    const idxColor = findIdx(/color|色|색/);
    const idxX = findIdx(/^x$|twitter|트위터/);
    const idxPixiv = findIdx(/pixiv|픽시브/);
    const idxMemo = findIdx(/memo|comment|メモ|메모/);

    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length === 0) continue;
      const circleUrl = idxUrl >= 0 ? (r[idxUrl] || '').trim() : '';
      const rawX = idxX >= 0 ? (r[idxX] || '').trim() : '';
      const handle = extractXHandle(rawX);
      const xUrl = handle ? `https://x.com/${handle}` : /^https?:\/\//i.test(rawX) ? rawX : '';
      const pixivUrl = idxPixiv >= 0 ? (r[idxPixiv] || '').trim() : '';
      const circleName = idxName >= 0 ? (r[idxName] || '').trim() : '';
      const space = idxSpace >= 0 ? (r[idxSpace] || '').trim() : '';
      const id =
        (idxId >= 0 ? (r[idxId] || '').trim() : '') ||
        extractCircleMsId(circleUrl) ||
        `imp_${safeId(`${circleName}_${space}_${i}`)}`;
      if (!circleName && !circleUrl && !space) continue;
      results.push({
        id,
        circleUrl: circleUrl && /^https?:\/\//i.test(circleUrl) ? circleUrl : extractCircleMsId(id) ? `${fallbackOrigin}/Circle/${id}` : '',
        circleName: circleName || `부스 ${id}`,
        authorName: idxAuthor >= 0 ? (r[idxAuthor] || '').trim() : '',
        day: idxDay >= 0 ? normalizeDayLabel(r[idxDay]) : '미분류',
        dayRaw: idxDay >= 0 ? (r[idxDay] || '').trim() : '',
        hall: idxHall >= 0 ? (r[idxHall] || '').trim() : '',
        space,
        colorTag: idxColor >= 0 ? (r[idxColor] || '').trim() : '',
        memo: idxMemo >= 0 ? (r[idxMemo] || '').trim() : '',
        links: {
          x: xUrl ? [xUrl] : [],
          pixiv: pixivUrl ? [pixivUrl] : [],
          other: []
        }
      });
    }
    return results;
  }

  // Mode 4: Simple loose lines (e.g. "1일차, 東ア-01a, 서클명, https://x.com/foo")
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const joined = r.join(' ');
    const circleUrlMatch = joined.match(/https?:\/\/[^\s,]*circle\.ms\/Circle\/\d+[^\s,]*/i);
    const xMatches = joined.match(/https?:\/\/(?:x|twitter)\.com\/[A-Za-z0-9_]+/gi) || [];
    const pixivMatches = joined.match(/https?:\/\/(?:www\.)?pixiv\.net\/[^\s,]+/gi) || [];
    const id = circleUrlMatch ? extractCircleMsId(circleUrlMatch[0]) : `line_${safeId(joined.slice(0, 40))}_${i}`;
    results.push({
      id,
      circleUrl: circleUrlMatch ? circleUrlMatch[0] : '',
      circleName: r[2] || r[0] || `부스 ${id}`,
      day: normalizeDayLabel(r[0] || ''),
      dayRaw: r[0] || '',
      space: r[1] || '',
      links: { x: xMatches, pixiv: pixivMatches, other: [] }
    });
  }
  return results;
}

function parseCsvLine(line) {
  const delim = line.includes('\t') && !line.includes(',') ? '\t' : ',';
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function safeId(str) {
  return String(str || '')
    .replace(/[^a-zA-Z0-9가-힣ぁ-んァ-ン一-龥]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}
