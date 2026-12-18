/* Split a logo into its parts for needlepoint: the art, and the text or year under (or beside) it.
   Plain picture math, no AI: the logo's ink is found against its background color, then the white space between
   parts splits it into bands, top to bottom (or left to right when nothing splits that way). Tiny marks along a
   text line's top right (™, ®) are dropped: in stitches they would only be a blob.
   Returns { parts, options }: parts = canvases; options = [{ id, label, logos: [canvas…] }]. */

const MAX = 1400;   // big logos are measured at this size; plenty for 40 to 60 stitch logos

function toCanvas(img) {
  const s = Math.min(1, MAX / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round((img.naturalWidth || img.width) * s)); c.height = Math.max(1, Math.round((img.naturalHeight || img.height) * s));
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c;
}

export function loadImage(file) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => { URL.revokeObjectURL(u); res(im); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error("That picture couldn't be opened.")); };
    im.src = u;
  });
}

// the background: the most common color around the edge (white on most logos); clear pixels are background too
function inkMask(c) {
  const W = c.width, H = c.height, d = c.getContext("2d").getImageData(0, 0, W, H).data;
  const tally = {};
  const edge = (x, y) => { const i = (y * W + x) * 4; if (d[i + 3] < 20) return; const k = `${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`; tally[k] = (tally[k] || 0) + 1; };
  for (let x = 0; x < W; x += 2) { edge(x, 0); edge(x, H - 1); }
  for (let y = 0; y < H; y += 2) { edge(0, y); edge(W - 1, y); }
  const top = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
  const bg = top ? top[0].split(",").map((v) => (+v << 4) + 8) : [255, 255, 255];
  const m = new Uint8Array(W * H);
  for (let p = 0, i = 0; p < W * H; p++, i += 4) {
    if (d[i + 3] < 40) continue;
    const dr = d[i] - bg[0], dg = d[i + 1] - bg[1], db = d[i + 2] - bg[2];
    if (dr * dr + dg * dg + db * db > 55 * 55) m[p] = 1;
  }
  return { m, W, H };
}

// runs of ink along one direction, split by gaps of empty lines. A line counts as empty when it holds only a
// trace of ink (a faint rule, a stray stroke or soft edges crossing it), measured against the busiest line.
function profile(mask, x0, y0, x1, y1, vertical) {
  const { m, W } = mask, len = vertical ? x1 - x0 : y1 - y0;
  const count = new Int32Array(len);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (m[y * W + x]) count[vertical ? x - x0 : y - y0]++;
  return count;
}
function bandsAlong(mask, x0, y0, x1, y1, vertical) {
  const count = profile(mask, x0, y0, x1, y1, vertical), len = count.length, across = vertical ? y1 - y0 : x1 - x0;
  let peak = 0; for (let i = 0; i < len; i++) if (count[i] > peak) peak = count[i];
  const noise = Math.max(1, Math.round(across * 0.003), Math.round(peak * 0.03)), minGap = Math.max(3, Math.round(len * 0.015));
  const out = []; let s = -1, empty = 0;
  for (let i = 0; i <= len; i++) {
    const on = i < len && count[i] > noise;
    if (on) { if (s < 0) s = i; empty = 0; }
    else if (s >= 0) { empty++; if (empty >= minGap || i === len) { out.push([s, i - empty + 1]); s = -1; empty = 0; } }
  }
  return out.map(([a, b]) => (vertical ? [x0 + a, y0, x0 + b, y1] : [x0, y0 + a, x1, y0 + b]));
}

/* No clean gap (the art's swoosh nearly touches the words, say): cut at the thinnest line in the middle of the
   logo, when it is much thinner than the lines around it. */
function valleyCut(mask, box, vertical) {
  const [x0, y0, x1, y1] = box, count = profile(mask, x0, y0, x1, y1, vertical), len = count.length;
  if (len < 20) return null;
  const sm = Array.from(count, (_, i) => { let t = 0, n = 0; for (let k = -2; k <= 2; k++) if (count[i + k] !== undefined) { t += count[i + k]; n++; } return t / n; });
  const sorted = [...sm].filter((v) => v > 0).sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)] || 0;
  let best = -1;
  for (let i = Math.round(len * 0.25); i < Math.round(len * 0.85); i++) if (best < 0 || sm[i] < sm[best]) best = i;
  if (best < 0 || sm[best] > median * 0.18) return null;
  const cut = (vertical ? x0 : y0) + best;
  return vertical ? [[x0, y0, cut, y1], [cut, y0, x1, y1]] : [[x0, y0, x1, cut], [x0, cut, x1, y1]];
}

function inkIn(mask, [x0, y0, x1, y1]) {
  const { m, W } = mask; let n = 0, l = x1, r = x0 - 1, t = y1, b = y0 - 1;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (m[y * W + x]) { n++; if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
  return { n, box: n ? [l, t, r + 1, b + 1] : null };
}

/* ™ / ® on a text line: small pieces sitting high on the far right. Found as connected pieces of ink. */
function smallMarks(mask, [x0, y0, x1, y1]) {
  const { m, W } = mask, w = x1 - x0, h = y1 - y0, seen = new Uint8Array(w * h), marks = [];
  const stack = [];
  for (let sy = 0; sy < h; sy++) for (let sx = 0; sx < w; sx++) {
    if (seen[sy * w + sx] || !m[(sy + y0) * W + sx + x0]) continue;
    let l = sx, r = sx, t = sy, b = sy, n = 0; const px = [];
    stack.push(sy * w + sx); seen[sy * w + sx] = 1;
    while (stack.length) {
      const q = stack.pop(), qx = q % w, qy = (q - qx) / w; n++; px.push(q);
      if (qx < l) l = qx; if (qx > r) r = qx; if (qy < t) t = qy; if (qy > b) b = qy;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = qx + dx, ny = qy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const k = ny * w + nx; if (seen[k] || !m[(ny + y0) * W + nx + x0]) continue;
        seen[k] = 1; stack.push(k);
      }
    }
    if ((b - t + 1) < h * 0.3 && b < h * 0.45 && l > w * 0.8) marks.push(px);
  }
  return marks.map((px) => px.map((q) => { const qx = q % w; return [qx + x0, (q - qx) / w + y0]; }));
}

