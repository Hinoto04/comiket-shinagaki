// Phone app: the shared planner plus what a phone needs — installing, handing files over, adding booths.
import { isAndroidApp, setFileSaver } from '../lib/platform.js';
import { decodeText, parseImportedText } from '../lib/scoring.js';
import { clearAllBooths, clearAllPlans, clearCachedImages, clearTeam, getAllBooths, mergeBoothRecord, putManyBooths } from '../lib/storage.js';
import { h, panelTools } from '../ui/dom.js';
import { startPlanner } from '../ui/planner-host.js';
import { editBooth } from './booth-editor.js';
import { openLayer, openSheet } from './sheet.js';

const el = (id) => document.getElementById(id);
const ua = navigator.userAgent;
const isAndroid = /Android/i.test(ua);
const isApple = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const native = isAndroidApp ? await import('./native/native.js') : null;
const isInstalled = isAndroidApp || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const inMessenger = /KAKAOTALK|Line\/|FBAN|FBAV|Instagram|NAVER\(inapp/i.test(ua);

// The browser may offer installing before the page is ready to show the button.
let installOffer = null;
let onInstallOffer = () => {};
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installOffer = e;
  onInstallOffer();
});

// ---------- handing files over ----------
// Sharing has to start from a tap, and making a file can take longer than a tap counts for. So the
// finished file waits in a sheet for the user to send or save it.
const ANDROID_SHARE_LIMIT = 50 * 1024 * 1024;
async function saveNatively(blob, filename) {
  const out = await native.handOver(blob, filename);
  await new Promise((resolve) => {
    const note = h('p', { role: 'status' }, '구글 드라이브나 메신저로 바로 보내거나, 휴대폰에 저장할 수 있습니다.');
    const save = async () => {
      try {
        if (await out.save()) note.textContent = '저장했습니다.';
      } catch (err) {
        note.textContent = err.message;
      }
    };
    const close = openSheet(
      [
        h('h2', null, '파일이 준비되었습니다'),
        h('p', null, `${filename} (${(blob.size / 1024 / 1024).toFixed(1)}MB)`),
        note,
        h('div', { class: 'app-actions' }, button('📤 보내기', out.send, 'on'), button('💾 휴대폰에 저장', save), button('닫기', () => close()))
      ],
      resolve
    );
  });
}
if (native) setFileSaver(saveNatively);
else setFileSaver(
  (blob, filename) =>
    new Promise((resolve) => {
      // Android browsers pass on only a few file types; plain text is one of them. Its content stays the same.
      const file = isAndroid ? new File([blob], `${filename.replace(/\.json$/, '')}.txt`, { type: 'text/plain' }) : new File([blob], filename, { type: blob.type });
      const canSend = Boolean(navigator.canShare?.({ files: [file] })) && !(isAndroid && blob.size > ANDROID_SHARE_LIMIT);
      const note = h('p', { role: 'status' }, canSend ? '구글 드라이브나 메신저로 바로 보내거나, 휴대폰에 저장할 수 있습니다.' : '휴대폰에 저장한 뒤, 구글 드라이브 앱의 [+] → [업로드]로 올려 주세요.');
      const save = () => {
        const url = URL.createObjectURL(blob);
        h('a', { href: url, download: filename }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        note.textContent = '저장했습니다. 휴대폰의 다운로드 폴더나 파일 앱에서 볼 수 있습니다.';
      };
      const send = async () => {
        try {
          await navigator.share({ files: [file] });
          close();
        } catch (err) {
          if (err.name !== 'AbortError') note.textContent = '이 브라우저에서는 바로 보낼 수 없습니다. 휴대폰에 저장한 뒤 보내 주세요.';
        }
      };
      const close = openSheet(
        [
          h('h2', null, '파일이 준비되었습니다'),
          h('p', null, `${filename} (${(blob.size / 1024 / 1024).toFixed(1)}MB)`),
          note,
          h(
            'div',
            { class: 'app-actions' },
            canSend ? h('button', { type: 'button', class: 'pl-btn on', onclick: send }, '📤 보내기') : null,
            h('button', { type: 'button', class: `pl-btn${canSend ? '' : ' on'}`, onclick: save }, '💾 휴대폰에 저장'),
            h('button', { type: 'button', class: 'pl-btn', onclick: () => close() }, '닫기')
          )
        ],
        resolve
      );
    })
);

// ---------- planner ----------
let layerDone = null;
const edit = (id) =>
  editBooth(id, async () => {
    const y = scrollY;
    await host.reload();
    scrollTo(0, y);
  });
const host = await startPlanner({
  plannerOptions: {
    hints: {
      empty: '[내 기기]에서 PC의 데이터를 불러오거나 부스를 추가해 주세요.',
      image: '이 이미지는 휴대폰에 저장되어 있지 않습니다. PC에서 전체 데이터 파일을 다시 만들어 불러와 주세요.',
      place: '[✏️ 편집]에서 위치를 확인해 주세요.'
    },
    boothActions: (b) => h('button', { type: 'button', class: 'pl-btn small app-edit', onclick: () => edit(b.id) }, '✏️ 편집 · 인포 추가'),
    onLayer: (close) => {
      layerDone = openLayer(close);
    },
    onLayerClosed: () => layerDone?.()
  },
  // The system may close the app at any time; come back to where the user was.
  onShow: (view) => localStorage.setItem('shinagaki-view', view)
});

// ---------- "내 기기": sections only the app has ----------
const card = (title, ...kids) => h('section', { class: 'pl-team-card' }, h('h2', null, title), ...kids);
const button = (label, onclick, cls = '') => h('button', { type: 'button', class: `pl-btn ${cls}`, onclick }, label);

function installCard() {
  if (isInstalled) return null;
  if (inMessenger) {
    return card('먼저 다른 브라우저로 열어 주세요', h('p', null, `메신저 안에서 열린 화면에는 앱을 설치하거나 데이터를 보관할 수 없습니다. 메뉴에서 [다른 브라우저로 열기]를 눌러 ${isApple ? '사파리' : '크롬'}로 여세요.`));
  }
  if (isApple) {
    return card(
      '먼저 홈 화면에 추가하세요',
      h('ol', { class: 'pl-steps' }, h('li', null, '사파리의 공유 버튼(네모에서 위로 나가는 화살표)을 누릅니다.'), h('li', null, '[홈 화면에 추가]를 누릅니다.'), h('li', null, '홈 화면에 생긴 [시나가키]를 열고, 거기서 데이터를 불러옵니다.')),
      h('p', null, '아이폰은 사파리와 홈 화면 앱의 데이터를 따로 보관하므로, 데이터는 꼭 홈 화면의 앱에서 불러와 주세요.')
    );
  }
  const section = card('홈 화면에 추가하기', h('p', null, '추가해 두면 앱처럼 열리고, 인터넷이 안 되는 곳에서도 쓸 수 있습니다. 버튼이 없으면 브라우저 메뉴(⋮)의 [홈 화면에 추가]를 누르세요.'));
  onInstallOffer = () => {
    const offer = installOffer;
    const install = button('📲 앱 설치', async () => {
      await offer.prompt();
      if ((await offer.userChoice).outcome === 'accepted') section.remove();
      else install.remove(); // the browser allows one question per offer
    }, 'on');
    section.querySelector('.pl-row')?.remove();
    section.append(h('div', { class: 'pl-row' }, install));
  };
  if (installOffer) onInstallOffer();
  return section;
}

function boothCard() {
  const { result, say, work } = panelTools();
  const file = h('input', { type: 'file', hidden: true });
  const csvBtn = button('📄 CSV 불러오기', () => file.click());
  file.onchange = () =>
    work(csvBtn, '불러오는 중…', async () => {
      const items = parseImportedText(decodeText(await file.files[0].arrayBuffer()));
      file.value = '';
      if (!items.length) throw new Error('부스 목록을 읽지 못했습니다. circle.ms에서 받은 CSV 파일인지 확인해 주세요.');
      const known = new Map((await getAllBooths()).map((b) => [String(b.id), b]));
      await putManyBooths(items.map((it) => mergeBoothRecord(known.get(String(it.id)), it)));
      await host.reload();
      say(`부스 ${items.length}곳을 불러왔습니다. 인포는 [고르기]의 [전체]에서 부스마다 사진으로 추가할 수 있습니다.`);
    });
  return card(
    '부스 직접 추가',
    h('p', null, 'PC 없이도 쓸 수 있습니다. 부스를 하나씩 적거나 circle.ms에서 받은 CSV를 불러오고, 인포는 X나 pixiv에서 저장한 그림이나 화면 캡처로 넣으세요.'),
    h('div', { class: 'pl-row' }, button('➕ 부스 추가', () => edit(null), 'on'), csvBtn, file),
    result
  );
}

function settingsCard() {
  const themes = [['auto', '자동'], ['light', '밝게'], ['dark', '어둡게']];
  const row = h('div', { class: 'pl-seg', role: 'group', 'aria-label': '화면 색' });
  const draw = () => {
    const now = localStorage.getItem('shinagaki-theme') || 'auto';
    row.replaceChildren(
      ...themes.map(([key, label]) =>
        h('button', { type: 'button', class: key === now ? 'on' : '', 'aria-pressed': String(key === now), onclick: () => {
          localStorage.setItem('shinagaki-theme', key);
          globalThis.applyTheme();
          draw();
        } }, label)
      )
    );
  };
  draw();
  const clear = button('이 휴대폰의 데이터 지우기', async () => {
    if (!confirm('이 휴대폰에 있는 부스, 인포, 동그라미, 메모, 친구 목록을 모두 지울까요? 되돌릴 수 없습니다.\nPC나 드라이브에 있는 것은 그대로 남습니다.')) return;
    await clearAllBooths();
    await clearAllPlans();
    await clearTeam();
    await clearCachedImages();
    location.reload();
  }, 'app-danger');
  return card('설정', h('div', { class: 'pl-row' }, h('span', null, '화면 색'), row), h('div', { class: 'pl-row', style: 'margin-top:14px' }, clear));
}

const offline = h('p', null, '인터넷 없이 쓸 준비를 하고 있습니다…');
const storage = h('p');
const update = h('div');
el('device').prepend(update, native ? native.collectCard(host) : installCard() || '');
el('device').append(boothCard(), settingsCard(), h('footer', { class: 'app-foot' }, offline, storage, h('p', null, '데이터는 이 휴대폰에만 저장되며 개발자에게 보내지 않습니다. 비공식 앱으로, 코믹마켓 준비회·circle.ms·pixiv·X와 관계가 없습니다.')));

async function showStorage() {
  const [{ usage = 0 } = {}, kept] = await Promise.all([navigator.storage?.estimate?.(), navigator.storage?.persisted?.()]);
  storage.textContent = `저장 공간 ${(usage / 1024 / 1024).toFixed(0)}MB 사용 중${kept || native ? '' : '. 휴대폰 공간이 부족하면 브라우저가 지울 수 있으니, PC나 드라이브의 원본 파일을 남겨 두세요.'}`;
}
showStorage();
document.querySelector('#viewTabs [data-view="device"]').addEventListener('click', showStorage);

host.show(host.hasData() ? localStorage.getItem('shinagaki-view') : 'device');

// ---------- offline copy and updates ----------
if (native) offline.textContent = '✅ 인터넷이 없어도 열립니다. 인포를 모을 때만 인터넷이 필요합니다.';
else if ('serviceWorker' in navigator) {
  const offer = (worker) => {
    document.querySelector('#viewTabs [data-view="device"]').classList.add('badge');
    update.replaceChildren(
      card('새 버전이 있습니다', h('p', null, '저장된 데이터는 그대로 남습니다.'), h('div', { class: 'pl-row' }, button('🔄 새 버전으로 바꾸기', () => {
        navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());
        worker.postMessage('use-new-version');
      }, 'on')))
    );
  };
  navigator.serviceWorker
    .register('sw.js')
    .then((reg) => {
      if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
        });
      });
      return navigator.serviceWorker.ready;
    })
    .then(() => {
      offline.textContent = '✅ 인터넷이 없어도 열립니다.';
    })
    .catch(() => {
      offline.textContent = '⚠️ 앱을 휴대폰에 저장하지 못했습니다. 인터넷이 될 때 앱을 다시 열어 주세요.';
    });
}
