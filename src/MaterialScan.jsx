import React, { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { useParams } from "react-router-dom";
import { API_ROOT } from "./apiRoot";

/* The phone screen a rack label's QR code opens: receive stock, or enter a physical count. */

const C = { green: "#1f3a2e", ink: "#17211b", soft: "#56645a", line: "#d7ddd3", bone: "#f6f4ee", red: "#a13a2a" };
const S = {
  page: { maxWidth: 480, margin: "0 auto", padding: "20px 16px 80px", fontFamily: "system-ui, sans-serif", color: C.ink },
  line: { color: C.soft, fontSize: 15, fontWeight: 700 },
  name: { fontSize: 32, lineHeight: 1.1, margin: "4px 0" },
  meta: { color: C.soft, fontSize: 15, margin: "2px 0" },
  box: { background: C.bone, borderRadius: 12, padding: "6px 14px", margin: "16px 0" },
  stat: { display: "flex", justifyContent: "space-between", gap: 12, padding: "9px 0", fontSize: 17 },
  big: { width: "100%", padding: 18, fontSize: 20, fontWeight: 800, borderRadius: 12, border: 0, background: C.green, color: "#fff", marginTop: 12, cursor: "pointer" },
  plain: { width: "100%", padding: 16, fontSize: 18, fontWeight: 700, borderRadius: 12, border: `1.5px solid ${C.green}`, background: "#fff", color: C.green, marginTop: 12, cursor: "pointer" },
  link: { background: "none", border: 0, color: C.soft, textDecoration: "underline", fontSize: 15, padding: "14px 0", cursor: "pointer" },
  label: { display: "block", fontSize: 16, fontWeight: 700, margin: "16px 0 6px" },
  input: { width: "100%", boxSizing: "border-box", padding: 14, borderRadius: 10, border: "1.5px solid #c9d1c5", fontSize: 24 },
  pick: (on) => ({ display: "flex", alignItems: "center", gap: 10, padding: 14, borderRadius: 10, border: `1.5px solid ${on ? C.green : C.line}`, background: on ? C.bone : "#fff", marginTop: 8, fontSize: 16, cursor: "pointer" }),
  good: { background: "#e6f4ea", borderRadius: 10, padding: 14, fontSize: 16, fontWeight: 700, marginTop: 12 },
  bad: { color: C.red, fontSize: 16, fontWeight: 700, marginTop: 12 },
};

const unitWord = (u) => ({ sqft: "sq ft", yards: "yards" }[String(u || "").toLowerCase()] || u || "");
const show = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 1 });
const why = (e, fallback) => e?.response?.data?.error || fallback;
const newTicket = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export default function MaterialScan() {
  const { slug } = useParams();
  const url = `${API_ROOT}/material-labels/${encodeURIComponent(slug || "")}`;
  const [item, setItem] = useState(null);
  const [mode, setMode] = useState("home"); // home | receive | count
  const [amount, setAmount] = useState("");
  const [order, setOrder] = useState(null); // the on-order row being received, or null
  const [restComing, setRestComing] = useState(false);
  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const ticket = useRef("");

  const load = useCallback(async () => {
    const r = await axios.get(url, { params: { t: Date.now() } });
    setItem(r.data);
    return r.data;
  }, [url]);

  useEffect(() => {
    setItem(null);
    setMode("home");
    setDone("");
    setError("");
    load().catch((e) => setError(why(e, "Couldn't load this material. Check your signal and scan again.")));
  }, [load]);

  const open = (next) => {
    const first = next === "receive" ? item.orders?.[0] || null : null;
    ticket.current = newTicket();
    setOrder(first);
    setAmount(first ? String(first.quantity) : "");
    setRestComing(false);
    setReview(null);
    setDone("");
    setError("");
    setMode(next);
  };

  const pickOrder = (o) => {
    setOrder(o);
    setAmount(o ? String(o.quantity) : "");
    setRestComing(false);
  };

  const run = async (work, fallback) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(why(e, fallback));
      if (e?.response?.data?.preview) setReview(e.response.data.preview);
    } finally {
      setBusy(false);
    }
  };

  const finish = async (message) => {
    setDone(message);
    setMode("home");
    await load().catch(() => {});
  };

  const receive = () =>
    run(async () => {
      const body = { quantity: amount, requestId: ticket.current };
      if (order) Object.assign(body, { row: order.row, ordered: order.quantity, restComing });
      await axios.post(`${url}/receive`, body);
      await finish(`Received ${show(amount)} ${unitWord(item.unit)}.`);
    }, "No answer from the app, so it may or may not have saved. Tap Receive again: it won't count twice.");

  const checkCount = () =>
    run(async () => {
      const r = await axios.get(`${API_ROOT}/materialInventory/readjustment`, {
        params: { materialName: item.name, physicalQuantity: amount, t: Date.now() },
      });
      setReview(r.data);
    }, "Couldn't check that count. Try again.");

  const saveCount = () =>
    run(async () => {
      await axios.post(`${API_ROOT}/materialInventory/readjustment`, {
        materialName: review.materialName,
        physicalQuantity: review.physicalQuantity,
        expectedCurrentQuantity: review.currentQuantity,
        expectedUncutDemand: review.uncutDemand,
      });
      await finish(`Count saved: ${show(review.physicalQuantity)} ${unitWord(item.unit)} on the rack.`);
    }, "Couldn't save that count. Try again.");

  const reprint = () =>
    run(async () => {
      await axios.post(`${API_ROOT}/material-labels/print`, { materials: [item.slug], copies: 1 });
      setDone("Label sent to the label printer.");
    }, "The label didn't reach the printer. Try again.");

  if (!item) {
    return <div style={S.page}>{error ? <p style={S.bad} role="alert">{error}</p> : <p style={S.meta}>Loading…</p>}</div>;
  }

  const unit = unitWord(item.unit);
  const valid = amount !== "" && Number(amount) >= 0 && Number.isFinite(Number(amount));
  const short = order && Number(amount) > 0 && Number(amount) < order.quantity;

  return (
    <div style={S.page}>
      <div style={S.line}>{item.line}</div>
      <h1 style={S.name}>{item.title}</h1>
      {item.note && <p style={S.meta}>{item.note}</p>}

      <div style={S.box}>
        <div style={S.stat}><span>Left after open jobs</span><strong>{show(item.inventory)} {unit}</strong></div>
        {item.onOrder > 0 && <div style={S.stat}><span>On order</span><strong>{show(item.onOrder)} {unit}</strong></div>}
      </div>

      {done && <div style={S.good} role="status">{done}</div>}

      {mode === "home" && (
        <>
          <button style={S.big} onClick={() => open("receive")}>Receive</button>
          <button style={S.plain} onClick={() => open("count")}>Adjust count</button>
          <button style={S.link} onClick={reprint} disabled={busy}>{busy ? "Sending…" : "Reprint this label"}</button>
        </>
      )}

      {mode === "receive" && (
        <>
          {item.orders?.length > 0 && (
            <div>
              <span style={S.label}>Which order came in?</span>
              {item.orders.map((o) => (
                <label key={o.row} style={S.pick(order?.row === o.row)}>
                  <input type="radio" name="order" checked={order?.row === o.row} onChange={() => pickOrder(o)} />
                  {show(o.quantity)} {unit}, ordered {o.date}
                </label>
              ))}
              <label style={S.pick(!order)}>
                <input type="radio" name="order" checked={!order} onChange={() => pickOrder(null)} />
                Something else
              </label>
            </div>
          )}
          <label style={S.label} htmlFor="amount">How much came in? ({unit})</label>
          <input id="amount" style={S.input} type="number" inputMode="decimal" min="0" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} />
          {short && (
            <label style={S.pick(restComing)}>
              <input type="checkbox" checked={restComing} onChange={(e) => setRestComing(e.target.checked)} />
              The other {show(order.quantity - Number(amount))} {unit} is still coming
            </label>
          )}
          <button style={{ ...S.big, opacity: valid && Number(amount) > 0 && !busy ? 1 : 0.5 }} disabled={!valid || !(Number(amount) > 0) || busy} onClick={receive}>
            {busy ? "Saving…" : "Receive"}
          </button>
        </>
      )}

      {mode === "count" && (
        <>
          <label style={S.label} htmlFor="amount">How much is on the rack right now? ({unit})</label>
          <input id="amount" style={S.input} type="number" inputMode="decimal" min="0" step="any" value={amount} onChange={(e) => { setAmount(e.target.value); setReview(null); }} />
          {!review ? (
            <button style={{ ...S.big, opacity: valid && !busy ? 1 : 0.5 }} disabled={!valid || busy} onClick={checkCount}>
              {busy ? "Checking…" : "Next"}
            </button>
          ) : (
            <>
              <div style={S.box}>
                <div style={S.stat}><span>On the rack</span><strong>{show(review.physicalQuantity)} {unit}</strong></div>
                <div style={S.stat}><span>Needed for {review.jobs.length} uncut {review.jobs.length === 1 ? "job" : "jobs"}</span><strong>{show(review.uncutDemand)} {unit}</strong></div>
                <div style={S.stat}><span>Left after open jobs</span><strong>{show(review.targetQuantity)} {unit}</strong></div>
              </div>
              <button style={{ ...S.big, opacity: busy ? 0.5 : 1 }} disabled={busy} onClick={saveCount}>{busy ? "Saving…" : "Save count"}</button>
            </>
          )}
        </>
      )}

      {error && <p style={S.bad} role="alert">{error}</p>}
      {mode !== "home" && <button style={S.link} disabled={busy} onClick={() => { setMode("home"); setError(""); }}>Cancel</button>}
    </div>
  );
}
