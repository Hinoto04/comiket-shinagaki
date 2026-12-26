// Builds the offline HTML report (booth cards + shopping planner) and hands it to the browser as a download.
import { getAllBooths, getAllCachedImages, getAllPlans, getPlannerPrefs, getSettings, getTeam } from './storage.js';
import { buildStandaloneHtml } from './html-exporter.js';

async function readSource(path) {
  const res = await fetch(chrome.runtime.getURL(path));
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.text();
}

export async function buildReport() {
  const [booths, team] = await Promise.all([getAllBooths(), getTeam()]);
  if (!booths.length && !team.members.length) return null;
  const settings = await getSettings();
  const images = settings.images?.embedInHtml !== false ? await getAllCachedImages() : new Map();
  const [venueJs, appJs, css, plans, prefs] = await Promise.all([
    readSource('lib/venue-route.js'),
    readSource('ui/planner-app.js'),
    readSource('ui/planner.css'),
    getAllPlans(),
    getPlannerPrefs()
  ]);
  return { settings, html: buildStandaloneHtml(booths, settings, images, { venueJs, appJs, css, plans, prefs, team }) };
}

export async function saveFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  await chrome.downloads.download({ url, filename, saveAs: true });
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Returns false when there is nothing to export. */
export async function exportReport() {
  const report = await buildReport();
  if (!report) return false;
  const filename = `${(report.settings.eventCode || 'comiket').toLowerCase()}_shinagaki_${new Date().toISOString().slice(0, 10)}.html`;
  await saveFile(new Blob([report.html], { type: 'text/html;charset=utf-8' }), filename);
  return true;
}
