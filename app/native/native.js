// What the phone app gains when it runs as the Android app: logging in, reading favorites and collecting.
import { getLogs, getSettings, saveSettings } from '../../lib/storage.js';
import { h, panelTools } from '../../ui/dom.js';
import { collector } from './collector.js';
import { ask, onEvent } from './shell.js';

const SITES = {
  circle: { name: 'circle.ms', url: 'https://webcatalog.circle.ms/' },
  pixiv: { name: 'pixiv', url: 'https://accounts.pixiv.net/login?lang=ko' },
  x: { name: 'X', url: 'https://x.com/login' }
};

// ---------- small things a page inside an app cannot do ----------

const tellTheme = () => {
  const light = document.documentElement.dataset.theme === 'light';
  ask('theme', { light, color: light ? '#f1f5f9' : '#0b1120' });
};
new MutationObserver(tellTheme).observe(document.documentElement, { attributeFilter: ['data-theme'] });
tellTheme();
window.print = () => ask('print', { name: document.title });

const CHUNK = 768 * 1024; // a multiple of 3, so the pieces join into one base64 text
const base64 = (blob) =>
  new Promise((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(blob);
  });

/** Hand a file to the app. Returns { send(), save() }; save() resolves to false when the user backs out. */
export async function handOver(blob, name, onProgress = () => {}) {
  await ask('file.begin', { name });
  for (let at = 0; at < blob.size; at += CHUNK) {
    await ask('file.add', { data: await base64(blob.slice(at, at + CHUNK)) });
    onProgress(Math.min(1, (at + CHUNK) / blob.size));
  }
  return { send: () => ask('file.send'), save: () => ask('file.save') };
}

// ---------- collecting ----------

