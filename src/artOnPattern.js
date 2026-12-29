/* Order form: Illustrator / EPS layouts (and any picture, on request) put on JR & Co.'s own cut patterns.
   The file is read right here in the browser (Ghostscript, the same reader EPS logos use), its pieces are found and
   compared with the product's pattern, and when they don't line up each piece is moved, resized or reshaped onto it.
   The result is a 300 dpi flat, the same size as the Photoshop flats.

   This lives outside src/headcoverStudio on purpose: a change to that folder's code makes every design already sent
   to a customer redraw its portal pictures. */
import { studioDataBase } from "./headcoverStudio/dataBase";

export const FLAT_DPI = 300;
const MAX_SIDE = 6300;            // the driver flat is 6300 px wide at 300 dpi
const MAX_PAGES = 12;
const GS_BASE = "https://cdn.jsdelivr.net/npm/@jspawn/ghostscript-wasm@0.0.2/";

// the plain version of each headcover's pattern (pouches, totes and holders are drawn differently: left alone)
export const PATTERNS = {
  "Driver": "exotic-driver", "Fairway": "exotic-fairway", "Hybrid": "exotic-hybrid", "Blade": "exotic-blade",
  "Mid Mallet": "exotic-mid-mallet", "Mallet": "exotic-mallet", "Center Shaft Mallet": "exotic-center-shaft-mallet",
  "DF3 Mallet": "exotic-df3-mallet", "Barrel": "exotic-barrel", "Barrel Fairway": "exotic-barrel-fairway", "Alignment Stick Cover": "exotic-alignment-stick-cover",
};
const PRODUCT_RULES = [
  [/mini ?driver|round ?mallet|mezz|belt|key ?fob|towel|pin ?flag|pouch|range ?finder|wine|yardage|score ?card/, null],   // no pattern of these here: left alone
  [/barr?el.*fairway|fairway.*barr?el/, "Barrel Fairway"], [/barr?el/, "Barrel"], [/center ?shaft/, "Center Shaft Mallet"], [/\bdf ?3/, "DF3 Mallet"], [/mid ?mallet/, "Mid Mallet"], [/mallet/, "Mallet"],
  [/blade|putter/, "Blade"], [/driver/, "Driver"], [/fairway/, "Fairway"], [/hybrid/, "Hybrid"], [/align/, "Alignment Stick Cover"],
];
/** "Barrell Driver", "Quilted Fairway Full", "Hole7_Fairway.ai" -> the pattern's product; "" = says nothing, null = no pattern. */
export function patternProduct(name) {
  const n = String(name || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!n) return "";
  for (const [re, p] of PRODUCT_RULES) if (re.test(n)) return p;
  return "";
}
export const isIllustratorFile = (f) => !!f && /\.(ai|eps|epsf)$/i.test(f.name || "");
export const isPictureFile = (f) => !!f && (/^image\/(png|jpe?g|webp)$/i.test(f.type || "") || /\.(png|jpe?g|webp)$/i.test(f.name || ""));
/** Ow&Co. has its own patterns, so its layouts are used as they come. */
export const usesOwnPatterns = (company) => /^ow\s*(&|and|\+)\s*co\b/i.test(String(company || "").trim());

const canvasOf = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const ctxOf = (c, read) => c.getContext("2d", read ? { willReadFrequently: true } : undefined);
const free = (c) => { if (c) c.width = c.height = 0; };

/* ---------- reading the file ---------- */
let gsP = null;
const loadGs = () => (gsP = gsP || import(/* webpackIgnore: true */ `${GS_BASE}gs.mjs`).then((m) => m.default || m)
  .catch(() => { gsP = null; throw new Error("Couldn't load the Illustrator reader. Check the internet connection and try again."); }));

async function runGs(bytes, args, outs) {
  const Module = await loadGs();
  const gs = await Module({ noInitialRun: true, locateFile: (p) => GS_BASE + p, print: () => {}, printErr: () => {} });
  gs.FS.writeFile("/in", bytes);
  try { gs.callMain(["-dSAFER", "-dBATCH", "-dNOPAUSE", "-dQUIET", "-dEPSCrop", ...args, "/in"]); } catch (e) { if (!(e && e.status === 0)) console.warn("[orderArt]", e); }
  return outs.map((p) => { try { return gs.FS.readFile(p); } catch { return null; } });
}

