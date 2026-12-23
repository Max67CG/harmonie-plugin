/* Oberfläche. Läuft im Browser und im Plugin (WebView2). */
(function () {
  'use strict';
  const T = window.Theory;
  const $ = id => document.getElementById(id);
  const SCALE_COLORS = ['#4fa8ff', '#ffb000', '#3ddc97', '#f45b9a'];
  const FRET_COUNTS = [20, 21, 22, 24];
  const DEGREE = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];

  const host = window.chrome && window.chrome.webview; // nur im Plugin vorhanden

  // ---------- Zustand ----------
  const defaults = () => ({
    v: 1, mode: 'scale', view: 'bass', labels: 'notes', german: false, capture: false,
    frets: { bass: 24, guitar: 24 },
    counts: { bass: 4, guitar: 6 },
    tuning: { bass: T.STANDARD.bass[4].slice(), guitar: T.STANDARD.guitar[6].slice() },
    picks: [],                 // [{i: Instrument, s: Saite (0 = tiefste), f: Bund}] in Klick-Reihenfolge
    commonOnly: true, rootFilter: null,
    active: null,              // null = automatisch die drei besten, sonst [{key, color}]
    names: {},                 // Tonvorrat -> bevorzugter Name
    key: null,                 // Tonart im Harmonie-Finder, null = automatisch
    kinds: ['third', 'fourth', 'fifth', 'sixth', 'octave'], dir: 1, whole: false,
    chord: { root: 0, type: '', grip: null } // grip: gewählter Griff, null = der gängigste
  });
  let st = defaults();
  let held = [];               // gerade klingende MIDI-Noten

  // Nur gültige gespeicherte Zustände übernehmen.
  function load(o) {
    if (!o || o.v !== 1) return;
    const n = Object.assign(defaults(), o);
    // Bis Version 0.1 gab es nur ein sichtbares Instrument und eine gemeinsame Bundzahl.
    if (!o.view && T.STANDARD[o.inst]) {
      n.view = o.inst;
      n.picks = n.picks.map(p => ({ i: o.inst, s: p.s, f: p.f }));
    }
    if (typeof o.frets === 'number') n.frets = { bass: o.frets, guitar: o.frets };
    delete n.inst;
    const okInst = i => T.STANDARD[i][n.counts[i]] && FRET_COUNTS.includes(n.frets[i])
      && n.tuning[i].length === n.counts[i] && n.tuning[i].every(Number.isInteger);
    if (!T.STANDARD[n.view] || !okInst('bass') || !okInst('guitar')) return;
    if (!T.CHORD_TYPES.some(c => c.id === n.chord.type)) n.chord = defaults().chord;
    n.picks = n.picks.filter(p => T.STANDARD[p.i] && p.s >= 0 && p.s < n.counts[p.i] && p.f >= 0 && p.f <= n.frets[p.i]);
    st = n;
  }
  function save() {
    if (host) host.postMessage('state:' + JSON.stringify(st));
    else try { localStorage.setItem('griffbrett', JSON.stringify(st)); } catch (e) { /* ohne Speicher weiter */ }
  }

  const NAMES = { bass: 'Bass', guitar: 'Gitarre' };
  const page = () => st.mode === 'chord' ? 'guitar' : st.view; // welcher Hals gerade zu sehen ist
  const tun = i => st.tuning[i];
  const midiAt = p => tun(p.i)[p.s] + p.f;
  const picksMidi = () => st.picks.map(midiAt);
  const same = (a, b) => a.i === b.i && a.s === b.s && a.f === b.f;
  const pcsOf = midis => [...new Set(midis.map(m => T.mod(m, 12)))];
  const lowestPc = () => st.picks.length ? T.mod(Math.min(...picksMidi()), 12) : null;

  // Handlichste Stelle für eine Tonhöhe auf einem Instrument, möglichst nahe am Bund near.
  function place(midi, i, near) {
    let best = null;
    tun(i).forEach((open, s) => {
      const f = midi - open;
      if (f < 0 || f > st.frets[i]) return;
      const cost = Math.abs(f - near);
      if (!best || cost < best.cost) best = { i, s, f, cost };
    });
    return best && { i, s: best.s, f: best.f };
  }
  // Liegt der Ton außerhalb des Instruments, dann in der nächsten spielbaren Oktave (shift).
  function placeAnyOctave(midi, i, near) {
    for (const shift of [0, 12, -12, 24, -24, 36, -36]) {
      const p = place(midi + shift, i, near);
      if (p) return Object.assign(p, { shift });
    }
    return null;
  }
  function addPick(midi, i) {
    const own = st.picks.filter(p => p.i === i);
    const p = placeAnyOctave(midi, i, own.length ? own[own.length - 1].f : 3);
    if (p && !st.picks.some(q => same(p, q))) st.picks.push({ i, s: p.s, f: p.f });
  }

  // Wo eine markierte Note auf Instrument i liegt: die Note selbst oder ihr Gegenstück.
  const twin = (p, i) => p.i === i ? Object.assign({ shift: 0 }, p) : placeAnyOctave(midiAt(p), i, p.f);

  // ---------- Auswertung ----------
  function currentScales() {
    if (pcsOf(picksMidi()).length < 2) return null;
    const groups = T.findScales(pcsOf(picksMidi()), {
      lowest: lowestPc(), rootPc: st.rootFilter, commonOnly: st.commonOnly
    });
    groups.forEach(g => { g.shown = g.names.find(n => n.key === st.names[g.mask]) || g.names[0]; });
    return groups;
  }
  // Aktive Skalen mit Farbe. Handauswahl bleibt, solange sie noch passt.
  function activeScales(groups) {
    if (!groups) return [];
    if (st.active) {
      const kept = st.active.map(a => ({ g: groups.find(g => g.mask === a.mask), color: a.color })).filter(a => a.g);
      if (kept.length || !st.active.length) return kept;
    }
    return groups.slice(0, 3).map((g, i) => ({ g, color: i }));
  }
  function currentKey() {
    if (st.key) return Object.assign({ auto: false }, st.key);
    const pcs = pcsOf(picksMidi());
    if (!pcs.length) return { auto: true, root: 0, type: 'major' };
    const g = T.findScales(pcs, { lowest: lowestPc(), sevenOnly: true });
    // Fünf und mehr Halbtöne nebeneinander passen in keine Tonart: tiefste Note als Moll-Grundton.
    const n = g.length ? g[0].names[0] : { root: lowestPc(), type: 'minor' };
    return { auto: true, root: n.root, type: n.type };
  }

  const markKey = (s, f) => s + ':' + f;
  const pickKey = p => p.i + ':' + p.s + ':' + p.f;
  function addMark(map, s, f, color, label) {
    const k = markKey(s, f);
    const m = map.get(k) || { s, f, colors: [], labels: [], root: false };
    if (!m.colors.includes(color)) { m.colors.push(color); m.labels.push(label); }
    map.set(k, m);
    return m;
  }

  function scaleMarks(active, i) {
    const map = new Map();
    active.forEach(a => {
      const n = a.g.shown;
      tun(i).forEach((open, s) => {
        for (let f = 0; f <= st.frets[i]; f++) {
          const pc = T.mod(open + f, 12);
          if (!(n.mask & (1 << pc))) continue;
          const m = addMark(map, s, f, SCALE_COLORS[a.color], DEGREE[T.mod(pc - n.root, 12)]);
          if (pc === n.root) m.root = SCALE_COLORS[a.color];
        }
      });
    });
    return map;
  }
  // Stellen auf Instrument i, an denen der Harmonieton target liegt.
  function targetSpots(target, i) {
    const spots = [];
    tun(i).forEach((open, s) => {
      for (let f = 0; f <= st.frets[i]; f++) {
        if (st.whole ? T.mod(open + f - target, 12) === 0 : open + f === target) spots.push({ s, f });
      }
    });
    return spots;
  }
  function harmonyMarks(key, i) {
    const map = new Map(), links = [];
    st.picks.forEach(p => {
      const from = twin(p, i);
      if (!from) return;
      st.kinds.forEach(id => {
        const h = T.HARMONIES.find(x => x.id === id);
        // Auf dem anderen Instrument wandert die Harmonie mit in die Oktave des Gegenstücks.
        const target = T.harmonize(midiAt(p), id, st.dir, key.root, key.type) + from.shift;
        const spots = targetSpots(target, i);
        let use = spots;
        if (!st.whole && spots.length) {
          const dist = q => Math.abs(q.f - from.f);
          use = spots.filter(q => dist(q) <= 5);
          if (!use.length) use = [spots.reduce((a, b) => dist(b) < dist(a) ? b : a)];
          const best = use.reduce((a, b) => dist(b) + Math.abs(b.s - from.s) < dist(a) + Math.abs(a.s - from.s) ? b : a);
          links.push({ key: pickKey(p), from, to: best, color: h.color });
        }
        use.forEach(q => addMark(map, q.s, q.f, h.color, h.label));
      });
    });
    return { map, links };
  }

  // ---------- Griffbrett zeichnen ----------
  const NUT = 360, END = 1580, TOP = 50;
  const geo = {};
  function geometry(i) {
    const n = tun(i).length, frets = st.frets[i];
    const gap = n > 6 ? 38 : n > 4 ? 44 : 54;
    const x = [NUT];
    const real = f => (1 - Math.pow(2, -f / 12)) / (1 - Math.pow(2, -frets / 12));
    // Halb echte Mensur, halb gleichmäßig: sieht nach Hals aus, hohe Bünde bleiben lesbar.
    for (let f = 1; f <= frets; f++) x.push(NUT + (END - NUT) * (0.5 * real(f) + 0.5 * f / frets));
    const y = s => TOP + gap * (n - 1 - s) + gap / 2;
    return { n, gap, x, y, h: gap * n, cx: f => f === 0 ? NUT - 24 : (x[f - 1] + x[f]) / 2 };
  }
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

  function dot(cx, cy, r, colors, label, o) {
    let out = '';
    if (o.root) out += `<circle cx="${cx}" cy="${cy}" r="${r + 3.5}" fill="none" stroke="${o.root}" stroke-width="2"/>`;
    if (colors.length === 1) out += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${colors[0]}"/>`;
    else colors.forEach((c, i) => {
      const a0 = 2 * Math.PI * i / colors.length - Math.PI / 2, a1 = 2 * Math.PI * (i + 1) / colors.length - Math.PI / 2;
      const big = a1 - a0 > Math.PI ? 1 : 0;
      out += `<path fill="${c}" d="M${cx} ${cy}L${cx + r * Math.cos(a0)} ${cy + r * Math.sin(a0)}A${r} ${r} 0 ${big} 1 ${cx + r * Math.cos(a1)} ${cy + r * Math.sin(a1)}Z"/>`;
    });
    if (o.picked) out += `<circle cx="${cx}" cy="${cy}" r="${colors.length ? r - 4 : r}" fill="#fff"/>`;
    else if (colors.length > 1) out += `<circle cx="${cx}" cy="${cy}" r="${r - 4.5}" fill="#1b1917"/>`;
    const dark = o.picked || colors.length === 1;
    out += `<text x="${cx}" y="${cy + 1}" font-size="${label.length > 3 ? 11 : label.length > 2 ? 12 : 15}" font-weight="700" fill="${dark ? '#14120f' : '#fff'}">${esc(label)}</text>`;
    return out;
  }

  const neckOf = i => document.querySelector(`.neck[data-inst="${i}"]`);
  // grip: Griff aus dem Chord-Finder, dann sind markierte Noten und Klicks ausgeblendet.
  function drawNeck(i, marks, links, name, degreeOf, grip) {
    const g = geo[i] = geometry(i), frets = st.frets[i];
    const picks = grip ? [] : st.picks;
    const twins = new Map();
    picks.filter(p => p.i !== i).forEach(p => { const t = twin(p, i); if (t) twins.set(markKey(t.s, t.f), pickKey(p)); });
    const bottom = TOP + g.h, mid = TOP + g.h / 2, H = bottom + 40;
    const svg = neckOf(i).querySelector('svg');
    svg.setAttribute('viewBox', `0 0 1590 ${H}`);
    // Mechaniken in einer Reihe auf der Seite der tiefen Saite, die Reihe steigt zur Spitze leicht an.
    const step = Math.min(38, 150 / (g.n - 1)), r = Math.min(9, step * 0.38);
    const post = s => NUT - 72 - s * step;
    const postY = s => bottom - g.gap * 0.55 - s * step * 0.64;
    const hx = post(g.n - 1), hy = postY(g.n - 1), lx = post(0), ly = postY(0);
    let o = `<defs>
      <linearGradient id="maple" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0cb8c"/><stop offset=".6" stop-color="#e3b36b"/><stop offset="1" stop-color="#c98f45"/></linearGradient>
      <linearGradient id="chrome" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#b9bcbd"/><stop offset=".55" stop-color="#7f8486"/><stop offset="1" stop-color="#e4e6e6"/></linearGradient>
      <linearGradient id="wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2c1911"/><stop offset=".5" stop-color="#3b2318"/><stop offset="1" stop-color="#28160e"/></linearGradient></defs>`;

    // Mechanikflügel hinter der Kopfplatte
    for (let s = 0; s < g.n; s++) {
      const px = post(s), py = postY(s) + 24;
      o += `<path d="M${px} ${py}v20" stroke="#8a8f90" stroke-width="5"/>
        <rect x="${px - r * 1.15}" y="${py + 14}" width="${r * 2.3}" height="21" rx="${r * 0.8}" fill="url(#chrome)" stroke="#5f6465"/>`;
    }
    o += `<path d="M${NUT} ${TOP}C${NUT - 22} ${TOP} ${NUT - 30} ${TOP - 6} ${NUT - 38} ${TOP - 22}
      C${NUT - 46} ${TOP - 42} ${NUT - 80} ${TOP - 40} ${NUT - 84} ${TOP - 12}
      C${NUT - 87} ${TOP + 10} ${hx + 92} ${hy - 84} ${hx + 36} ${hy - 50}
      C${hx + 14} ${hy - 66} ${hx - 36} ${hy - 58} ${hx - 36} ${hy - 14}
      C${hx - 36} ${hy + 16} ${hx - 22} ${hy + 27} ${hx} ${hy + 27}L${lx} ${ly + 27}
      C${lx + 24} ${ly + 29} ${NUT - 26} ${bottom} ${NUT} ${bottom}Z" fill="url(#maple)" stroke="#7d5524" stroke-width="2"/>`;
    // Griffbrett
    o += `<rect x="${NUT}" y="${TOP}" width="${END - NUT}" height="${g.h}" fill="url(#wood)"/>
      <path d="M${NUT} ${TOP - 2}H${END}M${NUT} ${bottom + 2}H${END}" stroke="#d9a75c" stroke-width="5"/>`;
    [3, 5, 7, 9, 12, 15, 17, 19, 21, 24].filter(f => f <= frets).forEach(f => {
      const ys = f % 12 === 0 ? [mid - g.gap, mid + g.gap] : [mid];
      ys.forEach(cy => { o += `<circle cx="${g.cx(f)}" cy="${cy}" r="7.5" fill="#b39c74"/>`; });
    });
    for (let f = 1; f <= frets; f++) o += `<rect x="${g.x[f] - 2}" y="${TOP}" width="4" height="${g.h}" fill="#c3c4c0"/>`;
    o += `<rect x="${NUT - 5}" y="${TOP - 1}" width="8" height="${g.h + 2}" rx="1" fill="#f1ead6"/>`;
    for (let s = 0; s < g.n; s++) {
      const w = (i === 'bass' ? 5.2 : 3.6) - s * (i === 'bass' ? 0.8 : 0.45);
      o += `<path d="M${post(s)} ${postY(s)}L${NUT - 44} ${g.y(s)}H${END}" fill="none" stroke="#a9a79f" stroke-width="${Math.max(1.1, w)}"/>
        <circle cx="${post(s)}" cy="${postY(s)}" r="${r}" fill="url(#chrome)" stroke="#5f6465" stroke-width="1.5"/><circle cx="${post(s)}" cy="${postY(s)}" r="${r * 0.4}" fill="#6d7273"/>`;
    }
    for (let f = 1; f <= frets; f++) {
      const key = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24].includes(f);
      o += `<text x="${g.cx(f)}" y="${bottom + 20}" font-size="${key ? 17 : 14}" font-weight="${key ? 700 : 400}" fill="${key ? '#10201b' : '#2f4a41'}">${f}</text>`;
    }
    // Stimmung pro Saite
    for (let s = 0; s < g.n; s++) {
      const y = g.y(s), m = tun(i)[s], label = name(T.mod(m, 12));
      const btn = (x, d, sign, what) => `<g class="peg" data-tune="${s}" data-d="${d}" role="button" aria-label="${label}-Saite ${what}"><title>${what}</title>
        <rect x="${x}" y="${y - 13}" width="26" height="26" rx="3" fill="#f4ecd6" stroke="#3b5a50"/><text x="${x + 13}" y="${y + 1}" font-size="19" fill="#1f1e1b">${sign}</text></g>`;
      o += btn(4, -1, '−', 'Halbton tiefer') + btn(74, 1, '+', 'Halbton höher');
      o += `<text x="52" y="${y + 1}" font-size="18" font-weight="700" fill="#1f1e1b">${label}<tspan font-size="12" font-weight="400" dy="4">${T.octave(m)}</tspan></text>`;
    }
    links.forEach(l => {
      o += `<path class="link" data-from="${l.key}" d="M${g.cx(l.from.f)} ${g.y(l.from.s)}L${g.cx(l.to.f)} ${g.y(l.to.s)}" stroke="${l.color}" stroke-width="3" stroke-dasharray="2 5" stroke-linecap="round"/>`;
    });
    if (grip) {
      if (grip.barre) o += `<path d="M${g.cx(grip.barre.fret)} ${g.y(grip.barre.from)}V${g.y(grip.barre.to)}" stroke="#f4ecd6" stroke-opacity=".55" stroke-width="22" stroke-linecap="round"/>`;
      grip.frets.forEach((f, s) => { if (f === null) o += `<path d="M${NUT - 32} ${g.y(s) - 8}l16 16m0 -16l-16 16" stroke="#8f1f12" stroke-width="4" stroke-linecap="round"/>`; });
    }
    // Noten und Klickflächen
    for (let s = 0; s < g.n; s++) for (let f = 0; f <= frets; f++) {
      const cx = g.cx(f), cy = g.y(s), pc = T.mod(tun(i)[s] + f, 12);
      const m = marks.get(markKey(s, f)), picked = picks.some(p => p.i === i && p.s === s && p.f === f);
      const twinOf = twins.get(markKey(s, f)), isTwin = !!twinOf;
      const x0 = f === 0 ? NUT - 44 : g.x[f - 1], x1 = f === 0 ? NUT - 5 : g.x[f];
      const nm = name(pc);
      o += `<g class="${grip ? 'still' : 'hit'}" data-s="${s}" data-f="${f}"${twinOf ? ` data-twin="${twinOf}"` : ''}><title>${nm}${T.octave(tun(i)[s] + f)}, ${f === 0 ? 'Leersaite' : 'Bund ' + f}</title>
        <rect x="${x0}" y="${cy - g.gap / 2}" width="${x1 - x0}" height="${g.gap}" fill="transparent"/>`;
      if (m || picked || isTwin) {
        const lab = st.labels === 'degrees' ? degreeOf(pc, m, picked) || nm : nm;
        if (!m && !picked) o += `<circle cx="${cx}" cy="${cy}" r="14" fill="#1b1917"/>`;
        o += dot(cx, cy, 16, m ? m.colors : [], lab, { picked, root: m && m.root });
        if (isTwin && !picked) o += `<circle cx="${cx}" cy="${cy}" r="18.5" fill="none" stroke="#fff" stroke-width="3" stroke-dasharray="7 4.6"/>`;
      } else o += `<g class="ghost"><circle cx="${cx}" cy="${cy}" r="14" fill="#1b1917" stroke="#fff" stroke-width="1.5"/><text x="${cx}" y="${cy + 1}" font-size="13" fill="#fff">${nm}</text></g>`;
      o += '</g>';
    }
    svg.innerHTML = o + '<g class="live"></g>';
  }
  function showNeck(h, name, degreeOf, grip) {
    const i = page();
    Object.keys(NAMES).forEach(k => {
      neckOf(k).hidden = k !== i;
      if (k !== i) neckOf(k).querySelector('svg').innerHTML = '';
    });
    drawSetup(i, neckOf(i).querySelector('.setup'));
    drawNeck(i, h.map, h.links, name, degreeOf, grip);
    drawLive();
  }
  function drawLive() {
    const i = page(), layer = neckOf(i).querySelector('.live');
    if (!layer) return;
    let o = '';
    tun(i).forEach((open, s) => held.forEach(m => {
      const f = m - open;
      if (f >= 0 && f <= st.frets[i]) o += `<circle cx="${geo[i].cx(f)}" cy="${geo[i].y(s)}" r="19" fill="none" stroke="#fff" stroke-width="4"/>`;
    }));
    layer.innerHTML = o;
  }

  // ---------- Bedienfelder ----------
  const options = (list, sel) => list.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const nameFor = flats => pc => T.noteName(pc, flats, st.german);
  const scaleTitle = n => nameFor(T.usesFlats(n.root, n.type))(n.root) + ' ' + T.byId[n.type].name;

  // Saiten, Bünde und Stimmung stehen direkt über dem jeweiligen Hals.
  function drawSetup(i, el) {
    const list = T.tunings(i, tun(i).length);
    const k = list.findIndex(t => t.notes.join() === tun(i).join());
    el.innerHTML = `<b>${NAMES[i]}</b>
      <label>Saiten <select data-set="count">${options(Object.keys(T.STANDARD[i]).map(n => [n, n]), tun(i).length)}</select></label>
      <label>Bünde <select data-set="frets">${options(FRET_COUNTS.map(n => [n, n]), st.frets[i])}</select></label>
      <label>Stimmung <select data-set="tuning">${options(list.map((t, n) => [n, t.name]).concat(k < 0 ? [['own', 'Eigene']] : []), k < 0 ? 'own' : k)}</select></label>`;
  }

  function drawBar() {
    document.querySelectorAll('[data-mode]').forEach(b => {
      b.classList.toggle('on', b.dataset.mode === st.mode); b.setAttribute('aria-selected', b.dataset.mode === st.mode);
    });
    document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === st.view));
    document.querySelectorAll('[data-labels]').forEach(b => b.classList.toggle('on', b.dataset.labels === st.labels));
    $('german').checked = st.german;
    document.querySelectorAll('[data-input]').forEach(b => b.classList.toggle('on', (b.dataset.input === 'midi') === st.capture));
    $('undo').disabled = $('clear').disabled = !st.picks.length;
    document.body.classList.toggle('chords', st.mode === 'chord');
  }
  function drawPicked(name) {
    const midis = picksMidi();
    if (!midis.length) { $('pickedText').textContent = 'Noch keine Noten markiert'; return; }
    const c = T.findChord(midis);
    const chord = c ? ` &nbsp; Akkord: <b>${name(c.root)}${c.suffix}${c.bass !== c.root ? '/' + name(c.bass) : ''}</b>` : '';
    const other = st.picks.find(p => p.i !== page());
    const hint = other ? `<small><i></i>${other.i === 'bass' ? 'auf dem Bass' : 'auf der Gitarre'} markiert</small>` : '';
    $('pickedText').innerHTML = 'Deine Noten: <b>' + midis.map(m => name(T.mod(m, 12))).join(' ') + '</b>' + chord + hint;
  }

  function drawScalePanel(groups, active) {
    const roots = [['', 'egal']].concat([...Array(12).keys()].map(pc => [pc, T.noteName(pc, false, st.german)]));
    const mine = T.maskOf(picksMidi());
    let o = '<div class="tools"><span class="count">';
    if (groups) {
      o += groups.length === 0 ? 'Keine Scale passt. Nimm „Alle“ Scales, einen anderen Grundton oder weniger Noten.'
        : groups[0].missing ? 'Keine Scale enthält alle deine Noten. Bei diesen passt eine Note nicht:'
          : `<b>${groups.length}</b> ${groups.length === 1 ? 'Scale passt' : 'Scales passen'}. Bis zu vier kannst du gleichzeitig einblenden.`;
    }
    o += `</span><label>Grundton <select id="rootFilter">${options(roots, st.rootFilter === null ? '' : st.rootFilter)}</select></label>
      <div class="seg"><button data-common="1" class="${st.commonOnly ? 'on' : ''}">Gängige</button><button data-common="0" class="${st.commonOnly ? '' : 'on'}">Alle</button></div></div>`;
    if (!groups) o += '<p class="empty">Klick mindestens zwei verschiedene Noten auf dem Hals an. Dann stehen hier die passenden Scales, und ihre restlichen Töne leuchten auf dem Hals.</p>';
    else {
      o += '<div class="scales">' + groups.map(g => {
        const a = active.find(x => x.g === g), n = g.shown, name = nameFor(T.usesFlats(n.root, n.type));
        const others = g.names.filter(x => x !== n);
        return `<div class="scale${a ? ' active' : ''}" data-mask="${g.mask}">
          <button class="sw" aria-pressed="${!!a}" aria-label="${esc(scaleTitle(n))} einblenden" style="${a ? 'background:' + SCALE_COLORS[a.color] : ''}"></button>
          <h3>${esc(scaleTitle(n))}</h3>
          <p class="notes">${T.scalePcs(n.root, n.type).map(pc => `<span class="${mine & (1 << pc) ? 'mine' : ''}">${name(pc)}</span>`).join('')}</p>
          ${others.length ? `<p class="also">Gleiche Töne: ${others.map(x => `<button data-name="${x.key}">${esc(scaleTitle(x))}</button>`).join(', ')}</p>` : ''}</div>`;
      }).join('') + '</div>';
    }
    setPanel(o);
  }

  function drawHarmonyPanel(key, name) {
    const roots = [...Array(12).keys()].map(pc => [pc, T.noteName(pc, T.usesFlats(pc, key.type), st.german)]);
    const types = T.SCALES.filter(s => s.steps.length === 7).map(s => [s.id, s.name]);
    let o = `<div class="tools"><label>Tonart <select id="keyRoot">${options(roots, key.root)}</select><select id="keyType" aria-label="Tonart-Typ">${options(types, key.type)}</select></label>
      <button class="plain${key.auto ? ' on' : ''}" id="keyAuto" title="Tonart aus deinen Noten erkennen">Automatisch</button>
      <div class="seg"><button data-dir="1" class="${st.dir > 0 ? 'on' : ''}">Darüber</button><button data-dir="-1" class="${st.dir < 0 ? 'on' : ''}">Darunter</button></div>
      <div class="seg"><button data-whole="0" class="${st.whole ? '' : 'on'}">In der Nähe</button><button data-whole="1" class="${st.whole ? 'on' : ''}">Ganzer Hals</button></div></div>
      <div class="kinds">${T.HARMONIES.map(h => `<button data-kind="${h.id}" aria-pressed="${st.kinds.includes(h.id)}" style="--c:${h.color}"><i></i>${h.name}</button>`).join('')}</div>`;
    if (!st.picks.length) o += '<p class="empty">Klick deine Bassline oder die Finger deines Akkords auf dem Hals an. Zu jeder Note leuchten dann die Harmonien in ihrer Farbe.</p>';
    else if (!st.kinds.length) o += '<p class="empty">Wähl oben mindestens eine Harmonie aus.</p>';
    else {
      const kinds = T.HARMONIES.filter(h => st.kinds.includes(h.id));
      o += `<table><thead><tr><th>Du spielst</th>${kinds.map(h => `<th style="--c:${h.color}"><i></i>${h.name}</th>`).join('')}</tr></thead><tbody>`
        + st.picks.map(p => {
          // Töne in der Oktave, in der sie auf dem sichtbaren Hals liegen.
          const w = twin(p, page()), m = midiAt(p) + (w ? w.shift : 0);
          return `<tr data-from="${pickKey(p)}"><th>${name(T.mod(m, 12))}${T.octave(m)}</th>` + kinds.map(h => {
            const t = T.harmonize(m, h.id, st.dir, key.root, key.type), off = !targetSpots(t, page()).length;
            return `<td class="${off ? 'off' : ''}">${name(T.mod(t, 12))}${T.octave(t)}${off ? (t < m ? ' (zu tief)' : ' (zu hoch)') : ''}</td>`;
          }).join('') + '</tr>';
        }).join('') + '</tbody></table>';
    }
    setPanel(o);
  }
  // ---------- Chord-Finder ----------
  const degreeColor = d => d === 0 ? '#ff6f59' : d === 3 || d === 4 ? '#ffb000' : d >= 6 && d <= 8 ? '#4fa8ff' : '#b794f6';
  const chordName = c => nameFor(T.usesFlats(c.root, T.chordType(c.type).minor ? 'minor' : 'major'))(c.root) + c.type;
  const gripKey = g => g.frets.map(f => f === null ? 'x' : f).join('-');
  // None und Quarte über der Oktave heißen im Akkord 9, nicht 2.
  const chordDegree = (d, type) => d === 2 && /9/.test(type) ? '9' : DEGREE[d];

  function gripMarks(grip, c) {
    const map = new Map();
    grip.frets.forEach((f, s) => {
      if (f === null) return;
      const d = T.mod(tun('guitar')[s] + f - c.root, 12);
      const m = addMark(map, s, f, degreeColor(d), chordDegree(d, c.type));
      if (d === 0) m.root = '#ff6f59';
    });
    return map;
  }
  // Kleines Griffbild wie im Songbook, tiefste Saite links.
  function gripPicture(grip, c) {
    const n = grip.frets.length, w = 17, h = 21, x = s => 26 + s * w, right = x(n - 1);
    const used = grip.frets.filter(f => f), top = Math.max(...used, 0) <= 4 ? 1 : Math.min(...used);
    const y = f => 22 + (f - top + 0.5) * h;
    let o = `<svg viewBox="0 0 ${right + 14} 112" width="${right + 14}" height="112" aria-hidden="true">`;
    for (let k = 0; k <= 4; k++) o += `<path d="M${x(0)} ${22 + k * h}H${right}" stroke="#1d1912" stroke-width="${k === 0 && top === 1 ? 4 : 1}"/>`;
    for (let s = 0; s < n; s++) o += `<path d="M${x(s)} 22V${22 + 4 * h}" stroke="#1d1912"/>`;
    if (top > 1) o += `<text x="9" y="${y(top)}" font-size="13" font-weight="700">${top}</text>`;
    if (grip.barre) o += `<path d="M${x(grip.barre.from)} ${y(grip.barre.fret)}H${x(grip.barre.to)}" stroke="#1d1912" stroke-width="8" stroke-linecap="round"/>`;
    grip.frets.forEach((f, s) => {
      if (f === null) o += `<text x="${x(s)}" y="10" font-size="14">×</text>`;
      else {
        const fill = degreeColor(T.mod(tun('guitar')[s] + f - c.root, 12));
        o += f === 0 ? `<circle cx="${x(s)}" cy="10" r="5" fill="${fill}" stroke="#1d1912"/>`
          : `<circle cx="${x(s)}" cy="${y(f)}" r="7" fill="${fill}" stroke="#1d1912"/>`;
      }
    });
    return o + '</svg>';
  }
  // Akkorde, die zu den markierten Noten passen: der erkannte Akkord und die Dreiklänge der Tonart.
  function fittingChords() {
    if (!st.picks.length) return null;
    const key = currentKey(), list = T.keyChords(key.root, key.type), c = T.findChord(picksMidi());
    if (c && !list.some(x => x.root === c.root && x.type === c.suffix)) list.unshift({ root: c.root, type: c.suffix });
    return { title: scaleTitle(key), list };
  }
  function drawChords() {
    const c = st.chord, type = T.chordType(c.type);
    const name = nameFor(T.usesFlats(c.root, type.minor ? 'minor' : 'major'));
    const grips = T.voicings(tun('guitar'), c.root, c.type, st.frets.guitar);
    const grip = grips.find(g => gripKey(g) === c.grip) || grips.find(g => g.best) || { frets: tun('guitar').map(() => null) };
    showNeck({ map: gripMarks(grip, c), links: [] }, name, pc => chordDegree(T.mod(pc - c.root, 12), c.type), grip);
    $('pickedText').innerHTML = `<b>${esc(chordName(c))}</b> &nbsp; Töne: <b>${type.steps.map(s => name(T.mod(c.root + s, 12))).join(' ')}</b>`;
    const fit = fittingChords(), isOn = x => x.root === c.root && x.type === c.type;
    let o = `<div class="tools"><div class="seg roots">${[...Array(12).keys()].map(pc => `<button data-root="${pc}" class="${pc === c.root ? 'on' : ''}">${T.noteName(pc, T.usesFlats(pc, type.minor ? 'minor' : 'major'), st.german)}</button>`).join('')}</div></div>
      <div class="kinds types">${T.CHORD_TYPES.map(t => `<button data-type="${t.id}" class="${t.id === c.type ? 'on' : ''}">${t.name}</button>`).join('')}</div>`;
    if (fit) o += `<div class="kinds types fit"><span>Passt zu deinen Noten (${esc(fit.title)}):</span>${fit.list.map(x => `<button data-root="${x.root}" data-type="${x.type}" class="${isOn(x) ? 'on' : ''}">${esc(chordName(x))}</button>`).join('')}</div>`;
    o += grips.length ? '<div class="grips">' + grips.map(g => `<button data-grip="${gripKey(g)}" class="grip" aria-pressed="${g === grip}" aria-label="Griff ${gripKey(g)}">${gripPicture(g, c)}</button>`).join('') + '</div>'
      : '<p class="empty">In dieser Stimmung gibt es dafür keinen gut greifbaren Griff. Probier einen anderen Akkordtyp oder eine andere Stimmung.</p>';
    setPanel(o);
  }

  function setPanel(html) {
    const p = $('panel'), y = p.scrollTop;
    p.innerHTML = html; p.scrollTop = y;
  }

  function render() {
    drawBar();
    if (st.mode === 'scale') {
      const groups = currentScales(), active = activeScales(groups);
      const first = active.length ? active[0].g.shown : null;
      const name = nameFor(first ? T.usesFlats(first.root, first.type) : false);
      // Intervalle beziehen sich auf die erste eingeblendete Scale.
      showNeck({ map: scaleMarks(active, page()), links: [] }, name, pc => first && DEGREE[T.mod(pc - first.root, 12)]);
      drawPicked(name);
      drawScalePanel(groups, active);
    } else if (st.mode === 'chord') drawChords();
    else {
      const key = currentKey(), name = nameFor(T.usesFlats(key.root, key.type));
      showNeck(harmonyMarks(key, page()), name, (pc, m, picked) => !picked && m && m.labels.slice(0, 2).join('/') + (m.labels.length > 2 ? '+' : ''));
      drawPicked(name);
      drawHarmonyPanel(key, name);
    }
  }
  const change = fn => { fn(); render(); save(); };

  // ---------- Eingaben ----------
  document.querySelector('.bar').addEventListener('click', e => {
    const d = e.target.dataset;
    if (d.mode) change(() => { st.mode = d.mode; });
    if (d.input) change(() => { st.capture = d.input === 'midi'; });
    if (d.labels) change(() => { st.labels = d.labels; });
    if (d.view) change(() => { st.view = d.view; });
  });
  $('necks').addEventListener('change', e => {
    const i = e.target.closest('.neck').dataset.inst, what = e.target.dataset.set, v = e.target.value;
    if (what === 'count') change(() => {
      const old = st.picks.map(p => ({ p, midi: midiAt(p) }));
      st.counts[i] = +v; st.tuning[i] = T.STANDARD[i][+v].slice();
      st.picks = [];
      old.forEach(o => { if (o.p.i === i) addPick(o.midi, i); else st.picks.push(o.p); });
    });
    if (what === 'tuning' && v !== 'own') change(() => { st.tuning[i] = T.tunings(i, tun(i).length)[+v].notes.slice(); });
    if (what === 'frets') change(() => { st.frets[i] = +v; st.picks = st.picks.filter(p => p.i !== i || p.f <= +v); });
  });
  $('german').addEventListener('change', e => change(() => { st.german = e.target.checked; }));
  $('undo').addEventListener('click', () => change(() => { st.picks.pop(); }));
  $('clear').addEventListener('click', () => change(() => { st.picks = []; st.active = null; }));

  $('necks').addEventListener('click', e => {
    const peg = e.target.closest('[data-tune]'), hit = e.target.closest('.hit');
    if (!peg && !hit) return;
    const i = e.target.closest('.neck').dataset.inst;
    if (peg) change(() => {
      const s = +peg.dataset.tune, v = tun(i)[s] + +peg.dataset.d;
      if (v >= 12 && v <= 84) tun(i)[s] = v;
    });
    else change(() => {
      const p = { i, s: +hit.dataset.s, f: +hit.dataset.f };
      const isHit = q => same(p, q) || pickKey(q) === hit.dataset.twin;
      // Klick auf eine Note vom anderen Instrument nimmt sie dort weg.
      if (st.picks.some(isHit)) st.picks = st.picks.filter(q => !isHit(q)); else st.picks.push(p);
    });
  });

  $('panel').addEventListener('click', e => {
    const b = e.target.closest('button'), d = b ? b.dataset : {}, card = e.target.closest('.scale');
    if (d.grip) change(() => { st.chord.grip = d.grip; });
    else if (d.root !== undefined || d.type !== undefined) change(() => {
      st.chord = { root: d.root === undefined ? st.chord.root : +d.root, type: d.type === undefined ? st.chord.type : d.type, grip: null };
    });
    else if (d.common) change(() => { st.commonOnly = d.common === '1'; });
    else if (d.dir) change(() => { st.dir = +d.dir; });
    else if (d.whole) change(() => { st.whole = d.whole === '1'; });
    else if (d.kind) change(() => { st.kinds = st.kinds.includes(d.kind) ? st.kinds.filter(k => k !== d.kind) : st.kinds.concat(d.kind); });
    else if (b && b.id === 'keyAuto') change(() => { const k = currentKey(); st.key = k.auto ? { root: k.root, type: k.type } : null; });
    else if (card) change(() => {
      const mask = +card.dataset.mask;
      let list = activeScales(currentScales()).map(a => ({ mask: a.g.mask, color: a.color }));
      const on = list.some(a => a.mask === mask);
      if (d.name) st.names[mask] = d.name;
      if (on && !d.name) list = list.filter(a => a.mask !== mask);
      if (!on) {
        if (list.length === SCALE_COLORS.length) list.shift();
        list.push({ mask, color: SCALE_COLORS.findIndex((c, i) => !list.some(a => a.color === i)) });
      }
      st.active = list;
    });
  });
  $('panel').addEventListener('change', e => {
    const v = e.target.value;
    if (e.target.id === 'rootFilter') change(() => { st.rootFilter = v === '' ? null : +v; });
    if (e.target.id === 'keyRoot') change(() => { st.key = { root: +v, type: currentKey().type }; });
    if (e.target.id === 'keyType') change(() => { st.key = { root: currentKey().root, type: v }; });
  });

  // ---------- MIDI und Verbindung zum Plugin ----------
  function midi(notes) {
    const fresh = notes.filter(n => !held.includes(n));
    held = notes;
    if (st.capture && st.mode !== 'chord' && fresh.length) change(() => fresh.forEach(n => {
      if (!picksMidi().includes(n)) addPick(n, st.view);
    }));
    else drawLive();
  }
  window.Griffbrett = { midi, load: o => { load(o); render(); }, state: () => st };

  // Zeigt beim Überfahren einer eigenen Note, welche Harmonien zu ihr gehören.
  function showLinks(from) {
    document.querySelectorAll('.link').forEach(l => l.classList.toggle('show', l.dataset.from === from));
  }
  $('necks').addEventListener('mouseover', e => {
    const h = e.target.closest('.hit');
    showLinks(h ? h.dataset.twin || pickKey({ i: h.closest('.neck').dataset.inst, s: h.dataset.s, f: h.dataset.f }) : '');
  });
  $('necks').addEventListener('mouseleave', () => showLinks(''));
  $('panel').addEventListener('mouseover', e => { const r = e.target.closest('tr[data-from]'); showLinks(r ? r.dataset.from : ''); });

  if (host) {
    host.addEventListener('message', e => {
      if (e.data.type === 'midi') midi(e.data.notes);
      if (e.data.type === 'load') { load(e.data.state); render(); }
    });
    // Leertaste gehört Ableton (Start/Stopp), nicht dem Plugin-Fenster.
    window.addEventListener('keydown', e => {
      if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) host.postMessage('space'); }
    }, true);
    render();
    host.postMessage('ready');
  } else {
    try { load(JSON.parse(localStorage.getItem('griffbrett'))); } catch (e) { /* erster Start */ }
    render();
  }
})();
