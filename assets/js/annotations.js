import { state } from './state.js';
// ─── Local map annotations ───────────────────────────────────────────────────

export const ANNOTATION_STORAGE_KEY = 'tld-map-annotations-v1';
export const FOG_CANVAS_MAX_DIMENSION = 1400;
export const FOG_REFERENCE_MAP_METERS = 2500;
export const FOG_COLOR = '#05080a';
export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

let annotationStatusTimer = null;

export function createDefaultAnnotationState() {
  return {
    version: 2,
    settings: {
      fogEnabled: false,
      brushSize: 80,
      fogBrushMode: 'reveal',
      shapeKind: 'circle',
      shapeSize: 8,
      shapeColor: '#ef5350',
      routeColor: '#ffb347',
      areaDelete: false,
    },
    maps: {},
  };
}

export function loadAnnotationState() {
  const defaults = createDefaultAnnotationState();

  try {
    const saved = JSON.parse(localStorage.getItem(ANNOTATION_STORAGE_KEY));
    if (!saved || typeof saved !== 'object') return defaults;

    return {
      version: 2,
      settings: {
        ...defaults.settings,
        ...(saved.settings && typeof saved.settings === 'object' ? saved.settings : {}),
      },
      maps: saved.maps && typeof saved.maps === 'object' ? saved.maps : {},
    };
  } catch (error) {
    console.warn('Unable to read locally saved annotations:', error);
    return defaults;
  }
}

state.annotationState = loadAnnotationState();

export function getMapAnnotations(mapId = state.currentMapId) {
  if (!mapId) return null;

  if (!state.annotationState.maps[mapId]) {
    state.annotationState.maps[mapId] = { fog: null, shapes: [], routes: [] };
  }

  const mapData = state.annotationState.maps[mapId];
  if (!Array.isArray(mapData.shapes)) {
    const legacyMarkers = Array.isArray(mapData.markers) ? mapData.markers : [];
    mapData.shapes = legacyMarkers.map((marker) => ({
      id: marker.id || createAnnotationId('shape'),
      x: marker.x,
      y: marker.y,
      shape: 'circle',
      size: 8,
      color: '#ef5350',
      label: marker.label || '',
    }));
  }
  delete mapData.markers;
  if (!Array.isArray(mapData.routes)) mapData.routes = [];
  mapData.routes.forEach((route) => {
    if (!route.id) route.id = createAnnotationId('route');
    if (typeof route.label !== 'string') route.label = '';
  });
  return mapData;
}

export function setAnnotationStatus(message, isError = false) {
  const status = document.getElementById('annotation-status');
  if (!status) return;

  window.clearTimeout(annotationStatusTimer);
  status.textContent = message;
  status.classList.toggle('error', isError);

  if (message !== 'Saved locally' && !isError) {
    annotationStatusTimer = window.setTimeout(() => {
      status.textContent = 'Saved locally';
    }, 1600);
  }
}

export function saveAnnotationState() {
  try {
    localStorage.setItem(ANNOTATION_STORAGE_KEY, JSON.stringify(state.annotationState));
    setAnnotationStatus('Saved');
    return true;
  } catch (error) {
    console.error('Unable to save annotations locally:', error);
    setAnnotationStatus('Local storage is full', true);
    return false;
  }
}

// ─── Undo / Redo history ─────────────────────────────────────────────────────
// Snapshot-based: every mutating annotation action pushes a deep copy of the
// maps object before it changes. History is scoped to the current map —
// switching maps resets it. Settings changes are not part of the history.
const HISTORY_LIMIT = 15;
const annotationHistory = { past: [], future: [], mapId: null };

function serializeMaps() {
  return JSON.stringify(state.annotationState.maps);
}

function ensureHistoryScope() {
  if (annotationHistory.mapId !== state.currentMapId) {
    annotationHistory.past = [];
    annotationHistory.future = [];
    annotationHistory.mapId = state.currentMapId;
  }
}

function commitHistorySnapshot(snapshot) {
  annotationHistory.past.push(snapshot);
  if (annotationHistory.past.length > HISTORY_LIMIT) annotationHistory.past.shift();
  annotationHistory.future = [];
  updateHistoryButtons();
}

export function pushAnnotationHistory() {
  if (!state.currentMapId) return;
  ensureHistoryScope();
  commitHistorySnapshot(serializeMaps());
}

export function clearAnnotationHistory() {
  annotationHistory.past = [];
  annotationHistory.future = [];
  annotationHistory.mapId = state.currentMapId;
  updateHistoryButtons();
}

function restoreMapsSnapshot(snapshot) {
  state.annotationState.maps = JSON.parse(snapshot);
  // Selections may reference annotations that no longer exist.
  state.selectedRouteId = null;
  state.selectedRoutePointIndex = null;
  state.routePointDrag = null;
  saveAnnotationState();
  syncAnnotationLayers();
  updateHistoryButtons();
}

export function undoAnnotation() {
  ensureHistoryScope();
  if (!annotationHistory.past.length) return;
  annotationHistory.future.push(serializeMaps());
  restoreMapsSnapshot(annotationHistory.past.pop());
  setAnnotationStatus('Undone');
}

