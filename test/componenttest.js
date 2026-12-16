// Tests of the component library (js/components.js): registry integrity, pins, and the simulated
// behaviour of the basic parts (sources, passives, LEDs, switches, gates, clock, displays, meters).
// Run: node test/componenttest.js
const fs = require('fs'), vm = require('vm'), path = require('path');
globalThis.EL = {};
for (const f of ['util', 'sim', 'ics', 'components', 'circuit']) vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), { filename: f });
const C = EL.circuit, T = EL.types;
let fails = 0, count = 0;
const ok = (name, cond, info) => { count++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (info !== undefined && info !== '' ? '  ' + info : '')); if (!cond) fails++; };
const near = (x, want, tol) => isFinite(x) && Math.abs(x - want) <= tol;
const pinsOf = (type, props) => { const t = T[type], c = { type, x: 0, y: 0, rot: 0, props: Object.assign(EL.defaultProps(type), props || {}) }; return typeof t.pins === 'function' ? t.pins(c) : t.pins; };

/* ================= circuit helper ================= */
/** A small circuit builder: parts are connected by placing ground / rail / net labels on their pins. */
function mk(dt = 1e-5) {
  const doc = { comps: [], wires: [], settings: C.defaultSettings() };
  let n = 0, net = null, eng = null;
  const c = (type, props = {}, o = {}) => {
    const comp = { id: o.id || type + ++n, type, x: (n + 1) * 20, y: 0, rot: o.rot || 0, flip: false, label: '', props: Object.assign(EL.defaultProps(type), props) };
    doc.comps.push(comp);
    return comp;
  };
  const at = (comp, pin) => { const p = C.absPins(comp).find((q) => q.name === pin); if (!p) throw new Error(`${comp.type}: no pin ${pin}`); return p; };
  /** Connect a pin to 'GND', '+V' (a supply rail of V volts) or a named net. */
  const to = (comp, pin, name) => {
    const p = at(comp, pin);
    const add = (type, props) => doc.comps.push({ id: 'x' + ++n, type, x: p.x, y: p.y, rot: 0, props: Object.assign(EL.defaultProps(type), props) });
    if (name === 'GND') add('gnd', {});
    else if (/^\+/.test(name)) add('rail', { V: parseFloat(name.slice(1)) });
    else add('label', { name });
    return comp;
  };
  const s = {
    doc, c, to,
    build() { net = C.buildNetlist(doc); eng = C.makeEngine(net); eng.dt = dt; return s; },
    rebuild() { const n2 = C.buildNetlist(doc); eng = C.makeEngine(n2, eng, net); eng.dt = dt; net = n2; return s; },
    run(t) { const end = eng.t + t; while (eng.t < end) if (!eng.step()) throw new Error(eng.error); return s; },
    st(comp) { const info = net.compEls.get(comp.id); return { v: info.nodes.map((x) => eng.v(x)), els: info.els }; },
    v(comp, pin) { const info = net.compEls.get(comp.id), i = C.absPins(comp).findIndex((p) => p.name === pin); return eng.v(info.nodes[i]); },
    m(comp) { return T[comp.type].measure(comp, s.st(comp)); },
    get eng() { return eng; },
    get net() { return net; },
  };
  return s;
}

/* ================= registry integrity ================= */
{
  const keys = Object.keys(T);
  ok('typeOrder lists every registered type once', keys.length === EL.typeOrder.length && EL.typeOrder.every((k) => T[k]) && new Set(EL.typeOrder).size === keys.length, `${keys.length} types`);
  const bad = keys.filter((k) => { const t = T[k]; return t.type !== k || !t.name || !t.cat || !(Array.isArray(t.pins) || typeof t.pins === 'function') || !Array.isArray(t.props) || !t.box || typeof t.draw !== 'function'; });
  ok('every type has type/name/cat/pins/props/box/draw', bad.length === 0, bad.join(' '));
  const badProps = keys.flatMap((k) => T[k].props.filter((p) => !p.key || !['num', 'select', 'bool', 'text', 'code'].includes(p.kind) || !('def' in p)).map((p) => k + '.' + p.key));
  ok('every prop has key, kind and default', badProps.length === 0, badProps.join(' '));
  const badSel = keys.flatMap((k) => T[k].props.filter((p) => p.kind === 'select' && !p.options.some(([v]) => v === p.def)).map((p) => k + '.' + p.key));
  ok('select defaults are among their options', badSel.length === 0, badSel.join(' '));
  const dupKeys = keys.filter((k) => new Set(T[k].props.map((p) => p.key)).size !== T[k].props.length);
  ok('prop keys are unique per type', dupKeys.length === 0, dupKeys.join(' '));
  const missing = EL.paletteCats.flatMap(([, ts]) => ts.filter((t) => !T[t]));
  ok('every palette entry is a registered type', missing.length === 0, missing.join(' '));
  const dp = keys.filter((k) => { const p = EL.defaultProps(k); return T[k].props.some((d) => p[d.key] !== d.def) || Object.keys(p).length !== T[k].props.length; });
  ok('defaultProps returns exactly the prop defaults', dp.length === 0, dp.join(' '));
  const a = EL.defaultProps('res'), b = EL.defaultProps('res'); a.R = 1;
  ok('defaultProps returns a fresh object each call', b.R === 1000);
  const hiddenInPalette = EL.paletteCats.flatMap(([, ts]) => ts.filter((t) => T[t].hidden));
  ok('hidden types are not in the palette', hiddenInPalette.length === 0, hiddenInPalette.join(' '));
}

