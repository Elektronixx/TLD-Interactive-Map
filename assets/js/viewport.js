import { state } from './state.js';
// Single source of truth — pan + zoom both applied as transform on the img

export function applyTransform() {
  const stage = document.getElementById('map-stage');
  if (stage) stage.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoomLevel})`;
}

export function resetTransform() {
  state.zoomLevel = 1; state.panX = 0; state.panY = 0;
  applyTransform();
}

// ─── Drag (mouse) ─────────────────────────────────────────────────────────────

document.querySelectorAll('.image-container').forEach((map) => {
  map.addEventListener('mousedown', (e) => {
    if (!map.classList.contains('active') || state.activeTool !== 'pan') return;
    state.dragging = true;
    state.dragStartX = e.clientX;
    state.dragStartY = e.clientY;
    state.dragStartPanX = state.panX;
    state.dragStartPanY = state.panY;
    map.classList.add('dragging');
    e.preventDefault();
  });

  // ─── Zoom (mouse wheel) ───────────────────────────────────────────────────

  map.addEventListener('wheel', (e) => {
    if (!map.classList.contains('active')) return;
    e.preventDefault();
    state.zoomLevel += e.deltaY < 0 ? 0.1 : -0.1;
    state.zoomLevel = Math.min(Math.max(state.zoomLevel, 0.5), 5);
    applyTransform();
  }, { passive: false });
});

document.addEventListener('mousemove', (e) => {
  if (!state.dragging) return;
  state.panX = state.dragStartPanX + (e.clientX - state.dragStartX);
  state.panY = state.dragStartPanY + (e.clientY - state.dragStartY);
  applyTransform();
});

document.addEventListener('mouseup', () => {
  state.dragging = false;
  document.querySelectorAll('.image-container').forEach((m) => m.classList.remove('dragging'));
});

// ─── Touch support (pinch-zoom + drag) ───────────────────────────────────────

let touchStartDist = null;
let touchStartZoom = 1;
let touchStartX = 0, touchStartY = 0;
let touchStartPanX = 0, touchStartPanY = 0;

export function getTouchDistance(touches) {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.sqrt(dx * dx + dy * dy);
}

document.querySelectorAll('.image-container').forEach((map) => {
  map.addEventListener('touchstart', (e) => {
    if (!map.classList.contains('active') || state.activeTool !== 'pan') return;
    if (e.touches.length === 2) {
      touchStartDist = getTouchDistance(e.touches);
      touchStartZoom = state.zoomLevel;
    } else if (e.touches.length === 1) {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchStartPanX = state.panX;
      touchStartPanY = state.panY;
    }
    e.preventDefault();
  }, { passive: false });

  map.addEventListener('touchmove', (e) => {
    if (!map.classList.contains('active') || state.activeTool !== 'pan') return;
    if (e.touches.length === 2 && touchStartDist !== null) {
      const currentDist = getTouchDistance(e.touches);
      state.zoomLevel = Math.min(Math.max(touchStartZoom * (currentDist / touchStartDist), 0.5), 5);
    } else if (e.touches.length === 1) {
      state.panX = touchStartPanX + (e.touches[0].clientX - touchStartX);
      state.panY = touchStartPanY + (e.touches[0].clientY - touchStartY);
    }
    applyTransform();
    e.preventDefault();
  }, { passive: false });

  map.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) touchStartDist = null;
  });
});
