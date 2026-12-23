# Web MIDI Editors

Browser-based SysEx voice editors & patch-group librarians for hardware synthesizers — zero build step, zero installation, running straight in **Chrome** or **Edge** (Safari does not support Web MIDI).

**[Open the Launcher →](https://distrakt.github.io/WebMidiEditors/)**

Each editor puts the ~30–40 most musical "hero" controls right up top, hides the remaining hardware parameters in a collapsible **Deep Dive** drawer (100% single-patch coverage), and pairs live editing with a 16–20 slot **Patch Group** librarian (`.json` + `.syx` I/O, Compare A/B, Qwerty Play, and Follow Knobs where supported).

## Included Synthesizers

| Synthesizer | Editor | MIDI Implementation & Field Guide | Highlights |
| :--- | :--- | :--- | :--- |
| **Sequential Circuits MAX** *(Six-Trak compat)* | [Open Editor](https://distrakt.github.io/WebMidiEditors/Max/) | [MIDI Spec](https://distrakt.github.io/WebMidiEditors/Max/maxMidiImplementation.html) | 35 params · 19-slot RAM group (80–98, #99 scratch) · auto `7EH` enable |
| **Oberheim Matrix-1000** | [Open Editor](https://distrakt.github.io/WebMidiEditors/Matrix1000/) | [MIDI Spec](https://distrakt.github.io/WebMidiEditors/Matrix1000/matrix1000MidiImplementation.html) | 96 params + 10-bus Mod Matrix · `0DH` Edit Buffer · `0AH` Bank Select |
| **Behringer PRO-800** *(FW 1.4.4+)* | [Open Editor](https://distrakt.github.io/WebMidiEditors/Pro800/) | [MIDI Spec](https://distrakt.github.io/WebMidiEditors/Pro800/pro800MidiImplementation.html) | 64 params · hardware-verified 11-bit CC slew · `D99` scratch · Follow Knobs |
| **Waldorf Blofeld** | [Open Editor](https://distrakt.github.io/WebMidiEditors/Blofeld/) | [MIDI Spec](https://distrakt.github.io/WebMidiEditors/Blofeld/blofeldMidiImplementation.html) | 208 params · 73 wavetables · 16-slot Mod Matrix & Arp · Dynamic FX · Follow Knobs |
| **Kawai K4 / K4r** | [Open Editor](https://distrakt.github.io/WebMidiEditors/K4r/) | [MIDI Spec](https://distrakt.github.io/WebMidiEditors/K4r/k4rMidiImplementation.html) | 142 params · 256 ROM waves · 2-Source Hero + 4-Source Deep Dive · `40H–43H` ACKs |
| **Kawai XD-5** | [Open Editor](https://distrakt.github.io/WebMidiEditors/XD5/) | [MIDI Spec](https://distrakt.github.io/WebMidiEditors/XD5/xd5MidiImplementation.html) | 94 Single params · 256 percussion/DC waves · Pitch Auto-Bend · `D-16` scratch · `40H–43H` ACKs |
| **Behringer DeepMind 12** | [Open Editor](https://distrakt.github.io/WebMidiEditors/DeepMind12/) | [MIDI Spec](https://distrakt.github.io/WebMidiEditors/DeepMind12/deepmind12MidiImplementation.html) | 242B program · 14-bit NRPN · 4-slot 35-FX rack (LCD order) · 32-step Seq · Follow Knobs |
| **Roland JP-8000** | [Open Editor](https://distrakt.github.io/WebMidiEditors/JP8000/) | [MIDI Spec](https://distrakt.github.io/WebMidiEditors/JP8000/jp8000MidiImplementation.html) | Super Saw + dynamic OSC 1 · 2-packet `DT1`/`RQ1` · Upper/Lower Temp · Vel & Ribbon Assign |

*(Tip: click any synth's red acronym badge `▾` on the launcher or editor header to jump between editors and MIDI Specs.)*

---

## Fork & Add Your Own Synth (With AI)

Feel free to fork this repo! All the shared UI chrome, Web MIDI plumbing, Compare A/B, Qwerty Play, Patch Group sidebar, and `.json`/`.syx` file I/O live in the synth-agnostic `common/` layer, and [AGENTS.md](./AGENTS.md) documents the architecture and conventions.

If you point your AI coding assistant at a fork of this project, it should be enough to say:

> *"Read `AGENTS.md`, then here is the MIDI implementation manual for `<Your Synth>` — please build a new editor and MIDI Spec page for it."*

**What to expect:** An AI can usually build **90–95% of a complete, playable editor in one shot** straight from the manual PDF using the existing editors as protocol templates. Then spend 10 minutes poking your real hardware — almost every synth manual has a typo or two (like reversed mute bits, undocumented firmware effects, or an off-by-two SysEx length) that takes seconds to fix once you hear the synth respond.

(Although subtle combined math and timing quirks like we found on Pro-800 can take a little longer...)

### Running Locally

No build step required — just serve the repo root over HTTP:

```bash
python3 -m http.server 8000
# then open http://localhost:8000/ in Chrome or Edge
```

---

*Built with AI assistance from scanned MIDI implementation manuals and verified on real hardware — David Van Brink, 2026.*