/** host: { reload() → show changed booths, hasData() } */
export function collectCard(host) {
  const { result, say, work } = panelTools();
  const button = (label, onclick, cls = '') => h('button', { type: 'button', class: `pl-btn ${cls}`, onclick }, label);
  let shown = null; // the page the user is looking at: { id, site, busy }

  // --- logins and favorites ---
  const marks = Object.fromEntries(Object.keys(SITES).map((k) => [k, h('span', { class: 'pl-hint' })]));
  async function showLogins() {
    const { pixiv, x } = await ask('logins');
    marks.pixiv.textContent = pixiv ? '로그인됨' : '로그인해야 R-18 인포도 보임';
    marks.x.textContent = x ? '로그인됨' : 'X도 찾을 때만 필요';
    marks.circle.textContent = '즐겨찾기를 읽을 때 필요';
  }
  async function openSite(site) {
    const tab = await ask('tab.create', { url: SITES[site].url, desktop: site === 'circle' });
    shown = { id: tab.id, site, busy: false };
    await ask('tab.show', {
      tab: tab.id,
      action: site === 'circle' ? '이 화면의 즐겨찾기 읽기' : '',
      text: site === 'circle' ? '로그인한 뒤 즐겨찾기 목록을 열고 아래 버튼을 누르세요.' : '로그인을 마치면 [닫기]를 누르세요. 구글 계정으로는 앱 안에서 로그인할 수 없습니다.'
    });
  }
  const status = (text, busy = false) => ask('tab.status', { text, busy });

  async function readFavorites() {
    if (shown.busy) return;
    shown.busy = true;
    const { id } = shown;
    await ask('awake', { on: true });
    await status('즐겨찾기를 읽는 중입니다. 화면을 그대로 두세요.', true);
    const res = await collector.ask({ type: 'SCAN_ACTIVE_CIRCLE_MS_TAB', tabId: id, followPagination: true });
    await ask('awake', { on: false });
    await host.reload();
    if (shown?.id !== id) {
      say('즐겨찾기 화면을 닫아 읽기를 멈췄습니다. 그때까지 읽은 부스는 저장했습니다.', true);
      return;
    }
    shown.busy = false;
    if (!res?.ok) {
      await status(res?.error || '즐겨찾기를 읽지 못했습니다.');
      return;
    }
    shown = null;
    await ask('tab.remove', { tab: id });
    say(`즐겨찾기 ${res.count}곳을 읽었습니다 (위치 확인 ${res.spaceFound ?? '-'}곳, 일차 확인 ${res.dayFound ?? '-'}곳).`);
    await drawRun();
  }
  collector.onScroll((m) => shown?.busy && status(`즐겨찾기를 읽는 중입니다. ${m.pageCountSoFar}곳 찾음`, true));
  onEvent((e) => {
    if (e.event === 'action' && e.id === shown?.id) readFavorites().catch((err) => status(err.message));
    if (e.event === 'closed' && e.id === shown?.id) {
      shown = null;
      showLogins();
    }
  });

  // --- infos ---
  const skip = h('input', { type: 'checkbox', checked: true });
  const useX = h('input', { type: 'checkbox' });
  useX.onchange = () => saveSettings({ sources: { x: useX.checked } });
  const startBtn = button('인포 모으기', () => start({ skipAdopted: skip.checked }), 'on');
  const goodsBtn = button('판매 목록만 읽기', () => start({ goodsOnly: true }));
  const stopBtn = button('멈추기', () => collector.ask({ type: 'STOP_COLLECTION' }));
  const progress = h('p', { role: 'status' });
  const logLines = h('div', { class: 'app-log' });
  let running = false;
  let changed = false;

  async function drawRun() {
    startBtn.disabled = running || !host.hasData();
    goodsBtn.disabled = startBtn.disabled;
    stopBtn.hidden = !running;
    if (!running && !host.hasData()) progress.textContent = '먼저 즐겨찾기를 읽거나 데이터를 불러오세요.';
    else if (!running) progress.textContent = '';
  }
  async function start(options) {
    const res = await collector.ask({ type: 'START_COLLECTION', options });
    if (!res?.ok) say(res?.error || '시작하지 못했습니다.', true);
    else say([]);
  }
  collector.onProgress(async (m) => {
    if (m.log) {
      logLines.append(h('div', { class: m.log.level }, m.log.message));
      while (logLines.childElementCount > 60) logLines.firstChild.remove();
      logLines.scrollTop = logLines.scrollHeight;
    }
    if (m.updatedBooth || m.boothsUpdated) changed = true;
    if (!m.state || shown?.busy) return;
    if (m.state.running) progress.textContent = `${m.state.current}/${m.state.total} ${m.state.currentBoothName} (${m.state.phase}) · 끝날 때까지 앱을 화면에 띄워 두세요.`;
    if (m.state.running === running) return;
    running = m.state.running;
    await ask('awake', { on: running });
    await drawRun();
    if (running) return;
    changed = false;
    await host.reload();
    say('모으기를 마쳤습니다. [고르기]에서 확인하세요.');
  });
  // Show what has been found so far when the user goes to look, not while they are looking.
  document.getElementById('viewTabs').addEventListener('click', () => {
    if (!changed) return;
    changed = false;
    host.reload();
  });

  const copyLog = button('기록 복사', async () => {
    const lines = (await getLogs()).slice(-150).map((l) => `${new Date(l.ts).toLocaleTimeString('ko-KR')} [${l.level}] ${l.message}`);
    await navigator.clipboard.writeText([navigator.userAgent, ...lines].join('\n'));
    say(`기록 ${lines.length}줄을 복사했습니다. 부스 이름이 들어 있습니다.`);
  });

  showLogins();
  drawRun();
  getSettings().then((s) => {
    useX.checked = s.sources.x;
  });
  const row = (site, label) => h('div', { class: 'pl-row' }, button(label, () => openSite(site)), marks[site]);
  return h(
    'section',
    { class: 'pl-team-card' },
    h('h2', null, '인포 모으기 (시험판)'),
    h('p', null, '아래 버튼은 각 사이트의 화면을 앱 안에서 엽니다. 비밀번호는 그 사이트에 직접 입력하며, 앱은 비밀번호를 읽거나 저장하지 않습니다.'),
    h('div', { class: 'app-form' }, row('circle', 'circle.ms 즐겨찾기 열기'), row('pixiv', 'pixiv 로그인'), row('x', 'X 로그인')),
    h('div', { class: 'pl-row', style: 'margin-top:14px' }, startBtn, stopBtn),
    progress,
    h(
      'details',
      { class: 'app-more' },
      h('summary', null, '추가 옵션'),
      h('div', { class: 'pl-row' }, h('label', { class: 'pl-check' }, skip, h('span', null, '채택한 부스 건너뛰기')), h('label', { class: 'pl-check' }, useX, h('span', null, 'X에서도 찾기 (느림)'))),
      h('div', { class: 'pl-row', style: 'margin-top:6px' }, goodsBtn)
    ),
    h('details', { class: 'app-more' }, h('summary', null, '진행 기록'), logLines, h('div', { class: 'pl-row' }, copyLog)),
    result
  );
}
