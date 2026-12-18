import React, { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";

/* Number the threads: after an AI needlepoint draft is picked, every color in it gets its DMC number typed in.
   A number already on the shop's own DMC chart switches the color to the chart's color; a new number saves the
   color on screen as that thread's color, so the chart builds itself as logos are made. The swatch can be
   clicked to nudge the shade until it matches the real thread. */

export const dmcKey = (c) => {
  const s = String(c || "").trim().replace(/^dmc\s*/i, "").trim();
  if (/^ecru$/i.test(s)) return "Ecru";
  if (/^(blanc|white)$/i.test(s)) return "BLANC";
  return s.toUpperCase();
};

/** The shop's DMC chart from the server: { threads: [{code,name,hex,checked}], names: {CODE: name} }.
    checked = Justin compared that swatch with his real thread and approved it: shown with an asterisk. */
export const dmcStar = (t) => (t && t.checked ? " *" : "");
export function useMyDmcChart(apiRoot) {
  const [chart, setChart] = useState(null);
  useEffect(() => {
    let live = true;
    axios.get(`${apiRoot}/needlepoint/dmc`, { withCredentials: true })
      .then((r) => live && setChart({ threads: r.data.threads || [], names: r.data.names || {} }))
      .catch(() => live && setChart({ threads: [], names: {} }));
    return () => { live = false; };
  }, [apiRoot]);
  return [chart, setChart];
}

export async function saveDmcThreads(apiRoot, threads) {
  const r = await axios.post(`${apiRoot}/needlepoint/dmc`, { threads }, { withCredentials: true });
  return r.data.threads || [];
}

function Preview({ opt, hexes, bg }) {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const cell = Math.max(4, Math.floor(Math.min(320 / (opt.cols + 2), 260 / (opt.rows + 2))));
    c.width = (opt.cols + 2) * cell; c.height = (opt.rows + 2) * cell;
    const x = c.getContext("2d");
    x.fillStyle = bg; x.fillRect(0, 0, c.width, c.height);
    opt.cells.forEach((row, ry) => row.forEach((v, rx) => {
      if (v < 0) return;
      x.fillStyle = hexes[v]; x.fillRect((rx + 1) * cell, (ry + 1) * cell, cell - 1, cell - 1);
    }));
  }, [opt, hexes, bg]);
  return <canvas ref={ref} style={{ maxWidth: "100%", imageRendering: "pixelated", display: "block", borderRadius: 8 }} />;
}

export default function NumberThreads({ apiRoot, opt, bg, chart, setChart, onBack, onDone }) {
  const onChart = useMemo(() => {
    const m = {}; (chart ? chart.threads : []).forEach((t) => { m[dmcKey(t.code)] = t; }); return m;
  }, [chart]);
  const [rows, setRows] = useState(() => opt.palette.map((p) => ({ code: p.code || "", hex: p.hex, own: p.hex, nudged: false })));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const counts = useMemo(() => { const m = {}; opt.cells.flat().forEach((v) => { if (v >= 0) m[v] = (m[v] || 0) + 1; }); return m; }, [opt]);

  // what each row will be: its number, name, color, and whether it's already on the chart
  const info = rows.map((r) => {
    const k = dmcKey(r.code), t = onChart[k];
    const name = (t && t.name) || (chart && chart.names[k]) || "";
    const hex = t && !r.nudged ? t.hex : r.hex;
    return { key: k, name, hex, known: !!t, checked: !!(t && t.checked && !r.nudged), isDmc: !k || !!(t || (chart && chart.names[k])) };
  });
  const setRow = (i, ch) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...ch } : r)));
  const typed = (i, v) => {
    const t = onChart[dmcKey(v)];
    // a number on the chart shows in the chart's color; a new one keeps the draft's color for saving
    setRow(i, { code: v, nudged: false, hex: t ? t.hex : rows[i].own });
  };
  const ready = info.every((x) => x.key);

  const done = async () => {
    setErr(""); setBusy(true);
    try {
      // one thread per number: two colors given the same number become one
      const palette = [], idx = {}, map = info.map((x) => {
        if (idx[x.key] == null) { idx[x.key] = palette.length; palette.push({ code: x.key, name: x.name, hex: x.hex }); }
        return idx[x.key];
      });
      const toSave = palette.filter((p) => {
        const t = onChart[p.code]; return !t || t.hex.toUpperCase() !== p.hex.toUpperCase() || (!t.name && p.name);
      });
      if (toSave.length) {
        const threads = await saveDmcThreads(apiRoot, toSave);
        if (setChart) setChart((c) => ({ ...(c || { names: {} }), threads }));
      }
      const cells = opt.cells.map((row) => row.map((v) => (v < 0 ? -1 : map[v])));
      onDone({ ...opt, cells, palette });
    } catch (e) {
      setErr((e.response && e.response.data && e.response.data.error) || "The numbers couldn't be saved to your DMC chart. Try again.");
    } finally { setBusy(false); }
  };

  return (
    <div className="npnum">
      <div className="small" style={{ marginBottom: 10 }}>Type the DMC number for each color. A number that's already on your chart uses your color for it.
        A new number saves this color as that thread on your chart. Click a swatch to adjust its shade to match the real thread.</div>
      <div className="npnum-main">
        <div className="npnum-preview"><Preview opt={opt} hexes={info.map((x) => x.hex)} bg={bg} /></div>
        <div className="npnum-list">
          {rows.map((r, i) => {
            const x = info[i];
            return (
              <div key={i} className="npnum-row">
                <label className="npnum-sw" style={{ background: x.hex }} title="Adjust this shade to match the thread">
                  <input type="color" value={x.hex.length === 7 ? x.hex.toLowerCase() : "#000000"}
                    onChange={(e) => setRow(i, { hex: e.target.value.toUpperCase(), nudged: true })} />
                </label>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ gap: 6, alignItems: "center" }}>
                    <span className="small" style={{ fontWeight: 700 }}>DMC</span>
                    <input className="npnum-code" value={r.code} autoFocus={i === rows.findIndex((q) => !q.code)}
                      placeholder="number" onChange={(e) => typed(i, e.target.value)} />
                  </div>
                  <div className="small npnum-note">
                    {!x.key ? `${counts[i] || 0} stitches · needs a number`
                      : !x.isDmc ? `${x.key} isn't a DMC number I know. It will still be saved.`
                      : x.known ? `${x.checked ? "* " : ""}${x.name || "On your chart"} · on your chart${x.checked ? " · checked against your thread" : ""}${r.nudged ? " (new shade will be saved)" : ""}`
                      : `${x.name ? x.name + " · " : ""}new: this color will be saved as DMC ${x.key}`}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {err && <div className="small" style={{ color: "#b91c1c", margin: "8px 0" }}>{err}</div>}
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button className="primary" disabled={!ready || busy || !chart} onClick={done}>
          {busy ? "Saving…" : ready ? "Save numbers and use this draft" : `Number every color (${info.filter((x) => !x.key).length} left)`}
        </button>
        <button onClick={onBack} disabled={busy}>Back to the drafts</button>
      </div>
    </div>
  );
}
