// The whole app in a real browser, with fake cameras and a pretend Google (see fake-google.mjs).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { after, before, beforeEach, describe, test } from 'node:test';
import { SITE, startInternet } from './fake-google.mjs';

let world;
before(async () => { world = await startInternet(); });
after(() => world?.stop());
beforeEach(() => { world.net.files.clear(); world.net.rooms = {}; world.net.signIns = []; });

const kia = { storage: { rr_name: 'Kia', rr_settings: '{"length":60}' } };
const seen = (page, id) => page.locator(id).isVisible();
const token = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('rr_tok') || 'null')?.token ?? null);
// waits for the finished film, or says what the app told the person instead
async function filmDone(page) {
  await page.waitForFunction(() => !document.querySelector('#edit-result').hidden || document.querySelector('#edit').hidden, null, { timeout: 120000 });
  assert.equal(await page.locator('#edit').isVisible(), true, 'the editor gave up: ' + (await page.locator('#toast').textContent()));
}
const named = (re) => [...world.net.files.values()].filter((f) => re.test(f.name));

test('every file the app asks for exists and carries the same version', async () => {
  const page = await world.phone('', kia);
  const asked = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => [r.name, r.responseStatus]).filter(([u]) => u.startsWith(location.origin)));
  const inOffline = [...readFileSync(new URL('../sw.js', import.meta.url), 'utf8').matchAll(/v=?(\d+)/g)].map((m) => m[1]);
  assert.deepEqual(asked.filter(([, status]) => status !== 200), []);
  assert.ok(asked.length > 15);
  assert.equal(new Set([...asked.map(([u]) => new URL(u).searchParams.get('v')).filter(Boolean), ...inOffline]).size, 1);
  await page.context().close();
});

test('opening the app loads only its own files, fonts included, and Google’s sign-in', async () => {
  const page = await world.phone('', kia);
  await page.evaluate(() => document.fonts.ready);
  const asked = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => new URL(r.name).origin));
  assert.deepEqual([...new Set(asked)].sort(), ['https://accounts.google.com', new URL(SITE).origin]); // the sign-in has to be ready before somebody taps the button
  const loaded = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')));
  assert.ok(loaded.includes('Inter') && loaded.includes('Barlow Condensed'), String(loaded));
  await page.context().close();
});

test('the offline copy holds every file of the app', async () => {
  const root = new URL('..', import.meta.url);
  const list = new Set();
  // run the service worker's list for real
  new Function('self', 'caches', readFileSync(new URL('sw.js', root), 'utf8') + ';self.list(SHELL)')({ addEventListener() {}, list: (s) => s.forEach((x) => list.add(x.split('?')[0])) }, {});
  for (const f of [...readdirSync(root).filter((f) => /\.(js|css)$/.test(f) && f !== 'sw.js'), ...readdirSync(new URL('screens', root)).map((f) => 'screens/' + f), ...readdirSync(new URL('vendor', root)).map((f) => 'vendor/' + f), 'fonts/inter.woff2', 'fonts/barlow-800.woff2']) assert.ok(list.has(f), f);
  for (const f of list) assert.doesNotThrow(() => f === './' || readFileSync(new URL(f, root)), f);
});

