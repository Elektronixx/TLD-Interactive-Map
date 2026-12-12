// Central mutable app state, shared across modules.
// Defaults mirror the original script.js top-level lets. Fields whose original
// init was a function call (annotationState) are assigned by their owning
// module at evaluation time.
export const state = {
  currentCategory: 'pilgrim',
  maps: {},
  currentMapId: null,
  activeTool: 'pan',
  annotationState: null,
  zoomLevel: 1,
  panX: 0,
  panY: 0,
  dragging: false,
  dragStartX: 0,
  dragStartY: 0,
  dragStartPanX: 0,
  dragStartPanY: 0,
  fogDrawing: false,
  fogPointerId: null,
  lastFogPoint: null,
  pendingRoutePoints: [],
  routePointerPoint: null,
  selectedRouteId: null,
  selectedRoutePointIndex: null,
  routePointDrag: null,
  routeDraftLabel: '',
};
