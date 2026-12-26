// "내 기기" panel: carry everything between the PC and the phone as one file, usually over Google Drive.
import { APP_URL } from '../lib/constants.js';
import { announceBooths, isCollecting, isExtension, saveFile } from '../lib/platform.js';
import { getAllBooths, getSettings, getTeam } from '../lib/storage.js';
import { buildTransfer, mergeTransfer, readTransfer } from '../lib/transfer.js';
import { h, panelTools } from './dom.js';

const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
const drive = () => link('https://drive.google.com/drive/my-drive', '구글 드라이브');

/** host: { changed() → reload everything into the planner } */
export function mountDevicePanel(root, host) {
  const { result, say, work } = panelTools();
  const sendBtn = h('button', { type: 'button', class: 'pl-btn on', onclick: send }, '📦 전체 데이터 파일 만들기');
  // No accept list: phones grey out files whose type they do not know
  const fileInput = h('input', { type: 'file', hidden: true });
  const loadBtn = h('button', { type: 'button', class: 'pl-btn on', onclick: () => fileInput.click() }, '📥 전체 데이터 파일 불러오기');
  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    if (file) await load(file);
    fileInput.value = '';
  };

  const sendCard = (title, ...text) => h('section', { class: 'pl-team-card' }, h('h2', null, title), ...text, h('div', { class: 'pl-row' }, sendBtn));
  const loadCard = (title, ...text) => h('section', { class: 'pl-team-card' }, h('h2', null, title), ...text, h('div', { class: 'pl-row' }, loadBtn, fileInput));
  const all = '부스 목록, 인포 이미지, 메모, 고른 것과 동그라미, 동선, 합친 친구 목록이 모두 들어갑니다.';

  root.classList.add('pl-root', 'pl-team');
  root.append(
    ...(isExtension
      ? [
          sendCard(
            '1. 휴대폰으로 보내기',
            h('p', null, `모아 둔 것을 파일 하나에 담습니다. ${all}`),
            h(
              'ol',
              { class: 'pl-steps' },
              h('li', null, '아래 버튼으로 파일을 만들어 저장합니다.'),
              h('li', null, '그 파일을 ', drive(), '에 올립니다.'),
              h('li', null, '휴대폰에서 ', link(APP_URL, APP_URL.replace('https://', '')), '를 열어 홈 화면에 추가합니다.'),
              h('li', null, '앱의 [내 기기]에서 [전체 데이터 파일 불러오기]를 누르고 드라이브의 파일을 고릅니다.')
            )
          ),
          loadCard('2. 휴대폰에서 가져오기', h('p', null, '휴대폰에서 만든 파일을 불러오면, 휴대폰에서 고르거나 추가한 것이 PC에 합쳐집니다. 서로 다르면 나중에 바꾼 쪽을 따릅니다.'))
        ]
      : [
          loadCard(
            '다른 기기에서 가져오기',
            h('p', null, 'PC 확장 프로그램의 [📱 휴대폰] 탭에서 만든 파일을 고르세요. 파일을 고르는 창에서 구글 드라이브를 열 수 있습니다. 이미 있는 것과 합쳐지며, 서로 다르면 나중에 바꾼 쪽을 따릅니다.')
          ),
          sendCard('다른 기기로 보내기', h('p', null, `PC나 다른 휴대폰으로 옮길 파일을 만듭니다. ${all} 친구에게는 [같이 가기]의 공유 파일을 보내세요.`))
        ]),
    result
  );

  function send() {
    return work(sendBtn, '만드는 중…', async (progress) => {
      const r = await buildTransfer((n, total) => progress(`이미지 담는 중… ${n}/${total}`));
      if (!r) throw new Error('아직 담을 부스가 없습니다.');
      await saveFile(r.blob, `${r.eventCode || 'comiket'}_전체_${new Date().toLocaleDateString('sv')}.shinagaki`);
      say([
        `부스 ${r.booths}곳과 이미지 ${r.images}장을 담았습니다 (${(r.blob.size / 1024 / 1024).toFixed(1)}MB).`,
        r.missing ? `인포 ${r.missing}장은 이미지를 구하지 못해 빠졌습니다.` : '',
        isExtension ? '파일을 구글 드라이브에 올린 뒤, 휴대폰 앱에서 불러오세요. 메모와 예산도 들어 있으니 다른 사람에게는 보내지 마세요.' : ''
      ]);
    });
  }

  function load(file) {
    return work(loadBtn, '여는 중…', async (progress) => {
      if (await isCollecting()) throw new Error('수집이 끝난 뒤에 불러와 주세요.');
      const data = await readTransfer(file);
      const [booths, team, settings] = await Promise.all([getAllBooths(), getTeam(), getSettings()]);
      if (booths.length || team.members.length) {
        const other = data.team.me.name && team.me.name && data.team.me.name !== team.me.name;
        if (other && !confirm(`'${data.team.me.name}' 님의 데이터입니다. 지금 이 기기의 이름은 '${team.me.name}'입니다.\n내 데이터로 합칠까요? 친구의 목록이라면 [같이 가기]를 써야 합니다.`)) return;
        const event = data.eventCode && data.eventCode.toUpperCase() !== (settings.eventCode || '').trim().toUpperCase();
        if (event && !confirm(`이 파일은 ${data.eventCode}용인데 지금 설정된 행사 코드는 ${settings.eventCode || '(없음)'}입니다.\n행사 코드를 ${data.eventCode}로 바꾸고 합칠까요?`)) return;
      }
      const r = await mergeTransfer(data, (n, total) => progress(`이미지 옮기는 중… ${n}/${total}`));
      // Ask the browser not to clear this when the phone runs low on space
      await navigator.storage?.persist?.().catch(() => false);
      announceBooths();
      await host.changed();
      say(`부스 ${r.booths}곳을 불러왔습니다 (새 부스 ${r.added}곳, 새 이미지 ${r.images}장).`);
    });
  }
}
