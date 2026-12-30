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

/* The camo a colour gets: a blue, green or red one, black and grey for a neutral (black, white, grey, tan), or for
   any other colour (its hex) one in shades of that colour. */
function camoOf(hex) {
  const [r, g, b] = rgbOf(hex), hi = Math.max(r, g, b), c = hi - Math.min(r, g, b);
  if (c < 28) return "black";
  const h = (hi === r ? ((g - b) / c + 6) % 6 : hi === g ? (b - r) / c + 2 : (r - g) / c + 4) * 60;
  if (h >= 15 && h < 65 && c < 100) return "black";   // tan, khaki, brown
  if (h >= 345 || h < 15) return lum(hex) < 0.62 ? "red" : String(hex);   // a pink is its own colour
  if (h >= 75 && h < 175) return "green";
  if (h >= 175 && h < 255) return "blue";
  return String(hex);
}
const CAMO_NAMES = { blue: "Navy Camo", green: "Green Camo", red: "Red Camo", black: "Black and Gray Camo" };
export const NP_CAMOS = Object.keys(CAMO_NAMES).map((camo) => ({ id: "tonal-camo", camo, name: CAMO_NAMES[camo] }));

/* The backgrounds for a batch: every stock one, with a camo for each of the colours picked (green and navy: a green
   camo and a navy camo). picked false: the colours came from the logo, so only the main one gets a camo. */
export function npBackgrounds(colors, picked = true) {
  const camos = [...new Set((picked ? colors : colors.slice(0, 1)).map(camoOf))].map((camo) => ({ id: "tonal-camo", camo, name: CAMO_NAMES[camo] || "Tonal Camo" }));
  camos.forEach((c, i) => { const n = camos.slice(0, i).filter((x) => x.name.startsWith("Tonal Camo")).length; if (c.name === "Tonal Camo" && n) c.name = `Tonal Camo ${n + 1}`; });
  return NP_AUTO_BACKGROUNDS.flatMap((b) => (b.id === "tonal-camo" && camos.length ? camos : [b]));
}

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
// a logo that wraps: the fob is stitched as one strip, both sides long, folded in half at the bottom. Longer than this
// and the ends of the logo would be under the leather.
export const NP_WRAP = { cols: 21, rows: 76 };

/** A logo with its empty edges off, and its true size. */
export function npTrim(o) {
  let rows = o.cells.filter((r) => r.some((v) => v >= 0));
  if (!rows.length) return { ...o, rows: o.cells.length, cols: Math.max(...o.cells.map((r) => r.length)) };
  const t = o.cells.findIndex((r) => r.some((v) => v >= 0)), b = o.cells.length - 1 - [...o.cells].reverse().findIndex((r) => r.some((v) => v >= 0));
  rows = o.cells.slice(t, b + 1);   // only the edges: an empty row inside (between art and text) stays
  let l = Infinity, r1 = -1; rows.forEach((r) => r.forEach((v, i) => { if (v >= 0) { l = Math.min(l, i); r1 = Math.max(r1, i); } }));
  const cells = rows.map((r) => Array.from({ length: r1 - l + 1 }, (_, i) => r[l + i] ?? -1));
  return { ...o, cells, rows: cells.length, cols: r1 - l + 1 };
}

/* A belt logo turned 90° to the right (clockwise) for a key fob: the top of the logo ends up on the right. */
export function npTurnRight(opt) {
  opt = npTrim(opt);   // empty edges off first, so only the stitches themselves have to fit the key fob
  const R = opt.cells.length, C = Math.max(...opt.cells.map((r) => r.length));
  const cells = Array.from({ length: C }, (_, y) => Array.from({ length: R }, (_, x) => {
    const v = opt.cells[R - 1 - x][y]; return v === undefined ? -1 : v;
  }));
  return { ...opt, cells, rows: C, cols: R };
}

export const NP_GAP = 30;   // stitches between logos along a new belt (the AI drafts use it too)
const START = 12;   // stitches from the end of the belt to its first logo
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
export const nearestThread = (threads, hex) => nearest(threads, hex);
function nearest(threads, hex, not = []) {
  let best = null, bd = 1e9;
  threads.forEach((t) => { if (not.includes(String(t.code))) return; const d = dist(t.hex, hex); if (d < bd) { bd = d; best = t; } });
  return best ? { code: String(best.code), name: best.name || `DMC ${best.code}`, hex: String(best.hex).toLowerCase() } : null;
}
const thread = (code, name, hex) => ({ code: String(code), name, hex: String(hex).toLowerCase() });
const WHITE = thread("3865", "Winter White", "#f9f7f1"), BLACK = thread("310", "Black", "#000000"), RED = thread("350", "Coral Medium", "#e04848");

