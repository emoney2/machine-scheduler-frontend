import React, { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { NP_LAYER_CLIPBOARD } from "./NeedlepointAiModal";

/* Logo library: every logo from every saved needlepoint design in Drive, for every customer, as little pictures.
   Tap one and it goes into the open belt or key fob as a new logo layer (the Studio's own Paste layer). */

const uid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);

export function libraryClip(logo, customer) {
  return {
    kind: NP_LAYER_CLIPBOARD, version: 1, copiedAt: new Date().toISOString(), sourceProjectId: "logo-library",
    sourceName: `${customer} · ${logo.design || "library"}`,
    colors: logo.colors.map((c) => ({ id: uid(), code: c.code, name: c.name, hex: c.hex,
      provenance: c.resolved ? "DMC floss chart" : "From the logo library", resolved: !!c.resolved })),
    layers: [{ id: uid(), name: logo.name || "Logo", kind: "logo", visible: true, locked: false,
      logo: { name: logo.name || "Logo", sourceCells: logo.cells.map((r) => [...r]), x: 12, y: 0, height: logo.cells.length,
        mirror: false, rotation: 0, borderEnabled: false, borderColor: 0, borderWidth: 1 },
      repeatAcrossBelt: false, repeatGap: 12 }],
  };
}

function Thumb({ logo }) {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const rows = logo.cells.length, cols = logo.cells[0].length;
    const cell = Math.max(2, Math.floor(Math.min(120 / cols, 84 / rows)));
    c.width = cols * cell; c.height = rows * cell;
    const x = c.getContext("2d");
    x.clearRect(0, 0, c.width, c.height);
    logo.cells.forEach((row, ry) => row.forEach((v, rx) => {
      if (v < 0) return;
      x.fillStyle = logo.colors[v].hex;
      x.fillRect(rx * cell, ry * cell, cell, cell);
    }));
  }, [logo]);
  return <canvas ref={ref} style={{ imageRendering: "pixelated", maxWidth: "100%", maxHeight: 84 }} />;
}

export default function NeedlepointLibraryModal({ apiRoot, club, onLayer, onClose }) {
  const [data, setData] = useState(null);
  const [pending, setPending] = useState(0);
  const [err, setErr] = useState("");
  const [who, setWho] = useState(null);       // a customer name, or "" for all customers
  const [q, setQ] = useState("");

  useEffect(() => {
    let stop = false;
    (async () => {
      for (let i = 0; i < 40 && !stop; i += 1) {   // each call reads a few more designs from Drive
        try {
          const r = await axios.get(`${apiRoot}/needlepoint/logo-library`, { withCredentials: true, timeout: 90000 });
          if (stop) return;
          setData(r.data.customers || []); setPending(r.data.pending || 0);
          if (!r.data.pending) return;
        } catch (e) {
          if (!stop) setErr((e.response && e.response.data && e.response.data.error) || "The logo library didn't load. Try again.");
          return;
        }
      }
    })();
    return () => { stop = true; };
  }, [apiRoot]);

  const customers = data || [];
  useEffect(() => {   // start on this session's customer when they have logos, else every customer
    if (who !== null || !data) return;
    const mine = customers.find((c) => c.customer.trim().toLowerCase() === (club || "").trim().toLowerCase());
    setWho(mine ? mine.customer : "");
  }, [data]);   // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return customers
      .filter((c) => (who ? c.customer === who : true))
      .filter((c) => !t || c.customer.toLowerCase().includes(t) || c.logos.some((l) => (l.name || "").toLowerCase().includes(t)));
  }, [customers, who, q]);

  return (
    <div className="modal">
      <div className="box nplib">
        <div className="row" style={{ alignItems: "center", gap: 8 }}>
          <h3 style={{ margin: 0 }}>Logo library</h3>
          <div style={{ flex: 1 }} />
          <button onClick={onClose}>Close</button>
        </div>
        <div className="small" style={{ margin: "6px 0 10px" }}>Every logo from your saved needlepoint designs, for every customer. Tap one to add it to the open design.</div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <select value={who || ""} onChange={(e) => setWho(e.target.value)} style={{ minWidth: 220 }}>
            <option value="">All customers ({customers.length})</option>
            {customers.map((c) => <option key={c.customer} value={c.customer}>{c.customer} ({c.logos.length})</option>)}
          </select>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search customer or logo" style={{ flex: 1, minWidth: 160 }} />
        </div>
        {pending > 0 && <div className="small" style={{ marginBottom: 8 }}>Reading your saved designs from Drive… {pending} still to go. Logos appear as they're found.</div>}
        {err && <div className="small" style={{ color: "#b91c1c", marginBottom: 8 }}>{err}</div>}
        {!data && !err && <div className="small">Loading…</div>}
        {data && !shown.length && !pending && <div className="small">No logos found{q ? " for that search" : ""}.</div>}
        <div className="nplib-list">
          {shown.map((c) => (
            <div key={c.customer}>
              {!who && <div className="nplib-cust">{c.customer}</div>}
              <div className="nplib-grid">
                {c.logos.map((l) => (
                  <button key={l.key} className="nplib-item" onClick={() => onLayer(libraryClip(l, c.customer))}
                    title={`${l.name}${l.design ? ` · from ${l.design}` : ""} · ${l.colors.map((x) => x.code).filter(Boolean).join(" ")}`}>
                    <div className="nplib-pic"><Thumb logo={l} /></div>
                    <span className="small">{l.name}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
