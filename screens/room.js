// A room: who is here, what they filmed and the highlights made from it.

import * as R from '../rooms.js?v=17';
import { S, $, DEMO, myName, show, toast, fmtTime, el, avatar, sheet } from '../ui.js?v=17';
import { lastLineup, lineupSheet, roomLineup } from '../lineups.js?v=17';
import { needDrive, goHome } from './home.js?v=17';
import { openCamera, checkSync, updateRoomPill, checkStopAll } from './camera.js?v=17';
import { pickVideos } from './gallery.js?v=17';
import { makeHighlights } from './editor.js?v=17';

let roomUnsub = null, heartbeat = null;

$('#t-create').addEventListener('click', () => needDrive(async () => {
  if (DEMO) { toast('Rooms work in the real app (not in the demo).'); return; }
  const name = await sheet((b, close) => {
    b.append(el('h3', '', 'Create a room'), el('p', 'muted', 'Everyone in the room films the same game from their phone. Then anyone can make one highlight video from all angles.'));
    const inp = el('input'); inp.placeholder = 'Room name, e.g. Saturday game'; inp.maxLength = 30;
    const f = el('label', 'field'); f.append(el('span', '', 'Room name'), inp); b.append(f);
    const btns = el('div', 'btns');
    const go = el('button', 'btn primary big', 'Create room'); go.onclick = () => close(inp.value.trim() || 'Game');
    inp.onkeydown = (e) => { if (e.key === 'Enter') go.click(); };
    btns.append(go); b.append(btns);
    setTimeout(() => inp.focus(), 250);
  });
  if (!name) return;
  try {
    toast('Creating room…', 1500);
    const code = await R.createRoom(name, myName());
    enterRoom(code, false);
  } catch (e) { toast('Could not create room: ' + e.message, 6000); }
}));

$('#t-join').addEventListener('click', () => needDrive(async () => {
  if (DEMO) { toast('Rooms work in the real app (not in the demo).'); return; }
  const code = await sheet((b, close) => {
    b.append(el('h3', '', 'Join a room'), el('p', 'muted', 'Type the code from your friend\'s screen.'));
    const inp = el('input', 'code-in'); inp.placeholder = 'CODE'; inp.maxLength = 8; inp.autocapitalize = 'characters'; inp.autocomplete = 'off';
    inp.oninput = () => { inp.value = R.cleanCode(inp.value); };
    b.append(inp);
    const btns = el('div', 'btns');
    const go = el('button', 'btn primary big', 'Join'); go.onclick = () => close(R.cleanCode(inp.value));
    inp.onkeydown = (e) => { if (e.key === 'Enter') go.click(); };
    btns.append(go); b.append(btns);
    setTimeout(() => inp.focus(), 250);
  });
  if (code) enterRoom(code, true);
}));

export async function enterRoom(code, join) {
  try {
    show('room');
    $('#room-name').textContent = 'Joining…'; $('#room-code').textContent = code;
    $('#room-qr').hidden = true;
    if (join) await R.joinRoom(code, myName()); else await R.initRooms();
    S.curRoom = code;
    if (roomUnsub) roomUnsub();
    roomUnsub = R.watchRoom(code, (s) => { S.roomState = s; renderRoom(); });
    clearInterval(heartbeat);
    heartbeat = setInterval(() => R.setMemberState(code, S.recorder && S.recorder.recording ? 'recording' : 'here'), 20000);
  } catch (e) {
    toast(e.message || 'Could not open the room.', 6000);
    goHome();
  }
}

function leaveRoom() {
  if (S.curRoom) R.setMemberState(S.curRoom, 'left');
  if (roomUnsub) roomUnsub();
  roomUnsub = null; S.curRoom = null; S.roomState = null;
  clearInterval(heartbeat);
  goHome();
}
$('#room-back').addEventListener('click', () => { if (roomUnsub) roomUnsub(); roomUnsub = null; clearInterval(heartbeat); S.curRoom = null; goHome(); });
$('#room-leave').addEventListener('click', leaveRoom);

const roomLink = () => `${location.origin}${location.pathname}?room=${S.curRoom}`;
$('#room-invite').addEventListener('click', async () => {
  const text = `Join my volleyball room "${(S.roomState && S.roomState.room && S.roomState.room.name) || ''}" on Rally Reel – code ${S.curRoom}`;
  if (navigator.share) { try { await navigator.share({ title: 'Rally Reel room', text, url: roomLink() }); return; } catch { /* cancelled */ } }
  try { await navigator.clipboard.writeText(roomLink()); toast('Invite link copied!'); } catch { toast(roomLink(), 8000); }
});
let qrLib = null;
$('#room-qr-btn').addEventListener('click', async () => {
  const box = $('#room-qr');
  if (!box.hidden) { box.hidden = true; return; }
  try {
    if (!qrLib) {
      await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/qrcode.js?v=17'; s.onload = res; s.onerror = rej; document.head.append(s); });
      qrLib = window.qrcode;
    }
    const q = qrLib(0, 'M'); q.addData(roomLink()); q.make();
    box.innerHTML = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    box.hidden = false;
  } catch { toast('Could not make the QR code.'); }
});

