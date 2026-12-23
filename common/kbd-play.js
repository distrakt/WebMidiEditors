/**
 * Shared Isomorphic Computer Keyboard MIDI Player & Audition C4 Helper
 *
 * Right-to-left 4-row major-thirds isomorphic chromatic scale (40 semitones):
 *   /;p0.lo9,ki8mju7nhy6bgt5vfr4cde3xsw2zaq1
 *   - '[' / ']' shifts octave, 'Escape' sends All Notes Off (CC 123).
 *   - Tracks active keys by physical e.code so Shift/CapsLock/octave changes never strand notes.
 */

export const KBD_SCALE = '/;p0.lo9,ki8mju7nhy6bgt5vfr4cde3xsw2zaq1';

const CHAR_TO_SEMITONE = new Map(Array.from(KBD_SCALE, (ch, idx) => [ch, idx]));
const CODE_TO_CHAR = {
  Slash: '/', Semicolon: ';', Period: '.', Comma: ',',
  Digit0: '0', Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4',
  Digit5: '5', Digit6: '6', Digit7: '7', Digit8: '8', Digit9: '9',
  KeyA: 'a', KeyB: 'b', KeyC: 'c', KeyD: 'd', KeyE: 'e', KeyF: 'f', KeyG: 'g',
  KeyH: 'h', KeyI: 'i', KeyJ: 'j', KeyK: 'k', KeyL: 'l', KeyM: 'm', KeyN: 'n',
  KeyO: 'o', KeyP: 'p', KeyQ: 'q', KeyR: 'r', KeyS: 's', KeyT: 't', KeyU: 'u',
  KeyV: 'v', KeyW: 'w', KeyX: 'x', KeyY: 'y', KeyZ: 'z',
};
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiNoteName(note) {
  return `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`;
}

export function isTypingElement(target) {
  if (!target || target === document.body) return false;
  const tag = target.tagName;
  if (tag === 'SELECT' || tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = (target.type || '').toLowerCase();
    return type !== 'range' && type !== 'checkbox' && type !== 'button' && type !== 'radio';
  }
  return Boolean(target.isContentEditable);
}

function getSemitoneFromKeyEvent(e) {
  const keyChar = (e.key || '').toLowerCase();
  if (CHAR_TO_SEMITONE.has(keyChar)) return CHAR_TO_SEMITONE.get(keyChar);
  const mappedChar = CODE_TO_CHAR[e.code];
  if (mappedChar !== undefined && CHAR_TO_SEMITONE.has(mappedChar)) {
    return CHAR_TO_SEMITONE.get(mappedChar);
  }
  return null;
}

/**
 * Wire up both the Audition C4 button and computer-keyboard MIDI note playing.
 */
