// Content script for webcatalog.circle.ms / webcatalog-free.circle.ms / myportal.circle.ms
// Supports extracting favorite booth lists (by day) and single circle detail pages.
(() => {
  if (window.__COMIKET_SHINAGAKI_CIRCLE_MS_LOADED__) return;
  window.__COMIKET_SHINAGAKI_CIRCLE_MS_LOADED__ = true;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === 'CIRCLE_MS_PING') {
      sendResponse({
        ok: true,
        url: location.href,
        title: document.title,
        isDetailPage: Boolean(extractCircleIdFromUrl(location.href)) && !/\/Favorite/i.test(location.pathname),
        isFavoritePage: /\/Favorite|お気に入り|favorite/i.test(location.href + ' ' + document.title)
      });
      return;
    }

    if (msg.type === 'CIRCLE_MS_SCAN_FAVORITES') {
      try {
        const result = scanFavoritesDocument(document, location.href);
        sendResponse({ ok: true, ...result });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
      return;
    }

    if (msg.type === 'CIRCLE_MS_SCROLL_COLLECT') {
      scrollAndCollectFavorites(msg.options || {})
        .then((result) => sendResponse({ ok: true, ...result }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (msg.type === 'CIRCLE_MS_CLICK_NEXT') {
      try {
        const res = clickNextPageButton(document, msg.targetPageNumber || null);
        sendResponse({ ok: true, ...res });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
      return;
    }

    if (msg.type === 'CIRCLE_MS_PARSE_DETAIL') {
      try {
        const result = parseCircleDetailDocument(document, location.href);
        sendResponse({ ok: true, ...result });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
      return;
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

  function getElementSignalText(el) {
    if (!el) return '';
    const parts = [el.textContent || ''];
    if (el.getAttribute) {
      for (const attr of ['title', 'alt', 'aria-label', 'data-day', 'data-wday', 'data-space', 'data-hall', 'data-block']) {
        const v = el.getAttribute(attr);
        if (v) parts.push(v);
      }
    }
    if (el.querySelectorAll) {
      for (const child of el.querySelectorAll('[alt], [title], [data-day], [data-wday], [data-space], [data-hall], [data-block]')) {
        for (const attr of ['alt', 'title', 'data-day', 'data-wday', 'data-space', 'data-hall', 'data-block']) {
          const v = child.getAttribute(attr);
          if (v) parts.push(v);
        }
      }
    }
    return normalizeHalfWidth(parts.join(' '));
  }

  function extractDay(text) {
    const s = normalizeHalfWidth(text);
    if (!s) return '';
    const m = s.match(/([1-4])\s*(?:日目|일차)/);
    if (m) return `${m[1]}일차`;
    const dayM = s.match(/\bDay\s*[-_]?\s*([1-4])\b/i);
    if (dayM) return `${dayM[1]}일차`;
    // Remove date ranges like "12月29日(火)～31日(木)" so header period text doesn't pollute day detection
    const stripped = s.replace(/[(（][月火水木金土日][)）]\s*[～〜~–-]\s*[^)）]*[(（][月火水木金土日][)）]/g, ' ');
    if (/(?:^|[\s(（\[【/・])土(?:曜(?:日)?)?(?:$|[\s)）\]】/・]|[東西南北](?!京))/.test(stripped)) return '1일차';
    if (/(?:^|[\s(（\[【/・])日(?:曜(?:日)?)?(?:$|[\s)）\]】/・]|[東西南北](?!京))/.test(stripped)) return '2일차';
    if (/(?:^|[\s(（\[【/・])月(?:曜(?:日)?)?(?:$|[\s)）\]】/・]|[東西南北](?!京))/.test(stripped)) return '3일차';
    const wd = stripped.match(/(?:^|[\s(（\[【/・])([火水木])(?:曜(?:日)?)?(?:$|[\s)）\]】/・]|[東西南北](?!京))/);
    if (wd) return { 火: '1일차', 水: '2일차', 木: '3일차' }[wd[1]];
    return '';
  }

  function extractDayFromElement(el) {
    if (!el) return '';
    // Direct data attributes first
    const attrCandidates = [el, ...(el.querySelectorAll ? el.querySelectorAll('[data-day], [data-wday]') : [])];
    for (const node of attrCandidates) {
      const dd = node.getAttribute?.('data-day') || node.getAttribute?.('data-wday') || '';
      if (/^[1-4]$/.test(dd.trim())) return `${dd.trim()}일차`;
      const parsed = extractDay(dd);
      if (parsed) return parsed;
    }
    // Check explicit day CSS class (e.g. day1, day-2, day_3)
    const clsText = `${el.className || ''}`;
    const clsMatch = clsText.match(/(?:^|[\s_-])day[-_]?([1-4])(?:$|[\s_-])/i);
    if (clsMatch) return `${clsMatch[1]}일차`;
    return extractDay(getElementSignalText(el));
  }

  function extractSpace(text) {
    const s = normalizeHalfWidth(text);
    if (!s) return '';
    // Common Comiket space patterns:
    // 東ア-01a, 東1 A-01a, 東4ホール キ-12a, 東4地区 ア-01ab, 西れ23b, 南2あ-04ab, 東1 / A-12a
    const re = /([東西南北][1-8]?)\s*(?:ホール|地区|館|ブース|[:：/・|])?\s*(?:(?:ホール|地区|館|[:：/・|])\s*)?([ぁ-んァ-ン一-龥a-zA-Z]{1,2})\s*[-ー・\s]?\s*(\d{1,2})\s*([abAB]{1,2})?(?![0-9月日時分秒円年階件]|ページ)/g;
    const blockWords = /^(?:日目|曜日|月|日|年|時|円|階|番|号|ホール|地区|京|日本|海|口|館|線|駅|東|西|南|北)$/;
    for (const m of s.matchAll(re)) {
      const hall = m[1] || '';
      const block = m[2] || '';
      const num = m[3] || '';
      const side = (m[4] || '').toLowerCase();
      if (!block || blockWords.test(block)) continue;
      // Avoid matching "東1 2026" or "東ア" without proper separator when block is clearly a Latin word like "Day"
      if (/^(?:day|am|pm|id|no|to|in|on|at|of|by|c1)$/i.test(block)) continue;
      // Format cleanly: keep hall + space readable (e.g. "東4 A-01a" or "東ア-01a")
      const paddedNum = num.length === 1 ? `0${num}` : num;
      const sep = /\d$/.test(hall) && /^[A-Za-zぁ-んァ-ン一-龥]/.test(block) ? ' ' : '';
      return `${hall}${sep}${block}-${paddedNum}${side}`;
    }
    return '';
  }

  function extractSpaceFromElement(el) {
    if (!el) return { hall: '', space: '' };
    // Check explicit data-* attributes first
    const hallAttr = el.getAttribute?.('data-hall') || el.querySelector?.('[data-hall]')?.getAttribute('data-hall') || '';
    const blockAttr = el.getAttribute?.('data-block') || el.querySelector?.('[data-block]')?.getAttribute('data-block') || '';
    const spaceAttr = el.getAttribute?.('data-space') || el.querySelector?.('[data-space]')?.getAttribute('data-space') || '';
    if (spaceAttr) {
      const combined = normalizeHalfWidth(`${hallAttr} ${blockAttr} ${spaceAttr}`);
      const sp = extractSpace(combined) || normalizeHalfWidth(spaceAttr);
      const hm = (hallAttr || sp).match(/([東西南北][1-8]?)/);
      return { hall: hm ? hm[1] : '', space: sp };
    }
    // Check explicit space/position child elements first for highest accuracy
    if (el.querySelectorAll) {
      for (const sub of el.querySelectorAll('.space, .location, .place, .pos, .hall, [class*="space"], [class*="place"], [class*="position"], [class*="location"], [class*="haichi"], [class*="block"]')) {
        const sp = extractSpace(getElementSignalText(sub));
        if (sp) {
          const hm = sp.match(/([東西南北][1-8]?)/);
          return { hall: hm ? hm[1] : '', space: sp };
        }
      }
    }
    const signal = getElementSignalText(el);
    const sp = extractSpace(signal);
    const hm = (sp || signal).match(/([東西南北][1-8]?)\s*(?:ホール|地区)?/);
    return { hall: hm ? hm[1] : '', space: sp };
  }

  function findBoothContainer(el, curUrl, targetId) {
    const preferred = el.closest('tr, li, article, .circle-item, .favorite-item, .md-circlelist, .favorite-list-item, [class*="circlelist"], [class*="favorite-item"]');
    let best = preferred || el.parentElement || el;

    // Count distinct circle IDs inside a candidate container
    const countCircleIds = (node) => {
      const ids = new Set();
      if (!node || !node.querySelectorAll) return 0;
      for (const a of node.querySelectorAll('a[href]')) {
        const cid = extractCircleIdFromUrl(absUrl(a.getAttribute('href'), curUrl));
        if (cid) ids.add(cid);
        if (ids.size > 1) return ids.size;
      }
      for (const d of node.querySelectorAll('[data-circle-id], [data-webcatalog-id], [data-cid]')) {
        const cid = d.getAttribute('data-circle-id') || d.getAttribute('data-webcatalog-id') || d.getAttribute('data-cid');
        if (cid) ids.add(cid);
        if (ids.size > 1) return ids.size;
      }
      return ids.size;
    };

    // Walk up while the ancestor still represents ONLY this single booth
    // so we capture sibling day/space/hall cells even when <a> only wraps the cut image!
    let cur = best;
    for (let hops = 0; hops < 4; hops++) {
      const parent = cur.parentElement;
      if (!parent || parent === document.body || parent === document.documentElement) break;
      if (/^(TABLE|TBODY|THEAD|MAIN|HTML|BODY)$/i.test(parent.tagName)) break;
      const textLen = (parent.textContent || '').trim().length;
      if (textLen > 700) break;
      if (countCircleIds(parent) <= 1) {
        best = parent;
        cur = parent;
      } else {
        break;
      }
    }
    return best;
  }

  function extractColorTag(el) {
    if (!el) return '';
    const cls = el.className || '';
    const html = el.outerHTML || '';
    // Typical circle.ms favorite color markers: color-1..9, fav-color-1..9, favorite-1..9, c1..c9
    const m =
      String(cls).match(/(?:fav(?:orite)?[-_]?color|circle[-_]?color|color)[-_]?([1-9])\b/i) ||
      html.match(/data-(?:favorite-)?color=["']([1-9])["']/i);
    return m ? m[1] : '';
  }

  function extractCircleIdFromUrl(urlStr) {
    if (!urlStr) return '';
    try {
      const u = new URL(urlStr, location.href);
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
      // Query parameter fallback (e.g. /Circle/Detail?id=12345 or ?circleId=12345)
      if (/circle/i.test(u.pathname + u.search)) {
        for (const key of ['circleId', 'circle_id', 'cid', 'webcatalogId', 'id']) {
          const val = u.searchParams.get(key);
          if (val && /^[A-Za-z0-9_-]{2,}$/.test(val)) return val;
        }
      }
    } catch {
      // ignore invalid URL
    }
    return '';
  }

  function scanFavoritesDocument(doc, baseUrl) {
    const bodyText = (doc.body?.innerText || '').slice(0, 4000);
    const isLoginWall =
      /\/login|\/signin|Account\/Login/i.test(baseUrl) ||
      (/ログイン|サインイン/.test(doc.title) && doc.querySelectorAll('a[href*="/Circle/"], a[href*="/circle/"]').length === 0);

    const docsToScan = [{ d: doc, url: baseUrl }];
    // Also inspect accessible same-origin iframes (some portal pages embed lists in frames)
    for (const iframe of doc.querySelectorAll('iframe')) {
      try {
        if (iframe.contentDocument && iframe.contentDocument.body) {
          docsToScan.push({ d: iframe.contentDocument, url: iframe.contentWindow?.location?.href || baseUrl });
        }
      } catch {
        // cross-origin iframe, ignore
      }
    }

    const byId = new Map();
    let totalLinks = 0;
    const sampleLinks = [];

    for (const { d: curDoc, url: curUrl } of docsToScan) {
      const allLinks = [...curDoc.querySelectorAll('a[href]')];
      totalLinks += allLinks.length;
      if (sampleLinks.length < 15) {
        for (const a of allLinks) {
          const h = a.getAttribute('href') || '';
          if (h && !h.startsWith('#') && !h.startsWith('javascript:') && sampleLinks.length < 15) {
            sampleLinks.push(absUrl(h, curUrl));
          }
        }
      }

      // Try to detect currently selected day tab or URL query param (e.g. ?day=1)
      let urlDay = '';
      try {
        const u = new URL(curUrl);
        const dp = u.searchParams.get('day') || u.searchParams.get('Day') || u.searchParams.get('wday') || '';
        if (/^[1-4]$/.test(dp)) urlDay = `${dp}일차`;
        else urlDay = extractDay(dp);
      } catch {}
      const activeTabText = [
        ...curDoc.querySelectorAll('.active, [aria-selected="true"], .selected, .current')
      ]
        .map(getElementSignalText)
        .find((t) => extractDay(t));
      const pageDefaultDay = urlDay || extractDay(activeTabText || curDoc.title || '') || '';

      // Source 1: <a> links matching circle detail URL patterns
      const matchedNodes = [];
      for (const a of allLinks) {
        const href = absUrl(a.getAttribute('href'), curUrl);
        const id = extractCircleIdFromUrl(href);
        if (!id) continue;
        // Skip circle cut image download/API links if they point directly to images
        if (/\.(?:jpe?g|png|gif|webp|svg|pdf)(?:\?|$)/i.test(href)) continue;
        matchedNodes.push({ el: a, id, href });
      }

      // Source 2: elements with data-circle-id / data-webcatalog-id / onclick Circle URL
      for (const node of curDoc.querySelectorAll('[data-circle-id], [data-webcatalog-id], [data-cid], [onclick*="Circle"]')) {
        const id =
          node.getAttribute('data-circle-id') ||
          node.getAttribute('data-webcatalog-id') ||
          node.getAttribute('data-cid') ||
          extractCircleIdFromUrl(
            (node.getAttribute('onclick') || '').match(/['"]([^'"]*Circle[^'"]*)['"]/i)?.[1] || ''
          );
        if (!id || !/^[A-Za-z0-9_-]{2,}$/.test(id)) continue;
        const href = absUrl(`/Circle/${id}`, curUrl);
        matchedNodes.push({ el: node, id, href });
      }

      for (const { el: a, id, href } of matchedNodes) {
        // Find the largest single-booth container so day/space/hall cells are captured reliably
        const container = findBoothContainer(a, curUrl, id);
        const linkText = cleanText(a);

        // Look for day in the booth row/card (including data-day, title, alt, CSS class),
        // then nearby section headers above it, then the page's active day tab.
        let dayRaw = extractDayFromElement(container);
        if (!dayRaw && container) {
          let prev = container.previousElementSibling;
          let hops = 0;
          while (prev && hops < 3) {
            if (/^H[1-6]$|header|title|day/i.test(`${prev.tagName} ${prev.className || ''}`)) {
              const d = extractDayFromElement(prev);
              if (d) { dayRaw = d; break; }
            }
            prev = prev.previousElementSibling;
            hops++;
          }
          if (!dayRaw) {
            let groupPrev = container.closest('section, table, tbody, ul, div')?.previousElementSibling;
            let ghops = 0;
            while (groupPrev && ghops < 4) {
              const d = extractDayFromElement(groupPrev);
              if (d) { dayRaw = d; break; }
              groupPrev = groupPrev.previousElementSibling;
              ghops++;
            }
          }
        }
        if (!dayRaw) dayRaw = pageDefaultDay;

        const { hall, space } = extractSpaceFromElement(container);

        // Circle name heuristics: prefer explicit class or anchor text without cut image
        let circleName = '';
        if (container) {
          const nameEl = container.querySelector(
            '.circlename, .circle-name, .name, h2, h3, h4, strong, .title'
          );
          if (nameEl) circleName = cleanText(nameEl);
        }
        if (!circleName && linkText && linkText.length <= 80 && !/^詳細|view|detail$/i.test(linkText)) {
          circleName = linkText;
        }
        if (!circleName) {
          const imgAlt = a.querySelector('img')?.getAttribute('alt') || container?.querySelector('img')?.getAttribute('alt') || '';
          circleName = imgAlt.trim();
        }

        let authorName = '';
        let memo = '';
        if (container) {
          const authorEl = container.querySelector('.author, .penname, .writer');
          if (authorEl) authorName = cleanText(authorEl);
          const memoEl = container.querySelector('.memo, .comment, .note, textarea');
          if (memoEl) memo = (memoEl.value || cleanText(memoEl)).trim();
        }

        const img = container?.querySelector('img[src*="cut"], img[src*="Circle"], img[src*="circle"], img') || a.querySelector('img');
        const circleCutUrl = img
          ? absUrl(img.getAttribute('data-src') || img.getAttribute('src'), curUrl)
          : '';

        // Any social links already visible in favorite row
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
            hall,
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
          // Enrich duplicate link to same circle
          if ((!prev.circleName || prev.circleName.startsWith('부스 ')) && circleName) prev.circleName = circleName;
          if (!prev.space && space) prev.space = space;
          if (!prev.hall && hall) prev.hall = hall;
          if ((!prev.dayRaw || prev.day === '미분류') && dayRaw) {
            prev.day = dayRaw;
            prev.dayRaw = dayRaw;
          }
          if (!prev.circleCutUrl && circleCutUrl) prev.circleCutUrl = circleCutUrl;
          if (!prev.colorTag && colorTag) prev.colorTag = colorTag;
          prev.links.x = [...new Set([...prev.links.x, ...xLinks])];
          prev.links.pixiv = [...new Set([...prev.links.pixiv, ...pixivLinks])];
          prev.links.other = [...new Set([...prev.links.other, ...otherLinks])];
        }
      }
    }

    // Collect pagination & day tab URLs so service-worker can scan ALL pages automatically
    const { nextPageUrls, dayTabUrls, hasJsNextButton } = collectPaginationLinks(doc, baseUrl);

    // Detect event code (e.g. C107)
    const eventMatch = (doc.title + ' ' + bodyText).match(/\b(C1[01]\d)\b/i);

    return {
      sourceUrl: baseUrl,
      pageTitle: doc.title,
      isLoginWall,
      eventCode: eventMatch ? eventMatch[1].toUpperCase() : '',
      items: [...byId.values()],
      nextPageUrls,
      dayTabUrls,
      hasJsNextButton,
      diagnostics: {
        totalLinks,
        scannedDocs: docsToScan.length,
        sampleLinks: sampleLinks.slice(0, 10)
      }
    };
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

    // Exclude "prev", "first", "last"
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

  function collectPaginationLinks(doc, baseUrl) {
    let baseObj;
    try {
      baseObj = new URL(baseUrl);
    } catch {
      return { nextPageUrls: [], dayTabUrls: [], hasJsNextButton: false };
    }
    const baseNoHash = normalizePageUrl(baseUrl, baseUrl);
    const nextPageUrls = new Set();
    const dayTabUrls = [];
    const seenDayUrl = new Set();
    let hasJsNextButton = false;

    const pagerSelector = '.pagination, .pager, .paging, .page-navi, .pagenavi, [class*="paginat"], [class*="pager"], [class*="paging"], nav';
    const pagerContainers = [...doc.querySelectorAll(pagerSelector)];

    // 1. Scan all anchors for pagination URLs and day tab URLs
    for (const a of doc.querySelectorAll('a[href]')) {
      const rawHref = a.getAttribute('href') || '';
      const text = cleanText(a);
      const isNext = isNextControlElement(a);
      const isJsLink = /^\s*(?:javascript:|#)/i.test(rawHref);

      if (isJsLink && isNext) {
        hasJsNextButton = true;
        continue;
      }

      const href = normalizePageUrl(rawHref, baseUrl);
      if (!href || !href.includes('circle.ms') || href === baseNoHash) continue;

      let u;
      try { u = new URL(href); } catch { continue; }
      if (u.origin !== baseObj.origin) continue;

      const samePath = u.pathname.replace(/\/+$/, '') === baseObj.pathname.replace(/\/+$/, '');
      const hasPageParam = /(?:^|[?&])(?:page|p|pg|offset|start|pageindex|pageno)=\d+/i.test(u.search);
      const inPager = pagerContainers.some((p) => p.contains(a));
      const isNumericPage = /^\d{1,3}$/.test(text);

      if (isNext && (samePath || hasPageParam || inPager || /favorite|circle|user/i.test(u.pathname))) {
        nextPageUrls.add(href);
        continue;
      }
      if (hasPageParam && (samePath || /favorite|user/i.test(u.pathname))) {
        nextPageUrls.add(href);
        continue;
      }
      if (inPager && isNumericPage) {
        nextPageUrls.add(href);
        continue;
      }

      const dayLabel = extractDay(text);
      if (dayLabel && (/favorite|user/i.test(u.pathname) || samePath) && !seenDayUrl.has(href)) {
        seenDayUrl.add(href);
        dayTabUrls.push({ day: dayLabel, url: href });
      }
    }

    // 2. Check <button> / input[type=button|submit] / clickable elements for JS pagination
    if (!hasJsNextButton) {
      for (const btn of doc.querySelectorAll('button, input[type="button"], input[type="submit"], [role="button"], li.next, span.next')) {
        if (isNextControlElement(btn)) {
          const anchorChild = btn.querySelector?.('a[href]');
          if (anchorChild && !/^\s*(?:javascript:|#)/i.test(anchorChild.getAttribute('href') || '')) continue;
          hasJsNextButton = true;
          break;
        }
      }
    }

    // Sort numeric page URLs ascending so page 2, 3, 4... scan in logical order
    const sortedNext = [...nextPageUrls].sort((a, b) => {
      const pa = extractPageNumber(a);
      const pb = extractPageNumber(b);
      if (pa !== null && pb !== null) return pa - pb;
      return 0;
    });

    return { nextPageUrls: sortedNext, dayTabUrls, hasJsNextButton };
  }

  function extractPageNumber(urlStr) {
    const m = String(urlStr || '').match(/(?:[?&](?:page|p|pg|offset|start|pageindex|pageno)=|\/page\/)(\d+)/i);
    return m ? Number(m[1]) : null;
  }

  function clickNextPageButton(doc, targetPageNumber = null) {
    // If a specific page number is requested (e.g. 2, 3, 4...), try clicking it first
    if (targetPageNumber !== null) {
      const targetStr = String(targetPageNumber);
      for (const el of doc.querySelectorAll('a, button, [role="button"]')) {
        if (cleanText(el) !== targetStr) continue;
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
        if (el.offsetParent === null && el.getClientRects?.().length === 0) continue;
        const inPager = el.closest('.pagination, .pager, .paging, .page-navi, .pagenavi, [class*="paginat"], [class*="pager"], [class*="paging"], nav');
        if (!inPager) continue;
        el.scrollIntoView({ block: 'center' });
        el.click();
        return { clicked: true, label: `page ${targetStr}`, kind: 'number' };
      }
    }

    const candidates = [
      ...doc.querySelectorAll('a, button, input[type="button"], input[type="submit"], [role="button"], li.next > a, .next')
    ];
    for (const el of candidates) {
      if (!isNextControlElement(el)) continue;
      if (el.offsetParent === null && el.getClientRects?.().length === 0) continue;
      el.scrollIntoView({ block: 'center' });
      el.click();
      return { clicked: true, label: cleanText(el) || el.value || 'next', kind: 'next' };
    }
    return { clicked: false };
  }

  function findScrollableContainer() {
    const docEl = document.scrollingElement || document.documentElement;
    // Check if an inner container (SPA layout) is actually the primary scroller
    let best = docEl;
    let bestScrollRange = docEl.scrollHeight - window.innerHeight;

    for (const el of document.querySelectorAll('main, section, div, ul')) {
      const style = window.getComputedStyle(el);
      if (!/(auto|scroll)/.test(style.overflowY)) continue;
      const range = el.scrollHeight - el.clientHeight;
      if (el.clientHeight >= 250 && range > bestScrollRange + 150) {
        best = el;
        bestScrollRange = range;
      }
    }
    return { el: best, isWindow: best === docEl };
  }

  function sleepMs(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function scrollAndCollectFavorites(options = {}) {
    const maxSteps = options.maxSteps ?? 120;
    const waitMs = options.waitMs ?? 700;
    const maxStagnant = options.maxStagnant ?? 4;

    const mergedById = new Map();
    const mergeItems = (items) => {
      let added = 0;
      for (const item of items || []) {
        if (!item?.id) continue;
        if (!mergedById.has(item.id)) {
          mergedById.set(item.id, item);
          added++;
        } else {
          // Enrich missing fields from lazily loaded DOM
          const prev = mergedById.get(item.id);
          if ((!prev.circleName || prev.circleName.startsWith('부스 ')) && item.circleName && !item.circleName.startsWith('부스 ')) prev.circleName = item.circleName;
          if (!prev.space && item.space) prev.space = item.space;
          if ((!prev.dayRaw || prev.day === '미분류') && item.dayRaw) {
            prev.day = item.day;
            prev.dayRaw = item.dayRaw;
          }
          if (!prev.circleCutUrl && item.circleCutUrl) prev.circleCutUrl = item.circleCutUrl;
          if (!prev.colorTag && item.colorTag) prev.colorTag = item.colorTag;
          if (!prev.authorName && item.authorName) prev.authorName = item.authorName;
        }
      }
      return added;
    };

    let lastScan = scanFavoritesDocument(document, location.href);
    mergeItems(lastScan.items);

    const scroller = findScrollableContainer();
    const getScrollTop = () => (scroller.isWindow ? window.scrollY : scroller.el.scrollTop);
    const getScrollHeight = () => scroller.el.scrollHeight;
    const getViewHeight = () => (scroller.isWindow ? window.innerHeight : scroller.el.clientHeight);
    const scrollToY = (y) => {
      if (scroller.isWindow) window.scrollTo(0, y);
      else scroller.el.scrollTop = y;
    };

    // Quick exit if page isn't tall enough to scroll at all (saves time on classic 20-item pages)
    const initialRange = getScrollHeight() - getViewHeight();
    if (initialRange < 120) {
      return {
        ...lastScan,
        items: [...mergedById.values()],
        scrollSteps: 0
      };
    }

    let stagnant = 0;
    let steps = 0;
    let lastHeight = getScrollHeight();
    const startY = getScrollTop();

    // Only auto-scroll down if we're near the top or there is scrollable area below
    while (steps < maxSteps && stagnant < maxStagnant) {
      const curY = getScrollTop();
      const viewH = getViewHeight();
      const totalH = getScrollHeight();
      const stepDelta = Math.max(350, Math.round(viewH * 0.78));
      const nextY = Math.min(totalH, curY + stepDelta);

      scrollToY(nextY);
      steps++;
      await sleepMs(waitMs);

      lastScan = scanFavoritesDocument(document, location.href);
      const added = mergeItems(lastScan.items);
      const newHeight = getScrollHeight();
      const atBottom = getScrollTop() + viewH >= newHeight - 20;

      if (added > 0) {
        chrome.runtime.sendMessage({
          type: 'SCAN_SCROLL_PROGRESS',
          pageCountSoFar: mergedById.size,
          added,
          step: steps
        }).catch(() => {});
      }

      if (added === 0 && newHeight <= lastHeight + 20 && atBottom) {
        stagnant++;
      } else if (added > 0 || newHeight > lastHeight + 20) {
        stagnant = 0;
      } else {
        stagnant += 0.25; // still moving down toward bottom
      }
      lastHeight = newHeight;
    }

    // Wait briefly at the very bottom for final lazy batch, then capture once more
    await sleepMs(500);
    lastScan = scanFavoritesDocument(document, location.href);
    mergeItems(lastScan.items);

    // Return near top gently so pager/UI stays visible
    scrollToY(startY > 100 ? 0 : startY);

    return {
      ...lastScan,
      items: [...mergedById.values()],
      scrollSteps: steps
    };
  }

  function parseCircleDetailDocument(doc, baseUrl) {
    const bodyText = doc.body?.innerText || '';
    const idMatch = baseUrl.match(/\/Circle\/(\d+)/i);
    const id = idMatch ? idMatch[1] : '';

    // Check login wall / access error
    const isLoginWall =
      /\/login|\/signin|Account\/Login/i.test(baseUrl) ||
      (/ログイン|サインイン/.test(doc.title) && !doc.querySelector('h1, .circlename, .circle-name'));
    if (isLoginWall) {
      return { isLoginWall: true, id, circleUrl: baseUrl };
    }

    const isR18 =
      /18歳未満|R-?18|成人向け|年齢確認/.test(bodyText.slice(0, 3000)) &&
      /はい|18歳以上|Enter|確認/.test(bodyText.slice(0, 3000));

    // Title / Circle Name
    const nameEl = doc.querySelector(
      'h1, .circlename, .circle-name, .md-circle-name, [itemprop="name"], .circle_name'
    );
    const circleName = cleanText(nameEl) || doc.title.replace(/\s*[-|].*$/, '').trim();

    // Parse key-value metadata table (dt/dd or th/td)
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

    // Collect external links (X / pixiv / Booth / Melonbooks / etc.)
    const xLinks = new Set();
    const pixivLinks = new Set();
    const otherLinks = new Set();

    for (const a of doc.querySelectorAll('a[href]')) {
      const raw = a.getAttribute('href') || '';
      const href = absUrl(raw, baseUrl);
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

    // Also scan plain text for @handles right next to Twitter/X label
    const xTextMatches = bodyText.match(/(?:Twitter|X)[\s:：]*@([A-Za-z0-9_]{1,15})/gi) || [];
    for (const m of xTextMatches) {
      const h = m.match(/@([A-Za-z0-9_]{1,15})/);
      if (h) xLinks.add(`https://x.com/${h[1]}`);
    }

    // Images: separate circle cut, shinagaki/announcement, and sample images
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

      const naturalW = img.naturalWidth || Number(img.getAttribute('width')) || 0;
      const naturalH = img.naturalHeight || Number(img.getAttribute('height')) || 0;
      if ((naturalW > 0 && naturalW < 100) || (naturalH > 0 && naturalH < 100)) continue;

      seenImg.add(src);

      if (/cut|サークルカット|circlecut/i.test(src + ' ' + alt + ' ' + (img.className || '')) && !circleCutUrl) {
        circleCutUrl = src;
        continue;
      }
      if (ShinagakiGoods.isSitePart(src)) continue;

      // Check parent <a> linking to full-size image
      const linkParent = img.closest('a[href]');
      const linkedHref = linkParent ? absUrl(linkParent.getAttribute('href'), baseUrl) : '';
      const fullUrl = /\.(?:jpe?g|png|webp)(?:\?|$)/i.test(linkedHref) ? linkedHref : src;

      // Strict check: only mark as explicit shinagaki when alt/filename/heading explicitly says お品書き/品書き/etc.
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
      isR18,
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
})();
