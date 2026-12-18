import React, { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { useMyDmcChart, saveDmcThreads, dmcKey } from "./NumberThreads";

/* Your DMC chart: every DMC number with the screen color you gave it. Click a swatch (or type a hex) to change
   the color, rename a thread, add a number or remove one. Every change saves to the server right away, so every
   device and the Needlepoint Studio use it. Styled inline so it works on any page, not only inside the Studio. */

const HEX = /^#?[0-9a-fA-F]{6}$/;
const normHex = (h) => `#${String(h).replace("#", "").toUpperCase()}`;

// 310 before 3799, numbers before words like BLANC and Ecru
const sortKey = (code) => {
  const m = String(code).match(/^(\d+)/);
  return m ? [0, parseInt(m[1], 10), String(code)] : [1, 0, String(code).toUpperCase()];
};
const byCode = (a, b) => {
  const x = sortKey(a.code), y = sortKey(b.code);
  return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]);
};

const S = {
  back: { position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 2200 },
  box: { background: "#fff", color: "#111", borderRadius: 12, padding: "18px 16px", width: "min(680px,96vw)", maxHeight: "92dvh", display: "flex", flexDirection: "column", boxShadow: "0 10px 40px rgba(0,0,0,.3)", fontSize: 14 },
  note: { fontSize: 13, color: "#6b7280" },
  input: { padding: "7px 10px", border: "1px solid #ccc", borderRadius: 8, fontSize: 14 },
  btn: { padding: "7px 12px", border: "1px solid #bbb", borderRadius: 8, background: "#fff", fontWeight: 700, cursor: "pointer" },
  dark: { padding: "7px 12px", border: 0, borderRadius: 8, background: "#111", color: "#fff", fontWeight: 700, cursor: "pointer" },
  row: { display: "flex", alignItems: "center", gap: 10, padding: "10px 0", borderTop: "1px solid #eee", flexWrap: "wrap" },
  star: { color: "#b45309", fontWeight: 900, marginLeft: 2 },
  sw: { position: "relative", width: 40, height: 40, borderRadius: 8, border: "1px solid rgba(0,0,0,.25)", cursor: "pointer", flex: "none", overflow: "hidden" },
  picker: { position: "absolute", inset: 0, opacity: 0, cursor: "pointer", width: "100%", height: "100%", border: 0, padding: 0 },
};

function Swatch({ hex, onPick, title }) {
  return (
    <label style={{ ...S.sw, background: hex }} title={title}>
      <input type="color" style={S.picker} value={HEX.test(hex) ? normHex(hex).toLowerCase() : "#888888"}
        onChange={(e) => onPick(e.target.value.toUpperCase())} />
    </label>
  );
}

function Row({ t, onSave, onRemove, onCheck }) {
  const [hex, setHex] = useState(t.hex);
  const [hexText, setHexText] = useState(t.hex);
  const [name, setName] = useState(t.name || "");
  const [state, setState] = useState("");   // "", "saving", "saved", or an error
  const [sure, setSure] = useState(false);
  const timer = useRef(null);

  useEffect(() => { setHex(t.hex); setHexText(t.hex); }, [t.hex]);
  useEffect(() => { setName(t.name || ""); }, [t.name]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const save = async (ch) => {
    setState("saving");
    try { await onSave({ code: t.code, name, hex, ...ch }); setState("saved"); setTimeout(() => setState(""), 1500); }
    catch { setState("Didn't save. Try again."); }
  };
  // the color picker fires while you drag, so the save waits until you stop
  const pick = (h) => {
    setHex(h); setHexText(h);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => save({ hex: h }), 600);
  };
  const typedHex = (v) => {
    setHexText(v);
    if (HEX.test(v.trim())) pick(normHex(v.trim()));
  };

  return (
    <div style={S.row}>
      <Swatch hex={hex} onPick={pick} title={`Change the color of DMC ${t.code}`} />
      <div style={{ width: 96, fontWeight: 800, whiteSpace: "nowrap" }}>DMC {t.code}{t.checked && <span style={S.star} title="Checked against your real thread">*</span>}</div>
      <input style={{ ...S.input, flex: "1 1 140px", minWidth: 0 }} value={name} placeholder="Thread name"
        onChange={(e) => setName(e.target.value)}
        onBlur={() => { if (name.trim() !== (t.name || "")) save({ name: name.trim() }); }}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
      <input style={{ ...S.input, width: 86, fontFamily: "monospace", fontSize: 13 }} value={hexText}
        onChange={(e) => typedHex(e.target.value)} onBlur={() => setHexText(hex)} title="Hex color" />
      <div style={{ width: 64, fontSize: 12, color: state && state !== "saving" && state !== "saved" ? "#b91c1c" : "#16a34a" }}>
        {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : state}
      </div>
      <button style={{ ...S.btn, minHeight: 40, ...(t.checked ? { background: "#16a34a", color: "#fff", borderColor: "#16a34a" } : {}) }}
        onClick={() => onCheck(t.code, !t.checked)}
        title={t.checked ? "You checked this swatch against your real thread. Tap to take the mark off." : "Tap once you've checked this swatch against your real thread"}>
        {t.checked ? "✓ Checked" : "Check"}
      </button>
      {sure
        ? <span style={{ display: "flex", gap: 4 }}>
            <button style={{ ...S.btn, color: "#b91c1c", borderColor: "#e5a3a3" }} onClick={() => onRemove(t.code)}>Remove</button>
            <button style={S.btn} onClick={() => setSure(false)}>Keep</button>
          </span>
        : <button style={{ ...S.btn, padding: "7px 10px" }} onClick={() => setSure(true)} title={`Remove DMC ${t.code} from your chart`}>✕</button>}
    </div>
  );
}

