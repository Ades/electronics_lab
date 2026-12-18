# Electronics Lab

A graphical electronics simulator that runs in the browser with no build step and no dependencies.

**Start:** open `index.html` in Chrome, Edge, Firefox or Safari.

## Features

- **Schematic editor.** Drag parts from the palette and drag from a pin to draw a wire. You get undo/redo, copy/paste, rotate/flip, box select, pan and zoom. You can choose IEC (European) or ANSI (American) symbols.
- **Components.**
  - Sources: ground, supply rail, DC source, battery, signal generator (sine/square/triangle/sawtooth), current source.
  - Passive: R, C, electrolytic C, L, potentiometer, photoresistor (LDR, with an illuminance slider), lamp.
  - Semiconductors: diode, 1N4148, BAT85 (Schottky), Zener, LED, NPN/PNP, BC547 (A/B/C), N/P-MOSFET, op-amp.
  - Switches: toggle switch, push button, changeover switch.
  - Logic: gates with 2–4 inputs, logic input/output, clock, 7-segment display, EEPROM (AT28C64B) whose contents are written as a table – raw bytes or named microcode signals per opcode and T-state.
- **Standard ICs** (54) with their real pinouts and pin numbers. Each IC needs its supply pins connected to work.
  - Analog, timer & power: NE555, LM358, LM741, CA3240, LM393 comparator, LM7805 regulator.
  - 74xx gates: 00, 02, 04, 08, 10, 11, 14 (Schmitt), 20, 27, 32, 86, 125 (tri-state).
  - 74xx flip-flops, counters & registers: 74, 112 (JK), 174, 175, 160, 161, 163 (sync. clear), 192, 193 (up/down), 90, 93 (ripple), 164, 165, 595 (shift registers).
  - 74xx decoders, mux & arithmetic: 138, 139, 42, 47 (7-segment, active low), 151, 153, 157, 257 (3-state mux), 85 (comparator), 283 and 83 (adders), 181 (4-bit ALU).
  - 4000 CMOS: 4001, 4011, 4069, 4070, 4071, 4081, 4013, 4017, 4076 (4-bit register with 3-state outputs), 4511.
  - Unconnected active-low control pins (~CLR, ~LOAD, ~LT, …) are held inactive by weak internal pull-ups.
- **Custom ICs**
  - *Logic expressions*, for example `S = A ^ B ^ CIN`. Use `Q = D @ CLK` to make a register on the rising edge (`@ !CLK` for the falling edge). Internal signals are allowed.
  - *Sub-circuit*: build a circuit, mark its external pins with **IC port** parts, then choose **New IC → From circuit**.
  - Custom ICs are saved in the browser. A saved circuit file includes the custom ICs it uses. You can export and import IC definitions.
- **Measurement**
  - Hover over a wire or part to see live V, I and P. The inspector panel shows the same values for the selected part.
  - Voltmeters and ammeters show their readings on the schematic.
  - Wires are coloured by voltage.
- **Oscilloscope**
  - Shows voltages and currents on several channels. Add a channel with a scope probe, or right-click a part or wire and choose **Plot …**.
  - Roll or trigger mode, automatic or fixed V/div, a cursor read-out, and p-p, average and frequency for each channel.
- **Data table**
  - Record voltages, currents, power, node voltages and component values as table columns: by hand (**Record** / `M`), automatically at a simulation-time interval, or with a **parameter sweep** that steps a component value and records one row per step (e.g. diode I–U curves).
  - Plot any column against any other (two Y-axes when the units differ) and export to CSV. The table is saved with the circuit.
