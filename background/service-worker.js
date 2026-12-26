// MV3 Background Service Worker — orchestrates collection across circle.ms, pixiv, and X,
// caches embedded images in IndexedDB, and broadcasts live progress to the dashboard.
import { sleep, jitter } from '../lib/constants.js';
import {
  getAllBooths,
  getBooth,
  putBooth,
  putManyBooths,
  getSettings,
  saveSettings,
  appendLog,
  mergeBoothRecord,
  dedupeStrings,
  getAllPlans,
  getTeam
} from '../lib/storage.js';
import { extractPixivUserId, extractXHandle } from '../lib/scoring.js';
import { comiketNumber, verdictRank } from '../lib/info-filter.js';
import { boothStatus, dropSiteParts, hasAdopted, isSignedUrl, refilterBooth, screenPost, titleVerdict } from '../lib/screening.js';
import { collectFromPixiv, readAuthorProfile } from '../lib/pixiv-client.js';
import { mentionsSpace, sameName, sharesPicture, textEvidence } from '../lib/author-match.js';
import { fetchAndCacheImage, inspectImage, smallCopy } from '../lib/image-fetcher.js';

let runState = {
  running: false,
  stopRequested: false,
  phase: 'idle',
  current: 0,
  total: 0,
  currentBoothName: '',
  xBlocked: false,
  xBlockReason: '',
  startedAt: null
};

let offscreenCreating = null;

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }
  offscreenCreating = chrome.offscreen.createDocument({
    url: 'offscreen/parser.html',
    reasons: ['DOM_PARSER'],
    justification: 'Parse fetched circle.ms booth HTML pages cleanly without opening visible tabs'
  });
  await offscreenCreating;
  offscreenCreating = null;
}

function broadcast(payload) {
  chrome.runtime.sendMessage({ type: 'PROGRESS_UPDATE', state: runState, ...payload }).catch(() => {});
}