const NO_PDF = "That Illustrator file was saved without its PDF copy, so nothing but Illustrator can open it. In Illustrator: Save As, tick \"Create PDF Compatible File\", and add it again.";
const BLANK = "That file opened, but there's nothing visible in it (blank, hidden layers, or white art on a white page). Check it in Illustrator and save it again.";

/** -> { bytes, pages: [{ canvas (small), wIn, hIn }] } */
export async function openArt(file) {
  let bytes = new Uint8Array(await file.arrayBuffer());
  const head = String.fromCharCode(...bytes.subarray(0, 4096)), at = head.indexOf("%PDF-");
  const binEps = bytes[0] === 0xc5 && bytes[1] === 0xd0 && bytes[2] === 0xd3 && bytes[3] === 0xc6;
  if (at < 0 && !head.startsWith("%!PS") && !binEps) throw new Error(NO_PDF);
  if (at > 0) bytes = bytes.slice(at);
  const LOW = 36, names = Array.from({ length: MAX_PAGES }, (_, i) => `/p${i + 1}.png`);
  const [txt] = at >= 0 ? await runGs(bytes, ["-sDEVICE=txtwrite", "-dLastPage=1", "-o", "/t.txt"], ["/t.txt"]) : [null];
  if (txt && /without\s+PDF\s+Content/i.test(new TextDecoder().decode(txt))) throw new Error(NO_PDF);
  const pngs = (await runGs(bytes, ["-sDEVICE=png16m", `-r${LOW}`, ...(at >= 0 ? [`-dLastPage=${MAX_PAGES}`] : []), "-dTextAlphaBits=4", "-o", "/p%d.png"], names)).filter(Boolean);
  if (!pngs.length) throw new Error("That file couldn't be read. Save it again from Illustrator, or save it as a PDF.");
  const pages = [];
  for (const p of pngs) { const bm = await createImageBitmap(new Blob([p], { type: "image/png" })); pages.push({ wIn: bm.width / LOW, hIn: bm.height / LOW }); bm.close(); }
  return { bytes, pages };
}
/** One page at print size -> { canvas, wIn, hIn } */
export async function renderPage(doc, n) {
  const pg = doc.pages[n - 1], dpi = Math.max(36, Math.min(1200, Math.floor(MAX_SIDE / Math.max(pg.wIn, pg.hIn))));
  const [png] = await runGs(doc.bytes, ["-sDEVICE=png16m", `-r${dpi}`, `-dFirstPage=${n}`, `-dLastPage=${n}`, "-dTextAlphaBits=4", "-dGraphicsAlphaBits=4", "-o", "/o.png"], ["/o.png"]);
  if (!png) throw new Error("That file couldn't be drawn at print size.");
  const c = await pictureCanvas(new Blob([png], { type: "image/png" }));
  if (isBlank(c)) throw new Error(BLANK);
  return { canvas: c, wIn: pg.wIn, hIn: pg.hIn };
}
export async function pictureCanvas(blob) {
  const bm = await createImageBitmap(blob), k = Math.min(1, MAX_SIDE / Math.max(bm.width, bm.height));
  const c = canvasOf(bm.width * k, bm.height * k), x = ctxOf(c, true);
  x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = "high"; x.drawImage(bm, 0, 0, c.width, c.height); bm.close();
  return c;
}

/* ---------- finding pieces ---------- */
/** Ink on a coarse grid. A cell counts when any pixel in it is drawn, so a hairline outline isn't lost. */
function inkGrid(canvas, side = 1000) {
  const g = Math.max(1, Math.ceil(Math.max(canvas.width, canvas.height) / side)), w = Math.ceil(canvas.width / g), h = Math.ceil(canvas.height / g);
  const ink = new Uint8Array(w * h), x = ctxOf(canvas, true), band = g * 64;
  for (let y0 = 0; y0 < canvas.height; y0 += band) {
    const bh = Math.min(band, canvas.height - y0), W = canvas.width, d = x.getImageData(0, y0, W, bh).data;
    for (let y = 0; y < bh; y++) { const row = (((y0 + y) / g) | 0) * w; for (let xx = 0, i = y * W * 4; xx < W; xx++, i += 4) if (d[i] < 236 || d[i + 1] < 236 || d[i + 2] < 236) ink[row + ((xx / g) | 0)] = 1; }
  }
  return { ink, w, h, g };
}
const isBlank = (c) => !inkGrid(c, 400).ink.includes(1);

