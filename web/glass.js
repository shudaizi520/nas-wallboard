// The client sends only colours from the wallpaper under this widget.
// The old client supplies 10 x 18 averages, the new client also retains
// the 4 x 4 sub-samples of each cell for a more detailed refracted rim.
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
function validGrid(colors, size) {
  if (!Array.isArray(colors) || colors.length !== size) return false;
  for (const c of colors) if (!Number.isInteger(c) || c < 0 || c > 0xffffff) return false;
  return true;
}

// Neighbour contrast separates dense texture from uniform colour and
// smooth gradients. Recompute only on a wallpaper or placement change.
function texture(colors, columns) {
  let delta = 0, pairs = 0;
  function compare(a, b) {
    const dr = (a >> 16) - (b >> 16);
    const dg = ((a >> 8) & 255) - ((b >> 8) & 255);
    const db = (a & 255) - (b & 255);
    delta += Math.min(80, .25 * Math.abs(dr) + .6 * Math.abs(dg) + .15 * Math.abs(db));
    pairs++;
  }
  for (let i = 0; i < colors.length; i++) {
    if (i >= columns) compare(colors[i], colors[i - columns]);
    if (i % columns) compare(colors[i], colors[i - 1]);
  }
  const t = clamp((delta / pairs - (columns >= 40 ? 3 : 7)) / 30, 0, 1);
  return t * t * (3 - 2 * t);
}

export function glassPalette(colors, previous, detail, fineDetail) {
  if (!validGrid(colors, 180)) return null;
  const mean = colors.reduce((sum, c) =>
    sum + .2126 * (c >> 16) + .7152 * ((c >> 8) & 255) + .0722 * (c & 255), 0) / colors.length;
  const light = mean >= (previous === 'light' ? 135 : previous === 'dark' ? 156 : 145);
  const high = validGrid(fineDetail, 46080);
  const fine = validGrid(detail, 2880);
  const samples = high ? fineDetail : fine ? detail : colors;
  const columns = high ? 160 : fine ? 40 : 10;
  return {
    mode: light ? 'light' : 'dark',
    complexity: texture(samples, columns),
    colors: samples,
    columns,
    rows: high ? 288 : fine ? 72 : 18,
  };
}

// Compress transmission only where small text needs extra contrast. This
// operates on the blurred field so a change in the tint has no visible seams.
export function transmission(luminance, light, high = false) {
  const limit = light ? (249 - luminance) / (high ? 78 : 64) : (luminance - 17) / (high ? 82 : 60);
  return 1 / Math.sqrt(Math.sqrt((1 / (high ? .99 : .84)) ** 4 + limit ** 4));
}

function wallpaperField(palette, w, h, density) {
  const {columns, rows, colors, complexity} = palette;
  const high = columns === 160;
  const radius = high ? .75 + complexity * 2.75 : columns === 40 ? 8 + complexity * 15 : 6 + complexity * 9;
  const cellW = w / columns, cellH = h / rows;
  // Extend the perimeter by three blur radii. WebView has no desktop
  // pixels behind its transparent document for CSS blur to sample.
  const padX = Math.ceil(3 * radius * density / cellW) + 1;
  const padY = Math.ceil(3 * radius * density / cellH) + 1;
  const grid = document.createElement('canvas');
  grid.width = columns + 2 * padX;
  grid.height = rows + 2 * padY;
  const small = grid.getContext('2d', {alpha:false});
  if (!small) return null;
  const cells = small.createImageData(grid.width, grid.height);
  for (let y = 0; y < grid.height; y++) {
    const row = clamp(y - padY, 0, rows - 1) * columns;
    for (let x = 0; x < grid.width; x++) {
      const c = colors[row + clamp(x - padX, 0, columns - 1)];
      const i = 4 * (y * grid.width + x);
      cells.data[i] = c >> 16;
      cells.data[i + 1] = (c >> 8) & 255;
      cells.data[i + 2] = c & 255;
      cells.data[i + 3] = 255;
    }
  }
  small.putImageData(cells, 0, 0);
  const buffer = document.createElement('canvas');
  buffer.width = w;
  buffer.height = h;
  const ctx = buffer.getContext('2d', {alpha:false, willReadFrequently:true});
  if (!ctx) return null;
  const blur = radius => {
    ctx.filter = 'blur(' + radius * density + 'px) saturate(' + (high ? 113 : 130) + '%)';
    ctx.drawImage(grid, -padX * cellW, -padY * cellH, grid.width * cellW, grid.height * cellH);
    return ctx.getImageData(0, 0, w, h);
  };
  // The coarse grid has already averaged the background over ~30 CSS px.
  return {frame:blur(radius), edge:blur(1.15).data};
}