async function log(level, message, boothId = null) {
  const entry = await appendLog(level, message, boothId);
  broadcast({ log: entry });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type === 'GET_STATE') {
    sendResponse({ ok: true, state: runState });
    return;
  }

  if (msg.type === 'STOP_COLLECTION') {
    runState.stopRequested = true;
    log('warn', '수집 중단 요청됨 — 현재 작업 완료 후 중단합니다.');
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'START_COLLECTION') {
    if (runState.running) {
      sendResponse({ ok: false, error: '이미 수집이 실행 중입니다.' });
      return;
    }
    prepareAndStartCollection(msg.options || {})
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'REFILTER_IMAGES') {
    if (runState.running) {
      sendResponse({ ok: false, error: '수집이 끝난 뒤에 다시 눌러 주세요.' });
      return;
    }
    refilterJob()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'SCAN_ACTIVE_CIRCLE_MS_TAB') {
    scanCircleMsTab(msg.tabId, Boolean(msg.followPagination))
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'CACHE_ALL_IMAGES') {
    cacheAllImagesJob(msg.boothIds || null)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'FETCH_SINGLE_IMAGE') {
    fetchAndCacheImage(msg.url, msg.options || {})
      .then((res) => sendResponse({ ok: true, ...res }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'SHARE_IMAGE') {
    smallCopy(msg.url)
      .then((dataUrl) => sendResponse({ ok: Boolean(dataUrl), dataUrl }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'SCAN_SCROLL_PROGRESS') {
    log('muted', `[스크롤 수집 중] 현재 페이지 ${msg.pageCountSoFar}개 감지 (+${msg.added})`);
    return;
  }
});

async function scanCircleMsTab(tabId, followPagination = true) {
  const targetTab = tabId
    ? await chrome.tabs.get(tabId)
    : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];

  if (!targetTab || !/circle\.ms/i.test(targetTab.url || '')) {
    return { ok: false, error: 'circle.ms 탭이 열려 있지 않습니다.' };
  }

  // Ensure content script is injected (handles tabs opened before extension install)
  try {
    await chrome.tabs.sendMessage(targetTab.id, { type: 'CIRCLE_MS_PING' });
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId: targetTab.id },
      files: ['content/goods.js', 'content/circle-ms.js']
    });
  }

  const ping = await chrome.tabs.sendMessage(targetTab.id, { type: 'CIRCLE_MS_PING' });
  if (ping?.isDetailPage) {
    const parsed = await chrome.tabs.sendMessage(targetTab.id, { type: 'CIRCLE_MS_PARSE_DETAIL' });
    if (!parsed?.ok || !parsed.id) {
      return { ok: false, error: parsed?.error || '부스 상세 정보를 읽지 못했습니다.' };
    }
    const existing = await getBooth(parsed.id);
    await keepCovers(parsed.goods);
    const merged = mergeBoothRecord(existing, parsed);
    dropSiteParts(merged, await getMarkedUrls());
    await applyCircleMsImages(merged, parsed, await getSettings());
    await putBooth(merged);
    await log('info', `부스 1건 추가/갱신: ${merged.circleName} (${merged.space || merged.id})`, merged.id);
    return { ok: true, count: 1, mode: 'detail', booth: merged };
  }

  const ensureContentScript = async (tabId) => {
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'CIRCLE_MS_PING' });
    } catch {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content/goods.js', 'content/circle-ms.js']
      });
    }
  };

  // Run scroll-collect on the live tab (handles new-version infinite scroll & lazy rendering!)
  let scanRes = await chrome.tabs.sendMessage(targetTab.id, {
    type: 'CIRCLE_MS_SCROLL_COLLECT',
    options: { maxSteps: 120, waitMs: 700, maxStagnant: 4 }
  });
  if (!scanRes?.ok) {
    return { ok: false, error: scanRes?.error || '즐겨찾기 목록 스캔 실패' };
  }

  const collected = new Map();
  const mergeIntoCollected = (items) => {
    let added = 0;
    for (const item of items || []) {
      if (!item?.id) continue;
      if (!collected.has(item.id)) {
        collected.set(item.id, item);
        added++;
      } else {
        const prev = collected.get(item.id);
        if ((!prev.circleName || prev.circleName.startsWith('부스 ')) && item.circleName && !item.circleName.startsWith('부스 ')) prev.circleName = item.circleName;
        if (!prev.space && item.space) prev.space = item.space;
        if (!prev.hall && item.hall) prev.hall = item.hall;
        if ((!prev.dayRaw || prev.day === '미분류') && item.dayRaw) { prev.day = item.day; prev.dayRaw = item.dayRaw; }
        if (!prev.circleCutUrl && item.circleCutUrl) prev.circleCutUrl = item.circleCutUrl;
        if (!prev.colorTag && item.colorTag) prev.colorTag = item.colorTag;
      }
    }
    return added;
  };

  const makePageSignature = (items) =>
    (items || []).slice(0, 8).map((i) => i.id).join(',');

  mergeIntoCollected(scanRes.items);
  if (scanRes.eventCode) {
    await saveSettings({ eventCode: scanRes.eventCode });
  }

  // Helper to persist incrementally so progress is visible live in dashboard & nothing is lost
  const persistCollected = async () => {
    if (collected.size === 0) return 0;
    const existingAll = await getAllBooths();
    const existingMap = new Map(existingAll.map((b) => [String(b.id), b]));
    const toSave = [];
    for (const item of collected.values()) {
      toSave.push(mergeBoothRecord(existingMap.get(String(item.id)), item));
    }
    await putManyBooths(toSave);
    broadcast({ boothsUpdated: true });
    return toSave.length;
  };

  const normalize = (raw) => {
    try { const u = new URL(raw); u.hash = ''; return u.href; } catch { return raw || ''; }
  };

  let pagesScanned = 1;
  if (collected.size > 0) {
    await persistCollected();
    await log(
      'info',
      `[즐겨찾기 스캔] 1페이지 완료: ${collected.size}개 부스${scanRes.scrollSteps ? ` (스크롤 ${scanRes.scrollSteps}회)` : ''}`
    );
  }

  // Follow multi-page pagination DIRECTLY inside the live tab (click Next / navigate URL)
  // because circle.ms renders booth lists via JS after page entry!
  if (followPagination && collected.size > 0 && (scanRes.nextPageUrls?.length || scanRes.hasJsNextButton)) {
    const MAX_PAGES = 100;
    const visitedUrls = new Set([normalize(scanRes.sourceUrl || targetTab.url)]);
    const seenSignatures = new Set([makePageSignature(scanRes.items)]);
    const urlQueue = (scanRes.nextPageUrls || []).map(normalize).filter(Boolean);
    let currentPageNum = extractUrlPageNum(scanRes.sourceUrl || targetTab.url) || 1;
    let stagnantPages = 0;

    await log('info', '[즐겨찾기 스캔] 추가 페이지가 감지되어 실제 탭에서 클릭/이동하며 순차 수집합니다.');

    while (pagesScanned < MAX_PAGES && stagnantPages < 2) {
      const prevTabInfo = await chrome.tabs.get(targetTab.id);
      const prevUrl = normalize(prevTabInfo.url || '');
      const prevSig = makePageSignature(scanRes.items);

      let moved = false;

      // 1st choice: click Next button (or next numeric page) directly on the live page
      try {
        await ensureContentScript(targetTab.id);
        const clickRes = await chrome.tabs.sendMessage(targetTab.id, {
          type: 'CIRCLE_MS_CLICK_NEXT',
          targetPageNumber: currentPageNum + 1
        });
        if (clickRes?.ok && clickRes.clicked) {
          moved = true;
        }
      } catch {
        moved = false;
      }

      // 2nd choice: navigate the live tab to the next unvisited pagination URL
      if (!moved) {
        let nextUrl = null;
        while (urlQueue.length > 0) {
          const cand = urlQueue.shift();
          if (cand && !visitedUrls.has(cand)) {
            nextUrl = cand;
            break;
          }
        }
        if (!nextUrl) break; // No more pages left!
        await chrome.tabs.update(targetTab.id, { url: nextUrl });
        moved = true;
      }

      // Wait for JS-rendered page to load booths and differ from previous page
      const waitStart = Date.now();
      let loadedNewPage = false;
      let quickScan = null;
      await sleep(900);

      while (Date.now() - waitStart < 10000) {
        try {
          await waitForTabLoad(targetTab.id, 3000);
          await ensureContentScript(targetTab.id);
          quickScan = await chrome.tabs.sendMessage(targetTab.id, { type: 'CIRCLE_MS_SCAN_FAVORITES' });
          const curTab = await chrome.tabs.get(targetTab.id);
          const curUrl = normalize(curTab.url || '');
          if (quickScan?.ok && (quickScan.items?.length || 0) > 0) {
            const sig = makePageSignature(quickScan.items);
            if (sig !== prevSig || (curUrl !== prevUrl && !seenSignatures.has(sig))) {
              loadedNewPage = true;
              break;
            }
          }
        } catch {
          // Tab might still be mid-navigation
        }
        await sleep(500);
      }

      if (!loadedNewPage) {
        // Fallback: if click didn't trigger change, try next URL in queue once
        let fallbackUrl = null;
        while (urlQueue.length > 0) {
          const cand = urlQueue.shift();
          if (cand && !visitedUrls.has(cand)) {
            fallbackUrl = cand;
            break;
          }
        }
        if (fallbackUrl) {
          await chrome.tabs.update(targetTab.id, { url: fallbackUrl });
          await sleep(1200);
          await waitForTabLoad(targetTab.id, 8000);
          await ensureContentScript(targetTab.id);
          await sleep(1200);
        } else {
          stagnantPages++;
          await log('muted', '[즐겨찾기 스캔] 더 이상 새로운 페이지가 감지되지 않아 종료합니다.');
          break;
        }
      }

      // Give lazy JS a short settle moment, then run full scroll-collect on this page
      await sleep(500);
      await ensureContentScript(targetTab.id);
      scanRes = await chrome.tabs.sendMessage(targetTab.id, {
        type: 'CIRCLE_MS_SCROLL_COLLECT',
        options: { maxSteps: 120, waitMs: 650, maxStagnant: 3 }
      });

      const curTabAfter = await chrome.tabs.get(targetTab.id);
      const curUrlAfter = normalize(curTabAfter.url || '');
      visitedUrls.add(curUrlAfter);
      const newSig = makePageSignature(scanRes?.items);

      if (!scanRes?.ok || !scanRes.items?.length) {
        stagnantPages++;
        await log('warn', `[즐겨찾기 스캔] 페이지 로딩 대기 후 0건 (${curUrlAfter})`);
        continue;
      }

      if (seenSignatures.has(newSig)) {
        stagnantPages++;
        await log('muted', `[즐겨찾기 스캔] 이미 수집한 페이지로 돌아와 중단합니다 (${curUrlAfter})`);
        break;
      }
      seenSignatures.add(newSig);

      const added = mergeIntoCollected(scanRes.items);
      pagesScanned++;
      currentPageNum++;
      const urlPageNum = extractUrlPageNum(curUrlAfter);
      if (urlPageNum) currentPageNum = urlPageNum;

      for (const nu of scanRes.nextPageUrls || []) {
        const norm = normalize(nu);
        if (norm && !visitedUrls.has(norm) && !urlQueue.includes(norm)) {
          urlQueue.push(norm);
        }
      }

      if (added > 0) {
        stagnantPages = 0;
        await persistCollected();
        await log('info', `[즐겨찾기 스캔] ${pagesScanned}페이지 완료: +${added}개 (누적 ${collected.size}개)`);
      } else {
        stagnantPages++;
        await log('muted', `[즐겨찾기 스캔] ${pagesScanned}페이지: 신규 부스 없음`);
      }

      if (!scanRes.hasJsNextButton && urlQueue.every((u) => visitedUrls.has(u))) {
        break;
      }
      await sleep(jitter(450));
    }
  }

  const savedCount = await persistCollected();

  if (savedCount > 0) {
    const dayFound = [...collected.values()].filter((b) => b.day && b.day !== '미분류').length;
    const spaceFound = [...collected.values()].filter((b) => b.space).length;
    await log(
      'info',
      `circle.ms 즐겨찾기 총 ${pagesScanned}페이지 / ${savedCount}개 부스 수집 완료 (일차 확인: ${dayFound}/${savedCount}, 위치 확인: ${spaceFound}/${savedCount})`
    );
    return { ok: true, count: savedCount, pages: pagesScanned, dayFound, spaceFound, mode: 'favorites' };
  }

  // 0 items found — return clear reason + diagnostics so user isn't left guessing
  if (scanRes.isLoginWall) {
    const reason = 'circle.ms 로그인 페이지로 감지되었습니다. 먼저 로그인한 뒤 즐겨찾기 목록을 열어주세요.';
    await log('warn', reason);
    return { ok: false, error: reason, count: 0, diagnostics: scanRes.diagnostics };
  }

  const diag = scanRes.diagnostics || {};
  const sampleHint = (diag.sampleLinks || []).slice(0, 3).join(', ');
  const reason = `현재 페이지에서 부스 링크를 찾지 못했습니다 (링크 ${diag.totalLinks || 0}개, 프레임 ${diag.scannedDocs || 1}개 확인). URL: ${scanRes.sourceUrl || targetTab.url}`;
  await log('warn', sampleHint ? `${reason} / 샘플: ${sampleHint}` : reason);
  return {
    ok: false,
    error: reason,
    count: 0,
    diagnostics: diag,
    sourceUrl: scanRes.sourceUrl || targetTab.url
  };
}

