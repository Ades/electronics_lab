// Cross-check the analog engine against ngspice: node test/spicetest.js [challenge-id-prefix]
// For every challenge solution and example (and the states its steps' actions and potentiometer
// sweeps lead to), the netlist our engine builds is translated element by element into a SPICE deck
// with the same device equations: diodes (Is, N, Rs, breakdown), Ebers–Moll BJTs (Gummel–Poon with
// defaults), level-1 MOSFETs, op-amps as a tanh B-source between the rails. ngspice's operating point
// is compared with ours for every node. Circuits with behavioural blocks (logic ICs, 555, lamps …)
// or time-varying sources are skipped – ngspice has no equivalent of those models.
// Needs ngspice on the PATH (brew install ngspice); without it the test is skipped.
const fs = require('fs'), vm = require('vm'), path = require('path'), os = require('os'), cp = require('child_process');
globalThis.EL = {};
for (const f of ['util', 'sim', 'ics', 'components', 'circuit', 'datatable', 'challenges', 'labs', 'computer', 'examples'])
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), { filename: f });
const C = EL.circuit, SIM = EL.sim;

try { cp.execFileSync('ngspice', ['--version'], { stdio: 'ignore' }); } catch (e) {
  console.log('SKIP ngspice not found (brew install ngspice)');
  process.exit(0);
}

const TOL_ABS = 2e-3, TOL_REL = 2e-3; // V
const GMIN = 1e-10; // our engine's conductance from every node to ground
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spicetest-'));
let fails = 0, passes = 0;
const skipped = new Map();
const report = (name, ok, info) => { if (!ok || process.env.VERBOSE) console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); ok ? passes++ : fails++; };
const g = (x) => (+x).toPrecision(12);

/** SPICE deck for our netlist, or {skip: reason}. */
function deck(net) {
  const nd = (n) => (n > 0 ? 'n' + n : '0');
  const L = ['* electronics_lab netlist'], models = new Map();
  const model = (txt) => { if (!models.has(txt)) models.set(txt, 'm' + models.size); return models.get(txt); };
  for (let n = 1; n < net.nodeCount; n++) L.push(`RGMIN${n} ${nd(n)} 0 ${g(1 / GMIN)}`);
  let k = 0;
  for (const e of net.els) {
    k++;
    const [a, b, c] = e.n.map(nd);
    if (e instanceof SIM.Resistor) L.push(`R${k} ${a} ${b} ${g(e.R)}`);
    else if (e instanceof SIM.Capacitor) L.push(`C${k} ${a} ${b} ${g(e.C)}`);
    else if (e instanceof SIM.Inductor) L.push(`L${k} ${a} ${b} ${g(e.L)}`);
    else if (e instanceof SIM.VSource || e instanceof SIM.ISource) {
      const v = e.fn(0);
      if ([1.3e-4, 2.7e-3, 0.37, 1.9].some((t) => Math.abs(e.fn(t) - v) > 1e-12)) return { skip: 'time-varying source' };
      L.push(`${e instanceof SIM.VSource ? 'V' : 'I'}${k} ${a} ${b} DC ${g(v)}`);
    } else if (e instanceof SIM.Diode) {
      // our reverse term Is·exp((−vd − vzOff)/nVt) is ngspice's breakdown branch with tBrkdwnV = vzOff
      const N = e.nVt / SIM.VT;
      let m = `D(IS=${g(e.Is)} N=${g(N)}${e.Rs ? ` RS=${g(e.Rs)}` : ''}`;
      if (e.vzOff > 0) m += ` BV=${g(e.vzOff + e.nVt * Math.log(0.01 / e.Is + 1))} IBV=0.01 NBV=${g(N)}`;
      L.push(`D${k} ${a} ${b} ${model(m + ')')}`);
    } else if (e instanceof SIM.BJT) {
      L.push(`Q${k} ${a} ${b} ${c} ${model(`${e.pol > 0 ? 'NPN' : 'PNP'}(IS=${g(e.Is)} BF=${g(e.bf)} BR=${g(e.br)})`)}`);
    } else if (e instanceof SIM.MOSFET) {
      L.push(`M${k} ${a} ${b} ${c} ${c} ${model(`${e.pol > 0 ? 'NMOS' : 'PMOS'}(LEVEL=1 VTO=${g(e.pol * e.vth)} KP=${g(e.k)} LAMBDA=${g(e.lambda)})`)} W=1u L=1u`);
    } else if (e instanceof SIM.OpAmp) {
      const hi = e.rails ? `(v(${nd(e.rails[0])})-${g(e.drop[0])})` : g(e.vhi);
      const lo = e.rails ? `(v(${nd(e.rails[1])})+${g(e.drop[1])})` : g(e.vlo);
      const H = `max(${hi},${lo})`; // hi < lo → hi = lo, as in sim.js
      const h = `max((${H}-${lo})/2,1e-6)`;
      L.push(`B${k} ${c} 0 V = (${H}+${lo})/2 + ${h}*tanh(${g(e.A)}*(v(${a})-v(${b}))/${h})`);
    } else return { skip: e.constructor.name };
  }
  for (const [txt, name] of models) L.push(`.model ${name} ${txt}`);
  // ngspice puts GMIN (1e-12 S) across every pn junction and lets current flow in it; ours only adds the
  // slope. On a floating base 9 V × 1e-12 S into our 10 GΩ node GMIN reads 40 mV – lower it to match.
  L.push('.options noacct gmin=1e-16', '.control', 'op', 'print all', '.endc', '.end');
  return { text: L.join('\n') + '\n' };
}

