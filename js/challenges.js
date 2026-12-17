/* Electronics Lab – challenges: guided, step-by-step build exercises with automatic checks.
 *
 * Each challenge has steps. A step's check(q, mem) inspects the live circuit through the
 * query kit q and returns true (done), false (not yet) or a string (a hint about what is wrong).
 * `mem` is per-step scratch memory for checks that must observe several states over time
 * (a blinking LED, a truth table toggled by hand). It is reset when the circuit's wiring changes.
 *
 * For automated tests, each challenge has a reference `solution` and steps may have `act`
 * mutations that reproduce what the student is asked to do (press a button, change a value).
 */
(function (EL) {
  'use strict';
  const C = EL.circuit;

  /* ================= query kit ================= */
  const normPin = (s) => String(s).replace('-', '−').toUpperCase();
  const normName = (s) => String(s || '').trim().toUpperCase().replace(/^[\/!¬]/, '~');
  const DIODES = ['diode', 'd1n4148', 'bat85'];
  const NPNS = ['bc547', 'npn'];

  const pinIndex = (c, pin) => {
    if (typeof pin === 'number') return pin;
    // exact name first: the 4511 has both A (input) and a (segment output)
    const ps = C.absPins(c), exact = ps.findIndex((p) => p.name === pin);
    if (exact >= 0) return exact;
    const want = normPin(pin);
    return ps.findIndex((p) => normPin(p.name) === want);
  };

  function kit(doc, net, eng) {
    const live = !!(net && eng && !eng.error);
    const q = { doc, live };
    q.all = (...types) => doc.comps.filter((c) => types.flat().includes(c.type));
    q.one = (...types) => q.all(...types)[0] || null;
    q.ic = (id) => doc.comps.find((c) => c.type === 'ic' && c.props.ic === id) || null;
    q.named = (type, name) => doc.comps.find((c) => c.type === type && normName(c.props.name) === normName(name)) || null;
    /** Node number of a pin (by name or index), or null. Ground is node 0. */
    q.n = (c, pin) => {
      if (!live || !c) return null;
      const info = net.compEls.get(c.id);
      if (!info) return null;
      const i = pinIndex(c, pin);
      return i < 0 || i >= info.nodes.length ? null : info.nodes[i];
    };
    q.gnd = (c, pin) => q.n(c, pin) === 0;
    q.ends = (c) => [q.n(c, 0), q.n(c, 1)];
    q.touches = (c, node) => node != null && q.ends(c).includes(node);
    q.across = (c, a, b) => { const [x, y] = q.ends(c); return a != null && b != null && x != null && ((x === a && y === b) || (x === b && y === a)); };
    q.other = (c, node) => { const [x, y] = q.ends(c); return node == null ? null : x === node ? y : y === node ? x : null; };
    q.v = (node) => (live && node != null ? eng.v(node) : NaN);
    q.st = (c) => { const info = live && net.compEls.get(c.id); return info ? { v: info.nodes.map((n) => eng.v(n)), els: info.els } : null; };
    q.m = (c) => { const t = EL.types[c.type], st = c && q.st(c); return st && t.measure ? t.measure(c, st) || {} : {}; };
    q.I = (c) => (c ? (q.m(c).I ?? NaN) : NaN);
    q.near = (x, target, tol = 0.05) => isFinite(x) && Math.abs(x - target) <= Math.abs(target) * tol;
    /** Is a probe on this node, or a voltmeter between it and ground? */
    q.probed = (node) => node != null && (q.all('probe').some((p) => q.n(p, 0) === node) || q.all('vmeter').some((m) => q.across(m, node, 0)));
    /** Supply node: + of the first DC source / battery / rail. */
    q.plus = () => { const s = q.one('vdc', 'battery', 'rail'); return s ? q.n(s, '+') : null; };
    /** Rail-like node: any node whose voltage is within 5 % of v. */
    q.isSupply = (node, v) => node != null && node !== 0 && q.near(q.v(node), v, 0.05);
    /** LED glowing (forward current above 2 mA)? */
    q.lit = (led) => q.I(led) > 0.002;
    /** Logic level at a pin (above 2.5 V). */
    q.high = (c, pin = 0) => q.v(q.n(c, pin)) > 2.5;
    /** Simulation time in seconds. */
    q.t = live ? eng.t : NaN;

    /**
     * Amplitude ratio out/in of a sine-driven circuit at the generator's present frequency.
     * Re-simulates a copy of the circuit for 8 periods and compares the peak-to-peak values of
     * the last 3 periods, so the result does not depend on how often the live check samples.
     */
    q.ratio = (inC, inPin, outC, outPin) => {
      const g = q.one('vac');
      if (!live || !g || !inC || !outC || !(g.props.f > 0)) return NaN;
      const key = JSON.stringify(['ratio', inC.id, inPin, outC.id, outPin, doc.comps.map(C.compJSON), doc.wires]);
      if (kit.cache.has(key)) return kit.cache.get(key);
      let res = NaN;
      try {
        const n2 = C.buildNetlist({ comps: doc.comps, wires: doc.wires });
        const e2 = C.makeEngine(n2), N = 200;
        e2.dt = 1 / g.props.f / N;
        const node = (c, pin) => { const info = n2.compEls.get(c.id), i = pinIndex(c, pin); return info && i >= 0 ? info.nodes[i] : null; };
        const ni = node(inC, inPin), no = node(outC, outPin);
        if (ni != null && no != null) {
          let a = [Infinity, -Infinity], b = [Infinity, -Infinity];
          for (let k = 0; k < 8 * N && !e2.error; k++) {
            e2.step();
            if (k < 5 * N) continue;
            const vi = e2.v(ni), vo = e2.v(no);
            a = [Math.min(a[0], vi), Math.max(a[1], vi)];
            b = [Math.min(b[0], vo), Math.max(b[1], vo)];
          }
          if (!e2.error && a[1] - a[0] > 1e-6) res = (b[1] - b[0]) / (a[1] - a[0]);
        }
      } catch (e) { /* treat as unknown */ }
      if (kit.cache.size > 50) kit.cache.clear();
      kit.cache.set(key, res);
      return res;
    };

    /**
     * Truth-table test of a pure logic circuit: re-simulates a copy of the circuit for every input
     * combination of the named logic inputs and compares the named logic output with fn(bits).
     */
    q.truth = (inNames, outName, fn) => {
      const ins = inNames.map((n) => q.named('logicin', n));
      const out = q.named('logicout', outName);
      if (ins.some((x) => !x) || !out) return 'Missing logic inputs/outputs – check their names.';
      const cacheKey = JSON.stringify([inNames, outName, doc.comps.map(C.compJSON), doc.wires]);
      if (kit.cache.has(cacheKey)) return kit.cache.get(cacheKey);
      let res = true;
      for (let k = 0; k < 1 << ins.length && res === true; k++) {
        const bits = ins.map((_, i) => (k >> (ins.length - 1 - i)) & 1);
        const comps = doc.comps.map((c) => {
          const j = ins.indexOf(c);
          return j < 0 ? c : Object.assign({}, c, { props: Object.assign({}, c.props, { state: !!bits[j] }) });
        });
        let v = NaN;
        try {
          const n2 = C.buildNetlist({ comps, wires: doc.wires });
          const e2 = C.makeEngine(n2);
          e2.dt = 1e-6;
          for (let s = 0; s < 40 && !e2.error; s++) e2.step();
          const info = n2.compEls.get(out.id);
          if (!e2.error && info) v = e2.v(info.nodes[0]);
        } catch (e) { /* treat as failure */ }
        const want = fn(...bits) ? 1 : 0, got = v > 2.5 ? 1 : 0;
        if (!isFinite(v) || got !== want) {
          res = `For ${inNames.map((n, i) => `${n}=${bits[i]}`).join(' ')}, ${outName} should be ${want} but is ${isFinite(v) ? got : '?'}.`;
        }
      }
      if (kit.cache.size > 50) kit.cache.clear();
      kit.cache.set(cacheKey, res);
      return res;
    };
    return q;
  }
  kit.cache = new Map();

  /* ================= reference-circuit DSL (same as examples) ================= */
  function builder(doc) {
    let n = doc.comps.length;
    const c = (type, x, y, o = {}) => {
      const comp = { id: o.id || `${type}${++n}`, type, x, y, rot: o.rot || 0, flip: !!o.flip, label: o.label || '', props: Object.assign(EL.defaultProps(type), o.props || {}) };
      doc.comps.push(comp);
      return comp;
    };
    const w = (...p) => { for (let i = 0; i + 3 < p.length; i += 2) doc.wires.push({ x1: p[i], y1: p[i + 1], x2: p[i + 2], y2: p[i + 3] }); };
    const get = (id) => doc.comps.find((x) => x.id === id);
    const clear = () => { doc.comps.length = 0; doc.wires.length = 0; n = 0; };
    return { c, w, get, clear, doc };
  }
  /** The circuit a challenge starts from: empty, or ch.start(c, w) (e.g. the previous lab's circuit). */
  function startDoc(ch) {
    const doc = { comps: [], wires: [], settings: Object.assign(C.defaultSettings(), ch.settings || {}) };
    if (ch.start) { const H = builder(doc); ch.start(H.c, H.w, H); }
    return doc;
  }
  /** Build a challenge's reference solution, optionally with every step's act applied (final state). */
  function solutionDoc(ch, withActs) {
    const doc = { comps: [], wires: [], settings: Object.assign(C.defaultSettings(), ch.settings || {}) };
    const H = builder(doc);
    ch.solution(H.c, H.w, H);
    if (withActs) for (const s of ch.steps) for (const a of [].concat(s.act || [])) a(H);
    return doc;
  }

  /* ================= shared checks ================= */
  /** DC source of voltage V with its − terminal grounded. */
  function sourceCheck(q, V, type = 'vdc') {
    const s = q.one(type);
    if (!s) return false;
    if (!q.near(s.props.V, V, 0.02)) return `Select the source and set its Voltage to ${V} V in the inspector.`;
    if (!q.one('gnd')) return 'Now place a ground symbol.';
    if (q.gnd(s, '+')) return 'Ground is connected to the + terminal – it belongs on the − terminal (the bottom pin).';
    if (!q.gnd(s, '−')) return 'Draw a wire from the − terminal (the bottom pin) of the source to the ground symbol.';
    return true;
  }
  /** Signal-generator settings. */
  function genCheck(q, o) {
    const g = q.one('vac');
    if (!g) return false;
    const p = g.props;
    if (o.wave && p.wave !== o.wave) return `Set Waveform to ${o.wave[0].toUpperCase() + o.wave.slice(1)}.`;
    if (o.amp != null && !q.near(p.amp, o.amp, 0.03)) return `Set Amplitude (peak) to ${o.amp} V.`;
    if (o.offset != null && !(Math.abs(p.offset - o.offset) < 0.05)) return `Set DC offset to ${o.offset} V.`;
    if (o.f != null && !q.near(p.f, o.f, 0.05)) return `Set Frequency to ${EL.util.fmt(o.f, 'Hz')}.`;
    if (!o.floating && !q.gnd(g, '−')) return 'Connect the − terminal (bottom) of the signal generator to ground.';
    return true;
  }
  /** NPN transistor with grounded emitter and an LED + resistor load from a supply of about vs volts to the collector. */
  function npnLoad(q, vs) {
    const t = q.one(NPNS), led = q.one('led');
    if (!t || !led) return { msg: false };
    if (!q.gnd(t, 'E')) return { msg: 'Connect the emitter (the pin with the arrow) to ground.' };
    const nc = q.n(t, 'C'), na = q.n(led, 'A'), nk = q.n(led, 'K');
    if (na === nc) return { msg: 'The LED is backwards: its cathode (the bar) must point towards the collector. Select it and press F.' };
    const viaR = (a, b) => q.all('res').find((r) => q.across(r, a, b));
    let r = null;
    if (nk === nc) r = q.all('res').find((x) => q.touches(x, na) && q.isSupply(q.other(x, na), vs));
    else if (q.isSupply(na, vs)) r = viaR(nk, nc);
    if (!r) return { msg: `Connect a resistor and the LED in series between the ${vs} V supply and the collector (the top pin).` };
    return { t, led, r, msg: true };
  }
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  /* ================= the challenges ================= */
  const L1 = 'Beginner', L2 = 'Intermediate', L3 = 'Advanced';
  const LEVELS = [L1, L2, L3];
  /** Themes in the order they are shown. Within a theme, challenges are ordered by level. */
  const THEMES = [
    { id: 'basics', title: 'DC basics', icon: 'res', desc: 'Voltage, current and resistance – the foundations of every circuit.' },
    { id: 'power', title: 'Diodes & power supplies', icon: 'diode', desc: 'Turn alternating voltage into clean, stable DC.' },
    { id: 'transistors', title: 'Transistors', icon: 'bc547', desc: 'Let a small signal switch a large current.' },
    { id: 'timing', title: 'Capacitors & timing', icon: 'cap', desc: 'Charge, filter and keep time with capacitors.' },
    { id: 'opamps', title: 'Op-amps', icon: 'opamp', desc: 'Amplify, invert and compare signals.' },
    { id: 'logic', title: 'Digital logic', icon: 'nand', desc: 'From switches to gates, adders, memory and counters.' },
  ];

  EL.challengeList = [
    /* ---------------------------------------------------------------- 1 */
    {
      id: 'led', theme: 'basics', level: L1, title: 'Light up an LED',
      summary: 'Your first circuit: a battery, a resistor and an LED. Learn to place parts, draw wires and read values.',
      solution(c, w) {
        c('vdc', 0, 0, { label: 'V1', props: { V: 9 } });
        c('gnd', 0, 4);
        c('res', 4, -4, { label: 'R1', props: { R: 680 }, id: 'r1' });
        c('led', 8, 0, { rot: 1, label: 'D1' });
        w(0, 2, 0, 4); w(0, -2, 0, -4, 2, -4); w(6, -4, 8, -4, 8, -2); w(8, 2, 8, 4, 0, 4);
      },
      steps: [
        {
          title: 'Place a voltage source',
          text: 'Click [[vdc]] (or find it under <b>Sources</b> in the palette on the left), then click on the canvas to place it. Select it and set <b>Voltage</b> to <b>9 V</b> in the inspector on the right.',
          hint: 'Click a part to select it. Its settings appear in the panel on the right. Type <code>9</code> in the Voltage field and press Enter.',
          check: (q) => (q.one('vdc') ? (q.near(q.one('vdc').props.V, 9, 0.02) ? true : 'Select the source and set its Voltage to 9 V.') : false),
          ok: 'The source has two terminals: <b>+</b> at the top and <b>−</b> at the bottom.',
        },
        {
          title: 'Add ground',
          text: 'Place [[gnd]] below the source and connect it to the <b>−</b> terminal. To draw a wire, <b>drag from one pin to another</b>. Pins are the small circles at the ends of each part.',
          hint: 'You can also press <kbd>W</kbd> for the wire tool, click a pin, then click the other pin.',
          check: (q) => sourceCheck(q, 9),
          ok: 'Ground is the 0 V reference point. All voltages in the circuit are measured relative to it.',
        },
        {
          title: 'Add a resistor',
          text: 'Place a [[res]] and connect one end to the <b>+</b> terminal. Set its resistance to <b>680 Ω</b> (type <code>680</code>).',
          hint: 'Press <kbd>R</kbd> while placing to rotate a part.',
          check(q) {
            const r = q.all('res').find((x) => q.touches(x, q.plus()));
            if (!r) return q.one('res') ? 'Connect one end of the resistor to the + terminal of the source.' : false;
            if (!(r.props.R >= 620 && r.props.R <= 750)) return 'Set the resistance to 680 Ω.';
            return true;
          },
          ok: 'The resistor limits the current. Without it the LED would get far too much current and burn out.',
        },
        {
          title: 'Add the LED',
          text: 'Place an [[led]]. Connect its <b>anode</b> (the triangle side) to the free end of the resistor and its <b>cathode</b> (the bar) to ground.',
          hint: 'Current flows through the LED in the direction of the triangle, from anode to cathode. If it is the wrong way round, select it and press <kbd>F</kbd> to flip it.',
          check(q) {
            const r = q.all('res').find((x) => q.touches(x, q.plus())), led = q.one('led');
            if (!r || !led) return false;
            const mid = q.other(r, q.plus());
            if (q.n(led, 'K') === mid && q.gnd(led, 'A')) return 'The LED is backwards. Select it and press F to flip it.';
            if (q.n(led, 'A') !== mid) return 'Connect the LED anode (triangle side) to the free end of the resistor.';
            if (!q.gnd(led, 'K')) return 'Connect the LED cathode (bar side) to ground.';
            return true;
          },
          ok: 'You have built a closed loop: from + through the resistor and the LED and back to −.',
        },
        {
          title: 'Switch it on',
          text: 'Make sure the simulation is running (the <b>Run</b> button, or <kbd>Space</kbd>). The LED should glow. <b>Hover</b> over the LED to see the current through it.',
          check: (q) => { const i = q.I(q.one('led')); return i > 0.005 && i < 0.025 ? true : 'The LED current should be about 10 mA. Check the wiring and the resistor value.'; },
          ok: 'I = (9 V − 1.8 V) / 680 Ω ≈ <b>10.6 mA</b>. The red LED keeps about 1.8 V across itself and the resistor takes the rest.',
        },
        {
          title: 'Dim it',
          text: 'Change the resistor to <b>2.2 kΩ</b> (type <code>2.2k</code>). What happens to the current and the brightness?',
          check(q) {
            const r = q.all('res').find((x) => q.touches(x, q.plus())), i = q.I(q.one('led'));
            if (!r || !(r.props.R >= 2000 && r.props.R <= 2400)) return false;
            return i > 0.001 && i < 0.005 ? true : 'Check the circuit – the current should be about 3 mA.';
          },
          act: (H) => { H.get('r1').props.R = 2200; },
          ok: 'I = 7.2 V / 2.2 kΩ ≈ <b>3.3 mA</b>: a larger resistance gives a smaller current. This is <b>Ohm\'s law</b>, I = U / R.',
        },
      ],
    },

    /* ---------------------------------------------------------------- 2 */
    {
      id: 'ohm', theme: 'basics', level: L1, title: 'Ohm\'s law with meters',
      summary: 'Measure current with an ammeter and voltage with a voltmeter, then use U = R·I to design a circuit.',
      solution(c, w) {
        c('vdc', 0, 0, { label: 'V1', props: { V: 10 }, id: 'v1' });
        c('gnd', 0, 4);
        c('ameter', 4, -4);
        c('res', 10, 0, { rot: 1, label: 'R1', props: { R: 1000 }, id: 'r1' });
        c('vmeter', 15, 0, { rot: 1 });
        w(0, 2, 0, 4); w(0, -2, 0, -4, 2, -4); w(6, -4, 10, -4, 10, -2); w(10, 2, 10, 4, 0, 4);
        w(10, -4, 15, -4, 15, -2); w(15, 2, 15, 4, 10, 4);
      },
      steps: [
        {
          title: 'Source and ground',
          text: 'Place a [[vdc]] set to <b>10 V</b> and connect its <b>−</b> terminal to [[gnd]].',
          check: (q) => sourceCheck(q, 10),
        },
        {
          title: 'Ammeter in series',
          text: 'Place a [[res]] of <b>1 kΩ</b> and an [[ameter]]. Connect them so that the current goes: <b>+</b> → ammeter → resistor → ground.',
          hint: 'An ammeter must be <b>in series</b>: the current has to flow <i>through</i> it. It has almost zero resistance, so it does not change the circuit.',
          check(q) {
            const am = q.one('ameter'), r = q.one('res');
            if (!am || !r) return false;
            if (!q.near(r.props.R, 1000, 0.02)) return 'Set the resistor to 1 kΩ.';
            const i = Math.abs(q.I(am));
            if (q.near(i, 0.01, 0.03)) return true;
            if (i > 0.02) return 'Far too much current – the ammeter must be in series with the resistor, not directly across the source.';
            return 'No current through the ammeter yet – make a closed loop: + → ammeter → resistor → ground.';
          },
          ok: 'The ammeter shows <b>10 mA</b>.',
        },
        {
          title: 'Voltmeter in parallel',
          text: 'Place a [[vmeter]] and connect its two terminals to the <b>two ends of the resistor</b>.',
          hint: 'A voltmeter goes <b>in parallel</b>: it measures the difference in voltage between two points. Its resistance is (almost) infinite, so no current flows through it.',
          check(q) {
            const vm = q.one('vmeter'), r = q.one('res');
            if (!vm || !r) return false;
            if (!q.across(vm, ...q.ends(r))) return 'Connect the voltmeter\'s terminals directly to the two ends of the resistor.';
            return true;
          },
          ok: 'U = 10 V and I = 10 mA, so R = U / I = 10 V / 0.01 A = <b>1 kΩ</b>. That matches!',
        },
        {
          title: 'Design with Ohm\'s law',
          text: 'Change the resistor so that the ammeter shows exactly <b>2 mA</b>. Calculate the value first!',
          hint: 'R = U / I = 10 V / 0.002 A',
          check(q) {
            const am = q.one('ameter'), i = Math.abs(q.I(am));
            if (!am) return false;
            return q.near(i, 0.002, 0.02) ? true : `The ammeter shows ${EL.util.fmt(i, 'A')}.`;
          },
          act: (H) => { H.get('r1').props.R = 5000; },
          ok: 'R = 10 V / 2 mA = <b>5 kΩ</b>.',
        },
        {
          title: 'Predict, then check',
          text: 'What current do you expect if you <b>halve the voltage</b>? Make a prediction, then set the source to <b>5 V</b> and check.',
          check(q) {
            const s = q.one('vdc'), am = q.one('ameter');
            if (!s || !am || !q.near(s.props.V, 5, 0.02)) return false;
            return q.near(Math.abs(q.I(am)), 0.001, 0.03) ? true : 'Keep the 5 kΩ resistor from the previous step.';
          },
          act: (H) => { H.get('v1').props.V = 5; },
          ok: '<b>1 mA</b>: half the voltage gives half the current. Current is proportional to voltage.',
        },
      ],
    },

    /* ---------------------------------------------------------------- 3 */
    {
      id: 'divider', theme: 'basics', level: L1, title: 'Voltage divider',
      summary: 'Two resistors in series split a voltage. Design a divider for 3 V and see what happens under load.',
      solution(c, w) {
        c('vdc', 0, 1, { label: 'V1', props: { V: 9 } });
        c('gnd', 0, 8);
        c('res', 6, -2, { rot: 1, label: 'R1', props: { R: 10000 }, id: 'r1' });
        c('res', 6, 4, { rot: 1, label: 'R2', props: { R: 10000 } });
        c('probe', 10, 1, { label: 'Vout' });
        w(0, -1, 0, -4, 6, -4); w(6, 0, 6, 2); w(0, 3, 0, 8); w(6, 6, 6, 8, 0, 8); w(6, 1, 10, 1);
      },
      steps: [
        {
          title: 'Source and ground',
          text: 'Place a [[vdc]] set to <b>9 V</b> and connect its <b>−</b> terminal to [[gnd]].',
          check: (q) => sourceCheck(q, 9),
        },
        {
          title: 'Two resistors in series',
          text: 'Place two [[res]] of <b>10 kΩ</b> each. Connect them in series from <b>+</b> to ground: + → R1 → R2 → ground. The point between them is the <b>output</b>.',
          hint: 'Rotate the resistors with <kbd>R</kbd> so they stand vertically – it makes the circuit easier to read.',
          check(q) {
            const rs = q.all('res'), plus = q.plus();
            for (const r1 of rs) for (const r2 of rs) {
              if (r1 === r2 || !q.touches(r1, plus) || !q.touches(r2, 0)) continue;
              const mid = q.other(r1, plus);
              if (mid !== q.other(r2, 0) || mid === 0 || mid === plus) continue;
              return q.near(r1.props.R, 1e4, 0.02) && q.near(r2.props.R, 1e4, 0.02) ? true : 'Set both resistors to 10 kΩ.';
            }
            return rs.length >= 2 ? 'Connect the resistors in series: one from + to the middle point, one from the middle point to ground.' : false;
          },
        },
        {
          title: 'Measure the output',
          text: 'Place a [[probe]] on the middle point (or a voltmeter from the middle point to ground). What voltage do you read?',
          check(q) {
            const r1 = q.all('res').find((r) => q.touches(r, q.plus())), mid = r1 && q.other(r1, q.plus());
            if (!q.probed(mid)) return false;
            return q.near(q.v(mid), 4.5, 0.03) ? true : 'The output should be 4.5 V with two equal resistors.';
          },
          ok: 'Equal resistors split the voltage in half: <b>Vout = Vin · R2 / (R1 + R2)</b> = 9 · 10k / 20k = <b>4.5 V</b>.',
        },
        {
          title: 'Design for 3 V',
          text: 'Change <b>R1</b> (the top resistor) so that the output becomes <b>3 V</b>. Keep R2 at 10 kΩ.',
          hint: '3 V is one third of 9 V, so R2 must be one third of the total resistance.',
          check(q) {
            const r1 = q.all('res').find((r) => q.touches(r, q.plus())), mid = r1 && q.other(r1, q.plus());
            const v = q.v(mid);
            return q.near(v, 3, 0.03) ? true : isFinite(v) && Math.abs(v - 4.5) > 0.05 ? `The output is ${EL.util.fmt(v, 'V')}.` : false;
          },
          act: (H) => { H.get('r1').props.R = 20000; },
          ok: 'R1 = <b>20 kΩ</b>: 9 V · 10k / (20k + 10k) = 3 V.',
        },
        {
          title: 'Add a load',
          text: 'Connect a third [[res]] of <b>10 kΩ</b> from the output to ground. This is a <b>load</b> – something that uses the output voltage. What happens to the output?',
          check(q) {
            const r1 = q.all('res').find((r) => q.touches(r, q.plus())), mid = r1 && q.other(r1, q.plus());
            if (q.all('res').filter((r) => q.across(r, mid, 0)).length < 2) return false;
            return q.v(mid) < 2.5 ? true : 'Use a 10 kΩ load resistor.';
          },
          act: (H) => { H.c('res', 10, 4, { rot: 1, label: 'RL', props: { R: 10000 } }); H.w(10, 1, 10, 2); H.w(10, 6, 10, 8, 6, 8); },
          ok: 'The output drops to <b>1.8 V</b>! The load is in parallel with R2, which gives 5 kΩ. A divider only keeps its voltage when the load resistance is much larger than the divider resistors.',
        },
      ],
    },

    /* ---------------------------------------------------------------- 4 */
    {
      id: 'switches', theme: 'logic', level: L1, title: 'Switches: AND and OR',
      summary: 'Control an LED with switches. Two switches in series give AND logic – in parallel they give OR.',
      settings: {},
      solution(c, w) {
        c('vdc', 0, 0, { label: 'V1', props: { V: 5 } });
        c('gnd', 0, 4);
        c('switch', 4, -4, { label: 'S1', id: 's1' });
        c('res', 10, -4, { label: 'R1', props: { R: 330 } });
        c('led', 14, 0, { rot: 1, label: 'D1' });
        w(0, 2, 0, 4); w(0, -2, 0, -4, 2, -4); w(6, -4, 8, -4); w(12, -4, 14, -4, 14, -2); w(14, 2, 14, 4, 0, 4);
      },
      steps: [
        {
          title: 'A switched LED',
          text: 'Build a loop with a 5 V [[vdc]], [[gnd]], a [[switch]], a 330 Ω [[res]] and an [[led]]. Then <b>click the switch</b> to close it – the LED should light.',
          hint: 'Clicking a switch while the simulation runs toggles it. You can also tick <b>Closed</b> in the inspector.',
          check(q) {
            const led = q.one('led'), sw = q.all('switch');
            if (!led || !sw.length) return false;
            if (!sw.some((s) => s.props.closed)) return 'Click the switch to close it.';
            return q.I(led) > 0.003 ? true : 'The switch is closed but the LED is dark. Check the loop and the LED direction.';
          },
          act: (H) => { H.get('s1').props.closed = true; },
        },
        {
          title: 'Turn it off',
          text: 'Click the switch again to <b>open</b> it. The LED goes dark.',
          check(q) {
            const led = q.one('led'), sw = q.all('switch');
            if (!led || sw.some((s) => s.props.closed)) return false;
            return q.I(led) < 1e-4 ? true : 'The LED still lights with the switch open – the switch must be part of the loop.';
          },
          act: (H) => { H.get('s1').props.closed = false; },
          ok: 'An open switch breaks the loop, so no current can flow.',
        },
        {
          title: 'Two switches in series = AND',
          text: 'Add a second [[switch]] <b>in series</b> with the first one, so the current has to pass through both. Then try <b>all four combinations</b> of the two switches.',
          hint: 'Select a wire and press <kbd>⌫</kbd> to delete it, then put the second switch in the gap.',
          check: (q, mem) => truthBySwitches(q, mem, (a, b) => a && b, 'series'),
          act: [
            (H) => { seriesLayout(H); },
            (H) => { H.get('s1').props.closed = true; },
            (H) => { H.get('s2').props.closed = true; },
            (H) => { H.get('s1').props.closed = false; },
          ],
          ok: 'The LED lights only when S1 <b>AND</b> S2 are closed.',
        },
        {
          title: 'Two switches in parallel = OR',
          text: 'Rewire the switches <b>in parallel</b> (side by side, sharing both ends), so that either one can complete the loop. Try all four combinations again.',
          check: (q, mem) => truthBySwitches(q, mem, (a, b) => a || b, 'parallel'),
          act: [
            (H) => { parallelLayout(H); },
            (H) => { H.get('s1').props.closed = true; },
            (H) => { H.get('s2').props.closed = true; },
            (H) => { H.get('s1').props.closed = false; },
          ],
          ok: 'Now the LED lights when S1 <b>OR</b> S2 is closed. Logic gates in a computer do exactly this, with transistors instead of switches.',
        },
      ],
    },

    /* ---------------------------------------------------------------- 5 */
    {
      id: 'rc', theme: 'timing', level: L2, title: 'Charging a capacitor',
      summary: 'Watch a capacitor charge and discharge through a resistor on the oscilloscope, and learn the time constant τ = RC.',
      settings: { speed: 0.5, tdiv: 0.1, scopeMode: 'trigger' },
      solution(c, w) {
        c('vac', 0, 0, { label: 'V1', props: { wave: 'square', amp: 2.5, offset: 2.5, f: 1 } });
        c('gnd', 4, 4);
        c('res', 4, -4, { label: 'R1', props: { R: 10000 }, id: 'r1' });
        c('cap', 8, 0, { rot: 1, label: 'C1', props: { C: 10e-6 }, id: 'c1' });
        c('probe', 0, -4, { label: 'Vin' });
        c('probe', 8, -4, { label: 'Vc' });
        w(0, -2, 0, -4, 2, -4); w(6, -4, 8, -4, 8, -2); w(0, 2, 0, 4, 8, 4, 8, 2);
      },
      steps: [
        {
          title: 'A square-wave source',
          text: 'Place a [[vac]] and set: <b>Waveform</b> Square, <b>Amplitude</b> 2.5 V, <b>DC offset</b> 2.5 V, <b>Frequency</b> 1 Hz. It now switches between 0 V and 5 V every half second. Connect its <b>−</b> terminal to [[gnd]].',
          check: (q) => genCheck(q, { wave: 'square', amp: 2.5, offset: 2.5, f: 1 }),
        },
        {
          title: 'The RC network',
          text: 'Connect a <b>10 kΩ</b> [[res]] from <b>+</b> of the generator to a new point, and a <b>10 µF</b> [[cap]] from that point to ground.',
          hint: 'Type <code>10k</code> and <code>10u</code> – the unit prefixes k, m, u (µ), n and p all work.',
          check(q) {
            const g = q.one('vac'), plus = g && q.n(g, '+');
            const r = q.all('res').find((x) => q.touches(x, plus)), node = r && q.other(r, plus);
            const cap = q.all('cap', 'ecap').find((x) => q.across(x, node, 0));
            if (!r || !cap) return q.one('cap', 'ecap') ? 'Connect the resistor from + to the capacitor, and the capacitor\'s other end to ground.' : false;
            return q.near(r.props.R * cap.props.C, 0.1, 0.05) ? true : 'Use R = 10 kΩ and C = 10 µF.';
          },
          ok: 'The <b>time constant</b> is τ = R · C = 10 kΩ · 10 µF = <b>0.1 s</b>.',
        },
        {
          title: 'Watch it charge',
          text: 'Place a [[probe]] on the capacitor (the point between R and C), and one on the generator output. Run the simulation and watch the oscilloscope.',
          check(q, mem) {
            const cap = q.one('cap', 'ecap'), node = cap && (q.gnd(cap, 0) ? q.n(cap, 1) : q.n(cap, 0));
            if (!q.probed(node)) return false;
            const v = q.v(node);
            if (v > 4.5) mem.hi = true;
            if (v < 0.5) mem.lo = true;
            return mem.hi && mem.lo ? true : 'Run the simulation (Space) and wait for a full charge–discharge cycle.';
          },
          ok: 'The voltage rises fast at first and then slower and slower – an <b>exponential</b> curve. The current gets smaller as the capacitor fills up.',
        },
        {
          title: 'Measure τ',
          text: 'On the oscilloscope, find the point where the capacitor reaches <b>3.2 V</b> (63 % of 5 V) after a rising edge. The scope is in <b>Trigger</b> mode at <b>0.1 s/div</b>, so it should be about <b>one division</b> after the edge. After 5τ (0.5 s) the capacitor is practically full.',
          ok: 'After one time constant the capacitor has charged to 63 %; after 5τ to over 99 %.',
        },
        {
          title: 'Slow it down',
          text: 'Change the capacitor to <b>47 µF</b>. Now τ = 0.47 s – almost as long as each half-period. What does the curve look like now?',
          check(q) {
            const r = q.one('res'), cap = q.one('cap', 'ecap');
            return !!(r && cap && q.near(r.props.R * cap.props.C, 0.47, 0.05));
          },
          act: (H) => { H.get('c1').props.C = 47e-6; },
          ok: 'The capacitor no longer has time to charge fully: the output turns into a "rounded triangle" between about 1.3 V and 3.7 V. This is a <b>low-pass filter</b> – it smooths out fast changes.',
        },
      ],
    },

    /* ---------------------------------------------------------------- 6 */
    {
      id: 'transistor', theme: 'transistors', level: L2, title: 'Transistor as a switch',
      summary: 'A small base current controls a much larger collector current. Switch an LED with a push button and an NPN transistor.',
      solution(c, w) {
        c('rail', 8, -12, { props: { V: 9 } });
        c('res', 8, -10, { rot: 1, label: 'R2', props: { R: 470 } });
        c('led', 8, -6, { rot: 1, label: 'D1' });
        c('bc547', 7, -2, { label: 'Q1' });
        c('gnd', 8, 0);
        c('res', 1, -2, { label: 'R1', props: { R: 10000 } });
        c('button', -1, -6, { rot: 1, label: 'S1', id: 'b1' });
        c('rail', -1, -10, { props: { V: 9 } });
        w(3, -2, 5, -2); w(-1, -10, -1, -8); w(-1, -4, -1, -2);
      },
      steps: [
        {
          title: 'Supply rail and ground',
          text: 'Place a [[rail]] and set it to <b>9 V</b>. A supply rail is a shortcut for a voltage source whose − terminal is grounded – it keeps drawings tidy. Also place a [[gnd]].',
          check(q) {
            const r = q.one('rail');
            if (!r) return false;
            if (!q.near(r.props.V, 9, 0.02)) return 'Set the rail voltage to 9 V.';
            return q.one('gnd') ? true : 'Place a ground symbol too.';
          },
        },
        {
          title: 'Place the transistor',
          text: 'Place a [[bc547]]. It has three pins: <b>B</b>ase (left), <b>C</b>ollector (top) and <b>E</b>mitter (bottom, with the arrow). Connect the emitter to ground.',
          check(q) { const t = q.one(NPNS); return !t ? false : q.gnd(t, 'E') ? true : 'Connect the emitter (the pin with the arrow) to ground.'; },
        },
        {
          title: 'The load',
          text: 'From the 9 V rail, connect a <b>470 Ω</b> [[res]] and an [[led]] in series down to the <b>collector</b>. The LED cathode (bar) points towards the collector.',
          hint: 'You can place several rail symbols – each one is its own 9 V supply.',
          check(q) {
            const L = npnLoad(q, 9);
            if (L.msg !== true) return L.msg;
            return L.r.props.R >= 300 && L.r.props.R <= 1000 ? true : 'Use a 470 Ω resistor.';
          },
          ok: 'The LED stays dark: no base current flows, so the transistor is <b>off</b> and blocks the collector current.',
        },
        {
          title: 'Base resistor and button',
          text: 'Connect a <b>10 kΩ</b> [[res]] to the base, and a [[button]] between the other end of that resistor and a 9 V rail. Now <b>press and hold</b> the button with the mouse.',
          hint: 'The base resistor is important: without it the base would get far too much current.',
          check(q) {
            const L = npnLoad(q, 9), b = q.one('button');
            if (L.msg !== true || !b) return L.msg === true ? false : L.msg;
            const st = q.st(L.t), ib = st && st.els[0] ? Math.abs(st.els[0].ib) : 0;
            if (ib > 0.005) return 'The base current is far too high – put a 10 kΩ resistor in series with the base.';
            if (!b.state) return 'Press and hold the push button (keep the mouse button down on it).';
            return q.lit(L.led) ? true : 'The button is pressed but the LED is dark. Check the path: rail → button → 10 kΩ → base.';
          },
          act: (H) => { H.get('b1').state = true; },
          ok: 'About <b>0.8 mA</b> flows into the base, and the transistor lets about <b>15 mA</b> through the LED.',
        },
        {
          title: 'Release',
          text: 'Release the button. The LED turns off. Hover over the transistor while pressing and releasing to see <b>I_B</b> and <b>I_C</b>.',
          check(q) {
            const L = npnLoad(q, 9), b = q.one('button');
            if (L.msg !== true || !b || b.state) return false;
            return q.I(L.led) < 1e-4 ? true : 'The LED still lights without the button – the base must only get current through the button.';
          },
          act: (H) => { H.get('b1').state = false; },
          ok: 'A small current controls a large one: that is what a transistor does. The BC547 could amplify the base current up to about 290 times, but here the LED and its resistor limit the collector current.',
        },
      ],
    },

    /* ---------------------------------------------------------------- 7 */
    {
      id: 'rectifier', theme: 'power', level: L2, title: 'From AC to DC',
      summary: 'Turn an alternating voltage into a steady DC voltage with a diode and a smoothing capacitor.',
      settings: { speed: 0.05, tdiv: 0.01 },
      solution(c, w) {
        c('vac', 0, 0, { label: 'V1', props: { amp: 10, f: 50 } });
        c('diode', 4, -4, { label: 'D1' });
        c('res', 12, 0, { rot: 1, label: 'R1', props: { R: 1000 } });
        c('gnd', 4, 4);
        c('probe', 0, -4, { label: 'Vin' });
        c('probe', 12, -4, { label: 'Vout' });
        w(0, -2, 0, -4, 2, -4); w(6, -4, 12, -4, 12, -2); w(0, 2, 0, 4, 12, 4, 12, 2);
      },
      steps: [
        {
          title: 'An AC source',
          text: 'Place a [[vac]] with Waveform <b>Sine</b>, Amplitude <b>10 V</b> and Frequency <b>50 Hz</b> – like a transformer output. Connect its <b>−</b> terminal to [[gnd]].',
          check: (q) => genCheck(q, { wave: 'sine', amp: 10, f: 50 }),
        },
        {
          title: 'Diode and load',
          text: 'Connect a [[diode]] with its <b>anode</b> to + of the generator. From the <b>cathode</b> (the bar), connect a <b>1 kΩ</b> [[res]] to ground – this is the load.',
          check(q) {
            const g = q.one('vac'), d = q.one(DIODES), r = q.one('res');
            if (!g || !d || !r) return false;
            const plus = q.n(g, '+');
            if (q.n(d, 'K') === plus) return 'The diode points the wrong way: the anode (triangle side) goes to the generator. Select it and press F.';
            if (q.n(d, 'A') !== plus) return 'Connect the diode anode to + of the generator.';
            return q.all('res').some((x) => q.across(x, q.n(d, 'K'), 0)) ? true : 'Connect the load resistor from the diode cathode to ground.';
          },
        },
        {
          title: 'Look at the waveforms',
          text: 'Put a [[probe]] on the generator output and one on the load. Run the simulation and compare the two traces.',
          check(q, mem) {
            const g = q.one('vac'), d = q.one(DIODES), out = d && q.n(d, 'K');
            if (!q.probed(out)) return false;
            const vin = q.v(q.n(g, '+')), vout = q.v(out);
            if (vout > 8) mem.pos = true;
            if (vin < -5 && vout > -0.5) mem.neg = true;
            return mem.pos && mem.neg ? true : 'Run the simulation (Space).';
          },
          ok: 'Only the <b>positive half-waves</b> pass: the diode blocks current in the reverse direction. The peak is about 0.7 V lower than the input – the diode\'s forward voltage.',
        },
        {
          title: 'Smooth it',
          text: 'Connect a <b>100 µF</b> [[ecap]] across the load, with its <b>+</b> terminal on the output.',
          hint: 'Electrolytic capacitors are polarised: the + side must be at the higher voltage.',
          check(q, mem) {
            const d = q.one(DIODES), out = d && q.n(d, 'K');
            const ec = q.all('ecap', 'cap').find((x) => q.across(x, out, 0));
            if (!ec) return false;
            if (ec.type === 'ecap' && q.n(ec, '+') !== out) return 'The capacitor is reversed – its + terminal must be on the output, not on ground.';
            if (!q.near(ec.props.C, 100e-6, 0.05)) return 'Use a 100 µF capacitor.';
            mem.run = q.v(out) > 7 ? (mem.run || 0) + 1 : 0;
            return mem.run >= 8 ? true : 'Run the simulation – the output should now stay high between the peaks.';
          },
          act: (H) => { H.c('ecap', 8, 0, { rot: 1, label: 'C1', props: { C: 100e-6 }, id: 'c1' }); H.w(8, -4, 8, -2); H.w(8, 2, 8, 4); },
          ok: 'The capacitor charges at each peak and feeds the load in between. The remaining dip is called <b>ripple</b> (about 1.5 V here).',
        },
        {
          title: 'Less ripple',
          text: 'Make the ripple smaller by increasing the capacitor to <b>470 µF</b>.',
          check(q, mem) {
            const d = q.one(DIODES), out = d && q.n(d, 'K');
            const ec = q.all('ecap', 'cap').find((x) => q.across(x, out, 0));
            if (!ec || !q.near(ec.props.C, 470e-6, 0.05)) return false;
            mem.run = q.v(out) > 8.4 ? (mem.run || 0) + 1 : 0;
            return mem.run >= 8 ? true : 'Keep the simulation running for a moment.';
          },
          act: (H) => { H.get('c1').props.C = 470e-6; },
          ok: 'Ripple ≈ I / (f · C) = 9 mA / (50 Hz · 470 µF) ≈ <b>0.4 V</b>. Bigger capacitor or smaller load current → less ripple.',
        },
      ],
    },

    /* ---------------------------------------------------------------- 8 */
    {
      id: 'zener', theme: 'power', level: L2, title: 'Zener voltage regulator',
      summary: 'Keep a voltage constant with a Zener diode, even when the input voltage or the load changes.',
      solution(c, w) {
        c('vdc', 0, 0, { label: 'V1', props: { V: 12 }, id: 'v1' });
        c('gnd', 0, 4);
        c('res', 4, -4, { label: 'R1', props: { R: 470 } });
        c('zener', 8, 0, { rot: 3, label: 'D1' });
        c('probe', 12, -4, { label: 'Vout' });
        w(0, 2, 0, 4, 8, 4, 8, 2); w(0, -2, 0, -4, 2, -4); w(6, -4, 12, -4); w(8, -4, 8, -2);
      },
      steps: [
        {
          title: 'Source and ground',
          text: 'Place a [[vdc]] set to <b>12 V</b> and connect its <b>−</b> terminal to [[gnd]].',
          check: (q) => sourceCheck(q, 12),
        },
        {
          title: 'Resistor and Zener',
          text: 'Connect a <b>470 Ω</b> [[res]] from <b>+</b> to a new point (the output). From the output, connect a [[zener]] (5.1 V) to ground with its <b>cathode</b> (the bent bar) on the output.',
          hint: 'A Zener diode is used <b>in reverse</b>: it starts conducting at its Zener voltage and then keeps the voltage almost constant. Rotate it with <kbd>R</kbd>.',
          check(q) {
            const r = q.all('res').find((x) => q.touches(x, q.plus())), out = r && q.other(r, q.plus()), z = q.one('zener');
            if (!r || !z) return false;
            if (q.n(z, 'A') === out && q.gnd(z, 'K')) return 'Turn the Zener around: cathode (bar) to the output, anode to ground.';
            if (q.n(z, 'K') !== out || !q.gnd(z, 'A')) return 'Connect the Zener from the output (between resistor and Zener) to ground.';
            return true;
          },
        },
        {
          title: 'Measure the output',
          text: 'Put a [[probe]] (or a voltmeter to ground) on the output.',
          check(q) {
            const z = q.one('zener'), out = z && q.n(z, 'K');
            if (!q.probed(out)) return false;
            const v = q.v(out);
            return v > 4.8 && v < 5.5 ? true : `The output is ${EL.util.fmt(v, 'V')} – it should be about 5.1 V.`;
          },
          ok: 'The output is about <b>5.1 V</b>. The resistor takes the remaining 6.9 V.',
        },
        {
          title: 'Vary the input',
          text: 'Change the source to <b>9 V</b>, then to <b>15 V</b>. Watch the output.',
          check(q, mem) {
            const s = q.one('vdc'), z = q.one('zener'), v = z && q.v(q.n(z, 'K'));
            if (!s || !(v > 4.8 && v < 5.5)) return false;
            if (s.props.V <= 9.5) mem.lo = true;
            if (s.props.V >= 14.5) mem.hi = true;
            return mem.lo && mem.hi ? true : mem.lo || mem.hi ? `Good – now try ${mem.lo ? '15 V' : '9 V'}.` : false;
          },
          act: [(H) => { H.get('v1').props.V = 9; }, (H) => { H.get('v1').props.V = 15; }],
          ok: 'The input changed by 6 V, but the output only moved by a few tenths of a volt. The Zener absorbs the extra current.',
        },
        {
          title: 'Add a load',
          text: 'Set the source back to <b>12 V</b> and connect a <b>1 kΩ</b> [[res]] from the output to ground as a load.',
          check(q) {
            const s = q.one('vdc'), z = q.one('zener'), out = z && q.n(z, 'K');
            if (!s || !q.near(s.props.V, 12, 0.02)) return false;
            if (!q.all('res').some((r) => q.across(r, out, 0))) return false;
            const v = q.v(out);
            return v > 4.8 && v < 5.5 ? true : 'Use a 1 kΩ load.';
          },
          act: (H) => { H.get('v1').props.V = 12; H.c('res', 12, 0, { rot: 1, label: 'RL', props: { R: 1000 } }); H.w(12, -4, 12, -2); H.w(12, 2, 12, 4, 8, 4); },
          ok: 'The load takes 5 mA, so less current is left for the Zener – but the voltage stays at 5.1 V. This works as long as the load needs less than (12 − 5.1) V / 470 Ω ≈ <b>15 mA</b>.',
        },
      ],
    },

    /* ---------------------------------------------------------------- 9 */
    {
      id: 'opamp', theme: 'opamps', level: L2, title: 'Op-amp amplifier',
      summary: 'Build a non-inverting amplifier, measure its gain, design a new gain and drive it into clipping.',
      settings: { speed: 0.002, tdiv: 5e-4 },
      solution(c, w) {
        c('opamp', 10, 0, { label: 'U1' });
        c('vac', 0, 3, { label: 'V1', props: { amp: 0.5, f: 1000 }, id: 'v1' });
        c('gnd', 0, 7);
        c('res', 10, -5, { label: 'Rf', props: { R: 10000 }, id: 'rf' });
        c('res', 2, -5, { label: 'Rg', props: { R: 1000 }, id: 'rg' });
        c('gnd', -2, -5);
        c('probe', 0, 1, { label: 'Vin' });
        c('probe', 16, 0, { label: 'Vout' });
        w(0, 1, 7, 1); w(0, 5, 0, 7); w(7, -1, 6, -1, 6, -5); w(4, -5, 8, -5); w(12, -5, 14, -5, 14, 0); w(13, 0, 16, 0); w(0, -5, -2, -5);
      },
      steps: [
        {
          title: 'Op-amp and input signal',
          text: 'Place an [[opamp]] (it is powered from ±15 V internally) and a [[vac]] with Amplitude <b>0.5 V</b>, Frequency <b>1 kHz</b>. Connect the generator\'s − to [[gnd]] and its + to the op-amp\'s <b>+</b> input.',
          check(q) {
            const op = q.one('opamp'), g = q.one('vac');
            if (!op || !g) return false;
            const gc = genCheck(q, { amp: 0.5, f: 1000 });
            if (gc !== true) return gc;
            if (q.n(g, '+') === q.n(op, '−')) return 'That is the − (inverting) input. Use the + input for this amplifier.';
            return q.n(g, '+') === q.n(op, '+') ? true : 'Connect the generator\'s + terminal to the op-amp\'s + input.';
          },
        },
        {
          title: 'Feedback network',
          text: 'Connect <b>Rf = 10 kΩ</b> from the op-amp output to its <b>−</b> input, and <b>Rg = 1 kΩ</b> from the − input to ground. Both are [[res]].',
          hint: 'The op-amp adjusts its output until both inputs have the same voltage. The divider Rf/Rg feeds back a fraction of the output.',
          check(q) {
            const op = q.one('opamp');
            if (!op) return false;
            const out = q.n(op, 'out'), minus = q.n(op, '−');
            const rf = q.all('res').find((r) => q.across(r, out, minus)), rg = q.all('res').find((r) => q.across(r, minus, 0));
            if (!rf) return q.all('res').length ? 'Connect a resistor from the output to the − input.' : false;
            if (!rg) return 'Connect a resistor from the − input to ground.';
            return q.near(rf.props.R, 1e4, 0.02) && q.near(rg.props.R, 1e3, 0.02) ? true : 'Use Rf = 10 kΩ and Rg = 1 kΩ.';
          },
        },
        {
          title: 'Measure the gain',
          text: 'Put [[probe]]s on the input and the output and run. Compare the amplitudes. The gain should be <b>1 + Rf / Rg = 11</b>.',
          check: (q, mem) => gainCheck(q, mem, 11, true),
          ok: '0.5 V in, <b>5.5 V</b> out, and in phase with the input. That\'s why it is called <i>non-inverting</i>.',
        },
        {
          title: 'Design a gain of 3',
          text: 'Change the resistors so the amplifier has a gain of exactly <b>3</b>.',
          hint: '1 + Rf / Rg = 3 means Rf must be twice Rg, for example Rf = 20 kΩ and Rg = 10 kΩ.',
          check: (q, mem) => gainCheck(q, mem, 3, false),
          act: (H) => { H.get('rf').props.R = 20000; H.get('rg').props.R = 10000; },
        },
        {
          title: 'Overdrive it',
          text: 'Increase the input amplitude to <b>6 V</b>. With a gain of 3 the output would need 18 V – but the op-amp is powered from ±15 V.',
          check(q, mem) {
            const g = q.one('vac'), op = q.one('opamp');
            if (!g || !op || g.props.amp < 5.5) return false;
            if (Math.abs(q.v(q.n(op, 'out'))) > 14.5) mem.clip = true;
            return mem.clip ? true : 'Run the simulation.';
          },
          act: (H) => { H.get('v1').props.amp = 6; },
          ok: 'The tops of the sine wave are cut off: the output is <b>clipping</b> at the supply voltage. An amplifier can never give out more than its supply.',
        },
      ],
    },

    /* ---------------------------------------------------------------- 10 */
    {
      id: 'blinker', theme: 'timing', level: L3, title: '555 blinking LED',
      summary: 'Build the classic 555 astable oscillator: a timer IC charges and discharges a capacitor to make an LED blink.',
      settings: { speed: 1, tdiv: 0.2 },
      solution(c, w) {
        c('ic', 0, 0, { label: 'U1', props: { ic: '555' } });
        c('rail', -10, -12, { props: { V: 9 } });
        c('res', -10, -10, { rot: 1, label: 'R1', props: { R: 1000 } });
        c('res', -10, -4, { rot: 1, label: 'R2', props: { R: 10000 } });
        c('ecap', -10, 3, { rot: 1, label: 'C1', props: { C: 47e-6 }, id: 'c1' });
        c('gnd', -10, 5);
        c('rail', -2, -9, { props: { V: 9 } });
        c('gnd', 0, 6);
        c('res', 10, -2, { label: 'R3', props: { R: 470 } });
        c('led', 14, 0, { rot: 1, label: 'D1' });
        c('gnd', 14, 2);
        c('probe', -10, 0, { label: 'Vc' });
        w(-10, -8, -10, -6); w(-6, -2, -8, -2, -8, -7, -10, -7); w(-10, -2, -10, 0, -6, 0); w(-6, 0, -6, 2); w(-10, 0, -10, 1);
        w(-2, -6, -2, -9); w(2, -6, 2, -8, -2, -8); w(6, -2, 8, -2); w(12, -2, 14, -2);
      },
      steps: [
        {
          title: 'Power the 555',
          text: 'Place an [[ic:555]] timer. Connect <b>VCC</b> and <b>~RESET</b> to a <b>9 V</b> [[rail]], and <b>GND</b> to [[gnd]]. Every IC needs its supply pins connected to work.',
          hint: 'The ~ in ~RESET means "active low": the chip resets when this pin is low, so keep it high.',
          check: (q) => power555(q, 9),
        },
        {
          title: 'Timing resistors',
          text: 'Connect <b>R1 = 1 kΩ</b> from VCC to <b>DIS</b> (discharge) and <b>R2 = 10 kΩ</b> from DIS to <b>THR</b> (threshold). Then wire <b>THR</b> to <b>TRIG</b> (trigger).',
          check(q) {
            const u = q.ic('555');
            if (!u) return false;
            const vcc = q.n(u, 'VCC'), dis = q.n(u, 'DIS'), thr = q.n(u, 'THR');
            const r1 = q.all('res').find((r) => q.touches(r, dis) && q.isSupply(q.other(r, dis), 9));
            const r2 = q.all('res').find((r) => q.across(r, dis, thr));
            if (!r1) return q.all('res').length ? 'Connect a resistor from the 9 V supply (VCC) to DIS.' : false;
            if (!r2) return 'Connect a resistor from DIS to THR.';
            if (q.n(u, 'TRIG') !== thr) return 'Wire THR and TRIG together.';
            if (!q.near(r1.props.R, 1e3, 0.02) || !q.near(r2.props.R, 1e4, 0.02)) return 'Use R1 = 1 kΩ and R2 = 10 kΩ.';
            return vcc != null;
          },
        },
        {
          title: 'Timing capacitor',
          text: 'Connect a <b>47 µF</b> [[ecap]] from THR/TRIG to ground, with <b>+</b> towards THR.',
          check(q) {
            const u = q.ic('555'), thr = u && q.n(u, 'THR');
            const cap = q.all('ecap', 'cap').find((x) => q.across(x, thr, 0));
            if (!cap) return false;
            if (cap.type === 'ecap' && q.n(cap, '+') !== thr) return 'The capacitor is reversed – + goes to THR, − to ground.';
            return q.near(cap.props.C, 47e-6, 0.05) ? true : 'Use a 47 µF capacitor.';
          },
        },
        {
          title: 'Output and LED',
          text: 'Connect <b>OUT</b> through a <b>470 Ω</b> [[res]] to an [[led]], and the LED cathode to ground. Run the simulation – the LED should blink!',
          check(q, mem) {
            const led = q.one('led');
            if (!led) return false;
            if (q.lit(led)) mem.on = true; else if (q.I(led) < 1e-4) mem.off = true;
            return mem.on && mem.off ? true : mem.on || mem.off ? 'Run the simulation and wait for the LED to change.' : false;
          },
          ok: 'f ≈ 1.44 / ((R1 + 2·R2) · C) = 1.44 / (21 kΩ · 47 µF) ≈ <b>1.5 Hz</b>. The capacitor charges through R1 + R2 up to ⅔ of VCC, then the 555 discharges it through R2 down to ⅓ VCC, over and over.',
        },
        {
          title: 'Faster!',
          text: 'Change the capacitor to <b>10 µF</b> and put a [[probe]] on THR to see the capacitor voltage go up and down between 3 V and 6 V.',
          check(q) {
            const u = q.ic('555'), thr = u && q.n(u, 'THR');
            const cap = q.all('ecap', 'cap').find((x) => q.across(x, thr, 0));
            return !!(cap && q.near(cap.props.C, 10e-6, 0.05) && q.probed(thr));
          },
          act: (H) => { H.get('c1').props.C = 10e-6; },
          ok: 'Now f ≈ 1.44 / (21 kΩ · 10 µF) ≈ <b>6.9 Hz</b>. Smaller capacitor → faster blinking.',
        },
      ],
    },

    /* ---------------------------------------------------------------- 11 */
    {
      id: 'nightlight', theme: 'transistors', level: L3, title: 'Automatic night light',
      summary: 'A light-dependent resistor and a transistor turn an LED on when it gets dark.',
      solution(c, w) {
        c('rail', 8, -12, { props: { V: 5 } });
        c('res', 8, -10, { rot: 1, label: 'R2', props: { R: 220 } });
        c('led', 8, -6, { rot: 1, label: 'D1', props: { color: 'yellow' } });
        c('bc547', 7, -2, { label: 'Q1' });
        c('gnd', 8, 0);
        c('rail', 2, -10, { props: { V: 5 } });
        c('res', 2, -8, { rot: 1, label: 'R1', props: { R: 47000 } });
        c('ldr', 2, 2, { rot: 1, label: 'R3', id: 'ldr' });
        c('gnd', 2, 4);
        w(2, -6, 2, 0); w(2, -2, 5, -2);
      },
      steps: [
        {
          title: 'LED driver',
          text: 'Use a <b>5 V</b> [[rail]]. Place a [[bc547]] with its emitter to [[gnd]], and connect a <b>220 Ω</b> [[res]] and an [[led]] in series from the rail down to the collector.',
          hint: 'This is the same transistor switch as in the "Transistor as a switch" challenge.',
          check(q) { const L = npnLoad(q, 5); return L.msg; },
        },
        {
          title: 'Light sensor',
          text: 'Connect a <b>47 kΩ</b> [[res]] from the 5 V rail to the base, and a [[ldr]] from the base to ground. Together they form a voltage divider whose output depends on the light.',
          check(q) {
            const t = q.one(NPNS), ldr = q.one('ldr');
            if (!t || !ldr) return false;
            const b = q.n(t, 'B');
            if (!q.across(ldr, b, 0)) return q.isSupply(q.other(ldr, b), 5) ? 'The LDR should go from the base to ground – the resistor goes to the rail.' : 'Connect the LDR from the base to ground.';
            const r = q.all('res').find((x) => q.touches(x, b) && q.isSupply(q.other(x, b), 5));
            if (!r) return 'Connect a resistor from the 5 V rail to the base.';
            return q.near(r.props.R, 47e3, 0.05) ? true : 'Use a 47 kΩ resistor.';
          },
        },
        {
          title: 'Daylight',
          text: 'Select the LDR and drag its <b>Illuminance</b> slider up to about <b>1000 lx</b> (a bright room). The LED should be off.',
          check(q) {
            const ldr = q.one('ldr'), led = q.one('led');
            if (!ldr || !led || ldr.props.lux < 500) return false;
            return q.I(led) < 5e-4 ? true : 'The LED should be off in bright light – check the divider.';
          },
          act: (H) => { H.get('ldr').props.lux = 1000; },
          ok: 'In bright light the LDR has a low resistance (about 1 kΩ). It pulls the base below 0.6 V, so the transistor is off.',
        },
        {
          title: 'Night',
          text: 'Now drag the illuminance down to about <b>1 lx</b> (darkness).',
          check(q) {
            const ldr = q.one('ldr'), led = q.one('led');
            if (!ldr || !led || ldr.props.lux > 3) return false;
            return q.lit(led) ? true : 'The LED should light up in the dark.';
          },
          act: (H) => { H.get('ldr').props.lux = 1; },
          ok: 'In the dark the LDR rises to about 50 kΩ, the base voltage goes above 0.65 V and the transistor turns on. Try to find the light level where it switches (around 15 lx). A larger top resistor makes it switch on at a darker level.',
        },
      ],
    },

    /* ---------------------------------------------------------------- 12 */
    {
      id: 'fulladder', theme: 'logic', level: L3, title: 'Binary full adder',
      summary: 'Build the circuit that adds binary digits – the building block of every computer\'s arithmetic unit.',
      settings: { speed: 0.01, tdiv: 1e-3 },
      solution(c, w) {
        c('logicin', 0, 0, { props: { name: 'A' }, id: 'a' });
        c('logicin', 0, 2, { props: { name: 'B' }, id: 'b' });
        c('logicin', 0, 5, { props: { name: 'CIN' }, id: 'cin' });
        c('xor', 12, 1, { label: 'U1' });
        c('xor', 20, 4, { label: 'U2' });
        c('and', 20, 10, { label: 'U3' });
        c('and', 12, 14, { label: 'U4' });
        c('or', 28, 12, { label: 'U5' });
        c('logicout', 34, 4, { props: { name: 'S' } });
        c('logicout', 34, 12, { props: { name: 'COUT' } });
        w(0, 0, 2, 0, 2, 13, 9, 13); w(2, 0, 9, 0);
        w(0, 2, 4, 2, 4, 15, 9, 15); w(4, 2, 9, 2);
        w(0, 5, 6, 5, 6, 11, 17, 11); w(6, 5, 17, 5);
        w(15, 1, 16, 1, 16, 3, 17, 3); w(16, 3, 16, 9, 17, 9);
        w(23, 4, 34, 4);
        w(23, 10, 24, 10, 24, 11, 25, 11); w(15, 14, 24, 14, 24, 13, 25, 13); w(31, 12, 34, 12);
      },
      steps: [
        {
          title: 'Inputs and outputs',
          text: 'Place three [[logicin]]s and name them <b>A</b>, <b>B</b> and <b>CIN</b> (carry in), and two [[logicout]]s named <b>S</b> (sum) and <b>COUT</b> (carry out). Set the name in the inspector.',
          check(q) {
            const miss = ['A', 'B', 'CIN'].filter((n) => !q.named('logicin', n)).concat(['S', 'COUT'].filter((n) => !q.named('logicout', n)));
            if (miss.length === 5) return false;
            return miss.length ? `Still missing: ${miss.join(', ')}.` : true;
          },
          ok: 'A full adder adds three bits: A + B + CIN. The result (0–3) needs two bits: S is the 1s digit and COUT the 2s digit.',
        },
        {
          title: 'The sum bit',
          text: 'S is 1 when an <b>odd</b> number of inputs is 1: <b>S = A ⊕ B ⊕ CIN</b>. Build it with two [[xor]] gates: the first XORs A and B, the second XORs that result with CIN.',
          hint: 'Crossing wires are not connected – only wire ends and junction dots connect.',
          check: (q) => (q.all('xor', 'xnor').length ? q.truth(['A', 'B', 'CIN'], 'S', (a, b, c) => a ^ b ^ c) : false),
          ok: 'The checker tested all 8 input combinations.',
        },
        {
          title: 'The carry bit',
          text: 'COUT is 1 when <b>at least two</b> inputs are 1: <b>COUT = A·B + CIN·(A ⊕ B)</b>. Use two [[and]] gates and one [[or]] gate. You can reuse the output of the first XOR!',
          check: (q) => (q.all('or', 'and', 'nand', 'nor').length ? q.truth(['A', 'B', 'CIN'], 'COUT', (a, b, c) => a + b + c >= 2) : false),
        },
        {
          title: '1 + 1 + 1',
          text: 'Click all three inputs to make them <b>1</b>. 1 + 1 + 1 = 3, which is <b>11</b> in binary.',
          check(q) {
            const ins = ['A', 'B', 'CIN'].map((n) => q.named('logicin', n)), s = q.named('logicout', 'S'), co = q.named('logicout', 'COUT');
            if (ins.some((x) => !x || !x.props.state) || !s || !co) return false;
            return q.high(s) && q.high(co) ? true : 'Both outputs should be 1 – is the simulation running?';
          },
          act: (H) => { for (const id of ['a', 'b', 'cin']) H.get(id).props.state = true; },
          ok: 'S = 1 and COUT = 1. Chain several full adders (COUT → next CIN) and you can add numbers of any length – the <b>74HC283</b> IC contains four of them.',
        },
      ],
    },

    /* ---------------------------------------------------------------- 13 */
    {
      id: 'latch', theme: 'logic', level: L3, title: 'A memory cell: SR latch',
      summary: 'Two NAND gates that feed each other can remember one bit. This is how flip-flops and memory work.',
      settings: { speed: 0.01, tdiv: 1e-3 },
      solution(c, w) {
        c('nand', 10, 0, { label: 'U1' });
        c('nand', 10, 8, { label: 'U2' });
        c('logicin', 0, -1, { props: { name: '~S' }, id: 's' });
        c('logicin', 0, 9, { props: { name: '~R' }, id: 'r' });
        c('logicout', 18, 0, { props: { name: 'Q' } });
        c('logicout', 18, 8, { props: { name: '~Q' } });
        w(0, -1, 7, -1); w(0, 9, 7, 9); w(13, 0, 18, 0); w(13, 8, 18, 8);
        w(15, 0, 15, 3, 5, 3, 5, 7, 7, 7); w(15, 8, 15, 5, 4, 5, 4, 1, 7, 1);
      },
      steps: [
        {
          title: 'Parts',
          text: 'Place two [[nand]] gates, two [[logicin]]s named <b>~S</b> and <b>~R</b>, and two [[logicout]]s named <b>Q</b> and <b>~Q</b>.',
          hint: 'The ~ means "active low": ~S sets the latch when it is 0.',
          check(q) {
            const miss = ['~S', '~R'].filter((n) => !q.named('logicin', n)).concat(['Q', '~Q'].filter((n) => !q.named('logicout', n)));
            if (q.all('nand').length < 2) return q.all('nand').length ? 'Place a second NAND gate.' : false;
            return miss.length ? `Still missing: ${miss.join(', ')} (set the Name in the inspector).` : true;
          },
        },
        {
          title: 'Cross-couple the gates',
          text: 'Connect the <b>output of each NAND</b> to <b>one input of the other</b> NAND. This feedback loop is what makes it remember.',
          check: (q) => (latchGates(q) ? true : q.all('nand').length >= 2 ? false : false),
        },
        {
          title: 'Inputs and outputs',
          text: 'Connect <b>~S</b> to the free input of the first gate and <b>~R</b> to the free input of the second. Connect <b>Q</b> to the first gate\'s output and <b>~Q</b> to the second\'s. Then click both inputs to set them to <b>1</b> (the resting state).',
          check(q) {
            const g = latchGates(q);
            const s = q.named('logicin', '~S'), r = q.named('logicin', '~R'), Q = q.named('logicout', 'Q'), nQ = q.named('logicout', '~Q');
            if (!g || !s || !r || !Q || !nQ) return false;
            const [g1, g2] = q.n(Q, 0) === q.n(g[0], 'out') ? g : [g[1], g[0]];
            if (q.n(Q, 0) !== q.n(g1, 'out') || q.n(nQ, 0) !== q.n(g2, 'out')) return 'Connect Q to one gate\'s output and ~Q to the other\'s.';
            const ins = (x) => [q.n(x, 'in1'), q.n(x, 'in2')];
            if (!ins(g1).includes(q.n(s, 0))) return '~S must go to the free input of the gate that drives Q.';
            if (!ins(g2).includes(q.n(r, 0))) return '~R must go to the free input of the gate that drives ~Q.';
            return s.props.state && r.props.state ? true : 'Click ~S and ~R so both are 1.';
          },
          act: (H) => { H.get('s').props.state = true; H.get('r').props.state = true; },
        },
        {
          title: 'Store a bit',
          text: '<b>Set:</b> click ~S to 0 and back to 1. Q becomes 1 – and <b>stays</b> 1. <b>Reset:</b> click ~R to 0 and back to 1. Q becomes 0 and stays 0.',
          check(q, mem) {
            const s = q.named('logicin', '~S'), r = q.named('logicin', '~R'), Q = q.named('logicout', 'Q');
            if (!s || !r || !Q || !(s.props.state && r.props.state)) return mem.set || mem.reset ? 'Now set both inputs back to 1.' : false;
            if (q.high(Q)) mem.set = true; else mem.reset = true;
            if (mem.set && mem.reset) return true;
            return mem.set ? 'Q is stored as 1. Now reset it with ~R.' : 'Q is 0. Now set it with ~S.';
          },
          act: [
            (H) => { H.get('s').props.state = false; }, (H) => { H.get('s').props.state = true; },
            (H) => { H.get('r').props.state = false; }, (H) => { H.get('r').props.state = true; },
          ],
          ok: 'With both inputs at 1, Q was sometimes 1 and sometimes 0 – the output depends on what happened <b>before</b>. The circuit remembers! Flip-flops, registers and static RAM are built on this idea.',
        },
      ],
    },

    /* ================================================================ DC basics */
    {
      id: 'resnet', theme: 'basics', level: L1, title: 'Series and parallel',
      summary: 'Combine resistors in series and in parallel, predict the current and check your prediction with meters.',
      solution(c, w) {
        c('vdc', 0, 0, { label: 'V1', props: { V: 6 } });
        c('gnd', 0, 4);
        c('ameter', 4, -4);
        c('res', 8, -2, { rot: 1, label: 'R1', props: { R: 1000 }, id: 'r1' });
        c('res', 8, 2, { rot: 1, label: 'R2', props: { R: 1000 } });
        c('vmeter', 11, -2, { rot: 1 });
        w(0, 2, 0, 4); w(0, -2, 0, -4, 2, -4); w(6, -4, 11, -4); w(8, 0, 11, 0); w(8, 4, 0, 4);
      },
      steps: [
        {
          title: 'Source and ground',
          text: 'Place a [[vdc]] set to <b>6 V</b> and connect its <b>−</b> terminal to [[gnd]].',
          check: (q) => sourceCheck(q, 6),
        },
        {
          title: 'Two resistors in series',
          text: 'Place an [[ameter]] and two <b>1 kΩ</b> [[res]]. Connect them in one loop: <b>+</b> → ammeter → R1 → R2 → ground. <i>Predict</i> the current before you look!',
          hint: 'In series, the same current flows through every part, and the resistances add up.',
          check(q) {
            const am = q.one('ameter'), rs = q.all('res');
            if (!am || rs.length < 2) return false;
            if (rs.some((r) => !q.near(r.props.R, 1000, 0.02))) return 'Set both resistors to 1 kΩ.';
            const i = Math.abs(q.I(am));
            if (q.near(i, 0.003, 0.03)) return true;
            if (i > 0.02) return 'Far too much current – the ammeter must be in series with the resistors, not directly across the source.';
            if (q.near(i, 0.006, 0.03)) return 'Only one resistor is in the current path – the current must pass through both, one after the other.';
            if (q.near(i, 0.012, 0.03)) return 'The resistors are in parallel – connect them in series (one after the other).';
            return 'No current yet – make a closed loop: + → ammeter → R1 → R2 → ground.';
          },
          ok: 'R<sub>total</sub> = R1 + R2 = 2 kΩ, so I = 6 V / 2 kΩ = <b>3 mA</b>.',
        },
        {
          title: 'One more in parallel',
          text: 'Connect a third <b>1 kΩ</b> [[res]] <b>in parallel</b> with R2 (the resistor next to ground): both its ends go to the same two points as R2. Will the current go up or down?',
          check(q) {
            const am = q.one('ameter'), rs = q.all('res');
            if (!am || rs.length < 3) return false;
            const i = Math.abs(q.I(am));
            if (q.near(i, 0.004, 0.03)) return true;
            if (q.near(i, 0.002, 0.03)) return 'All three resistors are in series now – connect R3 across R2 instead (both ends to the same points).';
            return `The ammeter shows ${EL.util.fmt(i, 'A')} – connect R3 directly across R2 and use 1 kΩ.`;
          },
          act: (H) => { H.c('res', 14, 2, { rot: 1, label: 'R3', props: { R: 1000 } }); H.w(11, 0, 14, 0); H.w(14, 4, 8, 4); },
          ok: 'Two 1 kΩ in parallel give 500 Ω (1/R = 1/1k + 1/1k). Total 1.5 kΩ → I = 6 V / 1.5 kΩ = <b>4 mA</b>. Adding a resistor in parallel gives the current another path, so the current goes <b>up</b>.',
        },
        {
          title: 'Voltage across R1',
          text: 'Connect a [[vmeter]] across <b>R1</b> (the resistor next to the ammeter). Predict the reading with U = R · I first.',
          check(q) {
            const vm = q.one('vmeter');
            if (!vm) return false;
            const r = q.all('res').find((x) => q.across(vm, ...q.ends(x)));
            if (!r) return 'Connect the voltmeter\'s terminals to the two ends of R1.';
            const u = Math.abs(q.v(q.n(vm, 0)) - q.v(q.n(vm, 1)));
            if (q.near(u, 4, 0.03)) return true;
            if (q.near(u, 2, 0.03)) return 'That is the parallel pair (2 V). Measure across R1 instead.';
            return `The voltmeter shows ${EL.util.fmt(u, 'V')}.`;
          },
          ok: 'U = 1 kΩ · 4 mA = <b>4 V</b>. The parallel pair gets the remaining 2 V: together they add up to the 6 V of the source. This is <b>Kirchhoff\'s voltage law</b>.',
        },
        {
          title: 'Design for 6 mA',
          text: 'Change <b>only R1</b> so that the ammeter shows <b>6 mA</b>.',
          hint: 'The total resistance must be 6 V / 6 mA = 1 kΩ. The parallel pair is already 500 Ω.',
          check(q) {
            const am = q.one('ameter');
            if (!am || q.all('res').length < 3) return false;
            const i = Math.abs(q.I(am));
            return q.near(i, 0.006, 0.03) ? true : `The ammeter shows ${EL.util.fmt(i, 'A')}.`;
          },
          act: (H) => { H.get('r1').props.R = 500; },
          ok: 'R1 = 1 kΩ − 500 Ω = <b>500 Ω</b>.',
        },
      ],
    },
    {
      id: 'pot', theme: 'basics', level: L1, title: 'Potentiometer dimmer',
      summary: 'A potentiometer is a voltage divider you can adjust. Set an exact voltage and use it to dim an LED.',
      solution(c, w) {
        c('vdc', 0, 0, { label: 'V1', props: { V: 5 } });
        c('gnd', 0, 4);
        c('pot', 6, 0, { rot: 1, label: 'RV1', id: 'pot' });
        c('probe', 12, 0, { label: 'Vout' });
        w(0, -2, 0, -4, 6, -4, 6, -2); w(0, 2, 0, 4); w(6, 2, 6, 4, 0, 4); w(8, 0, 12, 0);
      },
      steps: [
        {
          title: 'Source and ground',
          text: 'Place a [[vdc]] set to <b>5 V</b> and connect its <b>−</b> terminal to [[gnd]].',
          check: (q) => sourceCheck(q, 5),
        },
        {
          title: 'Place the potentiometer',
          text: 'Place a [[pot]] (10 kΩ). Connect its two <b>end terminals</b> to <b>+</b> and to ground. The third pin – the <b>wiper</b>, with the arrow – slides along the resistor.',
          check(q) {
            const p = q.one('pot');
            if (!p) return false;
            if (q.across(p, q.plus(), 0)) return true;
            const w = q.n(p, 'W');
            if (w === 0 || w === q.plus()) return 'The wiper (the pin with the arrow) is the output – connect the two <i>end</i> pins to + and ground.';
            return 'Connect one end pin to + and the other to ground.';
          },
        },
        {
          title: 'Measure the wiper',
          text: 'Put a [[probe]] (or a voltmeter to ground) on the wiper.',
          check(q) { const p = q.one('pot'); return !!(p && q.probed(q.n(p, 'W'))); },
          ok: 'At 50 % the wiper sits in the middle of the resistor: the output is half of 5 V. A potentiometer is a <b>voltage divider</b> you can adjust.',
        },
        {
          title: 'Set exactly 2 V',
          text: 'Select the potentiometer and drag its <b>Wiper position</b> slider until the output is <b>2.0 V</b>.',
          hint: 'If the voltage goes the wrong way, slide the other way – it depends on which end you connected to +.',
          check(q) {
            const p = q.one('pot'), v = p && q.v(q.n(p, 'W'));
            if (!p || !q.probed(q.n(p, 'W'))) return false;
            return q.near(v, 2, 0.03) ? true : `The output is ${EL.util.fmt(v, 'V')}.`;
          },
          act: (H) => { H.get('pot').props.pos = 60; },
          ok: '2 V is 40 % of 5 V, so the wiper sits at 40 % of the way up from the grounded end.',
        },
        {
          title: 'An LED dimmer',
          text: 'Connect a <b>220 Ω</b> [[res]] and an [[led]] in series from the wiper to ground. Now slide the wiper <b>all the way</b> to one end and then to the other while watching the LED.',
          check(q, mem) {
            const p = q.one('pot'), led = q.one('led');
            if (!p || !led) return false;
            const w = q.n(p, 'W');
            if (!q.all('res').some((r) => q.touches(r, w))) return 'Connect the resistor to the wiper.';
            const i = q.I(led);
            if (i > 0.008) mem.bright = true;
            if (i < 2e-4) mem.dark = true;
            if (mem.bright && mem.dark) return true;
            if (mem.bright) return 'Bright! Now slide the wiper to the other end.';
            return 'Slide the wiper all the way until the LED is bright.';
          },
          act: [
            (H) => { H.c('res', 14, 0, { label: 'R1', props: { R: 220 } }); H.c('led', 18, 2, { rot: 1, label: 'D1' }); H.c('gnd', 18, 6); H.w(16, 0, 18, 0); H.w(18, 4, 18, 6); },
            (H) => { H.get('pot').props.pos = 0; },
            (H) => { H.get('pot').props.pos = 100; },
          ],
          ok: 'A simple dimmer. Notice that the LED stays dark for a large part of the range: it needs about 1.8 V before any current flows.',
        },
      ],
    },

    /* ================================================================ Diodes & power supplies */
    {
      id: 'bridge', theme: 'power', level: L2, title: 'Bridge rectifier',
      summary: 'Four diodes in a bridge use both halves of the AC wave. Compare the ripple with the single-diode rectifier.',
      settings: { speed: 0.05, tdiv: 0.01 },
      solution(c, w) {
        c('vac', 0, 1, { label: 'V1', props: { amp: 10, f: 50 } });
        c('diode', 6, -1, { rot: 3, label: 'D1' });
        c('diode', 6, 3, { rot: 3, label: 'D3' });
        c('diode', 10, -1, { rot: 3, label: 'D2' });
        c('diode', 10, 3, { rot: 3, label: 'D4' });
        c('gnd', 8, 5);
        c('res', 16, 0, { rot: 1, label: 'RL', props: { R: 1000 } });
        c('probe', 18, -5, { label: 'Vout' });
        w(0, -1, 3, -1, 3, 1, 6, 1); w(0, 3, 0, 9, 12, 9, 12, 1, 10, 1);
        w(6, -3, 6, -5, 10, -5, 10, -3); w(10, -5, 16, -5, 16, -2); w(16, -5, 18, -5);
        w(6, 5, 10, 5); w(16, 2, 16, 5, 10, 5);
      },
      steps: [
        {
          title: 'A floating AC source',
          text: 'Place a [[vac]] with Waveform <b>Sine</b>, Amplitude <b>10 V</b> and Frequency <b>50 Hz</b>. This time, do <b>not</b> connect it to ground – the bridge decides where ground is.',
          check(q) {
            const g = q.one('vac');
            if (!g) return false;
            const gc = genCheck(q, { wave: 'sine', amp: 10, f: 50, floating: true });
            if (gc !== true) return gc;
            return q.gnd(g, '+') || q.gnd(g, '−') ? 'Remove the ground connection from the generator.' : true;
          },
        },
        {
          title: 'Four diodes and a load',
          text: 'Build the bridge from four [[diode]]s. The <b>+ output</b> is where two <b>cathodes</b> meet, the <b>− output</b> where two <b>anodes</b> meet. Each generator terminal goes to the anode of one diode and the cathode of another. Connect the − output to [[gnd]], and a <b>1 kΩ</b> [[res]] load from the + output to ground.',
          hint: 'Stand the diodes up in two columns, all pointing upwards (rotate with <kbd>R</kbd>). Join the tops (the + output) and the bottoms (the − output), and connect the generator to the middle of each column.',
          check(q) {
            const B = bridgeNodes(q);
            if (B.msg !== true) return B.msg;
            const r = q.all('res').find((x) => q.across(x, B.out, 0));
            if (!r) return 'Connect the load resistor from the + output (the two cathodes) to ground.';
            return q.near(r.props.R, 1000, 0.05) ? true : 'Use a 1 kΩ load.';
          },
        },
        {
          title: 'Both halves',
          text: 'Put a [[probe]] on the + output and run the simulation.',
          check(q, mem) {
            const B = bridgeNodes(q);
            if (B.msg !== true || !q.probed(B.out)) return false;
            const vin = q.v(B.P) - q.v(B.N), vout = q.v(B.out);
            if (vin > 5 && vout > 7) mem.pos = true;
            if (vin < -5 && vout > 7) mem.neg = true;
            return mem.pos && mem.neg ? true : 'Run the simulation (Space).';
          },
          ok: 'Now <b>both</b> half-waves come out positive – the negative half is flipped over. The peak is about 1.4 V lower than the input, because the current always passes through <b>two</b> diodes.',
        },
        {
          title: 'Smooth it',
          text: 'Connect a <b>100 µF</b> [[ecap]] across the load, with <b>+</b> on the output.',
          check(q, mem) {
            const B = bridgeNodes(q);
            if (B.msg !== true) return false;
            const ec = q.all('ecap', 'cap').find((x) => q.across(x, B.out, 0));
            if (!ec) return false;
            if (ec.type === 'ecap' && q.n(ec, '+') !== B.out) return 'The capacitor is reversed – its + terminal must be on the output.';
            if (!q.near(ec.props.C, 100e-6, 0.05)) return 'Use a 100 µF capacitor.';
            mem.run = q.v(B.out) > 7.3 ? (mem.run || 0) + 1 : 0;
            return mem.run >= 8 ? true : 'Keep the simulation running for a moment.';
          },
          act: (H) => { H.c('ecap', 14, 0, { rot: 1, label: 'C1', props: { C: 100e-6 } }); H.w(14, -5, 14, -2); H.w(14, 2, 14, 5); },
          ok: 'The capacitor is now topped up <b>100</b> times per second instead of 50, so the ripple is about <b>half</b> as large as with a single diode and the same capacitor (≈ 0.7 V instead of ≈ 1.5 V).',
        },
      ],
    },
    {
      id: 'reg7805', theme: 'power', level: L2, title: '5 V supply with a 7805',
      summary: 'A voltage-regulator IC gives a rock-steady 5 V. Load it, starve it and find its limits.',
      solution(c, w) {
        c('vdc', 0, 0, { label: 'V1', props: { V: 12 }, id: 'v1' });
        c('gnd', 0, 4);
        c('ic', 8, -4, { label: 'U1', props: { ic: '7805' } });
        c('probe', 16, -4, { label: 'Vout' });
        w(0, -2, 0, -4, 3, -4); w(0, 2, 0, 4); w(8, 0, 8, 4, 0, 4); w(13, -4, 16, -4);
      },
      steps: [
        {
          title: 'Source and ground',
          text: 'Place a [[vdc]] set to <b>12 V</b> and connect its <b>−</b> terminal to [[gnd]].',
          check: (q) => sourceCheck(q, 12),
        },
        {
          title: 'The regulator',
          text: 'Place an [[ic:7805]] regulator. Connect <b>IN</b> to +, <b>GND</b> to ground, and put a [[probe]] on <b>OUT</b>.',
          check(q) {
            const u = q.ic('7805');
            if (!u) return false;
            if (q.n(u, 'IN') !== q.plus()) return 'Connect IN to the + terminal of the source.';
            if (!q.gnd(u, 'GND')) return 'Connect the GND pin to ground.';
            if (!q.probed(q.n(u, 'OUT'))) return 'Put a probe (or a voltmeter to ground) on OUT.';
            return q.near(q.v(q.n(u, 'OUT')), 5, 0.03) ? true : 'The output should be 5 V – check the wiring.';
          },
          ok: 'The 7805 turns anything from about 7 V to 35 V into a steady <b>5 V</b> – the voltage most logic chips need.',
        },
        {
          title: 'Add a load',
          text: 'Connect a <b>100 Ω</b> [[res]] from OUT to ground. How much current does it draw? Does the output voltage change?',
          check(q) {
            const u = q.ic('7805'), out = u && q.n(u, 'OUT');
            const r = q.all('res').find((x) => q.across(x, out, 0));
            if (!r) return false;
            if (!q.near(r.props.R, 100, 0.05)) return 'Use a 100 Ω load.';
            return q.near(q.v(out), 5, 0.02) ? true : 'The output should stay at 5 V.';
          },
          act: (H) => { H.c('res', 16, -2, { rot: 1, label: 'RL', props: { R: 100 } }); H.w(16, 0, 16, 4, 8, 4); },
          ok: 'The load draws 5 V / 100 Ω = <b>50 mA</b> and the output stays at 5.0 V. The regulator turns the extra (12 − 5) V × 50 mA = <b>0.35 W</b> into heat – real 7805s often need a heatsink.',
        },
        {
          title: 'Too little input',
          text: 'Lower the source to <b>6 V</b>. What happens to the output?',
          check(q) {
            const s = q.one('vdc'), u = q.ic('7805');
            if (!s || !u || s.props.V > 6.5) return false;
            return q.v(q.n(u, 'OUT')) < 4.8 ? true : 'Lower the input to 6 V.';
          },
          act: (H) => { H.get('v1').props.V = 6; },
          ok: 'The output drops to about 4 V. The regulator needs some headroom – the <b>drop-out voltage</b>, about 2 V for a 7805.',
        },
        {
          title: 'Find the limit',
          text: 'Raise the input step by step until the output is back at 5 V. What is the <b>lowest</b> input voltage that works?',
          check(q) {
            const s = q.one('vdc'), u = q.ic('7805');
            if (!s || !u) return false;
            const ok = q.v(q.n(u, 'OUT')) > 4.95;
            if (ok && s.props.V >= 6.9 && s.props.V <= 7.5) return true;
            if (ok && s.props.V > 7.5) return 'That works – but can you go lower? Find the lowest voltage that still gives 5 V.';
            return s.props.V > 6.5 ? 'Not enough yet – raise the input a little more.' : false;
          },
          act: (H) => { H.get('v1').props.V = 7; },
          ok: 'About <b>7 V</b>: 5 V out + 2 V drop-out. That\'s why 7805 circuits are often fed from a 9 V battery or a 12 V adapter. Combine it with the bridge rectifier and you have a complete mains power supply!',
        },
      ],
    },

    /* ================================================================ Transistors */
    {
      id: 'mosfet', theme: 'transistors', level: L2, title: 'MOSFET switch',
      summary: 'A MOSFET is switched by voltage, not current. Switch a lamp and learn why the gate needs a pull-down resistor.',
      solution(c, w) {
        c('rail', 8, -12, { props: { V: 5 } });
        c('lamp', 8, -8, { rot: 1, label: 'LA1' });
        c('nmos', 7, -2, { label: 'Q1' });
        c('gnd', 8, 2);
        c('rail', 0, -8, { props: { V: 5 } });
        c('switch', 0, -4, { rot: 1, label: 'S1', id: 's1' });
        c('res', 2, 2, { rot: 1, label: 'R1', props: { R: 100000 } });
        c('gnd', 2, 6);
        w(8, -12, 8, -10); w(8, -6, 8, -4); w(8, 0, 8, 2); w(0, -8, 0, -6); w(0, -2, 5, -2); w(2, 0, 2, -2); w(2, 4, 2, 6);
      },
      steps: [
        {
          title: 'Rail, ground and MOSFET',
          text: 'Place a <b>5 V</b> [[rail]], a [[gnd]] and an [[nmos]]. The MOSFET has a <b>G</b>ate (left), a <b>D</b>rain (top) and a <b>S</b>ource (bottom, with the arrow). Connect the source to ground.',
          check(q) {
            const m = q.one('nmos'), r = q.one('rail');
            if (!m) return false;
            if (!r) return 'Place a supply rail as well.';
            if (!q.near(r.props.V, 5, 0.02)) return 'Set the rail to 5 V.';
            return q.gnd(m, 'S') ? true : 'Connect the source (bottom pin) to ground.';
          },
        },
        {
          title: 'The lamp',
          text: 'Connect a [[lamp]] between the 5 V rail and the <b>drain</b>.',
          check(q) {
            const m = q.one('nmos'), l = q.one('lamp');
            if (!m || !l) return false;
            const d = q.n(m, 'D');
            if (!q.touches(l, d)) return 'Connect one end of the lamp to the drain (top pin).';
            return q.isSupply(q.other(l, d), 5) ? true : 'Connect the other end of the lamp to the 5 V rail.';
          },
          ok: 'The lamp is dark: the gate is at 0 V, so the MOSFET is <b>off</b>.',
        },
        {
          title: 'Switch the gate',
          text: 'Connect a [[switch]] from a 5 V rail to the <b>gate</b>, then click it to <b>close</b> it.',
          check(q) {
            const m = q.one('nmos'), sw = q.one('switch'), l = q.one('lamp');
            if (!m || !sw || !l) return false;
            if (!q.touches(sw, q.n(m, 'G'))) return 'Connect the switch to the gate (left pin).';
            if (!sw.props.closed) return 'Click the switch to close it.';
            return q.I(l) > 0.04 ? true : 'The switch is closed but the lamp is dark – connect the other end of the switch to 5 V.';
          },
          act: (H) => { H.get('s1').props.closed = true; },
          ok: 'The lamp lights with about 50 mA. Hover over the MOSFET: <b>no current</b> flows into the gate. The gate is insulated – the <i>voltage</i> V<sub>GS</sub> above the threshold (1.5 V) turns it on.',
        },
        {
          title: 'Pull-down resistor',
          text: 'Open the switch. In a real circuit the gate would now be <b>floating</b>: it keeps its charge, and the lamp might stay on. Fix this with a <b>100 kΩ</b> [[res]] from the gate to ground – a <i>pull-down</i>.',
          check(q) {
            const m = q.one('nmos'), sw = q.one('switch'), l = q.one('lamp');
            if (!m || !sw || !l || sw.props.closed) return false;
            const pd = q.all('res').find((r) => q.across(r, q.n(m, 'G'), 0));
            if (!pd) return 'Add the pull-down resistor from the gate to ground.';
            if (pd.props.R < 1000) return 'The pull-down should be large (100 kΩ) – otherwise it wastes current when the switch is closed.';
            return q.I(l) < 1e-3 ? true : 'The lamp should be off now.';
          },
          act: (H) => { H.get('s1').props.closed = false; },
          ok: 'The pull-down drains the gate charge, so the MOSFET switches off reliably. When the switch is closed, only 5 V / 100 kΩ = 50 µA flows through it.',
        },
        {
          title: 'Why MOSFETs?',
          text: 'Close the switch again and hover over the MOSFET and the lamp. The gate takes no current at all, yet the MOSFET switches 50 mA – and bigger MOSFETs switch many amperes. That is why MOSFETs are used to drive motors and LED strips from a microcontroller pin.',
        },
      ],
    },

    /* ================================================================ Capacitors & timing */
    {
      id: 'lowpass', theme: 'timing', level: L2, title: 'RC filters',
      summary: 'A resistor and a capacitor make a filter. Find its cut-off frequency, then turn it into a high-pass filter.',
      settings: { speed: 0.01, tdiv: 2e-3, scopeMode: 'trigger' },
      solution(c, w) {
        c('vac', 0, 0, { label: 'V1', props: { amp: 1, f: 100 }, id: 'g' });
        c('gnd', 0, 4);
        c('res', 4, -4, { label: 'R1', props: { R: 1000 } });
        c('cap', 8, 0, { rot: 1, label: 'C1', props: { C: 100e-9 } });
        c('probe', 0, -4, { label: 'Vin' });
        c('probe', 10, -4, { label: 'Vout' });
        w(0, 2, 0, 4); w(0, -2, 0, -4, 2, -4); w(6, -4, 8, -4, 8, -2); w(8, 2, 8, 4, 0, 4); w(8, -4, 10, -4);
      },
      steps: [
        {
          title: 'Signal generator',
          text: 'Place a [[vac]] with Waveform <b>Sine</b>, Amplitude <b>1 V</b> and Frequency <b>100 Hz</b>. Connect its <b>−</b> terminal to [[gnd]].',
          check: (q) => genCheck(q, { wave: 'sine', amp: 1, f: 100 }),
        },
        {
          title: 'Resistor and capacitor',
          text: 'Connect a <b>1 kΩ</b> [[res]] from + of the generator to a new point (the output), and a <b>100 nF</b> [[cap]] from the output to ground.',
          hint: 'Type <code>100n</code> for 100 nF.',
          check(q) {
            const F = filterParts(q, 'low');
            if (!F) return q.one('cap', 'ecap') && q.one('res') ? 'Connect the resistor from + to the output, and the capacitor from the output to ground.' : false;
            return q.near(F.r.props.R * F.cap.props.C, 1e-4, 0.05) ? true : 'Use R = 1 kΩ and C = 100 nF.';
          },
          ok: 'The <b>cut-off frequency</b> is f<sub>c</sub> = 1 / (2π · R · C) = 1 / (2π · 1 kΩ · 100 nF) ≈ <b>1.6 kHz</b>.',
        },
        {
          title: 'Low frequencies pass',
          text: 'Put a [[probe]] on the generator output and one on the filter output, and run the simulation. Compare the two amplitudes on the oscilloscope.',
          check(q) {
            const F = filterParts(q, 'low');
            if (!F || !q.probed(F.out) || !q.probed(F.plus)) return false;
            const k = q.ratio(F.g, '+', F.cap, F.outPin);
            return k > 0.95 ? true : `Output / input = ${isFinite(k) ? Math.round(k * 100) + ' %' : '?'} – set the frequency to 100 Hz.`;
          },
          ok: 'At 100 Hz, far below f<sub>c</sub>, the output is practically as large as the input.',
        },
        {
          title: 'At the cut-off frequency',
          text: 'Set the generator frequency to <b>1.6 kHz</b>. How large is the output now? Set the oscilloscope to <b>0.2 ms/div</b> to see the waves clearly.',
          check(q) {
            const F = filterParts(q, 'low');
            if (!F || !(F.g.props.f >= 1450 && F.g.props.f <= 1750)) return false;
            const k = q.ratio(F.g, '+', F.cap, F.outPin);
            return q.near(k, 0.707, 0.06) ? true : `Output / input = ${Math.round(k * 100)} % – expected about 71 %.`;
          },
          act: (H) => { H.get('g').props.f = 1600; },
          ok: 'At f<sub>c</sub> the output is 1/√2 ≈ <b>71 %</b> of the input (−3 dB), and it lags 45° behind the input – you can see the shift on the scope.',
        },
        {
          title: 'High frequencies are blocked',
          text: 'Now set the frequency to <b>10 kHz</b> (and the oscilloscope to <b>50 µs/div</b>).',
          check(q) {
            const F = filterParts(q, 'low');
            if (!F || F.g.props.f < 9000) return false;
            const k = q.ratio(F.g, '+', F.cap, F.outPin);
            return k < 0.2 ? true : `Output / input = ${Math.round(k * 100)} %.`;
          },
          act: (H) => { H.get('g').props.f = 10000; },
          ok: 'Only about <b>16 %</b> gets through: the capacitor\'s reactance X<sub>C</sub> = 1 / (2π·f·C) is now just 160 Ω. This is a <b>low-pass filter</b> – it removes high-frequency noise.',
        },
        {
          title: 'Swap them: high-pass',
          text: 'Swap the resistor and the capacitor: the <b>capacitor</b> from the generator to the output, the <b>resistor</b> from the output to ground. Compare the output at <b>10 kHz</b> and at <b>100 Hz</b>.',
          check(q, mem) {
            const F = filterParts(q, 'high');
            if (!F) return false;
            const f = F.g.props.f, k = q.ratio(F.g, '+', F.r, F.outPin);
            if (f >= 9000 && k > 0.95) mem.hi = true;
            if (f <= 110 && k < 0.1) mem.lo = true;
            if (mem.hi && mem.lo) return true;
            return mem.hi ? 'High frequencies pass. Now try 100 Hz.' : mem.lo ? 'Low frequencies are blocked. Now try 10 kHz.' : 'Try 10 kHz and 100 Hz.';
          },
          act: [
            (H) => {
              H.clear();
              H.c('vac', 0, 0, { label: 'V1', props: { amp: 1, f: 10000 }, id: 'g' });
              H.c('gnd', 0, 4);
              H.c('cap', 4, -4, { label: 'C1', props: { C: 100e-9 } });
              H.c('res', 8, 0, { rot: 1, label: 'R1', props: { R: 1000 } });
              H.c('probe', 0, -4, { label: 'Vin' });
              H.c('probe', 10, -4, { label: 'Vout' });
              H.w(0, 2, 0, 4); H.w(0, -2, 0, -4, 2, -4); H.w(6, -4, 8, -4, 8, -2); H.w(8, 2, 8, 4, 0, 4); H.w(8, -4, 10, -4);
            },
            (H) => { H.get('g').props.f = 100; },
          ],
          ok: 'A <b>high-pass filter</b> does the opposite: it blocks low frequencies (and DC) and lets high ones through. Amplifiers use this to pass audio from one stage to the next while blocking DC.',
        },
      ],
    },
    {
      id: 'monostable', theme: 'timing', level: L3, title: '555 one-shot timer',
      summary: 'Press a button and the LED stays on for a set time. Design the timing with T = 1.1·R·C.',
      settings: { speed: 1, tdiv: 0.5 },
      solution(c, w) {
        c('ic', 0, 0, { label: 'U1', props: { ic: '555' } });
        c('rail', -2, -9, { props: { V: 9 } });
        c('gnd', 0, 8);
        c('res', -10, -6, { rot: 1, label: 'R1', props: { R: 100000 } });
        c('ecap', -10, 2, { rot: 1, label: 'C1', props: { C: 10e-6 }, id: 'c1' });
        c('gnd', -10, 6);
        c('res', -16, 5, { rot: 1, label: 'R2', props: { R: 10000 } });
        c('button', -16, 13, { rot: 1, label: 'S1', id: 'b1' });
        c('gnd', -16, 17);
        c('res', 10, -2, { label: 'R3', props: { R: 470 } });
        c('led', 14, 0, { rot: 1, label: 'D1' });
        c('gnd', 14, 2);
        w(-2, -6, -2, -9); w(2, -6, 2, -8, -2, -8); w(0, 6, 0, 8);
        w(-10, -8, -10, -9, -2, -9); w(-10, -4, -10, -2, -6, -2); w(-8, -2, -8, 0, -6, 0); w(-10, 0, -8, 0); w(-10, 4, -10, 6);
        w(-6, 2, -7, 2, -7, 9, -16, 9); w(-16, 7, -16, 9); w(-16, 3, -16, -9, -10, -9); w(-16, 9, -16, 11); w(-16, 15, -16, 17);
        w(6, -2, 8, -2); w(12, -2, 14, -2);
      },
      steps: [
        {
          title: 'Power the 555',
          text: 'Place an [[ic:555]] timer. Connect <b>VCC</b> and <b>~RESET</b> to a <b>9 V</b> [[rail]] and <b>GND</b> to [[gnd]].',
          check: (q) => power555(q, 9),
        },
        {
          title: 'Trigger button',
          text: 'Connect a <b>10 kΩ</b> [[res]] from 9 V to <b>TRIG</b> – a <i>pull-up</i> that keeps the trigger high – and a [[button]] from TRIG to ground. Pressing the button pulls TRIG low, which starts the timer.',
          check(q) {
            const u = q.ic('555');
            if (!u) return false;
            const trig = q.n(u, 'TRIG');
            const pu = q.all('res').find((r) => q.touches(r, trig) && q.isSupply(q.other(r, trig), 9));
            const b = q.all('button').find((x) => q.across(x, trig, 0));
            if (!pu && !b) return false;
            if (!pu) return 'Connect a 10 kΩ pull-up resistor from 9 V to TRIG.';
            if (!b) return 'Connect the push button from TRIG to ground.';
            return q.near(pu.props.R, 1e4, 0.05) ? true : 'Use 10 kΩ for the pull-up.';
          },
        },
        {
          title: 'Timing network',
          text: 'Connect <b>R = 100 kΩ</b> from 9 V to <b>DIS</b>, wire <b>DIS</b> to <b>THR</b>, and connect a <b>10 µF</b> [[ecap]] from THR to ground (+ towards THR).',
          check(q) {
            const u = q.ic('555');
            if (!u) return false;
            const dis = q.n(u, 'DIS'), thr = q.n(u, 'THR');
            const r = q.all('res').find((x) => q.touches(x, dis) && q.isSupply(q.other(x, dis), 9));
            const cap = q.all('ecap', 'cap').find((x) => q.across(x, thr, 0));
            if (!r && !cap) return false;
            if (!r) return 'Connect a 100 kΩ resistor from 9 V to DIS.';
            if (dis !== thr) return 'Wire DIS and THR together.';
            if (!cap) return 'Connect the capacitor from THR to ground.';
            if (cap.type === 'ecap' && q.n(cap, '+') !== thr) return 'The capacitor is reversed – + goes to THR, − to ground.';
            return q.near(r.props.R * cap.props.C, 1, 0.06) ? true : 'Use R = 100 kΩ and C = 10 µF.';
          },
          ok: 'Pulse length T = 1.1 · R · C = 1.1 · 100 kΩ · 10 µF ≈ <b>1.1 s</b>.',
        },
        {
          title: 'Output and LED',
          text: 'Connect <b>OUT</b> through a <b>470 Ω</b> [[res]] to an [[led]], with the cathode to ground. Run the simulation and give the button a <b>short</b> press.',
          hint: 'While the button is held down, the 555 keeps re-triggering – so let go quickly.',
          check(q, mem) {
            const d = pulse(q, mem);
            if (d === false) return false;
            if (typeof d === 'string') return d;
            return d > 0.8 && d < 1.6 ? true : `The LED was on for ${d.toFixed(1)} s – it should be about 1.1 s.`;
          },
          act: [(H) => { H.get('b1').state = true; }, (H) => { H.get('b1').state = false; }],
          ok: 'However short the press, the LED stays on for about <b>1.1 s</b>. The 555 charges the capacitor through R until it reaches ⅔ of 9 V, then switches off and empties the capacitor.',
        },
        {
          title: 'Five seconds',
          text: 'Change the capacitor so the LED stays on for about <b>5 seconds</b>. Calculate first, then press the button to test it.',
          hint: 'C = T / (1.1 · R) = 5 s / (1.1 · 100 kΩ) ≈ 45 µF. The nearest standard value is 47 µF.',
          check(q, mem) {
            const d = pulse(q, mem);
            if (d === false) return false;
            if (typeof d === 'string') return d;
            return d > 4.3 && d < 6 ? true : `The LED was on for ${d.toFixed(1)} s – it should be about 5 s.`;
          },
          act: [(H) => { H.get('c1').props.C = 47e-6; H.get('b1').state = true; }, (H) => { H.get('b1').state = false; }],
          ok: 'T = 1.1 · 100 kΩ · 47 µF ≈ <b>5.2 s</b>. One-shot timers are used for staircase lights, button debouncing and watchdogs.',
        },
      ],
    },

    /* ================================================================ Op-amps */
    {
      id: 'inverting', theme: 'opamps', level: L2, title: 'Inverting amplifier',
      summary: 'Flip and scale a signal with an op-amp, and discover the virtual ground at its input.',
      settings: { speed: 0.002, tdiv: 5e-4 },
      solution(c, w) {
        c('opamp', 10, 0, { label: 'U1' });
        c('vac', 0, 2, { label: 'V1', props: { amp: 1, f: 1000 } });
        c('gnd', 0, 6);
        c('gnd', 7, 3);
        c('res', 4, -1, { label: 'Rin', props: { R: 10000 } });
        c('res', 10, -5, { label: 'Rf', props: { R: 20000 }, id: 'rf' });
        c('probe', 0, -1, { label: 'Vin' });
        c('probe', 16, 0, { label: 'Vout' });
        c('probe', 6, -3, { label: 'V−' });
        w(0, 4, 0, 6); w(0, 0, 0, -1, 2, -1); w(6, -1, 7, -1); w(7, 1, 7, 3);
        w(6, -1, 6, -5, 8, -5); w(12, -5, 14, -5, 14, 0); w(13, 0, 16, 0);
      },
      steps: [
        {
          title: 'Op-amp and generator',
          text: 'Place an [[opamp]] and a [[vac]] (Sine, Amplitude <b>1 V</b>, <b>1 kHz</b>) with its − terminal to [[gnd]]. Connect the op-amp\'s <b>+</b> input to ground.',
          check(q) {
            const op = q.one('opamp'), g = q.one('vac');
            if (!op || !g) return false;
            const gc = genCheck(q, { amp: 1, f: 1000 });
            if (gc !== true) return gc;
            return q.gnd(op, '+') ? true : 'Connect the op-amp\'s + input to ground.';
          },
        },
        {
          title: 'Input and feedback resistors',
          text: 'Connect <b>Rin = 10 kΩ</b> from + of the generator to the op-amp\'s <b>−</b> input, and <b>Rf = 20 kΩ</b> from the output back to the − input.',
          check(q) {
            const op = q.one('opamp'), g = q.one('vac');
            if (!op || !g) return false;
            const minus = q.n(op, '−'), out = q.n(op, 'out');
            const rin = q.all('res').find((r) => q.across(r, q.n(g, '+'), minus)), rf = q.all('res').find((r) => q.across(r, out, minus));
            if (!rin && !rf) return false;
            if (!rin) return 'Connect a resistor from the generator\'s + terminal to the − input.';
            if (!rf) return 'Connect a resistor from the output to the − input.';
            return q.near(rin.props.R, 1e4, 0.02) && q.near(rf.props.R, 2e4, 0.02) ? true : 'Use Rin = 10 kΩ and Rf = 20 kΩ.';
          },
        },
        {
          title: 'Measure the gain',
          text: 'Put [[probe]]s on the generator output and the op-amp output and run. Compare the two traces.',
          check: (q, mem) => gainCheck(q, mem, -2, true, true),
          ok: 'Gain = −Rf / Rin = <b>−2</b>: the output is twice as large and <b>upside down</b> (180° phase shift).',
        },
        {
          title: 'Virtual ground',
          text: 'Put a [[probe]] on the op-amp\'s <b>−</b> input. What do you see?',
          check(q, mem) {
            const op = q.one('opamp'), g = q.one('vac');
            if (!op || !g || !q.probed(q.n(op, '−'))) return false;
            if (Math.abs(q.v(q.n(g, '+'))) > 0.3) mem.n = Math.abs(q.v(q.n(op, '−'))) < 0.01 ? (mem.n || 0) + 1 : 0;
            return mem.n >= 3 ? true : 'Run the simulation.';
          },
          ok: 'A flat line at <b>0 V</b>! The op-amp keeps − equal to + (ground), so the − input is a <b>virtual ground</b>. That is why the input current is simply V<sub>in</sub> / Rin, and the same current flows on through Rf.',
        },
        {
          title: 'Design a gain of −0.5',
          text: 'Change <b>Rf</b> so the output is <b>half</b> as large as the input (and still inverted).',
          check: (q, mem) => gainCheck(q, mem, -0.5, false, true),
          act: (H) => { H.get('rf').props.R = 5000; },
          ok: 'Rf = 0.5 · 10 kΩ = <b>5 kΩ</b>. An inverting amplifier can also attenuate – a non-inverting one never goes below a gain of 1.',
        },
      ],
    },
    {
      id: 'comparator', theme: 'opamps', level: L3, title: 'Comparator and PWM',
      summary: 'Without feedback an op-amp compares two voltages. Turn a triangle wave into an adjustable pulse train.',
      settings: { speed: 0.02, tdiv: 5e-3, scopeMode: 'trigger' },
      solution(c, w) {
        c('rail', 0, -10, { props: { V: 5 } });
        c('pot', 0, -6, { rot: 1, label: 'RV1', id: 'pot' });
        c('gnd', 0, -2);
        c('opamp', 10, 0, { label: 'U1' });
        c('vac', 2, 5, { label: 'V1', props: { wave: 'triangle', amp: 2.5, offset: 2.5, f: 100 } });
        c('gnd', 2, 9);
        c('probe', 4, 1, { label: 'Vin' });
        c('probe', 5, -3, { label: 'Vth' });
        c('probe', 16, 0, { label: 'Vout' });
        w(0, -10, 0, -8); w(0, -4, 0, -2); w(2, -6, 5, -6, 5, -1, 7, -1); w(2, 3, 2, 1, 7, 1); w(2, 7, 2, 9); w(13, 0, 16, 0);
      },
      steps: [
        {
          title: 'A threshold voltage',
          text: 'Place a <b>5 V</b> [[rail]], a [[gnd]] and a [[pot]] with its two end pins between 5 V and ground. The wiper gives an adjustable <b>threshold</b> voltage.',
          check(q) {
            const p = q.one('pot');
            if (!p) return false;
            const [a, b] = q.ends(p);
            const ok = (a === 0 && q.isSupply(b, 5)) || (b === 0 && q.isSupply(a, 5));
            return ok ? true : 'Connect one end pin of the potentiometer to a 5 V rail and the other to ground.';
          },
        },
        {
          title: 'Op-amp as comparator',
          text: 'Place an [[opamp]] <b>without</b> any feedback resistor and connect the wiper to its <b>−</b> input. Then add a [[vac]] with Waveform <b>Triangle</b>, Amplitude <b>2.5 V</b>, DC offset <b>2.5 V</b> and <b>100 Hz</b> – it sweeps from 0 to 5 V. Connect its − to ground and its + to the op-amp\'s <b>+</b> input.',
          check(q) {
            const op = q.one('opamp'), p = q.one('pot'), g = q.one('vac');
            if (!op || !p || !g) return false;
            if (q.n(op, '−') !== q.n(p, 'W')) return 'Connect the wiper to the op-amp\'s − input.';
            if (q.all('res').some((r) => q.across(r, q.n(op, 'out'), q.n(op, '−')))) return 'A comparator has no feedback – remove the resistor from the output to the − input.';
            const gc = genCheck(q, { wave: 'triangle', amp: 2.5, offset: 2.5, f: 100 });
            if (gc !== true) return gc;
            return q.n(g, '+') === q.n(op, '+') ? true : 'Connect the generator\'s + terminal to the op-amp\'s + input.';
          },
        },
        {
          title: 'Watch the output',
          text: 'Put [[probe]]s on the triangle (+ input) and on the output, and run the simulation.',
          check(q, mem) {
            const op = q.one('opamp');
            if (!op || !q.probed(q.n(op, 'out')) || !q.probed(q.n(op, '+'))) return false;
            const v = q.v(q.n(op, 'out'));
            if (v > 13) mem.hi = true;
            if (v < -13) mem.lo = true;
            return mem.hi && mem.lo ? true : 'Run the simulation (Space).';
          },
          ok: 'With no feedback the huge gain drives the output to <b>+15 V</b> whenever + is above −, and to <b>−15 V</b> otherwise. Analog in – digital out!',
        },
        {
          title: 'High 25 % of the time',
          text: 'Turn the potentiometer so the output is high for only <b>25 %</b> of each period.',
          hint: 'The triangle spends 25 % of its time above 75 % of its range. What voltage is 75 % of 5 V?',
          check(q) {
            const p = q.one('pot'), op = q.one('opamp');
            if (!p || !op) return false;
            const v = q.v(q.n(p, 'W'));
            return q.near(v, 3.75, 0.04) ? true : `The threshold is ${EL.util.fmt(v, 'V')}.`;
          },
          act: (H) => { H.get('pot').props.pos = 25; },
          ok: 'A threshold of <b>3.75 V</b>. The comparator turned the triangle into a square wave whose <b>duty cycle</b> you set with the knob. This is <b>pulse-width modulation (PWM)</b>, used to dim LEDs and control motor speed.',
        },
      ],
    },

    /* ================================================================ Digital logic */
    {
      id: 'nand', theme: 'logic', level: L2, title: 'NAND is universal',
      summary: 'Build NOT, AND and OR using nothing but NAND gates.',
      settings: { speed: 0.01, tdiv: 1e-3 },
      solution(c, w) {
        c('logicin', 0, -4, { props: { name: 'A' } });
        c('logicin', 0, 19, { props: { name: 'B' } });
        c('nand', 8, -2, { label: 'U1' });
        c('nand', 8, 4, { label: 'U2' });
        c('nand', 16, 4, { label: 'U3' });
        c('nand', 8, 10, { label: 'U4' });
        c('nand', 8, 16, { label: 'U5' });
        c('nand', 16, 13, { label: 'U6' });
        c('logicout', 24, -2, { props: { name: 'NOT' } });
        c('logicout', 24, 4, { props: { name: 'AND' } });
        c('logicout', 24, 13, { props: { name: 'OR' } });
        w(0, -4, 3, -4, 3, 11); w(0, 19, 4, 19, 4, 5);
        w(3, -3, 5, -3); w(3, -1, 5, -1); w(11, -2, 24, -2);
        w(3, 3, 5, 3); w(4, 5, 5, 5); w(11, 4, 12, 4); w(12, 3, 12, 5); w(12, 3, 13, 3); w(12, 5, 13, 5); w(19, 4, 24, 4);
        w(3, 9, 5, 9); w(3, 11, 5, 11); w(4, 15, 5, 15); w(4, 17, 5, 17);
        w(11, 10, 12, 10, 12, 12, 13, 12); w(11, 16, 12, 16, 12, 14, 13, 14); w(19, 13, 24, 13);
      },
      steps: [
        {
          title: 'Inputs and outputs',
          text: 'Place two [[logicin]]s named <b>A</b> and <b>B</b>, and three [[logicout]]s named <b>NOT</b>, <b>AND</b> and <b>OR</b>. In this challenge you may only use [[nand]] gates!',
          check(q) {
            const miss = ['A', 'B'].filter((n) => !q.named('logicin', n)).concat(['NOT', 'AND', 'OR'].filter((n) => !q.named('logicout', n)));
            if (miss.length === 5) return false;
            return miss.length ? `Still missing: ${miss.join(', ')} (set the Name in the inspector).` : true;
          },
          ok: 'A NAND gate outputs 0 only when <b>all</b> its inputs are 1.',
        },
        {
          title: 'NOT from a NAND',
          text: 'Place a [[nand]] and connect <b>both</b> of its inputs to A. Connect its output to NOT.',
          check: (q) => onlyNand(q) || (q.all('nand').length ? q.truth(['A'], 'NOT', (a) => !a) : false),
          ok: 'NAND(A, A) = NOT A. With both inputs equal, a NAND is an inverter.',
        },
        {
          title: 'AND from NANDs',
          text: 'AND is just NAND followed by NOT. Feed A and B into a NAND, invert its output with a second NAND (wired like the one before), and connect it to AND.',
          check: (q) => onlyNand(q) || (q.all('nand').length >= 2 ? q.truth(['A', 'B'], 'AND', (a, b) => a && b) : false),
        },
        {
          title: 'OR from NANDs',
          text: '<b>De Morgan\'s law:</b> A OR B = NAND(NOT A, NOT B). Make NOT A and NOT B with two more NANDs, feed them into a third NAND and connect it to OR.',
          hint: 'You can also reuse the NOT A gate from the first step.',
          check: (q) => onlyNand(q) || (q.all('nand').length >= 3 ? q.truth(['A', 'B'], 'OR', (a, b) => a || b) : false),
          ok: 'NOT, AND and OR from a single gate type! Every logic circuit – even a whole processor – can be built from NAND gates alone. That is why NAND is called <b>universal</b>.',
        },
      ],
    },
    {
      id: 'counter', theme: 'logic', level: L3, title: 'Binary counter',
      summary: 'Count clock pulses in binary with a 74HC161, then add one gate to make it count from 0 to 9.',
      settings: { speed: 1, tdiv: 0.5 },
      solution(c, w) {
        c('ic', 0, 0, { label: 'U1', props: { ic: '74161' } });
        c('rail', 0, -14, { props: { V: 5 } });
        c('gnd', 0, 14);
        c('rail', -9, -2, { props: { V: 5 } });
        c('clock', -10, -8, { props: { f: 4 } });
        for (let k = 0; k < 4; k++) c('logicout', 12, -8 + 2 * k, { props: { name: 'Q' + k } });
        w(0, -14, 0, -12); w(0, 12, 0, 14); w(-6, -2, -9, -2); w(-6, 0, -8, 0, -8, -2); w(-10, -8, -6, -8);
        for (let k = 0; k < 4; k++) w(6, -8 + 2 * k, 12, -8 + 2 * k);
      },
      steps: [
        {
          title: 'Power the counter',
          text: 'Place an [[ic:74161]] (4-bit counter). Connect <b>VCC</b> to a <b>5 V</b> [[rail]] and <b>GND</b> to [[gnd]]. Also connect the enable inputs <b>ENP</b> and <b>ENT</b> to 5 V – the counter only counts when both are high.',
          check(q) {
            const u = q.ic('74161');
            if (!u) return false;
            if (!q.isSupply(q.n(u, 'VCC'), 5)) return 'Connect VCC to a 5 V supply rail.';
            if (!q.gnd(u, 'GND')) return 'Connect the GND pin to ground.';
            return q.isSupply(q.n(u, 'ENP'), 5) && q.isSupply(q.n(u, 'ENT'), 5) ? true : 'Connect both ENP and ENT to 5 V.';
          },
        },
        {
          title: 'Clock and outputs',
          text: 'Connect a [[clock]] set to <b>4 Hz</b> to <b>CLK</b>. Connect four [[logicout]]s named <b>Q0</b>, <b>Q1</b>, <b>Q2</b> and <b>Q3</b> to <b>QA</b> (lowest bit) … <b>QD</b> (highest bit). Run the simulation and watch it count!',
          check(q, mem) {
            const u = q.ic('74161'), clk = q.one('clock');
            if (!u || !clk) return false;
            if (q.n(clk, 0) !== q.n(u, 'CLK')) return 'Connect the clock to the CLK pin.';
            if (!q.near(clk.props.f, 4, 0.05)) return 'Set the clock frequency to 4 Hz.';
            const v = countValue(q);
            if (typeof v === 'string') return v;
            if (mem.prev != null && v !== mem.prev) mem.inc = v === (mem.prev + 1) % 16 ? (mem.inc || 0) + 1 : 0;
            mem.prev = v;
            return mem.inc >= 4 ? true : `Reading ${v}. Is it counting 0, 1, 2, 3 …? Check that Q0…Q3 go to QA…QD in order.`;
          },
          ok: 'It counts 0000, 0001, 0010 … 1111 and starts over. QA toggles on every clock pulse, QB on every second, QC every fourth and QD every eighth. Four bits count to <b>15</b>.',
        },
        {
          title: 'Count to 9',
          text: 'Make it a <b>decade counter</b> that goes 0 … 9 and then restarts. The value <b>10</b> is 1010 in binary – QB and QD high. Detect it with a [[nand]] gate and connect the NAND output to <b>~CLR</b>.',
          hint: '~CLR is active low and works immediately: the moment the count reaches 10, the NAND output goes low and the counter jumps to 0 – too fast to see.',
          check(q, mem) {
            if (!q.ic('74161')) return false;
            const v = countValue(q);
            if (typeof v === 'string') return v;
            if (v > 10) mem.wrap = false, mem.after = 0, mem.over = true;
            if (mem.prev === 9 && v === 0) mem.wrap = true, mem.after = 0, mem.over = false;
            else if (mem.wrap) mem.after = Math.max(mem.after, v);
            mem.prev = v;
            if (mem.wrap && mem.after >= 3) return true;
            return mem.over ? 'The counter still goes past 9.' : `Reading ${v}.`;
          },
          act: (H) => { H.c('nand', 12, 6, { label: 'U2' }); H.w(8, -6, 8, 5, 9, 5); H.w(7, -2, 7, 7, 9, 7); H.w(15, 6, 16, 6, 16, 16, -12, 16, -12, -6, -6, -6); },
          ok: 'A <b>decade counter</b> – the 74HC160 has this built in. Add a BCD-to-7-segment decoder (74LS47 or CD4511) and a display, and you have one digit of a digital clock.',
        },
      ],
    },
  ];

  {
    const ti = (c) => THEMES.findIndex((t) => t.id === c.theme), li = (c) => LEVELS.indexOf(c.level);
    EL.challengeList.sort((a, b) => ti(a) - ti(b) || li(a) - li(b));
  }
  EL.challengeThemes = THEMES;

  /* ---------- helpers used by several challenges ---------- */
  function power555(q, V) {
    const u = q.ic('555');
    if (!u) return false;
    if (!q.isSupply(q.n(u, 'VCC'), V)) return `Connect VCC to a ${V} V supply rail.`;
    if (!q.gnd(u, 'GND')) return 'Connect the GND pin to ground.';
    return q.isSupply(q.n(u, '~RESET'), V) ? true : `Connect ~RESET to ${V} V as well.`;
  }
  /** Diode bridge around a floating generator: returns {msg: true, out, P, N} or {msg: hint|false}. */
  function bridgeNodes(q) {
    const g = q.one('vac'), ds = q.all(DIODES);
    if (!g || ds.length < 4) return { msg: false };
    const P = q.n(g, '+'), N = q.n(g, '−');
    if (P === 0 || N === 0) return { msg: 'The generator must not be connected to ground directly – in a bridge, ground is the − output.' };
    const f = (a, k) => ds.find((d) => (a == null || q.n(d, 'A') === a) && (k == null || q.n(d, 'K') === k));
    const d1 = f(P, null), d2 = f(N, null), d3 = f(null, P), d4 = f(null, N);
    if (!d1 || !d2 || !d3 || !d4) return { msg: 'Each generator terminal needs two diodes: the anode of one and the cathode of another.' };
    const out = q.n(d1, 'K');
    if (q.n(d2, 'K') !== out) return { msg: 'The two diodes whose anodes sit on the generator must meet at their cathodes – that is the + output.' };
    if (q.n(d3, 'A') !== q.n(d4, 'A')) return { msg: 'The two diodes whose cathodes sit on the generator must meet at their anodes – that is the − output.' };
    if (q.n(d3, 'A') !== 0) return { msg: 'Connect the − output (where the two anodes meet) to ground.' };
    return { msg: true, out, P, N };
  }
  /**
   * RC filter around the generator: 'low' = R from + to out, C from out to ground;
   * 'high' = C from + to out, R from out to ground. Returns parts, nodes and the output pin index.
   */
  function filterParts(q, kind) {
    const g = q.one('vac'), plus = g && q.n(g, '+');
    if (plus == null) return null;
    const [series, shunt] = kind === 'low' ? [['res'], ['cap', 'ecap']] : [['cap', 'ecap'], ['res']];
    for (const a of q.all(series)) {
      if (!q.touches(a, plus)) continue;
      const out = q.other(a, plus);
      const b = q.all(shunt).find((x) => x !== a && q.across(x, out, 0));
      if (!b || out === 0) continue;
      const r = kind === 'low' ? a : b, cap = kind === 'low' ? b : a;
      const shuntComp = kind === 'low' ? cap : r;
      return { g, plus, out, r, cap, outPin: q.n(shuntComp, 0) === out ? 0 : 1 };
    }
    return null;
  }
  /**
   * 555 one-shot: measures how long the LED stays on after the button was pressed.
   * Returns the last measured duration in seconds, false (not ready) or a hint.
   */
  function pulse(q, mem) {
    const u = q.ic('555'), led = q.one('led'), b = q.one('button');
    if (!u || !led || !b) return false;
    const on = q.lit(led);
    if (b.state) mem.pressed = true;
    if (on && mem.pressed && mem.tOn == null) mem.tOn = q.t;
    if (!on && mem.tOn != null) {
      if (b.state) return 'Release the button – while TRIG is held low, the output stays on.';
      mem.dur = q.t - mem.tOn; mem.tOn = null; mem.pressed = false;
    }
    if (mem.dur != null) return mem.dur;
    if (!mem.pressed) return 'Run the simulation and give the button a short press.';
    if (!on && !b.state && mem.tOn == null) return 'The LED did not light – check OUT → 470 Ω → LED → ground.';
    return 'Timing…';
  }
  /** Value shown by logic outputs Q0–Q3, or a hint if some are missing. */
  function countValue(q) {
    const outs = [0, 1, 2, 3].map((k) => q.named('logicout', 'Q' + k));
    const miss = outs.map((o, k) => (o ? null : 'Q' + k)).filter(Boolean);
    if (miss.length) return `Still missing logic outputs: ${miss.join(', ')}.`;
    return outs.reduce((s, o, k) => s + (q.high(o) ? 1 << k : 0), 0);
  }
  const onlyNand = (q) => (q.all('and', 'or', 'nor', 'xor', 'xnor', 'not', 'buf').length ? 'Only NAND gates are allowed in this challenge – delete the other gates.' : null);
  function latchGates(q) {
    const gs = q.all('nand');
    for (const a of gs) for (const b of gs) {
      if (a === b) continue;
      const ins = (x) => [q.n(x, 'in1'), q.n(x, 'in2')];
      if (ins(b).includes(q.n(a, 'out')) && ins(a).includes(q.n(b, 'out'))) return [a, b];
    }
    return null;
  }
  /** Observe the LED for each combination of two switches the student toggles by hand. */
  function truthBySwitches(q, mem, fn, how) {
    const sw = q.all('switch'), led = q.one('led');
    if (sw.length < 2 || !led) return false;
    if (sw.length > 2) return 'Use exactly two switches.';
    const key = sw.map((s) => (s.props.closed ? 1 : 0)).join('');
    const lit = q.I(led) > 0.003, want = !!fn(...key.split('').map(Number));
    if (lit !== want) return `With ${key === '00' ? 'both switches open' : key === '11' ? 'both closed' : 'only one switch closed'} the LED should be ${want ? 'on' : 'off'} – wire the switches ${how === 'series' ? 'in series (one after the other)' : 'in parallel (side by side)'}.`;
    mem[key] = true;
    const seen = ['00', '01', '10', '11'].filter((k) => mem[k]).length;
    return seen === 4 ? true : `Tested ${seen} of 4 combinations – keep clicking the switches.`;
  }
  function seriesLayout(H) {
    H.clear();
    H.c('vdc', 0, 0, { label: 'V1', props: { V: 5 } });
    H.c('gnd', 0, 4);
    H.c('switch', 4, -4, { label: 'S1', id: 's1' });
    H.c('switch', 8, -4, { label: 'S2', id: 's2' });
    H.c('res', 12, -4, { label: 'R1', props: { R: 330 } });
    H.c('led', 16, 0, { rot: 1, label: 'D1' });
    H.w(0, 2, 0, 4); H.w(0, -2, 0, -4, 2, -4); H.w(14, -4, 16, -4, 16, -2); H.w(16, 2, 16, 4, 0, 4);
  }
  function parallelLayout(H) {
    H.clear();
    H.c('vdc', 0, 0, { label: 'V1', props: { V: 5 } });
    H.c('gnd', 0, 4);
    H.c('switch', 4, -4, { label: 'S1', id: 's1' });
    H.c('switch', 4, -8, { label: 'S2', id: 's2' });
    H.c('res', 10, -4, { label: 'R1', props: { R: 330 } });
    H.c('led', 14, 0, { rot: 1, label: 'D1' });
    H.w(0, 2, 0, 4); H.w(0, -2, 0, -4, 2, -4); H.w(2, -4, 2, -8); H.w(6, -4, 6, -8); H.w(6, -4, 8, -4);
    H.w(12, -4, 14, -4, 14, -2); H.w(14, 2, 14, 4, 0, 4);
  }
  /** Non-inverting amplifier gain measured from live input/output voltages. */
  function gainCheck(q, mem, target, needProbes, inverting) {
    const op = q.one('opamp'), g = q.one('vac');
    if (!op || !g) return false;
    const out = q.n(op, 'out'), inp = inverting ? q.n(g, '+') : q.n(op, '+');
    if (needProbes && !(q.probed(out) && q.probed(inp))) return false;
    const vi = q.v(inp), vo = q.v(out);
    if (Math.abs(vi) > 0.15) {
      const a = vo / vi;
      mem.last = a;
      mem.n = q.near(a, target, 0.04) ? (mem.n || 0) + 1 : 0;
    }
    if (mem.n >= 3) return true;
    return mem.last != null ? `Measured gain: ${mem.last.toFixed(2)}` + (needProbes ? '' : ` – you need ${target}.`) : 'Run the simulation.';
  }

  /* ================= runner (panel UI) ================= */
  const LS_ACTIVE = 'elab.chal.active', LS_DONE = 'elab.chal.done', LS_CLOSED = 'elab.chal.closed';
  const lvlClass = (l) => 'lvl-' + LEVELS.indexOf(l);

  class Challenges {
    constructor(app) {
      this.app = app;
      this.active = null;
      try { this.doneSet = new Set(JSON.parse(localStorage.getItem(LS_DONE) || '[]')); } catch (e) { this.doneSet = new Set(); }
      const h = EL.h;
      this.el = h('div', { class: 'chal', hidden: true });
      document.querySelector('.canvas-wrap').append(this.el);
      try {
        const a = JSON.parse(localStorage.getItem(LS_ACTIVE) || 'null');
        const ch = a && EL.challengeList.find((x) => x.id === a.id);
        if (ch) this._activate(ch, a.step | 0, a.done || [], !!a.min);
      } catch (e) { /* ignore */ }
    }

    /* ---------- persistence ---------- */
    get closedThemes() {
      if (!this._closed) { try { this._closed = new Set(JSON.parse(localStorage.getItem(LS_CLOSED) || '[]')); } catch (e) { this._closed = new Set(); } }
      return this._closed;
    }
    _saveClosed() {
      try { localStorage.setItem(LS_CLOSED, JSON.stringify([...this.closedThemes])); } catch (e) { /* private mode */ }
      this._push();
    }
    _save() {
      try {
        if (!this.active) localStorage.removeItem(LS_ACTIVE);
        else localStorage.setItem(LS_ACTIVE, JSON.stringify({ id: this.active.ch.id, step: this.active.step, done: this.active.done, min: this.active.min }));
        localStorage.setItem(LS_DONE, JSON.stringify([...this.doneSet]));
      } catch (e) { /* ignore */ }
      this._push();
    }

    /* ---------- per-user state in the database (server/server.js) ---------- */
    /** The whole challenge state as one plain object. */
    getState() {
      const a = this.active;
      // Completed checked steps of the active challenge: the server merges them into challenge_progress
      // (with a timestamp), which canvas_sync turns into the Canvas preparation grade.
      const checked = a ? a.ch.steps.map((s, i) => (s.check ? i : -1)).filter((i) => i >= 0) : [];
      return {
        active: a ? { id: a.ch.id, step: a.step, done: a.done, min: a.min } : null,
        progress: a ? { id: a.ch.id, steps: checked.filter((i) => a.done[i]), total: checked.length } : null,
        done: [...this.doneSet],
        closed: [...this.closedThemes],
      };
    }
    /** Replace the challenge state (null = empty) and mirror it to localStorage. */
    applyState(s) {
      s = s || {};
      this.doneSet = new Set(Array.isArray(s.done) ? s.done : []);
      this._closed = new Set(Array.isArray(s.closed) ? s.closed : []);
      const a = s.active, ch = a && EL.challengeList.find((x) => x.id === a.id);
      if (ch) this._activate(ch, a.step | 0, Array.isArray(a.done) ? a.done : [], !!a.min);
      else { this.active = null; this.el.hidden = true; }
      const user = this.user;
      this.user = null; // write locally only, not back to the server
      this._save(); this._saveClosed();
      this.user = user;
    }
    /**
     * Log in as `id` (load that user's state from the database) or, with an empty id, log out
     * (the challenge state is cleared and nothing is loaded). Resolves to a status message.
     */
    async setUser(id) {
      id = (id || '').trim().toLowerCase();
      clearTimeout(this._pushTimer);
      if (this._pending) await this._flush();
      if (!id) { this.user = null; this.applyState(null); return 'Logged out'; }
      if (!/^[a-z0-9._@-]{1,64}$/.test(id)) throw new Error('Use letters, digits, . _ @ - (max 64)');
      const r = await fetch('api/state/' + encodeURIComponent(id), { cache: 'no-store' });
      if (!r.ok) throw new Error('Could not load progress (' + r.status + ')');
      const { state } = await r.json();
      this.user = null; // no stale writes while switching
      this.applyState(state);
      this.user = id;
      return state ? `Loaded progress for ${id}` : `New user ${id} – progress will be saved`;
    }
    /** Queue a save of the current state for the logged-in user (debounced). */
    _push() {
      if (!this.user) return;
      this._pending = { user: this.user, state: this.getState() };
      clearTimeout(this._pushTimer);
      this._pushTimer = setTimeout(() => this._flush(), 800);
    }
    _flush(keepalive) {
      const p = this._pending;
      if (!p) return Promise.resolve();
      this._pending = null;
      return fetch('api/state/' + encodeURIComponent(p.user), {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p.state), keepalive: !!keepalive,
      }).then((r) => { if (!r.ok) throw new Error(r.status); })
        .catch(() => { if (!keepalive) this.app.ui.toast('Could not save challenge progress to the server', 'err'); });
    }

    /* ---------- chooser dialog ---------- */
    dialog() {
      const h = EL.h, ui = this.app.ui;
      let close, level = this.dialogLevel || null;
      const body = h('div', { class: 'chal-list' });
      const total = EL.challengeList.length, nDone = EL.challengeList.filter((c) => this.doneSet.has(c.id)).length;
      const filters = h('div', { class: 'chal-filters' });
      const sections = h('div', {});
      body.append(
        h('p', { class: 'muted chal-intro' }, `Build real circuits step by step – each step is checked automatically while you work. ${total} challenges in ${THEMES.length} themes; within each theme they get harder as you go. You have completed ${nDone} of ${total}.`),
        filters, sections);
      const icon = (type) => {
        const cv = h('canvas', { class: 'chal-theme-ico' });
        requestAnimationFrame(() => EL.drawIcon(cv, { id: 'ico', type, x: 0, y: 0, rot: 0, props: EL.defaultProps(type) }, this.app.theme, this.app.settings.style === 'iec', { pad: 0.35, lineWidth: 1.2, maxScale: 8 }));
        return cv;
      };
      const draw = () => {
        filters.innerHTML = '';
        for (const l of [null, ...LEVELS]) {
          filters.append(h('button', { class: 'chal-filter' + (l === level ? ' on' : '') + (l ? ' ' + lvlClass(l) : ''), onclick: () => { level = this.dialogLevel = l; draw(); } }, l || 'All levels'));
        }
        sections.innerHTML = '';
        for (const th of THEMES) {
          const all = EL.challengeList.filter((c) => c.theme === th.id), list = all.filter((c) => !level || c.level === level);
          if (!list.length) continue;
          const done = all.filter((c) => this.doneSet.has(c.id)).length;
          // the header opens / closes its section; closed sections are remembered between visits
          const shut = this.closedThemes.has(th.id);
          sections.append(h('button', {
            class: 'chal-theme' + (shut ? ' closed' : ''), 'aria-expanded': String(!shut), title: shut ? 'Show challenges' : 'Hide challenges',
            onclick: () => { if (shut) this.closedThemes.delete(th.id); else this.closedThemes.add(th.id); this._saveClosed(); draw(); },
          },
            h('span', { class: 'chal-theme-chev', html: EL.icon('chevron') }),
            icon(th.icon),
            h('div', { class: 'chal-theme-txt' }, h('div', { class: 'chal-theme-title' }, th.title), h('div', { class: 'chal-theme-desc' }, th.desc)),
            h('span', { class: 'chal-theme-prog' + (done === all.length ? ' all' : '') }, `${done}/${all.length}`)));
          if (shut) continue;
          const grid = h('div', { class: 'chal-grid' });
          for (const ch of list) {
            const num = all.indexOf(ch) + 1;
            const isDone = this.doneSet.has(ch.id), cur = this.active && this.active.ch === ch;
            const status = isDone ? h('span', { class: 'chal-badge done', html: EL.icon('check') + 'Completed' })
              : cur ? h('span', { class: 'chal-badge cur' }, `In progress · step ${this.active.step + 1}/${ch.steps.length}`)
              : h('span', { class: 'chal-badge' }, plural(ch.steps.length, 'step'));
            grid.append(h('button', { class: 'chal-card' + (isDone ? ' is-done' : ''), onclick: () => { close(); this.start(ch); } },
              h('div', { class: 'chal-card-top' }, h('span', { class: 'chal-num' }, String(num)), h('span', { class: 'chal-card-title' }, ch.title)),
              h('div', { class: 'chal-card-desc' }, ch.summary),
              h('div', { class: 'chal-card-foot' }, h('span', { class: 'chal-level ' + lvlClass(ch.level) }, ch.level), status)));
          }
          sections.append(grid);
        }
      };
      draw();
      close = ui.modal({ title: 'Challenges', body, wide: true });
    }

    /** Start (or resume) a challenge. */
    start(ch) {
      if (this.active && this.active.ch === ch && !this.active.finished) { this.active.min = false; this.render(); this._save(); return; }
      const go = () => {
        this.app.loadDoc(startDoc(ch), ch.title, true);
        this._activate(ch, 0, [], false);
        this._save();
      };
      const from = ch.start ? 'a prepared circuit' : 'an empty canvas';
      if (this.app.doc.comps.length) this.app.ui.confirm(`Start “${ch.title}”?`, `The challenge starts with ${from}, so the current circuit will be cleared. Save it first if you want to keep it.`, 'Discard & start', go);
      else go();
    }
    _activate(ch, step, done, min) {
      this.active = { ch, step: Math.min(step, ch.steps.length - 1), done: done.slice(), mem: {}, sig: null, min, finished: false, status: null };
      this.render();
    }
    close() {
      this.active = null;
      this.el.hidden = true;
      this._save();
    }
    go(step) {
      const a = this.active;
      if (!a) return;
      if (step >= a.ch.steps.length) { this._finish(); return; }
      a.step = Math.max(0, step);
      a.mem = {};
      a.status = null;
      a.finished = false;
      this.render();
      this._save();
    }
    _finish() {
      const a = this.active;
      a.finished = true;
      if (this._skipped() === 0) this.doneSet.add(a.ch.id);
      this.render();
      this._save();
    }
    _skipped() { const a = this.active; return a.ch.steps.filter((s, i) => s.check && !a.done[i]).length; }
    showSolution() {
      const a = this.active;
      if (!a) return;
      this.app.ui.confirm('Show the solution?', 'This replaces your circuit with a finished one. You can undo with ⌘Z.', 'Show solution', () => {
        const doc = solutionDoc(a.ch, true);
        const app = this.app, H = app.history, before = app.snapshot();
        app.doc.comps = C.deserialize(doc).comps;
        app.doc.wires = doc.wires;
        H.past.push(before); H.present = null; H.future = [];
        app.editor.sel.clear();
        app.commit();
        requestAnimationFrame(() => app.editor.fit());
      });
    }

    /* ---------- live checking (called from the app loop) ---------- */
    tick() {
      const a = this.active;
      if (!a || a.finished) return;
      const step = a.ch.steps[a.step];
      let res;
      if (!step.check) res = true;
      else if (a.done[a.step]) res = true;
      else {
        const app = this.app, eng = app.sim.engine;
        if (eng && eng.error) res = 'The simulation has stopped – fix the problem shown at the top of the canvas (often a short circuit).';
        else {
          const sig = JSON.stringify([app.doc.comps.map((c) => [c.id, c.type, c.x, c.y, c.rot, c.flip]), app.doc.wires]);
          if (sig !== a.sig) { a.sig = sig; a.mem = {}; }
          try { res = step.check(kit(app.doc, app.sim.net, eng), a.mem); } catch (e) { console.error(e); res = false; }
        }
      }
      if (res === true && !a.done[a.step]) {
        a.done[a.step] = true;
        this._save();
        if (step.check) this.el.classList.add('flash'), setTimeout(() => this.el.classList.remove('flash'), 700);
      }
      const status = res === true ? 'done' : typeof res === 'string' ? 'msg:' + res : 'wait';
      if (status !== a.status) { a.status = status; this._renderStatus(); }
    }

    /* ---------- rendering ---------- */
    _rich(html) {
      // [[type]] or [[ic:ID]] → clickable part chip that starts placing the part
      return html.replace(/\[\[([a-z0-9]+)(?::([A-Za-z0-9]+))?\]\]/g, (m, type, ic) => {
        const name = type === 'ic' ? (EL.ics.get(ic) || {}).name || ic : (EL.types[type] || {}).name || type;
        return `<button class="chal-part" data-type="${type}"${ic ? ` data-ic="${ic}"` : ''} title="Click to place"><canvas></canvas><span>${EL.util.esc ? EL.util.esc(name) : name}</span></button>`;
      });
    }
    _bindParts(root) {
      const app = this.app;
      root.querySelectorAll('.chal-part').forEach((b) => {
        const spec = b.dataset.ic ? { type: 'ic', props: { ic: b.dataset.ic } } : { type: b.dataset.type };
        if (!EL.types[spec.type]) return;
        b.addEventListener('click', () => app.editor.startPlacing(spec));
        const cv = b.querySelector('canvas');
        requestAnimationFrame(() => {
          const comp = { id: 'chip', type: spec.type, x: 0, y: 0, rot: 0, props: Object.assign(EL.defaultProps(spec.type), spec.props || {}) };
          EL.drawIcon(cv, comp, app.theme, app.settings.style === 'iec', { pad: 0.4, lineWidth: 1.1, maxScale: spec.type === 'ic' ? 3 : 6 });
        });
      });
    }
    render() {
      const a = this.active, h = EL.h;
      if (!a) { this.el.hidden = true; return; }
      const ch = a.ch, n = ch.steps.length, step = ch.steps[a.step];
      this.el.hidden = false;
      this.el.classList.toggle('min', !!a.min);
      this.el.innerHTML = '';
      const head = h('div', { class: 'chal-head' },
        h('span', { class: 'chal-level ' + lvlClass(ch.level) }, ch.level),
        h('div', { class: 'chal-title', title: ch.title }, ch.title),
        h('button', { class: 'icon-btn sm', title: 'More', html: EL.icon('dots'), onclick: (e) => this.app.ui.dropdown(e.currentTarget, [
          { label: 'All challenges…', icon: 'flag', action: () => this.dialog() },
          { label: 'Restart this challenge', icon: 'reset', action: () => { const ch2 = a.ch; this.active = null; this.start(ch2); } },
          { label: 'Show solution', icon: 'bulb', action: () => this.showSolution() },
          { sep: true },
          { label: 'Close challenge', icon: 'x', action: () => this.close() },
        ]) }),
        h('button', { class: 'icon-btn sm chal-min', title: a.min ? 'Expand' : 'Minimise', html: EL.icon('chevron'), onclick: () => { a.min = !a.min; this.render(); this._save(); } }));
      this.el.append(head);
      if (a.min) {
        head.append(h('span', { class: 'chal-mini-step' }, a.finished ? 'Done' : `${a.step + 1}/${n}`));
        return;
      }
      const prog = h('div', { class: 'chal-prog' }, ch.steps.map((s, i) => h('button', {
        class: 'chal-seg' + (a.done[i] ? ' done' : '') + (i === a.step && !a.finished ? ' cur' : ''),
        title: `Step ${i + 1}: ${s.title}`,
        onclick: () => { if (i <= a.step || a.done[i] || a.done[i - 1]) this.go(i); },
      })));
      this.el.append(prog);
      if (a.finished) {
        const idx = EL.challengeList.indexOf(ch), next = EL.challengeList[idx + 1];
        this.el.append(h('div', { class: 'chal-body chal-finish' },
          h('div', { class: 'chal-trophy', html: EL.icon('trophy') }),
          h('h3', {}, this._skipped() ? 'Almost there!' : 'Challenge complete!'),
          h('p', { class: 'muted' }, this._skipped() ? `You skipped ${plural(this._skipped(), 'step')}. Click the grey segments above to go back and complete them.` : `You finished “${ch.title}”. Save your circuit (⌘S) if you want to keep it.`)),
        h('div', { class: 'chal-foot' },
          h('button', { class: 'btn sm ghost', onclick: () => this.go(n - 1) }, 'Back'),
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn sm', onclick: () => this.dialog() }, 'All challenges'),
          next ? h('button', { class: 'btn sm primary', onclick: () => { this.active = null; this.start(next); } }, 'Next challenge') : null));
        return;
      }
      const text = h('div', { class: 'chal-text', html: this._rich(step.text) });
      const body = h('div', { class: 'chal-body' },
        h('div', { class: 'chal-stepno' }, `${(THEMES.find((t) => t.id === ch.theme) || {}).title || ''} · Step ${a.step + 1} of ${n}`),
        h('h3', {}, step.title), text);
      if (step.hint) {
        const det = h('details', { class: 'chal-hint' }, h('summary', {}, 'Hint'), h('div', { html: this._rich(step.hint) }));
        body.append(det);
      }
      this.statusEl = h('div', { class: 'chal-status' });
      body.append(this.statusEl);
      this.el.append(body);
      this._bindParts(body);
      this.nextBtn = h('button', { class: 'btn sm primary', onclick: () => this.go(a.step + 1) }, a.step === n - 1 ? 'Finish' : 'Next');
      this.skipBtn = h('button', { class: 'btn sm ghost chal-skip', title: 'Skip this step without completing it', onclick: () => this.go(a.step + 1) }, 'Skip');
      this.el.append(h('div', { class: 'chal-foot' },
        h('button', { class: 'btn sm ghost', disabled: a.step === 0, onclick: () => this.go(a.step - 1) }, 'Back'),
        h('span', { class: 'spacer' }), this.skipBtn, this.nextBtn));
      a.status = null;
      this.tick();
      this._renderStatus();
    }
    _renderStatus() {
      const a = this.active;
      if (!a || a.min || a.finished || !this.statusEl) return;
      const step = a.ch.steps[a.step], st = a.status || 'wait', h = EL.h;
      const done = st === 'done';
      this.statusEl.className = 'chal-status ' + (done ? 'ok' : st.startsWith('msg:') ? 'msg' : 'wait');
      this.statusEl.innerHTML = '';
      if (done) {
        if (step.check) this.statusEl.append(h('div', { class: 'chal-st-line', html: EL.icon('check') + '<b>Done!</b>' }));
        if (step.ok) this.statusEl.append(h('div', { class: 'chal-ok', html: step.ok }));
        if (!step.check && !step.ok) this.statusEl.hidden = true;
      } else if (st.startsWith('msg:')) {
        this.statusEl.append(h('div', { class: 'chal-st-line', html: EL.icon('help') }, h('span', {}, st.slice(4))));
      } else {
        this.statusEl.append(h('div', { class: 'chal-st-line' }, h('span', { class: 'chal-spin' }), h('span', {}, 'Waiting for your circuit…')));
      }
      if (done) this.statusEl.hidden = !step.check && !step.ok;
      else this.statusEl.hidden = false;
      if (this.nextBtn) {
        this.nextBtn.disabled = !done;
        this.skipBtn.hidden = done;
      }
    }
  }

  EL.Challenges = Challenges;
  EL.challengeKit = kit;
  EL.challengeSolution = solutionDoc;
  EL.challengeStart = startDoc;
  EL.challengeThemes = THEMES;
  EL.challengeLevels = LEVELS;
  EL.challengeBuilder = builder;
})(globalThis.EL = globalThis.EL || {});
