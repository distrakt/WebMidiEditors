/**
 * Shared Web MIDI Port Discovery, Auto-Reconnect, Status Pill & Permission Banner Host
 *
 * Centralizes `navigator.requestMIDIAccess({ sysex: true })`, input/output <select>
 * population, saved-port & regex auto-matching, `onstatechange` reconnects, and
 * connection status UI across all Web MIDI synth editors.
 */

export function createWebMidiHost({
  synthName,
  readyLogMessage = 'Web MIDI initialized with SysEx enabled',
  portNameMatch = null,
  elements,
  getSavedPortNames,
  onMidiMessage,
  onKbdMessage,
  onConnectionChange,
  logMidi,
  setActionStatus,
}) {
  let midiAccess = null;
  let kbdIn = null;
  let midiIn = null;
  let midiOut = null;
  const attachedInputs = new Set();

  function attachInputHandlers() {
    for (const port of attachedInputs) {
      if (port !== midiIn && port !== kbdIn) {
        port.onmidimessage = null;
        attachedInputs.delete(port);
      }
    }
    if (midiIn && kbdIn && midiIn.id === kbdIn.id) {
      midiIn.onmidimessage = (event) => {
        onMidiMessage?.(event);
        onKbdMessage?.(event);
      };
      attachedInputs.add(midiIn);
    } else {
      if (midiIn) {
        midiIn.onmidimessage = onMidiMessage || null;
        attachedInputs.add(midiIn);
      }
      if (kbdIn) {
        kbdIn.onmidimessage = onKbdMessage || null;
        attachedInputs.add(kbdIn);
      }
    }
  }

  function setMidiStatus(text, level = 'warn') {
    if (!elements?.midiStatus) return;
    elements.midiStatus.className = `status-pill status-${level}`;
    const label = elements.midiStatus.querySelector('.status-text');
    if (label) label.textContent = text;
  }

  function showBanner(html) {
    if (!elements?.midiBanner) return;
    elements.midiBanner.innerHTML = html;
    elements.midiBanner.classList.remove('hidden');
  }

  function hideBanner() {
    if (!elements?.midiBanner) return;
    elements.midiBanner.classList.add('hidden');
  }

  function updateConnectionPill() {
    if (!midiAccess) {
      setMidiStatus('MIDI Unavailable', 'err');
      return;
    }
    if (midiOut && midiIn) {
      setMidiStatus('Synth In & Out ready', 'ok');
    } else if (midiOut) {
      setMidiStatus('To Synth ready (no In)', 'ok');
    } else if (midiIn) {
      setMidiStatus('From Synth ready (no Out)', 'warn');
    } else {
      const ins = midiAccess.inputs.size;
      const outs = midiAccess.outputs.size;
      setMidiStatus(ins + outs ? `Select port (${ins} in / ${outs} out)` : 'No MIDI ports', 'warn');
    }
  }

  function selectKbdIn(id, userInitiated = true) {
    const prevKbd = kbdIn;
    kbdIn = id && midiAccess ? midiAccess.inputs.get(id) || null : null;
    if (elements?.midiKbdIn) {
      elements.midiKbdIn.value = kbdIn ? kbdIn.id : '';
    }
    const kbdChanged = (kbdIn?.id || '') !== (prevKbd?.id || '');
    attachInputHandlers();
    if (kbdChanged) {
      if (kbdIn) logMidi?.('info', `Keyboard connected: ${kbdIn.name}`);
      else if (prevKbd) logMidi?.('info', 'Keyboard disconnected');
    }
    onConnectionChange?.({
      midiAccess,
      kbdIn,
      midiIn,
      midiOut,
      kbdChanged,
      inChanged: false,
      outChanged: false,
      userInitiated,
    });
  }

  function selectMidiIn(id, userInitiated = true) {
    const prevIn = midiIn;
    midiIn = id && midiAccess ? midiAccess.inputs.get(id) || null : null;
    if (elements?.midiIn) {
      elements.midiIn.value = midiIn ? midiIn.id : '';
    }
    const inChanged = (midiIn?.id || '') !== (prevIn?.id || '');
    attachInputHandlers();
    if (midiIn && inChanged) {
      logMidi?.('info', `From Synth connected: ${midiIn.name}`);
    }
    updateConnectionPill();
    onConnectionChange?.({
      midiAccess,
      kbdIn,
      midiIn,
      midiOut,
      kbdChanged: false,
      inChanged,
      outChanged: false,
      userInitiated,
    });
  }

  function selectMidiOut(id, userInitiated = true) {
    const prevOut = midiOut;
    midiOut = id && midiAccess ? midiAccess.outputs.get(id) || null : null;
    if (elements?.midiOut) {
      elements.midiOut.value = midiOut ? midiOut.id : '';
    }
    const outChanged = (midiOut?.id || '') !== (prevOut?.id || '');
    if (midiOut && outChanged) {
      logMidi?.('info', `To Synth connected: ${midiOut.name}`);
    }
    updateConnectionPill();
    onConnectionChange?.({
      midiAccess,
      kbdIn,
      midiIn,
      midiOut,
      kbdChanged: false,
      inChanged: false,
      outChanged,
      userInitiated,
    });
  }

  function pickPort(list, prevId, savedName, allowAutoMatch = true) {
    if (prevId && list.some((p) => p.id === prevId)) return prevId;
    if (savedName) {
      const byName = list.find((p) => p.name === savedName);
      if (byName) return byName.id;
    }
    if (allowAutoMatch && portNameMatch) {
      const byMatch = list.find((p) => portNameMatch.test(p.name || ''));
      if (byMatch) return byMatch.id;
    }
    return '';
  }

  function populatePorts() {
    if (!midiAccess) return;
    const saved = getSavedPortNames ? getSavedPortNames() : {};
    const prevKbdId = kbdIn?.id || '';
    const prevInId = midiIn?.id || '';
    const prevOutId = midiOut?.id || '';

    const inputs = Array.from(midiAccess.inputs.values());
    const outputs = Array.from(midiAccess.outputs.values());

    if (elements?.midiKbdIn) {
      elements.midiKbdIn.innerHTML = '<option value="">— No Keyboard —</option>';
      for (const input of inputs) {
        const opt = document.createElement('option');
        opt.value = input.id;
        opt.textContent = input.name || `MIDI Input (${input.id})`;
        elements.midiKbdIn.appendChild(opt);
      }
    }

    if (elements?.midiIn) {
      elements.midiIn.innerHTML = '<option value="">— No Synth Input —</option>';
      for (const input of inputs) {
        const opt = document.createElement('option');
        opt.value = input.id;
        opt.textContent = input.name || `MIDI Input (${input.id})`;
        elements.midiIn.appendChild(opt);
      }
    }

    if (elements?.midiOut) {
      elements.midiOut.innerHTML = '<option value="">— No Synth Output —</option>';
      for (const output of outputs) {
        const opt = document.createElement('option');
        opt.value = output.id;
        opt.textContent = output.name || `MIDI Output (${output.id})`;
        elements.midiOut.appendChild(opt);
      }
    }

    const chosenKbd = pickPort(inputs, prevKbdId, saved?.kbdInName, false);
    const chosenIn = pickPort(inputs, prevInId, saved?.inName, true);
    const chosenOut = pickPort(outputs, prevOutId, saved?.outName, true);

    selectKbdIn(chosenKbd, false);
    selectMidiIn(chosenIn, false);
    selectMidiOut(chosenOut, false);
  }

  async function init() {
    if (!navigator.requestMIDIAccess) {
      setMidiStatus('Web MIDI unsupported', 'err');
      showBanner(
        `<strong>Web MIDI API not available in this browser.</strong> Open this page in <strong>Chrome, Edge, or Opera</strong> over <code>localhost</code> or HTTPS to connect to your ${synthName}.`
      );
      return;
    }

    try {
      midiAccess = await navigator.requestMIDIAccess({ sysex: true });
      hideBanner();
      midiAccess.onstatechange = () => populatePorts();
      populatePorts();
      logMidi?.('info', readyLogMessage);
    } catch (err) {
      setMidiStatus('MIDI SysEx denied', 'err');
      showBanner(
        `<strong>Web MIDI SysEx access was blocked (${err.message}).</strong> Allow MIDI + SysEx permissions and serve over <code>http://localhost</code> or HTTPS.`
      );
      logMidi?.('err', `requestMIDIAccess({ sysex: true }) failed: ${err.message}`);
    }
  }

  function bind() {
    elements?.midiKbdIn?.addEventListener('change', () => {
      selectKbdIn(elements.midiKbdIn.value, true);
      elements.midiKbdIn.blur();
    });
    elements?.midiIn?.addEventListener('change', () => {
      selectMidiIn(elements.midiIn.value, true);
      elements.midiIn.blur();
    });
    elements?.midiOut?.addEventListener('change', () => {
      selectMidiOut(elements.midiOut.value, true);
      elements.midiOut.blur();
    });
    elements?.btnRefreshMidi?.addEventListener('click', () => {
      if (midiAccess) {
        populatePorts();
        setActionStatus?.('Refreshed MIDI ports');
      } else {
        init();
      }
    });
  }

  return {
    init,
    bind,
    populatePorts,
    selectKbdIn,
    selectMidiIn,
    selectMidiOut,
    updateConnectionPill,
    setMidiStatus,
    showBanner,
    hideBanner,
  };
}
