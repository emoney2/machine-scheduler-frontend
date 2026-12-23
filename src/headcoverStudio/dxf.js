/* Laser files (DXF, inches) for the Circle Patch: a picture of the engraving turned into clean outlines, and a small
   DXF writer. LightBurn reads the layers by colour: CUT and JIG_CIRCLE red, ENGRAVE blue. */

const un = (x, y) => { const l = Math.hypot(x, y) || 1; return [x / l, y / l]; };

/** Outlines of a picture's alpha: closed loops of [x, y] in pixels, placed between pixels by how solid each one is. */
export function traceLoops(alpha, W, H, level = 127.5) {
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : alpha[y * W + x]);
  const w = W + 1, next = new Map(), pt = new Map();   // an edge's key -> the edge the line leaves its cell by
  const hKey = (x, y) => ((y + 1) * w + x + 1) * 2, vKey = (x, y) => hKey(x, y) + 1;
  const mid = (a, b) => (level - a) / (b - a || 1);
  for (let y = -1; y < H; y++) for (let x = -1; x < W; x++) {
    const a = at(x, y), b = at(x + 1, y), c = at(x + 1, y + 1), d = at(x, y + 1);
    const k = (a > level ? 8 : 0) | (b > level ? 4 : 0) | (c > level ? 2 : 0) | (d > level ? 1 : 0);
    if (!k || k === 15) continue;
    const T = hKey(x, y), B = hKey(x, y + 1), L = vKey(x, y), R = vKey(x + 1, y);
    if (!pt.has(T) && (a > level) !== (b > level)) pt.set(T, [x + mid(a, b), y]);
    if (!pt.has(B) && (d > level) !== (c > level)) pt.set(B, [x + mid(d, c), y + 1]);
    if (!pt.has(L) && (a > level) !== (d > level)) pt.set(L, [x, y + mid(a, d)]);
    if (!pt.has(R) && (b > level) !== (c > level)) pt.set(R, [x + 1, y + mid(b, c)]);
    // the solid side is always on the right of the line's direction
    const go = { 1: [[B, L]], 2: [[R, B]], 3: [[R, L]], 4: [[T, R]], 6: [[T, B]], 7: [[T, L]], 8: [[L, T]], 9: [[B, T]], 11: [[R, T]], 12: [[L, R]], 13: [[B, R]], 14: [[L, B]],
      5: [[T, L], [B, R]], 10: [[L, B], [R, T]] }[k];
    go.forEach(([p, q]) => next.set(p, q));
  }
  const loops = [];
  while (next.size) {
    const s = next.keys().next().value, loop = []; let e = s;
    while (next.has(e)) { loop.push(pt.get(e)); const n = next.get(e); next.delete(e); e = n; }
    if (loop.length > 6) loops.push(loop);
  }
  return loops;
}

