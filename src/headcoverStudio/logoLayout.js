/* Main + secondary logo designs: custom art that is plain leather with a main logo (a mascot, a crest) and,
   optionally, a secondary logo (the club's shield). The Studio reads those pieces out of the uploaded layout and
   lays the design out on the other products itself, by Justin's placement rules (Dec 11, 2026, Sedgefield fox):

   Driver / Fairway / Hybrid  main logo up top on the front (top 10% down the piece, up to 70% of its width);
                              secondary under it, centred, toward the bottom (62% of the way from the main logo to
                              the fur; Fairway 53.5%), 2" wide (Fairway and Hybrid 1.8")
   Mallet / Center Shaft      main logo rising from the bottom edge like the original (only its bottom band may run
                              off the seam); secondary upside down on the tab (it folds over the top)
   Blade / Mid Mallet         main logo centred on the product's logo spot, as big as fits; secondary on both wings,
                              2" (longest side), turned 103.35° to run along each wing (the camo text side spots)
   Everything keeps 1/4" clear of every seam and of the fur. Art that isn't plain leather + logos (a course
   drawing, a painting, a pattern, add-on ears) isn't laid out: those products stay "on request".

   The generated art sits on the target template's canvas exactly like an uploaded layout, so the 3D proof,
   the portal pictures and the order flat all work the way they do for uploaded custom art. */

export const LOGO_LAYOUT_VER = 1;
const WOODS = ["Driver", "Fairway", "Hybrid"];
const TABBED = ["Mallet", "Center Shaft Mallet"];
const WINGED = ["Blade", "Mid Mallet"];
export const AUTO_PRODUCTS = [...WOODS, ...TABBED, ...WINGED];
const MARGIN = 15;                                    // 1/4" at the templates' 60 px per inch
const SEC_W = { Fairway: 108, Hybrid: 108 };          // secondary width on the woods (template px); default 120 = 2"
const SEC_Y = { Fairway: 0.535 };                     // where between the main logo and the fur it sits; default 0.62
const SIDE_MAX = 120;                                 // blade / mid mallet side logos: 2" on their longest side
const WING_CY = { Blade: 370.7, "Mid Mallet": 358.5 };   // the main logo's centre height on the putter templates
const SIDE_SPOTS = [{ x: 239.6, y: 205.1, rot: 103.35 }, { x: 748.8, y: 206.6, rot: -103.35 }];   // on the 992 x 620 putter templates
const LEATHER_TOL = 45;                               // colour distance that still counts as the leather
const AUTO_PREFIX = "auto~";

export const isAutoId = (id) => typeof id === "string" && id.startsWith(AUTO_PREFIX);
const autoIdOf = (fromId, product) => `${AUTO_PREFIX}${fromId}~${product}~v${LOGO_LAYOUT_VER}`;