export function createKeyboardController({
  getEnabled,
  setEnabled,
  getBaseNote,
  setBaseNote,
  getChannel,
  hasMidiOut,
  ensureMidiOut,
  sendRawMidi,
  setStatus,
  onActiveChange = null,
  onNotePlayed = null,
  isActive = () => true,
  isBlockingModalOpen = () => false,
  isEscapeBlocked = () => false,
  elements: { chkKbdPlay, kbdToggleLabel, kbdOctLabel, btnOctDown, btnOctUp, btnTestNote },
}) {
  const activeNotes = new Map();
  let auditionActive = false;

  function hasActiveNotes() {
    return activeNotes.size > 0 || auditionActive;
  }

  function updateDisplay() {
    kbdOctLabel.textContent = midiNoteName(getBaseNote());
    kbdToggleLabel.classList.toggle('playing', activeNotes.size > 0);
    onActiveChange?.(hasActiveNotes());
  }

  function shiftOctave(delta) {
    const cur = getBaseNote();
    const next = Math.max(24, Math.min(72, cur + delta * 12));
    if (next === cur) return;
    setBaseNote(next);
    updateDisplay();
    setStatus(`Keyboard range: ${midiNoteName(next)} – ${midiNoteName(Math.min(127, next + KBD_SCALE.length - 1))}`);
  }

  function releaseAll(sendPanicCC = false) {
    if (hasMidiOut()) {
      for (const [, entry] of activeNotes) {
        sendRawMidi(
          [0x90 | (entry.channel - 1), entry.note, 0x00],
          `Note Off ${midiNoteName(entry.note)} (${entry.note}) Ch ${entry.channel}`
        );
        onNotePlayed?.(entry.note, 0);
      }
    }
    activeNotes.clear();
    if (sendPanicCC && hasMidiOut()) {
      const ch = getChannel();
      sendRawMidi([0xB0 | (ch - 1), 0x7B, 0x00], `All Notes Off (Ch ${ch})`);
    }
    updateDisplay();
  }

  function noteOnC4() {
    if (auditionActive || !ensureMidiOut()) return;
    auditionActive = true;
    btnTestNote.classList.add('active');
    const ch = getChannel();
    sendRawMidi([0x90 | (ch - 1), 60, 0x64], `Note On C4 (60) Ch ${ch}`);
    onNotePlayed?.(60, 0x64);
    onActiveChange?.(hasActiveNotes());
  }

  function noteOffC4() {
    if (!auditionActive) return;
    auditionActive = false;
    btnTestNote.classList.remove('active');
    onNotePlayed?.(60, 0);
    onActiveChange?.(hasActiveNotes());
    if (!hasMidiOut()) return;
    const ch = getChannel();
    sendRawMidi([0x90 | (ch - 1), 60, 0x00], `Note Off C4 (60) Ch ${ch}`);
  }

  function onKeyDown(e) {
    if (!isActive()) return;
    if (!getEnabled()) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.repeat) return;
    if (isTypingElement(document.activeElement)) return;
    if (isBlockingModalOpen()) return;

    if (e.key === 'Escape') {
      if (isEscapeBlocked()) return;
      releaseAll(true);
      setStatus('All Notes Off');
      return;
    }
    if (e.key === '[' || e.code === 'BracketLeft') {
      e.preventDefault();
      shiftOctave(-1);
      return;
    }
    if (e.key === ']' || e.code === 'BracketRight') {
      e.preventDefault();
      shiftOctave(1);
      return;
    }

    const semitone = getSemitoneFromKeyEvent(e);
    if (semitone === null) return;

    e.preventDefault();
    const keyId = e.code || (e.key || '').toLowerCase();
    if (activeNotes.has(keyId)) return;
    if (!ensureMidiOut()) return;

    const note = Math.max(0, Math.min(127, getBaseNote() + semitone));
    const ch = getChannel();
    activeNotes.set(keyId, { note, channel: ch });
    sendRawMidi([0x90 | (ch - 1), note, 0x64], `Note On ${midiNoteName(note)} (${note}) Ch ${ch}`);
    onNotePlayed?.(note, 0x64);
    updateDisplay();
    setStatus(`♪ ${Array.from(activeNotes.values(), (n) => midiNoteName(n.note)).join(' ')}`);
  }

  function onKeyUp(e) {
    const keyId = e.code || (e.key || '').toLowerCase();
    const entry = activeNotes.get(keyId);
    if (!entry) return;
    activeNotes.delete(keyId);
    onNotePlayed?.(entry.note, 0);
    if (hasMidiOut()) {
      sendRawMidi(
        [0x90 | (entry.channel - 1), entry.note, 0x00],
        `Note Off ${midiNoteName(entry.note)} (${entry.note}) Ch ${entry.channel}`
      );
      const held = Array.from(activeNotes.values(), (n) => midiNoteName(n.note)).join(' ');
      if (held) setStatus(`♪ ${held}`);
    }
    updateDisplay();
  }

  function bind() {
    btnTestNote.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      noteOnC4();
    });
    window.addEventListener('pointerup', noteOffC4);
    btnTestNote.addEventListener('pointerleave', noteOffC4);
    btnTestNote.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        noteOnC4();
      }
    });
    btnTestNote.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'Enter') noteOffC4();
    });

    chkKbdPlay.addEventListener('change', () => {
      const enabled = chkKbdPlay.checked;
      setEnabled(enabled);
      if (!enabled) releaseAll(false);
      setStatus(
        enabled
          ? `Qwerty Play ON (/ = ${midiNoteName(getBaseNote())}, [ / ] octave, Esc panic)`
          : 'Qwerty Play OFF'
      );
    });
    btnOctDown.addEventListener('click', () => shiftOctave(-1));
    btnOctUp.addEventListener('click', () => shiftOctave(1));
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    document.addEventListener('change', (e) => {
      if (getEnabled() && e.target?.tagName === 'SELECT' && !isBlockingModalOpen()) {
        e.target.blur();
      }
    });
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (e.target?.tagName === 'SELECT') releaseAll(false);
      },
      true
    );
    document.addEventListener('focusin', (e) => {
      if (isTypingElement(e.target)) releaseAll(false);
    });
    window.addEventListener('blur', () => {
      noteOffC4();
      releaseAll(false);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        noteOffC4();
        releaseAll(false);
      }
    });
  }

  return { bind, updateDisplay, releaseAll, shiftOctave, hasActiveNotes };
}
