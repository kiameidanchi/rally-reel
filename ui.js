// What every screen uses: settings, small page helpers, the bottom sheet, dates and keeping the phone awake.

// What the app is doing right now, shared by all screens.
export const S = { drive: null, recorder: null, busy: false, curRoom: null, roomState: null, pendingRoom: null };

export const $ = (s) => document.querySelector(s);
export const params = new URLSearchParams(location.search);
export const DEMO = params.has('demo');

export const FAKECAM = DEMO || params.has('fakecam');

// ---------- settings ----------
export const settings = (() => {
  let s = {};
  try { s = JSON.parse(localStorage.getItem('rr_settings') || '{}'); } catch { /* ignore */ }
  return { length: 120, quality: '720', ...s };
})();
export const saveSettings = () => { try { localStorage.setItem('rr_settings', JSON.stringify(settings)); } catch { /* ignore */ } };
export const myName = () => ((FAKECAM && params.get('as')) || localStorage.getItem('rr_name') || '').trim() || 'Me';

// ---------- helpers ----------
export function show(id) {
  document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.id !== id; });
  const tabbed = id === 'home' || id === 'positions';
  $('#tabbar').hidden = !tabbed;
  document.querySelectorAll('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === id));
  window.scrollTo(0, 0);
}

let toastTimer;
export function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
export const fmtTime = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
};
export function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
export function avatar(name, cls = 'avatar') {
  return el('div', cls, (name || '?').trim().charAt(0).toUpperCase());
}

let wakeLock = null, warnedLock = false;
export async function keepAwake(on) {
  let ok = !on;
  try {
    if (on && 'wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); ok = true; }
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* not supported / not allowed */ }
  // older phones can't keep the screen on by themselves – if it locks, the camera stops
  if (on && !ok && !warnedLock && /Mobi|Android|iP(hone|ad|od)/.test(navigator.userAgent)) {
    warnedLock = true;
    toast('Tip: set Auto-Lock / Screen timeout to “Never” in your phone settings while filming', 7000);
  }
}
document.addEventListener('visibilitychange', () => { if (S.busy && document.visibilityState === 'visible') keepAwake(true); });
window.addEventListener('beforeunload', (e) => { if (S.busy) { e.preventDefault(); e.returnValue = ''; } });

const pad = (n) => String(n).padStart(2, '0');
export function stamp(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`; }
export function parseFolder(name) {
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d)\.(\d\d)(?: · (.*?))?(?: \[([A-Z0-9]{4,8})\])?$/.exec(name || '');
  if (!m) return { date: null, label: name, code: null };
  return { date: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]), label: m[6] || '', code: m[7] || null };
}
export function prettyDate(d) {
  if (!d) return '';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' +
    d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

// ---------- bottom sheet ----------
export function sheet(build) {
  const bg = $('#sheet-bg'), sh = $('#sheet'), body = $('#sheet-body');
  body.replaceChildren();
  let done;
  const p = new Promise((r) => { done = r; });
  const close = (v) => { bg.hidden = true; sh.hidden = true; bg.onclick = null; done(v); };
  build(body, close);
  bg.hidden = false; sh.hidden = false;
  bg.onclick = () => close(null);
  return p;
}
export function confirmSheet(title, text, yes = 'Yes', danger = false) {
  return sheet((b, close) => {
    b.append(el('h3', '', title), el('p', 'muted', text));
    const btns = el('div', 'btns');
    const y = el('button', 'btn primary big', yes); y.onclick = () => close(true);
    const n = el('button', 'btn ghost big', 'Cancel'); n.onclick = () => close(false);
    btns.append(y, n); b.append(btns);
  });
}
