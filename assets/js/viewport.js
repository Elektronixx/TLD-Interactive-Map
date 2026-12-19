import { state } from './state.js';
// Single source of truth — pan + zoom both applied as transform on #map-stage.
// transform-origin is 0 0 (styles.css), so an unscaled stage point p maps to
// layoutTopLeft + pan + zoom * p. That makes cursor-anchored zoom exact.

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 5;

export function clampZoom(value) {
  return Math.min(Math.max(value, ZOOM_MIN), ZOOM_MAX);
}

export function applyTransform() {
  const stage = document.getElementById('map-stage');
  if (stage) stage.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoomLevel})`;
  // Let the zoom readout follow every zoom source: wheel, pinch, buttons.
  window.dispatchEvent(new CustomEvent('map:zoomchange', { detail: state.zoomLevel }));
}

function setView(zoom, panX, panY) {
  state.zoomLevel = clampZoom(zoom);
  state.panX = panX;
  state.panY = panY;
  applyTransform();
}

export function resetTransform() {
  pointers.clear();
  pan = null;
  pinch = null;
  state.dragging = false;
  state.zoomLevel = 1;
  state.panX = 0;
  state.panY = 0;
  applyTransform();
}

// Keep the map point under (clientX, clientY) fixed while changing zoom.
export function zoomToAt(clientX, clientY, newZoom) {
  const stage = document.getElementById('map-stage');
  if (!stage) return;
  newZoom = clampZoom(newZoom);
  if (newZoom === state.zoomLevel) return;
  const rect = stage.getBoundingClientRect();
  const ratio = newZoom / state.zoomLevel;
  state.panX += (clientX - rect.left) * (1 - ratio);
  state.panY += (clientY - rect.top) * (1 - ratio);
  state.zoomLevel = newZoom;
  applyTransform();
}

export function zoomAtFactor(clientX, clientY, factor) {
  zoomToAt(clientX, clientY, state.zoomLevel * factor);
}

export function zoomByFactor(factor) {
  const stage = document.getElementById('map-stage');
  if (!stage) return;
  // Round to 2 decimals so repeated button clicks don't drift.
  const target = clampZoom(Math.round(state.zoomLevel * factor * 100) / 100);
  const rect = stage.getBoundingClientRect();
  zoomToAt(rect.left + rect.width / 2, rect.top + rect.height / 2, target);
}

// ─── Pan + pinch via Pointer Events (mouse, touch and pen) ─────────────────
// Annotation tools handle their own pointerdown on #map-stage and stop
// propagation there, so this only ever sees the pan tool.

const pointers = new Map(); // pointerId -> { x, y }
let pan = null; // { pointerId, startX, startY, startPanX, startPanY }
let pinch = null; // { startDist, startZoom, layoutX, layoutY, localX, localY }

function midpointAndDistance() {
  const [a, b] = [...pointers.values()];
  return {
    midX: (a.x + b.x) / 2,
    midY: (a.y + b.y) / 2,
    dist: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

function beginPinch() {
  const stage = document.getElementById('map-stage');
  if (!stage || pointers.size !== 2) return;
  const { midX, midY, dist } = midpointAndDistance();
  const rect = stage.getBoundingClientRect();
  pinch = {
    startDist: dist,
    startZoom: state.zoomLevel,
    layoutX: rect.left - state.panX,
    layoutY: rect.top - state.panY,
    localX: (midX - rect.left) / state.zoomLevel,
    localY: (midY - rect.top) / state.zoomLevel,
  };
  pan = null;
  state.dragging = true;
}

function endPointer(map, event) {
  const wasPinch = Boolean(pinch);
  pointers.delete(event.pointerId);
  try {
    if (map.hasPointerCapture(event.pointerId)) map.releasePointerCapture(event.pointerId);
  } catch {
    // Capture was never taken (e.g. pointerup outside) — nothing to release.
  }
  if (wasPinch && pointers.size === 1) {
    // Hand over to a single-finger pan starting at the remaining finger,
    // so lifting one finger doesn't jump the map.
    const [[pointerId, point]] = [...pointers.entries()];
    pan = {
      pointerId,
      startX: point.x,
      startY: point.y,
      startPanX: state.panX,
      startPanY: state.panY,
    };
    pinch = null;
    state.dragging = true;
    return;
  }
  if (pointers.size === 0) {
    pan = null;
    pinch = null;
    state.dragging = false;
    map.classList.remove('dragging');
  } else if (pan && !pointers.has(pan.pointerId)) {
    pan = null;
  }
}

document.querySelectorAll('.image-container').forEach((map) => {
  map.addEventListener('pointerdown', (event) => {
    if (!map.classList.contains('active') || state.activeTool !== 'pan') return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    try {
      map.setPointerCapture(event.pointerId);
    } catch {
      // Capture is best-effort; pointerup/cancel still clean up.
    }
    if (pointers.size === 1) {
      pan = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startPanX: state.panX,
        startPanY: state.panY,
      };
      pinch = null;
    } else if (pointers.size === 2) {
      beginPinch();
    }
    state.dragging = true;
    map.classList.add('dragging');
    event.preventDefault();
  });

  map.addEventListener('pointermove', (event) => {
    const point = pointers.get(event.pointerId);
    if (!point || !map.classList.contains('active') || state.activeTool !== 'pan') return;
    point.x = event.clientX;
    point.y = event.clientY;
    if (pinch && pointers.size === 2) {
      const { midX, midY, dist } = midpointAndDistance();
      if (pinch.startDist > 0) {
        const newZoom = clampZoom(pinch.startZoom * (dist / pinch.startDist));
        setView(
          newZoom,
          midX - pinch.layoutX - newZoom * pinch.localX,
          midY - pinch.layoutY - newZoom * pinch.localY,
        );
      }
    } else if (pan && event.pointerId === pan.pointerId) {
      setView(
        state.zoomLevel,
        pan.startPanX + (event.clientX - pan.startX),
        pan.startPanY + (event.clientY - pan.startY),
      );
    }
    event.preventDefault();
  });

  map.addEventListener('pointerup', (event) => endPointer(map, event));
  map.addEventListener('pointercancel', (event) => endPointer(map, event));

  // ─── Zoom (mouse wheel / trackpad pinch) ───────────────────────────────────

  map.addEventListener('wheel', (event) => {
    if (!map.classList.contains('active')) return;
    event.preventDefault();
    // Exponential in deltaY: small trackpad ticks zoom gently, wheel notches
    // (deltaY ~100) land near the old 1.15x step.
    zoomAtFactor(event.clientX, event.clientY, Math.exp(-event.deltaY * 0.0012));
  }, { passive: false });
});
