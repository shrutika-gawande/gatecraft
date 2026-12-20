# GateCraft (Lite)

Digital logic simulator in vanilla HTML/CSS/JS on an SVG 32×20 grid. Place, drag, wire and delete gates, run a double-buffered tick simulation, and save/load circuits as JSON.

**Live site:** https://shrutika-gawande.github.io/gatecraft/

**Screenshots / recording:**

<img width="947" height="910" alt="image" src="https://github.com/user-attachments/assets/74f92c22-a4df-4648-b742-8be25d68fadb" />

## Features
- Components: Toggle input, Clock, AND, OR, XOR, NOT, NAND, NOR, LED.
- Click an output pin, then an input pin, to wire. Click a wire to delete it. An input pin accepts one wire. Feedback and self-loops are allowed.
- Drag gates (snapped to the grid, no overlap). Select + Delete key (or button) removes a gate.
- HIGH is bright green with a glow, LOW is dim grey, on wires, pins and LEDs.
- Play / Pause / Step / Reset, speed 1–20 ticks per second.
- Presets: SR latch (2 NOR gates), Half adder, Oscillators. Export / import JSON, auto-save to `localStorage`.

## Simulation loop
`values: Map<gateId, 0|1>` is the state as of the last tick. `stepSimulation()` builds `into` (which gate drives each input pin), reads **only** `values`, writes **only** a fresh `next` map, then does `values = next; tick++`. There is no recursion, so feedback cannot overflow the stack. Unconnected inputs read 0. A gate output reaches the next gate one tick later.

## JSON schema
```json
{
  "version": 1,
  "nextId": 20,
  "gates": [{ "id": "g1", "type": "NOR", "x": 12, "y": 3, "on": true, "label": "Q" }],
  "wires": [{ "id": "w7", "from": "g1", "to": "g3", "pin": 0 }]
}
```
`x, y` are grid cells (top-left). `type` is one of INPUT, CLOCK, AND, OR, XOR, NOT, NAND, NOR, LED. `on` is only used by INPUT. `from` is the gate whose output drives the wire, `to` and `pin` the receiving gate and input index. Imports are fully validated by `parseCircuit()` before any state is changed.

## Question 01
SR latch preset: `R` (g1) = 0, `S` (g2) = 1, `Q` = NOR(R, Q̅), `Q̅` = NOR(S, Q). Starting `values = {R:0, S:1, Q:0, Q̅:0}`.

**Tick 1.** `next` starts empty. For `Q`, `into` gives inputs `values.get('R') = 0` and `values.get('Q̅') = 0`, so `next.set('Q', 1)`. For `Q̅`, the inputs are `values.get('S') = 1` and `values.get('Q') = 0` (the **old** Q), so `next.set('Q̅', 0)`. Then `values = next` gives `{Q:1, Q̅:0}`.
**Tick 2.** `Q` = NOR(0, 0) = 1, `Q̅` = NOR(1, values.get('Q') = 1) = 0. Same state, so it is stable. Set `S` to 0 and `Q` stays 1 (NOR(0, 0)) and `Q̅` stays 0 (NOR(0, 1)): the latch remembers.

If wire values were updated directly instead of using `next`: the loop would read some inputs from the **new** tick and some from the old one depending on the order gates are iterated in. In tick 1 `Q̅` would see the freshly written `Q = 1` immediately. Results would depend on Map insertion order, simultaneous behaviour would be lost (the oscillator and latch settling would change with the order gates were placed), and feedback circuits would behave differently after being saved and re-imported in another order. A recursive `getOutput()` would instead never terminate on the Q ↔ Q̅ loop and throw "Maximum call stack size exceeded".

## Question 02
`deleteGate(id)` with 3 attached wires:
1. Loops over a copy of `wires` and calls `wires.delete()` for every wire where `from === id || to === id`, so all 3 go, with no dangling `from` / `to`.
2. `gates.delete(id)` and `values.delete(id)` remove the gate and its stored output.
3. Clears `selected`, `pending` (a half-made wire from this gate) and `drag` if they pointed at it.
4. `commit()` saves to `localStorage` and calls `render()`, which empties and rebuilds `#gWires` and `#gGates`, so the gate body, its pins, the 3 wire paths and their click-hit paths disappear from the screen. The status line reports "Deleted NOR and 3 attached wires."

ID clashes: ids come from one counter (`newId()` returns `'g' + uid++` or `'w' + uid++`). The counter is saved as `nextId`. On import `parseCircuit()` sets `nextId = max(file.nextId, highest number found in any imported gate or wire id + 1)`, so a gate placed after an import can never reuse an imported id, even if the file's `nextId` was missing or too low. Duplicate ids inside a file are rejected.
