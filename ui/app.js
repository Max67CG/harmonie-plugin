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
    v: 1, mode: 'scale', inst: 'bass', frets: 24, labels: 'notes', german: false, capture: false,
    counts: { bass: 4, guitar: 6 },
    tuning: { bass: T.STANDARD.bass[4].slice(), guitar: T.STANDARD.guitar[6].slice() },
    picks: [],                 // [{s: Saite (0 = tiefste), f: Bund}] in Klick-Reihenfolge
    commonOnly: true, rootFilter: null,
    active: null,              // null = automatisch die drei besten, sonst [{key, color}]
    names: {},                 // Tonvorrat -> bevorzugter Name
    key: null,                 // Tonart im Harmonie-Finder, null = automatisch
    kinds: ['third', 'fourth', 'fifth', 'sixth', 'octave'], dir: 1, whole: false
  });
  let st = defaults();
  let held = [];               // gerade klingende MIDI-Noten

  // Nur gültige gespeicherte Zustände übernehmen.
  function load(o) {
    if (!o || o.v !== 1) return;
    const n = Object.assign(defaults(), o);
    const okInst = i => T.STANDARD[i][n.counts[i]] && n.tuning[i].length === n.counts[i] && n.tuning[i].every(Number.isInteger);
    if (!T.STANDARD[n.inst] || !FRET_COUNTS.includes(n.frets) || !okInst('bass') || !okInst('guitar')) return;
    n.picks = n.picks.filter(p => p.s >= 0 && p.s < n.counts[n.inst] && p.f >= 0 && p.f <= n.frets);
    st = n;
  }
  function save() {
    if (host) host.postMessage('state:' + JSON.stringify(st));
    else try { localStorage.setItem('griffbrett', JSON.stringify(st)); } catch (e) { /* ohne Speicher weiter */ }
  }

  const tun = () => st.tuning[st.inst];
  const midiAt = p => tun()[p.s] + p.f;
  const picksMidi = () => st.picks.map(midiAt);
  const same = (a, b) => a.s === b.s && a.f === b.f;
  const pcsOf = midis => [...new Set(midis.map(m => T.mod(m, 12)))];
  const lowestPc = () => st.picks.length ? T.mod(Math.min(...picksMidi()), 12) : null;

  // Handlichste Stelle für eine Tonhöhe: nahe am zuletzt markierten Bund, sonst tief am Hals.
  function place(midi) {
    const near = st.picks.length ? st.picks[st.picks.length - 1].f : 3;
    let best = null;
    tun().forEach((open, s) => {
      const f = midi - open;
      if (f < 0 || f > st.frets) return;
      const cost = Math.abs(f - near);
      if (!best || cost < best.cost) best = { s, f, cost };
    });
    return best && { s: best.s, f: best.f };
  }
  function placeAnyOctave(midi) {
    for (const o of [0, 12, -12, 24, -24]) { const p = place(midi + o); if (p) return p; }
    return null;
  }
  function replacePicks(midis) {
    st.picks = [];
    midis.forEach(m => { const p = placeAnyOctave(m); if (p && !st.picks.some(q => same(p, q))) st.picks.push(p); });
  }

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
  function addMark(map, s, f, color, label) {
    const k = markKey(s, f);
    const m = map.get(k) || { s, f, colors: [], labels: [], root: false };
    if (!m.colors.includes(color)) { m.colors.push(color); m.labels.push(label); }
    map.set(k, m);
    return m;
  }

  function scaleMarks(active) {
    const map = new Map();
    active.forEach(a => {
      const n = a.g.shown;
      tun().forEach((open, s) => {
        for (let f = 0; f <= st.frets; f++) {
          const pc = T.mod(open + f, 12);
          if (!(n.mask & (1 << pc))) continue;
          const m = addMark(map, s, f, SCALE_COLORS[a.color], DEGREE[T.mod(pc - n.root, 12)]);
          if (pc === n.root) m.root = SCALE_COLORS[a.color];
        }
      });
    });
    return map;
  }
  function harmonyMarks(key) {
    const map = new Map(), links = [];
    st.picks.forEach(p => {
      st.kinds.forEach(id => {
        const h = T.HARMONIES.find(x => x.id === id);
        const target = T.harmonize(midiAt(p), id, st.dir, key.root, key.type);
        const spots = [];
        tun().forEach((open, s) => {
          for (let f = 0; f <= st.frets; f++) {
            const m = open + f;
            if (st.whole ? T.mod(m - target, 12) === 0 : m === target) spots.push({ s, f });
          }
        });
        let use = spots;
        if (!st.whole && spots.length) {
          const dist = q => Math.abs(q.f - p.f);
          use = spots.filter(q => dist(q) <= 5);
          if (!use.length) use = [spots.reduce((a, b) => dist(b) < dist(a) ? b : a)];
          const best = use.reduce((a, b) => dist(b) + Math.abs(b.s - p.s) < dist(a) + Math.abs(a.s - p.s) ? b : a);
          links.push({ from: p, to: best, color: h.color });
        }
        use.forEach(q => addMark(map, q.s, q.f, h.color, h.label));
      });
    });
    return { map, links };
  }

  // ---------- Griffbrett zeichnen ----------
  const NUT = 360, END = 1580, TOP = 50;
  let geo = null;
  function geometry() {
    const n = tun().length, gap = n > 6 ? 38 : n > 4 ? 44 : 54;
    const x = [NUT];
    const real = f => (1 - Math.pow(2, -f / 12)) / (1 - Math.pow(2, -st.frets / 12));
    // Halb echte Mensur, halb gleichmäßig: sieht nach Hals aus, hohe Bünde bleiben lesbar.
    for (let f = 1; f <= st.frets; f++) x.push(NUT + (END - NUT) * (0.5 * real(f) + 0.5 * f / st.frets));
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

  function drawNeck(marks, links, name, degreeOf) {
    const g = geo = geometry();
    const bottom = TOP + g.h, mid = TOP + g.h / 2, H = bottom + 40;
    const svg = $('neck');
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
    [3, 5, 7, 9, 12, 15, 17, 19, 21, 24].filter(f => f <= st.frets).forEach(f => {
      const ys = f % 12 === 0 ? [mid - g.gap, mid + g.gap] : [mid];
      ys.forEach(cy => { o += `<circle cx="${g.cx(f)}" cy="${cy}" r="7.5" fill="#b39c74"/>`; });
    });
    for (let f = 1; f <= st.frets; f++) o += `<rect x="${g.x[f] - 2}" y="${TOP}" width="4" height="${g.h}" fill="#c3c4c0"/>`;
    o += `<rect x="${NUT - 5}" y="${TOP - 1}" width="8" height="${g.h + 2}" rx="1" fill="#f1ead6"/>`;
    for (let s = 0; s < g.n; s++) {
      const w = (st.inst === 'bass' ? 5.2 : 3.6) - s * (st.inst === 'bass' ? 0.8 : 0.45);
      o += `<path d="M${post(s)} ${postY(s)}L${NUT - 44} ${g.y(s)}H${END}" fill="none" stroke="#a9a79f" stroke-width="${Math.max(1.1, w)}"/>
        <circle cx="${post(s)}" cy="${postY(s)}" r="${r}" fill="url(#chrome)" stroke="#5f6465" stroke-width="1.5"/><circle cx="${post(s)}" cy="${postY(s)}" r="${r * 0.4}" fill="#6d7273"/>`;
    }
    for (let f = 1; f <= st.frets; f++) {
      const key = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24].includes(f);
      o += `<text x="${g.cx(f)}" y="${bottom + 20}" font-size="${key ? 17 : 14}" font-weight="${key ? 700 : 400}" fill="${key ? '#10201b' : '#2f4a41'}">${f}</text>`;
    }
    // Stimmung pro Saite
    for (let s = 0; s < g.n; s++) {
      const y = g.y(s), m = tun()[s], label = name(T.mod(m, 12));
      const btn = (x, d, sign, what) => `<g class="peg" data-tune="${s}" data-d="${d}" role="button" aria-label="${label}-Saite ${what}"><title>${what}</title>
        <rect x="${x}" y="${y - 13}" width="26" height="26" rx="3" fill="#f4ecd6" stroke="#3b5a50"/><text x="${x + 13}" y="${y + 1}" font-size="19" fill="#1f1e1b">${sign}</text></g>`;
      o += btn(4, -1, '−', 'Halbton tiefer') + btn(74, 1, '+', 'Halbton höher');
      o += `<text x="52" y="${y + 1}" font-size="18" font-weight="700" fill="#1f1e1b">${label}<tspan font-size="12" font-weight="400" dy="4">${T.octave(m)}</tspan></text>`;
    }
    links.forEach(l => {
      o += `<path class="link" data-from="${markKey(l.from.s, l.from.f)}" d="M${g.cx(l.from.f)} ${g.y(l.from.s)}L${g.cx(l.to.f)} ${g.y(l.to.s)}" stroke="${l.color}" stroke-width="3" stroke-dasharray="2 5" stroke-linecap="round"/>`;
    });
    // Noten und Klickflächen
    for (let s = 0; s < g.n; s++) for (let f = 0; f <= st.frets; f++) {
      const cx = g.cx(f), cy = g.y(s), pc = T.mod(tun()[s] + f, 12);
      const m = marks.get(markKey(s, f)), picked = st.picks.some(p => p.s === s && p.f === f);
      const x0 = f === 0 ? NUT - 44 : g.x[f - 1], x1 = f === 0 ? NUT - 5 : g.x[f];
      const nm = name(pc);
      o += `<g class="hit" data-s="${s}" data-f="${f}"><title>${nm}${T.octave(tun()[s] + f)}, ${f === 0 ? 'Leersaite' : 'Bund ' + f}</title>
        <rect x="${x0}" y="${cy - g.gap / 2}" width="${x1 - x0}" height="${g.gap}" fill="transparent"/>`;
      if (m || picked) {
        const lab = st.labels === 'degrees' ? degreeOf(pc, m, picked) || nm : nm;
        o += dot(cx, cy, 16, m ? m.colors : [], lab, { picked, root: m && m.root });
      } else o += `<g class="ghost"><circle cx="${cx}" cy="${cy}" r="14" fill="#1b1917" stroke="#fff" stroke-width="1.5"/><text x="${cx}" y="${cy + 1}" font-size="13" fill="#fff">${nm}</text></g>`;
      o += '</g>';
    }
    svg.innerHTML = o + '<g id="live"></g>';
    drawLive();
  }
  function drawLive() {
    const layer = $('live');
    if (!layer || !geo) return;
    let o = '';
    tun().forEach((open, s) => held.forEach(m => {
      const f = m - open;
      if (f >= 0 && f <= st.frets) o += `<circle cx="${geo.cx(f)}" cy="${geo.y(s)}" r="19" fill="none" stroke="#fff" stroke-width="4"/>`;
    }));
    layer.innerHTML = o;
  }

  // ---------- Bedienfelder ----------
  const options = (list, sel) => list.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const nameFor = flats => pc => T.noteName(pc, flats, st.german);
  const scaleTitle = n => nameFor(T.usesFlats(n.root, n.type))(n.root) + ' ' + T.byId[n.type].name;

  function drawBar() {
    document.querySelectorAll('[data-mode]').forEach(b => {
      b.classList.toggle('on', b.dataset.mode === st.mode); b.setAttribute('aria-selected', b.dataset.mode === st.mode);
    });
    document.querySelectorAll('[data-inst]').forEach(b => b.classList.toggle('on', b.dataset.inst === st.inst));
    document.querySelectorAll('[data-labels]').forEach(b => b.classList.toggle('on', b.dataset.labels === st.labels));
    $('count').innerHTML = options(Object.keys(T.STANDARD[st.inst]).map(n => [n, n]), tun().length);
    const list = T.tunings(st.inst, tun().length);
    const i = list.findIndex(t => t.notes.join() === tun().join());
    $('tuning').innerHTML = options(list.map((t, k) => [k, t.name]).concat(i < 0 ? [['own', 'Eigene']] : []), i < 0 ? 'own' : i);
    $('german').checked = st.german;
    $('frets').innerHTML = options(FRET_COUNTS.map(n => [n, n]), st.frets);
    document.querySelectorAll('[data-input]').forEach(b => b.classList.toggle('on', (b.dataset.input === 'midi') === st.capture));
    $('undo').disabled = $('clear').disabled = !st.picks.length;
  }
  function drawPicked(name) {
    const midis = picksMidi();
    if (!midis.length) { $('pickedText').textContent = 'Noch keine Noten markiert'; return; }
    const c = T.findChord(midis);
    const chord = c ? ` &nbsp; Akkord: <b>${name(c.root)}${c.suffix}${c.bass !== c.root ? '/' + name(c.bass) : ''}</b>` : '';
    $('pickedText').innerHTML = 'Deine Noten: <b>' + midis.map(m => name(T.mod(m, 12))).join(' ') + '</b>' + chord;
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
      const lo = Math.min(...tun()), hi = Math.max(...tun()) + st.frets;
      o += `<table><thead><tr><th>Du spielst</th>${kinds.map(h => `<th style="--c:${h.color}"><i></i>${h.name}</th>`).join('')}</tr></thead><tbody>`
        + picksMidi().map((m, i) => `<tr data-from="${markKey(st.picks[i].s, st.picks[i].f)}"><th>${name(T.mod(m, 12))}${T.octave(m)}</th>` + kinds.map(h => {
          const t = T.harmonize(m, h.id, st.dir, key.root, key.type), off = t < lo || t > hi;
          return `<td class="${off ? 'off' : ''}">${name(T.mod(t, 12))}${T.octave(t)}${off ? (t < lo ? ' (zu tief)' : ' (zu hoch)') : ''}</td>`;
        }).join('') + '</tr>').join('') + '</tbody></table>';
    }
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
      drawNeck(scaleMarks(active), [], name, pc => first && DEGREE[T.mod(pc - first.root, 12)]);
      drawPicked(name);
      drawScalePanel(groups, active);
    } else {
      const key = currentKey(), name = nameFor(T.usesFlats(key.root, key.type)), h = harmonyMarks(key);
      drawNeck(h.map, h.links, name, (pc, m, picked) => !picked && m && m.labels.slice(0, 2).join('/') + (m.labels.length > 2 ? '+' : ''));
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
    if (d.inst && d.inst !== st.inst) change(() => { const m = picksMidi(); st.inst = d.inst; replacePicks(m); });
  });
  $('count').addEventListener('change', e => change(() => {
    const m = picksMidi(), n = +e.target.value;
    st.counts[st.inst] = n; st.tuning[st.inst] = T.STANDARD[st.inst][n].slice(); replacePicks(m);
  }));
  $('tuning').addEventListener('change', e => {
    if (e.target.value !== 'own') change(() => { st.tuning[st.inst] = T.tunings(st.inst, tun().length)[+e.target.value].notes.slice(); });
  });
  $('german').addEventListener('change', e => change(() => { st.german = e.target.checked; }));
  $('frets').addEventListener('change', e => change(() => { st.frets = +e.target.value; st.picks = st.picks.filter(p => p.f <= st.frets); }));
  $('undo').addEventListener('click', () => change(() => { st.picks.pop(); }));
  $('clear').addEventListener('click', () => change(() => { st.picks = []; st.active = null; }));

  $('neck').addEventListener('click', e => {
    const peg = e.target.closest('[data-tune]'), hit = e.target.closest('.hit');
    if (peg) change(() => {
      const s = +peg.dataset.tune, v = tun()[s] + +peg.dataset.d;
      if (v >= 12 && v <= 84) tun()[s] = v;
    });
    else if (hit) change(() => {
      const p = { s: +hit.dataset.s, f: +hit.dataset.f }, i = st.picks.findIndex(q => same(p, q));
      if (i >= 0) st.picks.splice(i, 1); else st.picks.push(p);
    });
  });

  $('panel').addEventListener('click', e => {
    const b = e.target.closest('button'), d = b ? b.dataset : {}, card = e.target.closest('.scale');
    if (d.common) change(() => { st.commonOnly = d.common === '1'; });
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
    if (st.capture && fresh.length) change(() => fresh.forEach(n => {
      const p = placeAnyOctave(n);
      if (p && !st.picks.some(q => midiAt(q) === midiAt(p))) st.picks.push(p);
    }));
    else drawLive();
  }
  window.Griffbrett = { midi, load: o => { load(o); render(); }, state: () => st };

  // Zeigt beim Überfahren einer eigenen Note, welche Harmonien zu ihr gehören.
  function showLinks(from) {
    document.querySelectorAll('.link').forEach(l => l.classList.toggle('show', l.dataset.from === from));
  }
  $('neck').addEventListener('mouseover', e => { const h = e.target.closest('.hit'); showLinks(h ? markKey(h.dataset.s, h.dataset.f) : ''); });
  $('neck').addEventListener('mouseleave', () => showLinks(''));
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
