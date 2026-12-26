// Connects the planner, "같이 가기" and "내 기기" panels to the data stored on this device.
// Used by the extension's planner page and by the phone app. The page provides #viewTabs, #planner,
// #team and #device.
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
import { mountDevicePanel } from './device-panel.js';
import { mountTeamPanel } from './team-panel.js';

const el = (id) => document.getElementById(id);
const VIEWS = ['gallery', 'route', 'team', 'device'];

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
    goods: b.goods || [],
    images: (b.images || [])
      .filter((im) => im.approved === true && im.url)
      .map((im) => ({ key: im.url, title: im.title || '', source: im.source || '', sourceUrl: im.sourceUrl || '' }))
  };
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

/**
 * plannerOptions: extra options for ShinagakiPlanner.mount; galleryNotice(booths) → string
 * onShow(view): called whenever another tab is opened
 * Returns { show(view), reload(), hasData() }.
 */
export async function startPlanner({ plannerOptions = {}, galleryNotice, onShow } = {}) {
  let settings = await getSettings();
  const plans = await getAllPlans();
  const loadBooths = async () => (await getAllBooths()).map(toPlannerBooth);
  let booths = await loadBooths();
  let team = await getTeam();
  const boothOf = (id) => booths.find((b) => b.id === id);
  const dayOf = (id) => (boothOf(id) || team.booths[id])?.day;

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
    galleryNotice: () => galleryNotice?.(booths) || '',
    layoutNotice: () => {
      const btn = document.createElement('button');
      btn.className = 'btn small';
      btn.textContent = '행사 코드를 C109로 바꾸기';
      btn.onclick = async () => {
        settings = await saveSettings({ eventCode: 'C109' });
        planner.setData({ booths, eventCode: settings.eventCode });
      };
      const box = document.createElement('span');
      box.append(`행사 코드가 ${settings.eventCode || '(없음)'}로 되어 있어 블록·번호 순서로만 정렬했습니다. 배치도 데이터는 C109만 들어 있습니다.`, btn);
      return box;
    },
    ...plannerOptions
  });

  /** Read everything again after another panel or page changed it. */
  async function reload() {
    let stored;
    [settings, booths, team, stored] = await Promise.all([getSettings(), loadBooths(), getTeam(), getAllPlans()]);
    for (const id of Object.keys(plans)) delete plans[id];
    Object.assign(plans, stored); // the planner keeps using this same object
    planner.setData({ booths, team, prefs: await getPlannerPrefs(), eventCode: settings.eventCode });
    await teamPanel.refresh();
  }

  const teamPanel = mountTeamPanel(el('team'), {
    ownPicks: () => Object.keys(plans).filter((id) => plans[id].checked).map(dayOf).filter(Boolean),
    dayOf: (id) => dayOf(id) || '미분류',
    colorOf: (id) => planner.colorOf(id),
    changed: reload,
    openRoute: () => {
      planner.setData({ prefs: { person: 'all' } });
      show('route');
    }
  });
  mountDevicePanel(el('device'), { changed: reload });

  function show(view) {
    document.querySelectorAll('#viewTabs .tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.view === view);
      t.setAttribute('aria-pressed', String(t.dataset.view === view));
    });
    history.replaceState(history.state, '', `#${view}`);
    el('planner').hidden = view === 'team' || view === 'device';
    el('team').hidden = view !== 'team';
    el('device').hidden = view !== 'device';
    if (view === 'team') teamPanel.refresh();
    else if (view !== 'device') planner.show(view);
    window.scrollTo(0, 0);
    onShow?.(view);
  }
  document.querySelectorAll('#viewTabs .tab').forEach((t) => {
    t.onclick = () => show(t.dataset.view);
  });

  return {
    show: (view) => show(VIEWS.includes(view) ? view : 'gallery'),
    reload,
    hasData: () => booths.length > 0 || team.members.length > 0,
    openPdf: () => planner.openPdf()
  };
}
