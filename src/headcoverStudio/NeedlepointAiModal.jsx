import React, { useEffect, useRef, useState } from "react";
import axios from "axios";
import NumberThreads, { useMyDmcChart } from "./NumberThreads";
import { logoAsPicture } from "../epsToPdf";
import { NP_GAP } from "./npAuto";

/* Logo to needlepoint: the AI charts the logo on a blank stitch grid (3 drafts, about a penny each), the server
   snaps every square to the grid, and colors close to a thread on the shop's own DMC chart come pre-numbered.
   The draft picked here has every color numbered (NumberThreads, which also adds new numbers to the chart), then
   opens in the Needlepoint Studio as a logo layer on a new belt or key fob, ready to touch up. */

const BACKGROUNDS = [
  { code: "939", name: "Navy Blue Very Dark", hex: "#1B2853" },
  { code: "310", name: "Black", hex: "#000000" },
  { code: "890", name: "Pistachio Grn Ultra Very Dark", hex: "#174923" },
  { code: "902", name: "Garnet Very Dark", hex: "#7F2636" },
  { code: "3782", name: "Mocha Brown Light", hex: "#BFA588" },
  { code: "Ecru", name: "Ecru", hex: "#F4E3C9" },
  { code: "B5200", name: "Snow White", hex: "#F6F7F6" },
];
const SIZES = { belt: { rows: 24, cols: 704, calibration: { stitches: 24, approximateInches: 1.25 } },
  "key-fob": { rows: 51, cols: 21, calibration: { stitches: 19, approximateInches: 1.125 } } };
const GAP = NP_GAP, START = 12;   // between logos; from the end of the belt to the first one
const uid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);

/** A Needlepoint Studio file (.jrneedlepoint.json) holding a new belt or key fob with the draft as its logo layer. */
export function npAiPackage(opt, product, bg, club) {
  const sz = SIZES[product] || SIZES.belt, belt = product !== "key-fob";
  const dmc = (c) => ({ id: uid(), code: c.code, name: c.name, hex: c.hex, provenance: "DMC floss chart", resolved: true });
  const palette = [dmc(bg), ...opt.palette.map(dmc)];
  const src = opt.cells.map((row) => row.map((v) => (v < 0 ? -1 : v + 1)));
  const x = belt ? START : Math.max(0, Math.floor((sz.cols - opt.cols) / 2));
  const y = Math.max(0, Math.floor((sz.rows - opt.rows) / 2));
  const base = Array.from({ length: sz.rows }, () => Array(sz.cols).fill(0));
  const cells = base.map((r) => [...r]);
  for (let at = x; at < sz.cols; at += opt.cols + GAP) {   // the belt repeats the logo, like the Studio's own repeat
    src.forEach((row, ry) => row.forEach((v, rx) => {
      if (v >= 0 && cells[y + ry] && at + rx < sz.cols) cells[y + ry][at + rx] = v;
    }));
    if (!belt) break;
  }
  const name = `${(club || "").trim() || "Logo"} ${belt ? "belt" : "key fob"}`;
  const now = new Date().toISOString();
  return {
    schemaVersion: 1, kind: "jr-needlepoint-studio-package",
    document: {
      schemaVersion: 1, id: uid(), name, customerName: (club || "").trim(), width: sz.cols, height: sz.rows, cells, palette,
      preview: { productType: belt ? "belt" : "key-fob", materialComboId: "caramel-silver", leather: "Caramel", buckle: "silver" },   // caramel leather, silver hardware to start
      background: { preset: "solid", paletteIndexes: [0] },
      calibration: { ...sz.calibration, confirmed: false }, revision: 1, updatedAt: now,
    },
    layers: [
      { id: "layer-background", name: "Background", kind: "background", visible: true, locked: false },
      { id: uid(), name: "Logo (AI draft)", kind: "logo", visible: true, locked: false,
        logo: { name: "Logo (AI draft)", sourceCells: src, x, y, height: opt.rows, mirror: false, rotation: 0,
          borderEnabled: false, borderColor: 0, borderWidth: 1 },
        repeatAcrossBelt: belt, repeatGap: GAP },
    ],
    baseCells: base, savedAt: now, diskFilePath: null,
  };
}