function extractUrlPageNum(urlStr) {
  const m = String(urlStr || '').match(/(?:[?&](?:page|p|pg|offset|start|pageindex|pageno)=|\/page\/)(\d+)/i);
  return m ? Number(m[1]) : null;
}

async function prepareAndStartCollection(options) {
  const allBooths = await getAllBooths();
  if (allBooths.length === 0) {
    const msg = '등록된 부스가 없습니다. 먼저 circle.ms 즐겨찾기 탭을 스캔하거나 CSV / URL을 가져와 주세요.';
    await log('warn', msg);
    return { ok: false, error: msg, reason: 'NO_BOOTHS' };
  }

  const targetIds = Array.isArray(options.boothIds) && options.boothIds.length > 0
    ? new Set(options.boothIds.map(String))
    : null;

  let targets = allBooths.filter((b) => (targetIds ? targetIds.has(String(b.id)) : true));
  if (options.goodsOnly) targets = targets.filter((b) => b.circleUrl);
  else if (options.skipAdopted) targets = targets.filter((b) => !hasAdopted(b));

  if (targets.length === 0 && options.goodsOnly) {
    return { ok: false, error: 'circle.ms 주소가 있는 부스가 없습니다. 즐겨찾기를 스캔해 가져온 부스만 읽을 수 있습니다.', reason: 'NO_CIRCLE_URL' };
  }

  if (targets.length === 0) {
    const msg = `부스 ${allBooths.length}곳 모두 채택한 인포가 있어 찾을 부스가 없습니다. 다시 찾으려면 대시보드에서 [채택한 부스 건너뛰기]를 끄거나 부스의 [재수집]을 누르세요.`;
    await log('warn', msg);
    return { ok: false, error: msg, reason: 'ALL_RESOLVED' };
  }

  if (options.skipAdopted && !options.goodsOnly && targets.length < allBooths.length) {
    await log('info', `이미 인포를 채택한 ${allBooths.length - targets.length}곳은 건너뜁니다.`);
  }
  startCollectionJob(targets, options)
    .catch((err) => log('error', `수집 작업 치명적 오류: ${err.message}`));
  return { ok: true, total: targets.length };
}