export default function DmcChartModal({ apiRoot, onChanged, onClose }) {
  const [chart, setChart] = useMyDmcChart(apiRoot);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [newCode, setNewCode] = useState("");
  const [newHex, setNewHex] = useState("#888888");
  const [err, setErr] = useState("");

  const threads = useMemo(() => (chart ? [...chart.threads].sort(byCode) : []), [chart]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase(); if (!t) return threads;
    return threads.filter((x) => String(x.code).toLowerCase().startsWith(t.replace(/^dmc\s*/, "")) || (x.name || "").toLowerCase().includes(t));
  }, [threads, q]);

  const took = (list) => { setChart((c) => ({ ...(c || { names: {} }), threads: list })); if (onChanged) onChanged(list); };
  const saveOne = async (t) => took(await saveDmcThreads(apiRoot, [t]));
  const checkOne = async (code, on) => {
    setErr("");
    setChart((c) => c && ({ ...c, threads: c.threads.map((x) => (x.code === code ? { ...x, checked: on } : x)) }));   // shows at once
    try {
      const r = await axios.post(`${apiRoot}/needlepoint/dmc/${encodeURIComponent(code)}/checked`, { checked: on }, { withCredentials: true });
      took(r.data.threads || []);
    } catch {
      setChart((c) => c && ({ ...c, threads: c.threads.map((x) => (x.code === code ? { ...x, checked: !on } : x)) }));
      setErr(`DMC ${code} couldn't be marked. Check your connection and try again.`);
    }
  };
  const removeOne = async (code) => {
    setErr("");
    try {
      const r = await axios.delete(`${apiRoot}/needlepoint/dmc/${encodeURIComponent(code)}`, { withCredentials: true });
      took(r.data.threads || []);
    } catch { setErr(`DMC ${code} couldn't be removed. Try again.`); }
  };

  const nk = dmcKey(newCode);
  const nkName = (chart && chart.names[nk]) || "";
  const already = !!nk && threads.some((t) => dmcKey(t.code) === nk);
  const addNew = async () => {
    if (!nk || already) return;
    setErr("");
    try {
      await saveOne({ code: nk, name: nkName, hex: newHex });
      setAdding(false); setNewCode(""); setNewHex("#888888"); setQ("");
    } catch { setErr(`DMC ${nk} couldn't be added. Try again.`); }
  };

  useEffect(() => {
    const k = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  return (
    <div style={S.back} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={S.box}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{ fontSize: 18, fontWeight: 800 }}>Your DMC chart</div>
          <div style={{ flex: 1 }} />
          <span style={S.note}>{chart ? `${threads.length} thread${threads.length === 1 ? "" : "s"} · ${threads.filter((x) => x.checked).length} checked *` : ""}</span>
        </div>
        <div style={{ ...S.note, margin: "4px 0 12px" }}>
          Tap a swatch to change its color so it matches your real thread. Once you've held a swatch up to the real thread
          and it matches, tap Check: it gets an asterisk (*) everywhere you pick colors. Changing the color takes the
          mark off until you check it again. Saved online, so every device sees the same chart.
        </div>

        <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
          <input style={{ ...S.input, flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a number or name" />
          <button style={adding ? S.btn : S.dark} onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "+ Add a number"}</button>
        </div>

        {adding && (
          <div style={{ ...S.row, borderTop: 0, background: "#f7f7f5", borderRadius: 10, padding: 10, marginBottom: 8 }}>
            <Swatch hex={newHex} onPick={setNewHex} title="Pick this thread's color" />
            <input autoFocus style={{ ...S.input, width: 100 }} value={newCode} placeholder="DMC number"
              onChange={(e) => setNewCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addNew(); }} />
            <div style={{ flex: 1, ...S.note }}>
              {!nk ? "Type the number, then pick its color."
                : already ? `DMC ${nk} is already on your chart.`
                : nkName ? nkName : `${nk} isn't a DMC number I know. It will still be saved.`}
            </div>
            <button style={S.dark} disabled={!nk || already} onClick={addNew}>Add</button>
          </div>
        )}

        {err && <div style={{ color: "#b91c1c", fontSize: 13, margin: "4px 0" }}>{err}</div>}

        <div style={{ overflowY: "auto", flex: 1, minHeight: 120 }}>
          {!chart && <div style={S.note}>Loading your chart…</div>}
          {chart && !threads.length && <div style={S.note}>Your chart is empty. Add a number to start it.</div>}
          {chart && threads.length > 0 && !shown.length && <div style={S.note}>No thread on your chart matches.</div>}
          {shown.map((t) => <Row key={t.code} t={t} onSave={saveOne} onRemove={removeOne} onCheck={checkOne} />)}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
          <button style={S.dark} onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
