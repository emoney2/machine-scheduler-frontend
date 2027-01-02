import React, { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { API_ROOT } from "./apiRoot";

/* Prints the QR labels for the racks, three to a 4x6, on the shop's label printer. */

const AT_ONCE = 12; // labels per request: four pages

/** materials: inventory names or slugs. Calls onProgress(labelsSent). */
export async function printMaterialLabels(materials, copies = 1, onProgress = () => {}) {
  const step = Math.max(1, Math.floor(AT_ONCE / copies));
  let sent = 0;
  for (let i = 0; i < materials.length; i += step) {
    const part = materials.slice(i, i + step);
    await axios.post(`${API_ROOT}/material-labels/print`, { materials: part, copies });
    sent += part.length * copies;
    onProgress(sent);
  }
  return sent;
}

export default function MaterialLabels() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const [find, setFind] = useState("");
  const [line, setLine] = useState("");
  const [copies, setCopies] = useState(1);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!open || items) return;
    axios
      .get(`${API_ROOT}/material-labels`)
      .then((r) => setItems(Array.isArray(r.data) ? r.data : []))
      .catch(() => setNote("Couldn't load the materials. Close this and try again."));
  }, [open, items]);

  const lines = useMemo(() => [...new Set((items || []).map((m) => m.line))].sort(), [items]);
  const shown = useMemo(() => {
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    return (items || [])
      .filter((m) => !line || m.line === line)
      .filter((m) => words.every((w) => `${m.title} ${m.name} ${m.line}`.toLowerCase().includes(w)))
      .sort((a, b) => a.line.localeCompare(b.line) || a.title.localeCompare(b.title));
  }, [items, find, line]);

  const allShown = shown.length > 0 && shown.every((m) => picked.has(m.slug));
  const toggle = (slug) =>
    setPicked((old) => {
      const next = new Set(old);
      if (!next.delete(slug)) next.add(slug);
      return next;
    });
  const toggleShown = () =>
    setPicked((old) => {
      const next = new Set(old);
      shown.forEach((m) => (allShown ? next.delete(m.slug) : next.add(m.slug)));
      return next;
    });

  const total = picked.size * copies;
  const print = async () => {
    const order = (items || []).filter((m) => picked.has(m.slug));
    order.sort((a, b) => a.line.localeCompare(b.line) || a.title.localeCompare(b.title));
    setBusy(true);
    let sent = 0;
    try {
      await printMaterialLabels(order.map((m) => m.slug), copies, (n) => {
        sent = n;
        setNote(`Sent ${n} of ${total}…`);
      });
      setNote(`${total} ${total === 1 ? "label" : "labels"} sent to the label printer.`);
      setPicked(new Set());
    } catch (e) {
      const msg = e?.response?.data?.error || "The labels didn't all reach the printer.";
      setNote(sent ? `${msg} The first ${sent} were sent.` : msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ padding: "16px 16px 0" }}>
      <button onClick={() => { setOpen((o) => !o); setNote(""); }}>{open ? "Close Labels" : "Print Material Labels"}</button>
      {open && (
        <fieldset style={{ maxWidth: 900, marginTop: 12 }}>
          <legend>Print Material Labels</legend>
          <p style={{ marginTop: 4 }}>Three labels fit on each 4x6. Scanning one opens that material to receive or count it.</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <input aria-label="Find a material" placeholder="Find a material…" value={find} onChange={(e) => setFind(e.target.value)} style={{ padding: 6, minWidth: 200 }} />
            <select aria-label="Material line" value={line} onChange={(e) => setLine(e.target.value)} style={{ padding: 6 }}>
              <option value="">All lines</option>
              {lines.map((l) => <option key={l}>{l}</option>)}
            </select>
            <label>Copies <select value={copies} onChange={(e) => setCopies(Number(e.target.value))} style={{ padding: 6 }}>{[1, 2, 3].map((n) => <option key={n}>{n}</option>)}</select></label>
            <button onClick={toggleShown} disabled={!shown.length}>{allShown ? "Clear these" : `Select these ${shown.length}`}</button>
          </div>
          <div style={{ maxHeight: 320, overflowY: "auto", border: "1px solid #ccc", margin: "10px 0", padding: 6 }}>
            {!items && !note && "Loading…"}
            {items && !shown.length && "No materials match."}
            {shown.map((m) => (
              <label key={m.slug} style={{ display: "flex", gap: 8, padding: "5px 4px", cursor: "pointer" }}>
                <input type="checkbox" checked={picked.has(m.slug)} onChange={() => toggle(m.slug)} />
                <span><strong>{m.title}</strong> <span style={{ color: "#555" }}>{m.line}{m.title !== m.name ? `, ${m.name}` : ""}</span></span>
              </label>
            ))}
          </div>
          <button onClick={print} disabled={busy || !total}>{busy ? "Sending…" : `Print ${total} ${total === 1 ? "label" : "labels"}`}</button>
          {note && <span role="status" style={{ marginLeft: 12, fontWeight: "bold" }}>{note}</span>}
        </fieldset>
      )}
    </div>
  );
}
