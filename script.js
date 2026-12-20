'use strict';
const CELL = 30, COLS = 32, ROWS = 20, SAVE_KEY = 'gatecraft.v1', NS = 'http://www.w3.org/2000/svg';
const TYPES = {            // w,h in cells; in = number of input pins; out = has output pin
  INPUT: { w: 2, h: 2, in: 0, out: true }, CLOCK: { w: 2, h: 2, in: 0, out: true },
  AND: { w: 3, h: 2, in: 2, out: true }, OR: { w: 3, h: 2, in: 2, out: true }, XOR: { w: 3, h: 2, in: 2, out: true },
  NAND: { w: 3, h: 2, in: 2, out: true }, NOR: { w: 3, h: 2, in: 2, out: true },
  NOT: { w: 2, h: 2, in: 1, out: true }, LED: { w: 2, h: 2, in: 1, out: false }
};
const $ = id => document.getElementById(id);
const svg = $('board'), gWires = $('gWires'), gGates = $('gGates'), gPreview = $('gPreview');

/* ---------- state ----------
   gates  : Map id -> { id, type, x, y, on, label }       (x,y in grid cells)
   wires  : Map id -> { id, from: gateId, to: gateId, pin: inputIndex }
   values : Map gateId -> 0|1      output of every gate as of the LAST tick (the "current" buffer) */
let gates = new Map(), wires = new Map(), values = new Map();
let uid = 1, tick = 0, playing = true, speed = 4;
let selected = null, placing = null, pending = null, drag = null, mouse = { x: 0, y: 0 };
let raf = 0, last = performance.now(), acc = 0;

const newId = prefix => prefix + uid++;                  // single counter shared by gates and wires
const say = (m, err) => { const s = $('status'); s.textContent = m; s.classList.toggle('err', !!err); };

/* ---------- simulation (double buffered) ---------- */
function evaluateGate(g, ins) {
  const [a = 0, b = 0] = ins;
  switch (g.type) {
    case 'AND': return a & b;   case 'OR': return a | b;   case 'XOR': return a ^ b;
    case 'NAND': return (a & b) ^ 1;  case 'NOR': return (a | b) ^ 1;  case 'NOT': return a ^ 1;
    case 'LED': return a;
    case 'INPUT': return g.on ? 1 : 0;
    case 'CLOCK': return Math.floor(tick / 2) % 2;       // flips every 2 ticks
    default: return 0;
  }
}
function buildInto() {                                    // "gateId:pin" -> id of the gate driving it
  const into = new Map();
  for (const w of wires.values()) into.set(w.to + ':' + w.pin, w.from);
  return into;
}
function stepSimulation() {
  const into = buildInto();
  const next = new Map();                                 // buffer for tick N+1
  for (const g of gates.values()) {
    const ins = [];
    for (let p = 0; p < TYPES[g.type].in; p++) {
      const src = into.get(g.id + ':' + p);
      ins.push(src ? values.get(src) ?? 0 : 0);           // read ONLY the previous tick (`values`)
    }
    next.set(g.id, evaluateGate(g, ins));                 // write ONLY the next buffer
  }
  values = next;                                          // swap: every gate changed "at the same instant"
  tick++; $('tickOut').textContent = tick;
}
function resetValues() {
  values = new Map(); tick = 0; $('tickOut').textContent = 0;
  for (const g of gates.values()) values.set(g.id, g.type === 'INPUT' && g.on ? 1 : 0);
}