async function startCollectionJob(targets, options) {
  const settings = await getSettings();

  runState = {
    running: true,
    stopRequested: false,
    phase: 'collecting',
    current: 0,
    total: targets.length,
    currentBoothName: '',
    xBlocked: false,
    xBlockReason: '',
    startedAt: Date.now()
  };
  broadcast({});
  if (options.goodsOnly) await log('info', `판매 목록 읽기 시작: 부스 ${targets.length}곳의 circle.ms 페이지만 봅니다.`);
  else await log('info', `수집 시작: 총 ${targets.length}개 부스 (circle.ms=${settings.sources.circleMs}, pixiv=${settings.sources.pixiv}, X=${settings.sources.x})`);

  let xWorkerTabId = null;
  let circleMsWorkerTabId = null;
  const markedUrls = await getMarkedUrls();
  const refilterExisting = async (booth) => {
    const { removed } = await refilterBooth(booth, settings, markedUrls);
    if (removed) await log('muted', `[거르기] ${booth.circleName}: 기존 이미지 ${removed}장을 걸렀습니다.`, booth.id);
  };

  try {
    for (let i = 0; i < targets.length; i++) {
      if (runState.stopRequested) {
        await log('warn', '사용자에 의해 수집이 중단되었습니다.');
        break;
      }

      let booth = await getBooth(targets[i].id) || targets[i];
      runState.current = i + 1;
      runState.currentBoothName = booth.circleName;
      broadcast({});

      try {
        // Step 1: circle.ms booth detail
        if ((settings.sources.circleMs || options.goodsOnly) && booth.circleUrl) {
          runState.phase = 'circle.ms';
          broadcast({});
          const res = await fetchCircleMsDetail(booth, settings, () => circleMsWorkerTabId, (id) => { circleMsWorkerTabId = id; });
          if (res.data) {
            await keepCovers(res.data.goods);
            booth = mergeBoothRecord(booth, res.data);
            // Titles are matched against the event code, so an old saved code would find nothing
            if (comiketNumber(res.data.eventCode) > (comiketNumber(settings.eventCode) ?? Infinity)) {
              await log('warn', `설정의 행사 코드는 ${settings.eventCode}인데 circle.ms 페이지는 ${res.data.eventCode}입니다. 이번 수집은 ${res.data.eventCode}로 찾습니다. (설정에서 행사 코드를 바꿔 주세요)`);
              settings.eventCode = res.data.eventCode;
            }
            await refilterExisting(booth);
            const r = await applyCircleMsImages(booth, res.data, settings);
            const detail = `${res.detail}${res.imageCount ? ` 중 인포 ${r.kept}장` : ''}${goodsDetail(res.data)}`;
            booth.attempts.circleMs = {
              status: r.kept > 0 ? 'found' : 'no_image',
              detail,
              ts: Date.now()
            };
            await log('info', `[circle.ms] ${booth.circleName}: ${detail}`, booth.id);
          } else {
            booth.attempts.circleMs = { status: 'error', detail: res.detail, ts: Date.now() };
            await log('warn', `[circle.ms] ${booth.circleName}: ${res.detail}`, booth.id);
            if (options.goodsOnly && res.needsLogin) {
              await log('error', 'circle.ms에 로그인한 뒤 다시 눌러 주세요.');
              break;
            }
          }
          await sleep(jitter(settings.circleMs.delayMs || 900));
        }

        if (options.goodsOnly) {
          if (hasAdopted(booth)) Object.assign(booth, { status: boothStatus(booth), needsPrompt: false });
          await putBooth(booth);
          broadcast({ updatedBooth: booth });
          continue;
        }

        if (runState.stopRequested) {
          await putBooth(booth);
          break;
        }

        // Images collected before the info filter existed, or under another event code
        await refilterExisting(booth);

        // Step 2: pixiv
        if (settings.sources.pixiv && (booth.links?.pixiv?.length || 0) > 0) {
          runState.phase = 'pixiv';
          broadcast({});
          try {
            const pRes = await collectFromPixiv(
              booth,
              settings,
              (images, verdict, opts) => screenPost(booth, images, verdict, settings, opts),
              log
            );
            booth.attempts.pixiv = {
              status: pRes.status,
              detail: pRes.detail,
              ts: Date.now()
            };
            await log(pRes.kept ? 'info' : 'muted', `[pixiv] ${booth.circleName}: ${pRes.detail}`, booth.id);
          } catch (err) {
            booth.attempts.pixiv = { status: 'error', detail: err.message, ts: Date.now() };
            await log('error', `[pixiv] ${booth.circleName}: ${err.message}`, booth.id);
            if (err.code === 'RATE_LIMIT') {
              await log('warn', 'pixiv 요청 제한으로 15초 대기합니다.');
              await sleep(15000);
            }
          }
        } else if (settings.sources.pixiv) {
          booth.attempts.pixiv = { status: 'skipped', detail: 'pixiv 링크 없음', ts: Date.now() };
        }

        if (runState.stopRequested) {
          await putBooth(booth);
          break;
        }

        // Step 3: X (opt-in, single reused inactive tab)
        const hasFoundHigh = (booth.images || []).some((img) => img.confidence === 'high' && img.approved !== false);
        const shouldCheckX =
          settings.sources.x &&
          !runState.xBlocked &&
          (!settings.x.onlyIfMissing || !hasFoundHigh);

        if (shouldCheckX) {
          runState.phase = 'x';
          broadcast({});
          const xRes = await collectFromX(
            booth,
            settings,
            () => xWorkerTabId,
            (id) => { xWorkerTabId = id; }
          );
          if (xRes.blocked) {
            runState.xBlocked = true;
            runState.xBlockReason = xRes.reason;
            booth.attempts.x = { status: 'blocked', detail: xRes.reason, ts: Date.now() };
            await log('error', `[X 중단] ${xRes.reason} — 남은 부스는 X 탐색을 건너뛰고 Gemini 프롬프트 대상으로 유지합니다.`, booth.id);
          } else {
            booth.attempts.x = { status: xRes.status, detail: xRes.detail, ts: Date.now() };
            await log(xRes.kept ? 'info' : 'muted', `[X] ${booth.circleName}: ${xRes.detail}`, booth.id);
          }
          if (xRes.status !== 'skipped') await sleep(jitter(settings.x.delayMs || 4200, 0.2));
        }

        // Recompute overall booth status
        booth.status = boothStatus(booth);
        booth.needsPrompt = booth.status === 'missing' || booth.status === 'candidate' || booth.status === 'error';

        // Pre-cache images in IndexedDB for offline viewing, PDF export, and phone transfer
        if (settings.images.embedInHtml !== false) {
          const toCache = [];
          if (booth.circleCutUrl) toCache.push(booth.circleCutUrl);
          for (const img of booth.images || []) {
            if (img.url && img.approved !== false) toCache.push(img.url);
          }
          for (const url of [...new Set(toCache)].slice(0, 8)) {
            try {
              await fetchAndCacheImage(url, {
                maxWidth: settings.images.maxWidth,
                jpegQuality: settings.images.jpegQuality
              });
            } catch {
              // Non-fatal: keep external URL fallback
            }
          }
        }

        await putBooth(booth);
        broadcast({ updatedBooth: booth });
      } catch (err) {
        booth.lastError = err.message;
        booth.status = 'error';
        booth.needsPrompt = true;
        await putBooth(booth);
        await log('error', `${booth.circleName} 처리 오류: ${err.message}`, booth.id);
        broadcast({ updatedBooth: booth });
      }
    }
  } finally {
    if (xWorkerTabId !== null) {
      await chrome.tabs.remove(xWorkerTabId).catch(() => {});
    }
    if (circleMsWorkerTabId !== null) {
      await chrome.tabs.remove(circleMsWorkerTabId).catch(() => {});
    }
    runState.running = false;
    runState.phase = 'idle';
    runState.currentBoothName = '';
    broadcast({});
    await log('info', `수집 완료 (${runState.current}/${runState.total})`);
  }
}

