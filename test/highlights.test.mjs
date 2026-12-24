// The highlight finder, tested on made-up matches whose rallies we know exactly.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { alignRecordings, buildMultiPlan, candidates, planSeconds } from '../highlights.js';

const DT = 0.25;
function dice(seed) { return () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }; }

// A match: a rally every 25 s or so, then a whistle and cheering. Loudness is in dB, like a phone hears it.
function match({ minutes = 5, seed = 1, room = -48, cheer = 18 } = {}) {
  const r = dice(seed), n = (minutes * 60) / DT;
  const tl = { dt: DT, loud: [], hits: [], whistle: [], motion: [] }, rallies = [];
  for (let t = 6; t < minutes * 60 - 25;) { const len = 5 + r() * 9; rallies.push({ start: t, end: t + len, cheer: cheer * (0.6 + r() * 0.4) }); t += len + 10 + r() * 6; }
  for (let i = 0; i < n; i++) {
    const t = i * DT, now = rallies.find((x) => t >= x.start && t < x.end), over = rallies.find((x) => t >= x.end + 0.3 && t < x.end + 3);
    tl.loud.push(Math.round(room + r() * 3 + (now ? 4 : 0) + (over ? over.cheer : 0)));
    tl.hits.push(now && i % 4 === 0 ? 1 : 0);
    tl.whistle.push(rallies.some((x) => t >= x.end && t < x.end + 0.7) ? 0.8 : 0);
    tl.motion.push(Math.round((now ? 8 + r() * 4 : 2 + r() * 2) * 10) / 10);
  }
  return { rallies, meta: { duration: minutes * 60, timeline: tl, marks: [] } };
}
// The same match heard by a phone that started later (or earlier), a little further away.
function heardFrom(meta, delay, seconds, seed = 9) {
  const r = dice(seed), a = Math.round(delay / DT), n = Math.round(seconds / DT), t = meta.timeline;
  const cut = (x, f = (v) => v) => Array.from({ length: n }, (_, i) => f(x[a + i] ?? 0));
  return { duration: seconds, marks: [], timeline: { dt: DT, loud: cut(t.loud, (v) => Math.round(v - 6 + r() * 3)), hits: cut(t.hits), whistle: cut(t.whistle, (v) => v * 0.8), motion: cut(t.motion, (v) => v * 0.7) } };
}
const pieces10 = (seconds) => Array.from({ length: Math.ceil(seconds / 10) }, (_, i) => ({ i, t0: i * 10, t1: Math.min(seconds, i * 10 + 10.3), effEnd: Math.min(seconds, i * 10 + 10) }));
const phone = (key, who, offset, meta, more = {}) => ({ key, who, offset, meta, segs: pieces10(meta.duration), ...more });
const film = (meta, seconds) => buildMultiPlan([phone('a', 'Kia', 0, meta)], seconds).clips;
const overlap = (a) => a.some((x, i) => i && x.start < a[i - 1].end);