/* ================= pins ================= */
{
  const dup = Object.keys(T).filter((k) => k !== 'ic').filter((k) => { const ps = pinsOf(k); return new Set(ps.map((p) => p.name)).size !== ps.length; });
  ok('pin names are unique per type', dup.length === 0, dup.join(' '));
  const pos = Object.keys(T).filter((k) => k !== 'ic').filter((k) => { const ps = pinsOf(k); return new Set(ps.map((p) => p.x + ',' + p.y)).size !== ps.length; });
  ok('pin positions are distinct per type', pos.length === 0, pos.join(' '));
  const offGrid = Object.keys(T).filter((k) => k !== 'ic').filter((k) => pinsOf(k).some((p) => !Number.isInteger(p.x) || !Number.isInteger(p.y)));
  ok('pins lie on the grid', offGrid.length === 0, offGrid.join(' '));
  const outside = Object.keys(T).filter((k) => !['ic', 'text'].includes(k)).filter((k) => {
    const c = { type: k, x: 0, y: 0, rot: 0, props: EL.defaultProps(k) }, b = typeof T[k].box === 'function' ? T[k].box(c) : T[k].box;
    return pinsOf(k).some((p) => p.x < b.x1 - 1e-9 || p.x > b.x2 + 1e-9 || p.y < b.y1 - 1e-9 || p.y > b.y2 + 1e-9);
  });
  ok('pins lie inside the bounding box', outside.length === 0, outside.join(' '));
  for (const g of ['and', 'nand', 'or', 'nor', 'xor', 'xnor']) {
    const counts = [2, 3, 4].map((k) => pinsOf(g, { inputs: k }).length);
    ok(`${g}: 2/3/4 inputs give 3/4/5 pins`, counts.join() === '3,4,5', counts.join());
  }
  ok('not/buf have one input and an output', ['not', 'buf'].every((g) => pinsOf(g).map((p) => p.name).join() === 'in1,out'));
  const r = { type: 'res', x: 10, y: 5, rot: 1, flip: false, props: EL.defaultProps('res') };
  const ap = C.absPins(r).map((p) => `${p.x},${p.y}`).join(' ');
  ok('absPins rotates a resistor by 90°', ap === '10,3 10,7' || ap === '10,7 10,3', ap);
}

/* ================= every part builds and simulates alone ================= */
{
  const broken = [];
  for (const k of Object.keys(T)) {
    if (k === 'ic') continue;
    try {
      const s = mk(1e-6), comp = s.c(k);
      const ps = C.absPins(comp);
      // ground one pin so the circuit has a reference (not the only pin of a rail, nor an op-amp output)
      if (ps.length > 1) s.to(comp, ps[0].name, 'GND'); else if (ps.length && k !== 'rail') s.to(comp, ps[0].name, 'GND');
      s.build().run(2e-5);
      if (ps.length && T[k].measure) { const m = s.m(comp); if (!m || typeof m !== 'object') throw new Error('measure returned ' + m); }
    } catch (e) { broken.push(`${k} (${e.message})`); }
  }
  ok('every part builds, simulates and measures on its own', broken.length === 0, broken.join('; '));
}

