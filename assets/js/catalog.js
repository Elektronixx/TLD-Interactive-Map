import { state } from './state.js';
// ─── Maps JSON ───────────────────────────────────────────────────────────────

export async function updateMaps() {
  // Loading the generated script works on both http(s):// and file:// URLs.
  // Firefox intentionally blocks fetch() for sibling files opened via file://.
  if (window.TLD_MAPS && typeof window.TLD_MAPS === 'object') {
    state.maps = window.TLD_MAPS;
    console.log('Maps data loaded from the local catalogue.');
    return;
  }

  try {
    const response = await fetch('assets/js/maps.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.maps = await response.json();
    console.log('Maps data loaded.');
  } catch (error) {
    console.error('Error fetching maps.json:', error);
    const img = document.getElementById('start-map-image');
    if (img) img.alt = 'Failed to load map data. Please refresh the page.';
  }
}