function floodOutside(bar, w, h) {   // everything reachable from the page's edge without crossing a drawn line
  const out = new Uint8Array(w * h), st = [];
  for (let x = 0; x < w; x++) st.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) st.push(y * w, y * w + w - 1);
  while (st.length) { const k = st.pop(); if (out[k] || bar[k]) continue; out[k] = 1; const x = k % w, y = (k / w) | 0;
    if (x > 0) st.push(k - 1); if (x < w - 1) st.push(k + 1); if (y > 0) st.push(k - w); if (y < h - 1) st.push(k + w); }
  return out;
}
function shrink(M, w, h, r) {   // erode by r cells (square)
  let A = M;
  for (let n = 0; n < r; n++) { const B = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; B[i] = A[i] && A[i - 1] && A[i + 1] && A[i - w] && A[i + w] ? 1 : 0; }
    A = B; }
  return A;
}
/** Connected pieces of a mask -> [{ mask, x, y, w, h, area }], mask cut to the piece's box; biggest first, crumbs dropped. */
function piecesOf(M, w, h, open, keep) {
  const E = open ? shrink(M, w, h, open) : M, seen = new Uint8Array(w * h), out = [];
  for (let i = 0; i < w * h; i++) {
    if (!E[i] || seen[i]) continue;
    const px = [], st = [i]; seen[i] = 1; let x0 = w, y0 = h, x1 = 0, y1 = 0;
    while (st.length) { const k = st.pop(), x = k % w, y = (k / w) | 0; px.push(k); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const j of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, y > 0 ? k - w : -1, y < h - 1 ? k + w : -1]) if (j >= 0 && E[j] && !seen[j]) { seen[j] = 1; st.push(j); } }
    out.push({ px, x0, y0, x1, y1, area: px.length });
  }
  const big = Math.max(0, ...out.map((p) => p.area));
  return out.filter((p) => p.area >= big * keep).sort((a, b) => b.area - a.area).slice(0, 8).map((p) => {
    const X = Math.max(0, p.x0 - open), Y = Math.max(0, p.y0 - open), pw = Math.min(w, p.x1 + open + 1) - X, ph = Math.min(h, p.y1 + open + 1) - Y, m = new Uint8Array(pw * ph);
    for (const k of p.px) { const x = k % w, y = (k / w) | 0;   // grown back by what the opening took off
      for (let dy = -open; dy <= open; dy++) for (let dx = -open + Math.abs(dy); dx <= open - Math.abs(dy); dx++) { const a = x + dx, b = y + dy; if (a >= X && b >= Y && a < X + pw && b < Y + ph && M[b * w + a]) m[(b - Y) * pw + a - X] = 1; } }
    let area = 0; for (let i = 0; i < m.length; i++) area += m[i];
    return { mask: m, x: X, y: Y, w: pw, h: ph, area };
  });
}
function fillHoles(M, w, h) { const out = floodOutside(M, w, h), F = new Uint8Array(w * h); for (let i = 0; i < F.length; i++) F[i] = out[i] ? 0 : 1; return F; }

/** The art's pieces. full = the picture runs to the page's edges (a photo or artwork, not a cut layout). */
export function artPieces(canvas) {
  const G = inkGrid(canvas); let { ink, w, h } = G, M = fillHoles(ink, w, h);
  let P = piecesOf(M, w, h, 2, 0.05), full = false;
  const page = (p) => p && p.w > w * 0.94 && p.h > h * 0.94 && p.area > p.w * p.h * 0.95;
  if (page(P[0])) {   // a border around the whole artboard: look inside it
    const r = Math.max(4, Math.round(Math.max(w, h) * 0.02)), I = new Uint8Array(w * h); let n = 0, on = 0;
    for (let y = r; y < h - r; y++) for (let x = r; x < w - r; x++) { const i = y * w + x; I[i] = ink[i]; if (y === r || y === h - r - 1 || x === r || x === w - r - 1) { n++; on += ink[i]; } }
    const Q = on < n * 0.1 ? piecesOf(fillHoles(I, w, h), w, h, 2, 0.05) : [];
    if (Q.length && !page(Q[0])) P = Q; else full = true;
  }
  return { pieces: P, full, g: G.g, w, h };
}

