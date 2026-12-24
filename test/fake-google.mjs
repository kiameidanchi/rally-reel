// A pretend internet for the tests: this website, Google's sign-in, Drive and the rooms database,
// all on this computer. Nothing real is contacted and no account is needed.
import { execFileSync } from 'node:child_process';
import { X509Certificate, createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, existsSync, statSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { chromium } from 'playwright';

const root = new URL('..', import.meta.url).pathname;
export const SITE = 'https://kiameidanchi.github.io/rally-reel/';
const FOLDER = 'application/vnd.google-apps.folder';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

// ---- stand-ins for the scripts the app loads from Google ----
const SIGN_IN = `window.google = { accounts: { oauth2: { initTokenClient: (o) => ({ requestAccessToken: () => setTimeout(() => o.callback({ access_token: 'popup-token', expires_in: 3599 }), 30) }) } } };`;
const APP = 'export const initializeApp = () => ({});';
const AUTH = `const user = { uid: sessionStorage.uid || (sessionStorage.uid = 'u' + Math.random().toString(36).slice(2)) };
export const getAuth = () => ({ currentUser: null });
export const onAuthStateChanged = (a, f) => { setTimeout(() => f(null), 0); return () => {}; };
export const signInAnonymously = async () => ({ user });`;
const DATABASE = `let all = {}; const watching = new Set();
const call = (body) => fetch('https://rooms.test/write', { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
const load = async () => { all = await (await fetch('https://rooms.test/all')).json(); };
new EventSource('https://rooms.test/changes').onmessage = async () => { await load(); watching.forEach((f) => f()); };
const alive = (v) => (v && typeof v === 'object' ? (v.__time ? { toMillis: () => v.__time } : Array.isArray(v) ? v.map(alive) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, alive(x)]))) : v);
const shot = (path) => ({ id: path.split('/').pop(), ref: { path }, exists: () => path in all, data: () => alive(all[path]) });
const under = (path) => Object.keys(all).filter((k) => k.startsWith(path + '/') && !k.slice(path.length + 1).includes('/'));
export const getFirestore = () => ({});
export const serverTimestamp = () => ({ __time: 'now' });
export const collection = (db, ...p) => ({ path: p.join('/'), many: true });
export const doc = (at, ...p) => ({ path: at.many ? at.path + '/' + Math.random().toString(36).slice(2) : p.join('/'), get id() { return this.path.split('/').pop(); } });
export const setDoc = (ref, data, o) => call({ path: ref.path, data, merge: !!(o && o.merge) });
export const updateDoc = (ref, data) => call({ path: ref.path, data, merge: true });
export const deleteDoc = (ref) => call({ path: ref.path, gone: true });
export const where = (field, is, value) => (data) => data[field] === value;
export const query = (ref, ...asks) => ({ ...ref, asks });
export const getDocs = async (ref) => { await load(); return { docs: under(ref.path).filter((p) => (ref.asks || []).every((f) => f(all[p]))).map(shot) }; };
export const getDoc = async (ref) => { await load(); return shot(ref.path); };
export const onSnapshot = (ref, f) => { const tell = () => f(ref.many ? { docs: under(ref.path).map(shot) } : shot(ref.path)); watching.add(tell); load().then(tell); return () => watching.delete(tell); };`;

export async function startInternet() {
  const dir = mkdtempSync(join(tmpdir(), 'rally-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k'), '-out', join(dir, 'c'), '-days', '2', '-subj', '/CN=test'], { stdio: 'ignore' });
  const net = { files: new Map(), rooms: {}, signIns: [], n: 0 };
  const uploads = new Map(), listeners = new Set();
  const add = (f) => { const id = 'file' + ++net.n; net.files.set(id, { id, createdTime: new Date(1.7e12 + net.n * 1000).toISOString(), webViewLink: `https://drive.google.com/file/d/${id}/view`, parents: [], ...f }); return id; };
  const show = (f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: f.body ? String(f.body.length) : undefined, createdTime: f.createdTime, webViewLink: f.webViewLink, shared: !!f.shared });

  const server = https.createServer({ key: readFileSync(join(dir, 'k')), cert: readFileSync(join(dir, 'c')) }, async (req, res) => {
    const url = new URL(req.url, 'https://' + req.headers.host), host = url.hostname, path = url.pathname;
    const parts = []; for await (const c of req) parts.push(c);
    const body = Buffer.concat(parts);
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
    const send = (code, data, type = 'application/json', more = {}) => { res.writeHead(code, { ...cors, 'content-type': type, ...more }); res.end(typeof data === 'object' && !Buffer.isBuffer(data) ? JSON.stringify(data) : data); };
    if (req.method === 'OPTIONS') return send(204, '');

    if (host === 'kiameidanchi.github.io') {
      const file = join(root, path.replace('/rally-reel/', '') || 'index.html');
      return existsSync(file) && statSync(file).isFile() ? send(200, readFileSync(file), TYPES[extname(file)] || 'text/plain') : send(404, 'nothing here', 'text/plain');
    }
    if (host === 'accounts.google.com' && path === '/gsi/client') return send(200, SIGN_IN, 'text/javascript');
    if (host === 'accounts.google.com') {
      const q = Object.fromEntries(url.searchParams); net.signIns.push(q);
      return send(302, '', 'text/plain', { location: `${q.redirect_uri}#access_token=redirect-token&token_type=Bearer&expires_in=3599&state=${encodeURIComponent(q.state)}` });
    }
    if (host === 'www.gstatic.com') return send(200, path.includes('firebase-app') ? APP : path.includes('firebase-auth') ? AUTH : DATABASE, 'text/javascript');

    if (host === 'rooms.test') {
      if (path === '/changes') { res.writeHead(200, { ...cors, 'content-type': 'text/event-stream' }); listeners.add(res); req.on('close', () => listeners.delete(res)); return; }
      if (path === '/all') return send(200, net.rooms);
      const w = JSON.parse(body, (k, v) => (v && v.__time === 'now' ? { __time: Date.now() } : v));
      if (w.gone) delete net.rooms[w.path]; else net.rooms[w.path] = w.merge ? { ...net.rooms[w.path], ...w.data } : w.data;
      send(200, {}); listeners.forEach((l) => l.write('data: 1\n\n')); return;
    }

    if (host === 'www.googleapis.com') {
      const id = path.split('/')[4], file = net.files.get(id);
      const ours = /Bearer (popup|redirect)-token/.test(req.headers.authorization || '');
      if (path.startsWith('/session/')) {
        const u = uploads.get(path); u.body = Buffer.concat([u.body, body]);
        if (/\/\*$/.test(req.headers['content-range'] || '')) return send(308, '');
        return send(200, show(net.files.get(add(u))));
      }
      if (path === '/drive/v3/files' && req.method === 'GET') {
        const q = url.searchParams.get('q'), parent = (q.match(/^'(\w+)' in parents/) || [])[1], name = (q.match(/name='([^']+)'/) || [])[1];
        if (!ours && !(parent && net.files.get(parent)?.shared)) return send(404, {});
        return send(200, { files: [...net.files.values()].filter((f) => !f.trashed && (parent ? f.parents.includes(parent) : f.name === name)).map(show) });
      }
      if (req.method === 'GET') return file && (ours || net.files.get(file.parents[0])?.shared) ? send(200, file.body, file.mimeType) : send(404, {});
      if (!ours) return send(401, {});
      if (path === '/drive/v3/files') return send(200, { id: add(JSON.parse(body)) });
      if (path.endsWith('/permissions/anyoneWithLink') && req.method === 'DELETE') { file.shared = false; return send(204, ''); }
      if (path.endsWith('/permissions')) { file.shared = true; return send(200, { id: 'anyoneWithLink' }); }
      if (req.method === 'PATCH') { Object.assign(file, JSON.parse(body)); return send(200, { id }); }
      if (url.searchParams.get('uploadType') === 'resumable') {
        const at = '/session/' + ++net.n; uploads.set(at, { ...JSON.parse(body), body: Buffer.alloc(0) });
        return send(200, '', 'text/plain', { location: 'https://www.googleapis.com' + at });
      }
      const text = body.toString(), [, about, content] = text.split(text.split('\r\n')[0]).map((x) => x.slice(x.indexOf('\r\n\r\n') + 4).trimEnd());
      return send(200, { id: add({ ...JSON.parse(about), body: Buffer.from(content) }) });
    }
    return send(404, 'nothing here', 'text/plain');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // The browser finds every address on this computer and trusts one extra certificate, the one made above.
  const key = createHash('sha256').update(new X509Certificate(readFileSync(join(dir, 'c'))).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  const browser = await chromium.launch({ args: ['--proxy-server=direct://', `--host-resolver-rules=MAP * 127.0.0.1:${server.address().port}`, `--ignore-certificate-errors-spki-list=${key}`, '--autoplay-policy=no-user-gesture-required'] });

  return {
    net, FOLDER,
    // One phone. storage: what it already remembers. iphone: signs in with a full-page redirect.
    async phone(query = '', { storage = {}, iphone = false } = {}) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
        ...(iphone ? { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1' } : {}) });
      const page = await context.newPage();
      page.problems = [];
      page.on('pageerror', (e) => page.problems.push(e.message));
      await context.addInitScript((s) => { if (!localStorage.__set) { localStorage.__set = '1'; for (const k in s) localStorage.setItem(k, s[k]); } }, storage);
      await page.goto(SITE + query);
      return page;
    },
    async stop() { await browser.close(); listeners.forEach((l) => l.end()); server.close(); server.closeAllConnections(); },
  };
}