function ngspice(text) {
  const f = path.join(tmp, 'deck.cir');
  fs.writeFileSync(f, text);
  let out;
  try { out = cp.execFileSync('ngspice', ['-b', f], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 }); } catch (e) { return { error: String(e.stdout || e.message).split('\n').filter((l) => /error|singular|converge/i.test(l)).slice(0, 3).join(' | ') || 'ngspice failed' }; }
  const v = new Map();
  for (const m of out.matchAll(/^\s*(?:v\()?(n\d+)\)?\s*=\s*([-+0-9.eE]+)/gm)) v.set(+m[1].slice(1), +m[2]);
  if (!v.size && /n\d/.test(text)) return { error: 'no operating point in ngspice output' };
  return { v };
}

/** Our engine's DC operating point: backward Euler with a huge step (C open, L short). */
function ours(net, old, oldNet) {
  const eng = C.makeEngine(net, old, oldNet);
  eng.method = 'be'; eng.dt = 1e3;
  for (let i = 0; i < 30; i++) if (!eng.step()) break;
  const nc = eng.nonConv;
  for (let i = 0; i < 5; i++) eng.step();
  return { eng, nonConv: eng.nonConv - nc };
}

/** Human name of a node: the first part pin on it. */
function nodeName(doc, net, n) {
  for (const c of doc.comps) {
    const info = net.compEls.get(c.id);
    if (!info) continue;
    const i = info.nodes.indexOf(n);
    if (i >= 0) { const pins = C.absPins(c); return `${c.label || c.props.label || c.id}.${pins[i] ? pins[i].name : i}`; }
  }
  return 'n' + n;
}

function compare(name, doc, prev) {
  const net = C.buildNetlist(doc);
  const d = deck(net);
  if (d.skip) { skipped.set(name.split(' ')[0], d.skip); return null; }
  const s = ngspice(d.text);
  const o = ours(net, prev && prev.eng, prev && prev.net);
  if (o.eng.error) { report(name, false, 'engine error ' + o.eng.error); return null; }
  if (s.error) { report(name, false, 'ngspice: ' + s.error); return { eng: o.eng, net }; }
  const bad = [];
  for (let n = 1; n < net.nodeCount; n++) {
    const vs = s.v.get(n), vo = o.eng.v(n);
    if (vs === undefined) continue;
    if (Math.abs(vs - vo) > TOL_ABS + TOL_REL * Math.abs(vs)) bad.push(`${nodeName(doc, net, n)}: ours ${vo.toFixed(4)} V, ngspice ${vs.toFixed(4)} V`);
  }
  if (o.nonConv) bad.unshift(`${o.nonConv} non-converged steps`);
  report(name, !bad.length, bad.slice(0, 4).join('; ') + (bad.length > 4 ? ` (+${bad.length - 4} more)` : ''));
  return { eng: o.eng, net };
}

/** The circuit as it is, then each potentiometer swept (reusing the engine, as when a user drags the slider). */
function check(name, doc) {
  const st = compare(name, doc);
  if (!st) return;
  for (const p of doc.comps.filter((c) => c.type === 'pot')) {
    const pos0 = p.props.pos;
    let prev = st;
    for (const pos of [0, 100, 53, 68, 25, 52, 90, 59, 63]) {
      p.props.pos = pos;
      prev = compare(`${name} ${p.label || p.props.label || p.id}=${pos}%`, doc, prev) || prev;
    }
    p.props.pos = pos0;
  }
}

const only = process.argv[2];
for (const ch of EL.challengeList) {
  if (only && !ch.id.startsWith(only)) continue;
  const doc = EL.challengeSolution(ch, false);
  const H = EL.challengeBuilder(doc);
  check(`${ch.id}: solution`, doc);
  ch.steps.forEach((step, i) => {
    if (!step.act) return;
    for (const act of [].concat(step.act)) { act(H); check(`${ch.id}: after step ${i + 1}`, doc); }
  });
}
if (!only) EL.examples.forEach((ex, i) => check(`example ${i} (${ex.name || ex.title || ''})`, JSON.parse(JSON.stringify(ex.doc))));

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passes} operating points agree with ngspice, ${fails} differ; ${skipped.size} circuits skipped (behavioural blocks or time-varying sources)`);
if (process.env.VERBOSE) for (const [k, v] of skipped) console.log(`  skipped ${k}: ${v}`);
process.exit(fails ? 1 : 0);
