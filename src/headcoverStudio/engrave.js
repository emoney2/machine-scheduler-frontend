/* Engraving editor (Circle Patch): the logo split into its separate areas, so touching colours don't burn as one blob.

   By default everything that isn't near-white burns. When a logo's colours touch (red letters on a navy shield), that
   is one solid shape. Here each area can be engraved or left as bare leather, a thin bare line can be kept between
   areas that both burn, and spots can be painted in or out.

   What is saved on a design (spec.patch.eng) is a short recipe, not a picture, so it redraws the same everywhere:
   { v, sig, areas: [[x, y, burn]…], gap: inches, gapSet, strokes: [[burn, r, x, y, x, y…]…] }
   Without a recipe (or one with no line picked) touching colours get AUTO_GAP between them. gapSet: the line was
   picked by hand, so 0 really means none.
   x, y and r are in ten-thousandths of the logo's width / height; an area is named by a point deep inside it.
   sig is a rough picture of the logo it was made for: on another logo the recipe is ignored. */

const MAX = 700;      // areas are worked out at this size: about 700 dots per inch on a patch
const U = 10000;
export const AUTO_GAP = 0.015;   // inches of bare leather kept between touching colours (about 1/64")
export const gapOf = (eng) => (eng && (eng.gapSet || eng.gap > 0) ? eng.gap || 0 : AUTO_GAP);
const canvasOf = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const pixels = (src, w, h) => { const c = canvasOf(w, h), x = c.getContext("2d", { willReadFrequently: true }); x.imageSmoothingQuality = "high"; x.drawImage(src, 0, 0, c.width, c.height); const d = x.getImageData(0, 0, c.width, c.height).data; c.width = c.height = 0; return d; };

/* ---- which logo a recipe belongs to ---- */
const G = 12;
export function logoSig(src) {   // average cover and brightness in a 12 x 12 grid, the same at any size
  const S = G * 20, d = pixels(src, S, S), sum = new Float64Array(G * G * 2); let s = "";
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4, a = d[i + 3] / 255, k = (Math.floor(y / 20) * G + Math.floor(x / 20)) * 2;
    sum[k] += a; sum[k + 1] += (a * (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2])) / 255;
  }
  sum.forEach((v) => { s += Math.round((v / 400) * 15).toString(16); });
  return `${(src.width / src.height).toFixed(3)}:${s}`;
}
export function sameLogo(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const [ra, sa] = a.split(":"), [rb, sb] = b.split(":");
  if (!sa || !sb || sa.length !== sb.length || Math.abs(ra / rb - 1) > 0.03) return false;
  let t = 0; for (let i = 0; i < sa.length; i++) t += Math.abs(parseInt(sa[i], 16) - parseInt(sb[i], 16));
  return t / sa.length < 0.25;   // the same logo saved and opened again, not a different one
}
export const hasEdits = (eng) => !!(eng && ((eng.areas && eng.areas.length) || (eng.strokes && eng.strokes.length) || eng.gap > 0 || (eng.gapSet && eng.gap !== AUTO_GAP)));

/* ---- distance (in pixels) from every set pixel to the nearest unset one; the picture's edge counts as unset ---- */
function depth(on, W, H) {
  const D = new Float32Array(W * H), s2 = Math.SQRT2, at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : D[y * W + x]);
  for (let i = 0; i < D.length; i++) D[i] = on(i) ? 1e9 : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (D[i]) D[i] = Math.min(D[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + s2, at(x + 1, y - 1) + s2); }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const i = y * W + x; if (D[i]) D[i] = Math.min(D[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + s2, at(x - 1, y + 1) + s2); }
  return D;
}

