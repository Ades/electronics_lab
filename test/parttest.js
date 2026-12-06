// Tests of the parts added for the DA215A labs (LM317, TLC7524, 4029, 74670, display chain, meters, lamp, bounce): node test/parttest.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
globalThis.EL = {};
for (const f of ['util', 'sim', 'ics', 'components', 'circuit', 'challenges']) vm.runInThisContext(fs.readFileSync(path.join(root, 'js', f + '.js'), 'utf8'), { filename: f });
const C = EL.circuit;
let fails = 0;
const ok = (name, cond, info) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + '  ' + (info || '')); if (!cond) fails++; };
function mk(dt = 1e-5) {
  const doc = { comps: [], wires: [], settings: C.defaultSettings() };
  const H = EL.challengeBuilder(doc);
  let net, eng, n = 0;
  const at = (comp, pin) => { const p = C.absPins(comp).find((q) => q.name === pin); if (!p) throw new Error('no pin ' + pin); return p; };
  /** connect a pin to a net by placing a label / ground / rail exactly on it */
  const net_ = (comp, pin, name) => {
    const p = at(comp, pin);
    if (name === 'GND') H.c('gnd', p.x, p.y);
    else if (/^\+/.test(name)) H.c('rail', p.x, p.y, { props: { V: parseFloat(name.slice(1)) } });
    else H.c('label', p.x, p.y, { props: { name } });
  };
  const api = {
    doc, c: H.c, net: net_, at,
    build() { net = C.buildNetlist(doc); eng = C.makeEngine(net); eng.dt = dt; },
    rebuild() { const n2 = C.buildNetlist(doc); eng = C.makeEngine(n2, eng, net); eng.dt = dt; net = n2; },
    run(t) { const end = eng.t + t; while (eng.t < end) if (!eng.step()) throw new Error(eng.error); },
    v(comp, pin) { const info = net.compEls.get(comp.id), i = C.absPins(comp).findIndex((p) => p.name === pin); return eng.v(info.nodes[i]); },
    st(comp) { const info = net.compEls.get(comp.id); return { v: info.nodes.map((x) => eng.v(x)), els: info.els }; },
    get eng() { return eng; },
  };
  return api;
}
let X = 0; const nx = () => (X += 40);
// 1. LM317 reference: 270 Ω OUT→ADJ, 560||560 ADJ→GND
{
  const s = mk(); const u = s.c('ic', 0, 0, { props: { ic: 'LM317' } });
  s.net(u, 'IN', '+5'); s.net(u, 'OUT', 'out'); s.net(u, 'ADJ', 'adj');
  const r1 = s.c('res', 20, 0, { props: { R: 270 } }); s.net(r1, 'A', 'out'); s.net(r1, 'B', 'adj');
  for (const y of [10, 20]) { const r = s.c('res', 20, y, { props: { R: 560 } }); s.net(r, 'A', 'adj'); s.net(r, 'B', 'GND'); }
  s.build(); s.run(0.005);
  const vo = s.v(u, 'OUT');
  ok('LM317 270/(560||560) → 2.56 V', Math.abs(vo - 2.56) < 0.02, vo.toFixed(4));
}
// 2. TLC7524: OUT1 = 2.56 V, code 100 → REF = 1.00 V
{
  const s = mk(); const u = s.c('ic', 0, 0, { props: { ic: 'TLC7524' } });
  s.net(u, 'VDD', '+5'); s.net(u, 'GND', 'GND'); s.net(u, 'OUT1', '+2.56'); s.net(u, '~CS', 'GND'); s.net(u, '~WR', 'GND');
  for (let k = 0; k < 8; k++) s.net(u, 'DB' + k, (100 >> k) & 1 ? '+5' : 'GND');
  s.build(); s.run(0.001);
  const v = s.v(u, 'REF');
  ok('TLC7524 code 100 @ 2.56 V → 1.00 V', Math.abs(v - 1.0) < 0.005, v.toFixed(4));
}
// 3. Two CD4029 cascaded, clocked 300 times → 44
{
  const s = mk(1e-6); const clk = s.c('logicin', -20, 0, { props: { name: 'clk' } }); s.net(clk, 'out', 'clk');
  const lo = s.c('ic', 0, 0, { props: { ic: '4029' } }), hi = s.c('ic', 30, 0, { props: { ic: '4029' } });
  for (const u of [lo, hi]) { s.net(u, 'VDD', '+5'); s.net(u, 'VSS', 'GND'); s.net(u, 'CLK', 'clk'); s.net(u, 'PE', 'GND'); s.net(u, 'U/D', '+5'); s.net(u, 'B/D', '+5'); for (const j of ['J1', 'J2', 'J3', 'J4']) s.net(u, j, 'GND'); }
  s.net(lo, '~CI', 'GND'); s.net(lo, '~CO', 'carry'); s.net(hi, '~CI', 'carry');
  s.build(); s.run(1e-5);
  for (let i = 0; i < 300; i++) { clk.props.state = true; s.rebuild(); s.run(2e-6); clk.props.state = false; s.rebuild(); s.run(2e-6); }
  const val = ['Q1', 'Q2', 'Q3', 'Q4'].reduce((a, q, i) => a | ((s.v(lo, q) > 2.5) << i), 0) | (['Q1', 'Q2', 'Q3', 'Q4'].reduce((a, q, i) => a | ((s.v(hi, q) > 2.5) << i), 0) << 4);
  ok('CD4029 ×2 cascade counts 300 → 44', val === 44, String(val));
}
// 4. 74HC670 write 7 to address 2, read back; other addresses keep start-up values
{
  const s = mk(1e-6); const u = s.c('ic', 0, 0, { props: { ic: '74670' } });
  s.net(u, 'VCC', '+5'); s.net(u, 'GND', 'GND'); s.net(u, '~GR', 'GND');
  const ins = {}; let yy = 0; for (const p of ['D0', 'D1', 'D2', 'D3', 'WA', 'WB', '~GW', 'RA', 'RB']) { ins[p] = s.c('logicin', -40, (yy += 4), { props: { state: p === '~GW' } }); s.net(u, p, 'n' + p); const l = C.absPins(ins[p])[0]; s.c('label', l.x, l.y, { props: { name: 'n' + p } }); }
  const set = (o) => { for (const k in o) ins[k].props.state = !!o[k]; s.rebuild(); s.run(5e-6); };
  s.build(); s.run(5e-6);
  set({ D0: 1, D1: 1, D2: 1, D3: 0, WA: 0, WB: 1 }); set({ '~GW': 0 }); set({ '~GW': 1 }); set({ D0: 0, D1: 0, D2: 0 });
  set({ RA: 0, RB: 1 });
  const rd = () => ['Q0', 'Q1', 'Q2', 'Q3'].reduce((a, q, i) => a | ((s.v(u, q) > 2.5) << i), 0);
  const r2 = rd(); set({ RA: 1, RB: 0 }); const r1 = rd();
  ok('74HC670 write/read', r2 === 7 && r1 === 0xa, `addr2=${r2} addr1=${r1}`);
}
// 5. 4511 + 220 Ω + seg7x4 + ULN2003 + thumbwheel (5 on digit 2)
{
  const s = mk(1e-5);
  const tw = s.c('bcdsw', 0, 0, { props: { value: 5 } }); s.net(tw, 'C', '+5');
  const dec = s.c('ic', 30, 0, { props: { ic: '4511' } }); s.net(dec, 'VDD', '+5'); s.net(dec, 'VSS', 'GND'); s.net(dec, 'LE', 'GND');
  ['1', '2', '4', '8'].forEach((wgt, k) => { const nm = 'b' + k; s.net(tw, wgt, nm); s.net(dec, 'ABCD'[k], nm); const r = s.c('res', 10, 20 + 4 * k, { props: { R: 10000 } }); s.net(r, 'A', nm); s.net(r, 'B', 'GND'); });
  const disp = s.c('seg7x4', 100, 0, {});
  'abcdefg'.split('').forEach((seg, i) => { const r = s.c('res', 60, 4 * i, { props: { R: 220 } }); s.net(dec, seg, 'o' + seg); s.net(r, 'A', 'o' + seg); s.net(r, 'B', 's' + seg); s.net(disp, seg, 's' + seg); });
  const uln = s.c('ic', 100, 40, { props: { ic: 'ULN2003' } }); s.net(uln, 'E', 'GND');
  for (let d = 1; d <= 4; d++) { s.net(disp, 'D' + d, 'k' + d); s.net(uln, d + 'C', 'k' + d); s.net(uln, d + 'B', d === 2 ? '+5' : 'GND'); }
  s.build(); s.run(0.002);
  const m = EL.types.seg7x4.measure(disp, s.st(disp)).rows[0][1];
  const iseg = s.st(disp).els[7].i;
  ok('thumbwheel 5 → 4511 → digit 2 shows 5', m === '· 5 · ·', `${m}  I(seg a, D2)=${(iseg * 1e3).toFixed(1)} mA`);
  tw.props.value = 8; s.rebuild(); s.run(0.001);
  ok('thumbwheel 8 → shows 8', EL.types.seg7x4.measure(disp, s.st(disp)).rows[0][1] === '· 8 · ·', EL.types.seg7x4.measure(disp, s.st(disp)).rows[0][1]);
}
// 6. Voltmeter loading on a 4.7 MΩ divider
{
  for (const [rin, want] of [['ideal', 3.5], ['1e7', 2.834], ['1e6', 1.045]]) {
    const s = mk(); const r1 = s.c('res', 0, 0, { props: { R: 4.7e6 } }), r2 = s.c('res', 0, 10, { props: { R: 4.7e6 } });
    s.net(r1, 'A', '+7'); s.net(r1, 'B', 'v1'); s.net(r2, 'A', 'v1'); s.net(r2, 'B', 'GND');
    const vm_ = s.c('vmeter', 20, 0, { props: { rin } }); s.net(vm_, '+', 'v1'); s.net(vm_, '−', 'GND');
    s.build(); s.run(1e-4);
    const v = s.st(vm_).v[0];
    ok(`voltmeter ${rin} on 4.7M divider`, Math.abs(v - want) < 0.01, v.toFixed(3));
  }
}
// 7. Filament lamp: resistance rises with voltage
{
  const R = [];
  for (const V of [0.5, 2, 6, 12]) {
    const s = mk(1e-4); const l = s.c('lamp', 0, 0, { props: { model: 'filament', R: 30, Rcold: 3, Prated: 5 } });
    s.net(l, 'A', '+' + V); s.net(l, 'B', 'GND'); s.build(); s.run(0.6);
    R.push(EL.types.lamp.measure(l, s.st(l)));
  }
  const rs = R.map((m) => m.V / m.I);
  ok('filament lamp R rises with V', rs.every((r, i) => !i || r > rs[i - 1]) && Math.abs(rs[3] - 30) < 3, rs.map((r) => r.toFixed(1)).join(' → '));
}
// 8. Bounce: button + pull-up into 74HC74 toggle; one press gives several edges
{
  const count = (bounce) => {
    const s = mk(2e-6); const ff = s.c('ic', 0, 0, { props: { ic: '7474' } });
    s.net(ff, 'VCC', '+5'); s.net(ff, 'GND', 'GND'); s.net(ff, '~1CLR', '+5'); s.net(ff, '~1PRE', '+5'); s.net(ff, '~1Q', 'd'); s.net(ff, '1D', 'd'); s.net(ff, '1CLK', 'clk');
    const r = s.c('res', 30, 0, { props: { R: 1e4 } }); s.net(r, 'A', '+5'); s.net(r, 'B', 'clk');
    const b = s.c('button', 30, 10, { props: { bounce } }); s.net(b, 'A', 'clk'); s.net(b, 'B', 'GND');
    s.build(); s.run(1e-4);
    let edges = 0, prev = s.v(ff, '1Q') > 2.5;
    const watch = (t) => { const end = s.eng.t + t; while (s.eng.t < end) { s.run(2e-6); const q = s.v(ff, '1Q') > 2.5; if (q !== prev) edges++; prev = q; } };
    b.state = true; s.rebuild(); watch(0.005); b.state = false; s.rebuild(); watch(0.005);
    return edges;
  };
  const a = count(false), b = count(true);
  ok('button bounce gives extra clock edges', a === 1 && b > 1, `no bounce: ${a} toggle(s), bounce: ${b}`);
}
console.log(fails ? `\n${fails} FAILED` : '\nAll passed');
process.exit(fails ? 1 : 0);
