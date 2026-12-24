// Filming: the camera, starting together, stopping, and the "Saved" screen.

import { Recorder, pickMime } from '../recorder.js?v=17';
import * as R from '../rooms.js?v=17';
import { S, $, FAKECAM, settings, myName, show, toast, fmtTime, el, keepAwake, stamp, sheet } from '../ui.js?v=17';
import { lastLineup, lineupSheet, roomLineup } from '../lineups.js?v=17';
import { needDrive, goHome } from './home.js?v=17';
import { memberStatus, renderRoom } from './room.js?v=17';
import { makeHighlights } from './editor.js?v=17';

$('#rec-solo').addEventListener('click', () => needDrive(() => openCamera(null)));

let recRoom = null;
export function openCamera(roomCode) {
  recRoom = roomCode;
  show('record');
  $('#rec-idle').hidden = false; $('#rec-live').hidden = true; $('#rec-finish').hidden = true;
  $('#reauth').hidden = true;
  $('#rec-hint').textContent = roomCode ? `Room ${roomCode} · sideways, whole court in view` : 'Turn your phone sideways · point at the court';
  $('#solo-bottom').hidden = !!roomCode; $('#room-bottom').hidden = !roomCode; $('#sync-panel').hidden = !roomCode;
  $('#countdown').hidden = true; amReady = false; primed = false; syncStartAt = 0;
  $('#rec-ready').textContent = "I'm ready"; $('#rec-ready').classList.remove('on');
  if (roomCode) checkSync();
  camLineup = null; updateTeamsPill();
  S.recorder = new Recorder(S.drive, { onStatus: recStatus, onNeedAuth: (on) => { $('#reauth').hidden = !on; if (on && navigator.vibrate) navigator.vibrate(200); } });
  S.recorder.openCamera($('#preview'), settings.quality, FAKECAM)
    .then(() => { keepAwake(true); askTeamsOnOpen(); })
    .catch((e) => { toast('Camera blocked: ' + e.message + '. Allow camera + microphone for this site.', 6000); S.recorder = null; backFromCamera(); });
}

// ----- teams for this recording -----
let camLineup = null;

function updateTeamsPill() {
  const l = camLineup;
  $('#rec-teams').textContent = l ? `Teams: ${l.teams.map((t) => t.name || 'Team').join(' vs ')}` : 'Teams';
}
async function askTeamsOnOpen() {
  if (recRoom) {
    const rl = roomLineup();
    if (rl) { camLineup = rl; updateTeamsPill(); toast('Teams loaded from the room', 2000); return; }
  }
  const l = await lineupSheet(lastLineup(), { title: 'Who is playing?' });
  if (l) { camLineup = l; if (recRoom) R.setLineup(recRoom, l).catch(() => {}); }
  updateTeamsPill();
}
$('#rec-teams').addEventListener('click', async () => {
  const l = await lineupSheet(camLineup || roomLineup() || lastLineup(), { skipLabel: 'Cancel' });
  if (!l) return;
  camLineup = l; updateTeamsPill();
  if (recRoom) R.setLineup(recRoom, l).catch(() => {});
});
function backFromCamera() { if (recRoom && S.curRoom) { show('room'); renderRoom(); } else goHome(); }

$('#rec-back').addEventListener('click', () => {
  if (recRoom && amReady) R.setReady(recRoom, false).catch(() => {});
  amReady = false;
  if (S.recorder) S.recorder.closeCamera(); S.recorder = null; keepAwake(false); backFromCamera();
});

// ----- start together -----
let amReady = false, primed = false, syncStartAt = 0, syncTimer = null;
// people in the room right now (this phone always counts itself)
const present = () => (S.roomState ? S.roomState.members.filter((m) => {
  if (m.id === R.memberKey()) return true;
  const c = memberStatus(m)[0]; return c === 'on' || c === 'live';
}) : []);