const bell = (v, width) => Math.exp(-((v / width) ** 2));
function paint(canvas, palette, width, height, density) {
  const w = canvas.width = Math.round(width * density);
  const h = canvas.height = Math.round(height * density);
  const ctx = canvas.getContext('2d', {alpha:false});
  if (!ctx) return false;
  const field = wallpaperField(palette, w, h, density);
  if (!field) return false;
  const {frame, edge} = field;
  const pixels = frame.data;
  const light = palette.mode === 'light';
  const high = palette.columns === 160;
  const tint = light ? [247,250,255] : [9,17,33];
  const radius = 30;
  for (let y = 0; y < h; y++) {
    const dy = (y + .5 - h / 2) / density;
    const v = Math.abs(dy) - height / 2 + radius;
    for (let x = 0; x < w; x++) {
      const dx = (x + .5 - w / 2) / density;
      const u = Math.abs(dx) - width / 2 + radius;
      const i = (y * w + x) * 4;
      const length = u > 0 && v > 0 ? Math.hypot(u, v) : Math.max(u, v);
      const d = Math.max(0, radius - length);
      const luma = .2126 * pixels[i] + .7152 * pixels[i+1] + .0722 * pixels[i+2];
      // Keep the existing luminance guard on mixed light/dark wallpaper.
      const pass = transmission(luma, light, high) * (1 - (high ? .04 : .23) * palette.complexity)
        + .075 * (1 - palette.complexity) * (light ? luma / 255 : 1 - luma / 255) ** 5;
      let j = i, shine = 0, shade = 0, detail = 0;
      if (d < 13) {
        const nx = Math.sign(dx) * (u > 0 && v > 0 ? u / length : Number(u >= v));
        const ny = Math.sign(dy) * (u > 0 && v > 0 ? v / length : Number(v > u));
        const ramp = 1 - d / 13, dist = 24 * density * ramp ** 3;
        j = 4 * (clamp(Math.round(y - ny * dist), 0, h - 1) * w + clamp(Math.round(x - nx * dist), 0, w - 1));
        detail = .87 * ramp * ramp;
        // Fade the two diagonal reflections out before the middle of each side.
        // Bright wallpaper needs much less specular light than a dark background.
        const reach = Math.min(width, height) * .28;
        const corner = clamp(1 + Math.min(u, v) / reach, 0, 1);
        if (dx * dy > 0 && corner > 0) {
          const fade = corner * corner * (3 - 2 * corner);
          const alignment = Math.abs(.64 * nx + .768 * ny);
          const strength = (.08 + .26 * (1 - luma / 255)) * (dy < 0 ? 1 : .7);
          shine = strength * fade * alignment ** 3 * (bell(d - .94, .84) + .18 * bell(d - 2.7, 1.8));
        }
        shade = (light ? .022 : .045) * ramp * ramp;
      }
      const glint = (light ? .11 : .049) * Math.max(0, .68 - dx / 340 - dy / 520);
      for (let k = 0; k < 3; k++) {
        // Apply the same tint to refracted and blurred colours so an even
        // wallpaper cannot turn into a contrasting strip at the bevel.
        const refracted = pixels[i+k] + (edge[j+k] - pixels[i+k]) * detail;
        const value = (tint[k] + (refracted - tint[k]) * pass) * (1 - shade);
        pixels[i+k] = value + (255 - value) * Math.min(.98, shine + glint);
      }
    }
  }
  ctx.putImageData(frame, 0, 0);
  return true;
}

export function desktopGlass(panel) {
  let palette, canvas, painted;
  function clear() {
    canvas?.remove();
    delete panel.dataset.glass;
  }
  function sync() {
    const surface = panel.querySelector?.('.theme-content.free section');
    if (!surface || !palette) return clear();
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.className = 'wallpaper-glass';
      canvas.setAttribute('aria-hidden','true');
    }
    if (canvas.parentNode !== surface) surface.prepend(canvas);
    panel.dataset.glass = palette.mode;
    const width = surface.clientWidth, height = surface.clientHeight;
    if (!width || !height) return clear();
    const density = Math.min(window.devicePixelRatio || 1, 2, 960 / width, 1920 / height);
    if (painted?.palette === palette && painted.width === width && painted.height === height &&
        painted.density === density) return;
    painted = null;
    if (!paint(canvas, palette, width, height, density)) return clear();
    painted = {palette, width, height, density};
  }
  return {
    sync,
    receive(colors, detail, fineDetail) {
      palette = glassPalette(colors, palette?.mode, detail, fineDetail);
      sync();
    },
  };
}
