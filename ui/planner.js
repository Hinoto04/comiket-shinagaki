// Extension page for the shopping planner (gallery → circle → route, alone or with friends).
import { startPlanner } from './planner-host.js';

const el = (id) => document.getElementById(id);

const host = await startPlanner({
  galleryNotice: (booths) => {
    const n = booths.filter((b) => !b.images.length && b.waiting).length;
    return n ? `채택한 인포만 보입니다. 아직 채택하지 않은 후보만 있는 부스가 ${n}곳 있으니, 대시보드의 [후보 검토]에서 채택해 주세요.` : '';
  }
});

function openPdf() {
  if (!host.hasData()) {
    alert('내보낼 부스가 없습니다. 먼저 대시보드에서 부스 목록을 가져와 주세요.');
    return;
  }
  if (!host.openPdf()) {
    host.show('gallery');
    alert('아직 고른 부스가 없습니다. [살 것 고르기]에서 동그라미를 치거나 [살 것 있음]을 체크한 뒤 다시 [PDF 내보내기]를 눌러 주세요.');
  }
}

const initialHash = location.hash.slice(1);
if (initialHash === 'pdf') {
  host.show('route');
  openPdf();
} else {
  host.show(initialHash);
}

// Infos may keep arriving while the user is choosing; never swap the page under their hands.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'PROGRESS_UPDATE' && (msg.updatedBooth || msg.boothsUpdated)) el('reloadBtn').hidden = false;
});
el('reloadBtn').onclick = async () => {
  el('reloadBtn').hidden = true;
  await host.reload();
};

el('pdfBtn').onclick = openPdf;
