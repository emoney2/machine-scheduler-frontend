/**
 * Headcover Studio rendering engine (ported from the standalone "JR Headcover Studio.html").
 *
 * Everything renders in the browser on <canvas>: logo cleanup, colour matching, flat
 * template layouts, the 3D proof warp (precomputed per-pixel UV map multiplied over the
 * product's grey shading) and the proof sheet. React (HeadcoverStudio.jsx) owns the UI
 * and state; this module only takes inputs and returns canvases / data.
 *
 * Owner's colorway rules (keep these):
 *   - back panel = the lightest colour in that colorway's camo
 *   - camo uses 3 of the 4 picks: A = lightest + picks 1 & 2, B = lightest + picks 2 & 3
 *   - customers see the 3D proof; the flat layout is only shown in the lightbox
 */

import { outlines, patchDxfs } from "./dxf";
import { patchLightBurn } from "./lightburn";
import { logoSig, sameLogo, splitAreas, engraveMask, burnOf, isBlob, gapOf } from "./engrave";
import { patchCloseup } from "./patchCloseup";
import { makeLogoLayout, AUTO_PRODUCTS, isAutoId } from "./logoLayout";
import { oilPaintAsync, OIL_DEFAULT } from "./oilpaint";

const { DecompressionStream, DOMMatrix } = window;

/* ---------- colour math ---------- */
export const hexToRgb = (h) => {
  h = String(h || "#000000").replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
export const rgbToHex = (c) =>
  "#" + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
function lin(v) {
  v /= 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
export const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
export function toLab(c) {
  const r = lin(c[0]), g = lin(c[1]), b = lin(c[2]);
  let x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047,
    y = r * 0.2126 + g * 0.7152 + b * 0.0722,
    z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  x = f(x); y = f(y); z = f(z);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
export const dE = (a, b) => {
  const A = toLab(a), B = toLab(b);
  return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
};
const shade = (c, k) => c.map((v) => (k > 0 ? v + (255 - v) * k : v * (1 + k)));
export const isLight = (m) => lum(m.rgb) > 0.32;

const makeCanvas = (w, h) => {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
};
const freeCanvas = (c) => { if (c && c.width) { c.width = 0; c.height = 0; } };   // temporary canvases: let their memory go now
export const cloneCanvas = (c) => {
  const n = makeCanvas(c.width, c.height);
  n.getContext("2d").drawImage(c, 0, 0);
  return n;
};
const loadImg = (src) =>
  new Promise((r) => {
    const i = new Image();
    // Studio data comes from the backend (another site): ask for it with CORS so canvases can read it.
    if (/^https?:/i.test(String(src))) i.crossOrigin = "anonymous";
    i.onload = () => r(i);
    i.onerror = () => r(null);
    i.src = src;
  });
const pixelsOf = (img) => {
  const c = makeCanvas(img.width, img.height), x = c.getContext("2d");
  x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data; c.width = c.height = 0;
  return d;
};

/* ---------- data loading (files in public/headcover-studio) ---------- */
async function inflate16(url) {
  const res = await fetch(url);
  const buf = await new Response(res.body.pipeThrough(new DecompressionStream("deflate"))).arrayBuffer();
  return new Int16Array(buf);
}

export async function loadStudioData(base) {
  base = base.replace(/\/$/, "") + "/";
  const cat = await (await fetch(base + "catalog.json", { cache: "no-cache" })).json();
  const swDir = base + cat.swatches.replace(/[^/]+$/, "");
  const sw = await (await fetch(base + cat.swatches, { cache: "no-cache" })).json();
  // whites were photographed / averaged a little grey and the 3D shading darkens them again: lift them toward true white
  const WHITE_LIFT = 0.35;   // keep 35% of the distance to pure white
  const bright = (s) => (/^white$/i.test(s.name) && !s.trueWhite ? { ...s, hex: rgbToHex(hexToRgb(s.hex).map((v) => 255 - (255 - v) * WHITE_LIFT)), whiteLift: WHITE_LIFT } : s);
  const all = (sw.materials || sw).map(bright).map((s) => ({ ...s, rgb: hexToRgb(s.hex), tileUrl: s.tile ? swDir + s.tile : null, chipUrl: s.chip ? swDir + s.chip : null }));

  // Only the small manifests load up front; each product's images and UV maps load when it's first used.
  const templates = await Promise.all(
    (cat.templates || []).map(async (e) => {
      const dir = base + e.dir;
      const T = await (await fetch(dir + "template.json", { cache: "no-cache" })).json();
      if (T.name === "Exotic") T.name = "Single Logo";   // one logo on one leather: gator, or classic leather picked in Edit (Justin, Dec 9)
      return Object.assign(T, { id: e.id, dir, ready: null });
    })
  );
  // Quilted / Exotic use the product's camo logo spot as the standard: logoFrom points at that template
  templates.forEach((T) => {
    const S = T.logoFrom && templates.find((x) => x.id === T.logoFrom);
    if (S && S.logo) T.logo = { ...S.logo };
  });
  const proofs = await Promise.all(
    (cat.proofs || []).map(async (e) => {
      const dir = base + e.dir;
      const P = await (await fetch(dir + "proof.json", { cache: "no-cache" })).json();
      return Object.assign(P, { id: e.id, dir, ready: null });
    })
  );

  const materials = all.filter((s) => s.kind !== "fur");
  const furs = all.filter((s) => s.kind === "fur");
  return { materials, furs, templates, proofs };
}

const CAMO_ASSETS = { tile: null, font: null };
let OE_DIGITS = null;   // Old English glyphs: { '0': {w, d}, 'A': ... } in units where 1000 = number height
// (digits traced from the reference sheet, letters and & from Canterbury by Dieter Steffmann, free for commercial use per its 1001fonts licence)
const PATCH_FONTS = { p: null };
// The design-area masks in the templates (camo shapes, logo-pattern / number areas, stripe areas, painted areas) stop
// a little short of the panel outline in places. Grow each one out to the panel's edge, never across into another
// panel: the panels are the closed shapes drawn by the frame's outline. Camo shapes only grow into uncovered gaps, so
// they keep their own edges against each other. Templates without a frame grow a little (0.2") instead.
function extendToPanels(T) {
  const W = T.w, H = T.h, N = W * H, ppi = T.pxPerInch || 60;
  const alphaOf = (img) => { const c = makeCanvas(W, H), x = c.getContext("2d"); x.drawImage(img, 0, 0, W, H); const d = x.getImageData(0, 0, W, H).data; c.width = c.height = 0; const _u = 0, a = new Uint8Array(N); for (let i = 0; i < N; i++) a[i] = d[i * 4 + 3] > 128 ? 1 : 0; return a; };
  let panel = null;   // panel id per pixel (0 = none)
  if (T.frameImg) {
    const fr = makeCanvas(W, H), fx = fr.getContext("2d"); fx.drawImage(T.frameImg, 0, 0, W, H);
    const fd = fx.getImageData(0, 0, W, H).data, wall = new Uint8Array(N); for (let i = 0; i < N; i++) wall[i] = fd[i * 4 + 3] > 40 ? 1 : 0;
    const lab = new Int32Array(N), st = []; let id = 0;
    const flood = (s0, v) => { lab[s0] = v; st.push(s0); let n = 0;
      while (st.length) { const i = st.pop(); n++; const y = (i / W) | 0, xx = i - y * W;
        for (const j of [xx > 0 ? i - 1 : -1, xx < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) if (j >= 0 && !wall[j] && !lab[j]) { lab[j] = v; st.push(j); } }
      return n; };
    for (let xx = 0; xx < W; xx++) for (const i of [xx, (H - 1) * W + xx]) if (!wall[i] && !lab[i]) flood(i, -1);
    for (let y = 0; y < H; y++) for (const i of [y * W, y * W + W - 1]) if (!wall[i] && !lab[i]) flood(i, -1);
    for (let i = 0; i < N; i++) if (!wall[i] && !lab[i]) { if (flood(i, ++id) < ppi * ppi * 2) { /* a tiny enclosed bit (lettering): not a panel */ } }
    panel = new Int32Array(N); for (let i = 0; i < N; i++) panel[i] = lab[i] > 0 ? lab[i] : 0;
    // the outline itself belongs to the panel it borders (so areas run right under the drawn line)
    for (let pass = 0; pass < 3; pass++) for (let i = 0; i < N; i++) if (!panel[i] && wall[i]) { const y = (i / W) | 0, xx = i - y * W;
      const nb = [xx > 0 ? panel[i - 1] : 0, xx < W - 1 ? panel[i + 1] : 0, y > 0 ? panel[i - W] : 0, y < H - 1 ? panel[i + W] : 0].find((v) => v > 0); if (nb) panel[i] = nb; }
  }
  const R = T.frameImg ? ppi * 0.6 : ppi * 0.2;
  const grow = (a, allowed) => {   // pixels within R of the mask (blur + low threshold), limited to allowed
    const c = makeCanvas(W, H), x = c.getContext("2d"), im = x.createImageData(W, H); for (let i = 0; i < N; i++) im.data[i * 4 + 3] = a[i] ? 255 : 0; x.putImageData(im, 0, 0);
    const b = makeCanvas(W, H), bx = b.getContext("2d"); bx.filter = `blur(${(R / 2).toFixed(1)}px)`; bx.drawImage(c, 0, 0); bx.filter = "none";
    const d = bx.getImageData(0, 0, W, H).data, out = new Uint8Array(N); for (let i = 0; i < N; i++) out[i] = a[i] || (d[i * 4 + 3] > 6 && allowed(i)) ? 1 : 0; return out;
  };
  // chamfer distance from each set pixel to the nearest unset pixel
  const dist = (on) => { const D = new Float32Array(N), s2 = Math.SQRT2; for (let i = 0; i < N; i++) D[i] = on[i] ? 1e9 : 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!D[i]) continue; let v = D[i];
      if (x > 0) v = Math.min(v, D[i - 1] + 1); if (y > 0) { v = Math.min(v, D[i - W] + 1); if (x > 0) v = Math.min(v, D[i - W - 1] + s2); if (x < W - 1) v = Math.min(v, D[i - W + 1] + s2); } D[i] = v; }
    for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const i = y * W + x; if (!D[i]) continue; let v = D[i];
      if (x < W - 1) v = Math.min(v, D[i + 1] + 1); if (y < H - 1) { v = Math.min(v, D[i + W] + 1); if (x < W - 1) v = Math.min(v, D[i + W + 1] + s2); if (x > 0) v = Math.min(v, D[i + W - 1] + s2); } D[i] = v; }
    return D; };
  // the parts of an area too thin to survive an opening of radius r (slivers), as a 0/1 array
  const slivers = (inArea, r) => { const U = new Uint8Array(N); for (let i = 0; i < N; i++) U[i] = inArea(i) ? 1 : 0;
    const D1 = dist(U), core = new Uint8Array(N); for (let i = 0; i < N; i++) core[i] = D1[i] > r ? 0 : 1;   // core = pixels deeper than r -> 0
    const D2 = dist(core), out = new Uint8Array(N); for (let i = 0; i < N; i++) out[i] = U[i] && D2[i] > r + 1 ? 1 : 0;   // not within r of a core pixel
    return out; };
  const toCanvas = (a) => { const c = makeCanvas(W, H), x = c.getContext("2d"), im = x.createImageData(W, H); for (let i = 0; i < N; i++) if (a[i]) { im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = 255; im.data[i * 4 + 3] = 255; } x.putImageData(im, 0, 0); return c; };
  const panelsOf = (a) => { if (!panel) return null; const s = new Set(); for (let i = 0; i < N; i += 7) if (a[i] && panel[i]) s.add(panel[i]); return s; };
  const ext = (img) => { if (!img) return img; const a = alphaOf(img), ps = panelsOf(a);
    return toCanvas(grow(a, (i) => (ps ? ps.has(panel[i]) : true))); };
  try {
    if (T.slotImgs && T.slotImgs.length) {   // camo: fill the gaps at the panel edge, keep shape-to-shape edges
      const as = T.slotImgs.map((im) => (im ? alphaOf(im) : null)), cover = new Uint8Array(N);
      as.forEach((a) => { if (a) for (let i = 0; i < N; i++) if (a[i]) cover[i] = 1; });
      const ps = panelsOf(cover);
      if (panel) {   // thin uncovered slivers (gaps at the panel edge, hairlines between shapes) go to the nearest camo shape;
        // real uncovered areas wider than ~0.1" are the camo's base colour (the back panel leather) and stay as they are
        const fill = slivers((i) => !cover[i] && panel[i] && ps.has(panel[i]), Math.max(3, ppi * 0.1));
        // flag: the stars sit inside the canton and must not grow out to the panel edge (the canton does)
        const noGrow = (k) => T.design === "flag" && T.slots && T.slots[k] && /star/i.test(T.slots[k].name || "");
        const ownr = new Int8Array(N).fill(-1); as.forEach((a, k) => { if (a && !noGrow(k)) for (let i = 0; i < N; i++) if (a[i]) ownr[i] = k; });
        let front = []; for (let i = 0; i < N; i++) if (ownr[i] >= 0) front.push(i);
        while (front.length) { const nx = [];
          for (const i of front) { const y = (i / W) | 0, xx = i - y * W, k = ownr[i];
            for (const j of [xx > 0 ? i - 1 : -1, xx < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1])
              if (j >= 0 && ownr[j] < 0 && fill[j]) { ownr[j] = k; nx.push(j); } }
          front = nx; }
        T.slotImgs = as.map((a, k) => { if (!a) return T.slotImgs[k]; const b = new Uint8Array(N); for (let i = 0; i < N; i++) b[i] = a[i] || ownr[i] === k ? 1 : 0; return toCanvas(b); });
      } else T.slotImgs = as.map((a, k) => (a ? toCanvas(grow(a, (i) => !cover[i])) : T.slotImgs[k]));
    }
    if (T.patternImgs) T.patternImgs = { ...T.patternImgs, all: ext(T.patternImgs.all), front: ext(T.patternImgs.front), marks: T.patternImgs.marks ? ext(T.patternImgs.marks) : null };   // back: already the whole cut piece
    if (T.stripeMaskImg) T.stripeMaskImg = ext(T.stripeMaskImg);
    if (T.paintImgs) T.paintImgs = { all: ext(T.paintImgs.all), front: ext(T.paintImgs.front) };
    if (T.camoMaskImg) T.camoMaskImg = ext(T.camoMaskImg);
  } catch (e) { /* keep the template's own masks if anything goes wrong */ }
}
/* Memory: every product x design template keeps its masks as full-size images (several MB each), and every
   product's 3D proof keeps its view maps. A big session touches hundreds of templates, so only the most recently
   used ones stay loaded (fewer on tablets and phones); the rest are dropped and simply load again when needed. */
const LOW_MEM = typeof navigator !== "undefined" && (/Silk|; KF[A-Z]{2,}|Android|Mobile/i.test(navigator.userAgent || "") || (navigator.deviceMemory > 0 && navigator.deviceMemory <= 4));
const KEEP = { tpl: LOW_MEM ? 3 : 60, proof: LOW_MEM ? 2 : 14 };
const ASSET_USE = new Map(), ASSET_BUSY = new Map();   // template / proof -> last use; -> drawings using it now
let ASSET_CLOCK = 0;
const touchAsset = (o) => { if (o) ASSET_USE.set(o, ++ASSET_CLOCK); };
const TPL_FIELDS = ["frameImg", "slotImgs", "furImg", "handlesImg", "quiltShadeImg", "stripeMaskImg", "osMaskImg", "plainImg", "stitchOutImg", "stitchInImg", "quiltStitchImg", "camoMaskImg", "camoTile", "patternImgs", "paintImgs", "paintBox", "tartanImgs"];
function unloadAsset(o) {
  o.ready = null;
  if (o.views) {   // a proof
    o.views.forEach((v) => { v.basePx = null; v.uvArr = null; });
    o.furPx = null; o.overlayImg = null; o.handlesPx = null;
  } else {   // a template, and everything worked out from its masks
    TPL_FIELDS.forEach((k) => { o[k] = null; });
    Object.keys(o).forEach((k) => { if (k[0] === "_" && k !== "_lo") delete o[k]; });
  }
}
function trimAssets() {
  const kinds = { tpl: [], proof: [] };
  ASSET_USE.forEach((t, o) => (o.views ? kinds.proof : kinds.tpl).push([t, o]));
  Object.entries(kinds).forEach(([k, list]) => {
    if (list.length <= KEEP[k]) return;
    list.sort((a, b) => a[0] - b[0]);
    for (const [, o] of list.slice(0, list.length - KEEP[k])) { if (ASSET_BUSY.get(o)) continue; unloadAsset(o); ASSET_USE.delete(o); }
  });
}
function loadTemplateAssets(T) {
  if (T.towel) return Promise.resolve();   // printed towels: nothing to load
  touchAsset(T);
  if (T.ready) return T.ready;
  T.ready = (async () => {
    const dir = T.dir;
    T.frameImg = T.frame ? await loadImg(dir + T.frame) : null;
    T.slotImgs = await Promise.all(T.slots.map((s) => loadImg(dir + s.mask)));
    T.furImg = T.fur ? await loadImg(dir + T.fur.mask) : null;
    T.handlesImg = T.handles ? await loadImg(dir + T.handles.mask) : null;   // wine tote: the handle strip, cut from the handle leather
    T.quiltShadeImg = T.quilt ? await loadImg(dir + T.quilt.shade) : null;
    T.stripeMaskImg = T.stripes ? await loadImg(dir + T.stripes.mask) : null;
    T.osMaskImg = T.oldSchool && T.oldSchool.mask ? await loadImg(dir + T.oldSchool.mask) : null;   // Old School kept to one piece (range finder flap)
    T.plainImg = T.plain ? await loadImg(dir + T.plain) : null;   // pieces kept plain leather (range finder gusset: no quilting, no pinstripes)
    // scorecard / yardage book holders: the stitching, in a thread a shade darker than the leather it's sewn on
    T.stitchOutImg = T.stitches && T.stitches.out ? await loadImg(dir + T.stitches.out) : null;
    T.stitchInImg = T.stitches && T.stitches.in ? await loadImg(dir + T.stitches.in) : null;
    T.quiltStitchImg = T.quilt ? await loadImg(dir + T.quilt.stitch) : null;
    if (T.camotext) {   // Camo Text (Oakmont): panel mask, the camo tile and the block letter font
      T.camoMaskImg = await loadImg(dir + T.camotext.mask);
      if (!CAMO_ASSETS.tile) CAMO_ASSETS.tile = loadImg(dir + "../../camotile.png");
      if (!CAMO_ASSETS.font && typeof FontFace !== "undefined") {
        const ff = new FontFace("JRBlock", "url(" + dir + "../../fonts/NFLBearsThrowback.ttf)");   // the block font from the Oakmont file
        CAMO_ASSETS.font = ff.load().then((f) => { document.fonts.add(f); return f; }).catch(() => null);
      }
      T.camoTile = await CAMO_ASSETS.tile; await CAMO_ASSETS.font;
    }
    if (T.patch && typeof FontFace !== "undefined") {   // Circle Patch: engraving fonts
      if (!PATCH_FONTS.p) PATCH_FONTS.p = Promise.all([["PatchSans", "PatchSans.ttf"], ["PatchSerif", "PatchSerif.ttf"]].map(([n, f]) =>
        new FontFace(n, "url(" + dir + "../../fonts/" + f + ")").load().then((ff) => document.fonts.add(ff)).catch(() => null)));
      await PATCH_FONTS.p;
    }
    T.patternImgs = T.pattern ? { all: await loadImg(dir + T.pattern.all), front: await loadImg(dir + T.pattern.front), back: T.pattern.back ? await loadImg(dir + T.pattern.back) : null,
      marks: T.pattern.marks ? await loadImg(dir + T.pattern.marks) : null } : null;   // marks: pieces the logo pattern covers, if not all (range finder: flap and back only)
    if (T.pattern && typeof FontFace !== "undefined") {   // Old School Number: a vintage serif (Cardo Bold, OFL)
      if (!CAMO_ASSETS.vint) CAMO_ASSETS.vint = Promise.all([
        ...NUMBER_FONTS.filter((f) => f[3]).map(([, , fam, file]) =>
          new FontFace(fam, "url(" + dir + "../../fonts/" + file + ")").load().then((f) => { document.fonts.add(f); return f; }).catch(() => null)),
        // Old English digits 0-9 as outlines (traced from the reference sheet), drawn as shapes, not a font
        fetch(dir + "../../fonts/oldenglish-glyphs.json").then((r) => r.json()).then((j) => { OE_DIGITS = j; }).catch(() => null)]);
      await CAMO_ASSETS.vint;
    }
    if (T.paint) {   // painted course: where the painting goes (front panel / every panel) and each area's box
      T.paintImgs = { all: await loadImg(dir + T.paint.all), front: await loadImg(dir + T.paint.front) };
      T.paintBox = {};
      Object.entries(T.paintImgs).forEach(([k, im]) => {
        const c = makeCanvas(T.w, T.h), x = c.getContext("2d"); x.drawImage(im, 0, 0);
        const d = x.getImageData(0, 0, T.w, T.h).data; let x0 = T.w, y0 = T.h, x1 = 0, y1 = 0;
        for (let y = 0; y < T.h; y++) for (let xx = 0; xx < T.w; xx++) if (d[(y * T.w + xx) * 4 + 3] > 128) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        T.paintBox[k] = { x: x0, y: y0, w: Math.max(1, x1 - x0 + 1), h: Math.max(1, y1 - y0 + 1) };
      });
    }
    T.tartanImgs = T.tartan ? await Promise.all(T.tartan.stitches.map((f) => loadImg(dir + f))) : null;
    extendToPanels(T);   // design areas reach all the way to the panel edges on the flat
    T.logoGround = -1;   // which slot sits under the logo centre (for logo contrast)
    if (T.logo) {
      const cx = Math.round(T.logo.x + T.logo.w / 2), cy = Math.round(T.logo.y + T.logo.h / 2);
      T.slotImgs.forEach((im, i) => {
        if (!im) return;
        const c = makeCanvas(T.w, T.h), x = c.getContext("2d");
        x.drawImage(im, 0, 0);
        if (x.getImageData(cx, cy, 1, 1).data[3] > 128) T.logoGround = i;
      });
    }
  })();
  return T.ready;
}

function loadProofAssets(P) {
  touchAsset(P);
  if (P.ready) return P.ready;
  P.ready = (async () => {
    const dir = P.dir;
    for (const v of P.views) {
      if (v.draft) continue;   // view whose 3D map isn't exact yet: not drawn, so not downloaded
      const [, , w, h] = v.bbox;
      v.basePx = pixelsOf(await loadImg(dir + v.base));
      const d = await inflate16(dir + v.uv);
      const uv = new Uint16Array(w * h * 2);
      for (let r = 0; r < h; r++) {
        let pu = 0, pv = 0;
        for (let q = 0; q < w; q++) {
          const k = (r * w + q) * 2;
          pu = (q ? pu + d[k] : d[k]) & 0xffff;
          pv = (q ? pv + d[k + 1] : d[k + 1]) & 0xffff;
          uv[k] = pu; uv[k + 1] = pv;
        }
      }
      v.uvArr = uv;
    }
    if (P.fur) P.furPx = pixelsOf(await loadImg(dir + P.fur.png));
    P.overlayImg = P.overlay ? await loadImg(dir + P.overlay) : null;
    P.handlesPx = P.handles ? pixelsOf(await loadImg(dir + P.handles)) : null;
  })();
  return P.ready;
}

/** Decode the tile images for a set of swatches (lazily, only what is used). */
// Some swatch photos (dark gator especially) are so flat that the scales vanish once the 3D shading darkens
// them. Stretch the texture around its own average so the pattern reads; the average colour stays the same.
function liftDetail(img) {
  if (!img) return img;
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  const c = makeCanvas(w, h), x = c.getContext("2d");
  x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, w, h), p = d.data, n = w * h;
  let sum = 0, sq = 0;
  for (let i = 0; i < p.length; i += 4) { const l = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]; sum += l; sq += l * l; }
  const mean = sum / n, sd = Math.sqrt(Math.max(0, sq / n - mean * mean));
  const k = Math.min(2.2, 18 / Math.max(sd, 1));   // aim for a texture spread of ~18 levels
  if (k <= 1.05) return img;
  const avg = [0, 0, 0];
  for (let i = 0; i < p.length; i += 4) { avg[0] += p[i]; avg[1] += p[i + 1]; avg[2] += p[i + 2]; }
  avg[0] /= n; avg[1] /= n; avg[2] /= n;
  for (let i = 0; i < p.length; i += 4) for (let j = 0; j < 3; j++) p[i + j] = Math.max(0, Math.min(255, avg[j] + (p[i + j] - avg[j]) * k));
  x.putImageData(d, 0, 0);
  return c;
}

export async function ensureTiles(list) {
  await Promise.all(
    list.filter((m) => m && m.tileUrl && !m.solid && !m.img).map(async (m) => {
      const im = await loadImg(m.tileUrl);
      m.img = m.noLift ? im : liftDetail(im);   // noLift: tile already has its final contrast
      if (m.whiteLift && m.img) {   // textured whites (gator, carbon): same lift toward white as the solid colour
        const c = makeCanvas(m.img.width, m.img.height), x = c.getContext("2d"); x.drawImage(m.img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height), p = d.data;
        for (let i = 0; i < p.length; i += 4) { p[i] = 255 - (255 - p[i]) * m.whiteLift; p[i + 1] = 255 - (255 - p[i + 1]) * m.whiteLift; p[i + 2] = 255 - (255 - p[i + 2]) * m.whiteLift; }
        x.putImageData(d, 0, 0); m.img = c;
      }
    })
  );
}

/* The barrel comes as a driver and a fairway. "Barrel" is the driver (its name in every design saved before the fairway
   had a pattern of its own), so it only changes in what people read. */
export const isBarrel = (p) => p === "Barrel" || p === "Barrel Fairway";
export const productLabel = (p) => (p === "Barrel" ? "Barrel Driver" : p || "");
export const isFairwayBarrel = (spec) => !!spec && (spec.product === "Barrel Fairway"
  || (spec.product === "Barrel" && spec.kind === "custom" && /fairway/i.test(`${spec.name || ""} ${(spec.custom && spec.custom.file) || ""}`)));
/** The product a design is, as people read it: "Barrel Driver", "Barrel Fairway", "Driver"... */
export const specLabel = (spec) => (isFairwayBarrel(spec) ? "Barrel Fairway" : productLabel(spec && spec.product));

/* ---------- studio ---------- */

// Quilt stitching as real thread: a sunken needle channel, then thick dashed stitches in the thread
// colour with a soft highlight, so a light thread reads on dark leather as well as a dark one on light.
function quiltThreadMask(T) {
  if (T._qMask) return T._qMask;
  const w = T.w, h = T.h, m = makeCanvas(w, h), x = m.getContext("2d");
  for (const [dx, dy] of [[0, 0], [0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]]) x.drawImage(T.quiltStitchImg, dx, dy);   // ~2px thread
  const d = makeCanvas(1, 7), dc = d.getContext("2d"); dc.fillStyle = "#000"; dc.fillRect(0, 0, 1, 5);              // 5 on / 2 off
  x.globalCompositeOperation = "destination-in"; x.fillStyle = x.createPattern(d, "repeat"); x.fillRect(0, 0, w, h);
  return (T._qMask = m);
}
function tint(mask, color, w, h) {
  const c = makeCanvas(w, h), x = c.getContext("2d");
  x.drawImage(mask, 0, 0); x.globalCompositeOperation = "source-in"; x.fillStyle = color; x.fillRect(0, 0, w, h); return c;
}
// More quilting patterns, generated for any template (the PSD only has the diamond): stitch lines in inches, then
// a puffed shade from the same lines (dark in the seams, full in the middle of each pocket)
export const QUILT_PATTERNS = [["diamond", "Diamond"], ["doublediamond", "Double Diamond"], ["viper", "Viper"], ["fountain", "Regal"], ["longhex", "Long Hex"]];
const quiltGen = new Map();
// Fixed pixel sizes (hairlines, soft shadows) are tuned for the 60 ppi working flat. When a production flat renders at
// 300 dpi they scale with it (PXK = ppi / 60), so the stitching and shadows look the same, just sharper.
let PXK = 1;
const pxk = (n) => n * PXK;
function quiltPaths(x, w, h, ppi, pattern, size, axes, logoC, fountainH) {
  const S = ppi * (size || 1);   // one pocket ~1"
  const line = (pts) => { x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.stroke(); };
  const curve = (fy) => { const pts = []; for (let xx = -S; xx <= w + S; xx += 3) pts.push([xx, fy(xx)]); line(pts); };
  if (pattern === "doublediamond") {   // every seam stitched twice ~0.12" apart; the diamond inside each pair of seams is
    // the same size as the plain Diamond stitch (1.33" x 1.9" pockets), so the lattice opens up by the gap
    const dw = ppi * 1.333 * (size || 1), dh = ppi * 1.9 * (size || 1), k = dh / dw;
    const gx = (ppi * 0.12 * Math.sqrt(1 + k * k)) / k, P = dw + gx;   // the second seam's horizontal offset
    // centred like the plain Diamond: on each panel's centre line a pocket sits square at the logo's height
    const ax = axes && axes.length ? axes : [w / 2], yc = (logoC || [w / 2, h * 0.3])[1], mod = (v) => ((v % P) + P) % P;
    ax.forEach((a, i) => {
      const lo = i ? (ax[i - 1] + a) / 2 : 0, hi = i < ax.length - 1 ? (a + ax[i + 1]) / 2 : w;
      x.save(); x.beginPath(); x.rect(lo, 0, hi - lo, h); x.clip();
      const sA = mod(a - yc / k - gx - dw / 2), sB = mod(a - (h - yc) / k - gx - dw / 2);   // family phases (x where y = 0 / y = h)
      const back = Math.ceil((h / k + 2 * P) / P) * P;   // start far enough left, in whole steps so the phase holds
      for (let c = sA - back; c < w + 2 * P; c += P) for (const o of [0, gx]) line([[c + o, 0], [c + o + h / k, h]]);
      for (let c = sB - back; c < w + 2 * P; c += P) for (const o of [0, gx]) line([[c + o, h], [c + o + h / k, 0]]);
      x.restore();
    });
  }
  if (pattern === "curved") {   // Oakmont: the Diamond stitch with every line bowed, rows dipping toward the panel sides like a dome
    const dw = ppi * 1.333 * (size || 1), dh = ppi * 1.9 * (size || 1), k = dh / dw, ax = axes && axes.length ? axes : [w / 2];
    const bow = (xx) => { let a = ax[0]; ax.forEach((q) => { if (Math.abs(q - xx) < Math.abs(a - xx)) a = q; }); const u = (xx - a) / (ppi * 3); return ppi * 0.7 * u * u; };
    for (let c = -h / k - dw * 2; c < w + h / k + dw * 2; c += dw) for (const sgn of [1, -1]) {
      const pts = []; for (let y = -dh; y <= h + dh; y += 4) { const xx = sgn > 0 ? c + y / k : c + (h - y) / k; pts.push([xx, y + bow(xx)]); } line(pts);
    }
  }
  // ---- luxury-car drafts ----
  const D = { dw: ppi * 1.333 * (size || 1), dh: ppi * 1.9 * (size || 1) };
  const latticeF = (dw, dh, map, clipY) => {   // diamond lattice drawn through a point map (for warped versions)
    const k = dh / dw;
    for (let c = -h / k - 3 * dw; c < w + h / k + 3 * dw; c += dw) for (const sg of [1, -1]) {
      const pts = []; for (let y = -dh; y <= h + dh; y += 4) { const xx = sg > 0 ? c + y / k : c + (h - y) / k; if (!clipY || clipY(y)) pts.push(map(xx, y)); else if (pts.length) { line(pts); pts.length = 0; } }
      if (pts.length) line(pts);
    }
  };
  const ax0 = axes && axes.length ? axes : [w / 2], lg = logoC || [w / 2, h * 0.3];
  const centres = ax0.map((a, i) => [i === 0 ? lg[0] : a, lg[1]]);   // front: the logo; back: same height on its centre line
  const inPanel = (i, fn) => {   // keep a centred pattern on its own panel (front / back)
    const lo = i ? (ax0[i - 1] + ax0[i]) / 2 : 0, hi = i < ax0.length - 1 ? (ax0[i] + ax0[i + 1]) / 2 : w;
    x.save(); x.beginPath(); x.rect(lo, 0, hi - lo, h); x.clip(); fn(); x.restore();
  };
  // ---- from the reference photos ----
  // two mirror families of lines x = c ± f(y): where f is 0 they lie on top of each other (one straight pleat);
  // where it grows they cross their neighbours, so the pleats break into diamonds sized by how fast f changes
  const pleatCross = (f, p) => ax0.forEach((a, pi) => inPanel(pi, () => {
    for (let k2 = -14; k2 <= 14; k2++) for (const sg of [1, -1]) {
      const x0 = a + k2 * p, pts = []; for (let y = 0; y <= h; y += 3) pts.push([x0 + sg * f(y), y]); line(pts);
    }
  }));
  if (pattern === "alsace") {   // Alsace diamond-pleat: straight pleats up top, splitting into diamonds that get smaller going down
    const p = ppi * 0.85 * (size || 1), y0 = Math.min(lg[1] + ppi * 1.2, h * 0.4), ramp = ppi * 2.5, m = 0.75;
    // the slope eases in over ~2.5" then holds, so the diamonds shrink and then settle to an even size
    pleatCross((y) => { const d = y - y0; if (d <= 0) return 0; return d < ramp ? (m * d * d) / (2 * ramp) : (m * ramp) / 2 + m * (d - ramp); }, p);
  }
  if (pattern === "fountain") {   // small diamonds at the tip, stretching longer and longer until the lines run straight at the bottom
    const p = ppi * 1.08 * (size || 1), H = h * (fountainH || 0.92), F = p * 5;   // the lines' lean eases off evenly down the cover
    // (blade / mid mallet set quiltFountainH lower so the straight lines start higher on their short panels)
    pleatCross((y) => (y < H ? F * Math.pow(1 - y / H, 2) : 0), p);
  }

  if (pattern === "longhex") {   // tall hexagons: pointed top and bottom, straight sides
    const W = ppi * 1.3 * (size || 1), H = ppi * 2.5 * (size || 1), t = H * 0.22, dy = H - t;
    // centred: on each panel's centre line one hexagon sits square at the logo's height, its rows running out both ways
    ax0.forEach((a, pi) => inPanel(pi, () => {
      const n0 = Math.ceil((lg[1] + H) / dy);
      for (let r = -n0; lg[1] + r * dy < h + H; r++) {
        const y = lg[1] + r * dy, off = (((r % 2) + 2) % 2) * (W / 2);
        for (let xx = a + off - Math.ceil((a + W) / W) * W; xx < w + W; xx += W)
          line([[xx - W / 2, y + H / 2 - t], [xx - W / 2, y - H / 2 + t], [xx, y - H / 2], [xx + W / 2, y - H / 2 + t]]);   // each seam once
      }
    }));
  }
  if (pattern === "cascade" || pattern === "cascade2") {
    // Cascade (Bentley Flying Spur "ever-lengthening diamonds tumbling down the seat"): separate diamonds stacked tip to tip
    // in columns, each one longer than the one above, every column starting at its own height so they tumble out of step
    let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const cw = ppi * 0.95 * (size || 1), dw = cw * (pattern === "cascade2" ? 0.98 : 0.78);
    for (let xx = (w % cw) / 2 - cw, col = 0; xx < w + cw; xx += cw, col++) {
      const cx = xx + cw / 2; let y = -ppi * (0.2 + rnd() * 0.9), hgt = ppi * (0.55 + rnd() * 0.25);
      while (y < h) {
        const d = [[cx, y], [cx + dw / 2, y + hgt / 2], [cx, y + hgt], [cx - dw / 2, y + hgt / 2], [cx, y]];
        line(d);
        if (pattern === "cascade2") { const f = 0.55, my = y + hgt / 2; line([[cx, my - (hgt / 2) * f], [cx + (dw / 2) * f, my], [cx, my + (hgt / 2) * f], [cx - (dw / 2) * f, my], [cx, my - (hgt / 2) * f]]); }
        y += hgt; hgt *= 1.16 + rnd() * 0.08;
      }
    }
  }
  if (pattern === "mulliner") {   // double-stitched diamond grid with a diamond stitched inside every pocket
    const { dw, dh } = D, k = dh / dw, g = (ppi * 0.1 * Math.sqrt(1 + k * k)) / k, P = dw + g;
    for (let c = -h / k - 2 * P; c < w + h / k + 2 * P; c += P) for (const o of [0, g]) { line([[c + o, 0], [c + o + h / k, h]]); line([[c + o, h], [c + o + h / k, 0]]); }
    const c0 = -h / k - 2 * P;
    for (let n = 0; n < (w + 2 * h / k + 4 * P) / P; n++) for (let m = 0; m < (w + 2 * h / k + 4 * P) / P; m++) {
      const A = c0 + g + (n + 0.5) * P - g / 2, Bv = c0 + h / k + g + (m + 0.5) * P - g / 2, cx = (A + Bv) / 2, cy = (k * (Bv - A)) / 2;
      if (cx < -dw || cx > w + dw || cy < -dh || cy > h + dh) continue;
      const f = 0.5; line([[cx, cy - (dh / 2) * f], [cx + (dw / 2) * f, cy], [cx, cy + (dh / 2) * f], [cx - (dw / 2) * f, cy], [cx, cy - (dh / 2) * f]]);
    }
  }
  if (pattern === "fluteddiamond") {   // diamonds across the top, fluted channels below a double band
    const yb = lg[1] + ppi * 1.4;
    latticeF(D.dw, D.dh, (xx, y) => [xx, y], (y) => y < yb);
    line([[0, yb], [w, yb]]); line([[0, yb + ppi * 0.12], [w, yb + ppi * 0.12]]);
    ax0.forEach((a) => { for (let k2 = -12; k2 <= 12; k2++) line([[a + k2 * ppi * 0.75, yb + ppi * 0.12], [a + k2 * ppi * 0.75, h]]); });
  }
  if (pattern === "waveflute") ax0.forEach((a) => { for (let k2 = -12; k2 <= 12; k2++) { const x0 = a + k2 * ppi * 0.8, pts = []; for (let y = 0; y <= h; y += 4) pts.push([x0 + ppi * 0.18 * Math.sin((y / (ppi * 2.2)) * Math.PI * 2), y]); line(pts); } });
  if (pattern === "tuxedo") {   // diamonds broken by double bands every ~3"
    const band = ppi * 3.2, bw = ppi * 0.35, inBand = (y) => ((y % band) + band) % band > bw;
    latticeF(D.dw, D.dh, (xx, y) => [xx, y], inBand);
    for (let y = 0; y < h; y += band) { line([[0, y], [w, y]]); line([[0, y + bw], [w, y + bw]]); }
  }
  if (pattern === "perfdiamond") latticeF(D.dw, D.dh, (xx, y) => [xx, y]);
  if (pattern === "cube") {   // tumbling blocks: hexagons with a Y inside, each hex reads as a 3D cube
    const r = ppi * 0.75 * (size || 1), vw = r * Math.sqrt(3);
    for (let y = -r, row = 0; y < h + 2 * r; y += r * 1.5, row++) for (let xx = (row % 2) * (vw / 2) - vw; xx < w + vw; xx += vw) {
      const P6 = []; for (let i = 0; i <= 6; i++) { const t = -Math.PI / 2 + (i * Math.PI) / 3; P6.push([xx + Math.cos(t) * r, y + Math.sin(t) * r]); }
      line(P6.slice(0, 4)); line([[xx, y], P6[0]]); line([[xx, y], P6[2]]); line([[xx, y], P6[4]]);
    }
  }
  if (pattern === "sunburst") centres.forEach(([cx, cy], pi) => inPanel(pi, () => {   // channels radiating from the logo, a clear ring around it
    const r0 = ppi * 1.1, n = 36; x.beginPath(); x.arc(cx, cy, r0, 0, Math.PI * 2); x.stroke();
    for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; line([[cx + Math.cos(t) * r0, cy + Math.sin(t) * r0], [cx + Math.cos(t) * (w + h), cy + Math.sin(t) * (w + h)]]); }
  }));
  if (pattern === "ripple") centres.forEach(([cx, cy], pi) => inPanel(pi, () => { for (let r = ppi * 1.1; r < w + h; r += ppi * 0.7) { x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.stroke(); } }));
  if (pattern === "fan") ax0.forEach((a, pi) => inPanel(pi, () => {   // art-deco shell: rays and rings from the bottom centre
    const cx = a, cy = h * 1.02, n = 22;
    for (let i = 1; i < n; i++) { const t = Math.PI + (i / n) * Math.PI; line([[cx, cy], [cx + Math.cos(t) * (w + h), cy + Math.sin(t) * (w + h)]]); }
    for (let r = ppi * 1.5; r < w + h; r += ppi * 1.4) { x.beginPath(); x.arc(cx, cy, r, Math.PI, 2 * Math.PI); x.stroke(); }
  }));
  // ---- drafts ----
  const lattice = (dw, dh, off) => { const k = dh / dw; for (let c = -h / k - 2 * dw + (off || 0); c < w + h / k + 2 * dw; c += dw) { line([[c, 0], [c + h / k, h]]); line([[c, h], [c + h / k, 0]]); } };
  if (pattern === "vchannel") for (let xx = S * 0.45; xx < w; xx += S * 0.9) line([[xx, 0], [xx, h]]);   // vertical pleats
  if (pattern === "dchannel") { const k = 1.4; for (let c = -h / k; c < w + h; c += S * 0.9 * Math.sqrt(1 + 1 / (k * k))) line([[c, 0], [c + h / k, h]]); }   // one-way diagonal channels
  if (pattern === "squarediamond") lattice(S * 1.3, S * 1.3);   // even 45° diamonds
  if (pattern === "widediamond") lattice(S * 2.0, S * 1.2);   // wide, low diamonds
  if (pattern === "diamondindiamond") {   // the Diamond stitch with a smaller diamond stitched inside each pocket
    const dw = ppi * 1.333 * (size || 1), dh = ppi * 1.9 * (size || 1); lattice(dw, dh);
    const k = dh / dw, c0 = -h / k - 2 * dw, f = 0.45;   // pocket centres sit halfway between neighbouring seams of each family
    for (let n = 0; n < (w + 2 * h / k + 4 * dw) / dw; n++) for (let m = 0; m < (w + 2 * h / k + 4 * dw) / dw; m++) {
      const A = c0 + (n + 0.5) * dw, Bv = c0 + h / k + (m + 0.5) * dw, cx = (A + Bv) / 2, cy = (k * (Bv - A)) / 2;
      if (cx < -dw || cx > w + dw || cy < -dh || cy > h + dh) continue;
      line([[cx, cy - (dh / 2) * f], [cx + (dw / 2) * f, cy], [cx, cy + (dh / 2) * f], [cx - (dw / 2) * f, cy], [cx, cy - (dh / 2) * f]]);
    }
  }
  if (pattern === "harlequin") { const dw = ppi * 1.333 * (size || 1), dh = ppi * 1.9 * (size || 1); lattice(dw, dh); for (let xx = 0; xx < w + dw; xx += dw / 2) line([[xx, 0], [xx, h]]); }   // diamonds split by vertical seams
  if (pattern === "triangle") { const t = S * 1.2, th = (t * Math.sqrt(3)) / 2; for (let y = 0; y < h + th; y += th) line([[0, y], [w, y]]); const k = th / (t / 2); for (let c = -h; c < w + h; c += t) { line([[c, 0], [c + h / k, h]]); line([[c, h], [c + h / k, 0]]); } }
  if (pattern === "windowpane") { const B = S * 1.5, g = ppi * 0.12; for (let y = 0; y < h + B; y += B) { line([[0, y], [w, y]]); line([[0, y + g], [w, y + g]]); } for (let xx = 0; xx < w + B; xx += B) { line([[xx, 0], [xx, h]]); line([[xx + g, 0], [xx + g, h]]); } }
  if (pattern === "lantern") {   // ogee / lantern: pairs of S-curves meeting in points
    const L = S * 1.1, H = S * 1.6;
    for (let c = -L; c < w + L; c += L) for (const sg of [1, -1]) { const pts = []; for (let y = -H; y <= h + H; y += 3) pts.push([c + sg * (L / 2) * Math.sin((y / H) * Math.PI), y]); line(pts); }
  }
  if (pattern === "rainbow") {   // rows of nested arcs
    const r = S * 0.8;
    for (let y = r, row = 0; y < h + 2 * r; y += r, row++) for (let xx = (row % 2) * r - 2 * r; xx < w + 2 * r; xx += 2 * r)
      for (const f of [1, 0.6]) { x.beginPath(); x.arc(xx, y, r * f, Math.PI, 2 * Math.PI); x.stroke(); }
  }
  if (pattern === "viper") {   // Peachtree viper: ~1" columns crossed by long straight diagonals that meet in a peak
    // on each panel's centre line, so the chevrons point down the middle (one rung drops ~0.55" per column)
    const ax = axes && axes.length ? axes : [w / 2], cw = ppi * (size || 1), sl = 0.55, P = ppi * 1.7 * (size || 1);
    ax.forEach((a, i) => {
      const lo = i ? (ax[i - 1] + a) / 2 : 0, hi = i < ax.length - 1 ? (a + ax[i + 1]) / 2 : w;
      for (let k = Math.ceil((lo - a) / cw); a + k * cw <= hi; k++) line([[a + k * cw, 0], [a + k * cw, h]]);
      const reach = Math.max(a - lo, hi - a) * sl;
      for (let y0 = -P; y0 < h + reach + P; y0 += P) line([[lo, y0 - (a - lo) * sl], [a, y0], [hi, y0 - (hi - a) * sl]]);
    });
  }
  if (pattern === "wave") for (let y = S * 0.5; y < h + S; y += S) curve((xx) => y + S * 0.22 * Math.sin((xx / (S * 1.6)) * Math.PI * 2));
  if (pattern === "onion") for (let y = 0; y < h + S; y += S) { curve((xx) => y + S * 0.35 * Math.sin((xx / (S * 1.4)) * Math.PI * 2)); curve((xx) => y - S * 0.35 * Math.sin((xx / (S * 1.4)) * Math.PI * 2)); }
  if (pattern === "scallop") {   // fish scales: rows of half-circles, every other row shifted half a scale
    const r = S * 0.5;
    for (let y = 0, row = 0; y < h + S; y += r, row++) for (let xx = (row % 2) * r - 2 * r; xx < w + 2 * r; xx += 2 * r) { x.beginPath(); x.arc(xx, y, r, 0, Math.PI); x.stroke(); }
  }
  if (pattern === "honeycomb") {   // hexagons ~1.6" point to point, points left and right, flat top and bottom
    const r = ppi * 0.8 * (size || 1), vh = r * Math.sqrt(3);
    for (let xx = -r, c = 0; xx < w + 2 * r; xx += 1.5 * r, c++) for (let y = (c % 2) * (vh / 2) - vh; y < h + vh; y += vh) {
      // the lower three edges only: the upper ones belong to the hexes above, so every seam is stitched once
      const pts = []; for (let i = 0; i <= 3; i++) { const t = (i * Math.PI) / 3; pts.push([xx + Math.cos(t) * r, y + Math.sin(t) * r]); } line(pts);
    }
  }

  if (pattern === "channel" || pattern === "box" || pattern === "mountain") for (let y = S * 0.5; y < h; y += S) line([[0, y], [w, y]]);
  if (pattern === "box") for (let xx = S * 0.5; xx < w; xx += S) line([[xx, 0], [xx, h]]);
  if (pattern === "zigzag") for (let y = 0; y < h + S; y += S) { const pts = []; for (let xx = -S, i = 0; xx < w + S; xx += S / 2, i++) pts.push([xx, y + (i % 2 ? S * 0.35 : -S * 0.35)]); line(pts); }
  if (pattern === "chevron") {   // herringbone: columns, each with slanted rungs, the slant flipping column to column
    const cw = S * 1.1;
    for (let xx = 0, c = 0; xx < w + cw; xx += cw, c++) {
      line([[xx, 0], [xx, h]]);
      const d = c % 2 ? 1 : -1;
      for (let y = -cw; y < h + cw; y += S * 0.8) line([[xx, y], [xx + cw, y + d * cw * 0.5]]);
    }
  }
  if (pattern === "mountain") {   // a ridge line inside each band (Wade Hampton mountains)
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = S * 0.5; y < h; y += S) {   // peaks and valleys with a shoulder on each slope, sitting on the band below
      const base = y + S * 0.88, pts = [[-S, base - S * 0.1]]; let xx = -S * 0.6;
      while (xx < w + S) {
        const pw = S * (0.9 + rnd() * 0.8), top = base - S * (0.5 + rnd() * 0.35), sh = 0.35 + rnd() * 0.3;
        pts.push([xx + pw * 0.25, base - (base - top) * sh], [xx + pw * 0.5, top], [xx + pw * 0.72, base - (base - top) * (sh + 0.1)], [xx + pw, base - S * (0.05 + rnd() * 0.12)]);
        xx += pw;
      }
      line(pts);
    }
  }
}
function quiltImages(T, pattern, size) {
  const key = T.id + "|" + pattern + "|" + (size || 1);
  if (quiltGen.has(key)) return quiltGen.get(key);
  const w = T.w, h = T.h, ppi = T.pxPerInch || 60, lc = T.logo ? [T.logo.x + T.logo.w / 2, T.logo.y + T.logo.h / 2] : null;
  const sh = makeCanvas(w, h), sx = sh.getContext("2d");
  if (T._lo) {   // print-size flat: the soft padding shade is enlarged from the working size (heavy blurs at 300 dpi
    // take a minute); the stitch lines below are drawn fresh at full size
    const k0 = PXK; PXK = 1;
    let lo; try { lo = quiltImages(T._lo, pattern, size); } finally { PXK = k0; }
    sx.imageSmoothingQuality = "high"; sx.drawImage(lo.shade, 0, 0, w, h);
  } else {
  sx.fillStyle = "#fff"; sx.fillRect(0, 0, w, h); sx.lineCap = "round"; sx.lineJoin = "round";
  // the seam lines are drawn sharp on a scratch canvas and blurred once as a whole: a blur filter on every single
  // stroke made the browser build a full-size layer per line (hundreds per pattern), which crashed tablets
  const blurredLines = (blur, style, lw) => {
    const L = makeCanvas(w, h), lx = L.getContext("2d"); lx.lineCap = "round"; lx.lineJoin = "round"; lx.strokeStyle = style; lx.lineWidth = lw;
    quiltPaths(lx, w, h, ppi, pattern, size, T.quiltAxes, lc, T.quiltFountainH);
    sx.save(); sx.filter = `blur(${blur}px)`; sx.drawImage(L, 0, 0); sx.restore(); L.width = L.height = 0;
  };
  blurredLines(Math.round(ppi * 0.16 * (size || 1)), "rgba(0,0,0,.17)", ppi * 0.3 * (size || 1));
  blurredLines(pxk(1.2), "rgba(0,0,0,.25)", pxk(2.5));
  {   // level it like the PSD diamond: pocket middles stay full white, seams no darker than ~210
    const im = sx.getImageData(0, 0, w, h), d = im.data; let lo = 255, hi = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i] < lo) lo = d[i]; if (d[i] > hi) hi = d[i]; }
    const k = hi > lo ? 26 / (hi - lo) : 0;
    for (let i = 0; i < d.length; i += 4) { const v = 255 - (hi - d[i]) * k; d[i] = d[i + 1] = d[i + 2] = v; }
    sx.putImageData(im, 0, 0);
  }
  }
  const st = makeCanvas(w, h), tx = st.getContext("2d");
  tx.strokeStyle = "#000"; tx.lineWidth = pxk(1.8); tx.setLineDash([pxk(5), pxk(2)]); tx.lineJoin = "round"; quiltPaths(tx, w, h, ppi, pattern, size, T.quiltAxes, lc, T.quiltFountainH);
  let perf = null;
  if (pattern === "honeycomb") {   // the perforations inside each hex (Logan Olson hex perf), ~0.13" apart, kept off the seams
    perf = makeCanvas(w, h); const px = perf.getContext("2d"); px.fillStyle = "#000";
    const r = ppi * 0.8 * (size || 1), vh = r * Math.sqrt(3), g = ppi * 0.13, d = Math.max(0.8, ppi * 0.022);
    for (let xx = -r, c = 0; xx < w + 2 * r; xx += 1.5 * r, c++) for (let y = (c % 2) * (vh / 2) - vh; y < h + vh; y += vh)
      for (let dy = -vh / 2 + g * 1.2; dy <= vh / 2 - g * 1.2; dy += g) {
        const half = r - Math.abs(dy) / Math.sqrt(3) - g * 1.1;   // hex half-width at this row, less a margin
        for (let dx = -Math.floor(half / g) * g; dx <= half; dx += g) { px.beginPath(); px.arc(xx + dx + (Math.round(dy / g) % 2 ? g / 2 : 0), y + dy, d, 0, Math.PI * 2); px.fill(); }
      }
  }
  if (pattern === "perfdiamond") {   // a cluster of perforations in the middle of every diamond
    perf = makeCanvas(w, h); const px = perf.getContext("2d"); px.fillStyle = "#000";
    const dw = ppi * 1.333 * (size || 1), dh = ppi * 1.9 * (size || 1), k = dh / dw, c0 = -h / k - 3 * dw, g = ppi * 0.12, d = Math.max(0.8, ppi * 0.022);
    for (let n = 0; n < (w + 2 * h / k + 6 * dw) / dw; n++) for (let m = 0; m < (w + 2 * h / k + 6 * dw) / dw; m++) {
      const A = c0 + (n + 0.5) * dw, Bv = c0 + h / k + (m + 0.5) * dw, cx = (A + Bv) / 2, cy = (k * (Bv - A)) / 2;
      if (cx < -dw || cx > w + dw || cy < -dh || cy > h + dh) continue;
      for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) if (Math.abs(i) / 3 + Math.abs(j) / 3 <= 1.01) { px.beginPath(); px.arc(cx + i * g * 0.8, cy + j * g * 0.8 * k * 0.8, d, 0, Math.PI * 2); px.fill(); }
    }
  }
  const out = { shade: sh, stitch: st, perf };
  if (!T._lo) { quiltGen.set(key, out); if (quiltGen.size > (LOW_MEM ? 2 : 40)) quiltGen.delete(quiltGen.keys().next().value); }   // print-size ones are too big to keep; a few at a time
  return out;
}
function drawQuiltThread(ctx, T, color, gen) {
  const w = T.w, h = T.h, mask = gen ? gen.stitch : quiltThreadMask(T);
  ctx.save(); ctx.filter = `blur(${pxk(0.8)}px)`; ctx.globalAlpha = 0.55; { const t = tint(gen ? gen.stitch : T.quiltStitchImg, "#000", w, h); ctx.drawImage(t, 0, pxk(0.6)); t.width = t.height = 0; } ctx.restore();   // needle channel
  ctx.save(); ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = pxk(1.2); ctx.shadowOffsetY = pxk(0.8); { const t = tint(mask, color, w, h); ctx.drawImage(t, 0, 0); t.width = t.height = 0; } ctx.restore();
  ctx.save(); ctx.globalAlpha = 0.35; ctx.globalCompositeOperation = "screen"; { const t = tint(gen ? gen.stitch : T.quiltStitchImg, "#ffffff", w, h); ctx.drawImage(t, 0, pxk(-0.4)); t.width = t.height = 0; } ctx.restore();   // thread sheen
}

// painted course: the customer's clubhouse / course photo, oil-painted in the browser (no Photoshop, no AI),
// printed on the panels with the logo embroidered on top. zoom 1 = the photo just covers the area;
// x / y move it (fraction of the area), rot turns it in 90° steps; look = oil paint settings
export const PAINT_DEFAULT = { area: null, zoom: 1, x: 0, y: 0, rot: 0, look: {} };
export { OIL_DEFAULT };
// Camo Text / Flag Text spell the club's name without "Country", "Golf" or "Club" (or CC / GC, and a
// leading "The"): "Oakmont Country Club" -> "OAKMONT", "The Golf Club of Georgia" -> "OF GEORGIA" -> "GEORGIA".
// Falls back to the full name if nothing is left ("The Country Club").
export function camoWord(name) {
  const full = String(name || "").trim();
  const drop = /^(country|golf|club|cc|gc|c\.c\.|g\.c\.|the)$/i, glue = /^(of|at|&|and|the)$/i;
  let w = full.split(/\s+/).filter((x) => x && !drop.test(x));
  while (w.length && glue.test(w[0])) w.shift();
  while (w.length && glue.test(w[w.length - 1])) w.pop();
  return (w.join(" ") || full).toUpperCase();
}
// Camo Text / Flag Text: at most 12 letters a line; a longer name with a space goes on two lines, split at the
// word break that keeps the lines most even ("PINE VALLEY" stays one line, "PEACHTREE GOLF CLUB" -> two)
export const CAMO_LINE_MAX = 12;
export function camoLines(text) {
  const t = String(text || "").toUpperCase().trim().replace(/\s+/g, " "), w = t.split(" ");
  if (t.length <= CAMO_LINE_MAX || w.length < 2) return [t];
  let best = null;
  for (let k = 1; k < w.length; k++) { const a = w.slice(0, k).join(" "), b = w.slice(k).join(" "), m = Math.max(a.length, b.length); if (!best || m < best[0]) best = [m, a, b]; }
  return [best[1], best[2]];
}
// what the text box accepts: every line 12 letters or fewer, two lines at most
export function camoTextFits(text) { return camoLines(text).every((l) => l.length <= CAMO_LINE_MAX); }
/* What the portal pictures of a design were drawn with. A Studio update only redraws a club's pictures when it
   changes how that kind of design looks: bump the kind's number (or DRAW_VER for a change to every design) with any
   change to its drawing code or its templates. Anything else (a fix elsewhere in the Studio) leaves them as they are. */
export const DRAW_VER = 1;
export const KIND_DRAW_VER = { riveted: 2, number: 3, camotext: 2, pattern: 2, patch: 4, diagonal: 4, custom: 2, zigzag: 2, flag: 4 };   // patch 4: one burn colour with breaks where colours touch, a close-up beside the views (Dec 29); custom 2: main + secondary logo designs on every product (Dec 11); flag 2: drawn from the sewn base files, red stripe centered; flag 4: mallet stripes re-spaced, red edges run full length (Dec 28)
export const drawVerOf = (kind) => `${DRAW_VER}.${KIND_DRAW_VER[kind] || 1}`;
/* Pinstripe as it's really sewn (River Club, Oakmont, Georgia Tech): lines 12 mm (0.47") apart with one down the middle
   of each panel. Designs saved before Dec 27 carry their own { gap: 0.4 } and no center, and keep drawing that way, so
   nothing a club has already seen moves. */
export const PINSTRIPE_DEFAULT = { gap: 0.472, width: 0.025, center: true };
// the zipper pouch's back lies under its front but a little to the right, so it has its own middle: [top, bottom, middle], as shares of the flat
const PIN_BANDS = { "Zipper Pouch": [[0, 552 / 1050, 628 / 1260], [552 / 1050, 1, 641 / 1260]] };
export const NUMBER_DEFAULTS = { text: "", size: 1, outline: 0.18, band: true, font: "oldenglish" };   // Old School Number
// number fonts (all SIL Open Font License): [id, name, font family, file]
export const NUMBER_FONTS = [["oldenglish", "Old English", null, null], ["vintage", "Vintage Serif", "JRVintage", "VintageNumber.ttf"]];
/* Scattered logos (Ansley's Ostrich Dancing driver): the logo, and up to two more, scattered loose over the front, each
   turned its own way, never touching; the back left plain. size: a mark's width in inches; spacing: room between marks. */
export const SCATTER_DEFAULT = { size: 2.2, spacing: 1, tilt: 35, flip: false, wrap: false, seed: 0, logos: [] };   // wrap: marks run off the edges and round the sides (Willow Point's putter covers)
export const CAMOTEXT_DEFAULT = { text: "", size: 1, spacing: 0.128, camoScale: 1, outlineW: 0.06, seed: 0, wide: 1 };
// Circle Patch: a leather patch zigzag-stitched on, with a smaller laser-engraved leather patch zigzag-stitched on top;
// the club logo in the middle and the club name around it (2 words: top / bottom, 3: two on top, 4: two and two)
// the real patches: the Studio draws the standard engraved patch 1.94" wide, the shop cuts it 1.96" (Peachtree, AAC)
export const PATCH_REAL = 1.96 / ((142 / 60) * 0.82);
export const PATCH_ENGRAVE_DEFAULT = "#3a3a3c";
/* What the laser leaves on a leather: a toasted brown of the leather itself, not black (Justin, Dec 28: "I don't think
   the logo will be that dark"). Dark leathers keep the dark grey. */
export function burnColor(rgb) { return !rgb || lum(rgb) < 0.12 ? PATCH_ENGRAVE_DEFAULT : rgbToHex([rgb[0] * 0.6, rgb[1] * 0.49, rgb[2] * 0.4]); }
export const PATCH_DEFAULT = { text: "", topText: "", bottomText: "", font: "sans", size: 1, textSize: 1, logoSize: 1, ring: 0.18, sep: "none", tracking: 0.04 };
// the name around the logo: 1 word on top; 2 words top / bottom; 3 words two on top, one below; 4 two and two
export function patchLines(name) {
  const w = String(name || "").toUpperCase().trim().split(/\s+/).filter(Boolean);
  if (!w.length) return ["CLUB", ""];
  if (w.length === 1) return [w[0], ""];
  if (w.length === 2) return [w[0], w[1]];
  if (w.length === 3) return [w[0] + " " + w[1], w[2]];
  const k = Math.ceil(w.length / 2);
  return [w.slice(0, k).join(" "), w.slice(k).join(" ")];
}
// Color Block Split: the front panel in two leathers joined by a French seam (clean sunken line, no zigzag);
// angle in degrees (+ rises to the right), height = where the seam crosses the panel's centre (0 top .. 1 bottom)
export const COLORBLOCK_DEFAULT = { angle: 0, height: 0.56 };   // a level split (Justin, Dec 10); the angle is still in Edit
// Diagonal Stripes (Seminole): pairs of embroidered lines across the front at an angle. angle in degrees (rising to
// the right), spacing between groups, pair = the gap between the two lines of a group, width of a line, all inches
export const DIAGONAL_DEFAULT = { angle: 35, spacing: 1.1, pair: 0.16, width: 0.045, lines: 2 };
// Zigzag Logo: a big tonal zigzag over the edge of each shape of the logo. size = how wide the zigzag runs,
// on = how much of it sits on the shape (0.9: 90% on, 10% off), step = the length of one zig, width = the thread, inches
export const ZIGZAG_DEFAULT = { size: 0.12, on: 0.9, step: 0.09, width: 0.022 };
// how much bigger than the usual logo the Zigzag Logo's logo is, by product (as big as the front takes)
const ZIG_BIG = { Driver: 2.9, Fairway: 2.1, Hybrid: 1.8, Mallet: 2.3, "DF3 Mallet": 2.6, "Center Shaft Mallet": 2.6, "Valuables Pouch": 3.1, Blade: 2.7, "Mid Mallet": 2.7 };   // the logo runs the whole width of the front
// and how far down it sits from the usual spot, inches (a bigger logo sits lower on the front)
const ZIG_DOWN = { Driver: 0.8, Fairway: 1.0, Hybrid: 1.1, "Valuables Pouch": 0.35 };
export const SEAM_ALLOWANCE_IN = 0.375;
// Perforated: light leather laser-perforated over a club-colour underlay. One hole size (0.8 mm) on a straight 1/8"
// grid, nothing within 0.6" of a seam, never more than 1,000 holes. The grid dissolves toward the logo: up from the
// bottom (head covers, alignment stick, valuables pouch), down from the tabs (mallets), up the two sides only (blade,
// mid mallet) or in from both ends (zipper pouch). fade: how quickly it thins (higher = sooner)
export const PERF_DEFAULT = { fade: 1 };
export const PERF_HOLE_MM = 0.8, PERF_PITCH_IN = 0.125, PERF_INSET_IN = 0.6, PERF_MAX = 1000;
const PERF_MODE = { "Driver": "up", "Fairway": "up", "Hybrid": "up", "Alignment Stick Cover": "up", "Valuables Pouch": "up",
  "Mallet": "down", "Center Shaft Mallet": "down", "DF3 Mallet": "down", "Blade": "sides", "Mid Mallet": "sides", "Zipper Pouch": "sides" };
export const PERF_PRODUCTS = Object.keys(PERF_MODE);
// the riveted plate also goes on these: the barrel's top, the alignment stick (running down it, the logo turned
// when it's wide) and the wine tote's main body
const PLATE_EXTRA = ["Barrel", "Barrel Fairway", "Wine Tote", "Alignment Stick Cover", "Range Finder Case"];
// Riveted Plate: a leather plate with the logo, held on at its four corners with 8 mm flat-head screws. Two plate
// sizes, the same on every product: a tall logo gets the vertical plate, a wide one the horizontal (Edit can override).
// Not on the alignment stick
export const RIVET_FINISHES = { nickel: ["#c4c6cc", "#606268", "#fafafc"], brass: ["#d6b060", "#785824", "#fae8aa"], antique: ["#9c7a44", "#4e3a1c", "#d8c08a"], black: ["#3a3a3e", "#111114", "#8a8a90"] };
export const PLATE_DEFAULT = { orient: null, rivet: "brass" };
// materials a role may use: the riveted plate only comes in the emboss patch leathers, and those leathers are kept for
// patches (the riveted plate and the circle patch), not offered for bodies, trims or anything else
export const PATCH_LINE = "Emboss Patch Leather";
export const roleLine = (kind, label) => (kind === "riveted" && label === "Plate" ? PATCH_LINE : null);
export const roleAllowsPatchLeather = (kind, label) => (kind === "riveted" && label === "Plate") || (kind === "patch" && /patch/i.test(label || ""));
export const PLATE_SIZES = { v: [1.6, 2.4], h: [2.6, 1.6] };   // inches, width x height
export const RIVET_DIA_IN = 8 / 25.4;       // 8 mm flat-head screw
export const SCREW_POST_IN = 5 / 25.4;      // hole for the screw post in the plate cut file   // 3/8" past the seam on each piece
export const PATTERN_DEFAULT = { size: 1.4, gapX: 0.45, gapY: 0.3, flip: true, front: true, orig: true, loose: 0, seed: 0 };   // loose: 0 = a straight grid, 1 = every mark nudged and tilted its own way
// front: the pattern on the front panel only   // orig: logo in its own colours (false = one colour)
/* Printed towels: no cut pattern or 3D model, a full-color print on one piece, 44.17 x 24.07 in (JR & Co.'s printed towel
   template, 13251 x 7222 at 300 dpi). fade: the logo in columns fading along the towel (River Club); pattern: the logo
   repeated on a light club color; camo: the Light Camo shapes in three shades; painted: the course photo, edge to edge. */
export const TOWEL = "Printed Towel";
const TOWEL_IN = [13251 / 300, 7222 / 300], TOWEL_PPI = 36;
const towelTemplates = () => [["fade", "Pattern Fade", 2.7, 1.95], ["pattern", "Light Pattern", 4.6, 4.2], ["camo", "Camo Print", 9, 6.2], ["painted", "Painted Course", 8, 3.7, 4.9]]
  .map(([towel, name, w, h, y]) => ({ id: `towel-${towel}`, product: TOWEL, name, design: "towel", towel, slots: [], w: Math.round(TOWEL_IN[0] * TOWEL_PPI), h: Math.round(TOWEL_IN[1] * TOWEL_PPI), pxPerInch: TOWEL_PPI,
    logo: { x: (TOWEL_IN[0] / 2 - w / 2) * TOWEL_PPI, y: ((y || TOWEL_IN[1] / 2) - h / 2) * TOWEL_PPI, w: w * TOWEL_PPI, h: h * TOWEL_PPI } }));   // logo: the box one mark fits in at 100%
const hslOf = (hex) => { const [r, g, b] = hexToRgb(hex).map((v) => v / 255), M = Math.max(r, g, b), m = Math.min(r, g, b), l = (M + m) / 2, d = M - m;
  if (!d) return [0, 0, l];
  return [(M === r ? (g - b) / d + (g < b ? 6 : 0) : M === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60, d / (1 - Math.abs(2 * l - 1)), l]; };
const hslHex = (h, s, l) => { const f = (n) => { const k = (n + h / 30) % 12; return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))); }; return rgbToHex([f(0), f(8), f(4)].map(Math.round)); };

export function createStudio({ materials, furs, templates: loaded, proofs }) {
  const templates = [...loaded, ...towelTemplates()];
  const SW = materials;
  const find = (line, name) => SW.find((s) => s.line === line && s.name.toLowerCase() === name.toLowerCase());
  const byLum = [...SW].sort((a, b) => lum(a.rgb) - lum(b.rgb));
  const WHITE = find("Classic Leather", "White") || byLum[byLum.length - 1];
  const BLACK = find("Classic Leather", "Black") || byLum[0];
  const NAVY = find("Classic Leather", "Navy Blue") || BLACK;
  const PATCH_TOP = find("Classic Leather", "Tan") || WHITE;   // the engraved patch: natural leather
  const W = 600, H = 830, CX = 300;
  const SIL_PPI = 60;   // quick-style silhouettes are ~14" tall on a 830 px canvas
  const LOGO = { src: null, canvas: null, base: null, history: [], main: null, colors: [], map: [] };
  let CUR = { mats: [] };
  let CLUB_NAME = "";   // the session's club name: Camo Text spells it unless a design has its own text
  const COURSE = { src: null, cache: new Map() };   // photo (capped at 6000 px) + painted previews by look
  // a cover can have its own photo (spec.paint.photo = its id); every other painted cover uses the setup photo
  const PHOTOS = new Map();   // id -> { src, w, h, cache }
  const photoOf = (P) => (P && P.photo && PHOTOS.get(P.photo)) || COURSE;

  /* ----- materials as canvas fills ----- */
  let grainPat = null;
  function grain(ctx) {
    if (!grainPat) {
      const g = makeCanvas(128, 128), x = g.getContext("2d"), d = x.createImageData(128, 128);
      for (let i = 0; i < d.data.length; i += 4) {
        const v = Math.random() < 0.5 ? 0 : 255;
        d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
        d.data[i + 3] = Math.random() * 14;
      }
      x.putImageData(d, 0, 0);
      grainPat = g;
    }
    return ctx.createPattern(grainPat, "repeat");
  }
  // Fur strokes for solid furs in the flat layout (the 3D proof uses the product's own fur shading).
  const furCache = {};
  function furTile(hex) {
    if (furCache[hex]) return furCache[hex];
    const c = makeCanvas(96, 96), x = c.getContext("2d");
    x.fillStyle = hex; x.fillRect(0, 0, 96, 96);
    for (let i = 0; i < 900; i++) {
      const px = Math.random() * 96, py = Math.random() * 96, l = 4 + Math.random() * 7, a = -1.2 + Math.random() * 0.5, v = Math.random() < 0.5;
      x.strokeStyle = v ? `rgba(255,255,255,${0.15 + Math.random() * 0.25})` : `rgba(70,70,70,${0.12 + Math.random() * 0.2})`;
      x.lineWidth = 1; x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke();
    }
    furCache[hex] = c;
    return c;
  }
  // Solid colours tint the template's leather (flat colour; the proof's shading supplies the leather look).
  // Patterned materials use their seamless tile at real-world scale: a tile covers m.tileInches.
  // Shine: a leather's `sheen` (0.01 flat to 0.6 glossy, in swatches.json) is lit on the 3D cover, not painted in the swatch. For that the
  // flat is drawn a second time with every leather as a code colour (red = blue, green = its sheen); see renderProof.
  let SHEEN_PASS = false;
  function matStyle(ctx, m, ppi = SIL_PPI) {
    if (SHEEN_PASS) return m.sheen ? `rgb(250,${Math.round(250 * Math.min(0.6, m.sheen))},250)` : "#000";
    if (m.solid) return m.kind === "fur" ? ctx.createPattern(furTile(m.hex), "repeat") : m.hex;
    if (m.img && m.img.complete !== false && m.img.width) {   // an <img> or a lifted canvas
      const p = ctx.createPattern(m.img, "repeat");
      p.setTransform(new DOMMatrix().scale((ppi * (m.tileInches || 2.1)) / m.img.width));
      return p;
    }
    return m.hex;
  }

  /* ----- stand-in driver silhouette for the quick styles ----- */
  function silPath() {
    const p = new Path2D();
    p.moveTo(212, 784); p.bezierCurveTo(206, 690, 198, 560, 196, 486);
    p.bezierCurveTo(138, 456, 84, 392, 84, 286); p.bezierCurveTo(84, 148, 184, 64, 300, 64);
    p.bezierCurveTo(416, 64, 516, 148, 516, 286); p.bezierCurveTo(516, 392, 462, 456, 404, 486);
    p.bezierCurveTo(402, 560, 394, 690, 388, 784); p.bezierCurveTo(330, 798, 270, 798, 212, 784);
    p.closePath();
    return p;
  }
  const SIL = silPath();
  const HEAD = (() => { const p = new Path2D(); p.moveTo(0, 0); p.lineTo(W, 0); p.lineTo(W, 486); p.quadraticCurveTo(300, 514, 0, 486); p.closePath(); return p; })();
  const NECK = (() => { const p = new Path2D(); p.moveTo(0, 486); p.quadraticCurveTo(300, 514, W, 486); p.lineTo(W, H); p.lineTo(0, H); p.closePath(); return p; })();
  const SEAM = (() => { const p = new Path2D(); p.moveTo(0, 486); p.quadraticCurveTo(300, 514, W, 486); return p; })();
  function fillIn(ctx, clips, style) { ctx.save(); clips.forEach((c) => ctx.clip(c)); ctx.fillStyle = style; ctx.fillRect(0, 0, W, H); ctx.restore(); }
  function rectPath(x, y, w, h) { const p = new Path2D(); p.rect(x, y, w, h); return p; }
  function stitch(ctx, path, light, w = 1.6) {
    ctx.save(); ctx.setLineDash([7, 6]); ctx.lineWidth = w;
    ctx.strokeStyle = light ? "rgba(255,255,255,.45)" : "rgba(0,0,0,.4)"; ctx.stroke(path); ctx.restore();
  }
  function band(ctx, m, width) {
    ctx.save(); ctx.clip(SIL); ctx.lineWidth = width; ctx.strokeStyle = matStyle(ctx, m); ctx.stroke(SEAM);
    ctx.lineWidth = 2; ctx.strokeStyle = "rgba(0,0,0,.25)"; ctx.translate(0, -width / 2); ctx.stroke(SEAM);
    ctx.translate(0, width); ctx.stroke(SEAM); ctx.restore();
  }
  function shading(ctx) {
    ctx.save(); ctx.clip(SIL);
    ctx.fillStyle = grain(ctx); ctx.fillRect(0, 0, W, H);
    let g = ctx.createRadialGradient(240, 190, 10, 250, 210, 300);
    g.addColorStop(0, "rgba(255,255,255,.26)"); g.addColorStop(0.5, "rgba(255,255,255,0)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.clip(HEAD);
    g = ctx.createRadialGradient(300, 270, 150, 300, 280, 270);
    g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,.42)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.restore();
    ctx.save(); ctx.clip(NECK);
    g = ctx.createLinearGradient(196, 0, 404, 0);
    g.addColorStop(0, "rgba(0,0,0,.42)"); g.addColorStop(0.33, "rgba(0,0,0,0)"); g.addColorStop(0.45, "rgba(255,255,255,.10)");
    g.addColorStop(0.62, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,.45)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    g = ctx.createLinearGradient(0, 486, 0, 560); g.addColorStop(0, "rgba(0,0,0,.32)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    [[232, 520, 228, 770], [262, 530, 260, 775], [352, 525, 358, 770]].forEach(([x1, y1, x2, y2]) => {
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.bezierCurveTo(x1 + 8, y1 + 60, x2 - 8, y2 - 70, x2, y2);
      ctx.lineWidth = 10; ctx.strokeStyle = "rgba(0,0,0,.07)"; ctx.stroke(); ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(255,255,255,.07)"; ctx.translate(-4, 0); ctx.stroke(); ctx.translate(4, 0);
    });
    ctx.restore(); ctx.restore();
  }
  function piping(ctx, m, bodyLight) {
    ctx.save(); ctx.lineWidth = 11; ctx.strokeStyle = matStyle(ctx, m); ctx.stroke(SIL);
    ctx.lineWidth = 11; ctx.strokeStyle = "rgba(0,0,0,.18)"; ctx.stroke(SIL);
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(255,255,255,.18)"; ctx.translate(-1.5, -1.5); ctx.stroke(SIL); ctx.restore();
    ctx.save(); ctx.translate(CX, 390); ctx.scale(0.952, 0.966); ctx.translate(-CX, -390); stitch(ctx, SIL, !bodyLight, 1.7); ctx.restore();
  }
  function tartan(cols) {
    const s = 150, c = makeCanvas(s, s), x = c.getContext("2d");
    x.fillStyle = cols[0].hex; x.fillRect(0, 0, s, s);
    const sett = [[0, 36, cols[1], 0.8], [50, 8, cols[2], 0.9], [78, 22, cols[1], 0.8], [118, 4, cols[3], 0.95], [128, 4, cols[2], 0.9]];
    sett.forEach(([p, w, m, a]) => { x.globalAlpha = a * 0.75; x.fillStyle = m.hex; x.fillRect(0, p, s, w); });
    sett.forEach(([p, w, m, a]) => { x.globalAlpha = a * 0.6; x.fillStyle = m.hex; x.fillRect(p, 0, w, s); });
    x.globalAlpha = 0.1; x.strokeStyle = "#000"; x.lineWidth = 1;
    for (let i = -s; i < s; i += 4) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + s, s); x.stroke(); }
    return c;
  }
  function houndstooth(a, b) {
    const u = 4, s = 8 * u, c = makeCanvas(s, s), x = c.getContext("2d");
    x.fillStyle = b.hex; x.fillRect(0, 0, s, s); x.fillStyle = a.hex; x.fillRect(0, 0, 4 * u, 4 * u);
    x.beginPath(); x.moveTo(4 * u, 4 * u); x.lineTo(8 * u, 0); x.lineTo(8 * u, 2 * u); x.lineTo(6 * u, 4 * u); x.closePath(); x.fill();
    x.beginPath(); x.moveTo(0, 8 * u); x.lineTo(4 * u, 4 * u); x.lineTo(4 * u, 6 * u); x.lineTo(2 * u, 8 * u); x.closePath(); x.fill();
    x.beginPath(); x.moveTo(4 * u, 4 * u); x.lineTo(6 * u, 4 * u); x.lineTo(4 * u, 6 * u); x.closePath(); x.fill();
    return c;
  }

  /* ----- logo drawing (embroidery look) ----- */
  /* logo colours: a colour map [{from, to}] (hex) moves each of the logo's own colours to a new one.
     The session map applies everywhere; a design can carry its own map (e.g. logo in the leather colour). */
  let ACTIVE = null;
  let PATCHBG = null;   // this design's fill behind the logo {fill, gap in inches} while it is drawn
  let STROKE = null, PPI = 60;   // this design's logo outline {color, width in inches} while it is drawn   // {canvas, map} while one design is being drawn
  const recolorCache = new Map();
  function recolor(map) {
    if (!LOGO.canvas || !map || !map.length) return LOGO.canvas;
    const key = LOGO.ver + "|" + map.map((m) => m.from + ">" + m.to).join(",");
    if (recolorCache.has(key)) return recolorCache.get(key);
    const pal = (LOGO.palette || []).map((c) => c.rgb);
    // each map entry moves the palette colour nearest to its "from"
    const delta = pal.map(() => [0, 0, 0]);
    map.forEach((m) => {
      const f = hexToRgb(m.from), t = hexToRgb(m.to); let b = -1, bd = 1e9;
      pal.forEach((q, k) => { const d = dE(q, f); if (d < bd) { bd = d; b = k; } });
      if (b >= 0 && bd < 30) delta[b] = [t[0] - pal[b][0], t[1] - pal[b][1], t[2] - pal[b][2]];
    });
    const src = LOGO.canvas, c = makeCanvas(src.width, src.height), x = c.getContext("2d");
    x.drawImage(src, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height), p = d.data, K = pal.length, s2 = 2 * 26 * 26;
    for (let i = 0; i < p.length; i += 4) {
      if (!p[i + 3]) continue;
      let ws = 0, dr = 0, dg = 0, db = 0;
      for (let k = 0; k < K; k++) {   // soft assignment keeps the anti-aliased edges between two colours clean
        const q = pal[k], a = p[i] - q[0], b = p[i + 1] - q[1], cc = p[i + 2] - q[2], w = Math.exp(-(a * a + b * b + cc * cc) / s2) + 1e-9;
        ws += w; dr += w * delta[k][0]; dg += w * delta[k][1]; db += w * delta[k][2];
      }
      p[i] += dr / ws; p[i + 1] += dg / ws; p[i + 2] += db / ws;
    }
    x.putImageData(d, 0, 0);
    recolorCache.set(key, c);
    if (recolorCache.size > (LOW_MEM ? 6 : 24)) recolorCache.delete(recolorCache.keys().next().value);
    return c;
  }
  const mergeMaps = (base, own) => {
    const out = (base || []).filter((m) => !(own || []).some((o) => dE(hexToRgb(o.from), hexToRgb(m.from)) < 30));
    return [...out, ...(own || [])];
  };
  const art = () => (ACTIVE ? ACTIVE.canvas : recolor(LOGO.map));
  function logoLayer(w, h, tint) {
    const c = makeCanvas(w, h), x = c.getContext("2d");
    x.imageSmoothingQuality = "high"; x.drawImage(art(), 0, 0, w, h);
    if (tint) { x.globalCompositeOperation = "source-in"; x.fillStyle = tint; x.fillRect(0, 0, w, h); }
    return c;   // plain colours: the old diagonal thread texture read as stripes
  }
  /** The logo with an outline of the given colour and width (px) around it; returns {img, pad}.
      The outline hugs every edge of the logo at the same distance (a true offset, like a cut leather backing):
      gaps between letters and parts stay open unless they're narrower than twice the outline. */
  function stroked(img, color, wpx) {
    const pad = Math.ceil(wpx) + 2, W = img.width + pad * 2, H = img.height + pad * 2;
    const c = makeCanvas(W, H), x = c.getContext("2d");
    x.drawImage(img, pad, pad);
    const d = x.getImageData(0, 0, W, H), p = d.data;
    const dist = edt(p, W, H), rgb = hexToRgb(color);
    for (let k = 0; k < W * H; k++) {
      const a = Math.max(0, Math.min(1, wpx + 0.5 - dist[k]));   // soft 1px edge on the outline
      p[k * 4] = rgb[0]; p[k * 4 + 1] = rgb[1]; p[k * 4 + 2] = rgb[2]; p[k * 4 + 3] = Math.round(a * 255);
    }
    x.putImageData(d, 0, 0);
    x.drawImage(img, pad, pad);
    return { img: c, pad };
  }
  /** Exact distance (px) from each pixel to the nearest solid pixel of the logo (alpha > 127). */
  function edt(p, W, H) {
    const INF = 1e12, f = new Float64Array(Math.max(W, H)), g = new Float64Array(W * H);
    const v = new Int32Array(Math.max(W, H)), z = new Float64Array(Math.max(W, H) + 1), out = new Float64Array(Math.max(W, H));
    const pass = (n) => {   // 1D squared distance transform of f[0..n) into out (Felzenszwalb and Huttenlocher)
      let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
      for (let q = 1; q < n; q++) {
        let s0 = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
        while (s0 <= z[k]) { k--; s0 = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
        k++; v[k] = q; z[k] = s0; z[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; const dq = q - v[k]; out[q] = dq * dq + f[v[k]]; }
    };
    for (let xx = 0; xx < W; xx++) {
      for (let yy = 0; yy < H; yy++) f[yy] = p[(yy * W + xx) * 4 + 3] > 127 ? 0 : INF;
      pass(H); for (let yy = 0; yy < H; yy++) g[yy * W + xx] = out[yy];
    }
    const dist = new Float32Array(W * H);
    for (let yy = 0; yy < H; yy++) {
      for (let xx = 0; xx < W; xx++) f[xx] = g[yy * W + xx];
      pass(W); for (let xx = 0; xx < W; xx++) dist[yy * W + xx] = Math.sqrt(out[xx]);
    }
    return dist;
  }
  function silhouetteOf(img, color) {
    const c = makeCanvas(img.width, img.height), x = c.getContext("2d");
    x.drawImage(img, 0, 0); x.globalCompositeOperation = "source-in"; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
    return c;
  }
  function bestContrast(ground) {
    const pool = [...CUR.mats, WHITE, BLACK];
    return pool.reduce((b, m) => (dE(m.rgb, ground.rgb) > dE(b.rgb, ground.rgb) ? m : b), pool[0]);
  }
  /* Zigzag Logo: a big tonal zigzag stitched over the edge of every shape of the logo, 90% on the shape and 10% off
     it, each shape in a shade of its own thread colour. Specks (a ® or TM) get none. */
  // closed outlines of a mask (marching squares), smoothed, in the mask's own pixels
  function maskLoops(M, W, H) {
    const hid = (X, y) => (y * W + X) * 2, vid = (X, y) => (y * W + X) * 2 + 1;
    const adj = new Map(), add = (a, b) => { (adj.get(a) || adj.set(a, []).get(a)).push(b); (adj.get(b) || adj.set(b, []).get(b)).push(a); };
    const TB = { 1: [["L", "B"]], 2: [["B", "R"]], 3: [["L", "R"]], 4: [["T", "R"]], 5: [["L", "T"], ["B", "R"]], 6: [["T", "B"]], 7: [["L", "T"]], 8: [["L", "T"]], 9: [["T", "B"]], 10: [["T", "R"], ["L", "B"]], 11: [["T", "R"]], 12: [["L", "R"]], 13: [["B", "R"]], 14: [["L", "B"]] };
    for (let y = 0; y < H - 1; y++) for (let X = 0; X < W - 1; X++) {
      const k = M[y * W + X] * 8 + M[y * W + X + 1] * 4 + M[(y + 1) * W + X + 1] * 2 + M[(y + 1) * W + X]; if (!k || k === 15) continue;
      const e = { T: hid(X, y), B: hid(X, y + 1), L: vid(X, y), R: vid(X + 1, y) };
      TB[k].forEach(([a, b]) => add(e[a], e[b]));
    }
    const pt = (id) => { const q = id >> 1, X = q % W, y = (q - X) / W; return id & 1 ? [X, y + 0.5] : [X + 0.5, y]; };
    const seen = new Set(), loops = [];
    for (const start of adj.keys()) {
      if (seen.has(start)) continue;
      const L = []; let prev = -1, cur = start;
      while (cur !== undefined && !seen.has(cur)) { seen.add(cur); L.push(pt(cur)); const n = adj.get(cur); const nx = n[0] !== prev ? n[0] : n[1]; prev = cur; cur = nx; }
      if (L.length < 8) continue;
      let P = L;
      for (let it = 0; it < 4; it++) P = P.map((p, i) => { const a = P[(i - 1 + P.length) % P.length], b = P[(i + 1) % P.length]; return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4]; });
      let area = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; area += a[0] * b[1] - b[0] * a[1]; }
      loops.push({ pts: P, area: Math.abs(area / 2) });
    }
    return loops;
  }
  // the logo's thread colours and the outlines of each, in the logo's own box (w x h, centred on 0,0); cached
  const zigCache = new Map();
  function logoShapes(img, w, h, key) {
    const hit = zigCache.get(key); if (hit && hit[0] === LOGO.canvas) return hit[1];
    const f = Math.min(1, 560 / Math.max(w, h)), pad = 2, W = Math.ceil(w * f) + 2 * pad, H = Math.ceil(h * f) + 2 * pad;
    const c = makeCanvas(W, H), x = c.getContext("2d"); x.drawImage(img, pad, pad, w * f, h * f);
    const d = x.getImageData(0, 0, W, H).data; freeCanvas(c);
    // the thread colours: the commonest colours, each clearly different from the ones before it
    const buckets = new Map(); let solid = 0;
    for (let i = 0; i < W * H; i++) { if (d[i * 4 + 3] < 200) continue; solid++;
      const k = ((d[i * 4] >> 4) << 8) | ((d[i * 4 + 1] >> 4) << 4) | (d[i * 4 + 2] >> 4); const b = buckets.get(k) || [0, 0, 0, 0];
      b[0]++; b[1] += d[i * 4]; b[2] += d[i * 4 + 1]; b[3] += d[i * 4 + 2]; buckets.set(k, b); }
    const cols = [];
    [...buckets.values()].sort((a, b) => b[0] - a[0]).forEach((b) => {
      if (cols.length >= 6 || b[0] < solid * 0.02) return;
      const rgb = [b[1] / b[0], b[2] / b[0], b[3] / b[0]];
      if (cols.every((q) => Math.hypot(q[0] - rgb[0], q[1] - rgb[1], q[2] - rgb[2]) > 60)) cols.push(rgb);
    });
    const own = new Int8Array(W * H).fill(-1);
    for (let i = 0; i < W * H; i++) { if (d[i * 4 + 3] < 110) continue; let best = 0, bd = 1e9;
      cols.forEach((q, j) => { const dd = (q[0] - d[i * 4]) ** 2 + (q[1] - d[i * 4 + 1]) ** 2 + (q[2] - d[i * 4 + 2]) ** 2; if (dd < bd) { bd = dd; best = j; } });
      if (bd < 75 * 75) own[i] = best; }   // a soft edge pixel (thread blended with the ground) belongs to no shape
    const shapes = cols.map((rgb, j) => {
      const M = new Uint8Array(W * H); let n = 0; for (let i = 0; i < W * H; i++) if (own[i] === j) { M[i] = 1; n++; }
      const loops = maskLoops(M, W, H).map(({ pts, area }) => ({ area: area / (f * f), pts: pts.map(([X, y]) => [(X - pad) / f - w / 2, (y - pad) / f - h / 2]) }));
      const inside = (X, y) => { const px = Math.round((X + w / 2) * f + pad), py = Math.round((y + h / 2) * f + pad); return px >= 0 && py >= 0 && px < W && py < H && M[py * W + px] === 1; };
      return { rgb, n, loops, inside };
    }).sort((a, b) => b.n - a.n);
    zigCache.set(key, [LOGO.canvas, shapes]); if (zigCache.size > 12) zigCache.delete(zigCache.keys().next().value);
    return shapes;
  }
  // tonal = the same thread colour as the shape it sews over, only a hair darker (or lighter on a very dark thread),
  // keeping its own hue: no mixing toward white or grey, so it never reads as a contrast stitch (Dec 16)
  const tonal = ([r, g, b]) => { const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const k = l > 0.18 ? 0.88 : 1.22, c = (v) => Math.max(0, Math.min(255, Math.round(v * k + (k > 1 ? 4 : 0))));
    return `rgb(${c(r)},${c(g)},${c(b)})`; };
  function drawZigzag(ctx, img, w, h, Z, ppi, key) {
    const amp = Z.size * ppi, step = Math.max(2, Z.step * ppi), on = Math.max(0, Math.min(1, Z.on == null ? 0.9 : Z.on));
    const shapes = logoShapes(img, w, h, key);
    ctx.save(); ctx.lineWidth = Math.max(1, Z.width * ppi); ctx.lineJoin = "miter"; ctx.miterLimit = 8;
    const lw = ctx.lineWidth;
    shapes.forEach((S) => {
      const thread = Z.color || tonal(S.rgb), shadow = threadShadow(S.rgb);
      S.loops.forEach(({ pts, area }) => {
        if (area < Math.PI * (amp * 0.8) ** 2 || area < w * h * 0.004) return;   // a ® or a speck: no zigzag
        const cum = [0]; for (let i = 1; i <= pts.length; i++) { const a = pts[i - 1], b = pts[i % pts.length]; cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
        const per = cum[pts.length], n = Math.max(6, 2 * Math.round(per / step));
        let j = 0; const at = (s) => { while (j < pts.length - 1 && cum[j + 1] < s) j++; const a = pts[j], b = pts[(j + 1) % pts.length], t = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
        const P = Array.from({ length: n }, (_, i) => at((i * per) / n));
        const N = P.map((p, i) => { const a = P[(i - 1 + n) % n], b = P[(i + 1) % n]; const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1; return [-ty / l, tx / l]; });
        // which way is out: the whole outline votes (one point can sit right on a corner), so it never flips part way
        const e = Math.max(1, amp * 0.25); let vote = 0;
        P.forEach((p, i) => { vote += (S.inside(p[0] - N[i][0] * e, p[1] - N[i][1] * e) ? 1 : 0) - (S.inside(p[0] + N[i][0] * e, p[1] + N[i][1] * e) ? 1 : 0); });
        const sg = vote >= 0 ? 1 : -1;
        ctx.beginPath();
        P.forEach((p, i) => {
          const nx = N[i][0] * sg, ny = N[i][1] * sg;   // pointing out of the shape
          const o = i % 2 ? (1 - on) * amp : -on * amp;   // in by 90% of the zig, out by 10%
          if (i) ctx.lineTo(p[0] + nx * o, p[1] + ny * o); else ctx.moveTo(p[0] + nx * o, p[1] + ny * o);
        });
        ctx.closePath();
        // a soft shadow just under the stitch shows the raised thread; the stitch itself stays tonal
        ctx.save(); ctx.translate(ppi * 0.004, ppi * 0.008); ctx.strokeStyle = shadow; ctx.lineWidth = lw * 1.5; ctx.stroke(); ctx.restore();
        ctx.strokeStyle = thread; ctx.lineWidth = lw; ctx.stroke();
      });
    });
    ctx.restore();
  }
  /* Fill behind the logo: everything inside the logo's outline is filled in behind it, in one colour. Gaps in the
     outline up to `gap` wide are bridged first, so an outline that doesn't quite close still gets filled; nothing
     reaches past the logo's own edge. Cached per logo, size and setting. */
  const patchCache = new Map();
  function patchBacking(img, w, h, B, ppi) {
    const gap = Math.max(0, (B.gap == null ? 0.15 : B.gap) * ppi), m = gap + 2;
    const key = [Math.round(w), Math.round(h), Math.round(gap * 10), B.fill].join(":");
    const hit = patchCache.get(key); if (hit && hit[0] === img) return hit[1];
    const f = Math.min(1, 700 / Math.max(w + 2 * m, h + 2 * m)), W = Math.ceil((w + 2 * m) * f), H = Math.ceil((h + 2 * m) * f);
    const c = makeCanvas(W, H), x = c.getContext("2d"); x.drawImage(img, m * f, m * f, w * f, h * f);
    const d = x.getImageData(0, 0, W, H).data, R2 = Math.SQRT2, g = gap * f;
    const chamfer = (D) => {
      for (let y = 0; y < H; y++) for (let X = 0; X < W; X++) { const i = y * W + X; let v = D[i];
        if (X > 0) v = Math.min(v, D[i - 1] + 1); if (y > 0) { v = Math.min(v, D[i - W] + 1); if (X > 0) v = Math.min(v, D[i - W - 1] + R2); if (X < W - 1) v = Math.min(v, D[i - W + 1] + R2); } D[i] = v; }
      for (let y = H - 1; y >= 0; y--) for (let X = W - 1; X >= 0; X--) { const i = y * W + X; let v = D[i];
        if (X < W - 1) v = Math.min(v, D[i + 1] + 1); if (y < H - 1) { v = Math.min(v, D[i + W] + 1); if (X < W - 1) v = Math.min(v, D[i + W + 1] + R2); if (X > 0) v = Math.min(v, D[i + W - 1] + R2); } D[i] = v; }
    };
    // the logo grown by half the gap (so gaps that size close), then whatever the outside can't reach is inside
    const D = new Float32Array(W * H); for (let i = 0; i < W * H; i++) D[i] = d[i * 4 + 3] > 60 ? 0 : 1e9; chamfer(D);
    const grown = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) grown[i] = D[i] <= g / 2 ? 1 : 0;
    const out = new Uint8Array(W * H), st = [];
    for (let X = 0; X < W; X++) { st.push(X, (H - 1) * W + X); } for (let y = 0; y < H; y++) { st.push(y * W, y * W + W - 1); }
    while (st.length) { const i = st.pop(); if (out[i] || grown[i]) continue; out[i] = 1; const X = i % W;
      if (X > 0) st.push(i - 1); if (X < W - 1) st.push(i + 1); if (i >= W) st.push(i - W); if (i < W * (H - 1)) st.push(i + W); }
    // shrink back by the same amount, so the fill stops at the logo's own outline
    const E = new Float32Array(W * H); for (let i = 0; i < W * H; i++) E[i] = out[i] ? 0 : 1e9; chamfer(E);
    const v = parseInt(String(B.fill || "#ffffff").replace("#", "").padEnd(6, "0").slice(0, 6), 16), fr = (v >> 16) & 255, fg = (v >> 8) & 255, fb = v & 255;
    const id = x.createImageData(W, H), o = id.data;
    for (let i = 0; i < W * H; i++) {
      // also under the logo itself, so fill and outline join with no seam between them
      const a = Math.max(0, Math.min(1, E[i] - g / 2 + 0.5), d[i * 4 + 3] / 255); if (!a) continue;
      o[i * 4] = fr; o[i * 4 + 1] = fg; o[i * 4 + 2] = fb; o[i * 4 + 3] = Math.round(255 * a);
    }
    x.clearRect(0, 0, W, H); x.putImageData(id, 0, 0);
    const res = { img: c, pad: m };
    patchCache.set(key, [img, res]); if (patchCache.size > 16) patchCache.delete(patchCache.keys().next().value);
    return res;
  }
  function drawLogo(ctx, cx, cy, maxW, maxH, ground, opts) {
    if (!LOGO.canvas) return;
    const r = Math.min(maxW / LOGO.canvas.width, maxH / LOGO.canvas.height), w = LOGO.canvas.width * r, h = LOGO.canvas.height * r;
    const tint = opts.tint || null;
    const img = logoLayer(w, h, tint);
    // opts.rot (degrees) turns the logo upright on panels that sit rotated in the flat layout
    ctx.save(); ctx.translate(cx, cy);
    if (opts.m) ctx.transform(opts.m[0], opts.m[1], opts.m[2], opts.m[3], 0, 0);   // undoes the 3D model's local stretch at this spot
    if (opts.rot) ctx.rotate((opts.rot * Math.PI) / 180);
    const x = -w / 2, y = -h / 2;
    // no automatic outline: a logo only gets a stroke when one is set for that design in Edit (Logo outline)
    let draw = img, dx = x, dy = y;
    if (STROKE && STROKE.width > 0) { const k = stroked(img, STROKE.color, STROKE.width * PPI); draw = k.img; dx = x - k.pad; dy = y - k.pad; }
    if (PATCHBG && !opts.noPatch) {   // fill and logo become one piece first, so the only shadow is round the outside
      const b = patchBacking(img, w, h, PATCHBG, PPI), p = Math.max(b.pad, x - dx), c = makeCanvas(Math.ceil(w + 2 * p), Math.ceil(h + 2 * p)), q = c.getContext("2d");
      q.drawImage(b.img, p - b.pad, p - b.pad, w + 2 * b.pad, h + 2 * b.pad); q.drawImage(draw, p + dx - x, p + dy - y);
      draw = c; dx = x - p; dy = y - p;
    }
    if (!opts.flat) { ctx.shadowColor = "rgba(0,0,0,.5)"; ctx.shadowBlur = pxk(3); ctx.shadowOffsetX = pxk(1.2); ctx.shadowOffsetY = pxk(2.2); }
    ctx.drawImage(draw, dx, dy);
    if (opts.zigzag) { ctx.shadowColor = "transparent"; drawZigzag(ctx, img, w, h, opts.zigzag, PPI, [Math.round(w), Math.round(h), tint ? tint.hex || tint : ""].join(":")); }
    ctx.restore();
  }
  // logo pattern (Atlanta Athletic Club / Wade Hampton style): along each row the logo alternates
  // 180°, 0°, 180°, 0°; every other row is shifted by half the spacing; size and spacing in inches, set per design in Edit
  // a filled badge/crest printed in one colour turns into a blob; line marks (monograms) read fine
  function logoFill() {
    const c = LOGO.canvas; if (!c) return 0;
    if (LOGO._fill && LOGO._fill[0] === c) return LOGO._fill[1];
    const s = Math.min(1, 120 / Math.max(c.width, c.height)), k = makeCanvas(Math.max(1, c.width * s), Math.max(1, c.height * s)), x = k.getContext("2d");
    x.drawImage(c, 0, 0, k.width, k.height); const d = x.getImageData(0, 0, k.width, k.height).data;
    let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++;
    const f = n / (k.width * k.height); LOGO._fill = [c, f]; return f;
  }
  // where a loosened pattern's mark sits: -1..1 across, down and turned, stepped so neighbours always differ
  const looseAt = (i, j, seed) => { const n = i * 5 + j * 3 + seed * 11 + 1000, f = (q, o) => ((((n * q + o) % 1) + 1) % 1) * 2 - 1; return [f(0.618034, 0.15), f(0.754878, 0.4), f(0.56984, 0.7)]; };
  const patternOrig = (P) => P.orig !== false;
  function drawLogoPattern(ctx, T, P, ppi) {
    const lc = LOGO.canvas, lw = P.size * ((T.pattern && T.pattern.scale) || 1) * ppi, lh = (lw * lc.height) / lc.width;   // scale: a small product's marks
    if (P.emboss) return drawMonogram(ctx, T, P, ppi, ...monoSize(P, ppi));
    let img = logoLayer(lw, lh, patternOrig(P) ? null : P.ink);
    if (STROKE && STROKE.width > 0) img = stroked(img, STROKE.color, STROKE.width * ppi).img;
    const cw = lw + P.gapX * ppi, ch = lh + P.gapY * ppi;
    const ax = T.logo ? T.logo.x + T.logo.w / 2 : T.w / 2, ay = (T.logo ? T.logo.y + T.logo.h / 2 : T.h / 2) + ((T.pattern && T.pattern.shiftY) || 0) * ppi;   // shiftY (in): the grid moved up (-) or down
    const pc = makeCanvas(T.w, T.h), x = pc.getContext("2d"), R = Math.hypot(T.w, T.h);
    x.translate(ax, ay); if (T.logo && T.logo.rot) x.rotate((T.logo.rot * Math.PI) / 180);
    const nr = Math.ceil(R / ch) + 1, nc = Math.ceil(R / cw) + 1;
    // whole marks only (valuables pouch): a mark the pattern's top or bottom edge would cut is left off; the
    // side seams can still cut one, like printed fabric
    let inside = null;
    if (T.pattern && T.pattern.whole) {
      const mc = makeCanvas(T.w, T.h), mx = mc.getContext("2d"); mx.drawImage(T.patternImgs.marks || (P.front ? T.patternImgs.front : T.patternImgs.all), 0, 0, T.w, T.h);
      const md = mx.getImageData(0, 0, T.w, T.h).data; freeCanvas(mc);
      const at = (px, py) => { const xi = Math.max(0, Math.min(T.w - 1, Math.round(px))), yi = Math.round(py); return yi >= 0 && yi < T.h && md[(yi * T.w + xi) * 4 + 3] > 128; };
      inside = (m) => at(m.e, m.f - lh / 2) && at(m.e, m.f + lh / 2);
    }
    for (let j = -nr; j <= nr; j++) {
      const off = (j & 1) * cw / 2;
      for (let i = -nc; i <= nc; i++) {
        x.save(); x.translate(i * cw + off, j * ch);
        if (P.loose > 0) {   // off the grid: nudged within its own space, and tilted a little
          const [a, b, t] = looseAt(i, j, P.seed || 0), k = Math.min(1, P.loose);
          const row = looseAt(0, j, (P.seed || 0) + 3)[0];   // a whole row drifts together, so marks side by side never run into each other
          x.translate(k * (row * cw * 0.24 + a * P.gapX * 0.14 * ppi), b * k * P.gapY * 0.42 * ppi); x.rotate((t * k * 20 * Math.PI) / 180);
        }
        if (inside && !inside(x.getTransform())) { x.restore(); continue; }
        if (P.flip && !(T.pattern && T.pattern.upright) && !(i & 1)) x.rotate(Math.PI);   // 180, 0, 180, 0 along each row (upright: every mark right way up)
        x.drawImage(img, -lw / 2, -lh / 2); x.restore();
      }
    }
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = "destination-in";
    x.drawImage(T.patternImgs.marks || (P.front ? T.patternImgs.front : T.patternImgs.all), 0, 0);
    ctx.drawImage(pc, 0, 0);
  }
  // Monogram mark: the logo as ONE colour that still reads. Each pixel is sorted into its logo colour; the
  // main colour is the ink, smaller pieces sitting inside it (a flag on a mountain, a pole) are knocked out so
  // they show as cut-outs, and pieces on the outside keep their ink with a thin gap between colours. Built
  // large and edge-smoothed so it prints clean, not grainy.
  const STOCK_ON = false;   // Argyle / Houndstooth / Racing Stripes drafts: passed on
  const MONOGRAM_ON = false;   // tonal print parked until the logo conversion is good enough
  const TARTAN_ON = false;   // plaid: hidden for now
  const COLORBLOCK_ON = true;
  let MARK = null;
  function toneMark() {
    const src = LOGO.canvas; if (!src) return null;
    const key = LOGO.ver + "|" + src.width + "x" + src.height;
    if (MARK && MARK.key === key) return MARK.canvas;
    const sm0 = Math.max(src.width, src.height), sc = Math.min(2400, Math.max(1600, sm0)) / sm0, W = Math.round(src.width * sc), H = Math.round(src.height * sc);
    const c = makeCanvas(W, H), x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(src, 0, 0, W, H);
    const px = x.getImageData(0, 0, W, H).data, N = W * H, pal = (LOGO.palette || []).map((q) => q.rgb);
    let lab = new Int16Array(N);
    for (let i = 0; i < N; i++) {
      if (px[i * 4 + 3] < 128) { lab[i] = -1; continue; }
      const r = [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]]; let b = 0, bd = 1e9;
      pal.forEach((q, k) => { const d = dE(q, r); if (d < bd) { bd = d; b = k; } });
      lab[i] = pal.length ? b : 0;
    }
    for (let pass = 0; pass < 2; pass++) {   // clean the blended edge pixels: each takes its neighbourhood's colour
      const o = new Int16Array(lab);
      for (let y = 1; y < H - 1; y++) for (let xx = 1; xx < W - 1; xx++) {
        const i = y * W + xx; if (lab[i] < 0) continue;
        const cnt = new Map();
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xq = xx + dx; if (yy < 0 || yy >= H || xq < 0 || xq >= W) continue; const v = lab[yy * W + xq]; if (v >= 0) cnt.set(v, (cnt.get(v) || 0) + 1); }
        let best = lab[i], bc = 0; cnt.forEach((n, v) => { if (n > bc) { bc = n; best = v; } }); o[i] = best;
      }
      lab = o;
    }
    const area = new Map(); for (let i = 0; i < N; i++) if (lab[i] >= 0) area.set(lab[i], (area.get(lab[i]) || 0) + 1);
    let dom = -1, da = 0; area.forEach((n, v) => { if (n > da) { da = n; dom = v; } });
    const total = [...area.values()].reduce((a, b) => a + b, 0);
    // open space: clear areas of the logo after its shape is "closed", so thin clear gaps (a white halo round
    // a flag and down its pole) don't count as open, while real space (inside a wreath) still does
    const closed = (() => {
      const r = Math.max(3, Math.round(Math.max(W, H) * 0.012)), m0 = makeCanvas(W, H), m0x = m0.getContext("2d"), im = m0x.createImageData(W, H);
      for (let i = 0; i < N; i++) if (lab[i] >= 0) im.data[i * 4 + 3] = 255;
      m0x.putImageData(im, 0, 0);
      const step = (cv, cut) => { const k = makeCanvas(W, H), kx = k.getContext("2d"); kx.filter = `blur(${r}px)`; kx.drawImage(cv, 0, 0); kx.filter = "none";
        const d = kx.getImageData(0, 0, W, H); for (let i = 0; i < N; i++) d.data[i * 4 + 3] = d.data[i * 4 + 3] > cut * 255 ? 255 : 0; kx.putImageData(d, 0, 0); return k; };
      const d = step(step(m0, 0.08), 0.92).getContext("2d").getImageData(0, 0, W, H).data, o = new Uint8Array(N);
      for (let i = 0; i < N; i++) o[i] = d[i * 4 + 3] > 0 || lab[i] >= 0 ? 1 : 0;
      return o;
    })();
    const stack = [];
    const R2 = Math.max(3, Math.round(Math.max(W, H) * 0.012)) + 1;
    const nearOpen = (j) => { const y = (j / W) | 0, xx = j - y * W; for (let d = 1; d <= R2; d += 2) for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d]]) { const xq = xx + dx, yy = y + dy; if (xq < 0 || yy < 0 || xq >= W || yy >= H || !closed[yy * W + xq]) return true; } return false; };
    // pieces of the other colours: knocked out if they sit inside the ink, kept (with a gap) if they reach the outside
    const comp = new Int32Array(N).fill(-1), hole = new Uint8Array(N);
    for (let i0 = 0; i0 < N; i0++) {
      if (lab[i0] < 0 || lab[i0] === dom || comp[i0] >= 0) continue;
      const L = lab[i0], mem = []; let bg = 0, other = 0; stack.push(i0); comp[i0] = i0;
      while (stack.length) {
        const i = stack.pop(); mem.push(i); const y = (i / W) | 0, xx = i - y * W;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
          const xq = xx + dx, yy = y + dy; if (xq < 0 || yy < 0 || xq >= W || yy >= H) { bg++; return; }
          const j = yy * W + xq, v = lab[j];
          if (v === L) { if (comp[j] < 0) { comp[j] = i0; stack.push(j); } } else if (v < 0 && (!closed[j] || nearOpen(j))) bg++; else other++;
        });
      }
      const tiny = mem.length < total * 0.0004;
      if (tiny) mem.forEach((i) => (lab[i] = dom));   // specks join the ink
      else if (bg < (bg + other) * 0.25) mem.forEach((i) => (hole[i] = 1));
    }
    const m = makeCanvas(W, H), mx = m.getContext("2d"), img = mx.createImageData(W, H);
    for (let i = 0; i < N; i++) if (lab[i] >= 0 && !hole[i]) { img.data[i * 4 + 3] = 255; }
    mx.putImageData(img, 0, 0);
    // a thin gap wherever two kept colours meet, so the outside pieces stay separate
    const g = Math.max(2, Math.round(Math.max(W, H) * 0.008));
    mx.globalCompositeOperation = "destination-out"; mx.fillStyle = "#000";
    for (let y = 0; y < H - 1; y++) for (let xx = 0; xx < W - 1; xx++) {
      const i = y * W + xx, a = lab[i]; if (a < 0 || hole[i]) continue;
      const r = lab[i + 1], d = lab[i + W];
      if ((r >= 0 && r !== a && !hole[i + 1]) || (d >= 0 && d !== a && !hole[i + W])) { mx.beginPath(); mx.arc(xx + 0.5, y + 0.5, g / 2, 0, Math.PI * 2); mx.fill(); }
    }
    // smooth the edges: soften, then sharpen back to a clean antialiased line (no stair-steps, no grain)
    const sm = makeCanvas(W, H), sx = sm.getContext("2d"); sx.filter = `blur(${Math.max(1, sc * 0.7).toFixed(1)}px)`; sx.drawImage(m, 0, 0); sx.filter = "none";
    const sd = sx.getImageData(0, 0, W, H), q = sd.data;
    for (let i = 0; i < N; i++) { const a = q[i * 4 + 3] / 255, t = Math.max(0, Math.min(1, (a - 0.42) / 0.16)); q[i * 4] = q[i * 4 + 1] = q[i * 4 + 2] = 255; q[i * 4 + 3] = Math.round(t * t * (3 - 2 * t) * 255); }
    // trace it into smooth vector outlines: bumps and stair-steps from a rough logo file are straightened out,
    // and the print is drawn from the outlines at full size, so edges stay sharp at any dpi
    const path = traceMark(q, W, H, Math.max(1.2, sc * 1.4));   // straighten wobbles under ~1.5 pixels of the original logo, keep every real detail
    const vc = makeCanvas(W, H), vx = vc.getContext("2d"); vx.fillStyle = "#fff"; vx.fill(path, "evenodd");
    MARK = { key, canvas: vc, path, W, H };
    return vc;
  }
  // outline the solid parts of an RGBA mask (alpha > 127) into one Path2D of smooth closed curves
  function traceMark(px, W, H, tol, dense) {   // dense: optional array, gets each outline as points about 1px apart
    const ins = (x, y) => x >= 0 && y >= 0 && x < W && y < H && px[(y * W + x) * 4 + 3] > 127;
    const next = new Map(), K = (x, y) => y * (W + 1) + x;   // directed pixel-edge, solid on its right (clockwise)
    const add = (x0, y0, x1, y1) => { const k = K(x0, y0); const l = next.get(k); if (l) l.push([x1, y1]); else next.set(k, [[x1, y1]]); };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!ins(x, y)) continue;
      if (!ins(x, y - 1)) add(x, y, x + 1, y);
      if (!ins(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!ins(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!ins(x - 1, y)) add(x, y + 1, x, y);
    }
    const loops = [];
    for (const [k0] of next) {
      while (next.has(k0) && next.get(k0).length) {
        const loop = []; let x = k0 % (W + 1), y = (k0 / (W + 1)) | 0; const sx = x, sy = y;
        do {
          loop.push([x, y]); const l = next.get(K(x, y)); if (!l || !l.length) break;
          const [nx, ny] = l.pop(); if (!l.length) next.delete(K(x, y)); x = nx; y = ny;
        } while (x !== sx || y !== sy);
        if (loop.length > 8) loops.push(loop);
      }
    }
    const rdp = (pts) => {   // keep only the points that matter (within tol of the outline)
      const n = pts.length, keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1; const st = [[0, n - 1]];
      while (st.length) {
        const [a, b] = st.pop(); const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
        let md = 0, mi = -1;
        for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L; if (d > md) { md = d; mi = i; } }
        if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
      }
      return pts.filter((_, i) => keep[i]);
    };
    const path = new Path2D();
    loops.forEach((loop) => {
      let far = 0, fd = 0; loop.forEach(([x, y], i) => { const d = (x - loop[0][0]) ** 2 + (y - loop[0][1]) ** 2; if (d > fd) { fd = d; far = i; } });
      const pts = [...rdp(loop.slice(0, far + 1)).slice(0, -1), ...rdp([...loop.slice(far), loop[0]]).slice(0, -1)];
      const n = pts.length; if (n < 3) return;
      const corner = (i) => {   // a real corner stays sharp; gentle turns are rounded
        const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
        const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]];
        const cos = (u[0] * v[0] + u[1] * v[1]) / ((Math.hypot(...u) * Math.hypot(...v)) || 1);
        return cos < 0.5;
      };
      // a smooth curve through every kept point (Catmull-Rom), straight into the real corners
      const P = (i) => pts[(i + n) % n], cn = pts.map((_, i) => corner(i));
      path.moveTo(P(0)[0], P(0)[1]);
      const dl = dense ? [] : null;
      for (let i = 0; i < n; i++) {
        const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
        const t1 = cn[i] ? [0, 0] : [(p2[0] - p0[0]) / 6, (p2[1] - p0[1]) / 6], t2 = cn[(i + 1) % n] ? [0, 0] : [(p3[0] - p1[0]) / 6, (p3[1] - p1[1]) / 6];
        const c1 = [p1[0] + t1[0], p1[1] + t1[1]], c2 = [p2[0] - t2[0], p2[1] - t2[1]];
        if (cn[i] && cn[(i + 1) % n]) path.lineTo(p2[0], p2[1]); else path.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], p2[0], p2[1]);
        if (dl) {
          const m = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1])));
          for (let j = 0; j < m; j++) { const t = j / m, u = 1 - t;
            dl.push([u * u * u * p1[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p2[0], u * u * u * p1[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p2[1]]); }
        }
      }
      path.closePath();
      if (dl && dl.length > 6) dense.push(dl);
    });
    return path;
  }
  // Monogram: the one-colour mark printed all over, tone on tone (a deeper shade of the leather), leaving clear
  // leather around the front logo, which stays in its own colours
  function monoSize(P, ppi) {   // size by area so wide and tall logos print the same weight
    const a = LOGO.canvas.width / LOGO.canvas.height, S = P.size * ppi;
    return [S * Math.min(2, Math.sqrt(a)), S / Math.max(0.5, Math.sqrt(a))];
  }
  function drawMonogram(ctx, T, P, ppi, lw, lh, k = 1) {   // k: output scale (5 = 300 dpi print file)
    const mark = toneMark(); if (!mark) return;
    const base = hexToRgb(P.emboss), kd = isLight({ rgb: base }) ? 0.84 : 0.7;
    const ink = rgbToHex(base.map((v) => Math.round(v * kd)));
    const one = makeCanvas(Math.ceil(lw * 2 * k), Math.ceil(lh * 2 * k)), ox = one.getContext("2d");   // drawn at 2x, then scaled down for clean edges
    ox.scale(one.width / MARK.W, one.height / MARK.H); ox.fillStyle = ink; ox.fill(MARK.path, "evenodd");   // drawn from the outlines: sharp at any size
    const cw = lw + P.gapX * ppi, ch = lh + P.gapY * ppi;
    const ax = T.logo ? T.logo.x + T.logo.w / 2 : T.w / 2, ay = T.logo ? T.logo.y + T.logo.h / 2 : T.h / 2;
    const clear = T.logo ? Math.max(T.logo.w, T.logo.h) * 0.5 * (P.logoScale || 2.2) + ppi * 0.35 : 0;
    const pc = makeCanvas(T.w * k, T.h * k), x = pc.getContext("2d"), R = Math.hypot(T.w, T.h);
    x.imageSmoothingQuality = "high"; x.scale(k, k);
    const nr = Math.ceil(R / ch) + 1, nc = Math.ceil(R / cw) + 1;
    for (let j = -nr; j <= nr; j++) for (let i = -nc; i <= nc; i++) {
      const px = ax + i * cw + ((j & 1) * cw) / 2, py = ay + j * ch;
      if (px < -cw || px > T.w + cw || py < -ch || py > T.h + ch) continue;
      if (clear && Math.hypot((px - ax) * 0.9, py - ay) < clear + Math.max(lw, lh) * 0.5) continue;   // room for the front logo
      x.drawImage(one, px - lw / 2, py - lh / 2, lw, lh);
    }
    x.globalCompositeOperation = "destination-in"; x.drawImage(T.patternImgs.all, 0, 0, T.w, T.h);
    ctx.drawImage(pc, 0, 0);
  }
  // Stock prints on the quilted layouts: Argyle, Houndstooth and Racing Stripes (club colours only)
  function drawStockPrint(ctx, T, S, ppi) {
    const ax = (T.quiltAxes && T.quiltAxes[0]) || T.w / 2, ay = T.logo ? T.logo.y + T.logo.h / 2 : T.h / 2;
    if (S.type === "argyle") {   // diamonds in two colours with a thin dashed overcheck through their middles
      const w = ppi * 1.25, h = ppi * 1.9;
      ctx.save(); ctx.fillStyle = matStyle(ctx, S.mats[1], ppi);
      for (let j = -2; j * h < T.h + 2 * h; j++) for (let i = -Math.ceil(ax / w) - 2; ax + i * w < T.w + 2 * w; i++) {
        const cx = ax + i * w + w / 2, cy = ay + j * h + h / 2 - Math.ceil(ay / h) * h;
        ctx.beginPath(); ctx.moveTo(cx, cy - h / 2); ctx.lineTo(cx + w / 2, cy); ctx.lineTo(cx, cy + h / 2); ctx.lineTo(cx - w / 2, cy); ctx.closePath(); ctx.fill();
      }
      ctx.strokeStyle = S.mats[2].hex; ctx.lineWidth = Math.max(1.2, ppi * 0.03); ctx.setLineDash([ppi * 0.14, ppi * 0.09]);
      const sl = h / w, L = T.w + T.h;
      for (let k = -Math.ceil(L / h) - 2; k <= Math.ceil(L / h) + 2; k++) [1, -1].forEach((sg) => {
        const y0 = ay + k * h;   // line through (ax, y0) with slope +-h/w
        ctx.beginPath(); ctx.moveTo(ax - L, y0 - sg * sl * L); ctx.lineTo(ax + L, y0 + sg * sl * L); ctx.stroke();
      });
      ctx.restore();
    } else if (S.type === "houndstooth") {   // the classic broken check, ~0.45" repeat
      const u = ppi * 0.07, P = 8;   // 8 x 8 cells per repeat, ~0.56"
      // one repeat: a solid dark block, a light block, and the diagonal teeth joining them
      const G = ["11110001", "11110010", "11110100", "11111000", "00010000", "00100000", "01000000", "10000000"].map((r) => [...r].map(Number));
      const tile = makeCanvas(Math.ceil(u * P), Math.ceil(u * P)), tx = tile.getContext("2d");
      tx.fillStyle = S.mats[1].hex;
      G.forEach((row, y) => row.forEach((v, xx) => { if (v) tx.fillRect(xx * u, y * u, u + 0.6, u + 0.6); }));
      const c = makeCanvas(T.w, T.h), x = c.getContext("2d");
      x.fillStyle = x.createPattern(tile, "repeat"); x.translate(ax % tile.width, 0); x.fillRect(-tile.width, 0, T.w + tile.width, T.h);
      ctx.save(); ctx.globalAlpha = 0.92; ctx.drawImage(c, 0, 0); ctx.restore();
    } else if (S.type === "racing") {   // two stripes down the middle of each panel, a thin pinline outside each
      const sw = ppi * 0.42, gap = ppi * 0.2, pin = Math.max(1.2, ppi * 0.035), pg = ppi * 0.08;
      (T.quiltAxes || [T.w / 2]).forEach((a) => {
        ctx.save(); ctx.fillStyle = matStyle(ctx, S.mats[1], ppi);
        [-1, 1].forEach((sg) => {
          const x0 = sg < 0 ? a - gap / 2 - sw : a + gap / 2;
          ctx.fillRect(x0, 0, sw, T.h);
          ctx.fillStyle = S.mats[2].hex; ctx.fillRect(sg < 0 ? x0 - pg - pin : x0 + sw + pg, 0, pin, T.h); ctx.fillStyle = matStyle(ctx, S.mats[1], ppi);
        });
        ctx.restore();
      });
    }
  }
  // where the photo sits on the layout: photo units are (aspect x 1); returns the transform pieces
  function paintPlace(T, P) {
    const area = P.area || T.paintArea || "front", box = T.paintBox[area], ph = photoOf(P).src, a = ph.width / ph.height;
    const rot = ((((P.rot || 0) + ((T.logo && T.logo.rot) || 0)) % 360) + 360) % 360, side = rot % 180 !== 0;
    const rw = side ? 1 : a, rh = side ? a : 1, fit = Math.max(box.w / rw, box.h / rh) * (P.zoom || 1);
    return { area, box, a, rot, fit, cx: box.x + box.w / 2 + (P.x || 0) * box.w, cy: box.y + box.h / 2 + (P.y || 0) * box.h };
  }
  // src = {img, sx, sy, sw, sh}: img shows that part of the photo (0..1 of its width / height)
  function drawPainting(ctx, T, P, src, k = 1) {
    const g = paintPlace(T, P), pc = makeCanvas(T.w * k, T.h * k), x = pc.getContext("2d");
    x.imageSmoothingQuality = "high";
    x.scale(k, k); x.translate(g.cx, g.cy); x.rotate((g.rot * Math.PI) / 180); x.scale(g.fit, g.fit); x.translate(-g.a / 2, -0.5);
    x.drawImage(src.img, src.sx * g.a, src.sy, src.sw * g.a, src.sh);
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = "destination-in";
    x.drawImage(T.paintImgs[g.area], 0, 0, T.w * k, T.h * k);
    ctx.drawImage(pc, 0, 0);
  }
  async function paintedCourse(P) {
    const PH = photoOf(P), look = P && P.look, key = JSON.stringify(look || {});
    if (PH.cache.has(key)) return PH.cache.get(key);
    const s = Math.min(1, 1400 / PH.src.width), c = makeCanvas(PH.src.width * s, PH.src.height * s), x = c.getContext("2d");
    x.imageSmoothingQuality = "high"; x.drawImage(PH.src, 0, 0, c.width, c.height);
    const job = oilPaintAsync(x.getImageData(0, 0, c.width, c.height), look, c.width / 1100).then((r) => { x.putImageData(new ImageData(r.data, r.width, r.height), 0, 0); return c; });
    PH.cache.set(key, job);
    if (PH.cache.size > 6) PH.cache.delete(PH.cache.keys().next().value);   // keep the last few looks
    return job;
  }
  async function setCourse(blob, id) {   // id: a cover's own photo; none: the setup photo
    if (id) {
      if (!blob) { PHOTOS.delete(id); return null; }
      const url = URL.createObjectURL(blob), im = await loadImg(url); URL.revokeObjectURL(url);
      if (!im) throw new Error("That file isn't a picture this browser can open.");
      const s = Math.min(1, 6000 / Math.max(im.width, im.height)), c = makeCanvas(im.width * s, im.height * s);
      c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
      PHOTOS.set(id, { src: c, w: im.width, h: im.height, cache: new Map() });
      return { width: im.width, height: im.height };
    }
    if (!blob) { COURSE.src = null; COURSE.cache.clear(); return null; }
    const url = URL.createObjectURL(blob), im = await loadImg(url); URL.revokeObjectURL(url);
    if (!im) throw new Error("That file isn't a picture this browser can open.");
    const s = Math.min(1, 6000 / Math.max(im.width, im.height)), c = makeCanvas(im.width * s, im.height * s);
    c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
    COURSE.src = c; COURSE.cache.clear(); COURSE.w = im.width; COURSE.h = im.height;
    return { width: im.width, height: im.height };
  }
  /** Print sharpness: how many of the photo's own pixels land on each inch of the painted area. */
  function paintDpi(spec) {
    const T = templates.find((t) => t.id === spec.tpl);
    const P = { ...PAINT_DEFAULT, ...(spec.paint || {}) }, PH = photoOf(P);
    if (!PH.src || !T || !T.paintBox) return null;
    const g = paintPlace(T, P);
    return Math.round((PH.h * (T.pxPerInch || 60)) / g.fit);
  }
  /** 300 dpi print file of one painted design: background colour + painting + cut lines, no logo
      (the logo is embroidered). The painting is redone at full size so the brush marks stay crisp. */
  /** Old School Number close-up: just the front panel, redrawn at full size (dpi) so the leather pieces and the
      zigzag stitching are sharp — the number, its outline layer, the stripe and the logo. */
  async function renderCloseup(spec, dpi = 200, logoScale = 2.2) {
    // a clean, flat leather swatch of the front's middle: no panel edges (the flat's panel masks are rough), just the
    // number, its outline layer, the stripe and the logo laid out exactly as on the cover
    const T = templates.find((t) => t.id === spec.tpl);
    await loadTemplateAssets(T);
    const ppi = T.pxPerInch || 60, k = dpi / ppi, B = frontBox(T);
    const L0 = numberLayout(T, { ...NUMBER_DEFAULT, ...(spec.number || {}) }, ppi);
    const x0 = T.oldSchool ? B.x0 : L0.cx - B.w * 0.4, x1 = T.oldSchool ? B.x1 : L0.cx + B.w * 0.4, y0 = T.oldSchool ? B.y0 : B.y0 + B.h * 0.06, y1 = T.oldSchool ? B.y1 : B.y1 - B.h * 0.05;
    const W = Math.round((x1 - x0) * k), H = Math.round((y1 - y0) * k);
    const all = makeCanvas(W, H); all.getContext("2d").fillRect(0, 0, W, H);
    const sx = (v) => (v - x0) * k, sy = (v) => (v - y0) * k;
    const TT = { ...T, w: W, h: H, pxPerInch: dpi, patternImgs: { front: all, all }, osMaskImg: null,
      _front: { x0: sx(B.x0), x1: sx(B.x1), y0: sy(B.y0), y1: sy(B.y1), cx: sx(B.cx), w: B.w * k, h: B.h * k },
      logo: T.logo ? { ...T.logo, x: sx(T.logo.x), y: sy(T.logo.y), w: T.logo.w * k, h: T.logo.h * k } : null };
    const r = spec.roles.map((q) => q.mat), N = { ...NUMBER_DEFAULT, ...(spec.number || {}), mats: [r[1], r[2], r[3]] };
    const own = spec.logoColors && spec.logoColors.length ? spec.logoColors : null;
    const out = makeCanvas(W, H), o = out.getContext("2d");
    o.fillStyle = matStyle(o, r[0], dpi); o.fillRect(0, 0, W, H); o.fillStyle = grain(o); o.fillRect(0, 0, W, H);
    drawNumber(o, TT, N, dpi);
    const G = numberLogoPlace(TT, N, dpi, logoScale);
    const map = own ? mergeMaps(LOGO.map, own) : null; ACTIVE = map ? { map, canvas: recolor(map) } : null; PPI = dpi;
    STROKE = spec.logoStroke && spec.logoStroke.width > 0 ? spec.logoStroke : null; PATCHBG = spec.logoPatch || null;
    try { drawLogo(o, G.x, G.y, G.w, G.h, r[0], {}); } finally { ACTIVE = null; STROKE = null; PATCHBG = null; PPI = ppi; }
    return out;
  }
  async function renderPrint(spec, dpi = 300, onStep) {
    const T = templates.find((t) => t.id === spec.tpl);
    await loadTemplateAssets(T);
    if (spec.kind === "monogram") {   // Monogram print file: leather colour + the tonal print + cut lines, no logo (embroidered)
      onStep && onStep(`Laying out the print at ${dpi} dpi…`);
      const ppi = T.pxPerInch || 60, k = dpi / ppi, body = spec.roles[0].mat.hex;
      const P = { ...PATTERN_DEFAULT, ...(spec.pattern || {}), emboss: body, logoScale: spec.logoScale || 2.2 };
      const out = makeCanvas(T.w * k, T.h * k), o = out.getContext("2d");
      o.fillStyle = "#fff"; o.fillRect(0, 0, out.width, out.height);
      const bg = makeCanvas(out.width, out.height), b = bg.getContext("2d");
      b.drawImage(T.patternImgs.all, 0, 0, out.width, out.height); b.globalCompositeOperation = "source-in"; b.fillStyle = body; b.fillRect(0, 0, out.width, out.height); o.drawImage(bg, 0, 0);
      drawMonogram(o, T, P, ppi, ...monoSize(P, ppi), k);
      if (T.frameImg) { o.imageSmoothingQuality = "high"; o.drawImage(T.frameImg, 0, 0, out.width, out.height); }
      return out;
    }
    const P = { ...PAINT_DEFAULT, ...(spec.paint || {}) }, ppi = T.pxPerInch || 60, k = dpi / ppi, g = paintPlace(T, P);
    // the part of the photo that can show: the area's box taken back into photo units
    const r = (-g.rot * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
    let u0 = 1e9, v0 = 1e9, u1 = -1e9, v1 = -1e9;
    [[g.box.x, g.box.y], [g.box.x + g.box.w, g.box.y], [g.box.x, g.box.y + g.box.h], [g.box.x + g.box.w, g.box.y + g.box.h]].forEach(([px, py]) => {
      const dx = px - g.cx, dy = py - g.cy, u = (dx * cs - dy * sn) / g.fit + g.a / 2, v = (dx * sn + dy * cs) / g.fit + 0.5;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    });
    const pad = 0.03;
    u0 = Math.max(0, u0 - pad); v0 = Math.max(0, v0 - pad); u1 = Math.min(g.a, u1 + pad); v1 = Math.min(1, v1 + pad);
    let scale = g.fit * k;   // print px per photo unit
    const cap = 10e6, area = (u1 - u0) * (v1 - v0) * scale * scale;
    if (area > cap) scale *= Math.sqrt(cap / area);   // very large panels: paint at up to 10 MP, then scale up
    const cw = Math.round((u1 - u0) * scale), ch = Math.round((v1 - v0) * scale), crop = makeCanvas(cw, ch), cx = crop.getContext("2d");
    cx.imageSmoothingQuality = "high";
    const PS = photoOf(P).src, H = PS.height;
    cx.drawImage(PS, (u0 * H), v0 * H, (u1 - u0) * H, (v1 - v0) * H, 0, 0, cw, ch);
    onStep && onStep(`Painting at ${dpi} dpi (${cw}×${ch})…`);
    const pr = await oilPaintAsync(cx.getImageData(0, 0, cw, ch), P.look, (g.a * scale) / 1100);
    cx.putImageData(new ImageData(pr.data, pr.width, pr.height), 0, 0);
    onStep && onStep("Laying out the print file…");
    const out = makeCanvas(T.w * k, T.h * k), o = out.getContext("2d");
    o.imageSmoothingQuality = "high";
    o.fillStyle = "#fff"; o.fillRect(0, 0, out.width, out.height);
    const bg = makeCanvas(out.width, out.height), b = bg.getContext("2d");   // background colour on every panel
    b.drawImage(T.paintImgs.all, 0, 0, out.width, out.height); b.globalCompositeOperation = "source-in";
    b.fillStyle = spec.roles[0].mat.hex; b.fillRect(0, 0, out.width, out.height); o.drawImage(bg, 0, 0);
    drawPainting(o, T, P, { img: crop, sx: u0 / g.a, sy: v0, sw: (u1 - u0) / g.a, sh: v1 - v0 }, k);
    if (T.frameImg) o.drawImage(T.frameImg, 0, 0, out.width, out.height);
    return out;
  }
  // Camo Text (Oakmont): the club name in tall block letters up the front, filled with camo in the club colours
  const camoCache = new Map();
  // Light Camo print: lightest = background colour, then camo 2, then camo 1
  function camoTileIn(img, colors) {   // labels 0 = ground, 1-3 = blobs -> 3 colours (1 & 3 share colour 1)
    const key = colors.join(",");
    if (camoCache.has(key)) return camoCache.get(key);
    const c = makeCanvas(img.width, img.height), x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height), p = d.data, rgb = colors.map(hexToRgb);
    for (let i = 0; i < p.length; i += 4) { const l = Math.round(p[i] / 80), k = l === 0 ? 2 : l === 1 ? 1 : 0; p[i] = rgb[k][0]; p[i + 1] = rgb[k][1]; p[i + 2] = rgb[k][2]; p[i + 3] = 255; }
    x.putImageData(d, 0, 0); camoCache.set(key, c); if (camoCache.size > 8) camoCache.delete(camoCache.keys().next().value); return c;
  }
  // set like the OAKMONT layer in the Oakmont file: NFL Bears Throwback at 81% width, gaps 12.8% of the letter height,
  // camo = that file's "Camo Top Layer" art laid over the front panel, outline round the outside of the letters
  // Flag Text: the flag inside the letters, in the word's own frame (x along the word, y across it)
  function fillLetters(x, C, rx, ry, rw, rh, ppi) {
    const pad = rh * 0.15; rx -= pad; ry -= pad; rw += 2 * pad; rh += 2 * pad;
    x.save();
    if (C.fill === "flag") {   // stars and stripes along the word: 13 stripes across the letters, blue canton at the start
      // drawn on its own canvas first: the letters are filled with one "source-in" draw
      const F = makeCanvas(Math.ceil(rw), Math.ceil(rh)), fx = F.getContext("2d"), X = x; fx.translate(-rx, -ry); x = fx;
      const red = C.flagRed || "#a43e4b", white = C.flagWhite || "#edeceb", blue = C.flagBlue || "#323e4b";
      const sy = ry + pad, sh = rh - 2 * pad, st = sh / 13;
      x.fillStyle = white; x.fillRect(rx, ry, rw, rh);
      x.fillStyle = red; for (let i = 0; i < 13; i += 2) x.fillRect(rx, sy + i * st - (i === 0 ? pad : 0), rw, st + (i === 0 ? pad : 0) + (i === 12 ? pad : 0));
      const cw = Math.min(rw * 0.42, sh * 1.25), chh = st * 7 + pad;
      x.fillStyle = blue; x.fillRect(rx, ry, cw + pad, chh);
      x.fillStyle = white; const r = st * 0.32;
      for (let j = 0; j < 5; j++) for (let i = 0; i < 6; i++) {   // rows of stars
        const px = rx + pad + (i + 0.5 + (j % 2) * 0.5) * (cw / 6.5), py = sy + (j + 0.7) * (st * 7) / 5.6;
        if (px > rx + cw + pad - r) continue;
        x.beginPath(); for (let a = 0; a < 10; a++) { const t = -Math.PI / 2 + (a * Math.PI) / 5, rr = a % 2 ? r * 0.42 : r; x.lineTo(px + Math.cos(t) * rr, py + Math.sin(t) * rr); } x.fill();
      }
      x = X; x.drawImage(F, rx, ry);
    }
    x.restore();
  }
  // Old School Number: a big athletic block number up the front (fill, a contrast outline and an outer
  // outline, like a vintage tackle-twill jersey number) with the club logo underneath
  const NUMBER_DEFAULT = NUMBER_DEFAULTS;
  const NUMBER_FOR = { Driver: ["1"], Fairway: ["3", "5"], Hybrid: ["X"], Blade: ["1"], Mallet: ["1"], "Mid Mallet": ["1"], "Center Shaft Mallet": ["1"], "DF3 Mallet": ["1"],
    "Zipper Pouch": ["1"], Barrel: ["1"], "Barrel Fairway": ["3"], "Alignment Stick Cover": ["1"], "Valuables Pouch": ["1"], "Wine Tote": ["1"] };   // the numbers each product gets by default
  const INITIAL_FOR = { "Zipper Pouch": 1, "Valuables Pouch": 1 };
  function clubInitial() {   // "The Cherokee Town & Country Club" → C
    const w = String(CLUB_NAME || "").replace(/^\s*the\s+/i, "").match(/[A-Za-z]/);
    return w ? w[0].toUpperCase() : "";
  }
  // the outline's real extent in glyph units (the Old English shapes don't all fill the 0..1000 box), cached per text
  const GLYPH_BOX = {};
  function glyphBox(text, shapeAt, gw) {
    if (GLYPH_BOX[text]) return GLYPH_BOX[text];
    const k = 0.2, pad = 40, W = Math.ceil(gw * k) + pad * 2, H = Math.ceil(1000 * k) + pad * 2, c = makeCanvas(W, H), x = c.getContext("2d");
    const sh = shapeAt(k, pad, pad);
    if (sh.text) { x.font = sh.font; x.textBaseline = "alphabetic"; x.fillText(text, sh.x, sh.y); } else x.fill(sh, "evenodd");
    const d = x.getImageData(0, 0, W, H).data; let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) if (d[(y * W + xx) * 4 + 3] > 40) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const r = x1 < 0 ? { x0: 0, y0: 0, x1: gw, y1: 1000 } : { x0: (x0 - pad) / k, y0: (y0 - pad) / k, x1: (x1 + 1 - pad) / k, y1: (y1 + 1 - pad) / k };
    return (GLYPH_BOX[text] = r);
  }
  function frontBox(T) {   // where the front panel is on the flat
    if (T._front) return T._front;
    const im = T.patternImgs.front, c = makeCanvas(T.w, T.h), x = c.getContext("2d"); x.drawImage(im, 0, 0, T.w, T.h);
    const d = x.getImageData(0, 0, T.w, T.h).data; let x0 = T.w, x1 = 0, y0 = T.h, y1 = 0;
    for (let y = 0; y < T.h; y += 2) for (let xx = 0; xx < T.w; xx += 2) if (d[(y * T.w + xx) * 4 + 3] > 128) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return (T._front = { x0, x1, y0, y1, cx: (x0 + x1) / 2, w: x1 - x0, h: y1 - y0 });
  }
  function numberLayout(T, N, ppi) {
    const B = frontBox(T);
    let text = (String(N.text || "").trim() || (NUMBER_FOR[T.product] || ["1"])[0]).toUpperCase();
    // the pouches carry the club's first initial instead of a number, unless a letter/number was typed in Edit
    if (INITIAL_FOR[T.product] && text === (NUMBER_FOR[T.product] || ["1"])[0]) { const ini = clubInitial(); if (ini) text = ini; }
    // the stripe crosses the middle of the front, rising to the right; the number sits centred above it, the logo below
    const bw = ppi * 1.0, ang = (-30 * Math.PI) / 180, tn = Math.tan(-ang), half = bw / 2 / Math.cos(ang);
    // the front's centre line is where the template puts the logo (the panel's outline isn't symmetric on every
    // wood, e.g. the hybrid)
    const cx = T.logo ? T.logo.x + T.logo.w / 2 : B.cx;
    const bandY = B.y0 + B.h * 0.53, bandTop = (x) => bandY - (x - cx) * tn - half, bandBot = (x) => bandY - (x - cx) * tn + half;
    const logoW = Math.min(B.w * 0.54, ppi * 2.4), logoY = (bandBot(cx) + half * 0.6 + B.y1 - B.h * 0.06) / 2;
    const L = { B, cx, text, bw, ang, bandX: cx, bandY, bandTop, bandBot, logoX: cx, logoY, logoW,
      nh: Math.min(B.h * 0.4, ppi * 5.2) * 0.8 * (T.product === "Hybrid" ? 0.85 : 1) * (N.size || 1), maxW: B.w * 0.5 };
    const os = T.oldSchool;   // products laid out their own way (template.json), in fractions of the front box and inches
    if (os) {
      const fx = (f) => B.x0 + f * B.w, fy = (f) => B.y0 + f * B.h;
      if (os.band) {
        L.bw = ppi * (os.band.w || 1); L.ang = ((os.band.ang || 0) * Math.PI) / 180; L.bandX = fx(os.band.fx); L.bandY = fy(os.band.fy);
        const t2 = Math.tan(-L.ang), h2 = L.bw / 2 / Math.cos(L.ang);
        L.bandTop = (x) => L.bandY - (x - L.bandX) * t2 - h2; L.bandBot = (x) => L.bandY - (x - L.bandX) * t2 + h2;
      }
      if (os.num) { const [a, b, c, d] = os.num; L.numBox = { x0: fx(a), y0: fy(b), x1: fx(c), y1: fy(d) }; L.cx = (L.numBox.x0 + L.numBox.x1) / 2; }
      if (os.logo) { L.logoX = fx(os.logo.fx); L.logoY = fy(os.logo.fy); L.logoW = ppi * os.logo.w; L.logoMaxW = ppi * (os.logo.maxW || os.logo.w * 1.6); L.logoRot = os.logo.rot || 0; L.logoM = os.logo.m || null; }   // m: undoes the 3D model's stretch at the logo
      L.noNumber = !!os.noNumber; L.numRot = os.numRot || 0;
    }
    return L;
  }
  // a zigzag stitch along a closed outline (points ~1px apart, solid on the right of travel): mostly on the
  // piece, just over its edge, like the Circle Patch
  function zigzagAlong(x, loop, ppi, keep) {   // keep(px, py, nx, ny): false lifts the needle there (nothing sewn)
    const amp = ppi * 0.075, over = ppi * 0.015, per = ppi * 0.085, step = per / 2;
    const L = [0]; for (let i = 1; i <= loop.length; i++) { const a = loop[i - 1], b = loop[i % loop.length]; L.push(L[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
    const tot = L[L.length - 1], n = Math.max(8, Math.round(tot / step) & ~1);
    let k = 0, up = false; x.beginPath();
    for (let j = 0; j <= n; j++) {
      const d = (j / n) * tot; while (k < loop.length - 1 && L[k + 1] < d) k++;
      const a = loop[k], b = loop[(k + 1) % loop.length], t = (d - L[k]) / ((L[k + 1] - L[k]) || 1);
      const px = a[0] + (b[0] - a[0]) * t, py = a[1] + (b[1] - a[1]) * t;
      const wn = Math.max(3, Math.round(per * 0.7)), p0 = loop[(k - wn + loop.length * 4) % loop.length], p1 = loop[(k + wn + 1) % loop.length], dx = p1[0] - p0[0], dy = p1[1] - p0[1], dl = Math.hypot(dx, dy) || 1;   // direction over about one stitch, so the zigzag runs smooth
      const nx = -dy / dl, ny = dx / dl, off = j % 2 ? amp : -over;   // + = into the piece
      if (keep && !keep(px, py, nx, ny)) { up = true; continue; }
      if (j && !up) x.lineTo(px + nx * off, py + ny * off); else x.moveTo(px + nx * off, py + ny * off);
      up = false;
    }
  }
  // Camo: every camo shape is a leather piece zigzag-stitched on all the way round, in a thread one shade darker
  // than that shape's leather; edges along the panel's outline are left to the seam.
  function drawCamoStitches(ctx, T, mats, ppi) {
    const W = T.w, H = T.h;
    if (!T._camoSt) {
      const own = new Int8Array(W * H).fill(-1), datas = T.slotImgs.map((im) => { if (!im) return null; const c = makeCanvas(W, H), x = c.getContext("2d"); x.drawImage(im, 0, 0, W, H); return x.getImageData(0, 0, W, H).data; });
      datas.forEach((d, i) => { if (d) for (let p = 0; p < W * H; p++) if (d[p * 4 + 3] > 128) own[p] = i; });   // later slots sit on top
      const loops = datas.map((d) => { const l = []; if (d) traceMark(d, W, H, 0.7, l); return l; });
      T._camoSt = { own, loops };
    }
    const { own, loops } = T._camoSt, far = Math.max(2, ppi * 0.06), edge = Math.max(3, ppi * 0.12);
    const at = (x, y) => { const xi = Math.round(x), yi = Math.round(y); return xi < 0 || yi < 0 || xi >= W || yi >= H ? -1 : own[yi * W + xi]; };
    const lw = Math.max(1, ppi * 0.024);
    ctx.save(); ctx.lineJoin = "round"; ctx.lineCap = "round";
    loops.forEach((ls, i) => {
      const m = mats[(i + 1) % mats.length]; if (!m) return;
      if (T.design === "flag" && T.slots[i] && /star/i.test(T.slots[i].name || "")) return;   // embroidered stars: no zigzag
      const thread = tonalThread(m.rgb);
      // every shape is sewn all the way round on its own side, except along the panel's outline (that's the seam)
      const keep = (px, py, nx, ny) => { const o = at(px - nx * far, py - ny * far); if (o < 0 || o === i) return false;
        if (at(px + nx * far, py + ny * far) !== i || at(px + nx * far * 0.5, py + ny * far * 0.5) !== i) return false;   // edge hidden under a piece sewn on top (flag stripes under the canton)
        return at(px - nx * edge, py - ny * edge) >= 0 && at(px + nx * edge * 1.5, py + ny * edge * 1.5) >= 0; };
      ls.forEach((lp) => {
        zigzagAlong(ctx, lp.map(([a, b]) => [a + ppi * 0.006, b + ppi * 0.012]), ppi, keep); ctx.strokeStyle = threadShadow(m.rgb); ctx.lineWidth = lw * 1.5; ctx.stroke();
        zigzagAlong(ctx, lp, ppi, keep); ctx.strokeStyle = thread; ctx.lineWidth = lw; ctx.stroke();
      });
    });
    ctx.restore();
  }
  // a leather piece sewn on: its shape filled with the leather, a soft raised shadow, and a zigzag all round its
  // edge (holes included) in a thread one shade darker than the leather
  function leatherPiece(ctx, T, shape, mat, ppi, clip) {
    const c = makeCanvas(T.w, T.h), x = c.getContext("2d");
    x.fillStyle = matStyle(x, mat, ppi); shape(x, "fill");
    if (clip) { x.globalCompositeOperation = "destination-in"; x.drawImage(clip, 0, 0, T.w, T.h); x.globalCompositeOperation = "source-over"; }
    const d = x.getImageData(0, 0, T.w, T.h).data, loops = [];
    traceMark(d, T.w, T.h, 0.7, loops);
    const thread = tonalThread(mat.rgb);
    const lw = Math.max(1, ppi * 0.024);
    x.save(); x.lineJoin = "round"; x.lineCap = "round";
    loops.forEach((lp) => { zigzagAlong(x, lp.map(([a, b]) => [a + ppi * 0.006, b + ppi * 0.012]), ppi); x.strokeStyle = threadShadow(mat.rgb); x.lineWidth = lw * 1.5; x.stroke(); });
    loops.forEach((lp) => { zigzagAlong(x, lp, ppi); x.strokeStyle = thread; x.lineWidth = lw; x.stroke(); });
    x.restore();
    ctx.save(); ctx.shadowColor = "rgba(0,0,0,.4)"; ctx.shadowBlur = pxk(3); ctx.shadowOffsetY = pxk(1.5); ctx.drawImage(c, 0, 0); ctx.restore();
    freeCanvas(c);
  }
  // the Old School logo: under the number, or, with "Logo where the number is", in the number's own spot (no number)
  function numberLogoPlace(T, N, ppi, logoScale) {
    const L = numberLayout(T, N, ppi), s = logoScale / 2.2;
    if (!N.logoSpot || L.noNumber) {
      const k = L.noNumber ? s * (N.size || 1) : s;   // Old School Stripe (no number): its size slider is the logo's
      return { x: L.logoX, y: L.logoY, w: (L.logoMaxW || Math.min(L.B.w * 0.68, L.logoW * 1.6)) * k, h: L.logoW * k, rot: L.logoRot, m: L.logoM };
    }
    const k = (N.size || 1) * Math.min(1.25, s);   // Number size and the logo size both scale it
    if (L.numBox) {
      const nb = L.numBox, w = nb.x1 - nb.x0, h = nb.y1 - nb.y0;
      return { x: (nb.x0 + nb.x1) / 2, y: (nb.y0 + nb.y1) / 2, w: w * 0.92 * k, h: h * 0.92 * k, rot: L.numRot || 0, m: null };
    }
    const top = L.B.y0 + L.B.h * 0.1 + ppi * 0.2;   // the same room the number had: clear of the top, above the stripe
    const bottom = N.band !== false ? L.bandTop(L.cx + L.maxW / 2) - ppi * 0.3 : L.B.y0 + L.B.h * 0.55;
    return { x: L.cx, y: (top + bottom) / 2, w: L.maxW * k, h: Math.max(ppi, bottom - top) * 0.92 * k, rot: L.logoRot, m: L.logoM };
  }
  function drawNumber(ctx, T, N, ppi) {
    const L = numberLayout(T, N, ppi), [numMat, outMat, bandMat] = N.mats, front = T.osMaskImg || T.patternImgs.front;
    if (N.band !== false) {   // the stripe: a leather strip across the front only, zigzag-stitched on
      const R = T.w + T.h;
      leatherPiece(ctx, T, (x) => { x.save(); x.translate(L.bandX, L.bandY); x.rotate(L.ang); x.fillRect(-R, -L.bw / 2, 2 * R, L.bw); x.restore(); }, bandMat, ppi, front);
    }
    if (L.noNumber || N.logoSpot) return;   // alignment stick, or the logo in the number's place: just the stripe
    // the number's shape: Old English digits and letters from their outlines (anything else falls back to the vintage serif)
    const o = N.outline == null ? 0.18 * ppi : N.outline * ppi;   // the bigger leather layer under the number
    const oe = (N.font || "oldenglish") === "oldenglish" && OE_DIGITS && [...L.text].every((ch) => ch === " " || OE_DIGITS[ch]);
    let gw, shapeAt;
    if (oe) {
      const gap = 70, gl = [...L.text].map((ch) => (ch === " " ? { w: 230, d: "" } : OE_DIGITS[ch])); gw = gl.reduce((a, g) => a + g.w, 0) + gap * (gl.length - 1);
      shapeAt = (k, x0, y0) => { const p = new Path2D(); let xx = x0; gl.forEach((g) => { p.addPath(new Path2D(g.d), new DOMMatrix([k, 0, 0, k, xx, y0])); xx += (g.w + gap) * k; }); return p; };
    } else {
      const fam = (NUMBER_FONTS.find((f) => f[0] === N.font && f[2]) || NUMBER_FONTS.find((f) => f[2]))[2];
      const m = makeCanvas(1, 1).getContext("2d"); m.font = `1000px ${fam}`; const mt = m.measureText(L.text);
      const asc = mt.actualBoundingBoxAscent || 700, desc = mt.actualBoundingBoxDescent || 0, sc = 1000 / (asc + desc); gw = (mt.width || 600) * sc;
      shapeAt = (k, x0, y0) => ({ text: true, font: `${(1000 * k * sc).toFixed(1)}px ${fam}`, x: x0, y: y0 + asc * k * sc });
    }
    // size: 1000 units = number height; keep it inside the panel width and between the top of the front and the stripe
    if (L.numBox) {   // its own spot (barrel top, left of the zipper pouch): as big as fits, centred
      // fitted and centred on the outline's real extent, so the whole character shows and sits in the middle
      const gb = glyphBox((oe ? "oe:" : N.font + ":") + L.text, shapeAt, gw), gW = gb.x1 - gb.x0, gH = gb.y1 - gb.y0;
      const nb = L.numBox, kk = Math.min((nb.y1 - nb.y0 - 2 * o) / gH, (nb.x1 - nb.x0 - 2 * o) / gW) * (N.size || 1);
      const sh2 = shapeAt(kk, (nb.x0 + nb.x1) / 2 - ((gb.x0 + gb.x1) / 2) * kk, (nb.y0 + nb.y1) / 2 - ((gb.y0 + gb.y1) / 2) * kk);
      const turn = (x) => { if (L.numRot) { const cx = (nb.x0 + nb.x1) / 2, cy = (nb.y0 + nb.y1) / 2; x.translate(cx, cy); x.rotate((L.numRot * Math.PI) / 180); x.translate(-cx, -cy); } };   // the pouch's back is upside down on the flat
      const draw2 = (x, grow) => {
        x.save(); turn(x);
        if (sh2.text) { x.font = sh2.font; x.textBaseline = "alphabetic"; x.fillText(L.text, sh2.x, sh2.y); if (grow) { x.lineJoin = "round"; x.lineWidth = 2 * grow; x.strokeStyle = x.fillStyle; x.strokeText(L.text, sh2.x, sh2.y); } }
        else { x.fill(sh2, "evenodd"); if (grow) { x.lineJoin = "round"; x.lineWidth = 2 * grow; x.strokeStyle = x.fillStyle; x.stroke(sh2); } }
        x.restore();
      };
      if (o > 0) leatherPiece(ctx, T, (x) => draw2(x, o), outMat, ppi, front);
      leatherPiece(ctx, T, (x) => draw2(x, 0), numMat, ppi, front);
      return;
    }
    let k = Math.min(L.nh / 1000, (L.maxW - 2 * o) / gw);
    const top = L.B.y0 + L.B.h * 0.1 + o + ppi * 0.2;   // clear of the rounded top of the cover
    const roomBelow = (kk) => L.bandTop(L.cx + (gw * kk) / 2 + o) - o - ppi * 0.3;   // the stripe is higher on the right
    if (N.band !== false) while (k > 0.05 && roomBelow(k) - top < 1000 * k) k *= 0.97;
    const bottom = N.band !== false ? roomBelow(k) : L.B.y0 + L.B.h * 0.55;
    const y0 = (top + bottom) / 2 - 500 * k, x0 = L.cx - (gw * k) / 2, sh = shapeAt(k, x0, y0);
    const draw = (x, grow) => {
      if (sh.text) { x.font = sh.font; x.textBaseline = "alphabetic"; x.fillText(L.text, sh.x, sh.y); if (grow) { x.lineJoin = "round"; x.lineWidth = 2 * grow; x.strokeStyle = x.fillStyle; x.strokeText(L.text, sh.x, sh.y); } }
      else { x.fill(sh, "evenodd"); if (grow) { x.lineJoin = "round"; x.lineWidth = 2 * grow; x.strokeStyle = x.fillStyle; x.stroke(sh); } }
    };
    if (o > 0) leatherPiece(ctx, T, (x) => draw(x, o), outMat, ppi, front);
    leatherPiece(ctx, T, (x) => draw(x, 0), numMat, ppi, front);
  }
  const WORD_GAP = 0.22;   // extra space between words, x the letter height (on top of the two letter gaps)
  /* Where the scattered marks go on a product's front: worked out in inches on a 0.1" grid of the front panel, so the
     preview and the 300 dpi flat agree. */
  const SCATTER_SPOTS = new Map(), SCATTER_REF = 100;
  function scatterSpots(T, cfg, nLogos) {
    const P0 = proofs.find((q) => q.name === T.product), maps = !!(P0 && P0.views && P0.views.some((v) => v.uvArr));
    const ppi = T.pxPerInch || 60, cell = 0.1, key = `${T.product}|${maps}|${cfg.size}|${cfg.spacing}|${cfg.tilt}|${cfg.seed}|${nLogos}${cfg.wrap ? "|wrap" : ""}`;
    if (SCATTER_SPOTS.has(key)) return SCATTER_SPOTS.get(key);
    const gw = Math.max(1, Math.round(T.w / (ppi * cell))), gh = Math.max(1, Math.round(T.h / (ppi * cell)));
    const c = makeCanvas(gw, gh), x = c.getContext("2d");
    x.drawImage(T.camoMaskImg, 0, 0, gw, gh);
    const a = x.getImageData(0, 0, gw, gh).data, inside = new Uint8Array(gw * gh);
    for (let i = 0; i < gw * gh; i++) inside[i] = a[i * 4 + 3] > 140 ? 1 : 0;
    // only what shows on the finished cover: the parts of the front the 3D views see (not the seam allowance, the
    // zip tape or the drawstring channel), read off the proof's 3D maps
    if (maps) {
      const seen = new Uint8Array(gw * gh), k = T.w / P0.contentW / (ppi * cell), kv = T.h / P0.contentH / (ppi * cell);
      P0.views.forEach((v) => {
        if (!v.uvArr || !v.basePx) return;
        const uv = v.uvArr, b = v.basePx, n = v.bbox[2] * v.bbox[3];
        for (let i = 0; i < n; i++) {
          if (!b[i * 4 + 3] || uv[i * 2] === 65535) continue;
          const gx = Math.floor(uv[i * 2] * k), gy = Math.floor(uv[i * 2 + 1] * kv);
          if (gx >= 0 && gy >= 0 && gx < gw && gy < gh) seen[gy * gw + gx] = 1;
        }
      });
      const fill = new Uint8Array(seen);   // close the tiny gaps between sampled cells
      for (let yy = 1; yy < gh - 1; yy++) for (let xx = 1; xx < gw - 1; xx++) { const i = yy * gw + xx; if (!seen[i] && seen[i - 1] + seen[i + 1] + seen[i - gw] + seen[i + gw] >= 2) fill[i] = 1; }
      for (let i = 0; i < gw * gh; i++) if (inside[i] && !fill[i]) inside[i] = 0;
    }
    // distance (in cells) from each inside cell to the panel's edge
    const D = new Float32Array(gw * gh).fill(0);
    for (let i = 0; i < gw * gh; i++) D[i] = inside[i] ? 1e9 : 0;
    for (let pass = 0; pass < 2; pass++) for (let yy = 0; yy < gh; yy++) for (let xx = 0; xx < gw; xx++) {
      const X = pass ? gw - 1 - xx : xx, Y = pass ? gh - 1 - yy : yy, i = Y * gw + X; if (!D[i]) continue;
      const nb = pass ? [[1, 0], [0, 1], [1, 1], [-1, 1]] : [[-1, 0], [0, -1], [-1, -1], [1, -1]];
      for (const [dx, dy] of nb) { const X2 = X + dx, Y2 = Y + dy; const v = X2 < 0 || Y2 < 0 || X2 >= gw || Y2 >= gh ? 0 : D[Y2 * gw + X2]; D[i] = Math.min(D[i], v + Math.hypot(dx, dy)); }
    }
    let maxD = 0; for (let i = 0; i < D.length; i++) if (D[i] > maxD) maxD = D[i];
    // Ansley's layout, measured off its proof: a staggered lattice (rows alternate a centre mark and a pair either side),
    // marks about 1.27 widths apart in a row and one width between rows, each turned its own way
    let area = 0; for (let i = 0; i < gw * gh; i++) area += inside[i];
    area *= cell * cell;
    // smaller products get smaller marks, in proportion (the driver's front, ~SCATTER_REF sq in, takes the full size)
    const byArea = Math.max(0.5, Math.min(1, Math.sqrt(area / SCATTER_REF)));
    const size = Math.min(cfg.size * byArea, cfg.wrap ? Infinity : Math.max(0.5, (maxD * cell - 0.2) * 2 * 0.98)),   // wrapped marks run off the edges, so they can be wider than the front
      sp = cfg.spacing || 1;
    const dx = size * 1.27 * sp, dy = size * 1.0 * sp, keep = size * 0.5 + 0.2;   // keep: every mark whole, a little clear of the seams
    let seed = 1234567 + (cfg.seed || 0) * 7919; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let sx = 0, sy = 0, sn = 0;   // the panel's middle
    for (let i = 0; i < gw * gh; i++) if (inside[i]) { sx += i % gw; sy += (i / gw) | 0; sn++; }
    const cx = (sx / Math.max(1, sn)) * cell, cy = (sy / Math.max(1, sn)) * cell;
    const at = (X, Y) => { const gx = Math.floor(X / cell), gy = Math.floor(Y / cell); return gx < 0 || gy < 0 || gx >= gw || gy >= gh ? 0 : D[gy * gw + gx] * cell; };
    // the lattice is tried at four placings (which rows hold the centre mark, half a row up or down): the one that fits
    // the most whole marks wins, so a driver's dome ends in a single centred mark like Ansley's
    const rows = Math.ceil((gh * cell) / dy) + 2, cols = Math.ceil((gw * cell) / dx) + 2;
    let best = []; best.score = -1;
    const rowW = []; for (let yy = 0; yy < gh; yy++) { let n = 0; for (let xx = 0; xx < gw; xx++) n += inside[yy * gw + xx]; if (n) rowW.push(n * cell); }
    rowW.sort((a, b) => a - b);
    const wide = rowW[rowW.length >> 1] || 0, oneWide = !!cfg.wrap && size > wide * 0.8;   // the cover's usual width
    if (cfg.wrap) {   // off the edges: a mark stays when enough of it lands on the cover (no slivers), and is cut at the seam
      const shows = (X, Y) => { let n = 0, on = 0; for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) { if (a * a + b * b > 18) continue; n++; if (at(X + (a / 4) * size * 0.5, Y + (b / 4) * size * 0.5) > 0) on++; } return on / n; };
      if (oneWide) {   // marks nearly as wide as the cover (big logos on an alignment stick): one a row, zigzagging off one side then the other
        for (let r = -rows; r <= rows; r++) { const X = cx + (r % 2 ? 1 : -1) * wide * 0.24, Y = cy + r * dy; if (shows(X, Y) >= 0.3) best.push([X, Y]); }
      } else for (let r = -rows; r <= rows; r++) for (let c = -cols; c <= cols; c++) {
        const X = cx + c * dx + (r % 2 ? dx / 2 : 0), Y = cy + r * dy;
        if (shows(X, Y) >= 0.3) best.push([X, Y]);
      }
    } else for (const par of [0, 1]) for (const oy of [0, 0.5]) {
      const got = [];
      for (let r = -rows; r <= rows; r++) for (let c = -cols; c <= cols; c++) {
        const X = cx + c * dx + ((r + par) % 2 ? dx / 2 : 0), Y = cy + (r + oy) * dy;
        if (at(X, Y) >= keep) got.push([X, Y]);
      }
      // equal counts: the placing whose top row is a single mark (Ansley: one chair at the top of the dome)
      const top = got.length ? Math.min(...got.map((g) => g[1])) : 0, single = got.filter((g) => Math.abs(g[1] - top) < dy / 2).length === 1;
      const score = got.length + (single ? 100 : 0);   // a single top mark comes first, then the most marks
      if (!best.length || score > best.score) { best = got; best.score = score; }
    }
    const turn0 = cfg.wrap ? rnd() : 0;   // (only when wrapped: saved designs keep their exact layout)
    const spots = best.map(([X, Y], k) => {
      if (cfg.wrap) {   // looser than the lattice, and neighbours never turned the same way (golden-ratio steps)
        const j = size * (oneWide ? 0.05 : 0.12), jx = (rnd() * 2 - 1) * j, jy = (rnd() * 2 - 1) * j;
        return { x: X + jx, y: Y + jy, rot: (((turn0 + k * 0.618034) % 1) * 2 - 1) * (cfg.tilt || 0), flip: !!cfg.flip && rnd() < 0.5 };
      }
      const jx = (rnd() * 2 - 1) * size * 0.05, jy = (rnd() * 2 - 1) * size * 0.05;
      return { x: X + jx, y: Y + jy, rot: (rnd() * 2 - 1) * (cfg.tilt || 0), flip: !!cfg.flip && rnd() < 0.5 };
    });
    // alternate the logos: each spot takes the logo its nearest neighbours use least
    spots.sort((p, q) => p.y - q.y || p.x - q.x);
    spots.forEach((p, k) => {
      if (nLogos < 2) { p.logo = 0; return; }
      const near = spots.slice(0, k).filter((q) => Math.hypot(q.x - p.x, q.y - p.y) < dx * 1.1).map((q) => q.logo);
      const counts = Array.from({ length: nLogos }, (_, j) => near.filter((v) => v === j).length * 10 + spots.slice(0, k).filter((q) => q.logo === j).length);
      p.logo = counts.indexOf(Math.min(...counts));
    });
    const out = { size, spots };
    SCATTER_SPOTS.set(key, out);
    if (SCATTER_SPOTS.size > 200) SCATTER_SPOTS.delete(SCATTER_SPOTS.keys().next().value);
    return out;
  }
  function drawLogoScatter(ctx, T, S, mats, opts, ppi) {
    const logos = [null, ...S.extras], { size, spots } = scatterSpots(T, S.cfg, logos.length);
    const saved = { ...LOGO }, savedActive = ACTIVE, w = size * ppi;   // the marks' own size (Logo size in Edit), not the session's logo size
    const c = { body: mats[0], accent: mats[1], trim: mats[2], extra: mats[3] };
    const tint = opts.oneColor ? pickThread(c) : null;
    const pc = S.cfg.wrap ? makeCanvas(T.w, T.h) : null, g = pc ? pc.getContext("2d") : ctx;   // wrapped marks are cut to the front panel
    try {
      spots.forEach((p) => {
        const st = logos[p.logo % logos.length];
        if (st) { Object.assign(LOGO, st); ACTIVE = null; } else { Object.assign(LOGO, saved); ACTIVE = savedActive; }
        drawLogo(g, p.x * ppi, p.y * ppi, w, w, mats[0], { tint, rot: p.rot, m: p.flip ? [-1, 0, 0, 1] : null });
      });
      if (pc) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = "destination-in"; g.drawImage(T.camoMaskImg, 0, 0, T.w, T.h); ctx.drawImage(pc, 0, 0); freeCanvas(pc); }
    } finally { Object.assign(LOGO, saved); ACTIVE = savedActive; }
  }
  /* Gradient letters (Camo Text): instead of camo, each letter is one solid colour, stepping from the first colour
     on the first letter to the second on the last (spaces don't count), in at most 4 colours */
  const gradAt = (C, i) => {
    // at most 4 colours (4 threads): the letters fall into up to 4 even groups, first group Camo 1, last Camo 2
    const N = Math.max(1, C._gn || 1), steps = Math.min(4, N), k = Math.min(steps - 1, Math.floor((((C._g0 || 0) + i) * steps) / N));
    const t = steps > 1 ? k / (steps - 1) : 0;
    const a = parseInt(String(C.grad[0]).slice(1), 16), b = parseInt(String(C.grad[1]).slice(1), 16);
    const m = (sh) => Math.round(((a >> sh) & 255) * (1 - t) + ((b >> sh) & 255) * t);
    return `rgb(${m(16)},${m(8)},${m(0)})`;
  };
  function drawCamoText(ctx, T, C, ppi) {
    if (T.camotext.spots) { T.camotext.spots.forEach((sp) => drawCamoText(ctx, { ...T, camotext: { ...T.camotext, ...sp, spots: null } }, C, ppi)); return; }   // e.g. blade: one word on each side
    if (T.camotext.taper) return drawCamoTaper(ctx, T, C, ppi);
    const B = T.camotext, txt = String((C.text && C.text.trim()) || camoWord(CLUB_NAME) || "CLUB").toUpperCase().trim() || "CLUB", chars = [...txt];
    const lines = B._line ? [txt] : camoLines(txt);
    if (C.grad && C._gn == null) C = { ...C, _g0: 0, _gn: chars.filter((c) => c !== " ").length };   // the gradient runs over the whole name
    if (lines.length === 2) {   // two lines stacked across the panel, each a bit over half the one-line letter height
      const a = ((B.rot || 0) * Math.PI) / 180, nx = -Math.sin(a), ny = Math.cos(a), off = B.thick * 0.36;
      let g0 = 0;
      lines.forEach((ln, j) => { const d = j ? off : -off;   // first line on the side the letter tops face
        drawCamoText(ctx, { ...T, camotext: { ...B, _line: true, thick: B.thick * 0.6, cx: B.cx + nx * d, cy: B.cy + ny * d } }, { ...C, text: ln, _g0: g0 }, ppi);
        g0 += [...ln].filter((c) => c !== " ").length; });
      return;
    }
    const L = makeCanvas(T.w, T.h), x = L.getContext("2d");
    x.translate(B.cx, B.cy); x.rotate(((B.rot || 0) * Math.PI) / 180);
    const fam = "JRBlock, Impact, sans-serif";
    x.font = `100px ${fam}`;
    const cap100 = x.measureText("H").actualBoundingBoxAscent || 80;
    // letters measured by their ink (not advance widths): in the Oakmont file an O is 0.43 x the letter height and the
    // gap between letters is 0.128 x the letter height
    let capPx = B.thick * (C.size || 1), gapK = C.spacing == null ? 0.128 : C.spacing;
    const ink = chars.map((ch) => { if (ch === " ") return { l: 0, w: 0 }; const m = x.measureText(ch); return { l: m.actualBoundingBoxLeft || 0, w: (m.actualBoundingBoxLeft || 0) + (m.actualBoundingBoxRight || m.width) }; });   // a space: no ink, just a set word gap (a font space stretched with the letters left big holes)
    const mo = x.measureText("O"), inkO = ((mo.actualBoundingBoxLeft || 0) + (mo.actualBoundingBoxRight || mo.width)) / cap100;   // per unit cap
    let wk = (0.43 / inkO) * (C.wide || 1);
    const nSp = chars.filter((c) => c === " ").length;   // between words: the two letter gaps + WORD_GAP x the letter height
    if (B.fill) {   // stretch the letters along the length so the word runs the whole panel
      const inkSum = ink.reduce((a, b) => a + b.w, 0), cp = capPx;
      wk = Math.max(wk, ((B.len - gapK * cp * (chars.length - 1) - WORD_GAP * cp * nSp) / (inkSum * (cp / cap100))) * Math.min(1, C.wide || 1));
    }
    const lenAt = (cp) => ink.reduce((a, b) => a + b.w, 0) * (cp / cap100) * wk + gapK * cp * (chars.length - 1) + WORD_GAP * cp * nSp;
    if (lenAt(capPx) > B.len) capPx *= B.len / lenAt(capPx);   // long names: smaller letters
    const fs = capPx * (100 / cap100); x.font = `${fs}px ${fam}`;
    const kf = (fs / 100) * wk, widths = ink.map((m) => m.w * kf), gap = gapK * capPx, total = lenAt(capPx), px = -total / 2;
    const glyph = (c, q, stroke, i) => { x.save(); x.translate(q + ink[i].l * kf, capPx / 2); x.scale(wk, 1); if (stroke) x.strokeText(c, 0, 0); else x.fillText(c, 0, 0); x.restore(); };
    const each = (stroke, colour) => { let q = px, n = 0; chars.forEach((c, i) => { if (c !== " ") { if (colour) x.fillStyle = colour(n++); glyph(c, q, stroke, i); } q += widths[i] + gap + (c === " " ? WORD_GAP * capPx : 0); }); };
    if (C.grad) each(false, (n) => gradAt(C, n));
    else { x.fillStyle = "#000"; each(false); }
    x.globalCompositeOperation = "source-in";
    if (C.grad) { /* solid letters already */ }
    else if (C.fill && C.fill !== "camo") fillLetters(x, C, -total / 2, -capPx / 2, total, capPx, ppi);   // Flag Text: the flag inside the letters, laid along the word
    else {
    const tile = camoTileIn(T.camoTile, C.colors), seed = C.seed || 0, [cx0, cy0, cw, ch] = B.camo || [0, 0, T.w, T.h];
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0);
    x.translate(cx0 + cw / 2, cy0 + ch / 2); if (seed & 1) x.scale(-1, 1); if (seed & 2) x.scale(1, -1);
    const k = C.camoScale || 1;
    if (B.camoRot) { x.rotate(Math.PI / 2); x.drawImage(tile, (-ch / 2) * k, (-cw / 2) * k, ch * k, cw * k); }   // wide panels: the camo art turned to fit
    else x.drawImage(tile, (-cw / 2) * k, (-ch / 2) * k, cw * k, ch * k);
    x.restore();
    }
    // outline outside the letters, in the outline colour
    x.globalCompositeOperation = "destination-over";
    x.lineJoin = "miter"; x.lineWidth = (2 * Math.max(0.6, ppi * (C.outlineW == null ? 0.06 : C.outlineW))) / wk; x.strokeStyle = C.outline;
    each(true);
    x.setTransform(1, 0, 0, 1, 0, 0);
    if (T.camoMaskImg) { x.globalCompositeOperation = "destination-in"; x.drawImage(T.camoMaskImg, 0, 0); }
    ctx.drawImage(L, 0, 0);
  }
  // tapered panels (blade / mid mallet top): the letters grow with the panel from the narrow tip to the wide end,
  // each letter keeping its shape, and the word is stretched to run the whole length of the top
  function drawCamoTaper(ctx, T, C, ppi) {
    const B = T.camotext, [t0, t1] = B.taper, half = B.len / 2;
    const txt = String((C.text && C.text.trim()) || camoWord(CLUB_NAME) || "CLUB").toUpperCase().trim() || "CLUB", chars = [...txt];
    const L = makeCanvas(T.w, T.h), x = L.getContext("2d");
    x.translate(B.cx, B.cy); x.rotate(((B.rot || 0) * Math.PI) / 180);
    const fam = "JRBlock, Impact, sans-serif";
    x.font = `100px ${fam}`;
    const cap100 = x.measureText("H").actualBoundingBoxAscent || 80, gapK = C.spacing == null ? 0.128 : C.spacing;
    const ink = chars.map((ch) => { if (ch === " ") return { l: 0, w: 0 }; const m = x.measureText(ch); return { l: m.actualBoundingBoxLeft || 0, w: (m.actualBoundingBoxLeft || 0) + (m.actualBoundingBoxRight || m.width) }; });   // a space: no ink, just a set word gap (a font space stretched with the letters left big holes)
    const mo = x.measureText("O"), wk0 = 0.43 / (((mo.actualBoundingBoxLeft || 0) + (mo.actualBoundingBoxRight || mo.width)) / cap100);
    const tAt = (s) => t0 + ((t1 - t0) * Math.min(B.len, Math.max(0, s + half))) / B.len;
    const lay = (sig, lam) => {   // returns glyph caps/positions and the end point
      let p = -half; const G = [];
      chars.forEach((c, i) => {
        const u = (ink[i].w / cap100) * wk0 * sig; let cp = lam * tAt(p);
        for (let k = 0; k < 4; k++) cp = lam * tAt(p + (cp * u) / 2);
        G.push({ c, i, p, cp }); p += cp * u + (i < chars.length - 1 ? gapK * cp : 0) + (c === " " ? WORD_GAP * cp : 0);
      });
      return { G, end: p };
    };
    let sig = 1, lam = C.size || 1, R = lay(sig, lam);
    if (B.fill || R.end > half) {
      let lo = 0.6, hi = 3;
      for (let k = 0; k < 30; k++) { sig = (lo + hi) / 2; if (lay(sig, lam).end > half) hi = sig; else lo = sig; }
      sig = lo;
      if (sig <= 0.61) { let a = 0.1, z = lam; for (let k = 0; k < 30; k++) { lam = (a + z) / 2; if (lay(sig, lam).end > half) z = lam; else a = lam; } lam = a; }
      R = lay(sig, lam);
    }
    const off = (half - R.end) / 2;   // centre what is left over
    const wk = wk0 * sig * (C.wide || 1);
    if (C.grad && C._gn == null) C = { ...C, _g0: 0, _gn: chars.filter((c) => c !== " ").length };
    const each = (stroke, colour) => { let n = 0; R.G.forEach((g) => {
      if (g.c === " ") return;
      const fs = g.cp * (100 / cap100), kf = (fs / 100) * wk;
      if (colour) x.fillStyle = colour(n++);
      x.save(); x.font = `${fs}px ${fam}`; x.translate(g.p + off + ink[g.i].l * kf, g.cp / 2); x.scale(wk, 1);
      if (stroke) x.strokeText(g.c, 0, 0); else x.fillText(g.c, 0, 0); x.restore();
    }); };
    if (C.grad) each(false, (n) => gradAt(C, n)); else { x.fillStyle = "#000"; each(false); }
    x.globalCompositeOperation = "source-in";
    const tile = C.grad ? null : camoTileIn(T.camoTile, C.colors), seed = C.seed || 0, k = C.camoScale || 1, big = Math.max(t0, t1) * 1.3;
    x.save(); x.rotate((-(B.rot || 0) * Math.PI) / 180);   // camo stays upright on the flat, like the other panels
    if (seed & 1) x.scale(-1, 1); if (seed & 2) x.scale(1, -1);
    const vert = Math.abs(Math.sin(((B.rot || 0) * Math.PI) / 180)) > 0.7, cw = vert ? big : B.len * 1.1, ch = vert ? B.len * 1.1 : big;
    if (tile) x.drawImage(tile, (-cw / 2) * k, (-ch / 2) * k, cw * k, ch * k); x.restore();
    x.globalCompositeOperation = "destination-over";
    x.lineJoin = "miter"; x.lineWidth = (2 * Math.max(0.6, ppi * (C.outlineW == null ? 0.06 : C.outlineW))) / wk; x.strokeStyle = C.outline;
    each(true);
    x.setTransform(1, 0, 0, 1, 0, 0);
    if (T.camoMaskImg) { x.globalCompositeOperation = "destination-in"; x.drawImage(T.camoMaskImg, 0, 0); }
    ctx.drawImage(L, 0, 0);
  }
  /* ----- Circle Patch ----- */
  // laser engraving burns every colour of the art the same; only white (and nearly white) areas stay bare leather
  const engraveCache = new Map();
  function engraveArt(src) {
    if (engraveCache.has(src)) return engraveCache.get(src);
    const c = makeCanvas(src.width, src.height), x = c.getContext("2d"); x.drawImage(src, 0, 0);
    const im = x.getImageData(0, 0, c.width, c.height), d = im.data;
    for (let i = 0; i < d.length; i += 4) {
      const w = Math.min(d[i], d[i + 1], d[i + 2]) / 255, keep = w > 0.79 ? 0 : w > 0.77 ? (0.79 - w) / 0.02 : 1;   // a yellow is bright but isn't white: it burns
      d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = d[i + 3] * keep;
    }
    x.putImageData(im, 0, 0);
    engraveCache.clear(); engraveCache.set(src, c);
    return c;
  }
  // Edit engraving (spec.patch.eng): the logo's areas, worked out once per logo, and the edited engraving
  const areaCache = new WeakMap(), editCache = new Map();
  function logoAreas() {
    const src = LOGO.canvas, a = art(), hit = areaCache.get(src);
    if (hit && hit.art === a && hit.ver === LOGO.ver) return hit.seg;
    const seg = splitAreas(src, engraveArt(a)); seg.sig = logoSig(src); areaCache.set(src, { art: a, ver: LOGO.ver, seg });
    return seg;
  }
  // null: nothing edited and no colours touch, so the art burns as it is. Touching colours always get a line of bare leather between them.
  function patchEngraving(eng0, widthIn) {
    if (!LOGO.canvas) return null;
    const seg = logoAreas(), mine = eng0 && sameLogo(eng0.sig, seg.sig) ? eng0 : null;
    if (!mine && !isBlob(seg, burnOf(seg, null), 0)) return null;
    const eng = { areas: [], strokes: [], ...(mine || {}), gap: gapOf(mine) };
    const key = JSON.stringify(eng) + "|" + widthIn.toFixed(2), hit = editCache.get(key);
    if (hit && hit[0] === seg) return hit[1];
    const c = engraveMask(seg, eng, widthIn); editCache.set(key, [seg, c]); if (editCache.size > 8) editCache.delete(editCache.keys().next().value);
    return c;
  }
  // how big the logo is on a circle patch, in the template's pixels
  function patchLogoSize(R2, P) {
    const box = (R2 * 0.83 - R2 * 0.23 * (P.textSize || 1) - R2 * 0.05) * 2 * 0.95 * (P.logoSize || 1), sc = Math.min(box / LOGO.canvas.width, box / LOGO.canvas.height);
    return { w: LOGO.canvas.width * sc, h: LOGO.canvas.height * sc };
  }
  // zigzag thread is tonal: matched to the leather it sews down, only just darker, so it blends in from arm's length
  // (white leather gets a very light grey). Its little shadow is just as soft on light leathers.
  function tintDraw(ctx, T, img, color) {   // a mask drawn in one colour
    const c = makeCanvas(T.w, T.h), x = c.getContext("2d");
    x.drawImage(img, 0, 0, T.w, T.h); x.globalCompositeOperation = "source-in"; x.fillStyle = color; x.fillRect(0, 0, T.w, T.h);
    ctx.drawImage(c, 0, 0); freeCanvas(c);
  }
  function tonalThread(rgb) { const L = lum(rgb), k = L > 0.75 ? 0.955 : L > 0.45 ? 0.92 : L > 0.2 ? 0.86 : 0.8; return rgbToHex(rgb.map((v) => v * k)); }
  function threadShadow(rgb) { const L = lum(rgb); return `rgba(0,0,0,${L > 0.75 ? 0.07 : L > 0.45 ? 0.12 : 0.22})`; }
  function zigzagRing(x, cx, cy, rIn, rOut, per) {
    const rm = (rIn + rOut) / 2, n = Math.max(12, Math.round((2 * Math.PI * rm) / (per / 2)) & ~1);
    x.beginPath();
    for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2, r = i % 2 ? rOut : rIn; const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r; if (i) x.lineTo(px, py); else x.moveTo(px, py); }
  }
  function stitchRing(ctx, cx, cy, r, ppi, thread, under) {   // zigzag over the patch edge: mostly on the patch, just over the edge
    const amp = ppi * 0.081, per = ppi * 0.085, lw = Math.max(1, ppi * 0.024);
    ctx.save(); ctx.lineJoin = "miter";
    zigzagRing(ctx, cx + 0.5, cy + 0.9, r - amp, r + ppi * 0.009, per); ctx.strokeStyle = under ? threadShadow(under) : "rgba(0,0,0,.2)"; ctx.lineWidth = lw * 1.5; ctx.stroke();
    zigzagRing(ctx, cx, cy, r - amp, r + ppi * 0.009, per); ctx.strokeStyle = thread; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();
    return amp;
  }
  // curved tops (blade, mid mallet): the 3D model stretches one side more than the other there, so the patch is
  // pre-warped with a measured grid (flat point -> where it lands in the top view) to read as a true circle
  function warpPatch(L, B) {
    const W = B.warp, h = W.half, n = W.n, st = W.step, x0 = Math.round(B.cx - h), y0 = Math.round(B.cy - h), sz = 2 * h;
    const src = L.getContext("2d").getImageData(x0, y0, sz, sz), sd = src.data, out = new ImageData(sz, sz), od = out.data;
    const at = (i, j, k) => W.pts[Math.min(n - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))][k];
    for (let py = 0; py < sz; py++) for (let px = 0; px < sz; px++) {
      const gx = px / st, gy = py / st, i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j;
      const q = (k) => (at(i, j, k) * (1 - fx) + at(i + 1, j, k) * fx) * (1 - fy) + (at(i, j + 1, k) * (1 - fx) + at(i + 1, j + 1, k) * fx) * fy;
      const sx = h + q(0), sy = h + q(1);
      if (sx < 0 || sy < 0 || sx >= sz - 1 || sy >= sz - 1) continue;
      const ix = sx | 0, iy = sy | 0, ax = sx - ix, ay = sy - iy, o = (py * sz + px) * 4;
      for (let c = 0; c < 4; c++) {
        const a = sd[(iy * sz + ix) * 4 + c], b = sd[(iy * sz + ix + 1) * 4 + c], d = sd[((iy + 1) * sz + ix) * 4 + c], e = sd[((iy + 1) * sz + ix + 1) * 4 + c];
        od[o + c] = (a * (1 - ax) + b * ax) * (1 - ay) + (d * (1 - ax) + e * ax) * ay;
      }
    }
    const C = makeCanvas(L.width, L.height); C.getContext("2d").putImageData(out, x0, y0);
    return C;
  }
  // what the laser burns on a circle patch, in black: the name around the logo, and the logo. The proof and the laser
  // files are both drawn from this, so they always match. logoOnly: without the lettering
  function drawEngraving(e, cx, cy, R2, ppi, P, logoOnly) {
    const fam = P.font === "serif" ? "PatchSerif, Georgia, serif" : P.font === "block" ? "JRBlock, Impact, sans-serif" : "PatchSans, 'Arial Narrow', sans-serif";
    e.font = `100px ${fam}`;
    const cap100 = e.measureText("H").actualBoundingBoxAscent || 72;
    const ro = R2 * 0.83;                    // outer edge of the lettering (Peachtree: 0.82 of the engraved patch)
    const capBase = R2 * 0.23 * (P.textSize || 1);   // Peachtree: letters ~0.23 of the engraved patch radius
    const auto = patchLines(P.text || CLUB_NAME);
    const typed = P.topText || P.bottomText;   // typed lines win over the automatic split
    const top = typed ? String(P.topText || "").toUpperCase().trim() : auto[0];
    const bot = typed ? String(P.bottomText || "").toUpperCase().trim() : auto[1];
    const track = P.tracking == null ? 0.04 : P.tracking;
    const arcOf = (txt, cp) => {   // angle a line takes on the circle at this letter height
      const fs = (cp * 100) / cap100; e.font = `${fs}px ${fam}`;
      const ws = [...txt].map((ch) => e.measureText(ch).width), tr = cp * track;
      const w = ws.reduce((a, b) => a + b, 0) + tr * Math.max(0, ws.length - 1);
      return { fs, ws, tr, ang: w / (ro - cp / 2) };
    };
    const maxTop = bot ? (150 * Math.PI) / 180 : (220 * Math.PI) / 180, maxBot = (130 * Math.PI) / 180;
    let cp = capBase; const t0 = top ? arcOf(top, cp) : null, b0 = bot ? arcOf(bot, cp) : null;
    const k = Math.min(1, t0 ? maxTop / t0.ang : 1, b0 ? maxBot / b0.ang : 1);
    cp = capBase * Math.max(0.55, k);
    const lay = (txt, upper) => {
      if (!txt) return;
      const A = arcOf(txt, cp), rb = upper ? ro - cp : ro, rmid = ro - cp / 2;
      let a = upper ? -Math.PI / 2 - A.ang / 2 : Math.PI / 2 + A.ang / 2;
      e.font = `${A.fs}px ${fam}`; e.textAlign = "center"; e.textBaseline = "alphabetic";
      [...txt].forEach((ch, i) => {
        const da = (A.ws[i] + (i < A.ws.length - 1 ? A.tr : 0)) / rmid, ac = upper ? a + A.ws[i] / rmid / 2 : a - A.ws[i] / rmid / 2;
        e.save(); e.translate(cx + Math.cos(ac) * rb, cy + Math.sin(ac) * rb); e.rotate(upper ? ac + Math.PI / 2 : ac - Math.PI / 2);
        e.fillText(ch, 0, 0); e.restore();
        a += upper ? da : -da;
      });
      return A.ang;
    };
    e.fillStyle = "#000";
    if (!logoOnly) { lay(top, true); lay(bot, false); }
    if (!logoOnly && top && bot && P.sep && P.sep !== "none") {   // small marks between the two lines
      const rm = ro - cp / 2, d = cp * 0.13;
      [0, Math.PI].forEach((a) => {
        const px = cx + Math.cos(a) * rm, py = cy + Math.sin(a) * rm;
        e.beginPath();
        if (P.sep === "star") { for (let i = 0; i < 10; i++) { const t = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? d * 0.95 : d * 2.3; e.lineTo(px + Math.cos(t) * rr, py + Math.sin(t) * rr); } e.closePath(); }
        else e.arc(px, py, d * 1.25, 0, Math.PI * 2);
        e.fill();
      });
    }
    // logo in the middle
    const rl = ro - capBase - R2 * 0.05;
    if (LOGO.canvas && rl > 4) {
      const { w: lw, h: lh } = patchLogoSize(R2, P);
      const src = patchEngraving(P.eng, lw / ppi) || engraveArt(art());
      e.drawImage(src, cx - lw / 2, cy - lh / 2, lw, lh);
    }
  }
  function drawPatch(ctx, T, P, ppi) {
    const B = T.patch, R = B.r * (P.size || 1), cx = B.cx, cy = B.cy;
    const L = makeCanvas(T.w, T.h), x = L.getContext("2d");
    x.translate(cx, cy); if (B.rot) x.rotate((B.rot * Math.PI) / 180); x.scale(B.sx || 1, B.sy || 1); if (B.m) x.transform(B.m[0], B.m[1], B.m[2], B.m[3], 0, 0); x.translate(-cx, -cy);   // sx/sy and m undo the 3D model's stretch there, so the patch reads round
    const disc = (r, mat, sh) => {
      const c = new Path2D(); c.arc(cx, cy, r, 0, Math.PI * 2);
      x.save(); x.shadowColor = "rgba(0,0,0,.5)"; x.shadowBlur = sh; x.shadowOffsetX = sh * 0.3; x.shadowOffsetY = sh * 0.6;
      x.fillStyle = matStyle(x, mat, ppi); x.fill(c); x.restore();
      x.save(); x.clip(c); x.fillStyle = grain(x); x.fillRect(cx - r, cy - r, 2 * r, 2 * r);
      const g = x.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.1, cx, cy, r * 1.05);   // a little leather sheen, darker at the edge
      g.addColorStop(0, "rgba(255,255,255,.07)"); g.addColorStop(0.75, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,.16)");
      x.fillStyle = g; x.fillRect(cx - r, cy - r, 2 * r, 2 * r); x.restore();
    };
    // bottom patch, zigzag-stitched on
    disc(R, P.bottom, Math.max(2, ppi * 0.05));
    // zigzag in a thread close to the patch's own leather (a touch darker so the stitch still reads)
    const near = (m) => tonalThread(m.rgb);
    stitchRing(x, cx, cy, R, ppi, P.thread || near(P.bottom), P.bottom.rgb);
    // top patch (engraved), zigzag-stitched on
    const R2 = R * (1 - (P.ring == null ? 0.18 : P.ring));
    disc(R2, P.top, Math.max(1.5, ppi * 0.035));
    const zw = ppi * 0.075;
    // engraving: name around the logo
    const E = makeCanvas(T.w, T.h), e = E.getContext("2d");
    drawEngraving(e, cx, cy, R2, ppi, P);
    // engraving colour: burnt into the leather (multiplied so the grain still shows), with a soft darker edge
    e.globalCompositeOperation = "source-in"; e.fillStyle = P.engrave; e.fillRect(0, 0, T.w, T.h);
    x.save(); x.globalAlpha = 0.35; x.filter = `blur(${pxk(0.8)}px)`; x.drawImage(E, 0, 0); x.restore();
    x.save(); x.globalAlpha = 0.93; x.drawImage(E, 0, 0); x.restore();
    stitchRing(x, cx, cy, R2, ppi, P.thread2 || near(P.top));
    ctx.drawImage(B.warp ? warpPatch(L, B) : L, 0, 0);
  }
  // the patch up close, to see the engraving (patchCloseup.js): P as drawPatch takes it, body = the leather under it
  const closeCache = new Map();   // the last few, so a page, the screen and the TV share one drawing
  function closeupCached(T, P, body, size, tag) {
    const key = JSON.stringify([body.id || body.hex, P.bottom.id || P.bottom.hex, P.top.id || P.top.hex, { ...P, bottom: 0, top: 0 }, (T._lo || T).patch.r, CLUB_NAME, LOGO.ver, LOGO.map, size, tag]), hit = closeCache.get(key);
    const c = hit && hit.logo === LOGO.canvas ? hit.c : closeupOf(T, P, body, size);
    closeCache.delete(key); closeCache.set(key, { logo: LOGO.canvas, c }); if (closeCache.size > 6) closeCache.delete(closeCache.keys().next().value);
    return c;
  }
  function closeupOf(T, P, body, size) {
    const B = (T._lo || T).patch, real = (B.r * (P.size || 1) * PATCH_REAL) / ((T._lo || T).pxPerInch || 60), topR = real * (1 - (P.ring == null ? 0.18 : P.ring)), viewIn = real * 2 * (size > 1000 ? 1.16 : 1.07);   // beside the rendering: cropped close, so the engraving is as big as it can be
    const rgbOf = (hex, m) => (hex ? hexToRgb(hex) : hexToRgb(tonalThread(m.rgb)));
    const fill = (m) => (x) => { x.fillStyle = matStyle(x, m, size / viewIn); x.fillRect(0, 0, size, size); };
    return patchCloseup({ size, baseR: real, topR, viewIn, paint: { body: fill(body), base: fill(P.bottom), top: fill(P.top) }, plain: { body: !!body.solid, base: !!P.bottom.solid, top: !!P.top.solid },
      threads: { base: rgbOf(P.thread, P.bottom), top: rgbOf(P.thread2, P.top) }, burn: hexToRgb(P.engrave), ink: (e, cx, cy, R2, ppi) => drawEngraving(e, cx, cy, R2, ppi, P) });
  }
  function pickThread(c) {
    const cands = [c.accent, c.trim, c.extra, WHITE, BLACK];
    return cands.find((m) => m && dE(m.rgb, c.body.rgb) > 40)?.hex || bestContrast(c.body).hex;
  }

  /* ----- quick styles (stand-in shapes) ----- */
  const DESIGNS = [
    { name: "Classic", draw(ctx, c, o) { fillIn(ctx, [SIL], matStyle(ctx, c.body)); band(ctx, c.accent, 14); shading(ctx); piping(ctx, c.accent, isLight(c.body)); drawLogo(ctx, 300, 278, 300, 250, c.body, o); } },
    { name: "Two-Tone", draw(ctx, c, o) { fillIn(ctx, [SIL, HEAD], matStyle(ctx, c.body)); fillIn(ctx, [SIL, NECK], matStyle(ctx, c.accent)); band(ctx, c.trim, 16); shading(ctx); piping(ctx, c.trim, isLight(c.body)); drawLogo(ctx, 300, 278, 300, 250, c.body, o); } },
    { name: "Rally Stripe", draw(ctx, c, o) {
        fillIn(ctx, [SIL], matStyle(ctx, c.body));
        ctx.save(); ctx.clip(SIL);
        [[300 - 140, 34], [300 + 106, 34]].forEach(([x, w]) => { ctx.fillStyle = matStyle(ctx, c.trim); ctx.fillRect(x - 6, 0, w + 12, H); ctx.fillStyle = matStyle(ctx, c.accent); ctx.fillRect(x, 0, w, H); stitch(ctx, rectPath(x + 3, 0, w - 6, H), !isLight(c.accent), 1.3); });
        ctx.restore(); shading(ctx); piping(ctx, c.accent, isLight(c.body)); drawLogo(ctx, 300, 278, 215, 230, c.body, o); } },
    { name: "Side Panels", draw(ctx, c, o) {
        fillIn(ctx, [SIL], matStyle(ctx, c.accent)); fillIn(ctx, [SIL, rectPath(205, 0, 190, H)], matStyle(ctx, c.body));
        ctx.save(); ctx.clip(SIL); ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.fillRect(203, 0, 3, H); ctx.fillRect(394, 0, 3, H); ctx.restore();
        ctx.save(); ctx.clip(SIL); stitch(ctx, rectPath(212, 0, 176, H), !isLight(c.body), 1.4); ctx.restore();
        shading(ctx); piping(ctx, c.trim, isLight(c.accent)); drawLogo(ctx, 300, 278, 180, 230, c.body, o); } },
    { name: "Tartan", draw(ctx, c, o) {
        fillIn(ctx, [SIL, HEAD], matStyle(ctx, c.body)); const t = ctx.createPattern(tartan([c.body, c.accent, c.trim, c.extra]), "repeat"); fillIn(ctx, [SIL, NECK], t);
        band(ctx, c.trim, 16); shading(ctx); piping(ctx, c.accent, isLight(c.body)); drawLogo(ctx, 300, 278, 300, 250, c.body, o); } },
    { name: "Houndstooth", draw(ctx, c, o) {
        fillIn(ctx, [SIL, HEAD], matStyle(ctx, c.body)); const second = dE(c.accent.rgb, c.body.rgb) > 25 ? c.accent : bestContrast(c.body);
        const p = ctx.createPattern(houndstooth(c.body, second), "repeat"); fillIn(ctx, [SIL, NECK], p); band(ctx, c.accent, 14); shading(ctx); piping(ctx, c.accent, isLight(c.body));
        drawLogo(ctx, 300, 278, 300, 250, c.body, o); } },
    { name: "Varsity", draw(ctx, c, o) {
        fillIn(ctx, [SIL], matStyle(ctx, c.body));
        ctx.save(); ctx.clip(SIL); [[660, 16, c.trim], [682, 26, c.accent], [714, 16, c.trim]].forEach(([y, h, m]) => { ctx.fillStyle = matStyle(ctx, m); ctx.fillRect(0, y, W, h); }); ctx.restore();
        const patch = new Path2D(); patch.roundRect(168, 150, 264, 250, [100, 100, 28, 28]);
        ctx.save(); ctx.shadowColor = "rgba(0,0,0,.35)"; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3; ctx.fillStyle = matStyle(ctx, c.trim); ctx.fill(patch); ctx.restore();
        ctx.save(); ctx.translate(300, 272); ctx.scale(0.93, 0.92); ctx.translate(-300, -272); ctx.fillStyle = matStyle(ctx, c.accent); ctx.fill(patch); stitch(ctx, patch, !isLight(c.accent), 1.4); ctx.restore();
        shading(ctx); piping(ctx, c.trim, isLight(c.body)); drawLogo(ctx, 300, 282, 200, 190, c.accent, o); } },
    { name: "Tonal Monogram", draw(ctx, c, o) {
        fillIn(ctx, [SIL], matStyle(ctx, c.body));
        if (LOGO.canvas) {
          const tone = rgbToHex(shade(c.body.rgb, isLight(c.body) ? -0.16 : 0.22));
          const r = Math.min(44 / LOGO.canvas.width, 34 / LOGO.canvas.height);
          const k = makeCanvas(LOGO.canvas.width * r, LOGO.canvas.height * r); k.getContext("2d").drawImage(art(), 0, 0, k.width, k.height);
          const mini = silhouetteOf(k, tone);
          ctx.save(); ctx.clip(SIL); ctx.globalAlpha = 0.75;
          for (let y = 40, row = 0; y < H; y += 58, row++) for (let x = row % 2 ? 40 : 10; x < W; x += 72) ctx.drawImage(mini, x, y);
          ctx.restore();
          ctx.save(); ctx.clip(SIL); ctx.fillStyle = matStyle(ctx, c.body); const pz = new Path2D(); pz.ellipse(300, 278, 168, 140, 0, 0, Math.PI * 2); ctx.fill(pz); ctx.restore();
        }
        band(ctx, c.accent, 12); shading(ctx); piping(ctx, c.accent, isLight(c.body)); drawLogo(ctx, 300, 278, 280, 235, c.body, o); } },
  ];

  /* ----- PSD templates (flat layout) ----- */
  // embroidery fill (satin stitch): the shape in thread, fine slanted stitch lines with a soft sheen, slightly raised
  function embroideryFill(ctx, T, img, mat, ppi) {
    const W = T.w, H = T.h, c = makeCanvas(W, H), x = c.getContext("2d"), [r, g, b] = mat.rgb;
    x.drawImage(img, 0, 0, W, H); x.globalCompositeOperation = "source-in";
    x.fillStyle = mat.hex || rgbToHex(mat.rgb); x.fillRect(0, 0, W, H); x.globalCompositeOperation = "source-atop";
    // satin stitches: thin parallel lines across the shape, alternating a touch lighter / darker
    const per = Math.max(1.2, ppi * 0.018), L = W + H;
    x.save(); x.translate(W / 2, H / 2); x.rotate(-Math.PI / 3.2); x.lineWidth = per * 0.5;
    const dk = `rgba(${Math.round(r * 0.72)},${Math.round(g * 0.72)},${Math.round(b * 0.72)},0.55)`, lt = "rgba(255,255,255,0.35)";
    for (let k = -L, i = 0; k < L; k += per, i++) { x.strokeStyle = i % 2 ? dk : lt; x.beginPath(); x.moveTo(k, -L); x.lineTo(k, L); x.stroke(); }
    x.restore();
    // a soft sheen from the top left, darker toward the bottom right (the thread is raised)
    const sh = x.createLinearGradient(0, 0, W, H); sh.addColorStop(0, "rgba(255,255,255,0.10)"); sh.addColorStop(1, "rgba(0,0,0,0.10)");
    x.fillStyle = sh; x.fillRect(0, 0, W, H);
    ctx.save(); ctx.shadowColor = "rgba(0,0,0,.35)"; ctx.shadowBlur = pxk(1.6); ctx.shadowOffsetX = pxk(0.4); ctx.shadowOffsetY = pxk(0.8); ctx.drawImage(c, 0, 0); ctx.restore();
    freeCanvas(c);
  }
  function maskFill(ctx, T, img, style, shadow = true) {
    const c = makeCanvas(T.w, T.h), x = c.getContext("2d");
    x.drawImage(img, 0, 0); x.globalCompositeOperation = "source-in"; x.fillStyle = style; x.fillRect(0, 0, T.w, T.h);
    x.globalCompositeOperation = "source-atop"; x.fillStyle = grain(x); x.fillRect(0, 0, T.w, T.h);
    if (shadow) { ctx.save(); ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = pxk(3); ctx.shadowOffsetX = pxk(0.8); ctx.shadowOffsetY = pxk(1.4); ctx.drawImage(c, 0, 0); ctx.restore(); }
    else ctx.drawImage(c, 0, 0);
    freeCanvas(c);
  }
  // the front panel = the cut piece the logo sits on: flood-filled inside the drawn cut lines (working size,
  // enlarged for print-size flats)
  function frontPanel(T, seed) {
    const B = T._lo || T, key = seed ? `_front_${seed.x}_${seed.y}` : "_front";
    if (!B[key]) {
      const W = B.w, H = B.h, N = W * H, c = makeCanvas(W, H), x = c.getContext("2d");
      x.drawImage(B.frameImg, 0, 0, W, H); const fd = x.getImageData(0, 0, W, H).data;
      const wall = new Uint8Array(N); for (let i = 0; i < N; i++) if (fd[i * 4 + 3] > 20) wall[i] = 1;
      const seen = new Uint8Array(N), st = [];
      const L = seed ? { x: seed.x * W, y: seed.y * H, w: 0, h: 0 } : B.logo || { x: W / 4, y: H / 3, w: 1, h: 1 }; let s0 = Math.round(L.y + L.h / 2) * W + Math.round(L.x + L.w / 2);
      while (wall[s0] && s0 < N - 1) s0++;
      seen[s0] = 1; st.push(s0);
      while (st.length) { const i = st.pop(), y = (i / W) | 0, xx = i - y * W;
        for (const j of [xx > 0 ? i - 1 : -1, xx < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) if (j >= 0 && !wall[j] && !seen[j]) { seen[j] = 1; st.push(j); } }
      for (let pass = 0; pass < 2; pass++) { const add = []; for (let i = 0; i < N; i++) if (!seen[i]) { const y = (i / W) | 0, xx = i - y * W;   // run under the drawn line
        if ((xx > 0 && seen[i - 1]) || (xx < W - 1 && seen[i + 1]) || (y > 0 && seen[i - W]) || (y < H - 1 && seen[i + W])) add.push(i); } add.forEach((i) => (seen[i] = 1)); }
      const im = x.createImageData(W, H); let x0 = W, y0 = H, x1 = 0, y1 = 0;
      for (let i = 0; i < N; i++) if (seen[i]) { im.data[i * 4 + 3] = 255; const y = (i / W) | 0, xx = i - y * W; if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      x.clearRect(0, 0, W, H); x.putImageData(im, 0, 0);
      B[key] = { img: c, box: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } };
    }
    const k = T.w / B.w, b = B[key].box;
    return { img: B[key].img, k, box: { x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k } };
  }
  // the seam line: through the panel's centre at the chosen height, never across the logo
  function seamLine(T, C) {
    // the barrel: the logo is on its top, so the split goes level round the body, halfway down; the top stays the top leather.
    // the valuables pouch: front and back in their own leathers, the seam along the bottom (the fold)
    // the wine tote: a straight seam round the body, the bottom quarter in the second leather (its base disc too)
    const barrel = isBarrel(T.product), fold = T.product === "Valuables Pouch", tote = T.product === "Wine Tote";
    const F = barrel ? frontPanel(T, { x: 0.5, y: 0.78 }) : fold ? frontPanel(T, { x: 0.5, y: 0.5 }) : tote ? frontPanel(T, { x: 0.5, y: 0.7 }) : frontPanel(T), b = F.box, ppi = T.pxPerInch || 60;
    const t = fold || tote || barrel ? 0 : Math.tan(((C.angle || 0) * Math.PI) / 180);
    const cx = b.x + b.w / 2; let cy = b.y + b.h * (barrel || fold ? 0.5 : tote ? 0.75 : C.height == null ? 0.56 : C.height);
    const yAt = (xx) => cy - (xx - cx) * t;   // + angle: higher on the right
    if (T.logo && !barrel && !fold && !tote) {   // keep the seam 0.3" clear of the logo as drawn (its size slider included): below it, or above
      const k = C.logoScale || 1, L0 = T.logo, L = { x: L0.x + L0.w / 2 - (L0.w * k) / 2, y: L0.y + L0.h / 2 - (L0.h * k) / 2, w: L0.w * k, h: L0.h * k }, g = 0.3 * ppi;
      const below = L.y + L.h + g - Math.min(yAt(L.x), yAt(L.x + L.w));   // shift needed to pass under the logo
      const above = Math.max(yAt(L.x), yAt(L.x + L.w)) - (L.y - g);          // shift needed to pass over it
      if (below > 0 && above > 0) {
        const roomBelow = b.y + b.h - (cy + below), roomAbove = cy - above - b.y;
        cy += roomBelow >= b.h * 0.22 || roomBelow >= roomAbove ? below : -above;   // the side with a decent piece left
      }
    }
    return { F, cx, cy, t, yAt: (xx) => cy - (xx - cx) * t, x0: b.x - ppi, x1: b.x + b.w + ppi };
  }
  // Split on the back too (Driver, Fairway, Hybrid): the back panel is the front's shape this far across the sheet,
  // and gets the same seam at the same height and angle
  const CB_BACK_DX = { Driver: 10.5, Fairway: 7, Hybrid: 7 };
  function backSeam(T, C, S) {
    if (!C.back || !CB_BACK_DX[T.product]) return null;
    const ppi = T.pxPerInch || 60, dx = CB_BACK_DX[T.product] * ppi, b = S.F.box;
    const F = frontPanel(T, { x: (b.x + b.w / 2 + dx) / T.w, y: (b.y + b.h * 0.6) / T.h });
    // mirrored: the back's left edge is sewn to the front's right edge, so a slanted seam slants the other way and
    // meets the front's seam at both side seams
    const cxB = S.cx + dx;
    return { F, cx: cxB, cy: S.cy, t: -S.t, yAt: (xx) => S.yAt(S.cx - (xx - cxB)), x0: S.x0 + dx, x1: S.x1 + dx, back: true };
  }
  // a whole piece in the second leather instead of a seam: the zipper pouch's back, the range finder case's gusset
  const PANEL_SPLIT = { "Zipper Pouch": { x: 0.5, y: 0.73 }, "Range Finder Case": { x: 0.694, y: 0.5 } };
  function drawColorBlock(ctx, T, C, ppi) {
    if (PANEL_SPLIT[T.product]) {
      const R = frontPanel(T, PANEL_SPLIT[T.product]), c = makeCanvas(T.w, T.h), x = c.getContext("2d");
      x.fillStyle = matStyle(x, C.bottom, ppi); x.fillRect(0, 0, T.w, T.h); x.fillStyle = grain(x); x.fillRect(0, 0, T.w, T.h);
      x.globalCompositeOperation = "destination-in"; x.drawImage(R.img, 0, 0, T.w, T.h);
      ctx.drawImage(c, 0, 0); freeCanvas(c);
      const F = frontPanel(T), f = makeCanvas(T.w, T.h), y = f.getContext("2d");   // the logo's piece in the first leather
      y.fillStyle = matStyle(y, C.top, ppi); y.fillRect(0, 0, T.w, T.h); y.fillStyle = grain(y); y.fillRect(0, 0, T.w, T.h);
      y.globalCompositeOperation = "destination-in"; y.drawImage(F.img, 0, 0, T.w, T.h);
      ctx.drawImage(f, 0, 0); freeCanvas(f);
      return;
    }
    const S0 = seamLine(T, C), W = T.w, H = T.h;
    for (const S of [S0, backSeam(T, C, S0)].filter(Boolean)) {
    const F = S.F;
    const c = makeCanvas(W, H), x = c.getContext("2d");
    x.fillStyle = matStyle(x, C.top, ppi); x.fillRect(0, 0, W, H);
    x.save(); x.beginPath(); x.moveTo(S.x0, S.yAt(S.x0)); x.lineTo(S.x1, S.yAt(S.x1)); x.lineTo(S.x1, H + ppi); x.lineTo(S.x0, H + ppi); x.closePath(); x.clip();
    x.fillStyle = matStyle(x, C.bottom, ppi); x.fillRect(0, 0, W, H); x.restore();
    x.fillStyle = grain(x); x.fillRect(0, 0, W, H);
    // French seam: no stitches on the outside, the leather rolls into a clean sunken line
    const seam = (style, w, blur, dy) => { x.save(); x.filter = blur ? `blur(${blur}px)` : "none"; x.strokeStyle = style; x.lineWidth = w; x.lineCap = "round";
      x.beginPath(); x.moveTo(S.x0, S.yAt(S.x0) + dy); x.lineTo(S.x1, S.yAt(S.x1) + dy); x.stroke(); x.restore(); };
    seam("rgba(0,0,0,.45)", ppi * 0.07, ppi * 0.05, ppi * 0.015);
    seam("rgba(255,255,255,.18)", ppi * 0.025, ppi * 0.02, -ppi * 0.04);
    seam("rgba(0,0,0,.6)", Math.max(1, ppi * 0.014), 0, 0);
    x.globalCompositeOperation = "destination-in"; x.drawImage(F.img, 0, 0, W, H);
    ctx.drawImage(c, 0, 0); freeCanvas(c);
    }
    if (T.product === "Wine Tote") {   // the base disc matches the bottom leather
      const D = frontPanel(T, { x: 0.5, y: 0.13 }), d = makeCanvas(W, H), z = d.getContext("2d");
      z.fillStyle = matStyle(z, C.bottom, ppi); z.fillRect(0, 0, W, H); z.fillStyle = grain(z); z.fillRect(0, 0, W, H);
      z.globalCompositeOperation = "destination-in"; z.drawImage(D.img, 0, 0, W, H);
      ctx.drawImage(d, 0, 0); freeCanvas(d);
    }
  }
  // the two cut pieces for production: each runs 3/8" past the seam; cut line black, sew line red dashes
  function colorBlockPieces(T, C) {
    if (PANEL_SPLIT[T.product]) return null;   // whole pieces: cut from the usual pattern
    const S0 = seamLine(T, C), ppi = T.pxPerInch || 60, A = SEAM_ALLOWANCE_IN * ppi, W = T.w, H = T.h;
    const cosA = Math.cos(Math.atan(S0.t)), off = A / cosA;   // vertical offset for a perpendicular 3/8"
    const all = [];
    for (const S of [S0, backSeam(T, C, S0)].filter(Boolean)) {
    const F = S.F;
    const piece = (top) => {
      const c = makeCanvas(W, H), x = c.getContext("2d");
      x.beginPath();
      if (top) { x.moveTo(S.x0, -ppi); x.lineTo(S.x1, -ppi); x.lineTo(S.x1, S.yAt(S.x1) + off); x.lineTo(S.x0, S.yAt(S.x0) + off); }
      else { x.moveTo(S.x0, S.yAt(S.x0) - off); x.lineTo(S.x1, S.yAt(S.x1) - off); x.lineTo(S.x1, H + ppi); x.lineTo(S.x0, H + ppi); }
      x.closePath(); x.fill(); x.globalCompositeOperation = "destination-in"; x.drawImage(F.img, 0, 0, W, H);
      return c;
    };
    const out = [piece(true), piece(false)].map((m, i) => {
      const mat = i ? C.bottom : C.top, B0 = F.box, pad = Math.round(ppi * 0.3);
      const yl = S.yAt(B0.x), yr = S.yAt(B0.x + B0.w);   // this piece's own height: panel edge to 3/8" past the seam
      const b = i ? { x: B0.x, w: B0.w, y: Math.max(B0.y, Math.min(yl, yr) - off - 2), h: 0 } : { x: B0.x, w: B0.w, y: B0.y, h: 0 };
      b.h = i ? B0.y + B0.h - b.y : Math.min(B0.y + B0.h, Math.max(yl, yr) + off + 2) - B0.y;
      const c = makeCanvas(Math.round(b.w + pad * 2), Math.round(b.h + pad * 2)), x = c.getContext("2d");
      x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
      const ox = pad - b.x, oy = pad - b.y, lw = Math.max(1, ppi / 60 * 1.2);
      const ink = makeCanvas(W, H), ix = ink.getContext("2d"); ix.drawImage(m, 0, 0); ix.globalCompositeOperation = "source-in"; ix.fillStyle = "#000"; ix.fillRect(0, 0, W, H);
      for (let a = 0; a < 8; a++) x.drawImage(ink, ox + Math.cos((a * Math.PI) / 4) * lw, oy + Math.sin((a * Math.PI) / 4) * lw);   // the cut line
      const tint = makeCanvas(W, H), tx = tint.getContext("2d"); tx.drawImage(m, 0, 0); tx.globalCompositeOperation = "source-in";
      tx.fillStyle = `rgb(${mat.rgb.map((v) => Math.round(v * 0.22 + 255 * 0.78)).join(",")})`; tx.fillRect(0, 0, W, H);
      x.drawImage(tint, ox, oy);
      x.save(); x.beginPath(); x.rect(0, 0, c.width, c.height); x.clip();   // sew line on the seam itself
      const cl = makeCanvas(W, H), cx2 = cl.getContext("2d"); cx2.strokeStyle = "#c62828"; cx2.lineWidth = lw * 2; cx2.setLineDash([ppi * 0.15, ppi * 0.1]);
      cx2.beginPath(); cx2.moveTo(S.x0, S.yAt(S.x0)); cx2.lineTo(S.x1, S.yAt(S.x1)); cx2.stroke(); cx2.globalCompositeOperation = "destination-in"; cx2.drawImage(m, 0, 0);
      x.drawImage(cl, ox, oy); x.restore();
      x.fillStyle = "#111"; x.font = `600 ${Math.round(ppi * 0.28)}px Helvetica, Arial, sans-serif`;
      x.fillText(`${T.product} · ${S.back ? "back" : "front"} ${i ? "bottom" : "top"} piece · ${mat.name}`, pad, pad * 0.8);
      return c;
    });
    all.push(...out);
    }
    const gap = Math.round(ppi * 0.4), Wt = Math.max(...all.map((o) => o.width)), c = makeCanvas(Wt, all.reduce((h, o) => h + o.height + gap, -gap)), x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
    let yy = 0; all.forEach((o) => { x.drawImage(o, 0, yy); yy += o.height + gap; });
    return c;
  }
  // distance (in px) from every front-panel pixel to the panel edge: two-pass chamfer, working size, cached
  function panelDistance(B) {
    if (B._frontDist) return B._frontDist;
    const F = frontPanel(B), W = B.w, H = B.h, c = makeCanvas(W, H), x = c.getContext("2d"); x.drawImage(F.img, 0, 0, W, H);
    const a = x.getImageData(0, 0, W, H).data, D = new Float32Array(W * H), INF = 1e9;
    for (let i = 0; i < W * H; i++) D[i] = a[i * 4 + 3] > 127 ? INF : 0;
    const s2 = Math.SQRT2;
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) { const i = y * W + xx; if (!D[i]) continue; let v = D[i];
      if (xx > 0) v = Math.min(v, D[i - 1] + 1); if (y > 0) { v = Math.min(v, D[i - W] + 1); if (xx > 0) v = Math.min(v, D[i - W - 1] + s2); if (xx < W - 1) v = Math.min(v, D[i - W + 1] + s2); } D[i] = v; }
    for (let y = H - 1; y >= 0; y--) for (let xx = W - 1; xx >= 0; xx--) { const i = y * W + xx; if (!D[i]) continue; let v = D[i];
      if (xx < W - 1) v = Math.min(v, D[i + 1] + 1); if (y < H - 1) { v = Math.min(v, D[i + W] + 1); if (xx < W - 1) v = Math.min(v, D[i + W + 1] + s2); if (xx > 0) v = Math.min(v, D[i + W - 1] + s2); } D[i] = v; }
    return (B._frontDist = D);
  }
  // the hole centres, in working-size template px (scaled up for print-size flats)
  function perfHoles(T, P, logoScale) {
    const B = T._lo || T, key = [P.fade || 1, logoScale].join("|");
    if (B._perf && B._perf.key === key) return B._perf.holes;
    const W = B.w, H = B.h, ppi = B.pxPerInch || 60, D = panelDistance(B), F = frontPanel(B), bx = F.box;
    const mode = PERF_MODE[B.product] || "up", pw = P.fade || 1;
    const L = B.logo, lw = L.w * logoScale, lh = L.h * logoScale, lcx = L.x + L.w / 2, lcy = L.y + L.h / 2;
    const at = (x, y) => { const xi = Math.round(x), yi = Math.round(y); return xi < 0 || yi < 0 || xi >= W || yi >= H ? 0 : D[yi * W + xi]; };
    const dlogo = (x, y) => { const e = Math.hypot((x - lcx) / (lw / 2), (y - lcy) / (lh / 2)); return (Math.max(0, e - 1) * Math.min(lw, lh) / 2) / ppi; };
    let top = bx.y, bot = bx.y + bx.h;
    let fold = null; if (B.product === "Valuables Pouch") { fold = (top + bot) / 2; bot = fold; }   // one piece folded at the bottom: front = top half
    const dseam = (x, y) => { let d = at(x, y) / ppi; if (fold != null) d = Math.min(d, (fold - y) / ppi); return d; };
    const p = PERF_PITCH_IN * ppi, cx = bx.x + bx.w / 2;
    let ytop = mode === "up" ? Math.min(bot, lcy + lh / 2 + 0.15 * ppi) : top; const span = Math.max(1, bot - ytop);
    const ylog = lcy - lh / 2 - 0.2 * ppi;
    const topW = B.product === "Zipper Pouch" ? lw + 0.5 * ppi : 1.85 * ppi;
    const rowEdge = (y) => { let a = W, b = -1; const yi = Math.round(y); for (let x = 0; x < W; x++) if (D[yi * W + x] > 0) { if (x < a) a = x; b = x; } return Math.max(Math.abs(a - lcx), Math.abs(b - lcx)); };
    const cands = [];
    for (let r = 0; ; r++) {
      const y = bot - r * p; if (y < ytop) break;
      const t = (y - ytop) / span, edge = mode === "sides" ? rowEdge(y) - topW / 2 : 0;
      for (let c = -80; c <= 80; c++) {
        const x = cx + c * p;
        if (dseam(x, y) < PERF_INSET_IN || dlogo(x, y) < 0.25) continue;
        let dens;
        if (mode === "up") dens = Math.pow(Math.min(1, t * 1.05), 2.2 * pw);
        else if (mode === "down") { if (y > ylog) continue; dens = Math.pow(Math.min(1, ((ylog - y) / Math.max(1, ylog - top)) * 1.15), 1.3 * pw); }
        else { const ax = Math.abs(x - lcx) - topW / 2; if (ax < 0.15 * ppi) continue; dens = Math.pow(Math.min(1, (ax / Math.max(1, edge)) * 1.1), 2.2 * pw); }
        cands.push([x, y, (((c * 0.7548776662 + r * 0.569840291) % 1) + 1) % 1, dens]);   // an evenly spread order over the grid
      }
    }
    let m = 1; const count = () => cands.reduce((n, q) => n + (q[2] < m * q[3] ? 1 : 0), 0);
    while (count() > PERF_MAX && m > 0.01) m *= 0.97;   // never more than 1,000 holes: thin it all evenly
    const holes = cands.filter((q) => q[2] < m * q[3]).map((q) => [q[0], q[1]]);
    B._perf = { key, holes };
    return holes;
  }
  function drawPerforation(ctx, T, P, ppi) {
    const holes = perfHoles(T, P, P.logoScale || 2.2), k = T.w / (T._lo || T).w, R = Math.max(0.55, (PERF_HOLE_MM / 25.4 / 2) * ppi), u = P.under.rgb;
    const dark = `rgb(${u.map((v) => Math.round(v * 0.45)).join(",")})`, col = `rgb(${u.join(",")})`;
    ctx.save();
    holes.forEach(([x0, y0]) => { const x = x0 * k, y = y0 * k;
      ctx.fillStyle = dark; ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(x, y + R * 0.18, R * 0.8, R * 0.8, 0, 0, Math.PI * 2); ctx.fill(); });
    ctx.restore();
  }
  // laser file: every hole at its exact place on the flat, 0.8 mm circles, inches (LightBurn / Illustrator)
  function perforationSvg(T, P) {
    const B = T._lo || T, ppi = B.pxPerInch || 60, holes = perfHoles(B, P, P.logoScale || 2.2), r = PERF_HOLE_MM / 25.4 / 2;
    const f = (v) => (v / ppi).toFixed(4);
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${f(B.w)}in" height="${f(B.h)}in" viewBox="0 0 ${f(B.w)} ${f(B.h)}">\n` +
      `<!-- ${B.product} Perforated: ${holes.length} holes, ${PERF_HOLE_MM} mm, positions on the flat layout -->\n<g fill="none" stroke="#000" stroke-width="0.001">\n` +
      holes.map(([x, y]) => `<circle cx="${f(x)}" cy="${f(y)}" r="${r.toFixed(4)}"/>`).join("\n") + "\n</g>\n</svg>\n";
  }
  // the plate's size and place (template px): centred on the logo spot, sized to the panel
  function plateBox(T, P) {
    const ppi = T.pxPerInch || 60, F = frontPanel(T), L = T.logo, cx = L.x + L.w / 2;
    // mallets: the plate sits 1/2" lower on the closed front than the logo spot (Justin, Dec 3)
    const cy = L.y + L.h / 2 + (/^(Mallet|Center Shaft Mallet|DF3 Mallet)$/.test(T.product) ? 0.5 * ppi : 0);
    const B = T._lo || T, k = T.w / B.w, D = panelDistance(B), yi = Math.round(cy / k);
    let a = B.w, b = -1; for (let x = 0; x < B.w; x++) if (D[yi * B.w + x] > 0) { if (x < a) a = x; b = x; }
    const pw = b > a ? ((b - a) * k) / ppi : F.box.w / ppi, prod = T.product;
    const asp = LOGO.canvas ? LOGO.canvas.width / LOGO.canvas.height : 1;   // logo width / height
    // blade / mid mallet: always the vertical plate on top; a wide logo is turned 90° to run along it
    const along = /^(Blade|Mid Mallet|Alignment Stick Cover)$/.test(prod);
    // blade / mid mallet top: turned 180° so it reads the right way up from the golfer's side (Justin, Dec 3)
    const flip = /^(Blade|Mid Mallet)$/.test(prod) ? 180 : 0;
    const orient = along ? "v" : P.orient || (asp >= 1 ? "h" : "v"), rot = (along && asp >= 1 ? 90 : 0) + flip;
    const [w, h] = PLATE_SIZES[orient];
    const m = 0.3, r = RIVET_DIA_IN / 2;                             // screw centres 0.3" in from the edges
    const pw2 = rot % 180 ? h : w, ph2 = rot % 180 ? w : h;   // the plate as the (turned) logo sees it; the logo keeps its own proportions
    // the logo sits clear of the screw heads: between the left and right pairs, or between the top and bottom pairs,
    // whichever lets it be bigger (a tall logo on an upright plate goes between top and bottom)
    const gap = 2 * (m + r + 0.06), fit = (aw, ah) => { let fw = Math.min(aw, ah * asp); return [fw, fw / asp]; };
    const A1 = fit(pw2 - gap, ph2 - 0.4), A2 = fit(pw2 - 0.4, ph2 - gap);
    let [lw, lh] = A1[0] * A1[1] >= A2[0] * A2[1] ? A1 : A2;
    const P2 = (v) => v * ppi;
    const rivets = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => [cx + sx * P2(w / 2 - m), cy + sy * P2(h / 2 - m)]);
    return { x: cx - P2(w) / 2, y: cy - P2(h) / 2, w: P2(w), h: P2(h), r: P2(Math.min(w, h) * 0.16), rivets, rr: P2(r), cx, cy,
      logo: { w: P2(Math.max(0.3, lw)), h: P2(Math.max(0.3, lh)), rot }, orient };
  }
  function drawRivetedPlate(ctx, T, P, ppi) {
    const b = plateBox(T, P), f = RIVET_FINISHES[P.rivet] || RIVET_FINISHES.nickel;
    const shape = (c) => { c.beginPath(); c.roundRect(b.x, b.y, b.w, b.h, b.r); };
    ctx.save(); ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = ppi * 0.08; ctx.shadowOffsetX = ppi * 0.03; ctx.shadowOffsetY = ppi * 0.05;
    ctx.fillStyle = matStyle(ctx, P.plate, ppi); shape(ctx); ctx.fill(); ctx.restore();
    ctx.save(); shape(ctx); ctx.clip(); ctx.fillStyle = grain(ctx); ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.strokeStyle = "rgba(0,0,0,.25)"; ctx.lineWidth = Math.max(1, ppi * 0.02); shape(ctx); ctx.stroke(); ctx.restore();   // cut edge
    b.rivets.forEach(([x, y], i) => {   // 8 mm flat-head screws: a flat face, a narrow bevel, a straight slot
      const r = b.rr;
      ctx.save(); ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = r * 0.35; ctx.shadowOffsetX = r * 0.12; ctx.shadowOffsetY = r * 0.2;
      ctx.fillStyle = f[1]; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      const g = ctx.createLinearGradient(x - r, y - r, x + r, y + r); g.addColorStop(0, f[2]); g.addColorStop(0.5, f[0]); g.addColorStop(1, f[1]);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 0.86, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = f[0]; ctx.beginPath(); ctx.arc(x, y, r * 0.74, 0, Math.PI * 2); ctx.fill();   // flat face
      const a = ((b.logo && b.logo.rot) || 0) * Math.PI / 180, sw = r * 0.16, sl = r * 0.62;   // slots all lined up horizontally (with the logo, when the logo is turned)
      ctx.save(); ctx.translate(x, y); ctx.rotate(a);
      ctx.fillStyle = f[1]; ctx.fillRect(-sl, -sw / 2, sl * 2, sw);
      ctx.fillStyle = f[2]; ctx.globalAlpha = 0.6; ctx.fillRect(-sl, sw / 2, sl * 2, Math.max(0.5, sw * 0.25)); ctx.restore();
    });
  }
  // cut file for the plate: its outline and the four rivet holes, actual size (inches)
  function plateSvg(T, P) {
    const B = T._lo || T, ppi = B.pxPerInch || 60, b = plateBox(B, P), f = (v) => (v / ppi).toFixed(4), hole = SCREW_POST_IN / 2;
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${f(b.w + ppi * 0.5)}in" height="${f(b.h + ppi * 0.5)}in" viewBox="0 0 ${f(b.w + ppi * 0.5)} ${f(b.h + ppi * 0.5)}">\n` +
      `<!-- ${B.product} Riveted Plate: ${f(b.w)} x ${f(b.h)} in, 4 holes ${(hole * 2 * 25.4).toFixed(1)} mm for 8 mm flat-head screws -->\n<g fill="none" stroke="#000" stroke-width="0.002" transform="translate(0.25 0.25)">\n` +
      `<rect x="0" y="0" width="${f(b.w)}" height="${f(b.h)}" rx="${f(b.r)}" ry="${f(b.r)}"/>\n` +
      b.rivets.map(([x, y]) => `<circle cx="${f(x - b.x)}" cy="${f(y - b.y)}" r="${hole.toFixed(4)}"/>`).join("\n") + "\n</g>\n</svg>\n";
  }
  // Diagonal Stripes: groups of one or two thin embroidered lines across the front panel only, at an angle, spaced so
  // the logo sits in the gap between two groups (the lines stop short of it)
  // the whole cut piece(s) the stripes go on: the pieces inside the flat's outline that the front mask mostly covers,
  // filled right out to the cut line (the hand-painted front masks stop short of the edges, which left gaps in the lines)
  function diagonalMask(T0) {
    if (T0._diagMask) return T0._diagMask;
    const W = T0.w, H = T0.h, front = T0.patternImgs && (T0.patternImgs.marks || T0.patternImgs.front);   // range finder: the flap too
    const c = makeCanvas(W, H), x = c.getContext("2d");
    if (!T0.frameImg || !front) return (T0._diagMask = front || null);
    x.drawImage(T0.frameImg, 0, 0, W, H);
    const line = x.getImageData(0, 0, W, H).data;
    x.clearRect(0, 0, W, H); x.drawImage(front, 0, 0, W, H);
    const fr = x.getImageData(0, 0, W, H).data;
    const N = W * H, lab = new Int32Array(N), q = new Int32Array(N);   // 0 unvisited, -1 line, -2 outside, >0 piece
    for (let i = 0; i < N; i++) if (line[i * 4 + 3] > 40) lab[i] = -1;
    const fill = (seeds, id) => {
      let h = 0, t = 0, n = 0, hit = 0;
      seeds.forEach((i) => { if (!lab[i]) { lab[i] = id; q[t++] = i; } });
      while (h < t) {
        const i = q[h++]; n++; if (fr[i * 4 + 3] > 128) hit++;
        const px = i % W;
        if (px > 0 && !lab[i - 1]) { lab[i - 1] = id; q[t++] = i - 1; }
        if (px < W - 1 && !lab[i + 1]) { lab[i + 1] = id; q[t++] = i + 1; }
        if (i >= W && !lab[i - W]) { lab[i - W] = id; q[t++] = i - W; }
        if (i < N - W && !lab[i + W]) { lab[i + W] = id; q[t++] = i + W; }
      }
      return { n, hit };
    };
    const edge = [];
    for (let px = 0; px < W; px++) edge.push(px, N - W + px);
    for (let py = 0; py < H; py++) edge.push(py * W, py * W + W - 1);
    fill(edge, -2);
    const keep = new Set();
    let id = 1;
    for (let i = 0; i < N; i++) if (!lab[i]) { const r = fill([i], id); if (r.n > 400 && r.hit / r.n > 0.3) keep.add(id); id++; }
    if (!keep.size) return (T0._diagMask = front);
    const out = x.createImageData(W, H);
    for (let i = 0; i < N; i++) {
      let on = keep.has(lab[i]);
      if (!on && lab[i] === -1) { const px = i % W; on = (px > 1 && keep.has(lab[i - 2])) || (px < W - 2 && keep.has(lab[i + 2])) || keep.has(lab[i - 2 * W]) || keep.has(lab[i + 2 * W]); }   // over the cut line
      if (on || fr[i * 4 + 3] > 128) out.data[i * 4 + 3] = 255;   // and never less than the front mask itself (a piece whose outline doesn't close)
    }
    x.clearRect(0, 0, W, H); x.putImageData(out, 0, 0);
    return (T0._diagMask = c);
  }
  function drawDiagonal(ctx, T, P, ppi) {
    const front = T.patternImgs && T.patternImgs.front;
    if (!front) return;
    const mask = diagonalMask(T._lo || T) || front;
    const c = makeCanvas(T.w, T.h), x = c.getContext("2d");
    const L = T.logo, cx = L ? L.x + L.w / 2 : T.w / 2, cy = L ? L.y + L.h / 2 : T.h / 2, R = Math.hypot(T.w, T.h);
    const sp = Math.max(0.2, P.spacing || 1.1) * ppi, pair = Math.max(0, P.pair || 0) * ppi, lw = Math.max(1, (P.width || 0.035) * ppi);
    const n = (P.lines || 2) >= 2 ? 2 : 1, group = (n - 1) * pair;
    x.translate(cx, cy); x.rotate((-(P.angle == null ? 35 : P.angle) * Math.PI) / 180);
    for (let k = -Math.ceil(R / sp) - 1; k <= Math.ceil(R / sp) + 1; k++) {
      const v0 = (k + 0.5) * sp - group / 2;   // the logo's centre falls halfway between two groups
      for (let j = 0; j < n; j++) { x.fillStyle = (P.colors || [])[j] || (P.colors || [])[0] || "#c9a45c"; x.fillRect(-R, v0 + j * pair - lw / 2, 2 * R, lw); }
    }
    x.setTransform(1, 0, 0, 1, 0, 0);
    // the lines run right under the logo, no gap around it (Justin, Dec 10)
    x.globalCompositeOperation = "destination-in"; x.drawImage(mask, 0, 0, T.w, T.h);
    ctx.save(); ctx.shadowColor = "rgba(0,0,0,.35)"; ctx.shadowBlur = Math.max(1, ppi * 0.02); ctx.shadowOffsetY = Math.max(0.5, ppi * 0.01);   // sewn on, a touch raised
    ctx.drawImage(c, 0, 0); ctx.restore();
    c.width = c.height = 0;
  }
  function renderTemplate(T, mats, opts) {
    const cv = makeCanvas(T.w, T.h), ctx = cv.getContext("2d"), ppi = T.pxPerInch || 60;
    // mats = [back panel, camo base, camo mid, camo top]; body fill first, then the camo pieces
    ctx.fillStyle = matStyle(ctx, mats[0], ppi); ctx.fillRect(0, 0, T.w, T.h); ctx.fillStyle = grain(ctx); ctx.fillRect(0, 0, T.w, T.h);
    if (opts.colorblock && T.frameImg) drawColorBlock(ctx, T, opts.colorblock, ppi);
    if (opts.perf && T.frameImg) drawPerforation(ctx, T, opts.perf, ppi);
    if (opts.plate && T.frameImg && T.logo) drawRivetedPlate(ctx, T, opts.plate, ppi);
    if (opts.backMat && T.patternImgs && T.patternImgs.back) maskFill(ctx, T, T.patternImgs.back, matStyle(ctx, opts.backMat, ppi), false);   // logo pattern: back panel in its own leather
    const isStars = (i) => T.design === "flag" && T.slots && T.slots[i] && /star/i.test(T.slots[i].name || "");
    T.slotImgs.forEach((im, i) => { if (!im) return;
      if (isStars(i)) embroideryFill(ctx, T, im, mats[(i + 1) % mats.length], ppi);   // the flag's stars are embroidered, not leather
      else maskFill(ctx, T, im, matStyle(ctx, mats[(i + 1) % mats.length], ppi), !T.printed); });   // printed camo: no raised edges
    if (T.slotImgs.length && !T.printed && (!T.design || T.design === "flag") && opts.camoStitch !== false) drawCamoStitches(ctx, T, mats, ppi);   // sewn camo and the flag: zigzag round every shape
    if (T.patternImgs && opts.pattern && LOGO.canvas) drawLogoPattern(ctx, T, opts.pattern, ppi);
    if (T.camotext && opts.camotext && T.camoTile) drawCamoText(ctx, T, opts.camotext, ppi);
    if (T.camotext && opts.logoscatter && T.camoMaskImg) drawLogoScatter(ctx, T, opts.logoscatter, mats, opts, ppi);
    if (T.patternImgs && opts.number) drawNumber(ctx, T, opts.number, ppi);
    if (T.paintImgs && opts.paint && opts.paint.img) drawPainting(ctx, T, opts.paint, { img: opts.paint.img, sx: 0, sy: 0, sw: 1, sh: 1 });
    if (T.stripeMaskImg && opts.stripes) {   // Silver Britches-style stripes through the logo spot, zigzag-stitched
      const S = T.stripes, c = makeCanvas(T.w, T.h), x = c.getContext("2d"), L = T.w + T.h;
      const total = S.widths.reduce((a, b) => a + b, 0);
      x.save(); x.translate(S.cx, S.cy); x.rotate(((S.angle || 0) * Math.PI) / 180);
      let off = -total / 2;
      const amp = ppi * 0.09, per = ppi * 0.15;   // zigzag ~0.18" wide, 0.15" repeat
      x.lineWidth = Math.max(1.2, ppi * 0.035); x.lineJoin = "miter";
      S.widths.forEach((w, i) => {
        const m = opts.stripes[i % opts.stripes.length];
        x.fillStyle = matStyle(x, m, ppi); x.fillRect(off, -L, w, 2 * L);
        // each stripe is zigzag-stitched along both edges in a slightly darker shade of its own colour
        x.strokeStyle = tonalThread(m.rgb);   // tonal: the same colour, just a touch darker
        [off + amp * 1.1, off + w - amp * 1.1].forEach((e) => {
          x.beginPath();
          for (let y = -L, j = 0; y <= L; y += per / 2, j++) { const xx = e + (j % 2 ? amp : -amp); if (j === 0) x.moveTo(xx, y); else x.lineTo(xx, y); }
          x.stroke();
        });
        off += w;
      });
      x.restore();
      x.globalCompositeOperation = "destination-in"; x.drawImage(T.stripeMaskImg, 0, 0);
      ctx.save(); ctx.shadowColor = "rgba(0,0,0,.35)"; ctx.shadowBlur = pxk(2); ctx.shadowOffsetY = pxk(1); ctx.drawImage(c, 0, 0); ctx.restore();
    }
    if (T.quiltShadeImg && !opts.pinstripe && !opts.stockPrint) {   // quilted: puffed pockets (multiply), then the stitching in the thread colour
      const q = opts.quilt || {}, gen = q.pattern && q.pattern !== "diamond" ? quiltImages(T, q.pattern, q.size) : null;
      const shade = gen ? gen.shade : T.quiltShadeImg;
      // one soft pass: the puff reads without the leather looking discoloured
      ctx.save(); ctx.globalCompositeOperation = "multiply"; ctx.globalAlpha = gen ? 1 : 0.6; ctx.drawImage(shade, 0, 0); ctx.restore();
      if (gen && gen.perf) { ctx.save(); ctx.globalAlpha = 0.55; ctx.globalCompositeOperation = "multiply"; { const t = tint(gen.perf, "#000000", T.w, T.h); ctx.drawImage(t, 0, 0); t.width = t.height = 0; } ctx.restore(); }
      if (gen || T.quiltStitchImg) drawQuiltThread(ctx, T, opts.thread || "#f2efe8", gen);
    }
    if (opts.pinstripe) {   // Pinstripe (River Club): thin printed lines down the whole cover
      const P = opts.pinstripe, gap = ppi * (P.gap || 0.4), lw = Math.max(1, ppi * (P.width || 0.025));
      // zones: panels laid out turned in the flat (blade / mid mallet sides) get their stripes turned to match
      if (T.pinFan) {   // blade / mid mallet: the middle stripe straight up the flat, the others fanning out from a point above
        // so the outermost ones run parallel to the flat's slanted sides
        const F = T.pinFan, vx = F.cx, vy = F.vy, ry = F.ry || T.h / 2, d = ry - vy, dt = gap / d, L = (T.w + T.h) * 3;
        ctx.save(); ctx.strokeStyle = P.color; ctx.lineWidth = lw;
        const n = Math.ceil(Math.atan2(T.w, d) / dt) + 2;
        for (let i = -n; i <= n; i++) { const t = i * dt; ctx.beginPath(); ctx.moveTo(vx, vy); ctx.lineTo(vx + Math.sin(t) * L, vy + Math.cos(t) * L); ctx.stroke(); }
        ctx.restore();
      }
      const axes = P.center && !T.pinFan && !T.pinZones ? T.quiltAxes : null;
      if (axes) {   // a stripe down the middle of each panel, the rest out from it
        ctx.save(); ctx.fillStyle = P.color;
        const lines = (a, x0, x1, y0, y1) => { for (let k = Math.ceil((x0 - a) / gap); a + k * gap < x1; k++) ctx.fillRect(a + k * gap - lw / 2, y0, lw, y1 - y0); };
        if (PIN_BANDS[T.product]) PIN_BANDS[T.product].forEach(([y0, y1, a]) => lines(a * T.w, 0, T.w, y0 * T.h, y1 * T.h));
        else axes.forEach((a, i) => lines(a, i ? (axes[i - 1] + a) / 2 : 0, i < axes.length - 1 ? (a + axes[i + 1]) / 2 : T.w, 0, T.h));
        ctx.restore();
      }
      const zones = T.pinFan || axes ? [] : T.pinZones || [{ box: [0, 0, T.w, T.h], angle: 0 }];
      zones.forEach((z) => {
        const pts = z.poly || [[z.box[0], z.box[1]], [z.box[2], z.box[1]], [z.box[2], z.box[3]], [z.box[0], z.box[3]]];
        const cx = pts.reduce((a, q) => a + q[0], 0) / pts.length, cy = pts.reduce((a, q) => a + q[1], 0) / pts.length, L = T.w + T.h;
        ctx.save(); ctx.beginPath(); pts.forEach(([a, b], i) => (i ? ctx.lineTo(a, b) : ctx.moveTo(a, b))); ctx.closePath(); ctx.clip();
        if (z.angle) { ctx.translate(cx, cy); ctx.rotate((z.angle * Math.PI) / 180); }   // straight zones keep one phase so the stripes line up across them
        ctx.fillStyle = P.color;
        for (let xx = -L + gap / 2; xx < L; xx += gap) ctx.fillRect(xx - lw / 2, -L, lw, 2 * L);
        ctx.restore();
      });
    }
    if (opts.diagonal) drawDiagonal(ctx, T, opts.diagonal, ppi);
    // pieces that stay plain leather: repainted after the quilting / pinstripes
    if (T.plainImg && (opts.pinstripe || (T.quiltShadeImg && !opts.stockPrint))) maskFill(ctx, T, T.plainImg, matStyle(ctx, mats[0], ppi), false);
    if (opts.stockPrint) drawStockPrint(ctx, T, opts.stockPrint, ppi);
    if (T.tartanImgs && opts.tartan) {   // tartan: straight stitch lines, one thread colour per layer
      T.tartanImgs.forEach((im, i) => {
        const c = makeCanvas(T.w, T.h), x = c.getContext("2d");
        x.drawImage(im, 0, 0); x.globalCompositeOperation = "source-in"; x.fillStyle = opts.tartan[i % opts.tartan.length]; x.fillRect(0, 0, T.w, T.h);
        ctx.save(); ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = pxk(1); ctx.shadowOffsetY = pxk(0.7); ctx.drawImage(c, 0, 0); ctx.restore();
      });
    }
    if (T.frameImg) ctx.drawImage(T.frameImg, 0, 0);
    if (T.stitchOutImg && mats[0]) tintDraw(ctx, T, T.stitchOutImg, tonalThread(mats[0].rgb));   // outside: a shade darker than the leather
    if (T.stitchInImg) tintDraw(ctx, T, T.stitchInImg, tonalThread((T.stitches && T.stitches.inRgb) || [23, 23, 23]));   // inside: a shade darker than the black lining
    if (T.furImg && opts.fur) maskFill(ctx, T, T.furImg, matStyle(ctx, opts.fur, ppi), true);
    if (T.handlesImg) maskFill(ctx, T, T.handlesImg, matStyle(ctx, opts.handles || mats[0], ppi), false);
    // Logo on the back (Driver, Fairway, Hybrid): the back panel is the same shape as the front, this far across
    // the sheet (centre to centre, measured on every template: Driver 10.5", Fairway and Hybrid 7")
    const backDx = opts.logoBack ? ({ Driver: 10.5, Fairway: 7, Hybrid: 7 }[T.product] || 0) * (T.pxPerInch || 60) : 0;
    if (T.patch && opts.patch) { ctx.save(); ctx.translate(backDx, 0); drawPatch(ctx, T, opts.patch, ppi); ctx.restore(); }
    if (T.scatter && LOGO.canvas) {   // scattered logo print (Farmington style): one colour, each mark turned
      const k = Math.min(opts.logoScale || 1, 1.15);   // the size slider can't push marks into each other
      T.scatter.forEach((m) => drawLogo(ctx, m.x, m.y, m.w * k, m.w * k, mats[0], { tint: opts.scatterTint, rot: m.rot, flat: true }));
    }
    if (T.patternImgs && opts.number && LOGO.canvas) {   // Old School Number: logo under the number
      const G = numberLogoPlace(T, opts.number, T.pxPerInch || 60, opts.logoScale);
      drawLogo(ctx, G.x, G.y, G.w, G.h, mats[0], { rot: G.rot, m: G.m, tint: opts.oneColor ? pickThread({ body: mats[0], accent: mats[1], trim: mats[2], extra: mats[3] }) : null });
    }
    if (T.logo && LOGO.canvas && (!T.patternImgs || (opts.pattern && opts.pattern.emboss) || opts.diagonal || opts.zigzag) && !opts.noLogo && (!T.patch || opts.perf || opts.plate || opts.colorblock)) {
      const s = opts.logoScale, g = T.logoGround >= 0 ? mats[(T.logoGround + 1) % mats.length] : mats[0];
      const c = { body: mats[0], accent: mats[1], trim: mats[2], extra: mats[3] };
      // T.logos: more than one logo spot (painted blade: one on each side; painted mallet: on the tab, upside down)
      if (opts.plate) { const pb = plateBox(T, opts.plate);
        // Logo size works on the plate too: 220% is the fitted size between the screws; bigger grows it out to the
        // plate's edge (0.15" margin), smaller shrinks it
        const turned = (pb.logo.rot || 0) % 180 !== 0, room = 0.3 * ppi;
        const capW = (turned ? pb.h : pb.w) - room, capH = (turned ? pb.w : pb.h) - room;
        const k = Math.min((s || 2.2) / 2.2, capW / pb.logo.w, capH / pb.logo.h);
        drawLogo(ctx, pb.cx, pb.cy, pb.logo.w * k, pb.logo.h * k, g, { tint: opts.oneColor ? pickThread({ ...c, body: g }) : null, rot: pb.logo.rot }); }
      else (T.logos || [T.logo]).forEach((L) =>
        drawLogo(ctx, backDx + L.x + L.w / 2 + ((opts.logoAt && opts.logoAt.dx) || 0) * ppi, L.y + L.h / 2 + ((opts.logoAt && opts.logoAt.dy) || 0) * ppi, L.w * s, L.h * s, g, { tint: opts.oneColor ? pickThread({ ...c, body: g }) : null, rot: L.rot || 0, m: L.m, zigzag: opts.zigzag }));
    }
    return cv;
  }

  /* ----- 3D proof: flat layout -> product views via per-pixel UV map ----- */
  const furPxCache = new Map();
  function furTexture(fur, w, h, ppi) {
    // fur tile resampled to the proof's pixel scale, so tie-dye / tiger / custom prints read correctly
    const key = fur.id + ":" + w + "x" + h;
    if (furPxCache.has(key)) return furPxCache.get(key);
    let data = null;   // null = tint the fur shading with fur.rgb (solid furs)
    if (!fur.solid && fur.img && fur.img.width) {
      const c = makeCanvas(w, h), x = c.getContext("2d");
      const p = x.createPattern(fur.img, "repeat");
      p.setTransform(new DOMMatrix().scale((ppi * (fur.tileInches || 2.1)) / fur.img.width));
      x.fillStyle = p; x.fillRect(0, 0, w, h);
      data = x.getImageData(0, 0, w, h).data;
    }
    furPxCache.set(key, data); if (furPxCache.size > 6) furPxCache.delete(furPxCache.keys().next().value);
    return data;
  }
  // where the fur lining is on the flat (alpha), so the proof keeps it its true colour
  function furMaskOf(T, flat) {
    if (!T || !T.furImg) return null;
    const key = flat.width + "x" + flat.height; T._furMasks = T._furMasks || {};
    if (T._furMasks[key]) return T._furMasks[key];
    const c = makeCanvas(flat.width, flat.height), x = c.getContext("2d"); x.drawImage(T.furImg, 0, 0, flat.width, flat.height);
    const d = x.getImageData(0, 0, flat.width, flat.height).data, m = new Uint8Array(flat.width * flat.height);
    for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3];
    return (T._furMasks[key] = m);
  }
  // Mid Mallet: the side panel's 3D map overlaps the top strip of the front and back views, so whatever is on the
  // side panel (a logo, a pattern) also showed on those strips. The side panel keeps its own area of the flat; the
  // front and back views fill that strip from the leather just below it instead.
  function ownBlock(P) {
    if (P._own !== undefined) return P._own;
    P._own = null;
    if (!/mid mallet/i.test(P.name || "") || !P.views || P.views.length < 3 || !P.views.every((v) => v.uvArr)) return null;
    let si = 0; P.views.forEach((v, i) => { if (v.bbox[0] > P.views[si].bbox[0]) si = i; });
    const G = 40, cw = Math.ceil(P.contentW / G) + 1, ch = Math.ceil(P.contentH / G) + 1, own = new Uint8Array(cw * ch);
    const S = P.views[si], sn = S.bbox[2] * S.bbox[3];
    for (let i = 0; i < sn; i++) { const u = S.uvArr[i * 2]; if (u === 65535 || !S.basePx[i * 4 + 3]) continue; own[((S.uvArr[i * 2 + 1] / G) | 0) * cw + ((u / G) | 0)] = 1; }
    const core = new Uint8Array(cw * ch), R = 2;
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      if (!own[y * cw + x]) continue;
      let all = 1;
      for (let dy = -R; dy <= R && all; dy++) for (let dx = -R; dx <= R; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= cw || Y >= ch || !own[Y * cw + X]) { all = 0; break; } }
      core[y * cw + x] = all;
    }
    P._own = P.views.map((v, vi) => {
      if (vi === si) return null;
      const n = v.bbox[2] * v.bbox[3], m = new Uint8Array(n);
      let any = 0;
      for (let i = 0; i < n; i++) { const u = v.uvArr[i * 2]; if (u === 65535) continue; if (core[((v.uvArr[i * 2 + 1] / G) | 0) * cw + ((u / G) | 0)]) { m[i] = 1; any = 1; } }
      if (!any) return null;
      // the strip's lower edge follows the coarse grid in steps: smooth it so the fill meets the leather in a clean line
      const w = v.bbox[2], h = v.bbox[3], ed = new Float32Array(w).fill(-1), RW = 14;
      for (let x = 0; x < w; x++) for (let y = h - 1; y >= 0; y--) if (m[y * w + x]) { ed[x] = y; break; }
      m.fill(0);
      for (let x = 0; x < w; x++) {
        if (ed[x] < 0) continue;
        let t = 0, c = 0;
        for (let d = -RW; d <= RW; d++) { const X = x + d; if (X >= 0 && X < w && ed[X] >= 0) { t += ed[X]; c++; } }
        for (let y = 0, e = t / c; y <= e && y < h; y++) { const i = y * w + x; if (v.basePx[i * 4 + 3] && v.uvArr[i * 2] !== 65535) m[i] = 1; }
      }
      return m;
    });
    return P._own;
  }
  /* Where the cover's own folds catch the light: each pixel of the 3D template against the leather around it. Nothing is added
     to the shape: no glow, no dark sides (Justin, Dec 30: a round glow "doesn't look like mine"). 0 to 1, once per product. */
  function lightMap(v) {
    if (v._light) return v._light;
    const [, , w, h] = v.bbox, b = v.basePx, W1 = w + 1, sum = new Float64Array(W1 * (h + 1)), cnt = new Float64Array(W1 * (h + 1)), out = new Float32Array(w * h), R = 16;
    for (let y = 0; y < h; y++) for (let x = 0, a = 0, c = 0; x < w; x++) {
      const i = (y * w + x) * 4; if (b[i + 3] > 127) { a += b[i] + b[i + 1] + b[i + 2]; c++; }
      const k = (y + 1) * W1 + x + 1; sum[k] = sum[k - W1] + a; cnt[k] = cnt[k - W1] + c;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4; if (!b[i + 3]) continue;
      const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1), y0 = Math.max(0, y - R) * W1, y1 = Math.min(h, y + R + 1) * W1;
      const n = cnt[y1 + x1] - cnt[y0 + x1] - cnt[y1 + x0] + cnt[y0 + x0], m = (sum[y1 + x1] - sum[y0 + x1] - sum[y1 + x0] + sum[y0 + x0]) / Math.max(1, n);
      out[y * w + x] = Math.max(0, Math.min(1, ((b[i] + b[i + 1] + b[i + 2]) / Math.max(1, m) - 1) * 9));
    }
    return (v._light = out);
  }
  function renderProof(P, flat, fur, handleMat, furMask, under, whole, bare, gloss) {
    const cv = makeCanvas(P.w, P.h), ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, P.w, P.h);

    const fw = flat.width, fh = flat.height, fd0 = flat.getContext("2d").getImageData(0, 0, fw, fh).data,
      bd = bare && bare.width === fw && bare.height === fh ? bare.getContext("2d").getImageData(0, 0, fw, fh).data : null, sx = fw / P.contentW, sy = fh / P.contentH;
    const gd = gloss && gloss.width === fw && gloss.height === fh ? gloss.getContext("2d").getImageData(0, 0, fw, fh).data : null;
    const lumAt = (x, y) => { const k = (Math.max(0, Math.min(fh - 1, y)) * fw + Math.max(0, Math.min(fw - 1, x))) * 4; return fd0[k] + fd0[k + 1] + fd0[k + 2]; };
    const tmp = makeCanvas(1, 1), tx = tmp.getContext("2d");
    // fur sits where it does in the 3Draw's layer stack (fur.order = views drawn beneath it; old files: on top)
    const furAt = P.fur && Number.isInteger(P.fur.order) ? P.fur.order : P.views.length;
    // a very light fur (Light Grey's swatch is ~#d7d7d6) comes out white on the lit 3D opening: cap its brightness so it
    // reads as the grey it is next to white leather (applies to the fur on the flat and to the 3Draw's fur layer)
    const linF = fur || furs.find((f) => /light grey/i.test(f.name)) || furs[0];   // no fur chosen (pouches): the light grey lining
    // only light neutral furs need the cap; applying it to bright colours (yellow) turned them olive
    const furMx = linF && linF.rgb ? Math.max(1, ...linF.rgb) : 1, furMn = linF && linF.rgb ? Math.min(...linF.rgb) : 0;
    const furSat = (furMx - furMn) / furMx;
    const furK = linF && linF.rgb && furSat < 0.15 ? Math.min(1, 158 / furMx) : 1;
    // coloured furs on the flat: lift the grey shading so the colour reads true instead of muddy
    const furLift = furSat < 0.15 ? 1 : 1 + 0.35 * Math.min(1, furSat / 0.25);
    const furColored = !(furSat < 0.15 && furMx >= 60);
    const drawFur = () => {
      const lin = linF;   // the 3D lining shows even with no fur chosen, instead of the bare 3D shading
      if (!(P.fur && P.furPx && lin)) return;
      const [x, y, w, h] = P.fur.bbox, src = P.furPx, out = new ImageData(w, h), o = out.data, c = lin.rgb.map((v) => v * furK);
      const tex = furTexture(lin, w, h, 70);   // 3Draw proofs are ~70 px per inch
      for (let i = 0; i < w * h; i++) {
        const a = src[i * 4 + 3];
        if (!a) continue;
        // coloured furs: keep the strands' texture but lift the dark ones, so the lining reads clean (no dark patches)
        const l0 = (src[i * 4] + src[i * 4 + 1] + src[i * 4 + 2]) / 3, l = furColored ? 174 * (0.55 + 0.45 * Math.min(1.15, l0 / 174)) : l0, k = l / 174, e = (l - 174) * 0.3;
        const r0 = tex ? tex[i * 4] : c[0], g0 = tex ? tex[i * 4 + 1] : c[1], b0 = tex ? tex[i * 4 + 2] : c[2];
        o[i * 4] = Math.max(0, Math.min(255, r0 * k + e)); o[i * 4 + 1] = Math.max(0, Math.min(255, g0 * k + e)); o[i * 4 + 2] = Math.max(0, Math.min(255, b0 * k + e)); o[i * 4 + 3] = a;
      }
      tmp.width = w; tmp.height = h; tx.putImageData(out, 0, 0); ctx.drawImage(tmp, x, y);
    };
    P.views.forEach((v, vi) => {
      if (vi === furAt) drawFur();
      if (v.draft) return;
      const [x, y, w, h] = v.bbox, out = new ImageData(w, h), o = out.data, b = v.basePx, uv = v.uvArr;
      const light = gd ? lightMap(v) : null;
      const blk = whole ? null : (ownBlock(P) || [])[vi] || null;   // whole: one pattern over every panel, so nothing to keep apart
      for (let i = 0, n = w * h; i < n; i++) {
        const a = b[i * 4 + 3];
        if (!a) continue;
        const u = uv[i * 2];
        // the strip: the same leather and pattern as the flat, only without the top's logo (so it runs to the edge cleanly)
        let fd = fd0;
        if (blk && blk[i]) { if (!bd) continue; fd = bd; }
        if (u === 65535) { o[i * 4] = b[i * 4]; o[i * 4 + 1] = b[i * 4 + 1]; o[i * 4 + 2] = b[i * 4 + 2]; o[i * 4 + 3] = a; continue; }
        // bilinear: the flat is ~60 px per inch and the 3D view is drawn larger, so nearest-pixel sampling turned fine
        // detail (patch lettering, grain) into speckle
        let gx = u * sx - 0.5, gy = uv[i * 2 + 1] * sy - 0.5;
        if (gx < 0) gx = 0; else if (gx > fw - 1.001) gx = fw - 1.001;
        if (gy < 0) gy = 0; else if (gy > fh - 1.001) gy = fh - 1.001;
        const fx = gx | 0, fy = gy | 0, tx = gx - fx, ty = gy - fy;
        const j = (fy * fw + fx) * 4;   // multiply the design over the grey shading
        const j1 = j + 4, j2 = j + fw * 4, j3 = j2 + 4, w0 = (1 - tx) * (1 - ty), w1 = tx * (1 - ty), w2 = (1 - tx) * ty, w3 = tx * ty;
        const fr = fd[j] * w0 + fd[j1] * w1 + fd[j2] * w2 + fd[j3] * w3, fgc = fd[j + 1] * w0 + fd[j1 + 1] * w1 + fd[j2 + 1] * w2 + fd[j3 + 1] * w3, fb = fd[j + 2] * w0 + fd[j1 + 2] * w1 + fd[j2 + 2] * w2 + fd[j3 + 2] * w3;
        // whites / near-whites: soften the grey shading by half so white reads white, not light grey (colours unchanged)
        // (not the fur lining: a light grey fur would otherwise come out white)
        const isFur = furMask && furMask[j >> 2] > 127, fk = isFur ? furK * furLift : 1;
        // bright solid colours too: the 3D shading made them about 13% duller than the real swatch (Justin, Dec 30). Leathers
        // with their own sheen (gator) are already matched as they are.
        const top = Math.max(fr, fgc, fb), own = gd && gd[j] > 90 && Math.abs(gd[j] - gd[j + 2]) < 12 && gd[j + 1] < gd[j] * 0.65;
        const mn = Math.min(fr, fgc, fb), kw = isFur ? 0 : Math.max(mn > 170 ? Math.min(1, (mn - 170) / 70) * 0.5 : 0, own ? 0 : Math.min(1, Math.max(0, (top - 90) / 100)) * 0.5);
        const s0 = b[i * 4] + (255 - b[i * 4]) * kw, s1 = b[i * 4 + 1] + (255 - b[i * 4 + 1]) * kw, s2 = b[i * 4 + 2] + (255 - b[i * 4 + 2]) * kw;
        if (isFur && furColored) {   // same lift for the fur on the flat views
          const lf = (b[i * 4] + b[i * 4 + 1] + b[i * 4 + 2]) / 3, t = 255 * (0.55 + 0.45 * Math.min(1, lf / 235)) / Math.max(1, lf);
          o[i * 4] = Math.min(255, b[i * 4] * t * fr * fk / 255); o[i * 4 + 1] = Math.min(255, b[i * 4 + 1] * t * fgc * fk / 255); o[i * 4 + 2] = Math.min(255, b[i * 4 + 2] * t * fb * fk / 255); o[i * 4 + 3] = a; continue;
        }
        o[i * 4] = (s0 * fr * fk) / 255; o[i * 4 + 1] = (s1 * fgc * fk) / 255; o[i * 4 + 2] = (s2 * fb * fk) / 255; o[i * 4 + 3] = a;
        if (light && !isFur && gd[j] > 90 && Math.abs(gd[j] - gd[j + 2]) < 12) {   // the leather's own shine: a glint on the edges of its scales, and on the folds
          const g = gd[j + 1] / gd[j]; if (g > 0.65) continue;   // (white thread, not a leather's code)
          const near = (lumAt(fx - 4, fy) + lumAt(fx + 4, fy) + lumAt(fx, fy - 4) + lumAt(fx, fy + 4)) / 4 + 24, rel = (fr + fgc + fb + 24) / near;
          const t = Math.min(0.6, g * (Math.max(0, Math.min(1, (rel - 1.06) * 1.3)) * 0.42 + light[i] * 0.34 + 0.07));   // flat leathers have next to none
          // the shine is a very light tint of the leather's own colour, never plain white (Justin, Dec 30)
          const mx = Math.max(fr, fgc, fb, 1), tone = (c) => 255 * (0.72 + 0.28 * (c / mx));
          o[i * 4] += Math.max(0, tone(fr) - o[i * 4]) * t; o[i * 4 + 1] += Math.max(0, tone(fgc) - o[i * 4 + 1]) * t; o[i * 4 + 2] += Math.max(0, tone(fb) - o[i * 4 + 2]) * t;
        }
      }
      if (blk && !bd) {   // fill the blocked strip with the leather just below it, moved up by the strip's height, keeping the
        // view's own shading (copying the one row below straight up turned any pattern or logo into vertical streaks)
        // one shift for the whole view (the strip's usual height): a shift that changed from column to column tore the copy
        const edges = new Int32Array(w).fill(-1), hs = [];
        for (let cx = 0; cx < w; cx++) {
          let edge = -1;
          for (let cy = h - 1; cy >= 0; cy--) if (blk[cy * w + cx]) { edge = cy; break; }
          if (edge < 0) continue;
          let top = edge; while (top > 0 && blk[(top - 1) * w + cx]) top--;
          edges[cx] = edge; hs.push(edge - top + 1);
        }
        hs.sort((p, q) => p - q);
        const H = hs.length ? hs[Math.floor(hs.length * 0.9)] : 0;
        for (let cx = 0; cx < w; cx++) {
          const edge = edges[cx];
          if (edge < 0) continue;
          for (let cy = 0; cy <= edge; cy++) {
            const i = cy * w + cx;
            if (!blk[i] || !b[i * 4 + 3]) continue;
            let sy = Math.min(h - 1, Math.max(cy + H, edge + 1)), src = sy * w + cx;
            while (sy > edge + 1 && !(o[src * 4 + 3] && !blk[src])) { sy--; src -= w; }
            if (!o[src * 4 + 3] || blk[src]) continue;
            const lb = (b[src * 4] + b[src * 4 + 1] + b[src * 4 + 2]) / 3 || 1, cb = (b[i * 4] + b[i * 4 + 1] + b[i * 4 + 2]) / 3, k = cb / lb;
            o[i * 4] = Math.min(255, o[src * 4] * k); o[i * 4 + 1] = Math.min(255, o[src * 4 + 1] * k); o[i * 4 + 2] = Math.min(255, o[src * 4 + 2] * k); o[i * 4 + 3] = b[i * 4 + 3];
          }
        }
      }
      tmp.width = w; tmp.height = h; tx.putImageData(out, 0, 0); ctx.drawImage(tmp, x, y);
    });
    if (furAt >= P.views.length) drawFur();
    if (under) ctx.drawImage(under, 0, 0);   // add-on pieces: over the other views, already cut away where their own view covers their root
    if (P.overlayImg) ctx.drawImage(P.overlayImg, 0, 0);
    if (P.handlesPx && handleMat) {   // the tote's handles in their own leather: the white handles' shading, recoloured
      const src = P.handlesPx, out = ctx.getImageData(0, 0, P.w, P.h), o = out.data, c = handleMat.rgb;
      for (let i = 0, n = P.w * P.h; i < n; i++) {
        const a = src[i * 4 + 3]; if (!a) continue;
        const l = (src[i * 4] + src[i * 4 + 1] + src[i * 4 + 2]) / 3, k = Math.min(1.25, l / 205), e = Math.max(0, l - 225) * 0.35, t = a / 255;
        for (let ch = 0; ch < 3; ch++) o[i * 4 + ch] = o[i * 4 + ch] * (1 - t) + Math.max(0, Math.min(255, c[ch] * k + e)) * t;
      }
      ctx.putImageData(out, 0, 0);
    }
    return cv;
  }

  /* ----- colorways ----- */
  // Template colorways: mats = [back, camo base, camo mid, camo top]; back is always the lightest camo colour.
  function templateWays(sel) {
    let a = sel.filter(Boolean);
    if (!a.length) a = [NAVY, WHITE];
    const L = a.reduce((b, m) => (lum(m.rgb) > lum(b.rgb) ? m : b)), o = a.filter((m) => m !== L);
    if (!o.length) o.push(isLight(L) ? BLACK : NAVY);
    if (o.length >= 3) return [[L, o[0], o[1], L], [L, o[1], o[2], L]];   // A = lightest + 1,2 · B = lightest + 2,3
    if (o.length === 2) return [[L, o[0], o[1], L], [L, o[1], L, o[0]]];
    return [[L, o[0], L, o[0]], [L, L, o[0], o[0]]];
  }
  // Quick-style colorways: [body, accent, trim, extra]
  function expand(sel) {
    const a = sel.filter(Boolean);
    if (!a.length) return [NAVY, WHITE, WHITE, NAVY];
    const n = isLight(a[0]) ? BLACK : WHITE;
    if (a.length === 1) return [a[0], n, a[0], n];
    if (a.length === 2) return [a[0], a[1], a[1], a[0]];
    if (a.length === 3) return [a[0], a[1], a[2], a[1]];
    return a;
  }

  function renderOne(design, mats, opts) {
    const cv = makeCanvas(W, H), ctx = cv.getContext("2d");
    const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, "#fbfaf8"); bg.addColorStop(1, "#ece8e1"); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.shadowColor = "rgba(0,0,0,.30)"; ctx.shadowBlur = 34; ctx.shadowOffsetY = 20; ctx.fillStyle = "#777"; ctx.fill(SIL); ctx.restore();
    const c = { body: mats[0], accent: mats[1], trim: mats[2], extra: mats[3] };
    design.draw(ctx, c, { tint: opts.oneColor ? pickThread(c) : null });
    return cv;
  }

  /* ----- Quilted / Exotic colourways ----- */
  // the exotic closest in colour to m (m itself if it already is one); `avoid` keeps colourway B different from A
  // the Exotic cover is built from plain Gator Leather; split-tone, rustic or ostrich only by choosing it in Edit
  function exoticFor(m, avoid) {
    if (m && m.line === "Gator Leather") return m;
    const pool = SW.filter((x) => x.line === "Gator Leather" && x !== avoid && !x.hidden);
    return pool.reduce((b, x) => (dE(x.rgb, m.rgb) < dE(b.rgb, m.rgb) ? x : b), pool[0]);
  }
  const isSmooth = (m) => m && m.solid && m.kind !== "fur";
  function smoothFor(m) {
    if (isSmooth(m)) return m;
    const pool = SW.filter((x) => x.line === "Classic Leather" && !x.hidden);
    return pool.reduce((b, x) => (dE(x.rgb, m.rgb) < dE(b.rgb, m.rgb) ? x : b), pool[0]);
  }
  // flag: Sedgefield's off-white flag in the nearest smooth leathers (one colourway)
  function nearestSmooth(hex) {
    const rgb = hexToRgb(hex), pool = SW.filter((x) => isSmooth(x) && !x.hidden);
    return pool.reduce((b, x) => (dE(x.rgb, rgb) < dE(b.rgb, rgb) ? x : b), pool[0]);
  }
  function flagWays() {
    const navy = nearestSmooth("#323e4b"), red = nearestSmooth("#a43e4b"), white = nearestSmooth("#edeceb");
    return { A: { back: navy, blue: navy, red, white } };
  }
  // stripes: A = main pick body with the other picks as the three stripes; B = the second pick as body
  function stripeWays(picks) {
    const a = (picks.length ? picks : [NAVY, WHITE]).map(smoothFor);
    const fill = (list, body) => {
      const out = list.filter((m) => m !== body);
      for (const extra of [WHITE, BLACK, NAVY]) if (out.length < 3 && !out.includes(extra) && extra !== body) out.push(extra);
      return [out[0], out[1], out[2]];
    };
    const way = (body) => {
      const stripes = fill(a, body);
      return { body, stripes };
    };
    return { A: way(a[0]), B: way(a[1] || (isLight(a[0]) ? NAVY : WHITE)) };
  }
  // scatter: smooth body in the lightest pick with marks in the darkest, and the reverse
  function scatterWays(picks) {
    const a = (picks.length ? picks : [NAVY, WHITE]).map(smoothFor);
    const light = a.reduce((b, m) => (lum(m.rgb) > lum(b.rgb) ? m : b)), dark = a.reduce((b, m) => (lum(m.rgb) < lum(b.rgb) ? m : b));
    const L = dE(light.rgb, dark.rgb) > 40 ? light : WHITE, D = dE(light.rgb, dark.rgb) > 40 ? dark : (isLight(light) ? NAVY : dark);
    return { A: { body: L, ink: D }, B: { body: D, ink: L } };
  }
  // tartan: a solid (usually the darkest pick) with three thread colours stitched in a sett
  function tartanWays(picks) {
    const a = (picks.length ? picks : [NAVY, WHITE]).map(smoothFor);
    const byDark = [...a].sort((x, y) => lum(x.rgb) - lum(y.rgb));
    const way = (body) => {
      const cr = (m) => { const p = lum(m.rgb), q = lum(body.rgb); return (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05); };
      const shows = (m) => m && dE(m.rgb, body.rgb) > 25 && cr(m) > 1.9;   // a thread has to read against the leather
      const rest = a.filter((m) => m !== body && shows(m)).sort((x, y) => cr(y) - cr(x));   // boldest first = the bold line
      const pool = [...rest, WHITE, bestContrast(body), isLight(body) ? NAVY : WHITE].filter((m, i, l) => shows(m) && l.indexOf(m) === i);
      return { body, threads: [pool[0], pool[1] || pool[0], pool[2] || pool[0]] };
    };
    return { A: way(byDark[0]), B: byDark[1] && lum(byDark[1].rgb) < 0.3 ? way(byDark[1]) : null };   // B only when a second dark pick exists
  }
  // colourway k (0 = A, 1 = B): main material, a contrasting thread, and the exotic body
  function designWay(picks, k) {
    const a = picks.length ? picks : [NAVY, WHITE];
    const pick = a[k % a.length] || a[0];
    const main = smoothFor(pick);   // quilting goes on smooth leather, never on an exotic
    const others = a.filter((x) => x !== pick);
    const thread = others.find((x) => dE(x.rgb, main.rgb) > 40) || bestContrast(main);
    const bodyA = exoticFor(a[0]);
    const body = k === 0 ? bodyA : exoticFor(a[1] || a[0], a[1] ? null : bodyA);
    return { main, thread, body };
  }

  /** Render everything. Returns [{design, cw, mats, tpl, wide, flat, proof, canvas}]. */
  /* ----- designs as editable specs: plan() picks the materials, renderSpec() draws one ----- */
  // A spec is plain data: the template, the colourway, and one material per named role. Editing a design
  // just swaps a role's material and re-renders that one card, so sessions can be saved and reopened.
  const KIND_ROLES = {
    camo: (T) => ["Back panel", ...T.slots.map((x, i) => `Camo ${i + 1}`)],
    solid: () => ["Body"],
    towel: (T) => ({ fade: ["Background", "Logo", "Faded logo"], pattern: ["Background", "Logo"], camo: ["Camo 1", "Camo 2", "Camo 3", "Logo"], painted: ["Logo"] })[T.towel],
    logoscatter: () => ["Body"],
    quilted: () => ["Leather", "Quilt thread"],
    pinstripe: () => ["Leather", "Pinstripe"],
    diagonal: () => ["Leather", "Line 1", "Line 2"],
    zigzag: () => ["Leather"],
    argyle: () => ["Leather", "Diamonds", "Overcheck"],
    houndstooth: () => ["Ground", "Tooth"],
    racing: () => ["Leather", "Stripes", "Pinline"],
    monogram: () => ["Leather"],
    number: () => ["Leather", "Number", "Number outline", "Stripe"],
    exotic: () => ["Leather"],   // Single Logo (was Exotic): any leather
    stripes: (T) => ["Body", "Stripe 1", "Stripe 2", "Stripe 3"].slice(0, 1 + ((T && T.stripes && T.stripes.widths.length) || 3)),
    tartan: () => ["Leather", "Thread 1", "Thread 2", "Thread 3"],
    flag: () => ["Navy", "Red", "White"],
    scatter: () => ["Body", "Marks"],
    pattern: (T) => (T && T.pattern && T.pattern.back ? ["Front leather", "Logo colour", "Back leather"] : ["Background", "Logo colour"]),
    painted: () => ["Back / sides"],
    colorblock: () => ["Top leather", "Bottom leather", "Back leather"],
    perforated: () => ["Leather", "Underlay"],
    riveted: () => ["Leather", "Plate"],
    camotext: () => ["Background", "Camo 1", "Camo 2", "Letter outline"],
    patch: () => ["Body", "Bottom patch", "Top patch"],
    flagtext: () => ["Background", "Letter outline"],
    stockcamo: (T) => ["Back panel", ...(T.stockNames || T.slots.map((x, i) => `Camo ${i + 1}`))],
  };
  // stock designs (Duck Camo, Light Camo) come in their own printed colours; these colours aren't in the
  // material picker, but sessions can still find them by id
  const STOCK = new Map();
  const stockMat = (hex, name) => {
    const id = "stock-" + hex.replace("#", "");
    if (!STOCK.has(id)) STOCK.set(id, { id, name: name || hex, line: "Printed colour", hex, rgb: hexToRgb(hex), solid: true });
    return STOCK.get(id);
  };
  templates.forEach((T) => (T.stock || []).forEach((h, i) => stockMat(h, `${T.name} ${(T.stockNames || [])[i] || i + 1}`)));
  const kindOf = (T) => T.design || (T.slots.length ? "camo" : "solid");
  function permute(picks, v) {   // the v-th ordering of the picks (v = 0 keeps them as chosen)
    const a = picks.slice(), n = a.length, f = [1];
    for (let i = 1; i <= n; i++) f[i] = f[i - 1] * i;
    let k = n ? v % f[n] : 0; const out = [];
    for (let i = n; i > 0; i--) { const q = Math.floor(k / f[i - 1]); k %= f[i - 1]; out.push(a.splice(q, 1)[0]); }
    return out;
  }
  async function plan({ slots, swapped, products, variant = 0 }) {
    const picks0 = slots.filter(Boolean);
    if (!picks0.length) return [];
    const picks = permute(picks0, variant), sl = [...picks, null, null, null, null].slice(0, 4);
    const [TA, TB] = templateWays(sl);
    const tpls = templates.filter((T) => !products || products.includes(T.product));
    const special = { A: designWay(picks, 0), B: designWay(picks, 1), scatter: scatterWays(picks), stripes: stripeWays(picks), flag: flagWays(), tartan: tartanWays(picks) };
    const tways = swapped ? [["B", TB], ["A", TA]] : [["A", TA], ["B", TB]];
    // Pinstripe (River Club) rides on the quilted layouts (and the exotic one for the alignment stick):
    // A light leather with dark pinstripes, B the reverse; every product but the barrel and valuables pouch
    const pushPin = (T, cw) => {
      const ws = special.scatter.A, body = cw === "A" ? ws.body : ws.ink, line = cw === "A" ? ws.ink : ws.body;
      specs.push({ tpl: T.id, product: T.product, name: "Pinstripe", design: `${T.product} · Pinstripe`, cw, kind: "pinstripe",
        roles: [{ label: "Leather", mat: body }, { label: "Pinstripe", mat: line }], pinstripe: { ...PINSTRIPE_DEFAULT } });
    };
    // Stock designs (club colours only, nothing needed from the club): Argyle, Houndstooth, Racing Stripes
    // on the quilted layouts, A and B colourways; every product but the barrel and valuables pouch
    const pushStock = (T, cw) => {
      const ws = special.scatter.A, d = special[cw], light = cw === "A" ? ws.body : ws.ink, dark = cw === "A" ? ws.ink : ws.body;
      const third = picks.map(smoothFor).find((m) => dE(m.rgb, d.main.rgb) > 30 && dE(m.rgb, d.thread.rgb) > 30) || (isLight(d.main) ? NAVY : WHITE);
      const add = (kind, name, mats) => specs.push({ tpl: T.id, product: T.product, name, design: `${T.product} · ${name}`, cw, kind,
        roles: KIND_ROLES[kind]().map((label, i) => ({ label, mat: mats[i] })) });
      add("argyle", "Argyle", [d.main, smoothFor(d.thread), third]);
      add("houndstooth", "Houndstooth", [light, dark]);
      add("racing", "Racing Stripes", [d.main, smoothFor(d.thread), third]);
    };
    // Color Block Split (plain layouts): A the club's main leather over its second colour, B white over the main
    const pushColorBlock = (T, cw) => {
      // one colourway (the club's main leather over its second colour); not on the blade or mid mallet
      if (!COLORBLOCK_ON || cw !== tways[0][0] || (!T.frameImg && !T.frame) || /^(blade|mid mallet|scorecard holder|yardage book holder)$/i.test(T.product)) return;
      const main = special.A.main, pool = picks.map(smoothFor);
      const second = pool.find((m) => dE(m.rgb, main.rgb) > 40 && !(isLight(m) && lum(m.rgb) > 0.8)) || pool.find((m) => dE(m.rgb, main.rgb) > 40) || (isLight(main) ? NAVY : WHITE);
      const top = main, bottom = second;
      specs.push({ tpl: T.id, product: T.product, name: "Color Block Split", design: `${T.product} · Color Block Split`, cw, kind: "colorblock",
        roles: KIND_ROLES.colorblock().map((label, i) => ({ label, mat: [top, bottom, top][i] })),
        // the valuables pouch is one piece folded at the bottom: its front is the top half, so the seam goes there
        colorblock: { ...COLORBLOCK_DEFAULT } });
    };
    // Perforated: always on a light leather, the club's darkest colour behind the holes; one colourway. The valuables
    // pouch has no plain layout, so it uses the patch layout's cut lines (the patch itself isn't drawn)
    const pushPerf = (T, cw) => {
      if (cw !== tways[0][0] || !PERF_MODE[T.product]) return;
      if (T.product === "Valuables Pouch" ? T.id !== "patch-valuables-pouch" : !/^exotic-/.test(T.id)) return;
      const pool = [...picks.map(smoothFor), WHITE];
      const light = pool.filter((m) => lum(m.rgb) > 0.72).sort((a, b) => lum(b.rgb) - lum(a.rgb))[0] || WHITE;
      const under = picks.map(smoothFor).filter((m) => dE(m.rgb, light.rgb) > 40).sort((a, b) => lum(a.rgb) - lum(b.rgb))[0] || NAVY;
      specs.push({ tpl: T.id, product: T.product, name: "Perforated", design: `${T.product} · Perforated`, cw, kind: "perforated",
        roles: [{ label: "Leather", mat: light }, { label: "Underlay", mat: under }], perf: { ...PERF_DEFAULT } });
    };
    // Riveted Plate: like Perforated, the club's lightest leather with its darkest colour as the plate; one colourway
    const pushPlate = (T, cw) => {
      if (cw !== tways[0][0] || !(PERF_MODE[T.product] || PLATE_EXTRA.includes(T.product))) return;   // every product (Justin, Dec 2)
      if (T.product === "Valuables Pouch" ? T.id !== "patch-valuables-pouch" : !/^exotic-/.test(T.id)) return;
      const pool = [...picks.map(smoothFor), WHITE];
      const light = pool.filter((m) => lum(m.rgb) > 0.72).sort((a, b) => lum(b.rgb) - lum(a.rgb))[0] || WHITE;
      const dark0 = picks.map(smoothFor).filter((m) => dE(m.rgb, light.rgb) > 40).sort((a, b) => lum(a.rgb) - lum(b.rgb))[0] || NAVY;
      const plates = SW.filter((x) => x.line === PATCH_LINE && !x.hidden);   // the plate: the closest emboss patch leather
      const dark = plates.length ? plates.reduce((a, b) => (dE(b.rgb, dark0.rgb) < dE(a.rgb, dark0.rgb) ? b : a)) : dark0;
      specs.push({ tpl: T.id, product: T.product, name: "Riveted Plate", design: `${T.product} · Riveted Plate`, cw, kind: "riveted",
        roles: [{ label: "Leather", mat: light }, { label: "Plate", mat: dark }], plate: { ...PLATE_DEFAULT } });
    };
    const specs = [];
    // quilted: a leather / thread pairing for each pattern, spread across the picks so no two match;
    // the two usual colourways first, then every other pick-on-pick (or white / black thread) pairing,
    // always preferring a leather and a thread that haven't been used yet
    let qp = null;
    const quiltPairs = () => {
      if (qp) return qp;
      const leathers = [...new Set(picks.map(smoothFor))], threads = [...new Set([...picks, WHITE, BLACK])];
      const cands = [[special.A.main, special.A.thread], [special.B.main, special.B.thread]];
      leathers.forEach((L) => threads.forEach((t) => { if (t !== L && dE(t.rgb, L.rgb) > 40) cands.push([L, t]); }));
      const out = [], same = (a, b) => a[0] === b[0] && a[1] === b[1];
      while (out.length < QUILT_PATTERNS.length) {
        const left = cands.filter((c) => !out.some((o) => same(o, c)));
        if (!left.length) { out.push(out[out.length % Math.max(1, out.length)] || cands[0]); continue; }
        const score = (c) => (out.some((o) => o[0] === c[0]) ? 0 : 2) + (out.some((o) => o[1] === c[1]) ? 0 : 1) - (picks.includes(c[1]) ? 0 : 1.5);   // club colours before plain black / white thread
        out.push(left.reduce((b, c) => (score(c) > score(b) ? c : b), left[0]));
      }
      return (qp = out);
    };
    tpls.forEach((T) => tways.forEach(([cw, m]) => {
      const kind = kindOf(T);
      if (kind === "scatter") return;   // parked
      if (kind === "towel") {   // printed towels: one of each, in shades of the club's colors
        if (cw !== tways[0][0] || (T.towel === "painted" && !COURSE.src)) return;
        const hexes = picks.map((m) => m.hex), dark = hexes.find((x) => lum(hexToRgb(x)) < 0.14) || special.scatter.A.ink.hex;
        const color = hexes.find((x) => { const [, s, l] = hslOf(x); return s > 0.2 && l > 0.06 && l < 0.95; });
        const [dh, ds, dl] = hslOf(dark), pc = (hex) => stockMat(hex, "Club color");
        const crest = logoFill() > 0.45;   // a filled crest keeps its own colors; line marks print in one color
        const pastel = color ? hslHex(hslOf(color)[0], Math.min(0.55, hslOf(color)[1]), 0.82) : "#f6eedb";
        const mats2 = { fade: ["#ffffff", dark, "#d9dadc"], pattern: [pastel, dark],
          camo: [dark, hslHex(dh, ds * 0.6, Math.min(0.6, dl + 0.19)), hslHex(dh, ds * 0.48, Math.min(0.8, dl + 0.43)), "#ffffff"], painted: [dark] }[T.towel];
        const ink = T.towel === "fade" || T.towel === "camo" ? !crest : !!LOGO.main && lum(LOGO.main) > 0.5 && !crest;
        specs.push({ tpl: T.id, product: T.product, name: T.name, design: `${T.product} · ${T.name}`, cw, kind,
          roles: KIND_ROLES.towel(T).map((label, i) => ({ label, mat: pc(mats2[i]) })), towel: { ink },
          ...(T.towel === "camo" && crest ? { logoStroke: { color: "#ffffff", width: 0.08 } } : {}), ...(T.towel === "painted" ? { paint: { ...PAINT_DEFAULT } } : {}) });
        return;
      }
      if (kind === "painted" && !COURSE.src) return;   // needs a course photo
      if ((kind === "flag" || kind === "stockcamo" || kind === "painted" || kind === "camotext") && cw === "B") return;   // painted course: dark back only (back colour can still be changed in Edit)   // the flag has one colourway: classic red, white and navy
      if (kind === "tartan" && (!TARTAN_ON || !special.tartan[cw])) return;
      let r;
      if (kind === "quilted") {   // one cover per quilt pattern, each in its own leather / thread pairing
        if (cw === tways[0][0]) tways.forEach(([c]) => pushPin(T, c));   // both Pinstripe colourways next to each other
        if (STOCK_ON) pushStock(T, cw);
        if (cw !== tways[0][0]) return;
        quiltPairs().forEach(([leather, thread], i) => {
          const [pid, pname] = QUILT_PATTERNS[i];
          specs.push({ tpl: T.id, product: T.product, name: `Quilted ${pname}`, design: `${T.product} · Quilted ${pname}`, cw: String.fromCharCode(65 + i), kind,
            roles: [{ label: "Leather", mat: leather }, { label: "Quilt thread", mat: thread }], quilt: { pattern: pid, size: 1 } });
        });
        return;
      }
      else if (kind === "exotic") { r = [special[cw].body]; pushPerf(T, cw); pushPlate(T, cw); if (T.product === "Alignment Stick Cover" && cw === tways[0][0]) tways.forEach(([c]) => pushPin(T, c)); pushColorBlock(T, cw); }   // alignment stick has no quilted layout
      else if (kind === "stripes") r = [special.stripes[cw].body, ...special.stripes[cw].stripes];
      else if (kind === "tartan") r = [special.tartan[cw].body, ...special.tartan[cw].threads];
      else if (kind === "flag") r = [special.flag[cw].blue, special.flag[cw].red, special.flag[cw].white];
      else if (kind === "pattern") {
        r = [special.scatter[cw].body, special.scatter[cw].ink, special.scatter[cw].ink];   // back panel: the contrast leather
        const mb = special[cw].main;   // Monogram (tonal print): parked, the one-colour logo conversion isn't good enough yet
        if (NUMBER_FOR[T.product]) {   // Old School Number: driver 1, fairway 3 and 5, hybrid X; nothing on the back
          // number in the club colour with the most contrast to the leather, on a bigger leather layer in a third
          // club colour (two-colour clubs: a leather-coloured number on a contrast layer), stripe to match
          const d = special[cw], body = d.main;
          const pool = [...picks.map(smoothFor), WHITE];
          // one Old School Number per product (the number can be changed in Edit): the number in the base leather,
          // on a bigger layer of the second leather, stripe to match the layer
          const con = pool.find((m) => dE(m.rgb, body.rgb) > 45 && (isLight(m) !== isLight(body))) || pool.find((m) => dE(m.rgb, body.rgb) > 40) || (isLight(body) ? NAVY : WHITE);
          const num = body, under = con;
          const osName = (n) => (T.oldSchool && T.oldSchool.noNumber ? "Old School Stripe" : `Old School ${n}`);
          if (cw === tways[0][0]) NUMBER_FOR[T.product].slice(0, 1).forEach((n) => specs.push({ tpl: T.id, product: T.product, name: osName(n), design: `${T.product} · ${osName(n)}`, cw, kind: "number",
            roles: [{ label: "Leather", mat: body }, { label: "Number", mat: num }, { label: "Number outline", mat: under }, { label: "Stripe", mat: con }], numberSlot: n, number: { ...NUMBER_DEFAULT, text: n, size: T.oldSchool && T.oldSchool.noNumber ? 1 : 0.85 } }));   // a number starts at 85%
        }
        if (cw === tways[0][0] && !/^(Valuables Pouch|Wine Tote|Barrel|Barrel Fairway)$/.test(T.product)) {   // Diagonal Stripes (Seminole); not on the barrel
          const P = picks.map(smoothFor), body = P.reduce((b, m) => (lum(m.rgb) < lum(b.rgb) ? m : b), P[0]);
          const rest = P.filter((m) => m !== body && dE(m.rgb, body.rgb) > 30);
          const l1 = rest[0] || (isLight(body) ? NAVY : WHITE), l2 = rest[1] || l1;
          specs.push({ tpl: T.id, product: T.product, name: "Diagonal Stripes", design: `${T.product} · Diagonal Stripes`, cw, kind: "diagonal",
            roles: [{ label: "Leather", mat: body }, { label: "Line 1", mat: l1 }, { label: "Line 2", mat: l2 }], diagonal: { ...DIAGONAL_DEFAULT } });
        }
        if (cw === tways[0][0] && T.logo && !/^(Wine Tote|Barrel|Barrel Fairway)$/.test(T.product)) {   // Zigzag Logo: a tonal zigzag over each shape's edge
          const body = special.scatter.A.body;   // the light leather the logo reads best on (as Pinstripe A)
          specs.push({ tpl: T.id, product: T.product, name: "Zigzag Logo", design: `${T.product} · Zigzag Logo`, cw, kind: "zigzag",
            roles: [{ label: "Leather", mat: body }], zigzag: { ...ZIGZAG_DEFAULT } });
        }
        if (T.numberOnly) return;   // barrel, alignment stick: Old School only, no logo pattern
        if (MONOGRAM_ON) specs.push({ tpl: T.id, product: T.product, name: "Monogram", design: `${T.product} · Monogram`, cw, kind: "monogram",
          roles: [{ label: "Leather", mat: mb }], pattern: { ...PATTERN_DEFAULT, size: 0.9, gapX: 0.32, gapY: 0.22 } });
      }
      else if (kind === "camotext") {   // embroidered camo in the chosen colourway: lightest pick = background, the other picks = the camo
        // (darkest leads and outlines); with fewer than 3 picks the logo's own colours fill in
        const w = special.scatter.A, P = picks.map(smoothFor), byL = P.slice().sort((a, b) => lum(b.rgb) - lum(a.rgb));
        const body = byL[0] || w.body, rest = P.filter((m) => m !== body);
        const lp = (LOGO.palette || []).filter((c) => { const l = toLab(c.rgb)[0]; return l < 92 && l > 6; }).sort((a, b) => b.share - a.share)
          .map((c, i) => stockMat(c.hex, `Logo colour ${i + 1}`)).filter((m) => dE(m.rgb, body.rgb) > 25);
        const pool = [...rest, ...lp.filter((m) => rest.every((x) => dE(x.rgb, m.rgb) > 25))];
        let c1 = pool[0] || w.ink, c2 = pool[1] || bestContrast(c1);
        if (lum(c2.rgb) < lum(c1.rgb)) { const t = c1; c1 = c2; c2 = t; }   // the darker colour leads and outlines
        r = [body, c1, c2, c1];
      }
      else if (kind === "patch" && (pushPerf(T, cw), pushPlate(T, cw), T.product === "Valuables Pouch" && pushColorBlock(T, cw)) === "skip") return;
      else if (kind === "patch") {   // A: dark body (Peachtree navy), B: light body; ring in a club colour; tan top patch, engraved
        const w = special.scatter.A, body = cw === "A" ? w.ink : w.body;
        const lp = (LOGO.palette || []).filter((c) => { const l = toLab(c.rgb)[0]; return l < 90 && l > 8; }).sort((a, b) => b.share - a.share).map((c) => nearestSmooth(c.hex));
        const ringPool = [...picks.map(smoothFor), ...lp].filter((m) => dE(m.rgb, body.rgb) > 25);
        const ring = ringPool.find((m) => dE(m.rgb, PATCH_TOP.rgb) > 25) || (isLight(body) ? NAVY : WHITE);
        r = [body, ring, PATCH_TOP];
      }
      else if (kind === "painted") r = [cw === "A" ? special.scatter.A.ink : special.scatter.A.body];   // A dark back (Wade Hampton), B light
      else if (kind === "stockcamo") { const st = T.stock.map((h, i) => stockMat(h, `${T.name} ${(T.stockNames || [])[i] || i + 1}`)); r = [st[0], ...st]; }
      else if (kind === "camo") r = [m[0], ...T.slots.map((x, i) => m[(i + 1) % m.length])];
      else r = [m[1] && m[1] !== m[0] ? m[1] : m[0]];
      const roles = KIND_ROLES[kind](T);
      if (kind === "camotext") {   // Flag Text: the same word layout filled with the stars and stripes
        const w = special.scatter.A, extra = [];
        const fl = special.flag.A; extra.push(["flagtext", "Flag Text", [w.body, fl.blue], "flag"]);
        // Scattered: on exotic leather, like the Ansley ostrich (the leather can be changed in Edit)
        const dark = picks.map(smoothFor).reduce((b, x) => (lum(x.rgb) < lum(b.rgb) ? x : b), smoothFor(picks[0]));
        [["A", exoticFor(dark) || dark]].forEach(([c2, body]) => specs.push({ tpl: T.id, product: T.product, name: "Scattered", design: `${T.product} · Scattered`, cw: c2, kind: "logoscatter",
          roles: [{ label: "Body", mat: body }], scatter: { ...SCATTER_DEFAULT } }));
        extra.forEach(([k, nm, rr, fill]) => specs.push({ tpl: T.id, product: T.product, name: nm, design: `${T.product} · ${nm}`, cw, kind: k,
          roles: KIND_ROLES[k](T).map((label, i) => ({ label, mat: rr[i] || rr[0] })), camotext: { ...CAMOTEXT_DEFAULT, fill } }));
      }
      specs.push({ tpl: T.id, product: T.product, name: T.name, design: `${T.product} · ${T.name}`, cw, kind,
        roles: roles.map((label, i) => ({ label, mat: r[i] || r[0] })), ...(kind === "pattern" ? { pattern: { ...PATTERN_DEFAULT } } : {}), ...(kind === "painted" ? { paint: { ...PAINT_DEFAULT } } : {}), ...(kind === "camotext" ? { camotext: { ...CAMOTEXT_DEFAULT } } : {}), ...(kind === "patch" ? { patch: { ...PATCH_DEFAULT } } : {}) });
    }));
    // products whose proof has handles (wine tote): handles in the second leather, editable like any part
    specs.forEach((sp) => {
      const P = proofs.find((p) => p.name === sp.product);
      if (!P || !P.handles) return;
      const body = sp.roles[0].mat;
      const own = sp.roles.slice(1).map((r) => r.mat).filter(Boolean);
      // handles match the design: a camo's darkest colour, the circle patch's bottom patch; otherwise the second leather
      const sec = (sp.kind === "stockcamo" || sp.kind === "camo") && own.length ? own.reduce((a, b) => (lum(b.rgb) < lum(a.rgb) ? b : a))
        : sp.kind === "patch" && sp.roles[1] ? sp.roles[1].mat
        : sp.kind === "number" && sp.roles.find((r) => r.label === "Stripe") ? sp.roles.find((r) => r.label === "Stripe").mat   // Old School: the stripe's leather (Justin, Dec 3)
        : picks.map(smoothFor).find((m) => m.id !== body.id && dE(m.rgb, body.rgb) > 30) || (isLight(body) ? NAVY : WHITE);
      sp.roles = [...sp.roles, { label: "Handles", mat: sec }];
    });
    return specs;
  }
  /* ----- production flats: the template redrawn at print resolution (300 dpi, like the Photoshop flats) -----
     The working templates are the design PSDs at 1/5 size (60 ppi). For the flat that goes on an order every mask is
     brought up to print size with a smooth edge (softened, enlarged, then re-sharpened so the outline is crisp, not
     pixel steps), all positions are scaled, and the design is drawn fresh at that size: leather, logo, lettering and
     stitching come out sharp. */
  const NOSCALE = new Set(["rot", "angle", "camoRot", "repeatIn", "quiltFountainH", "pxPerInch", "order", "seed", "sx", "sy", "m", "n"]);
  const scaleGeom = (v, k, key) => typeof v === "number" ? (NOSCALE.has(key) ? v : v * k)
    : Array.isArray(v) ? (key === "m" ? v : v.map((q) => scaleGeom(q, k, key)))
    : v && typeof v === "object" && v.constructor === Object ? Object.fromEntries(Object.entries(v).map(([kk, q]) => [kk, scaleGeom(q, k, kk)])) : v;
  function upscaleImg(img, W, H, mode) {   // mode: "mask" (crisp edge), "line" (thin lines kept solid), "soft" (shading)
    if (!img) return img;
    const c = makeCanvas(W, H), x = c.getContext("2d");
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
    let src = img;
    if (mode !== "soft") {   // soften the 60 ppi pixel steps first, so the enlarged edge follows a smooth curve
      src = makeCanvas(img.width, img.height); const sx = src.getContext("2d");
      sx.filter = mode === "line" ? "blur(0.4px)" : "blur(0.65px)"; sx.drawImage(img, 0, 0); sx.filter = "none";
    }
    x.drawImage(src, 0, 0, W, H);
    if (mode === "soft") return c;
    const im = x.getImageData(0, 0, W, H), d = im.data, mid = mode === "line" ? 70 : 128, gain = mode === "line" ? 3 : 4;
    for (let i = 3; i < d.length; i += 4) { const a = d[i]; if (a) d[i] = Math.max(0, Math.min(255, (a - mid) * gain + 128)); }
    x.putImageData(im, 0, 0);
    return c;
  }
  const hiCache = new Map();
  async function hiTemplate(T, dpi) {
    await loadTemplateAssets(T);
    const ppi = T.pxPerInch || 60, k = dpi / ppi;
    if (k <= 1.01) return T;
    const key = T.id + "@" + dpi;
    if (hiCache.has(key)) return hiCache.get(key);
    const W = Math.round(T.w * k), H = Math.round(T.h * k), H2 = { id: key, w: W, h: H, pxPerInch: dpi };
    // plain settings and file names carry over; geometry scales; the working caches (_...) start fresh
    for (const [kk, v] of Object.entries(T)) {
      if (kk in H2 || kk.startsWith("_") || kk === "ready") continue;
      if (v && typeof v === "object" && !(v.constructor === Object || Array.isArray(v))) continue;   // images: below
      H2[kk] = ["logo", "logos", "patch", "camotext", "stripes", "pinFan", "pinZones", "quiltAxes", "scatter", "paintBox"].includes(kk) ? scaleGeom(v, k, kk) : v;
    }
    const up = (im, mode) => upscaleImg(im, W, H, mode);
    H2.frameImg = up(T.frameImg, "line");
    H2.slotImgs = (T.slotImgs || []).map((im) => up(im, "mask"));
    H2.furImg = up(T.furImg, "mask");
    H2.handlesImg = up(T.handlesImg, "mask");
    H2.quiltShadeImg = up(T.quiltShadeImg, "soft");
    H2.quiltStitchImg = up(T.quiltStitchImg, "line");
    H2.stripeMaskImg = up(T.stripeMaskImg, "mask");
    H2.osMaskImg = up(T.osMaskImg, "mask");
    H2.plainImg = up(T.plainImg, "mask");
    H2.stitchOutImg = up(T.stitchOutImg, "mask"); H2.stitchInImg = up(T.stitchInImg, "mask");
    H2.camoMaskImg = up(T.camoMaskImg, "mask");
    H2.camoTile = T.camoTile;
    H2.patternImgs = T.patternImgs ? { all: up(T.patternImgs.all, "mask"), front: up(T.patternImgs.front, "mask"), back: T.patternImgs.back ? up(T.patternImgs.back, "mask") : null, marks: T.patternImgs.marks ? up(T.patternImgs.marks, "mask") : null } : null;
    H2.paintImgs = T.paintImgs ? { all: up(T.paintImgs.all, "mask"), front: up(T.paintImgs.front, "mask") } : null;
    H2.tartanImgs = T.tartanImgs ? T.tartanImgs.map((im) => up(im, "line")) : null;
    H2.logoGround = T.logoGround;
    H2._lo = T;   // the working-size template, for parts that are only enlarged (quilt padding shade)
    H2.ready = Promise.resolve();
    hiCache.clear();   // one at a time: these are big
    hiCache.set(key, H2);
    return H2;
  }
  // the production flat for one design at print resolution (the design exactly as on screen, without the 3D proof)
  /* ----- Custom art: a finished layout (course drawing, hole map, mascot) already laid out on the cut pattern ----- */
  // the art is placed over the template by spec.custom.fit {x, y, w, rot} in template pixels; the template's cut
  // lines go on top so a misplaced layout shows. The production flat is the uploaded file itself, not this.
  const CUSTOM_ART = new Map();
  const setCustomArt = (id, img) => { if (id && img) CUSTOM_ART.set(id, img); };
  const customArt = (id) => CUSTOM_ART.get(id) || null;
  const customTemplate = (product) => {
    const all = templates.filter((t) => t.product === product);
    return all.find((t) => /^exotic-/.test(t.id)) || all.find((t) => !t.design && !(t.slots && t.slots.length)) || all[0] || null;
  };
  // needlepoint (belts, key fobs): no cut pattern or 3D model here, the page is the uploaded proof as it is
  const NEEDLEPOINT = ["Needlepoint Belt", "Needlepoint Key Fob"];
  const isNeedlepoint = (product) => NEEDLEPOINT.includes(product);
  function trimWhite(src) {
    const W = src.width, H = src.height, k = Math.max(1, Math.ceil(Math.max(W, H) / 1200));
    const w = Math.ceil(W / k), h = Math.ceil(H / k), sm = makeCanvas(w, h), sx = sm.getContext("2d");
    sx.drawImage(src, 0, 0, w, h);
    const d = sx.getImageData(0, 0, w, h).data;
    // ink = clearly darker than the paper, counted on a coarse grid of cells
    const g = Math.max(2, Math.round(Math.max(w, h) / 300)), gw = Math.ceil(w / g), gh = Math.ceil(h / g), G = new Uint32Array(gw * gh);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (d[i + 3] > 20 && Math.min(d[i], d[i + 1], d[i + 2]) < 215) G[((y / g) | 0) * gw + ((x / g) | 0)]++;
    }
    // pieces of ink that touch; the artwork is the big ones. A page frame, crop marks, a page number or a speck has
    // little ink for its size, so it doesn't stretch the box (both bands of a belt are kept)
    const seen = new Uint8Array(gw * gh), parts = [];
    for (let i = 0; i < gw * gh; i++) {
      if (!G[i] || seen[i]) continue;
      let ink = 0, x0 = gw, y0 = gh, x1 = 0, y1 = 0; const st = [i]; seen[i] = 1;
      while (st.length) { const q = st.pop(), xx = q % gw, yy = (q / gw) | 0; ink += G[q]; if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = xx + dx, Y = yy + dy, j = Y * gw + X; if (X >= 0 && Y >= 0 && X < gw && Y < gh && G[j] && !seen[j]) { seen[j] = 1; st.push(j); } } }
      parts.push({ ink, x0, y0, x1, y1, fill: ink / ((x1 - x0 + 1) * (y1 - y0 + 1) * g * g) });
    }
    if (!parts.length) return src;
    const big = Math.max(...parts.map((p) => p.ink)), keep = parts.filter((p) => p.ink >= big * 0.08 && p.fill > 0.02);
    if (!keep.length) return src;
    const x0 = Math.min(...keep.map((p) => p.x0)) * g, y0 = Math.min(...keep.map((p) => p.y0)) * g;
    const x1 = (Math.max(...keep.map((p) => p.x1)) + 1) * g, y1 = (Math.max(...keep.map((p) => p.y1)) + 1) * g;
    const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.01);
    const X0 = Math.max(0, (x0 - pad) * k), Y0 = Math.max(0, (y0 - pad) * k), X1 = Math.min(W, (x1 + pad) * k), Y1 = Math.min(H, (y1 + pad) * k);
    const out = makeCanvas(X1 - X0, Y1 - Y0); out.getContext("2d").drawImage(src, X0, Y0, X1 - X0, Y1 - Y0, 0, 0, X1 - X0, Y1 - Y0);
    return out;
  }
  function renderNeedlepoint(spec, flatDpi) {
    const C = spec.custom || {}, img = customArt(C.fileId);
    let flat;
    if (img) { flat = makeCanvas(img.width || img.naturalWidth, img.height || img.naturalHeight); flat.getContext("2d").drawImage(img, 0, 0); }
    else {
      flat = makeCanvas(1200, 400); const x = flat.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, 1200, 400);
      x.fillStyle = "#999"; x.font = "40px Helvetica, Arial, sans-serif"; x.textAlign = "center"; x.fillText("Needlepoint art loading…", 600, 210);
    }
    if (flatDpi) return { flat, dpi: C.dpi || 150 };
    // a PDF page has wide white margins around the belt: the page shows just the artwork, so it fills the page
    const canvas = shapePage({ product: spec.product }, img ? trimWhite(flat) : null, flat, 36, spec.product === "Needlepoint Belt" ? 2048 : 1536);   // a belt is long: a wider page, so it fills the screen
    return { flat, canvas, proof: canvas, outside: { pieces: 0, shape: "needlepoint" } };
  }
  const customProducts = () => [...new Set(templates.map((t) => t.product))].filter((p) => proofs.some((x) => x.name === p));
  // bounding box of what is drawn (not white / not clear), on a small copy
  function inkBox(img, isFrame) {
    const k = Math.min(1, 700 / Math.max(img.width, img.height)), c = makeCanvas(Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k))), x = c.getContext("2d");
    x.drawImage(img, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height).data; let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) for (let xx = 0; xx < c.width; xx++) {
      const i = (y * c.width + xx) * 4, a = d[i + 3], ink = isFrame ? a > 60 : a > 40 && Math.min(d[i], d[i + 1], d[i + 2]) < 236;
      if (ink) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) return null;
    return { x: x0 / k, y: y0 / k, w: (x1 - x0 + 1) / k, h: (y1 - y0 + 1) / k };
  }
  // line the art's drawing up with the template's cut lines: same width, centred (rot 0)
  const sameCanvas = (T, img) => { const a = img.width / img.height, t = T.w / T.h; return Math.abs(a - t) / t < 0.006; };
  async function fitCustomArt(tplId, img) {
    const T = templates.find((t) => t.id === tplId); if (!T || !img) return null;
    await loadTemplateAssets(T);
    // art laid out on the same template canvas (the PSD template saved as is, any resolution): it lines up exactly
    if (sameCanvas(T, img)) return { x: 0, y: 0, w: T.w, rot: 0, v: 2 };
    const fb = T.frameImg ? inkBox(T.frameImg, true) : null, ab = inkBox(img, false);
    if (!fb || !ab) { const w = Math.min(T.w, (T.h * img.width) / img.height); return { x: (T.w - w) / 2, y: (T.h - (w * img.height) / img.width) / 2, w, rot: 0 }; }
    const s = Math.min(fb.w / ab.w, fb.h / ab.h), w = img.width * s;   // art px -> template px
    return { x: fb.x + fb.w / 2 - (ab.x + ab.w / 2) * s, y: fb.y + fb.h / 2 - (ab.y + ab.h / 2) * s, w, rot: 0 };
  }
  function drawCustomArt(ctx, img, f, k = 1) {
    const w = f.w * k, h = (w * img.height) / img.width;
    ctx.save(); ctx.translate(f.x * k + w / 2, f.y * k + h / 2); ctx.rotate(((f.rot || 0) * Math.PI) / 180);
    ctx.drawImage(img, -w / 2, -h / 2, w, h); ctx.restore();
  }
  /* Custom art that breaks the walls of the pattern (bulldog ears past the driver's outline): found by looking for
     art outside the cut lines (the labels, fur edge and lines of the template itself don't count). Such a design is
     made with add-on pieces sewn into the seam (or as a custom pattern), so its page shows the flat art with the
     standard outline instead of a 3D proof that would quietly cut those pieces off. */
  function patternInside(T) {   // working size: 1 = inside a cut piece, 2 = on / next to the template's own drawing
    const B = T._lo || T;
    if (B._inside) return B._inside;
    const W = B.w, H = B.h, N = W * H, c = makeCanvas(W, H), x = c.getContext("2d"); x.drawImage(B.frameImg, 0, 0, W, H);
    const d = x.getImageData(0, 0, W, H).data, wall = new Uint8Array(N); for (let i = 0; i < N; i++) wall[i] = d[i * 4 + 3] > 20 && Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) < 215 ? 1 : 0;   // the drawn lines (some frames are white outside the pieces)
    const flood = (bar) => {   // everything reachable from the page edge without crossing bar
      const out = new Uint8Array(N), st = [];
      for (let xx = 0; xx < W; xx++) st.push(xx, (H - 1) * W + xx);
      for (let y = 0; y < H; y++) st.push(y * W, y * W + W - 1);
      while (st.length) { const k = st.pop(); if (out[k] || bar[k]) continue; out[k] = 1; const xx = k % W, y = (k / W) | 0;
        if (xx > 0) st.push(k - 1); if (xx < W - 1) st.push(k + 1); if (y > 0) st.push(k - W); if (y < H - 1) st.push(k + W); }
      return out;
    };
    let out = flood(wall), paper = null, n1 = 0;
    for (let i = 0; i < N; i++) if (!out[i] && !wall[i]) n1++;
    if (n1 < N * 0.02) {   // no cut lines drawn (DF3 Mallet): the pieces are the clear holes in a white sheet, so the sheet is the outside
      paper = new Uint8Array(N); for (let i = 0; i < N; i++) paper[i] = d[i * 4 + 3] > 20 && !wall[i] ? 1 : 0;
      const bar = new Uint8Array(N); for (let i = 0; i < N; i++) bar[i] = wall[i] | paper[i];
      out = flood(bar);
    }
    const r = Math.max(3, Math.round((B.pxPerInch || 60) * 0.1)), M = new Uint8Array(N);   // the template's drawing, widened 0.1"
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) { const i = y * W + xx; if (!out[i] && !wall[i] && !(paper && paper[i])) M[i] = 1; }
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) if (wall[y * W + xx])
      for (let dy = -r; dy <= r; dy += 2) for (let dx = -r; dx <= r; dx += 2) { const X = xx + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H && M[Y * W + X] !== 1) M[Y * W + X] = 2; }
    return (B._inside = M);
  }
  // the art's pieces outside the pattern: [{x, y, w, h, area}] in working px, biggest first (specks ignored)
  function artOutside(T, artC) {
    const B = T._lo || T, W = B.w, H = B.h, M = patternInside(T), ppi = B.pxPerInch || 60;
    const c = makeCanvas(W, H), x = c.getContext("2d"); x.drawImage(artC, 0, 0, W, H);
    const d = x.getImageData(0, 0, W, H).data, hit = new Uint8Array(W * H);
    // a template's own cut line / seam outline drawn just outside the pattern isn't art past it: only ink more than
    // ~3/16" outside the pattern counts (an add-on ear sticks out much further)
    const r = Math.max(2, Math.round(ppi * 0.19)), Hm = new Uint8Array(W * H), D = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) { let n = 0; const o = y * W;
      for (let xx = -r; xx < W; xx++) { if (xx + r < W && M[o + xx + r]) n++; if (xx - r - 1 >= 0 && M[o + xx - r - 1]) n--; if (xx >= 0) Hm[o + xx] = n > 0 ? 1 : 0; } }
    for (let xx = 0; xx < W; xx++) { let n = 0;
      for (let y = -r; y < H; y++) { if (y + r < H && Hm[(y + r) * W + xx]) n++; if (y - r - 1 >= 0 && Hm[(y - r - 1) * W + xx]) n--; if (y >= 0) D[y * W + xx] = n > 0 ? 1 : 0; } }
    for (let i = 0; i < W * H; i++) if (!D[i] && d[i * 4 + 3] > 60 && Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) < 225) hit[i] = 1;
    // grouped on a coarse grid (~1/8") so a piece's outline and its fill count as one piece
    const g = Math.max(3, Math.round(ppi * 0.125)), gw = Math.ceil(W / g), gh = Math.ceil(H / g), G = new Uint16Array(gw * gh);
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) if (hit[y * W + xx]) G[((y / g) | 0) * gw + ((xx / g) | 0)]++;
    const seen = new Uint8Array(gw * gh), out = [], minA = (ppi * 0.2) ** 2;
    for (let i = 0; i < gw * gh; i++) {
      if (!G[i] || seen[i]) continue;
      let a = 0, x0 = gw, y0 = gh, x1 = 0, y1 = 0; const st = [i]; seen[i] = 1;
      while (st.length) { const k = st.pop(), xx = k % gw, y = (k / gw) | 0; a += G[k]; if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = xx + dx, Y = y + dy, j = Y * gw + X; if (X >= 0 && Y >= 0 && X < gw && Y < gh && G[j] && !seen[j]) { seen[j] = 1; st.push(j); } } }
      if (a >= minA) out.push({ x: x0 * g, y: y0 * g, w: (x1 - x0 + 1) * g, h: (y1 - y0 + 1) * g, area: a });
    }
    // pieces whose boxes touch (an ear's outline split by its white fill) are one piece
    for (let merged = true; merged;) { merged = false;
      for (let i = 0; i < out.length && !merged; i++) for (let j = i + 1; j < out.length && !merged; j++) {
        const A = out[i], B2 = out[j], pad = g * 2;
        if (A.x - pad < B2.x + B2.w && B2.x - pad < A.x + A.w && A.y - pad < B2.y + B2.h && B2.y - pad < A.y + A.h) {
          const x0 = Math.min(A.x, B2.x), y0 = Math.min(A.y, B2.y), x1 = Math.max(A.x + A.w, B2.x + B2.w), y1 = Math.max(A.y + A.h, B2.y + B2.h);
          out[i] = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, area: A.area + B2.area }; out.splice(j, 1); merged = true; } } }
    return out.sort((a, b) => b.area - a.area);
  }
  // what a custom design is made as: "addon" / "custom" (art past the pattern) or "" (a normal cover; "trim" = cut to it)
  const customShapeOf = (C, pieces) => (C.shape === "trim" ? "" : C.shape === "addon" || C.shape === "custom" ? C.shape : pieces && pieces.length ? "addon" : "");
  // the page for a custom shape: the uploaded file itself, large and centred under the product name (no template,
  // no cut lines, nothing circled); before the file has loaded, the flat
  // the JR & Co. mark, top right of a page that isn't a 3D proof (those carry it in their own artwork)
  let JR_MARK = null, JR_MARK_P = null;
  const jrMark = () => JR_MARK_P || (JR_MARK_P = loadImg(`${(typeof process !== "undefined" && process.env && process.env.PUBLIC_URL) || ""}/brand/jr-logo-black.png`).then((im) => (JR_MARK = im)).catch(() => null));
  function shapePage(T, img, flat, side = 80, W = 1536, title = "") {
    const H = 1024, c = makeCanvas(W, H), x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, W, H);
    const src = img || flat, sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight;
    const k = Math.min((W - side * 2) / sw, (H - 170) / sh), fw = sw * k, fh = sh * k;
    x.imageSmoothingQuality = "high"; x.drawImage(src, (W - fw) / 2, 110 + (H - 150 - fh) / 2, fw, fh);
    x.fillStyle = "#1a1a1a"; x.font = "600 30px Helvetica, Arial, sans-serif"; x.textBaseline = "top";
    x.fillText((title || productLabel(T.product)).toUpperCase(), 60, 30);
    if (JR_MARK) { const mh = 86, mw = mh * (JR_MARK.width / JR_MARK.height); x.drawImage(JR_MARK, W - 50 - mw, 22, mw, mh); }
    return c;
  }
  /* Add-on pieces in 3D: each piece (an ear) is sewn into a seam, so where it meets the cut line is known on the flat.
     The proof's own map says where that stretch of seam lands in each view; if it lands on the cover's outline, the
     piece is drawn there standing straight out from the seam (scaled to that view, its outward side away from the
     cover), under the cover so the seam edge covers its root. Pieces are drawn flat: a floppy piece looks stiffer. */
  function addonLayer(P, T, art, pieces) {
    const W = T.w, H = T.h, M = patternInside(T), ppi = T.pxPerInch || 60, N = W * H;
    const ad = art.getContext("2d").getImageData(0, 0, W, H).data;
    const ink = (i) => ad[i * 4 + 3] > 60 && Math.min(ad[i * 4], ad[i * 4 + 1], ad[i * 4 + 2]) < 225;
    // panels: the connected inside areas, and for every pixel the nearest panel (so a piece belongs to one panel's seam)
    const lab = new Int16Array(N).fill(-1); let nl = 0;
    for (let i = 0; i < N; i++) { if (M[i] !== 1 || lab[i] >= 0) continue; const st = [i]; lab[i] = nl;
      while (st.length) { const k = st.pop(), x = k % W, y = (k / W) | 0;
        for (const j of [x > 0 ? k - 1 : -1, x < W - 1 ? k + 1 : -1, y > 0 ? k - W : -1, y < H - 1 ? k + W : -1]) if (j >= 0 && M[j] === 1 && lab[j] < 0) { lab[j] = nl; st.push(j); } }
      nl++; }
    const near = lab.slice(); let front = []; for (let i = 0; i < N; i++) if (near[i] >= 0) front.push(i);
    while (front.length) { const nx = []; for (const k of front) { const x = k % W, y = (k / W) | 0;
      for (const j of [x > 0 ? k - 1 : -1, x < W - 1 ? k + 1 : -1, y > 0 ? k - W : -1, y < H - 1 ? k + W : -1]) if (j >= 0 && near[j] < 0) { near[j] = near[k]; nx.push(j); } } front = nx; }
    // each piece's own pixels: art outside the pattern, holes inside its outline included, the paper around it not
    const parts = [];
    pieces.forEach((pc) => {
      const pad = Math.round(ppi * 0.3), x0 = Math.max(0, pc.x - pad), y0 = Math.max(0, pc.y - pad), x1 = Math.min(W - 1, pc.x + pc.w + pad), y1 = Math.min(H - 1, pc.y + pc.h + pad);
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1, bg = new Uint8Array(bw * bh), st = [];
      const free = (x, y) => { const i = y * W + x; return M[i] === 0 && !ink(i); };
      for (let x = x0; x <= x1; x++) { st.push([x, y0], [x, y1]); } for (let y = y0; y <= y1; y++) { st.push([x0, y], [x1, y]); }
      while (st.length) { const [x, y] = st.pop(), b = (y - y0) * bw + (x - x0); if (bg[b] || !free(x, y)) continue; bg[b] = 1;
        if (x > x0) st.push([x - 1, y]); if (x < x1) st.push([x + 1, y]); if (y > y0) st.push([x, y - 1]); if (y < y1) st.push([x, y + 1]); }
      for (let l = 0; l < nl; l++) {
        const px = []; let ax = [];
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = y * W + x; if (M[i] !== 0 || bg[(y - y0) * bw + (x - x0)] || near[i] !== l) continue; px.push(i); }
        if (px.length < (ppi * 0.2) ** 2) continue;
        const r = Math.max(2, Math.round(ppi * 0.12));
        // the seam points: for piece pixels at the pattern's edge, the first spot just inside the pattern (that's what the 3D maps)
        for (const i of px) { const x = i % W, y = (i / W) | 0;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { if (!M[(y + dy * r) * W + x + dx * r] || x + dx * r < 0 || x + dx * r >= W || y + dy * r < 0 || y + dy * r >= H) continue;
            for (let q = r; q < r * 4; q++) { const X = x + dx * q, Y = y + dy * q; if (X < 0 || Y < 0 || X >= W || Y >= H) break;
              if (M[Y * W + X] === 1) {   // the seam point, plus a few spots further in (a view may only show the cover a little in from its seam)
                const deep = [2, 6, 12, 20, 32].map((d) => [X + dx * d, Y + dy * d]).filter(([a, b]) => a >= 0 && b >= 0 && a < W && b < H && M[b * W + a] === 1);
                if (deep.length) ax.push(deep); break; } }
            break; } }
        if (ax.length < 5) continue;   // not touching the pattern: nothing to sew it to
        parts.push({ px, ax });
      }
    });
    if (!parts.length) return null;
    const out = makeCanvas(P.w, P.h), ctx = out.getContext("2d");
    // where the views cover the page (all layers together): an outline point has empty page right next to it
    const U = new Uint8Array(P.w * P.h);
    P.views.forEach((v) => { if (v.draft || !v.basePx) return; const [bx, by, bw, bh] = v.bbox; for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (v.basePx[(y * bw + x) * 4 + 3] > 40) { const X = bx + x, Y = by + y; if (X >= 0 && Y >= 0 && X < P.w && Y < P.h) U[Y * P.w + X] = 1; } });
    const covered = (x, y) => { const X = Math.round(x), Y = Math.round(y); return X >= 0 && Y >= 0 && X < P.w && Y < P.h && U[Y * P.w + X]; };
    const kx = W / P.contentW, ky = H / P.contentH, cell = 3;
    let drawn = 0;
    parts.forEach((pt) => {
      const step = Math.max(1, Math.floor(pt.ax.length / 60)), A = pt.ax.filter((_, i) => i % step === 0), want = new Map(), flatPts = [];
      A.forEach((deep, i) => deep.forEach(([x, y], d) => { const id = flatPts.length; flatPts.push({ i, d, x, y }); const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const key = (cy + dy) * 100000 + cx + dx; if (!want.has(key)) want.set(key, []); want.get(key).push(id); } }));
      let best = null;
      P.views.forEach((v) => {
        if (v.draft || !v.uvArr) return;
        const [bx, by, bw, bh] = v.bbox, uv = v.uvArr, sum = flatPts.map(() => [0, 0, 0]);
        for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const k = (y * bw + x) * 2, u = uv[k]; if (u === 65535 || v.basePx[(y * bw + x) * 4 + 3] < 40) continue;
          const fx = u * kx, fy = uv[k + 1] * ky, key = Math.floor(fy / cell) * 100000 + Math.floor(fx / cell), hits = want.get(key); if (!hits) continue;
          for (const id of hits) { const q = flatPts[id]; if (Math.abs(q.x - fx) <= cell && Math.abs(q.y - fy) <= cell) { sum[id][0] += bx + x; sum[id][1] += by + y; sum[id][2]++; } } }
        // per seam point: the shallowest spot this view shows
        const F = [], V = [], byI = new Map(); flatPts.forEach((q, id) => { if (sum[id][2] && (!byI.has(q.i) || flatPts[byI.get(q.i)].d > q.d)) byI.set(q.i, id); });
        byI.forEach((id, i) => { F.push(A[i][0]); V.push([sum[id][0] / sum[id][2], sum[id][1] / sum[id][2]]); });
        if (F.length < A.length * 0.5) return;   // that stretch of seam isn't in this view
        // the seam must sit on (or just in from) this view's outline: the empty page is close by. Seen face-on (the side
        // views), it's well inside the outline: the piece points at you there, so it isn't drawn in that view.
        const reach = (x, y) => { let b2 = 99; for (let a = 0; a < 16; a++) { const t = (a / 16) * Math.PI * 2; for (let q = 1; q < 40; q += 2) if (!covered(x + Math.cos(t) * q, y + Math.sin(t) * q)) { if (q < b2) b2 = q; break; } } return b2; };
        const ds = V.map(([x, y]) => reach(x, y)), ok = ds.filter((q) => q < 24).length;
        if (ok < V.length * 0.6) return;
        const md = ds.reduce((a, q) => a + Math.min(q, 24), 0) / ds.length;
        if (!best || md < best.md - 2 || (Math.abs(md - best.md) <= 2 && F.length > best.F.length)) best = { F, V, md, view: v };
      });
      if (!best) return;
      const { F, V } = best, mean = (L) => [L.reduce((a, p) => a + p[0], 0) / L.length, L.reduce((a, p) => a + p[1], 0) / L.length];
      const aF = mean(F), aV = mean(V);
      // the seam's direction on the flat (principal axis of the attachment points) and the same two ends in the view
      let sxx = 0, sxy = 0, syy = 0; F.forEach(([x, y]) => { const dx = x - aF[0], dy = y - aF[1]; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; });
      const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), tf = [Math.cos(th), Math.sin(th)];
      let lo = 0, hi = 0; F.forEach((p, i) => { const s = (p[0] - aF[0]) * tf[0] + (p[1] - aF[1]) * tf[1]; if (s < (F[lo][0] - aF[0]) * tf[0] + (F[lo][1] - aF[1]) * tf[1]) lo = i; if (s > (F[hi][0] - aF[0]) * tf[0] + (F[hi][1] - aF[1]) * tf[1]) hi = i; });
      const lf = Math.hypot(F[hi][0] - F[lo][0], F[hi][1] - F[lo][1]), tvRaw = [V[hi][0] - V[lo][0], V[hi][1] - V[lo][1]], lv = Math.hypot(...tvRaw);
      if (lf < ppi * 0.15 || lv < 2) return;
      const k = lv / lf, tv = [tvRaw[0] / lv, tvRaw[1] / lv], tfd = [(F[hi][0] - F[lo][0]) / lf, (F[hi][1] - F[lo][1]) / lf];
      // outward: on the flat, toward the piece; in the view, toward the empty page
      const pc = mean(pt.px.filter((_, i) => i % 7 === 0).map((i) => [i % W, (i / W) | 0]));
      let nf = [-tfd[1], tfd[0]]; if ((pc[0] - aF[0]) * nf[0] + (pc[1] - aF[1]) * nf[1] < 0) nf = [-nf[0], -nf[1]];
      let nv = [-tv[1], tv[0]]; const free = (sg) => V.reduce((a, [x, y]) => a + (covered(x + sg * nv[0] * 10, y + sg * nv[1] * 10) ? 0 : 1), 0);
      if (free(-1) > free(1)) nv = [-nv[0], -nv[1]];
      let push = 0; for (let q = 0; q < 40 && covered(aV[0] + nv[0] * q, aV[1] + nv[1] * q); q++) push = q;   // root at the outline
      aV[0] += nv[0] * Math.max(0, push - 3); aV[1] += nv[1] * Math.max(0, push - 3);
      // the piece's pixels, with the leather grain
      let bx0 = W, by0 = H, bx1 = 0, by1 = 0; pt.px.forEach((i) => { const x = i % W, y = (i / W) | 0; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; });
      const pw = bx1 - bx0 + 1, ph = by1 - by0 + 1, pcv = makeCanvas(pw, ph), px2 = pcv.getContext("2d"), id = px2.createImageData(pw, ph);
      pt.px.forEach((i) => { const x = (i % W) - bx0, y = ((i / W) | 0) - by0, o = (y * pw + x) * 4; id.data[o] = ad[i * 4]; id.data[o + 1] = ad[i * 4 + 1]; id.data[o + 2] = ad[i * 4 + 2]; id.data[o + 3] = 255; });
      px2.putImageData(id, 0, 0); px2.globalCompositeOperation = "source-atop"; px2.fillStyle = grain(px2); px2.fillRect(0, 0, pw, ph);
      const sh = px2.createLinearGradient(0, 0, pw, ph); sh.addColorStop(0, "rgba(255,255,255,.06)"); sh.addColorStop(1, "rgba(0,0,0,.12)"); px2.fillStyle = sh; px2.fillRect(0, 0, pw, ph);
      // flat -> view: along the seam scaled like the seam, outward away from the cover (no foreshortening)
      const a = k * (tfd[0] * tv[0] + nf[0] * nv[0]), b = k * (tfd[0] * tv[1] + nf[0] * nv[1]), c = k * (tfd[1] * tv[0] + nf[1] * nv[0]), d = k * (tfd[1] * tv[1] + nf[1] * nv[1]);
      const e = aV[0] - (a * aF[0] + c * aF[1]), f = aV[1] - (b * aF[0] + d * aF[1]);
      const L = makeCanvas(P.w, P.h), lx = L.getContext("2d");
      lx.save(); lx.setTransform(a, b, c, d, e, f); lx.shadowColor = "rgba(0,0,0,.28)"; lx.shadowBlur = 6; lx.shadowOffsetY = 3; lx.drawImage(pcv, bx0, by0); lx.restore();
      const vw = best.view, [vx, vy, vw2, vh2] = vw.bbox, vm = makeCanvas(vw2, vh2), vmx = vm.getContext("2d"), vid = vmx.createImageData(vw2, vh2);
      for (let i = 0; i < vw2 * vh2; i++) vid.data[i * 4 + 3] = vw.basePx[i * 4 + 3];
      vmx.putImageData(vid, 0, 0); lx.globalCompositeOperation = "destination-out"; lx.drawImage(vm, vx, vy);   // its own cover sits over its root
      ctx.drawImage(L, 0, 0);
      drawn++;
    });
    return drawn ? out : null;
  }
  /** The main colours of a custom design's art inside the pattern (for the page's How it's made dots): [{hex, share}] */
  async function customArtColors(spec) {
    const T = templates.find((t) => t.id === spec.tpl), C = spec.custom || {}, img = customArt(C.fileId);
    if (!T || !img) return [];
    await loadTemplateAssets(T);
    const art = makeCanvas(T.w, T.h); drawCustomArt(art.getContext("2d"), img, C.fit || (await fitCustomArt(T.id, img)) || { x: 0, y: 0, w: T.w, rot: 0 });
    const M = T.frameImg ? patternInside(T) : null, d = art.getContext("2d").getImageData(0, 0, T.w, T.h).data, px = [];
    for (let i = 0; i < T.w * T.h; i += 7) if ((!M || M[i] === 1) && d[i * 4 + 3] > 200) px.push([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]]);
    if (!px.length) return [];
    const K = 6; px.sort((a, b) => lum(a) - lum(b));
    let cent = [...Array(K)].map((_, k) => px[Math.floor(((k + 0.5) / K) * px.length)].slice()); const asg = new Array(px.length);
    for (let it = 0; it < 8; it++) { const sum = [...Array(K)].map(() => [0, 0, 0, 0]);
      px.forEach((q, j) => { let b = 0, bd = 1e9; cent.forEach((cc, k) => { const dd = (q[0] - cc[0]) ** 2 + (q[1] - cc[1]) ** 2 + (q[2] - cc[2]) ** 2; if (dd < bd) { bd = dd; b = k; } }); asg[j] = b; sum[b][0] += q[0]; sum[b][1] += q[1]; sum[b][2] += q[2]; sum[b][3]++; });
      cent = cent.map((cc, k) => (sum[k][3] ? [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]] : cc)); }
    const cl = []; cent.forEach((cc, k) => { const n = asg.filter((a) => a === k).length; if (!n) return; const m = cl.find((q) => dE(q.rgb, cc) < 16); if (m) m.n += n; else cl.push({ rgb: cc, n }); });
    return cl.sort((a, b) => b.n - a.n).filter((c) => c.n / px.length > 0.06).slice(0, 4).map((c) => ({ hex: rgbToHex(c.rgb.map(Math.round)), share: c.n / px.length }));
  }
  async function renderCustom(T, P, spec, fur, flatDpi) {
    if (spec.custom && spec.custom.auto && !customArt(spec.custom.fileId)) await LL.ensureAutoArt(spec);   // laid out from another product's art
    const C = spec.custom || {}, img = customArt(C.fileId);
    const art = makeCanvas(T.w, T.h), ax = art.getContext("2d");
    // designs placed before the exact fit (fit never moved by hand, art on the template canvas): line up exactly now
    const old = C.fit && !C.fit.v && C.fit0 && JSON.stringify(C.fit) === JSON.stringify(C.fit0) && img && sameCanvas(T, img);
    if (img) drawCustomArt(ax, img, (!old && C.fit) || (await fitCustomArt(T.id, img)) || { x: 0, y: 0, w: T.w, rot: 0 });
    const pieces = img && T.frameImg ? artOutside(T, art) : [], shape = customShapeOf(C, pieces);
    if (img && C.shape === "trim" && T.frameImg) {   // trimmed to the pattern: everything outside the cut pieces goes
      const B = T._lo || T, M = patternInside(T), m = makeCanvas(B.w, B.h), mx = m.getContext("2d"), id = mx.createImageData(B.w, B.h);
      for (let i = 0; i < B.w * B.h; i++) if (M[i]) id.data[i * 4 + 3] = 255;
      mx.putImageData(id, 0, 0); ax.globalCompositeOperation = "destination-in"; ax.drawImage(m, 0, 0, T.w, T.h); ax.globalCompositeOperation = "source-over";
    }
    const flat = makeCanvas(T.w, T.h), x = flat.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, T.w, T.h);
    if (img) x.drawImage(art, 0, 0);
    else { x.fillStyle = "#999"; x.font = `${Math.round(T.w / 24)}px Helvetica, Arial, sans-serif`; x.textAlign = "center"; x.fillText("Custom art loading…", T.w / 2, T.h / 2); }
    if (T.frameImg) { x.globalCompositeOperation = "multiply"; x.drawImage(T.frameImg, 0, 0); x.globalCompositeOperation = "source-over"; }   // cut lines over the art (the frame's white doesn't hide art past the pattern)
    if (flatDpi) return { flat, dpi: T.pxPerInch || 60 };
    const outside = { pieces: pieces.length, shape };
    // add-on pieces / custom pattern: the page is the uploaded file as it is (flat, not 3D).
    // addonLayer() can draw add-on pieces in 3D if that's wanted again: renderProof(P, flat, fur, null, furMaskOf(T, flat), addonLayer(P, T, art, pieces))
    if (shape) { const canvas = shapePage(T, img, flat, undefined, undefined, specLabel(spec)); return { flat, canvas, proof: canvas, outside }; }
    const canvas = P ? renderProof(P, flat, fur, null, furMaskOf(T, flat)) : flat;
    // fairway art laid out on the driver's barrel (made before the Barrel Fairway had its own pattern): titled for what it is
    if (P && T.product === "Barrel" && isFairwayBarrel(spec)) {
      const Q = proofs.find((p) => p.name === "Barrel Fairway"), ov = Q && Q.overlay ? await loadImg(Q.dir + Q.overlay) : null;
      if (ov) { const g = canvas.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(40, 30, 500, 80); g.drawImage(ov, 40, 30, 500, 80, 40, 30, 500, 80); }
    }
    return { flat, canvas, proof: canvas, outside };
  }
  // main + secondary logo designs: the same art laid out on the other products (logoLayout.js)
  const LL = makeLogoLayout({ templates, loadTemplateAssets, patternInside, customArt, setCustomArt, fitCustomArt, drawCustomArt, customTemplate, makeCanvas });
  /* ----- printed towels ----- */
  const PUB = `${(typeof process !== "undefined" && process.env && process.env.PUBLIC_URL) || ""}/brand/towel/`, towelImgs = {};
  const towelImg = (name) => towelImgs[name] || (towelImgs[name] = loadImg(PUB + name).then((im) => { if (!im) { delete towelImgs[name]; throw new Error("The towel artwork couldn't be loaded. Check the connection and try again."); } return im; }));
  let towelCamo = null;
  function camoPrint(img, cols) {   // the camo's layers (red: camo 2, green: camo 1, the rest camo 3) in three colors
    const key = cols.join(); if (towelCamo && towelCamo.key === key) return towelCamo.c;
    const c = makeCanvas(img.width, img.height), x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const im = x.getImageData(0, 0, c.width, c.height), d = im.data, [A, B, L] = cols.map(hexToRgb);
    for (let i = 0; i < d.length; i += 4) { const m = d[i] / 255, k = d[i + 1] / 255; for (let q = 0; q < 3; q++) { const v = L[q] + (B[q] - L[q]) * m; d[i + q] = v + (A[q] - v) * k; } d[i + 3] = 255; }
    x.putImageData(im, 0, 0); towelCamo = { key, c }; return c;
  }
  // the biggest canvas this device can really draw on, at most `dpi`
  function towelCanvas(dpi) {
    for (let k = dpi; ; k = Math.round(k / 1.5)) {
      const c = makeCanvas(Math.round(TOWEL_IN[0] * k), Math.round(TOWEL_IN[1] * k)), x = c.getContext("2d");
      if (x) { x.fillStyle = "#fff"; x.fillRect(c.width - 1, c.height - 1, 1, 1); let ok = false; try { ok = x.getImageData(c.width - 1, c.height - 1, 1, 1).data[3] === 255; } catch { ok = false; } if (ok) return { c, x, ppi: k }; }
      c.width = c.height = 0; if (k < 40) throw new Error("This device doesn't have the memory to draw the towel.");
    }
  }
  async function towelPainting(P, dpi) {   // the part of the photo the towel shows, painted: cover fit, then zoom and move
    const src = photoOf(P).src; if (!src) return null;
    const a = src.width / src.height, A = TOWEL_IN[0] / TOWEL_IN[1], z = Math.max(1, P.zoom || 1);
    const w = Math.min(1, A / a) / z, h = Math.min(1, a / A) / z, at = (v, s) => Math.max(0, Math.min(1 - s, (1 - s) / 2 - (v || 0) * s));
    const x = at(P.x, w), y = at(P.y, h);
    if (!dpi) { const im = await paintedCourse(P); return { im, x: x * im.width, y: y * im.height, w: w * im.width, h: h * im.height }; }
    const cw = Math.min(4200, Math.round(TOWEL_IN[0] * dpi)), ch = Math.round(cw / A), c = makeCanvas(cw, ch), g = c.getContext("2d");   // painted again big, with the same brush marks
    g.imageSmoothingQuality = "high"; g.drawImage(src, x * src.width, y * src.height, w * src.width, h * src.height, 0, 0, cw, ch);
    const r = await oilPaintAsync(g.getImageData(0, 0, cw, ch), P.look, cw / w / 1100); g.putImageData(new ImageData(r.data, r.width, r.height), 0, 0);
    return { im: c, x: 0, y: 0, w: cw, h: ch };
  }
  async function renderTowel(spec, flatDpi) {
    const T = templates.find((t) => t.id === spec.tpl) || templates.find((t) => t.towel === "camo"), way = T.towel, P = { ...PAINT_DEFAULT, ...(spec.paint || {}) };
    const hex = (label) => ((spec.roles.find((r) => r.label === label) || spec.roles[0]).mat || WHITE).hex;
    const alt = spec.altLogo && spec.altLogo.png ? await altLogoState(spec.altLogo) : null;
    const [photo, camo, painting] = await Promise.all([flatDpi ? null : towelImg("photo.webp"), way === "camo" ? towelImg("camo.png") : null,
      way === "painted" ? towelPainting(P, flatDpi && Math.min(flatDpi, 200)) : null, flatDpi ? null : jrMark()]);
    const { c: flat, x, ppi } = towelCanvas(flatDpi ? (way === "painted" ? Math.min(flatDpi, 200) : flatDpi) : TOWEL_PPI), W = flat.width, H = flat.height;
    x.imageSmoothingQuality = "high";
    const main = alt ? { ...LOGO } : null;
    try {   // nothing waits from here on, so no other drawing sees the swap
      if (alt) Object.assign(LOGO, alt);
      const own = spec.logoColors && spec.logoColors.length ? mergeMaps(LOGO.map, spec.logoColors) : null;
      ACTIVE = own ? { map: own, canvas: recolor(own) } : null; PPI = ppi;
      STROKE = spec.logoStroke && spec.logoStroke.width > 0 ? spec.logoStroke : null; PATCHBG = spec.logoPatch || null;
      const ink = spec.towel && spec.towel.ink ? hex("Logo") : null, s = spec.logoScale || 1, bw = (T.logo.w / TOWEL_PPI) * ppi * s, bh = (T.logo.h / TOWEL_PPI) * ppi * s;
      const at = spec.logoAt || {}, ox = (at.dx || 0) * ppi, oy = (at.dy || 0) * ppi;
      x.fillStyle = way === "camo" ? hex("Camo 1") : way === "painted" ? "#e9e6df" : hex("Background"); x.fillRect(0, 0, W, H);
      const L = LOGO.canvas, r = L ? Math.min(bw / L.width, bh / L.height) : 0, lw = L ? L.width * r : 0, lh = L ? L.height * r : 0;
      const markOf = (tint) => { const k = logoLayer(lw, lh, tint); return STROKE ? stroked(k, STROKE.color, STROKE.width * ppi).img : k; };
      if (way === "camo") x.drawImage(camoPrint(camo, [hex("Camo 1"), hex("Camo 2"), hex("Camo 3")]), 0, 0, W, H);
      if (way === "painted" && painting) x.drawImage(painting.im, painting.x, painting.y, painting.w, painting.h, 0, 0, W, H);
      if (L && way === "fade") {   // marks run up the towel in staggered columns, strong at one end, soft at the other
        const lay = makeCanvas(W, H), q = lay.getContext("2d"), m = markOf(ink ? "#000000" : null), dx = lh + (lw / lh > 1.6 ? 0.6 : 0.1) * ppi, dy = lw + 1.6 * ppi;
        for (let c = -2; c * dx < W + 2 * dx; c++) for (let j = -4; j * dy < H + 4 * dy; j++) {
          q.save(); q.translate((c + 0.5) * dx + ox, j * dy + (c & 1 ? dy / 2 : 0) + c * dx * 0.045 + oy); q.rotate(-Math.PI / 2); q.drawImage(m, -m.width / 2, -m.height / 2); q.restore();
        }
        const g = q.createLinearGradient(W * 0.04, 0, W * 0.92, 0);
        if (ink) { const a = hexToRgb(ink), b = hexToRgb(hex("Faded logo")); for (let i = 0; i <= 8; i++) { const t = Math.pow(i / 8, 0.85); g.addColorStop(i / 8, rgbToHex(a.map((v, n) => Math.round(v + (b[n] - v) * t)))); } q.globalCompositeOperation = "source-in"; }
        else { g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(1, "rgba(0,0,0,.2)"); q.globalCompositeOperation = "destination-in"; }
        q.fillStyle = g; q.fillRect(0, 0, W, H); x.drawImage(lay, 0, 0); lay.width = lay.height = 0;
      } else if (L && way === "pattern") {   // tilted, every other column half a step down
        const m = markOf(ink), a = (18 * Math.PI) / 180, dx = lw * Math.cos(a) + lh * Math.sin(a) + 0.8 * ppi, dy = lw * Math.sin(a) + lh * Math.cos(a) + 0.8 * ppi;
        for (let c = -2; c * dx < W + 2 * dx; c++) for (let j = -2; j * dy < H + 2 * dy; j++) {
          x.save(); x.translate(c * dx + 0.6 * ppi + ox, j * dy + (c & 1 ? dy / 2 : 0) + oy); x.rotate(-a); x.drawImage(m, -m.width / 2, -m.height / 2); x.restore();
        }
      } else if (L) {
        const cx = ((T.logo.x + T.logo.w / 2) / TOWEL_PPI) * ppi + ox, cy = ((T.logo.y + T.logo.h / 2) / TOWEL_PPI) * ppi + oy;
        if (way === "painted") { x.save(); x.shadowColor = "rgba(0,0,0,.5)"; x.shadowBlur = 0.55 * ppi; x.drawImage(logoLayer(lw, lh, ink), cx - lw / 2, cy - lh / 2); x.restore(); }   // a soft shade behind it, so it reads on any picture
        drawLogo(x, cx, cy, bw, bh, null, { flat: true, tint: ink });
      }
    } finally { ACTIVE = null; STROKE = null; PATCHBG = null; if (main) Object.assign(LOGO, main); }
    if (flatDpi) return { flat, dpi: ppi, photo: way === "painted" };
    // the page: the art on JR & Co.'s towel photo, where the printed towel template puts it
    const page = makeCanvas(1536, 1024), g = page.getContext("2d"), t = makeCanvas(photo.width, photo.height), q = t.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, 1536, 1024); q.imageSmoothingQuality = "high";
    q.drawImage(flat, 26 - 88, 155 - 216, 1491, 818); q.globalCompositeOperation = "multiply"; q.drawImage(photo, 0, 0); q.globalCompositeOperation = "destination-in"; q.drawImage(photo, 0, 0);
    g.save(); g.shadowColor = "rgba(70,70,70,.42)"; g.shadowBlur = 20; g.shadowOffsetX = 4; g.shadowOffsetY = 8; g.drawImage(t, 88, 216); g.restore(); t.width = t.height = 0;
    g.fillStyle = "#b5b5b5"; g.font = "700 46px Helvetica, Arial, sans-serif"; g.textBaseline = "top"; g.fillText("PRINTED TOWEL", 41, 46);
    if (JR_MARK) g.drawImage(JR_MARK, 1395, 32, 88, 88 * (JR_MARK.height / JR_MARK.width));
    return { flat, canvas: page, proof: page };
  }
  async function renderFlat(spec, opts, dpi = 300) {
    return renderSpec(spec, { ...opts, flatDpi: dpi });
  }
  // the templates / proof a drawing uses stay loaded while it runs; afterwards the least recently used are let go
  async function renderSpec(spec, opts) {
    if (spec && (isNeedlepoint(spec.product) || spec.kind === "custom")) await jrMark();
    if (spec && isNeedlepoint(spec.product)) return renderNeedlepoint(spec, opts && opts.flatDpi);
    if (spec && spec.kind === "towel") return renderTowel(spec, opts && opts.flatDpi);
    const T = templates.find((t) => t.id === spec.tpl), P = T && proofs.find((p) => p.name === T.product), held = [T, P].filter(Boolean);
    held.forEach((o) => ASSET_BUSY.set(o, (ASSET_BUSY.get(o) || 0) + 1));
    try { return await renderSpecNow(spec, opts); }
    finally { held.forEach((o) => { const n = (ASSET_BUSY.get(o) || 1) - 1; if (n) ASSET_BUSY.set(o, n); else ASSET_BUSY.delete(o); }); trimAssets(); }
  }
  // the logo scale a design is drawn at: its own (set in Edit), or the session's, which some designs make bigger or smaller
  function drawnScale(spec, T, s) {
    if (spec.logoScale) return spec.logoScale;
    if (spec.kind === "towel") return 1;   // its own size: a towel's logo isn't tied to the headcovers'
    if (spec.kind === "diagonal" && /^(Blade|Mid Mallet)$/.test(T.product)) return (s || 2.2) * 0.62;
    if (spec.kind === "zigzag") return (s || 2.2) * (ZIG_BIG[T.product] || 1.6);
    if (spec.kind === "colorblock" && isBarrel(T.product)) return (s || 1) * 0.75;
    return s;
  }
  // how much of a logo's picture the art itself fills (a cleaned-up logo keeps a thin clear margin): [across, down]
  const INK = new WeakMap();
  function inkShare(c, ver) {
    const hit = INK.get(c); if (hit && hit[0] === ver) return hit[1];
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const r = x1 < 0 ? [1, 1] : [(x1 - x0 + 1) / c.width, (y1 - y0 + 1) / c.height]; INK.set(c, [ver, r]); return r;
  }
  // the logo's real size on the flat pattern, in inches, at a logo scale (the same boxes and limits renderTemplate draws it with)
  function logoInchesAt(spec, T, s) {
    const alt = spec.altLogo && spec.altLogo.png ? ALT_LOGOS.get(spec.altLogo.id) : null, lc = alt ? alt.canvas : LOGO.canvas;
    if (!lc || (spec.altLogo && spec.altLogo.png && !alt)) return null;
    const B = T._lo || T, ppi = B.pxPerInch || 60, k = spec.kind, ink = inkShare(lc, alt ? alt.ver : LOGO.ver);
    const fit = (w, h, rot, m) => {
      const r = Math.min(w / lc.width, h / lc.height) / ppi, a = ((rot || 0) * Math.PI) / 180, q = m || [1, 0, 0, 1];
      const len = (x, y) => Math.hypot(q[0] * x + q[2] * y, q[1] * x + q[3] * y);   // m stretches the logo on the flat
      return { w: lc.width * ink[0] * r * len(Math.cos(a), Math.sin(a)), h: lc.height * ink[1] * r * len(-Math.sin(a), Math.cos(a)) };
    };
    if (k === "patch") {
      if (!B.patch) return null;
      const P = { ...PATCH_DEFAULT, ...(spec.patch || {}) }, R2 = B.patch.r * (P.size || 1) * (1 - (P.ring == null ? 0.18 : P.ring)), keep = LOGO.canvas;
      try { LOGO.canvas = lc; const z = patchLogoSize(R2, P); return { w: ((z.w * ink[0]) / ppi) * PATCH_REAL, h: ((z.h * ink[1]) / ppi) * PATCH_REAL }; } finally { LOGO.canvas = keep; }
    }
    if (k === "number") {
      if (!B._front && !(B.patternImgs && B.patternImgs.front)) return null;
      const G = numberLogoPlace(B, { ...NUMBER_DEFAULT, ...(spec.number || {}) }, ppi, s); return fit(G.w, G.h, G.rot, G.m);
    }
    if (k === "riveted") {
      if (!B.logo || (!B._frontDist && !B.frameImg)) return null;
      const keep = LOGO.canvas;
      try {
        LOGO.canvas = lc;
        const b = plateBox(B, { ...PLATE_DEFAULT, ...(spec.plate || {}) }), t = (b.logo.rot || 0) % 180 !== 0, room = 0.3 * ppi;
        const c = Math.min((s || 2.2) / 2.2, ((t ? b.h : b.w) - room) / b.logo.w, ((t ? b.w : b.h) - room) / b.logo.h);
        return fit(b.logo.w * c, b.logo.h * c);
      } finally { LOGO.canvas = keep; }
    }
    if (B.scatter) { const w = Math.max(...B.scatter.map((m) => m.w)) * Math.min(s || 1, 1.15); return fit(w, w); }
    const L = (B.logos && B.logos[0]) || B.logo;
    return L ? fit(L.w * s, L.h * s, L.rot, L.m) : null;
  }
  async function renderSpecNow(spec, { oneColor, logoScale, fur, flatDpi }) {
    let T = templates.find((t) => t.id === spec.tpl);
    if (!T) return null;
    const T60 = T;
    const P = proofs.find((p) => p.name === T.product);
    // "Handles" (wine tote) is a proof-only part: kept out of the design's own colours
    const r = spec.roles.filter((x) => x.label !== "Handles").map((x) => x.mat);
    // circle patch: the handles are always the bottom patch's leather (designs saved earlier kept the second pick)
    const stripeRole = spec.kind === "number" && spec.roles.some((x) => x.label === "Handles") ? spec.roles.find((x) => x.label === "Stripe") : null;   // Old School: handles always match the stripe
    const handleRole = spec.kind === "patch" && r[1] && spec.roles.some((x) => x.label === "Handles") ? { label: "Handles", mat: r[1] } : stripeRole ? { label: "Handles", mat: stripeRole.mat } : spec.roles.find((x) => x.label === "Handles");
    await Promise.all([ensureTiles([...r, fur, WHITE, BLACK, NAVY, ...(handleRole ? [handleRole.mat] : [])]), loadTemplateAssets(T), P && (!flatDpi || spec.kind === "logoscatter") ? loadProofAssets(P) : null]);   // scattered: the 3D maps say what shows
    if (spec.kind === "custom") return renderCustom(T, P, spec, fur, flatDpi);
    if (flatDpi) T = await hiTemplate(T60, flatDpi);
    CUR = { mats: r };
    let mats, thread = null, stripes = null, tartan = null, pattern = null, paint = null, camotext = null, patch = null, quilt = null, pinstripe = null, diagonal = null, zigzag = null, logoAt = spec.logoAt, stockPrint = null, number = null, backMat = null, colorblock = null, perf = null, plate = null;
    switch (spec.kind) {
      case "quilted": mats = [r[0], r[0], r[0], r[0]]; thread = r[1].hex; quilt = { pattern: "diamond", size: 1, ...(spec.quilt || {}) }; break;
      case "pinstripe": mats = [r[0], r[0], r[0], r[0]]; pinstripe = { gap: 0.4, width: 0.025, ...(spec.pinstripe || {}), color: r[1].hex }; break;
      case "diagonal": mats = [r[0], r[0], r[0], r[0]]; diagonal = { ...DIAGONAL_DEFAULT, ...(spec.diagonal || {}), colors: [r[1].hex, (r[2] || r[1]).hex] };
        logoScale = drawnScale(spec, T, logoScale);   // the narrow top: the logo stays on it, clear of the sides
        break;
      case "exotic": mats = [r[0], r[0], r[0], r[0]]; break;
      case "zigzag": mats = [r[0], r[0], r[0], r[0]]; zigzag = { ...ZIGZAG_DEFAULT, ...(spec.zigzag || {}) };
        logoScale = drawnScale(spec, T, logoScale);   // an oversized logo: the zigzag is the design
        if (ZIG_DOWN[T.product]) logoAt = { dx: (logoAt && logoAt.dx) || 0, dy: ((logoAt && logoAt.dy) || 0) + ZIG_DOWN[T.product] };
        break;
      case "riveted": mats = [r[0], r[0], r[0], r[0]]; plate = { ...PLATE_DEFAULT, ...(spec.plate || {}), plate: r[1] || NAVY }; break;
      case "perforated": mats = [r[0], r[0], r[0], r[0]]; perf = { ...PERF_DEFAULT, ...(spec.perf || {}), under: r[1] || NAVY, logoScale: spec.logoScale || logoScale || 2.2 }; break;
      case "colorblock": { const bk = r[2] || r[0]; mats = [bk, bk, bk, bk]; colorblock = { ...COLORBLOCK_DEFAULT, ...(spec.colorblock || {}), top: r[0], bottom: r[1] || r[0], logoScale: spec.logoScale || logoScale || 1 };
        logoScale = drawnScale(spec, T, logoScale);   // the barrel top: a 25% smaller logo
        break; }
      case "stripes": mats = [r[0], r[0], r[0], r[0]]; stripes = r.slice(1); break;
      case "tartan": mats = [r[0], r[0], r[0], r[0]]; tartan = r.slice(1).map((m) => m.hex); break;
      case "flag": mats = [r[0], r[2], r[1], r[0], r[2]]; break;   // [back, field, red stripes, canton, stars]
      case "camo": mats = r.length >= 4 ? r : [...r, ...r].slice(0, 4); break;
      case "stockcamo": mats = r; break;
      case "flagtext": {
        mats = [r[0], r[0], r[0], r[0]];
        const C = { ...CAMOTEXT_DEFAULT, ...(spec.camotext || {}) };
        C.fill = "flag";
        C.outline = r[r.length - 1].hex; C.colors = [r[0].hex, r[0].hex, r[0].hex];
        camotext = C; break;
      }
      case "logoscatter": mats = [r[0], r[0], r[0], r[0]]; break;
      case "patch": mats = [r[0], r[0], r[0], r[0]]; patch = { ...PATCH_DEFAULT, ...(spec.patch || {}), bottom: r[1], top: r[2], engrave: (spec.patch && spec.patch.engrave) || burnColor(r[2] && r[2].rgb) }; break;
      case "camotext": mats = [r[0], r[0], r[0], r[0]]; camotext = { ...CAMOTEXT_DEFAULT, ...(spec.camotext || {}), colors: [r[1].hex, r[2].hex, r[0].hex], outline: r[3].hex };
        if (camotext.gradient) camotext.grad = [r[1].hex, r[2].hex];   // gradient letters: Camo 1 on the first letter to Camo 2 on the last
        break;
      case "painted": mats = [r[0], r[0], r[0], r[0]];
        { const P = { ...PAINT_DEFAULT, ...(spec.paint || {}) }; if (photoOf(P).src) paint = { ...P, img: await paintedCourse(P) }; }
        break;
      case "pattern": mats = [r[0], r[0], r[0], r[0]]; pattern = { ...PATTERN_DEFAULT, ...(spec.pattern || {}), ink: r[1].hex }; if (r[2] && T.patternImgs && T.patternImgs.back) backMat = r[2]; break;
      case "number": mats = [r[0], r[0], r[0], r[0]]; number = { ...NUMBER_DEFAULT, ...(spec.number || {}), mats: [r[1], r[2], r[3]] }; break;
      case "monogram": mats = [r[0], r[0], r[0], r[0]]; pattern = { ...PATTERN_DEFAULT, ...(spec.pattern || {}), emboss: r[0].hex, logoScale }; break;
      case "argyle": case "houndstooth": case "racing": mats = [r[0], r[0], r[0], r[0]]; stockPrint = { type: spec.kind, mats: r }; break;
      default: mats = [r[0], r[0], r[0], r[0]];
    }
    // a design can carry its own logo (spec.altLogo): swapped in for this drawing only, in its own colours
    const alt = spec.altLogo && spec.altLogo.png ? await altLogoState(spec.altLogo) : null, mainLogo = alt ? { ...LOGO } : null;
    if (alt) Object.assign(LOGO, alt);
    const own = spec.logoColors && spec.logoColors.length ? spec.logoColors : null;
    const map = own ? mergeMaps(LOGO.map, own) : null;
    ACTIVE = map ? { map, canvas: recolor(map) } : null;
    STROKE = spec.logoStroke && spec.logoStroke.width > 0 ? spec.logoStroke : null; PATCHBG = spec.logoPatch || null; PPI = T.pxPerInch || 60;
    let flat;
    let logoscatter = null;
    if (spec.kind === "logoscatter") {   // the extra logos, read once each
      const cfg = { ...SCATTER_DEFAULT, ...(spec.scatter || {}) };
      const extras = [];
      for (const a of (cfg.logos || []).filter((x) => x && x.png).slice(0, 2)) { try { extras.push(await altLogoState(a)); } catch {} }
      logoscatter = { cfg, extras };
    }
    PXK = (T.pxPerInch || 60) / 60;
    const flatOpts = { oneColor: oneColor && !own, logoScale, fur, logoAt, logoBack: !!spec.logoBack, thread, stripes, tartan, pattern, paint, camotext, patch, quilt, pinstripe, diagonal, zigzag, stockPrint, number, backMat, colorblock, perf, plate, logoscatter, noLogo: !!logoscatter, handles: handleRole && handleRole.mat };
    let gloss = null;
    try {
      flat = renderTemplate(T, mats, flatOpts);
      if (P && !flatDpi && r.some((m) => m && m.sheen)) { SHEEN_PASS = true; try { gloss = renderTemplate(T, mats, flatOpts); } catch { gloss = null; } finally { SHEEN_PASS = false; } }
    }
    finally { ACTIVE = null; STROKE = null; PATCHBG = null; PXK = 1; if (mainLogo) Object.assign(LOGO, mainLogo); }
    if (flatDpi) return { flat, dpi: T.pxPerInch };
    const whole = !!(logoscatter || pattern || diagonal || zigzag);
    // Mid Mallet: the side views' top strip shows the flat without what sits on the top (logo, patch, plate, lettering),
    // so the same leather, pattern and art run right up to the edge
    let bare = null;
    if (P && !zigzag && /mid mallet/i.test(P.name || "")) {   // (Zigzag Logo: the big logo is meant to wrap onto the sides)
      if (alt) Object.assign(LOGO, alt);
      PXK = (T.pxPerInch || 60) / 60;
      try { bare = renderTemplate(T, mats, { oneColor: oneColor && !own, logoScale, fur, logoAt, logoBack: !!spec.logoBack, thread, stripes, tartan, pattern, paint, camotext: null, patch: null, quilt, pinstripe, diagonal, zigzag, stockPrint, number: null, backMat, colorblock, perf, plate: null, logoscatter, noLogo: true, handles: handleRole && handleRole.mat }); }
      catch { bare = null; }
      finally { PXK = 1; if (mainLogo) Object.assign(LOGO, mainLogo); }
    }
    const canvas = P ? renderProof(P, flat, fur, handleRole && handleRole.mat, furMaskOf(T, flat), null, whole && !bare, bare, gloss) : flat;
    if (gloss) gloss.width = gloss.height = 0;
    if (bare) bare.width = bare.height = 0;   // all-over marks (and stripes) run over the top too
    return { flat, canvas, proof: canvas };
  }
  const allMats = () => [...SW, ...furs, ...STOCK.values()];
  const matById = (id) => {
    const m = allMats().find((x) => x.id === id);
    if (m) return m;
    // printed colours (camo text, stock camo) are made as designs are planned: a fresh page (reopened session,
    // or the order form redrawing a flat) makes them again from the colour in their id
    const hex = /^stock-([0-9a-f]{6})$/i.exec(id || "");
    return hex ? stockMat("#" + hex[1].toLowerCase()) : null;
  };

  async function generate({ slots, swapped, oneColor, logoScale, fur, quick, products }) {
    if (!LOGO.canvas || !slots.some(Boolean)) return { out: [], ms: 0 };
    const t0 = performance.now();
    const specs = await plan({ slots, swapped, products });
    const out = [];
    for (const sp of specs) {
      const r = await renderSpec(sp, { oneColor, logoScale, fur });
      if (r) out.push({ ...sp, mats: sp.roles.map((x) => x.mat), wide: true, tpl: true, spec: sp, ...r });
    }
    if (quick || !templates.length) {
      const A = expand(slots), B = [A[1], A[0], A[3], A[2]];
      const ways = swapped ? [["B", B], ["A", A]] : [["A", A], ["B", B]];
      DESIGNS.forEach((d) => ways.forEach(([cw, m]) => out.push({ design: d.name, cw, mats: m, canvas: renderOne(d, m, { oneColor }) })));
    }
    return { out, ms: performance.now() - t0 };
  }
  /** Restore a saved (already cleaned) logo without running the background cleanup again. */
  /* A second logo for one design: made from a picture with the same background cleanup, kept small (it travels
     inside the design's recipe as a PNG), and swapped in only while that design is drawn. */
  const ALT_LOGOS = new Map();   // id -> logo state
  async function altLogoState(a) {
    if (ALT_LOGOS.has(a.id)) return ALT_LOGOS.get(a.id);
    const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("The design's own logo couldn't be read.")); im.src = a.png; });
    const c = makeCanvas(img.width, img.height); c.getContext("2d").drawImage(img, 0, 0);
    const saved = { ...LOGO };
    try {
      Object.assign(LOGO, { canvas: c, base: c, orig: c, history: [], map: [], palette: null });
      afterLogo(0, true);
      const st = { ...LOGO, ver: "alt-" + a.id }; ALT_LOGOS.set(a.id, st); return st;
    } finally { Object.assign(LOGO, saved); }
  }
  /** A design's own logo: its colours and their standard thread picks, for the Edit panel's Logo colours. */
  async function altLogoColors(a) {
    const st = await altLogoState(a);
    return { palette: st.palette || [], map: st.map || [] };
  }
  /** Picture -> { id, png } for spec.altLogo: background cleaned like the main logo, at most 900 px. */
  async function makeAltLogo(blob, tol = 42, inside = false) {
    const img = await new Promise((res, rej) => { const u = URL.createObjectURL(blob), im = new Image();
      im.onload = () => { URL.revokeObjectURL(u); res(im); }; im.onerror = () => { URL.revokeObjectURL(u); rej(new Error("Couldn't read that image.")); }; im.src = u; });
    const saved = { ...LOGO };   // from here on nothing waits, so no other drawing sees the swap
    try {
      setLogoSource(img); processLogo(tol, inside);
      let c = LOGO.canvas; const k = Math.min(1, 900 / Math.max(c.width, c.height));
      if (k < 1) { const d = makeCanvas(Math.round(c.width * k), Math.round(c.height * k)), x = d.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(c, 0, 0, d.width, d.height); c = d; }
      return { id: "L" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), png: c.toDataURL("image/png") };
    } finally { Object.assign(LOGO, saved); }
  }
  async function restoreLogo(blob) {
    await loadBlob(blob);
    LOGO.base = cloneCanvas(LOGO.src); LOGO.canvas = cloneCanvas(LOGO.src); LOGO.history = []; LOGO.orig = cloneCanvas(LOGO.src);
    return afterLogo(0, true);
  }

  /* ----- logo intake + background removal ----- */
  function setLogoSource(img) {
    let w = img.naturalWidth || img.width || 600, h = img.naturalHeight || img.height || 600, k = 1;
    const L = Math.max(w, h);
    if (L > 1400) k = 1400 / L; else if (L < 700) k = 900 / L;
    const c = makeCanvas(Math.round(w * k), Math.round(h * k)), x = c.getContext("2d");
    x.imageSmoothingQuality = "high"; x.drawImage(img, 0, 0, c.width, c.height);
    LOGO.src = c; LOGO.history = []; LOGO.map = [];   // a new logo starts in its own colours
  }
  function loadBlob(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob), im = new Image();
      im.onload = () => { setLogoSource(im); URL.revokeObjectURL(url); resolve(); };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Couldn't read that image. Try right-click → Copy image on Google.")); };
      im.src = url;
    });
  }
  /** Flood-fill the background from the edges. tol = cleanup slider; inside = also clear trapped background. */
  function processLogo(tol, inside) {
    const t0 = performance.now();
    const s = LOGO.src, w = s.width, h = s.height, d = s.getContext("2d").getImageData(0, 0, w, h), p = d.data;
    const border = [];
    let transparentBorder = 0;
    for (let x = 0; x < w; x += 2) border.push((0 * w + x) * 4, ((h - 1) * w + x) * 4);
    for (let y = 0; y < h; y += 2) border.push(y * w * 4, (y * w + w - 1) * 4);
    border.forEach((i) => { if (p[i + 3] < 20) transparentBorder++; });
    if (transparentBorder < border.length * 0.5) {
      const bs = border.filter((i) => p[i + 3] > 200).map((i) => [p[i], p[i + 1], p[i + 2]]);
      const med = (k) => bs.map((b) => b[k]).sort((a, b) => a - b)[bs.length >> 1];
      const bg = [med(0), med(1), med(2)], t2 = tol * tol;
      const dist2 = (i) => { const a = p[i] - bg[0], b = p[i + 1] - bg[1], c = p[i + 2] - bg[2]; return a * a + b * b + c * c; };
      const mask = new Uint8Array(w * h), st = [];
      for (let x = 0; x < w; x++) st.push(x, (h - 1) * w + x);
      for (let y = 0; y < h; y++) st.push(y * w, y * w + w - 1);
      while (st.length) {
        const k = st.pop();
        if (mask[k]) continue;
        const i = k * 4;
        if (p[i + 3] > 20 && dist2(i) > t2) continue;
        mask[k] = 1;
        const x = k % w, y = (k / w) | 0;
        if (x > 0) st.push(k - 1); if (x < w - 1) st.push(k + 1); if (y > 0) st.push(k - w); if (y < h - 1) st.push(k + w);
      }
      if (inside) for (let k = 0; k < w * h; k++) if (!mask[k] && dist2(k * 4) < t2 * 0.55) mask[k] = 1;
      for (let k = 0; k < w * h; k++) {
        const i = k * 4;
        if (mask[k]) { p[i + 3] = 0; continue; }
        const x = k % w, y = (k / w) | 0;
        const edge = (x > 0 && mask[k - 1]) || (x < w - 1 && mask[k + 1]) || (y > 0 && mask[k - w]) || (y < h - 1 && mask[k + w]);
        if (edge) {   // un-premultiply the background out of anti-aliased edges
          const dd = Math.sqrt(dist2(i)), a = Math.min(1, Math.max(0.12, (dd - tol) / (tol * 1.4) + 0.2));
          for (let c = 0; c < 3; c++) p[i + c] = Math.max(0, Math.min(255, (p[i + c] - bg[c] * (1 - a)) / a));
          p[i + 3] = Math.round(p[i + 3] * a);
        }
      }
    }
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (p[(y * w + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 <= x0) throw new Error("Nothing left after cleanup. Lower the cleanup slider.");
    const tmp = makeCanvas(w, h); tmp.getContext("2d").putImageData(d, 0, 0);
    const pad = 6, out = makeCanvas(x1 - x0 + 1 + pad * 2, y1 - y0 + 1 + pad * 2);
    out.getContext("2d").drawImage(tmp, x0 - pad, y0 - pad, out.width, out.height, 0, 0, out.width, out.height);
    LOGO.base = out; LOGO.canvas = cloneCanvas(out); LOGO.history = [];
    // the untouched photo under the logo, for the restore brush
    const orig = makeCanvas(out.width, out.height); orig.getContext("2d").drawImage(s, x0 - pad, y0 - pad, out.width, out.height, 0, 0, out.width, out.height);
    LOGO.orig = orig;
    return afterLogo(performance.now() - t0, true);
  }
  /** Click on leftover background: flood-erase similar colour. Returns false if nothing to erase. */
  function eraseAt(lx, ly, tol) {
    const c = LOGO.canvas, x = c.getContext("2d"), w = c.width, h = c.height;
    const d = x.getImageData(0, 0, w, h), p = d.data, k0 = ly * w + lx, i0 = k0 * 4;
    if (p[i0 + 3] < 10) return null;
    LOGO.history.push(cloneCanvas(c));
    const ref = [p[i0], p[i0 + 1], p[i0 + 2]], t2 = tol * tol, seen = new Uint8Array(w * h), st = [k0];
    while (st.length) {
      const k = st.pop();
      if (seen[k]) continue;
      seen[k] = 1;
      const i = k * 4;
      if (p[i + 3] < 10) continue;
      const a = p[i] - ref[0], b = p[i + 1] - ref[1], cc = p[i + 2] - ref[2];
      if (a * a + b * b + cc * cc > t2) continue;
      p[i + 3] = 0;
      const xx = k % w, yy = (k / w) | 0;
      if (xx > 0) st.push(k - 1); if (xx < w - 1) st.push(k + 1); if (yy > 0) st.push(k - w); if (yy < h - 1) st.push(k + w);
    }
    x.putImageData(d, 0, 0);
    return afterLogo();
  }
  /* eraser / restore brush: start a stroke, paint, end it (one undo step per stroke) */
  function brushStart() { if (LOGO.canvas) LOGO.history.push(cloneCanvas(LOGO.canvas)); }
  function brushAt(lx, ly, r, restore) {
    const c = LOGO.canvas; if (!c) return;
    const x = c.getContext("2d"), g = x.createRadialGradient(lx, ly, r * 0.6, lx, ly, r);
    g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(1, "rgba(0,0,0,0)");
    if (!restore) { x.save(); x.globalCompositeOperation = "destination-out"; x.fillStyle = g; x.beginPath(); x.arc(lx, ly, r, 0, Math.PI * 2); x.fill(); x.restore(); return; }
    if (!LOGO.orig) return;
    const t = makeCanvas(r * 2 + 2, r * 2 + 2), tx = t.getContext("2d"), ox = Math.floor(lx - r - 1), oy = Math.floor(ly - r - 1);
    tx.drawImage(LOGO.orig, -ox, -oy); tx.globalCompositeOperation = "destination-in";
    const g2 = tx.createRadialGradient(lx - ox, ly - oy, r * 0.6, lx - ox, ly - oy, r); g2.addColorStop(0, "rgba(0,0,0,1)"); g2.addColorStop(1, "rgba(0,0,0,0)");
    tx.fillStyle = g2; tx.fillRect(0, 0, t.width, t.height);
    x.drawImage(t, ox, oy);
  }
  function brushEnd() { return afterLogo(); }
  /** For the Edit logo pop-up: take a copy on open, put it back on Cancel. */
  const logoSnapshot = () => (LOGO.canvas ? { canvas: cloneCanvas(LOGO.canvas), history: LOGO.history.slice(), map: (LOGO.map || []).slice(), base: LOGO.base, orig: LOGO.orig, palette: LOGO.palette } : null);
  /** After editing: crop to what's left of the logo (+ a little room), so sizing uses the logo, not the old box. */
  function trimLogo() {
    const c = LOGO.canvas; if (!c) return null;
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return afterLogo();
    const pad = 6; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(c.width - 1, x1 + pad); y1 = Math.min(c.height - 1, y1 + pad);
    if (x0 === 0 && y0 === 0 && x1 === c.width - 1 && y1 === c.height - 1) return afterLogo();
    const crop = (src) => { if (!src) return src; const k = makeCanvas(x1 - x0 + 1, y1 - y0 + 1); k.getContext("2d").drawImage(src, -x0, -y0); return k; };
    LOGO.canvas = crop(LOGO.canvas); LOGO.orig = crop(LOGO.orig); LOGO.base = crop(LOGO.base); LOGO.history = [];
    return afterLogo();
  }
  function logoRestore(sn) { if (!sn) return null; Object.assign(LOGO, { canvas: sn.canvas, history: sn.history, map: sn.map, base: sn.base, orig: sn.orig, palette: sn.palette }); return afterLogo(); }
  function setLogoColors(map) { LOGO.map = map || []; return afterLogo(); }
  /** The logo drawn with a given colour map (for previews and swatch pickers). */
  const logoWith = (map) => recolor(map);
  function undoErase() { const h = LOGO.history.pop(); if (!h) return null; LOGO.canvas = h; return afterLogo(); }
  function resetLogo() { if (!LOGO.base) return null; LOGO.canvas = cloneCanvas(LOGO.base); LOGO.history = []; return afterLogo(); }

  /** k-means the logo's colours (ignoring transparent pixels). */
  function logoColors() {
    const c = LOGO.canvas, s = Math.min(1, 140 / Math.max(c.width, c.height));
    const w = Math.max(1, Math.round(c.width * s)), h = Math.max(1, Math.round(c.height * s));
    const t = makeCanvas(w, h), x = t.getContext("2d"); x.drawImage(c, 0, 0, w, h);
    const p = x.getImageData(0, 0, w, h).data, px = [];
    for (let i = 0; i < p.length; i += 4) if (p[i + 3] > 200) px.push([p[i], p[i + 1], p[i + 2]]);
    if (!px.length) return [];
    const K = 6;
    px.sort((a, b) => lum(a) - lum(b));
    let cent = [...Array(K)].map((_, k) => px[Math.floor(((k + 0.5) / K) * px.length)].slice());
    const asg = new Array(px.length);
    for (let it = 0; it < 10; it++) {
      const sum = [...Array(K)].map(() => [0, 0, 0, 0]);
      for (let j = 0; j < px.length; j++) {
        const q = px[j];
        let b = 0, bd = 1e9;
        for (let k = 0; k < K; k++) {
          const cc = cent[k], d = (q[0] - cc[0]) ** 2 + (q[1] - cc[1]) ** 2 + (q[2] - cc[2]) ** 2;
          if (d < bd) { bd = d; b = k; }
        }
        asg[j] = b; sum[b][0] += q[0]; sum[b][1] += q[1]; sum[b][2] += q[2]; sum[b][3]++;
      }
      const prev = cent;
      cent = prev.map((cc, k) => (sum[k][3] ? [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]] : cc));
    }
    const cl = cent.map((cc, k) => ({ rgb: cc, n: asg.filter((a) => a === k).length })).filter((cc) => cc.n > 0);
    cl.sort((a, b) => b.n - a.n);
    const merged = [];
    cl.forEach((cc) => { const m = merged.find((q) => dE(q.rgb, cc.rgb) < 14); if (m) m.n += cc.n; else merged.push({ ...cc }); });
    const tot = px.length;
    return merged.filter((cc) => cc.n / tot > 0.03).map((cc) => ({ rgb: cc.rgb, share: cc.n / tot }));
  }
  /** Nearest material by Lab distance (Delta E 1976). */
  function nearest(rgb, pool = SW) {
    return pool.map((s) => ({ s, d: dE(s.rgb, rgb) })).sort((a, b) => a.d - b.d)[0].s;
  }
  function afterLogo(ms, fresh) {
    LOGO.ver = (LOGO.ver || 0) + 1;
    LOGO.colors = logoColors();
    if (fresh || !LOGO.palette) LOGO.palette = LOGO.colors.map((c) => ({ rgb: c.rgb, hex: rgbToHex(c.rgb.map(Math.round)), share: c.share }));   // stays put while erasing, so colour picks keep pointing at the same colour
    const nonNeutral = LOGO.colors.filter((c) => { const L = toLab(c.rgb)[0]; return L < 92 && L > 8; });
    LOGO.main = (nonNeutral[0] || LOGO.colors[0] || { rgb: [0, 0, 0] }).rgb;
    const ordered = [...LOGO.colors].sort((a, b) => { const wa = toLab(a.rgb)[0] > 90 ? 1 : 0, wb = toLab(b.rgb)[0] > 90 ? 1 : 0; return wa - wb || b.share - a.share; });
    const picks = [];
    ordered.forEach((c) => { const m = nearest(c.rgb); if (!picks.some((p) => dE(p.rgb, m.rgb) < 12) && picks.length < 4) picks.push(m); });
    if (picks.length === 1) picks.push(isLight(picks[0]) ? BLACK : WHITE);
    const suggestions = LOGO.colors.map((c) => ({ from: rgbToHex(c.rgb), share: c.share, material: nearest(c.rgb) }));
    return { canvas: recolor(LOGO.map), picks, suggestions, ms, canUndo: LOGO.history.length > 0, palette: LOGO.palette, map: LOGO.map || [] };
  }

  /* ----- proof sheet ----- */
  function sheet(list, { club, furName, logo = true }) {
    const wide = list.every((o) => o.wide), cols = wide ? 2 : 4, cw = wide ? 740 : 360;
    const ch = Math.round(cw * Math.max(...list.map((o) => o.canvas.height / o.canvas.width))), lab = 46, top = 150, rows = Math.ceil(list.length / cols), pad = 24;
    const c = makeCanvas(cols * cw + pad * (cols + 1), top + rows * (ch + lab + pad) + 70), x = c.getContext("2d");
    x.fillStyle = "#f6f4f0"; x.fillRect(0, 0, c.width, c.height); x.fillStyle = "#000"; x.fillRect(0, 0, c.width, 110);
    x.fillStyle = "#fff"; x.font = "italic 44px Georgia"; x.fillText("JR & Co.", pad, 68);
    x.font = "15px Segoe UI, Arial"; x.fillStyle = "#bbb"; x.fillText("FULLY CUSTOM HEADCOVERS", pad, 94);
    x.textAlign = "right"; x.fillStyle = "#fff"; x.font = "600 30px Segoe UI, Arial";
    x.fillText(club || "Headcover Concepts", c.width - pad - (logo && LOGO.canvas ? 100 : 0), 66); x.textAlign = "left";
    if (logo && LOGO.canvas) { const r = Math.min(80 / LOGO.canvas.width, 80 / LOGO.canvas.height); x.drawImage(art(), c.width - pad - LOGO.canvas.width * r, 15, LOGO.canvas.width * r, LOGO.canvas.height * r); }
    x.font = "14px Segoe UI, Arial"; x.fillStyle = "#555";
    const mats = [...new Set(list.flatMap((o) => o.mats))].map((m) => `${m.name} (${m.line})`).join("  ·  ");
    x.fillText("Materials: " + mats + (list.some((o) => o.tpl) && furName ? `  ·  Fur: ${furName}` : ""), pad, 136);
    list.forEach((o, i) => {
      const cx = pad + (i % cols) * (cw + pad), cy = top + Math.floor(i / cols) * (ch + lab + pad);
      const r = Math.min(cw / o.canvas.width, ch / o.canvas.height), dw = o.canvas.width * r, dh = o.canvas.height * r;
      x.fillStyle = "#fff"; x.fillRect(cx, cy, cw, ch); x.drawImage(o.canvas, cx + (cw - dw) / 2, cy + (ch - dh) / 2, dw, dh);
      x.fillStyle = "#fff"; x.fillRect(cx, cy + ch, cw, lab);
      x.fillStyle = "#000"; x.font = "600 16px Segoe UI, Arial"; x.fillText(o.design, cx + 12, cy + ch + 29);
      x.fillStyle = "#8a8378"; x.font = "12px Segoe UI, Arial"; x.textAlign = "right"; x.fillText("COLORWAY " + o.cw, cx + cw - 12, cy + ch + 29); x.textAlign = "left";
    });
    x.fillStyle = "#8a8378"; x.font = "13px Segoe UI, Arial";
    x.fillText("jrcogolf.com  ·  Concept renderings. Final colors and embroidery are confirmed at proof.", pad, c.height - 28);
    return c;
  }

  const products = [...new Set(templates.map((T) => T.product))];
  return {
    /** The logo's real size on a design, inches: { w, h, scale }. sessionScale is the session's; `at` tries another scale. Null until its pattern and logo are loaded. */
    logoInches(spec, sessionScale, at) {
      const T = templates.find((t) => t.id === spec.tpl); if (!T) return null;
      const scale = at || drawnScale(spec, T, sessionScale) || 1;
      try { const z = logoInchesAt(spec, T, scale); return z ? { ...z, scale } : null; } catch { return null; }
    },
    /** The logo scale a design is drawn at when the session's is `s` (its own size wins). */
    drawnLogoScale(spec, s) { const T = templates.find((t) => t.id === spec.tpl); return (T && drawnScale(spec, T, s)) || s; },
    /** Loads what logoInches needs for a design. */
    async logoInchesReady(spec) {
      const T = templates.find((t) => t.id === spec.tpl); if (!T) return;
      await Promise.all([loadTemplateAssets(T), spec.altLogo && spec.altLogo.png ? altLogoState(spec.altLogo) : null]);
    },
    /** The standard logo's size on a product at the session's scale, inches (its plain single-logo pattern). */
    productLogoInches(product, scale) {
      const T = templates.find((t) => t.product === product && t.logo && !t.logos && !t.pattern && !t.patch && !t.scatter && kindOf(t) !== "painted");
      return T ? logoInchesAt({ kind: "" }, T, scale) : null;
    },
    patternOwnColours: () => logoFill() > 0.45,
    /** The material the logo sits on in this design (what "Match leather" matches). */
    logoGroundMat: (spec) => {
      const T = templates.find((t) => t.id === spec.tpl), r = spec.roles.map((x) => x.mat);
      if (T && T.logoGround >= 0 && (spec.kind === "camo" || spec.kind === "stockcamo")) return r[(T.logoGround + 1) % r.length] || r[0];
      return r[0];
    },
    setClubName: (n) => { CLUB_NAME = n || ""; },
    setCourse, hasCourse: (id) => !!(id ? PHOTOS.has(id) : COURSE.src), courseCanvas: (id) => (id ? (PHOTOS.get(id) || {}).src : COURSE.src), paintDpi, renderPrint, renderCloseup,
    materials: SW, furs, templates, proofs, products, WHITE, BLACK,
    hasLogo: () => !!LOGO.canvas, logoCanvas: () => LOGO.canvas, logoPalette: () => LOGO.palette || [], logoMap: () => LOGO.map || [],
    brushStart, brushAt, brushEnd, setLogoColors, logoWith, mergeMaps, logoSnapshot, logoRestore, trimLogo,
    loadBlob, processLogo, eraseAt, undoErase, resetLogo, nearest, generate, sheet,
    plan, renderSpec, renderFlat, restoreLogo, makeAltLogo, altLogoColors, matById, toneMark,
    paintedProducts: () => [...new Set(templates.filter((T) => kindOf(T) === "painted" || T.towel === "painted").map((T) => T.product))], hasCourse: () => !!COURSE.src,
    setCustomArt, customArt, customTemplate, customProducts, NEEDLEPOINT, isNeedlepoint, fitCustomArt, customShapeOf, customArtColors,
    autoSpecFor: LL.autoSpecFor, autoCheck: LL.autoCheck, describeCustom: LL.describeCustom, ensureAutoArt: LL.ensureAutoArt, autoFlat: LL.autoFlat, isAutoId, AUTO_PRODUCTS,
    /** Circle Patch laser files: the two circles to cut and the engraving in a sheet of 6 (DXF text, inches), and the jig and engraving for LightBurn. */
    async patchFiles(spec) {
      const T = templates.find((t) => t.id === spec.tpl); if (!T || !T.patch || spec.kind !== "patch") return null;
      await loadTemplateAssets(T);   // the lettering fonts
      const alt = spec.altLogo && spec.altLogo.png ? await altLogoState(spec.altLogo) : null, main = alt ? { ...LOGO } : null;
      const B = T._lo || T, P = { ...PATCH_DEFAULT, ...(spec.patch || {}) };
      const base = Math.round(((B.patch.r * 2 * (P.size || 1)) / (B.pxPerInch || 60)) * PATCH_REAL * 100) / 100;
      const top = Math.round(((B.patch.r * 2 * (P.size || 1)) / (B.pxPerInch || 60)) * PATCH_REAL * (1 - (P.ring == null ? 0.18 : P.ring)) * 100) / 100;
      const ppi = 1200, W = Math.ceil(top * ppi) + 8;
      const inked = (logoOnly) => { const c = makeCanvas(W, W), x = c.getContext("2d", { willReadFrequently: true }); x.imageSmoothingQuality = "high"; drawEngraving(x, W / 2, W / 2, (top / 2) * ppi, ppi, P, logoOnly);
        const d = x.getImageData(0, 0, W, W).data, a = new Uint8Array(W * W); for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3]; c.width = c.height = 0; return a; };
      let all, logo;
      try {   // nothing waits from here on, so no other drawing sees the swap
        if (alt) Object.assign(LOGO, alt);
        if (!LOGO.canvas) return null;
        const own = spec.logoColors && spec.logoColors.length ? mergeMaps(LOGO.map, spec.logoColors) : null;
        ACTIVE = own ? { map: own, canvas: recolor(own) } : null;
        all = inked(false); logo = inked(true);
      } finally { ACTIVE = null; if (main) Object.assign(LOGO, main); }
      // the logo is a picture, so its edges get smoothed a little (small shapes less); the lettering is already clean
      const isLogo = (l) => { let n = 0; for (let i = 0; i < l.length; i += 5) { const x = Math.round(l[i][0]), y = Math.round(l[i][1]); if (x > 1 && y > 1 && x < W - 2 && y < W - 2 && (logo[y * W + x] > 60 || logo[y * W + x - 2] > 60 || logo[y * W + x + 2] > 60 || logo[(y - 2) * W + x] > 60 || logo[(y + 2) * W + x] > 60)) n++; } return n > l.length / 10; };
      const ink = outlines(all, W, W, ppi, (l) => (isLogo(l) ? Math.min(0.0065, (l.length / ppi) * 0.009) : 0.0008));
      return { ...patchDxfs(ink, top, base), ...patchLightBurn(ink, top), topIn: top, baseIn: base };
    },
    /** Circle Patch: the patch close-up on its own (big, to send a customer; small, for beside the rendering). Shared: don't change the canvas. */
    async patchPicture(spec, size = 2000) {
      const T = templates.find((t) => t.id === spec.tpl); if (!T || !T.patch || spec.kind !== "patch") return null;
      const r = spec.roles.map((x) => x.mat); await Promise.all([loadTemplateAssets(T), ensureTiles(r)]);
      const alt = spec.altLogo && spec.altLogo.png ? await altLogoState(spec.altLogo) : null, main = alt ? { ...LOGO } : null;
      try {   // nothing waits from here on, so no other drawing sees the swap
        if (alt) Object.assign(LOGO, alt);
        const own = spec.logoColors && spec.logoColors.length ? mergeMaps(LOGO.map, spec.logoColors) : null;
        ACTIVE = own ? { map: own, canvas: recolor(own) } : null;
        return closeupCached(T, { ...PATCH_DEFAULT, ...(spec.patch || {}), bottom: r[1], top: r[2], engrave: (spec.patch && spec.patch.engrave) || burnColor(r[2] && r[2].rgb) }, r[0], size, [spec.altLogo ? spec.altLogo.id : 0, spec.logoColors || 0]);
      } finally { ACTIVE = null; if (main) Object.assign(LOGO, main); }
    },
    /** For Edit engraving: the logo's areas on this circle patch design, the logo itself, and its width in inches. */
    async engraveAreas(spec) {
      const alt = spec.altLogo && spec.altLogo.png ? await altLogoState(spec.altLogo) : null, main = alt ? { ...LOGO } : null;
      const T = templates.find((t) => t.id === spec.tpl);
      if (!T || !T.patch) return null;
      try {   // nothing waits from here on, so no other drawing sees the swap
        if (alt) Object.assign(LOGO, alt);
        if (!LOGO.canvas) return null;
        const own = spec.logoColors && spec.logoColors.length ? mergeMaps(LOGO.map, spec.logoColors) : null;
        ACTIVE = own ? { map: own, canvas: recolor(own) } : null;
        const P = { ...PATCH_DEFAULT, ...(spec.patch || {}) }, B = (T._lo || T), R2 = B.patch.r * (P.size || 1) * (1 - (P.ring == null ? 0.18 : P.ring));
        return { seg: logoAreas(), logo: LOGO.canvas, widthIn: patchLogoSize(R2, P).w / (B.pxPerInch || 60) };
      } finally { ACTIVE = null; if (main) Object.assign(LOGO, main); }
    },
    // Riveted Plate: the plate's cut file (outline + rivet holes)
    async plateCutFile(spec) {
      const T = templates.find((t) => t.id === spec.tpl); if (!T) return null;
      await loadTemplateAssets(T);
      return plateSvg(T, { ...PLATE_DEFAULT, ...(spec.plate || {}) });
    },
    // Perforated: the laser file (SVG, inches) and the hole count for a design
    async perforation(spec, logoScale = 2.2) {
      const T = templates.find((t) => t.id === spec.tpl); if (!T) return null;
      await loadTemplateAssets(T);
      const P = { ...PERF_DEFAULT, ...(spec.perf || {}), logoScale: spec.logoScale || logoScale };
      return { svg: perforationSvg(T, P), count: perfHoles(T, P, P.logoScale).length };
    },
    // Color Block Split: the two front pieces with 3/8" seam allowance, at print size
    async colorBlockPieces(spec, dpi = 300, logoScale = 1) {
      const T0 = templates.find((t) => t.id === spec.tpl); if (!T0) return null;
      await loadTemplateAssets(T0); const r = spec.roles.map((x) => x.mat);
      const T = await hiTemplate(T0, dpi);
      return colorBlockPieces(T, { ...COLORBLOCK_DEFAULT, ...(spec.colorblock || {}), top: r[0], bottom: r[1] || r[0], logoScale: spec.logoScale || logoScale });
    },
    renderTemplate, renderProof,   // exposed for tests / future tools
    roles: (tpl) => (tpl ? ["Back panel", "Camo base", "Camo mid", "Camo top"] : ["Body", "Accent", "Trim", "Extra"]),
  };
}

export const slug = (s) => (s || "club").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "club";
export const canvasToBlob = (canvas) => new Promise((r) => canvas.toBlob(r, "image/png"));
/** PNG with its print resolution written in (pHYs), so Photoshop / the RIP opens it at the right size. */
export async function pngWithDpi(blob, dpi) {
  const b = new Uint8Array(await blob.arrayBuffer()), ppm = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21), dv = new DataView(chunk.buffer);
  dv.setUint32(0, 9); chunk.set([112, 72, 89, 115], 4); dv.setUint32(8, ppm); dv.setUint32(12, ppm); chunk[16] = 1;
  let c = ~0;
  for (let i = 4; i < 17; i++) { c ^= chunk[i]; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  dv.setUint32(17, ~c >>> 0);
  const at = 8 + 25;   // signature + IHDR
  return new Blob([b.slice(0, at), chunk, b.slice(at)], { type: "image/png" });
}
export async function downloadBlob(b, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(b); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
export async function downloadCanvas(canvas, name) {
  const b = await canvasToBlob(canvas), a = document.createElement("a");
  a.href = URL.createObjectURL(b); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
