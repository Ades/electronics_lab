/* Electronics Lab – "4-bit computer": the computer-architecture labs (clock, registers, bus, RAM,
 * ALU, status register, program counter and control unit) as guided challenges.
 *
 * The challenges follow the sections and task numbers of the lab instructions (Lab sessions 1–4).
 * The DIP switches of the breadboard are logic inputs here, or switches to +5 V with pull-down
 * resistors where they share a bus with 3-state outputs. The Arduino that simulates RAM/ROM and
 * the EEPROM programmer of lab 4 are not modelled; the control unit is built as hardwired logic.
 *
 * Checks are behavioural where possible (what a register stores on a clock edge, what the bus
 * shows), so any correct wiring – wires or net labels – passes.
 */
(function (EL) {
  'use strict';
  const U = EL.util;
  const [L1, L2, L3] = EL.challengeLevels;
  const layout = EL.labLayout;

  {
    const i = EL.challengeThemes.findIndex((t) => t.id === 'labs');
    EL.challengeThemes.splice(i + 1, 0, {
      id: 'cpu', title: '4-bit computer', icon: 'clock',
      desc: 'Build a 4-bit CPU step by step, as in lab sessions 1–4: clock, registers, bus and RAM, the ALU and status register, the program counter and the control unit.',
    });
  }

  /* ================= check helpers (q = challenge query kit) ================= */
  const hi = (q, node) => node != null && q.v(node) > 2.5;
  const nodes = (q, u, pins) => pins.map((p) => q.n(u, p));
  /** Number formed by the logic levels of nodes (index 0 = LSB). */
  const val = (q, ns) => ns.reduce((a, n, i) => a | ((hi(q, n) ? 1 : 0) << i), 0);
  const bin = (v, w = 4) => (v >>> 0).toString(2).padStart(w, '0').slice(-w);
  const same = (a, b) => a.length === b.length && a.every((x, i) => x != null && x === b[i]);
  const ics = (q, ...ids) => q.all('ic').filter((c) => ids.includes(c.props.ic));
  const pinNames = (u) => EL.ics.pins(EL.ics.get(u.props.ic)).map((p) => p.name);
  /** Supply check of an IC (VCC/VDD at 5 V, GND/VSS grounded): a message, or null when fine. */
  function power(q, u) {
    const names = pinNames(u), d = EL.ics.get(u.props.ic);
    const vcc = names.includes('VCC') ? 'VCC' : 'VDD', gnd = names.includes('GND') ? 'GND' : 'VSS';
    const num = (n) => EL.ics.pins(d).find((p) => p.name === n).num;
    if (!q.gnd(u, gnd)) return `Ground the ${d.name}: connect ${gnd} (pin ${num(gnd)}) to ground.`;
    if (!(q.v(q.n(u, vcc)) > 4.5)) return `Power the ${d.name}: connect ${vcc} (pin ${num(vcc)}) to +5 V.`;
    return null;
  }
  /** The first IC of the list without power, as a message. */
  const powerAll = (q, us) => us.map((u) => power(q, u)).find(Boolean) || null;
  /** LED (with a series resistor) from node to ground? */
  function hasLed(q, node) {
    if (node == null || node === 0) return false;
    return q.all('led').some((l) => {
      const a = q.n(l, 'A'), k = q.n(l, 'K');
      if (a === node) return k === 0 || q.all('res').some((r) => q.across(r, k, 0));
      return k === 0 && q.all('res').some((r) => q.across(r, node, a));
    });
  }
  const pulledDown = (q, node) => q.all('res').some((r) => r.props.R >= 1000 && q.across(r, node, 0));
  /** Two-input gates of the listed chips as {u, k, a, b, y}. */
  const gates = (q, ...ids) => ics(q, ...ids).flatMap((u) => [1, 2, 3, 4].map((k) => ({ u, k, a: q.n(u, k + 'A'), b: q.n(u, k + 'B'), y: q.n(u, k + 'Y') })));
  /** Gate whose inputs are the nodes x and y (either order). */
  const gateOn = (gs, x, y) => gs.find((g) => x != null && y != null && ((g.a === x && g.b === y) || (g.a === y && g.b === x)));
  const OR = ['4071', '7432'], NAND = ['7400', '4011'], NOR = ['7402', '4001'], AND = ['7408', '4081'], XOR = ['7486', '4070'];
  /** Value stored inside a register/counter model (its behavioural state). */
  function stored(q, u) {
    const st = q.st(u), e = st && st.els.find((x) => x.state && x.outs);
    return e ? (e.state.q ?? e.state.c ?? 0) : null;
  }
  /** Rising edge on a node since the last check? (Keeps its level in mem[key].) */
  function rose(q, mem, key, node) {
    const h = hi(q, node), r = h && mem[key] === false;
    mem[key] = h;
    return r;
  }
  function fell(q, mem, key, node) {
    const h = hi(q, node), f = !h && mem[key] === true;
    mem[key] = h;
    return f;
  }
  /**
   * A check may run right after a click, before the simulation has stepped: a clock edge is then
   * visible but the outputs have not changed yet. afterRise is true on the check after the one that
   * saw the rising edge, so results are judged once the circuit has reacted. Store whatever the
   * judgement needs (inputs at the edge) when rose() fires.
   */
  function afterRise(mem, key, edge) {
    const was = !!mem[key + '!'];
    mem[key + '!'] = edge;
    return was;
  }
  const R4 = ['Q1', 'Q2', 'Q3', 'Q4'], D4 = ['D1', 'D2', 'D3', 'D4'];
  /**
   * A register at work: on every rising edge of clk, Q must take the value D had. Passes after
   * `loads` edges with at least two different values. mem.d holds D from the previous check.
   */
  function loads(q, mem, clk, D, Q, need = 2) {
    const d = val(q, D), qv = val(q, Q);
    const edge = rose(q, mem, 'clk', clk), judge = afterRise(mem, 'clk', edge);
    if (judge && mem.d != null) {
      if (qv !== mem.d) return { msg: `After the clock edge the outputs show ${bin(qv, Q.length)}, but the inputs were ${bin(mem.d, D.length)}.` };
      (mem.vals = mem.vals || {})[qv] = 1;
    }
    if (!edge) mem.d = d; // D as it was at the edge
    const n = Object.keys(mem.vals || {}).length;
    return n >= need ? { ok: true } : { msg: `Set a value on the switches and give a clock pulse (${n} of ${need} different values stored).` };
  }
  /** Is there a DIP-switch-like source on node: a logic input, or a switch to +5 V? */
  const driven = (q, node) => node != null && (q.all('logicin').some((s) => q.n(s, 0) === node) || q.all('switch').some((s) => q.touches(s, node) && q.v(q.other(s, node)) > 4.5));
  /** Bus line k is complete: a switch to +5 V, a pull-down resistor and an LED. */
  function busLine(q, node, k) {
    if (!q.all('switch').some((s) => q.touches(s, node) && q.v(q.other(s, node)) > 4.5)) return `Bus line ${k}: connect a switch from +5 V to the line (the DIP switch).`;
    if (!pulledDown(q, node)) return `Bus line ${k}: add a 10 kΩ pull-down resistor to ground, so the line is 0 when the switch is off.`;
    if (!hasLed(q, node)) return `Bus line ${k}: add an LED with a series resistor to ground.`;
    return null;
  }
  const closedSwitches = (q, bus) => q.all('switch').filter((s) => s.props.closed && bus.some((n) => q.touches(s, n)));

  /* ================= solution layout helpers ================= */
  function kit(c, w) {
    const L = layout(c, w);
    /** Logic input at (x, y) wired right to net. */
    const inp = (x, y, id, net, state = false, name = net) => { const s = c('logicin', x, y, { id, props: { name, state } }); w(x, y, x + 2, y); L.tag(x + 2, y, net); return s; };
    /** LED with series resistor to ground, anode on net. */
    const led = (x, y, net, color = 'red') => { L.stub(c('led', x, y, { props: { color } }), 'A', net); w(x + 2, y, x + 4, y); L.stub(c('res', x + 6, y, { props: { R: 1000 } }), 1, 'GND'); };
    /** Logic output (indicator) at (x, y) on net. */
    const out = (x, y, net, name = net) => { c('logicout', x, y, { props: { name } }); w(x - 2, y, x, y); L.tag(x - 2, y, net, 2); };
    /** DIP-switch bus line: switch from +5 V, 10 kΩ pull-down and an LED. */
    const busRow = (x, y, id, net, closed = false) => {
      const s = c('switch', x, y, { id, props: { closed } }); L.stub(s, 'A', '5V'); L.stub(s, 'B', net);
      L.pins(c('res', x + 16, y, { props: { R: 10000 } }), { 0: net, 1: 'GND' });
      led(x + 32, y, net, 'yellow');
      return s;
    };
    const bus = (x, y, ids = ['b0', 'b1', 'b2', 'b3']) => ids.map((id, k) => busRow(x, y + 4 * k, id, 'BUS' + k));
    /** A 4076 register: inputs/outputs by net names; every control pin grounded unless given. */
    const reg = (x, y, id, label, D, Q, ctl = {}) => {
      const u = c('ic', x, y, { id, label, props: { ic: '4076' } });
      L.pins(u, Object.assign({ VDD: '5V', VSS: 'GND', CLK: 'CLK', G1: 'GND', G2: 'GND', M: 'GND', N: 'GND', CLR: 'GND' }, ctl));
      D.forEach((n, k) => n && L.stub(u, 'D' + (k + 1), n));
      Q.forEach((n, k) => n && L.stub(u, 'Q' + (k + 1), n));
      return u;
    };
    return Object.assign({ inp, led, out, busRow, bus, reg }, L);
  }
  const set = (id, v) => (H) => { H.get(id).props.state = !!v; };
  const close = (id, v) => (H) => { H.get(id).props.closed = !!v; };
  /** Set four logic inputs (ids[0] = LSB) to the bits of v, as one action. */
  const setN = (ids, v) => (H) => ids.forEach((id, k) => { H.get(id).props.state = !!((v >> k) & 1); });
  const closeN = (ids, v) => (H) => ids.forEach((id, k) => { H.get(id).props.closed = !!((v >> k) & 1); });
  const pulse = (id = 'clk') => [set(id, 1), set(id, 0)];
  const pulses = (n, id = 'clk') => [...Array(n)].flatMap(() => pulse(id));
  const relabel = (id, name) => (H) => { H.get(id).props.name = name; };
  const DIGITAL = { speed: 0.002, tdiv: 5e-4 };
  const ACT = 6e-4;

  /* ================= Lab 1, part 1 – the clock ================= */
  /** Gates of every 74HC14 as {u, k, a, y}. */
  const schmitts = (q) => ics(q, '7414').flatMap((u) => [1, 2, 3, 4, 5, 6].map((k) => ({ u, k, a: q.n(u, k + 'A'), y: q.n(u, k + 'Y') })));
  /** Astable: a Schmitt inverter with a capacitor from its input to ground and a resistive path back from its output. */
  function astable(q) {
    for (const g of schmitts(q)) {
      if (g.a == null || g.y == null || g.a === g.y || g.a === 0) continue;
      const cap = q.all('cap', 'ecap').find((x) => q.across(x, g.a, 0));
      if (!cap) continue;
      // feedback: a resistor straight across, or a resistor and a potentiometer in series
      if (q.all('res').some((r) => q.across(r, g.a, g.y))) return { g, cap };
      for (const p of q.all('pot')) {
        const pn = ['A', 'B', 'W'].map((x) => q.n(p, x));
        for (const r of q.all('res')) {
          const [r1, r2] = q.ends(r), far = r1 === g.a || r1 === g.y ? r2 : r1, near = far === r1 ? r2 : r1;
          if ((near === g.a || near === g.y) && pn.includes(far) && pn.includes(near === g.a ? g.y : g.a)) return { g, cap, pot: p };
        }
      }
    }
    return null;
  }
  const clockLab = {
    id: 'cpu1', theme: 'cpu', level: L1, title: 'Lab 1 – The clock',
    summary: 'Build the dual-purpose clock of the CPU with a 74HC14 Schmitt-trigger inverter: an astable oscillator whose speed is set with a potentiometer, and a monostable push-button clock for stepping by hand.',
    settings: { speed: 0.5, tdiv: 0.05 },
    testTime: 1.5,
    solution(c, w) {
      const K = kit(c, w);
      K.supply(-30, 0, '5V', 5, 'V1');
      const u = c('ic', 0, 0, { id: 'hc14', label: 'U1', props: { ic: '7414' } });
      K.pins(u, { VCC: '5V', GND: 'GND', '1A': 'OSC', '1Y': 'ACLK', '2A': 'DEB', '2Y': 'MCLK', '3A': 'GND', '4A': 'GND', '5A': 'GND', '6A': 'GND' });
      // astable: 5.6 kΩ + 10 kΩ pot from output to input, 22 µF from input to ground
      K.pins(c('res', 30, -16, { label: 'R1', props: { R: 5600 } }), { 0: 'ACLK', 1: 'FB' });
      const p = c('pot', 44, -16, { id: 'pot', label: 'RV1', props: { R: 10000, pos: 0 } }); K.stub(p, 'A', 'FB'); K.stub(p, 'W', 'OSC'); K.stub(p, 'B', 'OSC');
      K.pins(c('ecap', 30, -6, { rot: 1, label: 'C1', props: { C: 22e-6 } }), { 0: 'OSC', 1: 'GND' });
      c('probe', 30, 4, { label: 'CLK' }); w(30, 4, 32, 4); K.tag(32, 4, 'ACLK');
      // monostable: push button with 10 kΩ pull-up, 1 kΩ + 1 µF filter into a Schmitt input
      K.pins(c('res', 30, 14, { label: 'R2', props: { R: 10000 } }), { 0: '5V', 1: 'SW' });
      const b = c('button', 46, 14, { id: 'btn', label: 'S1', props: { bounce: true } }); K.stub(b, 'A', 'SW'); K.stub(b, 'B', 'GND');
      K.pins(c('res', 30, 22, { label: 'R3', props: { R: 1000 } }), { 0: 'SW', 1: 'DEB' });
      K.pins(c('cap', 46, 24, { rot: 1, label: 'C2', props: { C: 1e-6 } }), { 0: 'DEB', 1: 'GND' });
      K.led(32, 32, 'MCLK', 'green');
    },
    steps: [
      {
        title: '2.1 – The astable clock',
        text: 'Place a [[ic:7414]] (74HC14) and power it (VCC pin 14 to +5 V, GND pin 7 to ground). Build an RC oscillator on one inverter: a [[res]] of <b>5.6 kΩ</b> in series with a [[pot]] (10 kΩ, use terminal A and the wiper) from the output <b>1Y</b> back to the input <b>1A</b>, and a 22 µF [[ecap]] from 1A to ground. Put a [[probe]] on the output and watch it on the oscilloscope. Tie the unused inputs to ground.',
        hint: 'The capacitor charges through the resistors until the input passes the upper threshold (60 % of VCC). The output then goes low and the capacitor discharges down to the lower threshold (40 %), and so on.',
        act: (H) => { H.get('pot').props.pos = 0; },
        check(q, mem) {
          const a = astable(q);
          if (!a) return ics(q, '7414').length ? 'Connect a capacitor from an inverter input to ground, and a resistor (and the potentiometer) from that inverter\'s output back to its input.' : false;
          const pw = power(q, a.g.u);
          if (pw) return pw;
          if (!q.probed(a.g.y)) return 'Put a scope probe on the inverter output to see the clock.';
          const vy = q.v(a.g.y);
          if (vy > 4) mem.hi = 1;
          if (vy < 1) mem.lo = 1;
          return !!(mem.hi && mem.lo) || 'Waiting for the output to switch – is the simulation running?';
        },
        ok: 'A square wave: the rising edge is where the signal goes from LOW to HIGH, the falling edge where it goes from HIGH to LOW. The period is T ≈ 2·ln(1.5)·R·C ≈ 0.81·R·C, about 0.1 s (10 Hz) with 5.6 kΩ and 22 µF.',
      },
      {
        title: '2.1.1 Task 1–4 – Turn the potentiometer',
        text: 'Turn the potentiometer (select it and drag the <b>Wiper position</b> slider) and watch the clock on the oscilloscope. Measure the period T from one rising edge to the next, and calculate the frequency f = 1/T.',
        hint: 'Use the scope\'s cursor read-out, or count the divisions between two rising edges and multiply by the time per division.',
        act: [(H) => { H.get('pot').props.pos = 25; }, (H) => { H.get('pot').props.pos = 50; }, (H) => { H.get('pot').props.pos = 100; }],
        check(q, mem) {
          const a = astable(q);
          if (!a || !a.pot) return a ? 'The potentiometer must be part of the feedback path from the output to the input.' : false;
          const vy = q.v(a.g.y);
          mem['p' + Math.round(a.pot.props.pos / 10)] = 1;
          if (vy > 4) mem.hi = 1;
          if (vy < 1) mem.lo = 1;
          const n = Object.keys(mem).filter((k) => k[0] === 'p').length;
          return !!(n >= 3 && mem.hi && mem.lo) || `Try at least three wiper positions (${n} so far).`;
        },
        ok: 'More resistance in the feedback path means a slower clock: the capacitor takes longer to charge and discharge. With the whole 10 kΩ in circuit (15.6 kΩ in total) the clock runs at about 3.6 Hz.',
      },
      {
        title: '2.1.1 Task 5 – The monostable (manual) clock',
        text: 'Build the push-button clock: a [[button]] from a node <b>SW</b> to ground with a 10 kΩ pull-up from SW to +5 V. A 1 kΩ resistor from SW to a second inverter input and a 1 µF [[cap]] from that input to ground filter the button. Put an [[led]] with a series resistor on the inverter output. Turn on <b>Contact bounce</b> for the button and press it a few times.',
        hint: 'The RC filter (1 kΩ · 1 µF = 1 ms) smooths the bounces away and the Schmitt trigger turns the slow slope into one clean edge per press.',
        act: [...[...Array(3)].flatMap(() => [(H) => { H.get('btn').state = true; }, (H) => { H.get('btn').state = false; }])],
        actTime: 0.15,
        check(q, mem) {
          const a = astable(q);
          const b = q.all('button').find((x) => q.ends(x).includes(0));
          if (!b) return false;
          const sw = q.ends(b).find((n) => n !== 0);
          if (!q.all('res').some((r) => r.props.R >= 1000 && q.touches(r, sw) && q.v(q.other(r, sw)) > 4.5)) return 'Add a 10 kΩ pull-up resistor from the button node to +5 V.';
          const g = schmitts(q).find((x) => (!a || x !== a.g) && x.a != null && x.a !== 0 && q.all('cap', 'ecap').some((cp) => q.across(cp, x.a, 0)) && (x.a === sw || q.all('res').some((r) => q.across(r, sw, x.a))));
          if (!g) return 'Connect the button node through 1 kΩ to the input of another inverter, with 1 µF from that input to ground.';
          if (!hasLed(q, g.y)) return 'Put an LED with a series resistor on the inverter output.';
          if (!b.props.bounce) return 'Turn on <b>Contact bounce</b> for the button – a real button bounces.';
          const pressed = !!b.state, h = hi(q, g.y);
          if (pressed !== !!mem.down) { mem.down = pressed; if (pressed) mem.presses = (mem.presses || 0) + 1; }
          if (pressed && h) mem.on = 1;
          if (!pressed && !h && mem.on) mem.off = 1;
          if (mem.presses >= 2 && mem.on && mem.off) return true; // eslint-disable-line
          return `Press the button and release it (${mem.presses || 0} of 2 presses).`;
        },
        ok: 'One clean pulse per press: the output is HIGH (about 5 V) while the button is held and LOW (0 V) when it is released. The 74HC14 switches at 60 % and 40 % of VCC, so any level above 3 V reads as HIGH and below 2 V as LOW. In the CPU, a switch chooses which of the two clocks drives the computer.',
      },
    ],
  };

  /* ================= Lab 1, part 2 – registers ================= */
  const DS = ['d0', 'd1', 'd2', 'd3'];
  const regLab = {
    id: 'cpu2', theme: 'cpu', level: L1, title: 'Lab 1 – Registers',
    summary: 'Store one bit in a D flip-flop, four bits in two 74HC74, and finally four bits in one 4076 register – the building block of every register in the CPU.',
    settings: DIGITAL,
    solution(c, w) {
      const K = kit(c, w);
      K.supply(-40, -20, '5V', 5, 'V1');
      DS.forEach((id, k) => { K.inp(-40, 4 * k, id, 'D' + k); K.led(-20, 4 * k, 'D' + k, 'green'); });
      K.inp(-40, 20, 'clk', 'CLK');
      [0, 1].forEach((j) => {
        const u = c('ic', 20, 30 * j, { id: 'ff' + j, label: 'U' + (j + 1), props: { ic: '7474' } });
        K.pins(u, { VCC: '5V', GND: 'GND', '~1CLR': '5V', '~1PRE': '5V', '~2CLR': '5V', '~2PRE': '5V', '1CLK': 'CLK', '2CLK': 'CLK', '1D': 'D' + 2 * j, '2D': 'D' + (2 * j + 1), '1Q': 'F' + 2 * j, '2Q': 'F' + (2 * j + 1) });
      });
      [0, 1, 2, 3].forEach((k) => K.led(46, -10 + 4 * k, 'F' + k));
      K.reg(80, 0, 'r', 'U3', ['D0', 'D1', 'D2', 'D3'], ['Q0', 'Q1', 'Q2', 'Q3']);
      [0, 1, 2, 3].forEach((k) => K.led(104, -10 + 4 * k, 'Q' + k));
    },
    steps: [
      {
        title: '3.2.1 – Switches and LEDs',
        text: 'Place four logic inputs [[logicin]] – they are the DIP switch – and connect an [[led]] with a series resistor (e.g. 1 kΩ) from each of them to ground. Toggle the inputs and check that each one controls its LED.',
        hint: 'Click a logic input to toggle it between 0 and 1.',
        act: [setN(DS, 0b0001), setN(DS, 0b0101), setN(DS, 0b0100)],
        check(q, mem) {
          const ins = q.all('logicin').filter((s) => hasLed(q, q.n(s, 0)));
          if (ins.length < 4) return q.all('logicin').length ? `${ins.length} of 4 inputs have an LED with a series resistor to ground.` : false;
          mem[ins.map((s) => (s.props.state ? 1 : 0)).join('')] = 1;
          const n = Object.keys(mem).length;
          return n >= 3 || 'Toggle the inputs and watch the LEDs.';
        },
        ok: 'Each switch now shows its state on an LED: a lit LED is a 1 (HIGH), a dark LED a 0 (LOW).',
      },
      {
        title: '3.2.1 – Store one bit',
        text: 'Place a [[ic:7474]] (74HC74) and power it (VCC pin 14, GND pin 7). Connect the first switch to <b>1D</b>, a logic input named <b>CLK</b> to <b>1CLK</b> (your manual clock), ~1CLR and ~1PRE to +5 V, and an LED on <b>1Q</b>. Change D, then give a clock pulse (CLK 0 → 1 → 0).',
        hint: 'The flip-flop only looks at D on the rising edge of the clock. Change D without clocking – does Q follow?',
        act: [setN(DS, 0b0000), set('d0', 1), ...pulse(), set('d0', 0), ...pulse()],
        check(q, mem) {
          const fs = ics(q, '7474').flatMap((u) => [1, 2].map((k) => ({ u, k, d: q.n(u, k + 'D'), clk: q.n(u, k + 'CLK'), q: q.n(u, k + 'Q') })));
          const f = fs.find((x) => driven(q, x.d) && x.clk != null && x.clk !== 0 && hasLed(q, x.q));
          if (!f) return fs.length ? 'Connect a switch to D, a clock input to CLK and an LED to Q of one flip-flop.' : false;
          const pw = power(q, f.u);
          if (pw) return pw;
          if (!hi(q, q.n(f.u, `~${f.k}CLR`)) || !hi(q, q.n(f.u, `~${f.k}PRE`))) return '~CLR and ~PRE must be 1 (+5 V), otherwise they force Q.';
          if (!rose(q, mem, 'c', f.clk) && hi(q, f.d) !== hi(q, f.q) && !hi(q, f.clk)) mem.hold = 1;
          const r = loads(q, mem, f.clk, [f.d], [f.q]);
          if (r.msg && r.msg.startsWith('After')) return r.msg;
          if (r.ok && mem.hold) return true;
          return mem.hold ? r.msg : 'Change D without clocking: Q should keep its value.';
        },
        ok: 'Q only takes the value of D on the rising clock edge and keeps it until the next edge – that is what makes the flip-flop synchronous (Task 3.1.1). A latch would follow D at any time. The old value is overwritten.',
      },
      {
        title: '3.2.2 Task 1 – A 4-bit register of flip-flops',
        text: 'Expand to four bits with a second 74HC74: D of each flip-flop from its own switch, every CLK pin to the same clock, ~CLR and ~PRE high, and an LED on each Q. Store a few 4-bit values.',
        hint: 'All four flip-flops share the clock, so the four bits are stored at the same moment.',
        act: [setN(DS, 0b0110), ...pulse(), setN(DS, 0b1001), ...pulse()],
        check(q, mem) {
          const fs = ics(q, '7474').flatMap((u) => [1, 2].map((k) => ({ u, k, d: q.n(u, k + 'D'), clk: q.n(u, k + 'CLK'), q: q.n(u, k + 'Q') })));
          if (ics(q, '7474').length < 2) return ics(q, '7474').length ? 'Place a second 74HC74 for bits 2 and 3.' : false;
          const pw = powerAll(q, ics(q, '7474'));
          if (pw) return pw;
          const used = fs.filter((x) => driven(q, x.d));
          if (used.length < 4) return `${used.length} of 4 flip-flops have a switch on D.`;
          if (new Set(used.map((x) => x.clk)).size !== 1 || used[0].clk == null) return 'Connect all four CLK pins to the same clock.';
          if (used.some((x) => !hasLed(q, x.q))) return 'Every Q needs an LED with a series resistor.';
          const ins = q.all('logicin').filter((s) => used.some((x) => x.d === q.n(s, 0)));
          used.sort((x, y) => ins.findIndex((s) => q.n(s, 0) === x.d) - ins.findIndex((s) => q.n(s, 0) === y.d));
          const r = loads(q, mem, used[0].clk, used.map((x) => x.d), used.map((x) => x.q));
          return r.ok || r.msg;
        },
        ok: 'Four flip-flops with a common clock form a 4-bit register: the value on the switches is copied at the clock edge and held while the switches change.',
      },
      {
        title: '3.2.2 Task 2 – The 4076 register',
        text: 'Compact the circuit into one [[ic:4076]] (CD4076B, VDD pin 16, VSS pin 8). Connect the switches to D1–D4, the clock to CLK and LEDs to Q1–Q4. Tie the data-input disables <b>G1, G2</b>, the output disables <b>M, N</b> and <b>CLR</b> to ground. Store a few values.',
        hint: 'G1 and G2 must both be low for the register to load; M and N must both be low for the outputs to be driven.',
        act: [setN(DS, 0b1100), ...pulse(), setN(DS, 0b0011), ...pulse()],
        check(q, mem) {
          const u = ics(q, '4076')[0];
          if (!u) return false;
          const pw = power(q, u);
          if (pw) return pw;
          const D = nodes(q, u, D4), Q = nodes(q, u, R4), clk = q.n(u, 'CLK');
          if (D.some((n) => !driven(q, n))) return 'Connect a switch to each of D1–D4.';
          if (clk == null || clk === 0 || !q.all('logicin', 'clock').some((s) => q.n(s, 0) === clk)) return 'Connect the clock to CLK (pin 7).';
          for (const p of ['G1', 'G2']) if (hi(q, q.n(u, p))) return `${p} must be low (ground), otherwise the register ignores the clock.`;
          for (const p of ['M', 'N']) if (hi(q, q.n(u, p))) return `${p} must be low (ground), otherwise the outputs are disconnected (high-impedance).`;
          if (hi(q, q.n(u, 'CLR'))) return 'CLR must be low (ground), otherwise the register is cleared.';
          if (Q.some((n) => !hasLed(q, n))) return 'Every output Q1–Q4 needs an LED with a series resistor.';
          const r = loads(q, mem, clk, D, Q);
          return r.ok || r.msg;
        },
        ok: 'One chip does the job of two 74HC74 – and it has 3-state outputs and input disables, which you need for the bus. Save the circuit (Ctrl+S): it becomes the AREG in lab 2.',
      },
    ],
  };

  /* ================= Lab 1, part 3 – bus and RAM ================= */
  const BS = ['b0', 'b1', 'b2', 'b3'];
  const ramLab = {
    id: 'cpu3', theme: 'cpu', level: L2, title: 'Lab 1 – The bus and a RAM model',
    summary: 'Connect four 4076 registers to a shared 4-bit bus, select one of them with a 74HC138 decoder and OR gates, and use them as a four-word RAM: write a word to each address and read them back.',
    settings: DIGITAL,
    solution(c, w) {
      const K = kit(c, w);
      K.supply(-60, -30, '5V', 5, 'V1');
      K.bus(-60, -10);
      K.inp(-60, 20, 'we', '~WE', true); K.inp(-60, 24, 'oe', '~OE', true);
      K.inp(-60, 30, 'a0', 'A0'); K.inp(-60, 34, 'a1', 'A1'); K.inp(-60, 40, 'clk', 'CLK');
      const dec = c('ic', -10, 30, { id: 'dec', label: 'U5', props: { ic: '74138' } });
      K.pins(dec, { A: 'A0', B: 'A1', C: 'GND', G1: '5V', '~G2A': 'GND', '~G2B': 'GND', VCC: '5V', GND: 'GND', '~Y0': 'SEL0', '~Y1': 'SEL1', '~Y2': 'SEL2', '~Y3': 'SEL3' });
      [['orw', '~WE', 'WD'], ['orr', '~OE', 'RD']].forEach(([id, ctl, o], j) => {
        const g = c('ic', 30, 30 * j, { id, label: 'U' + (6 + j), props: { ic: '4071' } });
        const m = { VDD: '5V', VSS: 'GND' };
        for (let k = 1; k <= 4; k++) { m[k + 'A'] = ctl; m[k + 'B'] = 'SEL' + (k - 1); m[k + 'Y'] = o + (k - 1); }
        K.pins(g, m);
      });
      const B = ['BUS0', 'BUS1', 'BUS2', 'BUS3'];
      [0, 1, 2, 3].forEach((k) => K.reg(80 + 30 * (k % 2), 30 * (k >> 1), 'r' + k, 'R' + k, B, B, { G1: 'WD' + k, M: 'RD' + k }));
    },
    steps: [
      {
        title: '5.1.1 – Registers on a bus',
        text: 'Place four [[ic:4076]] registers and connect all their inputs <b>and</b> outputs to a shared 4-bit bus: D1 and Q1 of every register to bus line 0, D2 and Q2 to line 1, and so on. Feed the bus from four switches [[switch]] to +5 V (the DIP switch), each line with a 10 kΩ pull-down to ground and an LED. For now, tie M or N of every register high, so no register drives the bus. Toggle the switches.',
        hint: 'A logic input cannot be used on the bus: it always drives the line and would fight the registers\' outputs. A switch with a pull-down only drives the line while it is on.',
        act: [closeN(BS, 0b0010), closeN(BS, 0b1010), closeN(BS, 0)],
        check(q, mem) {
          const rs = ics(q, '4076');
          if (rs.length < 4) return rs.length ? `${rs.length} of 4 registers placed.` : false;
          const pw = powerAll(q, rs);
          if (pw) return pw;
          const bus = nodes(q, rs[0], D4);
          for (const u of rs) {
            if (!same(nodes(q, u, D4), bus) || !same(nodes(q, u, R4), bus)) return `Connect D1–D4 and Q1–Q4 of ${u.label || 'every register'} to bus lines 0–3 (Dk and Qk to the same line).`;
          }
          for (let k = 0; k < 4; k++) { const m = busLine(q, bus[k], k); if (m) return m; }
          const sw = q.all('switch').filter((s) => bus.some((n) => q.touches(s, n)));
          const want = bus.map((n) => (sw.some((s) => s.props.closed && q.touches(s, n)) ? 1 : 0)).reduce((a, b, i) => a | (b << i), 0);
          if (val(q, bus) !== want) return `The bus shows ${bin(val(q, bus))} but the switches say ${bin(want)} – is a register driving the bus? Disable its outputs (M or N high).`;
          mem[want] = 1;
          const n = Object.keys(mem).length;
          return n >= 3 || 'Toggle the bus switches and watch the LEDs.';
        },
        ok: 'Every register is connected to the same four lines, like on-ramps to a highway. Only one source may drive the bus at a time – two outputs driving opposite levels would short +5 V to ground (bus contention, 4.2.1). The 4076 avoids this with 3-state outputs.',
      },
      {
        title: '5.1.2–5.1.3 – Decoder and gate logic',
        text: 'Place a [[ic:74138]] decoder (enable it: G1 high, ~G2A and ~G2B low) and two [[ic:4071]] OR chips. Address inputs <b>A</b> and <b>B</b> come from logic inputs <b>A0</b> and <b>A1</b>; tie C to ground. For register k: OR(<b>~WE</b>, ~Yk) → G1 and OR(<b>~OE</b>, ~Yk) → M. G2 and N to ground. ~WE and ~OE are two logic inputs – set both to 1 for now.',
        hint: 'The decoder output ~Yk is LOW only for the selected address. An OR gate is LOW only when both inputs are LOW – so a register loads (or drives the bus) only when it is selected <i>and</i> the write (read) signal is active (LOW).',
        check(q) {
          const dec = ics(q, '74138')[0], rs = ics(q, '4076');
          if (!dec) return false;
          const pw = power(q, dec) || powerAll(q, ics(q, '4071', '7432'));
          if (pw) return pw;
          if (!hi(q, q.n(dec, 'G1')) || hi(q, q.n(dec, '~G2A')) || hi(q, q.n(dec, '~G2B'))) return 'Enable the decoder: G1 high, ~G2A and ~G2B low.';
          if (!driven(q, q.n(dec, 'A')) || !driven(q, q.n(dec, 'B'))) return 'Connect logic inputs (A0 and A1) to the decoder inputs A and B.';
          const gs = gates(q, ...OR), Y = [0, 1, 2, 3].map((k) => q.n(dec, '~Y' + k));
          const ctl = { G1: null, M: null }, seen = new Set();
          for (const u of rs) {
            let k = -1;
            for (const p of ['G1', 'M']) {
              const g = gs.find((x) => x.y === q.n(u, p));
              if (!g) return `${p} of ${u.label || 'a register'} must come from an OR gate.`;
              const kk = Y.findIndex((n) => n === g.a || n === g.b);
              if (kk < 0) return `One input of the OR gate on ${p} of ${u.label || 'a register'} must be a decoder output ~Y0–~Y3.`;
              if (k >= 0 && kk !== k) return `G1 and M of ${u.label || 'a register'} must use the same decoder output.`;
              k = kk;
              const other = g.a === Y[k] ? g.b : g.a;
              if (ctl[p] != null && ctl[p] !== other) return `All four OR gates on ${p} must share the same control signal (${p === 'G1' ? '~WE' : '~OE'}).`;
              ctl[p] = other;
            }
            if (seen.has(k)) return `Two registers use decoder output ~Y${k} – give each register its own address.`;
            seen.add(k);
            for (const p of ['G2', 'N', 'CLR']) if (hi(q, q.n(u, p))) return `${p} of ${u.label || 'a register'} must be low.`;
          }
          if (ctl.G1 === ctl.M) return 'Use two different control signals: ~WE for the G1 gates and ~OE for the M gates.';
          if (!driven(q, ctl.G1) || !driven(q, ctl.M)) return 'Drive the control signals ~WE and ~OE from logic inputs.';
          return seen.size === 4 || 'Wire all four registers.';
        },
        ok: 'Two address bits select one of four registers – each register is a <i>word</i> of the RAM, and its decoder output is its address. ~WE (write enable) and ~OE (output enable) are active LOW.',
      },
      {
        title: '5.1.4 Tasks 1–4 – Write to the RAM',
        text: 'Write <b>0001</b> to address 00, <b>0010</b> to 01, <b>0100</b> to 10 and <b>1000</b> to 11. For each word: set the address (A1 A0), set the data on the bus switches, set ~WE = 0, give a clock pulse on <b>CLK</b>, and set ~WE = 1 again. Keep ~OE = 1.',
        hint: 'Every register\'s CLK is on the same clock, but only the register whose G1 is low loads.',
        act: [0, 1, 2, 3].flatMap((k) => [setN(['a0', 'a1'], k), closeN(BS, 1 << k), set('we', 0), ...pulse(), set('we', 1)]).concat([closeN(BS, 0)]),
        check(q) {
          const dec = ics(q, '74138')[0], rs = ics(q, '4076');
          if (!dec || rs.length < 4) return false;
          const Y = [0, 1, 2, 3].map((k) => q.n(dec, '~Y' + k)), gs = gates(q, ...OR);
          const words = [0, 1, 2, 3].map((k) => {
            const u = rs.find((x) => { const g = gs.find((y) => y.y === q.n(x, 'G1')); return g && (g.a === Y[k] || g.b === Y[k]); });
            return u ? stored(q, u) : null;
          });
          if (words.some((x) => x == null)) return 'Finish the decoder and gate logic first.';
          const bad = words.findIndex((x, k) => x !== 1 << k);
          return bad < 0 || `Address ${bin(bad, 2)} holds ${bin(words[bad])} – write ${bin(1 << bad)} to it.`;
        },
        ok: 'The four words are stored. Only the selected register loaded on each clock pulse – the others ignored it because their G1 was high.',
      },
      {
        title: '5.1.4 Task 5 – Read the words back',
        text: 'Switch off all the bus switches. Set ~OE = 0 and step through the four addresses with A1 A0. The bus LEDs show the word stored at the selected address.',
        hint: 'With the switches off, the selected register is the only thing driving the bus.',
        act: [set('oe', 0), setN(['a0', 'a1'], 0), setN(['a0', 'a1'], 1), setN(['a0', 'a1'], 2), setN(['a0', 'a1'], 3), set('oe', 1)],
        check(q, mem) {
          const dec = ics(q, '74138')[0], rs = ics(q, '4076');
          if (!dec || rs.length < 4) return false;
          const bus = nodes(q, rs[0], R4);
          if (closedSwitches(q, bus).length) return 'Switch off all the bus switches before you read – otherwise they drive the bus too.';
          const a = val(q, [q.n(dec, 'A'), q.n(dec, 'B')]), sel = rs.filter((u) => !hi(q, q.n(u, 'M')) && !hi(q, q.n(u, 'N')));
          if (sel.length > 1) return 'More than one register drives the bus – bus contention!';
          if (sel.length === 1) {
            const v = val(q, bus);
            if (v !== stored(q, sel[0])) return `The bus shows ${bin(v)} but the register holds ${bin(stored(q, sel[0]))}.`;
            mem[a] = v;
          }
          const n = Object.keys(mem).length;
          return n >= 4 || `Set ~OE = 0 and read every address (${n} of 4).`;
        },
        ok: 'You have built a small RAM: 4 words of 4 bits. With one address bit you can select 2 addresses, with two bits 4, and with 8 bits 2⁸ = 256 (Tasks 6–8). In the lab, an Arduino with an 8-bit memory address register (MAR) takes over as RAM.',
      },
    ],
  };

  /* ================= Lab 2 – AREG, BREG and the ALU of gates ================= */
  const AS = ['sa0', 'sa1', 'sa2', 'sa3'], BSW = ['sb0', 'sb1', 'sb2', 'sb3'];
  /** AREG (from lab 1) with switches and LEDs, and a clock input. */
  function aregStart(c, w) {
    const K = kit(c, w);
    K.supply(-60, -40, '5V', 5, 'V1');
    AS.forEach((id, k) => K.inp(-60, -20 + 4 * k, id, 'A' + k));
    K.inp(-60, 0, 'clk', 'CLK');
    const u = K.reg(-20, -20, 'areg', 'AREG', [], ['RA0', 'RA1', 'RA2', 'RA3']);
    ['D1', 'D2', 'D3', 'D4'].forEach((p, k) => { K.stub(u, p, 'A' + k).id = 'ad' + k; });
    [0, 1, 2, 3].forEach((k) => K.led(6, -30 + 4 * k, 'RA' + k));
    return K;
  }
  function bregAdd(c, w, K) {
    BSW.forEach((id, k) => K.inp(-60, 20 + 4 * k, id, 'B' + k));
    K.reg(-20, 30, 'breg', 'BREG', ['B0', 'B1', 'B2', 'B3'], ['RB0', 'RB1', 'RB2', 'RB3']);
    [0, 1, 2, 3].forEach((k) => K.led(6, 20 + 4 * k, 'RB' + k));
  }
  /** The two operand registers: AREG feeds the adder / ALU A inputs. */
  function operands(q) {
    const rs = ics(q, '4076');
    const areg = q.doc.comps.find((c) => c.id === 'areg') || rs[0];
    const breg = rs.find((u) => u !== areg && u.label !== 'SREG' && !same(nodes(q, u, R4), nodes(q, areg, R4)));
    return { areg, breg, A: areg && nodes(q, areg, R4), B: breg && nodes(q, breg, R4) };
  }
  const aluLab = {
    id: 'cpu4', theme: 'cpu', level: L2, title: 'Lab 2 – The ALU of gates',
    summary: 'Add a BREG next to the AREG from lab 1 and build the combinational circuit of an ALU: XOR gates for the two\'s complement, a 74LS83 adder, NAND gates and a 74HC157 multiplexer – then feed the result back into AREG.',
    settings: DIGITAL,
    start: (c, w) => { aregStart(c, w); },
    solution(c, w) {
      const K = aregStart(c, w);
      bregAdd(c, w, K);
      K.inp(-60, 44, 'sub', 'SUB'); K.inp(-60, 48, 'mode', 'MODE');
      const x = c('ic', 40, 30, { id: 'xor', label: 'U3', props: { ic: '7486' } });
      K.pins(x, { VCC: '5V', GND: 'GND', '1A': 'RB0', '2A': 'RB1', '3A': 'RB2', '4A': 'RB3', '1B': 'SUB', '2B': 'SUB', '3B': 'SUB', '4B': 'SUB', '1Y': 'X0', '2Y': 'X1', '3Y': 'X2', '4Y': 'X3' });
      const fa = c('ic', 80, 0, { id: 'fa', label: 'U4', props: { ic: '7483' } });
      K.pins(fa, { VCC: '5V', GND: 'GND', A1: 'RA0', A2: 'RA1', A3: 'RA2', A4: 'RA3', B1: 'X0', B2: 'X1', B3: 'X2', B4: 'X3', C0: 'SUB', S1: 'S0', S2: 'S1', S3: 'S2', S4: 'S3' });
      const nd = c('ic', 80, 40, { id: 'nand', label: 'U5', props: { ic: '7400' } });
      K.pins(nd, { VCC: '5V', GND: 'GND', '1A': 'RA0', '1B': 'RB0', '2A': 'RA1', '2B': 'RB1', '3A': 'RA2', '3B': 'RB2', '4A': 'RA3', '4B': 'RB3', '1Y': 'N0', '2Y': 'N1', '3Y': 'N2', '4Y': 'N3' });
      const mx = c('ic', 130, 20, { id: 'mux', label: 'U6', props: { ic: '74157' } });
      K.pins(mx, { VCC: '5V', GND: 'GND', S: 'MODE', '~G': 'GND', '1A': 'S0', '2A': 'S1', '3A': 'S2', '4A': 'S3', '1B': 'N0', '2B': 'N1', '3B': 'N2', '4B': 'N3', '1Y': 'Y0', '2Y': 'Y1', '3Y': 'Y2', '4Y': 'Y3' });
      [0, 1, 2, 3].forEach((k) => K.led(156, 10 + 4 * k, 'Y' + k, 'green'));
    },
    steps: [
      {
        title: '3.1 – Build the BREG',
        text: 'The AREG from lab 1 is already on the canvas. Build an identical register, the <b>BREG</b>: a [[ic:4076]] with four switches (logic inputs) on D1–D4, LEDs on Q1–Q4, G1, G2, M, N and CLR to ground, and CLK on the same clock as the AREG. Store a couple of values in it.',
        hint: 'Copy the AREG (select it and press Ctrl+C, Ctrl+V) and rewire the copy.',
        act: [setN(BSW, 0b0010), ...pulse(), setN(BSW, 0b0011), ...pulse()],
        check(q, mem) {
          const { areg, breg } = operands(q);
          if (!breg) return false;
          const pw = power(q, breg);
          if (pw) return pw;
          const D = nodes(q, breg, D4), Q = nodes(q, breg, R4), clk = q.n(breg, 'CLK');
          if (D.some((n) => !driven(q, n)) || same(D, nodes(q, areg, D4))) return 'Give the BREG its own four switches on D1–D4.';
          if (clk !== q.n(areg, 'CLK')) return 'Connect CLK of the BREG to the same clock as the AREG.';
          for (const p of ['G1', 'G2', 'M', 'N', 'CLR']) if (hi(q, q.n(breg, p))) return `${p} of the BREG must be low (ground).`;
          if (Q.some((n) => !hasLed(q, n))) return 'Put an LED with a series resistor on each output Q1–Q4.';
          const r = loads(q, mem, clk, D, Q);
          return r.ok || r.msg;
        },
        ok: 'AREG and BREG hold the two operands. There is no buffer between them and the ALU: their outputs feed the combinational circuit directly. Task 2.1: the result goes back into AREG, so no extra result register (and no extra bus connection) is needed.',
      },
      {
        title: '4.1.1 – Step 1: two\'s complement XOR gates',
        text: 'Place a [[ic:7486]] (74HC86, quad XOR) and connect BREG\'s outputs Q1–Q4 to one input of each gate. Connect the other inputs of all four gates to ground for now (or to a logic input named <b>SUB</b> set to 0).',
        hint: 'A XOR gate with one input at 0 passes the other input unchanged; with one input at 1 it inverts it.',
        check(q) {
          const { breg, B } = operands(q);
          const gs = gates(q, ...XOR);
          if (!gs.length || !breg) return false;
          const pw = powerAll(q, ics(q, ...XOR));
          if (pw) return pw;
          for (let k = 0; k < 4; k++) {
            const g = gs.find((x) => x.a === B[k] || x.b === B[k]);
            if (!g) return `Connect BREG output Q${k + 1} to an input of a XOR gate.`;
            if (hi(q, g.a === B[k] ? g.b : g.a)) return 'The second input of each XOR gate must be 0 for now.';
          }
          return true;
        },
        ok: 'With the second inputs at 0, the XOR outputs equal BREG. Later the same inputs will invert BREG for subtraction.',
      },
      {
        title: '4.1.2 – Step 2: the adder',
        text: 'Add a [[ic:7483]] (74LS83 – note VCC on pin 5 and GND on pin 12). AREG\'s outputs go to A1–A4 and the XOR outputs to B1–B4. Leave C0 at 0 (ground it, or connect it to SUB). Store numbers in AREG and BREG and check the sum on Σ1–Σ4 (S1–S4).',
        hint: 'Measure Σ1–Σ4 with LEDs, or hover over the pins to see their voltages.',
        act: [setN(AS, 3), setN(BSW, 2), ...pulse(), setN(AS, 5), setN(BSW, 6), ...pulse()],
        check(q, mem) {
          const fa = ics(q, '7483', '74283')[0], { A, breg } = operands(q);
          if (!fa || !breg) return false;
          const pw = power(q, fa);
          if (pw) return pw;
          if (!same(nodes(q, fa, ['A1', 'A2', 'A3', 'A4']), A)) return 'Connect AREG\'s Q1–Q4 to the adder\'s A1–A4.';
          const gs = gates(q, ...XOR), X = nodes(q, fa, ['B1', 'B2', 'B3', 'B4']);
          if (X.some((n) => !gs.some((g) => g.y === n))) return 'Connect the XOR outputs to the adder\'s B1–B4.';
          if (hi(q, q.n(fa, 'C0'))) return 'Keep C0 at 0 for now.';
          const a = val(q, A), x = val(q, X), s = val(q, nodes(q, fa, ['S1', 'S2', 'S3', 'S4']));
          if (s !== ((a + x) & 15)) return `${bin(a)} + ${bin(x)} should give ${bin(a + x)} but Σ shows ${bin(s)}.`;
          mem[a + ',' + x] = 1;
          const n = Object.keys(mem).length;
          return n >= 2 || 'Store new numbers in AREG and BREG and check the sum again.';
        },
        ok: 'The adder works. Subtraction does not – yet: inverting B is only half of the two\'s complement (Task 4.2.4). C4 (Task 4.2.1) could carry into a second adder for 8-bit numbers.',
      },
      {
        title: '4.1.3 – Step 3: the logic part (NAND)',
        text: 'Place a [[ic:7400]] (74HC00) and compute AREG NAND BREG bit by bit: gate k gets AREG Qk and BREG Qk.',
        hint: 'NAND gives 0 only where both bits are 1 (Task 4.2.2).',
        check(q) {
          const { A, B, breg } = operands(q), gs = gates(q, ...NAND);
          if (!gs.length || !breg) return false;
          const pw = powerAll(q, ics(q, ...NAND));
          if (pw) return pw;
          const X = gates(q, ...XOR).map((g) => g.y);
          for (let k = 0; k < 4; k++) if (!gateOn(gs, A[k], B[k]) && !X.some((x) => gateOn(gs, A[k], x))) return `Connect AREG Q${k + 1} and BREG Q${k + 1} to the inputs of a NAND gate.`;
          return true;
        },
        ok: 'The ALU now computes the sum and the NAND at the same time – all the time.',
      },
      {
        title: '4.1.4 – Step 4: the multiplexer',
        text: 'Place a [[ic:74157]] (74HC157). The sum goes to 1A–4A and the NAND outputs to 1B–4B. Pin 1 (<b>S</b>) is the MUX MODE: a logic input named <b>MODE</b>. ~G to ground. Put LEDs on 1Y–4Y – the ALU result. Switch between the two modes.',
        hint: 'The MUX does not decide what is computed, only which result is shown.',
        act: [set('mode', 1), set('mode', 0)],
        check(q, mem) {
          const mx = ics(q, '74157')[0], fa = ics(q, '7483', '74283')[0];
          if (!mx || !fa) return false;
          const pw = power(q, mx);
          if (pw) return pw;
          const S = nodes(q, fa, ['S1', 'S2', 'S3', 'S4']), gs = gates(q, ...NAND);
          if (!same(nodes(q, mx, ['1A', '2A', '3A', '4A']), S)) return 'Connect the adder outputs Σ1–Σ4 to 1A–4A.';
          const N = nodes(q, mx, ['1B', '2B', '3B', '4B']);
          if (N.some((n) => !gs.some((g) => g.y === n))) return 'Connect the NAND outputs to 1B–4B.';
          if (hi(q, q.n(mx, '~G'))) return '~G must be low, otherwise the outputs are 0.';
          if (!driven(q, q.n(mx, 'S'))) return 'Connect a logic input (MODE) to S (pin 1).';
          const Y = nodes(q, mx, ['1Y', '2Y', '3Y', '4Y']);
          if (Y.some((n) => !hasLed(q, n))) return 'Put an LED with a series resistor on each output 1Y–4Y.';
          const m = hi(q, q.n(mx, 'S')) ? 1 : 0, want = val(q, m ? N : S);
          if (val(q, Y) !== want) return `The result should be ${bin(want)}.`;
          mem['m' + m] = 1;
          return !!(mem.m0 && mem.m1) || 'Try both modes: MODE = 0 shows the sum, MODE = 1 the NAND.';
        },
        ok: 'MODE = 0 shows A + B, MODE = 1 shows A NAND B.',
      },
      {
        title: '4.2 Task 4 – Make subtraction work',
        text: 'Two\'s complement is "invert B and add 1". Connect a logic input <b>SUB</b> to the second inputs of all four XOR gates <i>and</i> to the adder\'s carry input C0. Store two numbers and set SUB = 1: the result is A − B.',
        hint: 'One signal does both jobs: the XOR gates invert B, and C0 = 1 adds the 1.',
        act: [setN(AS, 6), setN(BSW, 2), ...pulse(), set('sub', 1), setN(BSW, 7), ...pulse(), set('sub', 0)],
        check(q, mem) {
          const fa = ics(q, '7483', '74283')[0], mx = ics(q, '74157')[0], { A, B, breg } = operands(q);
          if (!fa || !mx || !breg) return false;
          const gs = gates(q, ...XOR), c0 = q.n(fa, 'C0');
          const ctl = [0, 1, 2, 3].map((k) => { const g = gs.find((x) => x.a === B[k] || x.b === B[k]); return g && (g.a === B[k] ? g.b : g.a); });
          if (ctl.some((n) => n !== c0) || c0 === 0 || !driven(q, c0)) return 'Connect one logic input (SUB) to C0 and to the second input of every XOR gate.';
          if (!hi(q, c0)) return mem.sub ? true : 'Set SUB = 1.';
          if (hi(q, q.n(mx, 'S'))) return 'Set MODE = 0 to see the arithmetic result.';
          const a = val(q, A), b = val(q, B), y = val(q, nodes(q, mx, ['1Y', '2Y', '3Y', '4Y']));
          if (y !== ((a - b) & 15)) return `${bin(a)} − ${bin(b)} should give ${bin(a - b)} but the result is ${bin(y)}.`;
          (mem.p = mem.p || {})[a + ',' + b] = 1;
          if (Object.keys(mem.p).length >= 2) mem.sub = 1;
          return mem.sub ? true : 'Try another pair of numbers.';
        },
        ok: 'A − B = A + (NOT B) + 1. In 4-bit two\'s complement the numbers run from −8 (1000) to +7 (0111) – 16 values (Task 4.2.3). A negative result has its MSB set.',
      },
      {
        title: '4.1.5 – Step 5: feed the result back',
        text: 'Move AREG\'s inputs from its switches to the ALU result: connect 1Y–4Y to AREG\'s D1–D4. Now every clock pulse replaces A with A + B (or A NAND B). Clock a few times.',
        hint: 'With B = 1 and MODE = 0, the AREG counts up by one per clock pulse.',
        act: [(H) => [0, 1, 2, 3].forEach((k) => { H.get('ad' + k).props.name = 'Y' + k; }), setN(BSW, 1), ...pulses(3)],
        check(q, mem) {
          const mx = ics(q, '74157')[0], { areg } = operands(q);
          if (!mx || !areg) return false;
          const Y = nodes(q, mx, ['1Y', '2Y', '3Y', '4Y']), D = nodes(q, areg, D4);
          if (!same(D, Y)) return 'Connect the MUX outputs 1Y–4Y to AREG\'s D1–D4 (and remove the switches there).';
          const r = loads(q, mem, q.n(areg, 'CLK'), D, nodes(q, areg, R4), 3);
          return r.ok || r.msg.replace('Set a value on the switches and give', 'Give');
        },
        ok: 'The combinational circuit of the ALU is complete: AREG and BREG feed it, the MUX picks the result and AREG stores it. In lab 3 AREG is connected to the bus as well.',
      },
    ],
  };

  /* ================= Lab 2 – the 74LS181 and the status register ================= */
  const SS = ['s0', 's1', 's2', 's3'];
  /** AREG and BREG with switches, as at the end of the BREG step. */
  function opStart(c, w) { const K = aregStart(c, w); bregAdd(c, w, K); return K; }
  /** Set the ALU function: S3–S0, M and Cn. */
  const fn = (s, m, cn) => (H) => { SS.forEach((id, k) => { H.get(id).props.state = !!((s >> k) & 1); }); H.get('m').props.state = !!m; H.get('cn').props.state = !!cn; };
  const alu181 = (q) => ics(q, '74181')[0];
  const F4 = ['F0', 'F1', 'F2', 'F3'];
  /** 74181 wired to AREG/BREG with the function inputs driven: {u, a, b, f, s, m, cn} or a message. */
  function aluState(q) {
    const u = alu181(q), { A, B, breg } = operands(q);
    if (!u || !breg) return null;
    const pw = power(q, u);
    if (pw) return pw;
    if (!same(nodes(q, u, ['A0', 'A1', 'A2', 'A3']), A)) return 'Connect AREG\'s Q1–Q4 to A0–A3 of the 74LS181.';
    if (!same(nodes(q, u, ['B0', 'B1', 'B2', 'B3']), B)) return 'Connect BREG\'s Q1–Q4 to B0–B3 of the 74LS181.';
    for (const p of ['S0', 'S1', 'S2', 'S3', 'M', 'Cn']) if (!driven(q, q.n(u, p))) return `Drive ${p} with a logic input.`;
    if (nodes(q, u, F4).some((n) => !hasLed(q, n))) return 'Put an LED with a series resistor on each output F0–F3.';
    return { u, a: val(q, A), b: val(q, B), f: val(q, nodes(q, u, F4)), s: val(q, nodes(q, u, ['S0', 'S1', 'S2', 'S3'])), m: hi(q, q.n(u, 'M')) ? 1 : 0, cn: hi(q, q.n(u, 'Cn')) ? 1 : 0 };
  }
  function aluOp(q, mem, s, m, cn, f, name) {
    const st = aluState(q);
    if (!st || typeof st === 'string') return st || false;
    if (st.s !== s || st.m !== m || st.cn !== cn) return `For ${name}: S3–S0 = ${bin(s)}, M = ${m}, Cn = ${cn}.`;
    const want = f(st.a, st.b) & 15;
    if (st.f !== want) return `F should be ${bin(want)}.`;
    mem[st.a + ',' + st.b] = 1;
    const n = Object.keys(mem).length;
    return n >= 2 || 'Store another pair of numbers in AREG and BREG and check again.';
  }
  const sregLab = {
    id: 'cpu5', theme: 'cpu', level: L2, title: 'Lab 2 – The 74LS181 ALU and the status register',
    summary: 'Replace the ALU of gates with a 74LS181, buffer its result onto the bus with a 74HCT125, and build the status register SREG with a sign flag and a zero flag.',
    settings: DIGITAL,
    start: (c, w) => { opStart(c, w); },
    solution(c, w) {
      const K = opStart(c, w);
      SS.forEach((id, k) => K.inp(40, -40 + 4 * k, id, 'S' + k)); K.inp(40, -24, 'm', 'M'); K.inp(40, -20, 'cn', 'CN', true);
      const u = c('ic', 80, 0, { id: 'alu', label: 'U3', props: { ic: '74181' } });
      K.pins(u, { VCC: '5V', GND: 'GND', A0: 'RA0', A1: 'RA1', A2: 'RA2', A3: 'RA3', B0: 'RB0', B1: 'RB1', B2: 'RB2', B3: 'RB3', S0: 'S0', S1: 'S1', S2: 'S2', S3: 'S3', M: 'M', Cn: 'CN', F0: 'F0', F1: 'F1', F2: 'F2', F3: 'F3' });
      [0, 1, 2, 3].forEach((k) => K.led(110, -12 + 4 * k, 'F' + k, 'green'));
      // 74HCT125 bus buffer, enabled by ~SUMOUT (active low)
      K.inp(40, 40, 'so', '~SUMOUT', true);
      const bf = c('ic', 80, 50, { id: 'buf', label: 'U4', props: { ic: '74125' } });
      K.pins(bf, { VCC: '5V', GND: 'GND', '1A': 'F0', '2A': 'F1', '3A': 'F2', '4A': 'F3', '1Y': 'BUS0', '2Y': 'BUS1', '3Y': 'BUS2', '4Y': 'BUS3', '~1OE': '~SUMOUT', '~2OE': '~SUMOUT', '~3OE': '~SUMOUT', '~4OE': '~SUMOUT' });
      [0, 1, 2, 3].forEach((k) => { K.pins(c('res', 120, 40 + 4 * k, { props: { R: 10000 } }), { 0: 'BUS' + k, 1: 'GND' }); K.led(140, 40 + 4 * k, 'BUS' + k, 'yellow'); });
      // SREG: S = F3, Z = NOR of F0–F3 (three OR gates and a NAND as inverter)
      const or = c('ic', 80, 90, { id: 'or', label: 'U5', props: { ic: '4071' } });
      K.pins(or, { VDD: '5V', VSS: 'GND', '1A': 'F0', '1B': 'F1', '1Y': 'O1', '2A': 'F2', '2B': 'F3', '2Y': 'O2', '3A': 'O1', '3B': 'O2', '3Y': 'NZ', '4A': 'GND', '4B': 'GND' });
      const nd = c('ic', 80, 120, { id: 'nz', label: 'U6', props: { ic: '4011' } });
      K.pins(nd, { VDD: '5V', VSS: 'GND', '1A': 'NZ', '1B': 'NZ', '1Y': 'Z', '2A': 'GND', '2B': 'GND', '3A': 'GND', '3B': 'GND', '4A': 'GND', '4B': 'GND' });
      K.reg(130, 100, 'sreg', 'SREG', ['F3', 'Z', 'GND', 'GND'], ['SF', 'ZF']);
      K.led(160, 96, 'SF', 'yellow'); K.led(160, 100, 'ZF', 'yellow');
    },
    steps: [
      {
        title: '5.1 – Wire the 74LS181: addition',
        text: 'Place a [[ic:74181]] (74LS181, VCC pin 24, GND pin 12). AREG\'s outputs go to A0–A3 and BREG\'s to B0–B3. Drive S0–S3, M and Cn with logic inputs and put LEDs on F0–F3. Select <b>A plus B</b>: S3–S0 = 1001, M = 0 (arithmetic) and Cn = 1 (no carry in). Store two numbers and check F.',
        hint: 'Cn is active low in this mode: Cn = 1 means "no carry", Cn = 0 adds 1.',
        act: [fn(0b1001, 0, 1), setN(AS, 3), setN(BSW, 4), ...pulse(), setN(AS, 9), setN(BSW, 5), ...pulse()],
        check: (q, mem) => aluOp(q, mem, 0b1001, 0, 1, (a, b) => a + b, 'A plus B'),
        ok: 'F = A + B. Four select pins give 16 functions, and the mode pin M doubles them to 32.',
      },
      {
        title: '5.1 – Subtraction',
        text: 'Select <b>A minus B</b>: S3–S0 = 0110, M = 0 and Cn = 0. Check F with a couple of numbers.',
        hint: 'S = 0110 alone gives A − B − 1; the carry in (Cn = 0) adds the 1 – just like C0 of your adder.',
        act: [fn(0b0110, 0, 0), setN(AS, 7), setN(BSW, 2), ...pulse(), setN(AS, 2), setN(BSW, 5), ...pulse()],
        check: (q, mem) => aluOp(q, mem, 0b0110, 0, 0, (a, b) => a - b, 'A minus B'),
        ok: 'A − B in two\'s complement: 2 − 5 gives 1101 = −3.',
      },
      {
        title: '5.1 – Logic mode: NAND',
        text: 'Select <b>A NAND B</b>: M = 1 (logic) and S3–S0 = 0100.',
        hint: 'In logic mode Cn has no effect.',
        act: [fn(0b0100, 1, 1), setN(AS, 12), setN(BSW, 10), ...pulse(), setN(AS, 6), setN(BSW, 3), ...pulse()],
        check: (q, mem) => aluOp(q, mem, 0b0100, 1, 1, (a, b) => ~(a & b), 'A NAND B'),
        ok: 'The same chip also does AND (1011), OR (1110), XOR (0110) and NOR (0001) – see the function table in the datasheet.',
      },
      {
        title: '5.1 – Buffer the result onto the bus',
        text: 'Place a [[ic:74125]] (74HCT125). F0–F3 go to the buffer inputs and the outputs to bus lines 0–3, each with a 10 kΩ pull-down and an LED. Connect all four ~OE pins to a logic input <b>~SUMOUT</b> (start with 1). Set ~SUMOUT = 0 and back to 1.',
        hint: 'The buffer only drives the bus while ~OE is low – the same 3-state idea as M and N of the 4076.',
        act: [set('so', 0), set('so', 1)],
        check(q, mem) {
          const st = aluState(q), bf = ics(q, '74125')[0];
          if (!bf || !st || typeof st === 'string') return bf ? st || false : false;
          const pw = power(q, bf);
          if (pw) return pw;
          if (!same(nodes(q, bf, ['1A', '2A', '3A', '4A']), nodes(q, st.u, F4))) return 'Connect F0–F3 to the buffer inputs 1A–4A.';
          const oe = nodes(q, bf, ['~1OE', '~2OE', '~3OE', '~4OE']);
          if (new Set(oe).size !== 1 || !driven(q, oe[0])) return 'Connect all four ~OE pins to one logic input (~SUMOUT).';
          const bus = nodes(q, bf, ['1Y', '2Y', '3Y', '4Y']);
          for (let k = 0; k < 4; k++) { if (!pulledDown(q, bus[k])) return `Bus line ${k} needs a 10 kΩ pull-down resistor.`; if (!hasLed(q, bus[k])) return `Bus line ${k} needs an LED.`; }
          const on = !hi(q, oe[0]), v = val(q, bus);
          if (on && v !== st.f) return `The bus should show the ALU result ${bin(st.f)}.`;
          if (!on && v !== 0) return 'With ~SUMOUT = 1 the buffer should let go of the bus (the pull-downs make it 0000).';
          mem[on ? 'on' : 'off'] = 1;
          return !!(mem.on && mem.off) || 'Set ~SUMOUT = 0 to put the result on the bus, then 1 to release it.';
        },
        ok: 'The ALU result reaches the bus only when the control unit asks for it (the SumOut signal in lab 4).',
      },
      {
        title: '6.2 – The status register (S and Z flags)',
        text: 'Build the <b>SREG</b>: a 4076 clocked with the others. <b>S flag</b> (Task 1): the MSB F3 of the result goes to D1. <b>Z flag</b> (Task 2): D2 must be 1 when F = 0000. Use a [[ic:4071]] and a [[ic:4011]]: OR F0 with F1 and F2 with F3, OR the two results, and invert with a NAND (both inputs together). LEDs on Q1 and Q2. Make a negative result and a zero result and clock each into the SREG.',
        hint: 'A − B with A = B gives zero; with A < B the result is negative.',
        act: [fn(0b0110, 0, 0), set('so', 1), setN(AS, 5), setN(BSW, 5), ...pulse(), ...pulse(), setN(AS, 2), setN(BSW, 6), ...pulse(), ...pulse()],
        check(q, mem) {
          const st = aluState(q);
          if (!st || typeof st === 'string') return st || false;
          const sreg = ics(q, '4076').find((u) => nodes(q, u, D4).includes(q.n(st.u, 'F3')));
          if (!sreg) return ics(q, '4076').length > 2 ? 'Connect F3 (the sign bit) to a data input of the SREG.' : false;
          const pw = power(q, sreg);
          if (pw) return pw;
          const D = nodes(q, sreg, D4), Q = nodes(q, sreg, R4), si = D.indexOf(q.n(st.u, 'F3'));
          const zi = D.findIndex((n, i) => i !== si && n != null && n !== 0 && !q.all('logicin').some((s) => q.n(s, 0) === n));
          if (zi < 0) return 'Connect your zero-detect logic to another data input of the SREG.';
          const z = hi(q, D[zi]);
          if (z !== (st.f === 0)) return `With F = ${bin(st.f)} the Z input should be ${st.f === 0 ? 1 : 0}.`;
          if (!hasLed(q, Q[si]) || !hasLed(q, Q[zi])) return 'Put LEDs on the SREG outputs of the S and Z flags.';
          for (const p of ['G1', 'G2', 'M', 'N', 'CLR']) if (hi(q, q.n(sreg, p))) return `${p} of the SREG must be low.`;
          const clk = q.n(sreg, 'CLK'), sv = hi(q, Q[si]), zv = hi(q, Q[zi]);
          if (rose(q, mem, 'c', clk)) mem.armed = 1;
          else if (mem.armed) {
            mem.armed = 0;
            if (sv && !zv) mem.neg = 1;
            if (zv && !sv) mem.zero = 1;
          }
          if (mem.neg && mem.zero) return true;
          return `Clock a ${mem.neg ? '' : 'negative'}${!mem.neg && !mem.zero ? ' and a ' : ''}${mem.zero ? '' : 'zero'} result into the SREG.`;
        },
        ok: 'S = 1 means the result is negative (its MSB is set); Z = 1 means it is zero. The Z flag is a NOR of all result bits – the OR gates say "some bit is 1" and the NAND inverts that. The conditional jumps BREQ and BRNEQ of lab 4 test these flags.',
      },
    ],
  };

  /* ================= Lab 3 – the program counter ================= */
  const PCL = ['QA', 'QB', 'QC', 'QD'];
  const CNT = ['74161', '74163'];
  /** The two cascaded counters {lo, hi} – the low one counts on ENP = ENT = 1, the high one is enabled by RCO. */
  function pcPair(q) {
    const cs = ics(q, ...CNT);
    for (const lo of cs) for (const h of cs) if (lo !== h && q.n(h, 'ENT') === q.n(lo, 'RCO') && q.n(lo, 'RCO') != null) return { lo, hi: h };
    return cs.length ? { cs } : null;
  }
  /** Bus registers (X and Y): 4076s whose inputs and outputs are both on the four bus lines. */
  const busRegs = (q, bus) => ics(q, '4076').filter((u) => same(nodes(q, u, D4), bus) && same(nodes(q, u, R4), bus));
  /** Bus lines as the PC sees them: the data inputs A–D of the low counter. */
  const pcBus = (q, p) => nodes(q, p.lo, ['A', 'B', 'C', 'D']);
  const enabled = (q, u) => !hi(q, q.n(u, 'M')) && !hi(q, q.n(u, 'N'));
  const pcVal = (q, p) => val(q, nodes(q, p.lo, PCL)) | (val(q, nodes(q, p.hi, PCL)) << 4);
  const pcLab = {
    id: 'cpu6', theme: 'cpu', level: L3, title: 'Lab 3–4 – The program counter and the X/Y registers',
    summary: 'Build the 8-bit program counter of two 74HC161 counters, put one nibble at a time on the 4-bit bus with a 74HC257 multiplexer and load it from the bus. Then add the X and Y registers of lab 4 and execute a jump to an 8-bit address by hand.',
    settings: DIGITAL,
    solution(c, w) {
      const K = kit(c, w);
      K.supply(-60, -40, '5V', 5, 'V1');
      K.bus(-60, -20);
      K.inp(-60, 10, 'clk', 'CLK'); K.inp(-60, 16, 'pclo', 'PCLO'); K.inp(-60, 20, 'pcho', 'PCHO'); K.inp(-60, 26, 'jmpl', 'JMPL'); K.inp(-60, 30, 'jmph', 'JMPH');
      const B = ['BUS0', 'BUS1', 'BUS2', 'BUS3'];
      [['pcl', 'U1', '5V', 'LDL', 0], ['pch', 'U2', 'RCO', 'LDH', 4]].forEach(([id, label, en, ld, o], j) => {
        const u = c('ic', 0, 30 * j, { id, label, props: { ic: '74161' } });
        const m = { VCC: '5V', GND: 'GND', CLK: 'CLK', '~CLR': '5V', '~LOAD': ld, ENP: en, ENT: en };
        if (!j) m.RCO = 'RCO';
        PCL.forEach((p, k) => { m[p] = 'PC' + (o + k); m['ABCD'[k]] = B[k]; });
        K.pins(u, m);
      });
      [0, 1, 2, 3, 4, 5, 6, 7].forEach((k) => K.led(26, -14 + 4 * k, 'PC' + k));
      const mx = c('ic', 80, 0, { id: 'mux', label: 'U3', props: { ic: '74257' } });
      K.pins(mx, { VCC: '5V', GND: 'GND', S: 'PCHO', '~OE': 'PCOE', '1A': 'PC0', '2A': 'PC1', '3A': 'PC2', '4A': 'PC3', '1B': 'PC4', '2B': 'PC5', '3B': 'PC6', '4B': 'PC7', '1Y': 'BUS0', '2Y': 'BUS1', '3Y': 'BUS2', '4Y': 'BUS3' });
      // ~OE = AND(NOT PCLO, NOT PCHO); ~LOAD = NOT JMPx – NAND gates as inverters
      const nd = c('ic', 80, 40, { id: 'nand', label: 'U4', props: { ic: '7400' } });
      K.pins(nd, { VCC: '5V', GND: 'GND', '1A': 'PCLO', '1B': 'PCLO', '1Y': 'NLO', '2A': 'PCHO', '2B': 'PCHO', '2Y': 'NHO', '3A': 'JMPL', '3B': 'JMPL', '3Y': 'LDL', '4A': 'JMPH', '4B': 'JMPH', '4Y': 'LDH' });
      const an = c('ic', 80, 70, { id: 'and', label: 'U5', props: { ic: '7408' } });
      K.pins(an, { VCC: '5V', GND: 'GND', '1A': 'NLO', '1B': 'NHO', '1Y': 'PCOE', '2A': 'GND', '2B': 'GND', '3A': 'GND', '3B': 'GND', '4A': 'GND', '4B': 'GND' });
      // lab 4: X and Y registers on the bus; ~XI/~YI load them, ~XO/~YO put them on the bus (active low)
      K.inp(-60, 36, 'xi', '~XI', true); K.inp(-60, 40, 'xo', '~XO', true); K.inp(-60, 46, 'yi', '~YI', true); K.inp(-60, 50, 'yo', '~YO', true);
      K.reg(0, 70, 'xreg', 'X', B, B, { G1: '~XI', M: '~XO' });
      K.reg(40, 70, 'yreg', 'Y', B, B, { G1: '~YI', M: '~YO' });
    },
    steps: [
      {
        title: '2.1 – An 8-bit counter',
        text: 'Place two [[ic:74161]] (74HC161) counters. Both CLK pins go to the clock (a logic input <b>CLK</b> = PC++). The low nibble counts when <b>ENP</b> and <b>ENT</b> are high; its ripple carry <b>RCO</b> drives ENP and ENT of the high nibble. ~CLR and ~LOAD high (they are pulled up if left open). Eight LEDs on QA–QD of both. Clock past 15.',
        hint: 'RCO is high while the low nibble is at 1111, so the high nibble counts on the same clock edge that takes the low nibble from 1111 to 0000.',
        act: pulses(18),
        actTime: 4e-4,
        check(q, mem) {
          const p = pcPair(q);
          if (!p) return false;
          if (p.cs) return p.cs.length < 2 ? 'Place a second counter for the high nibble.' : 'Connect RCO of the low counter to ENT (and ENP) of the high counter.';
          const pw = power(q, p.lo) || power(q, p.hi);
          if (pw) return pw;
          if (q.n(p.lo, 'CLK') !== q.n(p.hi, 'CLK') || q.n(p.lo, 'CLK') == null) return 'Connect both CLK pins to the same clock.';
          if (!hi(q, q.n(p.lo, 'ENP')) || !hi(q, q.n(p.lo, 'ENT'))) return 'ENP and ENT of the low counter must be high.';
          if (q.n(p.hi, 'ENP') !== q.n(p.lo, 'RCO') && !hi(q, q.n(p.hi, 'ENP'))) return 'ENP of the high counter must be high, or on RCO too.';
          if ([...nodes(q, p.lo, PCL), ...nodes(q, p.hi, PCL)].some((n) => !hasLed(q, n))) return 'Put an LED with a series resistor on each of the eight outputs.';
          const v = pcVal(q, p), edge = rose(q, mem, 'c', q.n(p.lo, 'CLK'));
          if (afterRise(mem, 'c', edge) && mem.v != null) {
            if (v !== ((mem.v + 1) & 255)) return `The counter went from ${mem.v} to ${v} – it should count one step per clock.`;
            if ((mem.v & 15) === 15) mem.carry = 1;
          }
          if (!edge) mem.v = v;
          return !!mem.carry || `Clock the counter past 15 (now at ${v}: ${bin(v >> 4)} ${bin(v)}).`;
        },
        ok: 'When the low nibble goes from 1111 to 0000, the high nibble\'s LSB becomes 1 (Task 2.4.2). Eight bits count from 0 to 255 – it takes 255 clock pulses to get there (Task 2.4.1).',
      },
      {
        title: '2.2 – One nibble at a time onto the bus',
        text: 'The bus is only 4 bits wide. Place a [[ic:74257]] (74HC257): the low nibble goes to 1A–4A (1I0–4I0), the high nibble to 1B–4B (1I1–4I1) and the outputs to the bus. <b>S</b> = <b>PCHO</b>. The outputs may only be enabled while PCLO or PCHO is 1: build ~OE = NOT PCLO AND NOT PCHO with a [[ic:7400]] (NAND gates with both inputs together are inverters) and a [[ic:7408]]. The bus has the switches, pull-downs and LEDs as before – keep the switches off. Try PCLO = 1, then PCHO = 1.',
        hint: 'PCLO and PCHO are logic inputs. Never set both to 1.',
        act: [set('pclo', 1), set('pclo', 0), set('pcho', 1), set('pcho', 0)],
        check(q, mem) {
          const p = pcPair(q), mx = ics(q, '74257')[0];
          if (!mx || !p || p.cs) return false;
          const pw = power(q, mx) || powerAll(q, ics(q, ...NAND, ...AND));
          if (pw) return pw;
          if (!same(nodes(q, mx, ['1A', '2A', '3A', '4A']), nodes(q, p.lo, PCL))) return 'Connect the low nibble (QA–QD of the low counter) to 1A–4A.';
          if (!same(nodes(q, mx, ['1B', '2B', '3B', '4B']), nodes(q, p.hi, PCL))) return 'Connect the high nibble to 1B–4B.';
          const bus = nodes(q, mx, ['1Y', '2Y', '3Y', '4Y']);
          for (let k = 0; k < 4; k++) { const m = busLine(q, bus[k], k); if (m) return m; }
          if (closedSwitches(q, bus).length) return 'Switch off the bus switches – the PC is driving the bus now.';
          const lo = q.all('logicin').find((s) => /^PCLO$/i.test(s.props.name)), ho = q.all('logicin').find((s) => /^PCHO$/i.test(s.props.name));
          if (!lo || !ho) return 'Add two logic inputs named PCLO and PCHO.';
          if (q.n(mx, 'S') !== q.n(ho, 0)) return 'Connect PCHO to S (pin 1).';
          const l = lo.props.state, h = ho.props.state, z = hi(q, q.n(mx, '~OE'));
          if (l && h) return 'Only one of PCLO and PCHO at a time!';
          if (z !== (!l && !h)) return `~OE should be ${!l && !h ? 1 : 0} when PCLO = ${l ? 1 : 0} and PCHO = ${h ? 1 : 0}.`;
          const v = val(q, bus), want = l ? val(q, nodes(q, p.lo, PCL)) : h ? val(q, nodes(q, p.hi, PCL)) : 0;
          if (v !== want) return `The bus shows ${bin(v)} but should show ${bin(want)}.`;
          mem[l ? 'l' : h ? 'h' : 'z'] = 1;
          return !!(mem.l && mem.h && mem.z) || 'Set PCLO = 1 (low nibble), then PCHO = 1 (high nibble), and both 0.';
        },
        ok: 'The MUX and gates form the PC\'s bus buffer: PCLO puts the low nibble on the bus and PCHO the high nibble – the MAR latches them as MARLIN and MARHIN.',
      },
      {
        title: '2.3 – Load the PC: a jump',
        text: 'Connect the bus to the data inputs A–D of both counters. ~LOAD of the low counter = NOT <b>JMPL</b> and of the high counter = NOT <b>JMPH</b> (two more NAND inverters). To jump: set an address nibble on the bus switches, set JMPL = 1, give a clock pulse and set JMPL = 0 – then the same for the high nibble with JMPH.',
        hint: 'The 74HC161 loads on the clock edge while ~LOAD is low; loading takes priority over counting.',
        act: [closeN(BS, 0b0101), set('jmpl', 1), ...pulse(), set('jmpl', 0), closeN(BS, 0b1010), set('jmph', 1), ...pulse(), set('jmph', 0), closeN(BS, 0)],
        check(q, mem) {
          const p = pcPair(q);
          if (!p || p.cs) return false;
          const bus = q.all('switch').map((s) => [q.n(s, 0), q.n(s, 1)]).flat();
          for (const u of [p.lo, p.hi]) {
            const D = nodes(q, u, ['A', 'B', 'C', 'D']);
            if (D.some((n) => n == null || !bus.includes(n))) return 'Connect bus lines 0–3 to A–D of both counters.';
          }
          const ldl = q.n(p.lo, '~LOAD'), ldh = q.n(p.hi, '~LOAD'), gs = gates(q, ...NAND, ...NOR);
          if (!gs.some((g) => g.y === ldl) || !gs.some((g) => g.y === ldh) || ldl === ldh) return 'Drive ~LOAD of each counter from its own inverter (JMPL for the low, JMPH for the high nibble).';
          const D = nodes(q, p.lo, ['A', 'B', 'C', 'D']), edge = rose(q, mem, 'c', q.n(p.lo, 'CLK'));
          if (afterRise(mem, 'c', edge) && mem.at) {
            const a = mem.at;
            if (a.ll) { if (val(q, nodes(q, p.lo, PCL)) !== a.b) return `JMPL was 1, so the low nibble should have loaded ${bin(a.b)}.`; mem.low = 1; }
            if (a.lh) { if (val(q, nodes(q, p.hi, PCL)) !== a.b) return `JMPH was 1, so the high nibble should have loaded ${bin(a.b)}.`; mem.high = 1; }
          }
          if (edge) mem.at = { ll: !hi(q, ldl), lh: !hi(q, ldh), b: val(q, D) };
          if (mem.low && mem.high) return true;
          return `Load the ${mem.low ? 'high' : 'low'} nibble from the bus.`;
        },
        ok: 'The PC now holds the address you put on the bus – the next instruction is fetched from there. That is how JMP works; BREQ and BRNEQ do the same, but only when the Z flag says so.',
      },
      {
        title: 'Lab 4, 3 – The X and Y registers',
        text: 'A jump address has 8 bits, but the RAM is only 4 bits wide: one memory read gives half an address (Task 3.1). Add two [[ic:4076]] registers, <b>X</b> (low nibble) and <b>Y</b> (high nibble), with D1–D4 <i>and</i> Q1–Q4 on the bus. Each gets its own active-low logic inputs: <b>~XI</b> → G1 and <b>~XO</b> → M of X, <b>~YI</b> and <b>~YO</b> likewise for Y (start with all four at 1). G2, N and CLR to ground, CLK on the clock. Load a nibble from the bus switches into X (~XI = 0, clock, ~XI = 1), then another into Y.',
        hint: 'In the CPU this is what ADDRLOW (RAM OUT, XI) and ADDRHIGH (RAM OUT, YI) do. The PC counts on the same clock here – that does not matter, the jump overwrites it.',
        act: [closeN(BS, 0b0011), set('xi', 0), ...pulse(), set('xi', 1), closeN(BS, 0b1001), set('yi', 0), ...pulse(), set('yi', 1), closeN(BS, 0)],
        check(q, mem) {
          const p = pcPair(q);
          if (!p || p.cs) return false;
          const bus = pcBus(q, p), rs = busRegs(q, bus);
          if (rs.length < 2) return ics(q, '4076').length ? 'Connect D1–D4 and Q1–Q4 of both X and Y to bus lines 0–3 (the lines on A–D of the counters).' : false;
          const pw = powerAll(q, rs);
          if (pw) return pw;
          for (const u of rs) {
            if (!driven(q, q.n(u, 'G1')) || !driven(q, q.n(u, 'M'))) return `Drive G1 and M of ${u.label || 'each register'} with logic inputs (~XI/~XO, ~YI/~YO).`;
            for (const p2 of ['G2', 'N', 'CLR']) if (hi(q, q.n(u, p2))) return `${p2} of ${u.label || 'the register'} must be low.`;
          }
          if (new Set(rs.flatMap((u) => [q.n(u, 'G1'), q.n(u, 'M')])).size < 4) return 'X and Y need four separate control signals.';
          if (rs.filter((u) => enabled(q, u)).length > 1) return 'Both registers drive the bus – bus contention! Keep ~XO and ~YO at 1.';
          const edge = rs.map((u) => rose(q, mem, 'c' + u.id, q.n(u, 'CLK')));
          rs.forEach((u, i) => {
            if (afterRise(mem, 'c' + u.id, edge[i]) && mem['at' + u.id]) {
              const a = mem['at' + u.id];
              if (a.load) mem['ok' + u.id] = stored(q, u) === a.b ? 1 : 0;
            }
            if (edge[i]) mem['at' + u.id] = { load: !hi(q, q.n(u, 'G1')) && !hi(q, q.n(u, 'G2')), b: val(q, bus) };
          });
          const done = rs.filter((u) => mem['ok' + u.id]).length;
          return done >= 2 || `Load a nibble from the bus into each register (${done} of 2).`;
        },
        ok: 'X holds the low and Y the high nibble of the jump address, so the whole address is assembled before it is loaded into the PC (Task 3.2).',
      },
      {
        title: 'Lab 4, 3 – JMP by hand',
        text: 'Execute the JMP micro-steps. Switch off the bus switches. <b>T3 XO, JMPL</b>: set ~XO = 0 and JMPL = 1, give a clock pulse, and set them back. <b>T4 YO, JMPH</b>: the same with ~YO and JMPH. The PC now holds the address Y X.',
        hint: 'Only one source may drive the bus: the switches must be off, and PCLO and PCHO at 0.',
        act: [set('xo', 0), set('jmpl', 1), ...pulse(), set('jmpl', 0), set('xo', 1), set('yo', 0), set('jmph', 1), ...pulse(), set('jmph', 0), set('yo', 1)],
        check(q, mem) {
          const p = pcPair(q);
          if (!p || p.cs) return false;
          const bus = pcBus(q, p), rs = busRegs(q, bus);
          if (rs.length < 2) return false;
          const on = rs.filter((u) => enabled(q, u));
          if (on.length > 1) return 'Both X and Y drive the bus – enable only one at a time.';
          if (on.length && closedSwitches(q, bus).length) return 'Switch off the bus switches – a register is driving the bus.';
          const ldl = q.n(p.lo, '~LOAD'), ldh = q.n(p.hi, '~LOAD'), edge = rose(q, mem, 'c', q.n(p.lo, 'CLK'));
          if (afterRise(mem, 'c', edge) && mem.at) {
            const a = mem.at;
            if (a.ll && a.src) { if (val(q, nodes(q, p.lo, PCL)) !== a.b) return `The low nibble should have loaded ${bin(a.b)} from ${a.src}.`; mem.low = a.src; }
            if (a.lh && a.src) { if (val(q, nodes(q, p.hi, PCL)) !== a.b) return `The high nibble should have loaded ${bin(a.b)} from ${a.src}.`; mem.high = a.src; }
          }
          if (edge) mem.at = { ll: !hi(q, ldl), lh: !hi(q, ldh), b: val(q, bus), src: on.length === 1 ? on[0].label || 'a register' : null };
          if (mem.low && mem.high && mem.low !== mem.high) return true;
          if (mem.low && mem.high) return 'Load the low nibble from one register and the high nibble from the other.';
          return `Load the ${mem.low ? 'high' : 'low'} nibble of the PC from ${mem.low ? 'Y (~YO = 0, JMPH = 1)' : 'X (~XO = 0, JMPL = 1)'} with a clock pulse.`;
        },
        ok: 'The PC now points at address Y X: the jump is done in two clock cycles, exactly as the JMP row of the micro-instruction table (T3 XO JMPL, T4 YO JMPH). BREQ and BRNEQ use the same two steps, gated by the Z flag in the PC input logic.',
      },
    ],
  };

  /* ================= Lab 3 (part 2) and lab 4 – the control unit ================= */
  /** T-state sequencer: a counter clocked by the inverted clock and a 74138 on its outputs. */
  function sequencer(q) {
    const cnt = ics(q, ...CNT).find((u) => schmitts(q).concat(gates(q, ...NAND, ...NOR).map((g) => ({ y: g.y }))).some((g) => g.y === q.n(u, 'CLK')));
    if (!cnt) return null;
    const dec = ics(q, '74138').find((d) => same(nodes(q, d, ['A', 'B', 'C']), nodes(q, cnt, ['QA', 'QB', 'QC'])));
    return { cnt, dec };
  }
  /** Active T-state (0–7) from the step decoder, or -1. */
  const tState = (q, dec) => { const lows = [0, 1, 2, 3, 4, 5, 6, 7].filter((k) => !hi(q, q.n(dec, '~Y' + k))); return lows.length === 1 ? lows[0] : -1; };
  const cuLab = {
    id: 'cpu7', theme: 'cpu', level: L3, title: 'Lab 3–4 – The control unit',
    summary: 'Build the heart of the control unit: an inverted clock drives a T-state counter, a decoder turns it into step lines T0–T6, the instruction register loads at T2, and hardwired logic generates the control signals RAM OUT and A IN for the instruction LDIA.',
    settings: DIGITAL,
    solution(c, w) {
      const K = kit(c, w);
      K.supply(-60, -40, '5V', 5, 'V1');
      K.bus(-60, -20);
      K.inp(-60, 10, 'clk', 'CLK');
      const inv = c('ic', -10, 30, { id: 'inv', label: 'U1', props: { ic: '7414' } });
      K.pins(inv, { VCC: '5V', GND: 'GND', '1A': 'CLK', '1Y': '~CLK', '2A': 'GND', '3A': 'GND', '4A': 'GND', '5A': 'GND', '6A': 'GND' });
      const cnt = c('ic', 30, 30, { id: 'tcnt', label: 'U2', props: { ic: '74163' } });
      K.pins(cnt, { VCC: '5V', GND: 'GND', CLK: '~CLK', '~CLR': 'T6', '~LOAD': '5V', ENP: '5V', ENT: '5V', A: 'GND', B: 'GND', C: 'GND', D: 'GND', QA: 'TA', QB: 'TB', QC: 'TC' });
      const sd = c('ic', 70, 30, { id: 'sdec', label: 'U3', props: { ic: '74138' } });
      const m = { VCC: '5V', GND: 'GND', A: 'TA', B: 'TB', C: 'TC', G1: '5V', '~G2A': 'GND', '~G2B': 'GND' };
      for (let k = 0; k < 7; k++) m['~Y' + k] = 'T' + k;
      K.pins(sd, m);
      K.reg(30, -20, 'ir', 'IR', ['BUS0', 'BUS1', 'BUS2', 'BUS3'], ['I0', 'I1', 'I2', 'I3'], { G1: 'T2' });
      const id = c('ic', 70, -20, { id: 'idec', label: 'U5', props: { ic: '74138' } });
      K.pins(id, { VCC: '5V', GND: 'GND', A: 'I0', B: 'I1', C: 'I2', G1: '5V', '~G2A': 'I3', '~G2B': 'GND', '~Y0': 'NOOP', '~Y1': 'LDIA' });
      // logic matrix (active-low inputs): RAMOUT = NAND(T2, OR(T5, LDIA)); AIN = NOR(T5, LDIA)
      const or = c('ic', 120, -20, { id: 'or', label: 'U6', props: { ic: '7432' } });
      K.pins(or, { VCC: '5V', GND: 'GND', '1A': 'T5', '1B': 'LDIA', '1Y': 'T5LDIA', '2A': 'GND', '2B': 'GND', '3A': 'GND', '3B': 'GND', '4A': 'GND', '4B': 'GND' });
      const nd = c('ic', 120, 10, { id: 'nd', label: 'U7', props: { ic: '7400' } });
      K.pins(nd, { VCC: '5V', GND: 'GND', '1A': 'T2', '1B': 'T5LDIA', '1Y': 'RO', '2A': 'GND', '2B': 'GND', '3A': 'GND', '3B': 'GND', '4A': 'GND', '4B': 'GND' });
      const nr = c('ic', 120, 40, { id: 'nr', label: 'U8', props: { ic: '7402' } });
      K.pins(nr, { VCC: '5V', GND: 'GND', '1A': 'T5', '1B': 'LDIA', '1Y': 'AI', '2A': 'GND', '2B': 'GND', '3A': 'GND', '3B': 'GND', '4A': 'GND', '4B': 'GND' });
      K.out(150, 0, 'RO', 'RAMOUT'); K.out(150, 4, 'AI', 'AIN');
    },
    steps: [
      {
        title: 'Lab 4, 4 – Inverted clock and T-state counter',
        text: 'The control unit must set up its signals <i>before</i> the rising clock edge that latches the data. Invert the clock (a logic input <b>CLK</b>) with a [[ic:7414]] and clock a [[ic:74163]] counter with the inverted signal: the T-state then advances on the <b>falling</b> edge of CLK. ENP, ENT and ~LOAD high. Give some clock pulses.',
        hint: 'The 74HC163 is pin-compatible with the CD40163B of the lab.',
        act: pulses(4),
        check(q, mem) {
          const s = sequencer(q);
          if (!s) return ics(q, ...CNT).length ? 'Clock the counter from the inverter output (the inverted clock).' : false;
          const pw = power(q, s.cnt) || powerAll(q, ics(q, '7414'));
          if (pw) return pw;
          if (!hi(q, q.n(s.cnt, 'ENP')) || !hi(q, q.n(s.cnt, 'ENT'))) return 'ENP and ENT must be high.';
          const g = schmitts(q).find((x) => x.y === q.n(s.cnt, 'CLK'));
          if (!g || !driven(q, g.a)) return 'Drive the inverter input from the clock (a logic input CLK).';
          const v = val(q, nodes(q, s.cnt, PCL)), f = fell(q, mem, 'c', g.a), recent = f || mem.fp;
          mem.fp = f;
          if (mem.v != null && v !== mem.v) {
            if (!recent) return 'The counter changed on a rising clock edge – it should change on the falling edge.';
            mem.n = (mem.n || 0) + 1;
          }
          mem.v = v;
          return mem.n >= 3 || `Give some clock pulses (${mem.n || 0} of 3 steps).`;
        },
        ok: 'The T-state changes on the falling edge, half a clock period before the rising edge where the registers latch – so the control signals are stable in time (Lab 4, Task 4.1).',
      },
      {
        title: 'Lab 4, 4 – Step lines T0–T6',
        text: 'Decode QA–QC of the counter with a [[ic:74138]] (enabled): ~Y0–~Y6 are the step lines T0–T6, active low. The longest instruction ends with a CLR step at T6: connect ~Y6 to the counter\'s <b>~CLR</b>, so the next falling edge starts over at T0. Clock through a whole cycle.',
        hint: 'The 74HC163 clears synchronously – on the next clock edge – so T6 lasts one whole clock period. (The 74HC161 would clear at once and skip T6.)',
        act: pulses(8),
        check(q, mem) {
          const s = sequencer(q);
          if (!s || !s.dec) return s ? 'Connect QA, QB and QC of the counter to A, B and C of a 74138.' : false;
          const pw = power(q, s.dec);
          if (pw) return pw;
          if (!hi(q, q.n(s.dec, 'G1')) || hi(q, q.n(s.dec, '~G2A')) || hi(q, q.n(s.dec, '~G2B'))) return 'Enable the decoder: G1 high, ~G2A and ~G2B low.';
          if (q.n(s.cnt, '~CLR') !== q.n(s.dec, '~Y6')) return 'Connect ~Y6 (T6) to ~CLR of the counter.';
          const t = tState(q, s.dec);
          if (t < 0) return false;
          if (t === 7) return 'The counter reached T7 – ~Y6 should have cleared it.';
          if (mem.t != null && t !== mem.t) { if (t !== (mem.t + 1) % 7) return `T${mem.t} was followed by T${t}.`; if (mem.t === 6) mem.wrap = 1; }
          mem.t = t; (mem.seen = mem.seen || {})[t] = 1;
          const n = Object.keys(mem.seen).length;
          return !!(mem.wrap && n === 7) || `Clock through T0–T6 and back to T0 (${n} of 7 steps seen).`;
        },
        ok: 'T0 → T1 → … → T6 → T0: the sequencer. Every instruction starts with the same fetch steps T0–T2.',
      },
      {
        title: 'Lab 3, 3 – The instruction register',
        text: 'Add a [[ic:4076]] as the instruction register <b>IR</b>: D1–D4 from the bus (switches with pull-downs and LEDs), CLK on the clock, M, N, G2 and CLR to ground. It may only load at T2 (RAM OUT, IR IN): connect <b>G1</b> to T2 (~Y2 of the step decoder) – G1 is low only during T2. Set opcode 0001 (LDIA) on the bus switches and clock through a cycle; then change the switches and check that the IR keeps its value outside T2.',
        hint: 'With a 4-bit instruction register there are 2⁴ = 16 different instructions.',
        act: [closeN(BS, 0b0001), ...pulses(7), closeN(BS, 0b0011), ...pulses(2), closeN(BS, 0b0001)],
        check(q, mem) {
          const s = sequencer(q);
          if (!s || !s.dec) return false;
          const T2 = q.n(s.dec, '~Y2');
          const ir = ics(q, '4076').find((u) => q.n(u, 'G1') === T2 || q.n(u, 'G2') === T2);
          if (!ir) return ics(q, '4076').length ? 'Connect G1 of the IR to T2 (~Y2).' : false;
          const pw = power(q, ir);
          if (pw) return pw;
          const D = nodes(q, ir, D4);
          for (let k = 0; k < 4; k++) { const m = busLine(q, D[k], k); if (m) return m; }
          for (const p of ['M', 'N', 'CLR']) if (hi(q, q.n(ir, p))) return `${p} of the IR must be low.`;
          const v = stored(q, ir), edge = rose(q, mem, 'c', q.n(ir, 'CLK'));
          if (afterRise(mem, 'c', edge) && mem.at) {
            const a = mem.at;
            if (a.t === 2) { if (v !== a.b) return `At T2 the IR should load ${bin(a.b)} from the bus.`; mem.loaded = 1; }
            else if (mem.loaded && v !== a.b) mem.held = 1;
          }
          if (edge) mem.at = { t: tState(q, s.dec), b: val(q, D) };
          if (mem.loaded && mem.held) return true;
          return mem.loaded ? 'Now change the bus switches and clock outside T2: the IR must keep its value.' : 'Set 0001 on the bus and clock through T2.';
        },
        ok: 'The IR is the fetch part of the cycle: at T0/T1 the PC is copied to the MAR, at T2 the RAM puts the instruction on the bus and the IR stores it (Lab 3, Task 4.2: steps 1 and 2 are the fetch).',
      },
      {
        title: 'Lab 3, 4.3 – The instruction decoder',
        text: 'Decode the opcode with another [[ic:74138]]: A, B, C from IR outputs Q1–Q3 and <b>~G2A</b> from Q4 (so only opcodes 0xxx are decoded), G1 high, ~G2B low. ~Y1 is the wire <b>LDIA</b> (opcode 0001), active low.',
        hint: 'Only one instruction wire is "hot" at a time.',
        check(q) {
          const ir = ics(q, '4076').find((u) => ics(q, '74138').some((d) => same(nodes(q, d, ['A', 'B', 'C']), nodes(q, u, ['Q1', 'Q2', 'Q3']))));
          if (!ir) return false;
          const d = ics(q, '74138').find((x) => same(nodes(q, x, ['A', 'B', 'C']), nodes(q, ir, ['Q1', 'Q2', 'Q3'])));
          const pw = power(q, d);
          if (pw) return pw;
          const q4 = q.n(ir, 'Q4');
          if (q.n(d, '~G2A') !== q4 && q.n(d, '~G2B') !== q4) return 'Connect IR output Q4 to ~G2A, so opcodes 1xxx are not decoded.';
          if (!hi(q, q.n(d, 'G1'))) return 'G1 must be high.';
          const op = stored(q, ir), y1 = hi(q, q.n(d, '~Y1'));
          return y1 === (op !== 1) || 'The LDIA line (~Y1) should be low exactly when the IR holds 0001.';
        },
        ok: 'The decoder is the "categorizer" of the hardwired control unit; the step decoder is the "sequencer".',
      },
      {
        title: 'Lab 3, 4.3.1 – The logic matrix: RAM OUT and A IN',
        text: 'LDIA (0001) runs T3 PCHO MARHIN, T4 PCLO MARLIN, <b>T5 RAM OUT, A IN, PC++</b> after the fetch (T2 RAM OUT, IR IN, PC++). Build the two control signals with gates and show them on logic outputs [[logicout]] named <b>RAMOUT</b> and <b>AIN</b>:<br>RAMOUT = T2 OR (T5 AND LDIA)<br>AIN = T5 AND LDIA<br>Remember that T2, T5 and LDIA are active low. Clock through an LDIA cycle; then set 0000 (NOOP) on the bus and clock through another.',
        hint: 'With active-low inputs: AIN = NOR(~T5, ~LDIA) (a [[ic:7402]]) and RAMOUT = NAND(~T2, OR(~T5, ~LDIA)) (a [[ic:7432]] and a [[ic:7400]]).',
        act: [...pulses(7), closeN(BS, 0), ...pulses(9)],
        testTime: 0.02,
        check(q, mem) {
          const s = sequencer(q), ro = q.named('logicout', 'RAMOUT'), ai = q.named('logicout', 'AIN');
          if (!ro || !ai) return ro || ai ? 'Name the two logic outputs RAMOUT and AIN.' : false;
          if (!s || !s.dec) return 'The T-state sequencer is needed.';
          const T2 = q.n(s.dec, '~Y2'), ir = ics(q, '4076').find((u) => q.n(u, 'G1') === T2 || q.n(u, 'G2') === T2);
          if (!ir) return 'The instruction register is needed.';
          const t = tState(q, s.dec), op = stored(q, ir);
          if (t < 0 || (op !== 0 && op !== 1)) return op > 1 ? 'Load LDIA (0001) or NOOP (0000) into the IR.' : false;
          const r = hi(q, q.n(ro, 0)), a = hi(q, q.n(ai, 0));
          const wr = t === 2 || (t === 5 && op === 1), wa = t === 5 && op === 1;
          const name = op ? 'LDIA' : 'NOOP';
          if (r !== wr) return `During T${t} of ${name}, RAMOUT should be ${wr ? 1 : 0}.`;
          if (a !== wa) return `During T${t} of ${name}, AIN should be ${wa ? 1 : 0}.`;
          (mem[name] = mem[name] || {})[t] = 1;
          const n1 = Object.keys(mem.LDIA || {}).length, n0 = Object.keys(mem.NOOP || {}).length;
          return (n1 === 7 && n0 === 7) || `Clock through a whole cycle of LDIA (${n1} of 7 steps checked) and NOOP (${n0} of 7).`;
        },
        ok: 'This is a hardwired control unit: every control signal is its own web of gates over the step and instruction lines. In lab 4 the matrix is replaced by microcode in EEPROMs: the opcode (A3–A6) and the T-state (A0–A2) form an address, and each data bit of the stored word is one control signal – changing an instruction then means reprogramming, not rewiring.',
      },
    ],
  };

  /* ================= Lab 4 – the microcoded control unit ================= */
  const nameOf = (s) => String(s || '').trim().toUpperCase();
  /** Inverters (74HC14/04 gates, or NAND/NOR gates with both inputs together) as {a, y}. */
  const inverters = (q) => [...ics(q, '7414', '7404').flatMap((u) => [1, 2, 3, 4, 5, 6].map((k) => ({ a: q.n(u, k + 'A'), y: q.n(u, k + 'Y') }))),
    ...gates(q, ...NAND, ...NOR).filter((g) => g.a === g.b).map((g) => ({ a: g.a, y: g.y }))].filter((g) => g.a != null && g.y != null && g.a !== g.y);
  const inverted = (q, from, to) => from != null && to != null && inverters(q).some((g) => g.a === from && g.y === to);
  /** The T-state counter (clocked by an inverter) and the instruction register (a 4076 that is not on the bus' outputs). */
  function cuParts(q) {
    const cnt = ics(q, ...CNT).find((u) => inverters(q).some((g) => g.y === q.n(u, 'CLK')));
    const ir = ics(q, '4076')[0];
    return { cnt, ir };
  }
  /** Control signals: logic outputs on EEPROM data pins, as NAME → {e, k, node}. */
  function signals(q) {
    const out = {};
    for (const lo of q.all('logicout')) {
      const n = q.n(lo, 0);
      for (const e of q.all('eeprom')) for (let k = 0; k < 8; k++) if (n != null && q.n(e, 'IO' + k) === n) out[nameOf(lo.props.name)] = { e, k, node: n };
    }
    return out;
  }
  const FETCH = [['PCHO', 'MARHIN'], ['PCLO', 'MARLIN'], ['RAMOUT', 'IRIN', 'PC++']];
  const LD = (reg) => [...FETCH, ['PCHO', 'MARHIN'], ['PCLO', 'MARLIN'], ['RAMOUT', reg, 'PC++'], ['CLR']];
  const MICRO = { 0: [...FETCH, ['CLR']], 1: LD('AIN'), 2: LD('BIN') };
  const SIG1 = ['PCHO', 'PCLO', 'MARHIN', 'MARLIN', 'RAMOUT', 'IRIN', 'PC++', 'CLR'], SIG2 = ['AIN', 'BIN'];
  const OPN = { 0: 'NOOP', 1: 'LDIA', 2: 'LDIB' };
  /** Compare the programmed bits with the table for (opcode, T) pairs: a message, or null. */
  function microCheck(q, sig, names, cells) {
    const parsed = new Map();
    const data = (e) => { if (!parsed.has(e)) parsed.set(e, EL.eepromParse(e.props.code)); return parsed.get(e); };
    for (const nm of names) { const r = data(sig[nm].e); if (r.error) return `${sig[nm].e.label || 'EEPROM'}: ${r.error}`; }
    for (const [op, t, want] of cells) {
      for (const nm of names) {
        const { e, k } = sig[nm], on = !!((data(e).data[(op << 3) | t] >> k) & 1), w = want.includes(nm);
        if (on !== w) return `${OPN[op] || bin(op)} (${bin(op)}) at T${t}: ${nm} should be ${w ? 1 : 0}${w ? '' : ` – only ${want.join(', ')}`}.`;
      }
    }
    return null;
  }
  const missing = (sig, names) => names.filter((n) => !sig[n]);
  const E1 = `bits PCHO PCLO MARHIN MARLIN RAMOUT IRIN PC++ CLR
# fetch cycle – the same for every opcode
* T0 : PCHO MARHIN
* T1 : PCLO MARLIN
* T2 : RAMOUT IRIN PC++
* T3 : CLR             # unknown opcodes end here
0000 T3 : CLR          # NOOP
0001 T3 : PCHO MARHIN  # LDIA
0001 T4 : PCLO MARLIN
0001 T5 : RAMOUT PC++
0001 T6 : CLR
0010 T3 : PCHO MARHIN  # LDIB
0010 T4 : PCLO MARLIN
0010 T5 : RAMOUT PC++
0010 T6 : CLR
`;
  const E2 = `bits AIN BIN
0001 T5 : AIN
0010 T5 : BIN
`;
  /** The circuit from lab 3: bus, clock, inverted clock, T-state counter and IR. final: CLR and IR IN connected. */
  function cuBase(c, w, final) {
    const K = kit(c, w);
    K.supply(-60, -40, '5V', 5, 'V1');
    K.bus(-60, -20);
    K.inp(-60, 10, 'clk', 'CLK');
    const inv = c('ic', -10, 40, { id: 'inv', label: 'U1', props: { ic: '7414' } });
    K.pins(inv, { VCC: '5V', GND: 'GND', '1A': 'CLK', '1Y': '~CLK', '2A': final ? 'CLR' : 'GND', '3A': final ? 'IRIN' : 'GND', '4A': 'GND', '5A': 'GND', '6A': 'GND' });
    if (final) { K.stub(inv, '2Y', 'NCLR'); K.stub(inv, '3Y', 'NIRIN'); }
    const cnt = c('ic', 30, 40, { id: 'tcnt', label: 'U2', props: { ic: '74163' } });
    K.pins(cnt, { VCC: '5V', GND: 'GND', CLK: '~CLK', '~CLR': final ? 'NCLR' : '5V', '~LOAD': '5V', ENP: '5V', ENT: '5V', A: 'GND', B: 'GND', C: 'GND', D: 'GND', QA: 'TA', QB: 'TB', QC: 'TC' });
    ['TA', 'TB', 'TC'].forEach((n, k) => K.led(60, 34 + 4 * k, n, 'green'));
    K.reg(30, -20, 'ir', 'IR', ['BUS0', 'BUS1', 'BUS2', 'BUS3'], ['I0', 'I1', 'I2', 'I3'], { G1: final ? 'NIRIN' : 'GND' });
    ['I0', 'I1', 'I2', 'I3'].forEach((n, k) => K.led(60, -40 + 4 * k, n));
    return K;
  }
  /** EEPROM with the control-unit address wiring: A0–A2 = T-state, A3–A6 = opcode, the rest grounded. */
  function cuEeprom(c, K, x, id, label, codeText, outs) {
    const e = c('eeprom', x, -10, { id, label, props: { code: codeText } });
    const m = { VCC: '5V', GND: 'GND', '~CE': 'GND', '~OE': 'GND', '~WE': '5V', A0: 'TA', A1: 'TB', A2: 'TC', A3: 'I0', A4: 'I1', A5: 'I2', A6: 'I3' };
    for (let k = 7; k < 13; k++) m['A' + k] = 'GND';
    for (let k = 0; k < 8; k++) m['IO' + k] = outs[k] || `${id}_IO${k}`;
    K.pins(e, m);
    outs.forEach((n, k) => K.out(x + 30, -30 + 4 * k, n));
    return e;
  }
  const microLab = {
    id: 'cpu8', theme: 'cpu', level: L3, title: 'Lab 4 – The microcoded control unit',
    summary: 'Replace the hardwired logic with microcode: the opcode and the T-state together address EEPROMs, and every data bit of the stored word is a control signal. Program the fetch cycle and the instructions NOOP, LDIA and LDIB, and run them.',
    settings: DIGITAL,
    start: (c, w) => { cuBase(c, w, false); },
    solution(c, w) {
      const K = cuBase(c, w, true);
      cuEeprom(c, K, 110, 'e1', 'EEPROM 1', E1, SIG1);
      cuEeprom(c, K, 180, 'e2', 'EEPROM 2', E2, SIG2);
    },
    steps: [
      {
        title: '4 – The EEPROM address',
        text: 'The T-state counter (clocked by the inverted clock) and the instruction register from lab 3 are ready. Place an [[eeprom]] (AT28C64B) and power it (VCC pin 28, GND pin 14). <b>A0–A2</b> come from the counter outputs QA–QC (the T-state) and <b>A3–A6</b> from the IR outputs Q1–Q4 (the opcode). Ground <b>A7–A12</b>, <b>~CE</b> and <b>~OE</b>; tie <b>~WE</b> to +5 V – the EEPROM is only read in the circuit.',
        hint: 'The address is opcode·8 + T-state: NOOP (0000) at T2 is 0 0000 0000 0010 on A12–A0 (Task 5.1.2).',
        check(q) {
          const e = q.all('eeprom')[0], { cnt, ir } = cuParts(q);
          if (!e) return false;
          if (!cnt || !ir) return 'The T-state counter and the instruction register are needed.';
          if (!q.gnd(e, 'GND')) return 'Ground the EEPROM: GND is pin 14.';
          if (!(q.v(q.n(e, 'VCC')) > 4.5)) return 'Power the EEPROM: VCC (pin 28) to +5 V.';
          if (!same(nodes(q, e, ['A0', 'A1', 'A2']), nodes(q, cnt, ['QA', 'QB', 'QC']))) return 'Connect the counter outputs QA, QB, QC to A0, A1, A2.';
          if (!same(nodes(q, e, ['A3', 'A4', 'A5', 'A6']), nodes(q, ir, R4))) return 'Connect the IR outputs Q1–Q4 to A3–A6.';
          for (let k = 7; k < 13; k++) if (!q.gnd(e, 'A' + k)) return `Ground A${k} – unused address pins must not float.`;
          if (!q.gnd(e, '~CE') || !q.gnd(e, '~OE')) return 'Ground ~CE and ~OE, so the EEPROM always drives its outputs.';
          if (!hi(q, q.n(e, '~WE'))) return 'Tie ~WE to +5 V, so the circuit can never write to the EEPROM.';
          return true;
        },
        ok: 'Together, the opcode and the T-state form an address – the instruction bits select the opcode and the T-state the execution phase (Task 4.2). Every address holds one micro-instruction.',
      },
      {
        title: '5 – Program the fetch cycle (EEPROM 1)',
        text: 'Connect eight logic outputs [[logicout]] to IO0–IO7 and name them after the control signals they carry: <b>PCHO, PCLO, MARHIN, MARLIN, RAMOUT, IRIN, PC++, CLR</b> (any order). Then select the EEPROM and write its <b>Contents</b>: first a <code>bits</code> line with the names in IO0…IO7 order, then the fetch cycle for every opcode:<br><code>* T0 : PCHO MARHIN</code><br><code>* T1 : PCLO MARLIN</code><br><code>* T2 : RAMOUT IRIN PC++</code>',
        hint: 'The Contents box explains the format. The bits line works like the comments above each EEPROM in the lab\'s Arduino sketch: it says which bit is which signal.',
        check(q) {
          if (!q.all('eeprom').length) return false;
          const sig = signals(q), miss = missing(sig, SIG1);
          if (miss.length) return `Connect logic outputs named ${miss.join(', ')} to EEPROM data pins.`;
          const cells = [];
          for (let op = 0; op < 16; op++) for (let t = 0; t < 3; t++) cells.push([op, t, FETCH[t]]);
          return microCheck(q, sig, SIG1, cells) || true;
        },
        ok: 'T0–T2 are the same for every instruction: PC → MAR (high, then low nibble), then the RAM puts the instruction on the bus, the IR stores it and the PC moves on.',
      },
      {
        title: '5.1 – NOOP, LDIA and LDIB (EEPROM 2)',
        text: 'The register-load signals do not fit in EEPROM 1: place a second EEPROM, wired to the same address lines, with logic outputs <b>AIN</b> and <b>BIN</b> on its data pins. Fill in the rest of the micro-instruction table:<br>NOOP 0000: T3 CLR<br>LDIA 0001: T3 PCHO MARHIN · T4 PCLO MARLIN · T5 RAMOUT AIN PC++ · T6 CLR<br>LDIB 0010: the same as LDIA, but BIN at T5 (the empty rows of the table)<br>Each EEPROM gets the rows of its own signals: <code>0001 T5 : RAMOUT PC++</code> in EEPROM 1 and <code>0001 T5 : AIN</code> in EEPROM 2.',
        hint: 'A <code>* T3 : CLR</code> line before the opcode rows ends every unknown instruction at T3 – a later line overrides it.',
        check(q) {
          if (q.all('eeprom').length < 2) return q.all('eeprom').length ? 'Place a second EEPROM for AIN and BIN.' : false;
          const sig = signals(q), miss = missing(sig, [...SIG1, ...SIG2]);
          if (miss.length) return `Connect logic outputs named ${miss.join(', ')} to EEPROM data pins.`;
          const e2 = q.all('eeprom').find((e) => e !== sig.PCHO.e);
          if (!e2 || !same(['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map((p) => q.n(e2, p)), ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map((p) => q.n(sig.PCHO.e, p)))) return 'Wire the second EEPROM\'s address pins exactly like the first one.';
          const cells = [];
          for (const op of [0, 1, 2]) MICRO[op].forEach((want, t) => { if (t >= 3) cells.push([op, t, want]); });
          return microCheck(q, sig, [...SIG1, ...SIG2], cells) || true;
        },
        ok: 'The control word is now 10 bits wide over two EEPROMs. In the lab, three EEPROMs give 24 bits, and 74HC138 decoders on some of them turn 3 bits into 8 mutually exclusive signals – more signals from fewer pins.',
      },
      {
        title: '6 – Close the loop and run',
        text: 'Two control signals act back on the control unit itself: <b>CLR</b> must clear the T-state counter (active low ~CLR – invert it with a spare 74HC14 gate), and <b>IRIN</b> must load the IR (G1 is an active-low enable – invert IRIN too). Then play RAM: set LDIB (0010) on the bus switches and clock through a whole instruction, then set NOOP (0000) and clock through another.',
        hint: 'The 74HC163 clears on the next clock edge, so the CLR step lasts one whole T-state – NOOP takes 4 T-states, LDIB 7.',
        act: [closeN(BS, 0b0010), ...pulses(7), closeN(BS, 0), ...pulses(5)],
        check(q, mem) {
          const { cnt, ir } = cuParts(q), sig = signals(q);
          if (!cnt || !ir || !sig.CLR || !sig.IRIN) return false;
          if (!inverted(q, sig.CLR.node, q.n(cnt, '~CLR'))) return 'Connect CLR through an inverter to ~CLR of the T-state counter.';
          if (!inverted(q, sig.IRIN.node, q.n(ir, 'G1')) && !inverted(q, sig.IRIN.node, q.n(ir, 'G2'))) return 'Connect IRIN through an inverter to G1 of the IR.';
          const t = val(q, nodes(q, cnt, ['QA', 'QB', 'QC']));
          if (t === 0 && mem.t > 0) {
            const op = stored(q, ir), want = op === 0 ? 3 : op === 1 || op === 2 ? 6 : null;
            if (want != null && mem.t !== want) return `${OPN[op]} ended after T${mem.t} – it should end with CLR at T${want}.`;
            if (want != null) (mem.done = mem.done || {})[op ? 'ld' : 'noop'] = 1;
          }
          mem.t = t;
          const d = mem.done || {};
          if (d.ld && d.noop) return true;
          return `Run ${d.ld ? '' : 'an LDIA or LDIB'}${!d.ld && !d.noop ? ' and ' : ''}${d.noop ? '' : 'a NOOP'} instruction through to its CLR step.`;
        },
        ok: 'The microcoded control unit runs: the IR loads at T2 because the EEPROM says IRIN, and each instruction ends when its own row says CLR. Changing what an instruction does now means reprogramming the EEPROMs, not rewiring – the advantage of microcode over hardwired logic.',
      },
    ],
  };

  EL.challengeList.push(clockLab, regLab, ramLab, aluLab, sregLab, pcLab, cuLab, microLab);
})(globalThis.EL = globalThis.EL || {});
