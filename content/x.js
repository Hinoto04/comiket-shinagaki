// Content script for x.com (ONLY used when the user enables X scanning).
// Reads the author's own posts that carry pictures from the page that is open; stops at login walls and limits.
//
// X changes its markup often, so this leans on addresses instead of class names or test ids: every
// picture sits next to a link /author/status/id/photo/n, which says whose picture it is and from which post.
(() => {
  if (window.__COMIKET_SHINAGAKI_X_LOADED__) return;
  window.__COMIKET_SHINAGAKI_X_LOADED__ = true;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    const read = { X_READ_POSTS: readPosts, X_FIND_PEOPLE: findPeople }[msg?.type];
    if (!read) return;
    read(msg.options || {})
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message, posts: [], people: [] }));
    return true;
  });

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pageText = () => (document.querySelector('main')?.innerText || document.body?.innerText || '').slice(0, 4000);

  function pageState() {
    if (/\/i\/flow\/login|\/i\/jf\/onboarding|\/login\b|\/account\/access|[?&]mode=login/i.test(location.href)) {
      return { blocked: true, reason: 'X 로그인 필요' };
    }
    if (document.querySelector('article')) return {};
    const text = pageText();
    if (/rate limit exceeded|something went wrong|제한을 초과|문제가 발생했습니다|問題が発生しました/i.test(text)) {
      return { blocked: true, reason: 'X 요청 제한 또는 일시 오류' };
    }
    if (/verify you are human|unusual login|suspicious activity|ロボットでは|로봇이 아님|본인 인증|보안 인증/i.test(text)) {
      return { blocked: true, reason: 'X 보안 확인/인증 필요 (자동 수집 중단)' };
    }
    if (/account doesn[’']t exist|계정이? 존재하지 않|계정은 존재하지|アカウントは存在しません/i.test(text)) {
      return { notFound: true, reason: '존재하지 않는 X 계정' };
    }
    if (/account (?:is )?suspended|일시 ?정지된 계정|계정이 정지|アカウントは凍結/i.test(text)) {
      return { notFound: true, reason: '정지된 X 계정' };
    }
    if (/posts are protected|게시물은 보호|게시물은 비공개|ポストは非公開/i.test(text)) {
      return { protected: true, reason: '비공개(프로텍트) 계정' };
    }
    return {};
  }
  const isLoggedOut = () =>
    /X에 로그인|로그인 또는 가입|log in or sign up|log in to x|sign up now|Xにログイン|ログインまたは|アカウント作成/i.test(document.body?.innerText || '');

  /** '/name/status/123/photo/1' → { handle, id } */
  function postRef(href) {
    const m = String(href || '').match(/^(?:https:\/\/(?:x|twitter)\.com)?\/(\w{1,15})\/status\/(\d+)/);
    return m ? { handle: m[1].toLowerCase(), id: m[2] } : null;
  }
  /** Post ids carry the time they were made. */
  const postedAt = (id) => new Date(Number(BigInt(id) >> 22n) + 1288834974657).toISOString();

  function photoRef(img) {
    let el = img.closest('a[href*="/status/"]');
    if (el) return postRef(el.getAttribute('href'));
    el = img;
    for (let up = 0; el && up < 6 && el.tagName !== 'ARTICLE'; up++, el = el.parentElement) {
      const link = el.querySelector('a[href*="/photo/"]');
      if (link) return postRef(link.getAttribute('href'));
    }
    return null;
  }

  function fullSize(raw) {
    const u = new URL(raw, location.origin);
    u.searchParams.set('name', 'large');
    if (!u.searchParams.get('format')) u.searchParams.set('format', 'jpg');
    return u.href;
  }

  /** Add what is on the page right now. Lists drop posts that scroll away, so this runs after every step. */
  function readPage(handle, seen, posts) {
    const postOf = (id) => {
      if (!posts.has(id)) posts.set(id, { id, tweetUrl: `https://x.com/${handle}/status/${id}`, text: '', postedAt: postedAt(id), pinned: false, mediaUrls: [] });
      return posts.get(id);
    };
    const addPicture = (img, ref) => {
      if (ref?.handle !== handle) return; // reposted or quoted from someone else
      const url = fullSize(img.currentSrc?.includes('/media/') ? img.currentSrc : img.src);
      const post = postOf(ref.id);
      if (!post.mediaUrls.includes(url)) post.mediaUrls.push(url);
    };
    const PICTURE = 'img[src*="pbs.twimg.com/media/"]';

    for (const art of document.querySelectorAll('article')) {
      // Quoted posts are nested: an article of their own, or a box with role=link
      const own = (sel) => [...art.querySelectorAll(sel)].filter((el) => el.closest('article') === art && !el.closest('[role="link"]:not(a)'));
      const self =
        postRef(own('[id$="-time"]')[0]?.getAttribute('href')) ||
        postRef(own('time')[0]?.closest('a')?.getAttribute('href')) ||
        postRef(own('a[href*="/photo/"]')[0]?.getAttribute('href'));
      if (!self) continue;
      const nested = Boolean(art.parentElement?.closest('article'));
      const pinned = /고정|메인에 올림|pinned|固定/i.test(own('[id$="-social"], [data-testid="socialContext"]')[0]?.innerText || '');
      if (!nested) seen.set(self.id, { pinned });
      for (const img of own(PICTURE)) addPicture(img, photoRef(img) || self);
      const post = self.handle === handle && posts.get(self.id);
      if (post) {
        // Only the post's own words: many authors carry "C109" in their display name
        post.text ||= (own('[id$="-text"], [data-testid="tweetText"]')[0] || own('div[lang]')[0])?.innerText.trim() || '';
        post.pinned ||= pinned;
      }
    }
    // The media tab shows bare pictures without articles
    for (const img of document.querySelectorAll(PICTURE)) {
      const ref = !img.closest('article') && photoRef(img);
      if (!ref) continue;
      seen.set(ref.id, { pinned: false });
      addPicture(img, ref);
    }
  }

  const AVATAR = 'img[src*="/profile_images/"]';

  /** Name, introduction, links and pictures from the top of a profile page. */
  function readProfile() {
    const main = document.querySelector('main') || document.body;
    const end = main.querySelector('[role="tablist"], article');
    const isHead = (el) => !end || Boolean(el.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING);
    const words = [];
    const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    while (walk.nextNode() && isHead(walk.currentNode)) words.push(walk.currentNode.data);
    return {
      name: (document.title.match(/^(?:\(\d+\+?\)\s*)?(.*?)\s*\(@\w{1,15}\)/) || [])[1] || '',
      bio: words.join(' ').replace(/\s+/g, ' ').slice(0, 1500),
      // Shown links are shortened; the whole address is in the title
      links: [...main.querySelectorAll('a[href^="http"]')].filter(isHead).map((a) => `${a.title} ${a.textContent}`).slice(0, 20),
      avatar: [...main.querySelectorAll(AVATAR)].find(isHead)?.src || '',
      banner: document.querySelector('img[src*="/profile_banners/"]')?.src || ''
    };
  }

  /** Accounts listed on a people search page. */
  function readPeople() {
    const found = new Map();
    const owner = (img) => {
      let el = img;
      for (let up = 0; el && up < 5; up++, el = el.parentElement) {
        const link = el.matches('a[href^="/"]') ? el : el.querySelector('a[href^="/"]');
        const m = link?.getAttribute('href').match(/^\/(\w{1,15})$/);
        if (m) return m[1];
      }
      return null;
    };
    const avatars = [...(document.querySelector('main') || document.body).querySelectorAll(AVATAR)]
      .filter((img) => !img.closest('aside, [role="complementary"], [data-testid="sidebarColumn"], nav, header'))
      .map((img) => ({ img, handle: owner(img) }))
      .filter((a) => a.handle);
    for (const { img, handle } of avatars) {
      if (found.has(handle.toLowerCase())) continue;
      // The row is the largest box around this avatar that holds nobody else's
      let row = img;
      while (row.parentElement && row.parentElement !== document.body && avatars.every((a) => a.handle === handle || !row.parentElement.contains(a.img))) row = row.parentElement;
      const lines = (row.innerText || '').split('\n').map((l) => l.trim()).filter(Boolean);
      found.set(handle.toLowerCase(), { handle, name: lines.find((l) => !l.startsWith('@')) || handle, bio: lines.join(' ').slice(0, 600), avatar: img.src });
    }
    return [...found.values()];
  }

  async function findPeople({ max = 10 }) {
    const start = Date.now();
    let people = [];
    while (Date.now() - start < 8000) {
      const state = pageState();
      if (state.blocked) return { ok: false, ...state, people: [] };
      people = readPeople();
      if (people.length || (Date.now() - start > 3500 && /no results|결과가 없|結果はありません|검색 결과 없음/i.test(pageText()))) break;
      await sleep(300);
    }
    await sleep(500);
    return { ok: true, people: readPeople().slice(0, max) };
  }

  async function readPosts({ handle = '', maxPosts = 20, maxAgeDays = 60, maxSteps = 12 }) {
    handle = handle.toLowerCase();
    const stop = () => {
      const state = pageState();
      return state.blocked ? { ok: false, ...state, posts: [] } : state.reason ? { ok: true, ...state, posts: [] } : null;
    };
    const seen = new Map(); // every post on the page, with or without pictures
    const posts = new Map();

    const start = Date.now();
    while (Date.now() - start < 9000) {
      const halt = stop();
      if (halt) return halt;
      readPage(handle, seen, posts);
      if (seen.size) break;
      await sleep(300);
    }
    await sleep(700); // the first posts arrive one after another
    readPage(handle, seen, posts);

    const loggedOut = isLoggedOut(); // then the page ends after a few posts
    const oldest = Date.now() - maxAgeDays * 864e5;
    const reachedOld = () => [...seen].some(([id, p]) => !p.pinned && Date.parse(postedAt(id)) < oldest);
    let idle = 0;
    for (let step = 0; seen.size && !loggedOut && step < maxSteps && idle < 2 && posts.size < maxPosts && !reachedOld(); step++) {
      const before = seen.size;
      window.scrollBy(0, Math.max(600, window.innerHeight * 1.4));
      window.dispatchEvent(new Event('scroll')); // not sent by itself while the tab is in the background
      for (let wait = 0; wait < 5 && seen.size === before; wait++) {
        await sleep(250);
        readPage(handle, seen, posts);
      }
      idle = seen.size === before ? idle + 1 : 0;
    }
    const halt = stop();
    if (halt && !seen.size) return halt;
    return { ok: true, url: location.href, loggedOut, checked: seen.size, posts: [...posts.values()], ...readProfile() };
  }
})();