async function fetchCircleMsDetail(booth, settings, getTabId, setTabId) {
  try {
    const res = await fetch(booth.circleUrl, { credentials: 'include' });
    if (!res.ok) {
      return { data: null, imageCount: 0, detail: `HTTP ${res.status}` };
    }
    const html = await res.text();
    await ensureOffscreen();
    const parsed = await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'PARSE_CIRCLE_DETAIL_HTML',
      html,
      baseUrl: res.url || booth.circleUrl
    });

    if (parsed?.ok && parsed.data && !parsed.data.isLoginWall) {
      const d = parsed.data;
      if (hasDetail(d) || !settings.circleMs.useTabFallback) {
        return {
          data: d,
          imageCount: d.images?.length || 0,
          detail: `링크(X:${d.links?.x?.length || 0}, pixiv:${d.links?.pixiv?.length || 0}) / 이미지 ${d.images?.length || 0}장`
        };
      }
    }

    if (parsed?.data?.isLoginWall) {
      return { data: null, imageCount: 0, needsLogin: true, detail: 'circle.ms 로그인이 필요합니다.' };
    }

    // Fallback: SPA / dynamic rendering via a single reused inactive tab
    if (settings.circleMs.useTabFallback) {
      let tabId = getTabId();
      if (tabId === null) {
        const tab = await chrome.tabs.create({ url: booth.circleUrl, active: false });
        tabId = tab.id;
        setTabId(tabId);
      } else {
        await chrome.tabs.update(tabId, { url: booth.circleUrl });
      }
      await waitForTabLoad(tabId, 12000);
      const tabRes = await readDetailTab(tabId, booth.circleUrl);
      if (tabRes?.ok && !tabRes.isLoginWall) {
        return {
          data: tabRes,
          imageCount: tabRes.images?.length || 0,
          detail: `(탭) 링크(X:${tabRes.links?.x?.length || 0}, pixiv:${tabRes.links?.pixiv?.length || 0}) / 이미지 ${tabRes.images?.length || 0}장`
        };
      }
    }

    return { data: parsed?.data || null, imageCount: 0, detail: '상세 데이터 추출 제한됨' };
  } catch (err) {
    return { data: null, imageCount: 0, detail: err.message };
  }
}