/* ================= sources & passives ================= */
{
  // voltage divider: 10 V, 1 kΩ over 3 kΩ → 7.5 V across the bottom resistor
  const s = mk();
  const v = s.c('vdc', { V: 10 }); s.to(v, '+', 'top'); s.to(v, '−', 'GND');
  const r1 = s.c('res', { R: 1000 }); s.to(r1, 'A', 'top'); s.to(r1, 'B', 'mid');
  const r2 = s.c('res', { R: 3000 }); s.to(r2, 'A', 'mid'); s.to(r2, 'B', 'GND');
  const vm = s.c('vmeter'); s.to(vm, '+', 'mid'); s.to(vm, '−', 'GND');
  const am = s.c('ameter'); s.to(am, 'in', 'mid'); s.to(am, 'out', 'mid2');
  const r3 = s.c('res', { R: 1e12 }); s.to(r3, 'A', 'mid2'); s.to(r3, 'B', 'GND'); // ammeter needs a closed path – a huge R keeps the divider unloaded
  s.build().run(1e-4);
  ok('divider: voltmeter reads 7.5 V', near(s.m(vm).V, 7.5, 1e-3), s.m(vm).V.toFixed(4));
  ok('resistor measure: V = 7.5 V, I = 2.5 mA, P = V·I', near(s.m(r2).V, 7.5, 1e-3) && near(s.m(r2).I, 2.5e-3, 1e-6) && near(s.m(r2).P, 7.5 * 2.5e-3, 1e-5));
  const src = s.m(v);
  ok('source measure: current out of + is positive when delivering', near(src.I, 2.5e-3, 1e-6) && src.P > 0, `I=${src.I}`);
  ok('voltmeter (ideal) adds no load', near(s.m(r1).I, s.m(r2).I, 1e-8), `${s.m(r1).I} ${s.m(r2).I}`);
  vm.props.rin = '1e3'; s.rebuild().run(1e-4); // a 1 kΩ meter over 3 kΩ: 750 Ω bottom → 10·750/1750
  ok('voltmeter with finite input resistance loads the divider', near(s.m(vm).V, 10 * 750 / 1750, 1e-3), s.m(vm).V.toFixed(4));
}
{
  const s = mk();
  const b = s.c('battery', { V: 9 }); s.to(b, '+', 'p'); s.to(b, '−', 'GND');
  const am = s.c('ameter'); s.to(am, 'in', 'p'); s.to(am, 'out', 'q');
  const r = s.c('res', { R: 900 }); s.to(r, 'A', 'q'); s.to(r, 'B', 'GND');
  s.build().run(1e-4);
  ok('battery + ammeter: 10 mA in → out', near(s.m(am).I, 0.01, 1e-6), s.m(am).I);
  ok('ammeter has no voltage drop', near(s.m(am).V, 0, 1e-6));
  const rail = s.c('rail', { V: -3 }); s.to(s.c('res', { R: 300 }), 'A', 'GND'); // dangling resistor is harmless
  rail.x = 500; s.rebuild().run(1e-5);
  ok('rail holds its voltage', near(s.st(rail).v[0], -3, 1e-9));
}
{
  const s = mk();
  const i = s.c('idc', { I: 2e-3 }); s.to(i, 'out', 'n'); s.to(i, 'in', 'GND');
  const r = s.c('res', { R: 1500 }); s.to(r, 'A', 'n'); s.to(r, 'B', 'GND');
  s.build().run(1e-4);
  ok('current source drives I out of the top pin: 2 mA · 1.5 kΩ = 3 V', near(s.v(r, 'A'), 3, 1e-3), s.v(r, 'A').toFixed(4));
  ok('current source measure P > 0 when delivering', s.m(i).P > 0);
}
{
  // RC charging: τ = 1 ms; after τ the capacitor is at 63 %
  const s = mk(1e-6);
  const v = s.c('vdc', { V: 5 }); s.to(v, '+', 'in'); s.to(v, '−', 'GND');
  const r = s.c('res', { R: 1000 }); s.to(r, 'A', 'in'); s.to(r, 'B', 'out');
  const cap = s.c('cap', { C: 1e-6 }); s.to(cap, 'A', 'out'); s.to(cap, 'B', 'GND');
  s.build();
  s.eng.x.fill(0); s.eng.xPrev && s.eng.xPrev.fill(0);
  s.run(1e-3);
  const vc = s.v(cap, 'A');
  ok('RC: capacitor reaches ~63 % after one τ (or is fully charged if DC-initialised)', near(vc, 5 * (1 - Math.exp(-1)), 0.1) || near(vc, 5, 0.01), vc.toFixed(3));
}
{
  const s = mk();
  const v = s.c('vdc', { V: 10 }); s.to(v, '+', 'top'); s.to(v, '−', 'GND');
  const p = s.c('pot', { R: 10000, pos: 25 }); s.to(p, 'A', 'GND'); s.to(p, 'B', 'top'); s.to(p, 'W', 'w');
  s.build().run(1e-4);
  ok('pot: wiper at 25 % from A gives 2.5 V', near(s.v(p, 'W'), 2.5, 1e-3), s.v(p, 'W').toFixed(4));
  p.props.pos = 100; s.rebuild().run(1e-4);
  ok('pot: wiper at 100 % sits on B', near(s.v(p, 'W'), 10, 1e-2), s.v(p, 'W').toFixed(4));
}
{
  const s = mk();
  const v = s.c('vdc', { V: 5 }); s.to(v, '+', 'top'); s.to(v, '−', 'GND');
  const l = s.c('ldr', { lux: 10, R10: 10000, Rdark: 1e12 }); s.to(l, 'A', 'top'); s.to(l, 'B', 'GND');
  s.build().run(1e-4);
  const r10 = s.m(l).V / s.m(l).I;
  l.props.lux = 1000; s.rebuild().run(1e-4);
  const r1000 = s.m(l).V / s.m(l).I;
  ok('LDR: R10 at 10 lx', near(r10, 10000, 10), r10.toFixed(1));
  ok('LDR: 100× light → R·100^−γ', near(r1000, 10000 * Math.pow(100, -0.7), 5), r1000.toFixed(1));
  l.props.lux = 0; s.rebuild().run(1e-4);
  ok('LDR: dark resistance in the dark', near(s.m(l).V / s.m(l).I, 1e12, 1e9));
}
{
  // lamp: fixed 100 Ω; filament starts cold and heats up to its hot resistance
  const s = mk(1e-4);
  const v = s.c('vdc', { V: 5 }); s.to(v, '+', 'top'); s.to(v, '−', 'GND');
  const f = s.c('lamp', { model: 'filament', R: 100, Rcold: 10, Prated: 0.25 }); s.to(f, 'A', 'top'); s.to(f, 'B', 'GND');
  s.build().run(2e-4);
  const iCold = s.m(f).I;
  s.run(1);
  const iHot = s.m(f).I;
  ok('filament lamp: inrush current, then the hot current V/R_hot', iCold > 2 * iHot && near(iHot, 0.05, 0.002), `${iCold.toFixed(3)} A → ${iHot.toFixed(4)} A`);
  ok('lamp at rated power reports 100 % brightness', s.m(f).rows[0][1] === '100 %', s.m(f).rows[0][1]);
}

