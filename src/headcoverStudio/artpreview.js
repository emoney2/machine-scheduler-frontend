/* Custom art previews made right here on the device, so a custom design shows up at once while the full file
   goes up to Drive in the background. PNG / JPG are decoded at preview size; a PSD's saved composite image is
   read straight from the file (every k-th pixel, so even a huge PSD stays light on memory). PDFs and unusual
   PSDs (16-bit, Lab...) return null and wait for the server's preview. */

export const ART_PREVIEW_SIDE = 2400;

function canvasOf(w, h) { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }

async function imagePreview(file, side) {
  const bm = await createImageBitmap(file);
  const k = Math.min(1, side / Math.max(bm.width, bm.height)), c = canvasOf(Math.max(1, Math.round(bm.width * k)), Math.max(1, Math.round(bm.height * k)));
  const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(bm, 0, 0, c.width, c.height); if (bm.close) bm.close();
  return { canvas: c, w: bm.width, h: bm.height };
}

// PackBits: one row of a channel
function unpackRow(src, at, n, out) {
  let i = at, o = 0; const end = at + n;
  while (i < end && o < out.length) {
    const b = src[i++];
    if (b < 128) { const len = b + 1; out.set(src.subarray(i, i + len), o); o += len; i += len; }
    else if (b > 128) { const len = 257 - b, v = src[i++]; out.fill(v, o, o + len); o += len; }
  }
}

async function psdPreview(file, side) {
  const buf = await file.arrayBuffer(), v = new DataView(buf), bytes = new Uint8Array(buf);
  if (v.getUint32(0) !== 0x38425053) return null;   // "8BPS"
  const ver = v.getUint16(4), ch = v.getUint16(12), H = v.getUint32(14), W = v.getUint32(18), depth = v.getUint16(22), mode = v.getUint16(24);
  const nc = mode === 3 ? 3 : mode === 4 ? 4 : mode === 1 ? 1 : 0;   // RGB, CMYK, greyscale
  if (depth !== 8 || !nc || ch < nc) return null;
  let o = 26;
  o += 4 + v.getUint32(o);   // colour mode data
  o += 4 + v.getUint32(o);   // image resources
  if (ver === 2) o += 8 + v.getUint32(o) * 2 ** 32 + v.getUint32(o + 4); else o += 4 + v.getUint32(o);   // layers: skipped, untouched
  const comp = v.getUint16(o); o += 2;
  const k = Math.max(1, Math.ceil(Math.max(W, H) / side)), w = Math.ceil(W / k), h = Math.ceil(H / k);
  const planes = Array.from({ length: nc }, () => new Uint8Array(w * h)), row = new Uint8Array(W);
  const take = (c, y) => { const p = planes[c], r0 = (y / k) * w; for (let x = 0, j = 0; x < W; x += k, j++) p[r0 + j] = row[x]; };
  if (comp === 1) {   // RLE: a table of row byte counts, then the rows
    const cw = ver === 2 ? 4 : 2, counts = o; let at = o + ch * H * cw;
    for (let c = 0; c < nc; c++) for (let y = 0; y < H; y++) {
      const n = cw === 2 ? v.getUint16(counts + (c * H + y) * 2) : v.getUint32(counts + (c * H + y) * 4);
      if (y % k === 0) { unpackRow(bytes, at, n, row); take(c, y); }
      at += n;
    }
  } else if (comp === 0) {
    for (let c = 0; c < nc; c++) for (let y = 0; y < H; y += k) { row.set(bytes.subarray(o + (c * H + y) * W, o + (c * H + y + 1) * W)); take(c, y); }
  } else return null;
  const c = canvasOf(w, h), x = c.getContext("2d"), id = x.createImageData(w, h), d = id.data;
  for (let i = 0; i < w * h; i++) {
    let r, g, b;
    if (nc === 3) { r = planes[0][i]; g = planes[1][i]; b = planes[2][i]; }
    else if (nc === 1) { r = g = b = planes[0][i]; }
    else { const K = planes[3][i] / 255; r = planes[0][i] * K; g = planes[1][i] * K; b = planes[2][i] * K; }   // PSD CMYK is stored inverted (255 = no ink)
    d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255;
  }
  x.putImageData(id, 0, 0);
  return { canvas: c, w: W, h: H };
}

/** { canvas, w, h } (w/h = the full art size) or null when only the server can read it. */
export async function artPreview(file, side = ART_PREVIEW_SIDE) {
  try {
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const isPng = head[0] === 0x89 && head[1] === 0x50, isJpg = head[0] === 0xff && head[1] === 0xd8, isPsd = head[0] === 0x38 && head[1] === 0x42 && head[2] === 0x50 && head[3] === 0x53;
    if (isPng || isJpg) return await imagePreview(file, side);
    if (isPsd) return await psdPreview(file, side);
  } catch { /* fall back to the server */ }
  return null;
}

/** The product named in a file name ("Hole7_Fairway.psd" -> Fairway), or null. */
export function productFromName(name, products) {
  const n = String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ");
  const rules = [[/barr?ell?.*(fairway|\bfw\b)|(fairway|\bfw\b).*barr?ell?/, "Barrel Fairway"], [/barr?ell?/, "Barrel"], [/key ?fob|keyfob/, "Needlepoint Key Fob"], [/belt/, "Needlepoint Belt"], [/center ?shaft|centershaft|cs ?mallet|csm\b|\bcs\b/, "Center Shaft Mallet"], [/\bdf ?3\b|df3/, "DF3 Mallet"], [/mid ?mallet|midmallet/, "Mid Mallet"],
    [/mallet/, "Mallet"], [/blade|putter/, "Blade"], [/driver/, "Driver"], [/fairway|\bfw\b|wood/, "Fairway"], [/hybrid|\bhy\b/, "Hybrid"],
    [/alignment|align/, "Alignment Stick Cover"], [/zipper/, "Zipper Pouch"], [/valuables/, "Valuables Pouch"], [/range ?finder|rangefinder/, "Range Finder Case"], [/wine/, "Wine Tote"]];
  for (const [re, p] of rules) if (re.test(n) && (!products || products.includes(p))) return p;
  return null;
}

/* Before a PSD goes up: keep only what the server reads (the saved composite image), drop the layers.
   Lossless (the composite bytes are copied as they are) and usually 5-9x smaller, so the upload is that much faster.
   Anything else, or a PSD this can't follow, goes up untouched. */
export async function slimForUpload(file) {
  try {
    if (!file || !/\.psd$/i.test(file.name || "") || file.size < 4 * 1024 * 1024) return file;
    const head = new DataView(await file.slice(0, 26).arrayBuffer());
    if (head.getUint32(0) !== 0x38425053 || head.getUint16(4) !== 1) return file;   // "8BPS", PSD (not PSB)
    const u32 = async (at) => new DataView(await file.slice(at, at + 4).arrayBuffer()).getUint32(0);
    const o2 = 26 + 4 + (await u32(26));     // after colour mode data
    const o3 = o2 + 4 + (await u32(o2));     // after image resources: the layer section starts here
    const o4 = o3 + 4 + (await u32(o3));     // the composite image
    if (o4 >= file.size || o4 <= o3) return file;
    const blob = new Blob([file.slice(0, o3), new Uint8Array(4), file.slice(o4)], { type: "image/vnd.adobe.photoshop" });
    return new File([blob], file.name, { type: "image/vnd.adobe.photoshop" });
  } catch (e) { return file; }
}
