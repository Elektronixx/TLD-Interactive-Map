import { state } from './state.js';
import { ANNOTATION_STORAGE_KEY, cancelPendingRoute, clearAnnotationHistory, createDefaultAnnotationState, finishPendingRoute, getSelectedRoute, normalizeShapeKind, normalizeShapeSize, removeSelectedRoutePoint, renderRoutes, resetCurrentFog, saveAnnotationState, setActiveTool, setAnnotationStatus, setFogBrushMode, setFogVisibility, syncAnnotationControls, syncAnnotationLayers, updateRouteButtons } from './annotations.js';
import { mapTransitions } from './data/transitions.js';
import { loadMap } from './router.js';
import { applyTransform } from './viewport.js';
// ─── Passage Click Coordinates Logic ──────────────────────────────────────────

export const transitionMenu = document.createElement('div');
transitionMenu.className = 'transition-popup';
transitionMenu.style.display = 'none';
document.body.appendChild(transitionMenu);

// Hide the menu if pressing outside of it (mouse, touch, pen).
document.addEventListener('pointerdown', (e) => {
  if (!transitionMenu.contains(e.target)) {
    transitionMenu.style.display = 'none';
  }
});

// --- Passage Click Coordinates Logic ---
export const mapContainer = document.querySelector('#map-image');

mapContainer.addEventListener('contextmenu', (event) => {
  if (!state.currentMapId) return;
  event.preventDefault();

  if (state.activeTool === 'route' && state.pendingRoutePoints.length) {
    state.pendingRoutePoints.pop();
    state.routePointerPoint = null;
    updateRouteButtons();
    renderRoutes();
    return;
  }

  setActiveTool('pan');
});

document.querySelectorAll('.tool-button').forEach((button) => {
  button.addEventListener('click', () => setActiveTool(button.dataset.tool));
});

document.getElementById('fog-toggle').addEventListener('change', (event) => {
  state.annotationState.settings.fogEnabled = event.target.checked;
  setFogVisibility();
  saveAnnotationState();
});

document.getElementById('fog-brush-size').addEventListener('input', (event) => {
  state.annotationState.settings.brushSize = Number(event.target.value);
  document.getElementById('fog-brush-output').textContent = `${event.target.value} m`;
});

document.getElementById('fog-brush-size').addEventListener('change', saveAnnotationState);

document.querySelectorAll('[data-fog-mode]').forEach((button) => {
  button.addEventListener('click', () => setFogBrushMode(button.dataset.fogMode));
});

document.getElementById('reset-current-fog').addEventListener('click', () => {
  if (!state.currentMapId) return;
  if (window.confirm("Reset all explored fog for this map?")) resetCurrentFog();
});

document.querySelectorAll('input[name="shape-kind"]').forEach((input) => {
  input.addEventListener('change', (event) => {
    if (!event.target.checked) return;
    state.annotationState.settings.shapeKind = normalizeShapeKind(event.target.value);
    saveAnnotationState();
  });
});

document.getElementById('shape-size').addEventListener('input', (event) => {
  state.annotationState.settings.shapeSize = normalizeShapeSize(event.target.value);
  document.getElementById('shape-size-output').textContent = `${event.target.value} px`;
});

document.getElementById('shape-size').addEventListener('change', saveAnnotationState);

document.getElementById('shape-color').addEventListener('input', (event) => {
  state.annotationState.settings.shapeColor = event.target.value;
});

document.getElementById('shape-color').addEventListener('change', saveAnnotationState);

document.getElementById('route-color').addEventListener('input', (event) => {
  const selectedRoute = getSelectedRoute();
  if (selectedRoute) {
    selectedRoute.color = event.target.value;
  } else {
    state.annotationState.settings.routeColor = event.target.value;
  }
  renderRoutes();
});

document.getElementById('route-color').addEventListener('change', saveAnnotationState);
document.getElementById('route-label').addEventListener('input', (event) => {
  const selectedRoute = getSelectedRoute();
  if (selectedRoute) {
    selectedRoute.label = event.target.value;
  } else {
    state.routeDraftLabel = event.target.value;
  }
  renderRoutes();
});
document.getElementById('route-label').addEventListener('change', saveAnnotationState);
document.getElementById('finish-route').addEventListener('click', finishPendingRoute);
document.getElementById('cancel-route').addEventListener('click', cancelPendingRoute);
document.getElementById('delete-route-joint').addEventListener('click', removeSelectedRoutePoint);