/* tweed: the main colour, flecked at random with the club's other colours (the same flecks every time, so a redraw
   matches). Slot 1 was a twill stripe on older ones: not drawn any more. */
function tweedCells(W, H) {
  let s = 1234567;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  return Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => {
    const r = rnd();
    if (r < 0.035) return 2;
    if (r < 0.055) return 3;
    return 0;
  }));
}

/* A belt in one color family (solid, tonal camo, tweed, equator line): threads of the logo that would sink into it are
   changed to ones that stand out, white first, then tan and so on (navy or black on a light belt). Threads that already
   show are left alone. swaps remembers what each new thread was, so another background starts from the club's own colors. */
const TONAL = ["solid-1", "solid-2", "tonal-camo", "tweed", "equator-line"];
const wlum = (h) => { const [r, g, b] = rgbOf(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const x = wlum(a), y = wlum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
export function npContrast(o, ground, threads, club = []) {
  const shows = (h) => Math.min(...ground.map((g) => ratio(h, g)));
  const n = o.palette.map(() => 0); o.cells.forEach((r) => r.forEach((v) => { if (v >= 0) n[v]++; }));
  const lost = o.palette.map((p, i) => i).filter((i) => n[i] && shows(o.palette[i].hex) < 2.4).sort((a, b) => n[b] - n[a]);
  if (!lost.length) return { o, swaps: [] };
  const dark = ground.reduce((s, g) => s + wlum(g), 0) / ground.length < 0.25;
  const wish = dark ? ["#f9f7f1", "#d8c3a5", "#e3b44c", "#b9c9d9", "#c9c9c9"] : [...club.filter((h) => shows(h) >= 3), "#1c2a44", "#000000", "#6b1f2a", "#174923"];
  const used = o.palette.filter((p, i) => n[i] && !lost.includes(i)).map((p) => p.hex), palette = [...o.palette], swaps = [];
  lost.forEach((i) => {
    const t = wish.map((h) => nearest(threads, h)).filter(Boolean).find((q) => shows(q.hex) >= 2.4 && used.every((u) => dist(u, q.hex) > 45));
    if (!t || shows(t.hex) <= shows(palette[i].hex)) return;
    used.push(t.hex); swaps.push({ code: t.code, was: slimThread(palette[i]) }); palette[i] = { ...palette[i], ...t };
  });
  return { o: { ...o, palette }, swaps };
}
const slimThread = (c) => ({ code: c.code, name: c.name, hex: c.hex });
const npOwn = (o, swaps) => (swaps && swaps.length ? { ...o, palette: o.palette.map((p) => { const s = swaps.find((x) => String(x.code) === String(p.code)); return s ? { ...p, ...s.was } : p; }) } : o);
// the logos of a design in the club's own colors (a thread picked by hand since stays)
const ownSet = (set, d) => ({ ...set, all: set.all.map((o, i) => (set.on.includes(i) ? npOwn(o, (d.jrSwaps || [])[set.on.indexOf(i)]) : o)) });

/* The logo layers of a belt or key fob. opts: the logos; logoIdxs: each one's threads as palette entries.
   Along a belt each logo repeats, alternating when there are several; on a key fob it's centred. */
function logoLayers(opts, logoIdxs, W, H, belt, gap) {
  const layers = [];
  let x = START, firstId = null;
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
    const layer = { id, name, kind: "logo", visible: true, locked: false, logo, repeatAcrossBelt: belt, repeatGap: gap };
    if (belt && opts.length > 1) { if (firstId) layer.nestWithLayerId = firstId; else firstId = id; }   // the Studio alternates nested logos
    layers.push(layer);
    x += (l1 - l0 + 1) + gap;
  });
  if (belt && opts.length > 1) layers[0].nestWithLayerId = layers[1].id;
  return layers;
}

/**
 * One belt or key fob: the AI's draft of the logo on one stock background, in the club's colours.
 * opt: the AI draft ({ cells, palette, rows, cols }); product: "belt" | "key-fob"; colors: the session's colours
 * (hex, most important first); threads: the DMC threads in stock. Returns { pkg, fileName } (a saved package).
 */