- **Digital oscilloscope mode** shows logic-analyser lanes with an adjustable threshold and an optional bus lane that decodes the channels as a binary number.
- **Challenges.** 24 guided build exercises in six themes, each ordered from beginner to advanced:
  - *DC basics:* light an LED, Ohm's law with meters, voltage divider, series and parallel, potentiometer dimmer.
  - *Diodes & power supplies:* half-wave rectifier, Zener regulator, bridge rectifier, 5 V supply with a 7805.
  - *Transistors:* BJT switch, MOSFET switch with pull-down, automatic night light.
  - *Capacitors & timing:* RC charging, RC low-/high-pass filters, 555 blinker, 555 one-shot timer.
  - *Op-amps:* non-inverting amplifier, inverting amplifier with virtual ground, comparator and PWM.
  - *Digital logic:* switches as AND/OR, NAND is universal, binary full adder, SR latch, binary/decade counter.
  - *4-bit computer* (lab sessions 1–4 of the computer-architecture course): the clock, registers, a bus with a four-word RAM, the ALU of gates, the 74LS181 ALU with a status register, the program counter with the X/Y registers, a hardwired control unit with T-state sequencer, instruction register and decoder, and the microcoded control unit with two EEPROMs.
  - A panel over the canvas shows one step at a time and checks your circuit live (connections, values, measured voltages and currents, frequency response, pulse timing, logic truth tables) with hints when something is wrong. Part names in the text are clickable to place the part. The chooser can filter by level, progress is saved in the browser, and each challenge can show its solution.
  - **User id.** Type a user id in the small field under the title and press Enter: that user's challenge progress is loaded from the server, and every change is saved there. Clear the field to log out (the progress is cleared and nothing is loaded). Without a user id, progress stays in the browser only.
- **CircuiTikZ export.** Produces a complete standalone `.tex` document or just the `circuitikz` environment, in European or American style.

## Simulation engine

The engine uses Modified Nodal Analysis with trapezoidal or backward-Euler integration and Newton–Raphson for nonlinear parts. Diodes and BJTs use pn-junction limiting. MOSFETs use the level-1 model, and op-amps saturate smoothly at the rails. Digital ICs are behavioural blocks with push-pull outputs.

## Files

| File | Purpose |
| --- | --- |
| `js/sim.js` | MNA engine and device models |
| `js/components.js` | Component symbols, models and measurements |
| `js/ics.js` | Standard ICs, custom-IC registry, logic-expression compiler |
| `js/circuit.js` | Connectivity, netlist building (incl. sub-circuits), save/load |
| `js/editor.js`, `js/render.js` | Canvas editor and drawing |
| `js/scope.js` | Oscilloscope (analog and digital modes) |
| `js/datatable.js` | Data table, plot, parameter sweep, CSV export |
| `js/tikz.js` | CircuiTikZ exporter |
| `js/challenges.js` | Guided challenges: step texts, live checks, reference solutions, step panel |
| `js/labs.js`, `js/computer.js` | Course labs as challenges: DA215A Elektronik (Swedish) and the 4-bit computer |
| `js/ui.js`, `js/main.js` | Panels, dialogs, application controller |
| `server/server.js` | Small Node API (`GET`/`PUT /api/state/:user`) storing challenge progress in PostgreSQL (schema in `server/schema.sql`) |

## Progress server

```sh
cd server && npm install
DATABASE_URL=postgresql://USER:PASSWORD@postgres.mau.se:55432/aq5772 STATIC_ROOT=.. node server.js   # http://localhost:3000
```

With `STATIC_ROOT` set it also serves the site, for local development. In production (`deploy.sh`) Caddy sends `/api/*` to it. Opened as a plain file, the app works as before; only the user-id login needs the server.

## Tests

```sh
node test/simtest.js                # simulator checks (RC, rectifier, BJT, op-amp, 555, logic, ICs, …)
node test/ictest.js                 # functional checks of the standard IC library
node test/componenttest.js          # component registry, pins and the behaviour of the basic parts
node test/parttest.js               # parts added for the DA215A labs
node test/challengetest.js          # replays every challenge on its reference solution and checks each step
node test/spicetest.js              # compares the operating point of every analog solution (and pot sweeps) with ngspice (brew install ngspice; skipped without it)
node test/tikzexport.js /tmp/out    # writes .tex files for the examples and every component
```
