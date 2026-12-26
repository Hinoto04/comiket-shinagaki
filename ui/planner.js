// Extension page for the shopping planner (gallery → circle → route, alone or with friends).
import { exportReport } from '../lib/export-report.js';
import { startPlanner } from './planner-host.js';

const el = (id) => document.getElementById(id);

const host = await startPlanner({
  galleryNotice: (booths) => {
    const n = booths.filter((b) => !b.images.length && b.waiting).length;
    return n ? `채택한 인포만 보입니다. 아직 채택하지 않은 후보만 있는 부스가 ${n}곳 있으니, 대시보드의 [후보 검토]에서 채택해 주세요.` : '';
  }
});
host.show(location.hash.slice(1));

// Infos may keep arriving while the user is choosing; never swap the page under their hands.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'PROGRESS_UPDATE' && (msg.updatedBooth || msg.boothsUpdated)) el('reloadBtn').hidden = false;
});
el('reloadBtn').onclick = async () => {
  el('reloadBtn').hidden = true;
  await host.reload();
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