// the browser only notices a wrong address when somebody gets to that screen
test('every address inside the code leads to a file', () => {
  const root = new URL('..', import.meta.url);
  let looked = 0;
  for (const f of [...readdirSync(root).filter((f) => f.endsWith('.js')), ...readdirSync(new URL('screens', root)).map((f) => 'screens/' + f)]) {
    for (const [, to] of readFileSync(new URL(f, root), 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"?]*)/g)) {
      looked++;
      assert.doesNotThrow(() => readFileSync(new URL(to, new URL(f, root))), `${f} asks for ${to}`);
    }
  }
  assert.ok(looked > 40, `looked at ${looked}`);
});

test('the Positions board opens, turns through all six rotations and plays a rally', async () => {
  const page = await world.phone('?demo', kia);
  await page.click('#tabbar [data-tab=positions]');
  const board = page.locator('#pos-root');
  await board.locator('svg.court').waitFor();
  assert.match(await board.textContent(), /6-2 Rotations/);
  const spots = () => page.evaluate(() => [...document.querySelectorAll('#pos-root .p')].filter((g) => g.style.opacity !== '0').map((g) => g.dataset.p + g.style.transform).join());
  const seenSpots = new Set();
  for (let r = 1; r <= 6; r++) { await page.click(`#pos-root [aria-label="Rotation ${r}"]`); seenSpots.add(await spots()); }
  assert.equal(seenSpots.size, 6, 'every rotation stands differently');
  await page.click('text=Play the rally');
  await page.waitForSelector('#pos-root >> text=Pause');
  await page.click('#pos-root >> text=Pause');
  await page.click('#tabbar [data-tab=home]');
  assert.equal(await seen(page, '#home'), true);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

describe('signing in to Google', () => {
  test('with the pop-up', async () => {
    const page = await world.phone('', kia);
    await page.click('#connect');
    await page.waitForSelector('text=No games yet');
    assert.equal(await token(page), 'popup-token');
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  test('with the full page on an iPhone, and only once', async () => {
    const page = await world.phone('', { ...kia, iphone: true });
    await page.click('#connect');
    await page.waitForSelector('text=No games yet');
    assert.equal(await token(page), 'redirect-token');
    assert.equal(new URL(page.url()).hash, '', 'the key is taken out of the address');
    const { state } = world.net.signIns[0];
    assert.match(state, /^[0-9a-f]{32}\.$/);
    // the same return address, used again with somebody else's key
    await page.goto('about:blank');
    await page.goto(`${SITE}#access_token=stranger&expires_in=3599&state=${state}`);
    await page.waitForSelector('#home:not([hidden])');
    assert.equal(await token(page), 'redirect-token');
    await page.context().close();
  });

  for (const state of ['', 'ABCDEF', '0'.repeat(32) + '.', 'undefined.']) test(`a sign-in in somebody else's link is refused (state "${state.slice(0, 9)}")`, async () => {
    const page = await world.phone(`#access_token=stranger&expires_in=3599&state=${state}`, kia);
    await page.waitForSelector('#connect-card:not([hidden])');
    assert.equal(await token(page), null);
    assert.equal(new URL(page.url()).hash, '');
    await page.context().close();
  });

  test('coming back from Google opens the room from the invitation', async () => {
    world.net.rooms['rooms/ABC234'] = { name: 'Saturday', hostUid: 'x', created: { __time: Date.now() } };
    const page = await world.phone('?room=ABC234', { ...kia, iphone: true });
    await page.waitForSelector('#connect-card:not([hidden])');
    await page.click('#connect');
    await page.waitForSelector('#room:not([hidden]) >> text=Saturday');
    assert.match(world.net.signIns[0].state, /\.ABC234$/);
    await page.context().close();
  });
});

describe('filming', () => {
  test('one phone: pieces, a summary and a picture end up in the player’s own Drive', async () => {
    const page = await world.phone('?fakecam', kia);
    await page.click('#connect'); await page.waitForSelector('text=No games yet');
    await page.click('#rec-solo'); await page.click('text=Skip');
    await page.click('#rec-start');
    await page.waitForTimeout(13000);
    await page.click('#rec-mark');
    await page.click('#rec-stop');
    await page.waitForSelector('#done:not([hidden])', { timeout: 20000 });
    assert.equal(named(/^clip_\d+\.(mp4|webm)$/).length, 2);
    assert.ok(named(/^clip_/).every((f) => f.body.length > 1000));
    const meta = JSON.parse(named(/^meta\.json$/)[0].body);
    assert.equal(meta.complete, true);
    assert.equal(meta.marks.length, 1);
    assert.ok(meta.duration > 12 && meta.duration < 18, String(meta.duration));
    assert.ok(Math.abs(meta.timeline.loud.length * 0.25 - meta.duration) < 1.5);
    await page.click('#done-home');
    await page.waitForSelector('.game >> text=Make highlights');
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  test('a video from the gallery is saved, checked for rallies and edited', async () => {
    const page = await world.phone('?fakecam', { storage: { ...kia.storage, rr_tok: JSON.stringify({ token: 'popup-token', expires: Date.now() + 3e6 }) } });
    await page.waitForSelector('text=No games yet');
    // any video will do: film ten seconds with the pretend camera first
    await page.click('#rec-solo'); await page.click('text=Skip'); await page.click('#rec-start');
    await page.waitForTimeout(12000);
    await page.click('#rec-stop'); await page.waitForSelector('#done:not([hidden])', { timeout: 20000 });
    const { body, mimeType } = named(/^clip_00000/)[0];
    await page.click('#done-home');
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.click('#t-upload')]);
    await picker.setFiles({ name: 'my match.webm', mimeType, buffer: body });
    await page.click('text=Skip');
    await page.waitForSelector('#imp-done:not([hidden])', { timeout: 60000 });
    assert.match(await page.locator('#imp-list').innerText(), /Saved · 0:(09|10|11)/);
    assert.deepEqual(named(/^video\./)[0].body, body, 'every byte arrived');
    const meta = named(/^meta\.json$/).map((f) => JSON.parse(f.body)).find((m) => m.kind === 'file');
    assert.ok(meta.timeline.loud.length > 30 && meta.timeline.loud.some((v) => v > -60), 'it listened to the video');
    await page.click('#imp-done');
    await page.click('.game:has-text("Uploaded video") >> text=Make highlights'); await page.waitForSelector('#edit:not([hidden])');
    await filmDone(page);
    assert.equal(named(/^Highlights/).length, 1);
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  test('deleting a game asks first, then moves it to the Drive bin', async () => {
    const page = await world.phone('?fakecam', { storage: { ...kia.storage, rr_tok: JSON.stringify({ token: 'popup-token', expires: Date.now() + 3e6 }) } });
    await page.waitForSelector('text=No games yet');
    const root = named(/^Volleyball Highlights$/)[0].id;
    world.net.files.set('game1', { id: 'game1', name: '2026-12-01 18.30', mimeType: world.FOLDER, parents: [root], createdTime: '2026-12-01' });
    await page.click('#refresh');
    await page.click('text=•••'); await page.click('text=Delete this game'); await page.click('text=Cancel');
    assert.ok(!world.net.files.get('game1').trashed);
    await page.click('text=•••'); await page.click('text=Delete this game'); await page.click('.sheet >> text="Delete"');
    await page.waitForSelector('text=No games yet');
    assert.equal(world.net.files.get('game1').trashed, true);
    await page.context().close();
  });

  test('two phones in a room start together, stop together and make one film', async () => {
    const a = await world.phone('?fakecam&device=a', kia);
    await a.click('#connect'); await a.waitForSelector('text=No games yet');
    await a.click('#t-create'); await a.fill('#sheet input', 'Saturday'); await a.click('text=Create room >> nth=-1');
    await a.waitForSelector('#room:not([hidden]) >> text=Saturday');
    const code = await a.locator('#room-code').innerText();
    assert.match(code, /^[A-Z2-9]{6}$/);
    await a.click('#room-qr-btn');
    await a.waitForSelector('#room-qr svg');

    const b = await world.phone('?fakecam&device=b', { storage: { ...kia.storage, rr_name: 'Sara' } });
    await b.click('#connect'); await b.waitForSelector('text=No games yet');
    await b.click('#t-join'); await b.fill('#sheet input', code.toLowerCase()); await b.click('.sheet >> text=Join >> nth=-1');
    await a.waitForSelector('#room-members >> text=Sara');

    for (const p of [a, b]) { await p.click('#room-rec'); await p.click('text=Skip'); }
    await a.click('#rec-ready');
    await a.waitForSelector('#sync-text >> text=waiting for Sara');
    await b.click('#rec-ready');
    await Promise.all([a, b].map((p) => p.waitForSelector('#rec-live:not([hidden])', { timeout: 15000 })));
    const starts = Object.entries(world.net.rooms).filter(([k]) => k.includes('/recordings/')).map(([, v]) => v.startMs);
    assert.equal(starts.length, 2);
    assert.ok(Math.abs(starts[0] - starts[1]) < 400, `started ${Math.abs(starts[0] - starts[1])} ms apart`);

    await a.waitForTimeout(24000);
    await a.click('#rec-stop'); await a.click('text=Stop everyone');
    await Promise.all([a, b].map((p) => p.waitForSelector('#room:not([hidden])', { timeout: 30000 })));
    await a.waitForFunction(() => /2 cameras/.test(document.querySelector('#room-make').textContent));
    await a.click('#room-make'); await a.waitForSelector('#edit:not([hidden])');
    await filmDone(a);
    const film = named(/^Highlights Saturday/)[0];
    assert.ok(film.body.length > 100000, 'the film has something in it');
    assert.match(await a.locator('#result-msg').innerText(), /2 camera angles/);
    await b.waitForSelector('#room-reels >> text=Highlights by Kia');
    assert.equal(await b.locator('#room-reels a').getAttribute('href'), film.webViewLink);
    assert.deepEqual([...a.problems, ...b.problems], []);
    await a.context().close(); await b.context().close();
  });

  test('a link planted in a room can’t run code on a phone', async () => {
    world.net.rooms['rooms/ABC234'] = { name: 'Saturday', hostUid: 'x', created: { __time: Date.now() } };
    ['javascript:alert(1)', 'https://drive.google.com.evil.test/', 'http://drive.google.com/x'].forEach((link, i) => { world.net.rooms[`rooms/ABC234/reels/${i}`] = { who: 'Stranger', link, seconds: 5, created: { __time: 1 } }; });
    const page = await world.phone('?room=ABC234', { storage: { ...kia.storage, rr_tok: JSON.stringify({ token: 'popup-token', expires: Date.now() + 3e6 }) } });
    await page.waitForSelector('#room-reels >> text=Highlights by Stranger');
    assert.equal(await page.locator('#room-reels a').count(), 0);
    await page.context().close();
  });
});

describe('after 30 days', () => {
  const days = (n) => Date.now() - n * 86400000;
  const signedIn = { ...kia.storage, rr_tok: JSON.stringify({ token: 'popup-token', expires: Date.now() + 3e6 }) };

  test('a room is deleted by the phone that made it, and nobody else’s is touched', async () => {
    const page = await world.phone('', { storage: signedIn });
    await page.evaluate(() => { sessionStorage.uid = 'kia'; });
    const room = (hostUid, age) => ({ name: 'Game', hostUid, created: { __time: days(age) } });
    Object.assign(world.net.rooms, { 'rooms/OLDONE': room('kia', 31), 'rooms/OLDONE/members/x_1': { who: 'Sara' }, 'rooms/OLDONE/recordings/r1': { who: 'Sara', folderId: 'f' }, 'rooms/OLDONE/reels/v1': { link: '' },
      'rooms/NEWONE': room('kia', 29), 'rooms/NEWONE/members/x_1': { who: 'Sara' }, 'rooms/THEIRS': room('sara', 31) });
    await page.click('#t-join'); await page.fill('#sheet input', 'NEWONE'); await page.click('.sheet >> text=Join >> nth=-1');
    await page.waitForSelector('#room-members >> text=Kia');
    await page.waitForFunction(async () => !Object.keys(await (await fetch('https://rooms.test/all')).json()).some((k) => k.includes('OLDONE')));
    assert.deepEqual(Object.keys(world.net.rooms).filter((k) => !k.includes('kia_')).sort(), ['rooms/NEWONE', 'rooms/NEWONE/members/x_1', 'rooms/THEIRS']);
    await page.context().close();
  });

  test('raw footage from a room is no longer shared, highlights and your own games still are', async () => {
    const page = await world.phone('', { storage: signedIn });
    await page.waitForSelector('text=No games yet');
    const root = named(/^Volleyball Highlights$/)[0].id;
    const game = (id, name, age) => world.net.files.set(id, { id, name, mimeType: world.FOLDER, parents: [root], shared: true, createdTime: new Date(days(age)).toISOString() });
    game('raw', '2026-11-20 18.30 · Saturday [ABC234]', 31); game('fresh', '2026-11-28 18.30 · Saturday [ABC234]', 29);
    game('film', '2026-11-20 19.30 · Saturday highlights [ABC234]', 31); game('solo', '2026-11-20 20.30', 31);
    await page.click('#refresh');
    await page.waitForSelector('.game >> nth=3');
    await page.waitForTimeout(500);
    assert.deepEqual(['raw', 'fresh', 'film', 'solo'].map((id) => world.net.files.get(id).shared), [false, true, true, true]);
    await page.context().close();
  });
});

test('the demo films and edits without touching Google', async () => {
  const page = await world.phone('?demo');
  await page.click('#rec-solo'); await page.click('text=Skip');
  await page.click('#rec-start');
  await page.waitForTimeout(24000);
  await page.click('#rec-stop');
  await page.waitForSelector('#done:not([hidden])', { timeout: 20000 });
  await page.click('#done-make'); await page.waitForSelector('#edit:not([hidden])');
  await filmDone(page);
  assert.match(await page.locator('#result-msg').innerText(), /\d rallies/);
  assert.equal(world.net.files.size, 0);
  assert.deepEqual(page.problems, []);
  assert.equal(await seen(page, '#edit-video'), true);
  await page.context().close();
});
