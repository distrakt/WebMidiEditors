# WebMidiEditors — Design Guidelines & Architecture

## 1. Repo, Stack & Shared `common/` Architecture

- **Location:** `/Users/poly/src/c/Synthestra/Tools/WebMidiEditors/` (SVN monotree mirrored to GitHub Pages).
- **Zero-build static web app:** Vanilla HTML, CSS, and ES modules; directly hostable via `python3 -m http.server` or GitHub Pages.
- **Strictly synth-agnostic `common/` layer** (zero synth names, IDs, or synth-specific conditionals in `common/`):
  - `styles.css` — dark rack-mount `.chassis` with wood side cheeks, red top accent stripe, LEDs, monospace readouts, grid/module/subpanel layout, controls, Hero status pills, two-column sidebar dots, in-place synth status/progress strip, modals, and monitor.
  - `spec.css` — shared zero-JS, print-friendly stylesheet for per-synth MIDI Implementation & Field Guides (dark header, 6-card summary, TOC, sticky tables, `<pre class="wire">`, `.enum-grid`, `.callout.errata`/`.quirk`/`.tip`).
  - `webmidi-host.js` — Web MIDI SysEx init, optional global `Keyboard` input + `From Synth` / `To Synth` port auto-matching, shared-port input routing, reconnect, status pill, and fallback banner.
  - `bank-store-factory.js` — `localStorage` working group, archive shelf, scratch persistence, `.json` serialization, packed-hex SysEx helpers (`bytesToPackedHex`, `packedHexToBytes`), multi-SysEx stream decoder, and IndexedDB file handle store.
  - `param-controls.js` — slider, toggle, inline toggle+slider, bitmask, segmented, and select builders, `setVisible(id, visible)` for dynamic controls, and 3-state A/B parameter badges.
  - `archive-browser.js` — disk-only **Pull Patches from File** modal (open `.json`/`.syx` reference files from disk, audition single patches, cherry-pick `Pull → slot`, or load whole group; zero hidden `localStorage` archive shelf).
  - `group-file-io.js` — `.json` / `.syx` Open, Save, Save As (preserving folder via `startIn`), Export `.syx`, remembered handle restore, unified editable filename bar (`docDot` + `docNameInput`), `getSuggestedFilename`, `beforeSave` / `onAfterSave` / `guardUnsavedGroup` hooks, and `Cmd/Ctrl+S`.
  - `editor-engine.js` — shared synth-agnostic editor lifecycle engine (`createEditorEngine(driver)`): Web MIDI host, prefs & scratch persistence, param controls, envelope SVG previews, Compare A/B & Revert, Init/Randomize, single & multi-patch `.syx` I/O, Patch Group sidebar, Document ↔ Disk file I/O, Archive Browser, Unsaved guards, Store/Fetch/Alt-Store-Group modals, bulk Store/Fetch loops, Deep Dive tabs, and Qwerty Play.
  - `editor-chrome.js` — shared synth-agnostic data-driven shell & layout renderer (`mountEditorChrome(driver)`): builds the entire outer chrome (header, MIDI bar, toolbar, utility strip, sidebar, SysEx monitor, and modals) plus `<main class="synth-grid">` and optional Deep Dive drawer from `driver.chrome`, with `{ kind: 'html' }` / `extraHtml` escape hatches for custom synth-specific HTML.
  - `group-sidebar.js` — Option C two-column dot matrix (`💻` Group/Disk vs. `🎹` Synth slot), dynamic tooltips, drag-to-swap, inline rename, centralized **Clear** button (disabled unless a populated Group slot is selected, always confirms), in-place 24px Synth sync/progress strip, unified filename input wiring (`suggestGroupFilename`), and `Alt`-key `Store Group To…` preview.
  - `file-io.js` — File System Access API wrappers (single leading dot extensions: `['.json']`, `['.syx']`; optional `startIn` handle) + download fallback.
  - `kbd-play.js` — `Qwerty Play` keyboard controller, octave shift, `Audition C4`, and `Esc` All Notes Off.
  - `dialogs.js` — shared styled `<dialog>` modal (`createUnsavedDialog`) with optional right-aligned footer checkbox (`.modal-footer-stack`), plus `createUnsavedGuards()` standardizing `guardUnsavedChanges`, `guardUnsavedGroup`, `beforeSave`, `confirmClearSlot`, and `confirmDeleteArchive` across editors (zero native browser `confirm()` popups anywhere).
  - `ui-helpers.js` — ADSR SVG preview renderer and bounded MIDI traffic monitor logger.