/* ---------- geometry ---------- */
function pinPos(g, kind, idx = 0) {
  const t = TYPES[g.type], px = g.x * CELL, py = g.y * CELL, H = t.h * CELL;
  if (kind === 'out') return { x: px + t.w * CELL, y: py + H / 2 };
  const y = t.in === 1 ? H / 2 : H * (idx === 0 ? 0.25 : 0.75);
  return { x: px, y: py + y };
}
function wirePath(a, b) { const dx = Math.max(40, Math.abs(b.x - a.x) / 2); return `M${a.x} ${a.y}C${a.x + dx} ${a.y} ${b.x - dx} ${b.y} ${b.x} ${b.y}`; }
function toBoard(e) { const r = svg.getBoundingClientRect(); return { x: (e.clientX - r.left) * 960 / r.width, y: (e.clientY - r.top) * 600 / r.height }; }
function overlaps(id, x, y, type) {
  const t = TYPES[type];
  for (const o of gates.values()) {
    if (o.id === id) continue; const u = TYPES[o.type];
    if (x < o.x + u.w && x + t.w > o.x && y < o.y + u.h && y + t.h > o.y) return true;
  }
  return false;
}
const clampCell = (v, max) => Math.min(Math.max(v, 0), max);

/* ---------- graph edits ---------- */
function addGate(type, x, y, extra = {}) {
  const g = { id: newId('g'), type, x, y, on: false, label: '', ...extra };
  gates.set(g.id, g); values.set(g.id, g.on ? 1 : 0); return g;
}
function connect(from, to, pin) {
  for (const w of wires.values()) if (w.to === to && w.pin === pin) wires.delete(w.id);   // an input pin takes one wire
  const w = { id: newId('w'), from, to, pin }; wires.set(w.id, w); return w;
}
function deleteWire(id) { wires.delete(id); commit(); say('Wire deleted.'); }
function deleteGate(id) {
  const g = gates.get(id); if (!g) return;
  let n = 0;
  for (const w of [...wires.values()]) if (w.from === id || w.to === id) { wires.delete(w.id); n++; }   // no dangling references
  gates.delete(id); values.delete(id);
  if (selected === id) selected = null;
  if (pending && pending.from === id) pending = null;
  if (drag && drag.id === id) drag = null;
  commit(); say(`Deleted ${g.type} and ${n} attached wire${n === 1 ? '' : 's'}.`);
}

/* ---------- rendering ---------- */
function el(name, attrs, parent) {
  const n = document.createElementNS(NS, name);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (parent) parent.append(n); return n;
}
function render() {
  gWires.replaceChildren(); gGates.replaceChildren(); gPreview.replaceChildren();
  const into = buildInto();
  for (const w of wires.values()) {
    const a = pinPos(gates.get(w.from), 'out'), b = pinPos(gates.get(w.to), 'in', w.pin), d = wirePath(a, b);
    el('path', { d, class: 'hit', 'data-wire': w.id }, gWires);
    el('path', { d, class: 'wire ' + (values.get(w.from) ? 'hi' : 'lo') }, gWires);
  }
  for (const g of gates.values()) {
    const t = TYPES[g.type], out = values.get(g.id) ? 1 : 0;
    const grp = el('g', { 'data-gate': g.id, class: selected === g.id ? 'sel' : '', transform: `translate(${g.x * CELL} ${g.y * CELL})` }, gGates);
    const cls = 'body' + (g.type === 'LED' && out ? ' led-on' : (g.type === 'INPUT' && out ? ' on' : ''));
    el('rect', { class: cls, width: t.w * CELL, height: t.h * CELL, rx: 8 }, grp);
    el('text', { class: 'glabel', x: t.w * CELL / 2, y: t.h * CELL / 2 }, grp).textContent =
      g.type === 'INPUT' ? (out ? '1' : '0') : g.type === 'LED' ? (out ? 'ON' : 'OFF') : g.type === 'CLOCK' ? 'CLK ' + out : g.type;
    if (g.label) el('text', { class: 'tag', x: t.w * CELL / 2, y: -6 }, grp).textContent = g.label;
    for (let p = 0; p < t.in; p++) {
      const pp = pinPos(g, 'in', p), src = into.get(g.id + ':' + p), v = src ? values.get(src) : 0;
      el('circle', { class: 'pin ' + (v ? 'hi' : 'lo'), r: 6, cx: pp.x - g.x * CELL, cy: pp.y - g.y * CELL, 'data-gate': g.id, 'data-pin': 'in', 'data-idx': p }, grp);
    }
    if (t.out) {
      const pp = pinPos(g, 'out');
      el('circle', { class: 'pin ' + (out ? 'hi' : 'lo') + (pending && pending.from === g.id ? ' armed' : ''), r: 6,
        cx: pp.x - g.x * CELL, cy: pp.y - g.y * CELL, 'data-gate': g.id, 'data-pin': 'out' }, grp);
    }
  }
  if (pending && gates.has(pending.from)) el('path', { class: 'wire pending', d: wirePath(pinPos(gates.get(pending.from), 'out'), mouse) }, gPreview);
  svg.classList.toggle('placing', !!placing);
  document.querySelectorAll('#palette button').forEach(b => b.setAttribute('aria-pressed', b.dataset.type === placing));
}

