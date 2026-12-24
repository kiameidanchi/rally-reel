// Making the highlights: collects everyone's footage, chooses the rallies and edits the film.

import { ResumableWriter, sleep } from '../drive.js?v=14';
import { pickMime } from '../recorder.js?v=14';
import { buildMultiPlan, alignRecordings, planSeconds } from '../highlights.js?v=14';
import { renderReel, makePlayers } from '../renderer.js?v=14';
import * as R from '../rooms.js?v=14';
import { S, $, settings, myName, show, toast, fmtTime, keepAwake, stamp, parseFolder, confirmSheet } from '../ui.js?v=14';
import { cleanLineup, introScenes, roomLineup } from '../lineups.js?v=14';
import { goHome, readLineup } from './home.js?v=14';
import { renderRoom } from './room.js?v=14';

// ---------- loading recordings for the editor ----------
async function listFolderAny(folderId) {
  const key = window.RR_CONFIG && window.RR_CONFIG.driveApiKey;
  if (!S.drive.isMock && key) {
    try {
      const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
      const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=1000&fields=files(id,name,size)&key=${key}`);
      if (r.ok) return (await r.json()).files;
    } catch { /* fall back */ }
  }
  return S.drive.listChildren(folderId);
}

function recFromMeta(key, who, meta, files) {
  const rec = { key, who, offset: 0, meta };
  if (meta.kind === 'file' || (files && files.some((f) => /^video\./.test(f.name)))) {
    rec.fileId = meta.fileId || files.find((f) => /^video\./.test(f.name)).id;
    rec.segs = null;
    return rec;
  }
  const segSec = meta.segSec || 10;
  const known = new Map((meta.segments || []).map((s) => [s.i, s]));
  let clipFiles = files ? files.filter((f) => /^clip_\d+\./.test(f.name)).map((f) => ({ i: parseInt(f.name.slice(5), 10), id: f.id }))
    : (meta.segments || []).filter((s) => s.id).map((s) => ({ i: s.i, id: s.id }));
  clipFiles.sort((a, b) => a.i - b.i);
  const segs = clipFiles.map((c) => { const s = known.get(c.i) || { t0: c.i * segSec, t1: (c.i + 1) * segSec }; return { i: c.i, id: c.id, t0: s.t0, t1: s.t1 }; });
  segs.forEach((s, k) => { const n = segs[k + 1]; s.effEnd = n && n.i === s.i + 1 ? Math.max(s.t0 + 0.1, Math.min(s.t1, n.t0)) : s.t1; });
  if (segs.length) meta.duration = Math.max(meta.duration || 0, segs[segs.length - 1].t1);
  rec.segs = segs;
  return rec;
}

async function loadFolderRec(folderId, who) {
  const files = await listFolderAny(folderId);
  const metaFile = files.find((f) => f.name === 'meta.json') ||
    files.filter((f) => /^meta_\d+\.json$/.test(f.name)).sort((a, b) => b.name.localeCompare(a.name))[0];
  const meta = metaFile ? await S.drive.fetchJson(metaFile.id) : { segSec: 10, segments: [], marks: [] };
  if (!meta.duration && meta.kind !== 'file') meta.duration = 0;
  return recFromMeta('a', who || meta.who || myName(), meta, files);
}

// ---------- make highlights ----------
let editStop = false;
export async function makeHighlights(target) {
  // everything that needs "a tap" happens first, before any waiting
  if (!S.drive.valid && S.drive.preferRedirect) { toast('Sign in to Google first, then tap again'); S.drive.signInRedirect(target.room || ''); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  const ac = new AC();
  if (ac.resume) ac.resume();
  const players = makePlayers();
  const authP = S.drive.valid ? Promise.resolve() : S.drive.signIn('');
  S.busy = true; editStop = false;
  keepAwake(true);
  show('edit');
  $('#edit-result').hidden = true; $('#edit-working').hidden = false;
  $('#edit-bar').style.width = '0%';
  const say = (m) => { $('#edit-msg').textContent = m; };
  let reelUrl = null;
  const cache = new Map();
  const roomCode = target.room || null;
  try {
    await authP;
    say('Collecting footage…');
    let recs = [], title = '', outFolder = null, outName = '', lineup = null;
    if (roomCode) {
      const room = S.roomState && S.roomState.room;
      title = room ? room.name : 'Volleyball';
      // every phone's footage – finished, still filming, or cut off when a phone died
      const docs = S.roomState.recordings.filter((r) => r.metaId || (r.kind === 'live' && r.folderId));
      if (!docs.length) throw new Error('No footage in this room yet.');
      const T0 = Math.min(...docs.map((r) => r.startMs || 0));
      let k = 0;
      for (const d of docs) {
        say(`Collecting footage… (${++k}/${docs.length})`);
        try {
          let meta = null;
          if (d.metaId) { try { meta = await S.drive.fetchJson(d.metaId); } catch { meta = null; } }
          // phone died before its first summary save: rebuild from the pieces in its folder
          if (!meta) meta = { kind: 'live', segSec: 10, segments: [], marks: [], startMs: d.startMs, duration: 0, timeline: null };
          let files = null;
          // anything not cleanly finished: look in the folder for pieces uploaded after the last summary
          if (meta.kind !== 'file' && d.folderId && (d.status !== 'done' || !meta.complete || !meta.segments || meta.segments.some((s) => !s.id))) {
            try { files = await listFolderAny(d.folderId); } catch { files = null; }
            // use the newest summary in the folder (a phone can die before telling the room about it)
            const newest = files && (files.find((f) => f.name === 'meta.json') ||
              files.filter((f) => /^meta_\d+\.json$/.test(f.name)).sort((a, b) => b.name.localeCompare(a.name))[0]);
            if (newest && newest.id !== d.metaId) {
              try { const m2 = await S.drive.fetchJson(newest.id); if ((m2.duration || 0) >= (meta.duration || 0)) meta = m2; } catch { /* keep the one we have */ }
            }
          }
          const rec = recFromMeta('r' + k, d.who || '?', meta, files);
          // without a sound/motion summary this phone still gives camera angles, it just doesn't vote on rallies
          if (!meta.timeline || !meta.timeline.loud || !meta.timeline.loud.length) rec.noDetect = true;
          rec.offset = ((meta.startMs || d.startMs || T0) - T0) / 1000;
          rec.approx = !!(d.approx || meta.approx);
          if (rec.segs ? rec.segs.length : rec.fileId) recs.push(rec);
        } catch { /* skip footage we can't read */ }
      }
      if (!recs.length) throw new Error('Could not open the room\'s footage.');
      if (recs.length > 1) { say('Lining up the cameras…'); await sleep(30); alignRecordings(recs); }
      const minOff = Math.min(...recs.map((r) => r.offset));
      recs.forEach((r) => { r.offset -= minOff; });
      outName = `Highlights ${title} ${stamp()}`;
      lineup = roomLineup() || recs.map((r) => cleanLineup(r.meta.lineup)).find(Boolean) || null;
    } else {
      const folder = target.folder;
      const info = parseFolder(folder.name);
      title = info.label && info.label !== 'Upload' ? info.label : 'Volleyball';
      recs = [await loadFolderRec(folder.id)];
      try { lineup = await readLineup(await listFolderAny(folder.id)); } catch { /* none */ }
      lineup = lineup || cleanLineup(recs[0].meta.lineup);
      outFolder = folder.id;
      outName = `Highlights ${folder.name.replace(/\s*\[[A-Z0-9]+\]$/, '')}`;
      if (!(recs[0].segs ? recs[0].segs.length : recs[0].fileId)) throw new Error('No video found in this game.');
    }

    say('Finding the best rallies…');
    const { plan, clips } = buildMultiPlan(recs, settings.length, title);
    if (!clips.length) throw new Error('Could not find any rallies.');
    plan.splice(1, 0, ...introScenes(lineup)); // official-style team intro after the title
    const recMap = new Map(recs.map((r) => [r.key, r]));

    const getSrc = (key) => {
      if (!cache.has(key)) {
        cache.set(key, (async () => {
          const [rk, part] = key.split(':');
          const rec = recMap.get(rk);
          if (part === 'file') {
            const url = S.drive.publicUrl(rec.fileId);
            if (!S.drive.isMock) {
              const probe = await fetch(url, { headers: { Range: 'bytes=0-1' } }).catch(() => null);
              if (!probe || !probe.ok) { const b = await S.drive.download(rec.fileId); return { url: URL.createObjectURL(b), stream: true, own: true }; }
            }
            return { url, stream: true };
          }
          const seg = rec.segs.find((s) => String(s.i) === part);
          let blob;
          for (let a = 0; ; a++) {
            try { blob = await S.drive.fetchBlob(seg.id); break; } catch (e) { if (a >= 3) throw e; await sleep(1500); }
          }
          const url = URL.createObjectURL(blob);
          let audio = null;
          try { audio = await ac.decodeAudioData(await blob.arrayBuffer()); } catch { /* this device can't decode it separately */ }
          // no separate sound track → use the video's own sound instead
          return { url, audio, own: true, stream: !audio };
        })());
      }
      return cache.get(key);
    };
    const releaseSrc = (key) => {
      const p = cache.get(key);
      cache.delete(key);
      if (p) p.then((s) => { if (s.own) URL.revokeObjectURL(s.url); }).catch(() => {});
    };

    const mime = pickMime();
    const base = mime.split(';')[0];
    const ext = base.includes('mp4') ? 'mp4' : 'webm';
    if (!outFolder) {
      outFolder = await S.drive.createFolder(`${stamp()} · ${title} highlights [${roomCode}]`, await S.drive.root());
      S.drive.makePublic(outFolder).catch(() => {});
    }
    const uri = await S.drive.createSession(`${outName}.${ext}`, outFolder, base);
    const writer = new ResumableWriter(S.drive, uri);
    const mem = [];
    const sink = { push: (b) => { mem.push(b); writer.push(b); } };

    const angles = new Set(plan.filter((s) => s.pieces).flatMap((s) => s.pieces.map((p) => p.src.split(':')[0]))).size;
    say(`Editing ${clips.length} highlight${clips.length === 1 ? '' : 's'}${angles > 1 ? ` from ${angles} cameras` : ''}… keep this screen open`);
    await renderReel({
      plan, canvas: $('#edit-canvas'), ac, players, getSrc, releaseSrc, sink, mime,
      dateLabel: new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
      onProgress: (p) => { $('#edit-bar').style.width = (p * 100).toFixed(1) + '%'; },
      shouldStop: () => editStop,
    });
    if (editStop) throw new Error('Stopped.');
    say('Saving to Google Drive…');
    const file = await writer.finish();
    const blob = new Blob(mem, { type: base });
    reelUrl = URL.createObjectURL(blob);
    const v = $('#edit-video');
    v.src = reelUrl;
    $('#edit-working').hidden = true; $('#edit-result').hidden = false;
    const link = file && S.drive.viewLink(file);
    const msg = (dur) => `${clips.length} rallies${angles > 1 ? ` · ${angles} camera angles` : ''} · ${fmtTime(dur)} · saved to your Drive`;
    $('#result-msg').textContent = msg(0);
    v.onloadedmetadata = () => { if (isFinite(v.duration)) $('#result-msg').textContent = msg(v.duration); };
    $('#open-drive').hidden = !link;
    if (link) $('#open-drive').href = link;
    if (roomCode && file && file.id) {
      await R.addReel(roomCode, { who: myName(), fileId: file.id, link, clips: clips.length, angles, seconds: Math.round(isFinite(v.duration) && v.duration > 0 ? v.duration : planSeconds(plan)) }).catch(() => {});
    }
    $('#share').onclick = async () => {
      const f = new File([blob], `Volleyball highlights.${ext}`, { type: base });
      if (navigator.canShare && navigator.canShare({ files: [f] })) {
        try { await navigator.share({ files: [f], title: 'Volleyball highlights' }); } catch { /* cancelled */ }
      } else if (link) window.open(link, '_blank');
      else toast('Sharing is not supported in this browser.');
    };
  } catch (e) {
    toast(e.auth ? 'Please connect Google Drive first.' : e.message || String(e), 6000);
    if (roomCode && S.curRoom) { show('room'); renderRoom(); } else goHome();
  } finally {
    S.busy = false;
    keepAwake(false);
    cache.forEach((p) => p.then((s) => { if (s.own) URL.revokeObjectURL(s.url); }).catch(() => {}));
    setTimeout(() => { try { ac.close(); } catch { /* ignore */ } }, 500);
    $('#edit-done').onclick = () => {
      const v = $('#edit-video'); v.pause(); v.removeAttribute('src'); v.load();
      if (reelUrl) URL.revokeObjectURL(reelUrl);
      if (roomCode && S.curRoom) { show('room'); renderRoom(); } else goHome();
    };
  }
}
$('#edit-cancel').addEventListener('click', async () => { if (await confirmSheet('Stop editing?', 'Nothing will be saved.', 'Stop', true)) editStop = true; });