/** The Needlepoint Studio's own layer clipboard: the draft as a logo layer for "Paste layer" in the open design. */
export const NP_LAYER_CLIPBOARD = "jr-needlepoint-layer-clipboard";
export function npAiLayerClip(opt, product, club) {
  const belt = product !== "key-fob", name = "Logo (AI draft)";
  return {
    kind: NP_LAYER_CLIPBOARD, version: 1, copiedAt: new Date().toISOString(), sourceProjectId: "ai-draft",
    sourceName: `${(club || "").trim() || "Logo"} AI draft`,
    colors: opt.palette.map((c) => ({ id: uid(), code: c.code, name: c.name, hex: c.hex, provenance: "DMC floss chart", resolved: true })),
    layers: [{ id: uid(), name, kind: "logo", visible: true, locked: false,
      logo: { name, sourceCells: opt.cells.map((r) => [...r]), x: belt ? START : 0, y: 0, height: opt.rows, mirror: false, rotation: 0,
        borderEnabled: false, borderColor: 0, borderWidth: 1 },
      repeatAcrossBelt: false, repeatGap: GAP }],
  };
}

/* Splitting a logo into its pieces (the mark, the year, a name underneath): ink is found on the logo, and rows (then
   columns) with no ink between them separate the pieces. The AI charts only the pieces that are ticked. */
const isInk = (p, i) => p[i + 3] > 40 && !(p[i] > 235 && p[i + 1] > 235 && p[i + 2] > 235);
function bands(has, len, minGap) {   // runs of lines with ink, split where at least minGap empty lines sit between
  const out = []; let gap = Infinity;
  for (let i = 0; i < len; i++) {
    if (has(i)) {
      if (gap >= minGap || !out.length) out.push([i, i]); else out[out.length - 1][1] = i;
      gap = 0;
    } else gap++;
  }
  return out;
}
function splitLogo(canvas) {
  const w = canvas.width, h = canvas.height, p = canvas.getContext("2d").getImageData(0, 0, w, h).data;
  const ink = (x, y) => isInk(p, (y * w + x) * 4);
  const parts = [];
  for (const [y0, y1] of bands((y) => { for (let x = 0; x < w; x++) if (ink(x, y)) return true; return false; }, h, Math.max(2, Math.round(h * 0.03)))) {
    const cols = bands((x) => { for (let y = y0; y <= y1; y++) if (ink(x, y)) return true; return false; }, w, Math.max(3, Math.round((y1 - y0 + 1) * 0.6)));   // letters of one word stay together
    for (const [x0, x1] of cols) parts.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  }
  const big = Math.max(1, ...parts.map((q) => q.w * q.h));
  const kept = parts.filter((q) => q.w * q.h >= big * 0.01);   // specks are not pieces
  return kept.length > 1 && kept.length <= 6 ? kept : [];
}
const crop = (src, q, pad = 0) => {
  const c = document.createElement("canvas"); c.width = q.w + pad * 2; c.height = q.h + pad * 2;
  c.getContext("2d").drawImage(src, q.x, q.y, q.w, q.h, pad, pad, q.w, q.h); return c;
};
const loadCanvas = (blob) => new Promise((res) => {
  const u = URL.createObjectURL(blob), im = new Image();
  im.onload = () => { const c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight;
    c.getContext("2d").drawImage(im, 0, 0); URL.revokeObjectURL(u); res(c); };
  im.onerror = () => { URL.revokeObjectURL(u); res(null); };
  im.src = u;
});

function Draft({ opt, bg, onPick }) {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const cell = Math.max(4, Math.floor(Math.min(220 / (opt.cols + 4), 220 / (opt.rows + 4))));
    c.width = (opt.cols + 4) * cell; c.height = (opt.rows + 4) * cell;
    const x = c.getContext("2d");
    x.fillStyle = bg.hex; x.fillRect(0, 0, c.width, c.height);
    opt.cells.forEach((row, ry) => row.forEach((v, rx) => {
      if (v < 0) return;
      x.fillStyle = opt.palette[v].hex;
      x.fillRect((rx + 2) * cell, (ry + 2) * cell, cell - 1, cell - 1);
    }));
  }, [opt, bg]);
  return (
    <button className="npai-draft" onClick={onPick} title="Pick this draft and number its colors">
      <canvas ref={ref} style={{ maxWidth: "100%", imageRendering: "pixelated", display: "block" }} />
      <span className="small">{opt.label === "Exact shape" ? <b>Exact shape · </b> : opt.label === "AI" ? "AI · " : ""}{opt.palette.map((p) => p.code || "?").join(" · ")}</span>
    </button>
  );
}

