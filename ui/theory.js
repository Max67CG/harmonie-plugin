/* Musiklogik ohne Oberfläche: Skalen, Akkorde, Harmonien, Stimmungen. */
(function (root) {
  'use strict';

  // weight: kleiner = gängiger. common: erscheint im Filter "Gängige".
  const SCALES = [
    { id: 'major', name: 'Dur', steps: [0, 2, 4, 5, 7, 9, 11], weight: 0, common: true, parent: 0 },
    { id: 'minor', name: 'Moll', steps: [0, 2, 3, 5, 7, 8, 10], weight: 0, common: true, parent: 3 },
    { id: 'minpent', name: 'Moll-Pentatonik', steps: [0, 3, 5, 7, 10], weight: 1, common: true, parent: 3 },
    { id: 'majpent', name: 'Dur-Pentatonik', steps: [0, 2, 4, 7, 9], weight: 1.2, common: true, parent: 0 },
    { id: 'blues', name: 'Blues', steps: [0, 3, 5, 6, 7, 10], weight: 1.8, common: true, parent: 3 },
    { id: 'dorian', name: 'Dorisch', steps: [0, 2, 3, 5, 7, 9, 10], weight: 2, common: true, parent: 10 },
    { id: 'mixo', name: 'Mixolydisch', steps: [0, 2, 4, 5, 7, 9, 10], weight: 2, common: true, parent: 5 },
    { id: 'harmmin', name: 'Harmonisch Moll', steps: [0, 2, 3, 5, 7, 8, 11], weight: 2.4, common: true, parent: 3 },
    { id: 'phrygian', name: 'Phrygisch', steps: [0, 1, 3, 5, 7, 8, 10], weight: 3, common: true, parent: 8 },
    { id: 'lydian', name: 'Lydisch', steps: [0, 2, 4, 6, 7, 9, 11], weight: 3, common: true, parent: 7 },
    { id: 'melmin', name: 'Melodisch Moll', steps: [0, 2, 3, 5, 7, 9, 11], weight: 3.4, common: true, parent: 3 },
    { id: 'majblues', name: 'Dur-Blues', steps: [0, 2, 3, 4, 7, 9], weight: 3.6, parent: 0 },
    { id: 'phrdom', name: 'Phrygisch-Dominant', steps: [0, 1, 4, 5, 7, 8, 10], weight: 4, parent: 8 },
    { id: 'locrian', name: 'Lokrisch', steps: [0, 1, 3, 5, 6, 8, 10], weight: 5, common: true, parent: 1 },
    { id: 'lyddom', name: 'Lydisch-Dominant', steps: [0, 2, 4, 6, 7, 9, 10], weight: 5, parent: 7 },
    { id: 'harmmaj', name: 'Harmonisch Dur', steps: [0, 2, 4, 5, 7, 8, 11], weight: 5.5, parent: 0 },
    { id: 'hungmin', name: 'Ungarisch Moll', steps: [0, 2, 3, 6, 7, 8, 11], weight: 5.5, parent: 3 },
    { id: 'dblharm', name: 'Doppelharmonisch Dur', steps: [0, 1, 4, 5, 7, 8, 11], weight: 5.5, parent: 0 },
    { id: 'altered', name: 'Alteriert', steps: [0, 1, 3, 4, 6, 8, 10], weight: 6, parent: 1 },
    { id: 'whole', name: 'Ganzton', steps: [0, 2, 4, 6, 8, 10], weight: 6, parent: 0 },
    { id: 'dimhw', name: 'Vermindert (Halbton-Ganzton)', steps: [0, 1, 3, 4, 6, 7, 9, 10], weight: 6.5, parent: 0 },
    { id: 'dimwh', name: 'Vermindert (Ganzton-Halbton)', steps: [0, 2, 3, 5, 6, 8, 9, 11], weight: 6.5, parent: 3 },
    { id: 'hirajoshi', name: 'Hirajoshi', steps: [0, 2, 3, 7, 8], weight: 6, parent: 3 },
    { id: 'insen', name: 'In-Sen', steps: [0, 1, 5, 7, 10], weight: 6.5, parent: 8 }
  ];
  const byId = Object.fromEntries(SCALES.map(s => [s.id, s]));

  const HARMONIES = [
    { id: 'third', name: 'Terz', label: '3', steps: 2, sizes: [4, 3], color: '#ffb000' },
    { id: 'fourth', name: 'Quarte', label: '4', steps: 3, sizes: [5, 6], color: '#7ed957' },
    { id: 'fifth', name: 'Quinte', label: '5', steps: 4, sizes: [7, 6, 8], color: '#4fa8ff' },
    { id: 'sixth', name: 'Sexte', label: '6', steps: 5, sizes: [9, 8], color: '#f45b9a' },
    { id: 'seventh', name: 'Septime', label: '7', steps: 6, sizes: [10, 11], color: '#b794f6' },
    { id: 'octave', name: 'Oktave', label: '8', steps: 7, sizes: [12], color: '#2dd4bf' },
    { id: 'tenth', name: 'Dezime', label: '10', steps: 9, sizes: [16, 15], color: '#ff7a45' }
  ];

  const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const FLAT_KEYS = new Set([5, 10, 3, 8, 1]);
  const mod = (n, m) => ((n % m) + m) % m;

  function noteName(pc, flats, german) {
    const n = (flats ? FLAT : SHARP)[mod(pc, 12)];
    if (!german) return n;
    return n === 'B' ? 'H' : n === 'Bb' ? 'B' : n;
  }
  // Oktavzählung wie in Ableton Live: MIDI 60 = C3.
  const octave = midi => Math.floor(midi / 12) - 2;

  // Vorzeichen nach der Dur-Tonart, aus der die Skala stammt.
  const usesFlats = (rootPc, type) => FLAT_KEYS.has(mod(rootPc + byId[type].parent, 12));

  const maskOf = pcs => pcs.reduce((m, p) => m | (1 << mod(p, 12)), 0);
  const scalePcs = (rootPc, type) => byId[type].steps.map(s => mod(rootPc + s, 12));
  const bits = m => { let c = 0; while (m) { c += m & 1; m >>= 1; } return c; };

  /* Alle Skalen, die zu den Tonklassen passen. Skalen mit exakt denselben Tönen
     (z. B. C-Dur und A-Moll) werden zu einem Eintrag zusammengefasst.
     Passt keine ganz, kommen die mit genau einem fremden Ton (missing = 1). */
  function findScales(pcs, opts) {
    const o = Object.assign({ lowest: null, rootPc: null, commonOnly: false, sevenOnly: false }, opts);
    const want = maskOf(pcs);
    const all = [];
    for (const t of SCALES) {
      if (o.commonOnly && !t.common) continue;
      if (o.sevenOnly && t.steps.length !== 7) continue;
      for (let r = 0; r < 12; r++) {
        if (o.rootPc !== null && r !== o.rootPc) continue;
        const mask = maskOf(scalePcs(r, t.id));
        const missing = bits(want & ~mask);
        if (missing > 1) continue;
        let score = t.weight;
        if (r === o.lowest) score -= 3;
        if (want & (1 << r)) score -= 1.5;
        all.push({ key: r + ':' + t.id, root: r, type: t.id, mask, missing, score });
      }
    }
    const best = all.some(s => s.missing === 0) ? 0 : 1;
    const groups = new Map();
    all.filter(s => s.missing === best)
      .sort((a, b) => a.score - b.score || a.root - b.root)
      .forEach(s => {
        const g = groups.get(s.mask);
        if (g) g.names.push(s); else groups.set(s.mask, { mask: s.mask, missing: best, names: [s] });
      });
    return [...groups.values()];
  }

  const CHORDS = [
    ['', [0, 4, 7]], ['m', [0, 3, 7]], ['5', [0, 7]], ['7', [0, 4, 7, 10]], ['maj7', [0, 4, 7, 11]],
    ['m7', [0, 3, 7, 10]], ['sus4', [0, 5, 7]], ['sus2', [0, 2, 7]], ['dim', [0, 3, 6]], ['aug', [0, 4, 8]],
    ['m7b5', [0, 3, 6, 10]], ['dim7', [0, 3, 6, 9]], ['6', [0, 4, 7, 9]], ['m6', [0, 3, 7, 9]],
    ['m(maj7)', [0, 3, 7, 11]], ['add9', [0, 2, 4, 7]], ['m(add9)', [0, 2, 3, 7]], ['7sus4', [0, 5, 7, 10]],
    ['9', [0, 2, 4, 7, 10]], ['maj9', [0, 2, 4, 7, 11]], ['m9', [0, 2, 3, 7, 10]],
    ['7', [0, 4, 10]], ['maj7', [0, 4, 11]], ['m7', [0, 3, 10]]
  ].map(([suffix, s]) => ({ suffix, mask: maskOf(s) }));

  // Akkord aus MIDI-Noten; Grundton im Bass wird bevorzugt, sonst Slash-Akkord.
  function findChord(midis) {
    if (midis.length < 2) return null;
    const bass = mod(Math.min(...midis), 12);
    const pcs = [...new Set(midis.map(m => mod(m, 12)))];
    for (const r of [bass, ...pcs.filter(p => p !== bass)]) {
      const mask = maskOf(pcs.map(p => p - r));
      const c = CHORDS.find(x => x.mask === mask);
      if (c) return { root: r, suffix: c.suffix, bass };
    }
    return null;
  }

  /* Harmonieton zu einer Note. dir = 1 darüber, -1 darunter.
     In einer Tonart zählen Tonleiterstufen, für fremde Töne die nächstliegende
     Intervallgröße, die in der Tonart landet. */
  function harmonize(midi, harmonyId, dir, rootPc, type) {
    const h = HARMONIES.find(x => x.id === harmonyId);
    const steps = byId[type].steps;
    const n = steps.length;
    const idx = steps.indexOf(mod(midi - rootPc, 12));
    if (idx >= 0 && n === 7) {
      const deg = i => Math.floor(i / n) * 12 + steps[mod(i, n)];
      return midi + deg(idx + dir * h.steps) - deg(idx);
    }
    const mask = maskOf(scalePcs(rootPc, type));
    const size = h.sizes.find(s => mask & (1 << mod(midi + dir * s, 12)));
    return midi + dir * (size === undefined ? h.sizes[0] : size);
  }

  // Tiefste Saite zuerst.
  const STANDARD = {
    bass: { 4: [28, 33, 38, 43], 5: [23, 28, 33, 38, 43], 6: [23, 28, 33, 38, 43, 48] },
    guitar: {
      6: [40, 45, 50, 55, 59, 64], 7: [35, 40, 45, 50, 55, 59, 64],
      8: [30, 35, 40, 45, 50, 55, 59, 64]
    }
  };
  function tunings(inst, count) {
    const std = STANDARD[inst][count];
    const shift = (n, low) => std.map((m, i) => m + n + (i === 0 ? low : 0));
    const list = [
      { name: 'Standard', notes: std.slice() },
      { name: 'Drop', notes: shift(0, -2) },
      { name: 'Halbton tiefer', notes: shift(-1, 0) },
      { name: 'Ganzton tiefer', notes: shift(-2, 0) },
      { name: 'Ganzton tiefer + Drop', notes: shift(-2, -2) }
    ];
    if (inst === 'bass' && count === 4) list.push({ name: 'BEAD', notes: [23, 28, 33, 38] });
    if (inst === 'guitar' && count === 6) {
      list.push({ name: 'DADGAD', notes: [38, 45, 50, 55, 57, 62] });
      list.push({ name: 'Open G', notes: [38, 43, 50, 55, 59, 62] });
      list.push({ name: 'Open D', notes: [38, 45, 50, 54, 57, 62] });
    }
    return list;
  }

  root.Theory = {
    SCALES, HARMONIES, STANDARD, byId, mod, noteName, octave, usesFlats, maskOf, scalePcs,
    findScales, findChord, harmonize, tunings
  };
})(typeof window === 'undefined' ? globalThis : window);
