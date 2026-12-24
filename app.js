// Starts the app. Each screen lives in its own file in screens/.

import { GoogleDrive, MockDrive } from './drive.js?v=14';
import * as R from './rooms.js?v=14';
import { S, $, params, DEMO, FAKECAM, show, toast } from './ui.js?v=14';
import { goHome } from './screens/home.js?v=14';
import { enterRoom } from './screens/room.js?v=14';
import './screens/camera.js?v=14';
import './screens/editor.js?v=14';
import './screens/gallery.js?v=14';

async function boot() {
  if ('serviceWorker' in navigator && !FAKECAM && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (DEMO) {
    S.drive = new MockDrive();
    document.body.classList.add('demo');
  } else {
    S.drive = new GoogleDrive(window.RR_CONFIG.clientId);
    try { await S.drive.init(); } catch { toast('Could not reach Google. Are you online?'); }
  }
  if (S.drive.returnState) S.pendingRoom = R.cleanCode(S.drive.returnState) || null; // back from Google sign-in
  if (!localStorage.getItem('rr_name') && !DEMO) { show('onboard'); return; }
  afterReady();
}

function afterReady() {
  const code = R.cleanCode(params.get('room'));
  if (code && !DEMO) {
    history.replaceState(null, '', location.pathname + (FAKECAM ? location.search.replace(/[?&]room=[^&]*/, '') : ''));
    if (S.drive.valid) enterRoom(code, true); else { S.pendingRoom = code; goHome(); toast(`Connect Google Drive to join room ${code}`, 5000); }
    return;
  }
  goHome();
}
$('#ob-go').addEventListener('click', () => {
  const v = $('#ob-name').value.trim();
  if (!v) { $('#ob-name').focus(); toast('Type your name first'); return; }
  localStorage.setItem('rr_name', v.slice(0, 20));
  afterReady();
});
$('#ob-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#ob-go').click(); });

boot();
