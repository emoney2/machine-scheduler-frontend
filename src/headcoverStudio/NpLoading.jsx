import React, { useMemo } from "react";
import { NP_GAP } from "./npAuto";

/* The screen shown while a batch of belts / key fobs gets going, until its first design is on screen: the logo just
   charted runs along a strip of canvas, with the step it's on. Only transform is animated, so it keeps moving while
   the designs are being drawn. */
const STEPS = ["Opening the Needlepoint Studio", "Stitching the first design", "Putting it on screen"];
const GAP = NP_GAP, PAD = 4;   // stitches between logos, and above and below them

function stripOf(logos) {
  const ok = (logos || []).filter((o) => o && o.cells && o.cells.length);
  if (!ok.length) return null;
  const wide = (o) => Math.max(...o.cells.map((r) => r.length));
  const H = Math.max(...ok.map((o) => o.cells.length)) + PAD * 2, W = ok.reduce((n, o) => n + wide(o) + GAP, 0), px = 6;
  const c = document.createElement("canvas"); c.width = W * px; c.height = H * px;
  const g = c.getContext("2d"); let x = GAP / 2;
  ok.forEach((o) => {
    const y = Math.floor((H - o.cells.length) / 2);
    o.cells.forEach((r, ry) => r.forEach((v, rx) => {
      if (v >= 0 && o.palette[v]) { g.fillStyle = o.palette[v].hex; g.fillRect((x + rx) * px, (y + ry) * px, px - 0.5, px - 0.5); }
    }));
    x += wide(o) + GAP;
  });
  const high = Math.round(Math.max(56, Math.min(130, window.innerHeight * 0.24)));   // short on a phone held sideways
  return { url: c.toDataURL("image/png"), high, wide: Math.round((W / H) * high) };
}

export default function NpLoading({ what, logos, step, onHide, hideLabel }) {
  const strip = useMemo(() => stripOf(logos), [logos]);
  return (
    <div className="npload" role="status" aria-live="polite">
      {strip && (
        <div className="npload-strip" style={{ height: strip.high }} aria-hidden="true">
          <div style={{ backgroundImage: `url(${strip.url})`, backgroundSize: `${strip.wide}px ${strip.high}px`, right: -strip.wide,
            "--tile": `${-strip.wide}px`, animationDuration: `${Math.max(4, strip.wide / 45)}s` }} />
        </div>
      )}
      <div className="npload-title">Making your {what}</div>
      <div className="npload-step">{STEPS[step] || STEPS[0]}…</div>
      <div className="npload-bar" aria-hidden="true">{STEPS.map((s, i) => <i key={s} className={i < step ? "done" : i === step ? "now" : ""} />)}</div>
      <div className="small">The first one opens as soon as it's ready. The rest come in behind it.</div>
      <button onClick={onHide}>{hideLabel}</button>
    </div>
  );
}