export async function buildNpDesign(kit, { opt, opts: optList, product, bg, club, colors, threads, tag = "", gap = NP_GAP, set, on, wrap = false }) {
  // set: every logo made with this batch, kept in the file so the side panel can swap them; on: which of them this design shows
  // opts: two or more logos alternate along a belt (logo 1, logo 2, logo 1…); one logo repeats as before
  const opts = (optList && optList.length ? optList : [opt]).filter(Boolean);
  const belt = product !== "key-fob";
  const label = `${bg.name} ${belt ? "belt" : "key fob"}${tag ? ` ${tag}` : ""}`;
  const doc0 = kit.sh(label, { productType: product });
  const W = doc0.width, H = doc0.height * (wrap ? 2 : 1);   // wrap: a key fob laid out as its whole strip, then folded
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
    case "tonal-camo": {   // the camo of the colour asked for; none asked: the main colour's
      const camo = bg.camo || camoOf(c1.hex);
      const mine = (code, name, hex) => { const t = threads.find((q) => String(q.code) === code); return thread(code, name, (t && t.hex) || hex); };
      if (camo === "red") { preset = "tonal-camo"; cols = [mine("815", "Garnet Dark", "#87071f"), mine("498", "Red Dark", "#a7132b"), mine("321", "Red", "#c72b3b")]; }
      else if (/^#/.test(camo)) {   // any other colour: a dark, a middle and a light of it, from the threads in stock
        const mid = nearest(threads, camo) || c1, dark = nearest(threads, shade(camo, -0.4), [mid.code]) || mid;
        preset = "tonal-camo"; cols = [dark, mid, nearest(threads, shade(camo, 0.3), [mid.code, dark.code]) || mid];
      } else { preset = `tonal-camo--${camo}`; cols = fe(preset); }
      break;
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
      cols = [c1, c1, c2, c3];
      base = tweedCells(W, H);
      break;
    }
    default: preset = "solid"; cols = [c1];
  }
  const clubOpts = opts, seen = !TONAL.includes(bg.id) ? opts.map((o) => ({ o, swaps: [] })) : opts.map((o) => npContrast(o, (bg.id === "equator-line" ? cols.slice(0, 1) : bg.id === "tweed" ? cols.slice(0, 1) : cols).map((c) => c.hex), threads, cs.map((c) => c.hex)));
  // one palette entry per DMC number: a thread the background and the logo share (312 in both, say) is listed once
  const palette = [], at = (c) => {
    const key = String(c.code).toUpperCase(), i = palette.findIndex((p) => String(p.code).toUpperCase() === key);
    if (i >= 0) return i;
    palette.push({ id: uid(), code: c.code, name: c.name, hex: c.hex, provenance: "DMC thread", resolved: true }); return palette.length - 1;
  };
  const bgIdx = cols.map(at);
  const shown = seen.map((x) => x.o), logoIdxs = shown.map((o) => o.palette.map((c) => at(thread(c.code, c.name, c.hex))));
  if (base) base = base.map((r) => r.map((v) => bgIdx[v]));   // the tweed's own colour slots, as palette entries
  if (!base) base = preset === "solid" ? Array.from({ length: H }, () => Array(W).fill(0)) : kit.Ey(preset, W, H, bgIdx, kit.Cy(product, {}));
  // each logo: repeated along a belt (alternating when there are several), centred on a key fob
  // centred top to bottom (and across, on a key fob) on the stitches themselves, measured here, not on the size it was given;
  // an odd stitch left over goes below. No outline is added (one can still be turned on in the Needlepoint Studio).
  const layers = [{ id: "layer-background", name: "Background", kind: "background", visible: true, locked: false }];
  layers.push(...logoLayers(shown, logoIdxs, W, H, belt, gap));
  if (bg.id === "usa") {   // on the flag the logo always starts with a white outline
    const w = threads.find((q) => String(q.code) === "3865") || WHITE, k = at(thread(w.code, w.name || WHITE.name, w.hex));
    layers.filter(isLogo).forEach((l) => { l.logo = { ...l.logo, borderEnabled: true, borderColor: k, borderWidth: 1 }; });
  }
  const now = new Date().toISOString();
  const doc = { ...doc0, name: label, customerName: (club || "").trim(), palette, cells: kit.Js(base, layers),
    background: { preset, paletteIndexes: bgIdx, jrStock: bg.id },
    jrLogos: (set || clubOpts).map(slimLogo), jrOn: set && on ? on : opts.map((_, i) => i), jrSwaps: seen.map((x) => x.swaps), updatedAt: now };   // jrStock: redrawn from its colour slots when one changes
  const fileName = `${`${(club || "").trim()} ${label}`.trim().replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ")}.jrneedlepoint.json`;
  if (wrap) {
    const p = { document: { ...doc, jrWrap: true, height: H }, layers, baseCells: base };
    foldStrip(kit, p);
    return { pkg: await kit.GM(p.document, p.layers, p.baseCells, fileName), fileName };
  }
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
const slimLogo = (o) => ({ cells: o.cells, palette: o.palette.map((c) => ({ code: c.code, name: c.name, hex: c.hex })) });

