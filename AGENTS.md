# WebMidiEditors — Design Guidelines & Architecture

## 1. Repo, Stack & Shared `common/` Architecture

- **Location:** `/Users/poly/src/c/Synthestra/Tools/WebMidiEditors/` (SVN monotree mirrored to GitHub Pages).
- **Zero-build static web app:** Vanilla HTML, CSS, and ES modules; directly hostable via `python3 -m http.server` or GitHub Pages.
- **Strictly synth-agnostic `common/` layer** (zero synth names, IDs, or synth-specific conditionals in `common/`):
  - `styles.css` — dark rack-mount `.chassis` with wood side cheeks, red top accent stripe, LEDs, monospace readouts, grid/module/subpanel layout, controls, sidebar, modals, and monitor.
  - `webmidi-host.js` — Web MIDI SysEx init, port auto-matching, reconnect, status pill, and fallback banner.
  - `bank-store-factory.js` — `localStorage` working group, archive shelf, scratch persistence, `.json` serialization, multi-SysEx stream decoder, and IndexedDB file handle store.
  - `param-controls.js` — slider, toggle, inline toggle+slider, bitmask, segmented, and select builders + 3-state A/B parameter badges.
  - `archive-browser.js` — `Archive & New` and `Group Archive & Patch Browser` modals (audition, pull slot, load whole group).
  - `group-file-io.js` — `.json` / `.syx` Open, Save, Save As, Export `.syx`, remembered handle restore, dirty status pill, and `Cmd/Ctrl+S`.
  - `file-io.js` — File System Access API wrappers (single leading dot extensions: `['.json']`, `['.syx']`) + download fallback.
  - `kbd-play.js` — `Qwerty Play` keyboard controller, octave shift, `Audition C4`, and `Esc` All Notes Off.
  - `dialogs.js` — shared styled `Unsaved Scratch Changes` modal (`Discard Changes`, `Cancel`, `Store To…`, `Store to XXX`), also reused for unsaved Patch Group switches.
  - `ui-helpers.js` — ADSR SVG preview renderer and bounded MIDI traffic monitor logger.
- **Per-synth folder layout:** `<Synth>/index.html`, `<Synth>/<synth>-midi.js` (protocol, parameter table, codec, Init templates), `<Synth>/bank-store.js` (thin config around `createBankStore`), `<Synth>/app.js` (editor wiring), and optional `<Synth>/<synth>MidiImplementation.html` (monospace reference documenting hardware quirks).
- **Root launcher (`index.html`):** Pure HTML (no inline CSS/JS) reusing `.chassis` / `.btn` from `common/styles.css` with plain `target="webmidi-editor-<synth>"` links. Each editor sets `window.name = 'webmidi-editor-<synth>'` so clicking a launcher focuses an already-open tab.
- **Offline verification:** Each editor has JSC codec/bank round-trip tests, a Python DOM ID/container audit, and a headless JSC `boot()` smoke test.

## 2. Voice Control Philosophy ("Hero" Panel + Full Parameter Coverage)

