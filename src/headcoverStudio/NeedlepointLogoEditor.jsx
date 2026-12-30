import React, { useEffect, useMemo, useRef, useState } from "react";
import { useMyDmcChart, saveDmcThreads, dmcKey } from "./NumberThreads";

/* Headcover needlepoint logo: the logo stitched on its own (no background), 38 stitches wide (2" at about 19 stitches
   an inch), as tall as the logo needs. Touch up the AI draft here, then "Use on headcovers" puts it on every cover in
   the session as the logo, drawn as stitches; "Stitch chart" is the vendor's grid with the DMC threads. */

export const NP_HC_COLS = 38;
const MAX_ROWS = 90;

/** Centre a grid in a 38-wide canvas (narrower drafts and library logos get empty columns either side). */
export function toHeadcoverGrid(cells, palette) {
  const w = cells[0].length;
  if (w > NP_HC_COLS) return { cells: cells.map((r) => r.slice(0, NP_HC_COLS)), palette };
  const left = Math.floor((NP_HC_COLS - w) / 2);
  return { cells: cells.map((r) => [...Array(left).fill(-1), ...r, ...Array(NP_HC_COLS - w - left).fill(-1)]), palette };
}

function hexRgb(h) { const n = parseInt(String(h).replace("#", ""), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
const shade = (rgb, k) => `rgb(${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v * k)))).join(",")})`;

/** The logo drawn as tent stitches on a transparent ground (what goes on the headcover proofs). */
export function stitchedPng(cells, palette, px = 18) {
  const rows = cells.length, cols = cells[0].length;
  const c = document.createElement("canvas"); c.width = cols * px; c.height = rows * px;
  const x = c.getContext("2d");
  cells.forEach((row, ry) => row.forEach((v, rx) => {
    if (v < 0 || !palette[v]) return;
    const rgb = hexRgb(palette[v].hex), X = rx * px, Y = ry * px;
    x.fillStyle = shade(rgb, 0.78); x.fillRect(X, Y, px, px);
    // one slanted yarn stitch: lighter in the middle, darker at the ends
    const g = x.createLinearGradient(X, Y + px, X + px, Y);
    g.addColorStop(0, shade(rgb, 0.82)); g.addColorStop(0.5, shade(rgb, 1.12)); g.addColorStop(1, shade(rgb, 0.82));
    x.save(); x.beginPath(); x.moveTo(X - px * 0.15, Y + px * 0.85); x.lineTo(X + px * 0.15, Y + px * 1.15);
    x.lineTo(X + px * 1.15, Y + px * 0.15); x.lineTo(X + px * 0.85, Y - px * 0.15); x.closePath();
    x.clip(); x.fillStyle = g; x.fillRect(X - px, Y - px, px * 3, px * 3); x.restore();
  }));
  return c;
}

/** The vendor chart: every stitch with its thread's symbol, a bold line every 10, and the DMC key underneath. */
export function chartPng(cells, palette, title) {
  const rows = cells.length, cols = cells[0].length, px = 22, top = 60, left = 30;
  const used = [...new Set(cells.flat().filter((v) => v >= 0))].sort((a, b) => a - b);
  const SYM = "●■▲◆★✚✖▼◀▶○□△◇☆";
  const keyH = 40 + used.length * 26;
  const c = document.createElement("canvas"); c.width = left * 2 + cols * px; c.height = top + rows * px + 30 + keyH;
  const x = c.getContext("2d");
  x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = "#111"; x.font = "bold 18px sans-serif"; x.fillText(title, left, 28);
  x.font = "12px sans-serif"; x.fillText(`${cols} × ${rows} stitches · 2" wide · needlepoint logo, no background`, left, 46);
  cells.forEach((row, ry) => row.forEach((v, rx) => {
    const X = left + rx * px, Y = top + ry * px;
    if (v >= 0 && palette[v]) {
      x.fillStyle = palette[v].hex; x.fillRect(X, Y, px, px);
      const rgb = hexRgb(palette[v].hex), lum = 0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2];
      x.fillStyle = lum > 140 ? "#000" : "#fff"; x.font = "13px sans-serif"; x.textAlign = "center"; x.textBaseline = "middle";
      x.fillText(SYM[used.indexOf(v) % SYM.length], X + px / 2, Y + px / 2 + 1);
    }
  }));
  x.textAlign = "left"; x.textBaseline = "alphabetic";
  for (let i = 0; i <= cols; i++) { x.strokeStyle = i % 10 === 0 ? "#000" : "#bbb"; x.lineWidth = i % 10 === 0 ? 1.6 : 0.6; x.beginPath(); x.moveTo(left + i * px, top); x.lineTo(left + i * px, top + rows * px); x.stroke(); }
  for (let j = 0; j <= rows; j++) { x.strokeStyle = j % 10 === 0 ? "#000" : "#bbb"; x.lineWidth = j % 10 === 0 ? 1.6 : 0.6; x.beginPath(); x.moveTo(left, top + j * px); x.lineTo(left + cols * px, top + j * px); x.stroke(); }
  let y = top + rows * px + 40;
  x.fillStyle = "#111"; x.font = "bold 14px sans-serif"; x.fillText("Threads (DMC)", left, y); y += 10;
  used.forEach((v, i) => {
    const p = palette[v], n = cells.flat().filter((q) => q === v).length;
    x.fillStyle = p.hex; x.fillRect(left, y + 6, 18, 18); x.strokeStyle = "#999"; x.strokeRect(left, y + 6, 18, 18);
    x.fillStyle = "#111"; x.font = "13px sans-serif";
    x.fillText(`${SYM[i % SYM.length]}  DMC ${p.code} ${p.name}  ·  ${n} stitches`, left + 28, y + 20); y += 26;
  });
  return c;
}

export default function NeedlepointLogoEditor({ apiRoot, start, title, onUse, onClose, heading, sizeNote, useLabel, extra }) {
  const [cells, setCells] = useState(() => start.cells.map((r) => [...r]));
  const [palette, setPalette] = useState(() => start.palette.map((p) => ({ ...p })));
  const [cur, setCur] = useState(0);
  const [tool, setTool] = useState("paint");   // paint | erase | fill | pick
  const [hist, setHist] = useState([]); const [redo, setRedo] = useState([]);
  const [chart, setChart] = useMyDmcChart(apiRoot); const dmc = chart ? chart.threads : null;   // only the threads on the shop's own chart
  const [pickOpen, setPickOpen] = useState(false); const [q, setQ] = useState("");
  const [newHex, setNewHex] = useState("#808080"); const [saving, setSaving] = useState(false);
  const cv = useRef(null), drawing = useRef(false), stroke = useRef(null);
  const rows = cells.length, cols = cells[0].length;
  const cell = Math.max(6, Math.min(18, Math.floor(Math.min(640 / cols, 520 / rows))));

  useEffect(() => {
    const c = cv.current; if (!c) return;
    c.width = cols * cell; c.height = rows * cell;
    const x = c.getContext("2d");
    for (let ry = 0; ry < rows; ry++) for (let rx = 0; rx < cols; rx++) {
      const v = cells[ry][rx];
      x.fillStyle = v >= 0 && palette[v] ? palette[v].hex : ((rx + ry) % 2 ? "#eeeeee" : "#f8f8f8");
      x.fillRect(rx * cell, ry * cell, cell, cell);
    }
    x.strokeStyle = "rgba(0,0,0,.12)"; x.lineWidth = 1;
    for (let i = 0; i <= cols; i++) { x.strokeStyle = i % 10 === 0 ? "rgba(0,0,0,.45)" : "rgba(0,0,0,.12)"; x.beginPath(); x.moveTo(i * cell + 0.5, 0); x.lineTo(i * cell + 0.5, rows * cell); x.stroke(); }
    for (let j = 0; j <= rows; j++) { x.strokeStyle = j % 10 === 0 ? "rgba(0,0,0,.45)" : "rgba(0,0,0,.12)"; x.beginPath(); x.moveTo(0, j * cell + 0.5); x.lineTo(cols * cell, j * cell + 0.5); x.stroke(); }
  }, [cells, palette, cell, rows, cols]);

  const snap = () => { setHist((h) => [...h.slice(-60), { cells: cells.map((r) => [...r]), palette }]); setRedo([]); };
  const at = (e) => {
    const r = cv.current.getBoundingClientRect();
    const k = cv.current.width / r.width;
    return [Math.floor(((e.clientX - r.left) * k) / cell), Math.floor(((e.clientY - r.top) * k) / cell)];
  };
  const apply = (rx, ry, first) => {
    if (rx < 0 || ry < 0 || rx >= cols || ry >= rows) return;
    if (tool === "pick") { const v = cells[ry][rx]; if (v >= 0) { setCur(v); setTool("paint"); } return; }
    if (tool === "fill") {
      if (!first) return;
      const from = cells[ry][rx], to = cur; if (from === to) return;
      snap();
      const n = cells.map((r) => [...r]), st = [[rx, ry]];
      while (st.length) { const [a, b] = st.pop(); if (a < 0 || b < 0 || a >= cols || b >= rows || n[b][a] !== from) continue; n[b][a] = to; st.push([a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]); }
      setCells(n); return;
    }
    const v = tool === "erase" ? -1 : cur;
    if (cells[ry][rx] === v) return;
    if (first) snap();
    setCells((p) => { const n = p.map((r) => [...r]); n[ry][rx] = v; return n; });
  };
  const down = (e) => { e.preventDefault(); drawing.current = true; stroke.current = null; const [a, b] = at(e); stroke.current = `${a},${b}`; apply(a, b, true); };
  const move = (e) => { if (!drawing.current || tool === "fill" || tool === "pick") return; const [a, b] = at(e); const k = `${a},${b}`; if (k !== stroke.current) { stroke.current = k; apply(a, b, false); } };
  const up = () => { drawing.current = false; };
  const undo = () => { if (!hist.length) return; const h = hist[hist.length - 1]; setRedo((r) => [...r, { cells, palette }]); setHist(hist.slice(0, -1)); setCells(h.cells); setPalette(h.palette); };
  const redoIt = () => { if (!redo.length) return; const h = redo[redo.length - 1]; setHist((x) => [...x, { cells, palette }]); setRedo(redo.slice(0, -1)); setCells(h.cells); setPalette(h.palette); };
  const addRow = (where) => { if (rows >= MAX_ROWS) return; snap(); const blank = Array(cols).fill(-1); setCells(where === "top" ? [blank, ...cells] : [...cells, blank]); };
  const dropRow = (where) => { if (rows <= 4) return; snap(); setCells(where === "top" ? cells.slice(1) : cells.slice(0, -1)); };
  const addThread = (t) => {
    const i = palette.findIndex((p) => String(p.code) === String(t.code));
    if (i >= 0) { setCur(i); } else { snap(); setPalette([...palette, { code: t.code, name: t.name, hex: t.hex }]); setCur(palette.length); }
    setTool("paint"); setPickOpen(false); setQ("");
  };
  const swapThread = (t) => {   // change the current thread everywhere it's used
    snap(); setPalette(palette.map((p, i) => (i === cur ? { code: t.code, name: t.name, hex: t.hex } : p))); setPickOpen(false); setQ("");
  };
  /* how a DMC number looks on screen (BLANC showing grey, say): changed here for every stitch of that thread, and on
     the shop's DMC chart, so it shows right everywhere from now on */
  const hexTimer = useRef(null);
  const [hexSaved, setHexSaved] = useState("");
  const setThreadHex = (hex) => {
    const p = palette[cur]; if (!p) return;
    const code = dmcKey(p.code);
    setPalette((pl) => pl.map((q) => (dmcKey(q.code) === code ? { ...q, hex } : q)));
    setHexSaved("");
    clearTimeout(hexTimer.current);
    hexTimer.current = setTimeout(async () => {
      try {
        const threads = await saveDmcThreads(apiRoot, [{ code: p.code, name: p.name, hex }]);
        setChart((c) => (c ? { ...c, threads } : c)); setHexSaved(`DMC ${p.code} saved on your chart`);
      } catch { setHexSaved("That color didn't save to your chart. Try again."); }
    }, 900);
  };
  useEffect(() => () => clearTimeout(hexTimer.current), []);
  const counts = useMemo(() => { const m = {}; cells.flat().forEach((v) => { if (v >= 0) m[v] = (m[v] || 0) + 1; }); return m; }, [cells]);
  const found = useMemo(() => {
    const t = q.trim().toLowerCase(); if (!dmc) return [];
    return dmc.filter((d) => !t || String(d.code).toLowerCase().startsWith(t) || d.name.toLowerCase().includes(t)).slice(0, 120);
  }, [dmc, q]);
  // a DMC number typed that isn't on the chart yet: give it a color here and it's added to the chart
  const newCode = useMemo(() => {
    const k = dmcKey(q); if (!k || !chart || !chart.names[k]) return null;
    return chart.threads.some((t) => dmcKey(t.code) === k) ? null : { code: k, name: chart.names[k] };
  }, [q, chart]);
  const addNew = async () => {
    if (!newCode) return; setSaving(true);
    try {
      const threads = await saveDmcThreads(apiRoot, [{ code: newCode.code, name: newCode.name, hex: newHex }]);
      setChart((c) => ({ ...c, threads }));
      const t = { code: newCode.code, name: newCode.name, hex: newHex.toUpperCase() };
      if (pickOpen === "swap") swapThread(t); else addThread(t);
    } catch (e) { /* stays open to try again */ } finally { setSaving(false); }
  };

  const download = () => {
    const c = chartPng(cells, palette, title || "Needlepoint logo");
    c.toBlob((b) => { const u = URL.createObjectURL(b), a = document.createElement("a"); a.href = u; a.download = `${(title || "Needlepoint logo").replace(/[\\/:*?"<>|]+/g, " ")} stitch chart.png`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 30000); });
  };

  return (
    <div className="modal">
      <div className="box nplogo">
        <div className="row" style={{ alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0 }}>{heading || "Headcover needlepoint logo"}</h3>
          <span className="small">{cols} × {rows} stitches{sizeNote === undefined ? ` · 2" wide` : sizeNote}</span>
          <div style={{ flex: 1 }} />
          <button onClick={onClose}>Cancel</button>
        </div>
        <div className="nplogo-tools">
          {[["paint", "Paint"], ["erase", "Erase"], ["fill", "Fill"], ["pick", "Pick color"]].map(([k, l]) => (
            <button key={k} className={tool === k ? "on" : ""} onClick={() => setTool(k)}>{l}</button>
          ))}
          <span className="sep" />
          <button disabled={!hist.length} onClick={undo}>Undo</button>
          <button disabled={!redo.length} onClick={redoIt}>Redo</button>
          <span className="sep" />
          <button onClick={() => addRow("top")} title="Add a row at the top">+ Row top</button>
          <button onClick={() => dropRow("top")} title="Remove the top row">− Row top</button>
          <button onClick={() => addRow("bottom")} title="Add a row at the bottom">+ Row bottom</button>
          <button onClick={() => dropRow("bottom")} title="Remove the bottom row">− Row bottom</button>
        </div>
        <div className="nplogo-main">
          <div className="nplogo-canvas">
            <canvas ref={cv} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}
              style={{ cursor: tool === "pick" ? "copy" : "crosshair", touchAction: "none" }} />
          </div>
          <div className="nplogo-side">
            <div className="small" style={{ fontWeight: 700, marginBottom: 6 }}>Threads</div>
            {palette.map((p, i) => (
              <button key={i} className={"nplogo-thread" + (i === cur ? " on" : "")} onClick={() => { setCur(i); if (tool === "erase" || tool === "pick") setTool("paint"); }}>
                <span className="sw" style={{ background: p.hex }} />
                <span>DMC {p.code}<br /><span className="small">{p.name} · {counts[i] || 0}</span></span>
              </button>
            ))}
            <button className="ghost" style={{ width: "100%", marginTop: 6 }} onClick={() => setPickOpen(pickOpen ? false : "add")}>+ Add a DMC thread</button>
            <button className="ghost" style={{ width: "100%", marginTop: 6 }} onClick={() => setPickOpen(pickOpen ? false : "swap")}>Change this thread…</button>
            {palette[cur] && (
              <label className="ghost nplogo-hex" style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", marginTop: 6, cursor: "pointer" }}
                title="How this DMC number looks on screen. Changes it on your DMC chart too.">
                <span className="sw" style={{ background: palette[cur].hex, width: 22, height: 22, border: "1px solid #999", borderRadius: 4, flex: "none" }} />
                <span className="small">Fix the color of DMC {palette[cur].code}</span>
                <input type="color" value={String(palette[cur].hex).toLowerCase().slice(0, 7)} onChange={(e) => setThreadHex(e.target.value.toUpperCase())}
                  style={{ width: 0, height: 0, opacity: 0, border: 0, padding: 0 }} />
              </label>
            )}
            {hexSaved && <div className="small" style={{ marginTop: 4 }}>{hexSaved}</div>}
            {pickOpen && (
              <div className="nplogo-pick">
                <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="DMC number or color name" />
                <div className="nplogo-pick-list">
                  {!dmc && <div className="small">Loading threads…</div>}
                  {dmc && !found.length && !newCode && <div className="small" style={{ gridColumn: "1 / -1" }}>{dmc.length ? "No thread on your chart matches. Type a DMC number to add it." : "Your DMC chart is empty. Type a DMC number to add it, or number the colors of a needlepoint logo."}</div>}
                  {found.map((t) => (
                    <button key={t.code} title={`DMC ${t.code} ${t.name}`} onClick={() => (pickOpen === "swap" ? swapThread(t) : addThread(t))}>
                      <span className="sw" style={{ background: t.hex }} /><span className="small">{t.code}</span>
                    </button>
                  ))}
                </div>
                {newCode && (
                  <div className="nplogo-new">
                    <label className="npnum-sw" style={{ background: newHex, width: 28, height: 28 }} title="Pick the color that matches the thread">
                      <input type="color" value={newHex} onChange={(e) => setNewHex(e.target.value)} />
                    </label>
                    <button disabled={saving} onClick={addNew}>{saving ? "Saving…" : `Add DMC ${newCode.code} ${newCode.name} to your chart`}</button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          <button className="primary" onClick={() => onUse({ cells, palette })}>{useLabel || "Use on headcovers"}</button>
          {extra}
          <button onClick={download}>Stitch chart</button>
        </div>
      </div>
    </div>
  );
}