/* ---- the logo's colours: the commonest flat colours, ignoring the blended pixels along edges ---- */
function mainColours(d, W, H) {
  const tally = new Map(); let n = 0;
  const flat = (i, j) => Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]) < 36 && d[j + 3] > 200;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = (y * W + x) * 4; if (d[i + 3] <= 200 || !flat(i, i - 4) || !flat(i, i + 4) || !flat(i, i - W * 4) || !flat(i, i + W * 4)) continue;
    const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4), t = tally.get(k) || [0, 0, 0, 0];
    t[0] += d[i]; t[1] += d[i + 1]; t[2] += d[i + 2]; t[3]++; tally.set(k, t); n++;
  }
  const out = [];
  [...tally.values()].sort((a, b) => b[3] - a[3]).forEach((t) => {
    const c = [t[0] / t[3], t[1] / t[3], t[2] / t[3]];
    if (out.length < 10 && t[3] > Math.max(6, n * 0.002) && out.every((o) => Math.hypot(o[0] - c[0], o[1] - c[1], o[2] - c[2]) > 52)) out.push(c);
  });
  return out.length ? out : [[0, 0, 0]];
}

/** Split a logo into areas. base = what burns by default (the engraving art, same shape as the logo).
    -> { W, H, lab, areas: [{ id, colour, clear, outside, burn, size, x, y, near }], colours } */