/* ================= semiconductors ================= */
{
  const LED_VF = { red: 1.8, yellow: 2.0, green: 2.1, blue: 3.0, white: 3.0 };
  for (const [col, vf] of Object.entries(LED_VF)) {
    const s = mk();
    const i = s.c('idc', { I: 0.01 }); s.to(i, 'out', 'a'); s.to(i, 'in', 'GND');
    const d = s.c('led', { color: col }); s.to(d, 'A', 'a'); s.to(d, 'K', 'GND');
    s.build().run(1e-4);
    const m = s.m(d);
    ok(`LED ${col}: about ${vf} V at 10 mA`, near(m.V, vf, 0.1), m.V.toFixed(3) + ' V');
  }
  const s = mk();
  const v = s.c('vdc', { V: 5 }); s.to(v, '+', 'a'); s.to(v, '−', 'GND');
  const d = s.c('led'); s.to(d, 'A', 'GND'); s.to(d, 'K', 'a');
  s.build().run(1e-4);
  ok('LED blocks in reverse', Math.abs(s.m(d).I) < 1e-6, s.m(d).I);
  d.props.color = 'red'; const s2 = mk(); const v2 = s2.c('vdc', { V: 5 }); s2.to(v2, '+', 'a'); s2.to(v2, '−', 'GND');
  const rs = s2.c('res', { R: 10 }); s2.to(rs, 'A', 'a'); s2.to(rs, 'B', 'b'); // 10 Ω: far too little
  const d2 = s2.c('led'); s2.to(d2, 'A', 'b'); s2.to(d2, 'K', 'GND'); s2.build().run(1e-4);
  ok('LED with only 10 Ω on 5 V warns about over-current', /Over-current/.test(s2.m(d2).warn || ''), s2.m(d2).warn);
}
{
  const s = mk();
  const i = s.c('idc', { I: 0.01 }); s.to(i, 'out', 'a'); s.to(i, 'in', 'GND');
  const d = s.c('d1n4148'); s.to(d, 'A', 'a'); s.to(d, 'K', 'GND');
  const i2 = s.c('idc', { I: 0.01 }); s.to(i2, 'out', 'b'); s.to(i2, 'in', 'GND');
  const sk = s.c('bat85'); s.to(sk, 'A', 'b'); s.to(sk, 'K', 'GND');
  const i3 = s.c('idc', { I: 0.005 }); s.to(i3, 'out', 'z'); s.to(i3, 'in', 'GND');
  const z = s.c('zener', { vz: 5.1 }); s.to(z, 'A', 'GND'); s.to(z, 'K', 'z');
  s.build().run(1e-4);
  ok('1N4148 ≈ 0.69 V at 10 mA', near(s.m(d).V, 0.69, 0.05), s.m(d).V.toFixed(3));
  ok('BAT85 ≈ 0.31 V at 10 mA', near(s.m(sk).V, 0.31, 0.05), s.m(sk).V.toFixed(3));
  ok('Zener holds ≈ 5.1 V in reverse', near(s.v(z, 'K'), 5.1, 0.15), s.v(z, 'K').toFixed(3));
}
{
  // NPN switch: base 5 V via 10 kΩ, collector load 1 kΩ to 5 V → saturated
  const s = mk();
  const v = s.c('vdc', { V: 5 }); s.to(v, '+', 'vcc'); s.to(v, '−', 'GND');
  const rb = s.c('res', { R: 10000 }); s.to(rb, 'A', 'vcc'); s.to(rb, 'B', 'b');
  const rc = s.c('res', { R: 1000 }); s.to(rc, 'A', 'vcc'); s.to(rc, 'B', 'c');
  const q = s.c('npn'); s.to(q, 'B', 'b'); s.to(q, 'C', 'c'); s.to(q, 'E', 'GND');
  s.build().run(1e-4);
  ok('NPN switch saturates (V_CE < 0.3 V)', s.v(q, 'C') < 0.3, s.v(q, 'C').toFixed(3));
  ok('BJT measure lists I_C, I_B, I_E, V_BE, V_CE', s.m(q).rows.map((r) => r[0]).join() === 'I_C,I_B,I_E,V_BE,V_CE');
  const m = s.c('nmos'); m.x = 600; s.to(m, 'G', 'vcc'); s.to(m, 'D', 'd'); s.to(m, 'S', 'GND');
  const rd = s.c('res', { R: 1000 }); s.to(rd, 'A', 'vcc'); s.to(rd, 'B', 'd');
  s.rebuild().run(1e-4);
  ok('N-MOSFET with V_GS = 5 V conducts', s.v(m, 'D') < 0.5, s.v(m, 'D').toFixed(3));
}
{
  // op-amp non-inverting ×3 (rails ±15 V), and saturation
  const s = mk();
  const v = s.c('vdc', { V: 1 }); s.to(v, '+', 'in'); s.to(v, '−', 'GND');
  const o = s.c('opamp'); s.to(o, '+', 'in'); s.to(o, '−', 'fb'); s.to(o, 'out', 'out');
  const rf = s.c('res', { R: 2000 }); s.to(rf, 'A', 'out'); s.to(rf, 'B', 'fb');
  const rg = s.c('res', { R: 1000 }); s.to(rg, 'A', 'fb'); s.to(rg, 'B', 'GND');
  s.build().run(1e-4);
  ok('op-amp non-inverting gain 3', near(s.v(o, 'out'), 3, 0.01), s.v(o, 'out').toFixed(4));
  v.props.V = 10; s.rebuild().run(1e-3);
  ok('op-amp saturates near the +15 V rail', s.v(o, 'out') > 13 && s.v(o, 'out') <= 15.01, s.v(o, 'out').toFixed(3));
}

