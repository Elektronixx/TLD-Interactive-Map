// Entry point — module graph + browser-history wiring.
// (Replaces the old "Init & Browser History" section; scaleMapAreas and its
// resize listener are gone: the hotspot layer scales with the image via CSS.)
import { state } from './state.js';
import { updateMaps } from './catalog.js';
import { loadMap, showStartMap } from './router.js';
import './annotations.js';
import './difficulty.js';
import './viewport.js';
import './zoom-controls.js';
import './passages.js';
import './ui.js';
import './hotspots.js';

window.addEventListener('popstate', () => {
  const hash = window.location.hash.replace('#', '');
  if (hash) {
    loadMap(hash, false); // don't push to history again
  } else {
    showStartMap(false);  // no hash -> home screen
  }
});

window.addEventListener('load', async () => {
  await updateMaps(); // wait for the maps catalog first

  // Deep link support (e.g. /#mystery-lake)
  const hash = window.location.hash.replace('#', '');
  if (hash && state.maps[hash]) {
    loadMap(hash, false);
  }
});