/* ---------- the pattern ---------- */
const PATS = new Map();
const loadImg = (src) => new Promise((ok, no) => { const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => ok(im); im.onerror = () => no(new Error("A cut pattern didn't load. Check the internet connection and try again.")); im.src = src; });
export function loadPattern(product) {
  const id = PATTERNS[product]; if (!id) return Promise.resolve(null);
  if (!PATS.has(product)) PATS.set(product, (async () => {
    const base = `${await studioDataBase()}/templates/${id}/`, r = await fetch(`${base}template.json`);
    if (!r.ok) throw new Error(`The ${product} pattern didn't load.`);
    const T = await r.json(), frame = await loadImg(base + T.frame);
    return patternFrom(product, T, frame);
  })().catch((e) => { PATS.delete(product); throw e; }));
  return PATS.get(product);
}
export function patternFrom(product, T, frame) {
  const w = T.w, h = T.h, c = canvasOf(w, h), x = ctxOf(c, true); x.drawImage(frame, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, N = w * h, wall = new Uint8Array(N), paper = new Uint8Array(N);
  for (let i = 0; i < N; i++) { const a = d[i * 4 + 3], lo = Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]); wall[i] = a > 20 && lo < 215 ? 1 : 0; paper[i] = a > 20 ? 1 : 0; }
  for (let y = 0; y < h; y++) for (let a = 0; a < w; a++) if (y < 6 || a < 6 || y >= h - 6 || a >= w - 6) wall[y * w + a] = 0;   // a border around the sheet isn't a cut line
  const inside = (bar) => { const o = floodOutside(bar, w, h), M = new Uint8Array(N); let n = 0; for (let i = 0; i < N; i++) if (!o[i] && !bar[i]) { M[i] = 1; n++; } return n > N * 0.02 ? M : null; };
  // some patterns have no lines: their pieces are clear holes in a white sheet
  let M = inside(wall);
  if (!M) { M = new Uint8Array(N); for (let i = 0; i < N; i++) M[i] = paper[i] ? 0 : 1; }
  const panels = piecesOf(M, w, h, 0, 0.05).sort((a, b) => (a.x + a.w / 2) - (b.x + b.w / 2));
  return { product, w, h, ppi: T.pxPerInch || 60, frame, panels };
}

/* ---------- matching pieces to the pattern ---------- */
const S = 72;
function norm(p, flip) {   // a piece's shape in a fixed box, so size and position don't matter
  const key = flip ? "_nf" : "_n"; if (p[key]) return p[key];
  const o = new Uint8Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let a = Math.floor(((x + 0.5) / S) * p.w), b = Math.floor(((y + 0.5) / S) * p.h); if (flip) { a = p.w - 1 - a; b = p.h - 1 - b; } o[y * S + x] = p.mask[b * p.w + a]; }
  return (p[key] = o);
}
function likeness(piece, panel) {   // { score 0..1, flip } : 1 = the same shape
  const asp = (piece.w / piece.h) / (panel.w / panel.h), q = Math.min(asp, 1 / asp);
  const iou = (A, B) => { let i = 0, u = 0; for (let k = 0; k < A.length; k++) { i += A[k] & B[k]; u += A[k] | B[k]; } return u ? i / u : 0; };
  const up = iou(norm(piece), norm(panel)), dn = iou(norm(piece, true), norm(panel)), flip = dn > up + 0.08;
  return { score: (flip ? dn : up) * q, flip };
}
export function matchPieces(art, pat) {
  const P = art.pieces, L = P.map((p) => pat.panels.map((q) => likeness(p, q)));
  let best = null;
  const go = (k, used, sum) => {
    if (k === pat.panels.length) {
      const got = used.filter((i) => i >= 0); if (!got.length) return;
      const xs = got.map((i) => P[i].x + P[i].w / 2); let order = 0; for (let i = 1; i < xs.length; i++) if (xs[i] > xs[i - 1]) order += 0.02;
      const front = used[0] >= 0 ? 0.01 : 0, left = -got.reduce((a, i) => a + P[i].x, 0) / art.w * 0.004;   // a sheet of several: the first ones
      const v = sum + order + front + left; if (!best || v > best.v) best = { v, used: used.slice() };
      return;
    }
    P.forEach((_, i) => { if (!used.includes(i)) go(k + 1, [...used, i], sum + L[i][k].score); });
    go(k + 1, [...used, -1], sum);
  };
  // a real piece can't be a scrap next to the others: stray logos and swatches aren't mistaken for a panel
  go(0, [], 0);
  const pairs = (best ? best.used : []).map((i, k) => (i < 0 ? null : { piece: P[i], panel: pat.panels[k], k, ...L[i][k] })).filter((p) => p && p.score > 0.45);
  const area = pat.panels.reduce((a, p) => a + p.area, 0), score = pairs.reduce((a, p) => a + p.score * p.panel.area, 0) / area;
  const like = pairs.length ? Math.min(...pairs.map((p) => p.score)) : 0;
  return { pairs, score, like };
}