/* ---------- persistence ---------- */
function serialize() {
  return { version: 1, nextId: uid,
    gates: [...gates.values()].map(g => { const o = { id: g.id, type: g.type, x: g.x, y: g.y }; if (g.on) o.on = true; if (g.label) o.label = g.label; return o; }),
    wires: [...wires.values()].map(w => ({ id: w.id, from: w.from, to: w.to, pin: w.pin })) };
}
function parseCircuit(d) {
  if (!d || !Array.isArray(d.gates) || !Array.isArray(d.wires)) throw new Error('File needs "gates" and "wires" arrays.');
  const gs = new Map(), ws = new Map(), used = new Set();
  for (const g of d.gates) {
    if (!g || typeof g.id !== 'string' || !TYPES[g.type]) throw new Error('A gate has a missing id or unknown type.');
    if (gs.has(g.id)) throw new Error('Duplicate gate id ' + g.id + '.');
    const t = TYPES[g.type], x = Math.round(+g.x), y = Math.round(+g.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Gate ' + g.id + ' has no valid position.');
    gs.set(g.id, { id: g.id, type: g.type, x: clampCell(x, COLS - t.w), y: clampCell(y, ROWS - t.h), on: !!g.on, label: typeof g.label === 'string' ? g.label.slice(0, 12) : '' });
  }
  for (const w of d.wires) {
    if (!w || typeof w.id !== 'string' || ws.has(w.id)) throw new Error('A wire has a missing or duplicate id.');
    const a = gs.get(w.from), b = gs.get(w.to), pin = Number(w.pin);
    if (!a || !b) throw new Error('Wire ' + w.id + ' points to a gate that does not exist.');
    if (!TYPES[a.type].out) throw new Error('Wire ' + w.id + ' starts at a gate with no output.');
    if (!Number.isInteger(pin) || pin < 0 || pin >= TYPES[b.type].in) throw new Error('Wire ' + w.id + ' uses an invalid input pin.');
    if (used.has(w.to + ':' + pin)) throw new Error('Two wires drive the same input pin on ' + w.to + '.');
    used.add(w.to + ':' + pin); ws.set(w.id, { id: w.id, from: w.from, to: w.to, pin });
  }
  let max = 0;                                           // keep new ids clear of every imported id
  for (const id of [...gs.keys(), ...ws.keys()]) { const m = /(\d+)$/.exec(id); if (m) max = Math.max(max, +m[1]); }
  return { gs, ws, nextId: Math.max(Number(d.nextId) || 1, max + 1) };
}
function loadCircuit(d) {
  const c = parseCircuit(d);                             // throws before touching state, so a bad file changes nothing
  gates = c.gs; wires = c.ws; uid = c.nextId; selected = pending = placing = drag = null;
  resetValues(); commit();
}
function save() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(serialize())); } catch { /* storage unavailable */ } }
function commit() { save(); render(); }

