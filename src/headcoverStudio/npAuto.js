/* Belts and key fobs made for a new session, the way headcover options are: the AI charts the needlepoint logo once
   per product, then each stock background below gets its own design. The Needlepoint Studio itself draws each one
   (its stock backgrounds, its layers, its customer proof), loaded out of sight in a hidden frame, so every design
   is the same as one built there by hand and opens there to be changed. */

export const NP_AUTO_BACKGROUNDS = [
  { id: "solid-1", name: "Solid" },
  { id: "solid-2", name: "Solid 2" },
  { id: "tonal-camo", name: "Tonal Camo" },
  { id: "army-camo", name: "Army Camo" },
  { id: "equator-line", name: "Equator Line" },
  { id: "herringbone", name: "Herringbone" },
  { id: "tweed", name: "Tweed" },
  { id: "two-tone-vertical", name: "Vertical Gradient" },
  { id: "golf-flags", name: "Golf Flags" },
  { id: "usa", name: "USA Flag" },
];

// belts made with two or more logos also come alternating the logos, on these backgrounds
export const NP_ALT_BACKGROUNDS = ["solid-1", "tonal-camo", "herringbone", "equator-line", "golf-flags"];

/* The belt colors when none were picked: the logos' own threads, most stitches first (near-white last, since
   a white belt is rarely the main color), at most 3. */
export function npAutoColors(opts) {
  const n = {};
  (opts || []).forEach((o) => {
    if (!o) return;
    const count = {}; o.cells.forEach((r) => r.forEach((v) => { if (v >= 0) count[v] = (count[v] || 0) + 1; }));
    o.palette.forEach((p, i) => { const k = String(p.hex).toLowerCase(); n[k] = (n[k] || 0) + (count[i] || 0); });
  });
  const all = Object.keys(n).filter((h) => n[h] > 0).sort((a, b) => n[b] - n[a]);
  const light = (h) => lum(h) > 0.88;
  const out = [];
  [...all.filter((h) => !light(h)), ...all.filter(light)].forEach((h) => { if (out.length < 3 && !out.some((x) => dist(x, h) < 30)) out.push(h); });
  return out;
}

// a key fob, in stitches (the same as the Needlepoint Studio's)
export const NP_FOB = { cols: 21, rows: 51 };

/* A belt logo turned 90° to the right (clockwise) for a key fob: the top of the logo ends up on the right. */
export function npTurnRight(opt) {
  // empty edges off first, so only the stitches themselves have to fit the key fob
  let rows = opt.cells.filter((r) => r.some((v) => v >= 0));
  if (!rows.length) rows = opt.cells;
  let l = Infinity, r = -1; rows.forEach((row) => row.forEach((v, i) => { if (v >= 0) { l = Math.min(l, i); r = Math.max(r, i); } }));
  if (r >= l) rows = rows.map((row) => row.slice(l, r + 1));
  opt = { ...opt, cells: rows };
  const R = opt.cells.length, C = Math.max(...opt.cells.map((r) => r.length));
  const cells = Array.from({ length: C }, (_, y) => Array.from({ length: R }, (_, x) => {
    const v = opt.cells[R - 1 - x][y]; return v === undefined ? -1 : v;
  }));
  return { ...opt, cells, rows: C, cols: R };
}

