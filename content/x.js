// Content script for x.com / twitter.com (ONLY invoked when user enables X scanning)
// Extracts tweets with image media and returns them cleanly; detects login walls / rate limits and stops immediately.
(() => {
  if (window.__COMIKET_SHINAGAKI_X_LOADED__) return;
  window.__COMIKET_SHINAGAKI_X_LOADED__ = true;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== 'X_EXTRACT_MEDIA_TWEETS') return;
    extractTweetsWithWait(msg.options || {})
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message, tweets: [] }));
    return true;
  });

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function detectBlockState() {
    const url = location.href;
    const text = (document.body?.innerText || '').slice(0, 4000);
    if (/\/i\/flow\/login|\/login\b|\/account\/access/i.test(url)) {
      return { blocked: true, reason: 'X 로그인 필요' };
    }
    if (/rate limit exceeded|something went wrong\. try reloading|제한을 초과|문제가 발생했습니다/i.test(text) &&
        document.querySelectorAll('article[data-testid="tweet"]').length === 0) {
      return { blocked: true, reason: 'X 요청 제한 또는 일시 오류' };
    }
    if (/verify you are human|unusual login|suspicious activity|ロボット|인증/i.test(text) &&
        document.querySelectorAll('article[data-testid="tweet"]').length === 0) {
      return { blocked: true, reason: 'X 보안 확인/인증 필요 (자동 수집 중단)' };
    }
    if (/This account doesn’t exist|This account doesn't exist|계정이 존재하지 않습니다|이 계정은 존재하지/i.test(text)) {
      return { blocked: false, notFound: true, reason: '존재하지 않는 X 계정' };
    }
    if (/These posts are protected|이 게시물은 보호되어|非公開/i.test(text)) {
      return { blocked: false, protected: true, reason: '비공개(프로텍트) 계정' };
    }
    return { blocked: false };
  }

  async function extractTweetsWithWait(options) {
    const maxTweets = options.maxTweets || 20;
    const waitMs = options.waitMs || 3500;
    const scrolls = options.scrolls ?? 2;

    // Wait until tweets or block notice appear
    const start = Date.now();
    while (Date.now() - start < waitMs + 4500) {
      const state = detectBlockState();
      if (state.blocked) return { ok: false, ...state, tweets: [] };
      if (state.notFound || state.protected) return { ok: true, ...state, tweets: [] };
      if (document.querySelectorAll('article[data-testid="tweet"]').length > 0) break;
      if (Date.now() - start > waitMs && /No results for|결과가 없습니다|結果はありません/i.test(document.body?.innerText || '')) {
        return { ok: true, empty: true, tweets: [] };
      }
      await sleep(400);
    }

    const finalState = detectBlockState();
    if (finalState.blocked) return { ok: false, ...finalState, tweets: [] };
    if (finalState.notFound || finalState.protected) return { ok: true, ...finalState, tweets: [] };

    const seen = new Map();

    const collectVisible = () => {
      const articles = document.querySelectorAll('article[data-testid="tweet"]');
      for (const art of articles) {
        if (seen.size >= maxTweets) break;
        const timeEl = art.querySelector('time');
        const linkEl = timeEl?.closest('a[href*="/status/"]');
        const tweetUrl = linkEl ? new URL(linkEl.getAttribute('href'), location.origin).href : '';
        if (!tweetUrl) continue;
        if (seen.has(tweetUrl)) continue;

        const textEl = art.querySelector('[data-testid="tweetText"]');
        const text = (textEl?.innerText || '').trim();
        const postedAt = timeEl?.getAttribute('datetime') || '';

        const imgs = [...art.querySelectorAll('img[src*="pbs.twimg.com/media/"]')];
        const mediaUrls = [];
        for (const img of imgs) {
          const raw = img.getAttribute('src') || '';
          if (!raw) continue;
          const highRes = upgradeTwitterImage(raw);
          if (!mediaUrls.includes(highRes)) mediaUrls.push(highRes);
        }

        if (mediaUrls.length === 0) continue;

        seen.set(tweetUrl, {
          tweetUrl,
          text,
          postedAt,
          mediaUrls
        });
      }
    };

    collectVisible();
    for (let i = 0; i < scrolls && seen.size < maxTweets; i++) {
      window.scrollBy(0, 1200);
      await sleep(1100);
      collectVisible();
    }

    return {
      ok: true,
      url: location.href,
      tweets: [...seen.values()]
    };
  }

  function upgradeTwitterImage(raw) {
    try {
      const u = new URL(raw);
      if (u.hostname.includes('pbs.twimg.com') && u.pathname.startsWith('/media/')) {
        u.searchParams.set('name', 'large');
        if (!u.searchParams.get('format')) u.searchParams.set('format', 'jpg');
        return u.href;
      }
      return raw;
    } catch {
      return raw;
    }
  }
})();