/** The pattern a layout looks drawn for -> { product, score }. */
export async function bestProduct(art) {
  if (art.full) return null;
  const all = await Promise.all(Object.keys(PATTERNS).map((p) => loadPattern(p).then((pat) => ({ product: p, score: matchPieces(art, pat).score })).catch(() => null)));
  return all.filter(Boolean).sort((a, b) => b.score - a.score)[0] || null;
}

/* ---------- drawing ---------- */
function maskCanvas(p, grow = 0) {   // the piece's shape as a canvas, optionally grown a little
  const c = canvasOf(p.w + grow * 2, p.h + grow * 2), x = ctxOf(c), id = x.createImageData(c.width, c.height);
  for (let y = 0; y < p.h; y++) for (let a = 0; a < p.w; a++) if (p.mask[y * p.w + a]) for (let dy = -grow; dy <= grow; dy++) for (let dx = -grow; dx <= grow; dx++) id.data[((y + grow + dy) * c.width + a + grow + dx) * 4 + 3] = 255;
  x.putImageData(id, 0, 0); return c;
}
function crisp(src, W, H, mid = 128) {   // enlarged with a smooth, sharp edge instead of pixel steps
  const s = canvasOf(src.width, src.height), sx = ctxOf(s); sx.filter = "blur(0.65px)"; sx.drawImage(src, 0, 0); sx.filter = "none";
  const c = canvasOf(W, H), x = ctxOf(c, true); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high"; x.drawImage(s, 0, 0, W, H);
  const im = x.getImageData(0, 0, W, H), d = im.data; for (let i = 3; i < d.length; i += 4) if (d[i]) d[i] = Math.max(0, Math.min(255, (d[i] - mid) * 4 + 128));
  x.putImageData(im, 0, 0); free(s); return c;
}
/** Colours run outward from the art's edge until the box is covered. Returns each pixel's distance from the art. */
function bleed(d, w, h) {
  const dist = new Float32Array(w * h).fill(1e9), from = new Int32Array(w * h).fill(-1);
  for (let i = 0; i < w * h; i++) if (d[i * 4 + 3] > 200) { dist[i] = 0; from[i] = i; }
  const relax = (i, j, c) => { if (from[j] >= 0 && dist[j] + c < dist[i]) { dist[i] = dist[j] + c; from[i] = from[j]; } };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (x) relax(i, i - 1, 1); if (y) { relax(i, i - w, 1); if (x) relax(i, i - w - 1, 1.414); if (x < w - 1) relax(i, i - w + 1, 1.414); } }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (x < w - 1) relax(i, i + 1, 1); if (y < h - 1) { relax(i, i + w, 1); if (x < w - 1) relax(i, i + w + 1, 1.414); if (x) relax(i, i + w - 1, 1.414); } }
  for (let i = 0; i < w * h; i++) if (from[i] >= 0 && from[i] !== i) { const s = from[i] * 4; d[i * 4] = d[s]; d[i * 4 + 1] = d[s + 1]; d[i * 4 + 2] = d[s + 2]; d[i * 4 + 3] = 255; }
  return dist;
}