const area = (p) => { let s = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return s / 2; };
function evenly(p, step) {   // a closed loop with its points the same distance apart
  const out = []; let left = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], d = Math.hypot(b[0] - a[0], b[1] - a[1]); let t = left;
    while (t < d) { out.push([a[0] + ((b[0] - a[0]) * t) / d, a[1] + ((b[1] - a[1]) * t) / d]); t += step; }
    left = t - d;
  }
  return out;
}
function thin(p, tol) {   // drop points that sit on the line between their neighbours
  const keep = new Uint8Array(p.length), st = [[0, p.length - 1]]; keep[0] = keep[p.length - 1] = 1;
  while (st.length) {
    const [i, j] = st.pop(), a = p[i], b = p[j], [ux, uy] = un(b[0] - a[0], b[1] - a[1]), same = Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-9; let m = 0, k = -1;
    for (let q = i + 1; q < j; q++) { const x = p[q][0] - a[0], y = p[q][1] - a[1], d = same ? Math.hypot(x, y) : Math.abs(x * uy - y * ux); if (d > m) { m = d; k = q; } }
    if (m > tol) { keep[k] = 1; st.push([i, k], [k, j]); }
  }
  return p.filter((_, i) => keep[i]);
}
/** Smooth the small wobbles out of a loop without rounding its corners. soft and arm in the loop's own units (step 1). */
export function smoothLoop(loop, soft, arm = 14, tol = 0.3) {
  const p = evenly(loop, 1), n = p.length; if (n < arm * 2 + 4) return thin([...p, p[0]], tol).slice(0, -1);
  const at = (i) => p[((i % n) + n) % n], turn = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = at(i - arm), b = p[i], c = at(i + arm), u = un(b[0] - a[0], b[1] - a[1]), v = un(c[0] - b[0], c[1] - b[1]); turn[i] = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])); }
  const cs = [];
  [...turn.keys()].filter((i) => turn[i] > 0.75).sort((a, b) => turn[b] - turn[a]).forEach((i) => { if (cs.every((c) => { const d = Math.abs(c - i); return Math.min(d, n - d) > arm * 0.8; })) cs.push(i); });
  cs.sort((a, b) => a - b);
  const R = Math.ceil(soft * 3), k = []; for (let i = -R; i <= R; i++) k.push(Math.exp(-(i * i) / (2 * soft * soft))); const sum = k.reduce((a, b) => a + b, 0);
  const blend = (get, m) => { const out = []; for (let i = 0; i < m; i++) { let x = 0, y = 0; for (let j = -R; j <= R; j++) { const q = get(i + j); x += q[0] * k[j + R]; y += q[1] * k[j + R]; } out.push([x / sum, y / sum]); } return out; };
  if (!cs.length) { const s = blend(at, n); return thin([...s, s[0]], tol).slice(0, -1); }
  const out = [];
  cs.forEach((c, i) => {
    const e = i + 1 < cs.length ? cs[i + 1] : cs[0] + n, seg = []; for (let q = c; q <= e; q++) seg.push(at(q));
    const m = seg.length, A = seg[0], Z = seg[m - 1];
    const get = (q) => { if (q >= 0 && q < m) return seg[q]; const e0 = q < 0 ? A : Z, r = seg[Math.max(0, Math.min(m - 1, q < 0 ? -q : 2 * (m - 1) - q))]; return [2 * e0[0] - r[0], 2 * e0[1] - r[1]]; };   // turned about the corner: it stays put
    out.push(...thin(blend(get, m), tol).slice(0, -1));
  });
  return out;
}
/** Picture -> outlines in inches, y up, 0,0 in its middle. softOf(loop): how much to smooth it, inches. */
export function outlines(alpha, W, H, ppi, softOf) {
  return traceLoops(alpha, W, H).filter((l) => Math.abs(area(l)) > (0.004 * ppi) ** 2)
    .map((l) => smoothLoop(l, Math.max(0.5, softOf(l) * ppi), Math.max(6, Math.round(0.0115 * ppi)), 0.00012 * ppi).map(([x, y]) => [(x + 0.5 - W / 2) / ppi, (H / 2 - y - 0.5) / ppi])).filter((l) => l.length > 2);
}

