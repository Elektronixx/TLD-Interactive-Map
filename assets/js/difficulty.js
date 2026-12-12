import { state } from './state.js';
import { setAnnotationStatus } from './annotations.js';
import { showMap } from './router.js';
// ─── Difficulty ───────────────────────────────────────────────────────────────

export function setCategory(difficulty) {
  if (!['pilgrim', 'interloper'].includes(difficulty)) return false;
  if (state.currentMapId && (!state.maps[state.currentMapId] || !state.maps[state.currentMapId][difficulty])) {
    setAnnotationStatus('This difficulty map is not available', true);
    return false;
  }
  if (state.currentCategory === difficulty) return true;

  state.currentCategory = difficulty;
  if (state.currentMapId) showMap(state.currentMapId, false);
  return true;
}

document.querySelectorAll('.difficulty-buttons button').forEach((button) => {
  button.addEventListener('click', () => {
    if (!setCategory(button.id.toLowerCase())) return;
    document.querySelectorAll('.difficulty-buttons button').forEach((btn) => {
      btn.classList.remove('active');
    });
    button.classList.add('active');
  });
});