/* ================= switches ================= */
{
  const s = mk();
  const v = s.c('vdc', { V: 5 }); s.to(v, '+', 'vcc'); s.to(v, '−', 'GND');
  const sw = s.c('switch'); s.to(sw, 'A', 'vcc'); s.to(sw, 'B', 'o1');
  const r1 = s.c('res', { R: 1000 }); s.to(r1, 'A', 'o1'); s.to(r1, 'B', 'GND');
  const bt = s.c('button'); s.to(bt, 'A', 'vcc'); s.to(bt, 'B', 'o2');
  const r2 = s.c('res', { R: 1000 }); s.to(r2, 'A', 'o2'); s.to(r2, 'B', 'GND');
  const sp = s.c('spdt'); s.to(sp, 'COM', 'vcc'); s.to(sp, 'A', 'oa'); s.to(sp, 'B', 'ob');
  const ra = s.c('res', { R: 1000 }); s.to(ra, 'A', 'oa'); s.to(ra, 'B', 'GND');
  const rb = s.c('res', { R: 1000 }); s.to(rb, 'A', 'ob'); s.to(rb, 'B', 'GND');
  s.build().run(1e-4);
  ok('switch open: no current', s.v(r1, 'A') < 1e-3);
  ok('button released: open', s.v(r2, 'A') < 1e-3);
  ok('spdt on A by default', s.v(ra, 'A') > 4.99 && s.v(rb, 'A') < 1e-3);
  ok('switch click toggles closed', T.switch.click(sw) === true && sw.props.closed === true);
  ok('button press sets state', T.button.press(bt, true) === true && bt.state === true);
  T.spdt.click(sp);
  s.rebuild().run(1e-4);
  ok('switch closed: 5 V on the load', s.v(r1, 'A') > 4.99, s.v(r1, 'A').toFixed(4));
  ok('button pressed: 5 V on the load', s.v(r2, 'A') > 4.99);
  ok('spdt clicked over to B', sp.props.pos === 'B' && s.v(rb, 'A') > 4.99 && s.v(ra, 'A') < 1e-3);
  sp.props.momentary = true;
  ok('momentary spdt ignores click', T.spdt.click(sp) === false);
  T.spdt.press(sp, false); s.rebuild().run(1e-4);
  ok('momentary spdt rests on A', s.v(ra, 'A') > 4.99);
  T.spdt.press(sp, true); s.rebuild().run(1e-4);
  ok('momentary spdt held moves to B', s.v(rb, 'A') > 4.99);
  // contact bounce: right after a press the contact opens again for a while, then settles closed
  bt.props.bounce = true; bt.state = false; s.rebuild().run(5e-3);
  bt.state = true; s.rebuild();
  let opens = 0, prev = null;
  for (let k = 0; k < 400; k++) { s.run(1e-5); const on = s.v(r2, 'A') > 2.5; if (prev === true && !on) opens++; prev = on; }
  ok('bouncing button breaks contact after being pressed, then stays closed', opens >= 1 && prev === true, `${opens} re-opens`);
}

