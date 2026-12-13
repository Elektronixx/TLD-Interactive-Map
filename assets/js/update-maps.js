// ─── Map Catalogue & Image Mirror Updater ─────────────────────────────────────
// Runs daily via .github/workflows/update-maps.yml (or manually).
//
// 1. Scrapes the two Steam guides and finds the map image URLs per difficulty.
//    The difficulty is read from the guide's table headers ("Pilgrim / Voyageur
//    / Stalker" vs. "Interloper / Misery"), not from the order of the links.
// 2. Merges the result into the existing maps.json — entries that could not be
//    scraped are kept (last known good), so a partial guide failure can never
//    wipe the catalogue.
// 3. Downloads new/changed images into img/ at the repo root. Every download is
//    validated (HTTP 200, image/* content type, minimum size). A failed
//    download keeps the previous file/URL untouched.
// 4. Rewrites maps.json and maps-data.js. Entries point at the local files
//    ("img/...") and keep the original Steam URL under "source" as fallback.
//
// Exit codes: 0 = success (possibly with warnings), 1 = fatal (catalogue
// left untouched, workflow run goes red).

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const GUIDE_URLS = [
  'https://steamcommunity.com/sharedfiles/filedetails/?id=3255435617', // HokuOwl: Updated Region Maps
  'https://steamcommunity.com/sharedfiles/filedetails/?id=2899955301', // Krueger: Tales from the Far Territory
];

const CATEGORIES = ['pilgrim', 'interloper'];
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const IMG_DIR = path.join(REPO_ROOT, 'img');
const MIN_IMAGE_BYTES = 1024; // sanity floor; the content-type check does the heavy lifting
const FETCH_RETRIES = 3;
const DOWNLOAD_CONCURRENCY = 4;
const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ─── HTTP helpers ─────────────────────────────────────────────────────────────

async function fetchWithRetry(url, options = {}) {
  let lastError;
  for (let attempt = 1; attempt <= FETCH_RETRIES; attempt++) {
    try {
      const response = await fetch(url, {
        redirect: 'follow',
        ...options,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
          ...(options.headers || {}),
        },
      });
      // Retry server errors and rate limits; client errors fail fast.
      if (!response.ok && (response.status >= 500 || response.status === 429)) {
        throw new Error(`HTTP ${response.status}`);
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < FETCH_RETRIES) await sleep(1500 * attempt);
    }
  }
  throw lastError;
}

