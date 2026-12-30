import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { API_ROOT } from "./apiRoot";
import {
  loadStudioData, createStudio, ensureTiles, slug, downloadCanvas, canvasToBlob, hexToRgb, PATTERN_DEFAULT, COLORBLOCK_DEFAULT, PERF_DEFAULT, PLATE_DEFAULT, PATCH_LINE, roleLine, roleAllowsPatchLeather, PAINT_DEFAULT, CAMOTEXT_DEFAULT, SCATTER_DEFAULT, PATCH_DEFAULT, burnColor, drawVerOf, DIAGONAL_DEFAULT, ZIGZAG_DEFAULT, patchLines, camoWord, camoLines, camoTextFits, CAMO_LINE_MAX, NUMBER_DEFAULTS, NUMBER_FONTS, QUILT_PATTERNS, OIL_DEFAULT, pngWithDpi, downloadBlob, productLabel, specLabel, isFairwayBarrel,
} from "./headcoverStudio/engine";
import { studioDataBase, picturesVersion } from "./headcoverStudio/dataBase";
import { howItsMade, drawHowMade } from "./headcoverStudio/howmade";
import { artPreview, productFromName, slimForUpload } from "./headcoverStudio/artpreview";
import { crumb, startCrashLog } from "./headcoverStudio/crashlog";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { NAV_LINKS } from "./navLinks";
import { matchInventory } from "./headcoverStudio/inventory";
import { startTvMirror } from "./headcoverStudio/tvMirror";
import { readArtTags, matchArtMaterials, matchArtFur, fileMaterials } from "./headcoverStudio/artMaterials";
import { saveSession, getSession, deleteSession, listSessions, newId, packSpec, unpackSpec, thumbOf } from "./headcoverStudio/sessions";
import { pushDraft, markPushed, fetchDraft, deleteDraft, fetchCloudLists, mergeSessions, jsonToRecord } from "./headcoverStudio/cloudSessions";
import { putJob, deleteJob, listJobs, shareToken as shareToken_, isOffline } from "./headcoverStudio/outbox";
import { qrSvg } from "./headcoverStudio/qrcode";
import NeedlepointAiModal, { NP_LAYER_CLIPBOARD } from "./headcoverStudio/NeedlepointAiModal";
import NeedlepointLibraryModal from "./headcoverStudio/NeedlepointLibraryModal";
import SaveLine, { saveRows } from "./headcoverStudio/SaveLine";
import DesignMemo from "./headcoverStudio/DesignMemo";
import NpLoading from "./headcoverStudio/NpLoading";
import { openNpKit, buildNpDesign, NP_AUTO_BACKGROUNDS, NP_ALT_BACKGROUNDS, NP_CAMOS, npBackgrounds, npAutoColors, npTurnRight, NP_FOB, NP_WRAP, npInfo, npRemake, NP_COMBOS } from "./headcoverStudio/npAuto";
import { useMyDmcChart } from "./headcoverStudio/NumberThreads";
import NpColorPick, { ThreadPickSheet } from "./headcoverStudio/NpColorPick";
import EngraveEditor from "./headcoverStudio/EngraveEditor";
import { hasEdits } from "./headcoverStudio/engrave";
import { drawWithCloseup } from "./headcoverStudio/patchCloseup";
import { splitLogo, canvasFile } from "./headcoverStudio/splitLogo";
import DmcChartModal from "./headcoverStudio/DmcChartModal";
import NeedlepointLogoEditor, { toHeadcoverGrid, stitchedPng, chartPng } from "./headcoverStudio/NeedlepointLogoEditor";
import "./HeadcoverStudio.css";
import { isEpsBlob, epsToPdf } from "./epsToPdf";

// Studio data (swatches, design templates, 3D proofs) is served as static files from
// public/headcover-studio/ (built by backend/headcover_tools). Rendering is all in the browser.
const DEFAULT_FUR = "Light Grey";

// Solid materials show as their colour; patterned ones show their tile.
const tileBg = (m) =>
  m ? (m.tileUrl && !m.solid ? { backgroundImage: `url("${m.chipUrl || m.tileUrl}")`, backgroundColor: m.hex } : { background: m.hex }) : {};

/** Mounts an existing <canvas> element (rendered by the engine) into the React tree. */
// Low-memory devices (Fire tablets, phones): only the designs on screen keep their full-size pictures in memory.
// The rest are parked as compressed files (the proof as the same JPEG the PDF uses, the flat as a high-quality JPEG) and unpacked
// again when they come on screen or go into a save, so a big session doesn't run the browser out of memory.
const LOWMEM = typeof navigator !== "undefined" && (/Silk|; KF[A-Z]{2,}|Android|Mobile/i.test(navigator.userAgent || "") || (navigator.deviceMemory > 0 && navigator.deviceMemory <= 4));
const PARKED = new Map();   // design uid -> { proof: Blob, flat: Blob | null }
const blobOf = (c, type, q) => new Promise((r) => c.toBlob(r, type, q));
async function canvasFromBlob(b) {
  if (!b) return null;
  const im = await createImageBitmap(b), c = document.createElement("canvas");
  c.width = im.width; c.height = im.height; c.getContext("2d").drawImage(im, 0, 0); if (im.close) im.close();
  return c;
}
// The Studio product an order line is ("Quilted Driver Front" -> Driver, "Center Shafted Mallet" -> Center Shaft Mallet).
const studioProductFor = (raw, products) => {
  let n = String(raw || "").toLowerCase().replace(/^(ow&co\.?|mackmade)\s+/, "").replace(/\b(quilted|full|front|back)\b/g, " ")
    .replace(/barrell?/g, "").replace(/center shafted/g, "center shaft").replace(/long neck blade/g, "blade")
    .replace(/(round|standard|mezz) mallet/g, "mallet").replace(/mini driver/g, "driver").replace(/\s+/g, " ").trim();
  const byLen = [...products].sort((a, b) => b.length - a.length);
  return byLen.find((p) => p.toLowerCase() === n) || byLen.find((p) => n.includes(p.toLowerCase())) || null;
};

// Products a club can tap in the Client Portal to see a design on (headcovers; the sent product is always included).
const PORTAL_PRODUCTS = ["Driver", "Fairway", "Hybrid", "Blade", "Mallet", "Mid Mallet", "Center Shaft Mallet", "DF3 Mallet"];
// every product the portal can show, in the order clubs see them
// a hidden copy of the Studio, opened by the Studio itself, redrawing one sent design's portal pictures
const BG_REDRAW = typeof window !== "undefined" && window.parent !== window && new URLSearchParams(window.location.search).get("bg") === "1";
const SMALL_DEVICE = typeof navigator !== "undefined" && (/Silk|; KF[A-Z]{2,}|Android|Mobile/i.test(navigator.userAgent || "") || (navigator.deviceMemory > 0 && navigator.deviceMemory <= 4));
const PORTAL_ORDER = [...PORTAL_PRODUCTS, "Barrel", "Barrel Fairway", "Alignment Stick Cover", "Zipper Pouch", "Valuables Pouch", "Range Finder Case", "Wine Tote", "Scorecard Holder", "Yardage Book Holder"];
// design letters: A..Z, AA, AB... A letter is never handed out twice in a session (one the club dropped keeps its
// "Not for us" answer in their portal, so a new design reusing it would show up as already turned down)
const letterAt = (i) => (i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));
const letterIdx = (L) => { const t = String(L || "").toUpperCase(); if (/^[A-Z]$/.test(t)) return t.charCodeAt(0) - 65; if (/^[A-Z]{2}$/.test(t)) return (t.charCodeAt(0) - 64) * 26 + (t.charCodeAt(1) - 65); return -1; };
const topLetterOf = (letters, top) => Math.max(top == null ? -1 : top, ...[...letters].map(letterIdx), -1);
const drawn = (d) => !!(d && (d.canvas || d.parked));   // rendered (on screen or parked)
// the design with its full-size pictures, unpacking them if parked (the copy is only for this one use)
async function unparked(d) {
  if (!d || d.canvas || !d.parked) return d;
  const P = PARKED.get(d.uid); if (!P) return d;
  return { ...d, canvas: await canvasFromBlob(P.proof), flat: await canvasFromBlob(P.flat) };
}

function CanvasView({ canvas, onClick, className }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !canvas) return undefined;
    el.innerHTML = "";
    el.appendChild(canvas);
    return () => { if (canvas.parentNode === el) el.removeChild(canvas); };
  }, [canvas]);
  return <div ref={ref} className={className} onClick={onClick} />;
}

/** The big carousel picture. The renders are 1536 px wide and tablets show them at a third of that or less; letting the
 *  browser shrink a canvas that far (Android/Silk does it in one cheap pass) leaves the picture soft and fuzzy. So the
 *  picture is drawn into a canvas exactly the size of its box in real screen pixels, shrunk in halving steps with high
 *  quality smoothing, then given a light sharpen. Redrawn when the box changes size (rotate, full screen). */
function sharpCopy(src, W, H) {
  let cur = src, cw = src.width, ch = src.height;
  while (cw / 2 >= W && ch / 2 >= H) {   // halve until one step away
    const n = document.createElement("canvas"); n.width = Math.round(cw / 2); n.height = Math.round(ch / 2);
    const g = n.getContext("2d"); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high"; g.drawImage(cur, 0, 0, n.width, n.height);
    if (cur !== src) cur.width = cur.height = 0;
    cur = n; cw = n.width; ch = n.height;
  }
  const out = document.createElement("canvas"); out.width = W; out.height = H;
  const x = out.getContext("2d"); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high"; x.drawImage(cur, 0, 0, W, H);
  if (cur !== src) cur.width = cur.height = 0;
  if (W < src.width * 0.9) {   // shrunk: unsharp mask (radius 1, amount 0.45) to bring back stitch and grain detail
    try {
      const im = x.getImageData(0, 0, W, H), d = im.data, o = new Uint8ClampedArray(d), k = 0.45, row = W * 4;
      for (let yy = 1; yy < H - 1; yy++) for (let xx = 1; xx < W - 1; xx++) {
        const i = yy * row + xx * 4;
        for (let c = 0; c < 3; c++) {
          const b = (o[i - 4 + c] + o[i + 4 + c] + o[i - row + c] + o[i + row + c] + o[i + c] * 4) / 8;
          d[i + c] = o[i + c] + (o[i + c] - b) * k;
        }
      }
      x.putImageData(im, 0, 0);
    } catch (e) { /* keep the plain shrink */ }
  }
  return out;
}
const CLOSE_PX = 700;   // the circle patch close-up's own size, before it's fitted beside the rendering
function StageView({ canvas, className, closeup }) {
  const ref = useRef(null);
  const patch = !!closeup, closeRef = useRef(null), redraw = useRef(null);
  useEffect(() => {   // Circle Patch: the engraving up close, added beside the cover once it's drawn (its place is kept from the start)
    let gone = false; closeRef.current = null;
    if (!patch || !canvas) return undefined;
    const t = setTimeout(() => { closeup().then((c) => { if (!gone && c) { closeRef.current = c; if (redraw.current) redraw.current(); } }).catch(() => {}); }, 60);
    return () => { gone = true; clearTimeout(t); };
  }, [canvas, patch]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !canvas || !canvas.width) return undefined;
    let shown = null, last = "", raf = 0;
    const draw = () => {
      const bw = el.clientWidth, bh = el.clientHeight;
      if (!bw || !bh) return;
      const dpr = Math.min(3, window.devicePixelRatio || 1), k = Math.min(bw / canvas.width, bh / canvas.height, 1);
      const cssW = Math.round(canvas.width * k), cssH = Math.round(canvas.height * k);
      const W = Math.min(canvas.width, Math.round(cssW * dpr)), H = Math.min(canvas.height, Math.round(cssH * dpr)), key = `${W}x${H}` + (patch ? `|${bw}x${bh}|${closeRef.current ? 1 : 0}` : "");
      if (key === last) return;
      last = key;
      const c = W >= canvas.width ? null : sharpCopy(canvas, W, H);
      let node = c || canvas;
      if (patch) {   // the whole box, so the cover can slide over and the close-up sit beside it
        const full = document.createElement("canvas"), r = W / cssW; full.width = Math.round(bw * r); full.height = Math.round(bh * r);
        drawWithCloseup(full.getContext("2d"), canvas, { boxW: full.width, boxH: full.height, x: (full.width - W) / 2, y: (full.height - H) / 2, w: W, h: H }, closeRef.current, c);
        if (c) c.width = c.height = 0;
        node = full; node.style.width = bw + "px"; node.style.height = bh + "px";
      } else { node.style.width = cssW + "px"; node.style.height = cssH + "px"; }
      if (shown && shown !== node) { if (shown.parentNode === el) el.removeChild(shown); if (shown !== canvas) shown.width = shown.height = 0; }
      if (node.parentNode !== el) el.appendChild(node);
      shown = node;
    };
    draw(); redraw.current = draw;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); }) : null;
    if (ro) ro.observe(el);
    return () => {
      redraw.current = null;
      if (ro) ro.disconnect(); cancelAnimationFrame(raf);
      if (shown && shown.parentNode === el) el.removeChild(shown);
      if (shown && shown !== canvas) shown.width = shown.height = 0;
      canvas.style.width = canvas.style.height = "";
    };
  }, [canvas, patch]);
  return <div ref={ref} className={className} />;
}

/** Copies a canvas so the same image can be shown in two places (e.g. card + lightbox). */
function copyCanvas(src) {
  const c = document.createElement("canvas");
  c.width = src.width; c.height = src.height;
  c.getContext("2d").drawImage(src, 0, 0);
  return c;
}

/** The logo's own colours as chips; tap one, then pick its new colour (quick picks or any colour). */
function LogoColors({ palette, map, picks, onChange, extra }) {
  const [open, setOpen] = useState(null);
  const toOf = (hex) => (map.find((m) => m.from === hex) || {}).to;
  const set = (from, to) => {
    const rest = map.filter((m) => m.from !== from);
    onChange(to && to.toLowerCase() !== from.toLowerCase() ? [...rest, { from, to }] : rest);
  };
  return (
    <div className="logocols">
      <div className="lcrow">
        {palette.map((c) => {
          const to = toOf(c.hex);
          return (
            <button key={c.hex} className={"lc" + (open === c.hex ? " on" : "")} onClick={() => setOpen(open === c.hex ? null : c.hex)}
              title={`${Math.round(c.share * 100)}% of the logo · tap to change`}>
              <span className="dot" style={{ background: c.hex }} />{to && <>→<span className="dot" style={{ background: to }} /></>}
            </button>
          );
        })}
        {extra}
        {map.length > 0 && <button className="ghost lcreset" onClick={() => { onChange([]); setOpen(null); }}>Reset colours</button>}
      </div>
      {open && (
        <div className="lcpick">
          {picks.map((m, i) => <span key={(m.id || m.hex) + i} className="dot" title={m.name || m.hex} style={{ background: m.hex }} onClick={() => set(open, m.hex)} />)}
          <label className="anyc" title="Any colour"><input type="color" value={toOf(open) || open} onChange={(e) => set(open, e.target.value)} /> Any</label>
          <button className="ghost" onClick={() => set(open, null)}>Original</button>
        </div>
      )}
    </div>
  );
}

let UID = 0;
const uid = () => `d${++UID}`;
// course photos can come in huge (one Promontory photo was 190 MB), which made the saved session too big for Drive:
// anything over 3 MB becomes a 5000 px JPEG, still well past 300 dpi on any cover
async function shrinkPhoto(b) {
  if (!b || b.size < 3 * 1024 * 1024) return b;
  try {
    const im = await createImageBitmap(b), k = Math.min(1, 5000 / Math.max(im.width, im.height));
    const c = document.createElement("canvas"); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
    c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
    return (await new Promise((r) => c.toBlob(r, "image/jpeg", 0.88))) || b;
  } catch { return b; }
}
// custom art designs: where the art is in its life
const ART_STATUS = { sketch: "Sketch", progress: "Art in progress", final: "Final art" };
const loadImage = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("That picture couldn't be opened.")); im.src = src; });
// everything a design's picture depends on (a product's own change shows up here; the flat/3D page toggle doesn't)
const specSig = (sp) => {
  const skip = (k, v) => (k === "pageView" ? undefined : v && typeof v === "object" && (v instanceof Blob || (typeof HTMLCanvasElement !== "undefined" && v instanceof HTMLCanvasElement)
    || (typeof ImageBitmap !== "undefined" && v instanceof ImageBitmap) || (typeof HTMLImageElement !== "undefined" && v instanceof HTMLImageElement)) ? undefined : v);
  try { return JSON.stringify(packSpec(sp), skip); } catch (e) { return ""; }
};
const specKey = (sp) => `${sp.tpl}|${sp.kind}|${(sp.quilt && sp.quilt.pattern) || sp.numberSlot || ""}|${sp.roles.map((r) => r.mat && r.mat.id).join(",")}`;
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now"; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  return new Date(t).toLocaleDateString();
};

/* A needlepoint belt or key fob, shown so a customer can see it on a tablet: the proof page's white space and
   heading are cut away, the whole belt (or key fob) fills the width, and under a belt a close-up of the strap shows
   the logo and pattern big. The parts are found on the proof itself (its wide strips of ink). */
const npCrops = new WeakMap();
function npFindParts(canvas) {
  if (npCrops.has(canvas)) return npCrops.get(canvas);
  let out = null;
  try {
    const k = Math.min(1, 700 / canvas.width), w = Math.max(1, Math.round(canvas.width * k)), h = Math.max(1, Math.round(canvas.height * k));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true }); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(canvas, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, bg = [d[0], d[1], d[2]];   // the page's own color, from its corner
    const ink = (x, y) => { const i = (y * w + x) * 4; return Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 45; };
    const rows = [];
    for (let y = 0; y < h; y++) { let l = -1, r = -1, n = 0; for (let x = 0; x < w; x++) if (ink(x, y)) { n++; if (l < 0) l = x; r = x; } rows.push({ n, l, r }); }
    const bands = []; let b = null;
    rows.forEach((rw, y) => {
      if (rw.n > 2) { if (!b) b = { y0: y, y1: y, l: rw.l, r: rw.r, n: 0, most: 0 }; b.y1 = y; b.l = Math.min(b.l, rw.l); b.r = Math.max(b.r, rw.r); b.n += rw.n; b.most = Math.max(b.most, rw.n); }
      else if (b) { bands.push(b); b = null; }
    });
    if (b) bands.push(b);
    // the product itself: solid strips more than a third of the page wide, or tall shapes (a key fob). The heading
    // (a title on one side, a logo on the other) is wide but mostly empty, so it is left out.
    const parts = bands.filter((x) => x.most > w * 0.33 || ((x.y1 - x.y0) > h * 0.25 && x.n / ((x.y1 - x.y0 + 1) * (x.r - x.l + 1)) > 0.2));
    if (parts.length) {
      const pad = 4, sc = 1 / k, box = (x) => ({ x: Math.max(0, (x.l - pad) * sc), y: Math.max(0, (x.y0 - pad) * sc), w: (x.r - x.l + pad * 2) * sc, h: (x.y1 - x.y0 + pad * 2) * sc });
      const all = { l: Math.min(...parts.map((x) => x.l)), r: Math.max(...parts.map((x) => x.r)), y0: Math.min(...parts.map((x) => x.y0)), y1: Math.max(...parts.map((x) => x.y1)) };
      const whole = box(all);
      // a belt (long and thin): a close-up of the first strap, from a quarter of the way along, about a quarter long
      const first = parts[0], fw = first.r - first.l, fh = first.y1 - first.y0;
      const belt = fw / Math.max(1, fh) > 6;
      const close = belt ? box({ l: first.l + fw * 0.28, r: first.l + fw * 0.28 + Math.max(fh * 6, fw * 0.25), y0: first.y0, y1: first.y1 }) : null;
      out = { whole, close };
    }
  } catch (e) { out = null; }
  npCrops.set(canvas, out);
  return out;
}
function CropView({ canvas, box, className }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current; if (!el || !canvas || !box) return undefined;
    const c = document.createElement("canvas"); el.innerHTML = ""; el.appendChild(c);
    const draw = () => {
      const bw = el.clientWidth, bh = el.clientHeight; if (!bw || !bh) return;
      const kk = Math.min(bw / box.w, bh / box.h), dpr = Math.min(3, window.devicePixelRatio || 1);
      const cw = Math.round(box.w * kk), ch = Math.round(box.h * kk);
      c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr); c.style.width = cw + "px"; c.style.height = ch + "px";
      const g = c.getContext("2d"); g.imageSmoothingQuality = "high";
      g.drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height);
    };
    draw();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => draw()) : null;
    if (ro) ro.observe(el);
    return () => { if (ro) ro.disconnect(); c.width = c.height = 0; };
  }, [canvas, box]);
  return <div ref={ref} className={className} />;
}
/* A saved needlepoint logo split into its parts right on the stitches: empty rows between the art and the text (or
   empty columns, when they sit side by side) separate them. The part with the most stitches is the art. */
function splitStitches({ cells, palette }) {
  const H = cells.length, W = cells[0].length;
  const runs = (len, has, gap) => {
    const out = []; let last = -1;
    for (let i = 0; i < len; i++) if (has(i)) { if (out.length && i - last <= gap) out[out.length - 1][1] = i + 1; else out.push([i, i + 1]); last = i; }
    return out;
  };
  let parts = runs(H, (y) => cells[y].some((v) => v >= 0), 1).map(([a, b]) => cells.slice(a, b));
  if (parts.length < 2) parts = runs(W, (x) => cells.some((r) => r[x] >= 0), 3).map(([a, b]) => cells.map((r) => r.slice(a, b)));   // letters sit closer than this
  if (parts.length < 2) return [];
  const count = (g) => g.reduce((n, r) => n + r.filter((v) => v >= 0).length, 0);
  const tidy = (g) => {   // trimmed to its stitches, with only the threads it uses
    const on = (r) => r.some((v) => v >= 0), a = g.findIndex(on), b = g.length - [...g].reverse().findIndex(on);
    const xs = g.flatMap((r) => r.map((v, x) => (v >= 0 ? x : -1))).filter((x) => x >= 0), x0 = Math.min(...xs), x1 = Math.max(...xs) + 1;
    const out = g.slice(a, b).map((r) => r.slice(x0, x1)), used = [...new Set(out.flat().filter((v) => v >= 0))].sort((m, n) => m - n);
    return { cells: out.map((r) => r.map((v) => (v < 0 ? -1 : used.indexOf(v)))), palette: used.map((v) => palette[v]) };
  };
  parts = parts.map(tidy);
  const art = parts.reduce((m, g) => (count(g.cells) > count(m.cells) ? g : m)), texts = parts.filter((g) => g !== art).sort((a, b) => count(b.cells) - count(a.cells));
  const opts = [];
  if (texts.length === 1) opts.push({ id: "art-text", label: "Art + text", grids: [art, texts[0]] });
  else {
    if (texts.length === 2) opts.push({ id: "art-lines", label: "Art + each part", grids: [art, ...texts] });
    opts.push({ id: "art-main", label: "Art + main text", grids: [art, texts[0]] });
  }
  return [...opts, { id: "art", label: "Art only", grids: [art] }, { id: "text", label: texts.length > 1 ? "Main text only" : "Text only", grids: [texts[0]] }];
}
/* a needlepoint logo as a little stitch picture */
function NpLogoPic({ logo }) {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    c.width = Math.max(1, ...logo.cells.map((r) => r.length)); c.height = logo.cells.length;
    const x = c.getContext("2d");
    logo.cells.forEach((r, ry) => r.forEach((v, rx) => { if (v >= 0 && logo.palette[v]) { x.fillStyle = logo.palette[v].hex; x.fillRect(rx, ry, 1, 1); } }));
  }, [logo]);
  return <canvas ref={ref} className="nplogopic" />;
}
function NpStage({ canvas, art }) {
  const src = art || canvas, parts = src ? npFindParts(src) : null;
  if (!parts) return <StageView canvas={canvas} className="stage" />;
  return (
    <div className={"stage npstage" + (parts.close ? "" : " fob")}>
      <CropView canvas={src} box={parts.whole} className="npstage-whole" />
      {parts.close && <CropView canvas={src} box={parts.close} className="npstage-close" />}
    </div>
  );
}

/** Swipe-through of the session's designs, one per page. */
function Carousel({ designs, idx, setIdx, flat, children, artOf, closeOf }) {
  const [dx, setDx] = useState(0);
  const drag = useRef(null);
  const n = designs.length;
  const go = (i) => setIdx(Math.max(0, Math.min(n - 1, i)));
  const down = (e) => { if (e.button !== 0 && e.pointerType === "mouse") return; drag.current = { x: e.clientX, w: e.currentTarget.clientWidth }; e.currentTarget.setPointerCapture?.(e.pointerId); };
  const move = (e) => { if (drag.current) setDx(e.clientX - drag.current.x); };
  const up = () => {
    if (!drag.current) return;
    const w = drag.current.w; drag.current = null;
    if (dx < -w * 0.15) go(idx + 1); else if (dx > w * 0.15) go(idx - 1);
    setDx(0);
  };
  return (
    <div className="car">
      <button className="nav prev" disabled={idx <= 0} onClick={() => go(idx - 1)} aria-label="Previous">‹</button>
      <div className="viewport" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div className="track" style={{ transform: `translateX(calc(${-idx * 100}% + ${dx}px))`, transition: dx ? "none" : "transform .28s ease" }}>
          {designs.map((d, i) => (
            <div key={d.uid} className="slide">
              {Math.abs(i - idx) <= 1 && (d.canvas
                ? (d.spec && d.spec.custom && d.spec.custom.np
                  ? <NpStage canvas={d.canvas} art={artOf ? artOf(d) : null} />
                  : <StageView canvas={flat && d.flat ? d.flat : d.canvas} className="stage" closeup={closeOf && !flat && d.spec && d.spec.kind === "patch" ? () => closeOf(d) : undefined} />)
                : <div className="stage pending">{d.parked ? "" : "Rendering…"}</div>)}
            </div>
          ))}
        </div>
        {children}
      </div>
      <button className="nav next" disabled={idx >= n - 1} onClick={() => go(idx + 1)} aria-label="Next">›</button>
    </div>
  );
}

// the picture on a Designs card (fetched with the signed-in API, then shown)
function DesignThumb({ number }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let u = null, live = true;
    axios.get(`${API_ROOT}/headcover-studio/studio-session/${number}/thumb`, { responseType: "blob", withCredentials: true })
      .then((r) => { if (live && r.data && r.data.size) { u = URL.createObjectURL(r.data); setUrl(u); } }).catch(() => {});
    return () => { live = false; if (u) URL.revokeObjectURL(u); };
  }, [number]);
  return <div className="dl-th" style={url ? { backgroundImage: `url(${url})` } : {}} />;
}

// the picture on a Sessions card made on another device (a draft, or a saved design number)
function CloudThumb({ item }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let u = null, live = true;
    const path = item.kind === "saved" ? `studio-session/${item.designNo}/thumb` : `draft/${encodeURIComponent(item.id)}/thumb`;
    axios.get(`${API_ROOT}/headcover-studio/${path}`, { responseType: "blob", withCredentials: true })
      .then((r) => { if (live && r.data && r.data.size) { u = URL.createObjectURL(r.data); setUrl(u); } }).catch(() => {});
    return () => { live = false; if (u) URL.revokeObjectURL(u); };
  }, [item.id, item.kind, item.designNo]);
  return <div className="th" style={url ? { backgroundImage: `url(${url})` } : {}} />;
}

/* The conversation with the club on one design (Client Portal): their change notes, Justin's replies, and a box to
   answer them ("We don't make the sock, here's our take"). Shows under that design in their portal right away. */
const clubIdCache = {};
function StudioThread({ club, no, letter }) {
  const [clubId, setClubId] = useState(null);
  const [threads, setThreads] = useState(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    if (!club || !no) return undefined;
    (async () => {
      try {
        let id = clubIdCache[club];
        if (!id) {
          const r = await axios.get(`${API_ROOT}/portal/admin/design-recipients`, { params: { club }, withCredentials: true });
          id = r.data.club && r.data.club.id;
          if (id) clubIdCache[club] = id;
        }
        if (!id || !live) return;
        setClubId(id);
        const t = await axios.get(`${API_ROOT}/portal/admin/club/${id}/design/${encodeURIComponent(no)}/thread`, { withCredentials: true });
        if (live) setThreads(t.data.threads || {});
      } catch (e) { console.warn("[HeadcoverStudio] conversation not loaded", e); }
    })();
    return () => { live = false; };
  }, [club, no]);
  if (!clubId || !threads) return null;
  const msgs = threads[letter || ""] || [];
  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setBusy(true); setErr("");
    try {
      const r = await axios.post(`${API_ROOT}/portal/admin/club/${clubId}/design/${encodeURIComponent(no)}/reply`, { letter: letter || "", text: t }, { withCredentials: true });
      setThreads(r.data.threads || {}); setText("");
    } catch (e) { setErr((e && e.response && e.response.data && e.response.data.error) || "Didn't send. Try again."); }
    setBusy(false);
  };
  return (
    <div className="club-thread">
      {msgs.map((x, k) => (
        <div key={k} className={`club-msg ${x.from === "jr" ? "jr" : "club"}`}><small>{x.from === "jr" ? "You" : x.who || "Club"}</small>{x.text}</div>
      ))}
      <textarea rows={2} value={text} placeholder="Reply to them on this design (they see it in their portal)" onChange={(e) => setText(e.target.value)} />
      {err ? <div className="club-msg-err">{err}</div> : null}
      <button disabled={busy || !text.trim()} onClick={send}>{busy ? "Sending..." : "Send reply"}</button>
    </div>
  );
}

class StudioBoundary extends React.Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { console.error("[HeadcoverStudio] crashed", err, info); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="hcs"><div className="loading" style={{ padding: 30, textAlign: "center" }}>
        <h3>Something went wrong in the studio</h3>
        <div className="small" style={{ margin: "8px 0 16px" }}>{String(this.state.err && (this.state.err.message || this.state.err))}</div>
        <div className="small">Your designs are saved in this session. Reload, then open the session again.</div>
        <button style={{ marginTop: 14 }} onClick={() => window.location.reload()}>Reload</button>
      </div></div>
    );
  }
}
/* The shop app's other pages, from a menu in the studio's header (the studio hides the app's top bar, so it has the
   whole screen, but every page is still a tap away) */
function AppMenu() {
  const inRouter = useInRouterContext();
  return inRouter ? <AppMenuIn /> : <AppMenuList go={(to) => { window.location.href = to; }} />;
}
function AppMenuIn() { const nav = useNavigate(); return <AppMenuList go={(to) => nav(to)} />; }
function AppMenuList({ go }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="appmenu">
      <button className="head-btn menu-btn" aria-label="Menu" onClick={() => setOpen((v) => !v)}>☰</button>
      {open && (<>
        <div className="appmenu-cover" onClick={() => setOpen(false)} />
        <div className="appmenu-list">
          {NAV_LINKS.filter((l) => l.to !== "/headcover-studio").map((l) => <button key={l.to} onClick={() => { setOpen(false); go(l.to); }}>{l.label}</button>)}
        </div>
      </>)}
    </div>
  );
}


/* PDF and Illustrator (.ai) files: read on the server (Illustrator files carry a PDF inside when saved with PDF
   compatibility). A logo comes back as a picture on a clear background, cut down to the artwork. */
const isVectorFile = (f) => !!f && (/\.(pdf|ai|eps|epsf)$/i.test(f.name || "") || /^application\/(pdf|postscript|illustrator|eps|x-eps)$/i.test(f.type || "") || /^image\/(x-)?eps$/i.test(f.type || ""));
async function vectorLogo(blob0) {
  const head = new Uint8Array(await blob0.slice(0, 1024).arrayBuffer()), txt = String.fromCharCode(...head);
  const binEps = head[0] === 0xc5 && head[1] === 0xd0 && head[2] === 0xd3 && head[3] === 0xc6;
  if (!isVectorFile(blob0) && !txt.startsWith("%PDF") && !txt.startsWith("%!PS") && !binEps) return blob0;   // an ordinary picture
  const blob = await asPdfIfEps(blob0);
  const fd = new FormData(); fd.append("file", blob, blob.name || "logo.pdf"); fd.append("logo", "1");
  try {
    const r = await axios.post(`${API_ROOT}/headcover-studio/pdf-pages`, fd, { withCredentials: true, timeout: 120000 });
    const pg = (r.data.pages || [])[0]; if (!pg) throw new Error("That file has no pages.");
    const png = await (await fetch(pg.png)).blob();
    return new File([png], (blob.name || "logo").replace(/\.(pdf|ai|eps|epsf)$/i, "") + ".png", { type: "image/png" });
  } catch (e) { throw new Error((e.response && e.response.data && e.response.data.error) || e.message || "That file couldn't be read."); }
}

/* EPS: made into a PDF in the browser first (the server reads PDFs and Illustrator files, not EPS). An Illustrator
   file saved without PDF compatibility is PostScript too, so it gets the same try. */
async function asPdfIfEps(blob) {
  if (!(await isEpsBlob(blob))) return blob;
  return epsToPdf(blob);
}

/* The customer's sales rep, under the customer name. It starts blank and has to be picked (a rep or House account)
   before Design covers: a default would let a session go out with the wrong rep, or none, without anyone noticing. */
const HOUSE_REP = "__house__";
function RepPicker({ rep, names, info, onPick }) {
  const list = [...new Set([...(names || []), rep].filter((n) => n && n !== HOUSE_REP))];
  const hint = info && info.rep ? (info.source === "directory" ? `Directory says ${info.rep}` : `Set for this club: ${info.rep}`) : "";
  return (
    <div className="row rep-pick">
      <label className="small" htmlFor="hcs-rep"><b>Sales rep</b> <span style={{ color: "#b00020" }}>*</span></label>
      <select id="hcs-rep" value={rep || ""} onChange={(e) => onPick(e.target.value)} className={rep ? "" : "need"}>
        <option value="" disabled>Pick the sales rep…</option>
        {list.map((n) => <option key={n} value={n}>{n}</option>)}
        <option value={HOUSE_REP}>House account</option>
      </select>
      {hint && rep !== info.rep ? <span className="small">{hint}</span> : null}
    </div>
  );
}

/* A picture the rep sent with the request (a course photo, a cover they liked): fetched with the Studio's login. */
function ReqPic({ file }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let gone = false, made = null;
    axios.get(`${API_ROOT}/portal/admin/rep-file/${encodeURIComponent(file.id)}`, { params: { studio: 1 }, responseType: "blob", withCredentials: true, timeout: 120000 })
      .then((r) => { if (!gone) { made = URL.createObjectURL(r.data); setUrl(made); } })
      .catch(() => {});
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [file.id]);
  return url
    ? <button className="req-pic" title={file.name} onClick={() => window.open(url, "_blank", "noopener")}><img src={url} alt={file.name} /></button>
    : <span className="req-pic small" title={file.name}>{file.name}</span>;
}

/* A sales rep's design request, beside the session it built: who it's for and what they asked. */
function RequestCard({ request: r, raised, onClose }) {
  const b = r.buyer || {};
  const notes = (r.notes || []).map((n) => n.text).filter(Boolean);
  const other = (r.products || []).filter((p) => /needlepoint|towel/i.test(p));
  return (
    <div className={`club-ask req-card${r.hidden ? " closed" : ""}`} style={raised ? { bottom: 96 } : null}>
      <button className="club-ask-head" onClick={onClose}>
        <b>{r.rep}'s request: {r.club}</b>
        <span>{r.hidden ? "Show" : "Hide"}</span>
      </button>
      {!r.hidden ? (
        <div className="club-ask-body">
          <p className="club-ask-note">For <b>{[b.firstName, b.lastName].filter(Boolean).join(" ")}</b>{b.email ? `, ${b.email}` : ""}</p>
          <p className="club-ask-note">{(r.products || []).join(", ")}</p>
          {other.length ? <p className="club-ask-tip">Not drawn here: {other.join(", ")}</p> : null}
          {r.quantity ? <p className="club-ask-note">About {String(r.quantity).replace(/^about\s+/i, "")}</p> : null}
          {r.neededBy ? <p className="club-ask-note">Needed by {r.neededBy}</p> : null}
          {r.colors ? <p className="club-ask-note">Colors: {r.colors}</p> : null}
          {notes.map((n, i) => <p key={i} className="club-ask-note">"{n}"</p>)}
          {(r.pictures || []).length ? (
            <div className="req-pics">{r.pictures.map((p) => <ReqPic key={p.id} file={p} />)}</div>
          ) : null}
          {r.folder && r.folder.url ? <a className="club-ask-tip" href={r.folder.url} target="_blank" rel="noopener noreferrer">Open their design folder</a> : null}
          <p className="club-ask-tip">Save and email sends it to the buyer with {r.rep} copied.</p>
        </div>
      ) : null}
    </div>
  );
}

/* Customer name with type-ahead: the Client Portal's accounts as you type (pick one so designs land in that account);
   a name that isn't there yet is typed in as a new customer. */
let CUSTOMERS_P = null;
const loadCustomers = () => CUSTOMERS_P || (CUSTOMERS_P = axios.get(`${API_ROOT}/portal/admin/clubs`, { withCredentials: true })
  .then((r) => (r.data.clubs || []).map((c) => ({ name: c.studio_name || c.name, also: c.name !== (c.studio_name || c.name) ? c.name : "",
    where: [c.city, c.state].filter(Boolean).join(", "), people: (c.people || []).length })))
  .catch(() => { CUSTOMERS_P = null; return []; }));
const normCust = (t) => String(t || "").toLowerCase().replace(/&/g, " and ").replace(/\b(the|club|country|cc|golf|g&cc|t&cc)\b/g, " ").replace(/[^a-z0-9]+/g, "");
function CustomerInput({ value, onChange, placeholder, autoFocus, style }) {
  const [list, setList] = useState([]), [open, setOpen] = useState(false), [hi, setHi] = useState(0);
  useEffect(() => { let on = true; loadCustomers().then((l) => on && setList(l)); return () => { on = false; }; }, []);
  const q = (value || "").trim().toLowerCase(), nq = normCust(value);
  const hits = !q ? list.slice(0, 0) : list.filter((c) => {
    const n = c.name.toLowerCase(), a = (c.also || "").toLowerCase();
    return n.includes(q) || a.includes(q) || (nq.length >= 3 && (normCust(c.name).includes(nq) || normCust(c.also).includes(nq)));
  }).sort((a, b) => (a.name.toLowerCase().startsWith(q) ? 0 : 1) - (b.name.toLowerCase().startsWith(q) ? 0 : 1) || b.people - a.people).slice(0, 8);
  const exact = list.some((c) => c.name.toLowerCase() === q);
  const pick = (c) => { onChange(c.name); setOpen(false); };
  return (
    <div style={{ position: "relative", flex: 1, ...(style || {}) }}>
      <input type="text" value={value} autoFocus={autoFocus} placeholder={placeholder} style={{ width: "100%" }}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setHi(0); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!open || !hits.length) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(hits.length - 1, h + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
          else if (e.key === "Enter" && !exact) { e.preventDefault(); pick(hits[hi]); }
          else if (e.key === "Escape") setOpen(false);
        }} />
      {open && q && (hits.length > 0 || !exact) && (
        <div style={{ position: "absolute", left: 0, right: 0, top: "100%", zIndex: 50, background: "#fff", border: "1px solid #d8d2c6", borderRadius: 8, boxShadow: "0 8px 24px #0002", marginTop: 4, overflow: "hidden" }}>
          {hits.map((c, i) => (
            <div key={c.name + i} onMouseDown={(e) => { e.preventDefault(); pick(c); }} onMouseEnter={() => setHi(i)}
              style={{ padding: "8px 12px", cursor: "pointer", background: i === hi ? "#f3efe7" : "#fff", textAlign: "left" }}>
              <b style={{ fontWeight: 600 }}>{c.name}</b>
              <span className="small" style={{ marginLeft: 8, opacity: 0.7 }}>{[c.also, c.where, c.people ? `${c.people} in the portal` : ""].filter(Boolean).join(" · ")}</span>
            </div>
          ))}
          {!exact && <div className="small" style={{ padding: "8px 12px", borderTop: hits.length ? "1px solid #eee" : "none", opacity: 0.75 }}>
            {hits.length ? "Not one of these? Keep typing: " : ""}"{value.trim()}" will be a new customer
          </div>}
        </div>
      )}
    </div>
  );
}

/* The TV screen: drawn the shape of a widescreen TV (1920 × 1080) so it fills a 50 inch TV with no bars: the design big
   on the left, every design in the session down the right (the one on screen outlined), the club across the top. */
const TV_IMGS = new Map();
const tvImg = (src) => {
  if (!src) return Promise.resolve(null);
  if (TV_IMGS.has(src)) return TV_IMGS.get(src);
  const p = new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  TV_IMGS.set(src, p);
  if (TV_IMGS.size > 300) TV_IMGS.delete(TV_IMGS.keys().next().value);
  return p;
};
async function tvFrame(page, designs, idx, club, close) {
  const W = 1920, H = 1080, c = document.createElement("canvas");
  c.width = W; c.height = H;
  const x = c.getContext("2d");
  x.fillStyle = "#0d0d0e"; x.fillRect(0, 0, W, H);
  const fit = (img, bx, by, bw, bh) => {
    const iw = img.width || img.naturalWidth, ih = img.height || img.naturalHeight, k = Math.min(bw / iw, bh / ih);
    const w = iw * k, h = ih * k;
    x.imageSmoothingQuality = "high";
    x.drawImage(img, bx + (bw - w) / 2, by + (bh - h) / 2, w, h);
  };
  const rr = (rx, ry, rw, rh, r) => { x.beginPath(); x.moveTo(rx + r, ry); x.arcTo(rx + rw, ry, rx + rw, ry + rh, r); x.arcTo(rx + rw, ry + rh, rx, ry + rh, r); x.arcTo(rx, ry + rh, rx, ry, r); x.arcTo(rx, ry, rx + rw, ry, r); x.closePath(); };
  const d = designs[idx];
  // top bar: JR & Co., the club, this design and where it is in the session
  const logo = await tvImg("/brand/jr-logo-white.png");
  let tx = 44;
  if (logo) { const h = 54, w = (logo.naturalWidth / logo.naturalHeight) * h; x.drawImage(logo, tx, 16, w, h); tx += w + 28; }
  x.textBaseline = "middle"; x.fillStyle = "#fff"; x.font = "700 34px Inter, Arial, sans-serif";
  const title = club || "Headcover Studio";
  x.fillText(title, tx, 44);
  tx += x.measureText(title).width + 26;
  if (d) { x.fillStyle = "#b9b9b9"; x.font = "500 28px Inter, Arial, sans-serif"; x.fillText(`${d.spec.name}  ·  ${specLabel(d.spec)}`, tx, 45); }
  x.textAlign = "right"; x.fillStyle = "#8a8a8a"; x.font = "500 26px Inter, Arial, sans-serif";
  if (designs.length > 1) x.fillText(`${idx + 1} of ${designs.length}`, W - 44, 45);
  x.textAlign = "left";
  // the design, big, on white
  const MX = 40, MY = 92, MW = 1440, MH = H - MY - 36;
  x.fillStyle = "#fff"; rr(MX, MY, MW, MH, 18); x.fill();
  x.save(); rr(MX, MY, MW, MH, 18); x.clip(); if (close) {   // Circle Patch: the engraving up close beside the cover
    const k = Math.min((MW - 40) / page.width, (MH - 32) / page.height), w = page.width * k, h = page.height * k;
    x.save(); x.translate(MX, MY); drawWithCloseup(x, page, { boxW: MW, boxH: MH, x: (MW - w) / 2, y: (MH - h) / 2, w, h }, close); x.restore();
  } else fit(page, MX + 20, MY + 16, MW - 40, MH - 32);
  x.restore();
  // every design down the right, the one on screen outlined in gold
  const CX = MX + MW + 28, CW = W - CX - 40, cols = 2, gap = 14, cw = (CW - gap) / cols, ch = 150, lh = 26, rows = Math.max(1, Math.floor((MH + gap) / (ch + lh + gap)));
  const per = rows * cols, start = designs.length <= per ? 0 : Math.max(0, Math.min(designs.length - per, idx - Math.floor(per / 2)));
  const shown = designs.slice(start, start + per);
  const thumbs = await Promise.all(shown.map((t) => tvImg(t.thumb)));
  shown.forEach((t, i) => {
    const col = i % cols, row = Math.floor(i / cols), bx = CX + col * (cw + gap), by = MY + row * (ch + lh + gap), on = start + i === idx;
    x.fillStyle = "#fff"; rr(bx, by, cw, ch, 10); x.fill();
    if (thumbs[i]) { x.save(); rr(bx, by, cw, ch, 10); x.clip(); fit(thumbs[i], bx + 6, by + 6, cw - 12, ch - 12); x.restore(); }
    if (on) { x.lineWidth = 6; x.strokeStyle = "#d4a64a"; rr(bx - 3, by - 3, cw + 6, ch + 6, 12); x.stroke(); }
    x.fillStyle = on ? "#fff" : "#9a9a9a"; x.font = `${on ? 700 : 500} 17px Inter, Arial, sans-serif`;
    let label = t.spec.name || "";
    while (label.length > 3 && x.measureText(label).width > cw - 4) label = label.slice(0, -2);
    if (label !== (t.spec.name || "")) label = label.replace(/\s*$/, "") + "…";
    x.fillText(label, bx + 2, by + ch + 15);
  });
  return c;
}

// a logo's real size for the sliders: 2.40" wide × 1.10" tall
const inchText = (z) => (z ? `${z.w.toFixed(2)}" wide × ${z.h.toFixed(2)}" tall` : "measuring…");
export default function HeadcoverStudio() {
  return <StudioBoundary><HeadcoverStudioInner /></StudioBoundary>;
}

function HeadcoverStudioInner() {
  const rootRef = useRef(null);
  // "Add to Home Screen" from the studio installs it as its own full-screen app (no browser bars, no exit-full-screen
  // notice): the page offers the studio's manifest while it's open
  const installed = typeof window !== "undefined" && window.matchMedia && (window.matchMedia("(display-mode: fullscreen)").matches || window.matchMedia("(display-mode: standalone)").matches);
  useEffect(() => {
    const link = document.querySelector('link[rel="manifest"]'); if (!link) return undefined;
    const old = link.getAttribute("href"); link.setAttribute("href", `${process.env.PUBLIC_URL || ""}/studio.webmanifest`);
    return () => link.setAttribute("href", old);
  }, []);
  useEffect(() => {   // tablet crash breadcrumbs (sent once if the last visit was killed)
    startCrashLog();
    const onErr = (e) => crumb("error", { msg: String((e && (e.message || (e.reason && e.reason.message))) || e).slice(0, 160) });
    window.addEventListener("error", onErr); window.addEventListener("unhandledrejection", onErr);
    return () => { window.removeEventListener("error", onErr); window.removeEventListener("unhandledrejection", onErr); };
  }, []);
  // Full screen: the studio fills the whole screen (no app menu, no browser bars where the browser allows it).
  // The class keeps it covering the page even where the browser's full screen isn't available.
  const [full, setFull] = useState(false);
  // landscape tablet / computer: side-by-side review layout
  const landQ = "(orientation: landscape) and (min-width: 700px)";
  const [landscape, setLandscape] = useState(() => typeof window !== "undefined" && window.matchMedia && window.matchMedia(landQ).matches);
  useEffect(() => { if (!window.matchMedia) return undefined; const m = window.matchMedia(landQ), on = () => setLandscape(m.matches); on();
    m.addEventListener ? m.addEventListener("change", on) : m.addListener(on); return () => (m.removeEventListener ? m.removeEventListener("change", on) : m.removeListener(on)); }, []);
  const toggleFull = async () => {
    crumb("full screen", { on: !full });
    const el = rootRef.current, d = document;
    const isFs = () => !!(d.fullscreenElement || d.webkitFullscreenElement);
    if (!full) {
      setFull(true);
      try { if (el && !isFs()) await (el.requestFullscreen ? el.requestFullscreen({ navigationUI: "hide" }) : el.webkitRequestFullscreen && el.webkitRequestFullscreen()); } catch { /* the class still covers the page */ }
    } else {
      setFull(false);
      try { if (isFs()) await (d.exitFullscreen ? d.exitFullscreen() : d.webkitExitFullscreen && d.webkitExitFullscreen()); } catch { /* ignore */ }
    }
  };
  useEffect(() => {   // leaving full screen with the back gesture / Esc turns the button off too
    const on = () => { if (!(document.fullscreenElement || document.webkitFullscreenElement)) setFull(false); };
    document.addEventListener("fullscreenchange", on); document.addEventListener("webkitfullscreenchange", on);
    return () => { document.removeEventListener("fullscreenchange", on); document.removeEventListener("webkitfullscreenchange", on); };
  }, []);
  const studioRef = useRef(null);
  const [loadError, setLoadError] = useState("");
  const [ready, setReady] = useState(false);
  const [inventory, setInventory] = useState(null);   // live Material Inventory names (optional)
  const [invOverrides, setInvOverrides] = useState({});

  const [status, setStatus] = useState("Paste a logo to start");
  const [toast, setToast] = useState(null);           // {text, undo?}
  const [logoView, setLogoView] = useState(null);     // canvas copy for the preview
  const [canUndo, setCanUndo] = useState(false);
  const [logoTool, setLogoTool] = useState("click");   // click (erase background colour) | erase | restore (brushes)
  const [brush, setBrush] = useState(12);               // brush radius in screen px
  const [liveLogo, setLiveLogo] = useState(null);       // the logo canvas itself while a brush stroke is under way
  const [logoPal, setLogoPal] = useState([]);           // the logo's own colours
  const [logoMap, setLogoMap] = useState([]);           // session colour changes [{from,to}]
  const [logoEdit, setLogoEdit] = useState(null);       // Edit logo pop-up open: what to put back on Cancel
  const modalLogo = useMemo(() => (logoView ? copyCanvas(logoView) : null), [logoView]);   // its own copy: a canvas can only sit in one place
  const [suggestions, setSuggestions] = useState([]);
  const [tol, setTol] = useState(42);
  const [inside, setInside] = useState(false);
  const [club, setClub] = useState("");
  const [dragOver, setDragOver] = useState(false);

  const [slots, setSlots] = useState([null, null, null, null]);
  const [active, setActive] = useState(0);
  const [line, setLine] = useState("All");
  const [oneColor, setOneColor] = useState(false);
  const [furId, setFurId] = useState(null);
  const [logoSize, setLogoSize] = useState(220);
  const logoSizeLive = useRef(220); logoSizeLive.current = logoSize;
  const [quick, setQuick] = useState(false);
  const [products, setProducts] = useState(["Driver"]);

  // the session: a batch of designs you swipe through, edit, delete or lock
  const [view, setView] = useState("setup");          // setup | review
  const [sessionId, setSessionId] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [cloud, setCloud] = useState(null);   // every device's drafts and saved designs (null until loaded / offline)
  const [designs, setDesigns] = useState([]);         // [{uid, spec, locked, canvas, flat, thumb}]
  const [idx, setIdx] = useState(0);
  const idxRef = useRef(0); idxRef.current = idx;
  useEffect(() => { if (idx) crumb("view", { idx }); }, [idx]);
  const [variant, setVariant] = useState(0);
  const [flatView, setFlatView] = useState(false);
  // Show on TV: the design on screen goes, at full quality, to a 4-digit TV code; a TV signed in at /headcover-studio/tv shows it
  const [tvOn, setTvOn] = useState(() => { try { return localStorage.getItem("hcs-tv-on") === "1"; } catch { return false; } });
  const [tvCode] = useState(() => {
    try { let c = localStorage.getItem("hcs-tv-code"); if (!/^\d{4}$/.test(c || "")) { c = String(1000 + Math.floor(Math.random() * 9000)); localStorage.setItem("hcs-tv-code", c); } return c; }
    catch { return String(1000 + Math.floor(Math.random() * 9000)); }
  });
  const [tvMenu, setTvMenu] = useState(false);
  // what the TV shows: the whole Studio screen (default), or just the design, big
  const [tvMode, setTvMode] = useState(() => { try { return localStorage.getItem("hcs-tv-mode") || "screen"; } catch { return "screen"; } });
  useEffect(() => { try { localStorage.setItem("hcs-tv-mode", tvMode); } catch {} }, [tvMode]);
  const [tvSent, setTvSent] = useState(null);   // null, "sending", "ok" or "failed"
  useEffect(() => { try { localStorage.setItem("hcs-tv-on", tvOn ? "1" : "0"); } catch {} }, [tvOn]);
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (editing) crumb("edit"); }, [editing]);
  useEffect(() => {   // landscape: opening Edit scrolls the right-hand column to the editor
    if (!editing) return;
    const t = setTimeout(() => { const e = document.querySelector(".hcs .review.land .editor"); if (e) e.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60);
    return () => clearTimeout(t);
  }, [editing]);
  const [customOpen, setCustomOpen] = useState(false);   // the "+ Custom design" dialog
  const [addOne, setAddOne] = useState(null);   // the "+ Design" dialog: { product, styles, busy }
  const addPhoto = useRef(null);
  const [customBusy, setCustomBusy] = useState(null);     // text while a file uploads
  const [customProduct, setCustomProduct] = useState("Driver");
  const [customTitle, setCustomTitle] = useState("");
  // Headcovers or Needlepoint: picked on the setup screen; one session can hold both kinds of design
  const [studioKind, setStudioKind] = useState(() => { try { return localStorage.getItem("hcs-kind") || "headcovers"; } catch { return "headcovers"; } });
  useEffect(() => { try { localStorage.setItem("hcs-kind", studioKind); } catch {} }, [studioKind]);
  const [npZoom, setNpZoom] = useState(null);   // a needlepoint design's picture shown big: { url, zoom }
  // a needlepoint design's full-size proof (kept under its first, temporary name until its upload finished)
  const npArtOf = (d) => {
    const C = d && d.spec && d.spec.custom; if (!C || !S) return null;
    const tmp = [...tmpReal.current.entries()].find(([, v]) => v.fileId === C.fileId);
    return S.customArt(C.fileId) || (tmp && S.customArt(tmp[0])) || null;
  };
  const [npEd, setNpEd] = useState(null);   // the Needlepoint Studio open over the Studio: { key, seed, saved, picking }
  const [npAi, setNpAi] = useState(false);   // Logo to needlepoint (AI drafts) pop-up: "new" (a new design) or "layer" (into the open one)
  const [npDmc, setNpDmc] = useState(false);   // your DMC chart: edit the color under each DMC number
  const [npLib, setNpLib] = useState(false);   // the logo library (every customer's needlepoint logos)
  const [npHcEdit, setNpHcEdit] = useState(null);   // the headcover needlepoint logo being touched up: { start, title }
  const [npHcLogo, setNpHcLogo] = useState(null);
  const [npMake, setNpMake] = useState({ belt: false, fob: false });   // Design covers also makes belts / key fobs
  const [npLibPick, setNpLibPick] = useState(false);
  const [npMade, setNpMade] = useState({});   // the logo each product's batch was made with ({ belt, "key-fob" }), to adjust it again and remake them
  const [npFlow, setNpFlow] = useState(null);   // belts / key fobs, step 1: the AI charts the logo for each product in turn: { want, k, opts, logo }
  const [npLoad, setNpLoad] = useState(null);   // the loading screen until a batch's first design is up: { what, logos, step }
  const npQueue = useRef(null);   // step 2: the designs made, opened one at a time in the Needlepoint Studio: { items, i }
  /* Needlepoint setup (Design belts): up to 3 logos, up to 3 DMC colors, belts and/or key fobs */
  const [npLogos, setNpLogos] = useState([]);   // [{ id, url, file } a picture the AI charts | { id, url, lib } a saved needlepoint logo]; hc: it came from the session's own logo
  const [npColors, setNpColors] = useState([]);   // DMC threads from the shop's chart, main color first; empty = the logo's colors
  const [npWant, setNpWant] = useState({ belt: true, fob: false });
  const npLogoAddRef = useRef(null);
  const [npSplit, setNpSplit] = useState(null);   // a logo split into its parts: { id, options: [{ id, label, logos: [canvas], urls }] }, or { id, busy }
  const npPasteTo = useRef(null);   // while the Needlepoint setup is showing, a pasted picture becomes one of its logos
  const [npBatch, setNpBatch] = useState(false);   // "+ Belts & key fobs" in a started session   // the needlepoint logo now on the headcovers: { cells, palette }
  const npHcOrig = useRef(null);                    // the club's own logo (canvas) from before it was swapped for stitches
  const designsLive = useRef([]);
  const [pickRole, setPickRole] = useState(null);     // role index being changed in the editor
  useEffect(() => {   // the material list opens right under the part: bring the part to the top of the panel
    if (pickRole == null) return;
    const t = setTimeout(() => document.querySelector(`.hcs .editor .role[data-role="${pickRole}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 40);
    return () => clearTimeout(t);
  }, [pickRole]);
  const [pickLine, setPickLine] = useState("Your colors");
  const [pickQuery, setPickQuery] = useState("");
  const [swapped, setSwapped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [save, setSave] = useState(null);             // save-to-customer-folder dialog state
  const [shareToken, setShareToken] = useState(null);  // this session's customer link (QR code)
  const [designNo, setDesignNo] = useState(null);      // the session's design number (D1042): open it again on any device
  const [openNo, setOpenNo] = useState("");
  const [orders, setOrders] = useState({});            // design letter -> order # (designs that became orders)
  const [rep, setRep] = useState("");                  // the session's sales rep: the customer's own, or picked for a new one
  const repAuto = useRef(true);                        // still the customer's own rep (not picked by hand)
  const [repNames, setRepNames] = useState([]);        // the Sales Rep tab
  const [repInfo, setRepInfo] = useState(null);        // { rep, source } for the customer typed in
  const [request, setRequest] = useState(null);        // the sales rep's design request this session answers
  const [artKind, setArtKind] = useState(null);       // the current custom design's art: { id, ok, kind, reason } (main + secondary logo, or full art)
  const [addProd, setAddProd] = useState(null);       // "Add products" pop-up: { uid, options: [{product, spec|null}], sel: [] }
  const [designList, setDesignList] = useState(null);  // the Designs list (saved design projects)
  const [designQuery, setDesignQuery] = useState("");
  const [course, setCourseInfo] = useState(null);     // clubhouse / course photo for Painted Course {url, width, height}
  const [printing, setPrinting] = useState(null);     // print-file progress text
  const courseRef = useRef(null), courseBlob = useRef(null);
  const saveDrawTry = useRef(false);   // a save draws undrawn designs once before going ahead
  const photoBlobs = useRef(new Map());   // a painted cover's own photo: id -> file (spec.paint.photo = id)
  const photoPick = useRef(null);
  // the cover photos the designs use, for saving: { id: blob }
  const usedPhotos = (list) => { const o = {}; list.forEach((d) => { const id = d.spec.paint && d.spec.paint.photo; if (id && photoBlobs.current.has(id)) o[id] = photoBlobs.current.get(id); }); return o; };
  const restorePhotos = async (photos) => {
    photoBlobs.current = new Map();
    for (const [id, b] of Object.entries(photos || {})) {
      if (!b) continue;
      try { const sb = await shrinkPhoto(b); await S.setCourse(sb, id); photoBlobs.current.set(id, sb); } catch { /* unreadable: that cover falls back to the setup photo */ }
    }
  };

  const fileRef = useRef(null);
  const toastTimer = useRef(null);
  const showToast = useCallback((text, undo, label, ms) => {
    setToast({ text, undo, label });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), ms || (undo ? 6000 : 3600));
  }, []);

  /* ---------- load data ---------- */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const data = await loadStudioData(await studioDataBase());
        if (!alive) return;
        dataRef.current = data;
        const s = createStudio(data);
        studioRef.current = s;
        const fur = s.furs.find((f) => f.name === DEFAULT_FUR) || s.furs[0];
        setFurId(fur ? fur.id : null);
        setReady(true);
      } catch (e) {
        console.error("[HeadcoverStudio] load failed", e);
        if (alive) setLoadError("Couldn't load the studio data. Make sure you're logged in, then reload. " + (e.message || ""));
      }
    })();
    studioDataBase()
      .then((base) => fetch(`${base}/swatches/inventory-map.json`, { cache: "no-cache" }))
      .then((r) => (r.ok ? r.json() : {}))
      .then((m) => alive && setInvOverrides(m || {}))
      .catch(() => {});
    // Live materials + furs from Material Inventory. The studio still works without it.
    axios
      .get(`${API_ROOT}/headcover-studio/materials`, { withCredentials: true })
      .then((r) => alive && setInventory(r.data))
      .catch((e) => console.warn("[HeadcoverStudio] inventory unavailable", e?.message));
    listSessions().then((l) => alive && setSessions(l)).catch(() => {});
    return () => { alive = false; };
  }, []);

  // keep the page exactly below the app's nav bar
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    // the studio fills exactly the visible screen (tablet browsers count their own bars in 100vh, which pushed the
    // page strip off the bottom); the page itself never scrolls while the studio is open
    const fit = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.setProperty("--hcs-top", `${Math.max(0, Math.round(top))}px`);
      const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
      el.style.setProperty("--hcs-h", `${Math.max(320, Math.round(vh - Math.max(0, top - window.scrollY)))}px`);
    };
    fit();
    const prev = [document.documentElement.style.overflow, document.body.style.overflow];
    document.documentElement.style.overflow = "hidden"; document.body.style.overflow = "hidden";
    window.addEventListener("resize", fit); window.addEventListener("orientationchange", fit);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", fit);
    return () => {
      window.removeEventListener("resize", fit); window.removeEventListener("orientationchange", fit);
      if (window.visualViewport) window.visualViewport.removeEventListener("resize", fit);
      document.documentElement.style.overflow = prev[0]; document.body.style.overflow = prev[1];
    };
  }, [ready]);

  const dataRef = useRef(null);   // the patterns and materials, for the drawing copies the save line uses
  const S = studioRef.current;
  const materials = useMemo(() => (S ? S.materials : []), [S]);
  const catalogFurs = useMemo(() => (S ? S.furs : []), [S]);
  const hasTemplates = !!(S && S.templates.length);
  const lines = useMemo(() => ["All", ...new Set(materials.map((m) => m.line))], [materials]);
  const libList = useMemo(() => materials.filter((m) => line === "All" || m.line === line), [materials, line]);
  const invMap = useMemo(
    () => (inventory ? matchInventory(materials, inventory.materials || [], invOverrides, "material") : null),
    [inventory, materials, invOverrides]);
  const furStock = useMemo(
    () => (inventory ? matchInventory(catalogFurs, (inventory.furs || []).map((n) => ({ name: n })), invOverrides, "fur") : null),
    [inventory, catalogFurs, invOverrides]);
  const furs = useMemo(() => {
    if (!inventory || !furStock) return catalogFurs;
    const used = new Set(Object.values(furStock).filter(Boolean));
    const extra = (inventory.furs || []).filter((n) => !used.has(n)).map((n) => {
      const row = (inventory.materials || []).find((m) => m.name === n);
      const hex = /^#[0-9a-f]{6}$/i.test(row?.color || "") ? row.color : "#b7b7b7";
      return { id: "inventory-" + slug(n), name: n.replace(/\s*fur$/i, "").trim(), line: "Fur Interior Lining", kind: "fur",
        solid: true, hex, rgb: hexToRgb(hex), tileUrl: null, inventoryName: n };
    });
    return [...catalogFurs, ...extra];
  }, [inventory, furStock, catalogFurs]);
  const furInStock = (f) => !furStock || !!f.inventoryName || !!furStock[f.id];
  const fur = furs.find((f) => f.id === furId) || null;

  /* ---------- logo ---------- */
  const openedSize = useRef(220);   // the session's logo size as it was opened
  const openedLogo = useRef(null);   // the logo as the session was opened ("" none, null a new session)
  const logoDirty = useRef(false);   // the cleaned logo changed since the session was last saved
  const applyLogoResult = useCallback((res, resetSlots) => {
    if (!res) return;
    setLogoView(copyCanvas(res.canvas));
    logoDirty.current = true;
    setCanUndo(res.canUndo);
    setLogoPal(res.palette || []); setLogoMap(res.map || []);
    setSuggestions(res.suggestions);
    if (resetSlots) {
      const p = res.picks;
      const next = [p[0] || null, p[1] || null, p[2] || null, p[3] || null];
      setSlots(next);
      const firstEmpty = next.findIndex((x) => !x);
      setActive(firstEmpty < 0 ? 0 : firstEmpty);
      ensureTiles(next.filter(Boolean));
    }
    setStatus(`Logo ready${res.ms ? ` in ${Math.round(res.ms)} ms` : ""} · check the colors, then press Enter`);
  }, []);

  const runProcess = useCallback((resetSlots, tolValue, insideValue) => {
    const s = studioRef.current;
    if (!s) return;
    try { applyLogoResult(s.processLogo(tolValue, insideValue), resetSlots); }
    catch (e) { showToast(e.message); }
  }, [applyLogoResult, showToast]);

  const loadBlob = useCallback(async (blob0) => {
    const s = studioRef.current;
    if (!s || !blob0) return;
    try { const blob = await vectorLogo(blob0); if (!blob) return; await s.loadBlob(blob); runProcess(true, tol, inside); }
    catch (e) { showToast(e.message); }
  }, [runProcess, showToast, tol, inside]);

  /* Logos from phones: the QR code on the back of the tablet opens a page where a customer picks their logo; it
     lands here within a second (the server answers the moment one arrives), ready to tap into the design. */
  const [drops, setDrops] = useState([]);
  const [dropPics, setDropPics] = useState({});   // id -> picture address on this device
  const [dropQr, setDropQr] = useState(false);
  const [dropOpen, setDropOpen] = useState(false);   // the Phone logos drawer
  const [dropUsed, setDropUsed] = useState(() => { try { return JSON.parse(localStorage.getItem("hcs-drop-used") || "[]"); } catch { return []; } });
  useEffect(() => { try { localStorage.setItem("hcs-drop-used", JSON.stringify(dropUsed.slice(-200))); } catch {} }, [dropUsed]);
  const dropNew = drops.filter((d) => !dropUsed.includes(d.id)).length;
  const dropDelete = async (it) => {
    try { await axios.delete(`${API_ROOT}/logo-drop/${tvCode}/file/${it.id}`, { withCredentials: true }); setDrops((p) => p.filter((x) => x.id !== it.id)); }
    catch { showToast("Couldn't remove that logo. Try again."); }
  };
  const dropUrl = `${window.location.origin}/drop/?t=${tvCode}`;
  const useDrop = useCallback(async (it) => {
    try {
      const r = await axios.get(`${API_ROOT}/logo-drop/${tvCode}/file/${it.id}`, { responseType: "blob", withCredentials: true, timeout: 60000 });
      setView("setup"); setStudioKind("headcovers"); setDropOpen(false);
      setDropUsed((p) => (p.includes(it.id) ? p : [...p, it.id]));
      if (it.name && !club.trim()) setClub(it.name);
      await loadBlob(new File([r.data], it.file || "logo", { type: it.type }));
    } catch { showToast("Couldn't open that logo. Try again."); }
  }, [tvCode, club, loadBlob, showToast]);
  const useDropRef = useRef(useDrop);
  useDropRef.current = useDrop;
  useEffect(() => {
    if (!ready) return undefined;
    let stop = false, seq = -1, first = true;
    (async () => {
      while (!stop) {
        try {
          const r = await axios.get(`${API_ROOT}/logo-drop/${tvCode}/list`, { withCredentials: true, timeout: 40000, params: { since: seq, wait: first ? 0 : 20 } });
          if (stop) break;
          const d = r.data || {}, items = (d.items || []).slice().reverse();
          const fresh = first ? [] : items.filter((i) => i.seq > seq);
          seq = d.seq || 0; first = false;
          setDrops(items);
          if (fresh.length) {
            const it = fresh[0];
            showToast(`📱 New logo${it.name ? ` from ${it.name}` : ""}`, () => useDropRef.current(it), "Use it", 15000);
          }
        } catch (e) {
          if (e && e.response && e.response.status === 401) break;
          await new Promise((res) => setTimeout(res, 3000));
        }
      }
    })();
    return () => { stop = true; };
  }, [ready, tvCode, showToast]);
  useEffect(() => {   // small pictures of the logos sent (they need the sign-in, so they're fetched, not linked)
    let gone = false;
    drops.slice(0, 40).forEach(async (it) => {
      if (dropPics[it.id] || !/^image\//.test(it.type)) return;
      try {
        const r = await axios.get(`${API_ROOT}/logo-drop/${tvCode}/file/${it.id}`, { responseType: "blob", withCredentials: true, timeout: 60000 });
        if (!gone) setDropPics((p) => ({ ...p, [it.id]: URL.createObjectURL(r.data) }));
      } catch {}
    });
    return () => { gone = true; };
    // eslint-disable-next-line
  }, [drops, tvCode]);

  useEffect(() => {
    if (!ready) return undefined;
    async function onPaste(e) {
      const ae = document.activeElement;
      if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA")) return;
      const cd = e.clipboardData;
      if (!cd) return;
      // an image file on the clipboard (desktop copy, iPhone/iPad "Copy" on a photo)
      const file = [...(cd.files || [])].find((f) => f.type.startsWith("image/"))
        || [...(cd.items || [])].filter((i) => i.kind === "file" && i.type.startsWith("image/")).map((i) => i.getAsFile()).find(Boolean);
      if (file && npPasteTo.current) { e.preventDefault(); npPasteTo.current(file); return; }   // the Needlepoint setup: one of its logos
      if (npPasteTo.current) return;
      if (file) { e.preventDefault(); clearPasteBox(); loadBlob(file); return; }
      const html = cd.getData("text/html"), txt = (cd.getData("text/uri-list") || cd.getData("text/plain") || "").trim();
      const m = html && html.match(/<img[^>]+src="([^"]+)"/i);
      const src = m ? m[1].replace(/&amp;/g, "&") : /^(https?:|data:image)\S+$/.test(txt) ? txt : null;
      if (!src) { if (e.target.closest && e.target.closest(".pastebox")) { e.preventDefault(); showToast("That wasn't an image. Press and hold the logo picture → Copy, then paste here."); } return; }
      e.preventDefault(); clearPasteBox();
      loadUrl(src);
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [ready, loadBlob, showToast]);

  // phones and tablets have no Ctrl+V. Two ways in: the paste box (press and hold → Paste, which fires a
  // normal paste event) and the Paste button (reads the clipboard directly where the browser allows it).
  const pasteBoxRef = useRef(null);
  const clearPasteBox = () => { if (pasteBoxRef.current) pasteBoxRef.current.innerHTML = ""; pasteBoxRef.current?.blur(); setPasteHelp(false); };
  const loadUrl = useCallback(async (src) => {
    try {   // straight from the site when it allows it
      const r = await fetch(src, src.startsWith("data:") ? undefined : { mode: "cors" });
      if (!r.ok) throw new Error(r.status);
      const b = await r.blob();
      if (!b.type.startsWith("image/")) throw new Error("not an image");
      return loadBlob(b);
    } catch { /* most sites (Google Images included) block that: fetch it through our server instead */ }
    if (src.startsWith("data:")) return showToast("Couldn't read that picture. Try “Photo / file”.");
    try {
      setStatus("Getting the picture…");
      const r = await axios.get(`${API_ROOT}/headcover-studio/fetch-image`, { params: { url: src }, responseType: "blob", withCredentials: true });
      loadBlob(r.data);
    } catch {
      showToast("Couldn't get that picture from the site. Save it to Photos / your computer, then use “Photo / file”.");
    }
  }, [loadBlob, showToast]);
  const isTouch = typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  const canClipboard = typeof navigator !== "undefined" && !!(navigator.clipboard && navigator.clipboard.read);
  const [pasteHelp, setPasteHelp] = useState(false);   // the press-and-hold paste box, only when the Paste button can't read the clipboard
  const showPasteBox = (msg) => { setPasteHelp(true); setTimeout(() => pasteBoxRef.current?.focus(), 30); if (msg) showToast(msg); };
  const pasteFromClipboard = async () => {
    if (!canClipboard) { showPasteBox(isTouch ? "Press and hold the box → Paste." : "Press Ctrl+V (⌘V on a Mac) to paste."); return; }
    try {
      const items = await navigator.clipboard.read();
      for (const it of items) {
        const t = it.types.find((x) => x.startsWith("image/"));
        if (t) { loadBlob(await it.getType(t)); return; }
      }
      for (const it of items) {   // a copied link to an image
        const t = it.types.find((x) => x === "text/uri-list" || x === "text/plain");
        if (t) {
          const txt = (await (await it.getType(t)).text()).trim();
          if (/^(https?:|data:image)\S+$/.test(txt)) { loadUrl(txt); return; }
        }
      }
      showToast("No picture on the clipboard. Press and hold the logo image → Copy, then tap Paste again.");
    } catch (err) {
      // Safari asks with a small "Paste" bubble first; if it was dismissed, or the browser refuses, use the box
      showPasteBox(isTouch ? "Tap the small “Paste” bubble when it appears, or press and hold the box → Paste." : "Press Ctrl+V (⌘V on a Mac) to paste.");
    }
  };

  const tolTimer = useRef(null);
  const onTol = (v) => {
    setTol(v);
    clearTimeout(tolTimer.current);
    tolTimer.current = setTimeout(() => S && S.hasLogo() && runProcess(false, v, inside), 120);
  };
  const toggleInside = () => {
    const v = !inside;
    setInside(v);
    if (S && S.hasLogo()) runProcess(false, tol, v);
  };
  const onLogoClick = (e) => {
    if (!S || !S.hasLogo() || e.target.tagName !== "CANVAS") return;
    e.stopPropagation();
    const r = e.target.getBoundingClientRect(), c = S.logoCanvas();
    const lx = Math.floor(((e.clientX - r.left) / r.width) * c.width), ly = Math.floor(((e.clientY - r.top) / r.height) * c.height);
    applyLogoResult(S.eraseAt(lx, ly, tol), false);
  };
  const stroke = useRef(null);
  const logoPt = (e, wrap) => {
    const el = wrap.querySelector("canvas"), r = el.getBoundingClientRect(), c = S.logoCanvas();
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height, k: c.width / r.width };
  };
  const onLogoDown = (e) => {
    if (logoTool === "click" || !S || !S.hasLogo() || e.target.tagName !== "CANVAS") return;
    e.preventDefault(); e.stopPropagation();
    const el = e.currentTarget; el.setPointerCapture && el.setPointerCapture(e.pointerId);   // the wrapper: the canvas inside is swapped for the live one
    S.brushStart();
    const pt = logoPt(e, el); stroke.current = { el, last: pt };
    S.brushAt(pt.x, pt.y, brush * pt.k, logoTool === "restore");
    setLiveLogo(S.logoCanvas());
  };
  const onLogoMove = (e) => {
    const st = stroke.current; if (!st) return;
    const pt = logoPt(e, st.el); if (!isFinite(pt.k)) return;
    const d = Math.hypot(pt.x - st.last.x, pt.y - st.last.y), step = Math.max(1, brush * pt.k * 0.35);
    for (let t = step; t <= d; t += step) S.brushAt(st.last.x + ((pt.x - st.last.x) * t) / d, st.last.y + ((pt.y - st.last.y) * t) / d, brush * pt.k, logoTool === "restore");
    if (d >= step) st.last = pt;
  };
  const onLogoUp = () => {
    if (!stroke.current) return;
    stroke.current = null; setLiveLogo(null);
    applyLogoResult(S.brushEnd(), false);
  };
  const setSessionLogoColors = (map) => applyLogoResult(S.setLogoColors(map), false);
  const openLogoEdit = () => { if (S && S.hasLogo()) { setLogoTool("click"); setLogoEdit({ snap: S.logoSnapshot(), tol, inside }); } };
  const cancelLogoEdit = () => { const e = logoEdit; setLogoEdit(null); if (e) { setTol(e.tol); setInside(e.inside); applyLogoResult(S.logoRestore(e.snap), false); } };
  const saveLogoEdit = () => { applyLogoResult(S.trimLogo(), false); setLogoEdit(null); showToast("Logo saved · redrawing the covers"); };   // trimmed to what is left

  /* ---------- slots + library ---------- */
  const assign = (m) => {
    ensureTiles([m]);
    const next = [...slots];
    next[active] = m;
    const nx = next.findIndex((x, i) => !x && i > active);
    setSlots(next);
    setActive(nx >= 0 ? nx : Math.min(3, active + 1));
  };
  const clearSlot = (i) => { setSlots((p) => p.map((x, k) => (k === i ? null : x))); setActive(i); };

  /* ---------- rendering a session ---------- */
  const canGo = !!(S && logoView && slots.some(Boolean));
  const needSetup = !club.trim() ? "Type the customer name first" : !rep ? "Pick the sales rep (or House account) first" : "";
  const renderOpts = useCallback(() => ({ oneColor, logoScale: logoSize / 100, fur }), [oneColor, logoSize, fur]);
  // a design can carry its own fur lining (set in Edit); otherwise it uses the session fur
  const furOf = useCallback((spec) => (spec && spec.furId && furs.find((f) => f.id === spec.furId)) || fur, [furs, fur]);
  // a design can also carry its own logo size (set in Edit); otherwise the session slider applies
  const optsFor = useCallback((spec, o) => { const b = o || renderOpts(); return { ...b, fur: furOf(spec), logoScale: spec && spec.logoScale ? spec.logoScale : b.logoScale }; }, [renderOpts, furOf]);
  const renderSeq = useRef(0);
  // (re)draw the given designs one at a time so the first ones show up straight away
  const renderedAt = useRef(0);   // when the last full pass of drawing finished (designs that failed stay undrawn)
  const renderAll = useCallback(async (list, onlyUids) => {
    const s = studioRef.current, seq = ++renderSeq.current, o = renderOpts();
    setBusy(true);
    try {
    for (const d of list) {
      if (onlyUids && !onlyUids.has(d.uid)) continue;
      const df = furOf(d.spec); if (df && df !== o.fur) await ensureTiles([df]);
      crumb("render", { i: list.indexOf(d), n: list.length, design: d.spec.design });
      if (LOWMEM) await new Promise((r) => setTimeout(r, 120));   // tablets: a breath between designs so the browser can clear the last one's memory
      let r = null;
      try { r = await s.renderSpec(d.spec, optsFor(d.spec, o)); }
      catch (e) { console.error("[HeadcoverStudio] render failed", d.spec && d.spec.design, e); crumb("render failed", { design: d.spec && d.spec.design, err: String(e && e.message || e) }); }
      if (seq !== renderSeq.current) return;
      if (!r) continue;
      const at = list.indexOf(d);
      if (LOWMEM && Math.abs(at - idxRef.current) > 1) {   // off screen on a tablet: straight to compressed files, nothing big kept
        const thumb = thumbOf(r.canvas, 200), proof = await blobOf(r.canvas, "image/jpeg", 0.92), flat = await blobOf(r.flat, "image/jpeg", 0.92);
        r.canvas.width = r.canvas.height = 0; r.flat.width = r.flat.height = 0;
        if (proof) { PARKED.set(d.uid, { proof, flat }); setDesigns((cur) => cur.map((x) => (x.uid === d.uid ? { ...x, canvas: null, flat: null, parked: true, thumb, outside: r.outside } : x))); continue; }
      }
      setDesigns((cur) => cur.map((x) => (x.uid === d.uid ? { ...x, canvas: r.canvas, flat: r.flat, thumb: thumbOf(r.canvas, 200), outside: r.outside } : x)));
    }
    } finally {
      // never leave the studio stuck "busy" (that greys out Design covers) when a render throws or the tab runs low on memory
      if (seq === renderSeq.current) { setBusy(false); renderedAt.current = Date.now(); }
    }
  }, [renderOpts, furOf, optsFor]);

  // Design covers / Redesign / Create new ones. The batch has one place per product design + colorway.
  // A locked design keeps its place; every other place gets a design (a new combination of the picks
  // when "Create new ones" is pressed, falling back to the current one if no new combination exists).
  /* Belts and key fobs in a session (Design covers, or "+ Belts & key fobs"): the logos picked for them, or the
     session's own logo when none were. The AI charts each one, then each stock background becomes its own design,
     drawn by the Needlepoint Studio out of sight, in the picked threads or the session's colours. They are added
     after the headcovers. */
  const hcNpLogo = async () => {   // the session's logo (the club's own, not a stitched stand-in) as a needlepoint logo
    const c = npHcOrig.current || logoView; if (!c) return null;
    const file = await canvasFile(c, "logo.png");
    return { id: npNewId(), file, url: URL.createObjectURL(file), hc: true };
  };
  const seedNpLogo = async () => {   // start from the session's logo, so it can be split or have others added to it
    if (npLogos.length) return;
    const g = await hcNpLogo(); if (g) setNpLogos((L) => (L.length ? L : [g]));
  };
  useEffect(() => {   // another logo in the session: the copy (or its parts) made from the old one goes
    if (!npHcOrig.current) setNpLogos((L) => (L.some((g) => g.hc) ? L.filter((g) => !g.hc) : L));
  }, [logoView]);
  const resetNp = () => {   // another customer's session: none of the last one's needlepoint picks
    setNpLogos([]); setNpColors([]); setNpSplit(null); setNpBatch(false); npHcOrig.current = null; setNpHcLogo(null);
  };
  const readNpLogos = async (list) => {
    const logos = [];
    for (const g of list) {
      if (g.lib) { logos.push({ lib: g.lib }); continue; }
      const canvas = await new Promise((res) => {
        const u = URL.createObjectURL(g.file), im = new Image();
        im.onload = () => { const c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext("2d").drawImage(im, 0, 0); URL.revokeObjectURL(u); res(c); };
        im.onerror = () => { URL.revokeObjectURL(u); res(null); };
        im.src = u;
      });
      if (!canvas) { showToast("One of the logos couldn't be opened. Remove it and add it again."); return null; }
      logos.push({ logo: canvas });
    }
    return logos;
  };
  const startNpFlow = (want, logos, more) => setNpFlow({ want, k: 0, opts: [], steps: logos.map((_, li) => ({ product: "belt", li })), logos, editing: logos[0].lib || null, ...more });   // key fobs use each belt logo turned to the right
  const makeNpOptions = async (pick, threads = [], add = false) => {   // add: always new designs, never in place of belts already here
    const m = pick || npMake, want = [m.belt && "belt", m.fob && "key-fob"].filter(Boolean);
    if (!want.length) return;
    const list = npLogos.length ? npLogos : [await hcNpLogo()].filter(Boolean);
    if (!list.length) { showToast("Add the needlepoint logo first."); return; }
    const logos = await readNpLogos(list);
    if (logos) startNpFlow(want, logos, { colors: threads, session: true, add });
  };
  // a draft picked and numbered: adjust it in the stitch editor (the belt logo reused on key fobs is already adjusted)
  // adjust a batch's logo again: the editor opens on it, and that product's designs are made again in their places
  useEffect(() => { setNpMade({}); }, [sessionId]);   // another session: its own batches
  const adjustNpAgain = (product) => { const o = npMade[product]; if (!o) return; setNpBatch(false); setNpFlow({ want: [product], k: 0, opts: [], lib: o, editing: o, colors: o.threads, session: true, setNo: o.setNo }); };
  // a flow is a list of steps, each one logo charted for one product (several logos: each logo, belt then key fob)
  // only the belt logo is charted: key fobs use it turned 90° to the right
  const npSteps = (f) => f.steps || [{ product: "belt", li: 0 }];
  const npSrc = (f, k = f.k) => (f.logos ? f.logos[npSteps(f)[k].li] : { logo: f.logo, lib: f.lib });
  const onNpFlowPick = (opt, reused) => { const f = npFlow; if (!f) return; if (reused) npFlowDone(opt); else setNpFlow({ ...f, editing: opt }); };
  const npFlowDone = (opt) => {   // this product's logo is final: on to the next product, or make every design
    const f = npFlow; if (!f) return;
    const opts = [...f.opts, opt];
    if (f.k + 1 < npSteps(f).length) { setNpFlow({ ...f, k: f.k + 1, opts, editing: npSrc(f, f.k + 1).lib || null }); return; }
    setNpFlow(null);
    buildNpQueue(f.want, opts, f.steps, f.colors, f);
  };
  const npEdited = ({ cells, palette }) => {   // the editor's grid, trimmed to the stitches, back in the AI draft's shape
    const used = (r) => r.some((v) => v >= 0);
    const top = cells.findIndex(used), bottom = cells.length - 1 - [...cells].reverse().findIndex(used);   // only the empty edges go; gaps inside stay
    if (top < 0) { showToast("The logo is empty."); return; }
    let rows = cells.slice(top, bottom + 1);
    let x0 = Infinity, x1 = -1; rows.forEach((r) => r.forEach((v, i) => { if (v >= 0) { x0 = Math.min(x0, i); x1 = Math.max(x1, i); } }));
    rows = rows.map((r) => r.slice(x0, x1 + 1));
    npFlowDone({ cells: rows, palette: palette.map((p) => ({ code: p.code, name: p.name, hex: p.hex })), rows: rows.length, cols: rows[0].length });
  };
  const buildNpQueue = async (want, opts, steps, colorPick, { session, add, setNo = 1 } = {}) => {
    const st = steps || [{ product: "belt", li: 0 }];
    const oneLogo = new Set(st.map((x) => x.li)).size === 1;
    let close = () => {};
    const loadStep = (step) => setNpLoad((v) => (v ? { ...v, step } : v));   // hidden: stays hidden
    try {
      setNpLoad({ what: want.length > 1 ? "belts and key fobs" : want[0] === "belt" ? "belts" : "key fobs", logos: opts, step: 0 });
      setCustomBusy("Belts and key fobs: opening the Needlepoint Studio…");
      const dmc = await axios.get(`${API_ROOT}/needlepoint/dmc`, { withCredentials: true }).then((r) => r.data.threads || []).catch(() => []);
      if (!dmc.length) throw new Error("Your DMC thread chart is empty, so there are no threads to use. Add threads in the Needlepoint Studio first.");
      const o = await openNpKit(API_ROOT, club.trim()); close = o.close;
      // the threads picked; else the session's colors (in a session that has some); else the logos' own
      const picked = colorPick && colorPick.length ? colorPick.map((c) => c.hex) : !steps || session ? slots.filter(Boolean).map((m) => m.hex) : [];
      const colors = picked.length ? picked : npAutoColors(opts);
      const bgs = npBackgrounds(colors, picked.length > 0);   // a camo for each color picked
      // belts first, then key fobs: each product's designs are all made, then kept on the server several at a time
      // and put on the strip together
      let made = 0;
      // a design saved under a name already in the session takes that one's place (how "Adjust the logo again" works).
      // Added belts get names of their own, so an earlier set stays: "Solid belt", then "Solid belt set 2"
      const suffix = (n) => (n > 1 ? `set ${n}` : "");
      if (add) {
        const used = new Set(designsLive.current.map((d) => d.spec.custom && d.spec.custom.np && Number((/ (?:belt|key fob) set (\d+)\b/i.exec(d.spec.custom.np.path || "") || [0, 1])[1])).filter(Boolean));
        while (used.has(setNo)) setNo++;
      }
      for (const [k, product] of want.entries()) {
        const what = product === "belt" ? "belts" : "key fobs", files = [];
        // every logo on every stock background; with two or more logos, belts that alternate them too
        const belts = st.map((x, i) => (x.product === "belt" ? opts[i] : null)).filter(Boolean);
        let mine = belts;
        if (product === "key-fob") {   // each belt logo turned 90° to the right; one too big for a key fob is left off it
          mine = belts.map(npTurnRight).filter((o) => o.cols <= NP_WRAP.cols && o.rows <= NP_WRAP.rows);   // too long for one side: it wraps
          if (mine.length < belts.length) showToast(mine.length ? "One logo is too big for a key fob turned on its side, so it's on belts only." : "The logo is too big for a key fob turned on its side, so no key fobs were made.", null, null, 9000);
          if (!mine.length) continue;
        }
        const jobs = [];
        mine.forEach((one, n) => bgs.forEach((bg) => jobs.push({ opts: [one], on: [n], bg, tag: mine.length > 1 ? `logo ${n + 1}` : "" })));
        if (product === "belt" && mine.length > 1) bgs.filter((b) => NP_ALT_BACKGROUNDS.includes(b.id)).forEach((bg) => {
          jobs.push({ opts: mine, on: mine.map((_, i) => i), bg, tag: "alternating logos" });
        });
        // one at a time: each design (about 3 MB with its pictures) is made, then saved and let go while the next
        // is made. Holding them all at once (70 MB and more) made Safari on a phone reload the page.
        let saving = null;
        // the first one opens the designs; the rest arrive in the background, so whatever you're doing isn't interrupted
        const keep = (file) => addNeedlepointDesigns("Needlepoint Belt", [file], "", { quiet: true, silent: true, background: made > 0 })
          .then((added) => { made += (added || []).length; if (made) setNpLoad(null); }).catch(() => {});
        for (const [j, job] of jobs.entries()) {
          setCustomBusy(`Making the ${what}: ${j + 1} of ${jobs.length}…`);
          if (!made && j === 0) loadStep(1);
          let file = null;
          try {
            const { pkg, fileName } = await buildNpDesign(o.kit, { opts: job.opts, wrap: product === "key-fob" && job.opts[0].rows > NP_FOB.rows, set: mine, on: job.on, product, bg: job.bg, tag: [suffix(setNo), job.tag].filter(Boolean).join(" "), club: club.trim(), colors, threads: dmc });
            file = new File([JSON.stringify(pkg)], fileName, { type: "application/json" });
          } catch (e) { console.warn("[HeadcoverStudio] needlepoint option", job.bg.id, e); }
          if (saving) await saving;   // the one before is saved before this one starts saving
          if (file && !made) loadStep(2);
          saving = file ? keep(file) : null;
          files.length = 0;
        }
        if (saving) await saving;
      }
      close(); close = () => {};
      if (designs.length || made) setView("review");
      if (!made) throw new Error("None of the belts or key fobs could be added. Try again.");
      const kinds = `${want.length > 1 ? "belt and key fob" : want[0] === "belt" ? "belt" : "key fob"} designs`;
      if (oneLogo) {
        setNpMade((m) => { const n = { ...m }; st.forEach((x, k) => { if (opts[k]) n[x.product] = { ...opts[k], threads: colorPick || [], setNo }; }); return n; });
        showToast(`Made ${made} ${kinds}.`,
          () => { setNpMake({ belt: want.includes("belt"), fob: want.includes("key-fob") }); setNpBatch(true); }, "Adjust the logo again", 12000);
      } else showToast(`Made ${made} ${kinds}. Tap any one to change it in the Needlepoint Studio.`);
    } catch (e) {
      showToast((e.response && e.response.data && e.response.data.error) || e.message || "The belts and key fobs couldn't be made.");
    } finally { close(); setCustomBusy(null); setNpLoad(null); }
  };
  const openQueued = (i, note) => {   // design i of the queue opens in the Needlepoint Studio; Save adds it and opens the next
    const q = npQueue.current; if (!q) return;
    if (i >= q.items.length) { npQueue.current = null; setNpEd(null); if (designs.length) setView("review"); showToast(note || "That's all the belts and key fobs."); return; }
    q.i = i; const it = q.items[i];
    setNpEd({ key: Date.now(), seed: "np-open:" + JSON.stringify({ contents: JSON.stringify(it.pkg), filePath: npPathOf(it.fileName), name: it.fileName }),
      queue: { i, n: q.items.length, label: it.label }, saved: note || "" });
  };
  const addRestQueued = async () => {   // the rest go in as they are, without opening each one
    const q = npQueue.current; if (!q) return;
    const rest = q.items.slice(q.i); let made = 0;
    setNpEd(null); npQueue.current = null;
    try {
      for (const [k, it] of rest.entries()) {
        setCustomBusy(`Adding belts and key fobs: ${k + 1} of ${rest.length}…`);
        const added = await addNeedlepointDesigns("Needlepoint Belt", [new File([JSON.stringify(it.pkg)], it.fileName, { type: "application/json" })], "", { quiet: true });
        if (added && added.length) made++;
      }
    } finally { setCustomBusy(null); }
    if (designs.length) setView("review");
    showToast(`Added ${made} belt and key fob designs.`);
  };
  const npLibToLogo = (clip) => {   // a saved needlepoint logo as a grid + a small picture of it
    const L = clip.layers && clip.layers[0] && clip.layers[0].logo; if (!L) return null;
    const cells = L.sourceCells.map((r) => [...r]), palette = clip.colors.map((c) => ({ code: c.code, name: c.name, hex: c.hex }));
    const px = 8, c = document.createElement("canvas"); c.width = cells[0].length * px; c.height = cells.length * px;
    const x = c.getContext("2d"); cells.forEach((r, ry) => r.forEach((v, rx) => { if (v >= 0 && palette[v]) { x.fillStyle = palette[v].hex; x.fillRect(rx * px, ry * px, px, px); } }));
    return { lib: { cells, palette, rows: cells.length, cols: cells[0].length }, url: c.toDataURL("image/png") };
  };
  const npNewId = () => `l${Date.now()}${Math.random().toString(16).slice(2, 6)}`;
  const addNpLogoFile = async (f) => {
    if (!f) return;
    if (npLogos.length >= 3) { showToast("Up to 3 logos. Remove one first."); return; }
    try { const png = await vectorLogo(f); setNpLogos((L) => (L.length >= 3 ? L : [...L, { id: npNewId(), file: png, url: URL.createObjectURL(png) }])); }
    catch (er) { showToast(er.message || "That file couldn't be read."); }
  };
  const addNpLibLogo = (clip) => {
    setNpLibPick(false);
    const got = npLibToLogo(clip); if (!got) return;
    setNpLogos((L) => (L.length >= 3 ? L : [...L, { id: npNewId(), ...got }]));
  };
  /* Split: the art and the text (or year) under or beside it become separate logos, so belts can alternate them */
  const npGridLogo = ({ cells, palette }) => {   // a stitch grid as a logo + a small picture of it
    const px = 8, c = document.createElement("canvas"); c.width = cells[0].length * px; c.height = cells.length * px;
    const x = c.getContext("2d"); cells.forEach((r, ry) => r.forEach((v, rx) => { if (v >= 0 && palette[v]) { x.fillStyle = palette[v].hex; x.fillRect(rx * px, ry * px, px, px); } }));
    return { lib: { cells, palette, rows: cells.length, cols: cells[0].length }, url: c.toDataURL("image/png") };
  };
  const openNpSplit = async (g) => {
    setNpSplit({ id: g.id, busy: true });
    try {
      const options = g.lib ? splitStitches(g.lib).map((o) => { const logos = o.grids.map(npGridLogo); return { ...o, logos, urls: logos.map((l) => l.url) }; })
        : (await splitLogo(g.file)).options.map((o) => ({ ...o, urls: o.logos.map((c) => c.toDataURL("image/png")) }));
      if (!options.length) { setNpSplit(null); showToast("This logo is all one piece, so there's nothing to split."); return; }
      setNpSplit({ id: g.id, options });
    } catch (e) { setNpSplit(null); showToast(e.message || "That logo couldn't be split."); }
  };
  const useNpSplit = async (opt) => {
    const sp = npSplit; if (!sp || !sp.options) return;
    const i = npLogos.findIndex((x) => x.id === sp.id); if (i < 0) { setNpSplit(null); return; }
    const room = 3 - (npLogos.length - 1);
    if (opt.logos.length > room) { showToast(`That makes ${opt.logos.length} logos and there's room for ${room}. Remove a logo first, or pick another split.`); return; }
    const from = npLogos[i].hc ? { hc: true } : {};
    const fresh = await Promise.all(opt.logos.map(async (c, k) => {
      if (opt.grids) return { id: npNewId(), ...c, part: true };
      const f = await canvasFile(c, `logo part ${k + 1}.png`); return { id: npNewId(), file: f, url: URL.createObjectURL(f), part: true, ...from };
    }));
    setNpLogos((L) => { const j = L.findIndex((x) => x.id === sp.id); if (j < 0) return L; if (L[j].file) URL.revokeObjectURL(L[j].url); return [...L.slice(0, j), ...fresh, ...L.slice(j + 1)].slice(0, 3); });
    setNpSplit(null);
    showToast(opt.logos.length > 1 ? `Split into ${opt.logos.length} logos. Belts will alternate them.` : "Using that part as the logo.");
  };
  const removeNpLogo = (id) => setNpLogos((L) => { const g = L.find((x) => x.id === id); if (g && g.file) URL.revokeObjectURL(g.url); return L.filter((x) => x.id !== id); });
  const moveNpLogo = (i, d) => setNpLogos((L) => { const j = i + d; if (j < 0 || j >= L.length) return L; const n = [...L]; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const pasteNpLogo = async () => {
    try {
      const items = await navigator.clipboard.read();
      for (const it of items) { const t = it.types.find((x) => x.startsWith("image/")); if (t) { const b = await it.getType(t); addNpLogoFile(new File([b], "logo.png", { type: t })); return; } }
      showToast("No picture on the clipboard. Press and hold the logo → Copy, then tap Paste again.");
    } catch { showToast(isTouch ? "Paste didn't work here. Save the logo to Photos, then tap Photo / file." : "Press Ctrl+V to paste the logo."); }
  };
  const useNpDrop = async (it) => {
    try {
      const r = await axios.get(`${API_ROOT}/logo-drop/${tvCode}/file/${it.id}`, { responseType: "blob", withCredentials: true, timeout: 60000 });
      setDropUsed((p) => (p.includes(it.id) ? p : [...p, it.id]));
      if (it.name && !club.trim()) setClub(it.name);
      await addNpLogoFile(new File([r.data], it.file || "logo", { type: it.type }));
    } catch { showToast("Couldn't open that logo. Try again."); }
  };
  npPasteTo.current = npBatch || (view === "setup" && studioKind === "needlepoint") ? addNpLogoFile : null;
  const npNeed = needSetup || (!npLogos.length ? "Add at least one logo" : !(npWant.belt || npWant.fob) ? "Pick belts, key fobs or both" : "");
  const designBelts = async () => {
    if (npNeed) { showToast(npNeed); return; }
    const want = [npWant.belt && "belt", npWant.fob && "key-fob"].filter(Boolean);
    const logos = await readNpLogos(npLogos);
    if (logos) startNpFlow(want, logos, { colors: npColors });
  };
  const designCovers = async () => { await buildBatch({ fresh: true }); makeNpOptions(); };

  const buildBatch = useCallback(async ({ fresh = false, next = false } = {}) => {
    const s = studioRef.current;
    if (!s || !s.hasLogo() || !slots.some(Boolean)) return;
    crumb("design covers", { products: products.join(","), fresh, next });
    const base = await s.plan({ slots, swapped, products, variant: 0 });
    const place = (sp) => `${sp.tpl}|${sp.kind}|${(sp.quilt && sp.quilt.pattern) || sp.numberSlot || ""}|${sp.cw}`;
    // designs are locked to start; Design covers and Create new ones still remake those untouched since (autoLock),
    // and keep the ones edited, ordered or locked by hand
    const keeps = (d) => d.locked && !d.autoLock;
    const locked = designs.filter(keeps);
    const used = new Set(locked.map((d) => specKey(d.spec)));
    const current = new Map(designs.filter((d) => !keeps(d)).map((d) => [place(d.spec), d]));
    const v = fresh ? 0 : variant;
    const pools = [];   // later orderings of the picks, fetched as needed
    const poolAt = async (k) => { while (pools.length <= k) pools.push(await s.plan({ slots, swapped, products, variant: v + pools.length + 1 })); return pools[k]; };
    const list = [];
    for (const sp of base) {
      const here = locked.filter((d) => place(d.spec) === place(sp));
      if (here.length) { here.forEach((d) => list.push(d)); continue; }
      let pick = null;
      if (next) {
        const avoid = current.get(place(sp));
        for (let k = 0; k < 24 && !pick; k++) {
          const cand = (await poolAt(k)).find((x) => place(x) === place(sp));
          if (cand && !used.has(specKey(cand)) && (!avoid || specKey(avoid.spec) !== specKey(cand))) pick = cand;
        }
        if (!pick && avoid) { list.push(avoid); used.add(specKey(avoid.spec)); continue; }   // no new combination for this one
      }
      pick = pick || (!used.has(specKey(sp)) ? sp : null);
      if (!pick) continue;
      used.add(specKey(pick));
      list.push({ uid: uid(), spec: pick, orig: pick, locked: true, autoLock: true });   // locked to start (Justin deletes the ones he doesn't want)
    }
    locked.filter((d) => !list.includes(d)).forEach((d) => list.push(d));   // locked designs from products no longer selected
    if (next) setVariant((x) => x + 1);
    else if (fresh) setVariant(0);
    crumb("batch ready", { n: list.length });
    setDesigns(list);
    setIdx(0);
    setView("review");
    setEditing(false); setPickRole(null);
    if (!sessionId) setSessionId(newId());
    setStatus(`${list.length} designs${locked.length ? ` · ${locked.length} locked kept` : ""}`);
    renderAll(list, new Set(list.filter((d) => !drawn(d)).map((d) => d.uid)));
  }, [slots, swapped, products, variant, designs, sessionId, renderAll]);

  /* + Design: one design of a style you pick, on a product you pick, added to the end of the strip in the session's
     colors. Nothing else in the session changes. A style that needs a photo (Painted Course) asks for it first. */
  const baseName = (n) => String(n || "").replace(/\s+\d+$/, "");
  const stylesFor = async (product) => {
    const s = studioRef.current;
    const specs = await s.plan({ slots, swapped, products: [product], variant: 0 });
    const names = [...new Set(specs.map((sp) => baseName(sp.name)))];
    if (s.paintedProducts().includes(product) && !names.includes("Painted Course")) names.push("Painted Course");
    return names;
  };
  const openAddOne = async (product) => {
    const s = studioRef.current;
    if (!s || !s.hasLogo() || !slots.some(Boolean)) return showToast("Add the club's logo and colors first.");
    const p = product || (cur && cur.spec.product) || products[0] || S.products[0];
    setAddOne({ product: p, styles: null, busy: false });
    const styles = await stylesFor(p);
    setAddOne((a) => (a && a.product === p ? { ...a, styles } : a));
  };
  const addOneDesign = async (style, photo) => {
    const s = studioRef.current, product = addOne && addOne.product;
    if (!s || !product) return;
    if (style === "Painted Course" && !s.hasCourse()) {
      if (!photo) { addPhoto.current.dataset.style = style; addPhoto.current.click(); return; }
      await loadCourse(photo, true);
      if (!s.hasCourse()) return;
    }
    setAddOne((a) => a && { ...a, busy: true });
    const used = new Set(designs.map((d) => specKey(d.spec)));
    let pick = null, first = null;
    for (let v = 0; v < 12 && !pick; v++) {   // a colour combination the session doesn't have yet, if there is one
      const cands = (await s.plan({ slots, swapped, products: [product], variant: v })).filter((sp) => baseName(sp.name) === style);
      first = first || cands[0] || null;
      pick = cands.find((sp) => !used.has(specKey(sp))) || null;
    }
    pick = pick || first;
    if (!pick) { setAddOne((a) => a && { ...a, busy: false }); return showToast(`No ${style} for the ${product}.`); }
    const d = { uid: uid(), spec: pick, orig: pick, locked: true, autoLock: true };
    const next = [...designs, d];
    setDesigns(next); setIdx(next.length - 1); setEditing(false); setPickRole(null);
    setAddOne(null);
    renderAll(next, new Set([d.uid]));
    showToast(`Added ${style} on the ${product}.`);
  };

  // settings that change every render (fur, logo size, thread, logo edits): redraw the whole session
  const rerenderTimer = useRef(null);
  useEffect(() => {
    if (!designs.length || logoEdit) return;   // logo edits show up on the covers when Save is pressed
    clearTimeout(rerenderTimer.current);
    rerenderTimer.current = setTimeout(() => renderAll(designs), 150);
  }, [oneColor, furId, logoSize, logoView, !!logoEdit]);

  const cur = designs[idx] || null;
  // logo sizes show in inches: a design whose pattern isn't in memory yet is loaded once, then measured
  const [, setInchTick] = useState(0);
  const curIn = S && cur && editing && cur.spec.kind !== "custom" ? S.logoInches(cur.spec, logoSize / 100) : null;
  const needInches = !!(S && cur && editing && !curIn && cur.spec.kind !== "custom" && cur.spec.tpl);
  useEffect(() => {
    if (!needInches) return undefined;
    let on = true;
    S.logoInchesReady(cur.spec).then(() => on && setInchTick((n) => n + 1)).catch(() => {});
    return () => { on = false; };
  }, [needInches, cur && cur.uid]);
  // custom art: is it a main + secondary logo layout the studio can put on the other products by itself?
  const artSrcKey = cur && cur.spec.kind === "custom" && cur.spec.custom && !(S && S.isNeedlepoint(cur.spec.product))
    ? `${cur.spec.custom.auto ? cur.spec.custom.auto.from : cur.spec.custom.fileId}|${JSON.stringify(cur.spec.custom.auto ? cur.spec.custom.auto.fromFit : cur.spec.custom.fit)}` : "";
  useEffect(() => {
    if (!artSrcKey || !S || !cur) return undefined;
    let gone = false;
    const id = artSrcKey.split("|")[0];
    const t = setTimeout(() => {
      S.describeCustom(cur.spec).then((r) => { if (!gone && (r.ok || r.reason !== "loading")) setArtKind({ id, ...r }); }).catch(() => {});
    }, 300);
    return () => { gone = true; clearTimeout(t); };
  }, [artSrcKey, S]);
  const tvCanvas =cur ? (flatView && cur.flat ? cur.flat : cur.canvas) : null;
  /* Instant on the TV: each design's TV picture is sent ahead (the one on screen first, then its neighbours), and a
     swipe only says "show this one". A picture is known by a key that changes whenever what it shows changes. */
  const tvSentKeys = useRef(new Set());
  const tvBusy = useRef(false);
  const tvWant = useRef(null);
  const tvAbort = useRef(null);   // a picture sent ahead is dropped the moment you swipe, so "show" goes first
  useEffect(() => { tvSentKeys.current = new Set(); }, [tvOn, tvCode]);
  const tvPageOf = (d) => (d ? (flatView && d.flat ? d.flat : d.canvas) : null);
  const tvKeyOf = (d, i) => {
    const pg = tvPageOf(d);
    if (!pg) return null;
    if (!pg.__tvId) pg.__tvId = Math.random().toString(36).slice(2, 10);
    let h = 0; const sig = designs.map((x) => x.uid + (x.thumb ? x.thumb.length : 0)).join("|") + club.trim();
    for (let k = 0; k < sig.length; k++) h = (h * 31 + sig.charCodeAt(k)) | 0;
    return `${pg.__tvId}-${i}-${(h >>> 0).toString(36)}`;
  };
  const tvMetaOf = (d, i) => ({ layout: "tv", name: d.spec.name, product: specLabel(d.spec), club: club.trim(), n: i + 1, total: designs.length });
  useEffect(() => {
    if (!tvOn || tvMode !== "designs" || !tvCanvas) return undefined;   // the current design goes to the TV from any screen of the Studio
    const order = [idx, idx + 1, idx - 1, idx + 2, idx - 2].filter((i) => i >= 0 && i < designs.length && tvPageOf(designs[i]));
    const jobs = order.map((i) => ({ i, d: designs[i], key: tvKeyOf(designs[i], i) })).filter((j) => j.key);
    const near = jobs.slice(1).map((j) => j.key);
    tvWant.current = { jobs, near, show: jobs[0] };
    if (tvAbort.current) tvAbort.current.abort();
    const post = (url, body, json) => axios.post(url, body, { withCredentials: true, timeout: 60000, ...(json ? {} : {}) });
    const run = async () => {
      if (tvBusy.current) return;   // the running pass picks up the newest wish when it finishes this picture
      tvBusy.current = true;
      try {
        for (;;) {
          const want = tvWant.current;
          if (!want || !want.show) break;
          const { show } = want;
          if (tvSentKeys.current.has(show.key) && !want.shown) {
            want.shown = true;
            setTvSent("sending");
            try { await post(`${API_ROOT}/studio-tv/${tvCode}/show`, { key: show.key, meta: tvMetaOf(show.d, show.i), near: want.near }); setTvSent("ok"); }
            catch (e) { if (e && e.response && e.response.status === 409) { tvSentKeys.current.delete(show.key); want.shown = false; continue; } setTvSent("failed"); }
          }
          const next = !tvSentKeys.current.has(show.key) ? show : want.jobs.find((j) => !tvSentKeys.current.has(j.key));
          if (!next) break;
          const isShow = next === show;
          const close = next.d.spec.kind === "patch" && tvPageOf(next.d) === next.d.canvas ? await S.patchPicture(next.d.spec, CLOSE_PX).catch(() => null) : null;
          const frame = await tvFrame(tvPageOf(next.d), designs, next.i, club.trim(), close).catch(() => null);
          const blob = frame && await new Promise((res) => frame.toBlob(res, "image/jpeg", 0.88));
          if (!blob) { tvSentKeys.current.add(next.key); continue; }
          const fd = new FormData();
          fd.append("image", blob, "design.jpg");
          if (isShow && tvWant.current === want) { fd.append("show", "1"); fd.append("meta", JSON.stringify(tvMetaOf(next.d, next.i))); fd.append("near", JSON.stringify(want.near)); }
          if (isShow) setTvSent("sending");
          const ctl = isShow ? null : new AbortController();
          tvAbort.current = ctl;
          try {
            await axios.post(`${API_ROOT}/studio-tv/${tvCode}/frame/${next.key}`, fd, { withCredentials: true, timeout: 60000, ...(ctl ? { signal: ctl.signal } : {}) });
            tvSentKeys.current.add(next.key);
            if (isShow) { want.shown = tvWant.current === want; setTvSent("ok"); }
          } catch (e) {
            if (ctl && ctl.signal.aborted) continue;   // swiped: go straight to the new design
            if (isShow) setTvSent("failed");
            break;
          } finally { if (tvAbort.current === ctl) tvAbort.current = null; }
        }
      } finally { tvBusy.current = false; }
    };
    run();
    return undefined;
  }, [tvOn, tvMode, tvCanvas, view, idx, designs, flatView, club]);
  useEffect(() => {
    if (!tvOn || tvMode !== "screen" || !ready || !rootRef.current) return undefined;
    tvSentKeys.current = new Set();   // back to designs later: send them again
    return startTvMirror({ root: rootRef.current, code: tvCode, apiRoot: API_ROOT, onState: setTvSent });
  }, [tvOn, tvMode, tvCode, ready]);
  const updateDesign = (u, patch) => setDesigns((p) => p.map((d) => (d.uid !== u ? d
    : { ...d, ...patch, ...(patch.spec || patch.order || patch.memo || "locked" in patch ? { autoLock: false } : {}) })));   // touched: it stays put
  const toggleLock = (d) => d && updateDesign(d.uid, { locked: !d.locked });
  // low-memory devices: park the full-size pictures of designs that are off screen, unpack the ones coming on
  const parking = useRef(new Set());
  useEffect(() => {
    if (!LOWMEM) return;
    designs.forEach((d, i) => {
      const near = Math.abs(i - idx) <= 1;
      if (parking.current.has(d.uid)) return;
      if (!near && d.canvas) {
        const c = d.canvas, f = d.flat; parking.current.add(d.uid);
        (async () => {
          try {
            const proof = await blobOf(c, "image/jpeg", 0.92), flat = f ? await blobOf(f, "image/jpeg", 0.92) : null;
            if (proof) { PARKED.set(d.uid, { proof, flat });
              setDesigns((p) => p.map((x) => (x.uid === d.uid && x.canvas === c ? { ...x, canvas: null, flat: null, parked: true } : x))); }
          } finally { parking.current.delete(d.uid); }
        })();
      } else if (near && !d.canvas && d.parked && PARKED.has(d.uid)) {
        parking.current.add(d.uid);
        (async () => {
          try {
            const u = await unparked(d);
            setDesigns((p) => p.map((x) => (x.uid === d.uid && !x.canvas ? { ...x, canvas: u.canvas, flat: u.flat } : x)));
          } finally { parking.current.delete(d.uid); }
        })();
      }
    });
  }, [designs, idx]);
  // quantity + due date per design, for the order form. A quantity means the customer wants it, so it gets locked.
  const setOrder = (d, patch) => {
    if (!d) return;
    const order = { qty: "", due: "", ...(d.order || {}), ...patch };
    updateDesign(d.uid, { order, ...(Number(order.qty) > 0 ? { locked: true } : {}) });
  };
  const weeksOut = (w) => { const t = new Date(); t.setDate(t.getDate() + w * 7); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
  const dueForAll = (due) => setDesigns((p) => p.map((d) => (d.locked || Number(d.order?.qty) > 0 ? { ...d, order: { qty: "", ...(d.order || {}), due } } : d)));
  const removeDesign = (d) => {
    if (!d) return;
    const at = designs.findIndex((x) => x.uid === d.uid);
    setDesigns((p) => {
      let n = p.filter((x) => x.uid !== d.uid);
      if (d.letter && n.some((x) => x.letter === d.letter && x.variant)) {   // one of a design's product pages
        const g = n.filter((x) => x.letter === d.letter), base = g.find((x) => !x.variant) || g[0];
        const wants = (d.wants || base.wants || []).filter((w) => w.product !== d.spec.product);
        n = n.map((x) => (x === base ? { ...x, variant: undefined, follow: undefined, followSig: undefined, baseSig: undefined, wants, wantsAll: d.wantsAll || x.wantsAll } : x));
      } else if (d.letter && d.variant) {
        n = n.map((x) => (x.letter === d.letter && x.wants ? { ...x, wants: x.wants.filter((w) => w.product !== d.spec.product) } : x));
      }
      return n;
    });
    setIdx((i) => Math.max(0, Math.min(i, designs.length - 2)));
    setEditing(false); setPickRole(null);
    showToast(`Deleted ${d.spec.design} ${d.spec.cw}`, () => {
      setDesigns((p) => { const n = [...p]; n.splice(at, 0, d); return n; });
      setIdx(at);
    });
  };
  // ---- custom art designs (course drawings, hole maps, mascots): the finished layout is uploaded and kept in
  // Drive (Design/CustomArt); the studio draws the 3D proof from a small copy, the order uses the full file ----
  const uploadCustomArt = async (file) => {
    const up = await slimForUpload(file);   // a PSD goes up without its layers (the server only reads the composite)
    const fd = new FormData(); fd.append("file", up, file.name || "art"); fd.append("club", club.trim());
    const r = await axios.post(`${API_ROOT}/headcover-studio/custom-art`, fd, { withCredentials: true, timeout: 600000 });
    if (!r.data?.fileId) throw new Error(r.data?.error || "The art didn't upload.");
    const img = await loadImage(r.data.preview);
    S.setCustomArt(r.data.fileId, img);
    return { ...r.data, img };
  };
  // after reopening a session: fetch the art the custom designs need before drawing them
  const loadCustomArtFor = async (list) => {
    const srcId = (C) => (C.auto ? C.auto.from : C.fileId);   // a page laid out from another product's art needs that art
    const ids = [...new Set(list.filter((d) => d.spec && d.spec.kind === "custom" && d.spec.custom && srcId(d.spec.custom) && !S.customArt(srcId(d.spec.custom))).map((d) => srcId(d.spec.custom)))];
    await Promise.all(ids.map(async (id) => {
      try {
        const r = await axios.get(`${API_ROOT}/headcover-studio/custom-art/${id}?preview=1`, { responseType: "blob", withCredentials: true });
        const u = URL.createObjectURL(r.data); S.setCustomArt(id, await loadImage(u));
      } catch (e) {
        console.warn("[HeadcoverStudio] custom art not loaded", id, e);
        // a needlepoint page whose picture was never kept (left as a temporary one): its customer picture comes
        // from its saved Studio file instead, and is kept now
        const d = list.find((x) => x.spec && x.spec.custom && srcId(x.spec.custom) === id && x.spec.custom.np && x.spec.custom.np.pkg);
        if (!d) return;
        try {
          const r2 = await axios.get(`${API_ROOT}/headcover-studio/needlepoint-package/${d.spec.custom.np.pkg}/package`, { responseType: "text", withCredentials: true, timeout: 120000 });
          const pkg = typeof r2.data === "string" ? JSON.parse(r2.data) : r2.data;
          const png = pkg && pkg.order && pkg.order.customerViewPng; if (!png) return;
          const blob = await (await fetch(png)).blob(), file = new File([blob], `${d.spec.name || "Needlepoint"}.png`, { type: "image/png" });
          S.setCustomArt(id, await loadImage(URL.createObjectURL(blob)));
          queueArtUpload(d.uid, file, false);
        } catch (e2) { console.warn("[HeadcoverStudio] needlepoint picture not recovered", id, e2); }
      }
    }));
  };
  /* Add products: the same design (style, colours, options) on other products, as new pages right after this one */
  const SAME_KEYS_SKIP = new Set(["tpl", "product", "design", "name", "roles", "kind", "cw", "numberSlot", "custom", "logoAt", "logoBack"]);
  const sameDesignOn = (src, cand) => {   // cand: the plan's version of this design on the other product
    const roles = cand.roles.map((r, i) => { const m = src.roles.find((q) => q.label === r.label) || src.roles[i]; return m && m.mat ? { ...r, mat: m.mat } : r; });
    const sp = { ...cand, roles };
    Object.keys(src).forEach((k) => { if (!SAME_KEYS_SKIP.has(k) && src[k] !== undefined) sp[k] = src[k]; });
    if (src.kind === "number" && cand.number) {   // keep that club's own number (3 on a fairway) unless a custom one was typed
      const t = String((src.number && src.number.text) || "").trim();
      sp.number = { ...src.number, text: /^[0-9X]$/i.test(t) || !t ? cand.number.text : t };
    }
    return sp;
  };
  const sameDesignFor = async (src, p, ctx) => {   // this design on product p, or null when the plan has no match
    // uploaded custom art stays on the product it was made for: other products are drawn by hand when the club asks
    // ("we'll draw it for you"). The automatic main + secondary logo layout is off (Justin, Dec 15: not doing it right)
    if (src.kind === "custom") return null;
    const plan = await ((ctx && ctx.S) || S).plan({ slots: ctx ? ctx.slots : slots, swapped: ctx ? ctx.swapped : swapped, products: [p], variant: 0 });
    const same = (x) => x.kind === src.kind && (src.kind !== "quilted" || (x.quilt && src.quilt && x.quilt.pattern === src.quilt.pattern))
      && (!["stockcamo", "camotext"].includes(src.kind) || x.name === src.name);
    const cands = plan.filter(same), c = cands.find((x) => x.cw === src.cw) || cands[0];
    return c ? sameDesignOn(src, c) : null;
  };
  /* A customer's change request (Client Portal), applied as the session opens: a design they marked Not for us on
     every product comes out; each other design they answered on gets the products they picked (Driver, Fairway,
     Hybrid, Blade…) as its own pages, same letter, so Justin sees and changes exactly what they asked about. Those
     pages follow the design's main page until one is changed on its own (a smaller logo on just the Blade). */
  const applyAsk = async (list, ask, ctx) => {
    const by = {};
    const prodName = (p) => ({ "Blade Putter": "Blade", "Mallet Putter": "Mallet" }[p] || p);   // the portal's older names
    (ask.items || []).forEach((x) => { if (x && x.letter && x.product) (by[x.letter] = by[x.letter] || []).push({ ...x, product: prodName(x.product) }); });
    const rank = (p) => { const i = PORTAL_ORDER.indexOf(p); return i < 0 ? 99 : i; };
    const dropped = Object.keys(by).filter((L) => by[L].every((x) => x.reaction === "drop") && list.some((d) => d.letter === L));
    const droppedDesigns = list.filter((d) => dropped.includes(d.letter));
    let res = list.filter((d) => !dropped.includes(d.letter));
    let added = 0;
    const missing = [];
    for (const L of Object.keys(by)) {
      if (dropped.includes(L)) continue;
      const wants = [];
      by[L].filter((x) => x.reaction !== "drop").forEach((x) => { if (!wants.some((w) => w.product === x.product))
        wants.push({ product: x.product, qty: Number(x.qty) || 0, note: x.note || "", reaction: x.reaction || "", ...(x.asked ? { asked: true } : {}) }); });
      wants.sort((a, b) => rank(a.product) - rank(b.product));
      const prods = wants.map((w) => w.product);
      if (!prods.length) continue;
      // before Dec 9 (5 pm) the portal sent only the first product they tapped on a change with no quantities, so
      // those picks are only part of what they want: their portal keeps every product
      const partial = (!ask.createdAt || ask.createdAt < "2026-12-09T22:10") && wants.every((w) => !w.qty);
      let group = res.filter((d) => d.letter === L);
      let base = group.find((d) => !d.variant) || group[0];
      if (!base) continue;
      if (!prods.includes(base.spec.product) && base.spec.kind !== "custom") {
        // the design was sent on a product they didn't pick (Driver, when they want Fairway and Hybrid): it moves to their first pick
        const there = group.find((d) => d.spec.product === prods[0]);
        const sp = there ? there.spec : await sameDesignFor(base.spec, prods[0], ctx);
        if (sp) {
          const nb = { ...base, spec: sp, orig: sp, canvas: null, flat: null, thumb: null };
          res = res.filter((d) => d !== there).map((d) => (d === base ? nb : d));
          base = nb;
        }
      }
      // pages for products they no longer want go; then one page per product they picked
      res = res.filter((d) => !(d.letter === L && d !== base && !prods.includes(d.spec.product)));
      const nb = { ...base, wants, wantsAll: partial || undefined, variant: undefined, follow: undefined };
      res = res.map((d) => (d === base ? nb : d));
      base = nb;
      for (const p of prods) {
        if (res.some((d) => d.letter === L && d.spec.product === p)) continue;
        const sp = await sameDesignFor(base.spec, p, ctx);
        if (!sp) { missing.push(`${L} ${p}`); continue; }
        const v = { uid: uid(), spec: sp, orig: sp, locked: !!base.locked, letter: L, variant: true, follow: true, followSig: specSig(sp), baseSig: specSig(base.spec) };
        const last = res.reduce((at, d, i) => (d.letter === L ? i : at), -1);
        res.splice(last + 1, 0, v);
        added++;
      }
      // the product pages in the order a club thinks about them
      const mine = res.filter((d) => d.letter === L).sort((a, b) => rank(a.spec.product) - rank(b.spec.product));
      const first = res.findIndex((d) => d.letter === L);
      res = res.filter((d) => d.letter !== L);
      res.splice(first, 0, ...mine);
      const head = mine[0];
      if (head !== base && head) {   // the first product page is the design's main page (the one the others follow)
        res = res.map((d) => (d === head ? { ...d, variant: undefined, follow: undefined, wants, wantsAll: partial || undefined, followSig: undefined, baseSig: undefined }
          : d === base ? { ...d, variant: true, follow: false, wants: undefined, wantsAll: undefined } : d));
      }
    }
    return { list: res, dropped, droppedDesigns, added, missing };
  };
  // pages that follow their design's main page: redrawn when the main page changes; changed on their own, they stay
  const followBusy = useRef(false);
  useEffect(() => {
    if (!S || !designs.some((d) => d.variant && d.follow)) return undefined;
    const t = setTimeout(async () => {
      if (followBusy.current) return;
      followBusy.current = true;
      try {
        for (const v of designsLive.current.filter((d) => d.variant && d.follow)) {
          const base = designsLive.current.find((d) => d.letter === v.letter && !d.variant);
          if (!base) continue;
          if (specSig(v.spec) !== v.followSig) { updateDesign(v.uid, { follow: false }); continue; }   // changed on its own page
          const bs = specSig(base.spec);
          if (bs === v.baseSig) continue;
          const sp = await sameDesignFor(base.spec, v.spec.product);
          if (!sp) { updateDesign(v.uid, { baseSig: bs }); continue; }
          updateDesign(v.uid, { spec: sp, orig: sp, followSig: specSig(sp), baseSig: bs });
          const r = await S.renderSpec(sp, optsFor(sp));
          if (r) updateDesign(v.uid, { canvas: r.canvas, flat: r.flat, thumb: thumbOf(r.canvas, 200), outside: r.outside });
        }
      } catch (e) { console.warn("[HeadcoverStudio] following pages", e); }
      finally { followBusy.current = false; }
    }, 500);
    return () => clearTimeout(t);
  }, [designs]);
  const openAddProducts = async () => {
    if (!cur || !S) return;
    const src = cur.spec;
    if (src.kind === "custom") return showToast("Custom art is drawn for one product. Add another with + Custom design, or the club can ask for it and we'll draw it.");
    setAddProd({ uid: cur.uid, options: null, sel: [], custom: src.kind === "custom" });
    const options = [];
    for (const p of S.products) {
      if (p === src.product) continue;
      options.push({ product: p, spec: await sameDesignFor(src, p) });
    }
    setAddProd((v) => (v && v.uid === cur.uid ? { ...v, options } : v));
  };
  const confirmAddProducts = () => {
    const A = addProd; if (!A || !A.sel.length) return setAddProd(null);
    let at = designs.findIndex((d) => d.uid === A.uid);
    const base = designs[at];
    // a design already sent (it has its letter): the products go on as its own pages (tabs), same letter, following it
    const main = base && base.letter ? designs.find((d) => d.letter === base.letter && !d.variant) || base : null;
    const add = A.options.filter((o) => o.spec && A.sel.includes(o.product)).map((o) => (main
      ? { uid: uid(), spec: o.spec, orig: o.spec, locked: !!main.locked, letter: main.letter, variant: true, follow: true, followSig: specSig(o.spec), baseSig: specSig(main.spec) }
      : { uid: uid(), spec: o.spec, orig: o.spec, locked: !!(base && base.locked) }));
    let list0 = designs;
    if (main) {
      at = designs.reduce((k, d, i) => (d.letter === main.letter ? i : k), at);   // after the design's last page
      const wants = [...(main.wants || [{ product: main.spec.product, qty: 0, note: "", reaction: "" }])];
      add.forEach((d) => { if (!wants.some((w) => w.product === d.spec.product)) wants.push({ product: d.spec.product, qty: 0, note: "", reaction: "" }); });
      list0 = designs.map((d) => (d === main ? { ...d, wants } : d));
    }
    const list = [...list0.slice(0, at + 1), ...add, ...list0.slice(at + 1)];
    setDesigns(list); setIdx(at + 1); setAddProd(null); setEditing(false); setPickRole(null);
    setStatus(`${list.length} designs`);
    renderAll(list, new Set(add.map((d) => d.uid)));
    showToast(`Added ${add.map((d) => d.spec.product).join(", ")}.`);
  };
  /* Copy: another variation of this design (a second printed cover with a different background, say), placed right
     after it, locked so "Create new ones" keeps it, and opened for editing so the change can be made straight away. */
  const copyDesign = () => {
    if (!cur) return;
    const at = designs.findIndex((d) => d.uid === cur.uid);
    const spec = JSON.parse(JSON.stringify(cur.spec));
    const copy = { uid: uid(), spec, orig: JSON.parse(JSON.stringify(cur.orig || cur.spec)), locked: true };
    const list = [...designs.slice(0, at + 1), copy, ...designs.slice(at + 1)];
    setDesigns(list); setIdx(at + 1); setEditing(true); setPickRole(null); setFlatView(false);
    setStatus(`${list.length} designs`);
    renderAll(list, new Set([copy.uid]));
    showToast("Copy added right after it. Click a part to change its material.");
  };
  /* Custom designs: the art is previewed right here (PNG / JPG / PSD) so each design shows up at once, while the
     full file goes up to Drive in the background, one at a time. Several files can be added together; a product
     named in the file name ("Hole7_Fairway.psd") is used, otherwise the one picked. */
  const artUploads = useRef(new Map());   // design uid -> upload promise
  const tmpReal = useRef(new Map());     // preview id -> the Drive file it became (an edit made mid-upload keeps the real one)
  const [artPending, setArtPending] = useState(0);
  const artSlots = useRef({ busy: 0, wait: [] });
  const artSlot = () => new Promise((res) => {
    const q = artSlots.current, max = LOWMEM ? 2 : 3;
    const release = () => { q.busy--; const next = q.wait.shift(); if (next) next(); };
    const go = () => { q.busy++; res(release); };
    if (q.busy < max) go(); else q.wait.push(go);
  });
  const queueArtUpload = (duid, file, needFit) => {
    setArtPending((n) => n + 1);
    // up to 3 at a time (2 on a tablet): each waits only for a free slot, not for every file before it
    const job = artSlot().then(async (release) => {
      try {
        // a phone on cell signal drops an upload now and then: tried up to 3 times before it counts as failed
        let a = null;
        for (let tryN = 0; ; tryN++) {
          try { a = await uploadCustomArt(file); break; }
          catch (er) { if (tryN >= 2 || (er.response && er.response.status < 500)) throw er; await new Promise((res) => setTimeout(res, tryN ? 6000 : 2000)); }
        }
        let fit = null, tpl = null, was = null;
        setDesigns((p) => p.map((d) => { if (d.uid !== duid) return d; tpl = d.spec.tpl; was = d.spec.custom && d.spec.custom.fileId; return d; }));
        if (was && String(was).startsWith("tmp-")) tmpReal.current.set(was, { fileId: a.fileId, file: a.name, w: a.width, h: a.height, dpi: a.dpi });
        if (needFit && tpl) fit = await S.fitCustomArt(tpl, a.img);
        let changed = null;
        setDesigns((p) => p.map((d) => {
          if (d.uid !== duid) return d;
          const C = { ...d.spec.custom, fileId: a.fileId, file: a.name, w: a.width, h: a.height, dpi: a.dpi, uploading: undefined, ...(fit ? { fit, fit0: fit } : {}) };
          changed = { ...d.spec, custom: C };
          return { ...d, spec: changed, orig: d.orig && d.orig.kind === "custom" ? { ...d.orig, custom: C } : d.orig };
        }));
        if (needFit && changed) { const r = await S.renderSpec(changed, optsFor(changed)); if (r) updateDesign(duid, { canvas: r.canvas, flat: r.flat, thumb: thumbOf(r.canvas, 200), outside: r.outside }); }
      } catch (e) {
        setDesigns((p) => p.map((d) => (d.uid === duid ? { ...d, spec: { ...d.spec, custom: { ...d.spec.custom, uploading: "failed" } } } : d)));
        showToast(`${file.name}: ${e?.response?.data?.error || e.message || "the art didn't upload"}. Replace it in Edit.`);
      } finally { release(); artUploads.current.delete(duid); setArtPending((n) => n - 1); }
    });
    artUploads.current.set(duid, job);
    return job;
  };
  /* Needlepoint (belts, key fobs): each file, and each page of a PDF, is its own design; the page shown is the
     uploaded proof as it is (no 3D model). The product toggles between the needlepoint products only. */
  const npPathOf = (fileName) => `/Headcover Studio/${(club.trim() || "Customer").replace(/[\\/:*?"<>|]+/g, " ").trim()}/${fileName}`;
  const addNeedlepointDesigns = async (product, files, title, opts = {}) => {
    const say = opts.silent ? () => {} : setCustomBusy;   // silent: a background save from the side panel
    // files are read and kept on the server several at a time (a Studio file carries a 3 to 4 MB picture), in order
    const one = async (file) => {
      const pieces = [];
      const base = file.name.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[_-]+/g, " ").trim() || "Needlepoint";
      if (/\.json$/i.test(file.name)) {   // a Needlepoint Studio save: its own customer proof, product, threads and vendor chart
        try {
          const pkg = JSON.parse(await file.text()), o = pkg && pkg.order;
          if (!pkg || pkg.kind !== "jr-needlepoint-studio-package") throw new Error(`${file.name} isn't a Needlepoint Studio file.`);
          if (!o || !o.customerViewPng) throw new Error(`${file.name} has no order yet: use File → Save in Needlepoint Studio first.`);
          if (files.length === 1) say(`Keeping ${file.name}…`);
          const fd = new FormData(); fd.append("file", file);
          const r = await axios.post(`${API_ROOT}/headcover-studio/needlepoint-package`, fd, { withCredentials: true, timeout: 600000 });
          const blob = await (await fetch(o.customerViewPng)).blob();
          const prod = /key/i.test(o.productType || o.product || "") ? "Needlepoint Key Fob" : "Needlepoint Belt";
          if (files.length > 1) say(`Keeping ${++keptN} of ${files.length}…`);
          const name = (o.designName || base).trim();
          pieces.push({ file: new File([blob], `${name}.png`, { type: "image/png" }), name, dpi: 0, product: prod,
            np: { pkg: r.data.fileId, file: file.name, path: opts.path || npPathOf(file.name), designId: o.designId || "", customer: o.customerName || "", buckle: o.buckle || "", leather: o.leather || "",
              size: o.width && o.height ? `${o.width} × ${o.height}` : "",
              palette: (o.palette || []).map((t) => ({ code: t.code || "", name: t.name || "", hex: t.hex || "", stitches: t.stitches || 0, resolved: t.resolved !== false })) } });
        } catch (e) { showToast((e.response && e.response.data && e.response.data.error) || e.message || `${file.name} couldn't be read.`); }
      } else if (isVectorFile(file)) {   // PDF or Illustrator: each page becomes a design
        say(`Splitting ${file.name} into pages…`);
        try {
          const fd = new FormData(); fd.append("file", await asPdfIfEps(file));
          const r = await axios.post(`${API_ROOT}/headcover-studio/pdf-pages`, fd, { withCredentials: true, timeout: 600000 });
          const pages = r.data.pages || [];
          for (const [i, pg] of pages.entries()) {
            const blob = await (await fetch(pg.png)).blob();
            pieces.push({ file: new File([blob], `${base}${pages.length > 1 ? ` ${i + 1}` : ""}.png`, { type: "image/png" }), name: pages.length > 1 ? `${base} ${i + 1}` : base, dpi: pg.dpi });
          }
        } catch (e) { showToast((e.response && e.response.data && e.response.data.error) || e.message || "That PDF couldn't be read."); }
      } else pieces.push({ file, name: base, dpi: 0 });
      return pieces;
    };
    let keptN = 0;
    const got = new Array(files.length); let next = 0;
    await Promise.all(Array.from({ length: Math.min(files.length, opts.parallel || 1) }, async () => {
      while (next < files.length) { const k = next++; got[k] = await one(files[k]); }
    }));
    const pieces = got.flat().filter(Boolean);
    const added = [], fresh = [];   // with opts.together, the new pages go on the strip in one go at the end
    for (const [i, pc] of pieces.entries()) {
      const prod = pc.product || productFromName(pc.file.name, S.NEEDLEPOINT) || product;
      say(pieces.length > 1 ? `Adding ${i + 1} of ${pieces.length}…` : `Adding ${pc.name}…`);
      const pv = await artPreview(pc.file), tmp = `tmp-${uid()}`;
      if (pv) S.setCustomArt(tmp, pv.canvas);
      const name = pieces.length === 1 && (title || "").trim() ? title.trim() : pc.name;
      const spec = { tpl: null, product: prod, name, design: `${prod} · ${name}`, cw: "", kind: "custom",
        roles: [{ label: "Leather", mat: S.WHITE }],
        custom: { fileId: tmp, file: pc.file.name, w: pv ? pv.w : 0, h: pv ? pv.h : 0, dpi: pc.dpi, status: "final", note: "", uploading: "yes", ...(pc.np ? { np: pc.np } : {}) } };
      // saved again from the Needlepoint Studio: the same file updates its page instead of adding another
      const pathAt = (path) => (path ? designsLive.current.findIndex((x) => x.spec.custom && x.spec.custom.np && x.spec.custom.np.path === path) : -1);
      let was = pc.np ? pathAt(pc.np.path) : -1;
      if (was < 0 && opts.replaces) was = pathAt(opts.replaces);   // an Untitled design just named: its page is renamed
      if (opts.uid) was = designsLive.current.findIndex((x) => x.uid === opts.uid);   // the side panel: always that design
      const d = { uid: was >= 0 ? designsLive.current[was].uid : uid(), spec, orig: spec, locked: true };
      const r = await S.renderSpec(spec, optsFor(spec));
      if (r) Object.assign(d, { canvas: r.canvas, flat: r.flat, thumb: thumbOf(r.canvas, 200), outside: r.outside });
      added.push(d);
      if (was >= 0 && opts.stale && opts.stale()) continue;   // a newer change is already on screen and saving next
      if (was >= 0) setDesigns((p) => { const at = p.findIndex((x) => x.uid === d.uid); if (at < 0) return [...p, d]; if (!opts.stay) setIdx(at); return p.map((x, i) => (i === at ? { ...x, ...d } : x)); });   // its letter, order and notes stay
      else if (opts.together) fresh.push(d);
      else setDesigns((p) => { if (added.length === 1 && !opts.background) setIdx(p.length); return [...p, d]; });   // background: a batch still arriving never moves you
      queueArtUpload(d.uid, pc.file, !pv);
    }
    if (fresh.length) setDesigns((p) => [...p, ...fresh]);
    say(null);
    if (!added.length) return added;
    if (!opts.stay && !opts.background) { setView("review"); setCustomOpen(false); setPickRole(null); setEditing(false); }   // stay: changed from the side panel, which stays open
    if (opts.quiet) return added;
    showToast(added.length === 1 ? `Added ${added[0].spec.design}.` : `Added ${added.length} needlepoint designs, one per page.`);
  };
  const npDownload = async (np, what) => {
    try {
      const r = await axios.get(`${API_ROOT}/headcover-studio/needlepoint-package/${np.pkg}/${what}`, { responseType: "blob", withCredentials: true });
      const u = URL.createObjectURL(r.data), a = document.createElement("a");
      a.href = u; a.download = what === "chart" ? `${(np.file || "design").replace(/\.jrneedlepoint\.json$|\.json$/i, "")} grid.pdf` : np.file || "design.jrneedlepoint.json";
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 30000);
    } catch { showToast("That file couldn't be loaded."); }
  };
  /* The Needlepoint Studio (the desktop editor, unchanged) opens over the Studio. Its Save sends the finished file
     back here: kept on the server like an uploaded Studio file, and its page added (or updated, saved again). */
  /* The Needlepoint Studio keeps a working copy of every design it has opened (a tab each) in this browser's storage,
     which it shares with the rest of the app and which fills up (about 5 MB). Full, the design being opened can't be
     stored and the Studio shows the last one it had instead. The copies are only working copies (each design is kept
     in the session and in Drive), so they're cleared before a design is opened. */
  const npTidyStorage = () => {
    try {
      const gone = [];
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (/^jr-needlepoint-studio:file-/.test(k || "")) gone.push(k); }
      gone.forEach((k) => localStorage.removeItem(k));
      localStorage.setItem("jr-studio-open-tabs", "[]");
    } catch { /* storage not available: the Studio opens as it can */ }
  };
  const openNeedlepoint = async (np) => {
    npTidyStorage();
    if (!np) return setNpEd({ key: Date.now(), seed: "" });
    const mine = cur && npLatest.current.get(cur.uid);   // changed in the side panel: that version, saved or not
    if (mine && cur.spec.custom && cur.spec.custom.np && cur.spec.custom.np.pkg === np.pkg) {
      const pkg = JSON.parse(JSON.stringify(mine)); if (pkg.order) { delete pkg.order.customerViewPng; delete pkg.order.gridViewPdf; }
      const name = `${(pkg.document && pkg.document.name) || "Needlepoint"}.jrneedlepoint.json`;
      return setNpEd({ key: Date.now(), seed: "np-open:" + JSON.stringify({ contents: JSON.stringify(pkg), filePath: npPathOf(name), name }), from: np.path });
    }
    try {
      setCustomBusy("Opening in Needlepoint Studio…");
      const r = await axios.get(`${API_ROOT}/headcover-studio/needlepoint-package/${np.pkg}/package`, { responseType: "text", withCredentials: true, timeout: 120000 });
      const pkg = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
      if (pkg && pkg.order) { delete pkg.order.customerViewPng; delete pkg.order.gridViewPdf; }   // remade on Save; keeps the hand-off small
      const filePath = np.path || npPathOf(np.file || "Design.jrneedlepoint.json");
      setNpEd({ key: Date.now(), seed: "np-open:" + JSON.stringify({ contents: JSON.stringify(pkg), filePath, name: np.file }), from: np.path });
    } catch { showToast("That design's Needlepoint Studio file couldn't be loaded."); }
    finally { setCustomBusy(null); }
  };
  const npFrame = useRef(null);
  /* headcover needlepoint logo: the AI's draft (38 stitches wide) -> touch up -> drawn as stitches and put on every
     cover as the logo; "Back to the logo" puts the club's own logo back */
  const swapLogo = async (blob) => {   // a new logo picture, keeping the leather colours already picked
    const st = studioRef.current; if (!st || !blob) return;
    try { await st.loadBlob(blob); runProcess(false, tol, inside); } catch (e) { showToast(e.message); }
  };
  const npHcTitle = () => `${club.trim() || "Logo"} needlepoint logo`;
  const openNpHcDraft = (opt) => { setNpAi(false); setNpHcEdit({ start: toHeadcoverGrid(opt.cells, opt.palette), title: npHcTitle() }); };
  const useNpHcLogo = async (grid) => {
    if (!npHcOrig.current && logoView) npHcOrig.current = copyCanvas(logoView);
    const c = stitchedPng(grid.cells, grid.palette);
    const blob = await new Promise((res) => c.toBlob(res, "image/png"));
    setNpHcEdit(null); setNpHcLogo(grid);
    await swapLogo(blob);
    showToast("Needlepoint logo is on the headcovers");
  };
  const npHcBack = async () => {
    const c = npHcOrig.current; if (!c) return;
    const blob = await new Promise((res) => c.toBlob(res, "image/png"));
    npHcOrig.current = null; setNpHcLogo(null);
    await swapLogo(blob);
  };
  const npHcChart = () => {
    if (!npHcLogo) return;
    chartPng(npHcLogo.cells, npHcLogo.palette, npHcTitle()).toBlob((b) => {
      const u = URL.createObjectURL(b), a = document.createElement("a"); a.href = u; a.download = `${npHcTitle().replace(/[\\/:*?"<>|]+/g, " ")} stitch chart.png`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 30000);
    });
  };
  /* inside the Needlepoint Studio: its old AI tab (desktop only) is hidden, and its Library tab opens the logo library
     here, which has every customer's logos instead of only the ones made in this browser */
  useEffect(() => {
    if (!npEd) return undefined;
    const tidy = () => {
      try {
        const d = npFrame.current && npFrame.current.contentDocument;
        if (!d) return;
        d.querySelectorAll("button").forEach((b) => {
          const t = (b.textContent || "").trim();
          if (t === "AI" && b.dataset.jrHidden !== "1") { b.style.display = "none"; b.dataset.jrHidden = "1"; }
          if (t === "Library" && b.dataset.jrLib !== "1") {
            b.dataset.jrLib = "1";
            b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); setNpLib(true); }, true);
          }
        });
      } catch { /* a different origin: leave the Studio as it is */ }
    };
    const t = setInterval(tidy, 700);
    return () => clearInterval(t);
  }, [npEd && npEd.key]);
  const npStudioSave = () => {   // the Studio's own Save (Ctrl+S): it sends the file here and the design is kept in the session
    const f = npFrame.current, w = f && f.contentWindow; if (!w) return;
    try {
      f.focus(); w.focus();
      (w.document.activeElement || w.document.body).dispatchEvent(new w.KeyboardEvent("keydown", { key: "s", code: "KeyS", ctrlKey: true, bubbles: true, cancelable: true }));
    } catch { showToast("Use File, Save in the Needlepoint Studio."); }
  };
  const addNpAiLayer = (clip) => {   // the picked AI draft goes on the Studio's layer clipboard and is pasted into the open design
    try { localStorage.setItem(NP_LAYER_CLIPBOARD, JSON.stringify(clip)); } catch { showToast("That draft couldn't be handed to the Needlepoint Studio."); return; }
    setNpAi(false);
    setNpEd((p) => p && { ...p, saved: "Logo added: if it isn't on the design yet, click Paste layer (Ctrl+V) in Layers" });
    const f = npFrame.current, w = f && f.contentWindow;
    if (w) {
      try {
        f.focus(); w.focus();
        const ev = { key: "v", code: "KeyV", ctrlKey: true, bubbles: true, cancelable: true };
        (w.document.activeElement || w.document.body).dispatchEvent(new w.KeyboardEvent("keydown", ev));
      } catch { /* the Paste layer button does the same */ }
    }
  };
  const openNpAiDraft = (pkg) => {   // the picked AI draft opens in the Needlepoint Studio as a new, unsaved design
    npTidyStorage();
    const name = `${pkg.document.name}.jrneedlepoint.json`;
    setNpAi(false);
    setNpEd({ key: Date.now(), seed: "np-open:" + JSON.stringify({ contents: JSON.stringify(pkg), filePath: npPathOf(name), name }) });
  };
  const npSendOpen = async (np, localFile) => {
    let contents = null, filePath = null;
    try {
      if (localFile) { contents = await localFile.text(); filePath = npPathOf(localFile.name); }
      else if (np) {
        const r = await axios.get(`${API_ROOT}/headcover-studio/needlepoint-package/${np.pkg}/package`, { responseType: "text", withCredentials: true, timeout: 120000 });
        contents = typeof r.data === "string" ? r.data : JSON.stringify(r.data); filePath = np.path || npPathOf(np.file || "Design.jrneedlepoint.json");
      }
    } catch { showToast("That file couldn't be loaded."); }
    setNpEd((p) => p && { ...p, picking: false });
    const w = npFrame.current && npFrame.current.contentWindow;
    if (w) w.postMessage({ source: "jr-headcover-studio", type: "np-open", contents, filePath }, "*");
  };
  useEffect(() => {
    if (!npEd) return undefined;
    const onMsg = async (e) => {
      const d = e.data;
      if (!d || d.source !== "jr-needlepoint" || !npFrame.current || e.source !== npFrame.current.contentWindow) return;
      if (d.type === "np-open-request") setNpEd((p) => p && { ...p, picking: true });
      if (d.type === "np-save" && d.contents) {
        setNpEd((p) => p && { ...p, saved: "Saving…" });
        const file = new File([d.contents], d.name || "Design.jrneedlepoint.json", { type: "application/json" });
        const added = await addNeedlepointDesigns("Needlepoint Belt", [file], "", { path: d.filePath, replaces: d.replaces || npEd.from, quiet: true });   // from: the design it was opened from
        const ok = added && added.length;
        if (ok && npQueue.current && npEd.queue) openQueued(npQueue.current.i + 1, `Saved “${added[0].spec.name}” ✓`);
        else setNpEd((p) => p && { ...p, saved: ok ? `Saved “${added[0].spec.name}” to this session ✓` : "That save didn't go: try Save again." });
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  });   // re-bound each render so a save sees the current session
  const setNeedlepointProduct = async (prod) => {
    if (!cur || cur.spec.product === prod) return;
    const spec = { ...cur.spec, product: prod, design: `${prod} · ${cur.spec.name}` };
    updateDesign(cur.uid, { spec, locked: true });
    const r = await S.renderSpec(spec, optsFor(spec));
    if (r) updateDesign(cur.uid, { canvas: r.canvas, flat: r.flat, thumb: thumbOf(r.canvas, 200), outside: r.outside });
  };
  /* the leather and fur names inside the art file (artMaterials.js), matched to the swatches and the Material Inventory */
  const artTagsOf = async (file) => {
    const tags = await readArtTags(file), mats = matchArtMaterials(tags, materials, invMap, inventory && inventory.materials), f = matchArtFur(tags, furs, furStock);
    if (f) await ensureTiles([f]);
    return { mats, furId: f && f.id !== furId ? f.id : undefined };
  };
  const addCustomDesigns = async (product, files, title) => {
    const list = [...(files || [])]; if (!list.length) return;
    if (S.isNeedlepoint(product)) return addNeedlepointDesigns(product, list, title);
    crumb("custom art", { files: list.length, mb: Math.round(list.reduce((a, f) => a + f.size, 0) / 1e6) });
    const added = [];
    let noLeather = 0;
    for (const [i, file] of list.entries()) {
      let prod = productFromName(file.name, S.customProducts()) || product, T = S.customTemplate(prod);
      if (!T) { showToast(`No ${productLabel(prod)} template.`); continue; }
      setCustomBusy(list.length > 1 ? `Reading ${i + 1} of ${list.length}…` : `Reading ${file.name}…`);
      const pv = await artPreview(file), tmp = `tmp-${uid()}`;
      if (pv) S.setCustomArt(tmp, pv.canvas);
      let fit = pv ? await S.fitCustomArt(T.id, pv.canvas) : null;
      // Mallet and Center Shaft Mallet files are the same size: when the art runs off the product we guessed but sits
      // exactly on another product's pattern (same canvas, nothing outside), it was drawn for that one
      if (pv) {
        const probe = async (Tx, f) => { const sp = { tpl: Tx.id, product: Tx.product, name: "probe", design: "probe", cw: "", kind: "custom", roles: [{ label: "Leather", mat: S.WHITE }], custom: { fileId: tmp, fit: f, fit0: f } }, r = await S.renderSpec(sp, optsFor(sp)); return r && !(r.outside && r.outside.pieces); };
        if (!(await probe(T, fit))) for (const p2 of S.customProducts()) {
          const T2 = p2 !== prod && S.customTemplate(p2); if (!T2) continue;
          const f2 = await S.fitCustomArt(T2.id, pv.canvas);
          if (f2 && f2.v === 2 && (await probe(T2, f2))) { prod = p2; T = T2; fit = f2; break; }
        }
      }
      const base = file.name.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[_-]+/g, " ").trim();
      const name = list.length === 1 && (title || "").trim() ? title.trim() : base || "Custom art";
      const tag = await artTagsOf(file); if (!tag.mats.length) noLeather++;
      const spec = { tpl: T.id, product: prod, name, design: `${prod} · ${name}`, cw: "", kind: "custom", ...(tag.furId ? { furId: tag.furId } : {}),
        roles: [{ label: "Leather", mat: S.WHITE }],
        custom: { fileId: tmp, file: file.name, w: pv ? pv.w : 0, h: pv ? pv.h : 0, dpi: 0, fit, fit0: fit, status: "sketch", note: "", uploading: "yes", ...(tag.mats.length ? { mats: tag.mats } : {}) } };
      const d = { uid: uid(), spec, orig: spec, locked: true };
      if (pv) { const r = await S.renderSpec(spec, optsFor(spec)); if (r) Object.assign(d, { canvas: r.canvas, flat: r.flat, thumb: thumbOf(r.canvas, 200), outside: r.outside }); }
      added.push(d);
      setDesigns((p) => { if (added.length === 1) setIdx(p.length); return [...p, d]; });
      queueArtUpload(d.uid, file, !pv);
    }
    setCustomBusy(null);
    if (!added.length) return;
    setView("review"); setCustomOpen(false); setPickRole(null); setEditing(added.length === 1);
    const lack = !noLeather ? "" : noLeather === added.length ? ` No leather name in ${added.length === 1 ? "this file" : "these files"}: pick it in Edit so the order fills in.`
      : ` ${noLeather} of them have no leather name: pick it in Edit so the order fills in.`;
    showToast((added.length === 1 ? `Added ${specLabel(added[0].spec)} · ${added[0].spec.name}. Check the fit in Edit. The art keeps uploading in the background.`
      : `Added ${added.length} custom designs. The art keeps uploading in the background.`) + lack);
  };
  const setCustom = (patch) => cur && liveSpec({ ...cur.spec, custom: { ...cur.spec.custom, ...patch } });
  const setCustomFit = (patch) => cur && setCustom({ fit: { ...cur.spec.custom.fit, ...patch } });
  const replaceCustomArt = async (file0) => {
    if (!cur || !file0) return;
    const d0 = cur;
    setCustomBusy(`Reading ${file0.name}…`);
    try {
      const file = await asPdfIfEps(file0);   // EPS art goes up as a PDF
      const pv = await artPreview(file), tmp = `tmp-${uid()}`;
      if (pv) S.setCustomArt(tmp, pv.canvas);
      const fit = pv ? await S.fitCustomArt(d0.spec.tpl, pv.canvas) : d0.spec.custom.fit;
      const tag = await artTagsOf(file0);   // new art with its own leather or fur names brings them; without, the design keeps what it had
      const spec = { ...d0.spec, ...(tag.furId ? { furId: tag.furId } : {}), custom: { ...d0.spec.custom, fileId: pv ? tmp : d0.spec.custom.fileId, file: file.name, w: pv ? pv.w : 0, h: pv ? pv.h : 0, dpi: 0, fit, fit0: fit, uploading: "yes", ...(tag.mats.length ? { mats: tag.mats, leatherSet: undefined } : {}) } };
      updateDesign(d0.uid, { spec, locked: true });
      if (pv) { const r = await S.renderSpec(spec, optsFor(spec)); if (r) updateDesign(d0.uid, { canvas: r.canvas, flat: r.flat, thumb: thumbOf(r.canvas, 200), outside: r.outside }); }
      queueArtUpload(d0.uid, file, !pv);
    } catch (e) { showToast(e.message || "That art couldn't be added."); }
    finally { setCustomBusy(null); }
  };
  /* Adjusting a belt or key fob in the side panel (background, threads, leather, outline): its saved Studio file is
     remade by the Needlepoint Studio out of sight and put back in the same place on the strip */
  const npPkgs = useRef(new Map());   // Studio files already loaded, by Drive file id
  const npLatest = useRef(new Map());   // the newest remade file per design (uid), ahead of its save
  const npSaves = useRef(new Map());   // per design: { running, next } so saves go one after another, newest last
  const [npBusy, setNpBusy] = useState("");   // remaking (the panel waits) / saving (it doesn't)
  const npKitP = useRef(null);
  useEffect(() => () => { if (npKitP.current) npKitP.current.then((o) => o.close()).catch(() => {}); }, []);
  const [npAdj, setNpAdj] = useState(null);   // { id, info } for the design in the panel, or { id, err }
  const [npPick, setNpPick] = useState(null);   // { role, index } while picking a thread
  const [npQ, setNpQ] = useState("");
  const [npMove, setNpMove] = useState(null);   // spacing / up-down clicks not applied yet: { gap, dy }
  const npMoveT = useRef(null);
  const npNudge = (k, v) => {   // clicks gather for a moment, then go in as one change
    setNpMove((m) => {
      const n = { ...(m || {}) };
      if (k === "gap") n.gap = v; else n.dy = (n.dy || 0) + v;
      clearTimeout(npMoveT.current);
      npMoveT.current = setTimeout(() => { setNpMove(null); npApply(n, k === "gap" ? "Spacing the logos" : "Moving the logo"); }, 700);
      return n;
    });
  };
  const [npChart, setNpChart] = useMyDmcChart(API_ROOT);
  const npKit = () => { if (!npKitP.current) npKitP.current = openNpKit(API_ROOT, club.trim()).catch((e) => { npKitP.current = null; throw e; }); return npKitP.current; };
  const npPkgOf = async (np) => {
    if (npPkgs.current.has(np.pkg)) return npPkgs.current.get(np.pkg);
    const r = await axios.get(`${API_ROOT}/headcover-studio/needlepoint-package/${np.pkg}/package`, { responseType: "text", withCredentials: true, timeout: 120000 });
    const pkg = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
    npPkgs.current.set(np.pkg, pkg); return pkg;
  };
  const curNp = cur && cur.spec.kind === "custom" && cur.spec.custom && cur.spec.custom.np && cur.spec.custom.np.pkg ? cur.spec.custom.np : null;
  useEffect(() => {
    setNpPick(null);
    if ((!editing && !landscape) || !curNp) return undefined;   // landscape: a belt's options always show beside it
    let live = true;
    npKit().catch(() => {});   // the Studio starts loading now, so the first change doesn't wait for it
    const mine = npLatest.current.get(cur.uid);
    if (mine) { setNpAdj({ id: curNp.pkg, info: npInfo(mine) }); return () => { live = false; }; }
    if (!npAdj || npAdj.id !== curNp.pkg) setNpAdj({ id: curNp.pkg, loading: true });
    npPkgOf(curNp).then((pkg) => live && setNpAdj({ id: curNp.pkg, info: npInfo(pkg) }))
      .catch(() => live && setNpAdj({ id: curNp.pkg, err: "This design's Studio file couldn't be loaded." }));
    return () => { live = false; };
  }, [editing, landscape, curNp && curNp.pkg]);
  const npApply = async (change, what) => {
    const np = curNp, d = cur; if (!np || !d) return;
    setNpPick(null);
    try {
      setNpBusy(`${what}…`);
      const [o, pkg] = await Promise.all([npKit(), npLatest.current.get(d.uid) || npPkgOf(np)]);
      const threads = (npChart && npChart.threads) || [];
      const names = designsLive.current.filter((x) => x.uid !== d.uid && x.spec.custom && x.spec.custom.np).map((x) => String(x.spec.name || "").toLowerCase());
      const { pkg: out, fileName } = await npRemake(o.kit, pkg, change, { taken: (n) => names.includes(n.toLowerCase()), club: club.trim(), colors: slots.filter(Boolean).map((m) => m.hex), threads });
      npLatest.current.set(d.uid, out);
      setNpAdj({ id: np.pkg, info: npInfo(out) });
      // on screen straight away: the new customer picture on the strip
      const png = await (await fetch(out.order.customerViewPng)).blob();
      const pv = await artPreview(new File([png], "preview.png", { type: "image/png" }));
      if (pv) {   // drawn over the picture it has (the session keeps its saved name until the new one is kept)
        const now = designsLive.current.find((x) => x.uid === d.uid) || d, fid = now.spec.custom && now.spec.custom.fileId;
        if (fid) S.setCustomArt(fid, pv.canvas);
        const r = await S.renderSpec(now.spec, optsFor(now.spec));
        if (r) updateDesign(d.uid, { canvas: r.canvas, flat: r.flat, thumb: thumbOf(r.canvas, 200), outside: r.outside });
      }
      setNpBusy("");
      npSave(d, np.path, out, fileName);   // kept on the server in the background
    } catch (e) { setNpBusy(""); showToast((e.response && e.response.data && e.response.data.error) || e.message || "That change didn't go through."); }
  };
  const npSave = (d, path, out, fileName) => {   // one save at a time per design; while one runs, only the newest waits
    const q = npSaves.current.get(d.uid) || {}; npSaves.current.set(d.uid, q);
    q.next = { out, fileName, path };   // path: where it was; it's saved under its own (new) name
    if (q.running) return;
    const run = async () => {
      const job = q.next; q.next = null; if (!job) { q.running = false; setNpBusy((b) => (b === "Saving…" ? "" : b)); return; }
      q.running = true; setNpBusy((b) => b || "Saving…");
      try {
        const added = await addNeedlepointDesigns(d.spec.product, [new File([JSON.stringify(job.out)], job.fileName, { type: "application/json" })], "",
          { quiet: true, path: npPathOf(job.fileName), uid: d.uid, stay: true, silent: true, stale: () => !!q.next });
        const nnp = added && added[0] && added[0].spec.custom && added[0].spec.custom.np;
        if (nnp) npPkgs.current.set(nnp.pkg, job.out); else showToast("A change didn't save. Make it again.");
      } catch { showToast("A change didn't save. Make it again."); }
      run();
    };
    run();
  };
  const npAddLogo = (clip) => {   // a saved logo put on the belt or key fob in the panel
    setNpLibPick(false);
    const got = npLibToLogo(clip), info = npAdj && npAdj.info; if (!got || !info) return;
    let o = got.lib;
    if (info.product === "key-fob") {
      o = npTurnRight(o);
      if (o.cols > NP_WRAP.cols || o.rows > NP_WRAP.rows) { showToast("That logo is too big for a key fob turned on its side."); return; }
    }
    npApply({ addLogo: o }, "Adding the logo");
  };
  const npAdjust = () => {
    if (!curNp) return null;
    if (!npAdj || npAdj.id !== curNp.pkg || npAdj.loading) return <div className="small" style={{ margin: "8px 0" }}>Loading the design…</div>;
    if (npAdj.err) return <div className="small" style={{ margin: "8px 0", color: "#b91c1c" }}>{npAdj.err}</div>;
    const I = npAdj.info, busy = !!npBusy && npBusy !== "Saving…";
    const sw = (role, i, k) => {   // k: a stock background's colour slot
      const t = I.palette[i] || {}, on = npPick && npPick.role === role && npPick.index === i && npPick.k === k;
      return (
        <button key={`${role}${i}${k ?? ""}`} className={"npsw" + (on ? " on" : "")} disabled={busy} title={`DMC ${t.code} ${t.name}: tap to change`}
          onClick={() => { setNpQ(""); setNpPick(on ? null : { role, index: i, k }); }}>
          <span className="npsw-c" style={{ background: t.hex || "#ccc" }} />
          <span className="npsw-t"><b>{t.code}{(npChart && (npChart.threads || []).some((x) => String(x.code) === String(t.code) && x.checked)) ? <span className="npcp-star">*</span> : null}</b><span>{t.name || ""}</span></span>
        </button>
      );
    };
    const list = ((npChart && npChart.threads) || []).filter((t) => { const q = npQ.trim().toLowerCase(); return !q || String(t.code).toLowerCase().startsWith(q) || (t.name || "").toLowerCase().includes(q); }).slice(0, 80);
    return (
      <div style={{ margin: "8px 0 10px", display: "grid", gap: 8 }}>
        {npBusy && <div className="small" style={{ fontWeight: 600 }}>{npBusy}</div>}
        {I.set && (() => {
          const { all, on } = I.set, belt = I.product !== "key-fob", many = on.length > 1;
          return (
            <div>
              <div className="small" style={{ fontWeight: 700, marginBottom: 4 }}>Logo</div>
              <div className="npswap">
                {all.length > 1 && all.map((o, i) => (
                  <button key={i} className={!many && on[0] === i ? "on" : ""} disabled={busy} onClick={() => (many || on[0] !== i) && npApply({ logos: [i] }, `Changing to logo ${i + 1}`)}>
                    <NpLogoPic logo={o} /><span>Logo {i + 1}</span>
                  </button>
                ))}
                {belt && all.length > 1 && (
                  <button className={many && on.length === all.length ? "on" : ""} disabled={busy} onClick={() => on.length !== all.length && npApply({ logos: all.map((_, i) => i) }, "Alternating the logos")}>
                    <span className="npswap-all">{all.map((o, i) => <NpLogoPic key={i} logo={o} />)}</span><span>{all.length === 2 ? "Both" : "All"}, alternating</span>
                  </button>
                )}
                {all.length < 3 && <button disabled={busy} onClick={() => setNpLibPick("adj")} title={belt ? "Add one of the saved needlepoint logos: they alternate along the belt" : "Put another saved needlepoint logo on this key fob"}><span className="npswap-plus">+</span><span>Add a logo</span></button>}
              </div>
            </div>
          );
        })()}
        {I.set && <div>
          <div className="small" style={{ fontWeight: 700, marginBottom: 4 }}>Background</div>
          <div className="lines" style={{ flexWrap: "wrap" }}>
            {NP_AUTO_BACKGROUNDS.flatMap((b) => (b.id === "tonal-camo" ? NP_CAMOS : [b])).map((b) => <button key={b.name} disabled={busy} onClick={() => npApply({ bg: b }, `Changing to ${b.name}`)}>{b.name}</button>)}
          </div>
        </div>}
        {(I.slots ? I.slots.length > 0 : I.bg.length > 0) && <div>
          <div className="small" style={{ fontWeight: 700, marginBottom: 4 }}>Background threads</div>
          <div className="lines" style={{ flexWrap: "wrap" }}>{I.slots ? I.slots.map((i, k) => (I.tweed && k === 1 && i === I.slots[0] ? null : sw("slot", i, k))) : I.bg.map((i) => sw("bg", i))}</div>
        </div>}
        {I.logo.length > 0 && <div>
          <div className="small" style={{ fontWeight: 700, marginBottom: 4 }}>Logo threads</div>
          <div className="lines" style={{ flexWrap: "wrap" }}>{I.logo.map((i) => sw("logo", i))}</div>
        </div>}
        {npPick && (
          <ThreadPickSheet chart={npChart} current={npPick.role === "outline" ? null : (I.palette[npPick.index] || {}).code}
            inDesign={I.palette || []}
            title={npPick.role === "outline" ? "Outline thread" : `Change DMC ${(I.palette[npPick.index] || {}).code} (${npPick.role === "logo" ? "logo" : "background"})`}
            onClose={() => setNpPick(null)}
            onPick={(t) => npApply(npPick.role === "outline" ? { outline: true, t } : npPick.role === "slot" ? { slot: { k: npPick.k, t } } : { thread: { role: npPick.role, index: npPick.index, t } }, `Changing to DMC ${t.code}`)} />
        )}
        {I.y !== null && (() => {
          const gap = npMove && npMove.gap !== undefined ? npMove.gap : I.gap;
          const y = Math.max(0, Math.min(I.room, I.y + ((npMove && npMove.dy) || 0)));
          return (
            <div className="row" style={{ gap: 14, flexWrap: "wrap", alignItems: "center" }}>
              {I.gap !== null && (
                <div className="row" style={{ gap: 4, alignItems: "center" }}>
                  <span className="small" style={{ fontWeight: 700 }}>Space between logos</span>
                  <button disabled={busy || gap <= 0} onClick={() => npNudge("gap", Math.max(0, gap - 2))} title="Closer together">−</button>
                  <span className="small" style={{ minWidth: 56, textAlign: "center" }}>{gap} stitches</span>
                  <button disabled={busy || gap >= 200} onClick={() => npNudge("gap", gap + 2)} title="Further apart">+</button>
                </div>
              )}
              <div className="row" style={{ gap: 4, alignItems: "center" }}>
                <span className="small" style={{ fontWeight: 700 }}>Logo</span>
                <button disabled={busy || y <= 0} onClick={() => npNudge("dy", -1)} title="Up one stitch">▲ Up</button>
                <button disabled={busy || y >= I.room} onClick={() => npNudge("dy", 1)} title="Down one stitch">▼ Down</button>
                <button disabled={busy || y === Math.floor(I.room / 2)} onClick={() => npNudge("dy", Math.floor(I.room / 2) - y)} title="Centered top to bottom">Center</button>
                <span className="small">{y === Math.floor(I.room / 2) ? "centered" : `${y} from the top`}</span>
              </div>
              {I.product === "key-fob" && I.set && (
                <div className="lines" style={{ alignItems: "center" }}>
                  <button className={I.wrap ? "" : "on"} disabled={busy} onClick={() => I.wrap && npApply({ wrap: false }, "Putting the logo on each side")} title="The whole logo on the front and again on the back">Logo on each side</button>
                  <button className={I.wrap ? "on" : ""} disabled={busy} onClick={() => !I.wrap && npApply({ wrap: true }, "Wrapping the logo around")} title="One logo running down the front, around the fold and up the back">Wrap around</button>
                </div>
              )}
              {I.product === "key-fob" && !I.wrap && (
                <div className="row" style={{ gap: 4, alignItems: "center" }}>
                  <span className="small" style={{ fontWeight: 700 }}>Turn</span>
                  <button disabled={busy} onClick={() => npApply({ rotate: -90 }, "Turning the logo")} title="A quarter turn to the left">⟲ Left</button>
                  <button disabled={busy} onClick={() => npApply({ rotate: 90 }, "Turning the logo")} title="A quarter turn to the right">⟳ Right</button>
                  <span className="small">{I.rotation ? `${I.rotation}°` : "upright"}</span>
                </div>
              )}
            </div>
          );
        })()}
        <div>
          <div className="small" style={{ fontWeight: 700, marginBottom: 4 }}>Leather and hardware</div>
          <select value={I.combo} disabled={busy} onChange={(e) => npApply({ combo: e.target.value }, "Changing the leather")} style={{ width: "100%" }}>
            {NP_COMBOS.filter(([id]) => I.product !== "key-fob" || /silver$/.test(id)).map(([id, l]) => <option key={id} value={id}>{l}</option>)}
          </select>
        </div>
        <label className="small" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <input type="checkbox" checked={I.outline} disabled={busy} onChange={(e) => npApply({ outline: e.target.checked }, e.target.checked ? "Adding an outline" : "Taking the outline off")} />
          Outline round the logo
        </label>
        {I.outline && (
          <div className="row" style={{ gap: 6, alignItems: "center", marginTop: -4 }}>
            <span className="small">Outline color</span>
            {I.outlineAt !== null && sw("outline", I.outlineAt)}
          </div>
        )}
      </div>
    );
  };
  const customEditor = () => {
    if (S.isNeedlepoint(cur.spec.product)) {
      const C = cur.spec.custom || {};
      return (
        <div className="patctl">
          <div className="small">Needlepoint · {(C.np && C.np.file) || C.file || "uploaded file"}{C.np && C.np.size ? ` · ${C.np.size} stitches` : C.w ? ` · ${C.w}×${C.h}px` : ""}</div>
          {C.np && npAdjust()}
          {C.np && (
            <div className="small" style={{ margin: "6px 0" }}>
              {[C.np.customer, C.np.leather && `Leather: ${C.np.leather}`, C.np.buckle && `Buckle: ${C.np.buckle}`].filter(Boolean).join(" · ")}
              {C.np.palette && C.np.palette.length > 0 && (
                <div style={{ margin: "6px 0", display: "grid", gap: 3 }}>
                  {C.np.palette.map((t, i) => (
                    <div key={i} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ width: 14, height: 14, borderRadius: 3, background: t.hex || "#ccc", border: "1px solid #0002", flex: "none" }} />
                      <span>{t.code} {t.name}</span>
                      <span style={{ marginLeft: "auto", opacity: 0.7 }}>{t.stitches ? `${t.stitches} st` : ""}{t.resolved ? "" : " · not matched"}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="lines" style={{ marginTop: 6 }}>
                <button className="on" onClick={() => openNeedlepoint(C.np)}>Open in Needlepoint Studio</button>
                <button onClick={() => npDownload(C.np, "chart")}>Vendor chart (PDF)</button>
                <button onClick={() => npDownload(C.np, "package")}>Needlepoint Studio file</button>
              </div>
            </div>
          )}
          {!C.np && <>   {/* a Needlepoint Studio file already says which product it is */}
          <div className="small" style={{ marginTop: 6 }}>Product</div>
          <div className="lines" style={{ margin: "4px 0 8px" }}>
            {S.NEEDLEPOINT.map((p) => <button key={p} className={cur.spec.product === p ? "on" : ""} onClick={() => setNeedlepointProduct(p)}>{p.replace(/^Needlepoint /, "")}</button>)}
          </div>
          </>}
          <div className="lines" style={{ margin: "4px 0 8px" }}>
            <label className="filebtn">Replace art<input type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg" style={{ display: "none" }} onChange={(e) => { replaceCustomArt(e.target.files[0]); e.target.value = ""; }} /></label>
          </div>
          <input type="text" value={C.title ?? cur.spec.name} placeholder="Design name" style={{ width: "100%", marginBottom: 6 }}
            onChange={(e) => { const name = e.target.value; cur && liveSpec({ ...cur.spec, name: name || "Needlepoint", design: `${cur.spec.product} · ${name || "Needlepoint"}`, custom: { ...C, title: name } }); }} />
          <textarea value={C.note || ""} placeholder="Notes (thread colours, buckle, changes)" rows={3} style={{ width: "100%" }} onChange={(e) => setCustom({ note: e.target.value })} />
          {customBusy && <div className="small">{customBusy}</div>}
        </div>
      );
    }
    const C = cur.spec.custom || {}, F = C.fit || { x: 0, y: 0, w: 100, rot: 0 }, T = S.templates.find((t) => t.id === cur.spec.tpl) || { w: 1000, h: 1000 };
    const kindNow = artKind && artKind.id === (C.auto ? C.auto.from : C.fileId) ? artKind : null;
    const kindBox = !C.auto ? null : (
      <div className="shapebox">
        <b>{!kindNow ? "Reading the art…" : kindNow.ok ? (kindNow.kind === "main+secondary" ? "Main + secondary logo design" : "Main logo design") : "Full custom art"}</b>
        <div className="small">{!kindNow ? "" : kindNow.ok
          ? "The studio lays this out on the Driver, Fairway, Hybrid, Mallet, Center Shaft Mallet, Blade and Mid Mallet by itself (main logo, secondary logo and leather by the house rules)."
          : kindNow.reason === "full" ? "The art covers the cover (a drawing, painting or pattern), so other products stay on request." : "Other products stay on request."}</div>
        {kindNow && kindNow.ok && !C.auto && <div className="lines" style={{ marginTop: 6 }}><button onClick={openAddProducts}>Add to other products</button></div>}
      </div>
    );
    if (C.auto) return (
      <div className="patctl">
        {kindBox}
        <div className="small" style={{ marginTop: 6 }}>Laid out automatically from the {C.auto.fromProduct} art ({C.file || "uploaded file"}). Change the {C.auto.fromProduct} page (art, fit) and this page follows.</div>
        <div className="lines" style={{ margin: "4px 0 8px" }}>
          {Object.entries(ART_STATUS).map(([k, n]) => <button key={k} className={(C.status || "sketch") === k ? "on" : ""} onClick={() => setCustom({ status: k })}>{n}</button>)}
        </div>
        <textarea value={C.note || ""} placeholder="Notes for this product" rows={3} style={{ width: "100%" }} onChange={(e) => setCustom({ note: e.target.value })} />
      </div>
    );
    const sl = (label, val, min, max, step, on, fmt) => (
      <label className="patrow" key={label}><span>{label}<b>{fmt(val)}</b></span>
        <input type="range" min={min} max={max} step={step} value={val} onChange={(e) => on(+e.target.value)} /></label>
    );
    return (
      <div className="patctl">
        <div className="small">Custom art · {C.file || "uploaded file"}{C.w ? ` · ${C.w}×${C.h}px, ${C.dpi} dpi` : ""}</div>
        {kindBox}
        <div className="lines" style={{ margin: "4px 0 8px" }}>
          {Object.entries(ART_STATUS).map(([k, n]) => <button key={k} className={(C.status || "sketch") === k ? "on" : ""} onClick={() => setCustom({ status: k })}>{n}</button>)}
        </div>
        {(() => {   // art that breaks the walls of the pattern: how it's made
          const n = (cur.outside && cur.outside.pieces) || 0, eff = S.customShapeOf(C, n ? [1] : []);
          if (!n && !C.shape) return null;
          const opt = (k, label, tip) => <button key={k} className={(k === "trim" ? C.shape === "trim" : eff === k) ? "on" : ""} title={tip} onClick={() => setCustom({ shape: k })}>{label}</button>;
          return (
            <div className="shapebox">
              <b>{n ? "Art goes past the pattern" : "Art fits the pattern"}</b>
              <div className="lines" style={{ margin: "6px 0 2px", flexWrap: "wrap" }}>
                {opt("addon", "Add-on pieces", "Cut separately and sewn into the seam so they stand off the cover (priced higher)")}
                {opt("trim", "Trim to the pattern", "A normal cover: the art is cut off at the seams")}
                {opt("custom", "Custom pattern", "The whole cover gets a new shape: quote as a custom build")}
              </div>
              <div className="small">{eff === "addon" ? "The pieces past the pattern are sewn into the seam. The page shows your uploaded file (no 3D) and the order form flags the up-charge."
                : eff === "custom" ? "New cover shape. The page shows your uploaded file (no 3D) and the order form flags it to quote." : "Trimmed at the seams: a normal cover with a 3D proof."}</div>
            </div>
          );
        })()}
        <div className="small">Line the drawing up with the grey cut lines (switch to Flat layout to see them).</div>
        {sl("Size", Math.round((F.w / Math.max(1, (C.fit0 || F).w || F.w)) * 100), 50, 200, 1, (v) => setCustomFit({ w: ((C.fit0 || F).w || F.w) * (v / 100) }), (v) => `${v}%`)}
        {sl("Move left / right", Math.round(F.x), -Math.round(T.w / 2), Math.round(T.w), 1, (v) => setCustomFit({ x: v }), (v) => `${v}`)}
        {sl("Move up / down", Math.round(F.y), -Math.round(T.h / 2), Math.round(T.h), 1, (v) => setCustomFit({ y: v }), (v) => `${v}`)}
        <div className="lines" style={{ margin: "4px 0 8px" }}>
          <button onClick={() => setCustomFit({ rot: ((F.rot || 0) + 90) % 360 })}>Turn 90°</button>
          <button onClick={async () => { const img = S.customArt(C.fileId); const fit = img && (await S.fitCustomArt(cur.spec.tpl, img)); if (fit) setCustom({ fit, fit0: fit }); }}>Fit to pattern</button>
          <label className="filebtn">Replace art<input type="file" accept=".png,.jpg,.jpeg,.pdf,.ai,.eps,.psd,image/png,image/jpeg,application/pdf" style={{ display: "none" }} onChange={(e) => { replaceCustomArt(e.target.files[0]); e.target.value = ""; }} /></label>
        </div>
        <input type="text" value={C.title ?? cur.spec.name} placeholder="Design name (Hole 7, Mascot…)" style={{ width: "100%", marginBottom: 6 }}
          onChange={(e) => { const name = e.target.value; cur && liveSpec({ ...cur.spec, name: name || "Custom art", design: `${cur.spec.product} · ${name || "Custom art"}`, custom: { ...C, title: name } }); }} />
        <textarea value={C.note || ""} placeholder="Notes for the art (what the customer asked for, colours, changes)" rows={3} style={{ width: "100%" }} onChange={(e) => setCustom({ note: e.target.value })} />
        {customBusy && <div className="small">{customBusy}</div>}
      </div>
    );
  };
  // edit: swap one role's material, redraw just that design; an edited design is locked so it's kept
  const setRole = async (k, m) => {
    if (!cur) return;
    await ensureTiles([m]);
    const spec0 = { ...cur.spec, roles: cur.spec.roles.map((r, i) => (i === k ? { ...r, mat: m } : r)) };
    const spec = spec0.kind === "custom" ? { ...spec0, custom: { ...spec0.custom, leatherSet: true } } : spec0;   // custom: the leather is now a real pick
    updateDesign(cur.uid, { spec, locked: true });
    setPickRole(null);
    const r = await S.renderSpec(spec, optsFor(spec));
    if (r) updateDesign(cur.uid, { canvas: r.canvas, flat: r.flat, thumb: thumbOf(r.canvas, 200), outside: r.outside });
  };
  // edit: this design's fur lining (null = follow the session fur)
  // edit: logo pattern size / spacing; drags re-render the newest values without queueing every step
  const patBusy = useRef(false), patNext = useRef(null);
  const setPattern = (patch) => cur && liveSpec({ ...cur.spec, pattern: { ...PATTERN_DEFAULT, ...(cur.spec.pattern || {}), ...patch } });
  // this design's logo colours (null = follow the session colours)
  const setDesignStroke = (st) => cur && liveSpec({ ...cur.spec, logoStroke: st || undefined });
  const setDesignLogoColors = (m) => cur && liveSpec({ ...cur.spec, logoColors: m && m.length ? m : undefined });
  const setDesignLogo = (v) => cur && liveSpec({ ...cur.spec, logoScale: v == null ? undefined : v });
  /* This design's logo size on every design in the session: it becomes the session's size and the sizes set on single
     designs go. Products and styles keep their built-in proportions (a smaller Barrel, a bigger Zigzag). Designs that
     already became orders stay as they were. */
  const applySizes = (next, size) => {
    const changed = new Set(next.filter((d) => { const o = designsLive.current.find((x) => x.uid === d.uid); return o && o.spec !== d.spec; }).map((d) => d.uid));
    setDesigns(next);
    if (size !== logoSizeLive.current) setLogoSize(size);   // a new session size redraws everything by itself
    else if (changed.size) renderAll(next, changed);
  };
  const logoSizeForAll = () => {
    if (!cur) return;
    const was = logoSize, list = designsLive.current, v = S.drawnLogoScale(cur.spec, was / 100);
    const size = Math.round((v / S.drawnLogoScale({ ...cur.spec, logoScale: undefined }, 1)) * 10000) / 100;
    const sized = (d) => d.spec.tpl && !["custom", "pattern", "patch", "logoscatter"].includes(d.spec.kind) && !S.isNeedlepoint(d.spec.product);
    const ordered = (d) => !!(d.letter && orders[d.letter]);
    const spec = new Map(list.map((d) => [d.uid, !sized(d) ? d.spec : ordered(d) ? (d.spec.logoScale ? d.spec : { ...d.spec, logoScale: S.drawnLogoScale(d.spec, was / 100) })
      : d.spec.logoScale ? { ...d.spec, logoScale: undefined } : d.spec]));
    const next = list.map((d) => {
      const sp = spec.get(d.uid);
      if (!(d.variant && d.follow) || specSig(d.spec) !== d.followSig) return sp === d.spec ? d : { ...d, spec: sp };
      const base = list.find((x) => x.letter === d.letter && !x.variant);   // a page that follows its main page goes on following it
      return { ...d, spec: sp, followSig: specSig(sp), baseSig: base && specSig(base.spec) === d.baseSig ? specSig(spec.get(base.uid)) : d.baseSig };
    });
    const n = list.filter((d) => sized(d) && !ordered(d)).length, kept = list.filter((d) => sized(d) && ordered(d)).length;
    if (size === was && next.every((d, i) => d.spec === list[i].spec)) return showToast("Every design already has this logo size.");
    applySizes(next, size);
    const back = new Map(list.map((d, i) => [d.uid, { old: d, now: next[i].spec }]));
    showToast(`Logo size changed on ${n} design${n === 1 ? "" : "s"}.${kept ? ` ${kept} already ordered stayed the same.` : ""}`, () => {
      applySizes(designsLive.current.map((d) => { const b = back.get(d.uid); return b && b.now === d.spec ? { ...d, spec: b.old.spec, followSig: b.old.followSig, baseSig: b.old.baseSig } : d; }), was);
    }, undefined, 10000);
  };
  const setDesignLogoAt = (at) => cur && liveSpec({ ...cur.spec, logoAt: at && (at.dx || at.dy) ? at : undefined });
  // a different logo on just this design (e.g. a script logo on the putter): cleaned up like the main logo
  const [altBusy, setAltBusy] = useState(false);
  const [altPal, setAltPal] = useState(null);   // { id, palette, map } of the open design's own logo
  const altId = cur && cur.spec.altLogo ? cur.spec.altLogo.id : null;
  useEffect(() => {
    if (!altId || !S || (altPal && altPal.id === altId)) return;
    let live = true;
    S.altLogoColors(cur.spec.altLogo).then((r) => { if (live) setAltPal({ id: altId, ...r }); }).catch(() => {});
    return () => { live = false; };
  }, [altId]);   // only when the logo changes
  const setDesignAltLogo = async (file) => {
    if (!cur) return;
    if (!file) return liveSpec({ ...cur.spec, altLogo: undefined, logoColors: undefined });
    setAltBusy(true);
    try { const a = await S.makeAltLogo(await vectorLogo(file), tol, inside); liveSpec({ ...cur.spec, altLogo: a, logoColors: undefined }); }
    catch (e) { showToast(e.message || "That logo couldn't be used."); }
    finally { setAltBusy(false); }
  };
  const liveSpec = (spec0) => {
    const real = spec0.custom && tmpReal.current.get(spec0.custom.fileId);
    const spec = real ? { ...spec0, custom: { ...spec0.custom, ...real, uploading: undefined } } : spec0;
    updateDesign(cur.uid, { spec, locked: true });
    patNext.current = { uid: cur.uid, spec };
    if (patBusy.current) return;
    patBusy.current = true;
    (async () => {
      while (patNext.current) {
        const job = patNext.current; patNext.current = null;
        const r = await S.renderSpec(job.spec, optsFor(job.spec));
        if (r) updateDesign(job.uid, { canvas: r.canvas, flat: r.flat, thumb: thumbOf(r.canvas, 200), outside: r.outside });
      }
      patBusy.current = false;
    })();
  };
  const setDesignFur = async (f) => {
    if (!cur) return;
    if (f) await ensureTiles([f]);
    const spec = { ...cur.spec, furId: f ? f.id : undefined };
    updateDesign(cur.uid, { spec, locked: true });
    const r = await S.renderSpec(spec, optsFor(spec));
    if (r) updateDesign(cur.uid, { canvas: r.canvas, flat: r.flat, thumb: thumbOf(r.canvas, 200), outside: r.outside });
  };

  // painted course: the customer's clubhouse / course photo
  const loadCourse = async (file, quiet) => {
    if (!file) { await S.setCourse(null); courseBlob.current = null; setCourseInfo(null); return; }
    try {
      file = await shrinkPhoto(file);
      const r = await S.setCourse(file);
      courseBlob.current = file;
      setCourseInfo((old) => { if (old) URL.revokeObjectURL(old.url); return { url: URL.createObjectURL(file), ...r }; });
      if (!quiet) {
        const painted = designs.filter((d) => d.spec.kind === "painted");
        if (painted.length) renderAll(designs, new Set(painted.map((d) => d.uid)));
        showToast(painted.length ? "Course photo changed · repainting" : designs.length ? "Course photo added · press Redesign to add Painted Course" : "Course photo added");
      }
    } catch (e) { showToast(e.message || "Couldn't open that photo."); }
  };
  const setPaint = (patch) => cur && liveSpec({ ...cur.spec, paint: { ...PAINT_DEFAULT, ...(cur.spec.paint || {}), ...patch } });
  const setLook = (patch) => cur && setPaint({ look: { ...((cur.spec.paint || {}).look || {}), ...patch } });
  // this cover only: its own clubhouse / course photo (a Copy of a painted cover with a different picture)
  const changePhoto = async (pick) => {
    if (!pick || !cur) return;
    try {
      const file = await shrinkPhoto(pick);
      const id = uuid();
      await S.setCourse(file, id);
      photoBlobs.current.set(id, file);
      setPaint({ photo: id, x: 0, y: 0, zoom: 1, rot: 0 });
      showToast("New photo on this cover only · repainting");
    } catch (e) { showToast(e.message || "Couldn't open that photo."); }
  };
  const downloadPrint = async () => {
    if (!cur || printing) return;
    try {
      setPrinting("Starting…");
      const c = await S.renderPrint(cur.spec, 300, setPrinting);
      setPrinting("Saving the file…");
      const b = await pngWithDpi(await canvasToBlob(c), 300);
      downloadBlob(b, `${slug(club)}_${slug(cur.spec.product)}_${cur.spec.kind === "monogram" ? "monogram" : "painted-course"}_${cur.spec.cw}_300dpi.png`);
    } catch (e) { console.warn(e); showToast("The print file couldn't be made on this device."); }
    setPrinting(null);
  };

  // Camo Text spells the club name: when it changes, redraw just those designs
  const clubTimer = useRef(null);
  useEffect(() => {
    if (!S) return;
    S.setClubName(club);
    const ct = designs.filter((d) => (["camotext", "flagtext"].includes(d.spec.kind) && !(d.spec.camotext && d.spec.camotext.text)) || (d.spec.kind === "patch" && !(d.spec.patch && (d.spec.patch.text || d.spec.patch.topText || d.spec.patch.bottomText))));
    if (!ct.length) return;
    clearTimeout(clubTimer.current);
    clubTimer.current = setTimeout(() => renderAll(designs, new Set(ct.map((d) => d.uid))), 450);
  }, [club]);
  const setPatch = (p) => cur && liveSpec({ ...cur.spec, patch: { ...PATCH_DEFAULT, ...(cur.spec.patch || {}), ...p } });
  // Edit engraving: which parts of the logo the laser burns on a circle patch
  const [engEdit, setEngEdit] = useState(null);   // { uid, info }
  const patchLogoId = (d) => (d.spec.altLogo ? d.spec.altLogo.id : "");
  const samePatchLogo = (d) => designs.filter((x) => x.spec.kind === "patch" && patchLogoId(x) === patchLogoId(d));
  const engNow = useRef({}); engNow.current = { designs, busy };
  const openEngEdit = async () => {
    if (!cur) return;
    try { const info = await S.engraveAreas(cur.spec); if (info) setEngEdit({ uid: cur.uid, info }); else showToast("Add a logo first."); }
    catch (e) { showToast(e.message || "The logo couldn't be opened."); }
  };
  const saveEngEdit = (eng, everywhere) => {
    const d = designs.find((x) => x.uid === engEdit.uid); setEngEdit(null);
    if (!d) return;
    const uids = new Set((everywhere ? samePatchLogo(d) : [d]).map((x) => x.uid));
    const next = designs.map((x) => (uids.has(x.uid) ? { ...x, locked: true, autoLock: false, spec: { ...x.spec, patch: { ...PATCH_DEFAULT, ...(x.spec.patch || {}), eng } } } : x));
    setDesigns(next);
    (async () => {   // drawn on their own, so covers still being drawn aren't interrupted
      const draw = async (u) => {
        const x = engNow.current.designs.find((q) => q.uid === u); if (!x) return;
        const r = await S.renderSpec(x.spec, optsFor(x.spec));
        if (r) updateDesign(u, { canvas: r.canvas, flat: r.flat, thumb: thumbOf(r.canvas, 200), outside: r.outside });
      };
      await new Promise((r) => setTimeout(r, 0));
      const waiting = engNow.current.busy;
      await draw(d.uid);
      while (engNow.current.busy) await new Promise((r) => setTimeout(r, 300));   // a batch still running draws the old engraving: go again after it
      for (const u of uids) if (waiting || u !== d.uid) await draw(u);
    })();
    showToast(uids.size > 1 ? `Engraving saved on ${uids.size} circle patches` : "Engraving saved");
  };
  const setCamoText = (patch) => cur && liveSpec({ ...cur.spec, camotext: { ...CAMOTEXT_DEFAULT, ...(cur.spec.camotext || {}), ...patch } });
  const setScatter = (patch) => cur && liveSpec({ ...cur.spec, scatter: { ...SCATTER_DEFAULT, ...(cur.spec.scatter || {}), ...patch } });
  const scatterPick = useRef(null);
  const addScatterLogo = async (file0) => {   // a second or third logo for a scattered design: kept with the design, as a PNG
    if (!file0 || !cur) return;
    try {
      const file = await vectorLogo(file0);
      const img = await new Promise((res, rej) => { const u = URL.createObjectURL(file); const im = new Image(); im.onload = () => { URL.revokeObjectURL(u); res(im); }; im.onerror = () => rej(new Error("x")); im.src = u; });
      const k = Math.min(1, 1200 / Math.max(img.width, img.height)), c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0, c.width, c.height);
      // a JPG or screenshot's plain background goes clear: the colour around the edge, flood-filled in from the edges
      const W = c.width, H = c.height, id = g.getImageData(0, 0, W, H), d = id.data;
      let opaqueEdge = 0, er = 0, eg = 0, eb = 0, n = 0;
      for (let x = 0; x < W; x++) for (const y of [0, H - 1]) { const i = (y * W + x) * 4; if (d[i + 3] > 200) { opaqueEdge++; er += d[i]; eg += d[i + 1]; eb += d[i + 2]; } n++; }
      for (let y = 0; y < H; y++) for (const x of [0, W - 1]) { const i = (y * W + x) * 4; if (d[i + 3] > 200) { opaqueEdge++; er += d[i]; eg += d[i + 1]; eb += d[i + 2]; } n++; }
      if (opaqueEdge > n * 0.6) {
        er /= opaqueEdge; eg /= opaqueEdge; eb /= opaqueEdge;
        const near = (i) => Math.abs(d[i] - er) + Math.abs(d[i + 1] - eg) + Math.abs(d[i + 2] - eb) < 60;
        const seen = new Uint8Array(W * H), st = [];
        for (let x = 0; x < W; x++) st.push(x, (H - 1) * W + x);
        for (let y = 0; y < H; y++) st.push(y * W, y * W + W - 1);
        while (st.length) { const p = st.pop(); if (seen[p]) continue; seen[p] = 1; const i = p * 4; if (!near(i)) continue; d[i + 3] = 0;
          const x = p % W, y = (p / W) | 0; if (x > 0) st.push(p - 1); if (x < W - 1) st.push(p + 1); if (y > 0) st.push(p - W); if (y < H - 1) st.push(p + W); }
        g.putImageData(id, 0, 0);
      }
      const C = { ...SCATTER_DEFAULT, ...(cur.spec.scatter || {}) };
      setScatter({ logos: [...(C.logos || []), { id: Math.random().toString(36).slice(2, 10), png: c.toDataURL("image/png"), name: file.name }].slice(0, 2) });
    } catch { showToast("That picture couldn't be read. Try a PNG or JPG."); }
  };

  /* ---------- session save / open ---------- */
  const saveTimer = useRef(null);
  const logoBlob = useRef(null);
  useEffect(() => {
    if (!sessionId || !designs.length || BG_REDRAW) return;   // the hidden redraw copy never touches saved sessions
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      try {
        if (logoDirty.current || !logoBlob.current) { logoBlob.current = S.hasLogo() ? await canvasToBlob(S.logoCanvas()) : null; logoDirty.current = false; }
        const first = designs.find((d) => d.locked && drawn(d)) || designs.find(drawn);
        const prev = sessions.find((x) => x.id === sessionId);
        const rec = {
          id: sessionId, name: club.trim() || "Untitled session", createdAt: prev?.createdAt || Date.now(), updatedAt: Date.now(),
          count: designs.length, locked: designs.filter((d) => d.locked).length, thumb: first ? first.thumb : prev?.thumb || null,
          logo: logoBlob.current, course: courseBlob.current, photos: usedPhotos(designs),
          settings: { logoMap, slots: slots.map((m) => m && m.id), furId, logoSize, oneColor, products, swapped, variant, tol, inside, shareToken, designNo, orders, rep, request, topLetter: topLetterOf(designs.map((d) => d.letter).filter(Boolean), topLetter.current) },
          // a design's product pages keep being its pages (variant), or after a reopen they'd pass as designs of their own
          designs: designs.map((d) => ({ spec: packSpec(d.spec), orig: d.orig ? packSpec(d.orig) : null, locked: d.locked, autoLock: !!d.autoLock, order: d.order || null, letter: d.letter || null, anyQty: !!d.anyQty,
            ...(d.variant ? { variant: true, follow: !!d.follow } : {}), ...(d.wants ? { wants: d.wants } : {}), ...(d.wantsAll ? { wantsAll: true } : {}), ...(d.memo ? { memo: d.memo } : {}) })),
        };
        await saveSession(rec);
        setSessions(await listSessions());
        queueDraft(rec);
      } catch (e) { console.warn("[HeadcoverStudio] session not saved", e); }
    }, 600);
  }, [designs, club, slots, furId, logoSize, oneColor, products, swapped, variant, logoMap, shareToken, designNo, orders, rep, request]);

  /* every device: each change also goes up as a draft (a few seconds after the last change, so one edit spree is one
     upload), and the Sessions list shows every device's drafts and saved designs */
  const draftTimer = useRef(null), draftNext = useRef(null);
  const sendDraft = useCallback(async () => {
    clearTimeout(draftTimer.current);
    const rec = draftNext.current; draftNext.current = null;
    if (!rec || BG_REDRAW) return;
    try { await pushDraft(rec, shrinkPhoto); }
    catch (e) { if (!draftNext.current) draftNext.current = rec; console.warn("[HeadcoverStudio] draft not sent yet", e?.message); }   // next change sends it
  }, []);
  const queueDraft = (rec) => { draftNext.current = rec; clearTimeout(draftTimer.current); draftTimer.current = setTimeout(sendDraft, 8000); };
  useEffect(() => {
    const flush = () => { if (document.visibilityState === "hidden" && draftNext.current) sendDraft(); };
    document.addEventListener("visibilitychange", flush);
    return () => document.removeEventListener("visibilitychange", flush);
  }, [sendDraft]);
  const loadCloud = useCallback(async () => {
    if (BG_REDRAW) return;
    const c = await fetchCloudLists().catch(() => null);
    if (c && (c.drafts || c.saved)) setCloud((old) => ({ drafts: c.drafts || (old && old.drafts) || [], saved: c.saved || (old && old.saved) || [] }));
  }, []);
  useEffect(() => { if (view === "setup") loadCloud(); }, [view, loadCloud]);
  const sessionList = useMemo(() => mergeSessions(sessions, cloud), [sessions, cloud]);

  const openDraft = async (id) => {
    setStatus("Opening…");
    try {
      const d = await fetchDraft(id);
      const rec = await jsonToRecord(d, id);
      await saveSession(rec); markPushed(rec);
      setSessions(await listSessions());
      await openRecord(rec);
    } catch (e) {
      setStatus("");
      showToast(e?.response?.data?.error || "Couldn't open that session. Check the internet and try again.");
    }
  };
  const openSession = async (id) => {
    const item = sessionList.find((x) => x.id === id);
    if (item && item.kind === "saved") return openByNumber(item.designNo);
    if (item && (item.kind === "draft" || item.newer)) return openDraft(id);   // changed on another device since
    const x = await getSession(id);
    if (!x) return showToast("That session couldn't be found.");
    return openRecord(x);
  };
  const openRecord = async (x, opts = {}) => {
    const st = x.settings || {};
    if (st.request && !(x.designs || []).length && !x.logo) return buildFromRequest(st.request, x.id, st.rep);   // a rep's request, not started yet
    resetNp();
    if (x.logo) { await S.restoreLogo(x.logo); applyLogoResult(S.setLogoColors(st.logoMap || []), false); }
    else setLogoView(null);   // not the last session's logo
    logoBlob.current = x.logo || null; logoDirty.current = false;
    openedLogo.current = x.logo ? `${x.logo.size}.${x.logo.type}` : "";
    await loadCourse(x.course || null, true);
    await restorePhotos(x.photos);
    const sl = (st.slots || []).map((sid) => (sid ? S.matById(sid) : null));
    setSlots([0, 1, 2, 3].map((i) => sl[i] || null)); ensureTiles(sl.filter(Boolean));
    setClub(x.name === "Untitled session" ? "" : x.name);
    if (st.furId) setFurId(st.furId);
    if (st.logoSize) setLogoSize(st.logoSize);
    openedSize.current = st.logoSize || 220;
    setOneColor(!!st.oneColor); setSwapped(!!st.swapped); setVariant(st.variant || 0);
    if (st.products) setProducts(st.products);
    if (st.tol) setTol(st.tol); setInside(!!st.inside);
    setShareToken(st.shareToken || null);
    setDesignNo(st.designNo || null);
    setOrders(st.orders || {});
    setRep(st.rep || ""); repAuto.current = !st.rep; setRequest(st.request || null);
    let list = (x.designs || []).map((d) => { const sp = unpackSpec(d.spec, S.matById); return { uid: uid(), spec: sp, orig: (d.orig && unpackSpec(d.orig, S.matById)) || sp, locked: d.locked, autoLock: !!d.autoLock, order: d.order || null, letter: d.letter || null, anyQty: !!d.anyQty,
      ...(d.variant ? { variant: true, follow: !!d.follow } : {}), ...(d.wants ? { wants: d.wants } : {}), ...(d.wantsAll ? { wantsAll: true } : {}), ...(d.memo ? { memo: d.memo } : {}) }; }).filter((d) => d.spec);
    // pages the studio laid out by itself from uploaded custom art (Dec 11 to 15) go: custom art stays on its own product
    // and the rest is drawn by hand on request. One that became an order stays.
    list = list.filter((d) => !(d.spec.kind === "custom" && d.spec.custom && d.spec.custom.auto && !d.order));
    /* The letters this session has used, so a new design never gets one the club already answered on. */
    topLetter.current = topLetterOf([...list.map((d) => d.letter).filter(Boolean), ...Object.keys(st.orders || {})], st.topLetter);
    /* Repair sessions saved while the autosave dropped the product-page flag (before Dec 16). Under one letter, the
       first page is the design. A page that looks the same (same materials and fur) on another product is one of its
       product pages. A page that looks different (black Single Logo pages under the green one), or a second page on a
       product the design already has, is a NEW design that only borrowed the letter: it gets its own letter, pages
       that look alike staying together, so the club sees it as a new design and their answers on the old one stay. */
    {
      const look = (d) => [...new Set((d.spec.roles || []).map((r) => r.id))].sort().join("+") + "|" + (d.spec.furId || "") + "|" + (d.spec.kind || "") + "|" + (d.spec.name || "");
      const groups = {};
      list.forEach((d) => { if (d.letter) (groups[d.letter] = groups[d.letter] || []).push(d); });
      const used = new Set(list.map((d) => d.letter).filter(Boolean));
      const fresh = () => { for (let i = topLetter.current + 1; ; i++) { const L = letterAt(i); if (!used.has(L)) { used.add(L); topLetter.current = i; return L; } } };
      Object.entries(groups).forEach(([L, g]) => {
        if (g.length < 2 || g.some((d) => d.variant)) return;   // flagged pages: saved right, nothing to repair
        const ordered = (st.orders || {})[L] || g.some((d) => d.order);
        const base = g[0], baseLook = look(base), prods = new Set([base.spec.product]);
        const moved = {};   // look -> { letter, prods }
        g.slice(1).forEach((d) => {
          const lk = look(d);
          if (lk === baseLook && !prods.has(d.spec.product)) { prods.add(d.spec.product); d.variant = true; d.follow = false; return; }
          if (ordered) return;   // anything ordered keeps its letter
          let m = moved[lk];
          if (!m || m.prods.has(d.spec.product)) { m = moved[lk] = { letter: fresh(), prods: new Set() }; d.variant = undefined; d.follow = undefined; }
          else { d.variant = true; d.follow = false; }
          m.prods.add(d.spec.product);
          d.letter = m.letter; d.wants = undefined; d.wantsAll = undefined;
        });
      });
    }
    list.forEach((d) => { if (d.variant && d.follow) { d.followSig = specSig(d.spec); const b = list.find((q) => q.letter === d.letter && !q.variant); d.baseSig = b ? specSig(b.spec) : ""; } });
    // designs added from another product used to copy that product's logo nudge (the Driver's ⅛" left, ⅜" down landed on the
    // Mid Mallet too). A nudge identical to one on the same design on another product was copied, not set: drop it.
    list.forEach((d) => { const a = d.spec.logoAt; if (!a) return;
      const twin = d.spec.product !== "Driver" && list.find((o) => o.spec.product === "Driver" && o.spec.kind === d.spec.kind
        && o.spec.logoAt && o.spec.logoAt.dx === a.dx && o.spec.logoAt.dy === a.dy);
      if (twin) { d.spec = { ...d.spec, logoAt: undefined }; d.orig = { ...d.orig, logoAt: undefined }; } });
    list.forEach((d) => { d.opened = JSON.stringify(packSpec(d.spec)); });   // as saved: its portal pictures were drawn from this
    let sorted = null;
    if (opts.ask) {   // their change request: only the designs and products they still want
      try { sorted = await applyAsk(list, opts.ask, { slots: [0, 1, 2, 3].map((i) => sl[i] || null), swapped: !!st.swapped }); list = sorted.list; }
      catch (e) { console.warn("[HeadcoverStudio] sorting their picks", e); }
    }
    setSessionId(x.id);
    setDesigns(list); setIdx(0); setView("review"); setEditing(false);
    setStatus(`Opened “${x.name}” · ${list.length} designs`);
    if (sorted && (sorted.dropped.length || sorted.added || sorted.missing.length)) {
      const bits = [];
      if (sorted.dropped.length) bits.push(`Took out ${sorted.dropped.length} design${sorted.dropped.length > 1 ? "s" : ""} they marked Not for us`);
      if (sorted.added) bits.push(`added ${sorted.added} product${sorted.added > 1 ? "s" : ""} they picked`);
      if (sorted.missing.length) bits.push(`couldn't put ${sorted.missing.join(", ")} on that product`);
      const msg = bits.join(", ") + ".";
      showToast(msg.charAt(0).toUpperCase() + msg.slice(1), sorted.dropped.length ? () => {
        setDesigns((p) => { const n = [...p]; sorted.droppedDesigns.forEach((d) => { const at = n.findIndex((q) => (q.letter || "") > (d.letter || "")); n.splice(at < 0 ? n.length : at, 0, d); }); renderAll(n, new Set(sorted.droppedDesigns.map((d) => d.uid))); return n; });
      } : null, null, 15000);
    }
    // fur and logo size come from the session, so render once they are set (custom art first fetched from Drive)
    setTimeout(async () => {
      try { await loadCustomArtFor(list); } catch (e) { console.warn("[HeadcoverStudio] custom art didn't load", e); }   // still draw the rest
      renderAll(list);
    }, 0);
  };
  const newSession = () => {
    renderSeq.current++; topLetter.current = -1;
    setSessionId(null); setDesigns([]); setIdx(0); setView("setup"); setEditing(false); setVariant(0);
    setClub(""); setLogoView(null); setSuggestions([]); setSlots([null, null, null, null]); setActive(0);
    logoBlob.current = null; openedLogo.current = null; loadCourse(null, true); photoBlobs.current = new Map(); setShareToken(null); setDesignNo(null); setOrders({});
    setRep(""); repAuto.current = true; setRequest(null); reqBuild.current = null; resetNp();
    setStatus("New session · paste a logo to start");
  };
  /* ---------- sales reps ---------- */
  // The customer's rep shows next to the customer name: the Directory's (or the portal's for a new club). For a new
  // customer pick one; saving the designs puts that rep on the club, and the rep is CC'd on the designs email.
  useEffect(() => {
    const name = club.trim();
    if (!ready || BG_REDRAW) return undefined;
    const t = setTimeout(() => {
      axios.get(`${API_ROOT}/portal/admin/club-rep`, { params: { club: name }, withCredentials: true, timeout: 30000 })
        .then((r) => {
          setRepNames(r.data.reps || []);
          setRepInfo(name ? { rep: r.data.rep || "", source: r.data.source || "" } : null);
        })
        .catch(() => {});
    }, name ? 700 : 0);
    return () => clearTimeout(t);
  }, [club, ready]);
  const pickRep = (v) => { repAuto.current = false; setRep(v); };

  /* A sales rep's "Request new design" (Client Portal): it waits in the Sessions list with the club, the products and the
     logos. Opening it (or the link in the request email, ?request=<id>) builds the designs: the first logo is the
     session's, colors from it, every product they asked for, and the other logos spread across the designs (one per
     design style, so a style keeps the same logo on every product). */
  const reqBuild = useRef(null);
  const REQ_PRODUCT = { "Center Shaft Mallet": ["Center Shaft Mallet", "Center Shafted Mallet"] };
  const buildFromRequest = async (req, id, repName) => {
    newSession();
    const sid = id || newId();
    setSessionId(sid);
    setStudioKind("headcovers");
    setView("setup");
    setClub(req.club || "");
    setRequest(req);
    setRep(repName || req.rep || ""); repAuto.current = !(repName || req.rep);
    const have = (S && S.products) || [];
    const want = [...new Set((req.products || []).flatMap((p) => (REQ_PRODUCT[p] || [p]).filter((x) => have.includes(x)).slice(0, 1)))];
    if (want.length) setProducts(want);
    axios.post(`${API_ROOT}/portal/admin/rep-request/${encodeURIComponent(req.id)}/start`, { sessionId: sid }, { withCredentials: true })
      .then((r) => { if (r.data && r.data.buyerNote) showToast(`The buyer wasn't added to the club: ${r.data.buyerNote}`, null, null, 9000); })
      .catch(() => {});
    const logos = req.logos || [], blobs = [], missed = [];
    if (!logos.length) { setStatus(`${req.club}: no logo came with the request. Paste one to start.`); return; }
    setStatus(`Loading ${req.club}'s logos…`);
    for (const l of logos) {
      if (/\.(eps|epsf)$/i.test(l.name || "")) {   // EPS: the full file, made into a sharp logo here (the server only has its small preview)
        try {
          const raw = await axios.get(`${API_ROOT}/portal/admin/rep-file/${encodeURIComponent(l.id)}`, { responseType: "blob", withCredentials: true, timeout: 120000 });
          blobs.push(await vectorLogo(new File([raw.data], l.name, { type: "application/postscript" })));
          continue;
        } catch (e) { console.warn("[HeadcoverStudio] EPS request logo", e); }   // fall back to the server's preview below
      }
      try {
        const r = await axios.get(`${API_ROOT}/portal/admin/rep-file/${encodeURIComponent(l.id)}`, { params: { studio: 1 }, responseType: "blob", withCredentials: true, timeout: 120000 });
        blobs.push(new File([r.data], (l.name || "logo").replace(/\.\w+$/, "") + (/svg/.test(r.data.type) ? ".svg" : ".png"), { type: r.data.type || "image/png" }));
      } catch { missed.push(l.name); }
    }
    if (missed.length) showToast(`Couldn't open ${missed.join(", ")} here. ${missed.length > 1 ? "They're" : "It's"} in the club's design folder.`, null, null, 12000);
    if (!blobs.length) { setStatus(`${req.club}: paste a logo to start (the files are in their design folder).`); return; }
    reqBuild.current = { stage: "colors", extra: blobs.slice(1), design: want.length > 0, club: req.club };
    await loadBlob(blobs[0]);
  };
  useEffect(() => {   // the logo is in and its colors are picked: design every product they asked for
    const rb = reqBuild.current;
    if (!rb || rb.stage !== "colors" || !slots.some(Boolean)) return;
    if (!rb.design) { reqBuild.current = null; setStatus(`${rb.club}: logo ready. Pick the products, then press Enter.`); return; }
    rb.stage = "designs";
    buildBatch({ fresh: true });
  }, [slots]);
  useEffect(() => {   // the designs are made: spread the other logos across them
    const rb = reqBuild.current;
    if (!rb || rb.stage !== "designs" || !designs.length) return;
    rb.stage = "logos";
    (async () => {
      const extra = [];
      for (const b of rb.extra) { try { extra.push(await S.makeAltLogo(await vectorLogo(b), tol, inside)); } catch (e) { console.warn("[HeadcoverStudio] request logo", e); } }
      reqBuild.current = null;
      if (!extra.length) return showToast(`${designs.length} designs for ${rb.club}, ready to tidy up.`, null, null, 8000);
      const all = [null, ...extra];   // null: the session's own logo
      const styleOf = (d) => baseName(d.spec.design || d.spec.name || d.spec.kind || "");
      const styles = [...new Set(designs.map(styleOf))];
      const next = designs.map((d) => { const a = all[styles.indexOf(styleOf(d)) % all.length]; return a ? { ...d, spec: { ...d.spec, altLogo: a } } : d; });
      setDesigns(next);
      renderAll(next, new Set(next.filter((d) => d.spec.altLogo).map((d) => d.uid)));
      showToast(`${next.length} designs for ${rb.club}, with their ${all.length} logos spread across them. Ready to tidy up.`, null, null, 9000);
    })();
  }, [designs]);
  const openRequest = async (requestId) => {
    try {
      const r = await axios.get(`${API_ROOT}/portal/admin/rep-request/${encodeURIComponent(requestId)}`, { withCredentials: true });
      const req = r.data.request;
      if (req.designNo) return openByNumber(req.designNo);   // already designed and saved
      if (req.draftId) {
        try {   // worked on already (on this or another device): open that session as it is
          const d = await fetchDraft(req.draftId);
          if ((d.designs || []).length) return openDraft(req.draftId);
        } catch { /* not in the list yet: build it here */ }
      }
      return buildFromRequest({ ...req, logos: req.logos || [] }, req.draftId || undefined, req.clubRep || req.rep);
    } catch (e) {
      showToast(e?.response?.data?.error || "Couldn't open that request. Try again.");
    }
  };

  // design numbers: D1042 = a whole design project (session); D1042-C = one design in it
  const normNo = (v) => { const t = String(v || "").replace(/\s+/g, "").toUpperCase().replace(/-[A-Z]+$/, ""); return /^\d{6}$/.test(t) ? t : /^D?\d{3,5}$/.test(t) ? "D" + parseInt(t.replace("D", ""), 10) : ""; };
  const designLabel = (d) => (designNo && d && d.letter ? `${designNo}-${d.letter}` : "");
  // a session gets its number from the server, in order (D1001, D1002…), the first time it's needed
  const ensureDesignNo = async (token) => {
    if (designNo) return designNo;
    try {
      const fd = new FormData(); fd.append("key", token || shareToken || ""); fd.append("name", club.trim() || "Untitled");
      const r = await axios.post(`${API_ROOT}/headcover-studio/design-number`, fd, { withCredentials: true });
      if (r.data?.number) { setDesignNo(r.data.number); return r.data.number; }
    } catch { /* offline: it gets one when the save goes up */ }
    return null;
  };
  const loadDesignList = useCallback(async () => {
    try { const r = await axios.get(`${API_ROOT}/headcover-studio/studio-sessions`, { withCredentials: true }); setDesignList(r.data?.sessions || []); }
    catch { setDesignList((v) => v || []); }
  }, []);
  const openByNumber = async (raw, opts) => {
    const n = normNo(raw != null ? raw : openNo);
    if (!n) return showToast("Design numbers look like D1042.");
    setStatus(`Opening ${n}…`);
    try {
      const r = await axios.get(`${API_ROOT}/headcover-studio/studio-session/${n}`, { withCredentials: true });
      const d = r.data || {};
      const toBlob = async (u) => (u ? (await fetch(u)).blob() : null);
      const id = `n${n}`;   // the same number always opens into the same session here
      const prev = await getSession(id);
      const rec = { id, name: d.name || n, createdAt: prev?.createdAt || Date.now(), updatedAt: Date.now(),
        count: (d.designs || []).length, locked: (d.designs || []).filter((q) => q.locked).length, thumb: d.thumb || null,
        logo: await toBlob(d.logo), course: await toBlob(d.course),
        photos: Object.fromEntries(await Promise.all(Object.entries(d.photos || {}).map(async ([k, u]) => [k, await toBlob(u)]))),
        settings: { ...(d.settings || {}), designNo: n, orders: d.orders || {} }, designs: d.designs || [] };
      if (!BG_REDRAW) {   // the hidden redraw copy only draws it: it doesn't replace this computer's copy
        await saveSession(rec);
        setSessions(await listSessions());
      }
      setOpenNo("");
      await openRecord(rec, opts);
    } catch (e) {
      setStatus("");
      showToast(e?.response?.data?.error || `Couldn't open ${n}.`);
    }
  };
  /* Opened from the Client Portal inbox (/headcover-studio?design=D1042&alert=...): open that design and keep the
     club's request beside it while it's adjusted. */
  const [clubAsk, setClubAsk] = useState(null);
  const askLoaded = useRef(false);
  const askSaved = useRef(false);
  const lastSavedNo = useRef(null);
  const topLetter = useRef(-1);   // the highest design letter this session has ever used (kept in its settings)
  /* The order of the strip along the bottom is the order the club sees in their portal: dragging a design there sends
     the new order straight to the portal (a saved session), and every save sends it too. */
  const postOrder = async (name, no, order) => {
    if (!name || !no || !order || !order.length) return false;
    try {
      const r = await axios.get(`${API_ROOT}/portal/admin/design-recipients`, { params: { club: name }, withCredentials: true });
      if (!r.data.club) return false;
      await axios.post(`${API_ROOT}/portal/admin/club/${r.data.club.id}/design/${encodeURIComponent(no)}/pages`, { letters: order }, { withCredentials: true });
      return true;
    } catch (e) { console.warn("[HeadcoverStudio] portal order not sent", e); return false; }
  };
  /* "Any quantity" on a design: the club can order it in any amount, no minimums. Sent to their portal right away
     (a saved session) and on every save. */
  const postAnyQty = async (name, no, letters, kind = "any-qty") => {   // kind: "any-qty" or "shape" (true custom shape)
    if (!name || !no || !letters) return false;
    try {
      const r = await axios.get(`${API_ROOT}/portal/admin/design-recipients`, { params: { club: name }, withCredentials: true });
      if (!r.data.club) return false;
      await axios.post(`${API_ROOT}/portal/admin/club/${r.data.club.id}/design/${encodeURIComponent(no)}/${kind}`, { letters }, { withCredentials: true });
      return true;
    } catch (e) { console.warn("[HeadcoverStudio] any quantity not sent", e); return false; }
  };
  const toggleAnyQty = (d) => {
    if (!d) return;
    const on = !d.anyQty, same = (x) => x.uid === d.uid || (d.letter && x.letter === d.letter);   // its product pages too
    const next = designs.map((x) => (same(x) ? { ...x, anyQty: on } : x));
    setDesigns(next);
    const no = designNo || lastSavedNo.current, letters = [...new Set(next.filter((x) => x.anyQty && x.letter).map((x) => x.letter))];
    if (no && club.trim() && d.letter) postAnyQty(club.trim(), no, letters).then((ok) => ok && showToast(on ? `${club.trim()} can order this design in any quantity.` : "Back to the usual minimums for this design."));
    else showToast(on ? "Any quantity: their portal gets it when you save." : "Back to the usual minimums.");
  };
  // a true custom shape: custom art that breaks the cover's shape (add-on pieces or a custom pattern), the same call
  // the Studio makes on the page and the order form. null when it can't tell yet (not drawn since it was opened)
  const shapeOf = (d) => {
    if (!d || !d.spec || d.spec.kind !== "custom") return false;
    const C = d.spec.custom || {};
    if (C.shape === "trim") return false;
    if (C.shape === "addon" || C.shape === "custom") return true;
    if (!d.outside) return null;
    return !!S.customShapeOf(C, d.outside.pieces ? [1] : []);
  };
  const [dragTn, setDragTn] = useState(null);   // strip: the design being dragged (index)
  const moveDesignTo = (from, to) => {
    if (from == null || to == null || from === to) return;
    const curUid = designs[idx] && designs[idx].uid;
    const next = [...designs]; const [x] = next.splice(from, 1); next.splice(to, 0, x);
    // a design's product pages stay right after it
    const out = []; next.forEach((d) => { if (d.variant && next.some((b) => !b.variant && b.letter && b.letter === d.letter)) return; out.push(d);
      if (!d.variant && d.letter) next.forEach((v) => { if (v.variant && v.letter === d.letter) out.push(v); }); });
    setDesigns(out);
    const ni = out.findIndex((d) => d.uid === curUid); if (ni >= 0) setIdx(ni);
    const no = designNo || lastSavedNo.current, order = [...new Set(out.filter((d) => d.letter).map((d) => d.letter))];
    if (no && club.trim()) postOrder(club.trim(), no, order).then((ok) => ok && showToast(`${club.trim()} now sees them in this order.`));
  };
  /* "Save and email": pick who gets the email, then save, wait for the new version and its portal pictures, then send. */
  const [notify, setNotify] = useState(null);   // { kind: new | changes, alertId, club, people, sending }
  const openNotify = async (kind, alertId) => {
    const name = club.trim();
    if (!name) return showToast("Type the club name first.");
    setNotify({ kind, alertId, people: null });
    try {
      const r = await axios.get(`${API_ROOT}/portal/admin/design-recipients`, { params: { club: name, alert: alertId || "" }, withCredentials: true });
      setNotify({ kind, alertId, club: r.data.club, people: r.data.people });
    } catch (e) {
      setNotify(null);
      showToast(e?.response?.data?.error || "Couldn't reach the Client Portal. Try again.");
    }
  };
  const noEmail = useRef(new Set());   // saves told "Don't email" while in line: they save, but don't email
  /* Waits until one save is up, whichever Studio tab sent it (the tabs share the upload queue): it's up once it has left
     the queue. Returns its design number, or null when it didn't get there. It used to wait for "any save finished in
     this tab", so with two tabs open Willow Point's email waited for, and was logged under, TPC Louisiana's save. */
  const saveLanded = async (job, stop) => {
    if (!job || !job.id) return null;
    let no = job.designNo || "";
    for (const end = Date.now() + 10 * 60 * 1000; Date.now() < end;) {
      if (stop && stop()) return no;
      const j = (await listJobs()).find((x) => x.id === job.id);
      if (!j) return no;
      if (j.designNo) no = j.designNo;   // saved offline: the number comes on the way up
      await new Promise((r) => setTimeout(r, 1500));
    }
    return null;
  };
  const sendNotify = async () => {
    const n = notify;
    const ids = n.people.filter((x) => x.checked).map((x) => x.id);
    if (!ids.length) return;
    // the box closes right away: the save, the pictures and the email carry on in the line under the top bar
    const clubName = club.trim(), kind = n.kind;
    setNotify(null);
    if (kind === "changes") setClubAsk(null);
    const needSave = kind === "new" || !askSaved.current;
    let savedNo = designNo || "", id;
    mailing.current += 1;
    try {
      if (needSave) {
        askSaved.current = false;
        showToast(`Saving for ${n.club.name}. Keep working: the email goes out once it's in their portal. Keep this tab open.`, null, null, 8000);
        const job = await saveToFolder();
        id = job && job.id;
        if (id) patchLine(id, { mail: ids.length });
        const no = await saveLanded(job, () => noEmail.current.has(id));
        if (no === null) {
          if (id) patchLine(id, { mail: 0 });
          return showToast(`The save for ${n.club.name} didn't finish, so no email went out. Check the save, then try again.`, null, null, 9000);
        }
        savedNo = no || savedNo;   // this save's own number, whatever else is saving
      } else {   // saved already: just the email waits in line
        id = uuid();
        addLine({ id, token: shareToken, club: clubName, no: savedNo, drawing: "done", mail: ids.length });
      }
      // the email goes once every one of this club's portal pictures is drawn and up, so a club never opens the email
      // to half their designs
      const same = (x) => (x || "").trim().toLowerCase() === clubName.toLowerCase();
      const left = async () => (await listJobs()).filter((j) => j.type === "pictures" && same(j.club)).reduce((t, j) => t + (j.pics || []).filter((x) => !x.done).length, 0);
      let end = Date.now() + 60 * 60 * 1000;
      for (;;) {
        if (noEmail.current.has(id)) { patchLine(id, { mail: 0 }); return showToast(`Saved. No email went to ${n.club.name}.`, null, null, 6000); }
        const mine = lineRef.current.filter((x) => same(x.club));
        if (mine.some((x) => x.id === id && x.drawing === "failed")) return patchLine(id, { mail: 0, note: "Pictures didn't finish, so no email. Save it again" });
        const drawing = mine.some((x) => x.drawing === "wait" || x.drawing === "on");
        if (!drawing && !(await left())) break;
        if (mine.some((x) => x.drawing === "wait")) end = Date.now() + 60 * 60 * 1000;   // still behind another club: its hour hasn't started
        if (Date.now() > end) return patchLine(id, { mail: 0, note: "Pictures are slow, so no email went" });
        await new Promise((r) => setTimeout(r, 2000));
      }
      try {
        const r = await axios.post(`${API_ROOT}/portal/admin/notify-designs`, {
          clubId: n.club.id, kind, alertId: n.alertId || null, memberIds: ids, designNo: savedNo,
        }, { withCredentials: true });
        patchLine(id, { mail: 0, mailed: true });
        showToast(`Emailed ${r.data.sent.join(", ")}: their ${kind === "changes" ? "updated" : "new"} designs are ready.`, null, null, 9000);
      } catch (e) {
        patchLine(id, { mail: 0, note: "Saved, but the email didn't go" });
        showToast(e?.response?.data?.error || `Couldn't send the email to ${n.club.name}. Try Save and email again.`, null, null, 9000);
      }
    } finally { mailing.current -= 1; }
  };
  // the same email, sent by the portal to Justin only: nothing is saved, closed or sent to the club
  const sendSample = async () => {
    const n = notify;
    try {
      const r = await axios.post(`${API_ROOT}/portal/admin/notify-designs`, {
        clubId: n.club.id, kind: n.kind, sample: true, designNo: designNo || lastSavedNo.current || "",
      }, { withCredentials: true });
      showToast(`Sample sent to ${r.data.sent.join(", ")}. Nothing went to ${n.club.name}.`, null, null, 7000);
    } catch (e) {
      showToast(e?.response?.data?.error || "Couldn't send the sample. Try again.");
    }
  };
  const [askDone, setAskDone] = useState({});   // letters ticked off in the changes list
  /* Redraw a sent design's portal pictures (?design=D1042&redraw=1): once every page is drawn, the pictures for all
     products go up again from the outbox. Nothing else about the design changes. */
  const redrawFor = useRef(null), redrawNo = useRef(null);
  useEffect(() => {
    if (!redrawFor.current || !designs.length || !shareToken || !club.trim()) return;
    // every design drawn, or the drawing pass has finished and a design couldn't be drawn (it keeps its old pictures
    // and the rest still go up: one bad design used to hold up the whole club)
    if (!designs.every((d) => drawn(d) && d.letter) && (busy || !renderedAt.current)) return;
    const ready_ = designs.filter((d) => drawn(d) && d.letter);
    if (!ready_.length) return;
    redrawFor.current = null;
    const letters = {};
    ready_.forEach((d) => { letters[d.uid] = d.letter; });
    showToast(`Drawing ${designs.length} designs on every product for the Client Portal. Keep this tab open.`, null, null, 15000);
    const no = redrawNo.current;
    const tell = (ok) => { if (BG_REDRAW) window.parent.postMessage({ type: "hcs-redrawn", no, ok }, window.location.origin); };
    const step = (i, n) => { if (BG_REDRAW) window.parent.postMessage({ type: "hcs-redraw-step", no, i, n }, window.location.origin); };
    drawProductPictures(ready_, letters, shareToken, club.trim(), step, true)
      .then(() => { tell(true); showToast("Portal pictures are drawn and uploading. They show in the portal as they finish."); })
      .catch((e) => { tell(false); showToast(`Couldn't redraw the pictures: ${e.message || e}`); });
  }, [designs, shareToken, club, busy]);
  useEffect(() => {
    if (!ready || askLoaded.current) return;
    askLoaded.current = true;
    const q = new URLSearchParams(window.location.search);
    const no = q.get("design"), alertId = q.get("alert"), m3 = q.get("make3d"), rq = q.get("request");
    if (m3) { window.history.replaceState(null, "", window.location.pathname); make3d(m3); return; }
    if (rq) { window.history.replaceState(null, "", window.location.pathname); openRequest(rq); return; }
    if (!no) return;
    window.history.replaceState(null, "", window.location.pathname);
    if (q.get("redraw")) { redrawFor.current = no; redrawNo.current = no; }
    if (!alertId) { openByNumber(no); return; }
    // alert=latest: the club's last answers on this design, even once that request is closed
    const latest = alertId === "latest";
    axios.get(`${API_ROOT}/portal/admin/inbox`, { params: latest ? { design: normNo(no) || no } : {}, withCredentials: true }).catch(() => ({ data: {} })).then(async (r) => {
      const all = r.data.alerts || [];
      const a = latest ? (all.find((x) => x.kind === "design_changes") || all[0]) : all.find((x) => x.id === alertId);
      if (latest && !a) showToast(`No answers from the club on ${no} yet.`);
      // changes: the session opens with only what they still want (Not for us out, their products in)
      await openByNumber(no, a && a.kind === "design_changes" ? { ask: { ...(a.payload || {}), createdAt: a.createdAt } } : undefined);
      if (a) {
        askSaved.current = false;
        setAskDone({});
        setClubAsk({ id: a.id, kind: a.kind, club: (a.club && a.club.name) || "", who: a.member ? `${a.member.first_name || ""} ${a.member.last_name || ""}`.trim() : "",
          ...a.payload, open: true, jumpTo: ((a.payload && a.payload.items) || []).find((x) => x.reaction === "change" || x.asked)?.letter });
      }
    }).catch(() => {});
  }, [ready]);
  /* Past orders in 3D for the Client Portal: each order's flat (the Image in Production Orders) goes through the same
     custom-art path as Custom design, and the 3D proof is saved for the portal. Started from the Client Portal page
     (/headcover-studio?make3d=<club id> or all). Runs here because the patterns never leave this computer. */
  const [conv, setConv] = useState(null);
  const convRun = useRef(false);
  const make3d = async (clubId) => {
    convRun.current = true;
    setConv({ running: true, total: 0, done: 0, made: 0, skipped: [], step: "Finding orders…" });
    let todo = [];
    try {
      const r = await axios.get(`${API_ROOT}/portal/admin/order-flats`, { params: clubId && clubId !== "all" ? { club: clubId } : {}, withCredentials: true });
      // newest orders first: they're at the top of the club's portal
      todo = (r.data.orders || []).filter((o) => !o.has3d).sort((a, b) => (parseInt(b.number, 10) || 0) - (parseInt(a.number, 10) || 0));
    } catch (e) {
      setConv({ running: false, total: 0, done: 0, made: 0, skipped: [], step: "Couldn't read the orders. Check you're signed in and try again." });
      return;
    }
    const products = S.customProducts();
    let made = 0; const skipped = [];
    setConv({ running: true, total: todo.length, done: 0, made, skipped, step: todo.length ? "" : "Every order already has its 3D picture." });
    for (const [i, o] of todo.entries()) {
      if (!convRun.current) break;
      setConv((c) => ({ ...c, step: `${o.club}: ${o.design || o.product}` }));
      let why = "";
      try {
        const prod = studioProductFor(o.product, products), T = prod && S.customTemplate(prod);
        if (!T) why = `no ${o.product} pattern in the Studio`;
        else {
          const blob = (await axios.get(`${API_ROOT}/headcover-studio/order-flat/${o.fileId}`, { responseType: "blob", withCredentials: true })).data;
          const url = URL.createObjectURL(blob);
          const img = await loadImage(url);
          const id = `order-${o.number}`;
          S.setCustomArt(id, img);
          const fit = await S.fitCustomArt(T.id, img);
          const spec = { tpl: T.id, product: prod, name: o.design || prod, design: `${prod} · ${o.design || ""}`, cw: "", kind: "custom",
            roles: [{ label: "Leather", mat: S.WHITE }], custom: { fileId: id, file: "", w: img.width, h: img.height, dpi: 0, fit, fit0: fit, status: "sketch", note: "", shape: "trim" } };   // the flat's labels and marks sit outside the pattern: cut them off
          const res = await S.renderSpec(spec, optsFor(spec));
          URL.revokeObjectURL(url);
          if (!res || !res.canvas) why = "couldn't draw it";
          else {
            const cv = res.canvas, k = Math.min(1, 700 / cv.width), c = document.createElement("canvas");
            c.width = Math.round(cv.width * k); c.height = Math.round(cv.height * k);
            const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(cv, 0, 0, c.width, c.height);
            const jpg = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
            const fd = new FormData(); fd.append("number", o.number); fd.append("file", jpg, "order.jpg");
            await axios.post(`${API_ROOT}/headcover-studio/order-picture`, fd, { withCredentials: true });
            made++;
          }
        }
      } catch (e) {
        why = e?.response?.data?.error || e.message || "failed";
      }
      if (why) skipped.push({ number: o.number, club: o.club, what: `${o.design || ""} ${o.product}`.trim(), why });
      setConv((c) => ({ ...c, done: i + 1, made, skipped: [...skipped] }));
      await new Promise((r) => setTimeout(r, 0));
    }
    convRun.current = false;
    setConv((c) => ({ ...c, running: false, step: "" }));
  };

  useEffect(() => {   // once the design has opened, go to the first one they want changed
    if (!clubAsk || !clubAsk.jumpTo || !designs.length) return;
    const at = designs.findIndex((d) => d.letter === clubAsk.jumpTo);
    if (at >= 0) { setIdx(at); setClubAsk((c) => ({ ...c, jumpTo: null })); }
  }, [clubAsk, designs]);
  const finishAsk = async (email) => {
    if (email) {
      // save the new version to their folder (unless that's done), wait for it and its portal pictures, then email
      setClubAsk((c) => ({ ...c, sending: true }));
      const until = async (ok, ms) => { const end = Date.now() + ms; while (!(await ok()) && Date.now() < end) await new Promise((r) => setTimeout(r, 2000)); return ok(); };
      if (!askSaved.current) {
        showToast(`Saving the new version for ${clubAsk.club || "them"}. The email goes out once it's in their portal. Keep this tab open.`, null, null, 12000);
        if ((await saveLanded(await saveToFolder())) === null) {
          setClubAsk((c) => ({ ...c, sending: false }));
          return showToast("The save didn't finish, so no email went out. Check the save, then press Done again.");
        }
      }
      await new Promise((r) => setTimeout(r, 4000));   // the portal pictures are queued right after the save
      await until(async () => !(await listJobs()).length, 10 * 60 * 1000);
    }
    try {
      await axios.post(`${API_ROOT}/portal/admin/decide`, { alertId: clubAsk.id, action: email ? "updated" : "dismiss" }, { withCredentials: true });
      showToast(email ? `Emailed ${clubAsk.club || "the club"}: their updated designs are ready.` : "Marked done in your Client Portal inbox.");
      setClubAsk(null);
    } catch (e) {
      showToast(e?.response?.data?.error || "Couldn't reach the Client Portal. Try again.");
    }
  };
  const removeSession = async (id) => {
    await deleteSession(id);
    await deleteDraft(id);   // gone from the Sessions list on every device (a saved design number stays)
    setCloud((c) => (c ? { ...c, drafts: (c.drafts || []).filter((d) => d.id !== id) } : c));
    setSessions(await listSessions());
    if (id === sessionId) newSession();
  };

  /* ---------- keyboard ---------- */
  useEffect(() => {
    function onKey(e) {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "Escape") { if (pickRole != null) setPickRole(null); else if (editing) setEditing(false); return; }
      if (view === "review" && designs.length) {
        if (e.key === "ArrowRight") setIdx((i) => Math.min(designs.length - 1, i + 1));
        if (e.key === "ArrowLeft") setIdx((i) => Math.max(0, i - 1));
        if (e.key === "l" || e.key === "L") toggleLock(cur);
        if (e.key === "e" || e.key === "E") setEditing((v) => !v);
        if (e.key === "Delete") removeDesign(cur);
        return;
      }
      if (e.key === "Enter" && canGo && !needSetup && tag !== "BUTTON") designCovers();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  /* ---------- export ---------- */
  const asOut = (list) => list.filter((d) => d.canvas).map((d) => ({ ...d.spec, mats: d.spec.roles.map((r) => r.mat), canvas: d.canvas, wide: true, tpl: true }));
  const fursIn = (list) => [...new Set(list.map((d) => furOf(d.spec)?.name).filter(Boolean))].join(", ");
  const sheetOf = async (list) => { const full = []; for (const d of list) full.push(await unparked(d)); return S.sheet(asOut(full), { club: club.trim(), furName: fursIn(list) }); };
  const dlSheet = async () => designs.length && downloadCanvas(await sheetOf(designs), `${slug(club)}_headcover-concepts.png`);
  const dlLocked = async () => {
    const s = designs.filter((d) => d.locked);
    if (!s.length) return showToast("Lock the designs you want first (Lock on each page).");
    downloadCanvas(await sheetOf(s), `${slug(club)}_picks.png`);
  };
  /* Save = one multi-page JR presentation PDF in the customer folder: a proof per page, and the
     jrco-manifest.json attachment the order form reads (flat PNG in Drive, product, materials, fur),
     the same handoff the Photoshop presentation exporter makes. */
  const flatIds = useRef(new WeakMap());   // flat canvas -> { fileId, sha256 }, so a retry doesn't upload twice
  const productType = (p) => String(p || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  const invNameOf = (m) => (m && (m.inventoryName || (invMap && invMap[m.id]))) || "";
  const furInvName = (f) => (f && (f.inventoryName || (furStock && furStock[f.id]))) || (f ? `${f.name} Fur` : "");
  const designTitle = (spec) => String(spec.design || "").replace(new RegExp(`^${String(spec.product).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*·\\s*`), "");   // "Driver · Camo Text" -> "Camo Text"
  const designMaterials = (spec) => {
    if (spec.kind === "custom" && !(spec.custom && spec.custom.leatherSet)) return fileMaterials(spec).map(({ category, colorName, name, part }) => ({ category, colorName, name, part }));   // custom art: the leathers its file names, or the one picked in Edit
    const seen = new Set(), out = [];
    spec.roles.forEach((r) => {
      const m = r.mat;
      if (!m || m.line === "Printed colour" || seen.has(m.id)) return;   // printed camo-text colours aren't stock
      seen.add(m.id); out.push({ category: m.line || "", colorName: m.name || "", name: invNameOf(m), part: r.label });
    });
    return out.slice(0, 5);
  };
  // a page is the 3D proof alone, 1536 x 1024 JPEG, like the Photoshop presentation pages (10.67 x 7.11 in at 144 ppi)
  // a page: the 3D proof with the "How it's made" strip under it, 1536 x 1024 JPEG, like the Photoshop presentation
  // pages (10.67 x 7.11 in at 144 ppi); the design's number sits in the bottom corner
  const proofPage = async (d0, label) => {
    const d = await unparked(d0);
    const c = await pageWithHowMade(d.spec, d.canvas, d.flat, d.outside, label);
    return new Promise((r) => c.toBlob(r, "image/jpeg", 0.92));
  };
  // a design's page: the 3D proof (or its flat, when set to send the flat) with the How it's made strip along the bottom.
  // Used for the customer's copy and for the Client Portal's product pictures, so both read the same.
  const pageWithHowMade = async (spec, canvas, flat, outside, label, E = S) => {   // E: the drawing copy with that save's own logo
    const d = { spec, canvas, flat, outside }, W = d.canvas.width, H = d.canvas.height, band = Math.round(H * 0.17);
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
    if (d.spec.pageView === "flat" && d.flat) {   // this design goes to the customer as its flat layout instead of the 3D proof
      const f = d.flat, k = Math.min((W - 120) / f.width, (H - band - 40) / f.height), fw = f.width * k, fh = f.height * k;
      g.drawImage(f, (W - fw) / 2, 20 + (H - band - 40 - fh) / 2, fw, fh);
    } else {
      const k = (H - band) / H, pw = W * k, x0 = (W - pw) / 2;
      const close = d.spec.kind === "patch" ? await E.patchPicture(d.spec, CLOSE_PX).catch(() => null) : null;   // the engraving up close, beside the views
      if (close) drawWithCloseup(g, d.canvas, { boxW: W, boxH: H - band, x: x0, y: 0, w: pw, h: H - band }, close);
      else g.drawImage(d.canvas, x0, 0, pw, H - band);
    }
    const sc = W / 1536;
    let logo = null;   // the logo as it sits on this design, for the strip's Logo row
    try {
      if (d.spec.altLogo && d.spec.altLogo.png) logo = await loadImage(d.spec.altLogo.png);
      else if (E.hasLogo()) logo = E.logoWith(E.mergeMaps(E.logoMap(), d.spec.logoColors || []));
    } catch { logo = null; }
    const artColors = d.spec.kind === "custom" ? await E.customArtColors(d.spec).catch(() => []) : [];
    drawHowMade(g, howItsMade(d.spec, furOf(d.spec), { artColors, shape: d.spec.kind === "custom" ? E.customShapeOf(d.spec.custom || {}, (d.outside && d.outside.pieces) ? [1] : []) : "" }), 60 * sc, H - band - 6 * sc, W - 120 * sc, sc, logo);
    if (label) { g.font = `600 ${Math.round(18 * sc)}px Helvetica, Arial, sans-serif`; g.fillStyle = "#9a9a9a"; g.textBaseline = "alphabetic"; g.textAlign = "right"; g.fillText(label, W - 28 * sc, H - 16 * sc); }
    return c;
  };
  const uuid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : newId());
  // the customer's copy opens from a QR code: one link per session, made on this device so the code shows at once
  // customer link on the JRCO domain (headcoverstudio.jrcogolf.com only serves /designs/*); local test builds keep their own host
  // the QR code opens the customer's designs in the Client Portal (sign in there joins their company); a test
  // company or a code past 14 days falls back to the PDF
  const shareUrl = (t) => `https://jrclientportal.com/d/${t}`;
  const [outbox, setOutbox] = useState([]);   // saves waiting to go up (no internet, or a folder to pick)
  const [picsLeft, setPicsLeft] = useState([]);   // portal pictures still to upload, per save
  const [offline, setOffline] = useState(false);   // the last try found no connection
  /* The saves made on this page, first in line first (SaveLine shows them, with whatever the outbox still holds):
     { id, token, club, no, n, at, prep, drawing: wait | on | done | failed, drawn, total, queued, mail, mailed, note } */
  const [saves, setSaves] = useState([]);
  const lineRef = useRef([]);   // the same list, for code running in the background
  const mailing = useRef(0);   // emails waiting on their save
  const changeLine = (fn) => { lineRef.current = fn(lineRef.current); setSaves(lineRef.current); };
  const addLine = (x) => changeLine((l) => [...l.filter((q) => q.id !== x.id), { at: Date.now(), ...x }]);
  const patchLine = (id, patch) => changeLine((l) => l.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const dropLine = (id) => changeLine((l) => l.filter((x) => x.id !== id));
  const lineRows = useMemo(() => saveRows(saves, outbox, picsLeft, offline), [saves, outbox, picsLeft, offline]);
  const doneTimers = useRef(new Set()), rowsRef = useRef([]); rowsRef.current = lineRows;
  const doneKey = lineRows.filter((r) => r.state === "done").map((r) => r.id).join(" ");
  useEffect(() => {   // a finished save stays a minute, then leaves the line
    doneKey.split(" ").filter((id) => id && !doneTimers.current.has(id)).forEach((id) => {
      doneTimers.current.add(id);
      setTimeout(() => { doneTimers.current.delete(id); if (rowsRef.current.some((r) => r.id === id && r.state === "done")) dropLine(id); }, 60000);
    });
  }, [doneKey]);
  const refreshOutbox = useCallback(async () => { try {
    const jobs = await listJobs();
    setOutbox(jobs.filter((j) => j.type !== "pictures").map((j) => ({ id: j.id, token: j.sessionKey || j.token, club: j.club, no: j.designNo, status: j.status, n: j.designs.length, at: j.createdAt })));
    const left = new Map();
    jobs.filter((j) => j.type === "pictures").forEach((j) => {
      const n = (j.pics || []).filter((x) => !x.done).length, k = j.saveId || j.sessionKey, at = j.saveAt || j.createdAt, had = left.get(k);
      if (n) left.set(k, had ? { ...had, n: had.n + n, at: Math.min(had.at, at) } : { saveId: j.saveId, token: j.sessionKey, club: j.club, at, n });
    });
    setPicsLeft([...left.values()]);
  } catch { /* storage unavailable */ } }, []);
  const pendingCanvas = useRef(new Map());   // outbox design key -> its canvas, so a later save reuses the uploaded flat
  const saveRef = useRef(null); saveRef.current = save;
  // a cover for the customer's copy: the club's logo and name, from JR & Co.
  const coverPage = async (clubName, no) => {
    const W = 1536, H = 1024, c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
    try {
      const jr = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = `${process.env.PUBLIC_URL || ""}/android-chrome-512x512.png`; });
      g.drawImage(jr, (W - 150) / 2, 26, 150, 150);
    } catch { /* logo file missing: the cover still works */ }
    const L = S.hasLogo() ? S.logoCanvas() : null;
    if (L) { const k = Math.min(440 / L.width, 400 / L.height); g.drawImage(L, (W - L.width * k) / 2, 220 + (400 - L.height * k) / 2, L.width * k, L.height * k); }
    g.textAlign = "center"; g.fillStyle = "#111"; g.font = "italic 64px Georgia, 'Times New Roman', serif";
    g.fillText(clubName, W / 2, 700);
    g.fillStyle = "#777"; g.font = "600 24px Helvetica, Arial, sans-serif";
    g.fillText("HEADCOVER DESIGNS  ·  JR & CO.", W / 2, 760);
    g.font = "22px Helvetica, Arial, sans-serif";
    g.fillText(new Date().toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }) + (no ? `  ·  ${no}` : ""), W / 2, 800);
    g.fillStyle = "#999"; g.font = "20px Helvetica, Arial, sans-serif";
    g.fillText("info@jrcogolf.com  ·  jrcogolf.com", W / 2, 960);
    return new Promise((r) => c.toBlob(r, "image/jpeg", 0.92));
  };

  /* Sending runs from the outbox: customer copy first (it's small, so they get it in seconds), then each flat,
     then the presentation PDF for the order form. No internet: everything stays on this device and goes as soon
     as it's back. */
  const outboxBusy = useRef(false);
  const outboxAgain = useRef(false);
  const runOutbox = useCallback(async () => {
    if (BG_REDRAW) { window.parent.postMessage({ type: "hcs-outbox" }, window.location.origin); return; }   // the main Studio sends them
    if (outboxBusy.current) { outboxAgain.current = true; return; }   // picked up as soon as this run ends
    outboxBusy.current = true; outboxAgain.current = false;
    const cfg = { withCredentials: true };
    const show = (jobId, patch) => { if (saveRef.current && saveRef.current.jobId === jobId) setSave((v) => (v && v.jobId === jobId ? { ...v, ...patch } : v)); };
    try {
      // the customer's copy and the proofs always go first; portal pictures fill in behind them
      const jobs = await listJobs();
      // saves first; then the portal pictures, in the order the line shows
      const pics = jobs.filter((j) => j.type === "pictures").sort((a, b) => (a.saveAt || a.createdAt || 0) - (b.saveAt || b.createdAt || 0) || (a.createdAt || 0) - (b.createdAt || 0));
      for (const job of [...jobs.filter((j) => j.type !== "pictures"), ...pics]) {
        if (job.status === "choose") continue;   // waiting for the person to pick the customer folder
        if (job.type === "pictures") {   // the Client Portal's pictures of each design on every product
          try {
            const send = async (pic) => {
              const fd = new FormData();
              fd.append("key", job.sessionKey); fd.append("batch", job.batch); fd.append("letter", pic.letter || "");
              fd.append("product", pic.product); fd.append("name", pic.name || ""); fd.append("base", pic.base ? "1" : "0"); fd.append("custom", pic.custom ? "1" : "0");   // custom art can go on any product; a studio design only where it was drawn
              fd.append("designs", String(job.designs || "")); fd.append("ver", job.ver || ""); if (job.all) fd.append("all", job.all);   // every design in this save, drawn or unchanged   // how many designs this save has: the portal knows when it's all up
              if (pic.only) fd.append("only", pic.only);   // the products the club picked for this design
              if (pic.sig) fd.append("sig", pic.sig);
              if (pic.psig) fd.append("psig", pic.psig);   // what this one product's picture was drawn from   // what it was drawn from: the next save skips it when that's unchanged
              fd.append("file", pic.blob, "picture.jpg");
              await axios.post(`${API_ROOT}/headcover-studio/design-picture`, fd, cfg);
              pic.done = true; pic.blob = null;
            };
            const left = job.pics.filter((x) => !x.done);
            for (let i = 0; i < left.length; i += 4) {   // four at a time
              if (i > 0 && (await listJobs()).some((j) => j.type !== "pictures" && j.status !== "choose" && j.status !== "error")) {
                setTimeout(() => runOutbox(), 100);   // a new save came in: let it go first, then carry on
                break;
              }
              await Promise.all(left.slice(i, i + 4).map(send));
              setOffline(false);
              await putJob(job); refreshOutbox();   // the line counts down
            }
            if (job.pics.every((x) => x.done)) await deleteJob(job.id);
          } catch (e) {
            if (isOffline(e)) { setOffline(true); break; }
            if ((job.tries = (job.tries || 0) + 1) >= 5) await deleteJob(job.id);   // the proof itself is safe: give up on the extras
            else await putJob(job);
          }
          continue;
        }
        try {
          if (!job.shareDone) {
            show(job.id, { step: "Sending the customer's copy…" });
            const fd = new FormData();
            fd.append("token", job.token); fd.append("club", job.club);
            job.sharePages.forEach((b, i) => fd.append(`page${i}`, b, `page${i + 1}.jpg`));
            await axios.post(`${API_ROOT}/headcover-studio/share`, fd, cfg);
            setOffline(false);
            job.shareDone = true; job.sharePages = []; await putJob(job);
            show(job.id, { shared: true });
          }
          if (job.session && !job.sessionDone && !job.designNo) {   // saved offline: get its number now
            const fd0 = new FormData(); fd0.append("key", job.sessionKey || job.token); fd0.append("name", job.club);
            const r0 = await axios.post(`${API_ROOT}/headcover-studio/design-number`, fd0, cfg);
            job.designNo = r0.data.number; await putJob(job);
            show(job.id, { designNo: job.designNo });
            if (saveRef.current && saveRef.current.jobId === job.id) setDesignNo(job.designNo);
          }
          if (job.session && !job.sessionDone) {
            show(job.id, { step: `Saving ${job.designNo}…` });
            const fd = new FormData();
            fd.append("number", job.designNo); fd.append("key", job.sessionKey || job.token); fd.append("name", job.club); fd.append("data", new Blob([job.session], { type: "application/json" }), "session.json");   // a file part: big text fields are refused
            fd.append("count", String(job.count || 0)); fd.append("locked", String(job.lockedCount || 0));
            if (job.rep !== undefined) fd.append("rep", job.rep || "");
            if (job.requestId) fd.append("request", job.requestId);
            if (job.thumb) fd.append("thumb", job.thumb, "thumb.jpg");
            if (job.memos) fd.append("notes", JSON.stringify(job.memos));
            try {
              const rs = await axios.post(`${API_ROOT}/headcover-studio/studio-session`, fd, cfg), mailed = rs.data && rs.data.notesEmail;
              if (mailed === "sent") showToast(`Your notes for ${job.club} were emailed to you.`, null, null, 8000);
              if (mailed === "failed") showToast("Saved, but the email with your notes didn't go. Your notes are still on the designs.", null, null, 12000);
            }
            catch (e) {
              if (e?.response?.status !== 409) throw e;
              // that number belongs to other designs (rare): take a new one
              job.designNo = null; await putJob(job);   // the next pass asks the server for a fresh number
              show(job.id, { designNo: job.designNo });
              if (saveRef.current && saveRef.current.jobId === job.id) setDesignNo(job.designNo);
              throw Object.assign(new Error("retry"), { retry: true });
            }
            job.sessionDone = true; job.session = null; await putJob(job);
          }
          if (job.flatsPending) { await deleteJob(job.id); continue; }   // left by the old flat-at-save version: the customer copy was all it could still send
          for (let i = 0; i < job.designs.length; i++) {
            const x = job.designs[i];
            if (x.stored || !x.flat) continue;   // studio designs carry a recipe instead of a flat
            show(job.id, { step: `Storing flat ${i + 1} of ${job.designs.length}…` });
            const fd = new FormData();
            fd.append("file", x.flat, "flat.png"); fd.append("name", x.name);
            const r = await axios.post(`${API_ROOT}/headcover-studio/flats`, fd, cfg);
            x.stored = { fileId: r.data.fileId, sha256: r.data.sha256, designId: x.designId };
            x.flat = null; await putJob(job);
            const cv = pendingCanvas.current.get(x.key); if (cv) flatIds.current.set(cv, x.stored);
          }
          show(job.id, { step: `Building the ${job.designs.length}-page PDF…` });
          const fd = new FormData();
          fd.append("club", job.club); fd.append("kind", job.kind);
          fd.append("manifest", new Blob([JSON.stringify({ presentationId: job.presentationId, designNumber: job.designNo || "", studio: job.studio || undefined, designs: job.designs.map((x) => (x.stored
            ? { ...x.meta, designId: x.stored.designId, artworkVersion: x.stored.sha256.slice(0, 32), flatPngDriveFileId: x.stored.fileId, flatPngSha256: x.stored.sha256 }
            : { ...x.meta, designId: x.designId })) })], { type: "application/json" }), "manifest.json");
          if (job.logo) fd.append("studioLogo", job.logo, "logo.png");
          if (job.course) fd.append("studioCourse", job.course, job.course.name || "course.jpg");
          job.designs.forEach((x, i) => fd.append(`page${i}`, x.page, `page${i + 1}.jpg`));
          if (job.choice?.folderId) fd.append("folderId", job.choice.folderId);
          if (job.choice?.create) fd.append("create", "1");
          const r = await axios.post(`${API_ROOT}/headcover-studio/presentation`, fd, cfg);
          if (r.data?.needsChoice) {
            job.status = "choose"; job.candidates = r.data.candidates || []; await putJob(job);
            show(job.id, { state: "choose", candidates: job.candidates, club: job.club });
            continue;
          }
          await deleteJob(job.id); setOffline(false); refreshOutbox();
          if (job.designNo) patchLine(job.id, { no: job.designNo });
          show(job.id, { state: "done", ...r.data });
          askSaved.current = true;   // a club's change request is open: the new version is up
          lastSavedNo.current = job.designNo || lastSavedNo.current;
          if (job.order && job.designNo) postOrder(job.club, job.designNo, job.order);
          if (job.anyQty && job.designNo) postAnyQty(job.club, job.designNo, job.anyQty);
          if (job.shape && job.designNo) postAnyQty(job.club, job.designNo, job.shape, "shape");
          if (!(saveRef.current && saveRef.current.jobId === job.id)) showToast(`Saved ${job.club} to Drive.`);
        } catch (e) {
          if (isOffline(e)) { setOffline(true); show(job.id, { state: "queued" }); break; }   // no connection: try again when it's back
          if (e && e.retry) { setTimeout(() => runOutbox(), 50); break; }
          job.status = "error"; job.error = e?.response?.data?.error || e.message; await putJob(job);
          refreshOutbox();
          show(job.id, { state: "error", error: job.error });
        }
      }
    } finally {
      outboxBusy.current = false; refreshOutbox();
      if (outboxAgain.current) { outboxAgain.current = false; setTimeout(() => runOutbox(), 50); }   // more came in while sending
    }
  }, [refreshOutbox, showToast]);
  const AUTO_REDRAW = false;
  /* Every link stays current: when the patterns or the drawing change, the Studio redraws the portal pictures of every
     design that's been sent and not ordered yet, one at a time in a hidden copy of itself, while it's open. */
  const [refresh, setRefresh] = useState(null);   // { total, done, current }
  useEffect(() => {
    // Off (Justin, Dec 3): redrawing every sent design on its own choked the uploads. Pictures are drawn when a design
    // is saved; an older picture keeps showing until then. ?design=D1234&redraw=1 still redraws one design by hand.
    if (!AUTO_REDRAW || !ready || BG_REDRAW || SMALL_DEVICE) return undefined;
    let live = true, frame = null, timer = 0;
    const onMsg = (e) => {
      if (e.origin !== window.location.origin || !e.data) return;
      if (e.data.type === "hcs-outbox") runOutbox();
      if (e.data.type === "hcs-redraw-step") setRefresh((r) => (r ? { ...r, step: `design ${e.data.i} of ${e.data.n}` } : r));
    };
    window.addEventListener("message", onMsg);
    const doneKey = "hcs-redrawn-" + picturesVersion();
    const doneList = () => { try { return JSON.parse(localStorage.getItem(doneKey) || "[]"); } catch { return []; } };
    const one = (no) => new Promise((resolve) => {
      const finish = (ok) => { window.removeEventListener("message", got); clearTimeout(timer); if (frame) { frame.remove(); frame = null; } resolve(ok); };
      const got = (e) => { if (e.origin === window.location.origin && e.data && e.data.type === "hcs-redrawn" && e.data.no === no) finish(!!e.data.ok); };
      window.addEventListener("message", got);
      frame = document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true"); frame.tabIndex = -1;
      frame.style.cssText = "position:fixed;left:-20000px;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none";
      frame.src = `${window.location.pathname}?design=${encodeURIComponent(no)}&redraw=1&bg=1`;
      document.body.appendChild(frame);
      timer = setTimeout(() => finish(false), 20 * 60 * 1000);   // a design that won't open: move on
    });
    // one Studio tab does the redrawing: a second tab opened to work on another club doesn't repeat it (or slow down)
    const oneTab = (fn) => (navigator.locks && navigator.locks.request ? navigator.locks.request("hcs-redraw", { ifAvailable: true }, (lock) => (lock ? fn() : null)) : fn());
    const start = setTimeout(() => oneTab(async () => {
      let todo = [];
      try {
        const r = await axios.get(`${API_ROOT}/portal/admin/stale-pictures`, { params: { ver: picturesVersion() }, withCredentials: true });
        const done = doneList();
        todo = (r.data.designs || []).map((d) => d.number).filter((n) => !done.includes(n));
      } catch { return; }
      if (!todo.length || !live) return;
      setRefresh({ total: todo.length, done: 0, current: todo[0] });
      for (let i = 0; i < todo.length && live; i++) {
        setRefresh({ total: todo.length, done: i, current: todo[i], step: "" });
        if (await one(todo[i])) { try { localStorage.setItem(doneKey, JSON.stringify([...doneList(), todo[i]].slice(-500))); } catch { /* full */ } }
      }
      if (live) setRefresh(null);
      runOutbox();
    }), 20000);   // after the Studio has settled
    return () => { live = false; clearTimeout(start); clearTimeout(timer); window.removeEventListener("message", onMsg); if (frame) frame.remove(); };
  }, [ready, runOutbox]);
  /* Never keep drawing with an old Studio: every minute (and when the window comes back) check the live version of the
     drawing code and the design files. When either changed, reload as soon as nobody is in the middle of something
     (tab in the background, or no clicks or typing for 90 s); until then show a button to do it now. */
  const [outdated, setOutdated] = useState(false);
  useEffect(() => {
    if (!ready || BG_REDRAW || !process.env.REACT_APP_ENGINE_VER) return undefined;
    let live = true, lastInput = Date.now(), stale = false;
    const mine = picturesVersion();
    const touch = () => { lastInput = Date.now(); };
    // (nor while a save is still being drawn or its email is waiting: a refresh would drop them)
    const maybeReload = () => { if (stale && !drawingPics.current && !mailing.current && (document.hidden || Date.now() - lastInput > 90000)) window.location.reload(); };
    const check = async () => {
      try {
        const [e, d] = await Promise.all([
          fetch(`/engine-ver.json?t=${Date.now()}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : {})),
          axios.get(`${API_ROOT}/headcover-studio/data-key`, { withCredentials: true }).then((r) => r.data || {}),
        ]);
        if (live && e.ver && d.ver && `${d.ver}.${e.ver}` !== mine) { stale = true; setOutdated(true); }
      } catch { /* offline: try again later */ }
      maybeReload();
    };
    const onVis = () => { if (!document.hidden) check(); else maybeReload(); };
    window.addEventListener("pointerdown", touch); window.addEventListener("keydown", touch);
    document.addEventListener("visibilitychange", onVis);
    const t = setInterval(check, 60000), t2 = setInterval(maybeReload, 15000);
    return () => { live = false; clearInterval(t); clearInterval(t2); window.removeEventListener("pointerdown", touch); window.removeEventListener("keydown", touch); document.removeEventListener("visibilitychange", onVis); };
  }, [ready]);
  useEffect(() => {   // send whatever is waiting: now, when the connection comes back, and every 30 s
    if (!ready) return undefined;
    refreshOutbox(); runOutbox();
    const on = () => runOutbox(), t = setInterval(() => { if (navigator.onLine !== false) runOutbox(); }, 30000);
    window.addEventListener("online", on);
    return () => { window.removeEventListener("online", on); clearInterval(t); };
  }, [ready, runOutbox, refreshOutbox]);
  const retryJob = async (id, choice) => {   // a picked folder, or try a failed save again
    const job = (await listJobs()).find((j) => j.id === id); if (!job) return;
    job.status = "waiting"; job.error = null; if (choice) job.choice = choice;
    await putJob(job);
    setSave((v) => ({ ...(v || {}), state: "sending", jobId: id, url: shareUrl(job.token), step: "Sending…" }));
    runOutbox();
  };

  const fixSave = async (id) => {   // a rectangle in the line that needs a hand: pick its folder, or try it again
    const full = (await listJobs()).find((x) => x.id === id);
    if (!full) return refreshOutbox();
    if (full.status === "choose") setSave({ state: "choose", jobId: full.id, candidates: full.candidates, club: full.club, url: shareUrl(full.token) });
    else retryJob(full.id);
  };

  /* Save = proof pages + each design's recipe (no print flats: they're big, and only ordered designs need one).
     The order form rebuilds the picked design's 300 dpi flat from the recipe on the computer that submits it. */
  useEffect(() => { try { localStorage.removeItem("hcs-flat-busy"); localStorage.removeItem("hcs-flat-dpi"); } catch { /* ignore */ } }, []);   // from the old flat-at-save version

  /* The Client Portal lets the club tap any product and see this design on it. The pictures are drawn here, right
     after the save while this club's logo and colors are loaded, and go up quietly from the outbox. Clubs only ever
     get finished pictures, never the patterns. */
  /* What a design's portal pictures were drawn from: when that hasn't changed since the last save, its pictures in
     the portal are still right and it isn't drawn again (a re-save after editing two designs draws two, not 27). */
  const picSig = (d, noProducts, C) => {
    const skip = (k, v) => (v && typeof v === "object" && (v instanceof Blob || (typeof HTMLCanvasElement !== "undefined" && v instanceof HTMLCanvasElement)
      || (typeof ImageBitmap !== "undefined" && v instanceof ImageBitmap) || (typeof HTMLImageElement !== "undefined" && v instanceof HTMLImageElement)) ? undefined : v);
    const E = C.S, lb = C.logoBlob, cb = C.courseBlob;
    const str = JSON.stringify(d.spec, skip) + "|" + drawVerOf(d.spec.kind) + "|" + (lb ? `${lb.size}.${lb.type}` : "") + "|" + (cb ? cb.size : "")
      + "|" + JSON.stringify(E.logoMap ? E.logoMap() : null) + (noProducts ? "" : "|" + E.products.filter((p) => p !== "Barrel Fairway").join(","))
      // the session's logo size, on designs that use it: changing it redraws what the club sees (220 is the standard, left
      // out so designs already sent at it aren't all drawn again)
      + (d.spec.logoScale || C.logoSize === 220 || ["custom", "pattern", "patch", "logoscatter"].includes(d.spec.kind) ? "" : `|size${C.logoSize}`);
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36) + str.length.toString(36);
  };
  const sigKey = (token) => `hcs-picsig:${token}`;
  const readSigs = (token) => { try { return JSON.parse(localStorage.getItem(sigKey(token)) || "{}"); } catch { return {}; } };
  // what the portal already has, from the server (so another computer, or a cleared browser, doesn't redraw a whole club);
  // this browser's own list fills in anything still going up
  const readSigsEverywhere = async (token) => {
    let server = {}, pics = {}, only = {};
    try {
      const d = (await axios.get(`${API_ROOT}/headcover-studio/picture-sigs/${encodeURIComponent(token)}`, { withCredentials: true })).data;
      server = d.sigs || {}; pics = d.pics || {}; only = d.only || {};
    } catch { /* offline: this browser's list */ }
    return { sigs: { ...server, ...readSigs(token) }, pics, only };
  };
  const writeSigs = (token, m) => { try { localStorage.setItem(sigKey(token), JSON.stringify(m)); } catch { /* full or private: it just draws everything next time */ } };

  const drawingPics = useRef(0);   // portal pictures still being drawn (the email waits for these and the uploads)
  /* One club at a time. Each save keeps its own logo, photos and art from the moment it was saved and is drawn by its own
     copy of the drawing engine: the Studio's engine holds one logo, so opening the next club while the last one was still
     being drawn used to put the new club's logo on the rest of the old club's pictures. */
  const drawLine = useRef(Promise.resolve());
  const drawProductPictures = (list, letters, token, name, onStep, force, id) => {
    const lb = logoBlob.current, art = new Map();
    list.forEach((d) => { const C = d.spec.custom; if (C) [C.fileId, C.auto && C.auto.from].forEach((a) => { const im = a && S.customArt(a); if (im) art.set(a, im); }); });
    const own = { logo: S.logoSnapshot(), logoBlob: lb, logoSize, courseBlob: courseBlob.current, photos: [...photoBlobs.current], art,
      logoSame: openedLogo.current != null && openedSize.current === logoSize && !logoDirty.current && openedLogo.current === (lb ? `${lb.size}.${lb.type}` : "") };
    if (!id) { id = uuid(); addLine({ id, token, club: name, no: designNo || redrawNo.current, n: list.length }); }   // a redraw by hand
    patchLine(id, { drawing: "wait" });
    drawingPics.current += 1;
    const run = drawLine.current.then(async () => {
      patchLine(id, { drawing: "on" });
      const E = createStudio(dataRef.current);
      E.setClubName(name);
      if (own.logo) E.logoRestore({ ...own.logo, history: [] });
      if (own.courseBlob) await E.setCourse(own.courseBlob);
      for (const [pid, b] of own.photos) { try { await E.setCourse(b, pid); } catch { /* unreadable: that cover uses the setup photo */ } }
      own.art.forEach((im, a) => E.setCustomArt(a, im));
      await drawProductPicturesNow(list, letters, token, name, onStep, force, id, { ...own, S: E });
      await refreshOutbox();   // count the last pictures before it stops saying "drawing"
      patchLine(id, { drawing: "done" });
    }).catch((e) => { patchLine(id, { drawing: "failed", note: "Some pictures didn't draw. Save it again" }); throw e; })
      .finally(() => { drawingPics.current -= 1; refreshOutbox(); });
    drawLine.current = run.catch(() => {});   // the next club goes even when this one failed
    return run;
  };
  const drawProductPicturesNow = async (list0, letters, token, name, onStep, force, saveId, C) => {
    const S = C.S;   // this save's own drawing copy, not the Studio's
    // a design's product pages (their picks) share its letter: the pictures go per design, each product from its own page
    const pagesOf = (d) => list0.filter((x) => letters[x.uid] === letters[d.uid] && x !== d);
    const list = list0.filter((d) => !d.variant || !list0.some((x) => x !== d && !x.variant && letters[x.uid] === letters[d.uid]));
    const batch = String(Date.now()), all = [...new Set(list.map((d) => letters[d.uid]))].join(",");
    let queued = 0, made = 0;   // pictures handed to the upload queue, and drawn or passed over, so far
    const saveAt = (lineRef.current.find((x) => x.id === saveId) || {}).at || Date.now();
    // 1200 px wide so the How it's made strip under each picture stays readable on a phone
    const toJpeg = (cv) => new Promise((r) => { const k = Math.min(1, 1200 / cv.width), c = document.createElement("canvas");
      c.width = Math.round(cv.width * k); c.height = Math.round(cv.height * k);
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(cv, 0, 0, c.width, c.height);
      c.toBlob(r, "image/jpeg", 0.85); });
    // let the screen breathe between drawings (a message, not a timer: the browser slows timers to once a minute in a
    // tab that's been in the background a while, which made a club's redraw crawl)
    const pause = () => new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = () => r(); ch.port2.postMessage(0); });
    // stock designs aren't offered on the Barrel Fairway by themselves: a club sees it where it was drawn for them
    const covers = S.products.filter((p) => p !== "Barrel Fairway").sort((a, b) => (PORTAL_ORDER.indexOf(a) + 99) % 99 - (PORTAL_ORDER.indexOf(b) + 99) % 99);
    // only what changed since the last save (a redraw for the portal draws everything)
    const had = force ? { sigs: {}, pics: {}, only: {} } : await readSigsEverywhere(token), old = had.sigs, sigs = {};
    // a design with product pages (Fairway, Blade… tabs) folds them into one short fingerprint: Drive cuts a long one
    // off, so it never matched and that design redrew every product on every save
    const shortSig = (t) => { let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return "p" + (h >>> 0).toString(36) + t.length.toString(36); };
    list.forEach((d) => {
      const extra = pagesOf(d).map((x) => `${x.spec.product}:${picSig(x, false, C)}`).join("") + (d.wants ? `|${d.wants.map((w) => w.product).join(",")}${d.wantsAll ? "+" : ""}` : "");
      sigs[letters[d.uid]] = extra ? shortSig(picSig(d, false, C) + extra) : picSig(d, false, C);
    });
    /* Which products each design is shown on: their picks when they've told us; a design with its own product pages
       (Single Logo on Driver, Fairway, Hybrid, Blade and Mallet, connected) just those; otherwise every product of the
       session. Then only the pictures that changed are drawn: each product picture keeps what it was drawn from, so
       editing one design, or adding a product to the session, draws just those pictures (not every design again). */
    const prodsFor = (d) => {
      if (d.spec.kind === "custom") return [d.spec.product];   // custom art: just its own product (the rest we draw on request)
      if (d.wants && !d.wantsAll) return d.wants.map((w) => w.product);
      // its own product pages are drawn from those pages; every other product is still offered (Justin, Dec 16: the
      // Camo Driver with a Blade page had every other product greyed out). Only the club's own picks narrow it.
      return [...new Set([d.spec.product, ...pagesOf(d).map((x) => x.spec.product), ...covers, ...(d.wants || []).map((w) => w.product)])];
    };
    const onlyFor = (d) => d.spec.kind === "custom" || (d.wants && !d.wantsAll) ? prodsFor(d).join(",") : "";
    const psigOf = (d, p) => {
      const own = p !== d.spec.product && pagesOf(d).find((x) => x.spec.product === p);
      return shortSig(picSig(own || d, true, C) + "|" + p + (own ? "|own" : "")).slice(1);
    };
    // pictures saved before they carried a fingerprint (sessions from before Dec 10) are still right when the design
    // hasn't been touched since the session was opened and the logo is the same: adding designs to an older session
    // draws just the new ones, not every design again
    const untouched = (d) => C.logoSame && [d, ...pagesOf(d)].every((x) => x.opened && x.opened === JSON.stringify(packSpec(x.spec)));
    const need = {};   // letter -> products to draw
    list.forEach((d) => {
      const L = letters[d.uid];
      need[L] = prodsFor(d).filter((p) => {
        const have = had.pics[`${L}|${p}`];
        if (have === psigOf(d, p)) return false;   // this product's picture is current
        if (have === "" && old[L] === sigs[L]) return false;   // drawn before per-product records, and unchanged
        if (have === "" && !old[L] && untouched(d)) return false;   // drawn before fingerprints, and untouched since opening
        return true;
      });
      // the products it's limited to changed: its main picture carries the new list
      if (!need[L].length && (had.only[L] || "") !== onlyFor(d) && Object.keys(had.only).length) need[L] = [d.spec.product];
    });
    let todo = list.filter((d) => need[letters[d.uid]].length);
    // nothing changed but the set of designs did (one deleted): the first design's main picture carries the new list
    const onlyList = !todo.length && Object.keys(old).sort().join(",") !== Object.keys(sigs).sort().join(",");
    if (onlyList) todo = list.slice(0, 1);
    const queue = async (pics, sig) => {   // sig: the design is complete once these are up (the server keeps it on them)
      if (!pics.length) return;
      if (sig) pics.forEach((x) => { x.sig = sig; });
      await putJob({ id: uuid(), type: "pictures", createdAt: Date.now(), saveId, saveAt, club: name, sessionKey: token, batch, designs: list.length, all, ver: picturesVersion(), pics, status: "waiting" });
      queued += pics.length; patchLine(saveId, { queued }); refreshOutbox(); runOutbox();
    };
    const draw = async (d, p) => {
      const src = d.spec, letter = letters[d.uid];
      await pause();
      try {
        let page = null;
        const own = p !== src.product && pagesOf(d).find((x) => x.spec.product === p);   // that product's own page
        if (own) { const u = await unparked(own); if (u.canvas) page = await pageWithHowMade(u.spec, u.canvas, u.flat, u.outside, undefined, S);
          else { const r = await S.renderSpec(own.spec, optsFor(own.spec)); if (r && r.canvas) { page = await pageWithHowMade(own.spec, r.canvas, r.flat, r.outside, undefined, S); r.canvas.width = r.canvas.height = 0; if (r.flat) r.flat.width = r.flat.height = 0; } } }
        else if (p === src.product) { const u = await unparked(d); if (u.canvas) page = await pageWithHowMade(u.spec, u.canvas, u.flat, u.outside, undefined, S); }
        else {
          const spec = await sameDesignFor(src, p, { S, slots, swapped });   // custom art: null unless it's a main + secondary logo layout
          const r = spec ? await S.renderSpec(spec, optsFor(spec)) : null;
          if (r && r.canvas) {
            page = await pageWithHowMade(spec, r.canvas, r.flat, r.outside, undefined, S);
            r.canvas.width = r.canvas.height = 0; if (r.flat) r.flat.width = r.flat.height = 0;   // only the finished picture is kept
          }
        }
        if (!page) return null;
        const pic = { letter, product: p, base: p === src.product, custom: src.kind === "custom", name: designTitle(src), blob: await toJpeg(page),
          psig: psigOf(d, p),
          ...(onlyFor(d) ? { only: onlyFor(d) } : {}) };   // the portal shows this design on these products only
        page.width = page.height = 0;
        return pic;
      } catch (e) { console.warn("[HeadcoverStudio] picture skipped", p, e); return null; }
      finally { made += 1; patchLine(saveId, { drawn: made }); }
    };
    const steps = todo.length * 2;
    const stays = (d) => d.spec.kind === "custom" && S.isNeedlepoint(d.spec.product);   // belts and key fobs: only their own page
    patchLine(saveId, { total: onlyList ? todo.length : todo.reduce((n, d) => n + need[letters[d.uid]].filter((p) => p === d.spec.product || !stays(d)).length, 0), drawn: 0, queued: 0 });
    // first every changed design's main picture (the one the customer sees first), so they can start reviewing in a
    // minute or two; then each design on the other products
    for (const [di, d] of todo.entries()) {
      if (onStep) onStep(di + 1, steps);
      if (!onlyList && !need[letters[d.uid]].includes(d.spec.product)) continue;   // its main picture is current
      const pic = await draw(d, d.spec.product);
      await queue(pic ? [pic] : [], sigs[letters[d.uid]]);
    }
    if (!onlyList) {
      for (const [di, d] of todo.entries()) {
        if (onStep) onStep(todo.length + di + 1, steps);
        if (stays(d)) continue;
        const pics = [];
        for (const p of need[letters[d.uid]].filter((x) => x !== d.spec.product)) { const pic = await draw(d, p); if (pic) pics.push(pic); }
        await queue(pics, sigs[letters[d.uid]]);
      }
    }
    writeSigs(token, sigs);
  };

  const latestSave = useRef(null);
  const [askName, setAskName] = useState(null);   // the "Which customer?" box when saving without a club name
  const saveToFolder = async () => {
    crumb("save", { n: designs.length });
    const name = club.trim();
    if (!name) return setAskName("");   // no club name yet: ask for it right here, then save
    if (artUploads.current.size) {   // custom art still going up: save once it's all in Drive (with this screen's latest state)
      showToast(`Finishing ${artUploads.current.size} art upload${artUploads.current.size > 1 ? "s" : ""}, then saving…`, null, null, 60000);
      await Promise.allSettled([...artUploads.current.values()]);
      await new Promise((r) => setTimeout(r, 50));
      return latestSave.current && latestSave.current();
    }
    const stuck = designs.filter((d) => d.spec.kind === "custom" && String(d.spec.custom?.fileId || "").startsWith("tmp-") && (d.locked || !designs.some((x) => x.locked)));
    if (stuck.length) return showToast(`The art for ${stuck.map((d) => d.spec.name).join(", ")} didn't upload. Replace it in Edit, then save.`);
    // a design's product pages (the club's picks) go with it
    const lockedLetter = (d) => d.variant && designs.some((b) => b.letter === d.letter && !b.variant && b.locked);
    const locked = designs.filter((d) => d.locked || lockedLetter(d));
    const want = locked.length ? locked : designs;
    // a locked design that isn't drawn yet used to be left out without a word (17 of Promontory's designs went up):
    // draw them first, then save
    const undrawn = want.filter((d) => !drawn(d));
    if (undrawn.length && !saveDrawTry.current) {
      saveDrawTry.current = true;
      showToast(`Drawing ${undrawn.length} design${undrawn.length > 1 ? "s" : ""}, then saving…`, null, null, 60000);
      try { await renderAll(designs, new Set(undrawn.map((d) => d.uid))); } catch { /* saved without them below, and said so */ }
      await new Promise((r) => setTimeout(r, 50));
      return latestSave.current && latestSave.current();
    }
    saveDrawTry.current = false;
    const list = want.filter(drawn);
    if (!list.length) return;
    const left = designs.length - list.length;
    if (left) showToast(locked.length
      ? `Saving the ${list.length} locked designs. ${left} unlocked ${left > 1 ? "aren't" : "isn't"} sent: lock ${left > 1 ? "them" : "it"} to include ${left > 1 ? "them" : "it"}.`
      : `Saving ${list.length} designs. ${left} couldn't be drawn.`, null, null, 12000);
    const token = shareToken || shareToken_();
    if (!shareToken) setShareToken(token);
    const jobId = uuid();
    addLine({ id: jobId, token, club: name, no: designNo, n: list.length, prep: true, drawing: "wait" });
    setSave({ state: "saving", url: shareUrl(token), step: "Getting the pages ready…" });
    const no = await ensureDesignNo(token);   // null when offline: the number comes when the save goes up
    // each design in the PDF gets its letter (D1042-A, -B…), kept for good
    const used = new Set(designs.map((d) => d.letter).filter(Boolean)), letters = {};
    topLetter.current = topLetterOf(used, topLetter.current);
    const nextLetter = () => { for (let i = topLetter.current + 1; ; i++) { const L = letterAt(i); if (!used.has(L)) { used.add(L); topLetter.current = i; return L; } } };   // after every letter used before
    list.forEach((d) => { letters[d.uid] = d.letter || nextLetter(); });
    if (list.some((d) => !d.letter)) setDesigns((p) => p.map((d) => (letters[d.uid] && !d.letter ? { ...d, letter: letters[d.uid] } : d)));
    const label = (d) => (no ? `${no}-${letters[d.uid]}` : `Design ${letters[d.uid]}`) + (d.spec.kind === "custom" && (d.spec.custom?.status || "sketch") !== "final" ? ` · ${ART_STATUS[d.spec.custom?.status || "sketch"]}` : "");
    setSave((v) => ({ ...v, designNo: no }));
    try {
      const logo = S.hasLogo() ? await canvasToBlob(S.logoCanvas()) : null;
      const job = { id: jobId, createdAt: Date.now(), club: name, kind: locked.length ? "picks" : "concepts", token, presentationId: uuid(),
        status: "waiting", shareDone: false, sharePages: [await coverPage(name, no)], designs: [],
        designNo: no, sessionKey: token, sessionDone: false,   // the customer-link code is the session's key on every device
        rep: rep === HOUSE_REP ? "" : (rep || ""), requestId: (request && request.id) || "",   // the club's sales rep goes on the club; a rep's request becomes this design
        count: designs.filter((d) => !d.variant).length, lockedCount: designs.filter((d) => d.locked && !d.variant).length,   // a design's product pages count once
        studio: { v: 1, club: name, logoMap: S.logoMap() }, logo, course: courseBlob.current || null,
        order: [...new Set(list.map((d) => letters[d.uid]))],   // the order of the strip is the order the club sees
        anyQty: [...new Set(list.filter((d) => d.anyQty).map((d) => letters[d.uid]).filter(Boolean))],   // designs with no minimum
        // true custom shapes (art past the pattern): 24 of one product in the portal. Left out when a design hasn't
        // been drawn yet, so an unknown never clears a shape the portal already knows about
        ...(list.some((d) => shapeOf(d) === null) ? {} : { shape: [...new Set(list.filter((d) => shapeOf(d)).map((d) => letters[d.uid]).filter(Boolean))] }) };
      for (const d of list) {
        const page = await proofPage(d, label(d));
        job.sharePages.push(page);
        const o = optsFor(d.spec), f = furOf(d.spec), hasFur = !!f;
        job.designs.push({ key: uuid(), page, designId: uuid(),
          meta: {
            productType: isFairwayBarrel(d.spec) ? "barrel_fairway" : productType(d.spec.product),   // the order form reads "barrel" as the Barrell Driver
            product: d.spec.product,
            designName: designTitle(d.spec),
            colorway: d.spec.cw || "",
            sourcePsdDriveFileId: "",
            printPdfDriveFileId: "",
            materials: designMaterials(d.spec),
            furColorName: hasFur ? furInvName(f) : "",
            furColorHex: hasFur ? f.hex : "",
            furColorRgb: hasFur ? f.rgb : null,
            quantity: Number(d.order?.qty) > 0 ? Number(d.order.qty) : null,
            // a product page with no due date of its own takes its design's (same letter)
            dueDate: d.order?.due || (designs.find((x) => x.letter && x.letter === letters[d.uid] && x.order?.due) || {}).order?.due || "",
            designLetter: letters[d.uid],
            ...(() => {   // custom art past the pattern: the order form flags the up-charge
              if (d.spec.kind !== "custom") return {};
              const n = (d.outside && d.outside.pieces) || 0, sh = S.customShapeOf(d.spec.custom || {}, n ? [1] : []);
              return sh ? { customShape: sh, customShapeNote: sh === "addon" ? "add-on pieces sewn into the seam (circled on the page)" : "custom pattern" } : {};
            })(),
            // everything needed to redraw this design exactly, at any size
            studio: { spec: JSON.parse(JSON.stringify(packSpec(d.spec))), oneColor: !!o.oneColor, logoScale: o.logoScale, furId: f ? f.id : null },
          } });
      }
      // the whole session, so the design number opens it again later on any device
      const toUrl = (b) => (b ? new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); }) : null);
      job.session = JSON.stringify({ v: 1, name, thumb: designs[0] && designs[0].thumb ? designs[0].thumb : null,
        logo: await toUrl(logoBlob.current || logo), course: await toUrl(await shrinkPhoto(courseBlob.current)),
        photos: Object.fromEntries(await Promise.all(Object.entries(usedPhotos(designs)).map(async ([k, b]) => [k, await toUrl(await shrinkPhoto(b))]))),
        settings: { logoMap: S.logoMap(), slots: slots.map((m) => m && m.id), furId, logoSize, oneColor, products, swapped, variant, tol, inside, shareToken: token, rep, request, topLetter: topLetter.current },
        designs: designs.map((d) => ({ spec: packSpec(d.spec), orig: d.orig ? packSpec(d.orig) : null, locked: d.locked, autoLock: !!d.autoLock, order: d.order || null, letter: letters[d.uid] || d.letter || null, anyQty: !!d.anyQty,
          ...(d.variant ? { variant: true, follow: !!d.follow } : {}), ...(d.wants ? { wants: d.wants } : {}), ...(d.wantsAll ? { wantsAll: true } : {}), ...(d.memo ? { memo: d.memo } : {}) })) });
      const firstPick = await unparked(list[0]);   // the picture on the Designs list
      job.thumb = firstPick && firstPick.canvas ? await new Promise((r) => { const c = document.createElement("canvas"), k = 360 / firstPick.canvas.width; c.width = 360; c.height = Math.round(firstPick.canvas.height * k);
        const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(firstPick.canvas, 0, 0, c.width, c.height); c.toBlob(r, "image/jpeg", 0.8); }) : null;
      // notes to yourself on designs (unsent ones too): the server emails them when the session is kept
      job.memos = designs.filter((d) => (d.memo || "").trim()).map((d) => ({ letter: letters[d.uid] || d.letter || "", design: d.spec.design || d.spec.name || "", text: d.memo.trim() }));
      await putJob(job);
      await refreshOutbox();
      patchLine(jobId, { prep: false, no });
      saveRef.current = { ...(saveRef.current || {}), jobId: job.id };   // so progress shows before the next render
      setSave((v) => ({ ...v, state: "sending", jobId: job.id, step: "Sending the customer's copy…" }));
      runOutbox();
      drawProductPictures(list, letters, token, name, null, false, jobId).catch((e) => console.warn("[HeadcoverStudio] product pictures", e));
      return { id: job.id, designNo: job.designNo };   // so an email can wait for this very save (saveLanded)
    } catch (e) {
      dropLine(jobId);   // it never got in line: the box says why
      setSave((v) => ({ ...(v || {}), state: "error", error: e?.message || String(e) }));
    }
  };

  /* ---------- render ---------- */
  if (loadError) return <div className="hcs" ref={rootRef}><div className="loading">{loadError}</div></div>;
  if (!ready) return <div className="hcs" ref={rootRef}><div className="loading">Loading Headcover Studio…</div></div>;

  const roles = S.roles(hasTemplates);
  const yourColors = [...new Set([...slots.filter(Boolean), ...suggestions.map((s) => s.material), S.WHITE, S.BLACK])];
  // a role can be limited to one line (the riveted plate: emboss patch leather only); patch leathers are only offered
  // for patches
  const pickRoleDef = cur && pickRole != null ? cur.spec.roles[pickRole] : null;
  const onlyLine = pickRoleDef ? roleLine(cur.spec.kind, pickRoleDef.label) : null;
  const patchOk = pickRoleDef ? roleAllowsPatchLeather(cur.spec.kind, pickRoleDef.label) : false;
  const matchQ = (m) => !pickQuery || `${m.name} ${m.line}`.toLowerCase().includes(pickQuery.toLowerCase());
  const pickPool = onlyLine ? materials.filter((m) => m.line === onlyLine && matchQ(m))
    : (pickLine === "Your colors" ? yourColors : materials.filter((m) => (pickLine === "All" || m.line === pickLine) && matchQ(m)))
        .filter((m) => patchOk || m.line !== PATCH_LINE);
  const pickLines = lines.filter((l) => patchOk || l !== PATCH_LINE);
  const lockedCount = designs.filter((d) => d.locked).length;

  latestSave.current = saveToFolder;
  designsLive.current = designs;
  // the review screen's parts: laid out side by side on landscape tablets and computers (big rendering on the left,
  // every button on the right, the pages along the bottom), stacked on phones and portrait tablets
  const barEl = (
          <div className="rv-bar">
            <button onClick={() => { setView("setup"); setEditing(false); }}>← Setup</button>
            <div className="title">{club.trim() || "Concepts"}</div>
            <span className="small">{designs.length ? `${idx + 1} / ${designs.length}` : "No designs"} · {lockedCount} locked</span>
            <div className="sp" />
            <button className="on" disabled={busy} onClick={() => buildBatch({ next: true })}
              title="Replaces every design that isn't locked with new combinations of your colors">
              Create new ones{designs.length - lockedCount ? ` (${designs.length - lockedCount})` : ""}
            </button>
            <button onClick={() => openAddOne()} title="Add one design: pick the style and the product, and it goes on the end in your colors">+ Design</button>
            <button onClick={() => setCustomOpen(true)} title="Add a design from finished art laid out on the pattern: course drawing, hole map, mascot (PNG, JPG, PDF or PSD)">+ Custom design</button>
            <button onClick={() => openNeedlepoint(null)} title="Design a needlepoint belt or key fob in the Needlepoint Studio; its Save adds the design here">+ Needlepoint</button>
            <button onClick={() => { setNpMake((m) => (m.belt || m.fob ? m : { belt: true, fob: true })); seedNpLogo(); setNpBatch(true); }} title="Add belts and key fobs to this session: up to 3 logos, split the art from the text, pick threads">+ Belts &amp; key fobs</button>
            <button onClick={dlLocked}>Download locked</button>
            <button onClick={dlSheet}>Download all</button>
            {shareToken && <button onClick={() => setSave({ state: "qr", url: shareUrl(shareToken), shared: true, designNo })} title="Show the customer's QR code again">QR code</button>}
            <button className="savebtn" onClick={() => saveToFolder()} title="Saves the locked designs (or all, if none are locked) as one PDF, a design per page, in the club's customer folder. Upload that PDF on the order form.">Save to customer folder</button>
            <button className="savebtn savebtn-mail" onClick={() => openNotify("new")} title="Saves to their folder, then emails the people you pick that their designs are ready in their portal.">Save and email them</button>
          </div>
  );
  // the needlepoint logos: up to 3, each can be split. The same on the Needlepoint setup and in a started session
  const npLogoPicker = () => (<>
          <div className="nplogos">
            {npLogos.map((g, i) => (
              <div key={g.id} className="nplogo">
                <img src={g.url} alt="" />
                <div className="nplogo-lab">Logo {i + 1}{g.lib ? " · saved" : ""}</div>
                {!(g.lib && g.part) && <button className="nplogo-split" onClick={() => openNpSplit(g)} disabled={npSplit && npSplit.busy}
                  title="Split the art from the text or year under it, so each is its own logo">{npSplit && npSplit.busy && npSplit.id === g.id ? "Splitting…" : "✂ Split"}</button>}
                <div className="nplogo-btns">
                  {npLogos.length > 1 && <button onClick={() => moveNpLogo(i, -1)} disabled={i === 0} aria-label="Move left">←</button>}
                  <button onClick={() => removeNpLogo(g.id)} aria-label="Remove">✕</button>
                  {npLogos.length > 1 && <button onClick={() => moveNpLogo(i, 1)} disabled={i === npLogos.length - 1} aria-label="Move right">→</button>}
                </div>
              </div>
            ))}
            {npLogos.length < 3 && (
              <button className="nplogo nplogo-add" onClick={() => npLogoAddRef.current?.click()}>
                <span className="plus">+</span><span>Add a logo</span>
              </button>
            )}
          </div>
          {npLogos.some((g) => !g.part) && <div className="small" style={{ marginTop: 6 }}>Logo with text or a year under it? Press ✂ Split to make the art and the text separate logos.</div>}
          {npLogos.length < 3 && (
            <div className="npbtns">
              <button onClick={pasteNpLogo}>📋 Paste</button>
              <button onClick={() => npLogoAddRef.current?.click()}>Photo / file</button>
              <button onClick={() => setNpLibPick("set")} title="This customer's saved needlepoint logos: no AI step">Saved logos</button>
              <button onClick={() => setDropQr(true)} title="Show the QR code customers scan to send their logo from their phone">📱 From a phone</button>
            </div>
          )}
          <input type="file" ref={npLogoAddRef} accept="image/*,.pdf,.ai,.eps,application/pdf,application/postscript,application/illustrator" hidden multiple
            onChange={async (e) => { const fs = [...e.target.files].slice(0, 3 - npLogos.length); e.target.value = ""; for (const f of fs) await addNpLogoFile(f); }} />
          {drops.length > 0 && npLogos.length < 3 && (
            <div className="drops">
              <div className="small">Sent from phones · tap one to add it</div>
              <div className="droprow">
                {drops.slice(0, 8).map((it) => (
                  <button key={it.id} className="drop1" onClick={() => useNpDrop(it)} title={`${it.file}${it.name ? ` · ${it.name}` : ""}`}>
                    {dropPics[it.id] ? <img src={dropPics[it.id]} alt="" /> : <span className="droptype">{(it.file.split(".").pop() || "file").toUpperCase()}</span>}
                    <span className="dropname">{it.name || new Date(it.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
  </>);
  const emptyEl = <div className="empty-state"><div className="big">Every design is deleted.</div><button className="on" onClick={() => buildBatch({ next: true })}>Create new ones</button></div>;
  const carouselEl = (
                <Carousel designs={designs} idx={idx} setIdx={(i) => { setIdx(i); setPickRole(null); }} flat={flatView} artOf={npArtOf} closeOf={(d) => S.patchPicture(d.spec, CLOSE_PX)}>
                  {cur?.locked && <div className="lockbadge">🔒 Locked</div>}
                  {customBusy && view === "review" && <div className="npbusy">{customBusy}</div>}
                  {cur?.spec?.custom?.np && (
                    <div className="npstagebtns">
                      <button onClick={() => {
                        const art = npArtOf(cur) || cur.flat || cur.canvas;
                        try { setNpZoom({ url: art.toDataURL("image/png"), zoom: 3 }); } catch { showToast("That picture couldn't be shown big."); }
                      }}>🔍 Close-up</button>
                      <button className="on" onClick={() => openNeedlepoint(cur.spec.custom.np)}>✎ Stitches</button>
                    </div>
                  )}
                </Carousel>
  );
  // the products the club picked for this design (their change request), one tab per product page
  const prodTabs = (() => {
    if (!cur || !cur.letter) return null;
    const g = designs.map((d, i) => ({ d, i })).filter((x) => x.d.letter === cur.letter);
    const base = (g.find((x) => !x.d.variant) || g[0]).d;
    if (!base.wants && g.length < 2) return null;
    const want = (p) => (base.wants || []).find((w) => w.product === p);
    const note = (base.wants || []).map((w) => w.note).find(Boolean);
    return (
      <div className="prodtabs">
        <span className="pt-lbl">{base.wants ? "They picked" : "Products"}</span>
        {g.map(({ d, i }) => {
          const w = want(d.spec.product);
          return (
            <button key={d.uid} className={`pt-tab${d === cur ? " on" : ""}${d.variant && !d.follow ? " own" : ""}`}
              onClick={() => { setIdx(i); setPickRole(null); }}
              title={d.variant ? (d.follow ? "Follows the first page until you change it here" : "Changed on its own") : "Changes here carry to the other products, unless one was changed on its own"}>
              {specLabel(d.spec)}{w && w.qty ? <small>{w.qty}</small> : null}{d.variant && !d.follow ? <i>own</i> : null}
            </button>
          );
        })}
        {note ? <span className="pt-note">"{note}"</span> : null}
      </div>
    );
  })();
  const memoEl = cur ? <DesignMemo key={cur.uid} text={cur.memo} onChange={(memo) => updateDesign(cur.uid, { memo })} /> : null;
  const metaEl = cur ? (
                  <div className="rv-meta">
                    {prodTabs}
                    <div className="nm">{specLabel(cur.spec)} · {designTitle(cur.spec)}{cur.spec.kind === "custom" ? <><span className={"dstat art-" + (cur.spec.custom?.status || "sketch")}>{ART_STATUS[cur.spec.custom?.status || "sketch"]}</span>{cur.spec.custom?.uploading === "yes" && <span className="cw">· art uploading…</span>}{cur.spec.custom?.uploading === "failed" && <span className="cw" style={{ color: "#b3261e" }}>· art didn't upload</span>}</> : <span className="cw">Colorway {cur.spec.cw}</span>}
                      {designLabel(cur) && <span className="dlabel">{designLabel(cur)}</span>}
                      {cur.letter && orders[cur.letter] ? <span className="dstat ordered">Ordered #{orders[cur.letter]}</span>
                        : cur.locked ? <span className="dstat approved">Approved</span> : <span className="dstat">Concept</span>}</div>
                    <div className="chips">
                      {cur.spec.kind === "custom" && !cur.spec.custom?.leatherSet && !S.isNeedlepoint(cur.spec.product) && (fileMaterials(cur.spec).length
                        ? fileMaterials(cur.spec).map((m, k) => <span key={"f" + k} className="mchip" title={`${m.category} ${m.colorName}, read from the art file${m.name ? ` · inventory: ${m.name}` : ""}`}><span className="dot" style={{ background: m.hex || "#cfcabf" }} />{m.colorName} {m.category}</span>)
                        : <span className="mchip" style={{ color: "#b3261e" }} title="The order form can't fill in the material until a leather is picked in Edit">No leather set</span>)}
                      {(cur.spec.kind === "custom" && !cur.spec.custom?.leatherSet ? [] : cur.spec.roles).map((r, k) => (
                        <span key={k} className="mchip" title={`${r.label}: ${r.mat.name} · ${r.mat.line}`}><span className="dot" style={tileBg(r.mat)} />{r.mat.name}</span>
                      ))}
                    </div>
                    <div className="orderrow">
                      <label>Qty <input type="number" min="0" step="1" inputMode="numeric" placeholder="0" value={cur.order?.qty || ""} onChange={(e) => setOrder(cur, { qty: e.target.value.replace(/[^0-9]/g, "") })} /></label>
                      <label>Due <input type="date" value={cur.order?.due || ""} onChange={(e) => setOrder(cur, { due: e.target.value })} /></label>
                      {[6, 8, 10].map((w) => <button key={w} className="wk" onClick={() => setOrder(cur, { due: weeksOut(w) })} title={`${w} weeks from today`}>{w} wk</button>)}
                      {cur.order?.due && <button className="wk" onClick={() => { dueForAll(cur.order.due); showToast("Same due date on every locked design."); }} title="Use this due date on every locked design">Same for all</button>}
                    </div>
                    <div className="acts">
                      <button className={editing ? "on" : ""} onClick={() => { setEditing((v) => !v); setPickRole(null); }}>✎ Edit</button>
                      <button onClick={openAddProducts} title="Show this same design on other products (new pages right after this one)">＋ Products</button>
                      <button onClick={copyDesign} title="Another version of this design (different background or colours), right after this one">⧉ Copy</button>
                      <button onClick={() => removeDesign(cur)}>🗑 Delete</button>
                      <button className={cur.locked ? "on lock" : "lock"} onClick={() => toggleLock(cur)}>{cur.locked ? "🔒 Locked" : "🔓 Lock"}</button>
                      <label className={"anyqty" + (cur.anyQty ? " on" : "")} title="The club can order this design in any quantity: no minimums">
                        <input type="checkbox" checked={!!cur.anyQty} onChange={() => toggleAnyQty(cur)} /> Any quantity
                      </label>
                      <button onClick={() => setFlatView((v) => !v)}>{flatView ? "3D proof" : "Flat layout"}</button>
                      <button className={cur.spec.pageView === "flat" ? "on" : ""} title="What this design's page shows in the PDF and the customer's copy"
                        onClick={() => { const pv = cur.spec.pageView === "flat" ? undefined : "flat"; updateDesign(cur.uid, { spec: { ...cur.spec, pageView: pv }, orig: cur.orig ? { ...cur.orig, pageView: pv } : cur.orig }); setFlatView(!!pv); }}>
                        {cur.spec.pageView === "flat" ? "Customer: flat" : "Customer: 3D"}</button>
                      <button onClick={async () => { const c = await unparked(cur); if (c && c.canvas) downloadCanvas(flatView && c.flat ? c.flat : c.canvas, `${slug(club)}_${slug(cur.spec.design)}_${cur.spec.cw}.png`); }}>PNG</button>
                    </div>
                  </div>
  ) : null;
  const stripEl = (
                <div className="strip">
                  {designs.map((d, i) => (
                    <div key={d.uid} className={"tn" + (i === idx ? " cur" : "") + (d.locked ? " locked" : "") + (dragTn === i ? " dragging" : "")} onClick={() => { setIdx(i); setPickRole(null); }} title={`${d.spec.design} ${d.spec.cw}. Drag to change the order the club sees.`}
                      draggable onDragStart={(e) => { setDragTn(i); try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); } catch { /* old browsers */ } }}
                      onDragEnd={() => setDragTn(null)} onDragOver={(e) => { if (dragTn != null) { e.preventDefault(); e.stopPropagation(); } }}
                      onDrop={(e) => { if (dragTn == null) return; e.preventDefault(); e.stopPropagation(); moveDesignTo(dragTn, i); setDragTn(null); }}>
                      {d.thumb ? <img src={d.thumb} alt="" draggable={false} /> : <span className="small">…</span>}
                      {d.locked && <span className="lk">🔒</span>}
                      {d.memo && <span className="memo-dot" title={d.memo}>📝</span>}
                      {Number(d.order?.qty) > 0 && <span className="qty">×{d.order.qty}</span>}
                    </div>
                  ))}
                </div>
  );
  const editorEl = editing && cur ? (
                <div className="editor">
                  <h3>Edit design</h3>
                  {prodTabs ? (<>
                    {prodTabs}
                    <div className="small prodtabs-tip">{cur.variant ? `Changes here are for the ${specLabel(cur.spec)} only.`
                      : "Changes here carry to their other products, unless one was changed on its own."}</div>
                  </>) : null}
                  <div className="small">Click a part, then pick its material. Edited designs are locked so “Create new ones” keeps them.</div>
                  {cur.spec.roles.map((r, k) => (<React.Fragment key={k}>
                    <div className={"role" + (pickRole === k ? " on" : "")} onClick={() => setPickRole(pickRole === k ? null : k)} data-role={k}>
                      <span className="sw" style={tileBg(r.mat)} />
                      {cur.spec.kind === "custom" && !cur.spec.custom?.leatherSet
                        ? (fileMaterials(cur.spec).length
                          ? <span className="rl"><span className="small">{r.label} · from the art file</span><br /><b>{fileMaterials(cur.spec).map((m) => m.colorName).join(", ")}</b> <span className="small">{[...new Set(fileMaterials(cur.spec).map((m) => m.category))].join(", ")}</span></span>
                          : <span className="rl"><span className="small">{r.label}</span><br /><b style={{ color: "#b3261e" }}>Not set</b> <span className="small">pick one so the order fills in</span></span>)
                        : <span className="rl"><span className="small">{r.label}</span><br /><b>{r.mat.name}</b> <span className="small">{r.mat.line}</span></span>}
                      <span className="chev">{pickRole === k ? "▾" : "▸"}</span>
                    </div>
                    {pickRole === k && (
                      <div className="picker">
                        {onlyLine ? <div className="small" style={{ margin: "4px 0" }}>{onlyLine} only</div> : <div className="lines">
                          {["Your colors", ...pickLines].map((l) => <button key={l} className={l === pickLine ? "on" : ""} onClick={() => setPickLine(l)}>{l}</button>)}
                        </div>}
                        <input type="text" value={pickQuery} onChange={(e) => { setPickQuery(e.target.value); if (pickLine === "Your colors") setPickLine("All"); }} placeholder="Search all materials" />
                        <div className="lib">
                          {pickPool.map((m) => (
                            <div key={m.id} className={"swt" + (cur.spec.roles[pickRole]?.mat?.id === m.id ? " sel" : "") + (invMap && !invMap[m.id] ? " noinv" : "")}
                              onClick={() => setRole(pickRole, m)} title={`${m.name} · ${m.line}`}>
                              <div className="t" style={tileBg(m)} />
                              <div className="nm">{m.name}</div><div className="ln">{m.line}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </React.Fragment>))}
                  {cur.spec.kind !== "custom" && (   // swap the logo on this one design only (every other design keeps the session logo)
                    <div className="patctl">
                      <div className="logomove">
                        <span>{cur.spec.altLogo ? <b>This design has its own logo</b> : "Logo · same as every design"}</span>
                        <label className="filebtn">{altBusy ? "Cleaning it up…" : cur.spec.altLogo ? "Change…" : "Swap logo on this design…"}
                          <input type="file" accept="image/*,.pdf,.ai,.eps,application/pdf,application/postscript" disabled={altBusy} style={{ display: "none" }} onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; setDesignAltLogo(f); }} />
                        </label>
                        {cur.spec.altLogo && <button className="ghost" onClick={() => setDesignAltLogo(null)}>Back to the club logo</button>}
                      </div>
                    </div>
                  )}
                  {cur.spec.kind !== "pattern" && cur.spec.kind !== "patch" && cur.spec.kind !== "custom" && cur.spec.kind !== "logoscatter" && (() => {   // (scattered logos have their own size, in inches, below)
                    // the slider runs in inches along the logo's longer side; the design still saves its scale
                    const v = curIn ? curIn.scale : cur.spec.logoScale || logoSize / 100, long = (z) => Math.max(z.w, z.h);
                    const small = curIn && S.logoInches(cur.spec, 0, 0.6), big = curIn && S.logoInches(cur.spec, 0, Math.max(4, v));
                    const per = small ? long(small) / 0.6 : 0, lo = small ? Math.ceil(long(small) * 20 - 1e-6) / 20 : 0, hi = big ? Math.max(lo, Math.floor(long(big) * 20 + 1e-6) / 20) : 0;
                    return (
                      <div className="patctl">
                        <label className="patrow">
                          <span>Logo size{cur.spec.logoScale ? "" : " · same as session"}<b>{inchText(curIn)}</b></span>
                          <input type="range" min={lo} max={hi} step="0.05" disabled={!per} value={curIn ? long(curIn) : 0} onChange={(e) => per && setDesignLogo(+e.target.value / per)} />
                        </label>
                        {cur.spec.logoScale && <button className="ghost" onClick={() => setDesignLogo(null)}>Use session size</button>}
                        <button onClick={logoSizeForAll} title="Every design gets this logo size. Designs already ordered stay as they are.">Change logo size for all designs in the session</button>
                        {!cur.spec.plate && cur.spec.kind !== "number" && (() => {   // move the logo on this design (inches from its standard spot)
                          const at = cur.spec.logoAt || { dx: 0, dy: 0 }, step = 0.125;
                          const nudge = (dx, dy) => setDesignLogoAt({ dx: Math.round((at.dx + dx) * 1000) / 1000, dy: Math.round((at.dy + dy) * 1000) / 1000 });
                          return (
                            <div className="logomove">
                              <span>Move logo{at.dx || at.dy ? <b>{`${at.dx > 0 ? "→" : at.dx < 0 ? "←" : ""}${at.dx ? Math.abs(at.dx) + '"' : ""} ${at.dy > 0 ? "↓" : at.dy < 0 ? "↑" : ""}${at.dy ? Math.abs(at.dy) + '"' : ""}`}</b> : " · standard spot"}</span>
                              <span className="pad">
                                <button onClick={() => nudge(0, -step)} aria-label="Up">↑</button>
                                <button onClick={() => nudge(-step, 0)} aria-label="Left">←</button>
                                <button onClick={() => nudge(step, 0)} aria-label="Right">→</button>
                                <button onClick={() => nudge(0, step)} aria-label="Down">↓</button>
                              </span>
                              {(at.dx || at.dy) ? <button className="ghost" onClick={() => setDesignLogoAt(null)}>Standard spot</button> : null}
                              {/^(Driver|Fairway|Hybrid)$/.test(cur.spec.product) && (
                                <label className={"anyqty" + (cur.spec.logoBack ? " on" : "")} style={{ marginLeft: 6 }} title="Put the logo on the back panel instead of the front">
                                  <input type="checkbox" checked={!!cur.spec.logoBack} onChange={() => liveSpec({ ...cur.spec, logoBack: cur.spec.logoBack ? undefined : true })} /> Logo on the back
                                </label>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    );
                  })()}
                  {cur.spec.kind === "pattern" && (() => {
                    const P = { ...PATTERN_DEFAULT, ...(cur.spec.pattern || {}) };
                    const sl = (k, label, min, max) => (
                      <label className="patrow" key={k}>
                        <span>{label}<b>{P[k].toFixed(2)}"</b></span>
                        <input type="range" min={min} max={max} step="0.05" value={P[k]} onChange={(e) => setPattern({ [k]: +e.target.value })} />
                      </label>
                    );
                    return (
                      <div className="patctl">
                        <div className="small">Logo pattern</div>
                        {sl("size", "Logo size", 0.5, 3)}
                        {sl("gapX", "Space across (X)", 0, 2)}
                        {sl("gapY", "Space down (Y)", 0, 2)}
                        <label className="patrow"><span>Loosen (off the grid)<b>{Math.round((P.loose || 0) * 100)}%</b></span>
                          <input type="range" min={0} max={1} step={0.05} value={P.loose || 0} onChange={(e) => setPattern({ loose: +e.target.value })} /></label>
                        {P.loose > 0 && <button className="ghost" onClick={() => setPattern({ seed: (P.seed || 0) + 1 })}>Shuffle</button>}
                        <label className="chk"><input type="checkbox" checked={P.flip} onChange={(e) => setPattern({ flip: e.target.checked })} /> Alternate upside-down (180 / 0)</label>
                        <label className="chk"><input type="checkbox" checked={P.front} onChange={(e) => setPattern({ front: e.target.checked })} /> Front only (plain back)</label>
                        <label className="chk"><input type="checkbox" checked={P.orig == null ? !!S.patternOwnColours() : P.orig} onChange={(e) => setPattern({ orig: e.target.checked })} /> Logo in its own colours</label>
                        <button className="ghost" onClick={() => setPattern({ ...PATTERN_DEFAULT })}>Reset pattern</button>
                      </div>
                    );
                  })()}
                  {cur.spec.kind === "number" && (() => {   // Old School Number: the number, its size, the band, an optional outline
                    const N = { ...NUMBER_DEFAULTS, ...(cur.spec.number || {}) }, def = cur.spec.numberSlot || { Driver: "1", Fairway: "3", Hybrid: "X" }[cur.spec.product] || "1";
                    const setN = (q) => liveSpec({ ...cur.spec, number: { ...N, ...q } });
                    const stripeOnly = /stripe/i.test(cur.spec.name || "");   // Old School Stripe: no number, just the stripe and the logo
                    const logoOnly = stripeOnly || !!N.logoSpot;
                    return (
                      <div className="patctl">
                        <div className="small">{stripeOnly ? "Logo" : "Number"}</div>
                        <div className="lines" style={{ margin: "2px 0 6px", display: logoOnly ? "none" : undefined }}>
                          {NUMBER_FONTS.map(([id, label]) => <button key={id} className={(N.font || "oldenglish") === id ? "on" : ""} onClick={() => setN({ font: id })}>{label}</button>)}
                        </div>
                        {!stripeOnly && <label className="chk"><input type="checkbox" checked={!!N.logoSpot} onChange={(e) => setN({ logoSpot: e.target.checked })} /> Logo where the number is (no number)</label>}
                        {!logoOnly && <input type="text" maxLength={3} value={N.text === " " ? "" : N.text || def} placeholder="Number or letter" onChange={(e) => setN({ text: e.target.value.toUpperCase().slice(0, 3) || " " })} style={{ width: "100%", margin: "4px 0 6px", textTransform: "uppercase" }} />}
                        <label className="patrow"><span>{logoOnly ? "Logo size" : "Number size"}<b>{logoOnly ? inchText(curIn) : `${Math.round(N.size * 100)}%`}</b></span>
                          <input type="range" min="0.6" max="1.3" step="0.02" value={N.size} onChange={(e) => setN({ size: +e.target.value })} /></label>
                        {!logoOnly && <label className="patrow"><span>Number outline<b>{N.outline ? `${N.outline.toFixed(2)}"` : "none"}</b></span>
                          <input type="range" min="0" max="0.25" step="0.01" value={N.outline} onChange={(e) => setN({ outline: +e.target.value })} /></label>}
                        <label className="chk"><input type="checkbox" checked={N.band !== false} onChange={(e) => setN({ band: e.target.checked })} /> Stripe</label>
                        <div className="small" style={{ marginTop: 8 }}>Colours · tap a dot (or a part above for every leather)</div>
                        {cur.spec.roles.map((r, k) => (
                          <div key={k} style={{ display: "flex", alignItems: "center", gap: 6, margin: "3px 0", flexWrap: "wrap" }}>
                            <span className="small" style={{ width: 98 }}>{r.label}</span>
                            {[...new Set([r.mat, ...yourColors])].filter((m, i, l) => m && l.findIndex((q) => q.id === m.id) === i).map((m) => (
                              <span key={m.id} className={"dot" + (r.mat.id === m.id ? " sel" : "")} title={m.name} style={{ ...tileBg(m), outline: r.mat.id === m.id ? "2px solid #111" : "none", outlineOffset: 1 }} onClick={() => setRole(k, m)} />
                            ))}
                          </div>
                        ))}
                        <button className="ghost" style={{ marginTop: 8 }} onClick={async () => { const c = await S.renderCloseup(cur.spec, 200, optsFor(cur.spec).logoScale); downloadCanvas(c, `${slug(club)}_${slug(cur.spec.product)}_number-${slug(N.text || def)}_${cur.spec.cw}_closeup.png`); }}>Download close-up proof</button>
                      </div>
                    );
                  })()}
                  {cur.spec.kind === "monogram" && (() => {   // tonal print: the one-colour mark all over in a deeper shade of the leather
                    const P = { ...PATTERN_DEFAULT, size: 0.9, gapX: 0.32, gapY: 0.22, ...(cur.spec.pattern || {}) };
                    const sl = (k, label, min, max) => (
                      <label className="patrow" key={k}>
                        <span>{label}<b>{P[k].toFixed(2)}"</b></span>
                        <input type="range" min={min} max={max} step="0.05" value={P[k]} onChange={(e) => setPattern({ [k]: +e.target.value })} />
                      </label>
                    );
                    return (
                      <div className="patctl">
                        <div className="small">Tonal print</div>
                        {sl("size", "Mark size", 0.5, 2)}
                        {sl("gapX", "Space across (X)", 0, 1.5)}
                        {sl("gapY", "Space down (Y)", 0, 1.5)}
                        <button className="ghost" onClick={() => liveSpec({ ...cur.spec, pattern: { ...PATTERN_DEFAULT, size: 0.9, gapX: 0.32, gapY: 0.22 } })}>Reset print</button>
                        <button className="ghost" disabled={!!printing} onClick={downloadPrint}>{printing || "Download print file (300 dpi, no logo)"}</button>
                      </div>
                    );
                  })()}
                  {cur.spec.kind === "custom" && customEditor()}
                  {cur.spec.kind === "riveted" && (() => {   // Riveted Plate: upright or flat, rivet finish, the plate's cut file
                    const P = { ...PLATE_DEFAULT, ...(cur.spec.plate || {}) }, fixed = false;
                    const orient = P.orient || "auto";
                    const setP = (x) => liveSpec({ ...cur.spec, plate: { ...P, ...x } });
                    return (
                      <div className="patctl">
                        <div className="small">Plate</div>
                        {!fixed && <div className="lines" style={{ margin: "4px 0 8px" }}>
                          {[["auto", "Follow the logo"], ["v", 'Vertical 1.6 × 2.4"'], ["h", 'Horizontal 2.6 × 1.6"']].map(([k, n]) => <button key={k} className={orient === k ? "on" : ""} onClick={() => setP({ orient: k === "auto" ? null : k })}>{n}</button>)}
                        </div>}
                        {fixed && <div className="small" style={{ marginBottom: 6 }}>Runs along the top, reading horizontal from the player's side, with the logo turned to match.</div>}
                        <div className="small">Screws (8 mm flat head)</div>
                        <div className="lines" style={{ margin: "4px 0 8px" }}>
                          {[["nickel", "Nickel"], ["brass", "Brass"], ["antique", "Antique brass"], ["black", "Black"]].map(([k, n]) => <button key={k} className={P.rivet === k ? "on" : ""} onClick={() => setP({ rivet: k })}>{n}</button>)}
                        </div>
                        <button className="ghost" onClick={async () => {
                          const svg = await S.plateCutFile(cur.spec);
                          if (svg) downloadBlob(new Blob([svg], { type: "image/svg+xml" }), `${slug(club)}_${slug(cur.spec.product)}_riveted-plate.svg`);
                        }}>Download plate cut file (SVG)</button>
                      </div>
                    );
                  })()}
                  {cur.spec.kind === "perforated" && (() => {   // Perforated: how quickly the grid dissolves; the laser file
                    const P = { ...PERF_DEFAULT, ...(cur.spec.perf || {}) };
                    return (
                      <div className="patctl">
                        <div className="small">Perforation · 0.8 mm holes on a 1/8" grid, 0.6" clear of the seams, 1,000 holes max</div>
                        <label className="patrow"><span>Fade<b>{P.fade < 0.9 ? "longer" : P.fade > 1.1 ? "shorter" : "standard"}</b></span>
                          <input type="range" min="0.6" max="1.6" step="0.05" value={P.fade} onChange={(e) => liveSpec({ ...cur.spec, perf: { ...P, fade: +e.target.value } })} /></label>
                        <button className="ghost" onClick={async () => {
                          const r = await S.perforation(cur.spec, optsFor(cur.spec).logoScale);
                          if (!r) return;
                          downloadBlob(new Blob([r.svg], { type: "image/svg+xml" }), `${slug(club)}_${slug(cur.spec.product)}_perforation_${r.count}-holes.svg`);
                          showToast(`Laser file: ${r.count} holes.`);
                        }}>Download laser file (SVG)</button>
                      </div>
                    );
                  })()}
                  {cur.spec.kind === "colorblock" && (() => {   // Color Block Split: French seam angle and height; cut pieces for production
                    const C = { ...COLORBLOCK_DEFAULT, ...(cur.spec.colorblock || {}) };
                    const setCB = (p) => liveSpec({ ...cur.spec, colorblock: { ...C, ...p } });
                    return (
                      <div className="patctl">
                        <div className="small">French seam</div>
                        <div className="lines" style={{ margin: "4px 0 8px" }}>
                          {[["Rising", 12], ["Straight", 0], ["Falling", -12]].map(([n, a]) => <button key={n} className={Math.sign(C.angle) === Math.sign(a) ? "on" : ""} onClick={() => setCB({ angle: a })}>{n}</button>)}
                        </div>
                        <label className="patrow"><span>Seam angle<b>{Math.abs(C.angle)}°</b></span>
                          <input type="range" min="-25" max="25" step="1" value={C.angle} onChange={(e) => setCB({ angle: +e.target.value })} /></label>
                        <label className="patrow"><span>Seam height<b>{Math.round(C.height * 100)}%</b></span>
                          <input type="range" min="0.25" max="0.85" step="0.01" value={C.height} onChange={(e) => setCB({ height: +e.target.value })} /></label>
                        <div className="small">The seam always stays clear of the logo.</div>
                        {/^(Driver|Fairway|Hybrid)$/.test(cur.spec.product) && (
                          <label className="chk"><input type="checkbox" checked={!!C.back} onChange={(e) => setCB({ back: e.target.checked || undefined })} /> Split on the back too (same seam)</label>
                        )}
                        <button className="ghost" onClick={async () => {
                          showToast("Drawing the cut pieces at 300 dpi…");
                          const c = await S.colorBlockPieces(cur.spec, 300, optsFor(cur.spec).logoScale);
                          if (c) downloadCanvas(c, `${slug(club)}_${slug(cur.spec.product)}_color-block_cut-pieces.png`);
                        }}>Download cut pieces (3/8" seam allowance)</button>
                      </div>
                    );
                  })()}
                  {cur.spec.kind !== "patch" && cur.spec.kind !== "custom" && (() => {   // the circle patch logo is laser-engraved: one burnt tone
                    const alt = cur.spec.altLogo ? (altPal && altPal.id === cur.spec.altLogo.id ? altPal : { palette: [], map: [] }) : null;
                    const pal = alt ? alt.palette : logoPal, base = alt ? alt.map : logoMap;   // a design's own logo: its own colours
                    const own = cur.spec.logoColors || [];
                    const map = own.length ? own : base;
                    const body = S.logoGroundMat(cur.spec) || cur.spec.roles[0].mat;
                    const picks = [...cur.spec.roles.map((r) => r.mat), ...slots.filter(Boolean), S.WHITE, S.BLACK].filter((m, i, l) => m && l.findIndex((q) => q.hex.toLowerCase() === m.hex.toLowerCase() || q.name === m.name) === i);
                    return (
                      <div className="patctl">
                        <div className="small">Logo colours{own.length ? " · this design only" : alt ? " · its own logo" : " · same as session"}</div>
                        <LogoColors palette={pal} map={map} picks={picks} onChange={(m) => setDesignLogoColors(m)}
                          extra={<button className="ghost" title={`Whole logo in ${body.name}`} onClick={() => setDesignLogoColors(pal.map((c) => ({ from: c.hex, to: body.hex })))}>Match leather</button>} />
                        {own.length > 0 && <button className="ghost" onClick={() => setDesignLogoColors(null)}>{alt ? "Logo's own colours" : "Use session colours"}</button>}
                        <div className="small" style={{ marginTop: 10 }}>Logo outline{cur.spec.logoStroke && cur.spec.logoStroke.width > 0 ? "" : " · none"}</div>
                        <div className="logocols"><div className="lcpick" style={{ marginTop: 4 }}>
                          {picks.map((m, i) => <span key={(m.id || m.hex) + i} className={"dot" + (cur.spec.logoStroke && cur.spec.logoStroke.color === m.hex ? " sel" : "")} title={m.name} style={{ background: m.hex }}
                            onClick={() => setDesignStroke({ color: m.hex, width: (cur.spec.logoStroke && cur.spec.logoStroke.width) || 0.04 })} />)}
                          <label className="anyc"><input type="color" value={(cur.spec.logoStroke && cur.spec.logoStroke.color) || "#ffffff"}
                            onChange={(e) => setDesignStroke({ color: e.target.value, width: (cur.spec.logoStroke && cur.spec.logoStroke.width) || 0.04 })} /> Any</label>
                        </div></div>
                        {cur.spec.logoStroke && cur.spec.logoStroke.width > 0 && (
                          <label className="patrow">
                            <span>Outline width<b>{cur.spec.logoStroke.width.toFixed(2)}"</b></span>
                            <input type="range" min="0.01" max="0.15" step="0.01" value={cur.spec.logoStroke.width} onChange={(e) => setDesignStroke({ ...cur.spec.logoStroke, width: +e.target.value })} />
                          </label>
                        )}
                        {cur.spec.logoStroke && cur.spec.logoStroke.width > 0 && <button className="ghost" onClick={() => setDesignStroke(null)}>No outline</button>}
                        {(() => {   // Fill inside the logo: everything inside its outline filled in behind it
                          // (a fill saved by the first version has no gap: it gets the default)
                          const B = cur.spec.logoPatch ? { fill: "#ffffff", ...cur.spec.logoPatch, gap: cur.spec.logoPatch.gap == null ? 0.15 : cur.spec.logoPatch.gap } : null;
                          const setB = (q) => liveSpec({ ...cur.spec, logoPatch: q ? { fill: B ? B.fill : "#ffffff", gap: B ? B.gap : 0.15, ...q } : undefined });
                          return (<>
                            <div className="small" style={{ marginTop: 10 }}>Fill inside the logo{B ? "" : " · none"}</div>
                            {!B ? <button className="ghost" title="Fill everything inside the logo's outline behind the logo, in one colour" onClick={() => setB({})}>Fill inside the logo</button> : (<>
                              <div className="logocols"><div className="lcpick" style={{ marginTop: 4 }}>
                                {picks.map((m, i) => <span key={(m.id || m.hex) + "f" + i} className={"dot" + (B.fill === m.hex ? " sel" : "")} title={m.name} style={{ background: m.hex }} onClick={() => setB({ fill: m.hex })} />)}
                                <label className="anyc"><input type="color" value={B.fill} onChange={(e) => setB({ fill: e.target.value })} /> Any</label></div></div>
                              <label className="patrow"><span>Close gaps in the outline up to<b>{B.gap.toFixed(2)}"</b></span>
                                <input type="range" min="0" max="0.4" step="0.01" value={B.gap} onChange={(e) => setB({ gap: +e.target.value })} /></label>
                              <button className="ghost" onClick={() => setB(null)}>No fill</button>
                            </>)}
                          </>);
                        })()}
                      </div>
                    );
                  })()}
                  {cur.spec.kind === "quilted" && (() => {
                    const Q = { pattern: "diamond", size: 1, ...(cur.spec.quilt || {}) };
                    const setQ = (q) => {   // keep the card's name in step with the pattern ("Driver · Quilted Viper")
                      const nq = { ...Q, ...q }, pn = (QUILT_PATTERNS.find(([v]) => v === nq.pattern) || [])[1];
                      const nm = pn && /^Quilted/.test(cur.spec.name) ? `Quilted ${pn}` : cur.spec.name;
                      liveSpec({ ...cur.spec, quilt: nq, name: nm, design: `${cur.spec.product} · ${nm}` });
                    };
                    return (
                      <div className="patctl">
                        <div className="small">Quilting pattern</div>
                        <div className="lines" style={{ margin: "2px 0 6px" }}>
                          {QUILT_PATTERNS.map(([v, l]) => <button key={v} className={Q.pattern === v ? "on" : ""} onClick={() => setQ({ pattern: v })}>{l}</button>)}
                        </div>
                        {Q.pattern !== "diamond" && (
                          <label className="patrow">
                            <span>Diamond size<b>{Math.round(Q.size * 100)}%</b></span>
                            <input type="range" min="0.6" max="1.8" step="0.05" value={Q.size} onChange={(e) => setQ({ size: +e.target.value })} />
                          </label>
                        )}
                      </div>
                    );
                  })()}
                  {cur.spec.kind === "pinstripe" && (() => {
                    const P = { gap: 0.4, width: 0.025, ...(cur.spec.pinstripe || {}) };
                    const setP = (q) => liveSpec({ ...cur.spec, pinstripe: { ...P, ...q } });
                    return (
                      <div className="patctl">
                        <div className="small">Pinstripe</div>
                        <label className="patrow"><span>Space between lines<b>{P.gap.toFixed(2)}"</b></span>
                          <input type="range" min="0.2" max="1" step="0.01" value={P.gap} onChange={(e) => setP({ gap: +e.target.value, center: true })} /></label>
                        <label className="patrow"><span>Line width<b>{P.width.toFixed(3)}"</b></span>
                          <input type="range" min="0.015" max="0.08" step="0.005" value={P.width} onChange={(e) => setP({ width: +e.target.value })} /></label>
                      </div>
                    );
                  })()}
                  {cur.spec.kind === "diagonal" && (() => {   // Diagonal Stripes (Seminole): angle, spacing, one or two lines
                    const P = { ...DIAGONAL_DEFAULT, ...(cur.spec.diagonal || {}) };
                    const setP = (q) => liveSpec({ ...cur.spec, diagonal: { ...P, ...q } });
                    return (
                      <div className="patctl">
                        <div className="small">Diagonal stripes</div>
                        <div className="lines" style={{ margin: "2px 0 6px" }}>
                          {[[1, "One line"], [2, "Two lines"]].map(([n, label]) => <button key={n} className={(P.lines || 2) === n ? "on" : ""} onClick={() => setP({ lines: n })}>{label}</button>)}
                        </div>
                        <label className="patrow"><span>Angle<b>{Math.round(P.angle)}°</b></span>
                          <input type="range" min="-75" max="75" step="1" value={P.angle} onChange={(e) => setP({ angle: +e.target.value })} /></label>
                        <label className="patrow"><span>Space between stripes<b>{P.spacing.toFixed(2)}"</b></span>
                          <input type="range" min="0.5" max="2.5" step="0.05" value={P.spacing} onChange={(e) => setP({ spacing: +e.target.value })} /></label>
                        {(P.lines || 2) === 2 && <label className="patrow"><span>Space between the two lines<b>{P.pair.toFixed(2)}"</b></span>
                          <input type="range" min="0.06" max="0.6" step="0.01" value={P.pair} onChange={(e) => setP({ pair: +e.target.value })} /></label>}
                        <label className="patrow"><span>Line width<b>{P.width.toFixed(3)}"</b></span>
                          <input type="range" min="0.02" max="0.1" step="0.005" value={P.width} onChange={(e) => setP({ width: +e.target.value })} /></label>
                        <button className="ghost" onClick={() => setP({ ...DIAGONAL_DEFAULT })}>Reset stripes</button>
                      </div>
                    );
                  })()}
                  {cur.spec.kind === "zigzag" && (() => {   // Zigzag Logo: a tonal zigzag over the edge of each shape of the logo
                    const P = { ...ZIGZAG_DEFAULT, ...(cur.spec.zigzag || {}) };
                    const setP = (q) => liveSpec({ ...cur.spec, zigzag: { ...P, ...q } });
                    return (
                      <div className="patctl">
                        <div className="small">A zigzag over the edge of every shape of the logo, each in a shade of its own thread color. Specks like a ® get none.</div>
                        <label className="patrow"><span>Zigzag width<b>{P.size.toFixed(2)}"</b></span>
                          <input type="range" min="0.04" max="0.3" step="0.01" value={P.size} onChange={(e) => setP({ size: +e.target.value })} /></label>
                        <label className="patrow"><span>On the shape<b>{Math.round(P.on * 100)}%</b></span>
                          <input type="range" min="0.5" max="1" step="0.05" value={P.on} onChange={(e) => setP({ on: +e.target.value })} /></label>
                        <label className="patrow"><span>Zig length<b>{P.step.toFixed(2)}"</b></span>
                          <input type="range" min="0.04" max="0.3" step="0.01" value={P.step} onChange={(e) => setP({ step: +e.target.value })} /></label>
                        <label className="patrow"><span>Thread<b>{P.width.toFixed(3)}"</b></span>
                          <input type="range" min="0.01" max="0.06" step="0.002" value={P.width} onChange={(e) => setP({ width: +e.target.value })} /></label>
                        <button className="ghost" onClick={() => setP({ ...ZIGZAG_DEFAULT })}>Reset zigzag</button>
                      </div>
                    );
                  })()}
                  {cur.spec.kind === "patch" && (() => {
                    const C = { ...PATCH_DEFAULT, ...(cur.spec.patch || {}) }, auto = patchLines(C.text || club);
                    const sl = (label, k, min, max, step, fmt) => (
                      <label className="patrow" key={k}>
                        <span>{label}<b>{fmt(C[k])}</b></span>
                        <input type="range" min={min} max={max} step={step} value={C[k]} onChange={(e) => setPatch({ [k]: +e.target.value })} />
                      </label>
                    );
                    const pick = (k, opts) => (
                      <div className="lines" style={{ margin: "2px 0 6px" }}>
                        {opts.map(([v, l]) => <button key={v} className={C[k] === v ? "on" : ""} onClick={() => setPatch({ [k]: v })}>{l}</button>)}
                      </div>
                    );
                    return (
                      <div className="patctl">
                        <div className="small">Top text</div>
                        <input type="text" value={C.topText} placeholder={auto[0] || "Top text"} onChange={(e) => setPatch({ topText: e.target.value, bottomText: C.topText || C.bottomText ? C.bottomText : auto[1] })} style={{ width: "100%", margin: "4px 0 6px" }} />
                        <div className="small">Bottom text</div>
                        <input type="text" value={C.bottomText} placeholder={auto[1] || "Bottom text"} onChange={(e) => setPatch({ bottomText: e.target.value, topText: C.topText || C.bottomText ? C.topText : auto[0] })} style={{ width: "100%", margin: "4px 0 6px" }} />
                        {(C.topText || C.bottomText) && <button className="ghost" onClick={() => setPatch({ topText: "", bottomText: "" })}>Back to the club name</button>}
                        <div className="small">Lettering</div>
                        {pick("font", [["sans", "Condensed"], ["serif", "Serif"], ["block", "Block"]])}
                        {sl("Patch size", "size", 0.7, 1.3, 0.02, (v) => `${Math.round(v * 100)}%`)}
                        {sl("Outer ring", "ring", 0.1, 0.3, 0.01, (v) => `${Math.round(v * 100)}%`)}
                        {sl("Letter size", "textSize", 0.7, 1.3, 0.02, (v) => `${Math.round(v * 100)}%`)}
                        {sl("Letter spacing", "tracking", 0, 0.3, 0.01, (v) => v.toFixed(2))}
                        {sl("Logo size", "logoSize", 0.6, 1.25, 0.02, () => inchText(curIn))}
                        <button onClick={openEngEdit} title="Choose which parts of the logo are engraved, so it doesn't burn as one solid shape">Edit engraving…{hasEdits(C.eng) ? " · edited" : ""}</button>
                        <button style={{ marginLeft: 6 }} onClick={async () => { showToast("Drawing the close-up…"); await new Promise((r) => setTimeout(r, 60)); const c = await S.patchPicture(cur.spec, 1600); if (c) downloadCanvas(c, `${slug(club)}_engraved-patch.png`); }} title="A big picture of the patch, to send a customer">Download close-up</button>
                        {(() => {   // the engraved logo and lettering: one colour (laser burn by default, or a colour fill)
                          const laser = burnColor(((cur.spec.roles.find((r) => r.label === "Top patch") || {}).mat || {}).rgb), eng = C.engrave || laser;
                          const cols = [{ name: "Laser burn", hex: laser }, ...cur.spec.roles.map((r) => r.mat), ...slots.filter(Boolean), S.WHITE, S.BLACK].filter((m, i, l) => m && l.findIndex((q) => q.hex.toLowerCase() === m.hex.toLowerCase()) === i);
                          return (<>
                            <div className="small" style={{ marginTop: 10 }}>Logo &amp; lettering colour · <b>{(cols.find((m) => m.hex.toLowerCase() === eng.toLowerCase()) || { name: eng }).name}</b></div>
                            <div className="logocols"><div className="lcpick" style={{ marginTop: 4 }}>
                              {cols.map((m, i) => <span key={m.hex + i} className={"dot" + (m.hex.toLowerCase() === eng.toLowerCase() ? " sel" : "")} title={m.name} style={{ background: m.hex }} onClick={() => setPatch({ engrave: m.hex === laser ? undefined : m.hex })} />)}
                              <label className="anyc"><input type="color" value={eng} onChange={(e) => setPatch({ engrave: e.target.value })} /> Any</label>
                            </div></div>
                          </>);
                        })()}
                      </div>
                    );
                  })()}
                  {cur.spec.kind === "logoscatter" && (() => {
                    const C = { ...SCATTER_DEFAULT, ...(cur.spec.scatter || {}) }, extra = C.logos || [];
                    const sl = (label, k, min, max, step, fmt) => (
                      <label className="patrow" key={k}>
                        <span>{label}<b>{fmt(C[k])}</b></span>
                        <input type="range" min={min} max={max} step={step} value={C[k]} onChange={(e) => setScatter({ [k]: +e.target.value })} />
                      </label>
                    );
                    return (
                      <div className="patctl">
                        <div className="small">Scattered logos{extra.length ? ` · ${extra.length + 1} logos, mixed in turn` : ""}</div>
                        <div className="scatlogos">
                          <span className="scat1">Main logo</span>
                          {extra.map((l, i) => (
                            <span key={l.id} className="scat1"><img src={l.png} alt="" />{i === 0 ? "Second" : "Third"}<button className="ghost" title="Remove" onClick={() => setScatter({ logos: extra.filter((x) => x.id !== l.id) })}>✕</button></span>
                          ))}
                          {extra.length < 2 && <button onClick={() => scatterPick.current && scatterPick.current.click()}>+ Add a {extra.length ? "third" : "second"} logo</button>}
                          <input ref={scatterPick} type="file" accept="image/*,.pdf,.ai,.eps,application/pdf,application/postscript" hidden onChange={(e) => { addScatterLogo(e.target.files[0]); e.target.value = ""; }} />
                        </div>
                        {sl("Logo size", "size", 1, C.wrap ? 6 : 3.6, 0.05, (v) => `${v.toFixed(2)}"`)}
                        {sl("Spacing", "spacing", 0.8, 1.6, 0.02, (v) => `${Math.round(v * 100)}%`)}
                        {sl("Tilt", "tilt", 0, 180, 1, (v) => `±${v}°`)}
                        <div className="lines" style={{ marginTop: 4 }}>
                          <button className="ghost" onClick={() => setScatter({ seed: (C.seed || 0) + 1 })}>Shuffle</button>
                          <button className={C.wrap ? "on" : ""} onClick={() => setScatter(C.wrap ? { wrap: false } : { wrap: true, tilt: Math.max(C.tilt, 180) })} title="Logos run off the edges and around the sides, turned every way, cut at the seams">Wrap the sides</button>
                          <button className={C.flip ? "on" : ""} onClick={() => setScatter({ flip: !C.flip })} title="Some logos face the other way, like the Ansley rocking chairs (not for logos with words)">Face both ways</button>
                        </div>
                      </div>
                    );
                  })()}
                  {["camotext", "flagtext"].includes(cur.spec.kind) && (() => {
                    const C = { ...CAMOTEXT_DEFAULT, ...(cur.spec.camotext || {}) }, isCamo = cur.spec.kind === "camotext";
                    const sl = (label, k, min, max, step, fmt) => (
                      <label className="patrow" key={k}>
                        <span>{label}<b>{fmt(C[k])}</b></span>
                        <input type="range" min={min} max={max} step={step} value={C[k]} onChange={(e) => setCamoText({ [k]: +e.target.value })} />
                      </label>
                    );
                    return (
                      <div className="patctl">
                        <div className="small">{isCamo ? "Camo text" : "Flag text"}</div>
                        <input type="text" value={C.text === " " ? "" : C.text || camoWord(club)} placeholder="Word on the cover" onChange={(e) => { const v = e.target.value.toUpperCase().replace(/\s+/g, " "); if (camoTextFits(v)) setCamoText({ text: v || " " }); }} style={{ width: "100%", margin: "4px 0 2px", textTransform: "uppercase" }} />
                        {(() => { const ls = camoLines(C.text && C.text.trim() ? C.text : camoWord(club)); return <div className="small" style={{ marginBottom: 6 }}>{ls.length === 2 ? `Two lines: ${ls[0]} / ${ls[1]}` : "One line"} · up to {CAMO_LINE_MAX} letters a line, a space allows a second line</div>; })()}
                        {C.text && C.text.trim() && C.text.trim() !== camoWord(club) && <button className="ghost" onClick={() => setCamoText({ text: "" })}>Use club name ({camoWord(club)})</button>}
                        {sl("Letter size", "size", 0.6, 1.2, 0.02, (v) => `${Math.round(v * 100)}%`)}
                        {sl("Letter width", "wide", 0.7, 1.4, 0.02, (v) => `${Math.round(v * 100)}%`)}
                        {sl("Letter spacing", "spacing", 0, 0.3, 0.01, (v) => v.toFixed(2))}
                        {isCamo && (
                          <div className="lines" style={{ margin: "4px 0" }}>
                            <button className={!C.gradient ? "on" : ""} onClick={() => setCamoText({ gradient: undefined })}>Camo letters</button>
                            <button className={C.gradient ? "on" : ""} onClick={() => setCamoText({ gradient: true })} title="Each letter one solid colour, stepping from Camo 1 on the first letter to Camo 2 on the last">Gradient letters</button>
                          </div>
                        )}
                        {isCamo && C.gradient && <div className="small">First letters in Camo 1, last letters in Camo 2, at most 4 colors in all: the letters are split into up to 4 even groups. Pick the two end colors below.</div>}
                        {isCamo && !C.gradient && sl("Camo size", "camoScale", 1, 3, 0.05, (v) => `${Math.round(v * 100)}%`)}
                        {sl("Outline width", "outlineW", 0, 0.12, 0.01, (v) => `${v.toFixed(2)}"`)}
                        {isCamo && !C.gradient && <button className="ghost" onClick={() => setCamoText({ seed: ((C.seed || 0) + 1) % 4 })}>Flip camo</button>}
                      </div>
                    );
                  })()}
                  {cur.spec.kind === "painted" && (() => {
                    const P = { ...PAINT_DEFAULT, ...(cur.spec.paint || {}) }, L = { ...OIL_DEFAULT, ...P.look };
                    const T = S.templates.find((t) => t.id === cur.spec.tpl), area = P.area || (T && T.paintArea) || "front";
                    const dpi = S.paintDpi(cur.spec);
                    const sl = (label, val, min, max, step, on, fmt) => (
                      <label className="patrow" key={label}>
                        <span>{label}<b>{fmt ? fmt(val) : val}</b></span>
                        <input type="range" min={min} max={max} step={step} value={val} onChange={(e) => on(+e.target.value)} />
                      </label>
                    );
                    const own = !!(P.photo && S.hasCourse(P.photo));
                    const photoRow = (
                      <div className="lines" style={{ margin: "2px 0 6px" }}>
                        <button onClick={() => photoPick.current && photoPick.current.click()} title="A different photo on this cover only">{own ? "Change photo" : "Use a different photo"}</button>
                        {own && <button onClick={() => setPaint({ photo: undefined, x: 0, y: 0, zoom: 1, rot: 0 })} title="Go back to the photo from setup">Use the setup photo</button>}
                        <input ref={photoPick} type="file" accept="image/*" hidden onChange={(e) => { changePhoto(e.target.files[0]); e.target.value = ""; }} />
                      </div>
                    );
                    if (!S.hasCourse() && !own) return <div className="patctl"><div className="small">Add a course photo in setup to paint this design, or pick one for this cover.</div>{photoRow}</div>;
                    return (
                      <div className="patctl">
                        <div className="small">Painting · {own ? "this cover's own photo" : "the setup photo"}</div>
                        {photoRow}
                        <div className="lines" style={{ margin: "2px 0 6px" }}>
                          <button className={area === "front" ? "on" : ""} onClick={() => setPaint({ area: "front" })}>Front panel</button>
                          <button className={area === "all" ? "on" : ""} onClick={() => setPaint({ area: "all" })}>All panels</button>
                          <button onClick={() => setPaint({ rot: ((P.rot || 0) + 90) % 360 })}>Turn 90°</button>
                        </div>
                        {sl("Zoom", P.zoom, 1, 3, 0.05, (v) => setPaint({ zoom: v }), (v) => `${Math.round(v * 100)}%`)}
                        {sl("Move left / right", P.x, -0.5, 0.5, 0.01, (v) => setPaint({ x: v }), (v) => (v * 100).toFixed(0))}
                        {sl("Move up / down", P.y, -0.5, 0.5, 0.01, (v) => setPaint({ y: v }), (v) => (v * 100).toFixed(0))}
                        <div className="small">Style</div>
                        <div className="lines" style={{ margin: "2px 0 6px" }}>
                          {[["oil", "Oil paint"], ["ink", "Pen & ink"], ["screen", "Screen print"], ["water", "Watercolour"]].map(([k, n]) => (
                            <button key={k} className={(L.style || "oil") === k ? "on" : ""} onClick={() => setLook({ style: k })}>{n}</button>
                          ))}
                        </div>
                        {(L.style || "oil") === "oil" && <>
                          {sl("Brush size", L.scale, 2, 9, 1, (v) => setLook({ scale: v }))}
                          {sl("Paint ridges", L.rim, 0, 8, 1, (v) => setLook({ rim: v, relief: v }))}
                          {sl("Keep detail", L.detail, 2, 10, 1, (v) => setLook({ detail: v }))}
                        </>}
                        {L.style === "ink" && <>
                          {sl("Line detail", L.lineDetail, 1, 10, 1, (v) => setLook({ lineDetail: v }))}
                          {sl("Shading", L.shading, 0, 10, 1, (v) => setLook({ shading: v }))}
                        </>}
                        {L.style === "screen" && sl("Detail", L.lineDetail, 1, 10, 1, (v) => setLook({ lineDetail: v }))}
                        {L.style === "water" && <>
                          {sl("Wash softness", L.wash, 1, 10, 1, (v) => setLook({ wash: v }))}
                          {sl("Pencil lines", L.outline, 0, 10, 1, (v) => setLook({ outline: v }))}
                        </>}
                        {(L.style === "ink" || L.style === "screen") && (
                          <>
                            <div className="small">{L.style === "ink" ? "Ink colour" : "Print colour"}</div>
                            <div className="logocols"><div className="lcpick" style={{ marginTop: 4 }}>
                              {[...cur.spec.roles.map((r) => r.mat), ...slots.filter(Boolean), S.BLACK].filter((m, i, l) => m && l.findIndex((q) => q.hex === m.hex) === i).map((m, i) => (
                                <span key={m.hex + i} className={"dot" + (L.ink === m.hex ? " sel" : "")} title={m.name} style={{ background: m.hex }} onClick={() => setLook({ ink: m.hex })} />
                              ))}
                              <label className="anyc"><input type="color" value={L.ink || (L.style === "ink" ? "#20243a" : "#306e50")} onChange={(e) => setLook({ ink: e.target.value })} /> Any</label>
                              {L.ink && <button className="ghost" onClick={() => setLook({ ink: null })}>Default</button>}
                            </div></div>
                          </>
                        )}
                        {((L.style || "oil") === "oil" || L.style === "water") && (
                          <div className="lines" style={{ margin: "2px 0 6px" }}>
                            <button className={!L.grey ? "on" : ""} onClick={() => setLook({ grey: false })}>Colour</button>
                            <button className={L.grey ? "on" : ""} onClick={() => setLook({ grey: true })}>Greyscale</button>
                          </div>
                        )}
                        {(L.style || "oil") === "oil" && !L.grey && sl("Colour pop", L.vivid, 0, 10, 1, (v) => setLook({ vivid: v }))}
                        <button className="ghost" onClick={() => setPaint({ ...PAINT_DEFAULT, photo: P.photo })}>Reset painting</button>
                        {dpi != null && (
                          <div className={"small" + (dpi < 150 ? " warn" : "")} style={{ marginTop: 6 }}>
                            Photo sharpness at this size: <b>{dpi} dpi</b>{dpi < 150 ? " · low, the print will look soft. Zoom out or get a bigger photo." : dpi < 300 ? " · fine once painted" : ""}
                          </div>
                        )}
                        <button className="ghost" disabled={!!printing} onClick={downloadPrint}>{printing || "Download print file (300 dpi, no logo)"}</button>
                      </div>
                    );
                  })()}
                  {!S.isNeedlepoint(cur.spec.product) && <>
                  <div className="role furrow">
                    <span className="rl"><span className="small">Fur lining{cur.spec.furId ? "" : " · same as session"}</span><br /><b>{furOf(cur.spec)?.name}</b></span>
                  </div>
                  <span className="furs editfurs">
                    {furs.map((f) => (
                      <span key={f.id} title={f.name + (furInStock(f) ? "" : " · not in Material Inventory")}
                        className={"dot" + (f.id === furOf(cur.spec)?.id ? " sel" : "")}
                        style={{ ...tileBg(f), opacity: furInStock(f) ? 1 : 0.45 }}
                        onClick={() => setDesignFur(f.id === fur?.id ? null : f)} />
                    ))}
                  </span>
                  </>}
                  <div className="editfoot">
                    <button className="ghost" disabled={!cur.orig || JSON.stringify(packSpec(cur.orig)) === JSON.stringify(packSpec(cur.spec))} title="Put this design back the way it was first made"
                      onClick={() => { setPickRole(null); liveSpec(cur.orig); }}>↺ Restore</button>
                    <button className="primary" onClick={() => { setEditing(false); setPickRole(null); }}>Done</button>
                  </div>
                </div>
  ) : null;
  return (
    <div className={full ? "hcs hcs-full" : "hcs"} ref={rootRef}>
      {conv ? (
        <div className="club-ask">
          <div className="club-ask-head"><b>3D pictures for the Client Portal</b></div>
          <div className="club-ask-body">
            {conv.total ? <p className="club-ask-note"><b>{conv.done} of {conv.total}</b> orders · {conv.made} made{conv.skipped.length ? ` · ${conv.skipped.length} skipped` : ""}</p> : null}
            {conv.step ? <p className="club-ask-tip">{conv.step}</p> : null}
            {!conv.running && conv.skipped.length ? (
              <div className="club-ask-skips">
                {conv.skipped.map((x) => <p key={x.number} className="club-ask-tip">{x.club}, {x.what}: {x.why}</p>)}
              </div>
            ) : null}
            {conv.running
              ? <button className="primary ghost" onClick={() => { convRun.current = false; }}>Stop</button>
              : <button className="primary" onClick={() => setConv(null)}>Done</button>}
          </div>
        </div>
      ) : null}
      {request ? <RequestCard request={request} raised={!!clubAsk} onClose={() => setRequest((r) => ({ ...r, hidden: !r.hidden }))} /> : null}
      {clubAsk ? (
        <div className={`club-ask${clubAsk.open ? "" : " closed"}`}>
          <button className="club-ask-head" onClick={() => setClubAsk({ ...clubAsk, open: !clubAsk.open })}>
            <b>{clubAsk.club}</b> {clubAsk.kind === "design_approved" ? "approved" : "wants changes"}{clubAsk.who ? ` (${clubAsk.who})` : ""}
            <span>{clubAsk.open ? "Hide" : "Show"}</span>
          </button>
          {clubAsk.open ? (() => {
            const items = clubAsk.items || [];
            const isChange = (x) => x.reaction === "change" || x.asked;
            const work = [];   // one entry per design they want changed
            items.filter(isChange).forEach((x) => {
              let w = work.find((v) => v.letter === x.letter);
              if (!w) work.push((w = { letter: x.letter, products: [], notes: [] }));
              w.products.push(x.asked ? `${x.product} (draw it)` : x.product);
              if (x.note && !w.notes.includes(x.note)) w.notes.push(x.note);
            });
            const kept = items.filter((x) => x.reaction === "love").length, dropped = items.filter((x) => x.reaction === "drop").length;
            const here = work.find((w) => cur && cur.letter === w.letter);
            const nameOf = (L) => { const d = designs.find((q) => q.letter === L); return d ? designTitle(d.spec) : `Design ${L}`; };
            const left = work.filter((w) => !askDone[w.letter]).length;
            return (
              <div className="club-ask-body">
                {here ? (
                  <div className="club-ask-here">
                    <span>Change on this design</span>
                    <b>{here.notes.length ? here.notes.map((n) => `"${n}"`).join(" ") : "No note, see the products below"}</b>
                    <small>{here.products.join(", ")}</small>
                    <StudioThread club={clubAsk.club} no={designNo || lastSavedNo.current} letter={here.letter} />
                  </div>
                ) : work.length ? <p className="club-ask-tip">Tap a design below to open it and see what to change.</p> : null}
                {clubAsk.kind !== "design_approved" && work.length ? <p className="club-ask-count">{left ? `${left} of ${work.length} to update` : "All updated. Save, then press Done."}</p> : null}
                {work.map((w) => {
                  const at = designs.findIndex((d) => d.letter === w.letter);
                  return (
                    <div key={w.letter} className={`club-ask-work${cur && cur.letter === w.letter ? " on" : ""}${askDone[w.letter] ? " done" : ""}`}>
                      <input type="checkbox" checked={!!askDone[w.letter]} aria-label={`Updated ${nameOf(w.letter)}`}
                        onChange={(e) => setAskDone((v) => ({ ...v, [w.letter]: e.target.checked }))} />
                      <button disabled={at < 0} onClick={() => at >= 0 && setIdx(at)} title={at >= 0 ? "Open this design" : ""}>
                        <b>{w.letter} · {nameOf(w.letter)}</b>
                        <span>{w.notes.length ? w.notes.map((n) => `"${n}"`).join(" ") : "No note"}</span>
                        <small>{w.products.join(", ")}</small>
                      </button>
                    </div>
                  );
                })}
                {clubAsk.kind === "design_approved" ? (
                  items.filter((x) => x.reaction === "love").map((x, i) => (
                    <p key={i} className="club-ask-note">{x.letter} · {nameOf(x.letter)}: {x.product}, {x.qty} pcs</p>
                  ))
                ) : (kept || dropped) ? (
                  <p className="club-ask-tip">Also: {kept ? `${kept} kept as is` : ""}{kept && dropped ? ", " : ""}{dropped ? `${dropped} not for them` : ""}. Nothing to do on those.</p>
                ) : null}
                {clubAsk.note ? <p className="club-ask-note">Their note: "{clubAsk.note}"</p> : null}
                {clubAsk.neededBy ? <p className="club-ask-note">Needed by {clubAsk.neededBy}{clubAsk.reason ? ` for ${clubAsk.reason}` : ""}</p> : null}
                {clubAsk.kind === "design_approved" ? (
                  <button className="primary" onClick={() => finishAsk(false)}>Done, order entered</button>
                ) : (
                  <>
                    <p className="club-ask-tip">Make the changes, then press the button: it saves the new version to their folder and emails them once it's in their portal.</p>
                    <button className="primary" onClick={() => openNotify("changes", clubAsk.id)}>
                      Save and email the new version
                    </button>
                    <button className="club-ask-quiet" onClick={() => finishAsk(false)}>Done without emailing</button>
                  </>
                )}
              </div>
            );
          })() : null}
        </div>
      ) : null}
      <div className="hcs-head">
        <AppMenu />
        <img className="jrlogo" src={`${process.env.PUBLIC_URL || ""}/android-chrome-512x512.png`} alt="JR & Co." /><div className="sub">Headcover Studio</div>
        {sessionId && <div className="sess">Session: <b>{club.trim() || "Untitled"}</b>{designNo && <> · <b>{designNo}</b></>}</div>}
        <div className="sp" />
        {outdated ? <button className="head-btn" onClick={() => window.location.reload()} title="A fix was pushed. Refresh to draw with it">↻ Studio updated, refresh</button> : null}
        {refresh ? <div className="status" title="Sent designs get the newest patterns in the Client Portal">Updating portal pictures {refresh.done + 1} of {refresh.total} ({refresh.current}{refresh.step ? `, ${refresh.step}` : ", opening"})</div> : null}
        <div className="status">{busy ? "Rendering…" : status}</div>
        <button className={"head-btn" + (dropNew ? " dropnew" : "")} onClick={() => setDropOpen(true)} title="Logos customers sent from their phones">
          📱 Phone logos{dropNew ? ` · ${dropNew} new` : drops.length ? ` (${drops.length})` : ""}
        </button>
        <div className="tvwrap">
          <button className={"head-btn" + (tvOn ? " tvon" : "")} onClick={() => setTvMenu((v) => !v)} title="Show the design on a TV, full quality">
            {tvOn ? `● TV ${tvCode}` : "TV"}
          </button>
          {tvMenu && (
            <div className="tvmenu" onMouseLeave={() => setTvMenu(false)}>
              <b>Show on TV</b>
              <div className="small">On the TV's browser, sign in and open</div>
              <div className="tvlink">{window.location.host}/headcover-studio/tv?c={tvCode}</div>
              <div className="small">or open the address without ?c= and enter code</div>
              <div className="tvcode">{tvCode}</div>
              <div className="small">{tvOn && tvMode === "designs" && !tvCanvas ? "Open a design (or add one) and it shows on the TV." : tvOn && tvMode === "screen" ? (tvSent === "failed" ? "The TV didn't get the last change: it tries again on the next one." : "The TV shows this whole screen, sharp, as you work.") : tvOn ? (tvSent === "failed" ? "The last design didn't reach the TV: it tries again on the next change." : "The design on screen shows on the TV, sharp, and follows along as you go.") : "Turn it on and the design on screen shows on the TV."}</div>
              <div className="tvpick">
                <button className={tvMode === "screen" ? "on" : ""} onClick={() => setTvMode("screen")}>Whole Studio</button>
                <button className={tvMode === "designs" ? "on" : ""} onClick={() => setTvMode("designs")}>Designs only</button>
              </div>
              <button className={tvOn ? "" : "primary"} onClick={() => { setTvOn((v) => !v); setTvSent(null); }}>{tvOn ? "Stop showing on TV" : "Start showing on TV"}</button>
            </div>
          )}
        </div>
        <button className="head-btn" onClick={newSession}>+ New session</button>
        {!installed && <button className="head-btn" onClick={toggleFull} title={full ? "Exit full screen" : "Full screen"}>{full ? "✕ Exit full screen" : "⛶ Full screen"}</button>}
      </div>
      <SaveLine rows={lineRows} onFix={fixSave} onClear={dropLine} onNoEmail={(id) => { noEmail.current.add(id); patchLine(id, { mail: 0 }); }} />
      {view === "setup" ? (
        <div className="hcs-main">
        <aside>
          <div className="kindpick">
            <button className={studioKind === "headcovers" ? "on" : ""} onClick={() => setStudioKind("headcovers")}>Headcovers</button>
            <button className={studioKind === "needlepoint" ? "on" : ""} onClick={() => setStudioKind("needlepoint")}>Needlepoint</button>
          </div>
          {studioKind === "needlepoint" ? (<div className="npset">
          <h2><span className="n">1</span>Customer</h2>
          <div className="row">
            <CustomerInput value={club} onChange={setClub} placeholder="Customer: start typing to pick their account, or type a new one" />
          </div>
          <RepPicker rep={rep} names={repNames} info={repInfo} onPick={pickRep} />

          <h2><span className="n">2</span>Logos <span className="small">up to 3</span></h2>
          {npLogoPicker()}

          <h2><span className="n">3</span>Colors <span className="small">optional</span></h2>
          <NpColorPick chart={npChart} value={npColors} onChange={setNpColors} apiRoot={API_ROOT} onChart={setNpChart} />

          <h2><span className="n">4</span>Make</h2>
          <div className="npbtns npwant">
            <button className={npWant.belt ? "on" : ""} onClick={() => setNpWant((w) => ({ ...w, belt: !w.belt }))}>Belts</button>
            <button className={npWant.fob ? "on" : ""} onClick={() => setNpWant((w) => ({ ...w, fob: !w.fob }))}>Key fobs</button>
          </div>
          <div className="small" style={{ margin: "6px 0 10px" }}>
            {(() => {
              const bgs = npBackgrounds(npColors.map((c) => c.hex)), alt = bgs.filter((x) => NP_ALT_BACKGROUNDS.includes(x.id)).length;
              const n = npLogos.length || 1, b = npWant.belt ? n * bgs.length + (n > 1 ? alt : 0) : 0, f = npWant.fob ? n * bgs.length : 0;
              return `About ${b + f} designs: every logo on every background (${bgs.map((x) => x.name).join(", ")})${n > 1 && npWant.belt ? ", plus belts alternating your logos" : ""}. New logos get charted by the AI first; pick a draft and touch it up.`;
            })()}
          </div>
          <button className="primary npgo" disabled={!S || !!npNeed || !!customBusy} onClick={designBelts}>
            {customBusy || `Design ${npWant.belt && npWant.fob ? "belts and key fobs" : npWant.fob ? "key fobs" : "belts"}`}
          </button>
          {npNeed && <div className="small" style={{ marginTop: 6, color: "#8a8a8a" }}>{!S ? "Loading the studio…" : npNeed}</div>}

          <div className="npmore">
            <span className="small">One at a time instead:</span>
            <button className="ghost" disabled={!S} onClick={() => openNeedlepoint(null)}>Open Needlepoint Studio</button>
            <button className="ghost" disabled={!S} onClick={() => { setCustomProduct("Needlepoint Belt"); setCustomOpen(true); }}>Add PDFs or Studio files</button>
          </div>
          {designs.length > 0 && <div style={{ marginTop: 10 }}><button className="primary ghost" onClick={() => setView("review")}>Back to designs ({designs.length}) →</button></div>}
          </div>) : (<>
          <h2><span className="n">1</span>Logo</h2>
          <div
            className={"drop" + (dragOver ? " over" : "")}
            onClick={(e) => { if (e.target.tagName !== "CANVAS") fileRef.current?.click(); }}
            onDragEnter={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={(e) => { e.preventDefault(); setDragOver(false); }}
            onDrop={(e) => {
              e.preventDefault(); setDragOver(false);
              const f = [...e.dataTransfer.files].find((x) => x.type.startsWith("image/") || isVectorFile(x));
              if (f) loadBlob(f);
            }}
          >
            {logoView ? (
              <CanvasView canvas={logoView} className="logoPrev" onClick={(e) => { e.stopPropagation(); openLogoEdit(); }} />
            ) : (
              <div className="hint">
                {isTouch ? (
                  <><b>Add a logo</b><br />Press and hold the logo picture → Copy,<br />then tap <b>Paste logo</b><br />
                    <span className="small">or tap here to pick a photo / file</span></>
                ) : (
                  <><b>Paste a logo</b><br />Copy it from Google Images, then press <kbd>Ctrl</kbd>+<kbd>V</kbd><br />
                    <span className="small">or drag a file here / click to browse</span></>
                )}
              </div>
            )}
          </div>
          <input type="file" ref={fileRef} accept="image/*,.pdf,.ai,.eps,application/pdf,application/postscript,application/illustrator" hidden
            onChange={(e) => { if (e.target.files[0]) loadBlob(e.target.files[0]); e.target.value = ""; }} />
          <div className="pasterow">
            <button className="pastebtn" onClick={pasteFromClipboard}>📋 Paste logo</button>
            <button onClick={() => fileRef.current?.click()}>Photo / file</button>
            <button onClick={() => setDropQr(true)} title="Show the QR code customers scan to send their logo from their phone">📱 From a phone</button>
          </div>
          {drops.length > 0 && (
            <div className="drops">
              <div className="small">Sent from phones · tap one to use it</div>
              <div className="droprow">
                {drops.slice(0, 8).map((it) => (
                  <button key={it.id} className="drop1" onClick={() => useDrop(it)} title={`${it.file}${it.name ? ` · ${it.name}` : ""}`}>
                    {dropPics[it.id] ? <img src={dropPics[it.id]} alt="" /> : <span className="droptype">{(it.file.split(".").pop() || "file").toUpperCase()}</span>}
                    <span className="dropname">{it.name || new Date(it.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className={"pasterow pastehelp" + (pasteHelp ? "" : " hidden")}>
            <div ref={pasteBoxRef} className="pastebox" contentEditable suppressContentEditableWarning
              onInput={() => {   // some browsers drop the pasted picture straight into the box instead of a paste event
                const el = pasteBoxRef.current, im = el && el.querySelector("img");
                if (im && im.src) { const src = im.src; clearPasteBox(); loadUrl(src); } else if (el) el.textContent = "";
              }}
              onDrop={(e) => e.preventDefault()}
              data-ph={isTouch ? "Press and hold here → Paste" : "Click here, then Ctrl+V"} />
          </div>
          {logoView && (
            <div className="row">
              <button className="editlogo" onClick={openLogoEdit}>✎ Edit logo</button>
              <span className="small" style={{ flex: 1 }}>Erase, clean up the background, change colours{logoMap.length ? ` · ${logoMap.length} colour change${logoMap.length > 1 ? "s" : ""}` : ""}</span>
            </div>
          )}
          {logoView && (
            <div className="row npai-row">
              {!npHcLogo ? (
                <button className="npai-btn" onClick={() => setNpAi("headcover")} title="The AI charts the logo as a needlepoint logo, 38 stitches wide (2 inches), to sew on the headcovers">✦ Needlepoint logo</button>
              ) : (<>
                <span className="small" style={{ fontWeight: 700 }}>Needlepoint logo on · {npHcLogo.cells[0].length} × {npHcLogo.cells.length} stitches</span>
                <button onClick={() => setNpHcEdit({ start: npHcLogo, title: npHcTitle() })}>Edit stitches</button>
                <button onClick={npHcChart}>Stitch chart</button>
                <button onClick={npHcBack}>Back to the logo</button>
              </>)}
            </div>
          )}
          <div className="row" style={{ marginTop: 12 }}>
            <CustomerInput value={club} onChange={setClub} placeholder="Customer: start typing to pick their account, or type a new one" />
          </div>
          <RepPicker rep={rep} names={repNames} info={repInfo} onPick={pickRep} />

          <div className="course">
            <div className="small"><b>Painted Course</b> · optional clubhouse or course photo, oil-painted onto the cover with the logo embroidered on top</div>
            <div className="row">
              {course ? (
                <>
                  <img src={course.url} alt="" className="coursePrev" onClick={() => courseRef.current?.click()} />
                  <span className="small" style={{ flex: 1 }}>{course.width} × {course.height} px{course.width * course.height < 4e6 ? " · small for print, ask for the original photo" : ""}</span>
                  <button onClick={() => courseRef.current?.click()}>Change</button>
                  <button onClick={() => loadCourse(null)}>Remove</button>
                </>
              ) : (
                <button onClick={() => courseRef.current?.click()}>Add course photo</button>
              )}
            </div>
            <input type="file" ref={courseRef} accept="image/*" hidden
              onChange={(e) => { if (e.target.files[0]) loadCourse(e.target.files[0]); e.target.value = ""; }} />
          </div>

          <div className="course">
            <div className="small"><b>Belts and key fobs</b> · optional: Design covers also makes {NP_AUTO_BACKGROUNDS.length} of each, one on every stock background ({NP_AUTO_BACKGROUNDS.map((b) => b.name).join(", ")}), in your colors</div>
            <div className="row">
              <button className={npMake.belt ? "on" : ""} onClick={() => setNpMake((m) => ({ ...m, belt: !m.belt }))}>Belts</button>
              <button className={npMake.fob ? "on" : ""} onClick={() => setNpMake((m) => ({ ...m, fob: !m.fob }))}>Key fobs</button>
              <span style={{ flex: 1 }} />
              {!npLogos.length && <>
                {logoView && <button onClick={seedNpLogo} title="Start from the headcover logo: split the art from the text, or add more logos">✂ Split or add logos</button>}
                {!logoView && <button onClick={() => npLogoAddRef.current?.click()} title="A simpler logo for needlepoint. Without one, the headcover logo is used.">Add needlepoint logo</button>}
                <button onClick={() => setNpLibPick("set")} title="This customer's saved needlepoint logos">Saved logos</button>
              </>}
            </div>
            {npLogos.length > 0 ? <div className="npset">{npLogoPicker()}</div>
              : <input type="file" ref={npLogoAddRef} accept="image/*,.pdf,.ai,.eps,application/pdf,application/postscript,application/illustrator" hidden onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; addNpLogoFile(f); }} />}
            {(npMake.belt || npMake.fob) && <div className="small">{npLogos.length ? `Uses the logo${npLogos.length > 1 ? "s" : ""} above.` : "Uses the headcover logo."} New logos get charted by the AI first, so this adds a few minutes after the headcovers.</div>}
          </div>

          <h2><span className="n">2</span>Pick up to 4 materials</h2>
          <div className="slots">
            {slots.map((m, i) => (
              <div key={i} className={"slot" + (m ? " filled" : " empty") + (i === active ? " active" : "")} onClick={() => setActive(i)}>
                <div className="sw" style={tileBg(m)} />
                <div className="lb">{m ? <><b>{m.name}</b><br /><span className="small">{m.line}</span></> : <span className="small">empty</span>}</div>
                <span className="role">{hasTemplates ? `Color ${i + 1}` : roles[i]}</span>
                {m && <span className="x" onClick={(e) => { e.stopPropagation(); clearSlot(i); }}>×</span>}
              </div>
            ))}
          </div>
          <div className="small" style={{ marginTop: 6 }}>
            The back panel gets the lightest color. Camo uses 3 of the 4: A = lightest + colors 1 &amp; 2, B = lightest + colors 2 &amp; 3. Click a slot, then a material.
          </div>
          {suggestions.length > 0 && (
            <>
              <h2 style={{ marginTop: 14 }}>From the logo</h2>
              <div className="sugg">
                {suggestions.map((s, i) => (
                  <div key={i} className="chip" onClick={() => assign(s.material)} title={`${Math.round(s.share * 100)}% of the logo`}>
                    <span className="dot" style={{ background: s.from }} />→<span className="dot" style={tileBg(s.material)} />
                    {s.material.name} <span className="small">{s.material.line}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="row">
            <label>Logo thread</label>
            <button className={!oneColor ? "on" : ""} onClick={() => setOneColor(false)}>Original colors</button>
            <button className={oneColor ? "on" : ""} onClick={() => setOneColor(true)}>One color</button>
          </div>
          <div className="row" style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
            <label style={{ marginTop: 3 }}>Fur</label>
            <span className="furs" style={{ flex: 1 }}>
              {furs.map((f) => (
                <span key={f.id} title={f.name + (furInStock(f) ? "" : " · not in Material Inventory")}
                  className={"dot" + (f.id === furId ? " sel" : "")}
                  style={{ ...tileBg(f), opacity: furInStock(f) ? 1 : 0.45 }}
                  onClick={() => { ensureTiles([f]).then(() => setFurId(f.id)); }} />
              ))}
            </span>
            <span className="small">{fur?.name}</span>
          </div>
          <div className="row">
            <label>Logo size</label>
            <input type="range" min="60" max="400" value={logoSize} onChange={(e) => setLogoSize(+e.target.value)} />
            {!logoView && <span className="small">Add a logo to see inches</span>}
          </div>
          {logoView && (() => {   // the same setting comes out a different size on some products: list each size with its products
            const by = new Map();
            products.forEach((p) => { const z = S.productLogoInches(p, logoSize / 100); if (z) { const t = inchText(z); by.set(t, [...(by.get(t) || []), p]); } });
            return by.size ? <div className="small" style={{ margin: "-2px 0 8px" }}>{[...by].map(([t, ps]) => <div key={t}><b>{t}</b> · {ps.join(", ")}</div>)}</div> : null;
          })()}
          <div className="row" style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
            <label style={{ marginTop: 5 }}>Products</label>
            <span className="lines" style={{ flex: 1, margin: 0 }}>
              {S.products.map((p) => (
                <button key={p} className={products.includes(p) ? "on" : ""}
                  onClick={() => setProducts((cur) => (cur.includes(p) ? (cur.length > 1 ? cur.filter((x) => x !== p) : cur) : [...cur, p]))}>
                  {productLabel(p)}
                </button>
              ))}
            </span>
          </div>
          <div className="row"><label><input type="checkbox" checked={quick} onChange={(e) => setQuick(e.target.checked)} /> Include quick styles (stand-in shapes)</label></div>
          <button className="primary" disabled={!canGo || busy || !!needSetup} onClick={designCovers}>
            {designs.length ? "Redesign (keeps locked)" : "Design covers"} &nbsp;↵
          </button>
          {(!canGo || busy || needSetup) && (
            <div style={{ marginTop: 4, fontSize: 13, color: "#8a8a8a" }}>
              {!S ? "Loading the studio… (if this stays, log in again from the ☰ menu)" : !logoView ? "Add the club logo first" : !slots.some(Boolean) ? "Pick at least one leather colour" : busy ? "Drawing designs…" : needSetup}
            </div>
          )}
          {designs.length > 0 && <button className="primary ghost" onClick={() => setView("review")}>Back to designs ({designs.length}) →</button>}
          <button className="ghost" style={{ marginLeft: 8 }} disabled={!!needSetup} onClick={() => setCustomOpen(true)} title={needSetup || "Course drawing, hole map, mascot: finished art laid out on the pattern"}>+ Custom design</button>

          <h2>Material library</h2>
          <div className="lines">
            {lines.map((l) => <button key={l} className={l === line ? "on" : ""} onClick={() => setLine(l)}>{l}</button>)}
          </div>
          {invMap && <div className="small" style={{ marginBottom: 6 }}>Faded swatches aren't matched to a Material Inventory row yet.</div>}
          <div className="lib">
            {libList.map((m) => {
              const noInv = invMap && !invMap[m.id];
              return (
                <div key={m.id} className={"swt" + (slots.some((s) => s && s.id === m.id) ? " sel" : "") + (noInv ? " noinv" : "")}
                  onClick={() => assign(m)} title={`${m.name} · ${m.line}${m.origin ? ` (${m.origin})` : ""}${invMap && invMap[m.id] ? ` · inventory: ${invMap[m.id]}` : ""}`}>
                  <div className="t" style={tileBg(m)} />
                  <div className="nm">{m.name}</div><div className="ln">{m.line}</div>
                </div>
              );
            })}
          </div>
          </>)}
        </aside>

          <section className="results">
            <div className="sessions">
              <div className="toolbar"><div className="title">Sessions</div><div className="sp" />
                <form className="openno" onSubmit={(e) => { e.preventDefault(); openByNumber(); }}>
                  <input placeholder="D1042" value={openNo} maxLength={10} autoCapitalize="characters" onChange={(e) => setOpenNo(e.target.value.toUpperCase().replace(/[^0-9A-Z-]/g, ""))} />
                  <button type="submit" disabled={!normNo(openNo)}>Open</button>
                </form>
                <button onClick={() => { setDesignList(designList || []); loadDesignList(); }}>All designs</button>
              </div>
              {!sessionList.length ? (
                <div className="empty-state">
                  <div className="big">Paste a club logo, pick colors, hit Enter.</div>
                  <div>Each batch of designs is saved as a session you can open on any device. Swipe through them, then edit, delete or lock each one.</div>
                </div>
              ) : (
                <div className="sgrid">
                  {sessionList.map((x) => (
                    <div key={x.id} className={"scard" + (x.id === sessionId ? " cur" : "")} onClick={() => openSession(x.id)}>
                      {x.kind === "local" && x.thumb ? <div className="th" style={{ backgroundImage: `url(${x.thumb})` }} /> : <CloudThumb item={x} />}
                      <div className="sm">
                        <b>{x.name}{x.designNo ? ` · ${x.designNo}` : ""}</b>
                        <span className="small">{x.count} designs{x.locked ? ` · ${x.locked} locked` : ""} · {ago(x.updatedAt)}{x.newer ? " · changed on another device" : ""}</span>
                      </div>
                      {x.kind !== "saved" && <button className="del" title="Delete session" onClick={(e) => { e.stopPropagation(); if (window.confirm(`Delete the session “${x.name}” on every device?${x.designNo ? ` The saved design ${x.designNo} stays.` : ""}`)) removeSession(x.id); }}>×</button>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      ) : (
        <div className={"review" + (editing ? " editing" : "") + (landscape ? " land" : "")}>
          {landscape ? (<>
            <div className="land-main">
              <div className="land-stage">{designs.length ? carouselEl : emptyEl}</div>
              <div className="land-side">
                {designs.length && curNp ? (<>
                  {/* a belt or key fob: its options right at the top, everything else tucked under More */}
                  <div className="npside">
                    <div className="npside-head">
                      <div className="npside-nm">{cur.spec.design}</div>
                      <button className="on" onClick={() => openNeedlepoint(cur.spec.custom.np)}>✎ Stitch by stitch</button>
                    </div>
                    {memoEl}
                    {npAdjust()}
                  </div>
                  <details className="npside-more">
                    <summary>More: lock, quantity, save and email</summary>
                    {metaEl}
                    {barEl}
                  </details>
                </>) : (<>
                  {barEl}
                  {designs.length ? metaEl : null}
                  {memoEl}
                  {designs.length ? editorEl : null}
                </>)}
              </div>
            </div>
            {designs.length ? stripEl : null}
          </>) : (<>
            {barEl}
            {!designs.length ? emptyEl : (
              <div className={"rv-body" + (editing && cur ? " editing" : "")}>
                <div className="rv-stage">
                  {carouselEl}
                  {metaEl}
                  {memoEl}
                  {stripEl}
                </div>
                {editorEl}
              </div>
            )}
          </>)}
        </div>
      )}

      {designList && (
        <div className="modal" onClick={(e) => { if (e.target.classList.contains("modal")) setDesignList(null); }}>
          <div className="box designsbox">
            <div className="dl-head"><h3>Designs</h3>
              <input placeholder="Search club or D-number" value={designQuery} onChange={(e) => setDesignQuery(e.target.value)} />
              <button onClick={() => setDesignList(null)}>Close</button></div>
            {!designList.length ? <div className="small" style={{ padding: 20 }}>Loading… (designs show here once they've been saved to a customer folder)</div> : (
              <div className="dl-grid">
                {designList.filter((x) => { const q = designQuery.trim().toLowerCase(); return !q || x.number.toLowerCase().includes(q) || (x.club || "").toLowerCase().includes(q); }).map((x) => (
                  <div key={x.number} className="dl-card" onClick={() => { setDesignList(null); openByNumber(x.number); }}>
                    <DesignThumb number={x.number} />
                    <div className="dl-meta"><b>{x.number}</b> · {x.club || "Untitled"}
                      <div className="small">{x.count} designs{x.locked ? ` · ${x.locked} approved` : ""} · {x.updated ? new Date(x.updated).toLocaleDateString() : ""}</div>
                      {Object.keys(x.orders || {}).length > 0 && <div className="small ord">{Object.entries(x.orders).map(([l, o]) => `${x.number}-${l} → #${o}`).join(" · ")}</div>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {save && (
        <div className="modal">   {/* stays open (QR code included) until Close is tapped */}
          <div className="box savebox">
            {save.url && (   // the customer scans this right away; the link fills in once the copy is up
              <div className="qrwrap">
                <div className="qr" dangerouslySetInnerHTML={{ __html: qrSvg(save.url, 220) }} />
                <div className="qrtxt"><b>Customer: scan for your designs</b><br />
                  <span className="small">{save.shared ? "✓ Sent: it opens their designs in the Client Portal." : "Sending… it opens their designs the moment they're up."}</span>
                  {(save.designNo || designNo) && <div className="dno">{save.designNo || designNo}</div>}</div>
              </div>
            )}
            {save.state === "qr" && <>{/* re-shown from the header */}<h3>Customer's copy</h3><div className="small">Same link every time for this session: it always shows the latest saved designs.</div><button className="opt" onClick={() => setSave(null)}>Close</button></>}
            {(save.state === "saving" || save.state === "sending") && <><h3>Saving…</h3><div className="small">{save.step || "Saving…"}</div>
              {save.state === "sending" && <button className="opt" onClick={() => setSave(null)}>Close (keeps sending)</button>}</>}
            {save.state === "queued" && (
              <><h3>Saved on this tablet</h3>
                <div className="small">No internet right now. The customer's copy and the PDF for the order form go out by themselves as soon as it's back; you can keep working or close this.</div>
                <button className="opt" onClick={() => setSave(null)}>Close</button></>
            )}
            {save.state === "done" && (
              <>
                <h3>Saved</h3>
                <div className="small">
                  {save.createdFolder ? "Created a new customer folder " : "Saved to "}
                  <b>Design / {save.folderName}</b>{save.createdFolder ? " and saved the PDF there." : "."}
                  {save.pages ? ` ${save.pages} page${save.pages > 1 ? "s" : ""}, one design each. Upload this PDF on the order form: picking a page builds its 300 dpi flat and fills in the product, materials, fur, quantity and due date.` : ""}
                </div>
                <div style={{ marginTop: 10, fontSize: 14 }}><a href={save.webViewLink} target="_blank" rel="noreferrer">{save.fileName}</a></div>
                <button className="opt" onClick={() => setSave(null)}>Close</button>
              </>
            )}
            {save.state === "choose" && (
              <>
                <h3>Which customer folder?</h3>
                <div className="small">No folder in Design is named exactly "{save.club}". Pick the right one, or make a new folder. (The customer's copy has already gone.)</div>
                {(save.candidates || []).map((c) => (
                  <button key={c.id} className="opt" onClick={() => retryJob(save.jobId, { folderId: c.id })}>Design / {c.name}</button>
                ))}
                <button className="opt on" onClick={() => retryJob(save.jobId, { create: true })}>Create “Design / {save.club}”</button>
                <button className="opt" onClick={() => setSave(null)}>Later</button>
              </>
            )}
            {save.state === "error" && (
              <><h3>Couldn't save</h3><div className="small">{save.error}</div>
                {save.jobId && <button className="opt on" onClick={() => retryJob(save.jobId)}>Try again</button>}
                <button className="opt" onClick={() => setSave(null)}>Close</button></>
            )}
          </div>
        </div>
      )}

      {/* while the save waits for a folder pick, the email box steps aside (it sat on top of the picker, and its
          Cancel is off while sending, so the save could never finish); it comes back once the folder is picked */}
      {npBatch && (
        <div className="modal" onClick={() => setNpBatch(false)}>
          <div className="box npset npbatch" onClick={(e) => e.stopPropagation()}>
            <h3>Add belts and key fobs</h3>
            <h2>Logos <span className="small">up to 3</span></h2>
            {npLogoPicker()}
            <h2>Colors <span className="small">optional</span></h2>
            <NpColorPick chart={npChart} value={npColors} onChange={setNpColors} apiRoot={API_ROOT} onChart={setNpChart} empty={slots.some(Boolean) ? "this session's colors" : undefined} />
            <h2>Make</h2>
            <div className="npbtns npwant">
              <button className={npMake.belt ? "on" : ""} onClick={() => setNpMake((m) => ({ ...m, belt: !m.belt }))}>Belts</button>
              <button className={npMake.fob ? "on" : ""} onClick={() => setNpMake((m) => ({ ...m, fob: !m.fob }))}>Key fobs</button>
            </div>
            <div className="small" style={{ marginTop: 8 }}>Every logo goes on every stock background{npLogos.length > 1 ? ", and some belts alternate your logos" : ""}. They're added to the end of this session; the designs already here stay as they are.</div>
            {(npMade.belt || npMade["key-fob"]) && (
              <div className="row" style={{ gap: 8, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
                <span className="small" style={{ flex: 1 }}>Already made in this session. Adjust a logo and those designs are made again in their places.</span>
                {npMade.belt && <button onClick={() => adjustNpAgain("belt")}>Adjust the belt logo</button>}
                {npMade["key-fob"] && <button onClick={() => adjustNpAgain("key-fob")}>Adjust the key fob logo</button>}
              </div>
            )}
            <div className="row npbatch-go">
              <button onClick={() => setNpBatch(false)}>Cancel</button>
              <button className="primary" style={{ flex: 1 }} disabled={!(npMake.belt || npMake.fob) || !npLogos.length || !!customBusy} onClick={() => { setNpBatch(false); makeNpOptions(npMake, npColors, true); }}>
                {customBusy || (!npLogos.length ? "Add a logo first" : `Next: ${npLogos.every((g) => g.lib) ? "check" : "chart"} the logo${npLogos.length > 1 ? "s" : ""}`)}</button>
            </div>
          </div>
        </div>
      )}
      {addOne && (
        <div className="modal" onClick={() => !addOne.busy && setAddOne(null)}>
          <div className="box addone" onClick={(e) => e.stopPropagation()}>
            <h3>Add a design</h3>
            <div className="small" style={{ marginBottom: 8 }}>Pick the product, then the style. It goes on the end of the strip in your colors, and nothing else changes.</div>
            <div className="lines" style={{ flexWrap: "wrap", marginBottom: 10 }}>
              {S.products.map((p) => (
                <button key={p} className={addOne.product === p ? "on" : ""} disabled={addOne.busy} onClick={() => openAddOne(p)}>{productLabel(p)}</button>
              ))}
            </div>
            {!addOne.styles ? <div className="small">Loading styles…</div> : (
              <div className="lines" style={{ flexWrap: "wrap" }}>
                {addOne.styles.map((st) => (
                  <button key={st} disabled={addOne.busy} onClick={() => addOneDesign(st)}
                    title={st === "Painted Course" && !(course) ? "Asks for the course or clubhouse photo first" : undefined}>
                    {st}{st === "Painted Course" && !course ? " (pick a photo)" : ""}
                  </button>
                ))}
              </div>
            )}
            <input ref={addPhoto} type="file" accept="image/*" hidden
              onChange={(e) => { const f = e.target.files[0]; const st = e.target.dataset.style; e.target.value = ""; if (f) addOneDesign(st, f); }} />
            <div className="row" style={{ gap: 8, marginTop: 14 }}>
              <button onClick={() => setAddOne(null)} disabled={addOne.busy}>{addOne.busy ? "Adding…" : "Cancel"}</button>
            </div>
          </div>
        </div>
      )}
      {notify && !(save && save.state === "choose") && (
        <div className="modal" onClick={(e) => { if (e.target.classList.contains("modal") && !notify.sending) setNotify(null); }}>
          <div className="box custombox notify-box">
            <h3>{notify.kind === "changes" ? "Save and email the new version" : "Save and email them"}</h3>
            {!notify.people ? <div className="small" style={{ padding: "12px 0" }}>Finding who's on {club.trim()}…</div>
              : !notify.club ? <div className="small" style={{ padding: "12px 0" }}>{club.trim()} isn't in the Client Portal yet. Save without emailing adds them; then you can email.</div>
              : !notify.people.length ? <div className="small" style={{ padding: "12px 0" }}>Nobody at {notify.club.name} has a login yet, so there's no one to email. Save without emailing still puts the designs in their portal.</div>
              : (
                <>
                  <div className="small">Who should get "{notify.kind === "changes" ? "Your changes are ready" : "Your new designs are ready"}" at {notify.club.name}?</div>
                  <div className="notify-people">
                    {notify.people.map((x) => (
                      <label key={x.id}>
                        <input type="checkbox" checked={x.checked} disabled={notify.sending}
                          onChange={(e) => setNotify((n) => ({ ...n, people: n.people.map((q) => (q.id === x.id ? { ...q, checked: e.target.checked } : q)) }))} />
                        <span><b>{x.name || x.email}</b>{x.name ? <small>{x.email}</small> : null}{!x.signedIn ? <small>hasn't signed in yet</small> : null}</span>
                      </label>
                    ))}
                  </div>
                  <div className="small">It closes right away so you can keep working. It saves, then emails once every picture is in their portal (watch the line under the top bar). Keep this tab open.</div>
                </>
              )}
            <div className="row" style={{ gap: 8, marginTop: 10 }}>
              {notify.club && notify.people && notify.people.some((x) => x.checked) ? (
                <button className="primary" disabled={notify.sending} onClick={sendNotify}>
                  {notify.sending ? "Saving, then emailing…" : `Save and email ${notify.people.filter((x) => x.checked).length}`}
                </button>
              ) : null}
              {notify.club && !notify.sending ? <button onClick={sendSample}>Email me a sample</button> : null}
              {notify.people && !notify.sending ? (   // nobody to email, or nobody ticked: it still saves, so the portal gets the new version
                <button className={notify.people.some((x) => x.checked) ? "" : "primary"} onClick={() => { setNotify(null); saveToFolder(); }}>
                  Save without emailing
                </button>
              ) : null}
              <button type="button" disabled={notify.sending} onClick={() => setNotify(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
      {askName !== null && (
        <div className="modal" onClick={(e) => { if (e.target.classList.contains("modal")) setAskName(null); }}>
          <form className="box custombox" onSubmit={(e) => { e.preventDefault(); const v = askName.trim(); if (!v) return; setClub(v); setAskName(null); setTimeout(() => latestSave.current && latestSave.current(), 60); }}>
            <h3>Save to customer folder</h3>
            <div className="small">Which club is this for? The name picks (or makes) their folder and goes on the PDF.</div>
            <CustomerInput autoFocus value={askName} onChange={setAskName} placeholder="Customer: start typing to pick their account" style={{ margin: "10px 0" }} />
            <div className="row" style={{ gap: 8 }}>
              <button type="submit" className="primary" disabled={!askName.trim()}>Save</button>
              <button type="button" onClick={() => setAskName(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}
      {addProd && (
        <div className="modal" onClick={(e) => { if (e.target.classList.contains("modal")) setAddProd(null); }}>
          <div className="box custombox">
            <h3>Add this design on other products</h3>
            <div className="small">{addProd.custom
              ? "The logos laid out on each product by the house rules, as new pages right after this one. Products the art can't go on by itself are greyed out: those stay on request."
              : "Same style, colours and settings, as new pages right after this one. Products this design isn't made on are greyed out."}</div>
            {!addProd.options ? <div className="small" style={{ padding: "16px 0" }}>Checking the products…</div> : (
              <div className="lines" style={{ margin: "12px 0", flexWrap: "wrap" }}>
                {addProd.options.map((o) => (
                  <button key={o.product} disabled={!o.spec} className={addProd.sel.includes(o.product) ? "on" : ""} title={o.spec ? "" : addProd.custom ? `On request: this art isn't laid out on the ${o.product} by itself` : `This design isn't made on the ${o.product}`}
                    onClick={() => setAddProd((v) => ({ ...v, sel: v.sel.includes(o.product) ? v.sel.filter((x) => x !== o.product) : [...v.sel, o.product] }))}>{productLabel(o.product)}</button>
                ))}
              </div>
            )}
            <div className="row" style={{ gap: 8 }}>
              <button className="primary" disabled={!addProd.sel.length} onClick={confirmAddProducts}>Add {addProd.sel.length ? addProd.sel.length : ""} page{addProd.sel.length === 1 ? "" : "s"}</button>
              <button onClick={() => setAddProd(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
      {dropOpen && (
        <div className="dropdrawer-back" onClick={() => setDropOpen(false)}>
          <aside className="dropdrawer" onClick={(e) => e.stopPropagation()}>
            <div className="ddhead">
              <b>Phone logos</b>
              <span className="small">{drops.length ? `${drops.length} sent · newest first` : "None yet"}</span>
              <div style={{ flex: 1 }} />
              <button onClick={() => { setDropOpen(false); setDropQr(true); }}>Show QR code</button>
              <button onClick={() => setDropOpen(false)}>Close</button>
            </div>
            {!drops.length && <div className="small ddempty">When a customer scans the QR code and sends their logo, it lands here with their name and the time it came in. Nothing goes into a design until you tap Use.</div>}
            <div className="ddlist">
              {drops.map((it) => {
                const at = new Date(it.at), mins = Math.max(0, Math.round((Date.now() - it.at) / 60000));
                const ago = mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} hr ago` : at.toLocaleDateString([], { month: "short", day: "numeric" });
                const used = dropUsed.includes(it.id);
                return (
                  <div key={it.id} className={"dditem" + (used ? " used" : "")}>
                    <div className="ddpic">{dropPics[it.id] ? <img src={dropPics[it.id]} alt="" /> : <span>{(it.file.split(".").pop() || "file").toUpperCase()}</span>}</div>
                    <div className="ddtext">
                      <b>{it.name || "No name given"}</b>
                      <span className="small">{at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · {ago}{used ? " · used" : ""}</span>
                      <span className="small ddfile">{it.file}</span>
                    </div>
                    <div className="ddbtns">
                      <button className="primary" onClick={() => useDrop(it)}>Use</button>
                      <button onClick={() => dropDelete(it)}>Remove</button>
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
      )}
      {dropQr && (
        <div className="modal" onClick={() => setDropQr(false)}>
          <div className="box dropqr" onClick={(e) => e.stopPropagation()}>
            <h3>Send us your logo</h3>
            <div className="small">The customer scans this with their phone camera and picks their logo. It shows up here under the logo box, and as a message on screen.</div>
            <div className="qr" dangerouslySetInnerHTML={{ __html: qrSvg(dropUrl, 260) }} />
            <div className="small droplink">{dropUrl}</div>
            <div className="row" style={{ gap: 8, justifyContent: "center" }}>
              <button className="primary" onClick={() => setDropQr(false)}>Done</button>
            </div>
          </div>
        </div>
      )}
      {npEd && (
        <div className="npover">
          <div className="npbar">
            <b>Needlepoint Studio</b>
            <span className="small">{club.trim() || "No customer yet"}</span>
            {npEd.queue && <span className="small"><b>{npEd.queue.label}</b> · {npEd.queue.i + 1} of {npEd.queue.n}</span>}
            <span className={"small" + (npEd.saved ? " npsaved" : "")}>{npEd.saved || (npEd.queue ? "Touch it up, then Save adds it and opens the next" : "Save adds the design to this session")}</span>
            <div className="sp" />
            {npEd.queue && <button onClick={() => openQueued(npEd.queue.i + 1, `Skipped ${npEd.queue.label}`)} title="Leave this one out and open the next">Skip</button>}
            {npEd.queue && <button onClick={addRestQueued} title="Add this one and the rest to the session as they are">Add the rest as they are</button>}
            <button className="primary" disabled={npEd.saved === "Saving…"} onClick={npStudioSave} title="Saves the design to this session (the same as Ctrl+S)">{npEd.saved === "Saving…" ? "Saving…" : "Save"}</button>
            <button className="npai-btn" onClick={() => setNpAi("layer")} title="The AI charts a logo as needlepoint and adds the draft you pick to this design as a new logo layer">✦ AI logo</button>
            <button className="nplib-btn" onClick={() => setNpLib(true)} title="Every logo from your saved needlepoint designs, for every customer">Logo library</button>
            <button className="nplib-btn" onClick={() => setNpDmc(true)} title="Your DMC chart: change the color on screen for each DMC number">DMC colors</button>
            <button onClick={() => { npQueue.current = null; setNpEd(null); if (designs.length) setView("review"); }} title={npEd.queue ? "Stop here: the ones not saved yet aren't added" : ""}>Done</button>
          </div>
          <iframe ref={npFrame} key={npEd.key} name={npEd.seed} title="Needlepoint Studio"
            src={`/needlepoint/index.html?club=${encodeURIComponent(club.trim())}&api=${encodeURIComponent(new URL(`${API_ROOT}/needlepoint`, window.location.href).href)}`} />
          {npEd.picking && (
            <div className="modal">
              <div className="box">
                <h3>Open a needlepoint design</h3>
                <div className="lines" style={{ flexDirection: "column", alignItems: "stretch", gap: 6, margin: "10px 0" }}>
                  {designs.filter((x) => x.spec.custom && x.spec.custom.np && x.spec.custom.np.pkg).map((x) => (
                    <button key={x.uid} onClick={() => npSendOpen(x.spec.custom.np)}>{x.spec.name} <span className="small">· {x.spec.product.replace(/^Needlepoint /, "")}</span></button>
                  ))}
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <label className="filebtn primary">From this computer…
                    <input type="file" accept=".json,application/json" style={{ display: "none" }} onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; if (f) npSendOpen(null, f); }} />
                  </label>
                  <button onClick={() => npSendOpen(null)}>Cancel</button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
      {npFlow && !npSrc(npFlow).lib && (() => {
        const st = npSteps(npFlow), cur = st[npFlow.k];
        const beltK = cur.product === "key-fob" ? st.findIndex((x, i) => i < npFlow.k && x.li === cur.li && x.product === "belt") : -1;   // this logo's belt version, reusable on the key fob
        return (
          <NeedlepointAiModal key={`npai${npFlow.k}`} apiRoot={API_ROOT} logoCanvas={npSrc(npFlow).logo} club={club}
            batch={{ product: cur.product, step: npFlow.k + 1, of: st.length, belt: beltK >= 0 ? npFlow.opts[beltK] : null }} onBatch={onNpFlowPick} onClose={() => setNpFlow(null)} />
        );
      })()}
      {npFlow && npFlow.editing && (() => {
        const cur = npSteps(npFlow)[npFlow.k], many = npFlow.logos && npFlow.logos.length > 1;
        const fob = cur.product === "key-fob", o = npFlow.editing;
        const pad = fob ? Math.max(0, Math.floor((21 - o.cols) / 2)) : 2;   // room to draw past the edges (a key fob is 21 wide)
        const cells = o.cells.map((r) => [...Array(pad).fill(-1), ...r, ...Array(fob ? Math.max(0, 21 - o.cols - pad) : pad).fill(-1)]);
        return (
          <NeedlepointLogoEditor key={`nped${npFlow.k}`} apiRoot={API_ROOT} start={{ cells, palette: o.palette }} title={`${club.trim() || "Logo"} ${fob ? "key fob" : "belt"} logo${many ? ` ${cur.li + 1}` : ""}`}
            heading={`${fob ? "Key fob logo" : "Belt logo"}${many ? ` ${cur.li + 1} of ${npFlow.logos.length}` : ""}`} sizeNote={fob ? " · a key fob is 21 wide" : ""}
            useLabel={many ? (npFlow.k + 1 < npSteps(npFlow).length ? "Use this, next logo →" : "Use this and design them") : `Use on all ${fob ? "key fobs" : "belts"}`}
            onUse={npEdited} onClose={() => setNpFlow(npSrc(npFlow).lib ? null : { ...npFlow, editing: null })} />
        );
      })()}
      {npAi === "headcover" && (
        <NeedlepointAiModal apiRoot={API_ROOT} logoCanvas={npHcOrig.current || logoView} club={club} onHeadcover={openNpHcDraft} onClose={() => setNpAi(false)} />
      )}
      {npHcEdit && (
        <NeedlepointLogoEditor apiRoot={API_ROOT} start={npHcEdit.start} title={npHcEdit.title} onUse={useNpHcLogo} onClose={() => setNpHcEdit(null)} />
      )}
      {npDmc && (
        <DmcChartModal apiRoot={API_ROOT} onClose={() => setNpDmc(false)} onChanged={(list) => {
          // the open Needlepoint Studio reads these each time a thread is picked, so new stitches use the new colors
          try {
            const w = npFrame.current && npFrame.current.contentWindow; if (!w) return;
            const m = {}; list.forEach((t) => { m[String(t.code)] = t.hex; });
            w.__JR_DMC_LIST__ = list; w.__JR_DMC_CHART__ = m;
          } catch { /* the Studio isn't open */ }
        }} />
      )}
      {npZoom && (
        <div className="npzoom">
          <div className="npzoom-bar">
            {[1, 2, 3, 5].map((z) => <button key={z} className={npZoom.zoom === z ? "on" : ""} onClick={() => setNpZoom({ ...npZoom, zoom: z })}>{z === 1 ? "Whole" : `${z}×`}</button>)}
            <button className="npzoom-x" onClick={() => setNpZoom(null)}>✕ Close</button>
          </div>
          <div className="npzoom-scroll" ref={(el) => { if (el && !el.dataset.z || (el && el.dataset.z !== String(npZoom.zoom))) { el.dataset.z = String(npZoom.zoom); requestAnimationFrame(() => { el.scrollLeft = (el.scrollWidth - el.clientWidth) * 0.3; el.scrollTop = (el.scrollHeight - el.clientHeight) / 2; }); } }}>
            <img src={npZoom.url} alt="" style={{ width: `${npZoom.zoom * 100}%` }} />
          </div>
          <div className="small npzoom-tip">Drag to move around, or pinch to zoom.</div>
        </div>
      )}
      {npSplit && npSplit.options && (
        <div className="npsplit-back" onMouseDown={(e) => { if (e.target === e.currentTarget) setNpSplit(null); }}>
          <div className="npsplit">
            <div className="npsplit-head">
              <b>Split the logo</b>
              <button onClick={() => setNpSplit(null)}>Keep it whole</button>
            </div>
            <div className="small" style={{ marginBottom: 10 }}>Tap the one you want. Each part becomes its own logo, and belts alternate them. Small marks like ™ are left out.</div>
            <div className="npsplit-grid">
              {npSplit.options.map((o) => (
                <button key={o.id} className="npsplit-opt" onClick={() => useNpSplit(o)}>
                  <span className="npsplit-lab">{o.label}<span className="small"> · {o.logos.length} logo{o.logos.length > 1 ? "s" : ""}</span></span>
                  <span className="npsplit-pics">{o.urls.map((u, k) => <span key={k} className="npsplit-pic"><img src={u} alt="" /><em>Logo {k + 1}</em></span>)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {npLibPick && (
        <NeedlepointLibraryModal apiRoot={API_ROOT} club={club} onLayer={npLibPick === "adj" ? npAddLogo : addNpLibLogo} onClose={() => setNpLibPick(false)} />
      )}
      {npLib && npEd && (
        <NeedlepointLibraryModal apiRoot={API_ROOT} club={club} onLayer={(clip) => { setNpLib(false); addNpAiLayer(clip); }} onClose={() => setNpLib(false)} />
      )}
      {npAi && npAi !== "headcover" && (
        <NeedlepointAiModal apiRoot={API_ROOT} logoCanvas={logoView} club={club} onOpen={openNpAiDraft}
          onLayer={npAi === "layer" && npEd ? addNpAiLayer : null} onClose={() => setNpAi(false)} />
      )}
      {customOpen && (
        <div className="modal">
          <div className="box custombox">
            <h3>Custom design</h3>
            <div className="small">Finished art already laid out on the pattern: a course drawing, hole map or mascot. PNG, JPG, PDF or PSD (the saved image is used; your file isn't changed). It goes in the PDF like the other designs; the order uses your full-size file as the flat.</div>
            <div className="small" style={{ marginTop: 10 }}>Product <span style={{ opacity: 0.7 }}>· used when the file name doesn't say (e.g. "Hole7_Fairway.psd" goes on the fairway)</span></div>
            <div className="lines" style={{ margin: "4px 0 10px", flexWrap: "wrap" }}>
              {S.customProducts().map((p) => <button key={p} className={customProduct === p ? "on" : ""} onClick={() => setCustomProduct(p)}>{productLabel(p)}</button>)}
            </div>
            <div className="small">Needlepoint <span style={{ opacity: 0.7 }}>· a Needlepoint Studio file (.jrneedlepoint.json), or a PDF of several belts or key fobs (one design per page)</span></div>
            <div className="lines" style={{ margin: "4px 0 10px", flexWrap: "wrap" }}>
              {S.NEEDLEPOINT.map((p) => <button key={p} className={customProduct === p ? "on" : ""} onClick={() => setCustomProduct(p)}>{p}</button>)}
            </div>
            <input type="text" value={customTitle} onChange={(e) => setCustomTitle(e.target.value)} placeholder="Design name (one file; with several, each is named from its file)" style={{ width: "100%", marginBottom: 10 }} />
            <div className="row" style={{ gap: 8 }}>
              <label className={"filebtn primary" + (customBusy ? " disabled" : "")}>{customBusy || "Choose art files…"}
                <input type="file" multiple disabled={!!customBusy} accept=".png,.jpg,.jpeg,.pdf,.ai,.eps,.psd,.json,image/png,image/jpeg,application/pdf,application/json" style={{ display: "none" }}
                  onChange={(e) => { const fs = [...e.target.files]; e.target.value = ""; addCustomDesigns(fs.some((f) => /\.json$/i.test(f.name)) && !S.isNeedlepoint(customProduct) ? "Needlepoint Belt" : customProduct, fs, customTitle).then(() => setCustomTitle("")); }} />
              </label>
              <button disabled={!!customBusy} onClick={() => setCustomOpen(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
      {npLoad && <NpLoading {...npLoad} onHide={() => setNpLoad(null)} hideLabel={designs.length ? "Keep working while they load" : "Hide this"} />}
      {toast && (
        <div className="toast">{toast.text}{toast.undo && <button onClick={() => { toast.undo(); setToast(null); }}>{toast.label || "Undo"}</button>}</div>
      )}
      {engEdit && (() => {
        const d = designs.find((x) => x.uid === engEdit.uid); if (!d) return null;
        const top = d.spec.roles[2] && d.spec.roles[2].mat;
        return <EngraveEditor key={engEdit.uid} info={engEdit.info} eng={(d.spec.patch || {}).eng} leather={(top && top.hex) || "#d8b48a"} burn={(d.spec.patch || {}).engrave || burnColor(top && top.rgb)}
          count={samePatchLogo(d).length} onSave={saveEngEdit} onClose={() => setEngEdit(null)} />;
      })()}
      {logoEdit && (
        <div className="modal">
          <div className="box logoedit">
            <h3>Edit logo</h3>
            <div onPointerDown={onLogoDown} onPointerMove={onLogoMove} onPointerUp={onLogoUp} onPointerCancel={onLogoUp}
              className={"lebig" + (logoTool === "click" ? "" : " brushing")}>
              <CanvasView canvas={liveLogo || modalLogo} className="logoPrev" onClick={logoTool === "click" ? onLogoClick : (e) => e.stopPropagation()} />
            </div>
            <div className="row logotools">
              <label>Tool</label>
              <button className={logoTool === "click" ? "on" : ""} onClick={() => setLogoTool("click")}>Click erase</button>
              <button className={logoTool === "erase" ? "on" : ""} onClick={() => setLogoTool("erase")}>Eraser</button>
              <button className={logoTool === "restore" ? "on" : ""} onClick={() => setLogoTool("restore")}>Restore</button>
              {logoTool !== "click" && <><span className="small">Size</span><input type="range" min="3" max="40" value={brush} onChange={(e) => setBrush(+e.target.value)} /></>}
              <button disabled={!canUndo} onClick={() => applyLogoResult(S.undoErase(), false)}>Undo</button>
            </div>
            <div className="small" style={{ margin: "2px 0 8px" }}>{logoTool === "click" ? "Click leftover background to erase every touching pixel of that colour." : logoTool === "erase" ? "Paint over anything you want gone (taglines, ® marks, specks)." : "Paint to bring back anything erased or eaten by the cleanup."}</div>
            <div className="row">
              <label>Background cleanup</label>
              <input type="range" min="8" max="110" value={tol} onChange={(e) => onTol(+e.target.value)} />
              <button className={inside ? "on" : ""} onClick={toggleInside} title="Also remove background colour trapped inside letters and shapes">Clear inside</button>
            </div>
            <div className="row" style={{ alignItems: "flex-start" }}>
              <label style={{ marginTop: 6 }}>Colours</label>
              <span style={{ flex: 1 }}>
                <LogoColors palette={logoPal} map={logoMap} onChange={setSessionLogoColors}
                  picks={[...slots.filter(Boolean), S.WHITE, S.BLACK].filter((m, i, l) => l.findIndex((q) => q.hex.toLowerCase() === m.hex.toLowerCase() || q.name === m.name) === i)} />
              </span>
            </div>
            <div className="lebtns">
              <button onClick={() => applyLogoResult(S.resetLogo(), false)}>Start over</button>
              <span style={{ flex: 1 }} />
              <button onClick={cancelLogoEdit}>Cancel</button>
              <button className="primary" onClick={saveLogoEdit}>Save logo</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