const hasDetail = (d) => Boolean(d.space || d.links?.x?.length || d.links?.pixiv?.length || d.images?.length || d.goods?.length);

/** The page fills itself in after loading, sooner or later: look again until this booth is there. */
async function readDetailTab(tabId, url) {
  const wanted = url.match(/(?<!Perma)\/Circle\/(\d+)/i)?.[1];
  let last = null;
  for (let i = 0; i < 10; i++) {
    await sleep(700);
    const res = await chrome.tabs.sendMessage(tabId, { type: 'CIRCLE_MS_PARSE_DETAIL' }).catch(() => null); // between two pages
    if (!res?.ok || (wanted && res.id && res.id !== wanted)) continue; // still the booth before this one
    last = res;
    if (res.isLoginWall || hasDetail(res)) break;
  }
  return last;
}

function goodsDetail(d) {
  if (d.goods?.length) return ` / 판매 목록 ${d.goods.filter((g) => g.name).length}개`;
  return d.goodsUnread ? ' / 판매 목록이 있지만 형식을 읽지 못함' : '';
}

/**
 * circle.ms gives out addresses of its pictures that stop working after an hour or two, so covers are
 * stored right away, under the address without its expiring part. No cover is fine: the item stays.
 */
async function keepCovers(goods) {
  for (const g of goods || []) {
    const { coverUrl } = g;
    delete g.coverUrl;
    if (!coverUrl) continue;
    const key = coverUrl.split('?')[0];
    if (await fetchAndCacheImage(coverUrl, { key, maxWidth: 400 }).catch(() => null)) g.cover = key;
  }
}

const PROMISING = 0.6; // layout score that makes a bare picture worth opening its post

/**
 * X step for one booth: the accounts linked on circle.ms or on the author's pixiv profile, then
 * accounts carrying the author's name, when they turn out to be the same author.
 */
async function collectFromX(booth, settings, getTabId, setTabId) {
  const tab = {
    handle: '',
    read: (path, options = {}) =>
      askXPage(`https://x.com/${tab.handle}${path}`, {
        type: 'X_READ_POSTS',
        options: { handle: tab.handle, maxAgeDays: settings.pixiv?.recencyDays ?? 60, maxPosts: settings.x.maxTweetsPerProfile || 20, ...options }
      }, getTabId, setTabId),
    pause: () => sleep(jitter(settings.x.delayMs || 4200, 0.2))
  };
  const linked = () => dedupeStrings((booth.links?.x || []).map(extractXHandle).filter(Boolean));

  let pixiv = null;
  const uid = (booth.links?.pixiv || []).map(extractPixivUserId).find(Boolean);
  const readPixiv = async () => (pixiv ??= uid ? await readAuthorProfile(uid).catch(() => ({})) : {});
  if (!linked().length && (await readPixiv()).xUrl && extractXHandle(pixiv.xUrl)) {
    booth.links = { ...booth.links, x: [`https://x.com/${extractXHandle(pixiv.xUrl)}`] };
    await log('info', `[X] ${booth.circleName}: pixiv 프로필에 적힌 X 계정 @${extractXHandle(pixiv.xUrl)}`, booth.id);
  }

  let result = { status: 'skipped', kept: 0, detail: 'X 링크 없음' };
  if (linked().length) {
    tab.handle = linked()[0];
    result = await collectFromAccount(booth, tab, settings);
    if (result.blocked || result.status === 'found') return result;
  }
  if (settings.x.searchByName === false || runState.xSearchOff || runState.stopRequested) return result;

  const name = (booth.authorName || '').trim() || booth.circleName;
  if (linked().length) await tab.pause();
  const search = await askXPage(`https://x.com/search?q=${encodeURIComponent(name)}&src=typed_query&f=user`, { type: 'X_FIND_PEOPLE', options: {} }, getTabId, setTabId);
  if (search.blocked) {
    // Searching needs a login even where profiles do not, so only this step is given up
    runState.xSearchOff = true;
    await log('warn', `[X] 작가 이름으로 계정을 찾지 못합니다 (${search.reason}). 이 단계는 건너뛰고 나머지는 계속합니다.`);
    return result;
  }
  const skip = new Set([...linked(), ...(booth.notAccounts || [])].map((h) => h.toLowerCase()));
  const sure = (p) => mentionsSpace(`${p.name} ${p.bio}`, booth);
  const people = (search.people || [])
    .filter((p) => !skip.has(p.handle.toLowerCase()) && (sure(p) || sameName(p.name, name) || sameName(p.bio, booth.circleName)))
    .sort((a, b) => sure(b) - sure(a))
    .slice(0, 3);
  let details = `'${name}' 이름으로 찾은 계정 ${people.length}개`;
  booth.accounts = [];
  for (const person of people) {
    if (runState.stopRequested) break;
    await tab.pause();
    tab.handle = person.handle;
    const page = await tab.read('');
    if (page.blocked) return { blocked: true, reason: page.reason || 'X 접근 제한' };
    if (!page.checked) continue;
    let why = textEvidence(booth, page);
    if (!why) {
      const known = [booth.circleCutUrl, ...(booth.images || []).filter((im) => im.source !== 'x').map((im) => im.url).slice(0, 4), (await readPixiv()).avatar];
      const shown = [page.avatar, page.banner, ...page.posts.flatMap((p) => p.mediaUrls.slice(0, 2)).slice(0, 10)];
      if (await sharesPicture(known, shown)) why = '같은 그림을 씀';
    }
    if (why) {
      booth.links = { ...booth.links, x: dedupeStrings([`https://x.com/${person.handle}`, ...(booth.links?.x || [])]) };
      await log('info', `[X] ${booth.circleName}: 이름으로 찾은 @${person.handle} — ${why}, 같은 작가로 봅니다.`, booth.id);
      const found = await collectFromAccount(booth, tab, settings, page);
      if (found.blocked) return found;
      return { ...found, detail: `${found.detail} (이름으로 찾음: ${why})` };
    }
    // Not certain: only what names this event's sheet, and only as something to look at
    const posts = page.posts.filter((p) => titleVerdict({ title: p.text || '', postedAt: p.postedAt }, settings).thisEvent);
    const r = await screenXPosts(booth, person.handle, posts, settings, { adopt: false, limit: 2 });
    if (r.kept) {
      booth.accounts.push({ handle: person.handle, name: (page.name || person.name).slice(0, 80), avatar: page.avatar || person.avatar || '' });
      result = { ...result, status: 'candidate', kept: result.kept + r.kept };
    }
  }
  if (booth.accounts.length) details += `, 같은 작가인지 확인이 필요한 계정 ${booth.accounts.length}개`;
  return { ...result, detail: `${result.detail} / ${details}` };
}