const GAP = 12;   // stitches between repeats of the logo along a belt (as the AI drafts use)
const uid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const rgbOf = (h) => { const v = parseInt(String(h || "#808080").replace("#", "").slice(0, 6), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
const dist = (a, b) => { const p = rgbOf(a), q = rgbOf(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
const lum = (h) => { const [r, g, b] = rgbOf(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
const hexOf = ([r, g, b]) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
const shade = (h, k) => hexOf(rgbOf(h).map((v) => (k < 0 ? v * (1 + k) : v + (255 - v) * k)));

/** The Needlepoint Studio, loaded in a hidden frame; resolves with its drawing kit once it is ready. */
export function openNpKit(apiRoot, club) {
  return new Promise((resolve, reject) => {
    const f = document.createElement("iframe");
    f.setAttribute("aria-hidden", "true"); f.tabIndex = -1;
    f.style.cssText = "position:fixed;left:-3000px;top:0;width:1400px;height:900px;border:0;opacity:0;pointer-events:none";
    f.src = `/needlepoint/index.html?club=${encodeURIComponent(club || "")}&api=${encodeURIComponent(new URL(`${apiRoot}/needlepoint`, window.location.href).href)}`;
    document.body.appendChild(f);
    const close = () => { try { f.remove(); } catch { /* gone */ } };
    const t0 = Date.now();
    const poll = () => {
      let kit = null; try { kit = f.contentWindow && f.contentWindow.__jrNpKit; } catch { kit = null; }
      if (kit) return resolve({ kit, win: f.contentWindow, close });
      if (Date.now() - t0 > 60000) { close(); return reject(new Error("The Needlepoint Studio didn't load.")); }
      setTimeout(poll, 250);
    };
    poll();
  });
}

/* the closest thread to a colour, from the threads in stock (Justin's DMC chart) */
function nearest(threads, hex, not = []) {
  let best = null, bd = 1e9;
  threads.forEach((t) => { if (not.includes(String(t.code))) return; const d = dist(t.hex, hex); if (d < bd) { bd = d; best = t; } });
  return best ? { code: String(best.code), name: best.name || `DMC ${best.code}`, hex: String(best.hex).toLowerCase() } : null;
}
const thread = (code, name, hex) => ({ code: String(code), name, hex: String(hex).toLowerCase() });
const WHITE = thread("3865", "Winter White", "#f9f7f1"), BLACK = thread("310", "Black", "#000000"), RED = thread("350", "Coral Medium", "#e04848");

/* tweed: a twill of the main colour and a shade of it, flecked with the club's other colours (the same flecks
   every time, so a redraw matches) */
function tweedCells(W, H, vertical) {
  let s = 1234567;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  return Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => {
    const u = vertical ? y : x, v = vertical ? x : y, r = rnd();
    if (r < 0.035) return 2;
    if (r < 0.055) return 3;
    return ((u + 2 * v) % 6 + 6) % 6 < 2 ? 1 : 0;
  }));
}

/**
 * One belt or key fob: the AI's draft of the logo on one stock background, in the club's colours.
 * opt: the AI draft ({ cells, palette, rows, cols }); product: "belt" | "key-fob"; colors: the session's colours
 * (hex, most important first); threads: the DMC threads in stock. Returns { pkg, fileName } (a saved package).
 */
export async function buildNpDesign(kit, { opt, opts: optList, product, bg, club, colors, threads, tag = "" }) {
  // opts: two or more logos alternate along a belt (logo 1, logo 2, logo 1…); one logo repeats as before
  const opts = (optList && optList.length ? optList : [opt]).filter(Boolean);
  const belt = product !== "key-fob";
  const label = `${bg.name} ${belt ? "belt" : "key fob"}${tag ? ` ${tag}` : ""}`;
  const doc0 = kit.sh(label, { productType: product });
  const W = doc0.width, H = doc0.height;
  // the club's colours as threads
  const cs = [];
  colors.forEach((h) => { const t = nearest(threads, h, cs.map((c) => c.code)); if (t && !cs.some((c) => dist(c.hex, t.hex) < 30)) cs.push(t); });
  const c1 = cs[0] || thread("823", "Navy Blue Dark", "#213063");
  const c2 = cs[1] || (lum(c1.hex) > 0.5 ? nearest(threads, "#1c2a44") || BLACK : WHITE);
  const c3 = cs[2] || nearest(threads, shade(c1.hex, lum(c1.hex) > 0.5 ? -0.35 : 0.35), [c1.code, c2.code]) || c2;
  // a stock background's own colours; its stand-in colours become the nearest threads in stock, each a different one
  const fe = (id) => { const used = []; return (kit.FE.find((p) => p.id === id) || { colors: [] }).colors.map(([code, name, hex]) => {
    const t = /^DEMO-/.test(code) ? nearest(threads, hex, used) || thread(code, name, hex) : thread(code, name, hex); used.push(t.code); return t; }); };
  let preset = bg.id, cols, base = null;
  switch (bg.id) {
    case "solid-1": preset = "solid"; cols = [c1]; break;
    case "solid-2": preset = "solid"; cols = [c2]; break;
    case "tonal-camo": {   // the tonal camo nearest the club's main colour
      const pick = ["tonal-camo--blue", "tonal-camo--green", "tonal-camo--black"].map((id) => [id, fe(id)]).sort((a, b) => dist(a[1][1].hex, c1.hex) - dist(b[1][1].hex, c1.hex))[0];
      preset = pick[0]; cols = pick[1]; break;
    }
    case "usa": {   // the Studio's USA flag, always the same threads: navy 939, red 321, Winter White 3865 (shown as on the shop's chart)
      const fix = (code, name, hex) => { const t = threads.find((q) => String(q.code).toUpperCase() === code); return thread(code, name, (t && t.hex) || hex); };
      cols = [fix("939", "Navy Blue Very Dark", "#1B2853"), fix("321", "Red", "#C72B3B"), fix("3865", "Winter White", "#F9F7F1")];
      break;
    }
    case "army-camo":   // the Studio's own army camo, its green, brown, khaki and olive as they are
      cols = (kit.FE.find((p) => p.id === "army-camo") || { colors: [] }).colors.map(([code, name, hex]) => thread(code, name, hex)); break;
    case "equator-line": cols = [c1, c2]; break;
    case "herringbone": cols = [c1, c2, c3]; break;
    case "two-tone-vertical": cols = [c1, c2]; break;
    case "golf-flags": cols = [c1, dist(c1.hex, WHITE.hex) < 80 ? nearest(threads, "#1c2a44") || BLACK : WHITE, dist(c2.hex, c1.hex) < 70 ? RED : c2]; break;
    case "tweed": {
      preset = "solid";
      const d = nearest(threads, shade(c1.hex, lum(c1.hex) > 0.4 ? -0.18 : 0.18), [c1.code]) || c1;
      cols = [c1, d, c2, c3];
      base = tweedCells(W, H, !belt);
      break;
    }
    default: preset = "solid"; cols = [c1];
  }
  // one palette entry per DMC number: a thread the background and the logo share (312 in both, say) is listed once
  const palette = [], at = (c) => {
    const key = String(c.code).toUpperCase(), i = palette.findIndex((p) => String(p.code).toUpperCase() === key);
    if (i >= 0) return i;
    palette.push({ id: uid(), code: c.code, name: c.name, hex: c.hex, provenance: "DMC thread", resolved: true }); return palette.length - 1;
  };
  const bgIdx = cols.map(at);
  const logoIdxs = opts.map((o) => o.palette.map((c) => at(thread(c.code, c.name, c.hex))));
  if (base) base = base.map((r) => r.map((v) => bgIdx[v]));   // the tweed's own colour slots, as palette entries
  if (!base) base = preset === "solid" ? Array.from({ length: H }, () => Array(W).fill(0)) : kit.Ey(preset, W, H, bgIdx, kit.Cy(product, {}));
  // each logo: repeated along a belt (alternating when there are several), centred on a key fob
  // centred top to bottom (and across, on a key fob) on the stitches themselves, measured here, not on the size it was given;
  // an odd stitch left over goes below. No outline is added (one can still be turned on in the Needlepoint Studio).
  const layers = [{ id: "layer-background", name: "Background", kind: "background", visible: true, locked: false }];
  let x = GAP, firstId = null;
  opts.forEach((o, n) => {
    const src = o.cells.map((row) => row.map((v) => (v < 0 ? -1 : logoIdxs[n][v])));
    const ink = (r) => r.some((v) => v >= 0), R = src.length, C = Math.max(...src.map((r) => r.length));
    const t0 = Math.max(0, src.findIndex(ink)), t1 = R - 1 - Math.max(0, [...src].reverse().findIndex(ink));
    let l0 = C, l1 = -1; src.forEach((r) => r.forEach((v, i) => { if (v >= 0) { l0 = Math.min(l0, i); l1 = Math.max(l1, i); } }));
    if (l1 < 0) { l0 = 0; l1 = C - 1; }
    const lx = belt ? x - l0 : Math.max(0, Math.floor((W - (l1 - l0 + 1)) / 2) - l0);
    const y = Math.max(0, Math.min(H - R, Math.floor((H - (t1 - t0 + 1)) / 2) - t0));
    const id = uid(), name = opts.length > 1 ? `Logo ${n + 1}` : "Logo";
    const logo = { name, sourceCells: src, x: lx, y, height: R, mirror: false, rotation: 0, borderEnabled: false, borderColor: 0, borderWidth: 1 };
    const layer = { id, name, kind: "logo", visible: true, locked: false, logo, repeatAcrossBelt: belt, repeatGap: GAP };
    if (belt && opts.length > 1) { if (firstId) layer.nestWithLayerId = firstId; else firstId = id; }   // the Studio alternates nested logos
    layers.push(layer);
    x += (l1 - l0 + 1) + GAP;
  });
  if (belt && opts.length > 1) layers[1].nestWithLayerId = layers[2].id;
  const now = new Date().toISOString();
  const doc = { ...doc0, name: label, customerName: (club || "").trim(), palette, cells: kit.Js(base, layers),
    background: { preset, paletteIndexes: bgIdx, jrStock: bg.id }, updatedAt: now };   // jrStock: redrawn from its colour slots when one changes
  const fileName = `${`${(club || "").trim()} ${label}`.trim().replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ")}.jrneedlepoint.json`;
  const pkg = await kit.GM(doc, layers, base, fileName);
  return { pkg, fileName };
}

/* ---- Adjusting a belt or key fob from the side panel: each change remakes the saved Studio file ---- */

export const NP_COMBOS = [
  ["caramel-silver", "Caramel · silver"], ["caramel-brass", "Caramel · brass"], ["london-tan-silver", "London tan · silver"],
  ["tan-brass", "London tan · brass"], ["red-brown-silver", "Red brown · silver"], ["red-brown-brass", "Red brown · brass"],
  ["brown-silver", "Dark brown · silver"], ["brown-brass", "Dark brown · brass"], ["black-silver", "Black · silver"], ["black-brass", "Black · brass"],
];

const isLogo = (l) => l && l.kind === "logo" && l.logo && Array.isArray(l.logo.sourceCells);

// which stock background a design is on (made here, or before the flag was kept: told by its name), else null
const STOCK_BY_NAME = { "solid": "solid-1", "solid 2": "solid-2", "tonal camo": "tonal-camo", "army camo": "army-camo", "equator line": "equator-line",
  "herringbone": "herringbone", "tweed": "tweed", "vertical gradient": "two-tone-vertical", "golf flags": "golf-flags", "usa flag": "usa" };
function stockOf(pkg) {
  const d = pkg.document || {}, b = d.background || {};
  if (b.jrStock) return b.jrStock;
  const logos = (pkg.layers || []).filter((l) => l.kind !== "background");
  if (logos.length !== 1 || !isLogo(logos[0]) || !b.paletteIndexes) return null;
  const m = String(d.name || "").toLowerCase().match(/(solid 2|solid|tonal camo|army camo|equator line|herringbone|tweed|vertical gradient|golf flags|usa flag) (belt|key fob)$/);
  return m ? STOCK_BY_NAME[m[1]] : null;
}
// a stock background drawn again from its colour slots (the same pattern every time)
function stockBase(kit, pkg, product) {
  const d = pkg.document, b = d.background, idx = b.paletteIndexes, W = d.width, H = d.height;
  if (stockOf(pkg) === "tweed") return tweedCells(W, H, product === "key-fob").map((r) => r.map((v) => idx[v] ?? idx[0]));
  if (b.preset === "solid") return Array.from({ length: H }, () => Array(W).fill(idx[0]));
  return kit.Ey(b.preset, W, H, idx, kit.Cy(product, {}));
}

/** Which palette entries the background uses and which the logo uses: { bg: [i], logo: [i], palette, combo, outline, product } */
export function npInfo(pkg) {
  const d = pkg.document || {}, bg = new Set(), logo = new Set();
  (pkg.baseCells || []).forEach((r) => r.forEach((v) => { if (v >= 0) bg.add(v); }));
  ((d.background && d.background.paletteIndexes) || []).forEach((v) => bg.add(v));
  (pkg.layers || []).filter(isLogo).forEach((l) => {
    l.logo.sourceCells.forEach((r) => r.forEach((v) => { if (v >= 0) logo.add(v); }));
  });
  const logos = (pkg.layers || []).filter(isLogo);
  const stock = stockOf(pkg), slots = stock && d.background && d.background.paletteIndexes ? [...d.background.paletteIndexes] : null;
  return { slots, bg: [...bg].sort((a, b) => a - b), logo: [...logo].sort((a, b) => a - b), palette: d.palette || [],
    combo: (d.preview && d.preview.materialComboId) || "caramel-silver",
    gap: logos[0] && logos[0].repeatAcrossBelt ? (logos[0].repeatGap ?? 12) : null,
    y: logos[0] ? logos[0].logo.y || 0 : null, room: logos[0] ? Math.max(0, (d.height || 0) - (logos[0].logo.height || logos[0].logo.sourceCells.length)) : 0, product: (d.preview && d.preview.productType) || "belt",
    outline: logos.some((l) => l.logo.borderEnabled), rotation: logos[0] ? logos[0].logo.rotation || 0 : 0,
    outlineAt: (logos.find((l) => l.logo.borderEnabled) || { logo: {} }).logo.borderColor ?? null, oneLogo: logos.length === 1 };
}

// every palette reference in the file, so entries can be swapped, merged and the unused ones dropped
function remapAll(pkg, f) {
  const d = pkg.document;
  if (pkg.baseCells) pkg.baseCells = pkg.baseCells.map((r) => r.map((v) => (v >= 0 ? f(v, "bg") : v)));
  if (d.background && d.background.paletteIndexes) d.background.paletteIndexes = d.background.paletteIndexes.map((v) => f(v, "bg"));
  (pkg.layers || []).forEach((l) => {
    if (isLogo(l)) {
      l.logo.sourceCells = l.logo.sourceCells.map((r) => r.map((v) => (v >= 0 ? f(v, "logo") : v)));
      if (l.logo.borderEnabled && l.logo.borderColor >= 0) l.logo.borderColor = f(l.logo.borderColor, "logo");
    } else if (Array.isArray(l.cells)) l.cells = l.cells.map((r) => r.map((v) => (v >= 0 ? f(v, "other") : v)));
  });
}
function compact(pkg) {
  const used = new Set(); remapAll(pkg, (v) => { used.add(v); return v; });
  const keep = [...used].sort((a, b) => a - b), to = new Map(keep.map((v, i) => [v, i]));
  pkg.document.palette = keep.map((v) => pkg.document.palette[v]);
  remapAll(pkg, (v) => to.get(v));
}
function paletteAt(pkg, t) {
  const pal = pkg.document.palette, key = String(t.code).toUpperCase();
  const i = pal.findIndex((p) => String(p.code).toUpperCase() === key);
  if (i >= 0) return i;
  pal.push({ id: uid(), code: String(t.code), name: t.name, hex: t.hex, provenance: "DMC thread", resolved: true });
  return pal.length - 1;
}

/**
 * Remake a saved belt or key fob with one change:
 *   { bg }                          another stock background (the logo kept as it is)
 *   { thread: { role, index, t } }  role "bg" | "logo": palette entry index becomes thread t, for that part only
 *   { combo }                       leather and hardware
 *   { outline: true | false }       a one stitch outline round the logo
 * ctx: { club, colors, threads }. Returns { pkg, fileName }.
 */
export async function npRemake(kit, pkg0, change, ctx) {
  const pkg = JSON.parse(JSON.stringify(pkg0)), d = pkg.document;
  delete pkg.order;
  const product = (d.preview && d.preview.productType) === "key-fob" ? "key-fob" : "belt";
  const combo = (d.preview && d.preview.materialComboId) || "caramel-silver";
  const fileName0 = `${(d.name || "Needlepoint").replace(/[\\/:*?"<>|]+/g, " ")}.jrneedlepoint.json`;
  if (change.bg) {
    const L = (pkg.layers || []).find(isLogo); if (!L) throw new Error("This design has no logo layer to move onto another background.");
    const used = new Set(); L.logo.sourceCells.forEach((r) => r.forEach((v) => { if (v >= 0) used.add(v); }));
    const ids = [...used], to = new Map(ids.map((v, i) => [v, i]));
    const opt = { cells: L.logo.sourceCells.map((r) => r.map((v) => (v >= 0 ? to.get(v) : -1))), rows: L.logo.sourceCells.length, cols: L.logo.sourceCells[0].length,
      palette: ids.map((v) => d.palette[v]).map((p) => ({ code: p.code, name: p.name, hex: p.hex })) };
    const r = await buildNpDesign(kit, { opt, product, bg: change.bg, club: ctx.club, colors: ctx.colors, threads: ctx.threads });
    return npRemake(kit, r.pkg, { combo }, ctx);   // the same leather and hardware as before
  }
  if (change.slot) {   // one colour of a stock background: that slot alone, the pattern drawn again (two slots can share a thread)
    const { k, t } = change.slot;
    d.background = { ...d.background, paletteIndexes: d.background.paletteIndexes.map((v, i) => (i === k ? paletteAt(pkg, t) : v)), jrStock: stockOf(pkg) };
    pkg.baseCells = stockBase(kit, pkg, product);
    compact(pkg);
  }
  if (change.thread) {
    const { role, index, t } = change.thread, ni = paletteAt(pkg, t);
    remapAll(pkg, (v, r) => (v === index && r === role ? ni : v));
    compact(pkg);
  }
  if (change.gap !== undefined || change.dy !== undefined) {   // space between the logos along a belt; the logo up or down
    const H = d.height || (pkg.baseCells || d.cells || []).length;
    (pkg.layers || []).filter(isLogo).forEach((l) => {
      if (change.gap !== undefined && l.repeatAcrossBelt) l.repeatGap = Math.max(0, Math.min(200, Math.round(change.gap)));
      if (change.dy !== undefined) {
        const h = l.logo.height || l.logo.sourceCells.length;
        l.logo = { ...l.logo, y: Math.max(0, Math.min(Math.max(0, H - h), (l.logo.y || 0) + change.dy)) };
      }
    });
  }
  if (change.rotate) {   // a quarter turn; the logo keeps every stitch (its height follows the turn) and is centred again
    const L = (pkg.layers || []).find(isLogo);
    if (L) {
      const rot = (((L.logo.rotation || 0) + change.rotate) % 360 + 360) % 360, R = L.logo.sourceCells.length, C = L.logo.sourceCells[0].length;
      L.logo = { ...L.logo, rotation: rot, height: rot % 180 === 0 ? R : C };
      const base = pkg.baseCells || d.cells, W = d.width, H = d.height;
      const without = kit.Js(base, pkg.layers.filter((l) => l !== L)), withL = kit.Js(base, pkg.layers);
      let x0 = W, x1 = -1, y0 = H, y1 = -1;
      withL.forEach((r, y) => r.forEach((v, x) => { if (v !== without[y][x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }));
      if (x1 >= 0) {
        const dy = Math.floor((H - (y1 - y0 + 1)) / 2) - y0, dx = product === "key-fob" ? Math.floor((W - (x1 - x0 + 1)) / 2) - x0 : 0;
        L.logo = { ...L.logo, x: (L.logo.x || 0) + dx, y: (L.logo.y || 0) + dy };
      }
    }
  }
  if (change.combo) {
    const m = kit.pd(product, change.combo);
    d.preview = { ...d.preview, materialComboId: m.id, leather: m.leather, buckle: m.buckle };
  }
  if (change.outline !== undefined) {
    (pkg.layers || []).filter(isLogo).forEach((l) => {
      if (!change.outline) { l.logo = { ...l.logo, borderEnabled: false }; return; }
      // white on a dark background, black on a light one
      const bgI = (d.background && d.background.paletteIndexes && d.background.paletteIndexes[0]) ?? 0;
      const dark = lum((d.palette[bgI] || {}).hex || "#808080") < 0.5;
      const t = change.t || (dark ? (ctx.threads.find((q) => /^blanc$/i.test(q.code)) || WHITE) : (ctx.threads.find((q) => q.code === "310") || BLACK));   // t: the thread picked
      l.logo = { ...l.logo, borderEnabled: true, borderWidth: 1, borderColor: paletteAt(pkg, t) };
    });
    compact(pkg);
  }
  if (!pkg.baseCells) pkg.baseCells = d.cells;   // a file saved without its background on its own
  d.cells = kit.Js(pkg.baseCells, pkg.layers);
  d.updatedAt = new Date().toISOString();
  const out = await kit.GM(d, pkg.layers, pkg.baseCells, fileName0);
  return { pkg: out, fileName: fileName0 };
}
