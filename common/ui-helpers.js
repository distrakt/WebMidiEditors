/**
 * Shared UI Helpers: ADSR SVG Renderer & MIDI Traffic Monitor Logger
 */

export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

/**
 * Render an ADSR envelope preview curve into a 180x44 SVG element.
 * Supports arbitrary resolution (e.g. maxVal = 15 for MAX, maxVal = 63 for Matrix-1000)
 * and optional inverted polarity.
 */
export function renderEnvelopeSvg(svgEl, a, d, s, r, maxVal, color, inverted = false) {
  if (!svgEl) return;
  const w = 180;
  const h = 44;
  const padX = 6;
  const padY = 5;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;
  const segW = innerW / 4;
  const scale = maxVal > 0 ? maxVal : 1;

  const ax = padX + (a / scale) * segW + 2;
  const dx = ax + (d / scale) * segW + 4;
  const sx = dx + segW * 0.85;
  const rx = Math.min(w - padX, sx + (r / scale) * segW + 3);

  const yLevel = (norm) => {
    const n = inverted ? 1 - norm : norm;
    return padY + (1 - n) * innerH;
  };

  const baseY = yLevel(0);
  const peakY = yLevel(1);
  const susY = yLevel(s / scale);

  const pathD = `M ${padX} ${baseY} L ${ax} ${peakY} L ${dx} ${susY} L ${sx} ${susY} L ${rx} ${baseY}`;
  const fillD = `${pathD} L ${padX} ${baseY} Z`;

  svgEl.innerHTML = `
    <path d="${fillD}" fill="${color}" fill-opacity="0.16" />
    <path d="${pathD}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
  `;
}

/**
 * Create a bounded scrolling MIDI TX/RX/INFO/ERR log writer.
 */
export function createMidiLogger(logEl, { maxEntries = 150, compactLongThreshold = 40 } = {}) {
  return function logMidi(dir, summary, bytes = null) {
    if (!logEl) return;
    const now = new Date();
    const ts = now.toTimeString().slice(0, 8) + '.' + String(now.getMilliseconds()).padStart(3, '0');
    const row = document.createElement('div');
    row.className = `log-entry ${dir}`;
    let hexPart = '';
    if (bytes) {
      hexPart =
        bytes.length > compactLongThreshold
          ? ` [${toHex(bytes.slice(0, 8))} … ${toHex(bytes.slice(-4))} (${bytes.length}B)]`
          : ` [${toHex(bytes)}]`;
    }
    row.innerHTML = `<span class="ts">${ts}</span><span class="dir">${dir.toUpperCase()}</span><span></span>`;
    row.lastElementChild.textContent = `${summary}${hexPart}`;
    logEl.appendChild(row);
    while (logEl.children.length > maxEntries) {
      logEl.removeChild(logEl.firstChild);
    }
    logEl.scrollTop = logEl.scrollHeight;
  };
}
