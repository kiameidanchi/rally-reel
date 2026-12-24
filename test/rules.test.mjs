// Who may read and write what in the rooms database, tested against Google's own emulator:
//   npx firebase-tools emulators:exec --only firestore --project demo-rally "node --test test/rules.test.mjs"
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const DB = `projects/demo-rally/databases/(default)/documents`;
const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
const token = (who) => (who === 'owner' ? 'owner' : `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: who, user_id: who, aud: 'demo-rally', iss: 'https://securetoken.google.com/demo-rally', iat: 1, exp: 9999999999, firebase: { sign_in_provider: 'anonymous' } })}.`);
const value = (v) => (v instanceof Date ? { timestampValue: v.toISOString() } : { stringValue: String(v) });
const call = async (who, path, method = 'GET', body) => (await fetch(`http://${HOST}/v1/${path}`, { method, headers: who ? { Authorization: 'Bearer ' + token(who) } : {}, body: body && JSON.stringify(body) }));
// now: a field the server fills in with its own time
const write = async (who, path, data, { now, only } = {}) => (await call(who, `${DB}:commit`, 'POST', { writes: [{
  update: { name: `${DB}/${path}`, fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, value(v)])) },
  ...(only ? { updateMask: { fieldPaths: Object.keys(data) } } : {}), ...(now ? { updateTransforms: [{ fieldPath: now, setToServerValue: 'REQUEST_TIME' }] } : {}) }] })).status;
const read = async (who, path) => (await call(who, `${DB}/${path}`)).status;
const remove = async (who, path) => (await call(who, `${DB}/${path}`, 'DELETE')).status;
const rooms = async (who, of) => (await call(who, `${DB}:runQuery`, 'POST', { structuredQuery: { from: [{ collectionId: 'rooms' }], ...(of ? { where: { fieldFilter: { field: { fieldPath: 'hostUid' }, op: 'EQUAL', value: value(of) } } } : {}) } })).status;
const daysAgo = (n) => new Date(Date.now() - n * 86400000);
const [YES, NO, NONE] = [200, 403, 404];

beforeEach(async () => {
  await fetch(`http://${HOST}/emulator/v1/${DB}`, { method: 'DELETE' });
  for (const [code, age] of [['NEW', 29.9], ['OLD', 30.1]]) {
    await write('owner', `rooms/${code}`, { hostUid: 'kia', name: 'Saturday', created: daysAgo(age) });
    await write('owner', `rooms/${code}/members/sara_1`, { uid: 'sara', who: 'Sara' });
    await write('owner', `rooms/${code}/recordings/r1`, { uid: 'sara', folderId: 'f' });
    await write('owner', `rooms/${code}/reels/v1`, { uid: 'sara', link: 'https://drive.google.com/file/d/1/view' });
  }
});

describe('an open room', () => {
  test('anyone with the code who is signed in can look in', async () => {
    for (const path of ['rooms/NEW', 'rooms/NEW/members', 'rooms/NEW/recordings', 'rooms/NEW/reels']) {
      assert.equal(await read('reza', path), YES, path);
      assert.equal(await read(null, path), NO, path + ' without signing in');
    }
    assert.equal(await read('reza', 'rooms/WRONG'), NONE);
  });
  test('people add only their own things', async () => {
    assert.equal(await write('reza', 'rooms/NEW/members/reza_1', { uid: 'reza' }), YES);
    assert.equal(await write('reza', 'rooms/NEW/members/sara_1', { uid: 'reza' }), NO);
    assert.equal(await write('reza', 'rooms/NEW/members/rezashah_1', { uid: 'reza' }), NO, 'a name that only starts the same');
    assert.equal(await write('reza', 'rooms/NEW/recordings/r2', { uid: 'reza' }), YES);
    assert.equal(await write('reza', 'rooms/NEW/recordings/r3', { uid: 'sara' }), NO);
    assert.equal(await write('reza', 'rooms/NEW/recordings/r1', { uid: 'reza' }), NO, 'taking over somebody else’s');
    assert.equal(await write('sara', 'rooms/NEW/recordings/r1', { uid: 'sara', folderId: 'g' }), YES);
  });
  test('highlights must link to Google Drive', async () => {
    assert.equal(await write('reza', 'rooms/NEW/reels/v2', { uid: 'reza', link: 'https://drive.google.com/file/d/2/view' }), YES);
    for (const link of ['javascript:alert(1)', 'https://drive.google.com.evil.test/', 'https://drive-google.com/x', 'x https://drive.google.com/']) assert.equal(await write('reza', 'rooms/NEW/reels/v3', { uid: 'reza', link }), NO, link);
  });
});

describe('a room older than 30 days', () => {
  test('is closed to everyone but the phone that made it', async () => {
    for (const path of ['rooms/OLD', 'rooms/OLD/members', 'rooms/OLD/recordings', 'rooms/OLD/reels']) {
      for (const who of ['reza', 'sara']) assert.equal(await read(who, path), NO, `${who} ${path}`);
      assert.equal(await read('kia', path), YES, path);
    }
    assert.equal(await write('sara', 'rooms/OLD/members/sara_1', { uid: 'sara' }), NO);
    assert.equal(await write('sara', 'rooms/OLD/recordings/r1', { uid: 'sara' }), NO);
    assert.equal(await write('kia', 'rooms/OLD/recordings/r9', { uid: 'kia' }), NO);
  });
  test('can’t be kept open by changing its date', async () => {
    for (const code of ['OLD', 'NEW']) assert.equal(await write('kia', `rooms/${code}`, { hostUid: 'kia', name: 'x' }, { now: 'created' }), NO, code);
    assert.equal(await write('kia', 'rooms/NEW', { name: 'Sunday' }, { only: true }), YES, 'a new name is fine');
  });
  test('is deleted, with everything in it, by the phone that made it and nobody else', async () => {
    for (const path of ['rooms/OLD/members/sara_1', 'rooms/OLD/recordings/r1', 'rooms/OLD/reels/v1', 'rooms/OLD']) {
      assert.equal(await remove('reza', path), NO, path);
      assert.equal(await remove('kia', path), YES, path);
    }
  });
});

describe('making and finding rooms', () => {
  test('a new room carries the server’s time and your own id', async () => {
    assert.equal(await write('reza', 'rooms/ONE', { hostUid: 'reza' }, { now: 'created' }), YES);
    assert.equal(await write('reza', 'rooms/TWO', { hostUid: 'reza', created: daysAgo(-300) }), NO, 'a date in the future');
    assert.equal(await write('reza', 'rooms/TWO', { hostUid: 'kia' }, { now: 'created' }), NO);
    assert.equal(await write('reza', 'rooms/TWO', { hostUid: 'reza' }), NO, 'no date');
  });
  test('you can list only the rooms you made', async () => {
    assert.equal(await rooms('kia', 'kia'), YES);
    assert.equal(await rooms('reza', 'kia'), NO);
    assert.equal(await rooms('reza'), NO);
  });
  test('the clock is private to each phone', async () => {
    assert.equal(await write('kia', 'clock/kia', {}, { now: 't' }), YES);
    assert.equal(await read('kia', 'clock/kia'), YES);
    assert.equal(await read('reza', 'clock/kia'), NO);
    assert.equal(await remove('kia', 'clock/kia'), YES);
  });
  test('nothing else can be read or written', async () => {
    assert.equal(await write('kia', 'other/x', { a: 1 }), NO);
    assert.equal(await read('kia', 'other/x'), NO);
  });
});