describe('finding rallies', () => {
  for (const [where, options] of Object.entries({ 'a loud gym': { room: -25, cheer: 10 }, 'a quiet park': { room: -62, cheer: 22 }, 'a normal hall': {} })) {
    test(`in ${where}`, () => {
      const { rallies, meta } = match({ ...options, minutes: 8, seed: 3 });
      const found = candidates(meta).filter((c) => !c.weak);
      const caught = rallies.filter((x) => found.some((c) => c.start <= x.start + 1.5 && c.end >= x.end));
      assert.ok(caught.length >= rallies.length * 0.7, `${caught.length} of ${rallies.length} rallies`);
      const invented = found.filter((c) => !rallies.some((x) => Math.abs(c.ev - x.end) < 4));
      assert.equal(invented.length, 0, 'every highlight ends where a point really ended');
    });
  }

  test('the film holds the best ones, in order, without repeating a moment', () => {
    const { meta } = match({ minutes: 10, seed: 5 });
    for (const wanted of [60, 120, 180]) {
      const clips = film(meta, wanted);
      const seconds = clips.reduce((s, c) => s + c.end - c.start, 0);
      assert.ok(seconds > wanted * 0.6 && seconds < wanted + 22, `${seconds} s for ${wanted}`);
      assert.equal(overlap(clips), false);
      assert.deepEqual(clips.map((c) => c.start), clips.map((c) => c.start).sort((a, b) => a - b));
      assert.ok(clips.every((c) => c.start >= 0 && c.end <= meta.duration && c.end - c.start >= 3));
    }
  });

  describe('“Great play” always makes the film', () => {
    const shown = (clips, m) => clips.some((c) => c.start < m - 2 && c.end >= m);
    test('in a normal match', () => {
      const { meta } = match({ minutes: 10, seed: 6 });
      meta.marks = [41.5, 333];
      const clips = film(meta, 60);
      for (const m of meta.marks) assert.ok(shown(clips, m), `the play at ${m} s`);
    });
    test('in a quiet practice', () => {
      const { meta } = match({ minutes: 6, seed: 7 });
      meta.timeline.loud.fill(-100); meta.timeline.whistle.fill(0); meta.marks = [200];
      assert.ok(shown(film(meta, 30), 200));
    });
    test('when two come right after each other', () => {
      for (let seed = 1; seed <= 20; seed++) for (let gap = 1; gap <= 20; gap++) {
        const { meta } = match({ minutes: 4, seed });
        meta.marks = [120, 120 + gap];
        const clips = film(meta, 60);
        for (const m of meta.marks) assert.ok(clips.some((c) => c.start <= m - 1 && c.end >= m), `the play at ${m} s, match ${seed}: ${clips.map((c) => [c.start, c.end])}`);
        assert.equal(overlap(clips), false);
      }
    });
    test('when there are more than fit the length', () => {
      const { meta } = match({ minutes: 10, seed: 9 });
      meta.marks = [40, 95, 150, 210, 300, 380, 470, 560];
      const clips = film(meta, 60);
      for (const m of meta.marks) assert.ok(shown(clips, m), `the play at ${m} s`);
      assert.equal(clips.length, meta.marks.length, 'and then nothing else is added');
    });
  });

  test('a silent practice still gets a film', () => {
    const { meta } = match({ minutes: 4, seed: 7 });
    meta.timeline.loud.fill(-100); meta.timeline.whistle.fill(0);
    assert.ok(film(meta, 60).length >= 2);
  });

  test('without sound or movement it uses the marks, or spreads the clips out', () => {
    assert.deepEqual(candidates({ duration: 200, marks: [50] }).map((c) => [c.start, c.end]), [[38, 52]]);
    const spread = candidates({ duration: 300 });
    assert.equal(spread.length, 5);
    assert.equal(overlap(spread), false);
  });

  test('a short video always gives something, even when nothing stands out', () => {
    for (const seconds of [3, 4, 8, 11, 14]) {
      const same = (v) => Array(seconds / DT).fill(v);
      assert.equal(film({ duration: seconds, marks: [], timeline: { dt: DT, loud: same(-40), hits: same(0), whistle: same(0), motion: same(5) } }).length, 1, `${seconds} s`);
      assert.equal(film({ duration: seconds, marks: [] }).length, 1, `${seconds} s without sound`);
    }
  });

  test('nothing breaks on an empty or tiny recording', () => {
    for (const meta of [{}, { duration: 0, timeline: { dt: DT, loud: [], hits: [], whistle: [], motion: [] } }, { duration: 2, marks: [1] }, { duration: 3, timeline: match({ minutes: 1 }).meta.timeline, marks: [] }]) {
      const clips = film(meta);
      assert.ok(clips.every((c) => c.end <= (meta.duration || 0) && c.end - c.start >= 3));
    }
  });
});

describe('lining up phones', () => {
  const { meta } = match({ minutes: 12, seed: 11 });
  for (const [what, guess, approx, real] of [['clocks that are nearly right', 61.5, false, 60], ['a gallery video with a wrong time', 400, true, 60], ['a phone that started first', -20, true, 97.25]]) {
    test(`from the sound: ${what}`, () => {
      const recs = [phone('a', 'Kia', 0, meta), phone('b', 'Sara', guess, heardFrom(meta, real, 400), { approx })];
      alignRecordings(recs);
      assert.equal(recs[0].offset, 0);
      assert.ok(Math.abs(recs[1].offset - real) <= DT, `${recs[1].offset} instead of ${real}`);
      assert.equal(recs[1].synced, true);
    });
  }

  test('a video of another match is left where it was', () => {
    const recs = [phone('a', 'Kia', 0, meta), phone('b', 'Sara', 30, match({ minutes: 6, seed: 77 }).meta)];
    alignRecordings(recs);
    assert.equal(recs[1].offset, 30);
    assert.equal(recs[1].synced, undefined);
  });
});