/**
 * Looks through the author's own pages like a visitor would: the profile first (pinned and latest
 * posts, with their text), then, if no sheet turned up, the media tab, where only pictures are shown.
 */
async function collectFromAccount(booth, tab, settings, page = null) {
  const { handle } = tab;
  page ??= await tab.read('');
  if (page.blocked) return { blocked: true, reason: page.reason || 'X 접근 제한' };
  if (page.notFound || page.protected) return { status: 'missing', kept: 0, detail: `@${handle}: ${page.reason}` };
  if (!page.checked) {
    return { status: 'missing', kept: 0, detail: `@${handle}: 글을 읽지 못했습니다 (글이 없거나 X 화면이 바뀌었을 수 있음)` };
  }
  if (page.loggedOut && !runState.xLoggedOutNoted) {
    runState.xLoggedOutNoted = true;
    await log('warn', '[X] 로그인하지 않은 상태라 작가마다 고정 글과 최신 글 몇 개만 보입니다. 이 브라우저에서 X에 로그인하면 더 많은 글을 확인합니다.');
  }

  const total = { kept: 0, adopted: 0, dropped: 0 };
  const add = (r) => { for (const k of Object.keys(total)) total[k] += r[k]; };
  add(await screenXPosts(booth, handle, page.posts, settings));
  let pictures = page.posts.length;

  if (!total.adopted && !page.loggedOut && !runState.stopRequested) {
    await tab.pause();
    const media = await tab.read('/media');
    const known = new Set(page.posts.map((p) => p.id));
    const oldest = Date.now() - (settings.pixiv?.recencyDays ?? 60) * 864e5;
    const fresh = (media.posts || []).filter((p) => !known.has(p.id) && Date.parse(p.postedAt) >= oldest);
    pictures += fresh.length;
    const looks = await Promise.all(fresh.map((p) => inspectImage({ url: p.mediaUrls[0] })));
    const best = fresh
      .map((p, i) => ({ ...p, fit: looks[i]?.prose ? 0 : looks[i]?.fit || 0 }))
      .filter((p) => p.fit >= PROMISING)
      .sort((a, b) => b.fit - a.fit)
      .slice(0, 2);
    for (const p of best) {
      if (total.adopted || runState.stopRequested) break;
      // The post itself has the words and the rest of its pictures
      await tab.pause();
      const res = await tab.read(`/status/${p.id}`, { maxSteps: 0 });
      if (res.blocked) return { blocked: true, reason: res.reason || 'X 접근 제한' };
      add(await screenXPosts(booth, handle, [(res.posts || []).find((x) => x.id === p.id) || p], settings));
    }
  }

  return {
    status: total.adopted ? 'found' : total.kept ? 'candidate' : 'missing',
    kept: total.kept,
    detail: `@${handle}: 이미지 글 ${pictures}개 확인 / 인포 ${total.kept}장${total.dropped ? ` (거름 ${total.dropped}장)` : ''}`
  };
}

/** Open an x.com page in the one background tab used for X and have the content script read it. */
async function askXPage(url, message, getTabId, setTabId) {
  let tabId = getTabId();
  if (tabId === null) {
    const tab = await chrome.tabs.create({ url, active: false });
    tabId = tab.id;
    setTabId(tabId);
  } else {
    await chrome.tabs.update(tabId, { url });
    await sleep(300); // until then the tab still reports the previous page as loaded
  }
  await waitForTabLoad(tabId, 14000);
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) || {};
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content/x.js'] });
    } catch {
      return { blocked: true, reason: 'X가 페이지를 열어 주지 않음 (접속 거부, 요청 제한 또는 네트워크 문제)' };
    }
    return (await chrome.tabs.sendMessage(tabId, message)) || {};
  }
}

