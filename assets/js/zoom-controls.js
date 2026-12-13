// ─── Zoom controls (map view) ─────────────────────────────────────────────────
// Percentage readout plus zoom in/out and fit-to-screen buttons. The readout
// follows every zoom source via the "map:zoomchange" event dispatched by
// viewport.js (wheel, pinch, buttons, programmatic resets).
import { state } from './state.js';
import { ZOOM_MAX, ZOOM_MIN, resetTransform, zoomByFactor } from './viewport.js';

const zoomInButton = document.getElementById('zoom-in');
const zoomOutButton = document.getElementById('zoom-out');
const zoomFitButton = document.getElementById('zoom-fit');
const zoomLevelOutput = document.getElementById('zoom-level');

function updateZoomReadout(zoom) {
  if (zoomLevelOutput) {
    zoomLevelOutput.textContent = `${Math.round(zoom * 100)}%`;
  }
  if (zoomInButton) zoomInButton.disabled = zoom >= ZOOM_MAX - 0.001;
  if (zoomOutButton) zoomOutButton.disabled = zoom <= ZOOM_MIN + 0.001;
}

if (zoomInButton) {
  zoomInButton.addEventListener('click', () => zoomByFactor(1.2));
}
if (zoomOutButton) {
  zoomOutButton.addEventListener('click', () => zoomByFactor(1 / 1.2));
}
// The map image is already fitted to the viewport at zoom level 1 (CSS
// max-width/max-height), so "fit to screen" is a plain transform reset.
if (zoomFitButton) {
  zoomFitButton.addEventListener('click', () => resetTransform());
}

window.addEventListener('map:zoomchange', (event) => updateZoomReadout(event.detail));
updateZoomReadout(state.zoomLevel);