/* ---------- presets ---------- */
const G = (id, type, x, y, extra = {}) => ({ id, type, x, y, ...extra });
const W = (id, from, to, pin) => ({ id, from, to, pin });
const PRESETS = {
  sr: { nextId: 20, gates: [G('g1', 'INPUT', 3, 3, { label: 'R' }), G('g2', 'INPUT', 3, 12, { label: 'S', on: true }),
      G('g3', 'NOR', 12, 3, { label: 'Q' }), G('g4', 'NOR', 12, 12, { label: 'Q̅' }), G('g5', 'LED', 24, 3, { label: 'Q' }), G('g6', 'LED', 24, 12, { label: 'Q̅' })],
    wires: [W('w7', 'g1', 'g3', 0), W('w8', 'g4', 'g3', 1), W('w9', 'g2', 'g4', 0), W('w10', 'g3', 'g4', 1), W('w11', 'g3', 'g5', 0), W('w12', 'g4', 'g6', 0)] },
  half: { nextId: 20, gates: [G('g1', 'INPUT', 3, 3, { label: 'A', on: true }), G('g2', 'INPUT', 3, 10, { label: 'B', on: true }),
      G('g3', 'XOR', 12, 3), G('g4', 'AND', 12, 10), G('g5', 'LED', 24, 3, { label: 'Sum' }), G('g6', 'LED', 24, 10, { label: 'Carry' })],
    wires: [W('w7', 'g1', 'g3', 0), W('w8', 'g2', 'g3', 1), W('w9', 'g1', 'g4', 0), W('w10', 'g2', 'g4', 1), W('w11', 'g3', 'g5', 0), W('w12', 'g4', 'g6', 0)] },
  osc: { nextId: 20, gates: [G('g1', 'CLOCK', 3, 3, { label: 'Clock' }), G('g2', 'LED', 12, 3), G('g3', 'NOT', 3, 10, { label: 'Self-feedback' }), G('g4', 'LED', 12, 10)],
    wires: [W('w5', 'g1', 'g2', 0), W('w6', 'g3', 'g3', 0), W('w7', 'g3', 'g4', 0)] }
};
$('preset').addEventListener('change', e => {
  const p = PRESETS[e.target.value]; if (!p) return;
  loadCircuit(JSON.parse(JSON.stringify(p))); e.target.value = ''; say('Preset loaded. Toggle the inputs and watch the LEDs.');
});

/* ---------- pointer interaction (delegated on the svg) ---------- */
function handlePin(gateId, kind, idx) {
  if (kind === 'out') {
    pending = pending && pending.from === gateId ? null : { from: gateId };
    say(pending ? 'Now click an input pin to finish the wire.' : 'Wire cancelled.'); render(); return;
  }
  if (!pending) { say('Start from an output pin (right side of a gate).'); return; }
  connect(pending.from, gateId, +idx); pending = null; commit(); say('Wire connected.');
}
svg.addEventListener('pointerdown', e => {
  const t = e.target, pos = toBoard(e); mouse = pos;
  if (placing) {
    const ty = TYPES[placing], x = clampCell(Math.round(pos.x / CELL - ty.w / 2), COLS - ty.w), y = clampCell(Math.round(pos.y / CELL - ty.h / 2), ROWS - ty.h);
    if (overlaps(null, x, y, placing)) { say('That spot is taken. Pick an empty cell.', true); return; }
    const g = addGate(placing, x, y); selected = g.id; if (!e.shiftKey) placing = null; commit(); say(g.type + ' placed.'); return;
  }
  const pin = t.closest('[data-pin]'), wireEl = t.closest('[data-wire]'), gEl = t.closest('[data-gate]');
  if (pin) { handlePin(pin.dataset.gate, pin.dataset.pin, pin.dataset.idx); return; }
  if (wireEl) { deleteWire(wireEl.dataset.wire); return; }
  if (gEl) {
    const g = gates.get(gEl.dataset.gate); selected = g.id;
    drag = { id: g.id, dx: pos.x - g.x * CELL, dy: pos.y - g.y * CELL, moved: false };
    svg.setPointerCapture(e.pointerId); render(); return;
  }
  selected = null; pending = null; render();
});
svg.addEventListener('pointermove', e => {
  const pos = toBoard(e); mouse = pos;
  if (drag) {
    const g = gates.get(drag.id); if (!g) return; const t = TYPES[g.type];
    const x = clampCell(Math.round((pos.x - drag.dx) / CELL), COLS - t.w), y = clampCell(Math.round((pos.y - drag.dy) / CELL), ROWS - t.h);
    if ((x !== g.x || y !== g.y) && !overlaps(g.id, x, y, g.type)) { g.x = x; g.y = y; drag.moved = true; render(); }
  } else if (pending) render();
});
function endDrag(e) {
  if (!drag) return;
  const g = gates.get(drag.id);
  if (g && !drag.moved && g.type === 'INPUT') { g.on = !g.on; values.set(g.id, g.on ? 1 : 0); say(`Input set to ${g.on ? 1 : 0}.`); }
  drag = null; try { svg.releasePointerCapture(e.pointerId); } catch { /* already released */ }
  commit();
}
svg.addEventListener('pointerup', endDrag);
svg.addEventListener('pointercancel', endDrag);