/** Best titled posts first; once a sheet is adopted, less certain posts are not looked at. */
async function screenXPosts(booth, handle, found, settings, { adopt = true, limit = settings.x.maxImagesPerBooth || 4 } = {}) {
  const total = { kept: 0, adopted: 0, dropped: 0 };
  const posts = found
    .filter((p) => p.mediaUrls?.length)
    .map((p) => ({ ...p, verdict: titleVerdict({ source: 'x', title: p.text || '', postedAt: p.postedAt }, settings) }))
    .filter((p) => p.verdict.ok)
    .sort((a, b) => verdictRank(a.verdict) - verdictRank(b.verdict) || String(b.postedAt).localeCompare(String(a.postedAt)));
  let adoptedRank = Infinity;
  for (const p of posts) {
    if (total.kept >= limit || verdictRank(p.verdict) > adoptedRank) break;
    const images = p.mediaUrls.map((url) => ({
      url,
      thumbUrl: url,
      source: 'x',
      sourceUrl: p.tweetUrl,
      title: `X @${handle}`,
      caption: (p.text || '').slice(0, 220),
      postedAt: p.postedAt,
      account: handle
    }));
    const r = await screenPost(booth, images, p.verdict, settings, { limit: limit - total.kept, adopt });
    if (r.adopted > 0) adoptedRank = verdictRank(p.verdict);
    for (const k of Object.keys(total)) total[k] += r[k];
  }
  return total;
}

/** circle.ms images have no post title, so only a label, file name or heading saying お品書き counts. */
async function applyCircleMsImages(booth, parsed, settings) {
  const total = { kept: 0, adopted: 0, dropped: 0 };
  for (const found of parsed.images || []) {
    let img = found;
    if (isSignedUrl(img.url)) {
      const key = img.url.split('?')[0];
      const saved = await fetchAndCacheImage(img.url, { key, maxWidth: settings.images.maxWidth, jpegQuality: settings.images.jpegQuality }).catch(() => null);
      if (!saved) continue; // its address will not work later either
      img = { ...img, url: key, thumbUrl: key };
    }
    let verdict = titleVerdict({ title: img.title || '' }, settings);
    // The page also shows the author's older pixiv posts: a title naming another event is not overruled
    if (!verdict.ok && img.isShinagaki && !/^다른 행사/.test(verdict.reason)) verdict = { ok: true, level: 'sheet', reason: '제목에 お品書き' };
    const image = {
      url: img.url,
      thumbUrl: img.thumbUrl || img.url,
      source: 'circle.ms',
      sourceUrl: img.sourceUrl || booth.circleUrl,
      title: img.title || 'circle.ms 이미지',
      caption: img.caption || '',
      labelled: Boolean(img.isShinagaki)
    };
    const r = await screenPost(booth, [image], verdict, settings);
    for (const k of Object.keys(total)) total[k] += r[k];
  }
  return total;
}

/** Images with circles drawn on them are the user's work; the filter never takes them away. */
async function getMarkedUrls() {
  const plans = Object.values(await getAllPlans());
  return new Set(
    plans.flatMap((p) => Object.entries(p?.marks || {}).filter(([, m]) => m?.length).map(([url]) => url))
  );
}

/** Run the info filter over everything collected so far. */
async function refilterJob() {
  const settings = await getSettings();
  const markedUrls = await getMarkedUrls();
  const ids = (await getAllBooths()).filter((b) => b.images?.length || b.filtered?.length).map((b) => b.id);
  const total = { removed: 0, restored: 0 };
  runState = { ...runState, running: true, stopRequested: false, phase: '인포만 남기기', current: 0, total: ids.length, currentBoothName: '', xBlocked: false };
  broadcast({});
  try {
    for (const id of ids) {
      if (runState.stopRequested) break;
      const booth = await getBooth(id);
      if (!booth) continue;
      runState.current++;
      runState.currentBoothName = booth.circleName;
      broadcast({});
      const r = await refilterBooth(booth, settings, markedUrls);
      total.removed += r.removed;
      total.restored += r.restored;
      await putBooth(booth);
    }
  } finally {
    runState.running = false;
    runState.phase = 'idle';
    runState.currentBoothName = '';
    broadcast({ boothsUpdated: true });
  }
  await log('info', `인포만 남기기 완료 (행사 코드 ${settings.eventCode || '없음'}): ${total.removed}장 거름${total.restored ? `, ${total.restored}장 되살림` : ''}`);
  return { ok: true, ...total };
}

async function waitForTabLoad(tabId, timeoutMs = 12000) {
  const tab = await chrome.tabs.get(tabId);
  if (tab.status === 'complete') return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, timeoutMs);
    const listener = (updatedId, info) => {
      if (updatedId === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function cacheAllImagesJob(boothIds) {
  const settings = await getSettings();
  const booths = await getAllBooths();
  const idSet = Array.isArray(boothIds) ? new Set(boothIds.map(String)) : null;
  const targets = booths.filter((b) => (idSet ? idSet.has(String(b.id)) : true));
  if (!idSet) {
    // Booths that only merged friends have
    for (const b of Object.values((await getTeam()).booths)) targets.push({ images: b.images.map((im) => ({ url: im.key })) });
  }
  let ok = 0;
  let fail = 0;

  for (const booth of targets) {
    const urls = [];
    if (booth.circleCutUrl) urls.push(booth.circleCutUrl);
    for (const img of booth.images || []) {
      if (img.approved !== false && img.url) urls.push(img.url);
    }
    for (const url of [...new Set(urls)]) {
      try {
        await fetchAndCacheImage(url, {
          maxWidth: settings.images.maxWidth,
          jpegQuality: settings.images.jpegQuality
        });
        ok++;
      } catch {
        fail++;
      }
    }
  }
  await log('info', `이미지 오프라인 캐시 완료: 성공 ${ok}건, 실패 ${fail}건`);
  return { ok: true, cached: ok, failed: fail };
}
