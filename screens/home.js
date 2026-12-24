// Your games, the settings sheet and signing in to Google Drive.

import { FOLDER_MIME } from '../drive.js?v=18';
import { isOld } from '../rooms.js?v=18';
import { S, $, DEMO, settings, saveSettings, myName, show, toast, fmtTime, el, parseFolder, prettyDate, sheet, confirmSheet } from '../ui.js?v=18';
import { cleanLineup, lastLineup, lineupSheet } from '../lineups.js?v=18';
import { enterRoom } from './room.js?v=18';
import { makeHighlights } from './editor.js?v=18';

// Run fn only when signed in to Google. If not, ask (inside the same tap).
export function needDrive(fn) {
  if (S.drive.valid) return fn();
  // Home-screen apps on iPhone can't use Google's pop-up, so they sign in with a full-page redirect.
  if (S.drive.preferRedirect) { S.drive.signInRedirect(S.pendingRoom); return; }
  S.drive.signIn('').then(() => { renderHome(); if (S.pendingRoom) { const c = S.pendingRoom; S.pendingRoom = null; enterRoom(c, true); } })
    .catch((e) => toast('Google sign-in did not finish: ' + e.message));
}

export function goHome() {
  show('home');
  const n = myName();
  $('#hello').textContent = `Welcome, ${n}`;
  $('#me-btn').textContent = n.charAt(0).toUpperCase();
  renderHome();
}

$('#connect').addEventListener('click', () => needDrive(() => {}));
$('#refresh').addEventListener('click', () => renderHome());
$('#me-btn').addEventListener('click', openSettings);
$('#t-settings').addEventListener('click', openSettings);

async function renderHome() {
  const signedIn = S.drive.valid;
  $('#connect-card').hidden = signedIn;
  const list = $('#list');
  if (!signedIn) {
    list.replaceChildren(Object.assign(el('div', 'empty'), { innerHTML: '<b>Connect Google Drive to start</b>Your games live in your own Drive – nothing fills up your phone.' }));
    return;
  }
  if (S.pendingRoom) { const c = S.pendingRoom; S.pendingRoom = null; enterRoom(c, true); return; }
  list.replaceChildren(el('p', 'muted', 'Loading your games…'));
  try {
    const root = await S.drive.root();
    const folders = (await S.drive.listChildren(root))
      .filter((f) => f.mimeType === FOLDER_MIME)
      .sort((a, b) => (b.createdTime || '').localeCompare(a.createdTime || ''));
    if (!folders.length) {
      list.replaceChildren(Object.assign(el('div', 'empty'), { innerHTML: '<b>No games yet</b>Tap “Record a game” to film your first one, or upload videos from your gallery.' }));
      return;
    }
    list.replaceChildren(...folders.map(gameCard));
    closeOldFootage(folders).catch(() => { /* next time */ });
  } catch (e) {
    if (e.auth) { $('#connect-card').hidden = false; list.replaceChildren(); return; }
    list.replaceChildren(el('p', 'muted', 'Could not load games: ' + e.message));
  }
}

// Footage filmed for a room is shared by link so the others can use it. Once the room has closed, so does the link.
// Finished highlights keep theirs, because people send that link to friends.
async function closeOldFootage(folders) {
  for (const f of folders) {
    const { code, label } = parseFolder(f.name);
    if (f.shared && code && !label.endsWith('highlights') && isOld(Date.parse(f.createdTime))) await S.drive.makePrivate(f.id);
  }
}

function gameCard(folder) {
  const info = parseFolder(folder.name);
  const c = el('div', 'game');
  const th = el('div', 'thumb');
  const body = el('div', 'game-body');
  const title = el('div', 'game-title', info.label ? info.label.replace(/ highlights$/, '') : 'Game');
  if (info.code) title.append(el('span', 'room-chip', 'ROOM'));
  const meta = el('div', 'game-info', prettyDate(info.date));
  const sub = el('div', 'game-info', '…');
  const actions = el('div', 'game-actions');
  body.append(title, meta, sub, actions);
  c.append(th, body);
  S.drive.listChildren(folder.id).then((files) => {
    const clips = files.filter((f) => /^clip_\d+\./.test(f.name));
    const video = files.find((f) => /^video\./.test(f.name));
    const reel = files.filter((f) => f.name.startsWith('Highlights')).sort((a, b) => (b.createdTime || '').localeCompare(a.createdTime || ''))[0];
    const thumb = files.find((f) => f.name === 'thumb.jpg');
    if (thumb) th.style.backgroundImage = `url("${S.drive.publicUrl(thumb.id)}")`;
    const mb = (clips.reduce((a, f) => a + Number(f.size || 0), 0) + Number(video ? video.size || 0 : 0)) / 1048576;
    const size = mb >= 1024 ? (mb / 1024).toFixed(1) + ' GB' : Math.round(mb) + ' MB';
    sub.textContent = clips.length ? `≈ ${fmtTime(clips.length * 10)} filmed · ${size}` : video ? `Uploaded video · ${size}` : reel ? 'Highlights' : 'Nothing saved';
    if (reel) th.append(el('span', 'tag reel', 'HIGHLIGHTS'));
    else if (clips.length || video) th.append(el('span', 'tag', clips.length ? 'RAW' : 'UPLOAD'));
    if (reel) {
      const link = S.drive.viewLink(reel);
      if (link) { const a = el('a', 'btn primary', 'Watch'); a.href = link; a.target = '_blank'; a.rel = 'noopener'; actions.append(a); }
    }
    if (info.code && !DEMO) { const b = el('button', 'btn', 'Room'); b.onclick = () => enterRoom(info.code, true); actions.append(b); }
    if ((clips.length || video) && !info.label.endsWith('highlights')) {
      const mk = el('button', reel ? 'btn' : 'btn primary', reel ? 'Remake' : 'Make highlights');
      mk.onclick = () => makeHighlights({ folder });
      actions.append(mk);
    }
    const more = el('button', 'btn ghost', '•••');
    more.onclick = () => manage(folder, clips.concat(video ? [video] : []), reel, files);
    actions.append(more);
  }).catch(() => { sub.textContent = 'could not load'; });
  return c;
}