/* The logos a design can show ({ all, on }): the ones made with it, the ones showing now as they are on the design
   (threads changed since are kept). null: logos placed by hand in the Needlepoint Studio, which are left alone. */
function logoSet(pkg) {
  const d = pkg.document || {}, now = (pkg.layers || []).filter(isLogo);
  if (!now.length || (now.length > 1 && !now.every((l) => l.repeatAcrossBelt))) return null;
  const shown = now.map((l) => {
    const ids = [...new Set(l.logo.sourceCells.flat().filter((v) => v >= 0))], to = new Map(ids.map((v, i) => [v, i]));
    const cells = l.logo.sourceCells.map((r) => r.map((v) => (v >= 0 ? to.get(v) : -1)));
    return { ...slimLogo({ cells, palette: ids.map((v) => d.palette[v]) }), rows: cells.length, cols: Math.max(...cells.map((r) => r.length)) };
  });
  const kept = Array.isArray(d.jrLogos) && Array.isArray(d.jrOn) && d.jrOn.length === shown.length && d.jrOn.every((i) => d.jrLogos[i]);
  if (!kept) return { all: shown, on: shown.map((_, i) => i) };
  return { all: d.jrLogos.map((o, i) => (d.jrOn.includes(i) ? shown[d.jrOn.indexOf(i)] : { ...o, rows: o.cells.length, cols: Math.max(...o.cells.map((r) => r.length)) })), on: [...d.jrOn] };
}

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
  if (stockOf(pkg) === "tweed") return tweedCells(W, H).map((r) => r.map((v) => idx[v] ?? idx[0]));
  if (b.preset === "solid") return Array.from({ length: H }, () => Array(W).fill(idx[0]));
  return kit.Ey(b.preset, W, H, idx, kit.Cy(product, {}));
}

/* A key fob whose logo wraps is kept as the Needlepoint Studio shows it: a front and a back, each half of the logo (and
   the back's background) a drawing on its own side. To change one it's opened out into the whole strip, twice as long
   with one logo on it (openStrip), changed like any other design, then folded again (foldStrip). On the back the strip
   runs the other way up. */
