// Procedurally generated PBR textures (no external image files needed).
import * as THREE from 'three';

export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// tileable value noise
function makeNoise(size, seed) {
  const r = rng(seed);
  const g = new Float32Array(size * size);
  for (let i = 0; i < g.length; i++) g[i] = r();
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const x0 = ((xi % size) + size) % size, y0 = ((yi % size) + size) % size;
    const x1 = (x0 + 1) % size, y1 = (y0 + 1) % size;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = g[y0 * size + x0], b = g[y0 * size + x1], c = g[y1 * size + x0], d = g[y1 * size + x1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

function fbmFactory(seed, baseSize = 8) {
  const ns = [makeNoise(baseSize, seed), makeNoise(baseSize * 2, seed + 1), makeNoise(baseSize * 4, seed + 2), makeNoise(baseSize * 8, seed + 3), makeNoise(baseSize * 16, seed + 4)];
  return (u, v, oct = 5) => {
    let s = 0, amp = 0.5, tot = 0;
    for (let o = 0; o < oct; o++) {
      const n = ns[o];
      const sz = baseSize * (1 << o);
      s += n(u * sz, v * sz) * amp; tot += amp; amp *= 0.5;
    }
    return s / tot;
  };
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function toTexture(c, srgb = true, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// Height canvas -> tangent space normal map canvas
function heightToNormal(hc, strength = 2.0, wrap = true) {
  const w = hc.width, h = hc.height;
  const src = hc.getContext('2d').getImageData(0, 0, w, h).data;
  const out = canvas(w, h);
  const octx = out.getContext('2d');
  const img = octx.createImageData(w, h);
  const d = img.data;
  const H = (x, y) => {
    if (wrap) { x = (x + w) % w; y = (y + h) % h; } else { x = Math.max(0, Math.min(w - 1, x)); y = Math.max(0, Math.min(h - 1, y)); }
    return src[(y * w + x) * 4] / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      let nx = -dx, ny = dy, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      const i = (y * w + x) * 4;
      d[i] = (nx * 0.5 + 0.5) * 255;
      d[i + 1] = (ny * 0.5 + 0.5) * 255;
      d[i + 2] = (nz * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

// apply per-pixel noise/grime to a region
function grime(ctx, x0, y0, w, h, seed, amount = 0.12, streaks = 0.0) {
  const img = ctx.getImageData(x0, y0, w, h);
  const d = img.data;
  const f = fbmFactory(seed, 4);
  const r = rng(seed + 9);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let n = (f(x / w, y / h) - 0.5) * 2 * amount + (r() - 0.5) * amount * 0.5;
      if (streaks > 0) n -= streaks * Math.max(0, f(x / w * 3.0, 0.1, 3) - 0.45) * (y / h);
      d[i] = Math.max(0, Math.min(255, d[i] * (1 + n)));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] * (1 + n)));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] * (1 + n)));
    }
  }
  ctx.putImageData(img, x0, y0);
}

// --------------------------------------------------------------------------
// Building facade atlas
// --------------------------------------------------------------------------
export const STYLE = {
  GLASS: 0, OFFICE: 1, BRICK: 2, PANEL: 3, DARKGLASS: 4, INDUSTRIAL: 5, STOREFRONT: 6, ROOF: 7,
  CONCRETE: 8, ROADDECK: 9, SIDING: 10, MALL: 11, TERMINAL: 12, HOUSEROOF: 13, RUBBLE: 14, HANGAR: 15,
};
export const ATLAS_TILES = 16;
const T = 256;