- **Per-synth folder layout:** `<Synth>/index.html` (minimal ~14-line `<div id="editor-root"></div>` entry shell), `<Synth>/<synth>-midi.js` (protocol, parameter table, codec, Init templates), `<Synth>/bank-store.js` (thin config around `createBankStore`), `<Synth>/app.js` (declarative driver + `chrome`/`layout` spec + hardware protocol callbacks calling `createEditorEngine`), and `<Synth>/<synth>MidiImplementation.html` (standardized 8-section static HTML reference using `../common/spec.css`: `#sec-1` Memory & Addressing, `#sec-2` Connection & Timing, `#sec-3` Wire Protocol, `#sec-4` Patch Memory Map, `#sec-5` Parameter Table, `#sec-6` Lookup Tables, `#sec-7` Quirks & Errata, `#sec-8` Test Vectors & Init).
- **Root launcher (`index.html`):** Pure HTML (no inline CSS/JS) reusing `.chassis` / `.btn` from `common/styles.css` with plain `target="webmidi-editor-<synth>"` links, plus a second same-width wood-sided collapsible **Introduction** rack (amber `?` badge + native `<details>` built from `userNotes.txt`). Each editor sets `window.name = 'webmidi-editor-<synth>'` so clicking a launcher focuses an already-open tab.
- **Offline verification (`tests/`):** Run `bash /Users/poly/src/c/Synthestra/Tools/WebMidiEditors/tests/run_all.sh` after edits. Covers hygiene checks (no native `confirm()`, synth-agnostic `common/*.js`), JSC codec/bank round-trip tests, Python DOM ID/container audits, and headless JSC `boot()` smoke tests for all seven editors.

## 2. Voice Control Philosophy ("Hero" Panel + Full Parameter Coverage)