const turnOver = (rows) => [...rows].reverse().map((r) => [...r].reverse());
function openStrip(pkg) {
  const d = pkg.document, H = d.height, W = d.width, part = (p, f) => pkg.layers.find((l) => l.jrPart === p && l.faces === f);
  const blank = () => Array.from({ length: H }, () => Array(W).fill(-1));
  const side = (f) => (part("logo", f) ? part("logo", f).cells : blank());
  const grid = [...side("front"), ...turnOver(side("back"))], any = part("logo", "front") || part("logo", "back");
  const back = part("bg", "back");
  pkg.baseCells = [...pkg.baseCells, ...turnOver(back ? back.cells : pkg.baseCells)];
  let x0 = W, x1 = -1, y0 = grid.length, y1 = -1;
  grid.forEach((r, y) => r.forEach((v, x) => { if (v >= 0) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }));
  const layers = pkg.layers.filter((l) => !l.jrPart);
  if (x1 >= 0) {
    const cells = grid.slice(y0, y1 + 1).map((r) => r.slice(x0, x1 + 1));
    layers.splice(1, 0, { id: uid(), name: "Logo", kind: "logo", visible: true, locked: false, repeatAcrossBelt: false, repeatGap: NP_GAP,
      logo: { name: "Logo", sourceCells: cells, x: x0, y: y0, height: cells.length, mirror: false, rotation: 0,
        borderEnabled: !!any.borderEnabled, borderColor: any.borderColor || 0, borderWidth: any.borderWidth || 1 } });
  }
  pkg.layers = layers; d.height = H * 2;
}
function foldStrip(kit, pkg) {
  const d = pkg.document, H = d.height / 2, W = d.width, L = pkg.layers.find(isLogo), base = pkg.baseCells;
  const grid = Array.from({ length: H * 2 }, () => Array(W).fill(-1));
  if (L) L.logo.sourceCells.forEach((r, y) => r.forEach((v, x) => { if (v >= 0 && grid[L.logo.y + y] && L.logo.x + x >= 0 && L.logo.x + x < W) grid[L.logo.y + y][L.logo.x + x] = v; }));
  const part = (jrPart, faces, name, cells) => ({ id: uid(), name, kind: "drawing", visible: true, locked: false, faces, jrPart, cells,
    ...(jrPart === "logo" && L ? { borderEnabled: !!L.logo.borderEnabled, borderColor: L.logo.borderColor || 0, borderWidth: L.logo.borderWidth || 1 } : {}) });
  const parts = [part("bg", "back", "Background (back)", turnOver(base.slice(H)))];
  const front = grid.slice(0, H), back = turnOver(grid.slice(H)), ink = (g) => g.some((r) => r.some((v) => v >= 0));
  if (ink(front)) parts.push(part("logo", "front", "Logo (front)", front));
  if (ink(back)) parts.push(part("logo", "back", "Logo (back)", back));
  const rest = pkg.layers.filter((l) => l !== L);
  pkg.layers = [rest[0], ...parts, ...rest.slice(1)];
  pkg.baseCells = base.slice(0, H); d.height = H; d.cells = kit.Js(pkg.baseCells, pkg.layers, "front");
}
// one side each <-> wrapped, on a design laid out flat; the logo is centred again (on the fold, when it wraps)
function setWrap(kit, pkg, on) {
  const d = pkg.document, L = pkg.layers.find(isLogo), H = NP_FOB.rows * (on ? 2 : 1);
  if (!L) throw new Error("This key fob has no logo to wrap.");
  let o = { cells: L.logo.sourceCells };
  for (let r = L.logo.rotation || 0; r > 0; r -= 90) o = npTurnRight(o);
  const rows = o.cells.length, cols = Math.max(...o.cells.map((r) => r.length)), most = on ? NP_WRAP : NP_FOB;
  if (cols > most.cols || rows > most.rows) throw new Error(on ? "That logo is too big to wrap around a key fob." : "This logo is too long for one side of a key fob, so it has to wrap.");
  d.height = H;
  pkg.baseCells = stockOf(pkg) && d.background && d.background.paletteIndexes ? stockBase(kit, pkg, "key-fob") : on ? [...pkg.baseCells, ...turnOver(pkg.baseCells)] : pkg.baseCells.slice(0, H);
  L.logo = { ...L.logo, sourceCells: o.cells, rotation: 0, height: rows, x: Math.floor((d.width - cols) / 2), y: Math.floor((H - rows) / 2) };
  if (on) d.jrWrap = true; else delete d.jrWrap;
}

