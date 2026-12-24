import { getAllBooths } from '../lib/storage.js';
import { exportReport } from '../lib/export-report.js';

const elTotal = document.getElementById('sTotal');
const elFound = document.getElementById('sFound');
const elCand = document.getElementById('sCand');
const elMiss = document.getElementById('sMiss');
const elTabStatus = document.getElementById('tabStatus');
const elScanBtn = document.getElementById('scanTabBtn');
const elStartBtn = document.getElementById('startBtn');
const elExportBtn = document.getElementById('exportBtn');
const elDashBtn = document.getElementById('dashboardBtn');
const elMsg = document.getElementById('msg');

let currentTab = null;

async function refreshStats() {
  const booths = await getAllBooths();
  elTotal.textContent = booths.length;
  elFound.textContent = booths.filter((b) => b.status === 'found' || b.status === 'manual').length;
  elCand.textContent = booths.filter((b) => b.status === 'candidate').length;
  elMiss.textContent = booths.filter((b) => b.status === 'missing' || b.status === 'error').length;
}

async function init() {
  await refreshStats();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab;
  if (tab && /circle\.ms/i.test(tab.url || '')) {
    const isDetail = /\/Circle\/\d+/i.test(tab.url);
    elTabStatus.textContent = isDetail
      ? '✅ circle.ms 부스 상세 페이지 감지됨'
      : '✅ circle.ms 페이지 감지됨 (즐겨찾기 스캔 가능)';
    elScanBtn.disabled = false;
  } else {
    elTabStatus.textContent = 'ℹ️ circle.ms 즐겨찾기 페이지를 열면 바로 스캔할 수 있습니다.';
    elScanBtn.disabled = true;
  }

  const stateRes = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  if (stateRes?.state?.running) {
    elMsg.textContent = `수집 중... (${stateRes.state.current}/${stateRes.state.total}) ${stateRes.state.currentBoothName}`;
    elStartBtn.disabled = true;
  }
}

elScanBtn.onclick = async () => {
  if (!currentTab) return;
  elScanBtn.disabled = true;
  elMsg.textContent = 'circle.ms 탭 스캔 중...';
  const res = await chrome.runtime.sendMessage({
    type: 'SCAN_ACTIVE_CIRCLE_MS_TAB',
    tabId: currentTab.id,
    followPagination: true
  });
  elScanBtn.disabled = false;
  if (res?.ok) {
    const meta =
      res.dayFound !== undefined ? ` (일차 ${res.dayFound}/${res.count}, 위치 ${res.spaceFound}/${res.count})` : '';
    elMsg.textContent =
      (res.pages > 1
        ? `완료! 총 ${res.pages}페이지 / ${res.count}개 부스`
        : `완료! ${res.count}개 부스`) + meta;
    await refreshStats();
  } else {
    elMsg.textContent = `오류: ${res?.error || '스캔 실패'}`;
  }
};

elStartBtn.onclick = async () => {
  const booths = await getAllBooths();
  if (booths.length === 0) {
    elMsg.textContent = '등록된 부스가 없습니다. 먼저 [현재 circle.ms 탭 스캔]을 누르거나 대시보드에서 CSV/URL을 가져와 주세요.';
    return;
  }
  elStartBtn.disabled = true;
  const unresolvedCount = booths.filter((b) => b.status !== 'found' && b.status !== 'manual').length;
  const res = await chrome.runtime.sendMessage({
    type: 'START_COLLECTION',
    options: { onlyUnresolved: unresolvedCount > 0 }
  });
  if (res?.ok) {
    elMsg.textContent = `백그라운드 수집을 시작했습니다 (${res.total}개 부스). 대시보드에서 진행 상황을 확인하세요.`;
  } else {
    elStartBtn.disabled = false;
    elMsg.textContent = res?.error || '시작 실패';
  }
};

elExportBtn.onclick = async () => {
  elMsg.textContent = (await exportReport()) ? 'HTML 파일 다운로드가 시작되었습니다.' : '내보낼 부스가 없습니다.';
};

document.getElementById('plannerBtn').onclick = () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('ui/planner.html') });
};

elDashBtn.onclick = () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('ui/dashboard.html') });
};

init();