// A recording still marked "filming" whose phone hasn't saved anything for 90 s → phone died / lost connection.
function recLost(r) {
  if (r.status !== 'recording') return false;
  const t = r.updatedAt && r.updatedAt.toMillis ? r.updatedAt.toMillis() : 0;
  return !!t && R.now() - t > 90 * 1000;
}

export function memberStatus(m) {
  const seen = m.seen && m.seen.toMillis ? m.seen.toMillis() : 0;
  const age = R.now() - seen;
  const fresh = age < 3 * 60 * 1000;
  // a filming phone checks in every 20 s – silent for a minute means its battery/connection died
  if (m.state === 'recording') return age < 60 * 1000 ? ['live', 'Recording'] : ['', 'Disconnected'];
  if (m.state === 'left') return ['', 'Left'];
  if (fresh) return ['on', m.ready ? 'Ready ✓' : 'Here'];
  return ['', 'Away'];
}

export function renderRoom() {
  if (!S.roomState) return;
  const { room, members, recordings, reels } = S.roomState;
  if (!room) { $('#room-name').textContent = 'Room not found'; return; }
  $('#room-name').textContent = room.name || 'Game';
  $('#room-code').textContent = room.code;
  const ms = members.filter((m) => m.state !== 'left').sort((a, b) => (a.who || '').localeCompare(b.who || ''));
  $('#room-count').textContent = ms.length;
  $('#room-members').replaceChildren(...ms.map((m) => {
    const [cls, label] = memberStatus(m);
    const d = el('div', 'member');
    const av = avatar(m.who || '?'); const st = el('i', 'st ' + cls); av.append(st);
    d.append(av, el('b', '', (m.who || '?') + (m.id === R.memberKey() ? ' (you)' : '')), el('span', '', label));
    return d;
  }));
  const recs = [...recordings].sort((a, b) => (a.startMs || 0) - (b.startMs || 0));
  $('#room-recs').replaceChildren(...(recs.length ? recs.map((r) => {
    const row = el('div', 'rec-row');
    const txt = el('div');
    const lost = recLost(r);
    const savedTo = r.startMs ? new Date(r.startMs + (r.duration || 0) * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
    txt.append(el('b', '', (r.who || '?') + (r.kind === 'file' ? ' · uploaded video' : '')),
      el('span', '', lost ? `Disconnected — footage saved up to ${savedTo || fmtTime(r.duration)}`
        : r.status === 'recording' ? `filming… ${fmtTime(r.duration || 0)} saved` : r.status === 'uploading' ? 'uploading…' : `${fmtTime(r.duration)} of video`));
    row.append(avatar(r.who || '?'), txt);
    if (r.status === 'recording' && !lost) row.append(el('span', 'badge-live', 'LIVE'));
    return row;
  }) : [el('p', 'muted', 'No footage yet. Tap "Record from my phone" when the game starts.')]));
  const usable = recordings.filter((r) => r.metaId || (r.kind === 'live' && r.folderId));
  $('#room-make').disabled = !usable.length;
  $('#room-make').textContent = usable.length > 1 ? `Make highlights — ${new Set(usable.map((r) => r.who)).size > 1 ? new Set(usable.map((r) => r.who)).size + ' cameras' : usable.length + ' videos'}` : 'Make highlights';
  const rl = [...reels].sort((a, b) => (b.created && b.created.toMillis ? b.created.toMillis() : 0) - (a.created && a.created.toMillis ? a.created.toMillis() : 0));
  $('#room-reels').replaceChildren(...(rl.length ? rl.map((x) => {
    const row = el('div', 'reel-row');
    const t = el('div'); t.append(el('b', '', `Highlights by ${x.who || '?'}`), el('span', '', `${x.angles || 1} angle${x.angles > 1 ? 's' : ''} · ${x.clips || 0} rallies · ${fmtTime(x.seconds)}`));
    row.append(t);
    if (/^https:\/\/drive\.google\.com\//.test(x.link)) { const a = el('a', 'btn primary', 'Watch'); a.href = x.link; a.target = '_blank'; a.rel = 'noopener'; row.append(a); }
    return row;
  }) : [el('p', 'muted small', 'Highlights anyone makes show up here for everyone.')]));
  if (S.recorder && S.recorder.recording) { updateRoomPill(); checkStopAll(); }
  else if (S.recorder) checkSync();
}

$('#room-rec').addEventListener('click', () => needDrive(() => openCamera(S.curRoom)));
$('#room-upload').addEventListener('click', () => needDrive(() => pickVideos(S.curRoom)));
$('#room-make').addEventListener('click', () => makeHighlights({ room: S.curRoom }));
$('#room-teams').addEventListener('click', async () => {
  const l = await lineupSheet(roomLineup() || lastLineup(), { skipLabel: 'Cancel' });
  if (l) { await R.setLineup(S.curRoom, l).catch(() => {}); toast('Teams saved for everyone in the room'); }
});