/** Which palette entries the background uses and which the logo uses: { bg: [i], logo: [i], palette, combo, outline, product } */
export function npInfo(pkg0) {
  let pkg = pkg0;
  const wrap = !!(pkg.document && pkg.document.jrWrap);
  if (wrap) { pkg = { ...pkg0, document: { ...pkg0.document } }; openStrip(pkg); }
  const d = pkg.document || {}, bg = new Set(), logo = new Set();
  (pkg.baseCells || []).forEach((r) => r.forEach((v) => { if (v >= 0) bg.add(v); }));
  ((d.background && d.background.paletteIndexes) || []).forEach((v) => bg.add(v));
  (pkg.layers || []).filter(isLogo).forEach((l) => {
    l.logo.sourceCells.forEach((r) => r.forEach((v) => { if (v >= 0) logo.add(v); }));
  });
  const logos = (pkg.layers || []).filter(isLogo);
  const stock = stockOf(pkg), slots = stock && d.background && d.background.paletteIndexes ? [...d.background.paletteIndexes] : null;
  const set = logoSet(pkg);
  return { set, wrap, slots, tweed: stock === "tweed", bg: [...bg].sort((a, b) => a - b), logo: [...logo].sort((a, b) => a - b), palette: d.palette || [],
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
  const nameOf = () => `${(d.name || "Needlepoint").replace(/[\\/:*?"<>|]+/g, " ")}.jrneedlepoint.json`;
  if (d.jrWrap) openStrip(pkg);
  if (product === "key-fob") {   // wrapping asked for, or needed by the logo it's changing to
    const next = change.addLogo || (change.logos && ((logoSet(pkg) || { all: [] }).all[change.logos[0]])), long = next && next.cells.length > NP_FOB.rows;
    if (change.wrap !== undefined ? change.wrap !== !!d.jrWrap : long && !d.jrWrap) {
      if (!pkg.baseCells) pkg.baseCells = d.cells;
      setWrap(kit, pkg, change.wrap !== undefined ? change.wrap : true);
    }
  }
  if (change.bg) {
    const set0 = logoSet(pkg), set = set0 && ownSet(set0, d); if (!set) throw new Error("This design's logos were placed by hand, so its background is changed in the Needlepoint Studio.");
    const L = pkg.layers.find(isLogo);
    const r = await buildNpDesign(kit, { opts: set.on.map((i) => set.all[i]), set: set.all, on: set.on, tag: set.on.length > 1 ? "alternating logos" : set.all.length > 1 ? `logo ${set.on[0] + 1}` : "",
      wrap: !!d.jrWrap, product, bg: change.bg, club: ctx.club, colors: ctx.colors, threads: ctx.threads,
      gap: L.repeatAcrossBelt ? L.repeatGap ?? 12 : NP_GAP });   // the spacing it already has stays (12: a file from before it was kept)
    return npRemake(kit, r.pkg, { combo }, ctx);   // the same leather and hardware as before
  }
  if (change.logos || change.addLogo) {   // other logos on the same background: one of them, or several alternating along a belt
    const set0 = logoSet(pkg), set = set0 && ownSet(set0, d); if (!set) throw new Error("This design's logos were placed by hand, so change them in the Needlepoint Studio.");
    const belt = product !== "key-fob", old = pkg.layers.find(isLogo), all = [...set.all];
    let on = change.logos;
    if (change.addLogo) { all.push(change.addLogo); on = belt ? [...set.on, all.length - 1] : [all.length - 1]; }
    if (!belt) on = on.slice(0, 1);
    const stock = stockOf(pkg), bi = (d.background && d.background.paletteIndexes) || [], ground = (stock === "tweed" || stock === "equator-line" ? bi.slice(0, 1) : bi).map((v) => d.palette[v].hex);
    const seen = on.map((i) => (TONAL.includes(stock) && ground.length ? npContrast(all[i], ground, ctx.threads, ctx.colors) : { o: all[i], swaps: [] }));
    const opts = seen.map((x) => x.o); d.jrSwaps = seen.map((x) => x.swaps);
    const idxs = opts.map((o) => o.palette.map((c) => paletteAt(pkg, c)));
    const fresh = logoLayers(opts, idxs, d.width, d.height, belt, old.repeatAcrossBelt ? old.repeatGap ?? 12 : NP_GAP);
    fresh.forEach((l) => { l.logo = { ...l.logo, borderEnabled: !!old.logo.borderEnabled, borderColor: old.logo.borderColor, borderWidth: old.logo.borderWidth || 1 }; });
    if (!pkg.baseCells) throw new Error("Open this one in the Needlepoint Studio and save it once, then its logos can be swapped here.");
    const at = pkg.layers.findIndex(isLogo), rest = pkg.layers.filter((l) => !isLogo(l));
    pkg.layers = [...rest.slice(0, at), ...fresh, ...rest.slice(at)];
    d.jrLogos = all.map(slimLogo); d.jrOn = on;
    // the name says which logo it shows, and never takes another design's name
    const root = String(d.name || "").replace(/ (logo \d+|alternating logos)( \(\d+\))?$/i, ""), base = `${root} ${on.length > 1 ? "alternating logos" : `logo ${on[0] + 1}`}`;
    let name = base; for (let n = 2; ctx.taken && ctx.taken(name); n++) name = `${base} (${n})`;
    d.name = name;
    compact(pkg);
  }
  if (change.slot) {   // one colour of a stock background: that slot alone, the pattern drawn again (two slots can share a thread)
    const { k, t } = change.slot, tweed = stockOf(pkg) === "tweed";   // a tweed's ground is one thread, over both its slots
    d.background = { ...d.background, paletteIndexes: d.background.paletteIndexes.map((v, i) => (i === k || (tweed && k < 2 && i < 2) ? paletteAt(pkg, t) : v)), jrStock: stockOf(pkg) };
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
  if (change.rotate && !d.jrWrap) {   // a quarter turn; the logo keeps every stitch (its height follows the turn) and is centred again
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
  if (d.jrWrap) foldStrip(kit, pkg); else d.cells = kit.Js(pkg.baseCells, pkg.layers);
  d.updatedAt = new Date().toISOString();
  const out = await kit.GM(d, pkg.layers, pkg.baseCells, nameOf());
  return { pkg: out, fileName: nameOf() };
}
