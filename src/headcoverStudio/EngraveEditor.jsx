import React, { useEffect, useMemo, useRef, useState } from "react";
import { AUTO_GAP, gapOf, areasFrom, burnOf, engraveMask, everyOther, isBlob, sameLogo } from "./engrave";

/* Edit engraving (Circle Patch): tap parts of the logo to engrave them or leave them as bare leather, and set the line of bare leather
   kept where colours touch (there by default, so a logo never burns as one solid shape). Works from S.engraveAreas(spec); hands back spec.patch.eng. */

const U = 10000;
const START = { on: null, gap: AUTO_GAP, strokes: [] };

export default function EngraveEditor({ info, eng, leather, burn, count, onSave, onClose }) {
  const { seg, logo, widthIn } = info;
  const [st, setSt] = useState(() => {
    const mine = eng && sameLogo(eng.sig, seg.sig) ? eng : null;
    return mine ? { on: burnOf(seg, mine), gap: gapOf(mine), strokes: mine.strokes || [] } : { ...START, on: burnOf(seg, null) };
  });
  const [past, setPast] = useState([]);
  const [tool, setTool] = useState("tap");
  const [brush, setBrush] = useState(3);
  const [all, setAll] = useState(true);
  const [live, setLive] = useState(null);   // the brush stroke being painted
  const [hover, setHover] = useState(0);
  const view = useRef(null), orig = useRef(null);
  const change = (next) => { setPast((p) => [...p.slice(-40), st]); setSt({ ...st, ...next }); };

  const recipe = useMemo(() => ({ areas: areasFrom(seg, st.on), gap: st.gap, strokes: live ? [...st.strokes, live] : st.strokes }), [seg, st, live]);
  const mask = useMemo(() => engraveMask(seg, recipe, widthIn), [seg, recipe, widthIn]);
  const blob = isBlob(seg, st.on, st.gap);

  useEffect(() => {   // the leather with the engraving on it; the area under the mouse is tinted
    const c = view.current; if (!c) return;
    const W = seg.W, H = seg.H, x = c.getContext("2d"); c.width = W; c.height = H;
    const ink = document.createElement("canvas"); ink.width = W; ink.height = H;
    const q = ink.getContext("2d"); q.drawImage(mask, 0, 0); q.globalCompositeOperation = "source-in"; q.fillStyle = burn; q.fillRect(0, 0, W, H);
    x.fillStyle = leather; x.fillRect(0, 0, W, H); x.drawImage(ink, 0, 0);
    // bare areas keep a faint edge, so there is something to tap
    const im = x.getImageData(0, 0, W, H), d = im.data, { lab } = seg;
    for (let y = 0; y < H - 1; y++) for (let xx = 0; xx < W - 1; xx++) {
      const i = y * W + xx, a = lab[i], p = i * 4;
      if (tool === "tap" && hover && a === hover) { d[p] = (d[p] + 176) / 2; d[p + 1] = (d[p + 1] + 141) / 2; d[p + 2] = (d[p + 2] + 87) / 2; }
      const o = lab[i + 1] !== a ? lab[i + 1] : lab[i + W];
      if (o !== a && !(st.on[a] && st.on[o])) for (let k = 0; k < 3; k++) d[p + k] = d[p + k] * 0.6 + 60;
    }
    x.putImageData(im, 0, 0);
  }, [mask, hover, tool, leather, burn, seg, st.on]);
  useEffect(() => {
    const c = orig.current; if (!c) return;
    const k = Math.min(1, 240 / Math.max(logo.width, logo.height)); c.width = Math.round(logo.width * k); c.height = Math.round(logo.height * k);
    const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(logo, 0, 0, c.width, c.height);
  }, [logo]);

  const at = (e) => { const r = view.current.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  const areaAt = (e) => {
    const [u, v] = at(e), x = Math.floor(u * seg.W), y = Math.floor(v * seg.H);
    if (x < 0 || y < 0 || x >= seg.W || y >= seg.H) return 0;
    return seg.lab[y * seg.W + x];
  };
  const pt = (e) => at(e).map((v) => Math.round(Math.max(0, Math.min(1, v)) * U));
  const down = (e) => {
    if (e.button > 0) return;
    if (tool === "tap") { const a = areaAt(e); if (a) { const on = [...st.on]; on[a] = !on[a]; change({ on }); } return; }
    e.preventDefault(); if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId);
    setLive([tool === "burn" ? 1 : 0, Math.round((brush / 200) * U), ...pt(e)]);
  };
  const move = (e) => {
    if (tool === "tap") { if (e.pointerType === "mouse") { const a = areaAt(e); if (a !== hover) setHover(a); } return; }
    if (!live) return;
    const [x, y] = pt(e), n = live.length; if (Math.hypot(x - live[n - 2], y - live[n - 1]) > Math.max(20, live[1] * 0.35)) setLive([...live, x, y]);
  };
  const up = () => { if (live) { change({ strokes: [...st.strokes, live] }); setLive(null); } };

  const colour = (i) => { const ids = seg.areas.filter((a) => a.colour === i), n = ids.filter((a) => st.on[a.id]).length; return { ids, state: !n ? "bare" : n === ids.length ? "engraved" : "some" }; };
  const setColour = (i) => { const { ids, state } = colour(i), on = [...st.on]; ids.forEach((a) => { on[a.id] = state !== "engraved"; }); change({ on }); };
  const alternate = everyOther(seg);
  const save = () => {
    const e = { v: 1, sig: seg.sig, areas: areasFrom(seg, st.on), gap: st.gap, gapSet: true, strokes: st.strokes };
    onSave(e.areas.length || e.strokes.length || e.gap !== AUTO_GAP ? e : undefined, all && count > 1);
  };

  return (
    <div className="modal">
      <div className="box logoedit engedit">
        <h3>Edit engraving</h3>
        <div className="small">{tool === "tap" ? "Tap any part of the logo to engrave it or leave it as bare leather." : tool === "bare" ? "Paint over anything that shouldn't be engraved." : "Paint in anything that should be engraved."}</div>
        <div className="engwrap">
          <div className="engview" style={{ background: leather }}>
            <canvas ref={view} data-test="engview" className={tool === "tap" ? "tap" : "paint"} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setHover(0)} />
          </div>
          <div className="engside">
            <canvas ref={orig} />
            <div className="small">Their logo</div>
          </div>
        </div>
        {blob && <div className="small engwarn">Colors that touch are both engraved, so they'll burn as one shape. Try Every other, or add a line between areas.</div>}
        <div className="row logotools">
          <button onClick={() => change({ on: alternate })} title="Engraved, bare, engraved… counting in from the outside">Every other</button>
          <button onClick={() => change({ on: seg.areas.map((a) => (a.outside ? false : a.clear ? st.on[a.id] : !st.on[a.id])) })} title="Swap what is engraved and what is bare">Flip</button>
          <button disabled={!past.length} onClick={() => { setSt(past[past.length - 1]); setPast(past.slice(0, -1)); }}>Undo</button>
          <button onClick={() => change({ on: burnOf(seg, null), gap: AUTO_GAP, strokes: [] })}>Start over</button>
        </div>
        {seg.colours.length > 1 && (
          <div className="row engcols"><label>By color</label>
            {seg.colours.map((c) => { const s = colour(c.i).state; return (
              <button key={c.i} className={s === "engraved" ? "on" : ""} onClick={() => setColour(c.i)} title={s === "engraved" ? "Tap to leave this color bare" : "Tap to engrave this color"}>
                <span className="dot" style={{ background: c.hex }} />{s === "engraved" ? "Engraved" : s === "bare" ? "Bare" : "Some"}</button>); })}
          </div>
        )}
        <div className="row"><label>Line between areas</label>
          <input type="range" min="0" max="0.04" step="0.005" value={st.gap} onChange={(e) => change({ gap: +e.target.value })} /><b className="small">{st.gap ? `${st.gap.toFixed(3)}"` : "none"}</b></div>
        <div className="row logotools"><label>Tool</label>
          {[["tap", "Tap areas"], ["bare", "Eraser"], ["burn", "Engrave brush"]].map(([k, n]) => <button key={k} className={tool === k ? "on" : ""} onClick={() => { setTool(k); setHover(0); }}>{n}</button>)}
          {tool !== "tap" && <><span className="small">Size</span><input type="range" min="1" max="16" step="0.5" value={brush} onChange={(e) => setBrush(+e.target.value)} /></>}
        </div>
        {count > 1 && <label className="small engall"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Use on all {count} circle patches with this logo</label>}
        <div className="lebtns"><span style={{ flex: 1 }} />
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={save}>Save engraving</button>
        </div>
      </div>
    </div>
  );
}
