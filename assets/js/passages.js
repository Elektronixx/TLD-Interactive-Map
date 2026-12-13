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

// Hide the menu if clicking outside of it
document.addEventListener('mousedown', (e) => {
  if (!transitionMenu.contains(e.target)) {
    transitionMenu.style.display = 'none';
  }
});

// --- Passage Click Coordinates Logic ---
export const mapContainer = document.querySelector('#map-image');
let clickStartX = 0;
let clickStartY = 0;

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

mapContainer.addEventListener('mousedown', (e) => {
  clickStartX = e.clientX;
  clickStartY = e.clientY;
});

mapContainer.addEventListener('mouseup', (e) => {
  if (!state.currentMapId || state.activeTool !== 'pan') return;

  const moveX = Math.abs(e.clientX - clickStartX);
  const moveY = Math.abs(e.clientY - clickStartY);
  if (moveX > 5 || moveY > 5) return; // User was panning, not clicking

  const transitions = mapTransitions[state.currentMapId];
  if (!transitions) return;

  const regionImage = mapContainer.querySelector('img');
  const rect = regionImage.getBoundingClientRect();
  const scaleX = rect.width / regionImage.naturalWidth;
  const scaleY = rect.height / regionImage.naturalHeight;
  const clickX = (e.clientX - rect.left) / scaleX;
  const clickY = (e.clientY - rect.top) / scaleY;

  for (const t of transitions) {
    if (
      clickX >= t.x && clickX <= t.x + t.w &&
      clickY >= t.y && clickY <= t.y + t.h
    ) {
      // IF MULTIPLE DESTINATIONS (Floating Menu)
      if (t.targets) {
        transitionMenu.innerHTML = ''; // Clear old buttons
        transitionMenu.style.left = `${e.clientX}px`;
        transitionMenu.style.top = `${e.clientY}px`;
        transitionMenu.style.display = 'flex';

        t.targets.forEach(dest => {
          const btn = document.createElement('button');
          btn.innerText = `To ${dest.name}`;
          btn.onclick = () => {
            transitionMenu.style.display = 'none';
            loadMap(dest.id);
          };
          transitionMenu.appendChild(btn);
        });
      }
      // IF SINGLE DESTINATION (Direct Map Load)
      else if (t.target) {
        console.log(`Transition detected! Loading: ${t.target}`);
        loadMap(t.target);
      }
      break;
    }
  }
});

// ─── Hover effect logic (cursor to pointer) ───────────────────────────────────
mapContainer.addEventListener('mousemove', (e) => {
  if (state.dragging || !state.currentMapId || state.activeTool !== 'pan') {
    mapContainer.style.cursor = '';
    return;
  }

  const transitions = mapTransitions[state.currentMapId];
  if (!transitions) {
    mapContainer.style.cursor = '';
    return;
  }

  const regionImage = mapContainer.querySelector('img');
  const rect = regionImage.getBoundingClientRect();
  const scaleX = rect.width / regionImage.naturalWidth;
  const scaleY = rect.height / regionImage.naturalHeight;

  const hoverX = (e.clientX - rect.left) / scaleX;
  const hoverY = (e.clientY - rect.top) / scaleY;

  let isHovering = false;
  
  for (const t of transitions) {
    if (
      hoverX >= t.x && hoverX <= t.x + t.w &&
      hoverY >= t.y && hoverY <= t.y + t.h
    ) {
      isHovering = true;
      break;
    }
  }

  mapContainer.style.cursor = isHovering ? 'pointer' : '';
});