export function redoAnnotation() {
  ensureHistoryScope();
  if (!annotationHistory.future.length) return;
  annotationHistory.past.push(serializeMaps());
  restoreMapsSnapshot(annotationHistory.future.pop());
  setAnnotationStatus('Redone');
}

export function updateHistoryButtons() {
  ensureHistoryScope();
  const undoButton = document.getElementById('undo-annotation');
  const redoButton = document.getElementById('redo-annotation');
  if (undoButton) undoButton.disabled = annotationHistory.past.length === 0;
  if (redoButton) redoButton.disabled = annotationHistory.future.length === 0;
}

export function createAnnotationId(prefix) {
  if (window.crypto && window.crypto.randomUUID) {
    return `${prefix}-${window.crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function isValidColor(value) {
  return /^#[0-9a-f]{6}$/i.test(value || '');
}

export const SHAPE_KINDS = ['circle', 'square', 'triangle', 'cross'];

export function normalizeShapeKind(value) {
  return SHAPE_KINDS.includes(value) ? value : 'circle';
}

export function normalizeShapeSize(value) {
  return Math.min(24, Math.max(6, Number(value) || 8));
}

export function clientPointToMap(clientX, clientY) {
  const img = document.querySelector('#map-image img');
  if (!img || !img.naturalWidth) return null;

  const rect = img.getBoundingClientRect();
  if (
    rect.width <= 0 || rect.height <= 0 ||
    clientX < rect.left || clientX > rect.right ||
    clientY < rect.top || clientY > rect.bottom
  ) {
    return null;
  }

  return {
    x: Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)),
    y: Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)),
  };
}

export function setFogVisibility() {
  const fogCanvas = document.getElementById('fog-canvas');
  if (fogCanvas) {
    fogCanvas.classList.toggle('enabled', Boolean(state.annotationState.settings.fogEnabled));
  }
}

export function normalizeFogBrushMode(value) {
  return value === 'restore' ? 'restore' : 'reveal';
}

export function syncFogBrushModeControls() {
  const mode = normalizeFogBrushMode(state.annotationState.settings.fogBrushMode);
  state.annotationState.settings.fogBrushMode = mode;
  document.querySelectorAll('[data-fog-mode]').forEach((button) => {
    const isActive = button.dataset.fogMode === mode;
    button.classList.toggle('active', isActive);
    button.setAttribute('aria-pressed', String(isActive));
  });

  const map = document.getElementById('map-image');
  if (map) {
    map.classList.toggle(
      'fog-restore-active',
      state.activeTool === 'fog' && mode === 'restore',
    );
  }
}

export function setFogBrushMode(mode) {
  state.annotationState.settings.fogBrushMode = normalizeFogBrushMode(mode);
  syncFogBrushModeControls();
  saveAnnotationState();
}

export function fillFogCanvas() {
  const canvas = document.getElementById('fog-canvas');
  if (!canvas || !canvas.width || !canvas.height) return;

  const context = canvas.getContext('2d');
  context.globalCompositeOperation = 'source-over';
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = FOG_COLOR;
  context.fillRect(0, 0, canvas.width, canvas.height);
}

export function normalizeFogMaskOpacity(context, canvas) {
  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  let maximumAlpha = 0;
  for (let index = 3; index < imageData.data.length; index += 4) {
    maximumAlpha = Math.max(maximumAlpha, imageData.data[index]);
  }
  if (maximumAlpha === 0 || maximumAlpha === 255) return;

  const alphaScale = 255 / maximumAlpha;
  for (let index = 3; index < imageData.data.length; index += 4) {
    imageData.data[index] = Math.min(255, Math.round(imageData.data[index] * alphaScale));
  }
  context.putImageData(imageData, 0, 0);
}

export function configureFogCanvas() {
  const img = document.querySelector('#map-image img');
  const canvas = document.getElementById('fog-canvas');
  const mapId = state.currentMapId;
  if (!img || !img.naturalWidth || !canvas || !mapId) return;

  const resolutionScale = Math.min(
    1,
    FOG_CANVAS_MAX_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight),
  );
  canvas.width = Math.max(1, Math.round(img.naturalWidth * resolutionScale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * resolutionScale));
  fillFogCanvas();
  setFogVisibility();

  const savedMapData = getMapAnnotations(mapId);
  const savedFog = savedMapData && savedMapData.fog;
  if (!savedFog) return;

  const savedMask = new Image();
  savedMask.onload = () => {
    if (state.currentMapId !== mapId) return;
    const context = canvas.getContext('2d');
    context.globalCompositeOperation = 'source-over';
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(savedMask, 0, 0, canvas.width, canvas.height);
    normalizeFogMaskOpacity(context, canvas);
  };
  savedMask.onerror = () => {
    console.warn(`Unable to restore fog data for ${mapId}.`);
    fillFogCanvas();
  };
  savedMask.src = savedFog;
}

export function saveCurrentFog() {
  const canvas = document.getElementById('fog-canvas');
  const mapData = getMapAnnotations();
  if (!canvas || !mapData) return;

  try {
    mapData.fog = canvas.toDataURL('image/png');
    saveAnnotationState();
  } catch (error) {
    console.error('Unable to serialize fog data:', error);
    setAnnotationStatus('Could not save fog', true);
  }
}

export function fogBrushDiameterFraction() {
  const brushSize = Number(state.annotationState.settings.brushSize) || 80;
  return brushSize / FOG_REFERENCE_MAP_METERS;
}

export function applyFogBrushAtPoint(point, previousPoint = null) {
  const canvas = document.getElementById('fog-canvas');
  if (!canvas || !canvas.width || !point) return;

  const context = canvas.getContext('2d');
  const radius = Math.max(
    2,
    (fogBrushDiameterFraction() * Math.min(canvas.width, canvas.height)) / 2,
  );
  const end = { x: point.x * canvas.width, y: point.y * canvas.height };
  const start = previousPoint
    ? { x: previousPoint.x * canvas.width, y: previousPoint.y * canvas.height }
    : end;
  const distance = Math.hypot(end.x - start.x, end.y - start.y);
  const steps = Math.max(1, Math.ceil(distance / Math.max(1, radius * 0.45)));
  const brushMode = normalizeFogBrushMode(state.annotationState.settings.fogBrushMode);

  context.save();
  context.globalCompositeOperation = brushMode === 'restore' ? 'source-over' : 'destination-out';
  context.fillStyle = brushMode === 'restore' ? FOG_COLOR : '#000';
  for (let step = 0; step <= steps; step += 1) {
    const progress = step / steps;
    const x = start.x + (end.x - start.x) * progress;
    const y = start.y + (end.y - start.y) * progress;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
}

export function updateBrushPreview(point) {
  const preview = document.getElementById('brush-preview');
  const stage = document.getElementById('map-stage');
  if (!preview || !stage || !point) {
    if (preview) preview.style.opacity = '0';
    return;
  }

  const diameter = fogBrushDiameterFraction() * Math.min(stage.clientWidth, stage.clientHeight);
  preview.style.left = `${point.x * 100}%`;
  preview.style.top = `${point.y * 100}%`;
  preview.style.width = `${Math.max(4, diameter)}px`;
  preview.style.height = `${Math.max(4, diameter)}px`;
  preview.style.opacity = '1';
}

export function resetCurrentFog() {
  const mapData = getMapAnnotations();
  if (!mapData) return;
  pushAnnotationHistory();
  mapData.fog = null;
  fillFogCanvas();
  saveAnnotationState();
}

export function createShapeGlyph(shapeKind) {
  const glyph = document.createElementNS(SVG_NAMESPACE, 'svg');
  glyph.setAttribute('viewBox', '0 0 24 24');
  glyph.setAttribute('aria-hidden', 'true');
  glyph.setAttribute('fill', 'none');
  glyph.setAttribute('stroke', 'currentColor');
  glyph.setAttribute('stroke-width', '4');
  glyph.setAttribute('stroke-linecap', 'round');
  glyph.setAttribute('stroke-linejoin', 'round');
  glyph.setAttribute('class', `map-shape__glyph map-shape__glyph--${shapeKind}`);

  if (shapeKind === 'circle') {
    const circle = document.createElementNS(SVG_NAMESPACE, 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', '12');
    circle.setAttribute('r', '8');
    glyph.appendChild(circle);
  } else if (shapeKind === 'square') {
    const square = document.createElementNS(SVG_NAMESPACE, 'rect');
    square.setAttribute('x', '4');
    square.setAttribute('y', '4');
    square.setAttribute('width', '16');
    square.setAttribute('height', '16');
    glyph.appendChild(square);
  } else if (shapeKind === 'triangle') {
    const triangle = document.createElementNS(SVG_NAMESPACE, 'path');
    triangle.setAttribute('d', 'M12 3 L21 20 L3 20 Z');
    glyph.appendChild(triangle);
  } else {
    const descendingLine = document.createElementNS(SVG_NAMESPACE, 'path');
    descendingLine.setAttribute('d', 'M5 5 L19 19');
    const ascendingLine = document.createElementNS(SVG_NAMESPACE, 'path');
    ascendingLine.setAttribute('d', 'M19 5 L5 19');
    glyph.append(descendingLine, ascendingLine);
  }

  return glyph;
}

export function renderShapes() {
  const layer = document.getElementById('shape-layer');
  const mapData = getMapAnnotations();
  if (!layer || !mapData) return;
  layer.replaceChildren();

  mapData.shapes.forEach((shapeData) => {
    const shapeKind = normalizeShapeKind(shapeData.shape);
    const shapeSize = normalizeShapeSize(shapeData.size);
    const shapeColor = isValidColor(shapeData.color) ? shapeData.color : '#ef5350';
    const shape = document.createElement('button');
    shape.type = 'button';
    shape.className = 'map-shape';
    shape.dataset.shapeId = shapeData.id;
    shape.style.left = `${shapeData.x * 100}%`;
    shape.style.top = `${shapeData.y * 100}%`;
    shape.style.setProperty('--shape-size', `${shapeSize}px`);
    shape.style.setProperty('--shape-color', shapeColor);
    shape.title = shapeData.label || `${shapeKind} annotation`;
    shape.setAttribute('aria-label', shape.title);

    shape.appendChild(createShapeGlyph(shapeKind));

    if (shapeData.label) {
      const label = document.createElement('span');
      label.className = 'map-shape__label';
      label.textContent = shapeData.label;
      shape.appendChild(label);
    }

    shape.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      if (state.activeTool === 'erase') {
        // Area-delete mode: let the press bubble up so the map stage can
        // start a selection rectangle instead.
        if (state.annotationState.settings.areaDelete) return;
        event.preventDefault();
        event.stopPropagation();
        removeShape(shapeData.id);
      } else if (state.activeTool === 'route') {
        event.preventDefault();
        event.stopPropagation();
        addRoutePoint({ x: shapeData.x, y: shapeData.y });
      }
    });
    layer.appendChild(shape);
  });
}

export function addShape(point) {
  const mapData = getMapAnnotations();
  if (!mapData || !point) return;

  pushAnnotationHistory();
  const selectedShape = document.querySelector('input[name="shape-kind"]:checked');
  const shapeKind = normalizeShapeKind(selectedShape && selectedShape.value);
  const shapeSize = normalizeShapeSize(document.getElementById('shape-size').value);
  const shapeColorInput = document.getElementById('shape-color').value;
  const shapeColor = isValidColor(shapeColorInput) ? shapeColorInput : '#ef5350';
  const labelInput = document.getElementById('shape-label');
  mapData.shapes.push({
    id: createAnnotationId('shape'),
    x: point.x,
    y: point.y,
    shape: shapeKind,
    size: shapeSize,
    color: shapeColor,
    label: labelInput.value.trim(),
  });
  state.annotationState.settings.shapeKind = shapeKind;
  state.annotationState.settings.shapeSize = shapeSize;
  state.annotationState.settings.shapeColor = shapeColor;
  saveAnnotationState();
  renderShapes();
}

export function removeShape(shapeId) {
  const mapData = getMapAnnotations();
  if (!mapData) return;
  pushAnnotationHistory();
  mapData.shapes = mapData.shapes.filter((shape) => shape.id !== shapeId);
  saveAnnotationState();
  renderShapes();
}

export function routePointsAttribute(points) {
  return points.map((point) => `${point.x * 1000},${point.y * 1000}`).join(' ');
}

export function routeLabelPoint(points) {
  if (!Array.isArray(points) || points.length === 0) return null;
  if (points.length === 1) return { ...points[0] };

  const segments = [];
  let totalLength = 0;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    segments.push({ start, end, length });
    totalLength += length;
  }

  if (totalLength === 0) return { ...points[0] };
  let distanceToMiddle = totalLength / 2;
  for (const segment of segments) {
    if (distanceToMiddle <= segment.length) {
      const progress = segment.length === 0 ? 0 : distanceToMiddle / segment.length;
      return {
        x: segment.start.x + (segment.end.x - segment.start.x) * progress,
        y: segment.start.y + (segment.end.y - segment.start.y) * progress,
      };
    }
    distanceToMiddle -= segment.length;
  }

  return { ...points[points.length - 1] };
}

export function createRoutePolyline(points, color, className) {
  const polyline = document.createElementNS(SVG_NAMESPACE, 'polyline');
  polyline.setAttribute('points', routePointsAttribute(points));
  polyline.setAttribute('stroke', isValidColor(color) ? color : '#ffb347');
  polyline.setAttribute('stroke-width', '3');
  polyline.setAttribute('class', className);
  return polyline;
}

export function getSelectedRoute(mapData = getMapAnnotations()) {
  if (!mapData || !state.selectedRouteId) return null;
  return mapData.routes.find((route) => route.id === state.selectedRouteId) || null;
}

export function syncRouteControls() {
  const selectedRoute = getSelectedRoute();
  const routeColor = selectedRoute && isValidColor(selectedRoute.color)
    ? selectedRoute.color
    : state.annotationState.settings.routeColor;
  const colorInput = document.getElementById('route-color');
  const labelInput = document.getElementById('route-label');
  const deleteJointButton = document.getElementById('delete-route-joint');

  if (colorInput) colorInput.value = routeColor;
  if (labelInput) labelInput.value = selectedRoute ? selectedRoute.label : state.routeDraftLabel;
  if (deleteJointButton) {
    deleteJointButton.disabled = !selectedRoute || !Number.isInteger(state.selectedRoutePointIndex);
  }
}

export function renderRouteLabels(mapData) {
  const layer = document.getElementById('route-label-layer');
  if (!layer) return;
  layer.replaceChildren();

  mapData.routes.forEach((route) => {
    const labelText = typeof route.label === 'string' ? route.label.trim() : '';
    const point = routeLabelPoint(route.points);
    if (!labelText || !point) return;

    const label = document.createElement('span');
    label.className = 'route-label';
    label.classList.toggle('selected', route.id === state.selectedRouteId && state.activeTool === 'route');
    label.style.left = `${point.x * 100}%`;
    label.style.top = `${point.y * 100}%`;
    label.textContent = labelText;
    layer.appendChild(label);
  });
}

export function selectRoute(routeId, pointIndex = null) {
  if (state.pendingRoutePoints.length) return;
  state.selectedRouteId = routeId;
  state.selectedRoutePointIndex = Number.isInteger(pointIndex) ? pointIndex : null;
  state.routePointerPoint = null;
  syncRouteControls();
  renderRoutes();
}

export function clearRouteSelection() {
  state.selectedRouteId = null;
  state.selectedRoutePointIndex = null;
  state.routePointDrag = null;
  syncRouteControls();
}

export function renderRoutes() {
  const layer = document.getElementById('route-layer');
  const mapData = getMapAnnotations();
  if (!layer || !mapData) return;
  layer.replaceChildren();

  if (state.selectedRouteId && !getSelectedRoute(mapData)) {
    state.selectedRouteId = null;
    state.selectedRoutePointIndex = null;
  }
  document.getElementById('map-image').classList.toggle(
    'route-editing',
    state.activeTool === 'route' && Boolean(getSelectedRoute(mapData)),
  );

  mapData.routes.forEach((route) => {
    if (!Array.isArray(route.points) || route.points.length < 2) return;
    const isSelected = state.activeTool === 'route' && route.id === state.selectedRouteId;
    const className = `planned-route${isSelected ? ' selected' : ''}`;
    const polyline = createRoutePolyline(route.points, route.color, className);
    polyline.dataset.routeId = route.id;
    polyline.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      if (state.activeTool === 'erase') {
        if (state.annotationState.settings.areaDelete) return; // area mode owns the drag
        event.preventDefault();
        event.stopPropagation();
        removeRoute(route.id);
      } else if (state.activeTool === 'route' && state.pendingRoutePoints.length === 0) {
        event.preventDefault();
        event.stopPropagation();
        selectRoute(route.id);
      }
    });
    layer.appendChild(polyline);

    if (isSelected) {
      route.points.forEach((point, pointIndex) => {
        const node = document.createElementNS(SVG_NAMESPACE, 'circle');
        node.setAttribute('cx', String(point.x * 1000));
        node.setAttribute('cy', String(point.y * 1000));
        node.setAttribute('r', '8');
        node.setAttribute('fill', isValidColor(route.color) ? route.color : '#ffb347');
        node.setAttribute(
          'class',
          `route-joint${state.selectedRoutePointIndex === pointIndex ? ' selected' : ''}`
        );
        node.dataset.routeId = route.id;
        node.dataset.pointIndex = String(pointIndex);
        node.addEventListener('pointerdown', (event) => {
          if (state.activeTool !== 'route' || event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          state.selectedRoutePointIndex = pointIndex;
          state.routePointDrag = {
            routeId: route.id,
            pointIndex,
            pointerId: event.pointerId,
            historySnapshot: serializeMaps(),
          };
          mapStage.setPointerCapture(event.pointerId);
          syncRouteControls();
          renderRoutes();
        });
        node.addEventListener('contextmenu', (event) => {
          if (state.activeTool !== 'route') return;
          event.preventDefault();
          event.stopPropagation();
          state.selectedRoutePointIndex = pointIndex;
          removeSelectedRoutePoint();
        });
        layer.appendChild(node);
      });
    }
  });

  if (state.pendingRoutePoints.length) {
    const previewPoints = state.routePointerPoint
      ? [...pendingRoutePoints, state.routePointerPoint]
      : state.pendingRoutePoints;
    if (previewPoints.length >= 2) {
      layer.appendChild(createRoutePolyline(
        previewPoints,
        state.annotationState.settings.routeColor,
        'route-preview',
      ));
    }

    state.pendingRoutePoints.forEach((point) => {
      const node = document.createElementNS(SVG_NAMESPACE, 'circle');
      node.setAttribute('cx', String(point.x * 1000));
      node.setAttribute('cy', String(point.y * 1000));
      node.setAttribute('r', '7');
      node.setAttribute('fill', state.annotationState.settings.routeColor);
      node.setAttribute('class', 'route-node');
      layer.appendChild(node);
    });
  }

  renderRouteLabels(mapData);
  syncRouteControls();
}

export function updateRouteButtons() {
  const finishButton = document.getElementById('finish-route');
  const cancelButton = document.getElementById('cancel-route');
  if (finishButton) finishButton.disabled = state.pendingRoutePoints.length < 2;
  if (cancelButton) cancelButton.disabled = state.pendingRoutePoints.length === 0;
  syncRouteControls();
}

export function addRoutePoint(point) {
  if (!point) return;
  if (state.selectedRouteId) clearRouteSelection();
  state.pendingRoutePoints.push(point);
  state.routePointerPoint = null;
  updateRouteButtons();
  renderRoutes();
}

export function finishPendingRoute() {
  const mapData = getMapAnnotations();
  if (!mapData || state.pendingRoutePoints.length < 2) return;
  pushAnnotationHistory();
  const route = {
    id: createAnnotationId('route'),
    points: state.pendingRoutePoints.map((point) => ({ ...point })),
    color: isValidColor(state.annotationState.settings.routeColor)
      ? state.annotationState.settings.routeColor
      : '#ffb347',
    label: state.routeDraftLabel.trim(),
  };
  mapData.routes.push(route);
  state.pendingRoutePoints = [];
  state.routePointerPoint = null;
  state.routeDraftLabel = '';
  state.selectedRouteId = route.id;
  state.selectedRoutePointIndex = null;
  saveAnnotationState();
  updateRouteButtons();
  renderRoutes();
}

export function cancelPendingRoute() {
  state.pendingRoutePoints = [];
  state.routePointerPoint = null;
  state.routeDraftLabel = '';
  updateRouteButtons();
  renderRoutes();
}

export function removeRoute(routeId) {
  const mapData = getMapAnnotations();
  if (!mapData) return;
  pushAnnotationHistory();
  mapData.routes = mapData.routes.filter((route) => route.id !== routeId);
  if (state.selectedRouteId === routeId) clearRouteSelection();
  saveAnnotationState();
  renderRoutes();
}

export function removeSelectedRoutePoint() {
  const mapData = getMapAnnotations();
  const route = getSelectedRoute(mapData);
  if (!route || !Number.isInteger(state.selectedRoutePointIndex)) return;
  if (state.selectedRoutePointIndex < 0 || state.selectedRoutePointIndex >= route.points.length) return;

  pushAnnotationHistory();
  route.points.splice(state.selectedRoutePointIndex, 1);
  state.selectedRoutePointIndex = null;
  state.routePointDrag = null;
  if (route.points.length < 2) {
    mapData.routes = mapData.routes.filter((item) => item.id !== route.id);
    state.selectedRouteId = null;
  }
  saveAnnotationState();
  renderRoutes();
}

export function moveSelectedRoutePoint(event, point) {
  if (!state.routePointDrag || event.pointerId !== state.routePointDrag.pointerId || !point) return false;
  const mapData = getMapAnnotations();
  const route = mapData && mapData.routes.find((item) => item.id === state.routePointDrag.routeId);
  if (!route || !route.points[state.routePointDrag.pointIndex]) return false;
  route.points[state.routePointDrag.pointIndex] = point;
  state.routePointDrag.moved = true;
  renderRoutes();
  event.preventDefault();
  return true;
}

export function finishRoutePointDrag(event) {
  if (!state.routePointDrag || event.pointerId !== state.routePointDrag.pointerId) return;
  if (mapStage.hasPointerCapture(event.pointerId)) {
    mapStage.releasePointerCapture(event.pointerId);
  }
  // Only record history when the joint actually moved — a plain grab/click
  // must not create an undo step.
  if (state.routePointDrag.moved) {
    commitHistorySnapshot(state.routePointDrag.historySnapshot);
  }
  state.routePointDrag = null;
  saveAnnotationState();
  renderRoutes();
}

export function syncAnnotationLayers() {
  configureFogCanvas();
  renderShapes();
  renderRoutes();
}

export const toolHelp = {
  pan: 'Drag to pan. Use the mouse wheel or pinch to zoom.',
  fog: 'Use Reveal to clear explored ground or Restore fog to correct mistakes.',
  shape: 'Choose a shape, size, and colour, then click the map to place it.',
  route: 'Draw a route or click one to edit it. Drag joints to move; right-click or Delete removes one.',
  erase: 'Click a shape or route to remove it, or enable Area delete and drag a rectangle.',
};

export function setActiveTool(tool) {
  if (!toolHelp[tool]) return;
  if (state.activeTool === 'fog' && tool !== 'fog' && state.fogDrawing) {
    finishFogStroke();
  }
  if (state.activeTool === 'route' && tool !== 'route') {
    if (state.pendingRoutePoints.length) cancelPendingRoute();
    state.routeDraftLabel = '';
    clearRouteSelection();
  }
  if (state.activeTool === 'erase' && tool !== 'erase' && areaDrag) {
    cancelAreaDrag();
  }
  state.activeTool = tool;

  document.querySelectorAll('.tool-button').forEach((button) => {
    const isActive = button.dataset.tool === tool;
    button.classList.toggle('active', isActive);
    button.setAttribute('aria-pressed', String(isActive));
  });
  document.querySelectorAll('[data-options-for]').forEach((options) => {
    options.hidden = options.dataset.optionsFor !== tool;
  });

  const map = document.getElementById('map-image');
  if (map) {
    map.classList.toggle('annotation-active', tool !== 'pan');
    map.classList.toggle('fog-active', tool === 'fog');
    map.classList.toggle(
      'fog-restore-active',
      tool === 'fog' && normalizeFogBrushMode(state.annotationState.settings.fogBrushMode) === 'restore',
    );
    map.classList.toggle('erase-active', tool === 'erase');
    map.classList.toggle('route-editing', tool === 'route' && Boolean(state.selectedRouteId));
  }
  document.getElementById('tool-help').textContent = toolHelp[tool];

  if (tool !== 'fog') updateBrushPreview(null);
  if (tool !== 'route') state.routePointerPoint = null;
  syncRouteControls();
  renderRoutes();
}

export function syncAnnotationControls() {
  const brushSize = Math.min(200, Math.max(20, Number(state.annotationState.settings.brushSize) || 80));
  const fogBrushMode = normalizeFogBrushMode(state.annotationState.settings.fogBrushMode);
  const shapeKind = normalizeShapeKind(state.annotationState.settings.shapeKind);
  const shapeSize = normalizeShapeSize(state.annotationState.settings.shapeSize);
  const shapeColor = isValidColor(state.annotationState.settings.shapeColor)
    ? state.annotationState.settings.shapeColor
    : '#ef5350';
  const routeColor = isValidColor(state.annotationState.settings.routeColor)
    ? state.annotationState.settings.routeColor
    : '#ffb347';
  state.annotationState.settings.brushSize = brushSize;
  state.annotationState.settings.fogBrushMode = fogBrushMode;
  state.annotationState.settings.shapeKind = shapeKind;
  state.annotationState.settings.shapeSize = shapeSize;
  state.annotationState.settings.shapeColor = shapeColor;
  state.annotationState.settings.routeColor = routeColor;
  state.annotationState.settings.areaDelete = Boolean(state.annotationState.settings.areaDelete);
  delete state.annotationState.settings.markerIcon;

  document.getElementById('fog-toggle').checked = Boolean(state.annotationState.settings.fogEnabled);
  document.getElementById('area-delete-toggle').checked = state.annotationState.settings.areaDelete;
  document.getElementById('fog-brush-size').value = String(brushSize);
  document.getElementById('fog-brush-output').textContent = `${brushSize} m`;
  syncFogBrushModeControls();
  document.querySelectorAll('input[name="shape-kind"]').forEach((input) => {
    input.checked = input.value === shapeKind;
  });
  document.getElementById('shape-size').value = String(shapeSize);
  document.getElementById('shape-size-output').textContent = `${shapeSize} px`;
  document.getElementById('shape-color').value = shapeColor;
  syncRouteControls();
  setFogVisibility();
}

// ─── Map stage pointer interaction (fog / shape / route drawing) ─────────
// Lives here (not passages.js) so the module graph stays acyclic:
// passages.js -> annotations.js is one-way.
const mapStage = document.getElementById('map-stage');

// ─── Erase: area delete ──────────────────────────────────────────────────────
// With "Area delete" enabled, a drag on the map removes every shape whose
// centre lies inside the rectangle and every route whose points or segments
// intersect it. Fog is intentionally untouched (the Explore tool covers fog).
let areaDrag = null; // { pointerId, start, end } in normalized map coordinates

function pointInArea(point, area) {
  return (
    point.x >= area.minX && point.x <= area.maxX &&
    point.y >= area.minY && point.y <= area.maxY
  );
}

function segmentsIntersect(p1, p2, p3, p4) {
  const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = cross(p3, p4, p1);
  const d2 = cross(p3, p4, p2);
  const d3 = cross(p1, p2, p3);
  const d4 = cross(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function segmentIntersectsArea(start, end, area) {
  if (pointInArea(start, area) || pointInArea(end, area)) return true;
  const corners = [
    { x: area.minX, y: area.minY },
    { x: area.maxX, y: area.minY },
    { x: area.maxX, y: area.maxY },
    { x: area.minX, y: area.maxY },
  ];
  for (let index = 0; index < 4; index += 1) {
    if (segmentsIntersect(start, end, corners[index], corners[(index + 1) % 4])) return true;
  }
  return false;
}

function routeIntersectsArea(route, area) {
  const points = Array.isArray(route.points) ? route.points : [];
  if (points.some((point) => pointInArea(point, area))) return true;
  for (let index = 1; index < points.length; index += 1) {
    if (segmentIntersectsArea(points[index - 1], points[index], area)) return true;
  }
  return false;
}

function areaFromDrag(start, end) {
  const area = {
    minX: Math.min(start.x, end.x),
    maxX: Math.max(start.x, end.x),
    minY: Math.min(start.y, end.y),
    maxY: Math.max(start.y, end.y),
  };
  // Ignore plain clicks — only real drags delete anything.
  if (area.maxX - area.minX < 0.004 && area.maxY - area.minY < 0.004) return null;
  return area;
}

function updateAreaPreview() {
  const preview = document.getElementById('area-preview');
  if (!preview) return;
  const area = areaDrag && areaFromDrag(areaDrag.start, areaDrag.end);
  if (!area) {
    preview.style.display = 'none';
    return;
  }
  preview.style.display = 'block';
  preview.style.left = `${area.minX * 100}%`;
  preview.style.top = `${area.minY * 100}%`;
  preview.style.width = `${(area.maxX - area.minX) * 100}%`;
  preview.style.height = `${(area.maxY - area.minY) * 100}%`;
}

function hideAreaPreview() {
  const preview = document.getElementById('area-preview');
  if (preview) preview.style.display = 'none';
}

function cancelAreaDrag() {
  if (!areaDrag) return;
  if (mapStage.hasPointerCapture(areaDrag.pointerId)) {
    mapStage.releasePointerCapture(areaDrag.pointerId);
  }
  areaDrag = null;
  hideAreaPreview();
}

function finishAreaDrag(event) {
  if (!areaDrag || event.pointerId !== areaDrag.pointerId) return;
  if (mapStage.hasPointerCapture(event.pointerId)) {
    mapStage.releasePointerCapture(event.pointerId);
  }
  const area = areaFromDrag(areaDrag.start, areaDrag.end);
  areaDrag = null;
  hideAreaPreview();
  if (area) deleteInArea(area);
}

function deleteInArea(area) {
  const mapData = getMapAnnotations();
  if (!mapData) return;

  const shapes = mapData.shapes.filter((shape) => !pointInArea(shape, area));
  const routes = mapData.routes.filter((route) => !routeIntersectsArea(route, area));
  const removed =
    (mapData.shapes.length - shapes.length) +
    (mapData.routes.length - routes.length);

  if (!removed) {
    setAnnotationStatus('Nothing inside the area');
    return;
  }

  pushAnnotationHistory();
  mapData.shapes = shapes;
  mapData.routes = routes;
  clearRouteSelection();
  saveAnnotationState();
  renderShapes();
  renderRoutes();
  setAnnotationStatus(removed === 1 ? 'Deleted 1 annotation' : `Deleted ${removed} annotations`);
}

function finishFogStroke(event) {
  if (!state.fogDrawing) return;
  state.fogDrawing = false;
  state.lastFogPoint = null;
  const pointerId = event && event.pointerId !== undefined ? event.pointerId : state.fogPointerId;
  if (pointerId !== null && mapStage.hasPointerCapture(pointerId)) {
    mapStage.releasePointerCapture(pointerId);
  }
  state.fogPointerId = null;
  saveCurrentFog();
}

mapStage.addEventListener('pointerdown', (event) => {
  if (!state.currentMapId || state.activeTool === 'pan' || event.button !== 0) return;
  const point = clientPointToMap(event.clientX, event.clientY);
  if (!point) return;

  event.preventDefault();
  event.stopPropagation();

  if (state.activeTool === 'fog') {
    pushAnnotationHistory();
    state.fogDrawing = true;
    state.fogPointerId = event.pointerId;
    state.lastFogPoint = point;
    mapStage.setPointerCapture(event.pointerId);
    applyFogBrushAtPoint(point);
    updateBrushPreview(point);
  } else if (state.activeTool === 'shape') {
    addShape(point);
  } else if (state.activeTool === 'route') {
    addRoutePoint(point);
  } else if (state.activeTool === 'erase' && state.annotationState.settings.areaDelete) {
    areaDrag = { pointerId: event.pointerId, start: point, end: point };
    mapStage.setPointerCapture(event.pointerId);
    updateAreaPreview();
  }
});

mapStage.addEventListener('pointermove', (event) => {
  if (!state.currentMapId) return;
  const point = clientPointToMap(event.clientX, event.clientY);

  if (areaDrag && event.pointerId === areaDrag.pointerId) {
    if (point) {
      areaDrag.end = point;
      updateAreaPreview();
    }
    event.preventDefault();
    return;
  }

  if (moveSelectedRoutePoint(event, point)) return;

  if (state.activeTool === 'fog') updateBrushPreview(point);
  if (state.activeTool === 'route' && state.pendingRoutePoints.length) {
    state.routePointerPoint = point;
    renderRoutes();
  }

  if (state.fogDrawing && point) {
    applyFogBrushAtPoint(point, state.lastFogPoint);
    state.lastFogPoint = point;
    event.preventDefault();
  }
});

mapStage.addEventListener('pointerup', (event) => {
  finishFogStroke(event);
  finishRoutePointDrag(event);
  finishAreaDrag(event);
});
mapStage.addEventListener('pointercancel', (event) => {
  finishFogStroke(event);
  finishRoutePointDrag(event);
  cancelAreaDrag();
});
mapStage.addEventListener('pointerleave', () => {
  if (!state.fogDrawing) updateBrushPreview(null);
  if (state.activeTool === 'route' && state.pendingRoutePoints.length) {
    state.routePointerPoint = null;
    renderRoutes();
  }
});

// ─── Toolbar wiring: undo/redo, area-delete toggle, keyboard shortcuts ───────
const undoAnnotationButton = document.getElementById('undo-annotation');
if (undoAnnotationButton) undoAnnotationButton.addEventListener('click', undoAnnotation);

const redoAnnotationButton = document.getElementById('redo-annotation');
if (redoAnnotationButton) redoAnnotationButton.addEventListener('click', redoAnnotation);

const areaDeleteToggleInput = document.getElementById('area-delete-toggle');
if (areaDeleteToggleInput) {
  areaDeleteToggleInput.addEventListener('change', () => {
    state.annotationState.settings.areaDelete = areaDeleteToggleInput.checked;
    saveAnnotationState();
  });
}

document.addEventListener('keydown', (event) => {
  if (!state.currentMapId || !(event.ctrlKey || event.metaKey)) return;
  const target = event.target;
  if (
    target &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
  ) {
    return;
  }
  const key = event.key.toLowerCase();
  if (key === 'z') {
    event.preventDefault();
    if (event.shiftKey) redoAnnotation();
    else undoAnnotation();
  } else if (key === 'y') {
    event.preventDefault();
    redoAnnotation();
  }
});

updateHistoryButtons();