$('#rec-ready').addEventListener('click', () => {
  if (!S.recorder || !S.recorder.stream || !recRoom) return;
  if (!primed) { S.recorder.prime(); primed = true; } // audio needs this tap
  amReady = !amReady;
  $('#rec-ready').textContent = amReady ? 'Ready ✓ (tap to undo)' : "I'm ready";
  $('#rec-ready').classList.toggle('on', amReady);
  if (navigator.vibrate) navigator.vibrate(30);
  R.setReady(recRoom, amReady).catch(() => toast('Could not reach the room – check internet.'));
  checkSync();
});
$('#rec-solo-start').addEventListener('click', () => {
  if (!S.recorder || !S.recorder.stream) return;
  if (!primed) { S.recorder.prime(); primed = true; }
  startRecording(recRoom ? R.now() : Date.now());
});

// Every phone computes the same start time: last "ready" tap + 4 s (server clock).
export function checkSync() {
  if (!recRoom || !S.recorder || S.recorder.recording || $('#record').hidden) return;
  const ps = present();
  const ready = ps.filter((m) => m.ready && m.readyAt && m.readyAt.toMillis);
  const waiting = ps.filter((m) => !(m.ready && m.readyAt));
  const box = $('#sync-people');
  box.replaceChildren(...ps.map((m) => el('span', m.ready ? 'ok' : '', (m.ready ? '✓ ' : '') + (m.id === R.memberKey() ? 'You' : m.who || '?'))));
  const someoneLive = ps.some((m) => m.state === 'recording' && m.id !== R.memberKey());
  if (!amReady) {
    syncStartAt = 0; $('#countdown').hidden = true;
    $('#sync-text').textContent = someoneLive ? 'Others are already filming – tap “I\'m ready” to join in' : 'Tap “I\'m ready” – everyone starts together';
    return;
  }
  if (waiting.length) {
    syncStartAt = 0; $('#countdown').hidden = true;
    $('#sync-text').textContent = `${ready.length}/${ps.length} ready · waiting for ${waiting.map((m) => m.who || '?').join(', ')}`;
    return;
  }
  const at = Math.max(...ready.map((m) => m.readyAt.toMillis())) + 4000;
  if (at !== syncStartAt) { syncStartAt = at; runCountdown(); }
}

function runCountdown() {
  clearInterval(syncTimer);
  $('#sync-text').textContent = 'Everyone is ready!';
  const tick = () => {
    if (!syncStartAt || !S.recorder || S.recorder.recording) { clearInterval(syncTimer); return; }
    const left = syncStartAt - R.now();
    if (left <= 0) {
      clearInterval(syncTimer);
      $('#countdown').hidden = true;
      // record the real moment we started (the editor lines the phones up from this)
      startRecording(R.now());
      return;
    }
    $('#countdown').hidden = false;
    const n = String(Math.ceil(left / 1000));
    if ($('#countdown').textContent !== n) { $('#countdown').textContent = n; if (navigator.vibrate) navigator.vibrate(60); }
  };
  syncTimer = setInterval(tick, 50); tick();
}

export function updateRoomPill() {
  const p = $('#rec-room');
  if (!recRoom || !S.roomState) { p.hidden = true; return; }
  const live = S.roomState.members.filter((m) => memberStatus(m)[0] === 'live').length;
  p.hidden = false;
  p.textContent = `${live || 1} filming`;
}

$('#rec-start').addEventListener('click', () => {
  if (!S.recorder || !S.recorder.stream) return;
  if (!primed) { S.recorder.prime(); primed = true; } // must happen right in the tap
  startRecording(Date.now());
});

function startRecording(startMs) {
  if (!S.recorder || !S.recorder.stream || S.recorder.recording) return;
  try { pickMime(); } catch (e) { toast(e.message); return; }
  if (!primed) { S.recorder.prime(); primed = true; }
  const room = recRoom && S.roomState && S.roomState.room ? S.roomState.room : null;
  const name = stamp() + (room ? ` · ${room.name} [${room.code}]` : '');
  let recIdP = null;
  if (room) {
    recIdP = R.addRecording(room.code, { who: myName(), kind: 'live', startMs, status: 'recording', duration: 0 }).catch(() => null);
    R.setMemberState(room.code, 'recording');
  }
  S.recorder.start(name, {
    startMs, room, who: myName(),
    onFolder: (id) => { if (recIdP) recIdP.then((rid) => rid && R.updateRecording(room.code, rid, { folderId: id })); },
    onMeta: async (metaId, snap, final) => {
      if (!recIdP) return;
      const rid = await recIdP;
      if (rid) await R.updateRecording(room.code, rid, { metaId, duration: snap.duration, status: final ? 'done' : 'recording' });
    },
  });
  S.recorder.meta.lineup = camLineup || null; // saved with the recording → opens the highlights
  S.busy = true;
  $('#rec-idle').hidden = true; $('#rec-live').hidden = false;
  updateRoomPill();
  if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
  const tick = () => {
    if (!S.recorder || !S.recorder.recording) return;
    $('#rec-time').textContent = fmtTime(S.recorder.elapsed);
    setTimeout(tick, 500);
  };
  tick();
}