/* One piece onto one panel. src = the art, box = the piece in art pixels, mask = its shape (null = the whole box). */
function placePiece(out, k, src, box, shape, panel, flip, cell = 1) {
  const PAD = 4, W = panel.w + PAD * 2, H = panel.h + PAD * 2;   // working box, template pixels
  let sx = panel.w / box.w, sy = panel.h / box.h;
  const stretch = Math.max(sx / sy, sy / sx); if (stretch > 1.06) sx = sy = Math.max(sx, sy);   // more than a hair: keep the art's proportions and trim instead
  const dw = box.w * sx, dh = box.h * sy, dx = PAD + (panel.w - dw) / 2, dy = PAD + (panel.h - dh) / 2;
  const draw = (x, q, im, a) => { x.save(); x.scale(q, q); x.translate(dx + dw / 2, dy + dh / 2); if (flip) x.rotate(Math.PI); x.imageSmoothingQuality = "high"; x.drawImage(im, ...a, -dw / 2, -dh / 2, dw, dh); x.restore(); };
  const artA = [box.x, box.y, box.w, box.h], mc = shape && maskCanvas(shape), mA = shape && [0, 0, shape.w, shape.h];
  // the art's own cut line sits on its edge: that much comes off, and colour runs back out to the new line
  const lo = canvasOf(W, H), lx = ctxOf(lo, true); draw(lx, 1, src, artA);
  // (a hairline, plus the grid the shape was found on; it stays inside the seam)
  let trimmed = 0;
  const edge = shape ? Math.min(8, Math.ceil(3 + cell * sx * 1.3)) : 0;
  if (shape) {
    const m = canvasOf(W, H), mx = ctxOf(m, true); draw(mx, 1, mc, mA);
    const md = mx.getImageData(0, 0, W, H), A = new Uint8Array(W * H); for (let i = 0; i < A.length; i++) A[i] = md.data[i * 4 + 3] > 128 ? 1 : 0;
    const E = shrink(A, W, H, edge); for (let i = 0; i < A.length; i++) md.data[i * 4 + 3] = E[i] ? 255 : 0;
    mx.putImageData(md, 0, 0); lx.globalCompositeOperation = "destination-in"; lx.drawImage(m, 0, 0); lx.globalCompositeOperation = "source-over";
    shape._edge = m;
    const pd = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < panel.h; y++) for (let x = 0; x < panel.w; x++) if (panel.mask[y * panel.w + x]) pd[((y + PAD) * W + x + PAD) * 4 + 3] = 255;
    const far = bleed(pd, W, H); for (let i = 0; i < A.length; i++) if (A[i] && far[i] > trimmed) trimmed = far[i];
  }
  trimmed = Math.max(trimmed, (dw - panel.w) / 2, (dh - panel.h) / 2);
  const id = lx.getImageData(0, 0, W, H), dist = bleed(id.data, W, H); lx.putImageData(id, 0, 0);
  let gap = 0; for (let y = 0; y < panel.h; y++) for (let x = 0; x < panel.w; x++) if (panel.mask[y * panel.w + x]) gap = Math.max(gap, dist[(y + PAD) * W + x + PAD]);
  // print size: run-out colour underneath, the art itself (full sharpness) on top, cut to the panel
  const BW = Math.round(W * k), BH = Math.round(H * k), big = canvasOf(BW, BH), bx = ctxOf(big);
  bx.imageSmoothingQuality = "high"; bx.drawImage(lo, 0, 0, BW, BH);
  const top = canvasOf(BW, BH), tx = ctxOf(top); draw(tx, k, src, artA);
  if (shape) { const e = crisp(shape._edge, BW, BH); tx.globalCompositeOperation = "destination-in"; tx.drawImage(e, 0, 0); free(e); free(shape._edge); delete shape._edge; free(mc); }
  bx.drawImage(top, 0, 0); free(top); free(lo);
  const pm = maskCanvas(panel, 1), pc = canvasOf(W, H); ctxOf(pc).drawImage(pm, PAD - 1, PAD - 1);
  const cut = crisp(pc, BW, BH); bx.globalCompositeOperation = "destination-in"; bx.drawImage(cut, 0, 0); free(cut); free(pm); free(pc);
  out.drawImage(big, Math.round((panel.x - PAD) * k), Math.round((panel.y - PAD) * k)); free(big);
  return { trimmed: Math.max(0, trimmed), gap: Math.max(0, gap - edge - 1), scale: sx };
}

