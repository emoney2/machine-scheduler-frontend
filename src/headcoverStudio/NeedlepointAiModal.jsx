import React, { useEffect, useRef, useState } from "react";
import axios from "axios";

/* Logo to needlepoint: the AI charts the logo on a blank stitch grid (3 drafts, about a penny each), the server
   snaps every square to the grid and to DMC threads, and the draft picked here opens in the Needlepoint Studio
   as a logo layer on a new belt or key fob, ready to touch up. */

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
const GAP = 12;
const uid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);

/** A Needlepoint Studio file (.jrneedlepoint.json) holding a new belt or key fob with the draft as its logo layer. */
export function npAiPackage(opt, product, bg, club) {
  const sz = SIZES[product] || SIZES.belt, belt = product !== "key-fob";
  const dmc = (c) => ({ id: uid(), code: c.code, name: c.name, hex: c.hex, provenance: "DMC floss chart", resolved: true });
  const palette = [dmc(bg), ...opt.palette.map(dmc)];
  const src = opt.cells.map((row) => row.map((v) => (v < 0 ? -1 : v + 1)));
  const x = belt ? GAP : Math.max(0, Math.floor((sz.cols - opt.cols) / 2));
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
      preview: { productType: belt ? "belt" : "key-fob" },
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
      logo: { name, sourceCells: opt.cells.map((r) => [...r]), x: belt ? GAP : 0, y: 0, height: opt.rows, mirror: false, rotation: 0,
        borderEnabled: false, borderColor: 0, borderWidth: 1 },
      repeatAcrossBelt: false, repeatGap: GAP }],
  };
}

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
    <button className="npai-draft" onClick={onPick} title="Open this draft in the Needlepoint Studio">
      <canvas ref={ref} style={{ maxWidth: "100%", imageRendering: "pixelated", display: "block" }} />
      <span className="small">{opt.palette.map((p) => p.code).join(" · ")}</span>
    </button>
  );
}

export default function NeedlepointAiModal({ apiRoot, logoCanvas, club, onOpen, onLayer, onHeadcover, onClose }) {
  const forHeadcover = !!onHeadcover;   // a needlepoint logo for headcovers: 38 stitches wide, no background
  const asLayer = !!onLayer;   // opened from inside the Needlepoint Studio: the draft goes into the open design
  const [product, setProduct] = useState(onHeadcover ? "headcover" : "belt");
  const [bg, setBg] = useState(BACKGROUNDS[0]);
  const [file, setFile] = useState(null);            // an uploaded logo; else the session's logo
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [drafts, setDrafts] = useState(null);

  useEffect(() => {
    if (file) { const u = URL.createObjectURL(file); setPreview(u); return () => URL.revokeObjectURL(u); }
    setPreview(logoCanvas ? logoCanvas.toDataURL("image/png") : null);
    return undefined;
  }, [file, logoCanvas]);

  const logoBlob = () => (file ? Promise.resolve(file)
    : new Promise((res) => (logoCanvas ? logoCanvas.toBlob(res, "image/png") : res(null))));

  const make = async () => {
    setErr(""); setDrafts(null);
    const blob = await logoBlob();
    if (!blob) { setErr("Add the club's logo first."); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", blob, file ? file.name : "logo.png");
      fd.append("product", product);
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

  const pick = (opt) => (forHeadcover ? onHeadcover(opt) : asLayer ? onLayer(npAiLayerClip(opt, drafts.product, club)) : onOpen(npAiPackage(opt, drafts.product, bg, club)));

  return (
    <div className="modal">
      <div className="box npai">
        <h3>{forHeadcover ? "Needlepoint logo for headcovers" : "Logo to needlepoint"}</h3>
        <div className="small" style={{ marginBottom: 10 }}>{forHeadcover
          ? "The AI charts the logo three ways, 38 stitches wide (2\"), in DMC threads. Pick one to touch up, then put it on the headcovers."
          : asLayer
          ? "The AI charts the logo three ways on the stitch grid, in DMC threads. Pick one and it's added to the design you have open as a new logo layer."
          : "The AI charts the logo three ways on the stitch grid, in DMC threads. Pick one and it opens in the Needlepoint Studio to touch up."}</div>
        <div className="row" style={{ gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <div className="npai-logo">{preview ? <img src={preview} alt="" /> : <span className="small">No logo yet</span>}</div>
          <div>
            <label className="filebtn">{file || logoCanvas ? "Use a different logo…" : "Add a logo…"}
              <input type="file" accept="image/*" style={{ display: "none" }}
                onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; if (f) { setFile(f); setDrafts(null); } }} />
            </label>
            {file && logoCanvas && <button className="ghost" style={{ marginLeft: 6 }} onClick={() => { setFile(null); setDrafts(null); }}>Use the session's logo</button>}
          </div>
        </div>
        {!forHeadcover && <div className="lines" style={{ margin: "12px 0 6px" }}>
          {[["belt", "Belt"], ["key-fob", "Key fob"]].map(([k, l]) => (
            <button key={k} className={product === k ? "on" : ""} disabled={busy} onClick={() => { setProduct(k); setDrafts(null); }}>{l}</button>
          ))}
        </div>}
        {!forHeadcover && <div className="lines" style={{ margin: "6px 0 12px", flexWrap: "wrap" }}>
          <span className="small" style={{ marginRight: 6 }}>Background</span>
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
        {err && <div className="small" style={{ color: "#b91c1c", margin: "8px 0" }}>{err}</div>}
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <button className="primary" disabled={busy} onClick={make}>{busy ? "Charting… (about 20 seconds)" : drafts ? "Make 3 new drafts" : "Make 3 drafts"}</button>
          <button onClick={onClose} disabled={busy}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
