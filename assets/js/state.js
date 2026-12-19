// Central mutable app state, shared across modules.
// annotationState is assigned by its owning module at evaluation time.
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
