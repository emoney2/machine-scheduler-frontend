import React, { useMemo, useState } from "react";
import axios from "axios";

/* Belt colors for Design belts: up to 3 threads from the shop's own DMC chart, tapped in order (1 = main color).
   A thread Justin has checked against the real thread shows an asterisk. Big swatches so it works by touch on a
   phone or tablet. Empty = the logo's own colors are used. */

const sortKey = (code) => {
  const m = String(code).match(/^(\d+)/);
  return m ? [0, parseInt(m[1], 10), String(code)] : [1, 0, String(code).toUpperCase()];
};
const byCode = (a, b) => {
  const x = sortKey(a.code), y = sortKey(b.code);
  return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]);
};

export default function NpColorPick({ chart, value, onChange, max = 3, apiRoot, onChart }) {
  const [q, setQ] = useState("");
  const [onlyChecked, setOnlyChecked] = useState(false);
  const threads = useMemo(() => (chart ? [...chart.threads].sort(byCode) : []), [chart]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/^dmc\s*/, "");
    return threads.filter((x) => (!onlyChecked || x.checked)
      && (!t || String(x.code).toLowerCase().startsWith(t) || (x.name || "").toLowerCase().includes(t)));
  }, [threads, q, onlyChecked]);
  const [err, setErr] = useState("");
  // mark a picked thread checked against the real thread (or take it off), saved to the shared chart
  const check = async (t, on) => {
    setErr("");
    const flip = (v) => (x) => (String(x.code) === String(t.code) ? { ...x, checked: v } : x);
    onChange(value.map(flip(on))); if (onChart && chart) onChart({ ...chart, threads: chart.threads.map(flip(on)) });
    try {
      const r = await axios.post(`${apiRoot}/needlepoint/dmc/${encodeURIComponent(t.code)}/checked`, { checked: on }, { withCredentials: true });
      if (onChart && chart) onChart({ ...chart, threads: r.data.threads || chart.threads });
    } catch {
      onChange(value.map(flip(!on))); if (onChart && chart) onChart({ ...chart, threads: chart.threads.map(flip(!on)) });
      setErr("That couldn't be saved. Check your connection and try again.");
    }
  };
  const at = (t) => value.findIndex((v) => String(v.code) === String(t.code));
  const tap = (t) => {
    const i = at(t);
    if (i >= 0) onChange(value.filter((_, j) => j !== i));
    else if (value.length < max) onChange([...value, t]);
    else onChange([...value.slice(0, max - 1), t]);   // full: the newest replaces the last pick
  };

  return (
    <div className="npcp">
      <div className="npcp-picked">
        {[0, 1, 2].slice(0, max).map((i) => {
          const t = value[i];
          return (
            <div key={i} className={"npcp-slot" + (t ? " on" : "")}>
              <div className="npcp-top">
                <span className="npcp-sw" style={{ background: t ? t.hex : "transparent" }} />
                <span className="npcp-lab">
                  <b>{i === 0 ? "Main" : `Color ${i + 1}`}</b>
                  <span>{t ? <>DMC {t.code}{t.checked && <span className="npcp-star">*</span>}</> : "empty"}</span>
                </span>
                {t && <button className="npcp-x" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label="Remove">×</button>}
              </div>
              {t && apiRoot && (
                <button className={"npcp-check" + (t.checked ? " on" : "")} onClick={() => check(t, !t.checked)}
                  title={t.checked ? "Checked against your real thread. Tap to take the mark off." : "Tap once you've held this swatch up to the real thread"}>
                  {t.checked ? "✓ Checked *" : "Check"}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="small" style={{ margin: "6px 0" }}>
        {value.length ? "× removes a color. Check marks it as matching your real thread." : "Leave empty to use the logo's own colors, or tap up to 3 threads."}
        {" "}* = checked against your real thread.
      </div>
      {err && <div className="small" style={{ color: "#b91c1c", marginBottom: 6 }}>{err}</div>}
      <div className="npcp-tools">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a DMC number or name" inputMode="search" />
        <button className={onlyChecked ? "on" : ""} onClick={() => setOnlyChecked(!onlyChecked)}>Only checked *</button>
      </div>
      <div className="npcp-grid">
        {!chart && <div className="small">Loading your DMC chart…</div>}
        {chart && !threads.length && <div className="small">Your DMC chart is empty. Threads get added as you number logos.</div>}
        {chart && threads.length > 0 && !shown.length && <div className="small">No thread matches.</div>}
        {shown.map((t) => {
          const i = at(t);
          return (
            <button key={t.code} className={"npcp-t" + (i >= 0 ? " on" : "")} onClick={() => tap(t)}
              title={`DMC ${t.code}${t.name ? ` · ${t.name}` : ""}${t.checked ? " · checked against your thread" : ""}`}>
              <span className="npcp-tsw" style={{ background: t.hex }}>{i >= 0 && <span className="npcp-n">{i + 1}</span>}</span>
              <span className="npcp-code">{t.code}{t.checked && <span className="npcp-star">*</span>}</span>
              <span className="npcp-name">{t.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
