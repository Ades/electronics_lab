// Headless simulator tests: node test/simtest.js
const fs = require('fs'), vm = require('vm'), path = require('path');
globalThis.EL = {};
for (const f of ['util', 'sim', 'ics', 'components', 'circuit', 'datatable', 'examples'])
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), { filename: f });
const C = EL.circuit;
function run(doc, tEnd, dt, probe) {
  const net = C.buildNetlist(doc);
  const eng = C.makeEngine(net);
  eng.dt = dt;
  const out = [];
  let next = 0;
  while (eng.t < tEnd) {
    if (!eng.step()) throw new Error('engine error: ' + eng.error);
    if (eng.t >= next) { out.push([eng.t, probe(eng, net)]); next += tEnd / 400; }
  }
  return { out, eng, net };
}
const ex = (i) => JSON.parse(JSON.stringify(EL.examples[i].doc));
const V = (eng, net, k) => eng.v(net.nodeAt(k));
let fails = 0;
const check = (name, cond, info) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!cond) fails++; };

// 1. RC: after 1 ms of a 0->5V step, Vc ≈ 5(1-e^-1)=3.16
{
  const d = ex(0); const r = run(d, 1e-3, 1e-6, (e, n) => V(e, n, '8,-4'));
  const v = r.out[r.out.length - 1][1]; check('RC charge at τ', Math.abs(v - 3.16) < 0.05, v.toFixed(3) + ' V');
}
// 2. Rectifier: output peak ≈ 10 - 0.7
{
  const d = ex(1); const r = run(d, 0.1, 2e-5, (e, n) => V(e, n, '12,-4'));
  const mx = Math.max(...r.out.map((x) => x[1])); const mn = Math.min(...r.out.slice(200).map((x) => x[1]));
  check('Rectifier peak', mx > 9.0 && mx < 9.6, mx.toFixed(3)); check('Rectifier ripple', mx - mn > 0.5 && mx - mn < 2.5, (mx - mn).toFixed(3));
}
// 3. Transistor switch: LED current when on
{
  const d = ex(2); const r = run(d, 0.2, 1e-4, (e, n) => n.compEls.get('led1').els[0].i);
  const i = r.out[r.out.length - 1][1]; check('BJT switch LED current', i > 0.010 && i < 0.016, (i * 1e3).toFixed(2) + ' mA');
}
// 4. Op-amp: gain -10
{
  const d = ex(3); const r = run(d, 2e-3, 1e-6, (e, n) => [V(e, n, '0,-1'), V(e, n, '16,0')]);
  const ratio = r.out.filter((x) => Math.abs(x[1][0]) > 0.5).map((x) => x[1][1] / x[1][0]);
  const avg = ratio.reduce((a, b) => a + b, 0) / ratio.length; check('Inverting gain', Math.abs(avg + 10) < 0.05, avg.toFixed(4));
}
// 5. 555: count output edges over 3 s
{
  const d = ex(4); const r = run(d, 3, 1e-4, (e, n) => V(e, n, '8,-2'));
  let edges = 0; for (let i = 1; i < r.out.length; i++) if (r.out[i - 1][1] < 4.5 && r.out[i][1] >= 4.5) edges++;
  const vc = r.out.slice(100).map((x) => x[1]);
  check('555 oscillates (~1.5 Hz)', edges >= 3 && edges <= 6, edges + ' rising edges in 3 s');
}
// 6. Half adder: toggle inputs
{
  for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const d = ex(5); d.comps[0].props.state = !!a; d.comps[1].props.state = !!b;
    const r = run(d, 1e-4, 1e-6, (e, n) => [V(e, n, '13,-1'), V(e, n, '13,5')]);
    const [s, cy] = r.out[r.out.length - 1][1];
    check(`Half adder ${a}+${b}`, (s > 2.5) === !!(a ^ b) && (cy > 2.5) === !!(a & b), `S=${s.toFixed(2)} C=${cy.toFixed(2)}`);
  }
}
// 7. Counter: after 2.6 s at 2 Hz, count should be 5 → segments of "5"
{
  const d = ex(6); const r = run(d, 2.6, 1e-3, (e, n) => ['6,-8', '6,-6', '6,-4', '6,-2'].map((k) => V(e, n, k) > 2.5 ? 1 : 0));
  const q = r.out[r.out.length - 1][1]; const val = q[0] + 2 * q[1] + 4 * q[2] + 8 * q[3];
  const seg = [-8, -6, -4, -2, 0, 2, 4].map((y) => (V(r.eng, r.net, '26,' + y) > 2.5 ? 1 : 0)).join('');
  check('Decade counter (5 clock edges)', val === 5, 'count=' + val + ' segs=' + seg);
}
// 8. Zener regulator & custom logic IC & subcircuit
{
  const doc = { comps: [], wires: [], settings: {} };
  const add = (type, x, y, props, rot = 0, id) => { const c = { id: id || type + doc.comps.length, type, x, y, rot, props: Object.assign(EL.defaultProps(type), props || {}) }; doc.comps.push(c); return c; };
  add('vdc', 0, 0, { V: 12 }); add('gnd', 0, 2); add('res', 2, -2, { R: 1000 }); add('zener', 4, 0, { vz: 5.1 }, 3); add('gnd', 4, 2);
  const r = run(doc, 1e-4, 1e-6, (e, n) => V(e, n, '4,-2'));
  const v = r.out[r.out.length - 1][1]; check('Zener regulator', Math.abs(v - 5.1) < 0.25, v.toFixed(3) + ' V');
}
{
  // custom logic IC: full adder
  EL.ics.register({ id: 'fa', name: 'FA', layout: 'func', pins: [{ name: 'A', side: 'L' }, { name: 'B', side: 'L' }, { name: 'CIN', side: 'L' }, { name: 'S', side: 'R' }, { name: 'COUT', side: 'R' }],
    model: { kind: 'logic', code: 'S = A ^ B ^ CIN\nCOUT = (A & B) | (CIN & (A ^ B))' } }, false);
  const g = EL.ics.geom(EL.ics.get('fa'));
  const doc = { comps: [], wires: [] };
  doc.comps.push({ id: 'u', type: 'ic', x: 0, y: 0, rot: 0, props: { ic: 'fa' } });
  const pins = g.pins;
  [1, 1, 0].forEach((v, i) => doc.comps.push({ id: 'in' + i, type: 'logicin', x: pins[i].x, y: pins[i].y, rot: 0, props: Object.assign(EL.defaultProps('logicin'), { state: !!v }) }));
  const r = run(doc, 1e-5, 1e-6, (e, n) => [V(e, n, pins[3].x + ',' + pins[3].y), V(e, n, pins[4].x + ',' + pins[4].y)]);
  const [s, co] = r.out[r.out.length - 1][1];
  check('Custom logic IC (1+1+0)', s < 1 && co > 4, `S=${s.toFixed(2)} COUT=${co.toFixed(2)}`);
}
{
  // subcircuit: voltage divider IC with ports IN, OUT; internal ground
  const sub = { comps: [
    { id: 'p1', type: 'port', x: -4, y: 0, rot: 2, props: { name: 'IN' } },
    { id: 'r1', type: 'res', x: -2, y: 0, rot: 0, props: { R: 1000 } },
    { id: 'p2', type: 'port', x: 0, y: 0, rot: 0, props: { name: 'OUT' } },
    { id: 'r2', type: 'res', x: 0, y: 2, rot: 1, props: { R: 1000 } },
    { id: 'g', type: 'gnd', x: 0, y: 4, rot: 0, props: {} }], wires: [] };
  EL.ics.register({ id: 'div', name: 'DIV', layout: 'func', pins: [{ name: 'IN', side: 'L' }, { name: 'OUT', side: 'R' }], model: { kind: 'subckt', circuit: sub } }, false);
  const g = EL.ics.geom(EL.ics.get('div'));
  const doc = { comps: [
    { id: 'u', type: 'ic', x: 0, y: 0, rot: 0, props: { ic: 'div' } },
    { id: 'v', type: 'rail', x: g.pins[0].x, y: g.pins[0].y, rot: 0, props: { V: 10 } },
    { id: 'gg', type: 'gnd', x: 20, y: 20, rot: 0, props: {} }], wires: [] };
  const r = run(doc, 1e-5, 1e-6, (e, n) => V(e, n, g.pins[1].x + ',' + g.pins[1].y));
  const v = r.out[r.out.length - 1][1]; check('Sub-circuit divider', Math.abs(v - 5) < 1e-3, v.toFixed(4) + ' V');
}
{
  // RLC ringing frequency: L=10mH C=1uF → f0 = 1591 Hz
  const doc = { comps: [], wires: [] };
  const add = (type, x, y, props, rot = 0, id) => doc.comps.push({ id: id || type + doc.comps.length, type, x, y, rot, props: Object.assign(EL.defaultProps(type), props || {}) });
  add('vac', 0, 0, { wave: 'square', amp: 2.5, offset: 2.5, f: 100 }); add('gnd', 0, 2);
  add('res', 2, -2, { R: 10 }); add('ind', 6, -2, { L: 0.01 }); add('cap', 8, 0, { C: 1e-6 }, 1); add('gnd', 8, 2);
  const net = C.buildNetlist(doc); const eng = C.makeEngine(net); eng.dt = 1e-6;
  let last = 0, cross = []; const mid = 5;
  while (eng.t < 4e-3) { eng.step(); const v = eng.v(net.nodeAt('8,-2')); if (last < mid && v >= mid) cross.push(eng.t); last = v; }
  const f = cross.length > 2 ? (cross.length - 1) / (cross[cross.length - 1] - cross[0]) : 0;
  check('RLC ringing frequency', Math.abs(f - 1591) < 40, f.toFixed(0) + ' Hz');
}
{
  // MOSFET switch: NMOS with Vgs=5 pulling down 1k from 5V
  const doc = { comps: [], wires: [] };
  const add = (type, x, y, props, rot = 0) => doc.comps.push({ id: type + doc.comps.length, type, x, y, rot, props: Object.assign(EL.defaultProps(type), props || {}) });
  add('nmos', 0, 0); add('rail', -2, 0, { V: 5 }); add('gnd', 1, 2); add('res', 1, -4, {}, 1); add('rail', 1, -6, { V: 5 });
  const r = run(doc, 1e-5, 1e-6, (e, n) => V(e, n, '1,-2'));
  const v = r.out[r.out.length - 1][1]; check('NMOS switch Vds', v > 0 && v < 0.2, v.toFixed(4) + ' V');
}
{
  // Real parts: diode forward voltage at a set current (current source into the diode)
  const vf = (type, I) => {
    const doc = { comps: [], wires: [] };
    const add = (t, x, y, props, rot = 0, id) => doc.comps.push({ id: id || t + doc.comps.length, type: t, x, y, rot, props: Object.assign(EL.defaultProps(t), props || {}) });
    add('idc', 0, 0, { I }); add('gnd', 0, 2); add(type, 2, -2, {}, 0, 'd'); add('gnd', 4, -2);
    const r = run(doc, 1e-4, 1e-6, (e, n) => V(e, n, '0,-2'));
    return r.out[r.out.length - 1][1];
  };
  const a1 = vf('d1n4148', 1e-3), a10 = vf('d1n4148', 10e-3), a100 = vf('d1n4148', 0.1);
  check('1N4148 forward voltage', Math.abs(a1 - 0.59) < 0.05 && Math.abs(a10 - 0.70) < 0.05 && a100 > 0.8 && a100 < 1.0, `${a1.toFixed(3)} / ${a10.toFixed(3)} / ${a100.toFixed(3)} V @ 1 / 10 / 100 mA`);
  const b1 = vf('bat85', 1e-3), b10 = vf('bat85', 10e-3), b100 = vf('bat85', 0.1);
  check('BAT85 forward voltage', b1 > 0.18 && b1 < 0.32 && b10 > 0.25 && b10 < 0.4 && b100 > 0.45 && b100 < 0.8, `${b1.toFixed(3)} / ${b10.toFixed(3)} / ${b100.toFixed(3)} V @ 1 / 10 / 100 mA`);
  // reverse: 20 V through 1 kΩ, only leakage flows
  for (const [type, lim] of [['d1n4148', 1e-7], ['bat85', 5e-6]]) {
    const doc = { comps: [], wires: [] };
    const add = (t, x, y, props, rot = 0, id) => doc.comps.push({ id: id || t + doc.comps.length, type: t, x, y, rot, props: Object.assign(EL.defaultProps(t), props || {}) });
    add('rail', 0, 0, { V: -20 }); add('res', 2, 0, { R: 1000 }); add(type, 6, 0, {}, 0, 'd'); add('gnd', 8, 0);
    const r = run(doc, 1e-4, 1e-6, (e, n) => n.compEls.get('d').els[0].i);
    const i = r.out[r.out.length - 1][1]; check(`${type} blocks in reverse`, i < 0 && -i < lim, (i * 1e6).toFixed(3) + ' µA');
  }
}
{
  // BC547B: 10 µA base current → I_C ≈ 2.9 mA, V_BE ≈ 0.66 V; saturates as a switch
  const mk = (rb, rc) => {
    const doc = { comps: [], wires: [] };
    const add = (t, x, y, props, rot = 0, id) => doc.comps.push({ id: id || t + doc.comps.length, type: t, x, y, rot, props: Object.assign(EL.defaultProps(t), props || {}) });
    add('bc547', 0, 0, {}, 0, 'q'); add('gnd', 1, 2); add('res', 1, -4, { R: rc }, 1); add('rail', 1, -6, { V: 10 });
    add('res', -4, 0, { R: rb }); add('rail', -6, 0, { V: 5 });
    return run(doc, 1e-4, 1e-6, (e, n) => [n.compEls.get('q').els[0].ic, n.compEls.get('q').els[0].ib, V(e, n, '-2,0'), V(e, n, '1,-2')]).out.pop()[1];
  };
  const [ic, ib, vbe] = mk(434e3, 1000);
  check('BC547B active region', Math.abs(ic / ib - 290) < 3 && vbe > 0.62 && vbe < 0.70, `Ic=${(ic * 1e3).toFixed(2)} mA, hFE=${(ic / ib).toFixed(0)}, Vbe=${vbe.toFixed(3)} V`);
  const sat = mk(10e3, 1000);
  check('BC547B saturated switch', sat[3] > 0.01 && sat[3] < 0.2, `Vce=${sat[3].toFixed(3)} V`);
}
{
  // Photoresistor in a divider with 10 kΩ from 5 V: 10 lx → R = 10 kΩ → 2.5 V; brighter → lower R, dark → R_dark
  const mk = (lux) => {
    const doc = { comps: [], wires: [] };
    const add = (t, x, y, props, rot = 0, id) => doc.comps.push({ id: id || t + doc.comps.length, type: t, x, y, rot, props: Object.assign(EL.defaultProps(t), props || {}) });
    add('rail', 0, 0, { V: 5 }); add('res', 2, 0, { R: 10000 }); add('ldr', 6, 0, { lux, Rdark: 1e9 }); add('gnd', 8, 0);
    return run(doc, 1e-4, 1e-6, (e, n) => V(e, n, '4,0')).out.pop()[1];
  };
  const v10 = mk(10), v1k = mk(1000), v0 = mk(0);
  const r1k = 1e4 * v1k / (5 - v1k);
  check('Photoresistor', Math.abs(v10 - 2.5) < 0.01 && Math.abs(r1k - 1e4 * Math.pow(100, -0.7)) < 2 && v0 > 4.99, `10 lx: ${v10.toFixed(3)} V, 1 klx: ${r1k.toFixed(0)} Ω, dark: ${v0.toFixed(4)} V`);
}
{
  // CA3240 as a single-supply voltage follower (9 V): follows 3 V, reaches 0 V, clips at V+ − 2 V
  const g = EL.ics.geom(EL.ics.get('CA3240')), at = (nm) => g.pins.find((p) => p.name === nm);
  const follower = (vin) => ({ comps: [{ id: 'u', type: 'ic', x: 0, y: 0, rot: 0, props: { ic: 'CA3240' } },
    { id: 'vp', type: 'rail', x: at('V+').x, y: at('V+').y, rot: 0, props: { V: 9 } }, { id: 'g', type: 'gnd', x: at('V-').x, y: at('V-').y, rot: 0, props: {} },
    { id: 'in', type: 'rail', x: at('IN1+').x, y: at('IN1+').y, rot: 0, props: { V: vin } }],
    wires: [{ x1: at('OUT1').x, y1: at('OUT1').y, x2: at('IN1-').x, y2: at('IN1-').y }] });
  const mk = (vin) => run(follower(vin), 1e-4, 1e-6, (e, n) => V(e, n, at('OUT1').x + ',' + at('OUT1').y)).out.pop()[1];
  const a = mk(3), b = mk(0), c = mk(8.5);
  check('CA3240 follower', Math.abs(a - 3) < 1e-3 && Math.abs(b) < 0.02 && Math.abs(c - 7) < 0.02, `3 V → ${a.toFixed(4)}, 0 V → ${b.toFixed(4)}, 8.5 V → ${c.toFixed(3)}`);

  // The same follower while the user turns the input and the supply (Lab 3, 3.1.1–3.1.2): the engine
  // is rebuilt and keeps its state, so Newton starts with the output at a rail. It used to flip
  // between the rails (or between ±the edge of the linear band) and freeze a few mV – or volts – off.
  const doc = follower(0);
  let net = null, eng = null, worst = 0, nonConv = 0;
  const seq = [[0, 7], [10, 7], [0.6, 5], [3.6, 7], [0.4, 7], [0.6, 6], [3.4, 6], [1.8, 5.6], [-10, 5.6], [2.6, 7]];
  for (const [vin, vp] of seq) {
    doc.comps.find((x) => x.id === 'in').props.V = vin; doc.comps.find((x) => x.id === 'vp').props.V = vp;
    const n2 = C.buildNetlist(doc); eng = C.makeEngine(n2, eng, net); net = n2; eng.dt = 2e-6;
    const nc = eng.nonConv;
    for (let i = 0; i < 50; i++) eng.step();
    nonConv += eng.nonConv - nc;
    const want = Math.min(Math.max(vin, 0.01), vp - 2);
    worst = Math.max(worst, Math.abs(V(eng, net, at('OUT1').x + ',' + at('OUT1').y) - want));
  }
  check('CA3240 follower after rebuilds converges', worst < 1e-3 && nonConv === 0, `worst error ${(worst * 1e3).toFixed(3)} mV, ${nonConv} non-converged steps`);
}
console.log(fails ? `\n${fails} FAILED` : '\nAll passed');
process.exit(fails ? 1 : 0);
