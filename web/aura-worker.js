// The aura's worker: computes each skin's field once (cached by name) and draws the flowing rings on a
// canvas the page hands over (OffscreenCanvas), so none of it runs on the page's main thread.
//
// The field: a port of kinda-frame's contours generator (server/kindaframe/art/contours.py). Height is
// the exact Euclidean distance from the skin's silhouette (Felzenszwalb & Huttenlocher), domain-warped
// by fractal value noise and sampled bilinearly; lines of constant width |v − round(v)| / |∇v|, every
// fifth an index contour, in the skin's colours, fading outward. Laid out relative to the picture (the
// gun drawn 300 field pixels wide, with margins), so one field serves every window size.

const HERO = 300; // field pixels across the picture
const MARGIN = 0.9; // margin on each side, in picture widths
const fields = new Map();
const pending = new Map();
let show = null;

function rng(seed) {
  let a = 0;
  for (const ch of seed) a = Math.imul(a ^ ch.charCodeAt(0), 2654435761) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function fbm(rand, w, h, base, octaves = 3) {
  const out = new Float32Array(w * h);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves; o++) {
    const gw = Math.max(2, base * 2 ** o), gh = Math.max(2, Math.round((gw * h) / w));
    const grid = Float32Array.from({ length: (gw + 2) * (gh + 2) }, rand);
    for (let y = 0; y < h; y++) {
      const fy = (y / h) * gh, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < w; x++) {
        const fx = (x / w) * gw, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx);
        const i = y0 * (gw + 2) + x0;
        out[y * w + x] += amp * ((grid[i] * (1 - sx) + grid[i + 1] * sx) * (1 - sy) + (grid[i + gw + 2] * (1 - sx) + grid[i + gw + 3] * sx) * sy);
      }
    }
    total += amp;
    amp *= 0.5;
  }
  let lo = Infinity, hi = -Infinity;
  for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo || 1);
  return out;
}
function distanceField(mask, w, h) {
  const INF = 1e12, n = Math.max(w, h);
  const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const pass = (len) => {
    let k = 0;
    v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
  };
  const g = new Float64Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = mask[i] ? 0 : INF;
  for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) f[y] = g[y * w + x]; pass(h); for (let y = 0; y < h; y++) g[y * w + x] = d[y]; }
  for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) f[x] = g[y * w + x]; pass(w); for (let x = 0; x < w; x++) g[y * w + x] = d[x]; }
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(g[i]);
  return out;
}
function bilinear(a, w, h, x, y) {
  x = Math.min(w - 1.001, Math.max(0, x)); y = Math.min(h - 1.001, Math.max(0, y));
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * w + x0;
  return a[i] * (1 - fx) * (1 - fy) + a[i + 1] * fx * (1 - fy) + a[i + w] * (1 - fx) * fy + a[i + w + 1] * fx * fy;
}

function prepare({ key, bitmap, colors }) {
  const ih = Math.max(8, Math.round((HERO * bitmap.height) / bitmap.width));
  const m = Math.round(HERO * MARGIN);
  const W = HERO + 2 * m, H = ih + 2 * m;
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(bitmap, m, m, HERO, ih);
  bitmap.close?.();
  const alpha = g.getImageData(0, 0, W, H).data;
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < mask.length; i++) mask[i] = alpha[i * 4 + 3] > 60 ? 1 : 0;
  const dist = distanceField(mask, W, H);
  const rand = rng(key);
  const warp = 0.05 + rand() * 0.05;
  const dx = fbm(rand, W, H, 2, 2), dy = fbm(rand, W, H, 2, 2);
  const spacing = 9 + rand() * 4;
  const v = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    v[i] = bilinear(dist, W, H, x + (dx[i] - 0.5) * warp * W, y + (dy[i] - 0.5) * warp * H) / spacing;
  }
  const reach = m * 0.95;
  const idx = [], val = [], grd = [], fad = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    const d = dist[i];
    if (d < 1.5 || d > reach) continue;
    const grad = Math.hypot((v[i + 1] - v[i - 1]) / 2, (v[i + W] - v[i - W]) / 2);
    if (grad < 0.004) continue;
    idx.push(i); val.push(v[i]); grd.push(grad); fad.push(Math.exp(-((d / (reach * 0.42)) ** 1.6)));
  }
  const field = { W, H, hero: { x: m, y: m, w: HERO, h: ih }, I: Int32Array.from(idx), V: Float32Array.from(val), G: Float32Array.from(grd), F: Float32Array.from(fad), colors: colors.map((h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]) };
  fields.set(key, field);
  if (fields.size > 40) fields.delete(fields.keys().next().value);
  return field;
}

function draw(field, ctx, img, phase) {
  const { I, V, G, F, colors } = field;
  const px = img.data;
  for (let k = 0; k < I.length; k++) {
    const u = V[k] - phase;
    const level = Math.round(u);
    const index = ((level % 5) + 5) % 5 === 0;
    const line = 1 - Math.abs(u - level) / G[k] / (index ? 1.6 : 0.8);
    const o = I[k] * 4;
    if (line <= 0) { px[o + 3] = 0; continue; }
    const c = colors[((level % colors.length) + colors.length) % colors.length];
    px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2];
    px[o + 3] = 255 * line * F[k] * (index ? 0.95 : 0.6);
  }
  ctx.putImageData(img, 0, 0);
}

function start(key, canvas, still) {
  const field = fields.get(key);
  if (!field) return;
  canvas.width = field.W;
  canvas.height = field.H;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(field.W, field.H);
  const t0 = performance.now();
  const mine = { stop: false };
  show = mine;
  draw(field, ctx, img, 0);
  postMessage({ type: "shown", key, hero: field.hero, W: field.W, H: field.H });
  if (still) return;
  // Flow outward slowly (0.22 rings a second) at about 20 frames a second.
  let last = 0;
  const raf = self.requestAnimationFrame?.bind(self) ?? ((f) => setTimeout(() => f(performance.now()), 50));
  const loop = (now) => {
    if (mine.stop) return;
    if (now - last > 50) { last = now; draw(field, ctx, img, ((now - t0) / 1000) * 0.22); }
    raf(loop);
  };
  raf(loop);
}

onmessage = (e) => {
  const m = e.data;
  if (m.type === "prepare") {
    if (fields.has(m.key)) return void m.bitmap?.close?.();
    prepare(m);
    const waiting = pending.get(m.key);
    if (waiting) { pending.delete(m.key); start(m.key, waiting.canvas, waiting.still); }
  } else if (m.type === "show") {
    if (show) show.stop = true;
    if (fields.has(m.key)) start(m.key, m.canvas, m.still);
    else pending.set(m.key, { canvas: m.canvas, still: m.still });
  } else if (m.type === "stop") {
    if (show) show.stop = true;
    show = null;
    pending.clear();
  }
};
