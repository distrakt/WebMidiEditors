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
  onConnectionChange,
  logMidi,
  setActionStatus,
}) {
  let midiAccess = null;
  let midiIn = null;
  let midiOut = null;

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
      setMidiStatus('MIDI In & Out ready', 'ok');
    } else if (midiOut) {
      setMidiStatus('MIDI Out ready (no In)', 'ok');
    } else if (midiIn) {
      setMidiStatus('MIDI In ready (no Out)', 'warn');
    } else {
      const ins = midiAccess.inputs.size;
      const outs = midiAccess.outputs.size;
      setMidiStatus(ins + outs ? `Select port (${ins} in / ${outs} out)` : 'No MIDI ports', 'warn');
    }
  }

  function selectMidiIn(id, userInitiated = true) {
    const prevIn = midiIn;
    if (prevIn) prevIn.onmidimessage = null;
    midiIn = id && midiAccess ? midiAccess.inputs.get(id) || null : null;
    if (elements?.midiIn) {
      elements.midiIn.value = midiIn ? midiIn.id : '';
    }
    const inChanged = (midiIn?.id || '') !== (prevIn?.id || '');
    if (midiIn) {
      if (onMidiMessage) midiIn.onmidimessage = onMidiMessage;
      if (inChanged) logMidi?.('info', `MIDI In connected: ${midiIn.name}`);
    }
    updateConnectionPill();
    onConnectionChange?.({
      midiAccess,
      midiIn,
      midiOut,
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
      logMidi?.('info', `MIDI Out connected: ${midiOut.name}`);
    }
    updateConnectionPill();
    onConnectionChange?.({
      midiAccess,
      midiIn,
      midiOut,
      inChanged: false,
      outChanged,
      userInitiated,
    });
  }

  function pickPort(list, prevId, savedName) {
    if (prevId && list.some((p) => p.id === prevId)) return prevId;
    if (savedName) {
      const byName = list.find((p) => p.name === savedName);
      if (byName) return byName.id;
    }
    if (portNameMatch) {
      const byMatch = list.find((p) => portNameMatch.test(p.name || ''));
      if (byMatch) return byMatch.id;
    }
    return '';
  }

  function populatePorts() {
    if (!midiAccess) return;
    const saved = getSavedPortNames ? getSavedPortNames() : {};
    const prevInId = midiIn?.id || '';
    const prevOutId = midiOut?.id || '';

    const inputs = Array.from(midiAccess.inputs.values());
    const outputs = Array.from(midiAccess.outputs.values());

    if (elements?.midiIn) {
      elements.midiIn.innerHTML = '<option value="">— No MIDI In —</option>';
      for (const input of inputs) {
        const opt = document.createElement('option');
        opt.value = input.id;
        opt.textContent = input.name || `MIDI Input (${input.id})`;
        elements.midiIn.appendChild(opt);
      }
    }

    if (elements?.midiOut) {
      elements.midiOut.innerHTML = '<option value="">— No MIDI Out —</option>';
      for (const output of outputs) {
        const opt = document.createElement('option');
        opt.value = output.id;
        opt.textContent = output.name || `MIDI Output (${output.id})`;
        elements.midiOut.appendChild(opt);
      }
    }

    const chosenIn = pickPort(inputs, prevInId, saved?.inName);
    const chosenOut = pickPort(outputs, prevOutId, saved?.outName);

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
    selectMidiIn,
    selectMidiOut,
    updateConnectionPill,
    setMidiStatus,
    showBanner,
    hideBanner,
  };
}