export function splitAreas(src, base) {
  const k = Math.min(1, MAX / Math.max(src.width, src.height)), W = Math.max(1, Math.round(src.width * k)), H = Math.max(1, Math.round(src.height * k)), N = W * H;
  const d = pixels(src, W, H), b = pixels(base, W, H), cols = mainColours(d, W, H), CLEAR = cols.length;
  const cls = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const p = i * 4; if (d[p + 3] < 110) { cls[i] = CLEAR; continue; }
    let best = 0, bd = 1e9; for (let c = 0; c < cols.length; c++) { const q = cols[c], v = (d[p] - q[0]) ** 2 + (d[p + 1] - q[1]) ** 2 + (d[p + 2] - q[2]) ** 2; if (v < bd) { bd = v; best = c; } }
    cls[i] = best;
  }
  // connected areas of one colour
  let lab = new Int32Array(N).fill(-1); const raw = [], st = [];
  for (let s = 0; s < N; s++) {
    if (lab[s] >= 0) continue;
    const id = raw.length, a = { cls: cls[s], size: 0, edge: false }; raw.push(a); lab[s] = id; st.push(s);
    while (st.length) {
      const i = st.pop(), x = i % W, y = (i / W) | 0; a.size++;
      if (!x || !y || x === W - 1 || y === H - 1) a.edge = true;
      if (x && lab[i - 1] < 0 && cls[i - 1] === a.cls) { lab[i - 1] = id; st.push(i - 1); }
      if (x < W - 1 && lab[i + 1] < 0 && cls[i + 1] === a.cls) { lab[i + 1] = id; st.push(i + 1); }
      if (y && lab[i - W] < 0 && cls[i - W] === a.cls) { lab[i - W] = id; st.push(i - W); }
      if (y < H - 1 && lab[i + W] < 0 && cls[i + W] === a.cls) { lab[i + W] = id; st.push(i + W); }
    }
  }
  // blended edge pixels and specks (too thin or too small to engrave) join the area they touch most
  const deep = () => depth2(lab, W, H);
  const D0 = deep(), thick = new Float32Array(raw.length);
  for (let i = 0; i < N; i++) if (D0[i] > thick[lab[i]]) thick[lab[i]] = D0[i];
  const tiny = raw.map((a, i) => !(a.edge && a.cls === CLEAR) && (a.size < Math.max(12, N * 0.00006) || thick[i] < 1.5));
  if (tiny.every(Boolean)) tiny[raw.reduce((m, a, i) => (a.size > raw[m].size ? i : m), 0)] = false;
  let open = []; for (let i = 0; i < N; i++) if (tiny[lab[i]]) open.push(i);
  while (open.length) {   // pixel by pixel from both sides, so an edge ends up in the middle of its blend
    const set = [], rest = [];
    for (const i of open) {
      const x = i % W, y = (i / W) | 0, p = i * 4; let best = -1, bd = 1e9;
      for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y ? i - W : -1, y < H - 1 ? i + W : -1]) {
        if (j < 0 || tiny[lab[j]]) continue;
        const c = raw[lab[j]].cls, q = cols[c], v = c === CLEAR ? 3e4 : (d[p] - q[0]) ** 2 + (d[p + 1] - q[1]) ** 2 + (d[p + 2] - q[2]) ** 2;
        if (v < bd) { bd = v; best = lab[j]; }
      }
      if (best >= 0) set.push(i, best); else rest.push(i);
    }
    if (!set.length) break;
    for (let q = 0; q < set.length; q += 2) lab[set[q]] = set[q + 1];
    open = rest;
  }
  // hairlines (one or two dots wide) running off a bigger area are only the blend along another colour's edge: they go
  // to the areas they run between. Without this a colour seems to reach along edges it has nothing to do with.
  { const D1 = deep(), thin = new Uint8Array(N); let left = [];
    for (let i = 0; i < N; i++) {
      const x = i % W, y = (i / W) | 0; let ok = D1[i] >= 1;
      for (let dy = -1; dy <= 1 && !ok; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H && lab[Y * W + X] === lab[i] && D1[Y * W + X] >= 1) { ok = true; break; } }
      if (!ok) { thin[i] = 1; left.push(i); }
    }
    while (left.length) {
      const set = [], rest = [];
      for (const i of left) {
        const x = i % W, y = (i / W) | 0, solid = d[i * 4 + 3] >= 110; let best = -1, bv = -1; const n = new Map();
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy, j = Y * W + X; if (X < 0 || Y < 0 || X >= W || Y >= H || thin[j]) continue; const v = (n.get(lab[j]) || 0) + (dx && dy ? 1 : 2) + (raw[lab[j]].cls === CLEAR && solid ? -1 : 0); n.set(lab[j], v); if (v > bv) { bv = v; best = lab[j]; } }
        if (best >= 0) set.push(i, best); else rest.push(i);
      }
      if (!set.length) break;
      for (let q = 0; q < set.length; q += 2) { lab[set[q]] = set[q + 1]; thin[set[q]] = 0; }
      left = rest;
    }
  }
  // number them again, everything outside the logo being area 0
  const map = new Int32Array(raw.length).fill(-1), areas = [{ id: 0, colour: -1, clear: true, outside: true, burn: false, size: 0, x: 0, y: 0, near: new Map() }];
  for (let i = 0; i < N; i++) {
    const r = lab[i]; if (map[r] < 0) { const a = raw[r]; if (a.cls === CLEAR && a.edge) map[r] = 0; else { map[r] = areas.length; areas.push({ id: areas.length, colour: a.cls === CLEAR ? -1 : a.cls, clear: a.cls === CLEAR, outside: false, burn: false, size: 0, x: 0, y: 0, near: new Map() }); } }
    lab[i] = map[r];
  }
  const D = deep(), hot = new Float64Array(areas.length), top = new Float32Array(areas.length);
  for (let i = 0; i < N; i++) {
    const a = areas[lab[i]], x = i % W, y = (i / W) | 0; a.size++; hot[a.id] += b[i * 4 + 3] / 255;
    if (D[i] > top[a.id]) { top[a.id] = D[i]; a.x = x; a.y = y; }
    for (const j of [x < W - 1 ? i + 1 : -1, y < H - 1 ? i + W : -1]) if (j >= 0 && lab[j] !== lab[i]) { const o = areas[lab[j]]; a.near.set(o.id, (a.near.get(o.id) || 0) + 1); o.near.set(a.id, (o.near.get(a.id) || 0) + 1); }
  }
  areas.forEach((a) => { a.burn = !a.outside && hot[a.id] / Math.max(1, a.size) > 0.5; });
  const colours = cols.map((c, i) => ({ i, hex: "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join(""), size: areas.reduce((t, a) => t + (a.colour === i ? a.size : 0), 0) })).filter((c) => c.size > 0).sort((p, q) => q.size - p.size);
  const heat = new Uint8Array(N); for (let i = 0; i < N; i++) heat[i] = b[i * 4 + 3];
  return { W, H, lab, areas, colours, heat };
}
// distance from each pixel to the nearest pixel of another area
function depth2(lab, W, H) {
  return depth((i) => { const x = i % W, y = (i / W) | 0, v = lab[i]; return !((x && lab[i - 1] !== v) || (x < W - 1 && lab[i + 1] !== v) || (y && lab[i - W] !== v) || (y < H - 1 && lab[i + W] !== v)); }, W, H);
}

/** Which areas burn with a recipe: one true / false per area. */
export function burnOf(seg, eng) {
  const on = seg.areas.map((a) => a.burn);
  ((eng && eng.areas) || []).forEach(([x, y, b]) => {
    const px = Math.min(seg.W - 1, Math.max(0, Math.round((x / U) * seg.W))), py = Math.min(seg.H - 1, Math.max(0, Math.round((y / U) * seg.H))), id = seg.lab[py * seg.W + px];
    if (id) on[id] = !!b;
  });
  return on;
}
/** The recipe's areas for a set of choices: only what differs from the default. */
export const areasFrom = (seg, on) => seg.areas.filter((a) => !a.outside && on[a.id] !== a.burn).map((a) => [Math.round((a.x / seg.W) * U), Math.round((a.y / seg.H) * U), on[a.id] ? 1 : 0]);

/** Every other area, counting in from the outside of the logo: engraved, bare, engraved… Clear holes stay bare. */
export function everyOther(seg) {
  const lvl = seg.areas.map(() => -1), q = [0]; lvl[0] = 0;
  while (q.length) { const a = seg.areas[q.shift()]; a.near.forEach((n, id) => { if (n >= 4 && lvl[id] < 0) { lvl[id] = lvl[a.id] + 1; q.push(id); } }); }
  return seg.areas.map((a) => !a.clear && (lvl[a.id] < 0 ? a.burn : lvl[a.id] % 2 === 1));
}
/** True when areas of different colours burn side by side with nothing between them: they'd engrave as one shape. */
export function isBlob(seg, on, gap) {
  if (gap > 0) return false;
  return seg.areas.some((a) => on[a.id] && !a.outside && [...a.near].some(([id, n]) => n >= 12 && id > a.id && on[id] && seg.areas[id].colour !== a.colour));
}

/** The finished engraving, black where it burns. widthIn: how wide the logo is on the patch, inches. */
export function engraveMask(seg, eng, widthIn) {
  const { W, H, lab, heat } = seg, N = W * H, on = burnOf(seg, eng), v = new Float32Array(N);
  for (let i = 0; i < N; i++) { const a = seg.areas[lab[i]]; v[i] = on[a.id] === a.burn && !(eng && eng.gap > 0 && on[a.id]) ? (a.outside || a.burn ? heat[i] / 255 : 0) : on[a.id] ? 1 : 0; }
  if (eng && eng.gap > 0) {
    cutSeams(seg, on, Math.max(1, (eng.gap / (widthIn || 1)) * W), v);
  }
  ((eng && eng.strokes) || []).forEach((s) => {
    const r = Math.max(0.7, (s[1] / U) * W), b = s[0] ? 1 : 0, P = []; for (let q = 2; q + 1 < s.length; q += 2) P.push([(s[q] / U) * W, (s[q + 1] / U) * H]);
    const dab = (cx, cy) => { for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(H - 1, cy + r); y++) for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(W - 1, cx + r); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) v[y * W + x] = b; };
    P.forEach((p, i) => { if (!i) return dab(p[0], p[1]); const o = P[i - 1], n = Math.max(1, Math.ceil(Math.hypot(p[0] - o[0], p[1] - o[1]) / Math.max(1, r * 0.4))); for (let t = 1; t <= n; t++) dab(o[0] + ((p[0] - o[0]) * t) / n, o[1] + ((p[1] - o[1]) * t) / n); });
  });
  const c = canvasOf(W, H), x = c.getContext("2d"), im = x.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {   // soft one-pixel edge
    let t = 0, w = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const X = xx + i, Y = y + j; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const k = i || j ? (i && j ? 1 : 2) : 4; t += v[Y * W + X] * k; w += k; }
    im.data[(y * W + xx) * 4 + 3] = Math.round((t / w) * 255);
  }
  x.putImageData(im, 0, 0);
  return c;
}
/* Where two burning areas of different colours meet, one is cut back so a line of bare leather shows between them. Where
   strands cross, the one passing over keeps its edge and the one going under stops short of it, the way the logo is
   woven: at the end of a meeting line the strand on top runs straight on (it fills about half the space around that
   point) and the one underneath stops there (about a quarter). A shape inside another colour keeps
   its own edge: the background gives way, never the lettering. */
