WebMidiEditors — Design Guidelines & Architecture

Repo & Stack

Location: /Users/poly/src/c/Synthestra/Tools/WebMidiEditors/ (SVN monotree mirrored to GitHub Pages).
Zero-build vanilla HTML/CSS/ES modules; static-hostable (python3 -m http.server / GitHub Pages).
Shared modules in common/: styles.css, file-io.js, kbd-play.js, ui-helpers.js, dialogs.js.
Each synth lives in its own folder (Max/, Matrix1000/, …) with index.html, styles.css (@import "../common/styles.css";), *-midi.js, bank-store.js, app.js.
Root index.html is pure HTML (no inline CSS/JS), reusing .chassis / .btn from common/styles.css and plain target="webmidi-editor-<synth>" links.
Note: File System Access API accept extensions must have a single leading dot (['.json'], ['.syx']).

Voice Control Philosophy (MAX-Style Immediacy)

~30–40 "high-fun" controls on the main panel (oscillators, balance/mix, filter cutoff/res/env, amp env, core LFO vibrato/PWM) so complex synths feel as immediate and musical as the Sequential Circuits MAX.
Collapsible Deep Dive drawer below the main panel for advanced routing (mod matrix, extra envelopes/ramps, tracking gen, trigger modes).
Zero silent-patch traps: musical Init templates (Init 1-Osc Saw, Init Brass, Init Pad), optional 1-Osc Mode shortcut, musical Randomize, and inline SVG ADSR previews.
Intuitive slider polarity: invert controls in UI where hardware polarity is backwards (e.g. Matrix-1000 #20 Mix: full left = DCO 1, full right = DCO 2).

Disconnected Scratch Buffer Model

All slider edits modify a Scratch Buffer (persisted in localStorage) and always send live when MIDI Out is connected (no live-send checkbox; silent offline; gently throttled for 31.25 kbps vintage MIDI).
Edits never auto-overwrite sidebar slots or synth RAM; slots only update when you explicitly Store.
Leaving a dirty Scratch buffer (clicking another slot, Init, Randomize, Fetch, Import, Open Bank, Archive & New) opens the shared Unsaved Changes modal: Store to #XXX (if writable origin), Store To…, Discard Changes, Cancel.
Fetch… immediately asserts the fetched preset onto the synth's live voice so you hear it right away.
Synths without a direct edit-buffer SysEx command reserve one hardware RAM slot as live Scratchpad (MAX reserves #99, leaving 19 user slots 80–98).
Patch Names live on the editor/bank side (up to 40 mixed-case chars in .json, since MAX & Matrix-1000 hardware don't store names in RAM); pack 8-char uppercase into .syx where required, and preserve existing sidebar slot names when fetching nameless patches back from hardware.

Unified Layout & Visual Theme

Dark rack-mount .chassis with wood side cheeks, red top accent stripe, amber/red/green LEDs, monospace readouts.
Header: Brand badge + MIDI In / Out / Channel / Refresh / Status pill.
Toolbar: ☰ Group toggle · LED readout (RAM/ROM/SCR) · From: origin pill + ● Edited badge · Patch Name input · Fetch… · (right) Resend · Store to #XXX (when writable) · Store To… (re-editable name + slot picker).
Utility Strip: Revert · ♪ Audition C4 · Qwerty Play checkbox + octave −/+ · (optional Follow Knobs) · Init templates · Randomize · Import .syx · Export .syx · status toast.
Left Patch Group Sidebar (~19–20 slots at a time; large-RAM synths add a Target RAM range selector): Group name, disk-link status, Store Group / Fetch Group, slot list (click loads to Scratch, dbl-click/✎ renames, drag swaps), Copy/Paste/Clear, disk buttons (Open…, Save, Save As…, Export .syx), local shelf (Archive & New, Archive (N)).
Bottom Drawer: Collapsible SysEx Inspector & MIDI Traffic log.

Strict Nomenclature

Bank: Reserved strictly for the synth's hardware MIDI banks (Bank 0–9, Bank A–D, selected via Bank Select).
Patch Group / Group: Our ~19–20 slot sidebar working collection, disk files, and archives (☰ Group, PATCH GROUP, Store Group, Fetch Group, Group Archive, Load Entire Group).
Live Scratchpad: Resend (plus implicit live parameter sends).
Synth RAM / Slots: Fetch…, Fetch Group, Store to #XXX, Store To…, Store Group (include hardware caveats like MAX volatile RAM clearing on power-off, Matrix-1000 Memory Protect, or Pro-800 FW 1.4.4+ & D99 Scratch).
Disk Files: Open…, Save, Save As…, Import .syx, Export .syx.
Browser Local Snapshots: Archive & New, Archive (N).

Qwerty Play & Upcoming Ideas

Current layout: right-to-left 40-semitone 4-row major-thirds isomorphic scale (/;p0.lo9,ki8mju7nhy6bgt5vfr4cde3xsw2zaq1), [ / ] octave shift, Esc All Notes Off, tracked by physical e.code.
Planned next: layout selector on Qwerty Play; optional future "auto-save changes back to editable origin slot" checkbox; next synth editor (e.g. Pro-800).