// Someone tapped "Stop everyone" → stop this phone too.
export function checkStopAll() {
  if (!recRoom || !S.recorder || !S.recorder.recording || !S.roomState) return;
  const startedAt = S.recorder.meta && S.recorder.meta.startMs;
  const req = S.roomState.members.some((m) => m.stopAllAt && m.stopAllAt.toMillis && m.stopAllAt.toMillis() > startedAt + 1000);
  if (req) { toast('Recording stopped for everyone'); stopRecording(); }
}

function recStatus(s) {
  $('#rec-cloud').textContent = s.waiting ? `${s.uploaded} saved · ${s.waiting} sending` : `${s.uploaded} saved to Drive`;
  $('#rec-cloud').classList.toggle('warn', s.waitingMB > 120);
}

$('#rec-mark').addEventListener('click', () => {
  if (!S.recorder) return;
  S.recorder.mark();
  const b = $('#rec-mark');
  b.classList.add('pop'); setTimeout(() => b.classList.remove('pop'), 400);
  if (navigator.vibrate) navigator.vibrate(40);
  toast('★ Marked – this moment goes in your highlights', 1600);
});

$('#reauth').addEventListener('click', () => {
  S.drive.signIn('').then(() => { $('#reauth').hidden = true; }).catch(() => toast('Sign-in did not finish – tap again.'));
});

let justRecorded = null;
$('#rec-stop').addEventListener('click', async () => {
  if (!S.recorder || !S.recorder.recording) return;
  if (!S.drive.valid) S.drive.signIn('').catch(() => {});
  if (recRoom) {
    const others = present().filter((m) => m.state === 'recording' && m.id !== R.memberKey()).length;
    if (others) {
      const c = await sheet((b, close) => {
        b.append(el('h3', '', 'Stop recording'), el('p', 'muted', `${others} other phone${others === 1 ? ' is' : 's are'} still filming.`));
        const btns = el('div', 'btns');
        const all = el('button', 'btn primary big', 'Stop everyone'); all.onclick = () => close('all');
        const me = el('button', 'btn big', 'Just me'); me.onclick = () => close('me');
        const no = el('button', 'btn ghost big', 'Keep filming'); no.onclick = () => close(null);
        btns.append(all, me, no); b.append(btns);
      });
      if (!c) return;
      if (c === 'all') R.requestStopAll(recRoom).catch(() => {});
    }
  }
  stopRecording();
});

async function stopRecording() {
  if (!S.recorder || !S.recorder.recording) return;
  $('#rec-live').hidden = true; $('#rec-finish').hidden = false;
  const r = S.recorder;
  const room = recRoom;
  if (room) { amReady = false; R.setReady(room, false).catch(() => {}); }
  const res = await r.stop((n, mb) => { $('#finish-msg').textContent = `Sending the last ${n} piece${n === 1 ? '' : 's'} to Drive (${mb.toFixed(0)} MB)… keep the app open`; });
  S.busy = false;
  keepAwake(false);
  S.recorder = null;
  if (room) R.setMemberState(room, 'here');
  if (room && S.curRoom === room) {
    show('room'); renderRoom();
    toast(`Saved ${fmtTime(res.meta.duration)} to your Drive. When everyone's done, tap "Make highlights".`, 6000);
    return;
  }
  justRecorded = { id: res.folderId, name: r.folderName };
  show('done');
  $('#done-msg').textContent = `${fmtTime(res.meta.duration)} saved to your Google Drive${r.failed ? ` (${r.failed} pieces failed to upload)` : ''}. Nothing was kept on your phone.`;
}
$('#done-make').addEventListener('click', () => { if (justRecorded) makeHighlights({ folder: justRecorded }); });
$('#done-home').addEventListener('click', goHome);
