// Start-map hotspot overlay — replaces the <map>/<area> image map,
// scaleMapAreas() and the intro aura animation.
// Hotspots are real <button> elements positioned in percent, so they scale
// with the image automatically (fixes ultra-wide clipping + a11y for free).
import { REGIONS, MAP_WIDTH, MAP_HEIGHT } from './data/regions.js';
import { loadMap } from './router.js';

function buildHotspots() {
  const layer = document.getElementById('hotspot-layer');
  if (!layer) return;

  const frag = document.createDocumentFragment();
  for (const r of REGIONS) {
    const [x1, y1, x2, y2] = r.rect;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hotspot';
    btn.dataset.region = r.id;
    btn.title = r.name;
    btn.setAttribute('aria-label', r.name + ' öffnen');
    btn.style.left = (x1 / MAP_WIDTH) * 100 + '%';
    btn.style.top = (y1 / MAP_HEIGHT) * 100 + '%';
    btn.style.width = ((x2 - x1) / MAP_WIDTH) * 100 + '%';
    btn.style.height = ((y2 - y1) / MAP_HEIGHT) * 100 + '%';
    btn.addEventListener('click', () => loadMap(r.target));
    frag.appendChild(btn);
  }
  layer.appendChild(frag);

  // Intro pulse (replaces the old .highlight-aura overlay animation).
  const btns = layer.querySelectorAll('.hotspot');
  btns.forEach((b) => b.classList.add('pulse'));
  setTimeout(() => btns.forEach((b) => b.classList.remove('pulse')), 4000);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', buildHotspots);
} else {
  buildHotspots();
}

export { buildHotspots };