/**
 * Put a layout on a product's pattern.
 * @returns {{ kind: "exact"|"resized"|"reshaped"|"artwork", canvas, dpi, pat, notes }}
 *   exact: it already lines up, the canvas is the file's own drawing untouched. artwork: no cut layout in the file.
 */
export function fitToPattern(page, art, pat, { back = false } = {}) {
  const { canvas: src, wIn } = page, m = matchPieces(art, pat), ppi = pat.ppi, k = FLAT_DPI / ppi;
  const inch = (px) => px / ppi, artIn = wIn ? src.width / wIn : 0;
  const boxOf = (p) => ({ x: p.x * art.g, y: p.y * art.g, w: p.w * art.g, h: p.h * art.g });
  const missing = pat.panels.length - m.pairs.length;
  const noLayout = art.full ? !(pat.panels.length === 1 && m.like > 0.95) : m.like < 0.62;
  if (!noLayout && !missing && m.like > 0.93) {   // laid out on the same sheet already?
    const q = pat.w / src.width, off = Math.max(...m.pairs.flatMap(({ piece, panel }) => { const b = boxOf(piece); return [b.x * q - panel.x, b.y * q - panel.y, (b.x + b.w) * q - panel.x - panel.w, (b.y + b.h) * q - panel.y - panel.h].map(Math.abs); }));
    if (Math.abs(src.width / src.height / (pat.w / pat.h) - 1) < 0.02 && off < ppi * 0.12) return { kind: "exact", canvas: src, dpi: Math.round(src.width / (pat.w / ppi)), pat, notes: {} };
  }
  const c = canvasOf(pat.w * k, pat.h * k), x = ctxOf(c); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
  const notes = { trimmed: 0, filled: 0, missing: 0, spare: 0, flipped: false, sharp: 9999, sizes: null };
  const add = (r) => { notes.trimmed = Math.max(notes.trimmed, inch(r.trimmed)); notes.filled = Math.max(notes.filled, inch(r.gap)); notes.sharp = Math.min(notes.sharp, Math.round(ppi / r.scale)); };
  let kind;
  if (noLayout) {
    kind = "artwork";
    // artwork with no cut layout: over the front, art first, keeping its proportions
    const all = art.pieces, b = art.full || !all.length ? { x: 0, y: 0, w: src.width, h: src.height } : (() => { const x0 = Math.min(...all.map((p) => p.x)), y0 = Math.min(...all.map((p) => p.y)), x1 = Math.max(...all.map((p) => p.x + p.w)), y1 = Math.max(...all.map((p) => p.y + p.h)); return boxOf({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }); })();
    const most = Math.max(...pat.panels.map((p) => p.area)), front = pat.panels.find((p) => p.area > most * 0.9), twin = pat.panels.length > 1;
    add(placePiece(x, k, src, b, null, front, false));
    if (back) pat.panels.filter((p) => p !== front).forEach((p) => add(placePiece(x, k, src, b, null, p, false)));
    notes.missing = back || !twin ? 0 : pat.panels.length - 1; notes.filled = 0;
  } else {
    m.pairs.forEach(({ piece, panel, flip }) => { add(placePiece(x, k, src, boxOf(piece), piece, panel, flip, art.g)); if (flip) notes.flipped = true; });
    notes.missing = missing;
    notes.spare = art.pieces.filter((p) => !m.pairs.some((q) => q.piece === p) && p.area > m.pairs[0].piece.area * 0.5).length;
    if (artIn) { const { piece, panel } = m.pairs[0], b = boxOf(piece); notes.sizes = { file: [b.w / artIn, b.h / artIn], pattern: [inch(panel.w), inch(panel.h)] }; }
    kind = m.like > 0.93 && notes.trimmed < 0.15 && notes.filled < 0.15 ? "resized" : "reshaped";
  }
  const line = canvasOf(pat.w, pat.h); ctxOf(line).drawImage(pat.frame, 0, 0, pat.w, pat.h);
  x.globalCompositeOperation = "multiply"; const L = crisp(line, c.width, c.height, 70); x.drawImage(L, 0, 0); x.globalCompositeOperation = "source-over"; free(L); free(line);
  return { kind, canvas: c, dpi: FLAT_DPI, pat, notes, score: m.score };
}
