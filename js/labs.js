/* Electronics Lab – the DA215A Elektronik labs (Malmö universitet) as guided challenges, in Swedish.
 *
 * Each lab follows the moments and task numbers ("Uppgift 2.1.3") of the lab instructions, so a
 * student can work through the lab in the simulator before (or after) the lab session. Parts the
 * simulator cannot model (the fan motor, an ohmmeter) are mentioned in the text instead.
 *
 * Labs 5 and 6 continue the circuit of the lab before (ch.start), like the real breadboard does.
 * Checks are mostly behavioural (what the display shows, what a meter reads), so any correct
 * wiring – wires or net labels – passes.
 */
(function (EL) {
  'use strict';
  const C = EL.circuit, U = EL.util;
  const [L1, L2, L3] = EL.challengeLevels;

  EL.challengeThemes.unshift({
    id: 'labs', title: 'Labbar – DA215A Elektronik', icon: 'vmeter',
    desc: 'Laboration 1–7 som guidade simuleringar, med samma moment och uppgiftsnummer som labbinstruktionerna. Förbered dig inför labbtillfället eller repetera efteråt.',
  });

  /* ================= check helpers (q = challenge query kit) ================= */
  const mA = (x) => U.fmt(x, 'A', 3);
  const fmtV = (x) => U.fmt(x, 'V', 3);
  /** DC sources as {c, p (+ node), m (− node), V}. Rails have their − side at ground. */
  function sources(q) {
    const out = [];
    for (const s of q.all('vdc', 'battery')) out.push({ c: s, p: q.n(s, '+'), m: q.n(s, '−'), V: s.props.V });
    for (const s of q.all('rail')) out.push({ c: s, p: q.n(s, '+'), m: 0, V: s.props.V });
    return out.filter((s) => s.p != null);
  }
  /** A node at about V volts (to ground). */
  const atV = (q, node, V, tol = 0.05) => node != null && q.near(q.v(node), V, tol);
  /** Voltmeter between nodes a and b (either way round). */
  const vmOn = (q, a, b) => q.all('vmeter').find((m) => { const p = q.n(m, '+'), n = q.n(m, '−'); return (p === a && n === b) || (p === b && n === a); }) || null;
  const icOf = (q, id) => q.all('ic').filter((c) => c.props.ic === id);
  /** IC supply check: VCC/VDD pin near 5 V (or `V`) and GND/VSS grounded; returns a message or null. */
  function power(q, u, vcc, gnd, V = 5) {
    const name = (EL.ics.get(u.props.ic) || {}).name || 'kretsen';
    if (!q.gnd(u, gnd)) return `Jorda ${name}: koppla ${gnd} till jord.`;
    if (!atV(q, q.n(u, vcc), V, 0.1)) return `Spänningsmata ${name}: koppla ${vcc} till +${V} V.`;
    return null;
  }
  /** Source → ammeter → load → back to the source. Returns {am, load, s, top, bot} or null. */
  function seriesLoad(q, loads) {
    for (const am of q.all('ameter')) {
      const a = q.n(am, 'in'), b = q.n(am, 'out');
      for (const load of loads) {
        for (const [x, y] of [[a, b], [b, a]]) {
          if (!q.touches(load, y)) continue;
          const z = q.other(load, y);
          const s = sources(q).find((s) => (s.p === x && s.m === z) || (s.p === z && s.m === x));
          if (s) return { am, load, s, top: y, bot: z };
        }
      }
    }
    return null;
  }
  /** Data-table column index for a source spec, or -1. */
  function colOf(q, pred) {
    const T = q.doc.table;
    return T && T.cols ? T.cols.findIndex((c) => c.src && pred(c.src)) : -1;
  }
  const compCol = (q, comp, qty) => colOf(q, (s) => s.kind === 'comp' && s.id === comp.id && s.q === qty);
  /** Values of table column i (finite only). */
  const colVals = (q, i) => (i < 0 ? [] : q.doc.table.rows.map((r) => r[i]).filter((x) => isFinite(x)));
  /** Remember the smallest and largest value seen of x under key k. */
  function track(mem, k, x) {
    if (!isFinite(x)) return;
    const m = (mem[k] = mem[k] || { lo: Infinity, hi: -Infinity });
    m.lo = Math.min(m.lo, x); m.hi = Math.max(m.hi, x);
  }
  /** Walk a series chain of resistors (ammeters are passed through) from node `top` towards ground. */
  function chain(q, top) {
    const res = [], nodes = [], ams = [];
    let node = top, prev = null;
    for (let k = 0; k < 20 && node !== 0; k++) {
      const next = [...q.all('res'), ...q.all('ameter')].filter((c) => c !== prev && q.touches(c, node));
      if (next.length !== 1) return { res, nodes, ams, ok: false };
      prev = next[0];
      (prev.type === 'res' ? res : ams).push(prev);
      node = q.other(prev, node);
      if (node == null) return { res, nodes, ams, ok: false };
      // a node after a resistor starts a new midpoint; an ammeter adds an equivalent node to it
      if (node !== 0) { if (prev.type === 'res') nodes.push([node]); else if (nodes.length) nodes[nodes.length - 1].push(node); }
    }
    // the last entry is the node below the last resistor (or an ammeter to ground): not a midpoint
    if (res.length && nodes.length === res.length) nodes.pop();
    return { res, nodes, ams, ok: node === 0 };
  }
  /** The digits a 4-digit display shows right now: ' ' dark, '?' not a digit. */
  function shown(q, disp) {
    const st = q.st(disp);
    if (!st) return null;
    return [0, 1, 2, 3].map((d) => EL.segDigit([0, 1, 2, 3, 4, 5, 6].map((i) => st.els[d * 7 + i] && st.els[d * 7 + i].i > 1e-3)));
  }
  /** Current through the segments of a display (largest), to spot missing series resistors. */
  const segMax = (q, disp) => { const st = q.st(disp); return st ? Math.max(...st.els.map((e) => e.i || 0)) : 0; };
  const logic = (q, c, pin) => q.v(q.n(c, pin)) > 2.5;
  const num = (q, c, pins) => pins.reduce((a, p, i) => a | ((logic(q, c, p) ? 1 : 0) << i), 0);

  /* ================= solution layout helpers ================= */
  /**
   * Layout kit for reference solutions: stub(comp, pin, net) draws a short wire straight out of a
   * pin and ends it in a net label (or a ground symbol for 'GND'), so big digital circuits stay
   * readable. Pins with the same net name are connected.
   */
  function layout(c, w) {
    const ROT = { '1,0': 0, '0,1': 1, '-1,0': 2, '0,-1': 3 };
    const pin = (comp, name) => { const ps = C.absPins(comp), p = ps.find((x) => x.name === String(name)) || (/^\d+$/.test(String(name)) ? ps[+name] : null); if (!p) throw new Error(`${comp.type}: no pin ${name}`); return p; };
    const dir = (comp, p) => {
      if (comp.type === 'ic' || comp.type === 'eeprom') return { L: [-1, 0], R: [1, 0], T: [0, -1], B: [0, 1] }[EL.ics.pins(comp.type === 'ic' ? EL.ics.get(comp.props.ic) : EL.eepromDef)[p.i].side];
      const dx = p.x - comp.x, dy = p.y - comp.y;
      if (!dx && !dy) return [0, 1];
      return Math.abs(dx) >= Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
    };
    const stub = (comp, name, net, len = 2) => {
      const p = pin(comp, name), [dx, dy] = dir(comp, p), x = p.x + dx * len, y = p.y + dy * len;
      w(p.x, p.y, x, y);
      if (net === 'GND') return c('gnd', x, y, { rot: dy < 0 ? 2 : 0 });
      return c('label', x, y, { rot: ROT[`${dx},${dy}`], props: { name: net } });
    };
    /** A DC supply with + on net `name` and − grounded. */
    const supply = (x, y, name, V, label) => { const s = c('vdc', x, y, { label, props: { V } }); stub(s, '+', name); stub(s, '−', 'GND'); return s; };
    /** A net label placed directly at a point (e.g. a junction). rot: 0 right, 1 down, 2 left, 3 up. */
    const tag = (x, y, net, rot = 0) => (net === 'GND' ? c('gnd', x, y) : c('label', x, y, { rot, props: { name: net } }));
    /** Stub several pins at once: pins = { pinName: net }. */
    const pins = (comp, map) => { for (const k in map) stub(comp, k, map[k]); return comp; };
    return { stub, supply, pin, tag, pins };
  }

  /* ================= Lab 1 ================= */
  const lab1 = {
    id: 'lab1', theme: 'labs', level: L1, title: 'Lab 1 – Mätning av spänning och ström',
    summary: 'Spänningsaggregat, multimeter och LM317. Mät ström och spänning på en kanthaltråd, en halogenlampa och en lysdiod, och dimensionera ett förkopplingsmotstånd.',
    settings: { speed: 0.05, tdiv: 0.01, panel: 'table' },
    solution(c, w) {
      // Moment 1: aggregat 5 V + voltmeter, LM317 med ADJ jordad
      c('vdc', 0, 0, { label: 'V1', props: { V: 5 } }); c('gnd', 0, 4); w(0, 2, 0, 4);
      c('vmeter', -5, 0, { rot: 1 }); w(-5, -2, -5, -4, 0, -4, 0, -2); w(-5, 2, -5, 4, 0, 4);
      c('ic', 12, -4, { label: 'U1', props: { ic: 'LM317' } }); w(0, -4, 7, -4); c('gnd', 12, 2); w(12, 0, 12, 2);
      c('vmeter', 20, -2, { rot: 1 }); w(17, -4, 20, -4); c('gnd', 20, 2); w(20, 0, 20, 2);
      // Moment 2: kanthaltråd (4.7 Ω) med amperemeter och voltmeter
      c('vdc', 0, 14, { id: 'v2', label: 'V2', props: { V: 1 } }); c('gnd', 0, 18); w(0, 16, 0, 18);
      c('ameter', 4, 10, { id: 'am2' }); w(0, 12, 0, 10, 2, 10);
      c('res', 8, 14, { id: 'rk', rot: 1, label: 'Kanthal', props: { R: 4.7 } }); w(6, 10, 8, 10, 8, 12); w(8, 16, 8, 18, 0, 18);
      c('vmeter', 12, 14, { id: 'vm2', rot: 1 }); w(12, 12, 12, 10, 8, 10); w(12, 16, 12, 18, 8, 18);
      // Halogenlampa
      c('vdc', 20, 14, { id: 'v3', label: 'V3', props: { V: 1 } }); c('gnd', 20, 18); w(20, 16, 20, 18);
      c('ameter', 24, 10); w(20, 12, 20, 10, 22, 10);
      c('lamp', 28, 14, { rot: 1, label: 'LA1', props: { model: 'filament', R: 7.2, Prated: 20, Rcold: 0.7 } }); w(26, 10, 28, 10, 28, 12); w(28, 16, 28, 18, 20, 18);
      c('vmeter', 32, 14, { rot: 1 }); w(32, 12, 32, 10, 28, 10); w(32, 16, 32, 18, 28, 18);
      // Moment 3: lysdiodens IV-kurva
      c('vdc', 40, 14, { id: 'v4', label: 'V4', props: { V: 1.9 } }); c('gnd', 40, 18); w(40, 16, 40, 18);
      c('ameter', 44, 10, { id: 'am4' }); w(40, 12, 40, 10, 42, 10);
      c('led', 48, 14, { id: 'd4', rot: 1, label: 'D1' }); w(46, 10, 48, 10, 48, 12); w(48, 16, 48, 18, 40, 18);
      c('vmeter', 52, 14, { id: 'vm4', rot: 1 }); w(52, 12, 52, 10, 48, 10); w(52, 16, 52, 18, 48, 18);
      // Förkopplingsmotstånd 220 Ω vid 5 V, och fotoresistorn
      c('vdc', 60, 14, { label: 'V5', props: { V: 5 } }); c('gnd', 60, 18); w(60, 16, 60, 18);
      c('res', 64, 10, { label: 'R1', props: { R: 220 } }); w(60, 12, 60, 10, 62, 10);
      c('led', 68, 14, { rot: 1, label: 'D2' }); w(66, 10, 68, 10, 68, 12); w(68, 16, 68, 18, 60, 18);
      c('ldr', 74, 14, { id: 'ldr', rot: 1, label: 'LDR' }); w(68, 10, 74, 10, 74, 12); w(74, 16, 74, 18, 68, 18);
    },
    steps: [
      {
        title: 'Moment 1 – Ställ in aggregatet på 5 V',
        text: 'Placera ett spänningsaggregat [[vdc]] och jorda minuspolen med [[gnd]]. Ställ in <b>5 V</b> i inspektorn. Kontrollmät med en multimeter [[vmeter]]: röd sladd (<b>+</b>) till aggregatets plus, svart (<b>−</b>, COM) till jord.',
        hint: 'Panelmätaren på ett riktigt aggregat är bara en indikator – därför mäter vi med multimetern. Voltmeterns + sitter till vänster när den är vågrät.',
        check(q) {
          const s = sources(q).find((x) => x.c.type === 'vdc');
          if (!s) return false;
          if (!q.near(s.V, 5, 0.02)) return 'Ställ in aggregatets spänning på 5 V.';
          if (s.m !== 0) return 'Jorda aggregatets minuspol (nedre anslutningen).';
          if (!vmOn(q, s.p, 0)) return 'Koppla multimetern (voltmetern) mellan aggregatets plus och jord.';
          return true;
        },
        ok: 'Multimetern visar 5 V. Glöm inte: ställ alltid in multimetern för rätt storhet <i>innan</i> du mäter.',
      },
      {
        title: 'Uppgift 1.4.1 – Spänningsregulatorn LM317',
        text: 'Placera en [[ic:LM317]]. Stift 1 (<b>ADJ</b>) till jord, stift 3 (<b>IN</b>) till +5 V. Mät utspänningen på stift 2 (<b>OUT</b>) med en voltmeter mot jord. Vilken spänning ger regulatorn?',
        hint: 'IN sitter till vänster, OUT till höger och ADJ under kretsen. Dra en tråd från aggregatets plus till IN.',
        check(q) {
          const u = q.ic('LM317');
          if (!u) return false;
          if (!(q.v(q.n(u, 'IN')) > 4.5)) return 'Koppla IN (stift 3) till +5 V.';
          if (!q.gnd(u, 'ADJ')) return 'Koppla ADJ (stift 1) till jord.';
          if (!vmOn(q, q.n(u, 'OUT'), 0)) return 'Mät utspänningen: voltmeter mellan OUT (stift 2) och jord.';
          return true;
        },
        ok: 'Utspänningen är <b>1.25 V</b>. LM317 håller alltid 1.25 V mellan OUT och ADJ – med ADJ jordad blir det precis 1.25 V. I lab 7 lägger ni till två motstånd och får 2.56 V.',
      },
      {
        title: 'Moment 2 – Koppla kretsen med kanthaltråd',
        text: 'Bygg kretsen i figur 2-1 med ett nytt aggregat: + → amperemeter [[ameter]] → kanthaltråd → tillbaka till −. Kanthaltråden är en resistor [[res]] på <b>4.7 Ω</b> (ca 0.5 m tråd). Koppla en voltmeter över tråden.',
        hint: 'Amperemetern ska sitta <i>i serie</i> – strömmen ska gå genom den. Kopplar man den direkt över aggregatet blir det en kortslutning.',
        check(q) {
          const loads = q.all('res').filter((r) => r.props.R >= 1 && r.props.R <= 30);
          if (!loads.length) return q.one('ameter') ? 'Lägg till kanthaltråden: en resistor på 4.7 Ω.' : false;
          const k = seriesLoad(q, loads);
          if (!k) return 'Koppla aggregat, amperemeter och tråd i en sluten slinga: + → amperemeter → tråd → −.';
          if (!vmOn(q, k.top, k.bot)) return 'Koppla voltmetern över tråden (parallellt med den).';
          return true;
        },
        ok: 'Strömmen går genom amperemetern och tråden; voltmetern mäter spänningen över tråden.',
      },
      {
        title: 'Uppgift 2.1.1 – Strömmen 0.5 A',
        text: 'Öka aggregatets spänning tills amperemetern visar <b>0.5 A</b>. Notera spänningen. Beräkna effekten <i>P = U·I</i> och energin under 1 s, <i>E = P·t</i>.',
        hint: 'Med R = 4.7 Ω behövs U = R·I ≈ 2.35 V.',
        act: (H) => { H.get('v2').props.V = 2.35; },
        check(q) {
          const k = seriesLoad(q, q.all('res').filter((r) => r.props.R >= 1 && r.props.R <= 30));
          if (!k) return 'Kretsen med kanthaltråden behövs fortfarande.';
          const I = Math.abs(q.I(k.am));
          if (Math.abs(I - 0.5) > 0.015) return `Amperemetern visar ${mA(I)} – justera spänningen tills den visar 0.5 A.`;
          return true;
        },
        ok: 'Vid 0.5 A ligger ca 2.35 V över tråden: P = 2.35 V · 0.5 A ≈ 1.2 W, och på 1 s omvandlas E ≈ 1.2 J till värme.',
      },
      {
        title: 'Uppgift 2.1.3 – Mätserie i datatabellen',
        text: 'Mät strömmen vid spänningar från 0.5 till 5 V. Öppna <b>Data table</b>, lägg till amperemeterns ström och voltmeterns spänning som kolumner (högerklicka på mätaren → <i>Add … to data table</i>) och spela in minst <b>6 rader</b> med olika spänningar (<b>Record</b>, eller <b>Sweep…</b> på aggregatet). Rita I och R = U/I mot U.',
        hint: 'Sweep… stegar en komponents värde och spelar in en rad per steg – välj aggregatet och 0.5–5 V.',
        act: (H) => {
          const am = H.get('am2'), vm = H.get('vm2');
          H.doc.table = { cols: [{ src: { kind: 'comp', id: vm.id, q: 'v' } }, { src: { kind: 'comp', id: am.id, q: 'i' } }], rows: [0.5, 1, 2, 3, 4, 5].map((u) => [u, u / 4.7]), plot: { x: 0, y: [1] } };
        },
        check(q) {
          const k = seriesLoad(q, q.all('res').filter((r) => r.props.R >= 1 && r.props.R <= 30));
          if (!k) return 'Kretsen med kanthaltråden behövs fortfarande.';
          const vm = vmOn(q, k.top, k.bot);
          const iu = vm ? compCol(q, vm, 'v') : -1, ii = compCol(q, k.am, 'i');
          if (iu < 0 || ii < 0) return 'Lägg till voltmeterns spänning och amperemeterns ström som kolumner i datatabellen.';
          const us = new Set(colVals(q, iu).filter((u) => u > 0.3 && u < 5.3).map((u) => u.toFixed(1)));
          if (us.size < 6) return `Tabellen har ${us.size} olika spänningar mellan 0.5 och 5 V – spela in minst 6.`;
          return true;
        },
        ok: 'Strömmen ökar linjärt med spänningen och R = U/I är konstant: kanthal är gjort för att ha nästan samma resistans även när det blir varmt. (Mätningen på motorn i uppgift 2.2 gör ni i labbet – motorn kan inte simuleras.)',
      },
      {
        title: 'Uppgift 2.3.1 – Halogenlampan',
        text: 'Bygg samma krets med en lampa [[lamp]] i stället för tråden. Ställ in lampan i inspektorn: <b>Model = Filament</b>, <b>Hot resistance 7.2 Ω</b>, <b>Rated power 20 W</b>, <b>Cold resistance 0.7 Ω</b>. Mät vid låg och hög spänning (t.ex. 0.5 V och 4.5 V) och jämför R = U/I.',
        hint: 'Inspektorn visar lampans resistans direkt under mätvärdena.',
        act: [(H) => { H.get('v3').props.V = 0.5; }, (H) => { H.get('v3').props.V = 4.5; }],
        check(q, mem) {
          const lamps = q.all('lamp');
          if (!lamps.length) return false;
          if (!lamps.some((l) => l.props.model === 'filament')) return 'Välj Model = Filament för lampan, så att den värms upp.';
          const k = seriesLoad(q, lamps.filter((l) => l.props.model === 'filament'));
          if (!k) return 'Koppla aggregat, amperemeter och lampa i en sluten slinga.';
          if (!vmOn(q, k.top, k.bot)) return 'Koppla en voltmeter över lampan.';
          const V = Math.abs(q.v(k.top) - q.v(k.bot)), I = Math.abs(q.I(k.am));
          if (I > 1e-3) { track(mem, 'u', V); track(mem, 'r', V / I); }
          if (!mem.u || mem.u.hi - mem.u.lo < 2) return 'Mät vid både låg och hög spänning – ändra aggregatets spänning med minst 2 V.';
          if (mem.r.hi < 1.5 * mem.r.lo) return 'Vänta tills lampan har hunnit bli varm (eller kall) efter varje ändring.';
          return true;
        },
        ok: 'Lampans resistans ökar kraftigt med spänningen: glödtråden (volfram) blir varm och får högre resistans. Kall har lampan låg resistans – därför är strömmen störst precis när den tänds.',
      },
      {
        title: 'Uppgift 3.1.2 – Lysdiodens IV-kurva',
        text: 'Koppla en lysdiod [[led]] direkt till ett aggregat med amperemeter i serie och voltmeter över dioden – anoden (triangeln) mot plus. Öka spänningen sakta från 0 V och spela in en rad var ~2 mA upp till <b>20 mA</b> (minst 6 rader med lysdiodens spänning och ström).',
        hint: 'Strömmen ökar väldigt snabbt när spänningen passerar ca 1.8 V – ta små steg (0.02 V). Över 50 mA går en riktig lysdiod sönder.',
        act: (H) => {
          const am = H.get('am4'), vm = H.get('vm4');
          H.doc.table = { cols: [{ src: { kind: 'comp', id: vm.id, q: 'v' } }, { src: { kind: 'comp', id: am.id, q: 'i' } }], rows: [[0, 0], [1.6, 0.0004], [1.75, 0.002], [1.85, 0.006], [1.9, 0.01], [1.95, 0.015], [1.98, 0.02]], plot: { x: 0, y: [1] } };
        },
        check(q) {
          const leds = q.all('led');
          if (!leds.length) return false;
          const k = seriesLoad(q, leds);
          if (!k) return 'Koppla aggregat, amperemeter och lysdiod i en sluten slinga.';
          if (q.n(k.load, 'A') !== k.top && q.n(k.load, 'K') === k.top) { /* fine either way of the ammeter */ }
          const vm = vmOn(q, k.top, k.bot);
          if (!vm) return 'Koppla en voltmeter över lysdioden.';
          const iu = compCol(q, vm, 'v'), ii = compCol(q, k.am, 'i');
          if (iu < 0 || ii < 0) return 'Lägg till lysdiodens spänning (voltmetern) och ström (amperemetern) som kolumner i datatabellen.';
          const I = colVals(q, ii).map(Math.abs);
          if (I.length < 6) return `Tabellen har ${I.length} rader – spela in minst 6.`;
          if (Math.max(...I) < 0.015) return 'Fortsätt upp till ca 20 mA.';
          if (Math.min(...I) > 0.003) return 'Ta med några punkter med liten ström (under 2 mA), gärna 0 V / 0 mA.';
          return true;
        },
        ok: 'Under ca 1.6 V går nästan ingen ström. Sedan ökar strömmen exponentiellt – en liten ökning av spänningen ger mycket mer ström. Därför styr man en lysdiod med ström, inte med spänning.',
      },
      {
        title: 'Uppgift 3.1.3–3.1.4 – Förkopplingsmotstånd',
        text: 'Välj en ström där lysdioden lyser lagom, t.ex. 15 mA, och läs av U<sub>LED</sub> i tabellen. Beräkna <i>R = (5 V − U<sub>LED</sub>) / I</i>, välj närmaste E12-värde och koppla lysdiod och resistor i serie till ett <b>5 V</b>-aggregat.',
        hint: 'Med U<sub>LED</sub> ≈ 1.95 V och I = 15 mA blir R ≈ 203 Ω → 220 Ω i E12-serien.',
        check(q) {
          const s5 = sources(q).filter((s) => q.near(s.V, 5, 0.03));
          for (const led of q.all('led')) {
            const r = q.all('res').find((x) => x.props.R >= 47 && x.props.R <= 1000 && (q.touches(x, q.n(led, 'A')) || q.touches(x, q.n(led, 'K'))));
            if (!r) continue;
            const I = q.I(led);
            if (!s5.length) return 'Matningen ska vara 5 V.';
            if (I < 0.005) return `Lysdioden får bara ${mA(I)} – kontrollera att den sitter åt rätt håll och att slingan är sluten till 5 V.`;
            if (I > 0.025) return `Strömmen är ${mA(I)} – för stor. Välj ett större motstånd.`;
            return true;
          }
          return q.all('led').length > 1 ? 'Koppla en resistor i serie med en lysdiod till 5 V.' : false;
        },
        ok: 'Strömmen hamnar nära den du valde. Den blir inte exakt densamma eftersom E12-värdet avviker från det beräknade och U<sub>LED</sub> ändras lite med strömmen.',
      },
      {
        title: 'Moment 4 – Fotoresistorn',
        text: 'Placera en fotoresistor [[ldr]]. Simulatorn har ingen ohmmeter – markera den och läs av <b>Resistance</b> i inspektorn. Dra <b>Illuminance</b> till mörker (under 5 lx, som tummen över) och till starkt ljus (över 300 lx).',
        hint: 'En ohmmeter skickar en liten känd ström genom komponenten och mäter spänningen. Koppla bort övriga kretsar när du mäter resistans i labbet!',
        act: [(H) => { H.get('ldr').props.lux = 1; }, (H) => { H.get('ldr').props.lux = 1000; }],
        check(q, mem) {
          const ls = q.all('ldr');
          if (!ls.length) return false;
          for (const l of ls) track(mem, 'lux' + l.id, l.props.lux);
          const ok = ls.some((l) => mem['lux' + l.id].lo <= 5 && mem['lux' + l.id].hi >= 300);
          return ok || 'Ändra belysningen både till under 5 lx och över 300 lx och se hur resistansen ändras.';
        },
        ok: 'I mörker är resistansen hög (tiotals–hundratals kΩ), i ljus låg (under 1 kΩ). Fotoresistorer används t.ex. i skymningsreläer, gatlyktor och ljusmätare.',
      },
    ],
  };

  /* ================= Lab 2, del 1 ================= */
  /** Two 5 V sources in series: returns {lo, hi, mid (V6), top (V1)} or a message. */
  function seriesSources(q) {
    const vs = sources(q).filter((s) => s.c.type === 'vdc');
    if (vs.length < 2) return vs.length ? 'Placera ett andra aggregat.' : false;
    if (!vs.every((s) => q.near(s.V, 5, 0.03))) return 'Ställ in båda aggregaten på 5 V.';
    for (const lo of vs) for (const hi of vs) {
      if (lo !== hi && lo.m === 0 && hi.m === lo.p) return { lo, hi, mid: lo.p, top: hi.p };
    }
    return 'Seriekoppla aggregaten: det nedre aggregatets − till jord och dess + till det övre aggregatets −.';
  }
  const lab2a = {
    id: 'lab2a', theme: 'labs', level: L1, title: 'Lab 2 (del 1) – Seriella och parallella kretsar',
    summary: 'Potential och spänning, Kirchhoffs lagar och ersättningsresistans i serie- och parallellkopplingar.',
    settings: { speed: 0.01, tdiv: 1e-3 },
    solution(c, w) {
      // Moment 1: seriekopplade aggregat, fyra 10 kΩ, prober, referens V6 och amperemeter
      c('vdc', 0, 0, { label: 'V1', props: { V: 5 } }); c('vdc', 0, 6, { label: 'V2', props: { V: 5 } }); w(0, 2, 0, 4); c('gnd', 0, 10); w(0, 8, 0, 10);
      w(0, -2, 0, -4, 8, -4, 8, -2);
      [0, 4, 8, 12].forEach((y, i) => c('res', 8, y, { rot: 1, label: 'R' + (i + 1), props: { R: 10000 } }));
      c('ameter', 8, 16, { rot: 1 }); c('gnd', 8, 18);
      [2, 6, 10].forEach((y) => c('probe', 8, y));
      c('vmeter', -4, 0, { rot: 1 }); w(-4, -2, -4, -4, 0, -4); w(-4, 2, 0, 2);
      // Moment 2: parallellkoppling med tre amperemetrar
      c('vdc', 20, 6, { label: 'V3', props: { V: 5 } }); c('gnd', 20, 10); w(20, 8, 20, 10);
      w(20, 4, 20, 0, 22, 0); c('ameter', 24, 0); w(26, 0, 38, 0);
      c('ameter', 30, 2, { rot: 1 }); c('res', 30, 6, { rot: 1, label: 'R5', props: { R: 10000 } }); c('res', 30, 10, { rot: 1, label: 'R6', props: { R: 10000 } }); c('gnd', 30, 12);
      c('ameter', 38, 2, { rot: 1 }); c('res', 38, 6, { rot: 1, label: 'R7', props: { R: 10000 } }); c('gnd', 38, 8);
      // Uppgift 2.3: två parallella 10 kΩ = 5 kΩ
      c('vdc', 50, 6, { label: 'V4', props: { V: 5 } }); w(50, 4, 50, 2, 60, 2, 60, 4); w(56, 2, 56, 4);
      c('res', 56, 6, { rot: 1, label: 'R8', props: { R: 10000 } }); c('res', 60, 6, { rot: 1, label: 'R9', props: { R: 10000 } });
      w(50, 8, 50, 10, 60, 10, 60, 8); w(56, 8, 56, 10); c('gnd', 50, 10);
    },
    steps: [
      {
        title: 'Moment 1 – Seriekoppla två aggregat',
        text: 'Placera två aggregat [[vdc]], båda på <b>5 V</b>. Seriekoppla dem som i figur 1-2: det nedre aggregatets − till jord [[gnd]] och dess + till det övre aggregatets −. Överst får du då 10 V.',
        hint: 'Punkten mellan aggregaten är V6 i labbens figur.',
        check(q) { const r = seriesSources(q); return typeof r === 'object' ? true : r; },
        ok: 'Spänningarna adderas: 5 V + 5 V = 10 V mellan översta plus och jord.',
      },
      {
        title: 'Figur 1-2 – Fyra resistorer i serie',
        text: 'Koppla fyra resistorer [[res]] på <b>10 kΩ</b> i serie från översta plus (V1) ned till jord (V5).',
        hint: 'Rotera resistorerna med <kbd>R</kbd> så att de står lodrätt. Två ben som möts i samma punkt är ihopkopplade.',
        check(q) {
          const s = seriesSources(q);
          if (typeof s !== 'object') return s;
          const ch = chain(q, s.top);
          if (!ch.ok) return ch.res.length ? `Kedjan bryts efter ${ch.res.length} resistor(er) – varje mellanpunkt ska bara ha två resistorer.` : 'Koppla den första resistorn till översta plus (10 V).';
          if (ch.res.length !== 4) return `Kedjan har ${ch.res.length} resistorer – den ska ha fyra.`;
          if (!ch.res.every((r) => r.props.R >= 9000 && r.props.R <= 13000)) return 'Använd 10 kΩ (eller 12 kΩ) i alla fyra.';
          return true;
        },
        ok: 'Samma ström går genom alla fyra resistorer, och spänningen delas lika mellan dem.',
      },
      {
        title: 'Uppgift 1.1.1–1.1.3 – Mät potentialerna',
        text: 'Mät potentialen i punkterna V2, V3 och V4 (mellan resistorerna) mot jord – med prober [[probe]] eller voltmetrar. Hur stort är spänningsfallet över varje resistor? Stämmer Kirchhoffs spänningslag?',
        hint: 'En prob visar potentialen mot jord i inspektorn och i oscilloskopet.',
        check(q) {
          const s = seriesSources(q);
          if (typeof s !== 'object') return s;
          const ch = chain(q, s.top);
          if (!ch.ok || ch.res.length !== 4) return 'Kedjan med fyra resistorer behövs.';
          const miss = ch.nodes.filter((ns) => !ns.some((n) => q.probed(n))).length;
          return miss ? `${miss} av de tre mellanpunkterna saknar prob eller voltmeter.` : true;
        },
        ok: 'V1 = 10 V, V2 = 7.5 V, V3 = 5 V, V4 = 2.5 V, V5 = 0 V. Över varje resistor ligger 2.5 V, och summan av spänningsfallen är lika med källans 10 V – Kirchhoffs spänningslag.',
      },
      {
        title: 'Uppgift 1.1.5 – Byt referens till V6',
        text: 'Koppla en voltmeter [[vmeter]] med <b>−</b> (COM) i <b>V6</b>, punkten mellan aggregaten, och <b>+</b> i någon punkt i kedjan. Vad visar den nu, och varför?',
        hint: 'Prova flera punkter genom att flytta +-sladden.',
        check(q) {
          const s = seriesSources(q);
          if (typeof s !== 'object') return s;
          const ch = chain(q, s.top);
          const pts = [s.top, ...ch.nodes.flat()];
          const vm = q.all('vmeter').find((m) => q.n(m, '−') === s.mid && pts.includes(q.n(m, '+')));
          return vm ? true : 'Koppla voltmeterns − till V6 (mellan aggregaten) och + till en punkt i kedjan.';
        },
        ok: 'Potentialerna mäts nu mot V6 = 5 V: V1 blir +5 V och V4 −2.5 V. Spänningen mellan två punkter är densamma – bara nollpunkten har flyttats.',
      },
      {
        title: 'Uppgift 1.2.1–1.2.2 – Strömmen i kretsen',
        text: 'Beräkna strömmen <i>I = U / (R1 + R2 + R3 + R4)</i>. Kontrollera genom att sätta in en amperemeter [[ameter]] någonstans i kedjan.',
        hint: 'Bryt kedjan där amperemetern ska sitta: strömmen måste gå genom mätaren.',
        check(q) {
          const s = seriesSources(q);
          if (typeof s !== 'object') return s;
          const ch = chain(q, s.top);
          if (!ch.ok || ch.res.length !== 4) return 'Kedjan med fyra resistorer behövs.';
          if (!ch.ams.length) return 'Sätt in en amperemeter i serie i kedjan.';
          const want = q.v(s.top) / ch.res.reduce((a, r) => a + r.props.R, 0), I = Math.abs(q.I(ch.ams[0]));
          return q.near(I, want, 0.05) || `Amperemetern visar ${mA(I)}, väntat ${mA(want)}.`;
        },
        ok: 'I = 10 V / 40 kΩ = 0.25 mA – samma ström överallt i en seriekrets. Ersättningsresistansen är summan: 40 kΩ (finns inte i E12-serien – men kan byggas av flera resistorer).',
      },
      {
        title: 'Moment 2 – Parallellkoppling och Kirchhoffs strömlag',
        text: 'Bygg figur 2-1 med ett <b>5 V</b>-aggregat: en gren med två 10 kΩ i serie och en gren med en 10 kΩ, båda över aggregatet. Mät som i figur 2-2 totalströmmen och strömmen i varje gren – i simulatorn kan du använda tre amperemetrar samtidigt.',
        hint: 'Totalströmmens amperemeter sitter före förgreningen, grenarnas amperemetrar efter.',
        check(q) {
          const am = q.all('ameter').map((a) => ({ a, I: Math.abs(q.I(a)), n: q.ends(a) })).filter((x) => x.I > 2e-5);
          if (am.length < 3) return am.length ? `Mät totalströmmen och strömmen i båda grenarna – ${am.length} amperemeter(s) har ström.` : false;
          for (const t of am) for (const b1 of am) for (const b2 of am) {
            if (t === b1 || t === b2 || b1 === b2 || b1.I > b2.I) continue;
            const share = (x, y) => x.n.some((k) => y.n.includes(k));
            if (share(t, b1) && share(t, b2) && q.near(t.I, b1.I + b2.I, 0.03) && b2.I > 1.3 * b1.I) return true;
          }
          return 'Totalströmmen ska vara summan av grenströmmarna – mät totalen före förgreningen och en amperemeter i varje gren.';
        },
        ok: 'I<sub>tot</sub> = 0.75 mA = 0.25 mA + 0.5 mA: strömmen som går in i en förgrening är lika med strömmen som går ut – Kirchhoffs strömlag. Spänningen är densamma (5 V) över båda grenarna.',
      },
      {
        title: 'Uppgift 2.3.1 – Ersättningsresistans 5 kΩ',
        text: 'Två parallella resistorer ska tillsammans bli <b>5 kΩ</b>: <i>1/R = 1/R1 + 1/R2</i>. Koppla upp dem över ett aggregat.',
        hint: 'Enklast: två lika stora resistorer parallellt ger halva värdet.',
        check(q) {
          const rs = q.all('res');
          for (const a of rs) for (const b of rs) {
            if (a === b || !q.across(b, ...q.ends(a))) continue;
            const R = (a.props.R * b.props.R) / (a.props.R + b.props.R);
            if (Math.abs(q.v(q.n(a, 0)) - q.v(q.n(a, 1))) < 1) return 'Koppla de parallella resistorerna över ett aggregat.';
            return q.near(R, 5000, 0.03) || `Ersättningsresistansen är ${U.fmt(R, 'Ω', 3)} – den ska bli 5 kΩ.`;
          }
          return false;
        },
        ok: '10 kΩ ∥ 10 kΩ = 5 kΩ. Närmaste E12-värden är 4.7 kΩ och 5.6 kΩ – 4.7 kΩ om strömmen får bli lite större, 5.6 kΩ om den inte får överskridas.',
      },
    ],
  };

  /* ================= Lab 2, del 2 ================= */
  const lab2b = {
    id: 'lab2b', theme: 'labs', level: L1, title: 'Lab 2 (del 2) – Spänningsdelning, pull-down och pull-up',
    summary: 'Spänningsdelare, potentiometer, ljusmätning med fotoresistor och definierade logiknivåer med pull-down och pull-up.',
    settings: { speed: 0.01, tdiv: 1e-3 },
    solution(c, w) {
      // Uppgift 3.2.2: 10 V → 3.333 V
      c('vdc', 0, 4, { label: 'V1', props: { V: 10 } }); c('gnd', 0, 6); w(0, 2, 0, 0, 6, 0);
      c('res', 6, 2, { rot: 1, label: 'R1', props: { R: 20000 } }); c('res', 6, 6, { rot: 1, label: 'R2', props: { R: 10000 } }); c('gnd', 6, 8); c('probe', 6, 4);
      // Uppgift 3.3: potentiometer som spänningsdelare
      c('vdc', 20, 4, { label: 'V2', props: { V: 5 } }); c('gnd', 20, 6); w(20, 2, 20, 0, 26, 0, 26, 2);
      c('pot', 26, 4, { id: 'pot', rot: 1, label: 'RV1' }); c('gnd', 26, 6); w(28, 4, 30, 4); c('probe', 30, 4);
      // Figur 3-6: ljusmätning
      c('vdc', 40, 4, { label: 'V3', props: { V: 10 } }); c('gnd', 40, 6); w(40, 2, 40, 0, 46, 0);
      c('ldr', 46, 2, { id: 'ldr', rot: 1, label: 'R1' }); c('res', 46, 6, { rot: 1, label: 'R2', props: { R: 10000 } }); c('gnd', 46, 8); w(46, 4, 48, 4); c('probe', 48, 4);
      // Figur 4-1: pull-down
      c('vdc', 60, 4, { label: 'V4', props: { V: 5 } }); c('gnd', 60, 6); w(60, 2, 60, -2, 66, -2, 66, 0);
      c('button', 66, 2, { id: 'b1', rot: 1, label: 'S1' }); c('res', 66, 6, { rot: 1, label: 'R1', props: { R: 10000 } }); c('gnd', 66, 8);
      c('led', 70, 4, { label: 'D1' }); w(66, 4, 68, 4); c('probe', 68, 4); c('res', 72, 6, { rot: 1, label: 'R2', props: { R: 330 } }); c('gnd', 72, 8);
      // Pull-up
      c('vdc', 80, 4, { label: 'V5', props: { V: 5 } }); c('gnd', 80, 6); w(80, 2, 80, -2, 92, -2, 92, 0); w(86, -2, 86, 0);
      c('res', 86, 2, { rot: 1, label: 'R3', props: { R: 10000 } }); c('button', 86, 6, { id: 'b2', rot: 1, label: 'S2' }); c('gnd', 86, 8);
      c('res', 92, 2, { rot: 1, label: 'R4', props: { R: 330 } }); c('led', 92, 6, { rot: 1, label: 'D2' }); w(92, 8, 92, 10, 84, 10, 84, 4, 86, 4); c('probe', 84, 4);
    },
    steps: [
      {
        title: 'Uppgift 3.2.2 – Spänningsdelare 10 V → 3.333 V',
        text: 'Ställ in ett aggregat [[vdc]] på <b>10 V</b>. Bygg en spänningsdelare med två resistorer så att mittpunkten får <b>3.333 V</b> (figur 3-2) och mät den med en prob [[probe]] eller voltmeter.',
        hint: 'V<sub>ut</sub> = V<sub>in</sub> · R2 / (R1 + R2). 3.333 V är en tredjedel av 10 V – alltså ska R1 vara dubbelt så stor som R2.',
        check(q) {
          for (const s of sources(q).filter((x) => q.near(x.V, 10, 0.02))) {
            for (const r1 of q.all('res').filter((r) => q.touches(r, s.p))) {
              const mid = q.other(r1, s.p);
              const r2 = q.all('res').find((r) => r !== r1 && q.across(r, mid, 0));
              if (!r2) continue;
              if (!q.probed(mid)) return 'Mät mittpunkten med en prob eller voltmeter.';
              return atV(q, mid, 3.333, 0.02) || `Mittpunkten ligger på ${fmtV(q.v(mid))} – välj R1 = 2·R2.`;
            }
          }
          return q.one('res') ? 'Koppla R1 från 10 V till mittpunkten och R2 från mittpunkten till jord.' : false;
        },
        ok: 'R1 = 20 kΩ och R2 = 10 kΩ (eller 10 kΩ + 10 kΩ i serie och 10 kΩ) ger 10 V · 10 / 30 = 3.333 V. För 5 V väljer man R1 = R2.',
      },
      {
        title: 'Uppgift 3.3.1–3.3.3 – Potentiometern som spänningsdelare',
        text: 'Koppla en potentiometer [[pot]] mellan <b>5 V</b> och jord (figur 3-3/3-4) och mät mittbenet (släparen) med en prob. Dra <b>Wiper position</b> i inspektorn och se hur spänningen ändras. Spelar det någon roll vilket ytterben som går till 5 V?',
        hint: 'Släparen (W) är benet i mitten. R1 och R2 i spänningsdelaren är de två delarna av potentiometerns bana.',
        act: [(H) => { H.get('pot').props.pos = 20; }, (H) => { H.get('pot').props.pos = 80; }],
        check(q, mem) {
          for (const p of q.all('pot')) {
            const a = q.n(p, 'A'), b = q.n(p, 'B'), wpr = q.n(p, 'W');
            const ends = (a === 0 && atV(q, b, 5)) || (b === 0 && atV(q, a, 5));
            if (!ends) continue;
            if (!q.probed(wpr)) return 'Mät släparens (mittbenets) potential med en prob eller voltmeter.';
            track(mem, 'w' + p.id, q.v(wpr));
            const m = mem['w' + p.id];
            return m.hi - m.lo > 1 || 'Ändra potentiometerns läge (Wiper position) och se hur spänningen ändras.';
          }
          return q.one('pot') ? 'Koppla potentiometerns ytterben till 5 V respektive jord.' : false;
        },
        ok: 'Byter man plats på 5 V och jord vänds riktningen: samma läge ger 5 V − V<sub>ut</sub>. Med R1 + R2 = 10 kΩ ger t.ex. 2 V: R2 = 4 kΩ, R1 = 6 kΩ. (Prova gärna figur 3-5 också: lysdiod, 330 Ω och potentiometern som variabel resistor.)',
      },
      {
        title: 'Uppgift 3.3.6–3.3.7 – Ljusmätning med fotoresistor',
        text: 'Bygg figur 3-6: <b>10 V</b> → fotoresistor [[ldr]] (R1) → V<sub>ut</sub> → 10 kΩ (R2) → jord. Mät V<sub>ut</sub> och ändra fotoresistorns belysning från mörker (1 lx) till starkt ljus (1000 lx).',
        hint: 'Mer ljus → lägre resistans i R1 → högre V<sub>ut</sub>.',
        act: [(H) => { H.get('ldr').props.lux = 1; }, (H) => { H.get('ldr').props.lux = 1000; }],
        check(q, mem) {
          for (const l of q.all('ldr')) {
            const [a, b] = q.ends(l);
            const top = atV(q, a, 10, 0.02) ? a : atV(q, b, 10, 0.02) ? b : null;
            if (top == null) continue;
            const out = q.other(l, top);
            if (!q.all('res').some((r) => q.across(r, out, 0))) return 'Koppla R2 (10 kΩ) från V<sub>ut</sub> till jord.';
            if (!q.probed(out)) return 'Mät V<sub>ut</sub> med en prob eller voltmeter.';
            track(mem, 'o' + l.id, q.v(out));
            const m = mem['o' + l.id];
            return (m.lo < 4 && m.hi > 7) || 'Ändra belysningen (Illuminance) från mörker till starkt ljus.';
          }
          return q.one('ldr') ? 'Koppla fotoresistorn från 10 V till V<sub>ut</sub>.' : false;
        },
        ok: 'I ljus ligger V<sub>ut</sub> nära 10 V, i mörker långt lägre. R2 behövs för att få en spänningsdelning – och för att inte kortsluta källan när fotoresistorn har låg resistans i starkt ljus.',
      },
      {
        title: 'Uppgift 4.1.1–4.1.3 – Pull-down',
        text: 'Bygg figur 4-1: <b>5 V</b> → tryckknapp [[button]] → V1. Från V1: en lysdiod med 330 Ω till jord, och ett <b>pull-down</b>-motstånd på 10 kΩ till jord. Mät V1 med en prob och tryck på knappen (håll ned musknappen på den).',
        hint: 'Utan pull-down-motståndet "flyter" V1 när knappen är släppt – potentialen är odefinierad.',
        act: [(H) => { H.get('b1').state = true; }, (H) => { H.get('b1').state = false; }],
        check(q, mem) {
          for (const b of q.all('button', 'switch')) {
            const [x, y] = q.ends(b), sup = sources(q).filter((s) => q.near(s.V, 5, 0.03)).map((s) => s.p);
            const v1 = sup.includes(x) ? y : sup.includes(y) ? x : null;
            if (v1 == null) continue;
            if (!q.all('res').some((r) => r.props.R >= 1000 && q.across(r, v1, 0))) return 'Koppla ett pull-down-motstånd (10 kΩ) från V1 till jord.';
            if (!q.all('led').some((d) => q.n(d, 'A') === v1)) return 'Koppla lysdioden (med 330 Ω) från V1 till jord – anoden mot V1.';
            if (!q.probed(v1)) return 'Mät V1 med en prob.';
            track(mem, 'v' + b.id, q.v(v1));
            const m = mem['v' + b.id];
            return (m.hi > 4.5 && m.lo < 0.5) || 'Tryck på knappen och släpp den – V1 ska växla mellan 5 V och 0 V.';
          }
          return q.one('button', 'switch') ? 'Koppla knappen mellan 5 V och V1.' : false;
        },
        ok: 'Med pull-down är V1 en tydlig logisk nolla (0 V) när knappen är släppt och en etta (5 V) när den är nedtryckt. Motståndet behövs: att koppla V1 direkt till jord skulle kortsluta 5 V när man trycker.',
      },
      {
        title: 'Uppgift 4.2.1–4.2.2 – Pull-up',
        text: 'Bygg motsvarande pull-up-krets: V1 dras upp mot 5 V med 10 kΩ och knappen drar ned V1 till jord. Lysdioden (med 330 Ω) ska lysa bara när knappen är nedtryckt.',
        hint: 'Koppla lysdioden från 5 V (via 330 Ω) till V1 – anoden mot 5 V. När V1 är 0 V går ström genom den.',
        act: [(H) => { H.get('b2').state = true; }, (H) => { H.get('b2').state = false; }],
        check(q, mem) {
          for (const b of q.all('button', 'switch')) {
            const [x, y] = q.ends(b);
            const v1 = x === 0 ? y : y === 0 ? x : null;
            if (v1 == null) continue;
            if (!q.all('res').some((r) => r.props.R >= 1000 && q.touches(r, v1) && atV(q, q.other(r, v1), 5, 0.03))) return 'Koppla ett pull-up-motstånd (10 kΩ) från V1 till 5 V.';
            const led = q.all('led').find((d) => q.n(d, 'K') === v1 || q.all('res').some((r) => q.touches(r, v1) && q.touches(r, q.n(d, 'K'))));
            if (!led) return 'Koppla lysdioden (med 330 Ω) mellan 5 V och V1 – katoden mot V1.';
            if (!q.probed(v1)) return 'Mät V1 med en prob.';
            const v = q.v(v1), lit = q.lit(led);
            if (v > 4.5 && !lit) mem.up = true;
            if (v < 0.5 && lit) mem.down = true;
            return (mem.up && mem.down) || 'Tryck på knappen och släpp den – lysdioden ska bara lysa när knappen är nedtryckt.';
          }
          return false;
        },
        ok: 'Pull-up: V1 är 1 (5 V) när knappen är släppt och 0 när den trycks ned – inverterat jämfört med pull-down. Mikrokontrollers har ofta inbyggda pull-up-motstånd.',
      },
    ],
  };


  /* ================= Lab 3 ================= */
  /** Node a table column measures (probe, or voltmeter with − at ground), or null. */
  function colNode(q, src) {
    if (!src || src.kind !== 'comp' || src.q !== 'v') return null;
    const c = q.doc.comps.find((x) => x.id === src.id);
    if (!c) return null;
    if (c.type === 'probe') return q.n(c, 0);
    if (c.type === 'vmeter' && q.n(c, '−') === 0) return q.n(c, '+');
    return null;
  }
  const nodeCol = (q, node) => (node == null || !q.doc.table ? -1 : q.doc.table.cols.findIndex((c) => colNode(q, c.src) === node));
  /** The two op-amps of every CA3240 as nodes {u, k, p (IN+), m (IN−), o (OUT), vp, vn}. */
  const halves = (q) => icOf(q, 'CA3240').flatMap((u) => [1, 2].map((k) => ({ u, k, p: q.n(u, `IN${k}+`), m: q.n(u, `IN${k}-`), o: q.n(u, `OUT${k}`), vp: q.n(u, 'V+'), vn: q.n(u, 'V-') })));
  /** Voltage dividers of resistors with R in [lo, hi]: {top, mid, r1, r2}, top at a supply voltage, r2 to ground. */
  function dividers(q, lo, hi) {
    const rs = q.all('res').filter((r) => r.props.R >= lo && r.props.R <= hi), out = [];
    for (const r2 of rs) {
      const mid = q.other(r2, 0);
      if (mid == null) continue;
      for (const r1 of rs) {
        if (r1 === r2 || !q.touches(r1, mid)) continue;
        const top = q.other(r1, mid);
        if (top != null && top !== 0 && sources(q).some((s) => s.p === top)) out.push({ top, mid, r1, r2 });
      }
    }
    return out;
  }
  const voltmeterAt = (q, node) => q.all('vmeter').find((m) => q.across(m, node, 0)) || null;
  /** Comparator check (Uppgift 4.1.x): Vin on IN+ (or IN− when swapped), a divider reference on the other input. */
  function comparator(q, mem, swapped) {
    const hs = halves(q);
    if (!hs.length) return false;
    for (const h of hs) {
      const vin = swapped ? h.m : h.p, ref = swapped ? h.p : h.m;
      const src = sources(q).find((s) => s.p === vin && s.m === 0);
      if (!src || vin === h.vp) continue;
      if (!dividers(q, 1000, 1e5).some((d) => d.mid === ref)) continue;
      if (!(q.v(h.vp) > 4) || h.vn !== 0) return 'Spänningsmata CA3240: V+ (stift 8) till +7 V och V− (stift 4) till jord.';
      if (!q.probed(h.o)) return 'Mät utgången med en voltmeter mot jord.';
      if (swapped && !q.probed(ref)) return 'Mät också referensspänningen med en voltmeter (Uppgift 4.1.5).';
      const k = 'h' + h.u.id + h.k, d = q.v(vin) - q.v(ref), out = q.v(h.o);
      const m = (mem[k] = mem[k] || {});
      if (d < -0.2) m.below = (out > 3) === swapped;
      if (d > 0.2) m.above = (out > 3) !== swapped;
      if (m.below && m.above) return true;
      return m.below ? 'Höj Vin till ca 5 V (över referensen).' : m.above ? 'Sänk Vin till nära 0 V (under referensen).' : 'Variera Vin: prova nära 0 V och ca 5 V.';
    }
    const sw = swapped ? 'referensen till IN1+ (stift 3) och Vin till IN1− (stift 2)' : 'referensen (mitt i spänningsdelaren R1/R2, 10 kΩ) till IN1− (stift 2) och Vin till IN1+ (stift 3)';
    return `Koppla ${sw}. Vin ska komma från ett eget aggregat med − till jord.`;
  }
  /** Protection circuit (Figur 3.1): follower whose IN+ comes through ~100 kΩ from the wiper of a pot between +10 V and −10 V. */
  function protection(q) {
    for (const h of halves(q)) {
      if (h.m !== h.o || h.p == null) continue;
      const r = q.all('res').find((x) => x.props.R >= 22e3 && x.props.R <= 1e6 && q.touches(x, h.p));
      if (!r) continue;
      const vin = q.other(r, h.p);
      const pot = q.all('pot').find((x) => q.n(x, 'W') === vin);
      if (!pot) continue;
      const a = q.v(q.n(pot, 'A')), b = q.v(q.n(pot, 'B'));
      return { h, r, pot, vin, ok: Math.min(a, b) < -8 && Math.max(a, b) > 8 };
    }
    return null;
  }
  /** Inverting amplifier (Figur 6.1): IN+ grounded, Rin from Vin to IN−, Rf from IN− to OUT. */
  function inverting(q) {
    for (const h of halves(q)) {
      if (h.p !== 0 || h.m == null || h.m === h.o) continue;
      const rf = q.all('res').find((r) => q.across(r, h.m, h.o));
      const ri = q.all('res').find((r) => r !== rf && q.touches(r, h.m) && q.other(r, h.m) !== h.o && q.other(r, h.m) !== 0);
      if (rf && ri) return { h, rf, ri, vin: q.other(ri, h.m) };
    }
    return null;
  }

  const lab3 = {
    id: 'lab3', theme: 'labs', level: L2, title: 'Lab 3 – Operationsförstärkaren',
    summary: 'Multimeterns inresistans, CA3240 som spänningsföljare, skyddskrets och komparator. Fördjupning: skymningsrelä och inverterande förstärkare.',
    settings: { speed: 0.01, tdiv: 1e-3 },
    solution(c, w) {
      const L = layout(c, w);
      L.supply(0, 0, '7V', 7, 'V1'); L.supply(0, 10, '12V', 12, 'V2');
      // Moment 1: 4.7 MΩ-delare med Fluke-voltmeter
      c('res', 10, 0, { rot: 1, label: 'R1', props: { R: 4.7e6 } }); c('res', 10, 4, { rot: 1, label: 'R2', props: { R: 4.7e6 } });
      L.tag(10, -4, '7V', 3); w(10, -2, 10, -4); c('gnd', 10, 8); w(10, 6, 10, 8);
      const vmA = c('vmeter', 16, 2, { id: 'vmA', props: { rin: '1e7' } }); w(10, 2, 14, 2); L.stub(vmA, '−', 'GND');
      // Moment 2: samma delare med CA3240 som spänningsföljare
      c('res', 30, 0, { rot: 1, label: 'R3', props: { R: 4.7e6 } }); c('res', 30, 4, { rot: 1, label: 'R4', props: { R: 4.7e6 } });
      L.tag(30, -4, '7V', 3); w(30, -2, 30, -4); c('gnd', 30, 8); w(30, 6, 30, 8); w(30, 2, 32, 2); L.tag(32, 2, 'MID');
      L.pins(c('ic', 46, 2, { label: 'U1', props: { ic: 'CA3240' } }), { 'IN1+': 'MID', 'IN1-': 'FOL', OUT1: 'FOL', 'V-': 'GND', 'V+': '12V' });
      L.pins(c('vmeter', 60, 12, { props: { rin: '1e7' } }), { '+': 'FOL', '−': 'GND' });
      // Moment 3: skyddskrets – 20 V med virtuell jord, potentiometer, 100 kΩ och follower
      L.pins(c('vdc', 70, 4, { label: 'V3', props: { V: 20 } }), { '+': 'P10', '−': 'M10' });
      L.pins(c('res', 78, 2, { rot: 1, label: 'R5', props: { R: 10000 } }), { 0: 'P10', 1: 'GND' });
      L.pins(c('res', 84, 2, { rot: 1, label: 'R6', props: { R: 10000 } }), { 0: 'GND', 1: 'M10' });
      L.pins(c('pot', 96, 4, { id: 'pot3', label: 'RV1' }), { A: 'M10', B: 'P10', W: 'VIN3' });
      L.pins(c('res', 98, 12, { label: 'R7', props: { R: 1e5 } }), { 0: 'VIN3', 1: 'IN3' });
      L.pins(c('vmeter', 98, 18, { id: 'vmVin', props: { rin: '1e7' } }), { '+': 'VIN3', '−': 'GND' });
      L.pins(c('vdc', 112, 14, { id: 'v4', label: 'V4', props: { V: 7 } }), { '+': 'SUP3', '−': 'GND' });
      L.pins(c('ic', 126, 2, { label: 'U2', props: { ic: 'CA3240' } }), { 'IN1+': 'IN3', 'IN1-': 'OUT3', OUT1: 'OUT3', 'V-': 'GND', 'V+': 'SUP3' });
      L.pins(c('vmeter', 126, 14, { id: 'vmOut', props: { rin: '1e7' } }), { '+': 'OUT3', '−': 'GND' });
      // Moment 4: komparator – halva 1 som i figur 4.1, halva 2 med ombytta ingångar
      L.pins(c('vdc', 0, 34, { id: 'vin4', label: 'Vin', props: { V: 1 } }), { '+': 'VIN4', '−': 'GND' });
      L.pins(c('vmeter', 8, 34), { '+': 'VIN4', '−': 'GND' });
      L.pins(c('res', 20, 30, { rot: 1, label: 'R8', props: { R: 10000 } }), { 0: '7V' });
      L.pins(c('res', 20, 34, { rot: 1, label: 'R9', props: { R: 10000 } }), { 1: 'GND' });
      w(20, 32, 22, 32); L.tag(22, 32, 'REF');
      L.pins(c('vmeter', 28, 40), { '+': 'REF', '−': 'GND' });
      L.pins(c('ic', 44, 32, { label: 'U3', props: { ic: 'CA3240' } }), { 'IN1+': 'VIN4', 'IN1-': 'REF', OUT1: 'CMP1', 'V-': 'GND', 'V+': '7V', 'IN2+': 'REF', 'IN2-': 'VIN4', OUT2: 'CMP2' });
      L.pins(c('vmeter', 42, 44), { '+': 'CMP1', '−': 'GND' });
      L.pins(c('vmeter', 54, 44), { '+': 'CMP2', '−': 'GND' });
      // Moment 7: skymningsrelä
      L.supply(70, 34, '9V', 9, 'V5');
      L.pins(c('res', 80, 30, { rot: 1, label: 'R10', props: { R: 10000 } }), { 0: '9V' });
      L.pins(c('ldr', 80, 34, { id: 'ldr7', rot: 1, label: 'R11' }), { 1: 'GND' });
      w(80, 32, 82, 32); L.tag(82, 32, 'LDRN');
      L.pins(c('res', 92, 30, { rot: 1, label: 'R12', props: { R: 10000 } }), { 0: '9V' });
      L.pins(c('res', 92, 34, { rot: 1, label: 'R13', props: { R: 10000 } }), { 1: 'GND' });
      w(92, 32, 94, 32); L.tag(94, 32, 'REF9');
      L.pins(c('ic', 108, 32, { label: 'U4', props: { ic: 'CA3240' } }), { 'IN1-': 'LDRN', 'IN1+': 'REF9', OUT1: 'DUSK', 'V-': 'GND', 'V+': '9V' });
      L.pins(c('res', 124, 30, { label: 'R14', props: { R: 220 } }), { 0: '9V', 1: 'LEDA' });
      L.pins(c('led', 124, 36, { label: 'D1' }), { A: 'LEDA', K: 'DUSK' });
      // Moment 8: inverterande förstärkare, ±12 V
      L.pins(c('vdc', 0, 62, { label: 'V6', props: { V: 12 } }), { '+': 'GND', '−': 'N12' });
      L.pins(c('pot', 12, 60, { id: 'pot8', label: 'RV2' }), { A: 'N12', B: '12V', W: 'VIN8' });
      L.pins(c('vmeter', 12, 68), { '+': 'VIN8', '−': 'GND' });
      L.pins(c('res', 26, 60, { label: 'R15', props: { R: 1e6 } }), { 0: 'VIN8', 1: 'INV8' });
      L.pins(c('res', 26, 54, { label: 'R16', props: { R: 4.7e6 } }), { 0: 'INV8', 1: 'OUT8' });
      L.pins(c('ic', 44, 60, { label: 'U5', props: { ic: 'CA3240' } }), { 'IN1-': 'INV8', 'IN1+': 'GND', OUT1: 'OUT8', 'V-': 'N12', 'V+': '12V' });
      L.pins(c('vmeter', 44, 70), { '+': 'OUT8', '−': 'GND' });
    },
    steps: [
      {
        title: 'Uppgift 1.1.1–1.1.2 – Spänningsdelare med 4.7 MΩ',
        text: 'Bygg figur 1.1: ett aggregat [[vdc]] på <b>7 V</b> och två resistorer [[res]] på <b>4.7 MΩ</b> i serie till jord. Beräkna V1 i mittpunkten. Mät sedan V1 med en voltmeter [[vmeter]] som har <b>Input resistance = 10 MΩ (Fluke 45)</b>.',
        hint: 'Välj inresistans i voltmeterns inspektor. Teorin säger 3.5 V – vad visar mätaren?',
        check(q) {
          const ds = dividers(q, 1e6, 1e7).filter((d) => atV(q, d.top, 7, 0.02));
          if (!ds.length) return q.one('res') ? 'Koppla två 4.7 MΩ-resistorer i serie från 7 V till jord.' : false;
          for (const d of ds) {
            const vm = voltmeterAt(q, d.mid);
            if (!vm) continue;
            return vm.props.rin === '1e7' || 'Ställ in voltmeterns inresistans på 10 MΩ (Fluke 45).';
          }
          return 'Mät V1 (mittpunkten) med voltmetern mot jord.';
        },
        ok: 'Mätaren visar ca <b>2.83 V</b> i stället för 3.5 V. Voltmeterns 10 MΩ hamnar parallellt med R2: 4.7 MΩ ∥ 10 MΩ = 3.2 MΩ, och delningen blir 7 · 3.2 / (4.7 + 3.2) ≈ 2.83 V. (Uppgift 1.1.3: räkna baklänges från mätvärdet till inresistansen.)',
      },
      {
        title: 'Uppgift 1.1.4 – Mät med DT832',
        text: 'Byt till den enklare multimetern: ställ in voltmeterns <b>Input resistance = 1 MΩ (DT832)</b>. Blev det bättre eller sämre?',
        hint: 'En lägre inresistans belastar spänningsdelaren mer.',
        act: (H) => { H.get('vmA').props.rin = '1e6'; },
        check(q) {
          for (const d of dividers(q, 1e6, 1e7)) {
            const vm = voltmeterAt(q, d.mid);
            if (vm && vm.props.rin === '1e6') return true;
          }
          return q.all('vmeter').length ? 'Ställ in voltmeterns inresistans på 1 MΩ (DT832).' : false;
        },
        ok: 'Nu visar den bara ca <b>1.05 V</b>: 4.7 MΩ ∥ 1 MΩ ≈ 0.82 MΩ. En voltmeter ska ha mycket högre inresistans än kretsen den mäter på – annars ändrar mätningen det man mäter.',
      },
      {
        title: 'Uppgift 2.1.1–2.1.4 – CA3240 som spänningsföljare',
        text: 'Placera en [[ic:CA3240]]. Mata den med <b>12 V</b> på V+ (stift 8) och jord på V− (stift 4). Koppla spänningsdelarens mittpunkt till IN1+ (stift 3) och utgången OUT1 (stift 1) till IN1− (stift 2). Flytta voltmetern (Fluke, 10 MΩ) från mittpunkten till utgången.',
        hint: 'Ingen voltmeter får sitta kvar på mittpunkten – den belastar delaren. Glöm inte gemensam jord för båda aggregaten!',
        check(q) {
          const hs = halves(q);
          if (!hs.length) return false;
          for (const h of hs) {
            const d = dividers(q, 1e6, 1e7).find((x) => x.mid === h.p);
            if (!d) continue;
            if (h.m !== h.o) return 'Koppla utgången OUT1 (stift 1) till IN1− (stift 2) – då blir det en spänningsföljare.';
            if (!(q.v(h.vp) > 9) || h.vn !== 0) return 'Spänningsmata CA3240: V+ (stift 8) till +12 V och V− (stift 4) till jord.';
            if (!voltmeterAt(q, h.o)) return 'Mät utgången med voltmetern mot jord.';
            if (!q.near(q.v(h.o), 3.5, 0.03)) return `Utgången ligger på ${fmtV(q.v(h.o))} – sitter det en voltmeter kvar på mittpunkten?`;
            return true;
          }
          return 'Koppla spänningsdelarens mittpunkt (4.7 MΩ/4.7 MΩ) till IN1+ (stift 3).';
        },
        ok: 'Utgången visar <b>3.5 V</b> – precis som teorin. Op-förstärkarens ingång drar nästan ingen ström (MOSFET-ingångar), och voltmetern matas nu från den lågohmiga utgången. Med A ≈ 100 000 och B = 1 ökar inresistansen med faktorn 1 + AB (Uppgift 2.1.6).',
      },
      {
        title: 'Uppgift 3.1.1 – Skyddskretsen',
        text: 'Bygg figur 3.1: ett <b>20 V</b>-aggregat med <b>virtuell jord</b> – två 10 kΩ i serie över aggregatet, mittpunkten till jord (aggregatets − får <i>inte</i> jordas). Potentiometern [[pot]] över ±10 V ger Vin på släparen. Vin → <b>100 kΩ</b> → IN1+ på en CA3240 kopplad som spänningsföljare. Mata CA3240 från ett eget aggregat (5–7 V).',
        hint: 'Då ligger aggregatets + på +10 V och − på −10 V mot jord. Mät Vin och utgången med voltmetrar.',
        check(q) {
          const p = protection(q);
          if (!p) return halves(q).length && q.one('pot') ? 'Koppla släparen → 100 kΩ → IN1+ på en CA3240 som är kopplad som spänningsföljare (OUT1 till IN1−).' : false;
          if (!p.ok) return 'Potentiometerns ytterben ska ligga på +10 V och −10 V: 20 V-aggregatet med två 10 kΩ och jord i mitten.';
          if (p.h.vn !== 0 || !(q.v(p.h.vp) > 4 && q.v(p.h.vp) < 8)) return 'Mata CA3240 med 5–7 V på V+ (stift 8) och jord på V− (stift 4).';
          if (!q.probed(p.vin) || !q.probed(p.h.o)) return 'Mät Vin (släparen) och utgången med voltmetrar mot jord.';
          return true;
        },
        ok: 'Vin kan nu ställas mellan −10 V och +10 V. Resistorn på 100 kΩ begränsar strömmen in i op-förstärkarens ingång när Vin går utanför matningsspänningen.',
      },
      {
        title: 'Uppgift 3.1.2 – Max utspänning 3.6 V',
        text: 'Vrid potentiometern till max (Vin ≈ +10 V). Justera matningen till CA3240 så att utspänningen blir högst <b>3.6 V</b> – processorns max (V<sub>IH</sub>). Vilken matningsspänning krävs?',
        hint: 'CA3240:s utgång når som högst ca 2 V under V+.',
        act: (H) => { H.get('pot3').props.pos = 100; H.get('v4').props.V = 5.6; },
        check(q) {
          const p = protection(q);
          if (!p || !p.ok) return 'Skyddskretsen från förra steget behövs.';
          if (!(q.v(p.vin) > 5)) return 'Vrid potentiometern så att Vin blir maximal (ca +10 V).';
          const o = q.v(p.h.o);
          return Math.abs(o - 3.6) <= 0.08 || `Utspänningen är ${fmtV(o)} – justera matningen tills den är 3.6 V.`;
        },
        ok: 'Matningen ska vara ca <b>5.6 V</b>: utgången stannar 2 V under V+. Hur nära matningen utgången kommer står i databladet – det skiljer mycket mellan olika op-förstärkare.',
      },
      {
        title: 'Uppgift 3.1.3–3.1.4 – Tabell och graf Vout(Vin)',
        text: 'Lägg till Vin och utspänningen som kolumner i datatabellen (högerklicka på voltmetrarna → <i>Add … to data table</i>) och mät från <b>−10 V till +10 V</b>, minst 10 olika värden – tätare kring de intressanta punkterna. <b>Sweep…</b> på potentiometern gör det automatiskt. Skyddar kretsen processorn?',
        hint: 'Välj X = Vin och Y = Vout i grafen under tabellen.',
        act: (H) => {
          H.doc.table = { cols: [{ src: { kind: 'comp', id: 'vmVin', q: 'v' } }, { src: { kind: 'comp', id: 'vmOut', q: 'v' } }], rows: [-10, -8, -6, -4, -2, -1, 0, 1, 2, 3, 3.5, 4, 6, 8, 10].map((v) => [v, U.clamp(v, 0.01, 3.6)]), plot: { x: 0, y: [1] } };
        },
        check(q) {
          const p = protection(q);
          if (!p || !p.ok) return 'Skyddskretsen behövs.';
          const iv = nodeCol(q, p.vin), io = nodeCol(q, p.h.o);
          if (iv < 0 || io < 0) return 'Lägg till Vin och utspänningen (voltmetrar mot jord) som kolumner i datatabellen.';
          const vin = colVals(q, iv), out = colVals(q, io);
          const n = new Set(vin.map((v) => v.toFixed(1))).size;
          if (n < 10) return `Tabellen har ${n} olika Vin – mät minst 10.`;
          if (Math.min(...vin) > -8 || Math.max(...vin) < 8) return 'Mät över hela området, från ca −10 V till +10 V.';
          if (Math.max(...out) > 3.7) return 'Utspänningen går över 3.6 V – sänk matningen till CA3240 (Uppgift 3.1.2).';
          return true;
        },
        ok: 'Mellan 0 och 3.6 V följer utgången Vin, under 0 V stannar den vid ca 0 V och över 3.6 V vid 3.6 V. Processorns ingång får alltså aldrig mer än 3.6 V eller mindre än −0.3 V – kretsen skyddar.',
      },
      {
        title: 'Uppgift 4.1.2–4.1.4 – Komparatorn',
        text: 'Bygg figur 4.1: R1 och R2 (<b>10 kΩ</b>) från 7 V till jord ger en referens som kopplas till IN1− (stift 2). Vin från ett <b>eget aggregat</b> (− till jord) till IN1+ (stift 3). CA3240 matas med 7 V. Mät utgången med Vin nära 0 V och med Vin ≈ 5 V.',
        hint: 'Vout = A·(V+ − V−) med A ≈ 100 000 – utgången slår om mellan sina ytterlägen.',
        act: [(H) => { H.get('vin4').props.V = 0.2; }, (H) => { H.get('vin4').props.V = 5; }],
        check: (q, mem) => comparator(q, mem, false),
        ok: 'Vin under referensen ger ca 0 V ut, Vin över referensen ca 5 V (7 V − 2 V). Omslaget sker vid <b>3.50 V</b> – referensen 7 V · 10k / 20k (Uppgift 4.1.4–4.1.5). Det är så man gör en analog signal digital.',
      },
      {
        title: 'Uppgift 4.1.5–4.1.8 – Byt plats på ingångarna',
        text: 'Mät referensspänningen med en voltmeter. Byt sedan plats på ingångarna: referensen till IN+ och Vin till IN−. Mät utgången med Vin nära 0 V och ≈ 5 V igen. (Använd gärna kretsens andra op-förstärkare, stift 5–7.)',
        hint: 'IN2+ är stift 5, IN2− stift 6 och OUT2 stift 7.',
        act: [(H) => { H.get('vin4').props.V = 0.2; }, (H) => { H.get('vin4').props.V = 5; }],
        check: (q, mem) => comparator(q, mem, true),
        ok: 'Nu är det tvärtom: Vin under referensen ger hög utgång. Genom att välja ingång väljer man om "1" ska betyda över eller under referensen.',
      },
      {
        title: 'Fördjupning 7.1.1 – Skymningsrelä',
        text: 'Bygg om figur 7-1 med en lysdiod: <b>9 V</b>, R1 → fotoresistorn [[ldr]] (R2) till jord, mittpunkten till IN−. R3/R4 (10 kΩ) ger referensen till IN+. Lysdioden med 220 Ω från 9 V till utgången. Är 57 kΩ ett bra värde för R1? Prova mörker (1 lx) och dagsljus (över 100 lx).',
        hint: 'Omslaget sker när fotoresistorn har samma resistans som R1. Hur många ohm har fotoresistorn i skymningen (ca 10 lx)?',
        act: [(H) => { H.get('ldr7').props.lux = 1; }, (H) => { H.get('ldr7').props.lux = 300; }],
        check(q, mem) {
          const ldrs = q.all('ldr'), leds = q.all('led'), hs = halves(q);
          if (!ldrs.length || !leds.length || !hs.length) return false;
          if (!ldrs.some((l) => hs.some((h) => q.touches(l, h.m) || q.touches(l, h.p)))) return 'Koppla fotoresistorns mittpunkt (mellan R1 och fotoresistorn) till en ingång på CA3240.';
          const lux = Math.max(...ldrs.map((l) => l.props.lux)), lit = leds.some((d) => q.lit(d));
          if (lux <= 5 && lit) mem.dark = true;
          if (lux >= 100 && !lit) mem.light = true;
          if (mem.dark && mem.light) return true;
          return mem.dark ? 'Öka belysningen till dagsljus (över 100 lx) – lysdioden ska släckas.' : 'Prova mörker (under 5 lx) – lysdioden ska tändas.';
        },
        ok: 'Lysdioden tänds i mörker. Med 57 kΩ slår kretsen om först vid ca 1 lx (fotoresistorn har 57 kΩ först där) – med R1 ≈ 10 kΩ sker det i skymningen, ca 10 lx. Med en potentiometer i stället för R3/R4 kan man ställa in omslagspunkten. (I ljus glöder lysdioden svagt: utgången når bara 9 V − 2 V = 7 V.)',
      },
      {
        title: 'Fördjupning 8.1.1 – Inverterande förstärkare',
        text: 'Bygg figur 6.1: CA3240 med <b>±12 V</b> (V+ = +12 V, V− = −12 V). IN+ till jord, <b>1 MΩ</b> från Vin (potentiometerns släpare, potentiometern mellan ±12 V) till IN−, och <b>4.7 MΩ</b> återkoppling från utgången till IN−. Ställ in en liten Vin (0.1–2 V) och mät Vin och Vout.',
        hint: 'Två aggregat i serie med jord i mitten ger ±12 V.',
        act: (H) => { H.get('pot8').props.pos = 52; },
        check(q) {
          const a = inverting(q);
          if (!a) return halves(q).length > 2 || q.all('res').some((r) => r.props.R > 4e6) ? 'Koppla IN+ till jord, Rin från Vin till IN− och Rf från IN− till utgången.' : false;
          if (!(q.v(a.h.vp) > 9 && q.v(a.h.vn) < -9)) return 'Mata CA3240 med +12 V på V+ (stift 8) och −12 V på V− (stift 4).';
          const g = a.rf.props.R / a.ri.props.R;
          if (!q.near(g, 4.7, 0.05)) return `Rf / Rin = ${g.toFixed(2)} – använd 4.7 MΩ och 1 MΩ.`;
          if (!q.probed(a.vin) || !q.probed(a.h.o)) return 'Mät Vin och Vout med voltmetrar mot jord.';
          const vi = q.v(a.vin);
          if (!(Math.abs(vi) >= 0.1 && Math.abs(vi) <= 2)) return `Vin är ${fmtV(vi)} – ställ in en liten spänning, 0.1–2 V (positiv eller negativ).`;
          return true;
        },
        ok: 'Vout ≈ −4.7 · Vin: förstärkningen är −Rf/Rin = −4.7, och den är <b>inverterande</b> (minustecknet).',
      },
      {
        title: 'Fördjupning 8.1.2 – Överföringskurvan',
        text: 'Gör en tabell med Vin och Vout som täcker både det linjära området och mättningen åt båda håll (t.ex. Vin från −5 V till +5 V, minst 8 olika värden). Hur stort är det linjära området? Vad betyder "slope = A"?',
        hint: 'Utgången kan gå från −12 V till ca +10 V, så det linjära området är ungefär −2.1 V … +2.5 V.',
        act: (H) => {
          const vi = H.doc.comps.find((c) => c.type === 'vmeter' && c.x === 12 && c.y === 68), vo = H.doc.comps.find((c) => c.type === 'vmeter' && c.x === 44 && c.y === 70);
          H.doc.table = { cols: [{ src: { kind: 'comp', id: vi.id, q: 'v' } }, { src: { kind: 'comp', id: vo.id, q: 'v' } }], rows: [-5, -3, -2, -1, -0.5, 0, 0.5, 1, 2, 3, 5].map((v) => [v, U.clamp(-4.7 * v, -11.99, 10)]), plot: { x: 0, y: [1] } };
        },
        check(q) {
          const a = inverting(q);
          if (!a) return 'Förstärkarkopplingen behövs.';
          const iv = nodeCol(q, a.vin), io = nodeCol(q, a.h.o);
          if (iv < 0 || io < 0) return 'Lägg till Vin och Vout (voltmetrar mot jord) som kolumner i datatabellen.';
          const vin = colVals(q, iv);
          if (new Set(vin.map((v) => v.toFixed(2))).size < 8) return 'Mät minst 8 olika Vin.';
          if (Math.min(...vin) > -3 || Math.max(...vin) < 3) return 'Gå längre åt båda hållen (under −3 V och över +3 V) så att mättningen syns.';
          if (vin.filter((v) => Math.abs(v) < 2).length < 3) return 'Ta med minst 3 punkter i det linjära området (|Vin| < 2 V).';
          return true;
        },
        ok: 'Kurvan lutar −4.7 i mitten (slope = förstärkningen A) och planar ut vid matningsgränserna – precis som figur 6.-2, fast spegelvänd eftersom förstärkaren är inverterande.',
      },
    ],
  };

  /* ================= Lab 4 ================= */
  const SEGS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  /** x and y joined through one or two series parts (resistors / ammeters); 'direct' when the same node. */
  function path2(q, x, y) {
    if (x == null || y == null) return false;
    if (x === y) return 'direct';
    const parts = [...q.all('res'), ...q.all('ameter')];
    for (const a of parts) {
      if (!q.touches(a, x)) continue;
      const m = q.other(a, x);
      if (m === y) return true;
      if (parts.some((b) => b !== a && q.touches(b, m) && q.other(b, m) === y)) return true;
    }
    return false;
  }
  const blank = (sh) => !sh || sh.every((x) => x === ' ');
  const showStr = (sh) => sh.map((x) => (x === ' ' ? '·' : x)).join('');
  /** Replace a part (a logic input at a stub end) by a net label at its pin – rewiring on the breadboard. */
  function toLabel(H, id, net, rot = 2) {
    const c0 = H.get(id);
    H.doc.comps.splice(H.doc.comps.indexOf(c0), 1);
    return H.c('label', c0.x, c0.y, { rot, props: { name: net } });
  }
  const setBits = (H, ids, v) => ids.forEach((id, k) => { H.get(id).props.state = !!((v >> k) & 1); });
  const BCD_IN = ['la', 'lb', 'lc', 'ld'];

  /** Lab 4 reference circuit (also the start of lab 5): 5 V, 4511 + 220 Ω + display, ULN2003 on the cathodes. */
  function lab4Circuit(c, w) {
    const L = layout(c, w);
    L.supply(0, 0, '5V', 5, 'V1');
    const u = c('ic', 40, 0, { id: 'dec', label: 'U1', props: { ic: '4511' } });
    L.pins(u, { LE: 'GND', '~BI': '5V', VDD: '5V', VSS: 'GND' });
    ['A', 'B', 'C', 'D'].forEach((p, k) => { w(34, -6 + 2 * k, 32, -6 + 2 * k); c('logicin', 32, -6 + 2 * k, { id: BCD_IN[k], props: { name: p } }); });
    w(34, 4, 32, 4); c('logicin', 32, 4, { id: 'lt', props: { name: 'LT' } });
    SEGS.forEach((s, i) => {
      const y = -6 + 2 * i;
      if (s === 'a') { c('ameter', 48, y, { id: 'amSeg' }); c('res', 52, y, { label: 'R1', props: { R: 220 } }); w(54, y, 56, y); }
      else { w(46, y, 48, y); c('res', 50, y, { label: 'R' + (i + 1), props: { R: 220 } }); w(52, y, 56, y); }
    });
    const disp = c('seg7x4', 62, 0, { id: 'disp', label: 'DS1' });
    L.pins(disp, { D1: 'K1', D2: 'K2', D3: 'K3', D4: 'K4' });
    const uln = c('ic', 90, 0, { id: 'uln', label: 'U2', props: { ic: 'ULN2003' } });
    L.pins(uln, { E: 'GND', '1C': 'K1', '2C': 'K2', '3C': 'K3', '4C': 'K4' });
    [1, 2, 3, 4].forEach((k) => { const y = -9 + 2 * k; w(84, y, 82, y); c('logicin', 82, y, { id: 'p' + k, props: { name: 'P' + k, state: k === 1 } }); });
  }
  /** Moment 4: the thumbwheel with 10 kΩ pull-downs replaces the logic inputs on A–D. */
  function addThumbwheel(H) {
    const L = layout(H.c, H.w);
    BCD_IN.forEach((id, k) => { toLabel(H, id, 'BCD' + (1 << k)).id = 'lblDec' + k; });
    const tw = H.c('bcdsw', 14, -24, { id: 'tw', label: 'S1', props: { value: 0 } });
    L.pins(tw, { C: '5V', 1: 'BCD1', 2: 'BCD2', 4: 'BCD4', 8: 'BCD8' });
    [1, 2, 4, 8].forEach((b, k) => L.pins(H.c('res', 28 + 3 * k, -18, { rot: 1, label: 'R' + (8 + k), props: { R: 10000 } }), { 0: 'BCD' + b, 1: 'GND' }));
  }
  /** Lab 4 at its end (every action done): the starting point of lab 5. */
  function lab4End(c, w, H) {
    lab4Circuit(c, w);
    for (const s of lab4.steps) for (const a of [].concat(s.act || [])) a(H);
  }

  const lab4 = {
    id: 'lab4', theme: 'labs', level: L2, title: 'Lab 4 – Kombinatoriska kretsar',
    summary: 'Tumhjulsomkopplare, BCD-avkodaren 4511, 4-siffrig LED-display och drivkretsen ULN2003. Kretsen byggs vidare i lab 5 och 6.',
    settings: { speed: 0.01, tdiv: 1e-3 },
    solution: lab4Circuit,
    steps: [
      {
        title: 'Uppgift 2.2.1 – Ett segment på LED-displayen',
        text: 'Placera ett 5 V-aggregat och en 4-siffrig LED-display [[seg7x4]]. Jorda en av katoderna (<b>D1</b>) och koppla segment <b>a</b> via en resistor [[res]] på <b>220 Ω</b> till +5 V.',
        hint: 'Displayen har gemensam katod per siffra (D1–D4, undertill). Segmenten a–g sitter till vänster.',
        check(q) {
          const disp = q.one('seg7x4');
          if (!disp) return false;
          const st = q.st(disp);
          if (!st || !st.els.some((e, k) => k % 7 === 0 && e.i > 1e-3)) return 'Jorda en katod och koppla segment a via en resistor till +5 V.';
          if (segMax(q, disp) > 0.03) return `Segmentet får ${mA(segMax(q, disp))} – sätt en resistor (220 Ω) i serie.`;
          return true;
        },
        ok: 'Segmentet lyser. Med 220 Ω blir strömmen ca (5 − 2) V / 220 Ω ≈ 14 mA.',
      },
      {
        title: 'Uppgift 2.2.2 – Alla segment',
        text: 'Koppla även segment <b>b–g</b> via varsin 220 Ω till +5 V, så att siffran visar <b>8</b>. Var noggrann med ordningen. (Prova gärna att jorda de andra katoderna en i taget.)',
        hint: 'I labbet används en DIL-kapsel med 8 resistorer.',
        check(q) {
          const disp = q.one('seg7x4');
          if (!disp) return false;
          const sh = shown(q, disp);
          if (segMax(q, disp) > 0.03) return 'För stor ström i ett segment – alla segment behöver en resistor.';
          return sh.includes('8') || `Displayen visar "${showStr(sh)}" – alla sju segmenten ska lysa (8).`;
        },
        ok: 'Alla sju segment lyser. Låt en siffra vara aktiv inför nästa moment.',
      },
      {
        title: 'Uppgift 3.2.1–3.2.3 – Avkodaren 4511 och lamptest',
        text: 'Placera en [[ic:4511]]. Spänningsmata den (VDD stift 16 → +5 V, VSS stift 8 → jord). Koppla utgångarna a–g via resistorerna till displayens segment. <b>LE</b> (stift 5) → jord, <b>~BI</b> (stift 4) → +5 V. Aktivera <b>lamptestet</b> med <b>~LT</b> (stift 3) = 0 – lägg gärna en logikingång [[logicin]] på ~LT.',
        hint: 'Strecket över LT (~LT) betyder aktivt låg: funktionen är på när stiftet är 0.',
        check(q) {
          const u = q.ic('4511'), disp = q.one('seg7x4');
          if (!u) return false;
          if (!disp) return 'Displayen behövs.';
          const pw = power(q, u, 'VDD', 'VSS');
          if (pw) return pw;
          for (const s of SEGS) {
            const p = path2(q, q.n(u, s), q.n(disp, s));
            if (p === 'direct') return `Segment ${s} saknar resistor – sätt 220 Ω mellan 4511 och displayen.`;
            if (!p) return `Koppla 4511:s utgång ${s} via en resistor till displayens segment ${s}.`;
          }
          if (logic(q, u, 'LE')) return 'LE (stift 5) ska vara 0 – koppla den till jord.';
          if (!logic(q, u, '~BI')) return '~BI (stift 4) ska vara 1 – koppla den till +5 V.';
          if (logic(q, u, '~LT')) return 'Aktivera lamptestet: ~LT (stift 3) ska vara 0.';
          return shown(q, disp).includes('8') || 'Lamptestet tänder alla segment – kontrollera att en katod är aktiv (jordad).';
        },
        ok: 'Lamptestet tänder alla segment oavsett ingångarna – bra för att kontrollera kopplingen. ~LT och ~BI är aktivt låga, därför kopplas de till 1 i normal drift; LE = 0 gör spärren (latchen) genomskinlig.',
      },
      {
        title: 'Uppgift 3.3.1 – Testa alla koder',
        text: 'Stäng av lamptestet (~LT = 1). Lägg logikingångar [[logicin]] på <b>A</b> (stift 7), <b>B</b> (1), <b>C</b> (2) och <b>D</b> (6) och gå igenom <b>alla 16 kombinationer</b> från DCBA = 0000 till 1111. Gör ett testprotokoll: vad visar displayen?',
        hint: 'A är minst signifikant bit (1), D mest (8). Klicka på en logikingång för att växla den.',
        act: [(H) => toLabel(H, 'lt', '5V'), ...[...Array(15)].map((_, k) => (H) => setBits(H, BCD_IN, k + 1))],
        check(q, mem) {
          const u = q.ic('4511'), disp = q.one('seg7x4');
          if (!u || !disp) return false;
          if (!logic(q, u, '~LT')) return 'Stäng av lamptestet: ~LT (stift 3) till 1.';
          if (logic(q, u, 'LE')) return 'LE ska vara 0.';
          const code = num(q, u, ['A', 'B', 'C', 'D']), sh = shown(q, disp), bits = code.toString(2).padStart(4, '0');
          if (code < 10) {
            if (blank(sh)) return 'Ingen siffra lyser – aktivera en katod.';
            if (!sh.includes(String(code))) return `DCBA = ${bits} ska visa ${code}, men displayen visar "${showStr(sh)}". Kontrollera ordningen på A–D och a–g.`;
          } else if (!blank(sh)) return `DCBA = ${bits} (${code}) ska ge släckt display.`;
          mem['c' + code] = 1;
          const n = Object.keys(mem).length;
          return n >= 16 || `${n} av 16 koder testade – ställ in nästa kombination.`;
        },
        ok: 'Koderna 0–9 visas som siffror, 10–15 ger släckt display: de är inte tillåtna BCD-koder. Bokstäverna står i omvänd ordning (D C B A) för att den mest signifikanta biten skrivs först, som i ett vanligt tal.',
      },
      {
        title: 'Uppgift 3.3.3 – Strömmen i en utgång',
        text: 'Sätt in en amperemeter [[ameter]] mellan en av 4511:s utgångar och dess resistor. Välj en siffra där segmentet lyser (t.ex. 8) och mät strömmen med <b>en</b> aktiv position. Aktivera sedan <b>två</b> positioner och mät igen.',
        hint: 'Med två aktiva katoder delas utgångens ström mellan två lysdioder.',
        act: [(H) => setBits(H, BCD_IN, 8), (H) => { H.get('p2').props.state = true; }],
        check(q, mem) {
          const u = q.ic('4511'), disp = q.one('seg7x4');
          if (!u || !disp) return false;
          const am = q.all('ameter').find((a) => SEGS.some((s) => q.touches(a, q.n(u, s))));
          if (!am) return 'Lossa en utgång från 4511 och sätt in amperemetern mellan utgången och resistorn.';
          const I = Math.abs(q.I(am)), n = shown(q, disp).filter((x) => x !== ' ').length;
          if (I < 1e-3) return 'Segmentet är släckt – välj en siffra där det lyser.';
          if (n === 1) mem.one = I;
          if (n >= 2) mem.two = I;
          if (mem.one && mem.two) return true;
          return mem.one ? 'Aktivera en position till och mät igen.' : 'Låt först bara en position lysa.';
        },
        ok: 'Med en position är strömmen ca 7.5 mA, med två nästan densamma (ca 8 mA). Resistorn sitter <i>före</i> förgreningen till siffrorna, så samma ström delas mellan två lysdioder – varje siffra lyser svagare. Utgången överbelastas alltså inte, men ljusstyrkan beror på hur många siffror som är tända. Lösningen är att tända en siffra i taget, snabbt efter varandra: multiplexing (lab 6).',
      },
      {
        title: 'Moment 4 – Tumhjulsomkopplaren',
        text: 'Ersätt logikingångarna med tumhjulsomkopplaren [[bcdsw]]: gemensam pinne <b>C</b> till +5 V, pinnarna <b>1, 2, 4, 8</b> till A, B, C, D på 4511. Varje ledning behöver ett <b>pull-down</b>-motstånd på 10 kΩ till jord (SIL-kapseln). Klicka på tumhjulet och gå igenom alla siffror 0–9.',
        hint: 'Utan pull-down flyter ingångarna när tumhjulet inte kopplar ihop en pinne med C.',
        act: [addThumbwheel, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((v) => (H) => { H.get('tw').props.value = v; })],
        check(q, mem) {
          const tw = q.one('bcdsw'), u = q.ic('4511'), disp = q.one('seg7x4');
          if (!tw) return false;
          if (!u || !disp) return 'Avkodaren och displayen behövs.';
          if (!atV(q, q.n(tw, 'C'), 5)) return 'Koppla tumhjulets gemensamma pinne C till +5 V.';
          for (const [t, a] of [['1', 'A'], ['2', 'B'], ['4', 'C'], ['8', 'D']]) {
            const n = q.n(tw, t);
            if (n !== q.n(u, a)) return `Koppla tumhjulets pinne ${t} till 4511:s ingång ${a}.`;
            if (!q.all('res').some((r) => r.props.R >= 1000 && q.across(r, n, 0))) return `Pinne ${t} behöver ett pull-down-motstånd (10 kΩ) till jord.`;
          }
          if (!logic(q, u, '~LT')) return 'Stäng av lamptestet (~LT = 1).';
          const v = tw.props.value | 0, sh = shown(q, disp);
          if (!sh.includes(String(v))) return `Tumhjulet står på ${v} men displayen visar "${showStr(sh)}".`;
          mem['v' + v] = 1;
          const n = Object.keys(mem).length;
          return n >= 10 || `${n} av 10 siffror testade – klicka på tumhjulet för nästa siffra.`;
        },
        ok: 'Tumhjulet BCD-kodar siffran: för t.ex. 5 kopplas pinne 1 och 4 till C (+5 V), de andra dras till 0 V av pull-down-motstånden.',
      },
      {
        title: 'Uppgift 5.2.1 – Drivkretsen ULN2003',
        text: 'Ta bort jordningen av katoderna och koppla i stället D1–D4 till utgångarna <b>1C–4C</b> på en [[ic:ULN2003]]. Jorda E (stift 8). Ingångarna 1B–4B styrs med logikingångar: 1 = positionen lyser. Prova olika kombinationer.',
        hint: 'ULN2003 innehåller transistorer (Darlington) som kopplar nC till jord när nB är hög – en strömställare.',
        act: [
          (H) => { H.get('p1').props.state = false; },
          (H) => { H.get('p2').props.state = false; H.get('p3').props.state = true; },
          (H) => { H.get('p3').props.state = false; H.get('p4').props.state = true; },
          (H) => { H.get('p1').props.state = true; H.get('p3').props.state = true; },
        ],
        check(q, mem) {
          const u = q.ic('ULN2003'), disp = q.one('seg7x4');
          if (!u || !disp) return false;
          if (!q.gnd(u, 'E')) return 'Jorda ULN2003:s E (stift 8).';
          const K = [1, 2, 3, 4].map((d) => q.n(disp, 'D' + d));
          if (K.includes(0)) return 'Ta bort trådarna mellan katoderna och jord – katoderna ska gå till ULN2003.';
          const chOf = K.map((k) => [1, 2, 3, 4, 5, 6, 7].find((c) => q.n(u, c + 'C') === k));
          const miss = chOf.findIndex((x) => x == null);
          if (miss >= 0) return `Koppla katoden D${miss + 1} till en utgång (1C–7C) på ULN2003.`;
          const want = chOf.map((c) => q.v(q.n(u, c + 'B')) > 1.4), sh = shown(q, disp);
          if (want.some((x, d) => x !== (sh[d] !== ' '))) return `Displayen visar "${showStr(sh)}" – de positioner vars ULN-ingång är 1 ska lysa.`;
          mem[want.map(Number).join('')] = 1;
          const n = Object.keys(mem).length;
          return n >= 4 || `${n} av 4 kombinationer testade – ändra ingångarna till ULN2003.`;
        },
        ok: 'Hela kretsen fungerar: tumhjulet väljer siffra, ULN2003 väljer position. Spara kopplingen (Ctrl+S) – lab 5 och 6 bygger vidare på den.',
      },
    ],
  };

  /* ================= Lab 5 ================= */
  /** ULN2003 channel (1–7) driving each display cathode D1–D4, or {miss: index}. */
  function ulnChannels(q, uln, disp) {
    const K = [1, 2, 3, 4].map((d) => q.n(disp, 'D' + d));
    const ch = K.map((k) => [1, 2, 3, 4, 5, 6, 7].find((c) => k != null && q.n(uln, c + 'C') === k));
    const miss = ch.findIndex((x) => x == null);
    return miss >= 0 ? { miss } : { ch };
  }
  /** Active display positions (indices of digits that show something). */
  const litPos = (q, disp) => (shown(q, disp) || []).map((x, i) => (x !== ' ' ? i : -1)).filter((i) => i >= 0);
  /** The two flip-flops of a 7474 as nodes. */
  const ffs = (q, u) => [1, 2].map((k) => ({ k, d: q.n(u, k + 'D'), clk: q.n(u, k + 'CLK'), q: q.n(u, k + 'Q'), nq: q.n(u, '~' + k + 'Q') }));
  const toggles = (f) => f.d != null && f.d === f.nq;
  /** A flip-flop wired to toggle (D = ~Q) and clocked from outside the chip, and an LED on its Q. */
  function toggleFF(q) {
    const u = q.ic('7474');
    if (!u) return null;
    const fs = ffs(q, u);
    const f = fs.find((x) => toggles(x) && !fs.some((y) => y !== x && (y.q === x.clk || y.nq === x.clk)));
    return f ? { u, f, fs } : { u, fs };
  }
  /** The 2-bit ripple counter: lsb toggles on the clock, msb toggles on ~Q of the lsb. */
  function counter(q) {
    const t = toggleFF(q);
    if (!t || !t.f) return null;
    const msb = t.fs.find((x) => x !== t.f && toggles(x) && x.clk === t.f.nq);
    return msb ? { u: t.u, lsb: t.f, msb } : null;
  }
  const countVal = (q, c) => (q.v(c.lsb.q) > 2.5 ? 1 : 0) + (q.v(c.msb.q) > 2.5 ? 2 : 0);
  /** Is the clock switch held? The micro switch (spdt) once the SR latch is in use, else a push button. */
  const anyPressed = (q) => { const sw = q.all('spdt'); return (sw.length ? sw : q.all('button')).some((b) => !!b.state); };
  /**
   * Press cycles: the settled value (sampled while released) at the start of every press.
   * Consecutive entries differ by what one press + release did.
   */
  function cycles(mem, pressed, val) {
    if (!pressed) mem.idle = val;
    else if (!mem.down && mem.idle !== undefined) (mem.seq = mem.seq || []).push(mem.idle);
    mem.down = pressed;
    return mem.seq || [];
  }
  const hasLed = (q, node) => q.all('led').some((l) => path2(q, node, q.n(l, 'A')));
  const pulledUp = (q, node) => q.all('res').some((r) => r.props.R >= 1000 && q.touches(r, node) && atV(q, q.other(r, node), 5));
  /** SR latch of two cross-coupled NANDs on a grounded changeover switch: {sw, outs: [y1, y2]} or a message. */
  function srLatch(q) {
    const n = q.ic('7400');
    if (!n) return null;
    const pw = power(q, n, 'VCC', 'GND');
    if (pw) return pw;
    const sw = q.all('spdt').find((s) => q.gnd(s, 'COM'));
    if (!sw) return 'Koppla mikrobrytarens gemensamma kontakt (COM) till jord.';
    const A = q.n(sw, 'A'), B = q.n(sw, 'B');
    if (!pulledUp(q, A) || !pulledUp(q, B)) return 'Båda kontakterna (NC = A och NO = B) behöver pull-up-motstånd (10 kΩ) till +5 V.';
    const g = [1, 2, 3, 4].map((k) => ({ i: [q.n(n, k + 'A'), q.n(n, k + 'B')], y: q.n(n, k + 'Y') }));
    for (const g1 of g) for (const g2 of g) {
      if (g1 === g2 || !g1.i.includes(g2.y) || !g2.i.includes(g1.y)) continue;
      const o1 = g1.i.find((x) => x !== g2.y), o2 = g2.i.find((x) => x !== g1.y);
      if ((o1 === A && o2 === B) || (o1 === B && o2 === A)) return { sw, outs: [g1.y, g2.y] };
    }
    return 'Korskoppla två NAND-grindar (varje utgång till en ingång på den andra grinden) och koppla de lediga ingångarna till brytarens NC- (A) och NO-kontakt (B).';
  }
  const press = (id) => (H) => { H.get(id).state = true; };
  const release = (id) => (H) => { H.get(id).state = false; };
  /** n presses (release, press, release, …, press): the last press starts a final cycle. */
  const presses = (id, n) => [...Array(2 * n)].map((_, i) => (i % 2 ? press(id) : release(id)));
  const relabel = (id, name) => (H) => { H.get(id).props.name = name; };

  /** Lab 5 additions to the lab 4 circuit. */
  function lab5Add(c, w, H) {
    const L = layout(c, w);
    [1, 2, 3, 4].forEach((k) => toLabel(H, 'p' + k, 'POS' + (k - 1)));
    // 4555 – 1Q0–1Q3 to the ULN inputs; 1A/1B from logic inputs while testing
    const d = c('ic', 120, 0, { id: 'dmx', label: 'U3', props: { ic: '4555' } });
    L.pins(d, { '~1E': 'GND', '1Q0': 'POS0', '1Q1': 'POS1', '1Q2': 'POS2', '1Q3': 'POS3', '~2E': '5V', '2A': 'GND', '2B': 'GND', VDD: '5V', VSS: 'GND' });
    w(114, -5, 112, -5); c('logicin', 112, -5, { id: 'sa', props: { name: 'A' } });
    w(114, -3, 112, -3); c('logicin', 112, -3, { id: 'sb', props: { name: 'B' } });
    // 74HC74: both flip-flops toggle (D = ~Q); the second one is clocked by ~1Q
    const ff = c('ic', 40, 40, { id: 'ff', label: 'U4', props: { ic: '7474' } });
    L.pins(ff, { '~1CLR': '5V', '1D': 'NQ1', '~1PRE': '5V', '1Q': 'CNTA', '~1Q': 'NQ1', GND: 'GND', VCC: '5V', '~2CLR': '5V', '2D': 'NQ2', '2CLK': 'NQ1', '~2PRE': '5V', '2Q': 'CNTB', '~2Q': 'NQ2' });
    L.stub(ff, '1CLK', 'BTN').id = 'lblCLK';
    [['CNTA', 52], ['CNTB', 58]].forEach(([net, y], k) => {
      L.stub(c('led', 60, y, { label: 'D' + (k + 1) }), 'A', net);
      w(62, y, 64, y); L.stub(c('res', 66, y, { label: 'R' + (12 + k), props: { R: 330 } }), 1, 'GND');
    });
    // Moment 3: push button with pull-up straight to the clock input (it bounces)
    L.stub(c('res', 10, 36, { rot: 1, label: 'R14', props: { R: 10000 } }), 0, '5V');
    c('button', 10, 42, { id: 'btn', rot: 1, label: 'S2', props: { bounce: true } }); w(10, 38, 10, 40); c('gnd', 10, 44);
    w(10, 39, 12, 39); L.tag(12, 39, 'BTN');
    // SR latch: two NANDs of a 7400 and a micro switch (NC = A to RESET, NO = B to SET)
    const nd = c('ic', 40, 72, { id: 'nand', label: 'U5', props: { ic: '7400' } });
    L.pins(nd, { '1A': 'SET', '1B': 'FB', '1Y': 'SRO', '2A': 'RST', '2B': 'SRO', '2Y': 'FB', GND: 'GND', VCC: '5V' });
    const sw = c('spdt', 10, 72, { id: 'sw', label: 'S3', props: { momentary: true, bounce: true } });
    L.stub(sw, 'COM', 'GND'); L.stub(sw, 'A', 'RST', 2); L.stub(sw, 'B', 'SET', 6);
    L.pins(c('res', 24, 64, { rot: 1, label: 'R15', props: { R: 10000 } }), { 0: '5V', 1: 'SET' });
    L.pins(c('res', 28, 64, { rot: 1, label: 'R16', props: { R: 10000 } }), { 0: '5V', 1: 'RST' });
  }
  function lab5Solution(c, w, H) { lab4End(c, w, H); lab5Add(c, w, H); }
  function lab5End(c, w, H) {
    lab5Solution(c, w, H);
    for (const s of lab5.steps) for (const a of [].concat(s.act || [])) a(H);
  }

  const lab5 = {
    id: 'lab5', theme: 'labs', level: L2, title: 'Lab 5 – Sekventiella kretsar',
    summary: 'Bygger vidare på lab 4: avkodaren 4555 väljer position, D-vippor (74HC74) blir en 2-bitars räknare och en SR-vippa av NAND-grindar tar bort knappstudsen.',
    settings: { speed: 0.002, tdiv: 5e-4 },
    start: lab4End,
    solution: lab5Solution,
    steps: [
      {
        title: 'Uppgift 2.2.1 – Avkodaren 4555 och ULN2003',
        text: 'Kretsen från lab 4 är redan uppkopplad. Placera en [[ic:4555]] och koppla utgångarna <b>1Q0–1Q3</b> till ULN2003:s ingångar 1B–4B (ta bort logikingångarna där). ~1E (EN, stift 1) → jord, VDD → +5 V, VSS → jord. Styr ingångarna <b>1A</b> och <b>1B</b> med logikingångar [[logicin]] och testa alla fyra kombinationerna (Uppgift 2.3.3).',
        hint: 'I labbet görs nollor med pull-down-motstånd och ettor med en tråd till +5 V – logikingångarna gör samma sak här.',
        act: [() => {}, (H) => { H.get('sa').props.state = true; }, (H) => { H.get('sa').props.state = false; H.get('sb').props.state = true; }, (H) => { H.get('sa').props.state = true; }],
        check(q, mem) {
          const d = q.ic('4555'), uln = q.ic('ULN2003'), disp = q.one('seg7x4');
          if (!d) return false;
          if (!uln || !disp) return 'Kretsen från lab 4 behövs (ULN2003 och displayen).';
          const pw = power(q, d, 'VDD', 'VSS');
          if (pw) return pw;
          if (logic(q, d, '~1E')) return 'Koppla ~1E (EN, stift 1) till jord – annars är alla utgångar låga.';
          const u = ulnChannels(q, uln, disp);
          if (u.miss != null) return `Displayens katod D${u.miss + 1} ska gå till en utgång på ULN2003.`;
          const outs = ['1Q0', '1Q1', '1Q2', '1Q3'].map((p) => q.n(d, p));
          const bad = u.ch.findIndex((c) => !outs.includes(q.n(uln, c + 'B')));
          if (bad >= 0) return `Koppla 4555:s utgångar 1Q0–1Q3 till ULN2003:s ingångar – position ${bad + 1} styrs inte av 4555.`;
          const lit = litPos(q, disp);
          if (lit.length !== 1) return `Exakt en position ska lysa – nu lyser ${lit.length}.`;
          mem['c' + num(q, d, ['1A', '1B'])] = 1;
          const n = Object.keys(mem).length;
          return n >= 4 || `${n} av 4 kombinationer på 1B 1A testade.`;
        },
        ok: 'BA = 00 tänder position 1, 01 position 2, 10 position 3 och 11 position 4: en "1-av-4"-avkodare. EN måste vara 0 (aktivt låg) – annars är alla utgångar låga.',
      },
      {
        title: 'Uppgift 3.2.1 – D-vippan med mikrobrytare',
        text: 'Placera en [[ic:7474]] (74HC74) och spänningsmata den (VCC stift 14, GND stift 7). Koppla den första vippan enligt figur 3-1: <b>D</b> (stift 2) till <b>~Q</b> (stift 6), ~CLR och ~PRE till +5 V. En tryckknapp [[button]] med pull-up (10 kΩ) ger klockpulsen på <b>CLK</b> (stift 3): knappen sluter till jord. En lysdiod med resistor på <b>Q</b> (stift 5).',
        hint: 'Pull-up som i lab 2: 10 kΩ från klockingången till +5 V, knappen från klockingången till jord.',
        act: [press('btn'), release('btn')],
        actTime: 0.006,
        check(q, mem) {
          const t = toggleFF(q);
          if (!t) return false;
          const pw = power(q, t.u, 'VCC', 'GND');
          if (pw) return pw;
          if (!t.f) return 'Koppla D (stift 2) till ~Q (stift 6) – då byter vippan läge vid varje klockpuls.';
          const k = t.f.k;
          if (!logic(q, t.u, `~${k}CLR`) || !logic(q, t.u, `~${k}PRE`)) return '~CLR och ~PRE ska vara 1 (+5 V).';
          if (!hasLed(q, t.f.q)) return 'Koppla en lysdiod med resistor från Q (stift 5) till jord.';
          if (!pulledUp(q, t.f.clk)) return 'Klockingången behöver ett pull-up-motstånd (10 kΩ) till +5 V.';
          if (!q.all('button').some((b) => q.across(b, t.f.clk, 0))) return 'Koppla tryckknappen mellan klockingången och jord.';
          const v = q.v(t.f.clk);
          if (v > 4.5) mem.hi = 1;
          if (v < 0.5) mem.lo = 1;
          return mem.hi && mem.lo ? true : 'Tryck på knappen och släpp – klockingången ska växla mellan ca 5 V och 0 V.';
        },
        ok: 'Klockingången är 1 i vila och 0 när knappen är nedtryckt. Vippan byter läge på den <i>stigande</i> flanken – alltså när knappen släpps.',
      },
      {
        title: 'Uppgift 3.2.2 – Knappstuds',
        text: 'Slå på <b>Contact bounce</b> för tryckknappen (inspektorn) och tryck flera gånger. Byter lysdioden läge vid varje tryck?',
        hint: 'Sänk gärna simuleringshastigheten och titta på klockingången i oscilloskopet medan du trycker.',
        act: presses('btn', 4),
        actTime: 0.006,
        check(q, mem) {
          const t = toggleFF(q);
          if (!t || !t.f) return false;
          const btn = q.all('button').find((b) => q.across(b, t.f.clk, 0));
          if (!btn) return 'Tryckknappen på klockingången behövs.';
          if (!btn.props.bounce) return 'Slå på <b>Contact bounce</b> för knappen – en riktig mikrobrytare studsar.';
          const seq = cycles(mem, !!btn.state, q.v(t.f.q) > 2.5 ? 1 : 0);
          if (seq.length >= 3 && seq.some((x, i) => i && x === seq[i - 1])) return true;
          return seq.length >= 7 || `Tryck på knappen flera gånger (${seq.length} tryck hittills) – byter lysdioden läge varje gång?`;
        },
        ok: 'Ibland händer ingenting! Kontakten studsar några gånger under ca 2 ms, och varje studs ger en extra klockflank. Ett jämnt antal flanker = vippan hamnar där den var.',
      },
      {
        title: 'Uppgift 3.2.3 – SR-vippa mot knappstuds',
        text: 'Bygg figur 3-2 med en [[ic:7400]]: två NAND-grindar korskopplade till en SR-vippa. Mikrobrytaren [[spdt]] (<b>Momentary</b> och <b>Contact bounce</b> på): COM till jord, <b>NC (A)</b> till RESET-ingången och <b>NO (B)</b> till SET-ingången, båda med pull-up 10 kΩ. Flytta D-vippans klocka från tryckknappen till SR-vippans utgång.',
        hint: 'Mikrobrytaren vilar på A (NC) och går till B (NO) så länge du håller ned musknappen på den.',
        act: [release('btn'), relabel('lblCLK', 'SRO'), ...presses('sw', 4)],
        actTime: 0.006,
        check(q, mem) {
          const sr = srLatch(q);
          if (!sr) return false;
          if (typeof sr === 'string') return sr;
          if (!sr.sw.props.momentary) return 'Ställ in brytaren som <b>Momentary</b> – en mikrobrytare vilar på NC (A).';
          if (!sr.sw.props.bounce) return 'Slå på Contact bounce för brytaren – annars syns ingen skillnad.';
          const t = toggleFF(q);
          if (!t || !t.f) return 'D-vippan från förra uppgiften behövs.';
          if (!sr.outs.includes(t.f.clk)) return 'Koppla SR-vippans utgång till D-vippans klockingång (stift 3).';
          const seq = cycles(mem, !!sr.sw.state, q.v(t.f.q) > 2.5 ? 1 : 0);
          if (seq.length < 4) return `Tryck på brytaren några gånger (${seq.length} av 4).`;
          return seq.every((x, i) => !i || x !== seq[i - 1]) || 'Lysdioden bytte inte läge vid varje tryck – kontrollera SR-vippan.';
        },
        ok: 'Nu byter lysdioden läge vid varje tryck. SR-vippan ändrar läge vid första kontakten och bryr sig inte om studsarna: när kontakten släpper en kort stund är båda ingångarna 1, och då behåller vippan sitt läge.',
      },
      {
        title: 'Uppgift 4.2.1 – 2-bitars räknare',
        text: 'Koppla den andra vippan enligt figur 4-1: <b>2D</b> (stift 12) till <b>~2Q</b> (stift 8), <b>2CLK</b> (stift 11) till <b>~1Q</b> (stift 6), ~2CLR och ~2PRE till +5 V, och en lysdiod på <b>2Q</b> (stift 9). Tryck på mikrobrytaren och följ det binära talet BA på lysdioderna.',
        hint: 'A = 1Q är minst signifikant bit, B = 2Q mest signifikant.',
        act: presses('sw', 5),
        actTime: 0.006,
        check(q, mem) {
          const t = toggleFF(q);
          if (!t || !t.f) return false;
          const c = counter(q);
          if (!c) return 'Koppla 2D (stift 12) till ~2Q (stift 8) och 2CLK (stift 11) till ~1Q (stift 6).';
          if (!logic(q, c.u, `~${c.msb.k}CLR`) || !logic(q, c.u, `~${c.msb.k}PRE`)) return '~2CLR och ~2PRE ska vara 1 (+5 V).';
          if (!hasLed(q, c.msb.q)) return 'Koppla en lysdiod med resistor på 2Q (stift 9).';
          const seq = cycles(mem, anyPressed(q), countVal(q, c));
          if (seq.length < 5) return `Tryck på mikrobrytaren och följ räkningen (${seq.length} av 5 tryck).`;
          return seq.every((x, i) => !i || x === (seq[i - 1] + 1) % 4) || `Räknaren gick ${seq.join(' → ')} – den ska räkna 0, 1, 2, 3, 0 …`;
        },
        ok: 'BA räknar 00 → 01 → 10 → 11 → 00. Den andra vippan klockas när ~1Q går från 0 till 1, dvs. när 1Q går från 1 till 0 – varannan klockpuls. Räknaren startar på ett slumpmässigt tal: vipporna har inget bestämt läge när spänningen slås på.',
      },
      {
        title: 'Uppgift 4.3.3 – Räknaren styr positionen',
        text: 'Ta bort logikingångarna på 4555 och koppla <b>1Q</b> (A) till 4555:s <b>1A</b> och <b>2Q</b> (B) till <b>1B</b>. Tryck på mikrobrytaren: siffran ska flytta ett steg för varje tryck.',
        hint: 'Siffran som visas kommer fortfarande från tumhjulet.',
        act: [(H) => { toLabel(H, 'sa', 'CNTA'); toLabel(H, 'sb', 'CNTB'); }, ...presses('sw', 5)],
        actTime: 0.006,
        check(q, mem) {
          const d = q.ic('4555'), c = counter(q), disp = q.one('seg7x4');
          if (!d || !c || !disp) return false;
          if (q.n(d, '1A') !== c.lsb.q || q.n(d, '1B') !== c.msb.q) return 'Koppla 1Q (stift 5) till 4555:s 1A och 2Q (stift 9) till 1B.';
          const lit = litPos(q, disp);
          if (lit.length !== 1) return `Exakt en position ska lysa – nu lyser ${lit.length}.`;
          const seq = cycles(mem, anyPressed(q), lit[0]);
          if (seq.length < 5) return `Tryck på mikrobrytaren (${seq.length} av 5 tryck).`;
          if (new Set(seq).size < 4) return 'Siffran ska besöka alla fyra positionerna.';
          return seq.every((x, i) => !i || x !== seq[i - 1]) || 'Siffran ska flytta vid varje tryck.';
        },
        ok: 'Siffran vandrar mellan positionerna: räknaren ger BA, 4555 gör om BA till en av fyra utgångar och ULN2003 jordar motsvarande katod.',
      },
      {
        title: 'Uppgift 4.3.4 – Koppla förbi SR-vippan',
        text: 'Flytta klockledningen från SR-vippans utgång till en av dess ingångar, t.ex. <b>SET</b> (mikrobrytarens NO-kontakt med pull-up). Tryck några gånger – hur beter sig räknaren nu?',
        hint: 'Studsarna går nu rakt in i räknaren.',
        act: [relabel('lblCLK', 'SET'), ...presses('sw', 6)],
        actTime: 0.006,
        check(q, mem) {
          const sr = srLatch(q), c = counter(q);
          if (!sr || typeof sr === 'string' || !c) return false;
          if (![q.n(sr.sw, 'A'), q.n(sr.sw, 'B')].includes(c.lsb.clk)) return 'Koppla räknarens klockingång direkt till en av brytarens kontakter (SET eller RESET).';
          const seq = cycles(mem, !!sr.sw.state, countVal(q, c));
          if (seq.length >= 2 && seq.some((x, i) => i && x !== (seq[i - 1] + 1) % 4)) return true;
          return seq.length >= 7 || `Tryck några gånger (${seq.length} tryck) – räknar den ett steg i taget?`;
        },
        ok: 'Räknaren hoppar flera steg (eller inga) per tryck: varje studs räknas. Därför behövs avstudsning – med en SR-vippa som här, ett RC-filter med Schmitt-trigger eller i mjukvara.',
      },
      {
        title: 'Koppla tillbaka – redo för redovisning',
        text: 'Koppla tillbaka klockledningen till SR-vippans utgång och kontrollera att räknaren åter räknar ett steg per tryck.',
        hint: 'Kretsen används i lab 6 – spara den (Ctrl+S).',
        act: [relabel('lblCLK', 'SRO'), ...presses('sw', 4)],
        actTime: 0.006,
        check(q, mem) {
          const sr = srLatch(q), c = counter(q);
          if (!sr || typeof sr === 'string' || !c) return false;
          if (!sr.outs.includes(c.lsb.clk)) return 'Koppla räknarens klockingång till SR-vippans utgång igen.';
          const seq = cycles(mem, !!sr.sw.state, countVal(q, c));
          if (seq.length < 4) return `Tryck några gånger (${seq.length} av 4).`;
          return seq.every((x, i) => !i || x === (seq[i - 1] + 1) % 4) || 'Räknaren ska räkna ett steg per tryck.';
        },
        ok: 'Klart! Positionen styrs av räknaren och siffran av tumhjulet. I lab 6 ersätts mikrobrytaren av en oscillator – och då kan alla fyra positioner visa olika siffror.',
      },
    ],
  };

  /* ================= Lab 6 ================= */
  /** Gates of every 7414 as nodes {u, k, a, y}. */
  const schmitts = (q) => icOf(q, '7414').flatMap((u) => [1, 2, 3, 4, 5, 6].map((k) => ({ u, k, a: q.n(u, k + 'A'), y: q.n(u, k + 'Y') })));
  /** RC oscillator: a 7414 gate with R from output to input and C from input to ground. */
  function oscillator(q) {
    for (const g of schmitts(q)) {
      if (g.a == null || g.y == null || g.a === g.y) continue;
      const r = q.all('res').find((x) => q.across(x, g.a, g.y));
      const cap = q.all('cap', 'ecap').find((x) => q.across(x, g.a, 0));
      if (r && cap) return { g, r, cap, f: 1 / (2 * Math.log(1.5) * r.props.R * cap.props.C) };
    }
    return null;
  }
  const fmtHz = (f) => U.fmt(f, 'Hz', 3);
  /**
   * Is the oscillator running? The capacitor voltage stays inside the hysteresis band (2–3 V) only
   * while it oscillates – one sample suffices, so it cannot alias with the check rate. Output
   * levels seen over time count too.
   */
  function swings(q, mem, o) {
    const va = q.v(o.g.a), vy = q.v(o.g.y);
    if (vy > 4) mem.hi = 1;
    if (vy < 1) mem.lo = 1;
    return (va > 1.6 && va < 3.4 && q.v(q.n(o.g.u, 'VCC')) > 4.5) || !!(mem.hi && mem.lo);
  }
  /** Remove the parts (and wires) inside a rectangle – unplugging a section of the breadboard. */
  function unplug(H, x1, y1, x2, y2) {
    const inside = (x, y) => x >= x1 && x <= x2 && y >= y1 && y <= y2;
    H.doc.comps = H.doc.comps.filter((c) => !inside(c.x, c.y));
    H.doc.wires = H.doc.wires.filter((w) => !(inside(w.x1, w.y1) && inside(w.x2, w.y2)));
  }
  const DIGITS = [1, 9, 8, 4];
  /** Store digit `v` at address `a`: thumbwheel, DIP switches, press and release the write button. */
  const program = (a, v) => [
    (H) => { H.get('tw').props.value = v; H.get('dipa').props.closed = !!(a & 1); H.get('dipb').props.closed = !!(a & 2); },
    press('wbtn'), release('wbtn'),
  ];

  /** Lab 6 additions to the lab 5 circuit: 7414 (threshold test, oscillator, write button), 74670, DIP switches. */
  function lab6Add(c, w, H) {
    const L = layout(c, w);
    const st = c('ic', 80, 40, { id: 'st', label: 'U6', props: { ic: '7414' } });
    L.pins(st, { VCC: '5V', GND: 'GND', '1A': 'WRB', '1Y': 'GW', '2A': 'VT', '2Y': 'VTOUT', '3A': 'OSCIN', '3Y': 'OSC' });
    // Uppgift 3.3.2: an adjustable supply on gate 2
    L.pins(c('vdc', 62, 32, { id: 'vt', label: 'V2', props: { V: 0 } }), { '+': 'VT', '−': 'GND' });
    L.stub(c('probe', 56, 34), 'tip', 'VT'); L.stub(c('probe', 66, 24), 'tip', 'VTOUT');
    // Uppgift 3.3.3: oscillator R (10 kΩ) and C (1 µF) on gate 3
    L.pins(c('res', 64, 64, { id: 'rosc', label: 'R17', props: { R: 10000 } }), { 0: 'OSC', 1: 'OSCIN' });
    L.pins(c('cap', 72, 68, { rot: 1, label: 'C1', props: { C: 1e-6 } }), { 0: 'OSCIN', 1: 'GND' });
    L.stub(c('probe', 56, 70), 'tip', 'OSCIN'); L.stub(c('probe', 60, 70), 'tip', 'OSC');
    // Moment 5: 74HC670, DIP switches for the write address, write button through the 7414
    const m = c('ic', 120, 40, { id: 'mem', label: 'U7', props: { ic: '74670' } });
    L.pins(m, { D0: 'BCD1', D1: 'BCD2', D2: 'BCD4', D3: 'BCD8', WA: 'WA', WB: 'WB', '~GW': 'GW', RA: 'CNTA', RB: 'CNTB', '~GR': 'GND', Q0: 'MQ0', Q1: 'MQ1', Q2: 'MQ2', Q3: 'MQ3', VCC: '5V', GND: 'GND' });
    [['dipa', 'WA', 60], ['dipb', 'WB', 70]].forEach(([id, net, y], k) => {
      L.pins(c('switch', 100, y, { id, label: 'S' + (4 + k) }), { 0: '5V', 1: net });
      L.pins(c('res', 108, y + 2, { rot: 1, label: 'R' + (18 + k), props: { R: 10000 } }), { 0: net, 1: 'GND' });
    });
    L.pins(c('button', 100, 80, { id: 'wbtn', label: 'S6' }), { 0: '5V', 1: 'WRB' });
    L.pins(c('res', 108, 82, { rot: 1, label: 'R20', props: { R: 10000 } }), { 0: 'WRB', 1: 'GND' });
  }
  function lab6Solution(c, w, H) { lab5End(c, w, H); lab6Add(c, w, H); }

  const lab6 = {
    id: 'lab6', theme: 'labs', level: L3, title: 'Lab 6 – Oscillator och minne',
    summary: 'Bygger vidare på lab 5: en Schmitt-trigger (74HC14) blir en RC-oscillator som driver räknaren, och ett 4 × 4-bitars minne (74HC670) lagrar en siffra per position.',
    settings: { speed: 1, tdiv: 2e-3 },
    start: lab5End,
    solution: lab6Solution,
    steps: [
      {
        title: 'Uppgift 3.3.2 – Schmitt-triggerns trösklar',
        text: 'Placera en [[ic:7414]] (74HC14) och spänningsmata den (VCC stift 14, GND stift 7). Koppla ett justerbart aggregat [[vdc]] till en ingång (t.ex. <b>1A</b>, stift 1) och mät ingången och utgången (stift 2) med prober [[probe]]. Öka spänningen sakta från 0 V tills utgången slår om, och sänk den sedan tills den slår om igen. (Gå inte över 5 V!)',
        hint: 'Använd steg på 0.1 V nära omslagen. Notera båda spänningarna.',
        act: [(H) => { H.get('vt').props.V = 2.6; }, (H) => { H.get('vt').props.V = 3.5; }, (H) => { H.get('vt').props.V = 2.4; }],
        check(q, mem) {
          const gs = schmitts(q);
          if (!gs.length) return false;
          const pw = power(q, gs[0].u, 'VCC', 'GND');
          if (pw) return pw;
          for (const g of gs) {
            const s = sources(q).find((x) => x.p === g.a && x.m === 0);
            if (!s) continue;
            if (!q.probed(g.a) || !q.probed(g.y)) return 'Mät både ingången och utgången med prober.';
            const vin = q.v(g.a);
            if (vin > 5.5) return 'Gå inte över 5 V!';
            const k = 'g' + g.u.id + g.k, m = (mem[k] = mem[k] || { hi: -Infinity, lo: Infinity });
            if (q.v(g.y) > 2.5) m.hi = Math.max(m.hi, vin); else m.lo = Math.min(m.lo, vin);
            if (m.lo < m.hi && m.hi > 1.5) return true;
            return m.lo === Infinity ? 'Öka spänningen sakta tills utgången slår om till 0.' : 'Sänk nu spänningen sakta tills utgången slår om igen.';
          }
          return 'Koppla aggregatets + till en ingång på 7414 (och − till jord).';
        },
        ok: 'Utgången slår om till 0 vid ca <b>3.0 V</b> när spänningen ökar (V<sub>T+</sub>), men tillbaka till 1 först vid ca <b>2.0 V</b> när den minskar (V<sub>T−</sub>). Skillnaden kallas <b>hysteres</b> – den gör att brus kring en tröskel inte ger flera omslag.',
      },
      {
        title: 'Uppgift 3.3.3–3.3.4 – RC-oscillatorn',
        text: 'Bygg figur 3-1 på en annan grind, t.ex. ingång <b>3A</b> (stift 5) och utgång <b>3Y</b> (stift 6): en resistor på <b>10 kΩ</b> från utgången till ingången och en kondensator [[cap]] på <b>1 µF</b> från ingången till jord. Mät ingången och utgången med prober och titta i oscilloskopet.',
        hint: 'Ställ oscilloskopet på 2 ms/div. Kondensatorn laddas upp mot 5 V tills ingången når V<sub>T+</sub>; då slår utgången om och laddar ur den mot 0 V till V<sub>T−</sub>.',
        check(q, mem) {
          const o = oscillator(q);
          if (!o) return schmitts(q).length && q.one('cap', 'ecap') ? 'Koppla resistorn mellan utgång och ingång på samma grind och kondensatorn från ingången till jord.' : false;
          if (!q.near(o.r.props.R, 10000, 0.1)) return 'Börja med R = 10 kΩ.';
          if (!q.probed(o.g.a) || !q.probed(o.g.y)) return 'Mät både ingången (kondensatorn) och utgången med prober.';
          return swings(q, mem, o) || 'Utgången ska växla mellan 0 och 5 V – kontrollera kopplingen.';
        },
        ok: 'Utgången är en fyrkantsvåg på 5 V<sub>p-p</sub>; ingången är en "sågtand" mellan 2 och 3 V – precis trösklarna från förra uppgiften. Periodtiden blir T = 2·R·C·ln(1.5) ≈ 0.81·RC = 8.1 ms, alltså <b>f ≈ 123 Hz</b>.',
      },
      {
        title: 'Uppgift 3.3.5 – Andra frekvenser',
        text: 'Byt resistorn mot andra värden, t.ex. <b>1 kΩ</b> eller <b>100 kΩ</b>. Räkna först ut frekvensen, mät den sedan med oscilloskopet (ändra tidbasen).',
        hint: 'f = 1 / (0.81·R·C). Tio gånger större R ger tio gånger lägre frekvens.',
        act: (H) => { H.get('rosc').props.R = 1000; },
        check(q, mem) {
          const o = oscillator(q);
          if (!o) return 'Oscillatorn behövs.';
          if (q.near(o.r.props.R, 10000, 0.1)) return 'Byt resistorn mot ett annat värde (t.ex. 1 kΩ eller 100 kΩ).';
          return swings(q, mem, o) || `Beräknad frekvens: ${fmtHz(o.f)} – kontrollera i oscilloskopet.`;
        },
        ok: 'Med 1 kΩ blir f ≈ 1.2 kHz, med 100 kΩ ≈ 12 Hz och med 1 MΩ ≈ 1.2 Hz. Frekvensen är omvänt proportionell mot R·C.',
      },
      {
        title: 'Uppgift 4.2 – Oscillatorn driver räknaren',
        text: 'Ta bort 7400, mikrobrytaren och tryckknappen från lab 5. Koppla oscillatorns utgång till räknarens klockingång (1CLK, stift 3) och byt resistorn till <b>1 MΩ</b>. Siffran ska nu flytta ett steg ungefär en gång per sekund.',
        hint: 'Med 1 MΩ och 1 µF blir f ≈ 1.2 Hz.',
        act: (H) => { unplug(H, 0, 30, 30, 82); unplug(H, 30, 62, 52, 82); H.get('lblCLK').props.name = 'OSC'; H.get('rosc').props.R = 1e6; },
        testTime: 5,
        check(q, mem) {
          const o = oscillator(q), c = counter(q), disp = q.one('seg7x4');
          if (!o || !c || !disp) return false;
          if (c.lsb.clk !== o.g.y) return 'Koppla oscillatorns utgång till räknarens klockingång (1CLK, stift 3).';
          if (o.r.props.R < 1e5) return `Med ${U.fmt(o.r.props.R, 'Ω')} går det för fort att se – använd 1 MΩ.`;
          const lit = litPos(q, disp);
          if (lit.length > 1) return 'Bara en position ska lysa åt gången.';
          if (lit.length === 1) mem['p' + lit[0]] = 1;
          const n = Object.keys(mem).length;
          return n >= 4 || `Siffran har visats på ${n} av 4 positioner – vänta.`;
        },
        ok: 'Räknaren räknar nu av sig själv, och siffran vandrar från vänster till höger om och om igen.',
      },
      {
        title: 'Uppgift 5.2 – Minneskretsen 74HC670',
        text: 'Koppla in en [[ic:74670]] enligt figur 1-2: <b>D0–D3</b> från tumhjulet (1, 2, 4, 8), <b>Q0–Q3</b> till 4511:s A–D (i stället för tumhjulet), läsadressen <b>RA</b>/<b>RB</b> från räknaren (A, B), <b>~GR</b> till jord. Skrivadressen <b>WA</b>/<b>WB</b> från två DIP-switchar [[switch]] mot +5 V med pull-down 10 kΩ. <b>~GW</b> från en grind i 7414 vars ingång har en "strömbrytare" [[button]] mot +5 V och pull-down.',
        hint: 'När knappen trycks blir 7414:s ingång 1 och utgången 0 – ~GW är aktivt låg, så då skrivs siffran in.',
        act: (H) => { [0, 1, 2, 3].forEach((k) => { H.get('lblDec' + k).props.name = 'MQ' + k; }); },
        check(q) {
          const m = q.ic('74670');
          if (!m) return false;
          const pw = power(q, m, 'VCC', 'GND');
          if (pw) return pw;
          const tw = q.one('bcdsw'), dec = q.ic('4511'), c = counter(q);
          if (!tw || !dec || !c) return 'Tumhjulet, 4511 och räknaren från lab 5 behövs.';
          const bad = (pins, nodes) => pins.findIndex((p, i) => q.n(m, p) == null || q.n(m, p) !== nodes[i]);
          let i = bad(['D0', 'D1', 'D2', 'D3'], ['1', '2', '4', '8'].map((p) => q.n(tw, p)));
          if (i >= 0) return `Koppla D${i} till tumhjulets pinne ${1 << i}.`;
          i = bad(['Q0', 'Q1', 'Q2', 'Q3'], ['A', 'B', 'C', 'D'].map((p) => q.n(dec, p)));
          if (i >= 0) return `Koppla Q${i} till 4511:s ingång ${'ABCD'[i]} – och ta bort tumhjulets tråd dit.`;
          if (q.n(m, 'RA') !== c.lsb.q || q.n(m, 'RB') !== c.msb.q) return 'Koppla läsadressen: RA från räknarens A (1Q) och RB från B (2Q).';
          if (!q.gnd(m, '~GR')) return 'Koppla ~GR (stift 11) till jord – annars är utgångarna avstängda.';
          for (const p of ['WA', 'WB']) {
            const n = q.n(m, p);
            if (!q.all('res').some((r) => r.props.R >= 1000 && q.across(r, n, 0))) return `${p} behöver ett pull-down-motstånd (10 kΩ).`;
            if (!q.all('switch').some((s) => q.touches(s, n) && atV(q, q.other(s, n), 5))) return `Koppla en DIP-switch från +5 V till ${p}.`;
          }
          const g = schmitts(q).find((x) => x.y === q.n(m, '~GW'));
          if (!g) return 'Koppla ~GW (stift 12) till utgången på en grind i 7414.';
          if (!q.all('button').some((b) => q.touches(b, g.a) && atV(q, q.other(b, g.a), 5))) return 'Koppla strömbrytaren (tryckknapp) från +5 V till grindens ingång.';
          if (!q.all('res').some((r) => r.props.R >= 1000 && q.across(r, g.a, 0))) return 'Grindens ingång behöver ett pull-down-motstånd.';
          return true;
        },
        ok: 'Minnet är inkopplat. Vid start innehåller det slumpmässiga värden – koder över 9 ger släckt position.',
      },
      {
        title: 'Uppgift 5.3.2 – Snabbare oscillator',
        text: 'Byt oscillatorns resistor från 1 MΩ till <b>1 kΩ</b>. Vad händer på displayen?',
        hint: 'Positionerna byts nu över tusen gånger per sekund.',
        act: (H) => { H.get('rosc').props.R = 1000; },
        check(q, mem) {
          const o = oscillator(q), c = counter(q);
          if (!o || !c || !q.ic('74670')) return false;
          if (o.r.props.R > 1e4) return 'Byt resistorn till 1 kΩ.';
          if (c.lsb.clk !== o.g.y) return 'Oscillatorn ska fortfarande driva räknaren.';
          return swings(q, mem, o) || 'Oscillatorn svänger inte – kontrollera kopplingen.';
        },
        ok: 'Positionerna byts så snabbt att ögat inte hinner se det: alla fyra ser ut att lysa samtidigt. Det kallas <b>multiplexing</b> – en avkodare och sju ledningar räcker för alla fyra siffrorna.',
      },
      {
        title: 'Uppgift 5.3.3 – Programmera fyra siffror',
        text: 'Lagra en siffra per position: ställ in siffran på tumhjulet, adressen (WB WA) med DIP-switcharna och tryck på strömbrytaren. Programmera <b>fyra olika siffror</b>.',
        hint: 'Adress 00 är position 1, 01 position 2 osv. – samma som räknaren.',
        act: [0, 1, 2, 3].flatMap((a) => program(a, DIGITS[a])),
        actTime: 0.1,
        check(q, mem) {
          const m = q.ic('74670'), disp = q.one('seg7x4');
          if (!m || !disp) return false;
          // the words stored in the 74670 (its model keeps them as state.m)
          const st = q.st(m), e = st && st.els.find((x) => x.state && Array.isArray(x.state.m));
          if (!e) return false;
          const wds = e.state.m;
          if (wds.every((x) => x <= 9) && new Set(wds).size === 4) return true;
          return `Minnet innehåller ${wds.map((x) => (x <= 9 ? x : '·')).join('')} – programmera fyra olika siffror (· = ingen siffra).`;
        },
        ok: 'Displayen visar fyra olika siffror – lagrade i minnet och visade en i taget, så snabbt att de ser ut att lysa samtidigt. (Uppgift 5.3.4: två 74HC670 med gemensamma adresser och styrsignaler ger 8 bitar per adress.)',
      },
    ],
  };

  /* ================= Lab 7 ================= */
  /** The 8-bit counter of two cascaded 4029s: {lo, hi, bits (8 nodes, LSB first), N} or a message. */
  function counter8(q) {
    const cs = icOf(q, '4029');
    if (cs.length < 2) return cs.length ? 'Placera en andra 4029.' : null;
    for (const lo of cs) for (const hi of cs) {
      if (lo === hi || q.n(hi, '~CI') !== q.n(lo, '~CO')) continue;
      const bits = [lo, hi].flatMap((u) => ['Q1', 'Q2', 'Q3', 'Q4'].map((p) => q.n(u, p)));
      return { lo, hi, bits, N: bits.reduce((a, n, k) => a + ((q.v(n) > 2.5 ? 1 : 0) << k), 0) };
    }
    return 'Kaskadkoppla räknarna: ~CO (COUT, stift 7) på den första till ~CI (CIN, stift 5) på den andra.';
  }
  /** Setup of a 4029 as an up-counting binary counter; returns a message or null. */
  function setup4029(q, u, first) {
    const pw = power(q, u, 'VDD', 'VSS');
    if (pw) return pw;
    if (!logic(q, u, 'U/D')) return 'Koppla UP/DN (stift 10) till +5 V – räkna uppåt.';
    if (!logic(q, u, 'B/D')) return 'Koppla BIN/DEC (stift 9) till +5 V – binärräknare.';
    if (!q.gnd(u, 'PE')) return 'Koppla PREEN (PE, stift 1) till jord.';
    if (first && !q.gnd(u, '~CI')) return 'Koppla CIN (~CI, stift 5) på den första räknaren till jord.';
    return null;
  }
  /** Value on a set of nodes (LSB first). */
  const word = (q, nodes) => nodes.reduce((a, n, k) => a + ((q.v(n) > 2.5 ? 1 : 0) << k), 0);
  const QS = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => 'Q' + k);
  const relabelAll = (ids, names) => (H) => ids.forEach((id, k) => { H.get(id).props.name = names[k]; });
  const LEDS = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => 'lblL' + k);
  const CLKS = ['lblC1', 'lblC2'];

  function lab7Solution(c, w) {
    const L = layout(c, w);
    L.supply(0, 0, '5V', 5, 'V1');
    // Oscillator (74HC14 gate 3) – drives the counters from Moment 3
    L.pins(c('ic', 20, 30, { id: 'st7', label: 'U1', props: { ic: '7414' } }), { VCC: '5V', GND: 'GND', '3A': 'OSCIN', '3Y': 'OSC' });
    L.pins(c('res', 6, 44, { id: 'rosc7', label: 'R1', props: { R: 10000 } }), { 0: 'OSC', 1: 'OSCIN' });
    L.pins(c('cap', 14, 48, { rot: 1, label: 'C1', props: { C: 1e-6 } }), { 0: 'OSCIN', 1: 'GND' });
    L.stub(c('probe', 2, 52), 'tip', 'OSC');
    // Micro switch with pull-up as a hand clock (Uppgift 2.3.1)
    L.stub(c('res', 30, 44, { rot: 1, label: 'R2', props: { R: 10000 } }), 0, '5V');
    c('button', 30, 50, { id: 'btn7a', rot: 1, label: 'S1' }); w(30, 46, 30, 48); c('gnd', 30, 52);
    w(30, 46, 32, 46); L.tag(32, 46, 'BTN');
    // Two cascaded 4029: binary, up, PE low; ~CO of the low counter to ~CI of the high one
    const lo = c('ic', 60, 30, { id: 'cntL', label: 'U2', props: { ic: '4029' } });
    const hi = c('ic', 90, 30, { id: 'cntH', label: 'U3', props: { ic: '4029' } });
    L.pins(lo, { '~CI': 'GND', PE: 'GND', 'U/D': '5V', 'B/D': '5V', Q1: 'C0', Q2: 'C1', Q3: 'C2', Q4: 'C3', '~CO': 'CARRY', VDD: '5V', VSS: 'GND' });
    L.pins(hi, { '~CI': 'CARRY', PE: 'GND', 'U/D': '5V', 'B/D': '5V', Q1: 'C4', Q2: 'C5', Q3: 'C6', Q4: 'C7', VDD: '5V', VSS: 'GND' });
    L.stub(lo, 'CLK', 'BTN').id = 'lblC1'; L.stub(hi, 'CLK', 'BTN').id = 'lblC2';
    // LED array with 8 × 220 Ω (first on the counter, later on the latch)
    for (let k = 0; k < 8; k++) {
      const y = 4 + 3 * k;
      L.stub(c('led', 122, y, { label: 'D' + (k + 1) }), 'A', 'C' + k).id = 'lblL' + k;
      w(124, y, 126, y); L.stub(c('res', 128, y, { label: 'R' + (3 + k), props: { R: 220 } }), 1, 'GND');
    }
    // TLC7524 in voltage mode: reference on OUT1, analog output on REF (pin 15)
    const dac = c('ic', 60, 70, { id: 'dac', label: 'U4', props: { ic: 'TLC7524' } });
    L.pins(dac, { '~CS': 'GND', '~WR': 'GND', OUT2: 'GND', REF: 'DAC', VDD: '5V', GND: 'GND' });
    [0, 1, 2, 3, 4, 5, 6, 7].forEach((k) => L.stub(dac, 'DB' + k, 'C' + k));
    L.stub(dac, 'OUT1', 'V33').id = 'lblRef';
    L.pins(c('vdc', 84, 82, { id: 'v33', label: 'V2', props: { V: 3.3 } }), { '+': 'V33', '−': 'GND' });
    L.stub(c('probe', 76, 56), 'tip', 'DAC');
    L.pins(c('vmeter', 80, 92, { id: 'vmDac' }), { '+': 'DAC', '−': 'GND' });
    // LM317 reference: 270 Ω OUT→ADJ, 560 Ω ∥ 560 Ω ADJ→GND gives 2.56 V
    L.pins(c('ic', 104, 70, { id: 'reg7', label: 'U5', props: { ic: 'LM317' } }), { IN: '5V', OUT: 'VREF', ADJ: 'ADJ' });
    L.pins(c('res', 116, 76, { label: 'R11', props: { R: 270 } }), { 0: 'VREF', 1: 'ADJ' });
    L.pins(c('res', 124, 82, { rot: 1, label: 'R12', props: { R: 560 } }), { 0: 'ADJ', 1: 'GND' });
    L.pins(c('res', 130, 82, { rot: 1, label: 'R13', props: { R: 560 } }), { 0: 'ADJ', 1: 'GND' });
    L.pins(c('vmeter', 110, 92, { id: 'vmRef' }), { '+': 'VREF', '−': 'GND' });
    // 74HC574 latch between counter and LEDs, clocked by the comparator
    const lt = c('ic', 160, 30, { id: 'latch', label: 'U6', props: { ic: '74574' } });
    L.pins(lt, { '~OE': 'GND', GND: 'GND', VCC: '5V' });
    [0, 1, 2, 3, 4, 5, 6, 7].forEach((k) => { L.stub(lt, 'D' + k, 'C' + k); L.stub(lt, 'Q' + k, 'L' + k); });
    L.stub(lt, 'CLK', 'CMP').id = 'lblLatch';
    // CA3240 comparator: IN+ = DAC ramp, IN− = Vin, OUT → latch CLK
    L.pins(c('ic', 160, 70, { id: 'cmp7', label: 'U7', props: { ic: 'CA3240' } }), { OUT1: 'CMP', 'IN1-': 'VIN', 'IN1+': 'DAC', 'V-': 'GND', 'V+': '5V' });
    L.pins(c('vdc', 180, 82, { id: 'vin7', label: 'Vin', props: { V: 1 } }), { '+': 'VIN', '−': 'GND' });
    L.stub(c('probe', 146, 56), 'tip', 'CMP');
    // Micro switch with pull-up for the latch test (Uppgift 5.3.1)
    L.stub(c('res', 186, 40, { rot: 1, label: 'R14', props: { R: 10000 } }), 0, '5V');
    c('button', 186, 46, { id: 'btn7b', rot: 1, label: 'S2' }); w(186, 42, 186, 44); c('gnd', 186, 48);
    w(186, 42, 188, 42); L.tag(188, 42, 'BTN7');
  }
  /** Latched value on the 74HC574 outputs. */
  const latched = (q, lt) => word(q, QS.map((p) => q.n(lt, p)));
  /** DAC reference (OUT1) voltage and expected code for an input voltage. */
  const codeFor = (vin, vref) => Math.round((vin / vref) * 256);

  const lab7 = {
    id: 'lab7', theme: 'labs', level: L3, title: 'Lab 7 – D/A- och A/D-omvandlare',
    summary: 'En 8-bitars räknare (2 × 4029) driver en R-2R D/A-omvandlare (TLC7524). Med en referens från LM317, en komparator (CA3240) och en latch (74HC574) blir det en A/D-omvandlare.',
    settings: { speed: 1, tdiv: 0.5 },
    solution: lab7Solution,
    steps: [
      {
        title: 'Uppgift 2.2.1 – Räknare och lysdioder',
        text: 'Placera två [[ic:4029]] och koppla dem till en 8-bitars binärräknare: VDD → +5 V, VSS → jord, <b>UP/DN</b> och <b>BIN/DEC</b> → +5 V, <b>PREEN</b> → jord. <b>CIN</b> på den första räknaren → jord och dess <b>COUT</b> → CIN på den andra. Koppla de åtta utgångarna (Q1–Q4 på båda) till varsin lysdiod med 220 Ω till jord.',
        hint: 'Den första räknaren ger de fyra minst signifikanta bitarna. Båda räknarna får samma klocka.',
        check(q) {
          const c = counter8(q);
          if (!c) return false;
          if (typeof c === 'string') return c;
          const m = setup4029(q, c.lo, true) || setup4029(q, c.hi, false);
          if (m) return m;
          if (q.n(c.lo, 'CLK') !== q.n(c.hi, 'CLK')) return 'Båda räknarna ska ha samma klocka (CLK, stift 15).';
          const k = c.bits.findIndex((n) => !hasLed(q, n));
          return k < 0 || `Koppla en lysdiod (med 220 Ω) till bit ${k} (${k < 4 ? 'första' : 'andra'} räknarens Q${(k % 4) + 1}).`;
        },
        ok: 'Räknarna är kaskadkopplade: den andra räknaren räknar bara när den första står på 15 (COUT låg) – precis som en entalssiffra som slår över till tiotal.',
      },
      {
        title: 'Uppgift 2.3.1 – Stega med mikrobrytaren',
        text: 'Koppla en tryckknapp [[button]] med pull-up (10 kΩ) till räknarnas klockingångar. Tryck och följ det binära talet på lysdioderna – fortsätt förbi <b>15</b> så att den andra räknaren börjar räkna.',
        hint: 'Räknaren stegar när knappen släpps (stigande flank).',
        act: presses('btn7a', 18),
        actTime: 0.2,
        check(q, mem) {
          const c = counter8(q);
          if (!c || typeof c === 'string') return false;
          const clk = q.n(c.lo, 'CLK'), btn = q.all('button').find((b) => q.across(b, clk, 0));
          if (!btn || !pulledUp(q, clk)) return 'Koppla tryckknappen mellan klockan och jord, och 10 kΩ från klockan till +5 V.';
          const seq = cycles(mem, !!btn.state, c.N);
          if (!seq.every((x, i) => !i || x === (seq[i - 1] + 1) % 256)) return `Räknaren gick ${seq.slice(-4).join(' → ')} – ett steg per tryck. Studsar knappen?`;
          return seq.some((x) => x >= 17) || `Räknaren står på ${c.N} – tryck förbi 16.`;
        },
        ok: 'Lysdioderna visar talet binärt. Vid 15 → 16 slår COUT om och den andra räknaren stegar. PREEN måste vara 0, annars laddas talet på J1–J4 in hela tiden. Dekadräknaren räknar 0–9, binärräknaren 0–15.',
      },
      {
        title: 'Uppgift 3.3.1 – Oscillatorn',
        text: 'Bygg oscillatorn från lab 6 med en [[ic:7414]]: <b>10 kΩ</b> från utgång till ingång och <b>1 µF</b> från ingången till jord. Ta bort tryckknappen och låt oscillatorn driva räknarnas klocka.',
        hint: 'f ≈ 1 / (0.81·R·C) ≈ 120 Hz: 256 steg tar ca 2 s.',
        act: relabelAll(CLKS, ['OSC', 'OSC']),
        check(q, mem) {
          const o = oscillator(q), c = counter8(q);
          if (!o) return false;
          if (!c || typeof c === 'string') return 'Räknarna behövs.';
          if (q.n(c.lo, 'CLK') !== o.g.y) return 'Koppla oscillatorns utgång till räknarnas klockingångar (stift 15).';
          mem['n' + c.N] = 1;
          return Object.keys(mem).length >= 3 || 'Räknaren ska räkna av sig själv.';
        },
        ok: `Räknaren räknar 0–255 om och om igen. Frekvensen blir ca 120 Hz (kondensatorer har stor tolerans – 70–150 Hz är normalt).`,
      },
      {
        title: 'Uppgift 3.3.2 – D/A-omvandlaren TLC7524',
        text: 'Placera en [[ic:TLC7524]]: VDD → +5 V, GND, <b>~CS</b> och <b>~WR</b> → jord. <b>DB0–DB7</b> från räknarnas utgångar (DB0 = minst signifikant bit). Referensen <b>3.3 V</b> från ett aggregat till <b>OUT1</b> (stift 1) – kretsen används "baklänges". Mät utgången <b>REF</b> (stift 15) med en prob i oscilloskopet.',
        hint: 'Öka förstärkningen i Y-led och minska tidbasen för att se de diskreta stegen.',
        check(q) {
          const d = q.ic('TLC7524'), c = counter8(q);
          if (!d) return false;
          if (!c || typeof c === 'string') return 'Räknarna behövs.';
          const pw = power(q, d, 'VDD', 'GND');
          if (pw) return pw;
          if (!q.gnd(d, '~CS') || !q.gnd(d, '~WR')) return 'Koppla ~CS (stift 12) och ~WR (stift 13) till jord.';
          const k = c.bits.findIndex((n, i) => q.n(d, 'DB' + i) !== n);
          if (k >= 0) return `Koppla DB${k} till räknarbit ${k} (${k < 4 ? 'första' : 'andra'} räknarens Q${(k % 4) + 1}).`;
          const vr = q.v(q.n(d, 'OUT1'));
          if (!(vr > 1)) return 'Koppla referensspänningen till OUT1 (stift 1).';
          const out = q.n(d, 'REF');
          if (!q.probed(out)) return 'Mät utgången REF (stift 15) med en prob.';
          return Math.abs(q.v(out) - (vr * c.N) / 256) < 0.03 || 'Utgången följer inte räknaren – kontrollera DB-ordningen.';
        },
        ok: 'Utgången är en <b>trappa</b> från 0 till nästan 3.3 V som börjar om: en sågtand med 256 steg på 3.3 V / 256 ≈ 12.9 mV.',
      },
      {
        title: 'Uppgift 3.3.3 – Stanna räknaren och mät',
        text: 'Stanna räknaren när lysdioderna visar ett stort tal – ta bort oscillatorns <b>resistor</b> (i labbet drar man ut kondensatorn). Räkna ut vilken spänning utgången ska ha, <i>U = 3.3 V · N / 256</i>, och mät med en voltmeter [[vmeter]].',
        hint: 'Läs N från lysdioderna: bit 7 är värd 128, bit 0 är värd 1.',
        act: (H) => { const r = H.get('rosc7'); H.doc.comps.splice(H.doc.comps.indexOf(r), 1); },
        check(q, mem) {
          const d = q.ic('TLC7524'), c = counter8(q);
          if (!d || !c || typeof c === 'string') return false;
          if (mem.n !== c.N) { mem.n = c.N; mem.k = 0; } else mem.k++;
          if (mem.k < 3) return 'Stanna räknaren.';
          const out = q.n(d, 'REF'), vm = voltmeterAt(q, out);
          if (!vm) return 'Mät utgången REF med en voltmeter mot jord.';
          const want = (q.v(q.n(d, 'OUT1')) * c.N) / 256;
          return Math.abs(q.v(out) - want) < 0.02 || `Voltmetern visar ${fmtV(q.v(out))}, väntat ${fmtV(want)}.`;
        },
        ok: 'Mätt och beräknat värde stämmer. Med 3.3 V som referens blir ett steg 12.9 mV – inget "jämnt" tal, så man får räkna. Det fixar nästa moment.',
      },
      {
        title: 'Uppgift 4.2.1–4.3.3 – Referens 2.56 V med LM317',
        text: 'Sätt tillbaka oscillatorns resistor. Ersätt 3.3 V-referensen med en [[ic:LM317]] enligt figur 4-1: IN → +5 V, <b>270 Ω</b> från OUT till ADJ och två <b>560 Ω</b> parallellt från ADJ till jord. OUT → TLC7524:s OUT1. Mät referensen med en voltmeter.',
        hint: 'U = 1.25 V · (1 + R2/R1) + 50 µA · R2 med R1 = 270 Ω och R2 = 560 Ω ∥ 560 Ω = 280 Ω.',
        act: (H) => { H.c('res', 6, 44, { id: 'rosc7', label: 'R1', props: { R: 10000 } }); H.get('lblRef').props.name = 'VREF'; },
        check(q) {
          const r = q.ic('LM317'), d = q.ic('TLC7524');
          if (!r) return false;
          if (!d) return 'D/A-omvandlaren behövs.';
          if (!(q.v(q.n(r, 'IN')) > 4.5)) return 'Koppla LM317:s IN till +5 V.';
          const out = q.n(r, 'OUT');
          if (q.n(d, 'OUT1') !== out) return 'Koppla LM317:s OUT till TLC7524:s OUT1 (stift 1) i stället för 3.3 V.';
          if (!voltmeterAt(q, out)) return 'Mät referensspänningen med en voltmeter.';
          return q.near(q.v(out), 2.56, 0.02) || `Referensen är ${fmtV(q.v(out))} – välj motstånd så att den blir 2.56 V.`;
        },
        ok: 'U = 1.25 · (1 + 280/270) + 50 µA · 280 Ω ≈ 2.56 V. Nu är varje steg 2.56 V / 256 = <b>10 mV</b>: talet N motsvarar direkt N · 10 mV.',
      },
      {
        title: 'Uppgift 5.2 – Latch och komparator',
        text: 'Flytta lysdioderna till utgångarna <b>Q0–Q7</b> på en [[ic:74574]] (74HC574) och koppla räknarna till dess <b>D0–D7</b>. ~OE → jord, VCC/GND. Komparatorn: en [[ic:CA3240]] (V+ = 5 V, V− = jord) med <b>IN1+</b> (stift 3) från D/A-omvandlarens REF och <b>IN1−</b> (stift 2) från Vin (ett eget aggregat). Utgången OUT1 → latchens <b>CLK</b> (stift 11).',
        hint: 'När sågtanden passerar Vin slår komparatorn om till 1 – den stigande flanken låser räknarens värde i latchen.',
        act: relabelAll(LEDS, LEDS.map((_, k) => 'L' + k)),
        check(q) {
          const lt = q.ic('74574'), c = counter8(q), d = q.ic('TLC7524');
          if (!lt) return false;
          if (!c || typeof c === 'string' || !d) return 'Räknarna och D/A-omvandlaren behövs.';
          const pw = power(q, lt, 'VCC', 'GND');
          if (pw) return pw;
          if (!q.gnd(lt, '~OE')) return 'Koppla ~OE (stift 1) till jord – annars är utgångarna avstängda.';
          let k = c.bits.findIndex((n, i) => q.n(lt, 'D' + i) !== n);
          if (k >= 0) return `Koppla D${k} till räknarbit ${k}.`;
          k = QS.findIndex((p) => !hasLed(q, q.n(lt, p)));
          if (k >= 0) return `Flytta lysdiod ${k} till latchens Q${k}.`;
          const h = halves(q).find((x) => x.p === q.n(d, 'REF'));
          if (!h) return 'Koppla D/A-omvandlarens REF (stift 15) till komparatorns IN1+ (stift 3).';
          if (!(q.v(h.vp) > 4.5) || h.vn !== 0) return 'Spänningsmata CA3240: V+ (stift 8) till +5 V och V− (stift 4) till jord.';
          if (!sources(q).some((s) => s.p === h.m && s.m === 0)) return 'Koppla Vin från ett eget aggregat till IN1− (stift 2).';
          return q.n(lt, 'CLK') === h.o || 'Koppla komparatorns utgång (stift 1) till latchens CLK (stift 11).';
        },
        ok: 'Hela A/D-omvandlaren är uppkopplad.',
      },
      {
        title: 'Uppgift 5.3.1 – Lås med mikrobrytaren',
        text: 'Flytta tråden från komparatorns utgång till en tryckknapp med pull-up (10 kΩ) och tryck några gånger: lysdioderna ska visa räknarens värde i ögonblicket du släpper knappen – och sedan stå still.',
        hint: 'Latchen tar in D0–D7 på den stigande flanken på CLK.',
        act: [(H) => { H.get('lblLatch').props.name = 'BTN7'; }, ...presses('btn7b', 3)],
        actTime: 0.5,
        check(q, mem) {
          const lt = q.ic('74574');
          if (!lt) return false;
          const clk = q.n(lt, 'CLK'), btn = q.all('button').find((b) => q.across(b, clk, 0));
          if (!btn || !pulledUp(q, clk)) return 'Koppla latchens CLK till en tryckknapp mot jord med 10 kΩ pull-up.';
          const seq = cycles(mem, !!btn.state, latched(q, lt));
          if (seq.length < 3) return `Tryck några gånger (${seq.length} av 3).`;
          return seq.every((x, i) => !i || x !== seq[i - 1]) || 'Värdet på lysdioderna ska ändras vid varje tryck.';
        },
        ok: 'Latchen "fryser" ett värde vid varje flank. Koppla sedan tillbaka komparatorns utgång till CLK.',
      },
      {
        title: 'Uppgift 5.3.2 – Komparatorn låser',
        text: 'Koppla tillbaka komparatorns utgång till latchens CLK. Ställ Vin på ca <b>1 V</b>. Mät REF (stift 15) och komparatorns utgång (stift 1) med två prober och jämför kurvorna i oscilloskopet. Vad visar lysdioderna?',
        hint: 'Lägg kurvorna över varandra: komparatorn slår om precis där sågtanden passerar 1 V.',
        act: (H) => { H.get('lblLatch').props.name = 'CMP'; },
        check(q) {
          const lt = q.ic('74574'), d = q.ic('TLC7524');
          if (!lt || !d) return false;
          const h = halves(q).find((x) => x.p === q.n(d, 'REF') && x.o === q.n(lt, 'CLK'));
          if (!h) return 'Koppla tillbaka komparatorns utgång till latchens CLK.';
          if (!q.probed(h.p) || !q.probed(h.o)) return 'Mät sågtanden (REF) och komparatorns utgång med prober.';
          const vin = q.v(h.m);
          if (!(vin > 0.5 && vin < 1.5)) return 'Ställ Vin på ca 1 V.';
          const want = codeFor(vin, q.v(q.n(d, 'OUT1'))), n = latched(q, lt);
          return Math.abs(n - want) <= 3 || `Lysdioderna visar ${n} – vänta ett varv på sågtanden (väntat ca ${want}).`;
        },
        ok: 'Lysdioderna visar ca 100 = 01100100: 1 V / 10 mV. Varje gång sågtanden passerar Vin låses räknarens värde – en <b>räknande A/D-omvandlare</b> (ramp-omvandlare).',
      },
      {
        title: 'Uppgift 5.3.3 – Mätserie',
        text: 'Variera Vin mellan <b>0.1 och 2.5 V</b> och läs av lysdioderna för minst <b>7 olika</b> spänningar. Gör en tabell: spänning in, digitalt värde, decimalt värde och felprocent. Byt gärna oscillatorns resistor till 1 kΩ så går det fortare.',
        hint: 'Förväntat värde: N = Vin / 10 mV. Vänta ett varv på sågtanden efter varje ändring.',
        act: [(H) => { H.get('rosc7').props.R = 1000; }, ...[0.3, 0.7, 1.1, 1.5, 1.9, 2.2, 2.5].map((v) => (H) => { H.get('vin7').props.V = v; })],
        actTime: 1,
        check(q, mem) {
          const lt = q.ic('74574'), d = q.ic('TLC7524');
          if (!lt || !d) return false;
          const h = halves(q).find((x) => x.p === q.n(d, 'REF') && x.o === q.n(lt, 'CLK'));
          if (!h) return 'Komparatorn ska styra latchen.';
          const vin = q.v(h.m), n = latched(q, lt);
          if (vin > 0.05 && vin < 2.55 && Math.abs(n - codeFor(vin, q.v(q.n(d, 'OUT1')))) <= 3) mem[vin.toFixed(2)] = vin;
          const vs = Object.values(mem);
          if (vs.length >= 7 && Math.min(...vs) <= 0.5 && Math.max(...vs) >= 2) return true;
          return `${vs.length} av 7 spänningar avlästa – variera Vin över hela området 0.1–2.5 V.`;
        },
        ok: 'Omvandlaren mäter 0–2.55 V med upplösningen 10 mV – en enkel digital voltmeter. Felet är högst något steg: kvantisering (±½ steg) plus komparatorns och referensens noggrannhet. (Fördjupning: med en spänningsdelare före Vin kan den mäta 0–20 V.)',
      },
    ],
  };

  EL.challengeList.push(lab1, lab2a, lab2b, lab3, lab4, lab5, lab6, lab7);
  EL.labLayout = layout;
  EL.labHelpers = { sources, atV, vmOn, icOf, power, seriesLoad, colOf, compCol, colVals, track, chain, shown, segMax, logic, num };
})(globalThis.EL = globalThis.EL || {});