export default function NeedlepointAiModal({ apiRoot, logoCanvas, club, onOpen, onLayer, onHeadcover, onClose, batch, onBatch }) {
  // batch: belts and key fobs for the session, one product at a time ({ product, step, of }); the picked, numbered draft
  // goes back through onBatch and becomes the logo on every stock background
  const forHeadcover = !!onHeadcover;   // a needlepoint logo for headcovers: 38 stitches wide, no background
  const asLayer = !!onLayer;   // opened from inside the Needlepoint Studio: the draft goes into the open design
  const [product, setProduct] = useState(onHeadcover ? "headcover" : batch ? batch.product : "belt");
  const [bg, setBg] = useState(BACKGROUNDS[0]);
  const [file, setFile] = useState(null);            // an uploaded logo; else the session's logo
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [reading, setReading] = useState(false);   // an EPS / PDF / AI logo being made into a picture
  const [drafts, setDrafts] = useState(null);
  const [src, setSrc] = useState(null);       // the logo as a canvas
  const [parts, setParts] = useState([]);     // its separate pieces, when it has more than one
  const [use, setUse] = useState([]);         // which pieces the AI charts
  const [numbering, setNumbering] = useState(null);   // the picked draft, while its colors get their DMC numbers
  const [chart, setChart] = useMyDmcChart(apiRoot);
  const [tall, setTall] = useState("");   // squares tall; empty = as before (the product's usual size)

  useEffect(() => {
    if (file) { const u = URL.createObjectURL(file); setPreview(u); return () => URL.revokeObjectURL(u); }
    setPreview(logoCanvas ? logoCanvas.toDataURL("image/png") : null);
    return undefined;
  }, [file, logoCanvas]);

  useEffect(() => {
    let live = true;
    (file ? loadCanvas(file) : Promise.resolve(logoCanvas || null)).then((c) => {
      if (!live) return;
      setSrc(c);
      const ps = c ? splitLogo(c) : [];
      setParts(ps.map((q) => ({ ...q, url: crop(c, q, 4).toDataURL("image/png") })));
      setUse(ps.map(() => true));
    });
    return () => { live = false; };
  }, [file, logoCanvas]);

  const logoBlob = () => {
    if (!src) return Promise.resolve(null);
    const on = parts.filter((_, i) => use[i]);
    if (!parts.length || on.length === parts.length) return new Promise((res) => src.toBlob(res, "image/png"));
    if (!on.length) return Promise.resolve(null);
    // only the ticked pieces, kept where they sit in the logo, cropped to them
    const x0 = Math.min(...on.map((q) => q.x)), y0 = Math.min(...on.map((q) => q.y));
    const x1 = Math.max(...on.map((q) => q.x + q.w)), y1 = Math.max(...on.map((q) => q.y + q.h));
    const c = document.createElement("canvas"); c.width = x1 - x0; c.height = y1 - y0;
    const x = c.getContext("2d");
    on.forEach((q) => x.drawImage(src, q.x, q.y, q.w, q.h, q.x - x0, q.y - y0, q.w, q.h));
    return new Promise((res) => c.toBlob(res, "image/png"));
  };
  const toggle = (i) => { setUse((u) => u.map((v, k) => (k === i ? !v : v))); setDrafts(null); };

  /* How many squares tall. Left on Auto it does what it always has: a headcover logo 38 squares wide and as tall as
     the logo needs, a key fob 17 wide, a belt 22 tall. Typed in, the width follows the logo's shape. */
  const aspect = (() => {
    const on = parts.filter((_, i) => use[i]), qs = on.length ? on : parts;
    if (qs.length) {
      const w = Math.max(...qs.map((q) => q.x + q.w)) - Math.min(...qs.map((q) => q.x)), h = Math.max(...qs.map((q) => q.y + q.h)) - Math.min(...qs.map((q) => q.y));
      return w / Math.max(1, h);
    }
    return src ? src.width / Math.max(1, src.height) : 1;
  })();
  const autoTall = product === "headcover" ? Math.max(10, Math.min(90, Math.round(38 / Math.max(aspect, 0.25))))
    : product === "key-fob" ? Math.max(10, Math.min(40, Math.round(17 / Math.max(aspect, 0.2)) + 2)) : 22;
  // the most it can be: a headcover logo is never wider than 38 (2"), a key fob 21, a belt 24 tall
  const LIMIT = product === "headcover" ? autoTall : product === "key-fob" ? Math.max(10, Math.min(40, Math.floor(21 / Math.max(aspect, 0.2)) + 2)) : 24;
  const tallN = Math.max(6, Math.min(LIMIT, parseInt(tall, 10) || autoTall));
  const wideN = product === "headcover" ? (tall ? Math.max(6, Math.min(38, Math.round(tallN * aspect))) : 38)
    : product === "key-fob" ? (tall ? Math.max(6, Math.min(21, Math.round((tallN - 2) * aspect))) : 17)
    : Math.max(10, Math.min(150, Math.round(tallN * aspect) + 2));   // as the server: a wordmark keeps its real width

  const make = async () => {
    setErr(""); setDrafts(null); setNumbering(null);
    const blob = await logoBlob();
    if (!blob) { setErr(parts.length ? "Tick at least one part of the logo." : "Add the club's logo first."); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", blob, file ? file.name : "logo.png");
      fd.append("product", product);
      if (tall) fd.append("rows", String(tallN));
      const r = await axios.post(`${apiRoot}/needlepoint/ai-logo`, fd, { withCredentials: true, timeout: 240000 });
      setDrafts(r.data);
      // a background the logo would disappear into (a black logo on navy): switch to the chip it stands out most on
      const lum = (h) => { const n = parseInt(String(h).slice(1), 16); return 0.3 * (n >> 16 & 255) + 0.59 * (n >> 8 & 255) + 0.11 * (n & 255); };
      const o = (r.data.options || [])[0];
      if (o) {
        const cnt = {}; o.cells.forEach((row) => row.forEach((v) => { if (v >= 0) cnt[v] = (cnt[v] || 0) + 1; }));
        const main = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
        const L = main != null ? lum(o.palette[main].hex) : 128;
        if (Math.abs(lum(bg.hex) - L) < 70) setBg(BACKGROUNDS.reduce((a, b) => (Math.abs(lum(b.hex) - L) > Math.abs(lum(a.hex) - L) ? b : a)));
      }
    } catch (e) {
      setErr((e.response && e.response.data && e.response.data.error) || "The drafts didn't come back. Try again.");
    } finally { setBusy(false); }
  };

  const finish = (opt) => (batch ? onBatch(opt, false) : forHeadcover ? onHeadcover(opt) : asLayer ? onLayer(npAiLayerClip(opt, drafts.product, club)) : onOpen(npAiPackage(opt, drafts.product, bg, club)));

  const pick = (opt) => setNumbering(opt);
  const bgHex = forHeadcover ? "#E9E6E0" : bg.hex;

  if (numbering) return (
    <div className="modal">
      <div className="box npai">
        <h3>Number the threads</h3>
        <NumberThreads apiRoot={apiRoot} opt={numbering} bg={bgHex} chart={chart} setChart={setChart}
          onBack={() => setNumbering(null)} onDone={finish} />
      </div>
    </div>
  );

  return (
    <div className="modal">
      <div className="box npai">
        <h3>{batch ? `${product === "key-fob" ? "Key fob" : "Belt"} logo${batch.of > 1 ? ` · ${batch.step} of ${batch.of}` : ""}` : forHeadcover ? "Needlepoint logo for headcovers" : "Logo to needlepoint"}</h3>
        <div className="small" style={{ marginBottom: 10 }}>{batch
          ? `The AI charts the logo three ways for the ${product === "key-fob" ? "key fobs" : "belts"}. Set how many squares tall, pick a draft and give each color its DMC number, then adjust it stitch by stitch. It goes on every background and the designs are added to the session.`
          : forHeadcover
          ? "The AI charts the logo three ways, 38 stitches wide (2\") unless you set how tall. Pick one, give each color its DMC number, touch it up, then put it on the headcovers."
          : asLayer
          ? "The AI charts the logo three ways on the stitch grid. Pick one, give each color its DMC number, and it's added to the design you have open as a new logo layer."
          : "The AI charts the logo three ways on the stitch grid. Pick one, give each color its DMC number, and it opens in the Needlepoint Studio to touch up."}</div>
        <div className="row" style={{ gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <div className="npai-logo">{preview ? <img src={preview} alt="" /> : <span className="small">No logo yet</span>}</div>
          <div>
            <label className="filebtn">{reading ? "Reading the logo…" : file || logoCanvas ? "Use a different logo…" : "Add a logo…"}
              <input type="file" accept="image/*,.eps,.pdf,.ai,application/pdf,application/postscript" style={{ display: "none" }} disabled={busy || reading}
                onChange={async (e) => {
                  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
                  setErr("");
                  try {   // EPS, PDF and Illustrator logos are made into a picture first
                    const vec = /\.(eps|epsf|pdf|ai)$/i.test(f.name || "") || /postscript|pdf|illustrator/i.test(f.type || "");
                    if (vec) setReading(true);
                    const pic = await logoAsPicture(f, apiRoot, axios);
                    setFile(pic); setDrafts(null);
                  } catch (x) { setErr(x.message || "That logo couldn't be read."); }
                  finally { setReading(false); }
                }} />
            </label>
            {file && logoCanvas && <button className="ghost" style={{ marginLeft: 6 }} onClick={() => { setFile(null); setDrafts(null); }}>Use the session's logo</button>}
          </div>
        </div>
        {parts.length > 0 && (
          <div style={{ margin: "12px 0 4px" }}>
            <div className="small" style={{ marginBottom: 6 }}>Parts of the logo · tick the ones to chart (untick the year to chart the mark on its own, then run the year by itself as its own layer)</div>
            <div className="npai-parts">
              {parts.map((q, i) => (
                <button key={i} className={"npai-part" + (use[i] ? " on" : "")} disabled={busy} onClick={() => toggle(i)} title={use[i] ? "Charted: click to leave it out" : "Left out: click to chart it"}>
                  <img src={q.url} alt="" />
                  <span className="small">{use[i] ? "✓ Chart" : "Leave out"}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {!forHeadcover && !batch && <div className="lines" style={{ margin: "12px 0 6px" }}>
          {[["belt", "Belt"], ["key-fob", "Key fob"]].map(([k, l]) => (
            <button key={k} className={product === k ? "on" : ""} disabled={busy} onClick={() => { setProduct(k); setTall(""); setDrafts(null); }}>{l}</button>
          ))}
        </div>}
        <div className="row" style={{ gap: 8, alignItems: "center", margin: "10px 0 6px", flexWrap: "wrap" }}>
          <span className="small">Squares tall</span>
          <input type="number" min={6} max={LIMIT} step={1} value={tall} placeholder={String(autoTall)} disabled={busy}
            style={{ width: 70 }} onChange={(e) => { setTall(e.target.value); setDrafts(null); }}
            onBlur={() => { if (tall) setTall(String(tallN)); }} />
          <span className="small">{tall ? `About ${wideN} wide.` : `Auto: ${autoTall} tall, ${wideN} wide, as before.`} Up to {LIMIT} tall.</span>
          {tall && <button className="ghost" disabled={busy} onClick={() => { setTall(""); setDrafts(null); }}>Back to auto</button>}
        </div>
        {!forHeadcover && <div className="lines" style={{ margin: "6px 0 12px", flexWrap: "wrap" }}>
          <span className="small" style={{ marginRight: 6 }}>{batch ? "Preview on" : "Background"}</span>
          {BACKGROUNDS.map((b) => (
            <button key={b.code} className={"npai-chip" + (bg.code === b.code ? " on" : "")} title={`DMC ${b.code} ${b.name}`}
              style={{ background: b.hex }} onClick={() => setBg(b)} />
          ))}
        </div>}
        {drafts && (
          <div className="npai-drafts">
            {drafts.options.map((o, i) => <Draft key={i} opt={o} bg={forHeadcover ? { hex: "#E9E6E0" } : bg} onPick={() => pick(o)} />)}
          </div>
        )}
        {batch && batch.belt && (() => {   // the key fob step: the logo just made for the belts, as it is
          const o = batch.belt, fits = o.cols <= SIZES["key-fob"].cols && o.rows <= SIZES["key-fob"].rows;
          return (
            <div className="row" style={{ gap: 10, alignItems: "center", margin: "10px 0", flexWrap: "wrap" }}>
              <div style={{ width: 110 }}><Draft opt={o} bg={bg} onPick={() => fits && onBatch(o, true)} /></div>
              <button className="primary" disabled={!fits || busy} onClick={() => onBatch(o, true)}>Use the belt logo</button>
              <span className="small">{fits ? `The same logo, ${o.rows} tall and ${o.cols} wide.` : `The belt logo is ${o.cols} wide; a key fob takes ${SIZES["key-fob"].cols} at most, so make a key fob logo here.`}</span>
            </div>
          );
        })()}
        {err && <div className="small" style={{ color: "#b91c1c", margin: "8px 0" }}>{err}</div>}
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <button className="primary" disabled={busy || reading} onClick={make}>{busy ? "Charting… (about 20 seconds)" : drafts ? "Make 3 new drafts" : "Make 3 drafts"}</button>
          <button onClick={onClose} disabled={busy}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