document.getElementById('clear-annotation-data').addEventListener('click', () => {
  const shouldClear = window.confirm(
    'Clear all fog progress, custom shapes, and planned routes from this browser?',
  );
  if (!shouldClear) return;

  localStorage.removeItem(ANNOTATION_STORAGE_KEY);
  state.annotationState = createDefaultAnnotationState();
  clearAnnotationHistory();
  state.pendingRoutePoints = [];
  state.routePointerPoint = null;
  state.selectedRouteId = null;
  state.selectedRoutePointIndex = null;
  state.routePointDrag = null;
  state.routeDraftLabel = '';
  syncAnnotationControls();
  if (state.currentMapId) syncAnnotationLayers();
  setActiveTool('pan');
  setAnnotationStatus('Local data cleared');
});

document.addEventListener('keydown', (event) => {
  if (!state.currentMapId) return;

  const target = event.target;
  const isEditingControl = target instanceof HTMLElement &&
    (target.matches('input, select, textarea, button') || target.isContentEditable);
  const arrowDirections = {
    ArrowLeft: [1, 0],
    ArrowRight: [-1, 0],
    ArrowUp: [0, 1],
    ArrowDown: [0, -1],
  };
  const direction = arrowDirections[event.key];

  if (direction && !isEditingControl) {
    event.preventDefault();
    const panStep = event.shiftKey ? 100 : 40;
    state.panX += direction[0] * panStep;
    state.panY += direction[1] * panStep;
    applyTransform();
    return;
  }

  if (event.key === 'Escape') {
    event.preventDefault();
    transitionMenu.style.display = 'none';
    setActiveTool('pan');
    return;
  }
  if (
    state.activeTool === 'route' &&
    !isEditingControl &&
    (event.key === 'Delete' || event.key === 'Backspace') &&
    Number.isInteger(state.selectedRoutePointIndex)
  ) {
    event.preventDefault();
    removeSelectedRoutePoint();
    return;
  }
  if (state.activeTool === 'route' && event.key === 'Enter' && state.pendingRoutePoints.length >= 2) {
    finishPendingRoute();
  }
});

syncAnnotationControls();
setActiveTool('pan');

// ─── Passage hit-testing via Pointer Events ───────────────────────────────────
// One coordinate conversion + one hit test, shared by tap detection and the
// mouse/pen hover cursor. Taps work identically on touch (no hover there).

const TAP_MAX_MOVE = 5; // px — beyond this the press was a pan/pinch
let press = null; // { pointerId, x, y } for the first pointer only

function clientToNatural(clientX, clientY) {
  const img = mapContainer.querySelector('img');
  if (!img || !img.naturalWidth || !img.naturalHeight) return null;
  const rect = img.getBoundingClientRect();
  if (
    clientX < rect.left || clientX > rect.right ||
    clientY < rect.top || clientY > rect.bottom
  ) return null;
  return {
    x: (clientX - rect.left) * (img.naturalWidth / rect.width),
    y: (clientY - rect.top) * (img.naturalHeight / rect.height),
  };
}

function transitionAt(clientX, clientY) {
  const transitions = mapTransitions[state.currentMapId];
  const point = clientToNatural(clientX, clientY);
  if (!transitions || !point) return null;
  return transitions.find(
    (t) => point.x >= t.x && point.x <= t.x + t.w &&
           point.y >= t.y && point.y <= t.y + t.h,
  ) || null;
}

function openTransition(transition, clientX, clientY) {
  if (transition.targets) {
    transitionMenu.innerHTML = ''; // Clear old buttons
    transitionMenu.style.left = `${clientX}px`;
    transitionMenu.style.top = `${clientY}px`;
    transitionMenu.style.display = 'flex';
    transition.targets.forEach((dest) => {
      const btn = document.createElement('button');
      btn.innerText = `To ${dest.name}`;
      btn.onclick = () => {
        transitionMenu.style.display = 'none';
        loadMap(dest.id);
      };
      transitionMenu.appendChild(btn);
    });
  } else if (transition.target) {
    loadMap(transition.target);
  }
}

mapContainer.addEventListener('pointerdown', (event) => {
  // First pointer only: a second pointer turns the press into a pinch.
  if (press || !state.currentMapId || state.activeTool !== 'pan') return;
  press = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
});

mapContainer.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'touch') return; // no hover on touch
  if (state.dragging || !state.currentMapId || state.activeTool !== 'pan') {
    mapContainer.style.cursor = '';
    return;
  }
  mapContainer.style.cursor = transitionAt(event.clientX, event.clientY) ? 'pointer' : '';
});

function endPress(event) {
  if (!press || event.pointerId !== press.pointerId) return;
  const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y);
  press = null;
  if (moved > TAP_MAX_MOVE || !state.currentMapId || state.activeTool !== 'pan') return;
  const transition = transitionAt(event.clientX, event.clientY);
  if (transition) openTransition(transition, event.clientX, event.clientY);
}

mapContainer.addEventListener('pointerup', endPress);
mapContainer.addEventListener('pointercancel', (event) => {
  if (press && event.pointerId === press.pointerId) press = null;
});