describe('the edit', () => {
  const { meta } = match({ minutes: 8, seed: 13 });
  const two = () => [phone('a', 'Kia', 0, meta), phone('b', 'Sara', 45, heardFrom(meta, 45, 300))];

  test('one phone: title, clips, a replay and the end, with no names', () => {
    const { plan, clips } = buildMultiPlan([phone('a', 'Kia', 0, meta)], 120, 'Saturday');
    assert.deepEqual([plan[0].type, plan[0].title, plan.at(-1).type], ['title', 'Saturday', 'outro']);
    assert.equal(plan.filter((s) => s.type === 'clip').length, clips.length);
    assert.equal(plan.filter((s) => s.type === 'replay').length, 1);
    assert.equal(plan.some((s) => s.who), false);
    assert.equal(plan.some((s) => s.type === 'angle'), false);
  });

  test('two phones: a rally both saw is shown once, then replayed from the other side', () => {
    const { plan, clips } = buildMultiPlan(two(), 180);
    assert.equal(overlap(clips), false);
    const angles = plan.filter((s) => s.type === 'angle');
    assert.ok(angles.length > 0);
    for (const a of angles) assert.notEqual(a.who, plan[plan.indexOf(a) - 1].who);
    assert.deepEqual(new Set(plan.filter((s) => s.type === 'clip').map((s) => s.who)), new Set(['Kia', 'Sara']));
  });

  test('each rally is shown from the side with the most action', () => {
    const recs = [phone('a', 'Kia', 0, structuredClone(meta)), phone('b', 'Sara', 0, structuredClone(meta))];
    const half = meta.timeline.motion.length / 2;
    recs[0].meta.timeline.motion = meta.timeline.motion.map((v, i) => (i < half ? v : 2));
    recs[1].meta.timeline.motion = meta.timeline.motion.map((v, i) => (i < half ? 2 : v));
    for (const s of buildMultiPlan(recs, 180).plan.filter((x) => x.type === 'clip')) assert.equal(s.who, +s.pieces[0].src.split(':')[1] < meta.duration / 20 ? 'Kia' : 'Sara');
  });

  test('the 10-second pieces join up without a gap or a repeat', () => {
    for (const recs of [[phone('a', 'Kia', 0, meta)], two()]) for (const step of buildMultiPlan(recs, 180).plan.filter((s) => s.pieces)) {
      const rec = recs.find((r) => step.pieces[0].src.startsWith(r.key + ':'));
      const at = step.pieces.map((p) => { const g = rec.segs[+p.src.split(':')[1]]; assert.ok(p.from >= 0 && p.to <= g.t1 - g.t0 + 1e-9); return [g.t0 + p.from, g.t0 + p.to]; });
      at.forEach((x, i) => { if (i) assert.ok(Math.abs(x[0] - at[i - 1][1]) < 1e-6); });
    }
  });

  test('a phone that died halfway is not used after that', () => {
    const recs = two();
    recs[1].segs = recs[1].segs.slice(0, 8); recs[1].meta.duration = 80;
    for (const p of buildMultiPlan(recs, 180).plan.flatMap((s) => s.pieces || [])) if (p.src.startsWith('b')) assert.ok(+p.src.split(':')[1] < 8);
  });

  test('a phone without a summary only adds angles', () => {
    const recs = [phone('a', 'Kia', 0, meta), phone('b', 'Sara', 0, { duration: 480 }, { noDetect: true })];
    const alone = buildMultiPlan([recs[0]], 120).clips.map((c) => c.ev);
    assert.ok(buildMultiPlan(recs, 120).clips.every((c) => alone.includes(c.ev)));
  });

  test('its length adds up', () => {
    assert.equal(planSeconds([{ type: 'title', dur: 2.8 }, { type: 'clip', pieces: [{ from: 1, to: 5, rate: 1 }, { from: 0, to: 2, rate: 0.5 }] }, { type: 'outro', dur: 2.4 }]).toFixed(2), '13.55');
    for (const wanted of [60, 120, 180]) { const s = planSeconds(buildMultiPlan(two(), wanted).plan); assert.ok(s > wanted * 0.6 && s < wanted * 1.6, `${s} s for ${wanted}`); }
  });
});

// Every number in highlights.js shapes these films, so any change to it shows up here.
// When the change is meant: npm run test:accept, then look at what moved in the .snapshot file.
describe('the same match always gives the same film', () => {
  const line = (s) => `${s.type}${s.n ? ` ${s.n}/${s.total || s.of}` : ''}${s.who ? ` ${s.who}` : ''}${s.marked ? ' marked' : ''}${s.dur ? ` ${s.dur}s` : ''}${(s.pieces || []).map((p) => ` ${p.src} ${p.from.toFixed(2)}-${p.to.toFixed(2)}@${p.rate}`).join('')}`;
  const list = (cands) => cands.map((c) => `${c.start.toFixed(2)}-${c.end.toFixed(2)} at ${c.ev.toFixed(2)} score ${c.score.toFixed(3)}${c.marked ? ' marked' : ''}${c.weak ? ' weak' : ''}`);
  const long = match({ minutes: 12, seed: 21 }).meta; long.marks = [100, 431.5];
  const quiet = match({ minutes: 4, seed: 22 }).meta; quiet.timeline.loud.fill(-100); quiet.timeline.whistle.fill(0);

  test('one phone', (t) => { t.assert.snapshot({ found: list(candidates(long)), film: buildMultiPlan([phone('a', 'Kia', 0, long)]).plan.map(line) }); });
  test('no sound, no summary, only marks', (t) => { t.assert.snapshot([quiet, { duration: 700 }, { duration: 90 }, { duration: 200, marks: [50, 120] }].map((m) => list(candidates(m)))); });
  test('three phones, one of them a gallery video', (t) => {
    const recs = [phone('a', 'Kia', 0, long), phone('b', 'Sara', 33, heardFrom(long, 30.5, 420, 4)), { key: 'c', who: 'Reza', offset: 500, approx: true, meta: heardFrom(long, 210, 400, 5) }];
    alignRecordings(recs);
    t.assert.snapshot({ starts: recs.map((r) => r.offset), films: [30, 90, 180].map((s) => buildMultiPlan(recs, s, 'Saturday').plan.map(line)) });
  });
});
