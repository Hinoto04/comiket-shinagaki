// "같이 가기" tab: make a share file, merge friends' files, see who has been merged.
import { getSettings, getTeam, saveSettings } from '../lib/storage.js';
import { saveFile } from '../lib/export-report.js';
import { buildShare, mergeShare, readShare, removeMember } from '../lib/team.js';

function h(tag, props, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on') || typeof v === 'boolean') node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids.flat().filter((c) => c !== null && c !== undefined));
  return node;
}

/**
 * host: { ownPicks() → [day], dayOf(boothId) → day, colorOf(personId) → css color,
 *         changed() → reload booths, team and prefs into the planner, openRoute() }
 */
export function mountTeamPanel(root, host) {
  let busy = false;
  const result = h('div', { class: 'pl-team-result', 'aria-live': 'polite' });
  const say = (lines, bad = false) => {
    result.classList.toggle('bad', bad);
    result.replaceChildren(...[lines].flat().filter(Boolean).map((l) => h('p', null, l)));
  };

  const nameInput = h('input', { type: 'text', class: 'pl-search', id: 'teamName', maxlength: '20', placeholder: '친구에게 보일 이름' });
  const shareBtn = h('button', { type: 'button', class: 'pl-btn on', onclick: share }, '📤 공유 파일 만들기');
  const fileInput = h('input', { type: 'file', accept: '.json,application/json', multiple: true, hidden: true });
  const mergeBtn = h('button', { type: 'button', class: 'pl-btn on', onclick: () => fileInput.click() }, '📥 공유 파일 불러오기');
  const picks = h('span', { class: 'pl-hint' });
  const members = h('div', { class: 'pl-members' });
  fileInput.onchange = async () => {
    const files = [...fileInput.files];
    fileInput.value = '';
    await merge(files);
  };

  root.classList.add('pl-root', 'pl-team');
  root.replaceChildren(
    h(
      'section',
      { class: 'pl-team-card' },
      h('h2', null, '1. 내 목록 보내기'),
      h('p', null, '내가 고른 부스와 살 물건, 동그라미 친 인포를 파일 하나로 만들어 친구에게 보냅니다. 메모와 예산은 들어가지 않습니다.'),
      h('div', { class: 'pl-row' }, h('label', { for: 'teamName' }, '내 이름'), nameInput, shareBtn, picks)
    ),
    h(
      'section',
      { class: 'pl-team-card' },
      h('h2', null, '2. 친구 목록 합치기'),
      h('p', null, '친구가 보낸 파일을 불러오면 친구가 고른 부스가 동선에 합쳐집니다. 내가 고른 것은 바뀌지 않고, 새 파일을 다시 불러오면 그 친구 것만 새로 바뀝니다.'),
      h('div', { class: 'pl-row' }, mergeBtn, fileInput),
      members
    ),
    result
  );

  async function work(button, label, fn) {
    if (busy) return;
    busy = true;
    const text = button.textContent;
    button.disabled = true;
    button.textContent = label;
    try {
      await fn();
    } catch (err) {
      say(err.message, true);
    } finally {
      busy = false;
      button.disabled = false;
      button.textContent = text;
    }
  }

  function share() {
    const name = nameInput.value.trim();
    if (!name) {
      say('친구가 알아볼 수 있게 이름을 먼저 적어 주세요.', true);
      nameInput.focus();
      return;
    }
    return work(shareBtn, '만드는 중…', async () => {
      const r = await buildShare(name);
      await host.changed();
      if (!r.booths && r.people === 1) throw new Error('아직 고른 부스가 없습니다. 살 것 고르기에서 부스를 먼저 골라 주세요.');
      const blob = new Blob([r.json], { type: 'application/json' });
      await saveFile(blob, `${r.eventCode || 'comiket'}_공유_${name.replace(/[\\/:*?"<>|.~\s]+/g, '_')}.json`);
      say([
        `공유 파일을 만들었습니다 (${(blob.size / 1024 / 1024).toFixed(1)}MB, 내가 고른 부스 ${r.booths}곳).`,
        r.people > 1 ? `합친 ${r.people - 1}명의 목록과 나눈 동선도 들어 있어, 받은 친구도 같은 동선을 봅니다.` : '',
        r.missing ? `이미지 ${r.missing}장은 내려받지 못해 주소만 넣었습니다.` : ''
      ]);
    });
  }

  function merge(files) {
    if (!files.length) return;
    return work(mergeBtn, '합치는 중…', async () => {
      const state = await chrome.runtime.sendMessage({ type: 'GET_STATE' }).catch(() => null);
      if (state?.state?.running) throw new Error('수집이 끝난 뒤에 불러와 주세요.');
      const lines = [];
      let failed = false;
      let infos = 0;
      for (const file of files) {
        try {
          const data = readShare(await file.text());
          const { eventCode } = await getSettings();
          if (data.eventCode && data.eventCode.toUpperCase() !== (eventCode || '').trim().toUpperCase()) {
            const ok = confirm(`이 파일은 ${data.eventCode}용인데 지금 설정된 행사 코드는 ${eventCode || '(없음)'}입니다.\n행사 코드를 ${data.eventCode}로 바꾸고 합칠까요?`);
            if (!ok) throw new Error(`행사 코드가 달라 합치지 않았습니다 (${data.eventCode}).`);
            await saveSettings({ eventCode: data.eventCode });
          }
          const r = await mergeShare(data);
          infos += r.infoBooths;
          const parts = [
            r.added.length ? `${r.added.join(', ')} 님을 합쳤습니다.` : '',
            r.updated.length ? `${r.updated.join(', ')} 님의 목록을 새 파일로 바꿨습니다.` : '',
            r.older.length ? `${r.older.join(', ')} 님은 이미 더 새로운 목록이 있어 그대로 두었습니다.` : '',
            r.infoBooths ? `내가 못 찾은 인포를 ${r.infoBooths}개 부스에 채웠습니다.` : '',
            r.splitDays.length ? `${r.splitDays.join(', ')}에 나눈 동선도 가져왔습니다.` : ''
          ].filter(Boolean);
          lines.push(`${file.name}: ${parts.join(' ') || '이미 합친 파일입니다.'}`);
        } catch (err) {
          failed = true;
          lines.push(`${file.name}: ${err.message}`);
        }
      }
      await host.changed();
      if (infos) chrome.runtime.sendMessage({ type: 'PROGRESS_UPDATE', boothsUpdated: true }).catch(() => {});
      say(lines, failed);
    });
  }

  const byDay = (days) => {
    const n = {};
    for (const d of days) n[d] = (n[d] || 0) + 1;
    return Object.entries(n).sort(([a], [b]) => a.localeCompare(b, 'ko')).map(([d, c]) => `${d} ${c}곳`).join(' · ') || '고른 부스 없음';
  };

  async function refresh() {
    const team = await getTeam();
    if (document.activeElement !== nameInput) nameInput.value = team.me.name || nameInput.value;
    picks.textContent = byDay(host.ownPicks());
    members.replaceChildren(
      ...team.members.map((m) => {
        const when = new Date(m.updatedAt).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        return h(
          'div',
          { class: 'pl-member' },
          h('strong', null, h('i', { class: 'pl-dot', style: `background:${host.colorOf(m.id)}` }), m.name),
          h('span', null, byDay(Object.keys(m.picks).map(host.dayOf))),
          h('span', { class: 'pl-hint' }, `${when}에 만든 목록`),
          h(
            'button',
            {
              type: 'button',
              class: 'pl-btn small',
              onclick: async () => {
                if (!confirm(`${m.name} 님의 목록을 뺄까요? 내 목록은 그대로 남습니다.`)) return;
                await removeMember(m.id);
                await host.changed();
                say(`${m.name} 님의 목록을 뺐습니다.`);
              }
            },
            '빼기'
          )
        );
      }),
      ...(team.members.length ? [h('div', { class: 'pl-row' }, h('button', { type: 'button', class: 'pl-btn', onclick: host.openRoute }, '🗺️ 동선 나누러 가기'))] : [])
    );
  }

  return { refresh };
}