- **~30–40 "hero" controls above the fold:** Surface the most musically immediate parameters first (oscillators, mix, filter + drive, filter/amp ADSRs, core LFO/mod, built-in FX) so complex synths feel as immediate and fun as the Sequential Circuits MAX.
- **Every editor must implement all hardware parameters:** Place the remaining parameters (full mod matrices, extra envelopes/LFOs/filters, ramps, tracking gens, arp, hidden menus) in a collapsible **Deep Dive** drawer below the Synth Grid. *(Current status: `Blofeld/` is still in progress — its hero panel is running and its 383-byte codec preserves all bytes losslessly, while its Deep Dive drawer is not yet built.)*
- **Lossless raw patch preservation:** Store the full raw hardware payload verbatim (e.g., Blofeld's 383 bytes, Pro-800's tuning/chord tables) and patch edited offsets in place so Fetch → Edit → Store never destroys hidden or Deep Dive parameters.
- **Complete, factory-null Init templates:** `Init` buttons (`Init Saw`, `Init Brass` / `Init WT`, `Init Pad`) must initialize **every byte** cleanly from neutral/factory defaults (including hidden FX sub-params, open Filter 2 cutoff, neutral bipolar `64`s, keytrack, and pan centers) so nothing leaks from previous patches and enabling FX/filters immediately sounds musical.
- **Hardware honesty over magic abstractions:** Map controls 1-to-1 to real hardware parameters rather than silently inventing fake macro behavior (e.g., expose both `Source` and `Amount` on Blofeld's dedicated mod lanes; keep `Glide` enable and `Glide Time` as two honest parameters so fetched patches retain stored times).
- **Intuitive polarity & labels:** Invert sliders in UI where hardware polarity feels backwards (e.g., Matrix-1000 `#20` Mix, Pro-800 LFO speed), and prefer plain musical labels (`Glide Time` where higher = slower).
- **Zero silent-patch traps:** Provide musical Init templates, an optional `1-Osc Mode` shortcut, a musical `Randomize`, and live inline SVG ADSR previews.

## 3. Layout Grammar & Control Conventions

- **Terminology:**
  - **Synth Grid** (`.synth-grid`): 2-column CSS grid (`1.65fr 1fr`; supports `.module-span` for full-width rows such as `[x][x]` over `[xxxx]`).
  - **Module** (`.module`): Colored-top outer panels with consistent color/role muscle memory across editors:
    - **Red** (`.module-osc`, top-left): Oscillators & Mix
    - **Amber** (`.module-lfo`, top-right): LFO, Mod & FX
    - **Cyan** (`.module-filter`, bottom-left): Filter & Filter Env
    - **Green** (`.module-amp`, bottom-right): Amplifier Env & Voice/Output
  - **Subpanel** (`.subpanel`, `.subpanel-span`): Inner dark bordered boxes inside a Module holding `.param-list` (1-col) or `.param-grid-2` (2-col) parameter containers.
- **No focus-stealing `<select>` dropdowns inside parameter Modules:** Dropdowns grab keyboard focus and break `Qwerty Play`. Instead use:
  - **Segmented rectangle buttons** (`control: 'segmented'`) for discrete choices of **≤ 6 options** (e.g., LFO shapes, FX 1 types, Unisono).
  - **Sliders with live named value readouts** (`control: 'slider'` + `formatValue`) for larger discrete lists (e.g., wavetables, filter types, mod sources, FX 2 types).
  - **Inline toggle + slider** (`inlineWithSlider` + `inlineToggleId`) for Enable + Rate/Depth pairs (e.g., `Glide` + `Glide Time`) so two honest hardware parameters occupy one GUI row with independent badges.
- **Parameter badges (`.param-num`):** Every parameter shows its hardware ID / CC / byte offset badge, which doubles as a **3-state per-parameter A/B control**:
  - Neutral (unchanged from loaded `cleanPatch`).
  - **Amber (`.modified`):** edited; clicking reverts just that parameter to `cleanPatch` and stashes the edit.
  - **Grey-green (`.reverted`):** reverted to original with a stashed edit; clicking reclaims the live edit.
  - Badges stay visible at a steady width (no layout shift when clicked).

## 4. Disconnected Scratch Buffer, Compare & Live Sync

- **Scratch Buffer model:** All edits modify a browser-persisted Scratch Buffer (`localStorage`) and **always send live** when MIDI Out is connected (no live-send checkbox; silently skipped offline; gently throttled for vintage DIN MIDI).
- **Explicit Store only:** Edits never auto-overwrite sidebar slots or synth user slots until you explicitly click `Store to XXX`, `Store To…`, or `Store Group`.
- **Edit Buffer vs. reserved Scratch slot:**
  - Synths with a true Edit Buffer SysEx (Matrix-1000 `0DH`, Blofeld `7F 00`) use it directly for `Resend`, `Compare`, and Archive `Audition`.
  - Synths without one reserve the last user slot as live Scratchpad (MAX `#99`, Pro-800 `D99`) and note that clearly in the UI.
- **Top-bar anatomy:**
  - **Header:** Brand badge · `MIDI In` / `MIDI Out` / `Ch` / `Refresh` / Status pill.
  - **Toolbar:** `☰ Group` toggle · LED slot readout (`USR`/`ROM`/`BUF`/`SCR`) · `From:` origin pill (bare slot code like `#80` or `A001` for user slots; tag only read-only `ROM`, `Edit Buffer`, `Init`, etc.) + `● Edited` indicator · `Patch Name` input · `Fetch…` · *(right)* `Resend` · `Store to XXX` (when origin is writable) · `Store To…` (modal with slot picker + editable name).
  - **Utility Strip:** `Compare` · `Revert` · `♪ Audition C4` · `Qwerty Play` + octave `−/+` · `Follow Knobs` (where hardware transmits knob changes, persisted in prefs) · Init templates · `Randomize` · `Import .syx` · `Export .syx` · status toast.
- **Compare & Revert:**
  - **`Compare`:** Toggles A/B between live edits and `cleanPatch`, sends the compared patch to the synth, dims/locks the panel (`.editor-comparing`) while viewing original, and shows grey-green badges on modified params.
  - **`Revert`:** Reverts immediately to `cleanPatch` with no native browser `confirm()` popup. *(If confirmation is ever added later, use our shared styled modal.)*
- **Unsaved Changes guard:** Leaving a dirty Scratch buffer (clicking another slot, Init, Randomize, Fetch, Import, Open, Archive & New, switching Bank Range) opens our styled `Unsaved Scratch Changes` modal (`Discard Changes`, `Cancel`, `Store To…`, `Store to XXX`).
- **Fetch asserts immediately:** Fetching a preset immediately loads it onto the synth's live voice so you hear it right away.

## 5. Patch Group Sidebar, Nomenclature & Hardware Sync

- **Strict Nomenclature:**
  - **Bank:** Strictly the synth's hardware MIDI banks (Bank 0–9, Bank A–D, Bank A–H, selected via Bank Select).
  - **Patch Group / Group:** Our sidebar working collection, disk files, and archives (`☰ Group`, `PATCH GROUP`, `Store Group`, `Fetch Group`, `Group Archive`, `Load Entire Group`).
  - **Live Scratchpad:** `Resend` (plus implicit live parameter sends).
  - **Hardware User Slots:** `Fetch…`, `Fetch Group`, `Store to XXX`, `Store To…`, `Store Group`. Reserve the term `"RAM"` strictly for MAX's volatile power-off caveat.
  - **Disk / Local Shelf:** `Open…`, `Save`, `Save As…`, `Import .syx`, `Export .syx`, `Archive & New`, `Archive (N)`.
- **Group sizing:** Pick a compact slot count that divides hardware banks cleanly (~16–20 slots: 19 for MAX `80–98`, 20 for Matrix-1000 & Pro-800, 16 for Blofeld's 128-patch banks `A001–H128`).
- **Range switching (`Range` dropdown):**
  - Guards unsaved Scratch changes *and* unsaved Group changes (using the shared styled modal with `Store Group`, `Save to Disk…`, `Discard Changes`, `Cancel`).
  - Clears the previous group's phantom names immediately, unlinks the disk file, and auto-fetches the new range if MIDI In & Out are connected.
- **Option/Alt-click `Store Group To…`:** Hide cross-range storing behind `Option/Alt`-clicking `Store Group`, with live button text preview (`Store Group` ↔ `Store Group To…`) while `Alt` is held.
- **Sidebar slot rows (`.bank-slot-row`):**
  - Click loads into Scratch; double-click or `✎` button renames inline; drag-and-drop swaps slots.
  - Status dot (`.slot-dot`): **green (`.synced`)** when synced with hardware, **orange (`.modified`)** when stored locally *or* when Scratch has unsaved edits relative to that active slot, dim when empty.
- **Empty slots & hardware quirks:** Respect each synth's real empty-slot, flash-write, ACK, slew, and LCD quirks (e.g., MAX volatile RAM; Matrix-1000 Memory Protect; Pro-800 FW 1.4.4+, `F0 F7` empty replies, `/empty` sentinel, 11-bit CC + MSB slew delay; Blofeld 180 ms fetch cooldown + retry, 260 ms flash write pacing, no PC immediately after `SNDD` Store). Document quirks clearly in tooltips/modals and `<synth>MidiImplementation.html`.
- **Names:** Store up to 40 mixed-case chars in `.json` bank files; pack hardware-length ASCII (8 or 16 chars) into `.syx`; preserve local sidebar names on synths whose hardware strips patch names.

## 6. Qwerty Play & Planned Work

- **Current `Qwerty Play`:** Right-to-left 40-semitone 4-row major-thirds isomorphic layout (`/;p0.lo9,ki8mju7nhy6bgt5vfr4cde3xsw2zaq1`), tracked by physical `e.code`, `[` / `]` octave shift, `Esc` All Notes Off.
- **Planned / in progress:**
  - Complete the `Blofeld/` Deep Dive drawer (Osc 3, Ring Mod, Filter 2, Env 3/4, LFO 2/3, 16-slot Mod Matrix, Modifiers, FX deep params, Arpeggiator, Voice Allocation).
  - `Qwerty Play` layout selector (isomorphic vs. standard piano-row, etc.).
  - Optional synth-level header mode toggle (`Single` / `Multi` + `Part 1–16`) for multitimbral synths (MAX, Blofeld, K1r).
  - Optional "auto-save changes back to editable origin slot" toggle.