/** @param {Array} layers [{ name, color }]   @param {Array} items { layer, circle: [x, y, r] } or { layer, loop: [[x, y]…] } */
export function dxfText(layers, items) {
  let h = 0x30; const id = () => (h++).toString(16).toUpperCase(), o = [], p = (...a) => { for (let i = 0; i < a.length; i += 2) o.push(String(a[i]), String(a[i + 1])); }, f = (v) => (Math.abs(v) < 5e-7 ? 0 : v).toFixed(6);
  const table = (name, handle, rows) => { p(0, "TABLE", 2, name, 5, handle, 330, 0, 100, "AcDbSymbolTable", 70, rows.length); rows.forEach((r) => r()); p(0, "ENDTAB"); };
  const xs = [], ys = []; items.forEach((i) => { if (i.circle) { const [x, y, r] = i.circle; xs.push(x - r, x + r); ys.push(y - r, y + r); } else i.loop.forEach(([x, y]) => { xs.push(x); ys.push(y); }); });
  const lim = (a, fn) => a.reduce((m, v) => fn(m, v), a[0] || 0);
  p(0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1015", 9, "$INSUNITS", 70, 1, 9, "$MEASUREMENT", 70, 0,
    9, "$EXTMIN", 10, f(lim(xs, Math.min)), 20, f(lim(ys, Math.min)), 30, 0, 9, "$EXTMAX", 10, f(lim(xs, Math.max)), 20, f(lim(ys, Math.max)), 30, 0, 9, "$HANDSEED", 5, "FFFFF", 0, "ENDSEC");
  p(0, "SECTION", 2, "CLASSES", 0, "ENDSEC", 0, "SECTION", 2, "TABLES");
  table("VPORT", "8", []);
  table("LTYPE", "5", ["ByBlock", "ByLayer", "Continuous"].map((n, i) => () => p(0, "LTYPE", 5, ["14", "15", "16"][i], 330, "5", 100, "AcDbSymbolTableRecord", 100, "AcDbLinetypeTableRecord", 2, n, 70, 0, 3, "", 72, 65, 73, 0, 40, 0)));
  table("LAYER", "2", [{ name: "0", color: 7 }, ...layers].map((l) => () => p(0, "LAYER", 5, l.name === "0" ? "10" : id(), 330, "2", 100, "AcDbSymbolTableRecord", 100, "AcDbLayerTableRecord", 2, l.name, 70, 0, 62, l.color, 6, "Continuous", 390, "F")));
  table("STYLE", "3", [() => p(0, "STYLE", 5, "11", 330, "3", 100, "AcDbSymbolTableRecord", 100, "AcDbTextStyleTableRecord", 2, "Standard", 70, 0, 40, 0, 41, 1, 50, 0, 71, 0, 42, 1, 3, "txt", 4, "")]);
  table("VIEW", "6", []); table("UCS", "7", []);
  table("APPID", "9", [() => p(0, "APPID", 5, "12", 330, "9", 100, "AcDbSymbolTableRecord", 100, "AcDbRegAppTableRecord", 2, "ACAD", 70, 0)]);
  p(0, "TABLE", 2, "DIMSTYLE", 5, "A", 330, 0, 100, "AcDbSymbolTable", 70, 0, 100, "AcDbDimStyleTable", 71, 0, 0, "ENDTAB");
  table("BLOCK_RECORD", "1", [["1F", "*Model_Space"], ["1B", "*Paper_Space"]].map(([k, n]) => () => p(0, "BLOCK_RECORD", 5, k, 330, "1", 100, "AcDbSymbolTableRecord", 100, "AcDbBlockTableRecord", 2, n)));
  p(0, "ENDSEC", 0, "SECTION", 2, "BLOCKS");
  [["1F", "20", "21", "*Model_Space"], ["1B", "1C", "1D", "*Paper_Space"]].forEach(([own, a, b, n]) =>
    p(0, "BLOCK", 5, a, 330, own, 100, "AcDbEntity", 8, "0", 100, "AcDbBlockBegin", 2, n, 70, 0, 10, 0, 20, 0, 30, 0, 3, n, 1, "", 0, "ENDBLK", 5, b, 330, own, 100, "AcDbEntity", 8, "0", 100, "AcDbBlockEnd"));
  p(0, "ENDSEC", 0, "SECTION", 2, "ENTITIES");
  items.forEach((i) => {
    if (i.circle) return p(0, "CIRCLE", 5, id(), 330, "1F", 100, "AcDbEntity", 8, i.layer, 100, "AcDbCircle", 10, f(i.circle[0]), 20, f(i.circle[1]), 30, 0, 40, f(i.circle[2]));
    p(0, "LWPOLYLINE", 5, id(), 330, "1F", 100, "AcDbEntity", 8, i.layer, 100, "AcDbPolyline", 90, i.loop.length, 70, 1, 43, 0);
    i.loop.forEach(([x, y]) => p(10, f(x), 20, f(y)));
    return undefined;
  });
  p(0, "ENDSEC", 0, "SECTION", 2, "OBJECTS", 0, "DICTIONARY", 5, "C", 330, 0, 100, "AcDbDictionary", 281, 1, 3, "ACAD_GROUP", 350, "D", 3, "ACAD_PLOTSTYLENAME", 350, "E",
    0, "DICTIONARY", 5, "D", 330, "C", 100, "AcDbDictionary", 281, 1,
    0, "ACDBDICTIONARYWDFLT", 5, "E", 330, "C", 100, "AcDbDictionary", 281, 1, 3, "Normal", 350, "F", 100, "AcDbDictionaryWithDefault", 340, "F",
    0, "ACDBPLACEHOLDER", 5, "F", 330, "E", 0, "ENDSEC", 0, "EOF");
  return o.join("\r\n") + "\r\n";
}

export const SHEET = { n: 6, across: 3, gap: 0.5 };   // the engraving comes in sheets of 6 (3 across, 2 down), 1/2" between patches
/** The three files for a circle patch. ink: outlines from outlines(); top / base: the circles' widths in inches. */
export function patchDxfs(ink, top, base) {
  const pitch = top + SHEET.gap, down = SHEET.n / SHEET.across, items = [];
  const cut = (d) => dxfText([{ name: "CUT", color: 1 }], [{ layer: "CUT", circle: [d / 2, d / 2, d / 2] }]);
  for (let r = 0; r < down; r++) for (let c = 0; c < SHEET.across; c++) {
    const x = top / 2 + c * pitch, y = top / 2 + (down - 1 - r) * pitch;
    items.push({ layer: "JIG_CIRCLE", circle: [x, y, top / 2] });
    ink.forEach((l) => items.push({ layer: "ENGRAVE", loop: l.map(([a, b]) => [a + x, b + y]) }));
  }
  return { base: cut(base), top: cut(top), engraving: dxfText([{ name: "JIG_CIRCLE", color: 1 }, { name: "ENGRAVE", color: 5 }], items) };
}