async function fetchPage(url) {
  const response = await fetchWithRetry(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`);
  return response.text();
}

// ─── Guide parsing ────────────────────────────────────────────────────────────

function normalizeMapName(name) {
  if (!name) return '';
  return name
    .trim()
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/-v\d+(\.\d+)*$/, '')
    .replace(/^\|dlc\|-/i, '')
    .replace(/^\|tftft\|-/i, '')
    .replace(/-map$/i, '')
    .replace(/'/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function stripTags(html) {
  return html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();
}

// Walks forward from the opening tag and counts <div>/</div> to find the
// matching close — the same technique as before, proven against both guides.
function extractBlocks(html, marker) {
  const blocks = [];
  let pos = 0;
  while (true) {
    const start = html.indexOf(marker, pos);
    if (start === -1) break;
    const blockStart = html.lastIndexOf('<div', start);
    let depth = 0;
    let i = blockStart;
    let closed = false;
    while (i < html.length) {
      if (html[i] === '<') {
        if (html.startsWith('<div', i)) depth++;
        else if (html.startsWith('</div>', i)) {
          depth--;
          if (depth === 0) {
            blocks.push(html.slice(blockStart, i + 6));
            pos = i + 6;
            closed = true;
            break;
          }
        }
      }
      i++;
    }
    if (!closed) break; // malformed HTML guard
  }
  return blocks;
}

function extractDetailBoxes(html) {
  return extractBlocks(html, 'class="subSection detailBox"');
}

function extractTitle(boxHtml) {
  const match = boxHtml.match(/<div[^>]*class="[^"]*subSectionTitle[^"]*"[^>]*>([\s\S]*?)<\/div>/);
  if (!match) return '';
  return stripTags(match[1]);
}

function extractTables(boxHtml) {
  return extractBlocks(boxHtml, 'class="bb_table"');
}

function tableCells(tableHtml, className) {
  const cells = [];
  const regex = new RegExp(`<div[^>]*class="[^"]*${className}[^"]*"[^>]*>([\\s\\S]*?)</div>`, 'g');
  let match;
  while ((match = regex.exec(tableHtml)) !== null) cells.push(match[1]);
  return cells;
}

function linksInHtml(html) {
  const links = [];
  const tagRegex = /<a\s([^>]*)>/g;
  let match;
  while ((match = tagRegex.exec(html)) !== null) {
    const attrs = match[1];
    if (!attrs.includes('modalContentLink')) continue;
    const hrefMatch = attrs.match(/href="([^"]+)"/);
    if (hrefMatch) links.push(hrefMatch[1].trim());
  }
  return [...new Set(links)];
}

// Determines which link is the pilgrim and which is the interloper variant.
// The guides lay the two maps out in a table whose headers name the difficulty
// groups, so the columns are matched by header text instead of link order.
// Bonus tables ("Snow shelter fishing spot", "Ambler's Lake", ...) are ignored.
function classifyBox(boxHtml) {
  const tables = extractTables(boxHtml);

  // Preferred: table with explicit difficulty headers.
  for (const table of tables) {
    const headers = tableCells(table, 'bb_table_th').map(stripTags);
    const pilgrimIdx = headers.findIndex((h) => /pilgrim/i.test(h));
    const interloperIdx = headers.findIndex((h) => /interloper/i.test(h));
    if (pilgrimIdx === -1 || interloperIdx === -1) continue;
    const cells = tableCells(table, 'bb_table_td');
    const pilgrimLinks = linksInHtml(cells[pilgrimIdx] || '');
    const interloperLinks = linksInHtml(cells[interloperIdx] || '');
    if (pilgrimLinks[0] && interloperLinks[0]) {
      return { pilgrim: pilgrimLinks[0], interloper: interloperLinks[0], via: 'table headers' };
    }
    console.warn('  ! Difficulty table found but a column has no image; using fallback.');
    break;
  }

  // Single-image table (e.g. "All difficulties"): one map for every category.
  if (tables.length === 1) {
    const cells = tableCells(tables[0], 'bb_table_td');
    const headers = tableCells(tables[0], 'bb_table_th').map(stripTags);
    const links = linksInHtml(cells[0] || '');
    if (cells.length === 1 && links[0]) {
      return { pilgrim: links[0], interloper: links[0], via: `"${headers[0] || 'single'}" table` };
    }
  }

  // Fallback: first two image links in box order (previous behaviour).
  const links = linksInHtml(boxHtml);
  if (links.length === 0) return null;
  return { pilgrim: links[0], interloper: links[1] || links[0], via: 'link order (fallback)' };
}

// ─── Image mirroring ──────────────────────────────────────────────────────────

function safeFileName(mapId) {
  return mapId
    .replace(/[^a-z0-9-]+/gi, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function downloadImage(url, destBase) {
  const response = await fetchWithRetry(url, { headers: { Accept: 'image/*,*/*;q=0.8' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!contentType.startsWith('image/')) {
    throw new Error(`not an image (content-type: ${contentType || 'unknown'})`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length < MIN_IMAGE_BYTES) {
    throw new Error(`suspiciously small (${buffer.length} bytes)`);
  }
  const ext = EXT_BY_MIME[contentType] || 'jpg';
  const file = `${destBase}.${ext}`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, buffer);
  // Remove stale siblings from earlier formats (e.g. .jpg after a .png switch)
  // so the mirror never accumulates orphaned files.
  const base = path.basename(destBase);
  for (const entry of await fs.readdir(path.dirname(file))) {
    if (entry.startsWith(`${base}.`) && entry !== path.basename(file)) {
      await fs.unlink(path.join(path.dirname(file), entry));
    }
  }
  return { file, bytes: buffer.length };
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  // 1) Existing catalogue = last known good state.
  const jsonPath = path.join(__dirname, 'maps.json');
  let existing = {};
  try {
    existing = JSON.parse(await fs.readFile(jsonPath, 'utf8'));
  } catch (error) {
    console.warn(`Could not read existing maps.json (${error.message}); starting empty.`);
  }

  // 2) Scrape the guides.
  const scraped = {};
  let guidesFailed = 0;
  for (const url of GUIDE_URLS) {
    try {
      console.log(`Fetching ${url}`);
      const html = await fetchPage(url);
      const boxes = extractDetailBoxes(html);
      console.log(`Found ${boxes.length} detail boxes`);
      if (boxes.length === 0) throw new Error('no detail boxes found');
      for (const box of boxes) {
        const mapName = normalizeMapName(extractTitle(box));
        if (!mapName) {
          console.warn('Skipping box with empty name');
          continue;
        }
        const classified = classifyBox(box);
        if (!classified) {
          console.warn(`Skipping "${mapName}" (no images found)`);
          continue;
        }
        if (scraped[mapName]) {
          console.warn(`Duplicate map name "${mapName}" — keeping the first occurrence`);
          continue;
        }
        scraped[mapName] = classified;
        console.log(`Found "${mapName}" via ${classified.via}`);
      }
    } catch (error) {
      guidesFailed++;
      console.error(`Guide failed: ${error.message}`);
    }
  }

  if (Object.keys(scraped).length === 0) {
    console.error('No maps scraped from any guide — keeping the existing catalogue untouched.');
    process.exit(1);
  }

  // 3) Plan downloads: only new or changed URLs. Unchanged, already mirrored
  //    entries are skipped so steady-state runs touch nothing.
  const plan = [];
  const planIndex = new Map();
  for (const [mapId, info] of Object.entries(scraped)) {
    const old = existing[mapId] || {};
    const oldSource = old.source || {};
    for (const category of CATEGORIES) {
      const newUrl = info[category];
      const prevUrl =
        oldSource[category] ||
        (typeof old[category] === 'string' && /^https?:\/\//.test(old[category]) ? old[category] : null);
      const mirrored = typeof old[category] === 'string' && old[category].startsWith('img/');
      if (newUrl === prevUrl && mirrored) continue;
      const item = {
        mapId,
        category,
        url: newUrl,
        destBase: path.join(IMG_DIR, `${safeFileName(mapId)}-${category}`),
        previousValue: typeof old[category] === 'string' ? old[category] : null,
        previousSource: prevUrl,
      };
      plan.push(item);
      planIndex.set(`${mapId}|${category}`, item);
    }
  }

  const seenNames = new Set();
  for (const item of plan) {
    const key = path.basename(item.destBase);
    if (seenNames.has(key)) {
      console.error(`File name collision: "${item.mapId}" maps to ${key} — aborting without changes.`);
      process.exit(1);
    }
    seenNames.add(key);
  }

  // 4) Download with bounded concurrency.
  let downloaded = 0;
  let failed = 0;
  const results = new Map();
  const queue = [...plan];
  async function worker() {
    while (queue.length > 0) {
      const item = queue.shift();
      try {
        const { file, bytes } = await downloadImage(item.url, item.destBase);
        results.set(`${item.mapId}|${item.category}`, file);
        downloaded++;
        const rel = path.relative(REPO_ROOT, file).split(path.sep).join('/');
        console.log(`Downloaded ${item.mapId}/${item.category} → ${rel} (${(bytes / 1024).toFixed(0)} KB)`);
      } catch (error) {
        failed++;
        console.error(`FAILED ${item.mapId}/${item.category}: ${error.message} — keeping previous value`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(DOWNLOAD_CONCURRENCY, plan.length) }, worker));

  // 5) Build the new catalogue: existing entries first (kept as-is), then the
  //    scraped ones on top with local paths + source URLs.
  const catalog = {};
  for (const [mapId, old] of Object.entries(existing)) {
    catalog[mapId] = { ...old, source: { ...(old.source || {}) } };
  }
  const warnings = [];
  for (const [mapId, info] of Object.entries(scraped)) {
    const old = existing[mapId] || {};
    const oldSource = old.source || {};
    const entry = {
      pilgrim: old.pilgrim || '',
      interloper: old.interloper || '',
      source: { ...oldSource },
    };
    for (const category of CATEGORIES) {
      const newUrl = info[category];
      const item = planIndex.get(`${mapId}|${category}`);
      const file = item ? results.get(`${mapId}|${category}`) : undefined;
      if (file) {
        entry[category] = path.relative(REPO_ROOT, file).split(path.sep).join('/');
        entry.source[category] = newUrl;
      } else if (item) {
        // Download failed → last known good (previous file, else the Steam URL).
        entry[category] = item.previousValue || newUrl;
        entry.source[category] = item.previousSource || newUrl;
        warnings.push(`${mapId}/${category}: download failed — keeping previous value`);
      } else {
        // Unchanged and already mirrored → keep as-is.
        entry[category] = old[category];
        entry.source[category] = oldSource[category] || newUrl;
      }
    }
    catalog[mapId] = entry;
  }
  for (const mapId of Object.keys(existing)) {
    if (!(mapId in scraped)) {
      warnings.push(`"${mapId}" was not found in the guides this run — kept from the previous catalogue`);
    }
  }

  // 6) Write the catalogues (formats unchanged, so file:// support stays).
  const serialized = JSON.stringify(catalog, null, 2);
  await fs.writeFile(jsonPath, serialized, 'utf8');
  const scriptContents = [
    '// Generated by update-maps.js. Keeps map data available on file:// URLs.',
    `window.TLD_MAPS = ${serialized};`,
    '',
  ].join('\n');
  await fs.writeFile(path.join(__dirname, 'maps-data.js'), scriptContents, 'utf8');

  // 7) Summary.
  console.log('─'.repeat(50));
  console.log(
    `Catalogue: ${Object.keys(catalog).length} entries | downloaded: ${downloaded} | ` +
    `failed: ${failed} | unchanged: ${plan.length === 0 ? 0 : Object.keys(scraped).length * 2 - plan.length}`
  );
  for (const warning of warnings) console.warn(`warning: ${warning}`);
  if (guidesFailed > 0) {
    console.warn(`${guidesFailed} guide(s) failed this run; their entries were kept from the previous catalogue.`);
  }
}

main().catch((error) => {
  console.error('Fatal error:', error.message || error);
  process.exit(1);
});