- **~30–40 "hero" controls above the fold:** Surface the most musically immediate parameters first (oscillators, mix, filter + drive, filter/amp ADSRs, core LFO/mod, built-in FX) so complex synths feel as immediate and fun as the Sequential Circuits MAX.
- **Every editor must implement all hardware parameters:** Place the remaining parameters (full mod matrices, extra envelopes/LFOs/filters, ramps, tracking gens, arp, hidden menus) in a collapsible **Deep Dive** drawer below the Synth Grid. *(All eight editors — `Max/`, `Matrix1000/`, `Pro800/`, `Blofeld/`, `K4r/`, `XD5/`, `DeepMind12/`, and `JP8000/` — implement 100% of their single-patch hardware parameters.)*
- **Hero truthfulness for rich/cross-connected synths:** Never let hidden Deep Dive settings silently make a hero slider behave mysteriously on a fetched patch:
  - **Context-aware readouts:** Format hero values using active companion bytes (e.g., `CLK 1/8` when LFO Clocked is on, `48 · Tube` for Filter Drive, `Smp B:14` when a Sample Bank is active).
  - **Non-default Hero status pills (`.status-pill`):** Tiny clickable chips in subpanel headers that stay **invisible on Init patches** and appear only when a hidden parameter is non-default (`F2 ON`, `SERIAL`, `OSC→F2`, `MONO`, `SYNC→O3`, etc.). Clicking any pill opens Deep Dive straight to the relevant tab.
  - **Dynamic visibility (`setVisible`):** Show algorithm-switched or conditional parameters only when active (e.g., Blofeld's FX 1 & FX 2 sub-parameters, `Unisono Detune` only when `Unisono > Off`).
- **Lossless raw patch preservation:** Store the full raw hardware payload verbatim (e.g., Blofeld's 383 bytes, Pro-800's tuning/chord tables) and patch edited offsets in place so Fetch → Edit → Store never destroys hidden bytes.
- **Complete, factory-null Init templates:** `Init` buttons (`Init Saw`, `Init Brass` / `Init WT`, `Init Pad`) must initialize **every byte** cleanly from authentic neutral/factory defaults (including hidden FX sub-params, open Filter 2 cutoff, neutral bipolar `64`s, keytrack, and pan centers) so nothing leaks from previous patches and enabling FX/filters immediately sounds musical.
- **Hardware honesty over magic abstractions:** Map controls 1-to-1 to real hardware parameters rather than silently inventing fake macro behavior (e.g., expose both `Source` and `Amount` on dedicated mod lanes; keep `Glide` enable and `Glide Time` as two honest parameters so fetched patches retain stored times).
- **Intuitive polarity & labels:** Invert sliders in UI where hardware polarity feels backwards (e.g., Matrix-1000 `#20` Mix, Pro-800 LFO speed), and prefer plain musical labels (`Glide Time` where higher = slower).
- **Zero silent-patch traps:** Provide musical Init templates, an optional `1-Osc Mode` shortcut, a musical `Randomize`, and live inline SVG ADSR previews.

## 3. Layout Grammar & Control Conventions

- **Terminology:**
  - **Synth Grid** (`.synth-grid`): 2-column CSS grid (`1.65fr 1fr`; supports `.module-span` for full-width rows such as `[x][x]` over `[xxxx]`).
  - **Module** (`.module`): Colored-top outer panels with consistent color/role muscle memory across editors:
    - **Red** (`.module-osc`): Oscillators & Mix
    - **Amber** (`.module-lfo`): LFO & Mod Lanes
    - **Cyan** (`.module-filter`): Filter & Filter Env
    - **Green** (`.module-amp`): Amplifier Env & Voice/Output
    - **Violet** (`.module-fx`): Full-width Effects module (`.module-span`)
  - **Subpanel** (`.subpanel`, `.subpanel-span`): Inner dark bordered boxes inside a Module holding `.param-list` (1-col) or `.param-grid-2` (2-col) parameter containers.
- **No focus-stealing `<select>` dropdowns inside parameter Modules:** Dropdowns grab keyboard focus and break `Qwerty Play`. Instead use:
  - **Segmented rectangle buttons** (`control: 'segmented'`) for discrete choices of **≤ 6 options** (e.g., LFO shapes, FX 1 types, Unisono).
  - **Sliders with live named value readouts** (`control: 'slider'` + `formatValue`) for larger discrete lists (e.g., wavetables, filter types, mod sources, FX 2 types).
  - **Inline toggle + slider** (`inlineWithSlider` + `inlineToggleId`) for Enable + Rate/Depth pairs (e.g., `Glide` + `Glide Time`, `LFO Clocked` + `LFO Speed`) so two honest hardware parameters occupy one GUI row with independent badges.
  - **Exception for dense Deep Dive tables:** Compact `<select>` controls are allowed inside structured Deep Dive tables (Mod Matrix, Modifiers, 16-step Arp Pattern) provided every `<select>` calls `.blur()` immediately on `change` so `Qwerty Play` stays unblocked.
- **Parameter badges (`.param-num`):** Every parameter shows its hardware ID / CC / byte offset badge, which doubles as a **3-state per-parameter A/B control**:
  - Neutral (unchanged from loaded `cleanPatch`).
  - **Amber (`.modified`):** edited; clicking reverts just that parameter to `cleanPatch` and stashes the edit.
  - **Grey-green (`.reverted`):** reverted to original with a stashed edit; clicking reclaims the live edit.
  - Badges stay visible at a steady width (no layout shift when clicked).

## 4. Disconnected Scratch Buffer, Compare & Live Sync

- **Scratch Buffer model:** All edits modify a browser-persisted Scratch Buffer (`localStorage`) and **always send live** when MIDI Out is connected (no live-send checkbox; silently skipped offline; gently throttled for vintage DIN MIDI).
- **Explicit Save / Store only:** Edits never auto-overwrite Group slots, disk files, or synth hardware slots until you explicitly Save or Store.
- **Edit Buffer vs. reserved Scratch slot:**
  - Synths with a true Edit Buffer SysEx (Matrix-1000 `0DH`, Blofeld `7F 00`) use it directly for `Resend`, `Compare`, and Archive `Audition`.
  - Synths without one reserve the last user slot as live Scratchpad (MAX `#99`, Pro-800 `D99`) and note that clearly in the UI.
- **Top-bar anatomy:**
  - **Header:** Brand badge · `● Keyboard` (global external MIDI controller soft-thru remapped to `Ch`: Note On/Off, Poly & Channel Aftertouch, Pitch Bend, standard performance CCs) · `● From Synth` · `● To Synth` (each with a blinking green activity LED) · `Ch` · `Refresh` · Status pill.
  - **Toolbar:** `☰ Group` toggle · LED slot readout (`USR`/`ROM`/`BUF`/`SCR`) · `From:` origin pill (bare slot code like `#000` or `A001` for user slots; tag only read-only `ROM`, `Edit Buffer`, `Init`, etc.) + `● Edited` indicator · `Patch Name` input · `Fetch…` · *(right)* `Resend` · `Store → XXX` (plain primary button without decorative LED dot, shown when origin is writable) · `Store To…` (modal with slot picker, editable name, `Also store to <Synth> slot` checkbox, and dynamic `Store Patch` / `Save in Group` submit button).
  - **Utility Strip:** `Compare` · `Revert` · `♪ Audition C4` · `Qwerty Play` + octave `−/+` · `Follow Knobs` (where hardware transmits knob changes, persisted in prefs) · Init templates · `Randomize` · `Import .syx` · `Export .syx` · status toast.
  - **Tooltips & copy:** Refer consistently to the **"scratch patch"** (not "scratch buffer" or "scratchpad"), describe what each button does in plain terms without SysEx/hex/byte-count jargon (mention the borrowed scratch slot on MAX `#99` and Pro-800 `D99`).
- **Compare & Revert:**
  - **`Compare`:** Toggles A/B between live edits and `cleanPatch`, sends the compared patch to the synth, dims/locks the panel and Deep Dive drawer (`.editor-comparing`) while viewing original, and shows grey-green badges on modified params.
  - **`Revert`:** Reverts immediately to `cleanPatch` with no confirmation dialog.
- **No native browser `confirm()` popups:** Use our shared `540px` styled modal (`.modal-compact`) for all confirmations (`guardUnsavedChanges`, `guardUnsavedGroup`, `beforeSave`, `confirmClearSlot`, `confirmDeleteArchive`) with a single-row split footer and right-aligned checkbox in `.modal-footer-stack` directly above the primary action:
    - **Unsaved Scratch Changes:** `[x] Also store to <Synth> slot XXX` (remembered in prefs) switching the primary button between `Save in Group XXX` and `Save & Store to XXX`, beside `Save To…`, `Cancel`, and `Discard Changes`.
    - **Unsaved Group Changes:** `[x] Also store N unsynced slots to <Synth>` (shown only when unsynced slots exist and MIDI Out is connected; replaces separate hardware button and flashes only unsynced slots), switching between `Save Group` and `Save & Store Group`.
    - **`Save` (`Cmd/Ctrl+S`) while Scratch is dirty:** prompts to include Scratch edits in the Group slot before writing to disk (without surprise-flashing hardware).
- **Fetch asserts immediately:** Fetching a single preset loads it straight into Scratch and Edit Buffer; `Fetch ← Synth` on a group guards unsaved Scratch & Group changes, unlinks any open file, and reloads Scratch (and Edit Buffer) from the freshly fetched active/first slot so discarded edits never linger.

## 5. Patch Group Sidebar, Nomenclature & Document ↔ Synth Filing

- **Strict 3-Verb & Slot Nomenclature:**
  - **`Send` / `Resend`:** Live temporary Scratch / Edit Buffer on the synth.
  - **`Save`:** Computer side — **`Group slot`** & **Disk `.json` file** (`Save in Group`, `Save To…`, `Save Group`).
  - **`Store`:** Synth hardware side — **`<Synth> slot`** (`Store → Synth`, `Also store to <Synth> slot XXX`, `Save & Store to XXX`).
  - **Bank:** Strictly the synth's hardware MIDI banks (Bank 0–9, Bank A–D, Bank A–H).
  - **Patch Group / Group:** Our sidebar working collection, disk files, and archives (`☰ Group`, `PATCH GROUP`, `Range`). Reserve the term `"RAM"` strictly for MAX's volatile power-off caveat; avoid hardware-technology jargon like `"EEPROM"`.
- **Unified Document Bar:**
  - Top of sidebar shows `[13px Document circle] [editable filename.json]` directly above `Range`.
  - Filename text renders **faint** (`.unlinked`) when not yet saved to a disk file (defaulting cleanly to `<synth>-<range>.json`, e.g. `blofeld-c065-c080.json`, `matrix1000-000-019.json`), and **bright** when linked to a file on disk.
  - Editing the filename auto-appends `.json` on Save (pressing `Enter` saves immediately) and preserves the last folder via `startIn` when saving under a new name.
- **Two-Column Dot Matrix (Computer / Group vs. Synth slot):**
  - Header above the slot list shows `Slot`, `Patch`, and two miniature monochrome SVG icons: **Computer** (left) and **Synth Keyboard** (right).
  - **Inner black dot always means "differs from disk file"**; **Red always means "uncommitted / click to sync"**; **Green means "in sync"**; **Grey means "empty"**:
    - **Big `13px` Document circle:** **Green** = saved in sync with disk; **Red + `5px` black dot** = unsaved to disk *(clickable → Save)*.
    - **Left column (`9px`, Group slot & Disk):** **Green** = in Group slot & saved to disk; **Green + `3px` black dot** = in Group slot, not yet saved to disk *(non-clickable, tooltip explains)*; **Red** *(active dirty Scratch)* = clickable to save Scratch → Group slot only (synth slot untouched); **Grey** = empty slot (big top red file dot catches cleared-slot disk saves).
    - **Right column (`9px`, `<Synth> slot`, never has a black dot):** **Green** = matches `<Synth> slot`; **Red** = clickable to store just that single slot to the synth (committing Scratch first if active & dirty, or storing the empty/Init patch when `synthNeedsClear` is set after Clear or drag-swapping a patch into an empty slot); **Grey** = untouched empty slot.
  - **Clear button (centralized in `group-sidebar.js`):** Only applies to the selected Group slot (disabled if nothing in the Group is selected or the selected slot is already empty), always asks confirmation via `confirmClearSlot`, and marks `synthNeedsClear: true` so the right `🎹` dot turns red until stored to hardware (persisted in localStorage via `normalizeBank`, omitted from `.json` disk files).
  - Hover tooltips on both dots and rows dynamically explain current sync state.
- **In-Place Fixed-Height Synth Status & Progress Strip (`24px`):**
  - Permanent 1-line strip directly below `Store → Synth` / `Fetch ← Synth` showing `✓ Synth <range> synced` (green) or `N not in synth` / `N of M not in synth` (amber), which swaps in-place to the transfer progress bar during Fetch/Store with **zero vertical shift**.
- **Group sizing & Option/Alt-click `Store Group To…`:**
  - Pick a compact slot count that divides hardware banks cleanly (~16–20 slots: 19 for MAX `80–98`, 20 for Matrix-1000 & Pro-800, 16 for Blofeld `A001–H128`).
  - Hide cross-range storing behind `Option/Alt`-clicking `Store → Synth`, with live label preview (`Store → Synth` ↔ `Store Group To…`) while `Alt` is held.
- **JSON File Format (Primary, Repo-Diffable):**
  - Plain `.json` files storing group metadata + per-slot `name` (up to 40 mixed-case chars), `notes`, `created`, `updated` ISO timestamps (only bumped when that slot changes), `empty`, and single-line packed lowercase hex `"sysex"` of the complete hardware SysEx frame (`""` when empty).
- **Hardware quirks:** Respect each synth's real empty-slot, flash-write, bank-select, ACK, slew, and LCD quirks (e.g., MAX volatile RAM; Matrix-1000 Memory Protect + `0AH` Bank Select before `01H` Store + `0DH` Edit Buffer re-assert; Pro-800 FW 1.4.4+, `F0 F7` empty replies, `/empty` sentinel, 11-bit CC + MSB slew delay; Blofeld 180 ms fetch cooldown + retry, 260 ms flash write pacing, no PC immediately after `SNDD` Store; K4/K4r MIDI channel embedded in SysEx header, `s14` source mutes sent via `23H` Edit Buffer since no `10H` param#, `40H`–`43H` Write Complete/Protect ACK; DeepMind 12 `00H` App Notify on connect to enable NRPN/SysEx + auto-capture Device ID from `10H`, 7-to-8 packed 245B→280B (`35×8`) SysEx `02H` (291B) / `04H` (289B), 14-bit NRPN `0..241` live edit & Follow Knobs; JP-8000 Roland `RQ1`/`DT1` (`41H`, Dev `10H..1FH` default 17, Model `00H 06H`), mandatory 2-packet `DT1` split (`128B + 111B = 239B`, ≥20 ms gap), 7-bit address math, Upper/Lower Temp Patch Edit Buffers, and Follow Knobs via both `DT1` & factory `MODE 2` CCs). Document quirks clearly in tooltips/modals and `<synth>MidiImplementation.html`.

## 6. Qwerty Play, Workflow Habits & Planned Work

- **Current `Qwerty Play`:** Right-to-left 40-semitone 4-row major-thirds isomorphic layout (`/;p0.lo9,ki8mju7nhy6bgt5vfr4cde3xsw2zaq1`), tracked by physical `e.code`, `[` / `]` octave shift, `Esc` All Notes Off.
- **Workflow habits:**
  - **Live repo path:** Always edit files in `/Users/poly/src/c/Synthestra/Tools/WebMidiEditors/` (SVN-tracked).
  - **New files reminder:** Whenever you create any new file, explicitly call it out in your reply so the user can `svn add` it.
  - **Verify after edits:** Run `bash /Users/poly/src/c/Synthestra/Tools/WebMidiEditors/tests/run_all.sh` after code changes.
  - **Planning & design docs:** Store dated architecture/implementation plans in `./planning/YYYY-MM-DD-<topic>.md` (with a date header) so staleness is obvious later.
  - **All eight editors (`Max/`, `Matrix1000/`, `Pro800/`, `Blofeld/`, `K4r/`, `XD5/`, `DeepMind12/`, `JP8000/`) are complete and unified** on `common/editor-engine.js`, `common/editor-chrome.js` (5B data-driven layout, header badge dropdown, sidebar `Clear` only — `Copy`/`Paste` removed), the Document ↔ Synth filing model, `common/group-sidebar.js`, `createUnsavedGuards()`, and packed-hex `.json` format.
- **Planned / next:**
  - **Kawai K1r** or other future editors.
  - Subtle **About / version + build-date** info readout across all editors (single-file addition in `common/editor-chrome.js`).
  - Optional full-instrument backup / factory `.syx` browser & restore modal (kept cleanly out of the sidebar).
  - `Qwerty Play` layout selector (isomorphic vs. standard piano-row, etc.).
  - Optional synth-level header mode toggle (`Single` / `Multi` + `Part 1–16`) for multitimbral synths (MAX, Blofeld, K1r, K4r).

## 7. Adding a New Synth (Quick Recipe)

To add a new synthesizer `<Synth>/` without touching `common/`:

1. **Pick the closest protocol template** from the 7 existing editors:
   - Classic CC + nibblized SysEx + no Edit Buffer → `Max/`
   - Nibblized SysEx + Bank Select SysEx + Mod Matrix → `Matrix1000/`
   - 7-to-8 bit-packed SysEx + multi-CC Follow Knobs → `Pro800/`
   - Unpacked 7-bit SysEx + dynamic FX + Hero status pills + Arp → `Blofeld/`
   - Channel-in-header SysEx + large ROM wave list + Write ACKs → `K4r/`
   - Connect handshake + 14-bit NRPN + multi-slot dynamic FX → `DeepMind12/`
   - Roland `RQ1`/`DT1` + multi-packet split + dynamic parameter labels → `JP8000/`
2. **Create 5 files inside `<Synth>/`:**
   - `<Synth>/index.html` — ~14-line `<div id="editor-root"></div>` shell loading `../common/styles.css` and `app.js`.
   - `<Synth>/<synth>-midi.js` — protocol framing, 100% parameter table, lossless raw byte codec, lookup tables, and 2–3 musical `createInitPatch()` templates.
   - `<Synth>/bank-store.js` — thin config around `createBankStore(...)` (choose a group size of ~16–20 slots dividing hardware banks cleanly).
   - `<Synth>/app.js` — declarative driver (`meta`, `chrome.layout`, `bankStore`, `addressing`, `patch`, `params`, `envelopes`, `initTemplates`, `randomize`, `midi`, `dialogs`, `ui`) calling `createEditorEngine(driver).boot()`.
   - `<Synth>/<synth>MidiImplementation.html` — standardized 8-section static HTML guide (`#sec-1`..`#sec-8`) using `../common/spec.css`.
3. **Wire the launcher:** Add a `.launcher-row` card with acronym badge dropdown (`Open Editor` + `Open MIDI Spec`) in root `index.html`, and add a row to `README.md`.
4. **Verify:** Run `bash tests/run_all.sh` (if `tests/` is present; add codec, DOM audit, and headless `boot()` tests for the new synth) and keep `common/` 100% synth-agnostic.

