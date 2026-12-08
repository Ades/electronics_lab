// Headless challenge tests: node test/challengetest.js
// For every challenge, builds the reference solution, replays each step's actions while simulating,
// and verifies that the step's check passes. Also verifies that no check passes on the starting canvas.
// Run one challenge (or a group by id prefix): node test/challengetest.js lab3
const fs = require('fs'), vm = require('vm'), path = require('path');
globalThis.EL = {};
for (const f of ['util', 'sim', 'ics', 'components', 'circuit', 'datatable', 'challenges', 'labs', 'computer'])
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), { filename: f });
const C = EL.circuit, U = EL.util;
let fails = 0;
const report = (name, ok, info) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };

const only = process.argv[2];
for (const ch of EL.challengeList) {
  if (only && !ch.id.startsWith(only)) continue;
  const doc = EL.challengeSolution(ch, false);
  const H = EL.challengeBuilder(doc);
  const s = doc.settings;
  const dt = U.clamp(U.floor125(s.speed / 4000), 1e-9, 1e-3);
  // simulated time per step: long enough for slow circuits (a 1 Hz clock) when the challenge says so
  const T = ch.testTime || s.speed * 6, every = s.speed * 0.12;
  let net = null, eng = null;

  // wiring sanity: every pin of a non-IC part is connected to something
  const info = C.connectionInfo(doc);
  const open = info.open.filter((p) => !doc.comps.some((c) => c.type === 'ic' && C.absPins(c).some((q) => q.x === p.x && q.y === p.y)));
  report(`${ch.id}: solution has no open pins`, open.length === 0, open.map((p) => `${p.name}@${p.x},${p.y}`).join(' '));

  // layout sanity: a ground symbol or net label at the end of a wire must not also sit on another
  // part's pin – that silently joins two nets (a stub that runs into a neighbouring part)
  {
    const pinAt = new Map();
    for (const c of doc.comps) if (c.type !== 'gnd' && c.type !== 'label') for (const p of C.absPins(c)) pinAt.set(`${p.x},${p.y}`, c);
    const ends = new Set(doc.wires.flatMap((w) => [`${w.x1},${w.y1}`, `${w.x2},${w.y2}`]));
    const bad = doc.comps.filter((c) => (c.type === 'gnd' || c.type === 'label') && ends.has(`${c.x},${c.y}`) && pinAt.has(`${c.x},${c.y}`));
    report(`${ch.id}: no stub ends on another part's pin`, bad.length === 0, bad.map((c) => `${c.type}${c.props.name ? ' ' + c.props.name : ''}@${c.x},${c.y} on ${pinAt.get(`${c.x},${c.y}`).id}`).join('; '));
  }

  // starting canvas (empty, or the prepared circuit): nothing should pass (except info-only steps)
  {
    const e = EL.challengeStart(ch);
    e.settings = s;
    const n0 = C.buildNetlist(e), q0 = EL.challengeKit(e, n0, C.makeEngine(n0));
    const bad = ch.steps.filter((st) => st.check && st.check(q0, {}) === true).map((st) => st.title);
    report(`${ch.id}: no step passes on the starting canvas`, bad.length === 0, bad.join(', '));
  }

  ch.steps.forEach((step, i) => {
    let last, mem = {}, sig = null, passed = !step.check;
    const acts = [].concat(step.act || [null]);
    if (step.act && step.check && eng) {
      // before the student acts, the step must not already be complete
      const pre = step.check(EL.challengeKit(doc, net, eng), {});
      report(`${ch.id} step ${i + 1}: not done before acting`, pre !== true);
    }
    for (const act of acts) {
      const final = act === acts[acts.length - 1];
      if (act) act(H);
      const n2 = C.buildNetlist(doc);
      eng = C.makeEngine(n2, eng, net);
      net = n2;
      eng.dt = dt;
      eng.preview();
      let next = eng.t;
      // intermediate actions (press a button, flip a switch) are followed by a few checks only,
      // like a student who acts, watches briefly and moves on; the final action gets the full time
      const tEnd = eng.t + (final ? step.testTime || T : step.actTime || every * 5);
      while (eng.t < tEnd && !passed) {
        if (eng.t >= next) {
          next += every;
          const sg = JSON.stringify([doc.comps.map((c) => [c.id, c.type, c.x, c.y, c.rot, c.flip]), doc.wires]);
          if (sg !== sig) { sig = sg; mem = {}; }
          last = step.check(EL.challengeKit(doc, net, eng), mem);
          if (last === true && final) passed = true;
        }
        if (!eng.step()) { last = 'engine error ' + eng.error; break; }
      }
    }
    report(`${ch.id} step ${i + 1}: ${step.title}`, passed, passed ? '' : String(last));
  });
}
console.log(fails ? `\n${fails} FAILED` : '\nAll challenge tests passed');
process.exit(fails ? 1 : 0);