function cropPart(src, mask, box, clean) {
  let [x0, y0, x1, y1] = box;
  const wipe = clean ? smallMarks(mask, box).flat() : [];
  if (wipe.length) {   // take the marks out of the measuring too, so the crop tightens around the text
    const keep = new Uint8Array(mask.m); wipe.forEach(([x, y]) => { keep[y * mask.W + x] = 0; });
    const got = inkIn({ m: keep, W: mask.W }, box); if (got.box) [x0, y0, x1, y1] = got.box;
  }
  const pad = 4, c = document.createElement("canvas");
  c.width = x1 - x0 + pad * 2; c.height = y1 - y0 + pad * 2;
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, x0, y0, x1 - x0, y1 - y0, pad, pad, x1 - x0, y1 - y0);
  if (wipe.length) {   // each mark's whole box, with a margin, so no soft edge of it is left behind
    g.fillStyle = "#ffffff";
    smallMarks(mask, box).forEach((px) => {
      const xs = px.map((q) => q[0]), ys = px.map((q) => q[1]), m = 4;
      g.fillRect(Math.min(...xs) - x0 + pad - m, Math.min(...ys) - y0 + pad - m, Math.max(...xs) - Math.min(...xs) + 1 + m * 2, Math.max(...ys) - Math.min(...ys) + 1 + m * 2);
    });
  }
  return c;
}

function stackParts(parts, vertical, gap = 16) {
  const c = document.createElement("canvas");
  if (vertical) { c.width = Math.max(...parts.map((p) => p.width)); c.height = parts.reduce((s, p) => s + p.height, 0) + gap * (parts.length - 1); }
  else { c.height = Math.max(...parts.map((p) => p.height)); c.width = parts.reduce((s, p) => s + p.width, 0) + gap * (parts.length - 1); }
  const g = c.getContext("2d"); g.fillStyle = "#ffffff"; g.fillRect(0, 0, c.width, c.height);
  let at = 0;
  parts.forEach((p) => {
    if (vertical) { g.drawImage(p, Math.round((c.width - p.width) / 2), at); at += p.height + gap; }
    else { g.drawImage(p, at, Math.round((c.height - p.height) / 2)); at += p.width + gap; }
  });
  return c;
}

export async function splitLogo(file) {
  const img = await loadImage(file), src = toCanvas(img), mask = inkMask(src);
  const all = inkIn(mask, [0, 0, mask.W, mask.H]).box || [0, 0, mask.W, mask.H];
  let vertical = false, bands = bandsAlong(mask, ...all, false);
  if (bands.length < 2) { const cols = bandsAlong(mask, ...all, true); if (cols.length >= 2) { bands = cols; vertical = true; } }
  if (bands.length < 2) { const v = valleyCut(mask, all, false); if (v) bands = v; }
  // each band tightened to its ink; specks (under 1% of the ink) left out
  const total = inkIn(mask, [0, 0, mask.W, mask.H]).n || 1;
  // specks and hairlines (a faint rule under the logo, say) are left out: under 1% of the ink, or a sliver
  // under 3% of the logo's height holding under 10% of the ink
  const tall = all[3] - all[1], wide = all[2] - all[0];
  let found = bands.map((b) => ({ b, ...inkIn(mask, b) })).filter((x) => x.box && x.n > total * 0.01
    && !((vertical ? x.box[2] - x.box[0] < wide * 0.03 : x.box[3] - x.box[1] < tall * 0.03) && x.n < total * 0.1));
  if (found.length < 2) return { parts: [], options: [] };
  // the art is the band with the most ink; the rest are text or a year
  const artI = found.reduce((best, x, i) => (x.n > found[best].n ? i : best), 0);
  const parts = found.map((x, i) => cropPart(src, mask, x.box, i !== artI));
  const art = parts[artI], texts = parts.filter((_, i) => i !== artI);
  const textN = found.filter((_, i) => i !== artI).map((x) => x.n);
  const textAll = texts.length > 1 ? stackParts(texts, true) : texts[0];
  const mainText = texts[textN.indexOf(Math.max(...textN))];
  const options = [{ id: "art-text", label: texts.length > 1 ? "Art + all the text" : "Art + text", logos: [art, textAll] }];
  if (texts.length > 1) options.push({ id: "art-main", label: "Art + main text", logos: [art, mainText] });
  if (texts.length === 2) options.push({ id: "art-lines", label: "Art + each line", logos: [art, ...texts] });
  options.push({ id: "art", label: "Art only", logos: [art] });
  options.push({ id: "text", label: "Text only", logos: [textAll] });
  return { parts, options };
}

export const canvasFile = (c, name) => new Promise((res) => c.toBlob((b) => res(new File([b], name, { type: "image/png" })), "image/png"));
