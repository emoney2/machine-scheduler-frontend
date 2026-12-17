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
export async function buildNpDesign(kit, { opt, product, bg, club, colors, threads }) {
  const belt = product !== "key-fob";
  const label = `${bg.name} ${belt ? "belt" : "key fob"}`;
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
  const bgIdx = cols.map(at), logoIdx = opt.palette.map((c) => at(thread(c.code, c.name, c.hex)));
  if (base) base = base.map((r) => r.map((v) => bgIdx[v]));   // the tweed's own colour slots, as palette entries
  if (!base) base = preset === "solid" ? Array.from({ length: H }, () => Array(W).fill(0)) : kit.Ey(preset, W, H, bgIdx, kit.Cy(product, {}));
  // the logo: repeated along a belt, centred on a key fob
  const src = opt.cells.map((row) => row.map((v) => (v < 0 ? -1 : logoIdx[v])));
  const x = belt ? GAP : Math.max(0, Math.floor((W - opt.cols) / 2)), y = Math.max(0, Math.floor((H - opt.rows) / 2));
  // the logo exactly as drawn: no outline is added (one can still be turned on in the Needlepoint Studio)
  const logo = { name: "Logo", sourceCells: src, x, y, height: opt.rows, mirror: false, rotation: 0, borderEnabled: false, borderColor: 0, borderWidth: 1 };
  const layers = [
    { id: "layer-background", name: "Background", kind: "background", visible: true, locked: false },
    { id: uid(), name: "Logo", kind: "logo", visible: true, locked: false, logo, repeatAcrossBelt: belt, repeatGap: GAP },
  ];
  const now = new Date().toISOString();
  const doc = { ...doc0, name: label, customerName: (club || "").trim(), palette, cells: kit.Js(base, layers),
    background: { preset, paletteIndexes: bgIdx }, updatedAt: now };
  const fileName = `${`${(club || "").trim()} ${label}`.trim().replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ")}.jrneedlepoint.json`;
  const pkg = await kit.GM(doc, layers, base, fileName);
  return { pkg, fileName };
}