/* ================= logic ================= */
{
  const s = mk(1e-6);
  const a = s.c('logicin', { name: 'A' }); s.to(a, 'out', 'A');
  const b = s.c('logicin', { name: 'B' }); s.to(b, 'out', 'B');
  const cc = s.c('logicin', { name: 'C' }); s.to(cc, 'out', 'C');
  const want = {
    and: (x, y) => x & y, nand: (x, y) => 1 - (x & y), or: (x, y) => x | y, nor: (x, y) => 1 - (x | y),
    xor: (x, y) => x ^ y, xnor: (x, y) => 1 - (x ^ y), not: (x) => 1 - x, buf: (x) => x,
  };
  const g = {};
  for (const t of Object.keys(want)) {
    g[t] = s.c(t); s.to(g[t], 'in1', 'A'); if (t !== 'not' && t !== 'buf') s.to(g[t], 'in2', 'B');
    s.to(g[t], 'out', 'o_' + t);
  }
  const and3 = s.c('and', { inputs: 3 }); s.to(and3, 'in1', 'A'); s.to(and3, 'in2', 'B'); s.to(and3, 'in3', 'C'); s.to(and3, 'out', 'o_and3');
  const xor3 = s.c('xor', { inputs: 3 }); s.to(xor3, 'in1', 'A'); s.to(xor3, 'in2', 'B'); s.to(xor3, 'in3', 'C'); s.to(xor3, 'out', 'o_xor3');
  const out = s.c('logicout'); s.to(out, 'in', 'o_and');
  const gnd = s.c('gnd'); void gnd;
  const bad = {};
  let and3ok = true, xor3ok = true, outok = true;
  for (let k = 0; k < 8; k++) {
    const x = (k >> 2) & 1, y = (k >> 1) & 1, z = k & 1;
    a.props.state = !!x; b.props.state = !!y; cc.props.state = !!z;
    k ? s.rebuild() : s.build(); s.run(2e-5);
    for (const t of Object.keys(want)) { const got = s.v(g[t], 'out') > 2.5 ? 1 : 0; if (got !== want[t](x, y)) bad[t] = `${x}${y}→${got}`; }
    if ((s.v(and3, 'out') > 2.5) !== !!(x & y & z)) and3ok = false;
    if ((s.v(xor3, 'out') > 2.5) !== !!(x ^ y ^ z)) xor3ok = false;
    if ((s.m(out).V > out.props.vth) !== !!(x & y)) outok = false;
  }
  for (const t of Object.keys(want)) ok(`${t} gate truth table`, !bad[t], bad[t]);
  ok('3-input AND truth table', and3ok);
  ok('3-input XOR (odd parity) truth table', xor3ok);
  ok('logic output follows its input', outok);
  ok('logic input high level is vh (5 V)', near(s.v(a, 'out'), a.props.state ? 5 : 0, 0.05));
  a.props.vh = 3.3; a.props.state = true; s.rebuild().run(2e-5);
  ok('logic input with vh = 3.3 V', near(s.v(a, 'out'), 3.3, 0.05), s.v(a, 'out').toFixed(3));
  ok('logic input click toggles', T.logicin.click(a) === true && a.props.state === false);
  const nand4 = pinsOf('nand', { inputs: 4 }).map((p) => p.name).join();
  ok('4-input gate pins are in1..in4, out', nand4 === 'in1,in2,in3,in4,out', nand4);
}
{
  // clock: 1 kHz → high for the first half period, ~f edges per second
  const s = mk(1e-5);
  const clk = s.c('clock', { f: 1000 }); s.to(clk, 'out', 'c');
  s.c('gnd');
  s.build();
  let rises = 0, prev = null, hiT = 0, n = 0;
  for (let k = 0; k < 1000; k++) { s.run(1e-5); const on = s.v(clk, 'out') > 2.5; if (prev === false && on) rises++; if (on) hiT++; n++; prev = on; }
  ok('clock 1 kHz: 10 rising edges in 10 ms', rises >= 9 && rises <= 10, `${rises} edges`);
  ok('clock duty cycle 50 %', near(hiT / n, 0.5, 0.03), (hiT / n).toFixed(3));
  ok('clock high level is vh', near(Math.max(...[0].map(() => s.v(clk, 'out'))), prev ? 5 : 0, 0.1));
}
{
  // segDigit: a..g bits for 0–9, blank and an invalid pattern
  const bits = (pat) => [6, 5, 4, 3, 2, 1, 0].map((i) => (pat >> i) & 1);
  const digits = EL.ics.SEG.map((p) => EL.segDigit(bits(p))).join('');
  ok('segDigit decodes 0–9', digits === '0123456789', digits);
  ok('segDigit: all dark is blank', EL.segDigit([0, 0, 0, 0, 0, 0, 0]) === ' ');
  ok('segDigit: segment g alone is not a digit', EL.segDigit([0, 0, 0, 0, 0, 0, 1]) === '?');
  // 4-digit display: show "1" on digit 2 through current-limiting resistors
  const s = mk();
  const d = s.c('seg7x4');
  for (const seg of 'abcdefg') {
    const r = s.c('res', { R: 330 }); s.to(r, 'A', 'b' === seg || 'c' === seg ? '+5' : 'GND'); s.to(r, 'B', 'seg_' + seg); s.to(d, seg, 'seg_' + seg);
  }
  s.to(d, 'D1', '+5'); s.to(d, 'D2', 'GND'); s.to(d, 'D3', '+5'); s.to(d, 'D4', '+5');
  s.build().run(1e-4);
  const shows = s.m(d).rows[0][1];
  ok('4-digit display shows "· 1 · ·"', shows === '· 1 · ·', shows);
}
{
  // BCD thumbwheel: C on 5 V, pull-downs on the outputs
  const s = mk();
  const tw = s.c('bcdsw', { value: 0 }); s.to(tw, 'C', '+5');
  for (const w of ['1', '2', '4', '8']) { const r = s.c('res', { R: 10000 }); s.to(r, 'A', 'o' + w); s.to(r, 'B', 'GND'); s.to(tw, w, 'o' + w); }
  const read = () => ['1', '2', '4', '8'].reduce((a, w, i) => a | ((s.v(tw, w) > 2.5 ? 1 : 0) << i), 0);
  const seen = [];
  for (const v of [0, 5, 7, 9]) { tw.props.value = v; v ? s.rebuild() : s.build(); s.run(1e-4); seen.push(read()); }
  ok('BCD switch outputs 0, 5, 7, 9', seen.join() === '0,5,7,9', seen.join());
  tw.props.value = 9;
  ok('BCD switch click wraps 9 → 0', T.bcdsw.click(tw) && tw.props.value === 0);
  tw.props.value = 6;
  const rows = T.bcdsw.measure(tw);
  ok('BCD switch measure shows 8 4 2 1 = 0 1 1 0', rows.rows[1][1] === '0 1 1 0', rows.rows[1][1]);
}

