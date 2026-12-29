/* Circle Patch close-up: the patch drawn big enough to see the laser engraving, for the side of the rendering.
   Everything is a height map lit from the top left (leather grain, stitches, the burn sunk into the leather), so the
   engraving reads as burned in, not printed on. Sizes are inches, so it looks the same at any picture size. */

const canvasOf = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
const LIN = new Float32Array(256).map((_, i) => (i / 255) ** 2.2);

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// three box blurs, close to a gaussian; edges repeat
function blur(src, S, sigma) {
  const r = Math.max(0, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2)); if (!r) return src;
  let a = src, b = new Float32Array(S * S); const k = 1 / (2 * r + 1);
  const pass = (from, to, step, line) => { for (let j = 0; j < S; j++) { const o = j * line, at = (i) => from[o + (i < 0 ? 0 : i >= S ? S - 1 : i) * step]; let t = 0; for (let i = -r; i <= r; i++) t += at(i); for (let i = 0; i < S; i++) { to[o + i * step] = t * k; t += at(i + r + 1) - at(i - r); } } };
  a = Float32Array.from(src);
  for (let n = 0; n < 3; n++) { pass(a, b, 1, S); pass(b, a, S, 1); }
  return a;
}
// smooth noise, about -1..1, one wave every `cell` pixels
function noise(S, cell, seed) {
  const R = rng(seed), n = Math.ceil(S / cell) + 2, g = new Float32Array(n * n).map(() => R() * 2 - 1), out = new Float32Array(S * S);
  for (let y = 0; y < S; y++) { const v = y / cell, j = v | 0, t = v - j, ty = t * t * (3 - 2 * t);
    for (let x = 0; x < S; x++) { const u = x / cell, i = u | 0, s = u - i, tx = s * s * (3 - 2 * s), p = j * n + i; out[y * S + x] = (g[p] * (1 - tx) + g[p + 1] * tx) * (1 - ty) + (g[p + n] * (1 - tx) + g[p + n + 1] * tx) * ty; } }
  return out;
}
// pebbled leather, 0 in the creases to about 1 on the pebbles
function leather(S, cell, seed) {
  const R = rng(seed), n = Math.ceil(S / cell) + 3, px = new Float32Array(n * n).map(() => R()), py = new Float32Array(n * n).map(() => R());
  const amp = noise(S, cell * 6, seed + 1), out = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / cell + 1, v = y / cell + 1, i = u | 0, j = v | 0; let a = 9, b = 9;
    for (let q = j - 1; q <= j + 1; q++) for (let p = i - 1; p <= i + 1; p++) { const k = q * n + p, d = (p + px[k] - u) ** 2 + (q + py[k] - v) ** 2; if (d < a) { b = a; a = d; } else if (d < b) b = d; }
    out[y * S + x] = (1 - Math.exp(-(Math.sqrt(b) - Math.sqrt(a)) / 0.3)) * (0.62 + 0.3 * amp[y * S + x]);
  }
  return out;
}
// zigzag stitches over the edge of a circle: how much thread covers each pixel, its height, and the twist of the thread
function zigzag(S, c, rIn, rOut, step, half, ppi) {
  const al = new Float32Array(S * S), H = new Float32Array(S * S), tw = new Float32Array(S * S), n = Math.max(24, Math.round((2 * Math.PI * rOut) / step)), P = [];
  for (let i = 0; i < 2 * n; i++) { const t = (Math.PI * i) / n - Math.PI / 2, r = i % 2 ? rIn : rOut; P.push([c + r * Math.cos(t), c + r * Math.sin(t)]); }
  P.forEach(([x0, y0], i) => {
    const [x1, y1] = P[(i + 1) % P.length], l = Math.hypot(x1 - x0, y1 - y0), ux = (x1 - x0) / l, uy = (y1 - y0) / l, m = half + 2;
    for (let y = Math.max(0, Math.floor(Math.min(y0, y1) - m)); y <= Math.min(S - 1, Math.max(y0, y1) + m); y++) for (let x = Math.max(0, Math.floor(Math.min(x0, x1) - m)); x <= Math.min(S - 1, Math.max(x0, x1) + m); x++) {
      const sx = x - x0, sy = y - y0, u = Math.max(0, Math.min(l, sx * ux + sy * uy)), d = Math.hypot(sx - u * ux, sy - u * uy), a = Math.min(1, half - d + 0.5); if (a <= 0) continue;
      const k = y * S + x, h = Math.sqrt(Math.max(0, 1 - (d / half) ** 2)) * half * (0.45 + 0.75 * Math.sqrt(Math.max(0, Math.sin((Math.PI * u) / l))));
      if (a > al[k]) al[k] = a;
      if (h >= H[k]) { H[k] = h; tw[k] = Math.sin(((u + (sy * ux - sx * uy) * 0.9) * 2 * Math.PI) / (0.0138 * ppi)); }
    }
  });
  return { al, H, tw };
}