export function makeFacadeAtlas() {
  const W = T * ATLAS_TILES;
  const albedo = canvas(W, T), mask = canvas(W, T), height = canvas(W, T);
  const A = albedo.getContext('2d'), M = mask.getContext('2d'), Hh = height.getContext('2d');
  // mask: R = window (light-able), G = roughness, B = metalness
  const rgb = (r, g, b) => `rgb(${r | 0},${g | 0},${b | 0})`;
  const fill = (ctx, x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
  const R = rng(42);

  function tile(i, fn) {
    const ox = i * T;
    A.save(); M.save(); Hh.save();
    A.translate(ox, 0); M.translate(ox, 0); Hh.translate(ox, 0);
    A.beginPath(); A.rect(0, 0, T, T); A.clip();
    M.beginPath(); M.rect(0, 0, T, T); M.clip();
    Hh.beginPath(); Hh.rect(0, 0, T, T); Hh.clip();
    fn(ox);
    A.restore(); M.restore(); Hh.restore();
  }
  // a window: glass gradient reflecting sky
  function glass(x, y, w, h, tint = [40, 60, 75], rough = 18, metal = 230, lit = 255) {
    const g = A.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, rgb(tint[0] * 1.5, tint[1] * 1.5, tint[2] * 1.5));
    g.addColorStop(1, rgb(tint[0] * 0.7, tint[1] * 0.7, tint[2] * 0.7));
    A.fillStyle = g; A.fillRect(x, y, w, h);
    fill(M, x, y, w, h, rgb(lit, rough, metal));
    fill(Hh, x, y, w, h, '#404040');
  }

  // 0 glass curtain wall
  tile(STYLE.GLASS, () => {
    fill(A, 0, 0, T, T, '#3a4a55'); fill(M, 0, 0, T, T, rgb(0, 60, 200)); fill(Hh, 0, 0, T, T, '#808080');
    glass(6, 6, T / 2 - 9, T - 40, [52, 78, 92], 12, 235);
    glass(T / 2 + 3, 6, T / 2 - 9, T - 40, [52, 78, 92], 12, 235);
    fill(A, 0, T - 34, T, 34, '#2b3a44'); // spandrel
    fill(M, 0, T - 34, T, 34, rgb(0, 40, 220));
    fill(A, 0, T - 36, T, 3, '#9aa4ab'); fill(Hh, 0, T - 36, T, 3, '#c0c0c0');
    fill(A, T / 2 - 3, 0, 6, T, '#8d979e'); fill(Hh, T / 2 - 3, 0, 6, T, '#d0d0d0'); fill(M, T / 2 - 3, 0, 6, T, rgb(0, 80, 240));
    fill(A, 0, 0, 4, T, '#8d979e'); fill(A, T - 4, 0, 4, T, '#8d979e');
  });
  // 1 office: concrete spandrel + ribbon window
  tile(STYLE.OFFICE, () => {
    fill(A, 0, 0, T, T, '#b9b4aa'); fill(M, 0, 0, T, T, rgb(0, 210, 0)); fill(Hh, 0, 0, T, T, '#a0a0a0');
    glass(0, 40, T, 150, [45, 55, 62], 20, 200);
    for (let k = 0; k < 4; k++) { fill(A, k * 64 - 3, 40, 6, 150, '#5e6366'); fill(Hh, k * 64 - 3, 40, 6, 150, '#909090'); fill(M, k * 64 - 3, 40, 6, 150, rgb(0, 90, 200)); }
    fill(A, 0, 188, T, 6, '#8f8a80'); fill(Hh, 0, 188, T, 6, '#e0e0e0');
    grime(A, 0, 0, T, T, 11, 0.08, 0.25);
  });
  // 2 brick with windows
  tile(STYLE.BRICK, () => {
    fill(A, 0, 0, T, T, '#7a3f2c'); fill(M, 0, 0, T, T, rgb(0, 235, 0)); fill(Hh, 0, 0, T, T, '#909090');
    for (let y = 0; y < T; y += 12) {
      const off = (y / 12) % 2 ? 12 : 0;
      for (let x = -24; x < T; x += 24) {
        const c = 90 + R() * 40;
        fill(A, x + off + 1, y + 1, 22, 10, rgb(c + 20, c * 0.48, c * 0.35));
        fill(Hh, x + off + 1, y + 1, 22, 10, '#a8a8a8');
      }
    }
    for (const wx of [36, 148]) {
      fill(A, wx - 6, 52, 84, 8, '#c9c2b5'); fill(A, wx - 6, 196, 84, 10, '#c9c2b5'); fill(Hh, wx - 6, 196, 84, 10, '#c8c8c8');
      glass(wx, 60, 72, 136, [42, 48, 52], 25, 160);
      fill(A, wx + 34, 60, 4, 136, '#e8e4dc'); fill(A, wx, 124, 72, 4, '#e8e4dc');
    }
    grime(A, 0, 0, T, T, 22, 0.1, 0.3);
  });
  // 3 concrete panel residential
  tile(STYLE.PANEL, () => {
    fill(A, 0, 0, T, T, '#cdbfa6'); fill(M, 0, 0, T, T, rgb(0, 220, 0)); fill(Hh, 0, 0, T, T, '#a0a0a0');
    fill(A, 0, 0, T, 3, '#8b8170'); fill(A, 0, 0, 3, T, '#8b8170'); fill(Hh, 0, 0, T, 3, '#505050'); fill(Hh, 0, 0, 3, T, '#505050');
    glass(40, 70, 70, 110, [40, 46, 50], 30, 140);
    glass(146, 70, 70, 110, [40, 46, 50], 30, 140);
    fill(A, 30, 180, 196, 30, '#9d9585'); fill(Hh, 30, 180, 196, 30, '#d8d8d8'); // balcony slab
    for (let k = 0; k < 13; k++) fill(A, 32 + k * 15, 160, 3, 22, '#555');
    grime(A, 0, 0, T, T, 33, 0.1, 0.4);
  });
  // 4 dark glass with fins
  tile(STYLE.DARKGLASS, () => {
    fill(A, 0, 0, T, T, '#15191c'); fill(M, 0, 0, T, T, rgb(0, 40, 240));
    glass(0, 0, T, T, [22, 28, 34], 8, 245);
    for (const x of [0, 85, 170]) { fill(A, x, 0, 10, T, '#30363a'); fill(Hh, x, 0, 10, T, '#f0f0f0'); fill(M, x, 0, 10, T, rgb(0, 70, 250)); }
    fill(A, 0, T - 10, T, 10, '#252a2e'); fill(M, 0, T - 10, T, 10, rgb(0, 60, 250));
  });
  // 5 industrial corrugated metal
  tile(STYLE.INDUSTRIAL, () => {
    for (let x = 0; x < T; x += 8) {
      const g = A.createLinearGradient(x, 0, x + 8, 0);
      g.addColorStop(0, '#6f7a7e'); g.addColorStop(0.5, '#9aa4a8'); g.addColorStop(1, '#5d676b');
      A.fillStyle = g; A.fillRect(x, 0, 8, T);
      const h = Hh.createLinearGradient(x, 0, x + 8, 0);
      h.addColorStop(0, '#404040'); h.addColorStop(0.5, '#c0c0c0'); h.addColorStop(1, '#404040');
      Hh.fillStyle = h; Hh.fillRect(x, 0, 8, T);
    }
    fill(M, 0, 0, T, T, rgb(0, 120, 190));
    glass(0, 20, T, 34, [60, 70, 70], 40, 120, 160);
    grime(A, 0, 0, T, T, 55, 0.12, 0.6);
  });
  // 6 storefront
  tile(STYLE.STOREFRONT, () => {
    fill(A, 0, 0, T, T, '#3b3f42'); fill(M, 0, 0, T, T, rgb(0, 120, 200)); fill(Hh, 0, 0, T, T, '#a0a0a0');
    const signs = ['#b8322a', '#2a6cb8', '#2aa36e', '#d8a12a', '#7b2ab8', '#e6e6e6'];
    fill(A, 0, 0, T, 50, signs[Math.floor(R() * signs.length)]); fill(M, 0, 0, T, 50, rgb(255, 120, 0));
    glass(8, 62, T - 16, 186, [70, 80, 84], 10, 220);
    fill(A, T / 2 - 4, 62, 8, 186, '#222'); fill(Hh, T / 2 - 4, 62, 8, 186, '#d0d0d0');
    fill(A, 0, 248, T, 8, '#555');
  });
  // 7 roof gravel
  tile(STYLE.ROOF, () => {
    fill(A, 0, 0, T, T, '#5d5c58'); fill(M, 0, 0, T, T, rgb(0, 245, 0)); fill(Hh, 0, 0, T, T, '#808080');
    const img = A.getImageData(0, 0, T, T); // will be overwritten by grime; draw dots
    for (let k = 0; k < 2500; k++) { const c = 60 + R() * 60; fill(A, R() * T, R() * T, 2, 2, rgb(c, c, c * 0.95)); }
    fill(A, 0, 0, T, 6, '#77746e'); fill(A, 0, 0, 6, T, '#77746e'); fill(Hh, 0, 0, T, 6, '#e0e0e0'); fill(Hh, 0, 0, 6, T, '#e0e0e0');
    grime(A, 0, 0, T, T, 77, 0.15);
    void img;
  });
  // 8 concrete plain
  tile(STYLE.CONCRETE, () => {
    fill(A, 0, 0, T, T, '#9b9890'); fill(M, 0, 0, T, T, rgb(0, 225, 0)); fill(Hh, 0, 0, T, T, '#909090');
    fill(A, 0, 0, T, 2, '#6d6a64'); fill(A, 0, 0, 2, T, '#6d6a64'); fill(Hh, 0, 0, T, 2, '#404040'); fill(Hh, 0, 0, 2, T, '#404040');
    for (let k = 0; k < 6; k++) { fill(A, 30 + k * 40, 120, 4, 4, '#6a675f'); }
    grime(A, 0, 0, T, T, 88, 0.14, 0.5);
  });
  // 9 road deck (top of bridge segments)
  tile(STYLE.ROADDECK, () => {
    fill(A, 0, 0, T, T, '#3a3a3a'); fill(M, 0, 0, T, T, rgb(0, 230, 0)); fill(Hh, 0, 0, T, T, '#808080');
    for (let k = 0; k < 3000; k++) { const c = 40 + R() * 40; fill(A, R() * T, R() * T, 2, 2, rgb(c, c, c)); }
    fill(A, 0, 0, T, 2, '#555');
    grime(A, 0, 0, T, T, 99, 0.18);
  });
  // 10 siding (houses)
  tile(STYLE.SIDING, () => {
    fill(A, 0, 0, T, T, '#d9d4c7'); fill(M, 0, 0, T, T, rgb(0, 200, 0)); fill(Hh, 0, 0, T, T, '#a0a0a0');
    for (let y = 0; y < T; y += 10) { fill(A, 0, y, T, 2, '#b4ae9f'); fill(Hh, 0, y, T, 2, '#404040'); }
    fill(A, 76, 62, 104, 124, '#f2efe8');
    glass(84, 70, 88, 108, [40, 46, 52], 25, 120);
    fill(A, 126, 70, 4, 108, '#f2efe8'); fill(A, 84, 122, 88, 4, '#f2efe8');
    grime(A, 0, 0, T, T, 1010, 0.06, 0.2);
  });
  // 11 mall
  tile(STYLE.MALL, () => {
    fill(A, 0, 0, T, T, '#e4e2dc'); fill(M, 0, 0, T, T, rgb(0, 150, 60)); fill(Hh, 0, 0, T, T, '#a0a0a0');
    fill(A, 0, 0, T, 2, '#aaa'); fill(A, 0, 128, T, 2, '#aaa'); fill(A, 128, 0, 2, T, '#aaa');
    glass(10, 150, T - 20, 90, [55, 70, 80], 12, 220);
    grime(A, 0, 0, T, 150, 1111, 0.05, 0.2);
  });
  // 12 terminal / airport glass
  tile(STYLE.TERMINAL, () => {
    fill(A, 0, 0, T, T, '#c8ccd0'); fill(M, 0, 0, T, T, rgb(0, 80, 230));
    glass(4, 4, T - 8, T - 8, [70, 95, 110], 8, 240);
    for (const x of [0, 128]) { fill(A, x, 0, 6, T, '#d0d4d8'); fill(Hh, x, 0, 6, T, '#e0e0e0'); fill(M, x, 0, 6, T, rgb(0, 60, 240)); }
    fill(A, 0, 120, T, 6, '#d0d4d8'); fill(M, 0, 120, T, 6, rgb(0, 60, 240));
  });
  // 13 house roof tiles
  tile(STYLE.HOUSEROOF, () => {
    fill(A, 0, 0, T, T, '#5a3328'); fill(M, 0, 0, T, T, rgb(0, 200, 0)); fill(Hh, 0, 0, T, T, '#808080');
    for (let y = 0; y < T; y += 16) {
      for (let x = (y / 16) % 2 ? -10 : 0; x < T; x += 20) {
        const c = 70 + R() * 30;
        fill(A, x + 1, y + 1, 18, 14, rgb(c + 25, c * 0.5, c * 0.38));
        const g = Hh.createLinearGradient(0, y, 0, y + 16); g.addColorStop(0, '#606060'); g.addColorStop(1, '#d0d0d0');
        Hh.fillStyle = g; Hh.fillRect(x + 1, y + 1, 18, 14);
      }
    }
    grime(A, 0, 0, T, T, 1313, 0.12);
  });
  // 14 rubble / broken interior
  tile(STYLE.RUBBLE, () => {
    fill(A, 0, 0, T, T, '#7a756c'); fill(M, 0, 0, T, T, rgb(0, 250, 0)); fill(Hh, 0, 0, T, T, '#808080');
    for (let k = 0; k < 400; k++) {
      const c = 60 + R() * 90, s = 2 + R() * 10;
      const x = R() * T, y = R() * T;
      fill(A, x, y, s, s, rgb(c, c * 0.96, c * 0.9));
      fill(Hh, x, y, s, s, rgb(c * 2, c * 2, c * 2));
    }
    A.strokeStyle = '#3a3630'; A.lineWidth = 2;
    for (let k = 0; k < 6; k++) { A.beginPath(); A.moveTo(R() * T, 0); A.lineTo(R() * T, T); A.stroke(); }
    grime(A, 0, 0, T, T, 1414, 0.2);
  });
  // 15 hangar white metal
  tile(STYLE.HANGAR, () => {
    for (let x = 0; x < T; x += 16) {
      const g = A.createLinearGradient(x, 0, x + 16, 0);
      g.addColorStop(0, '#b9bec2'); g.addColorStop(0.5, '#e2e6e8'); g.addColorStop(1, '#a9aeb2');
      A.fillStyle = g; A.fillRect(x, 0, 16, T);
      const h = Hh.createLinearGradient(x, 0, x + 16, 0);
      h.addColorStop(0, '#505050'); h.addColorStop(0.5, '#b0b0b0'); h.addColorStop(1, '#505050');
      Hh.fillStyle = h; Hh.fillRect(x, 0, 16, T);
    }
    fill(M, 0, 0, T, T, rgb(0, 110, 200));
    grime(A, 0, 0, T, T, 1515, 0.06, 0.5);
  });

  const normal = heightToNormal(height, 3.0, true);
  const mk = (c, srgb) => {
    const t = toTexture(c, srgb, true);
    t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping;
    return t;
  };
  return { albedo: mk(albedo, true), mask: mk(mask, false), normal: mk(normal, false) };
}