export function makeLogoLayout({ templates, loadTemplateAssets, patternInside, customArt, setCustomArt, fitCustomArt, drawCustomArt, customTemplate, makeCanvas }) {
  /* ---------- small image helpers ---------- */
  const ctx2d = (c) => c.getContext("2d", { willReadFrequently: true });
  // chamfer distance (in px) from every pixel to the nearest pixel where src is false
  function distTo(src, W, H) {
    const INF = 1e9, d = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) d[i] = src[i] ? INF : 0;
    const a = 1, b = 1.4142;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; if (!d[i]) continue; let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + a);
      if (y > 0) { v = Math.min(v, d[i - W] + a); if (x > 0) v = Math.min(v, d[i - W - 1] + b); if (x < W - 1) v = Math.min(v, d[i - W + 1] + b); }
      d[i] = v;
    }
    for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x; if (!d[i]) continue; let v = d[i];
      if (x < W - 1) v = Math.min(v, d[i + 1] + a);
      if (y < H - 1) { v = Math.min(v, d[i + W] + a); if (x < W - 1) v = Math.min(v, d[i + W + 1] + b); if (x > 0) v = Math.min(v, d[i + W - 1] + b); }
      d[i] = v;
    }
    return d;
  }
  const erode = (m, W, H, r) => { const d = distTo(m, W, H), o = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) o[i] = d[i] > r ? 1 : 0; return o; };
  const dilate = (m, W, H, r) => { const inv = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) inv[i] = m[i] ? 0 : 1; const d = distTo(inv, W, H), o = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) o[i] = m[i] || d[i] <= r ? 1 : 0; return o; };
  function label(m, W, H, conn8) {   // connected parts: [{idx: Int32Array, n, x0, y0, x1, y1}] and the label map
    const lab = new Int32Array(W * H).fill(-1), parts = [], st = new Int32Array(W * H);
    for (let s = 0; s < W * H; s++) {
      if (!m[s] || lab[s] >= 0) continue;
      const id = parts.length; let sp = 0, n = 0, x0 = W, y0 = H, x1 = 0, y1 = 0; st[sp++] = s; lab[s] = id;
      while (sp) {
        const k = st[--sp], x = k % W, y = (k / W) | 0; n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if ((!dx && !dy) || (!conn8 && dx && dy)) continue;
          const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
          const j = Y * W + X; if (m[j] && lab[j] < 0) { lab[j] = id; st[sp++] = j; }
        }
      }
      parts.push({ id, n, x0, y0, x1, y1 });
    }
    return { lab, parts };
  }
  const rotated = (img, deg) => {   // a canvas of img turned deg degrees clockwise, cropped to what's drawn
    const t = (deg * Math.PI) / 180, w = img.width, h = img.height, cw = Math.ceil(Math.abs(w * Math.cos(t)) + Math.abs(h * Math.sin(t))), ch = Math.ceil(Math.abs(w * Math.sin(t)) + Math.abs(h * Math.cos(t)));
    const c = makeCanvas(cw, ch), x = c.getContext("2d"); x.translate(cw / 2, ch / 2); x.rotate(t); x.drawImage(img, -w / 2, -h / 2);
    return cropToInk(c);
  };
  function cropBox(c) {   // { c: the canvas cropped to what's drawn, x0, y0: where that starts in the original }
    const d = ctx2d(c).getImageData(0, 0, c.width, c.height).data; let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return { c, x0: 0, y0: 0 };
    const o = makeCanvas(x1 - x0 + 1, y1 - y0 + 1); o.getContext("2d").drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
    return { c: o, x0, y0 };
  }
  const cropToInk = (c) => cropBox(c).c;
  // the image's solid pixels at a given width in template px: { a, w, h }
  function alphaAt(img, w) {
    const W = Math.max(1, Math.round(w)), H = Math.max(1, Math.round((w * img.height) / img.width)), c = makeCanvas(W, H), x = ctx2d(c);
    x.drawImage(img, 0, 0, W, H); const d = x.getImageData(0, 0, W, H).data, a = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) a[i] = d[i * 4 + 3] > 100 ? 1 : 0;
    return { a, w: W, h: H };
  }
  function fits(mask, W, H, img, cx, cy, w, keep) {   // every solid pixel (or those keep() allows) inside mask
    const s = alphaAt(img, w), ox = Math.round(cx - s.w / 2), oy = Math.round(cy - s.h / 2);
    let tot = 0, out = 0;
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
      if (!s.a[y * s.w + x] || (keep && !keep(x, y, s.w, s.h))) continue;
      tot++; const X = ox + x, Y = oy + y;
      if (X < 0 || Y < 0 || X >= W || Y >= H || !mask[Y * W + X]) out++;
    }
    return { ok: tot > 0 && out === 0, out: tot ? out / tot : 1 };
  }

  /* ---------- the template's cut pieces ---------- */
  const piecesCache = new Map();
  async function piecesOf(T) {
    await loadTemplateAssets(T);
    if (piecesCache.has(T.id)) return piecesCache.get(T.id);
    let res = null;
    if (T.frameImg) {
      const M = patternInside(T), W = T.w, H = T.h, inside = new Uint8Array(W * H);
      for (let i = 0; i < W * H; i++) inside[i] = M[i] === 1 ? 1 : 0;
      const { lab, parts } = label(inside, W, H, false), ps = [];
      parts.filter((p) => p.n > 0.02 * W * H).forEach((p) => {
        let m = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) m[i] = lab[i] === p.id ? 1 : 0;
        m = dilate(m, W, H, 3);   // out to the middle of the cut line
        let x0 = W, y0 = H, x1 = 0, y1 = 0; for (let i = 0; i < W * H; i++) if (m[i]) { const x = i % W, y = (i / W) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        ps.push({ mask: m, x0, y0, x1, y1, area: p.n });
      });
      ps.sort((a, b) => a.x0 - b.x0);
      let fur = new Uint8Array(W * H);
      if (T.furImg) { const c = makeCanvas(W, H), x = ctx2d(c); x.drawImage(T.furImg, 0, 0, W, H); const d = x.getImageData(0, 0, W, H).data; for (let i = 0; i < W * H; i++) fur[i] = d[i * 4 + 3] > 128 ? 1 : 0; fur = dilate(fur, W, H, 4); }
      if (ps.length) res = { W, H, pieces: ps, fur };
    }
    piecesCache.set(T.id, res);
    return res;
  }
  // the tab: rows from the top of a piece that are split in two or clearly narrower than its body
  function tabOf(pc, W) {
    let maxw = 0; for (let y = pc.y0; y <= pc.y1; y++) { let n = 0; for (let x = pc.x0; x <= pc.x1; x++) n += pc.mask[y * W + x]; if (n > maxw) maxw = n; }
    const rows = [];
    for (let y = pc.y0; y <= pc.y1; y++) {
      let n = 0, runs = 0, prev = 0; for (let x = pc.x0; x <= pc.x1; x++) { const v = pc.mask[y * W + x]; n += v; if (v && !prev) runs++; prev = v; }
      if (runs > 1 || n < 0.5 * maxw) rows.push(y); else if (rows.length) break;
    }
    if (!rows.length) return null;
    const t0 = rows[0], t1 = rows[rows.length - 1], ym = (t0 + t1) >> 1, runs = []; let s = -1;
    for (let x = pc.x0; x <= pc.x1 + 1; x++) { const v = x <= pc.x1 && pc.mask[ym * W + x]; if (v && s < 0) s = x; if (!v && s >= 0) { runs.push([s, x - 1]); s = -1; } }
    const r = runs[runs.length - 1];
    return r ? { t0, t1, rx0: r[0], rx1: r[1] } : null;
  }

  /* ---------- reading the uploaded layout ---------- */
  const analysisCache = new Map();
  async function analyze(spec) {
    const C = spec.custom || {}, img = customArt(C.fileId), T = templates.find((t) => t.id === spec.tpl);
    if (!img) return { ok: false, reason: "loading" };
    if (!T) return { ok: false, reason: "template" };
    const key = `${C.fileId}|${T.id}|${JSON.stringify(C.fit || null)}|${img.width}x${img.height}`;
    if (analysisCache.has(key)) return analysisCache.get(key);
    const res = await analyzeNow(spec, C, img, T);
    analysisCache.set(key, res);
    if (analysisCache.size > 12) analysisCache.delete(analysisCache.keys().next().value);
    return res;
  }
  async function analyzeNow(spec, C, img, T) {
    const P = await piecesOf(T);
    if (!P) return { ok: false, reason: "template" };
    const fit = C.fit || (await fitCustomArt(T.id, img)) || { x: 0, y: 0, w: T.w, rot: 0 };
    const A = 2, W = T.w * A, H = T.h * A, c = makeCanvas(W, H), x = ctx2d(c);
    drawCustomArt(x, img, fit, A);
    const d = x.getImageData(0, 0, W, H).data;
    // the cut pieces at this size; "core" keeps clear of the cut line and seam allowance
    const union = new Uint8Array(W * H), pieceAt = new Int8Array(W * H).fill(-1);
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) { const j = ((y / A) | 0) * P.W + ((xx / A) | 0); for (let k = 0; k < P.pieces.length; k++) if (P.pieces[k].mask[j]) { union[y * W + xx] = 1; pieceAt[y * W + xx] = k; break; } }
    const toEdge = distTo(union, W, H), core = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) core[i] = toEdge[i] > 3 * A ? 1 : 0;
    // the leather: the commonest colour inside the pieces
    const hist = new Map(); let nCore = 0;
    for (let i = 0; i < W * H; i += 3) { if (!core[i] || d[i * 4 + 3] < 200) continue; nCore++; const k = ((d[i * 4] >> 3) << 10) | ((d[i * 4 + 1] >> 3) << 5) | (d[i * 4 + 2] >> 3); hist.set(k, (hist.get(k) || 0) + 1); }
    if (!nCore) return { ok: false, reason: "empty" };
    let best = -1, bk = 0; hist.forEach((n, k) => { if (n > best) { best = n; bk = k; } });
    let sr = 0, sg = 0, sb = 0, sn = 0;
    for (let i = 0; i < W * H; i += 3) { if (!core[i] || d[i * 4 + 3] < 200) continue; const k = ((d[i * 4] >> 3) << 10) | ((d[i * 4 + 1] >> 3) << 5) | (d[i * 4 + 2] >> 3); if (k === bk) { sr += d[i * 4]; sg += d[i * 4 + 1]; sb += d[i * 4 + 2]; sn++; } }
    const leather = [sr / sn, sg / sn, sb / sn];
    const dist = new Float32Array(W * H), ink = new Uint8Array(W * H); let plain = 0, all = 0;
    for (let i = 0; i < W * H; i++) {
      const dd = Math.hypot(d[i * 4] - leather[0], d[i * 4 + 1] - leather[1], d[i * 4 + 2] - leather[2]); dist[i] = dd;
      if (!core[i]) continue; all++;
      if (d[i * 4 + 3] < 128) continue;
      if (dd <= LEATHER_TOL) plain++; else ink[i] = 1;
    }
    // mostly one plain leather: a logo design. A course drawing, painting or pattern covers it: full art
    if (plain / all < 0.45) return { ok: false, reason: "full", plainShare: plain / all };
    // the logos: ink close together (a shield and its year, a mascot and its hat) is one logo
    const g = Math.max(2, Math.round(0.12 * 60 * A)), gw = Math.ceil(W / g), gh = Math.ceil(H / g), G = new Uint8Array(gw * gh), cnt = new Uint32Array(gw * gh);
    for (let i = 0; i < W * H; i++) if (ink[i]) { const k = ((((i / W) | 0) / g) | 0) * gw + (((i % W) / g) | 0); cnt[k]++; }
    for (let k = 0; k < gw * gh; k++) G[k] = cnt[k] >= Math.max(2, g * g * 0.02) ? 1 : 0;
    const { lab: gl, parts: gp0 } = label(G, gw, gh, true);
    let groups = gp0.map((p) => ({ cells: [p.id], x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1 }));
    const gap = Math.ceil((0.3 * 60 * A) / g);
    for (let merged = true; merged;) {
      merged = false;
      for (let i = 0; i < groups.length && !merged; i++) for (let j = i + 1; j < groups.length && !merged; j++) {
        const a = groups[i], b = groups[j];
        if (a.x0 - gap <= b.x1 && b.x0 - gap <= a.x1 && a.y0 - gap <= b.y1 && b.y0 - gap <= a.y1) {
          groups[i] = { cells: [...a.cells, ...b.cells], x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }; groups.splice(j, 1); merged = true;
        }
      }
    }
    // each logo's own ink pixels, its box and size
    const cellGroup = new Int32Array(gp0.length).fill(-1); groups.forEach((gr, k) => gr.cells.forEach((cId) => { cellGroup[cId] = k; }));
    const owner = new Int16Array(W * H).fill(-1);
    groups.forEach((gr) => { gr.n = 0; gr.bx0 = W; gr.by0 = H; gr.bx1 = -1; gr.by1 = -1; });
    for (let i = 0; i < W * H; i++) {
      if (!ink[i]) continue;
      const y = (i / W) | 0, xx = i % W, cy = (y / g) | 0, cx = (xx / g) | 0;
      let k = -1;
      for (let dy = -1; dy <= 1 && k < 0; dy++) for (let dx = -1; dx <= 1 && k < 0; dx++) { const X = cx + dx, Y = cy + dy; if (X < 0 || Y < 0 || X >= gw || Y >= gh) continue; const l = gl[Y * gw + X]; if (l >= 0) k = cellGroup[l]; }
      if (k < 0) continue;
      owner[i] = k; const gr = groups[k]; gr.n++;
      if (xx < gr.bx0) gr.bx0 = xx; if (xx > gr.bx1) gr.bx1 = xx; if (y < gr.by0) gr.by0 = y; if (y > gr.by1) gr.by1 = y;
    }
    groups.forEach((gr, k) => { gr.k = k; });
    groups = groups.filter((gr) => gr.n > 0.002 * all).sort((a, b) => b.n - a.n);
    if (!groups.length) return { ok: false, reason: "nologo" };
    const main = groups[0], secs = groups.slice(1).filter((gr) => gr.n >= 0.02 * main.n);
    // the main logo running off a seam (the fox rising from the bottom edge): where it touches
    // (the cut line is measured across its middle half: a cheek brushing a rounded corner isn't where it was cut)
    let touch = 0, ty0 = H, tySum = 0, tyAny = H;
    const mx0 = main.bx0 + (main.bx1 - main.bx0) * 0.25, mx1 = main.bx0 + (main.bx1 - main.bx0) * 0.75;
    for (let y = main.by0; y <= main.by1; y++) for (let xx = main.bx0; xx <= main.bx1; xx++) {
      const i = y * W + xx; if (owner[i] !== main.k || toEdge[i] > 5 * A) continue;
      touch++; tySum += y; if (y < tyAny) tyAny = y; if (xx >= mx0 && xx <= mx1 && y < ty0) ty0 = y;
    }
    if (ty0 === H) ty0 = tyAny;
    const edgeCut = touch > 0.002 * main.n && tySum / Math.max(1, touch) > (main.by0 + main.by1) / 2;   // runs off the bottom
    const srcPiece = pieceAt[(((main.by0 + main.by1) >> 1) * W) + ((main.bx0 + main.bx1) >> 1)];
    const sp = P.pieces[srcPiece >= 0 ? srcPiece : 0];
    const mainRel = (main.bx1 - main.bx0 + 1) / A / (sp.x1 - sp.x0 + 1);
    // a secondary on a putter's tab is drawn upside down (the tab folds over the top)
    let secFlipped = false;
    if (secs.length && TABBED.concat(["DF3 Mallet"]).includes(spec.product)) {
      const tab = tabOf(P.pieces[0], P.W), s = secs[0];
      if (tab && (s.by0 + s.by1) / 2 / A <= tab.t1) secFlipped = true;
    }
    // cut-outs at the art's own resolution (sharp at 300 dpi), alpha from the colour distance to the leather
    const kc = Math.max(A, Math.min(6, (img.width || img.naturalWidth) / fit.w));
    const cut = (gr) => {
      const pad = 2 * A, X0 = Math.max(0, gr.bx0 - pad), Y0 = Math.max(0, gr.by0 - pad), X1 = Math.min(W - 1, gr.bx1 + pad), Y1 = Math.min(H - 1, gr.by1 + pad);
      const own = new Uint8Array(W * H); for (let y = Y0; y <= Y1; y++) for (let xx = X0; xx <= X1; xx++) if (owner[y * W + xx] === gr.k) own[y * W + xx] = 1;
      const ownD = dilate(own, W, H, 2 * A);
      const s = kc / A, cw = Math.ceil((X1 - X0 + 1) * s), ch = Math.ceil((Y1 - Y0 + 1) * s), cc = makeCanvas(cw, ch), cx2 = ctx2d(cc);
      cx2.save(); cx2.translate(-X0 * s, -Y0 * s); drawCustomArt(cx2, img, fit, kc); cx2.restore();
      const id = cx2.getImageData(0, 0, cw, ch), q = id.data;
      for (let y = 0; y < ch; y++) for (let xx = 0; xx < cw; xx++) {
        const o = (y * cw + xx) * 4, ai = (Y0 + ((y / s) | 0)) * W + X0 + ((xx / s) | 0);
        if (!ownD[ai]) { q[o + 3] = 0; continue; }
        const dd = Math.hypot(q[o] - leather[0], q[o + 1] - leather[1], q[o + 2] - leather[2]);
        q[o + 3] = Math.round(Math.max(0, Math.min(1, (dd - 12) / 30)) * (q[o + 3] / 255) * 255);
      }
      cx2.putImageData(id, 0, 0);
      const cb = cropBox(cc);
      return { img: cb.c, wT: (gr.bx1 - gr.bx0 + 1) / A, cutY: (ty0 - Y0) * s - cb.y0 };
    };
    const mainCut = cut(main);
    const secCut = secs.length ? cut(secs[0]) : null;
    const secUp = secCut ? (secFlipped ? rotated(secCut.img, 180) : secCut.img) : null;
    const mainFree = edgeCut ? trimAtEdge(mainCut.img, mainCut.cutY) : mainCut.img;
    return {
      ok: true, kind: secs.length ? "main+secondary" : "main", leather, mainRel, edgeCut,
      main: mainCut.img, mainFree, sec: secUp, secW: secCut ? secCut.wT : 0, secCount: secs.length,
    };
  }
  /* A main logo that ran off the seam (bow tie cut by the edge), set somewhere it floats: it stops along its own
     outline. The fill areas that reached the edge go; outline near the fill that stays is kept. Only the band
     just above where it touched the edge is touched. */
  function trimAtEdge(img, cutY) {
    const w = img.width, h = img.height, c0 = makeCanvas(w, h); c0.getContext("2d").drawImage(img, 0, 0);
    const x = ctx2d(c0);
    const id = x.getImageData(0, 0, w, h), q = id.data, N = w * h;
    const cy = Math.max(0, Math.min(h - 1, Math.round(cutY) - 2)), band = Math.max(0, Math.round(cy - 0.15 * h));
    const op = (i) => q[i * 4 + 3] > 128, dark = (i) => Math.max(q[i * 4], q[i * 4 + 1], q[i * 4 + 2]) < 110;
    const fill = new Uint8Array(N); for (let i = 0; i < N; i++) fill[i] = op(i) && !dark(i) ? 1 : 0;
    const { lab, parts } = label(fill, w, h, false);
    const gone = new Uint8Array(parts.length); parts.forEach((p) => { if (p.y1 >= cy) gone[p.id] = 1; });
    const kept = new Uint8Array(N); for (let i = 0; i < N; i++) kept[i] = fill[i] && !gone[lab[i]] ? 1 : 0;
    const inv = new Uint8Array(N); for (let i = 0; i < N; i++) inv[i] = kept[i] ? 0 : 1;
    const dk = distTo(inv, w, h), r = Math.max(3, 0.022 * w);
    for (let y = band; y < h; y++) for (let xx = 0; xx < w; xx++) {
      const i = y * w + xx; if (!q[i * 4 + 3]) continue;
      if (y >= cy && !kept[i]) { q[i * 4 + 3] = 0; continue; }
      if (fill[i] && gone[lab[i]]) { q[i * 4 + 3] = 0; continue; }
      if (!fill[i] && dk[i] > r) q[i * 4 + 3] = 0;
    }
    // then along the chin's own outline: in each column nothing lower than the lowest fill that stays plus one
    // outline width (what's left of a bow tie's corners and a cord's stub go)
    const lowest = new Int32Array(w).fill(band);
    const face = new Uint8Array(parts.length); parts.forEach((p) => { if (!gone[p.id] && (p.y0 < band || p.n > 0.003 * N)) face[p.id] = 1; });   // fills that reach up into the logo (not bits of what was cut)
    for (let xx = 0; xx < w; xx++) for (let y = h - 1; y >= band; y--) { const i = y * w + xx; if (fill[i] && face[lab[i]]) { lowest[xx] = y; break; } }
    const span = Math.max(2, Math.round(0.011 * w)), edge = new Int32Array(w), line = Math.round(0.023 * w);
    for (let xx = 0; xx < w; xx++) { let m = band; for (let k = Math.max(0, xx - span); k <= Math.min(w - 1, xx + span); k++) if (lowest[k] > m) m = lowest[k]; edge[xx] = m + line; }
    for (let xx = 0; xx < w; xx++) for (let y = Math.max(band, edge[xx] + 1); y < h; y++) q[(y * w + xx) * 4 + 3] = 0;
    // loose slivers left behind (a bit of the original's seam line beside the chin) go: only the logo itself and
    // pieces of real size stay
    const solid = new Uint8Array(N); for (let i = 0; i < N; i++) solid[i] = q[i * 4 + 3] > 20 ? 1 : 0;
    const pc = label(solid, w, h, true), big = pc.parts.reduce((a, p) => Math.max(a, p.n), 0);
    const tiny = new Uint8Array(pc.parts.length); pc.parts.forEach((p) => { if (p.n < big * 0.02) tiny[p.id] = 1; });
    for (let i = 0; i < N; i++) if (solid[i] && tiny[pc.lab[i]]) q[i * 4 + 3] = 0;
    const c = makeCanvas(w, h); c.getContext("2d").putImageData(id, 0, 0);
    return cropToInk(c);
  }

  /* ---------- laying it out on a product ---------- */
  async function plan(an, product) {
    const T = customTemplate(product); if (!T || !AUTO_PRODUCTS.includes(product)) return null;
    const P = await piecesOf(T); if (!P) return null;
    const { W, H, pieces, fur } = P, put = [];
    const freeOf = (pc, r = MARGIN) => { const m = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) m[i] = pc.mask[i] && !fur[i] ? 1 : 0; return erode(m, W, H, r); };
    const aspect = (im) => im.height / im.width;
    if (WOODS.includes(product)) {
      if (pieces.length < 2) return null;
      const front = pieces[0], free = freeOf(front), cx = (front.x0 + front.x1) / 2, ph = front.y1 - front.y0;
      const m = an.mainFree, w0 = 0.7 * (front.x1 - front.x0);
      let w = 0, cy = 0;
      for (let f = 1; f > 0.3; f -= 0.02) { const ww = w0 * f, yy = front.y0 + ph * 0.1 + (ww * aspect(m)) / 2; if (fits(free, W, H, m, cx, yy, ww).ok) { w = ww; cy = yy; break; } }
      if (!w) return null;
      put.push({ img: m, cx, cy, w });
      if (an.sec) {
        const mb = cy + (w * aspect(m)) / 2;
        let furTop = front.y1; for (let y = Math.round(mb); y <= front.y1; y++) if (fur[y * W + Math.round(cx)]) { furTop = y; break; }
        let sw = SEC_W[product] || 120, sy = mb + (SEC_Y[product] || 0.62) * (furTop - mb);
        while (!fits(free, W, H, an.sec, cx, sy, sw).ok && sy > mb) sy -= 2;
        while (!fits(free, W, H, an.sec, cx, sy, sw).ok && sw > 50) sw -= 4;
        if (fits(free, W, H, an.sec, cx, sy, sw).ok) put.push({ img: an.sec, cx, cy: sy, w: sw });
      }
    } else if (TABBED.includes(product)) {
      const front = pieces[0], cxp = (front.x0 + front.x1) / 2;
      let ybot = front.y1; for (let y = front.y1; y >= front.y0; y--) if (front.mask[y * W + Math.round(cxp)]) { ybot = y; break; }
      const ph = ybot - front.y0, tab = tabOf(front, W);
      if (an.edgeCut) {   // rising from the bottom edge, like the original
        const m = an.main, w0 = Math.min(an.mainRel * (front.x1 - front.x0), (ph * 0.62) / aspect(m));
        const keep = (x, y, sw, sh) => !(y >= sh * 0.9 || (y >= sh * 0.72 && (x < sw * 0.22 || x >= sw * 0.78)));
        let best = null;
        for (const lift of [0, 0.03, 0.06, 0.09, 0.12]) {
          let f = 1; for (; f > 0.45; f -= 0.025) { const ww = w0 * f, hh = ww * aspect(m); if (fits(front.mask, W, H, m, cxp, ybot - hh / 2 + hh * 0.015 - lift * hh, ww, keep).out < 0.004) break; }
          if (!best || f > best.f + 0.12) best = { lift, f };
          if (f >= 0.85) break;
        }
        const ww = w0 * best.f, hh = ww * aspect(m);
        put.push({ img: best.lift ? an.mainFree : m, cx: cxp, cy: ybot - hh / 2 + hh * 0.015 - best.lift * hh, w: ww, clip: front.mask });
      } else {   // a free-standing main logo: centred on the body under the tab
        const free = freeOf(front), top = tab ? tab.t1 : front.y0, cy = (top + ybot) / 2, m = an.mainFree;
        let w = 0; for (let f = 1; f > 0.3; f -= 0.02) { const ww = 0.7 * (front.x1 - front.x0) * f; if (fits(free, W, H, m, cxp, cy, ww).ok) { w = ww; break; } }
        if (!w) return null; put.push({ img: m, cx: cxp, cy, w });
      }
      if (an.sec) {   // upside down on the tab (centre shaft: the right finger)
        const flip = rotated(an.sec, 180);
        if (tab) put.push({ img: flip, cx: (tab.rx0 + tab.rx1) / 2, cy: tab.t0 + (tab.t1 - tab.t0) * 0.5, w: Math.min(an.secW, (tab.rx1 - tab.rx0) * 0.75) });
        else put.push({ img: flip, cx: cxp, cy: front.y0 + ph * 0.2, w: an.secW });
      }
    } else if (WINGED.includes(product)) {
      const pc = pieces.reduce((a, b) => (b.area > a.area ? b : a)), free = freeOf(pc);
      let xl = W, xr = -1; const yb = pc.y1 - 3; for (let x = 0; x < W; x++) if (pc.mask[yb * W + x]) { if (x < xl) xl = x; if (x > xr) xr = x; }
      const cx = (xl + xr) / 2, cy = WING_CY[product] || (T.logo ? T.logo.y + T.logo.h / 2 : (pc.y0 + pc.y1) / 2), m = an.mainFree;
      let w = 0; for (let f = 1; f > 0.2; f -= 0.02) { const ww = 0.62 * (xr - xl) * f; if (fits(free, W, H, m, cx, cy, ww).ok) { w = ww; break; } }
      if (!w) return null;
      put.push({ img: m, cx, cy, w });
      if (an.sec) {
        const wing = freeOf(pc, 8);
        SIDE_SPOTS.forEach((s) => {
          const r = rotated(an.sec, s.rot), k = SIDE_MAX / Math.max(an.sec.width, an.sec.height);
          let rw = r.width * k; while (!fits(wing, W, H, r, s.x, s.y, rw).ok && rw > 40) rw -= 2;
          if (fits(wing, W, H, r, s.x, s.y, rw).ok) put.push({ img: r, cx: s.x, cy: s.y, w: rw });
        });
      }
    }
    return put.length ? { T, P, put } : null;
  }
  // the layout drawn on the template canvas, K px per template px
  function draw(an, pl, K, withLines) {
    const { T, P, put } = pl, W = P.W, H = P.H, c = makeCanvas(Math.round(W * K), Math.round(H * K)), x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
    const maskCanvas = (m, rgb) => { const mc = makeCanvas(W, H), mx = mc.getContext("2d"), id = mx.createImageData(W, H); for (let i = 0; i < W * H; i++) if (m[i]) { id.data[i * 4] = rgb[0]; id.data[i * 4 + 1] = rgb[1]; id.data[i * 4 + 2] = rgb[2]; id.data[i * 4 + 3] = 255; } mx.putImageData(id, 0, 0); return mc; };
    const all = new Uint8Array(W * H); P.pieces.forEach((pc) => { for (let i = 0; i < W * H; i++) if (pc.mask[i]) all[i] = 1; });
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
    x.drawImage(maskCanvas(dilate(all, W, H, 5), an.leather.map(Math.round)), 0, 0, c.width, c.height);   // past the cut line, into the seam allowance
    put.forEach((p) => {
      const w = p.w * K, h = (p.w * p.img.height * K) / p.img.width, L = makeCanvas(c.width, c.height), lx = L.getContext("2d");
      lx.imageSmoothingQuality = "high"; lx.drawImage(p.img, p.cx * K - w / 2, p.cy * K - h / 2, w, h);
      if (p.clip) { lx.globalCompositeOperation = "destination-in"; lx.drawImage(maskCanvas(p.clip, [0, 0, 0]), 0, 0, c.width, c.height); }
      x.drawImage(L, 0, 0); L.width = L.height = 0;
    });
    if (withLines && T.frameImg) { x.globalCompositeOperation = "multiply"; x.drawImage(T.frameImg, 0, 0, c.width, c.height); x.globalCompositeOperation = "source-over"; }
    return c;
  }

  /* ---------- what the Studio calls ---------- */
  // the spec of a design on another product (no reading of the art: just its shape)
  function autoSpecFor(src, product) {
    if (!src || src.kind !== "custom" || !AUTO_PRODUCTS.includes(product)) return null;
    const C = src.custom || {}, from = C.auto ? C.auto.from : C.fileId, fromTpl = C.auto ? C.auto.fromTpl : src.tpl, fromFit = C.auto ? C.auto.fromFit : C.fit, fromProduct = C.auto ? C.auto.fromProduct : src.product;
    if (!from || product === fromProduct) return null;
    const T = customTemplate(product); if (!T) return null;
    const fit = { x: 0, y: 0, w: T.w, rot: 0, v: 2 };
    const { uploading, shape, ...rest } = C;
    return { ...src, tpl: T.id, product, design: `${product} · ${src.name}`,
      custom: { ...rest, fileId: autoIdOf(from, product), w: T.w * 3, h: T.h * 3, dpi: 180, fit, fit0: fit, shape: "trim", auto: { from, fromTpl, fromFit: fromFit || null, fromProduct, product, v: LOGO_LAYOUT_VER } } };
  }
  const sourceSpecOf = (spec) => { const a = spec.custom.auto; return { kind: "custom", tpl: a.fromTpl, product: a.fromProduct, custom: { fileId: a.from, fit: a.fromFit } }; };
  const planCache = new Map();
  async function planFor(spec) {   // spec: an auto spec
    const src = sourceSpecOf(spec), an = await analyze(src);
    if (!an.ok) return { an, pl: null };
    const k = `${spec.custom.auto.from}|${spec.product}|${JSON.stringify(spec.custom.auto.fromFit)}`;
    if (!planCache.has(k)) { planCache.set(k, await plan(an, spec.product)); if (planCache.size > 40) planCache.delete(planCache.keys().next().value); }
    return { an, pl: planCache.get(k) };
  }
  /** Can this custom design go on that product by itself? { ok, reason } (reason: "full", "loading", "product"…) */
  async function autoCheck(src, product) {
    const sp = autoSpecFor(src, product); if (!sp) return { ok: false, reason: "product" };
    const { an, pl } = await planFor(sp);
    if (!an.ok) return { ok: false, reason: an.reason };
    return pl ? { ok: true, kind: an.kind } : { ok: false, reason: "fit" };
  }
  /** What kind of custom art this is: { ok, kind: "main+secondary" | "main", reason } */
  async function describeCustom(spec) {
    const C = spec.custom || {};
    const src = C.auto ? sourceSpecOf(spec) : spec;
    const an = await analyze(src);
    return an.ok ? { ok: true, kind: an.kind, secondaries: an.secCount } : { ok: false, reason: an.reason };
  }
  /** Make sure an auto design's art is drawn (the Studio's proof, 180 dpi); false while the source art loads */
  async function ensureAutoArt(spec) {
    const C = spec.custom || {}; if (!C.auto) return true;
    if (customArt(C.fileId)) return true;
    const { pl, an } = await planFor(spec); if (!pl) return false;
    setCustomArt(C.fileId, draw(an, pl, 3, false));
    return true;
  }
  /** The production flat of an auto design at dpi (the layout with the cut lines) */
  async function autoFlat(spec, dpi = 300) {
    const { pl, an } = await planFor(spec); if (!pl) return null;
    return draw(an, pl, dpi / (pl.T.pxPerInch || 60), true);
  }
  return { autoSpecFor, autoCheck, describeCustom, ensureAutoArt, autoFlat, isAutoId };
}