/**
 * @param {object} o  size: picture width in pixels; baseR, topR: the two circles' radii in inches; viewIn: inches across the
 *   picture; paint: { body, base, top } functions that fill a canvas context with that leather; plain: { body, base, top }
 *   true when the leather is a solid colour (it gets a drawn grain; a photographed one keeps its own); threads: { base, top }
 *   [r, g, b]; burn: [r, g, b]; ink(ctx, cx, cy, topRpx, ppi): draws the engraving in black
 * @returns {HTMLCanvasElement}
 */
export function patchCloseup({ size, baseR, topR, viewIn, paint, plain, threads, burn, ink }) {
  const S = Math.round(size), N = S * S, c = S / 2, ppi = S / viewIn, k = ppi / 800, R1 = baseR * ppi, R2 = topR * ppi;
  const px = (fn) => { const cv = canvasOf(S, S), x = cv.getContext("2d", { willReadFrequently: true }); fn(x); const d = x.getImageData(0, 0, S, S).data; cv.width = cv.height = 0; return d; };
  const rr = new Float32Array(N); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) rr[y * S + x] = Math.hypot(x - c, y - c);
  const disc = (R) => rr.map((r) => Math.max(0, Math.min(1, R - r + 0.5)));
  const D1 = disc(R1), D2 = disc(R2);
  // the zigzag runs 90% on the patch, 10% over its edge
  const half = Math.max(1.1, 7.5 * k), run = 85 * k, zin = run * 0.9 - half, zout = run * 0.1 - half;
  const Z1 = zigzag(S, c, R1 - zin, R1 + zout, 0.0455 * ppi, half, ppi), Z2 = zigzag(S, c, R2 - zin, R2 + zout, 0.0455 * ppi, half, ppi);
  const inkD = px((x) => { x.imageSmoothingQuality = "high"; ink(x, c, c, R2, ppi); }), dark = new Float32Array(N); for (let i = 0; i < N; i++) dark[i] = inkD[i * 4 + 3] / 255;

  const col = new Float32Array(N * 3), tmp = new Float32Array(N * 3);
  const wide = noise(S, 0.28 * ppi, 5), fine = noise(S, Math.max(1.5, 2.4 * k), 6), mid = noise(S, Math.max(2, 0.012 * ppi), 7);
  const lx = -0.42, ly = -0.58, lz = 0.7, hl = Math.hypot(lx, ly, lz + 1), hx = lx / hl, hy = ly / hl, hz = (lz + 1) / hl;
  const light = (H, base, spec, gloss, out) => {   // base(i, ch) -> linear colour
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = y * S + x, l = x ? i - 1 : i, r = x < S - 1 ? i + 1 : i, u = y ? i - S : i, d = y < S - 1 ? i + S : i, gx = (H[r] - H[l]) / 2, gy = (H[d] - H[u]) / 2, n = 1 / Math.sqrt(gx * gx + gy * gy + 1);
      const f = 0.3 + (0.7 * Math.max(0, (-gx * lx - gy * ly + lz) * n)) / lz, s = Math.max(0, (-gx * hx - gy * hy + hz) * n) ** gloss * (typeof spec === "number" ? spec : spec(i));
      for (let q = 0; q < 3; q++) out[i * 3 + q] = base(i, q) * f + s;
    }
  };
  const shade = (out, m, off, sigma, amt) => {   // a soft shadow of m, down and to the right
    const b = blur(m, S, sigma), oy = Math.round(off), ox = Math.round(off * 0.7);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const Y = y - oy, X = x - ox, v = Y < 0 || X < 0 ? 0 : b[Y * S + X]; if (v > 0) { const i = (y * S + x) * 3, f = 1 - amt * v; out[i] *= f; out[i + 1] *= f; out[i + 2] *= f; } }
  };
  const over = (top, m) => { for (let i = 0; i < N; i++) if (m[i] > 0) for (let q = 0; q < 3; q++) col[i * 3 + q] += (top[i * 3 + q] - col[i * 3 + q]) * m[i]; };
  const both = (a, b) => a.map((v, i) => Math.max(v, b[i]));
  const sew = (Z, rgb) => {
    shade(col, Z.al, 4 * k, 3 * k, 0.55);
    const t = rgb.map((v) => LIN[Math.round(v)]), H = Z.H.map((h, i) => h * 0.9 + Z.tw[i] * 0.55 * k);
    light(H, (i, q) => t[q] * (1 + 0.07 * Z.tw[i]), 0.08, 14, tmp); over(tmp, Z.al);
  };
  const rim = (i, R, w, h) => -h * k * Math.exp(-Math.max(0, R - rr[i]) / (w * k)) - 7 * k * Math.exp(-(((rr[i] - (R - zin)) / (13 * k)) ** 2));   // rounded edge, and the dip the stitches pull
  const cell = Math.max(3, 0.0205 * ppi), g = (on, seed, amp) => { const a = leather(S, cell, seed), m = (on ? 1 : 0.25) * amp * k; return a.map((v) => v * m); };

  // the cover, the base patch, then the engraved patch on top
  let P = px(paint.body), H = g(plain.body, 11, 5.2);
  for (let i = 0; i < N; i++) H[i] += wide[i] * 5 * k;
  { const d = P; light(H, (i, q) => LIN[d[i * 4 + q]], 0.045, 22, col); }
  shade(col, D1, 20 * k, 20 * k, 0.55); shade(col, both(D1, Z1.al), 6 * k, 5 * k, 0.5);
  P = px(paint.base); H = g(plain.base, 12, 4);
  for (let i = 0; i < N; i++) H[i] += rim(i, R1, 10, 9);
  { const d = P; light(H, (i, q) => LIN[d[i * 4 + q]], 0.045, 24, tmp); }
  shade(tmp, D2, 13 * k, 12 * k, 0.5); shade(tmp, both(D2, Z2.al), 5 * k, 4 * k, 0.45); over(tmp, D1);
  sew(Z1, threads.base);

  P = px(paint.top); H = g(plain.top, 13, 3.8);
  const soft = blur(dark, S, 1.6 * k), glow = blur(dark, S, 7 * k), B = burn.map((v) => LIN[Math.round(v)]), HALO = [0.14, 0.19, 0.22], line = (2 * Math.PI) / Math.max(3, 6.5 * k);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = y * S + x; H[i] = H[i] * (1 - 0.72 * dark[i]) + rim(i, R2, 10, 9) - soft[i] * 9 * k + dark[i] * k * (0.3 * Math.sin(y * line) + 0.9 * fine[i]); }   // the burn is sunk in; faint lines where the laser swept across
  { const d = P; light(H, (i, q) => { const t = LIN[d[i * 4 + q]] * (1 + 0.05 * wide[i]) * (1 - Math.max(0, glow[i] - dark[i]) * HALO[q]); return dark[i] ? t + (B[q] * (1 + 0.13 * mid[i] + 0.1 * wide[i]) - t) * dark[i] : t; }, (i) => 0.045 * (1 - 0.8 * dark[i]), 24, tmp); }
  { const ox = Math.max(1, Math.round(3 * k)), oy = Math.max(1, Math.round(5 * k)), off = new Float32Array(N); for (let y = oy; y < S; y++) for (let x = ox; x < S; x++) off[y * S + x] = 1 - dark[(y - oy) * S + x - ox];   // the near wall of the burn is in shade
    const w = blur(off, S, 2.5 * k); for (let i = 0; i < N; i++) if (dark[i]) { const f = 1 - 0.3 * w[i] * dark[i]; tmp[i * 3] *= f; tmp[i * 3 + 1] *= f; tmp[i * 3 + 2] *= f; } }
  over(tmp, D2);
  sew(Z2, threads.top);

  const out = canvasOf(S, S), x = out.getContext("2d"), im = x.createImageData(S, S), o = im.data;
  for (let y = 0; y < S; y++) for (let xx = 0; xx < S; xx++) { const i = y * S + xx, f = 1.06 - 0.16 * ((xx / S) * 0.35 + (y / S) * 0.65); for (let q = 0; q < 3; q++) o[i * 4 + q] = Math.max(0, Math.min(1, col[i * 3 + q] * f)) ** (1 / 2.2) * 255; o[i * 4 + 3] = 255; }
  x.putImageData(im, 0, 0);
  return out;
}

