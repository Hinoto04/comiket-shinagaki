// Extension host page for the shopping planner (gallery → circle → route, alone or with friends).
import { COLOR_TAG_MAP } from '../lib/constants.js';
import {
  getAllBooths,
  getAllPlans,
  getBooth,
  getCachedImage,
  getPlannerPrefs,
  getSettings,
  getTeam,
  putBooth,
  savePlan,
  savePlannerPrefs,
  saveSettings
} from '../lib/storage.js';
import { exportReport } from '../lib/export-report.js';
import { mountTeamPanel } from './team-panel.js';

const el = (id) => document.getElementById(id);

function toPlannerBooth(b) {
  return {
    id: String(b.id),
    circleName: b.circleName || '',
    authorName: b.authorName || '',
    day: b.day || '미분류',
    hall: b.hall || '',
    space: b.space || '',
    colorHex: COLOR_TAG_MAP[b.colorTag]?.hex || '',
    circleUrl: b.circleUrl || '',
    cut: b.circleCutUrl || '',
    memo: b.memo || '',
    visited: Boolean(b.visited),
    waiting: (b.images || []).some((im) => im.approved !== true),
    items: b.items || [],
    images: (b.images || [])
      .filter((im) => im.approved === true && im.url)
      .map((im) => ({ key: im.url, title: im.title || '', source: im.source || '', sourceUrl: im.sourceUrl || '' }))
  };
}

async function loadBooths() {
  return (await getAllBooths()).map(toPlannerBooth);
}

// Cached data URLs become blob URLs so that hundreds of infos don't pile up as strings in the DOM.
const blobUrls = new Map();
async function resolveSrc(key) {
  if (blobUrls.has(key)) return blobUrls.get(key);
  const dataUrl = await getCachedImage(key);
  if (!dataUrl) return key.startsWith('local://') ? '' : key;
  const url = URL.createObjectURL(await (await fetch(dataUrl)).blob());
  blobUrls.set(key, url);
  return url;
}

function layoutNotice(onFixed) {
  return () => {
    const code = settings.eventCode || '(없음)';
    const box = document.createElement('span');
    const btn = document.createElement('button');
    btn.className = 'btn small';
    btn.textContent = '행사 코드를 C109로 바꾸기';
    btn.onclick = async () => {
      settings = await saveSettings({ eventCode: 'C109' });
      onFixed();
    };
    box.append(`행사 코드가 ${code}로 되어 있어 블록·번호 순서로만 정렬했습니다. 배치도 데이터는 C109만 들어 있습니다.`, btn);
    return box;
  };
}

let settings = await getSettings();
const plans = await getAllPlans();
let booths = await loadBooths();
let team = await getTeam();
const boothOf = (id) => booths.find((b) => b.id === id);

const planner = globalThis.ShinagakiPlanner.mount(el('planner'), {
  booths,
  plans,
  team,
  meSuffix: ' (나)',
  prefs: await getPlannerPrefs(),
  eventCode: settings.eventCode,
  resolveSrc,
  savePlan,
  savePrefs: savePlannerPrefs,
  // Same field as the dashboard's "방문 완료"
  getVisited: (id) => Boolean(boothOf(id)?.visited),
  setVisited: async (id, on) => {
    boothOf(id).visited = on;
    const record = await getBooth(id);
    if (record) await putBooth({ ...record, visited: on });
  },
  getMemo: (id) => boothOf(id)?.memo || '',
  galleryNotice: () => {
    const n = booths.filter((b) => !b.images.length && b.waiting).length;
    return n ? `채택한 인포만 보입니다. 아직 채택하지 않은 후보만 있는 부스가 ${n}곳 있으니, 대시보드의 [후보 검토]에서 채택해 주세요.` : '';
  },
  layoutNotice: layoutNotice(() => planner.setData({ booths, eventCode: settings.eventCode }))
});

const teamPanel = mountTeamPanel(el('team'), {
  ownPicks: () => Object.keys(plans).filter((id) => plans[id].checked).map(dayOf).filter(Boolean),
  dayOf: (id) => dayOf(id) || '미분류',
  colorOf: (id) => planner.colorOf(id),
  changed: async () => {
    settings = await getSettings();
    [booths, team] = await Promise.all([loadBooths(), getTeam()]);
    planner.setData({ booths, team, prefs: await getPlannerPrefs(), eventCode: settings.eventCode });
    await teamPanel.refresh();
  },
  openRoute: () => {
    planner.setData({ prefs: { person: 'all' } });
    show('route');
  }
});
const dayOf = (id) => (boothOf(id) || team.booths[id])?.day;

function show(view) {
  document.querySelectorAll('#viewTabs .tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.view === view);
    t.setAttribute('aria-pressed', String(t.dataset.view === view));
  });
  location.replace(`#${view}`);
  el('planner').hidden = view === 'team';
  el('team').hidden = view !== 'team';
  if (view === 'team') teamPanel.refresh();
  else planner.show(view);
  window.scrollTo(0, 0);
}
document.querySelectorAll('#viewTabs .tab').forEach((t) => {
  t.onclick = () => show(t.dataset.view);
});
show(['#route', '#team'].includes(location.hash) ? location.hash.slice(1) : 'gallery');

// Infos may keep arriving while the user is choosing; never swap the page under their hands.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'PROGRESS_UPDATE' && (msg.updatedBooth || msg.boothsUpdated)) el('reloadBtn').hidden = false;
});
el('reloadBtn').onclick = async () => {
  el('reloadBtn').hidden = true;
  settings = await getSettings();
  booths = await loadBooths();
  planner.setData({ booths, eventCode: settings.eventCode });
};

el('exportBtn').onclick = async () => {
  el('exportBtn').disabled = true;
  try {
    if (!(await exportReport())) alert('내보낼 부스가 없습니다.');
  } catch (err) {
    alert(`내보내기 실패: ${err.message}`);
  } finally {
    el('exportBtn').disabled = false;
  }
};