export async function readLineup(files) {
  const lf = files.filter((f) => f.name === 'lineup.json').sort((a, b) => (b.createdTime || '').localeCompare(a.createdTime || ''))[0];
  if (lf) { try { return cleanLineup(await S.drive.fetchJson(lf.id)); } catch { /* fall through */ } }
  return null;
}

async function manage(folder, raw, reel, files) {
  const choice = await sheet((b, close) => {
    b.append(el('h3', '', 'This game'));
    const btns = el('div', 'btns');
    if (raw.length) { const t = el('button', 'btn big', 'Teams & lineups'); t.onclick = () => close('teams'); btns.append(t); }
    if (reel && raw.length) {
      const f = el('button', 'btn big', `Free up space — remove ${raw.length} raw file${raw.length === 1 ? '' : 's'}, keep highlights`);
      f.onclick = () => close('free'); btns.append(f);
    }
    const d = el('button', 'btn big', 'Delete this game'); d.onclick = () => close('delete');
    const x = el('button', 'btn ghost big', 'Cancel'); x.onclick = () => close(null);
    btns.append(d, x); b.append(btns);
  });
  if (choice === 'teams') {
    let current = await readLineup(files || []);
    if (!current) {
      const mf = (files || []).find((f) => f.name === 'meta.json');
      if (mf) { try { current = cleanLineup((await S.drive.fetchJson(mf.id)).lineup); } catch { /* none */ } }
    }
    const l = await lineupSheet(current || lastLineup(), { skipLabel: 'Cancel' });
    if (l) {
      try { await S.drive.uploadJson('lineup.json', folder.id, l); toast('Teams saved — they will open your next highlights.'); } catch (e) { toast('Could not save: ' + e.message); }
    }
    return;
  }
  if (choice === 'free') {
    try {
      for (let i = 0; i < raw.length; i += 8) await Promise.all(raw.slice(i, i + 8).map((f) => S.drive.trash(f.id)));
      toast('Raw footage moved to your Drive trash.');
    } catch (e) { toast('Could not remove: ' + e.message); }
  } else if (choice === 'delete') {
    if (await confirmSheet('Delete this game?', 'It goes to your Google Drive trash (Drive empties it after 30 days).', 'Delete', true)) {
      try { await S.drive.trash(folder.id); toast('Moved to Drive trash.'); } catch (e) { toast('Could not delete: ' + e.message); }
    }
  }
  renderHome();
}

function openSettings() {
  sheet((b, close) => {
    b.append(el('h3', '', 'Settings'));
    const nameIn = el('input'); nameIn.value = myName(); nameIn.maxLength = 20;
    const nameField = el('label', 'field'); nameField.append(el('span', '', 'Your name (shown to your room)'), nameIn);
    b.append(nameField);
    const mkSeg = (label, key, opts) => {
      const row = el('div', 'row-set'); row.append(el('span', '', label));
      const seg = el('div', 'seg');
      opts.forEach(([v, t]) => {
        const btn = el('button', settings[key] === v ? 'on' : '', t);
        btn.onclick = () => { settings[key] = v; saveSettings(); seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === btn)); };
        seg.append(btn);
      });
      row.append(seg); b.append(row);
    };
    mkSeg('Highlight length', 'length', [[60, '1 min'], [120, '2 min'], [240, '4 min']]);
    mkSeg('Recording quality', 'quality', [['720', '720p'], ['1080', '1080p']]);
    b.append(el('p', 'muted small', '720p uses ≈1.6 GB of Drive per hour, 1080p ≈2.7 GB (free Drive: 15 GB). Use "⋯ → Free up space" on a game after making highlights.'));
    b.append(el('p', 'muted small', 'Privacy: videos are saved in your own Google Drive and shared by private link, so phones in your room can play them. Anyone with a link can view that video – links are never listed anywhere public.'));
    const btns = el('div', 'btns');
    const save = el('button', 'btn primary big', 'Save'); save.onclick = () => {
      const v = nameIn.value.trim(); if (v) localStorage.setItem('rr_name', v.slice(0, 20));
      close(); goHome();
    };
    btns.append(save);
    if (!DEMO && S.drive.valid) {
      const out = el('button', 'btn ghost big', 'Disconnect Google on this phone');
      out.onclick = () => { localStorage.removeItem('rr_tok'); location.reload(); };
      btns.append(out);
    }
    b.append(btns);
  });
}

let positionsMod = null;
document.querySelectorAll('#tabbar button').forEach((b) => b.addEventListener('click', async () => {
  if (b.dataset.tab === 'home') { goHome(); return; }
  show('positions');
  try {
    if (!positionsMod) positionsMod = await import('../positions.js?v=18');
    positionsMod.mount($('#pos-root'));
  } catch (e) { $('#pos-root').textContent = 'Could not load: ' + e.message; }
}));
