// Offscreen DOMParser worker for parsing fetched circle.ms HTML strings cleanly in MV3
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return;

  try {
    if (msg.type === 'PARSE_CIRCLE_DETAIL_HTML') {
      const parser = new DOMParser();
      const doc = parser.parseFromString(msg.html || '', 'text/html');
      sendResponse({ ok: true, data: parseCircleDetail(doc, msg.baseUrl || 'https://webcatalog.circle.ms/') });
      return;
    }
    if (msg.type === 'PARSE_FAVORITES_HTML') {
      const parser = new DOMParser();
      const doc = parser.parseFromString(msg.html || '', 'text/html');
      sendResponse({ ok: true, data: parseFavorites(doc, msg.baseUrl || 'https://webcatalog.circle.ms/') });
      return;
    }
  } catch (err) {
    sendResponse({ ok: false, error: err.message });
  }
});

function absUrl(raw, baseUrl) {
  if (!raw) return '';
  try {
    return new URL(raw, baseUrl).href;
  } catch {
    return '';
  }
}

function cleanText(el) {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim();
}

function normalizeHalfWidth(str) {
  return String(str || '')
    .replace(/\u3000/g, ' ')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[－−―–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDay(text) {
  const s = normalizeHalfWidth(text);
  if (!s) return '';
  const m = s.match(/([1-4])\s*(?:日目|일차)/);
  if (m) return `${m[1]}일차`;
  const dayM = s.match(/\bDay\s*[-_]?\s*([1-4])\b/i);
  if (dayM) return `${dayM[1]}일차`;
  const stripped = s.replace(/[(（][月火水木金土日][)）]\s*[～〜~–-]\s*[^)）]*[(（][月火水木金土日][)）]/g, ' ');
  if (/(?:^|[\s(（\[【/・])土(?:曜(?:日)?)?(?:$|[\s)）\]】/・]|[東西南北](?!京))/.test(stripped)) return '1일차';
  if (/(?:^|[\s(（\[【/・])日(?:曜(?:日)?)?(?:$|[\s)）\]】/・]|[東西南北](?!京))/.test(stripped)) return '2일차';
  if (/(?:^|[\s(（\[【/・])月(?:曜(?:日)?)?(?:$|[\s)）\]】/・]|[東西南北](?!京))/.test(stripped)) return '3일차';
  const wd = stripped.match(/(?:^|[\s(（\[【/・])([火水木])(?:曜(?:日)?)?(?:$|[\s)）\]】/・]|[東西南北](?!京))/);
  if (wd) return { 火: '1일차', 水: '2일차', 木: '3일차' }[wd[1]];
  return '';
}

function extractSpace(text) {
  const s = normalizeHalfWidth(text);
  if (!s) return '';
  const re = /([東西南北][1-8]?)\s*(?:ホール|地区|館|ブース|[:：/・|])?\s*(?:(?:ホール|地区|館|[:：/・|])\s*)?([ぁ-んァ-ン一-龥a-zA-Z]{1,2})\s*[-ー・\s]?\s*(\d{1,2})\s*([abAB]{1,2})?(?![0-9月日時分秒円年階件]|ページ)/g;
  const blockWords = /^(?:日目|曜日|月|日|年|時|円|階|番|号|ホール|地区|京|日本|海|口|館|線|駅|東|西|南|北)$/;
  for (const m of s.matchAll(re)) {
    const hall = m[1] || '';
    const block = m[2] || '';
    const num = m[3] || '';
    const side = (m[4] || '').toLowerCase();
    if (!block || blockWords.test(block)) continue;
    if (/^(?:day|am|pm|id|no|to|in|on|at|of|by|c1)$/i.test(block)) continue;
    const paddedNum = num.length === 1 ? `0${num}` : num;
    const sep = /\d$/.test(hall) && /^[A-Za-zぁ-んァ-ン一-龥]/.test(block) ? ' ' : '';
    return `${hall}${sep}${block}-${paddedNum}${side}`;
  }
  return '';
}

function extractCircleIdFromUrl(urlStr, baseUrl) {
  if (!urlStr) return '';
  try {
    const u = new URL(urlStr, baseUrl);
    const pathMatch = u.pathname.match(/\/(?:circle|circles)(?:\/(?:detail|view|info|show))?\/([A-Za-z0-9_-]+)/i);
    if (pathMatch) {
      const cand = pathMatch[1];
      const reserved = new Set([
        'search', 'list', 'favorite', 'favorites', 'edit', 'new', 'top',
        'index', 'map', 'sample', 'cut', 'login', 'logout', 'help', 'about',
        'genre', 'block', 'day', 'hall', 'webcatalog', 'detail', 'view', 'info'
      ]);
      if (!reserved.has(cand.toLowerCase())) return cand;
    }
    if (/circle/i.test(u.pathname + u.search)) {
      for (const key of ['circleId', 'circle_id', 'cid', 'webcatalogId', 'id']) {
        const val = u.searchParams.get(key);
        if (val && /^[A-Za-z0-9_-]{2,}$/.test(val)) return val;
      }
    }
  } catch {
    // ignore
  }
  return '';
}

function extractColorTag(el) {
  if (!el) return '';
  const cls = el.className || '';
  const html = el.outerHTML || '';
  const m =
    String(cls).match(/(?:fav(?:orite)?[-_]?color|circle[-_]?color|color)[-_]?([1-9])\b/i) ||
    html.match(/data-(?:favorite-)?color=["']([1-9])["']/i);
  return m ? m[1] : '';
}

function normalizePageUrl(raw, baseUrl) {
  if (!raw || /^\s*(?:javascript:|mailto:|tel:|#)/i.test(raw)) return '';
  try {
    const u = new URL(raw, baseUrl);
    u.hash = '';
    return u.href;
  } catch {
    return '';
  }
}

function isNextControlElement(el) {
  if (!el) return false;
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
  const cls = String(el.className || '');
  const parentCls = String(el.parentElement?.className || '');
  if (/\bdisabled\b/i.test(cls) || /\bdisabled\b/i.test(parentCls)) return false;

  const text = cleanText(el);
  const rel = (el.getAttribute('rel') || '').toLowerCase();
  const aria = (el.getAttribute('aria-label') || '').toLowerCase();
  const title = (el.getAttribute('title') || '').toLowerCase();

  if (/前へ|前頁|前の|prev|previous|最初|first|最後|last|«|‹/i.test(text + ' ' + rel + ' ' + aria + ' ' + title)) {
    if (!/次|next|›|»/i.test(text + ' ' + rel + ' ' + aria)) return false;
  }
  if (/前へ|prev|previous/i.test(text) || /^«$|^‹$|^←$|^<$/.test(text)) return false;

  if (rel === 'next') return true;
  if (/\bnext\b/i.test(cls) || /\bnext\b/i.test(aria) || /次の|次へ/.test(aria + ' ' + title)) return true;
  if (/次へ|次のページ|次の\d+件|次頁|\bnext\b|^›$|^»$|^→$|^>$|^▶$/i.test(text)) return true;
  if (text.length <= 10 && /[›»→>▶]$/.test(text) && !/前|prev|back|戻る|詳細/i.test(text)) return true;
  return false;
}

function extractPageNumber(urlStr) {
  const m = String(urlStr || '').match(/(?:[?&](?:page|p|pg|offset|start|pageindex|pageno)=|\/page\/)(\d+)/i);
  return m ? Number(m[1]) : null;
}

function parseFavorites(doc, baseUrl) {
  const circleLinks = [...doc.querySelectorAll('a[href]')];
  const byId = new Map();
  const activeTabText = [...doc.querySelectorAll('.active, [aria-selected="true"], .selected, .current')]
    .map(cleanText)
    .find((t) => extractDay(t));
  const pageDefaultDay = extractDay(activeTabText || doc.title || baseUrl) || '';

  for (const a of circleLinks) {
    const href = absUrl(a.getAttribute('href'), baseUrl);
    if (/\.(?:jpe?g|png|gif|webp|svg|pdf)(?:\?|$)/i.test(href)) continue;
    const id = extractCircleIdFromUrl(href, baseUrl);
    if (!id) continue;
    const container =
      a.closest('tr, li, article, .circle-item, .favorite-item, .md-circlelist, .circle, .item, .card, [class*="circlelist"], [class*="m-circle"], [class*="md-circle"]') ||
      a.parentElement?.parentElement ||
      a.parentElement;
    const textBlock = cleanText(container || a);
    const linkText = cleanText(a);

    let dayRaw = extractDay(textBlock) || pageDefaultDay;
    if (!dayRaw && container) {
      let prev = container.closest('section, table, tbody, ul, div')?.previousElementSibling;
      let hops = 0;
      while (prev && hops < 4) {
        const d = extractDay(cleanText(prev));
        if (d) { dayRaw = d; break; }
        prev = prev.previousElementSibling;
        hops++;
      }
    }

    const space = extractSpace(textBlock);
    const hallMatch = textBlock.match(/([東西南北][1-8]?)\s*(?:ホール|地区)?/);
    const nameEl = container?.querySelector('.circlename, .circle-name, .name, h2, h3, h4, strong, .title');
    let circleName = cleanText(nameEl);
    if (!circleName && linkText && linkText.length <= 80 && !/^詳細|view|detail$/i.test(linkText)) circleName = linkText;
    if (!circleName) circleName = (a.querySelector('img')?.getAttribute('alt') || container?.querySelector('img')?.getAttribute('alt') || '').trim();

    let authorName = '';
    let memo = '';
    if (container) {
      const authorEl = container.querySelector('.author, .penname, .writer');
      if (authorEl) authorName = cleanText(authorEl);
      const memoEl = container.querySelector('.memo, .comment, .note, textarea');
      if (memoEl) memo = (memoEl.value || cleanText(memoEl)).trim();
    }

    const img = container?.querySelector('img[src*="cut"], img[src*="Circle"], img[src*="circle"], img') || a.querySelector('img');
    const circleCutUrl = img ? absUrl(img.getAttribute('data-src') || img.getAttribute('src'), baseUrl) : '';

    const xLinks = [];
    const pixivLinks = [];
    const otherLinks = [];
    if (container) {
      for (const extA of container.querySelectorAll('a[href^="http"]')) {
        const eh = extA.getAttribute('href') || '';
        if (/circle\.ms/i.test(eh)) continue;
        if (/https?:\/\/(?:www\.)?(?:x|twitter)\.com\//i.test(eh)) xLinks.push(eh);
        else if (/https?:\/\/(?:www\.)?pixiv\.net\//i.test(eh)) pixivLinks.push(eh);
        else otherLinks.push(eh);
      }
    }
    const colorTag = extractColorTag(container) || extractColorTag(a);

    const prev = byId.get(id);
    if (!prev) {
      byId.set(id, {
        id,
        circleUrl: href,
        circleName: circleName || `부스 ${id}`,
        authorName,
        day: dayRaw || '미분류',
        dayRaw: dayRaw || '',
        hall: hallMatch ? hallMatch[1] : '',
        space,
        colorTag,
        circleCutUrl,
        memo,
        links: {
          x: [...new Set(xLinks)],
          pixiv: [...new Set(pixivLinks)],
          other: [...new Set(otherLinks)]
        }
      });
    } else {
      if ((!prev.circleName || prev.circleName.startsWith('부스 ')) && circleName) prev.circleName = circleName;
      if (!prev.space && space) prev.space = space;
      if (!prev.dayRaw && dayRaw) { prev.day = dayRaw; prev.dayRaw = dayRaw; }
      if (!prev.circleCutUrl && circleCutUrl) prev.circleCutUrl = circleCutUrl;
      if (!prev.colorTag && colorTag) prev.colorTag = colorTag;
      prev.links.x = [...new Set([...prev.links.x, ...xLinks])];
      prev.links.pixiv = [...new Set([...prev.links.pixiv, ...pixivLinks])];
      prev.links.other = [...new Set([...prev.links.other, ...otherLinks])];
    }
  }

  let baseObj;
  const nextPageUrls = new Set();
  const baseNoHash = normalizePageUrl(baseUrl, baseUrl);
  try {
    baseObj = new URL(baseUrl);
  } catch {
    baseObj = null;
  }

  const pagerContainers = [
    ...doc.querySelectorAll('.pagination, .pager, .paging, .page-navi, .pagenavi, [class*="paginat"], [class*="pager"], [class*="paging"], nav')
  ];

  for (const a of doc.querySelectorAll('a[href]')) {
    const rawHref = a.getAttribute('href') || '';
    const href = normalizePageUrl(rawHref, baseUrl);
    if (!href || !href.includes('circle.ms') || href === baseNoHash) continue;
    let u;
    try { u = new URL(href); } catch { continue; }
    if (baseObj && u.origin !== baseObj.origin) continue;
    const text = cleanText(a);
    const samePath = baseObj && u.pathname.replace(/\/+$/, '') === baseObj.pathname.replace(/\/+$/, '');
    const hasPageParam = /(?:^|[?&])(?:page|p|pg|offset|start|pageindex|pageno)=\d+/i.test(u.search);
    const inPager = pagerContainers.some((p) => p.contains(a));
    const isNumericPage = /^\d{1,3}$/.test(text);

    if (isNextControlElement(a) && (samePath || hasPageParam || inPager || /favorite|circle|user/i.test(u.pathname))) {
      nextPageUrls.add(href);
    } else if (hasPageParam && (samePath || /favorite|user/i.test(u.pathname))) {
      nextPageUrls.add(href);
    } else if (inPager && isNumericPage) {
      nextPageUrls.add(href);
    }
  }

  const sortedNext = [...nextPageUrls].sort((a, b) => {
    const pa = extractPageNumber(a);
    const pb = extractPageNumber(b);
    if (pa !== null && pb !== null) return pa - pb;
    return 0;
  });

  return { items: [...byId.values()], nextPageUrls: sortedNext };
}

function parseCircleDetail(doc, baseUrl) {
  const bodyText = (doc.body?.textContent || '').replace(/\s+/g, ' ');
  const idMatch = baseUrl.match(/\/Circle\/(\d+)/i);
  const id = idMatch ? idMatch[1] : '';

  const isLoginWall =
    /\/login|\/signin|Account\/Login/i.test(baseUrl) ||
    (/ログイン|サインイン/.test(doc.title) && !doc.querySelector('h1, .circlename, .circle-name'));
  if (isLoginWall) {
    return { isLoginWall: true, id, circleUrl: baseUrl };
  }

  const nameEl = doc.querySelector(
    'h1, .circlename, .circle-name, .md-circle-name, [itemprop="name"], .circle_name'
  );
  const circleName = cleanText(nameEl) || doc.title.replace(/\s*[-|].*$/, '').trim();

  const meta = {};
  for (const tr of doc.querySelectorAll('tr')) {
    const th = tr.querySelector('th');
    const td = tr.querySelector('td');
    if (th && td) meta[cleanText(th)] = cleanText(td);
  }
  for (const dt of doc.querySelectorAll('dt')) {
    const dd = dt.nextElementSibling;
    if (dd && dd.tagName === 'DD') meta[cleanText(dt)] = cleanText(dd);
  }

  let authorName = '';
  let dayRaw = '';
  let space = '';
  let hall = '';
  let genre = '';
  let circleComment = '';

  for (const [k, v] of Object.entries(meta)) {
    if (/執筆者|著者|作家|ペンネーム|author/i.test(k) && !authorName) authorName = v;
    if (/配置|スペース|場所|space/i.test(k)) {
      if (!dayRaw) dayRaw = extractDay(v);
      if (!space) space = extractSpace(v);
      const hm = v.match(/([東西南北][1-8]?)/);
      if (hm && !hall) hall = hm[1];
    }
    if (/曜日|参加日|日程|day/i.test(k) && !dayRaw) dayRaw = extractDay(v) || v;
    if (/ジャンル|genre/i.test(k) && !genre) genre = v;
    if (/補足|コメント|紹介|サークル情報|comment|説明/i.test(k) && !circleComment) circleComment = v;
  }

  if (!dayRaw) dayRaw = extractDay(bodyText.slice(0, 4000));
  if (!space) space = extractSpace(bodyText.slice(0, 4000));
  if (!hall && space) {
    const hm = space.match(/([東西南北][1-8]?)/);
    if (hm) hall = hm[1];
  }

  const xLinks = new Set();
  const pixivLinks = new Set();
  const otherLinks = new Set();

  for (const a of doc.querySelectorAll('a[href]')) {
    const href = absUrl(a.getAttribute('href'), baseUrl);
    if (!href || !/^https?:\/\//i.test(href)) continue;
    if (/circle\.ms|google\.com\/|googleapis|gstatic|facebook\.com\/sharer|twitter\.com\/intent|x\.com\/intent|twitter\.com\/share|line\.me\/R\/msg/i.test(href)) {
      continue;
    }
    if (/https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]+/i.test(href)) {
      const clean = href.split('?')[0].replace(/\/$/, '');
      if (!/\/(intent|share|home|search|hashtag|i\/)\b/i.test(clean)) xLinks.add(clean);
    } else if (/https?:\/\/(?:www\.)?pixiv\.net\/(?:en\/)?(?:users\/\d+|artworks\/\d+|member(?:_illust)?\.php\?[^#]*id=\d+)/i.test(href)) {
      pixivLinks.add(href);
    } else if (/booth\.pm|melonbooks\.co\.jp|toranoana\.jp|lit\.link|potofu\.me|carrd\.co|profcard\.info|fanbox\.cc|fantia\.jp|dlsite\.com/i.test(href)) {
      otherLinks.add(href);
    } else if (/公式サイト|Web|ホームページ|HP|URL|サイト/i.test(cleanText(a))) {
      otherLinks.add(href);
    }
  }

  const xTextMatches = bodyText.match(/(?:Twitter|X)[\s:：]*@([A-Za-z0-9_]{1,15})/gi) || [];
  for (const m of xTextMatches) {
    const h = m.match(/@([A-Za-z0-9_]{1,15})/);
    if (h) xLinks.add(`https://x.com/${h[1]}`);
  }

  let circleCutUrl = '';
  const { goods, sheets, unread } = ShinagakiGoods.read(doc, baseUrl);
  const candidateImages = sheets.map((s) => ({ ...s, source: 'circle.ms-announcement', sourceUrl: baseUrl, caption: '', isShinagaki: true, isSample: false }));
  const seenImg = new Set();

  for (const img of doc.querySelectorAll('img')) {
    const src = absUrl(img.getAttribute('data-original') || img.getAttribute('data-src') || img.getAttribute('src'), baseUrl);
    if (!src || seenImg.has(src)) continue;
    if (/spacer|blank|icon|logo|btn|button|banner|favicon|avatar|1x1|loading|no[-_]?image|\/ads?\/|share|social|sns|sprite|badge|stamp|arrow|check|close|menu|dummy|pixel|qr/i.test(src)) continue;
    if (/circle\.ms\/.*(?:static|assets\/img\/common|images\/common|\/img\/common\/)/i.test(src)) continue;
    if (ShinagakiGoods.holds(img)) continue; // read by ShinagakiGoods.read above
    const alt = (img.getAttribute('alt') || '').trim();
    const filePart = (() => {
      try { return new URL(src).pathname.split('/').pop() || ''; } catch { return ''; }
    })();
    const parentSection = img.closest('section, article, div[class*="sample"], div[class*="info"], div[class*="notice"], div[class*="announce"], div[class*="cut"], div[class*="shinagaki"], div[class*="image"], li');
    const headingOnly = [
      alt,
      filePart,
      img.className || '',
      parentSection?.querySelector('h1,h2,h3,h4,.title,.caption,.label')?.textContent || ''
    ].join(' ');
    seenImg.add(src);

    if (/cut|サークルカット|circlecut/i.test(src + ' ' + alt + ' ' + (img.className || '')) && !circleCutUrl) {
      circleCutUrl = src;
      continue;
    }
    if (ShinagakiGoods.isSitePart(src)) continue;

    const linkParent = img.closest('a[href]');
    const linkedHref = linkParent ? absUrl(linkParent.getAttribute('href'), baseUrl) : '';
    const fullUrl = /\.(?:jpe?g|png|webp)(?:\?|$)/i.test(linkedHref) ? linkedHref : src;
    const isShinagaki = /お品書き|おしながき|品書き|しながき|頒布物一覧|頒布リスト|shinagaki|oshinagaki|시나가키|품목표|가격표/i.test(headingOnly);
    const isSample = /サンプル|sample|頒布|新刊|表紙|cover|告知|ポスター|notice|announce/i.test(headingOnly);

    candidateImages.push({
      url: fullUrl,
      thumbUrl: src,
      source: isShinagaki ? 'circle.ms-announcement' : 'circle.ms',
      sourceUrl: baseUrl,
      title: alt || (isShinagaki ? 'circle.ms お品書き' : isSample ? 'circle.ms 샘플/공지' : 'circle.ms 이미지'),
      caption: cleanText(parentSection).slice(0, 180),
      isShinagaki,
      isSample
    });
  }

  const eventMatch = (doc.title + ' ' + bodyText.slice(0, 1500)).match(/\b(C1[01]\d)\b/i);

  return {
    isLoginWall: false,
    id,
    circleUrl: baseUrl,
    circleName,
    authorName,
    day: dayRaw || '',
    dayRaw,
    hall,
    space,
    genre,
    circleComment: circleComment.slice(0, 500),
    circleCutUrl,
    eventCode: eventMatch ? eventMatch[1].toUpperCase() : '',
    links: {
      x: [...xLinks],
      pixiv: [...pixivLinks],
      other: [...otherLinks]
    },
    images: candidateImages,
    goods,
    goodsUnread: unread
  };
}
