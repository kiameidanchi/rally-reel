// Teams: names, numbers and positions, shown at the start of the highlights.

import { S, el, sheet } from './ui.js?v=18';

const POSITIONS = [
  ['S', 'Setter'], ['OH', 'Outside Hitter'], ['OPP', 'Opposite'], ['MB', 'Middle Blocker'], ['L', 'Libero'], ['DS', 'Defensive Specialist'], ['', 'Other'],
];
export function cleanLineup(l) {
  if (!l || !Array.isArray(l.teams)) return null;
  const teams = l.teams.map((t) => ({
    name: String(t.name || '').trim().slice(0, 40),
    players: (t.players || []).map((p) => ({ num: String(p.num || '').replace(/[^0-9]/g, '').slice(0, 3), name: String(p.name || '').trim().slice(0, 40), pos: String(p.pos || '') }))
      .filter((p) => p.name),
  })).filter((t) => t.name || t.players.length);
  return teams.length ? { teams } : null;
}
export function lastLineup() { try { return cleanLineup(JSON.parse(localStorage.getItem('rr_lineup') || 'null')); } catch { return null; } }

// Opens the "Teams" sheet. Resolves with a lineup, null (skipped) or undefined (closed).
export function lineupSheet(initial, { title = 'Teams', skipLabel = 'Skip' } = {}) {
  const data = { teams: [0, 1].map((i) => {
    const t = (initial && initial.teams && initial.teams[i]) || {};
    return { name: t.name || '', players: (t.players || []).map((p) => ({ ...p })) };
  }) };
  let cur = 0;
  return sheet((b, close) => {
    b.append(el('h3', '', title), el('p', 'muted small', 'Optional. Add one team or both — names and positions open your highlights like an official broadcast.'));
    const tabs = el('div', 'team-tabs');
    const body = el('div');
    const renderTabs = () => {
      tabs.replaceChildren(...data.teams.map((t, i) => {
        const btn = el('button', i === cur ? 'on' : '');
        btn.append(document.createTextNode(t.name || `Team ${i + 1}`), el('small', '', `${t.players.filter((p) => p.name).length} players`));
        btn.onclick = () => { cur = i; renderTabs(); renderBody(); };
        return btn;
      }));
    };
    const renderBody = () => {
      const t = data.teams[cur];
      const nameIn = el('input'); nameIn.placeholder = `Team ${cur + 1} name`; nameIn.value = t.name; nameIn.maxLength = 40;
      nameIn.oninput = () => { t.name = nameIn.value; renderTabs(); };
      const f = el('label', 'field'); f.append(el('span', '', 'Team name'), nameIn);
      const list = el('div', 'players');
      const renderPlayers = () => {
        if (!t.players.length) t.players.push({ num: '', name: '', pos: '' });
        list.replaceChildren(...t.players.map((p, k) => {
          const row = el('div', 'prow');
          const num = el('input'); num.placeholder = '#'; num.inputMode = 'numeric'; num.value = p.num || ''; num.maxLength = 3;
          num.oninput = () => { p.num = num.value; };
          const nm = el('input'); nm.placeholder = 'Full name'; nm.value = p.name || ''; nm.maxLength = 40; nm.autocapitalize = 'words';
          nm.oninput = () => { p.name = nm.value; renderTabs(); };
          const pos = el('select');
          pos.append(Object.assign(el('option', '', 'Position'), { value: '' }));
          POSITIONS.filter(([a]) => a).forEach(([a, full]) => pos.append(Object.assign(el('option', '', full), { value: a })));
          pos.value = p.pos || '';
          pos.onchange = () => { p.pos = pos.value; };
          const x = el('button', 'x', '×'); x.setAttribute('aria-label', 'Remove player');
          x.onclick = () => { t.players.splice(k, 1); renderPlayers(); renderTabs(); };
          row.append(num, nm, pos, x);
          return row;
        }));
      };
      renderPlayers();
      const add = el('button', 'btn small add-player', '+ Add player');
      add.onclick = () => { if (t.players.length < 16) { t.players.push({ num: '', name: '', pos: '' }); renderPlayers(); list.lastChild.querySelector('input:nth-child(2)').focus(); } };
      body.replaceChildren(f, el('h2', '', 'Players'), list, add);
    };
    renderTabs(); renderBody();
    const btns = el('div', 'btns');
    const save = el('button', 'btn primary big', 'Save teams');
    save.onclick = () => {
      const l = cleanLineup(data);
      if (l) try { localStorage.setItem('rr_lineup', JSON.stringify(l)); } catch { /* ignore */ }
      close(l);
    };
    const skip = el('button', 'btn ghost big', skipLabel); skip.onclick = () => close(null);
    btns.append(save, skip);
    b.append(tabs, body, btns);
  });
}

// Intro scenes for the highlight video.
export function introScenes(lineup) {
  const l = cleanLineup(lineup);
  if (!l) return [];
  const out = [];
  const named = l.teams.filter((t) => t.name);
  if (named.length === 2) out.push({ type: 'matchup', dur: 2.6, teams: named.map((t) => t.name) });
  for (const t of l.teams) if (t.players.length) out.push({ type: 'lineup', dur: Math.min(7, 2.6 + t.players.length * 0.28), team: t });
  return out;
}

// The newest lineup anyone in the room saved.
export function roomLineup() {
  if (!S.roomState) return null;
  const withL = S.roomState.members.filter((m) => cleanLineup(m.lineup))
    .sort((a, b) => ((b.lineupAt && b.lineupAt.toMillis ? b.lineupAt.toMillis() : 0) - (a.lineupAt && a.lineupAt.toMillis ? a.lineupAt.toMillis() : 0)));
  return withL.length ? cleanLineup(withL[0].lineup) : null;
}