/* The rendering with the close-up beside it. The cover views slide left into the page's blank margin to make room, at the
   same size as on every other design; only where the page or screen has no margin to give (a tablet) do they get a
   little smaller. The JR & Co. mark keeps its corner. */
const MARK = { x: 1388 / 1536, y: 24 / 1024, w: 102 / 1536, h: 117 / 1024 };   // where every rendering carries it
/**
 * @param {HTMLCanvasElement} pic  the rendering
 * @param {object} at  { boxW, boxH, x, y, w, h }: the page (or screen area) and where the rendering normally sits in it
 * @returns {{ cover: {x, y, w, h}, spot: {x, y, s, label} }}  where the rendering goes now, and the close-up
 */
export function closeupLayout(pic, { boxW, boxH, x, y, w, h }) {
  const W = 512, H = Math.round((512 * pic.height) / pic.width), c = canvasOf(W, H), q = c.getContext("2d", { willReadFrequently: true });
  q.fillStyle = "#fff"; q.fillRect(0, 0, W, H); q.imageSmoothingQuality = "high"; q.drawImage(pic, 0, 0, W, H); q.fillRect(MARK.x * W, MARK.y * H, MARK.w * W, MARK.h * H);
  const d = q.getImageData(0, 0, W, H).data; let a = W, b = -1; c.width = c.height = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = (j * W + i) * 4; if (d[k] + d[k + 1] + d[k + 2] < 735) { if (i < a) a = i; if (i > b) b = i; } }
  if (b < 0) { a = 0; b = W - 1; }
  const u = w / 1536, edge = 24 * u, gap = 26 * u, room = boxW - 2 * edge, ink = ((b + 1 - a) / W) * w, BIG = 385 * u, SMALL = 280 * u;
  let s = Math.min(BIG, room - gap - ink), k = 1;
  if (s < SMALL) { k = Math.max(0.8, (room - gap - SMALL) / ink); s = Math.min(SMALL, room - gap - ink * k); }
  const cw = w * k, ch = h * k, left = (a / W) * cw, right = ((b + 1) / W) * cw;
  // no further left than it has to go
  const cx = Math.max(edge - left, Math.min(x + (w - cw) / 2, boxW - edge - s - gap - right)), spare = boxW - edge - s - gap - (cx + right), label = 30 * u;
  const top = y + MARK.y * h + MARK.h * h + 14 * u, sy = Math.min(boxH - edge - s, Math.max(top + label, y + h * 0.45 - s / 2 + label / 2));
  return { cover: { x: cx, y: y + (h - ch) / 2, w: cw, h: ch }, spot: { x: cx + right + gap + Math.min(spare / 2, 40 * u), y: sy, s, label } };
}
/** Draws the rendering and its close-up (null: not drawn yet, its place is kept). crisp: a copy of pic already at its final size. */
export function drawWithCloseup(x, pic, at, close, crisp) {
  const { cover, spot } = closeupLayout(pic, at), src = crisp || pic, m = (r, o) => [o.x + r.x * o.w, o.y + r.y * o.h, r.w * o.w, r.h * o.h];
  x.save(); x.imageSmoothingQuality = "high"; x.drawImage(src, cover.x, cover.y, cover.w, cover.h);
  if (Math.abs(cover.x - at.x) > 0.5 || cover.w !== at.w) { x.fillStyle = "#fff"; x.fillRect(...m(MARK, cover)); x.drawImage(src, ...m(MARK, { x: 0, y: 0, w: src.width, h: src.height }), ...m(MARK, at)); }
  x.restore();
  if (close) drawCloseup(x, close, spot);
}
/** Draws the close-up and its label at a spot from closeupLayout. */
function drawCloseup(x, close, { x: X, y: Y, s, label }) {
  let src = close, n = close.width;   // halved until it's close to its size, so the engraving stays crisp
  while (n / 2 >= s) { n = Math.round(n / 2); const c = canvasOf(n, n), q = c.getContext("2d"); q.imageSmoothingQuality = "high"; q.drawImage(src, 0, 0, n, n); src = c; }
  x.save(); x.fillStyle = "#b3b3b3"; x.font = `700 ${Math.max(7, Math.round(label * 0.64))}px Arial, Helvetica, sans-serif`; x.textAlign = "center"; x.textBaseline = "alphabetic"; x.fillText("ENGRAVED PATCH", X + s / 2, Y - label * 0.3);
  x.beginPath(); x.roundRect(X, Y, s, s, s * 0.04); x.clip(); x.imageSmoothingQuality = "high"; x.drawImage(src, X, Y, s, s); x.restore();
}