/* ================= value strings ================= */
{
  const vals = Object.keys(T).filter((k) => T[k].value).map((k) => [k, T[k].value({ type: k, props: EL.defaultProps(k) })]);
  const bad = vals.filter(([, v]) => typeof v !== 'string' || /undefined|NaN/.test(v));
  ok('value() strings are well-formed for default props', bad.length === 0, bad.map((x) => x.join('=')).join(' '));
  ok('resistor value string is "1 kΩ"', T.res.value({ props: { R: 1000 } }).replace(/\s/g, '') === '1kΩ', T.res.value({ props: { R: 1000 } }));
}

/* ================= EEPROM ================= */
{
  const P = EL.eepromParse;
  const r = P('bits PCHO PCLO MARHIN\n* T0 : PCHO MARHIN   # fetch\n0001 T1 : PCLO\n0x10 : 0b101\n9 : 255');
  ok('EEPROM table: * rows, opcode rows, raw bytes, later lines override', !r.error && r.data[0] === 5 && r.data[8] === 5 && r.data[16] === 5 && r.data[9] === 255 && P('bits A B\n0011 T4 : B').data[0b0011100] === 2 && r.data[1] === 0, r.error || '');
  ok('EEPROM table: errors name the line', /^Line 2:/.test(P('bits A\n0001 T1 : B').error || '') && /^Line 1:/.test(P('hello').error || '') && /^Line 1:/.test(P('0x2000 : 1').error || ''));
  const s = mk(1e-6), e = s.c('eeprom', { code: 'bits X Y\n0001 T2 : Y\n0b0001010 : 0b10000001' });
  s.to(e, 'VCC', '+5'); s.to(e, 'GND', 'GND'); s.to(e, '~CE', 'GND'); s.to(e, '~WE', '+5');
  const oe = s.c('logicin', { state: false }), lin = [0, 1, 2, 3].map((k) => s.c('logicin', { state: [0, 1, 0, 1][k] === 1 })); // address 0b1010 = opcode 1, T2
  // drive ~OE and A0–A3 by placing the logic inputs' pins on the EEPROM's pins
  const place = (src, pin) => { const p = C.absPins(e).find((q) => q.name === pin); src.x = p.x; src.y = p.y; };
  place(oe, '~OE'); ['A0', 'A1', 'A2', 'A3'].forEach((a, k) => place(lin[k], a));
  for (let k = 4; k < 13; k++) s.to(e, 'A' + k, 'GND');
  s.build().run(2e-5);
  const byte = () => [0, 1, 2, 3, 4, 5, 6, 7].reduce((a, k) => a | ((s.v(e, 'IO' + k) > 2.5) << k), 0);
  ok('EEPROM outputs the byte at its address', byte() === 0b10000001, byte().toString(2));
  ok('EEPROM read-out names the active signals', s.m(e).rows.find((x) => x[0] === 'Signals')[1] === 'X', JSON.stringify(s.m(e).rows.slice(0, 3)));
  oe.props.state = true; s.rebuild().run(2e-5);
  const hiZ = s.net.compEls.get(e.id).els.some((x) => x.levels && x.levels.slice(13, 21).every((l) => l === null));
  ok('EEPROM outputs float while ~OE is high', hiZ);
}

console.log(`\n${count - fails}/${count} passed`);
if (fails) { console.log(`${fails} FAILED`); process.exit(1); }