function cutSeams(seg, on, gap, v) {
  const { W, H, lab } = seg, N = W * H, pair = new Map(), at = new Int32Array(N).fill(-1), list = [];
  const meets = (i, j) => lab[i] !== lab[j] && on[lab[i]] && on[lab[j]];
  for (let i = 0; i < N; i++) {
    const x = i % W, y = (i / W) | 0;
    for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y ? i - W : -1, y < H - 1 ? i + W : -1]) if (j >= 0 && meets(i, j)) {
      const a = Math.min(lab[i], lab[j]), b = Math.max(lab[i], lab[j]), k = a * 65536 + b; if (!pair.has(k)) pair.set(k, pair.size);
      at[i] = pair.get(k); list.push(i); break;
    }
  }
  const ground = (id) => seg.areas.reduce((t, q) => t + (q.colour === seg.areas[id].colour ? q.size : 0), 0);   // how much of the logo is that colour: the background is the bigger one, the inside of a 0 included
  const keys = [...pair.keys()], seen = new Uint8Array(N), R = Math.max(4, Math.round(W * 0.022)), g2 = gap * gap, G = Math.ceil(gap);
  for (const s of list) {
    if (seen[s]) continue;
    const id = at[s], a = Math.floor(keys[id] / 65536), b = keys[id] % 65536, line = [s]; seen[s] = 1;
    for (let q = 0; q < line.length; q++) { const i = line[q], x = i % W, y = (i / W) | 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const X = x + dx, Y = y + dy, j = Y * W + X; if (X >= 0 && Y >= 0 && X < W && Y < H && !seen[j] && at[j] === id) { seen[j] = 1; line.push(j); } } }
    let na = 0, nb = 0;
    for (const i of line) {   // the ends of the line: bare leather or a third area right beside it
      const x = i % W, y = (i / W) | 0; let end = false;
      for (let dy = -2; dy <= 2 && !end; dy++) for (let dx = -2; dx <= 2; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) { end = true; break; } const l = lab[Y * W + X]; if (l !== a && l !== b) { end = true; break; } }
      if (!end) continue;
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const X = x + dx, Y = y + dy; if (dx * dx + dy * dy > R * R || X < 0 || Y < 0 || X >= W || Y >= H) continue; const l = lab[Y * W + X]; if (l === a) na++; else if (l === b) nb++; }
    }
    let under = 0;   // 0: both sides give way a little
    if (!na && !nb) under = ground(a) > ground(b) ? a : b;
    else if (Math.abs(na - nb) > (na + nb) * 0.06) under = na > nb ? b : a;
    const h2 = under ? g2 : g2 / 4;
    for (const i of line) {
      const l = lab[i]; if (under && l !== under) continue;
      const x = i % W, y = (i / W) | 0;
      for (let dy = -G; dy <= G; dy++) for (let dx = -G; dx <= G; dx++) { const X = x + dx, Y = y + dy; if (dx * dx + dy * dy <= h2 && X >= 0 && Y >= 0 && X < W && Y < H && lab[Y * W + X] === l) v[Y * W + X] = 0; }
    }
  }
}