document.addEventListener('keydown', e => {
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { e.preventDefault(); deleteGate(selected); }
  if (e.key === 'Escape') { placing = null; pending = null; selected = null; render(); say('Cancelled.'); }
});

/* ---------- toolbar ---------- */
$('palette').addEventListener('click', e => {
  const b = e.target.closest('[data-type]'); if (!b) return;
  placing = placing === b.dataset.type ? null : b.dataset.type; pending = null; render();
  say(placing ? `Click the board to place ${placing}. Hold Shift to place several.` : 'Placement cancelled.');
});
$('delete').addEventListener('click', () => selected ? deleteGate(selected) : say('Select a gate first.', true));
$('clear').addEventListener('click', () => { gates.clear(); wires.clear(); values.clear(); selected = pending = null; uid = 1; tick = 0; $('tickOut').textContent = 0; commit(); say('Board cleared.'); });
$('play').addEventListener('click', () => setPlaying(!playing));
$('step').addEventListener('click', () => { setPlaying(false); stepSimulation(); render(); });
$('reset').addEventListener('click', () => { resetValues(); render(); say('Simulation reset to tick 0.'); });
$('speed').addEventListener('input', e => { speed = +e.target.value; $('speedOut').textContent = speed + ' ticks/s'; });
function setPlaying(p) { playing = p; $('play').textContent = p ? 'Pause' : 'Play'; last = performance.now(); acc = 0; }

$('export').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(serialize(), null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = 'gatecraft-circuit.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000); say('Exported gatecraft-circuit.json.');
});
$('importBtn').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { loadCircuit(JSON.parse(await f.text())); say(`Imported ${f.name}.`); }
  catch (err) { say('Import failed: ' + err.message, true); }
});

/* ---------- main loop + boot ---------- */
function loop(t) {
  raf = requestAnimationFrame(loop);
  if (!playing) { last = t; return; }
  acc += t - last; last = t;
  const iv = 1000 / speed; let n = 0;
  while (acc >= iv && n < 5) { stepSimulation(); acc -= iv; n++; }
  if (acc > iv * 5) acc = 0;
  if (n) render();
}
window.addEventListener('beforeunload', () => cancelAnimationFrame(raf));

(function boot() {
  let data = null;
  try { data = JSON.parse(localStorage.getItem(SAVE_KEY)); } catch { /* ignore */ }
  try { loadCircuit(data && data.gates ? data : JSON.parse(JSON.stringify(PRESETS.sr))); }
  catch { loadCircuit(JSON.parse(JSON.stringify(PRESETS.sr))); }
  raf = requestAnimationFrame(loop);
})();
