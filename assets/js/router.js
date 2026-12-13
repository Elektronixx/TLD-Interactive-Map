import { state } from './state.js';
import { cancelPendingRoute, setActiveTool, setAnnotationStatus, syncAnnotationLayers } from './annotations.js';
import { resetTransform } from './viewport.js';
// ─── Show/Load Map ────────────────────────────────────────────────────────────

export function showMap(mapId, resetView = true) {
  document.querySelectorAll('.image-container').forEach((image) => {
    image.classList.remove('active');
    image.style.left = '0px';
    image.style.top = '0px';
  });

  const mapEntry = state.maps[mapId];
  const mapImageUrl = mapEntry && mapEntry[state.currentCategory];
  // Mirrored catalogues carry the original Steam URL under "source" — used
  // as a one-time fallback if the local file is missing or broken.
  const fallbackUrl = mapEntry && mapEntry.source && mapEntry.source[state.currentCategory];
  if (mapImageUrl) {
    const img = document.querySelector('#map-image img');
    img.onload = () => {
      if (state.currentMapId === mapId) {
        setAnnotationStatus('Saved locally');
        window.requestAnimationFrame(syncAnnotationLayers);
      }
    };
    img.onerror = () => {
      // Stale loads (e.g. empty src when returning to the start map)
      // must not report errors for the map that is currently shown.
      if (state.currentMapId !== mapId) return;
      // Local mirror file missing or broken: try the original Steam URL once.
      if (fallbackUrl && img.src !== fallbackUrl) {
        img.src = fallbackUrl;
        return;
      }
      img.alt = 'This region map could not be loaded. Check your internet connection and try again.';
      setAnnotationStatus('Map image could not be loaded', true);
    };
    img.src = mapImageUrl;
    if (resetView) resetTransform();
    document.querySelector('#map-image').classList.add('active');
    if (img.complete && img.naturalWidth) {
      window.requestAnimationFrame(syncAnnotationLayers);
    }
    return true;
  } else {
    console.error('Map URL not found for', mapId, state.currentCategory);
    return false;
  }
}

export function loadMap(mapId, updateHistory = true) {
  if (!state.maps[mapId] || !state.maps[mapId][state.currentCategory]) {
    console.error('Map data is not available for', mapId, state.currentCategory);
    return;
  }

  cancelPendingRoute();
  state.currentMapId = mapId;
  document.querySelectorAll('.highlight-overlay').forEach((el) => el.remove());
  showMap(mapId);
  document.getElementById('start-map-image').style.display = 'none';
  document.querySelector('#images-wrapper').style.display = 'block';
  document.body.classList.add('map-open');

  // Adds the map to the browser history
  if (updateHistory) {
    window.history.pushState({ mapId: mapId }, '', `#${mapId}`);
  }
}

export function showStartMap(updateHistory = true) {
  cancelPendingRoute();
  state.currentMapId = null;
  document.getElementById('start-map-image').style.display = 'block';
  document.querySelectorAll('.image-container').forEach((image) => {
    image.classList.remove('active');
  });
  const img = document.querySelector('#map-image img');
  if (img) img.src = '';
  resetTransform();
  document.body.classList.remove('map-open');
  setActiveTool('pan');

  // Clears the hash from the URL and adds to history
  if (updateHistory) {
    window.history.pushState({ mapId: 'home' }, '', window.location.pathname + window.location.search);
  }
}

document.getElementById('homeButton').addEventListener('click', () => showStartMap());