// --------------------------------------------------------------------------
// Ground textures
// --------------------------------------------------------------------------
function noiseTexture(size, seed, base, variance, opts = {}) {
  const c = canvas(size, size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const f = fbmFactory(seed, opts.base || 4);
  const r = rng(seed);
  const hc = canvas(size, size);
  const hctx = hc.getContext('2d');
  const himg = hctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = f(x / size, y / size);
      const g = (r() - 0.5) * (opts.grain ?? 0.15);
      const k = (n - 0.5) * variance + g;
      const i = (y * size + x) * 4;
      d[i] = Math.max(0, Math.min(255, base[0] * (1 + k)));
      d[i + 1] = Math.max(0, Math.min(255, base[1] * (1 + k)));
      d[i + 2] = Math.max(0, Math.min(255, base[2] * (1 + k)));
      d[i + 3] = 255;
      const hv = Math.max(0, Math.min(255, (n + g) * 255));
      himg.data[i] = himg.data[i + 1] = himg.data[i + 2] = hv; himg.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  hctx.putImageData(himg, 0, 0);
  return { c, ctx, hc, hctx };
}

export function makeGroundTextures() {
  const out = {};
  // Asphalt
  const asp = noiseTexture(512, 7, [58, 58, 60], 0.35, { grain: 0.35 });
  const R = rng(5);
  asp.ctx.strokeStyle = 'rgba(20,20,20,0.6)'; asp.ctx.lineWidth = 1.2;
  for (let k = 0; k < 14; k++) {
    asp.ctx.beginPath();
    let x = R() * 512, y = R() * 512; asp.ctx.moveTo(x, y);
    for (let s = 0; s < 8; s++) { x += (R() - 0.5) * 60; y += (R() - 0.5) * 60; asp.ctx.lineTo(x, y); }
    asp.ctx.stroke();
  }
  for (let k = 0; k < 6; k++) { asp.ctx.fillStyle = `rgba(30,30,32,${0.25 + R() * 0.2})`; asp.ctx.fillRect(R() * 512, R() * 512, 30 + R() * 80, 30 + R() * 60); }
  out.asphalt = toTexture(asp.c);
  out.asphaltN = toTexture(heightToNormal(asp.hc, 1.5), false);

  // Road strip with lane markings: u across 16 m, v along 16 m
  const road = canvas(512, 512);
  const rc = road.getContext('2d');
  rc.drawImage(asp.c, 0, 0);
  const px = 512 / 16;
  const line = (x, w, color, dashed) => {
    rc.fillStyle = color;
    if (!dashed) rc.fillRect(x * px - (w * px) / 2, 0, w * px, 512);
    else for (let y = 0; y < 512; y += 6 * px) rc.fillRect(x * px - (w * px) / 2, y, w * px, 3 * px);
  };
  rc.fillStyle = '#2f2f31'; rc.fillRect(0, 0, 0.5 * px, 512); rc.fillRect(512 - 0.5 * px, 0, 0.5 * px, 512); // gutters
  line(8 - 0.12, 0.12, '#d8b23a'); line(8 + 0.12, 0.12, '#d8b23a');
  line(4.4, 0.13, '#e2e2dc', true); line(11.6, 0.13, '#e2e2dc', true);
  line(0.9, 0.15, '#e2e2dc'); line(15.1, 0.15, '#e2e2dc');
  grime(rc, 0, 0, 512, 512, 123, 0.08);
  out.road = toTexture(road);

  // Intersection with crosswalks
  const inter = canvas(512, 512);
  const ic = inter.getContext('2d');
  ic.drawImage(asp.c, 0, 0);
  ic.fillStyle = '#dcdcd6';
  for (let k = 0; k < 8; k++) {
    const p = (1.4 + k * 1.75) * px;
    ic.fillRect(p, 0.3 * px, 0.9 * px, 2.6 * px); ic.fillRect(p, 512 - 2.9 * px, 0.9 * px, 2.6 * px);
    ic.fillRect(0.3 * px, p, 2.6 * px, 0.9 * px); ic.fillRect(512 - 2.9 * px, p, 2.6 * px, 0.9 * px);
  }
  grime(ic, 0, 0, 512, 512, 321, 0.1);
  out.intersection = toTexture(inter);

  // Sidewalk tiles
  const sw = noiseTexture(512, 17, [150, 147, 140], 0.18, { grain: 0.2 });
  sw.ctx.fillStyle = 'rgba(70,68,64,0.8)'; sw.hctx.fillStyle = '#000';
  for (let k = 0; k <= 4; k++) { const p = k * 128; sw.ctx.fillRect(p - 1, 0, 3, 512); sw.ctx.fillRect(0, p - 1, 512, 3); sw.hctx.fillRect(p - 1, 0, 3, 512); sw.hctx.fillRect(0, p - 1, 512, 3); }
  out.sidewalk = toTexture(sw.c);
  out.sidewalkN = toTexture(heightToNormal(sw.hc, 2.5), false);

  // Grass
  const gr = noiseTexture(512, 27, [62, 84, 38], 0.6, { grain: 0.45, base: 6 });
  out.grass = toTexture(gr.c);
  out.grassN = toTexture(heightToNormal(gr.hc, 1.5), false);

  // Concrete plaza / parking
  const pl = noiseTexture(512, 37, [120, 118, 112], 0.25, { grain: 0.25 });
  out.concrete = toTexture(pl.c);
  out.concreteN = toTexture(heightToNormal(pl.hc, 1.2), false);

  // Sand
  const sd = noiseTexture(512, 47, [196, 178, 140], 0.25, { grain: 0.3, base: 8 });
  out.sand = toTexture(sd.c);
  out.sandN = toTexture(heightToNormal(sd.hc, 2.0), false);

  // Dirt / rock for hills
  const rk = noiseTexture(512, 57, [92, 88, 72], 0.7, { grain: 0.4, base: 4 });
  out.rock = toTexture(rk.c);
  out.rockN = toTexture(heightToNormal(rk.hc, 3.0), false);

  // Parking lot (lines)
  const pk = canvas(512, 512);
  const pc = pk.getContext('2d');
  pc.drawImage(asp.c, 0, 0);
  pc.fillStyle = '#d6d6d0';
  for (let k = 0; k <= 4; k++) pc.fillRect(k * 128 - 3, 0, 6, 200);
  for (let k = 0; k <= 4; k++) pc.fillRect(k * 128 - 3, 312, 6, 200);
  out.parking = toTexture(pk);

  // Runway
  const rw = canvas(512, 512);
  const rwc = rw.getContext('2d');
  rwc.drawImage(asp.c, 0, 0);
  rwc.fillStyle = '#e8e8e2';
  rwc.fillRect(250, 0, 12, 200);
  rwc.fillRect(20, 0, 8, 512); rwc.fillRect(484, 0, 8, 512);
  out.runway = toTexture(rw);
  return out;
}

// --------------------------------------------------------------------------
// FX sprites
// --------------------------------------------------------------------------
export function makeFxTextures() {
  const out = {};
  // Smoke puff: noisy soft blob
  {
    const s = 128, c = canvas(s, s), ctx = c.getContext('2d');
    const img = ctx.createImageData(s, s);
    const f = fbmFactory(99, 4);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const dx = (x - s / 2) / (s / 2), dy = (y - s / 2) / (s / 2);
      const r = Math.sqrt(dx * dx + dy * dy);
      const n = f(x / s, y / s);
      let a = Math.max(0, 1 - r) ** 1.5 * (0.45 + n * 0.9);
      a = Math.max(0, Math.min(1, a * 1.3 - Math.max(0, r - 0.75) * 2));
      const i = (y * s + x) * 4;
      const l = 200 + n * 55;
      img.data[i] = l; img.data[i + 1] = l; img.data[i + 2] = l; img.data[i + 3] = a * 255;
    }
    ctx.putImageData(img, 0, 0);
    out.smoke = toTexture(c, true, false);
  }
  // Flame: hot core radial with noise tongues
  {
    const s = 128, c = canvas(s, s), ctx = c.getContext('2d');
    const img = ctx.createImageData(s, s);
    const f = fbmFactory(7, 4);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const dx = (x - s / 2) / (s / 2), dy = (y - s / 2) / (s / 2);
      const r = Math.sqrt(dx * dx + dy * dy * 0.8);
      const n = f(x / s, y / s);
      const a = Math.max(0, 1 - r * (1.1 - n * 0.5)) ** 1.6;
      const i = (y * s + x) * 4;
      img.data[i] = 255; img.data[i + 1] = 255 * Math.min(1, a * 1.4 + 0.2); img.data[i + 2] = 255 * a * a; img.data[i + 3] = a * 255;
    }
    ctx.putImageData(img, 0, 0);
    out.flame = toTexture(c, true, false);
  }
  // Glow / spark
  {
    const s = 64, c = canvas(s, s), ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    out.glow = toTexture(c, true, false);
  }
  // Scorch decal
  {
    const s = 256, c = canvas(s, s), ctx = c.getContext('2d');
    const img = ctx.createImageData(s, s);
    const f = fbmFactory(13, 4);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const dx = (x - s / 2) / (s / 2), dy = (y - s / 2) / (s / 2);
      const r = Math.sqrt(dx * dx + dy * dy);
      const n = f(x / s, y / s);
      const a = Math.max(0, Math.min(1, (1 - r * (0.9 + n * 0.6)) * 2.2));
      const i = (y * s + x) * 4;
      const l = 12 + n * 30;
      img.data[i] = l; img.data[i + 1] = l * 0.95; img.data[i + 2] = l * 0.9; img.data[i + 3] = a * 235;
    }
    ctx.putImageData(img, 0, 0);
    out.scorch = toTexture(c, true, false);
  }
  // Water normal map (tileable)
  {
    const s = 256, c = canvas(s, s), ctx = c.getContext('2d');
    const img = ctx.createImageData(s, s);
    const waves = [];
    const R = rng(77);
    for (let k = 0; k < 14; k++) waves.push({ fx: Math.round((R() - 0.5) * 12), fy: Math.round((R() - 0.5) * 12), a: 0.4 + R(), p: R() * 6.28 });
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      let dx = 0, dy = 0;
      for (const w of waves) {
        const ph = 2 * Math.PI * (w.fx * x / s + w.fy * y / s) + w.p;
        const c2 = Math.cos(ph) * w.a;
        dx += c2 * w.fx; dy += c2 * w.fy;
      }
      let nx = -dx * 0.03, ny = -dy * 0.03, nz = 1; const l = Math.hypot(nx, ny, nz);
      const i = (y * s + x) * 4;
      img.data[i] = (nx / l * 0.5 + 0.5) * 255; img.data[i + 1] = (ny / l * 0.5 + 0.5) * 255; img.data[i + 2] = (nz / l * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    out.waterN = toTexture(c, false, true);
  }
  // Generic tileable noise (foam, clouds, funnel)
  {
    const s = 256, c = canvas(s, s), ctx = c.getContext('2d');
    const img = ctx.createImageData(s, s);
    const f = fbmFactory(31, 4);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const n = f(x / s, y / s);
      const i = (y * s + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = n * 255; img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    out.noise = toTexture(c, false, true);
  }
  return out;
}
