// Adding videos from the phone's gallery.

import { analyzeFile, guessMime } from '../importer.js?v=15';
import * as R from '../rooms.js?v=15';
import { S, $, myName, show, fmtTime, el, keepAwake, stamp, confirmSheet } from '../ui.js?v=15';
import { lastLineup, lineupSheet, roomLineup } from '../lineups.js?v=15';
import { needDrive, goHome } from './home.js?v=15';
import { renderRoom } from './room.js?v=15';

let importCtx = null, importStop = false;
$('#t-upload').addEventListener('click', () => needDrive(() => pickVideos(null)));
export function pickVideos(roomCode) {
  const AC = window.AudioContext || window.webkitAudioContext;
  importCtx = { ac: new AC(), room: roomCode };
  if (importCtx.ac.resume) importCtx.ac.resume();
  $('#file-pick').value = '';
  $('#file-pick').click();
}
$('#file-pick').addEventListener('change', async () => {
  const files = [...$('#file-pick').files];
  if (!files.length || !importCtx) return;
  const rl = importCtx.room ? roomLineup() : null;
  const l = rl || await lineupSheet(lastLineup(), { title: 'Who is playing?' });
  importCtx.lineup = l || null;
  if (l && importCtx.room && !rl) R.setLineup(importCtx.room, l).catch(() => {});
  importFiles(files, importCtx);
});
$('#imp-stop').addEventListener('click', async () => { if (await confirmSheet('Stop uploading?', 'Videos that are not finished will not be saved.', 'Stop', true)) importStop = true; });
$('#imp-done').addEventListener('click', () => { if (importCtx && importCtx.room && S.curRoom) { show('room'); renderRoom(); } else goHome(); });

async function importFiles(files, ctx) {
  S.busy = true; importStop = false;
  keepAwake(true);
  show('import');
  $('#imp-done').hidden = true; $('#imp-stop').hidden = false;
  $('#imp-sub').textContent = 'Keep this screen open – videos go to your Google Drive and get checked for rallies.';
  const rows = files.map((f) => {
    const box = el('div', 'imp');
    const up = el('div', 'bar'); const upIn = el('div'); up.append(upIn);
    const an = el('div', 'bar green'); const anIn = el('div'); an.append(anIn);
    const r1 = el('div', 'row'); r1.append(el('span', '', 'Upload'), up);
    const r2 = el('div', 'row'); r2.append(el('span', '', 'Rallies'), an);
    const st = el('div', 'st muted', 'Waiting…');
    box.append(el('b', '', f.name), r1, r2, st);
    return { box, upIn, anIn, st };
  });
  $('#imp-list').replaceChildren(...rows.map((r) => r.box));
  const room = ctx.room && S.roomState && S.roomState.room ? S.roomState.room : null;
  let ok = 0;
  for (let i = 0; i < files.length && !importStop; i++) {
    const f = files[i], row = rows[i];
    try {
      row.st.textContent = 'Uploading and checking…';
      const when = new Date(f.lastModified || Date.now());
      const folderId = await S.drive.createFolder(stamp(when) + ' · ' + (room ? `${room.name} [${room.code}]` : 'Upload'), await S.drive.root());
      S.drive.makePublic(folderId).catch(() => {});
      const mime = guessMime(f);
      const ext = (f.name.split('.').pop() || 'mp4').toLowerCase().slice(0, 5);
      let recId = null;
      if (room) recId = await R.addRecording(room.code, { who: myName(), kind: 'file', status: 'uploading', startMs: f.lastModified || Date.now(), approx: true, duration: 0, folderId }).catch(() => null);
      const [upRes, anRes] = await Promise.all([
        S.drive.uploadFile(f, `video.${ext}`, folderId, mime, (p) => { row.upIn.style.width = (p * 100).toFixed(1) + '%'; }, () => importStop),
        analyzeFile(f, ctx.ac, (p) => { row.anIn.style.width = (p * 100).toFixed(1) + '%'; }, () => importStop),
      ]);
      if (importStop) throw new Error('Stopped.');
      if (anRes.thumb) await S.drive.uploadThumb(anRes.thumb, folderId).catch(() => {});
      const startMs = (f.lastModified || Date.now()) - anRes.duration * 1000;
      const meta = { v: 2, app: 'rally-reel', kind: 'file', name: f.name, who: myName(), fileId: upRes.id, mime, duration: anRes.duration,
        timeline: anRes.timeline, marks: [], startMs, approx: true, room: room ? room.code : null, created: new Date().toISOString(), lineup: ctx.lineup || null };
      const m = await S.drive.uploadJson('meta.json', folderId, meta);
      if (room && recId) await R.updateRecording(room.code, recId, { metaId: m.id, duration: anRes.duration, startMs, status: 'done' });
      row.st.textContent = `Saved · ${fmtTime(anRes.duration)}`;
      row.st.classList.remove('muted');
      ok++;
    } catch (e) {
      row.st.textContent = 'Failed: ' + (e.message || 'unknown error');
    }
  }
  S.busy = false;
  keepAwake(false);
  $('#imp-sub').textContent = `${ok} of ${files.length} video${files.length === 1 ? '' : 's'} saved to your Drive. You can delete them from your phone's gallery now if you need space.`;
  $('#imp-done').hidden = false; $('#imp-stop').hidden = true;
}
