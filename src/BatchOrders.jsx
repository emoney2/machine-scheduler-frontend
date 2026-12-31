/* "Enter all orders" on a Client Portal approval: every approved product is checked first, only what's missing is
   asked (once for the whole order, or once per kind), Justin looks over the list, and batchRunner.js enters them all. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { guessPrice, rememberedPrices, rememberPrices } from "./batchPricing";
import { batchRunning, startBatch, readDone, readPending, setDone, setPending, findSentOrder } from "./batchRunner";

const box = { border: "1px solid #cfd8d1", borderRadius: 8, background: "#fff", padding: 12, marginTop: 12 };
const inp = { padding: "7px 8px", border: "1px solid #b9c7bb", borderRadius: 5, fontSize: "0.9rem", boxSizing: "border-box" };
const bad = { ...inp, border: "2px solid #c0392b", background: "#fff6f4" };
const h = { fontWeight: 700, fontSize: "1rem", marginBottom: 6 };
const small = { fontSize: "0.85rem", color: "#4b5563" };
const btn = { padding: "10px 16px", borderRadius: 6, border: "none", background: "#2f6b3a", color: "#fff", fontWeight: 700, cursor: "pointer" };
const plain = { padding: "7px 12px", borderRadius: 6, border: "1px solid #b9c7bb", background: "#fff", cursor: "pointer" };

const isFull = (p) => /full/i.test(p || "");
const isBelt = (p) => /needle ?point/i.test(p || "");
const noMaterials = (p) => isBelt(p) || /towel/i.test(p || "");
const noFur = (p) => noMaterials(p) || /yardage|scorecard/i.test(p || "");
const num = (v) => { const n = parseFloat(String(v ?? "").trim()); return Number.isFinite(n) ? n : NaN; };
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
const labelOf = (m) => [m.category, m.colorName].filter(Boolean).join(" ") || m.name || "";
const money = (n) => `$${n.toFixed(2).replace(/\.00$/, "")}`;

/** "30x4, 32x6" -> { 30: 4, 32: 6 }; null when it can't be read. */
export function parseSizes(text) {
  const out = {};
  for (const bit of String(text || "").split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\d{2})\s*[x:=]\s*(\d+)$/i.exec(bit);
    if (!m || +m[1] < 28 || +m[1] > 54 || +m[2] < 1) return null;
    out[m[1]] = (out[m[1]] || 0) + Number(m[2]);
  }
  return Object.keys(out).length ? out : null;
}

export default function BatchOrders({ approval, info, products, materialsInv, incompleteMaterials, companies, salesReps, customerReps, matchProduct, matchInventory, keyOf, onDone }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [rows, setRows] = useState([]);
  const [unsure, setUnsure] = useState(() => readPending(approval.alertId));
  const store = `jr-approval-answers-${approval.alertId}`;
  const [ans, setAns] = useState(() => { try { return JSON.parse(localStorage.getItem(store) || "null") || {}; } catch (_) { return {}; } });
  const A = { order: {}, prices: {}, linePrice: {}, alias: {}, product: {}, front: {}, back: {}, fur: {}, sizes: {}, useArt: {}, skip: {}, print: {}, ...ans };
  const put = (part, key, value) => setAns((p) => ({ ...p, [part]: { ...(p[part] || {}), [key]: value } }));
  useEffect(() => { try { localStorage.setItem(store, JSON.stringify(ans)); } catch (_) {} }, [ans, store]);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const matchedCompany = companies.find((c) => c.toLowerCase() === String(approval.company || "").trim().toLowerCase()) || "";
  const order = { company: matchedCompany, dueDate: isDate(approval.neededBy) ? approval.neededBy : "", dateType: "Hard Date", shippingType: "UPS",
    salesRep: undefined, poNumber: "", embBacking: "Cut Away", notes: "", names: false, fur: false, ...A.order };
  const rep = order.salesRep !== undefined ? order.salesRep : customerReps[String(order.company).toLowerCase()] || "";
  const known = useMemo(() => new Set(materialsInv.map((m) => m.toLowerCase())), [materialsInv]);
  const good = (n) => !!String(n || "").trim() && known.has(String(n).trim().toLowerCase()) && !incompleteMaterials.has(String(n).trim().toLowerCase());
  const remembered = useMemo(() => rememberedPrices(order.company), [order.company]);

  const check = async () => {
    setErr(""); setOpen(true);
    const done = readDone(approval.alertId), waiting = readPending(approval.alertId), out = [];
    // orders whose answer got lost last time: look for them before anything else
    for (const [k, sent] of Object.entries(waiting)) {
      setBusy("Looking for an order from last time…");
      const no = await findSentOrder(approval.alertId, sent.company, sent).catch(() => "");
      if (no) { setDone(approval.alertId, k, no); setPending(approval.alertId, k, null); onDone(); }
    }
    setUnsure(readPending(approval.alertId));
    const { batchDetails } = await import("./batchDetails");
    const todo = approval.lines.filter((l) => !done[keyOf(l)]);
    for (const [i, line] of todo.entries()) {
      if (!live.current) return;
      setBusy(`Checking design ${i + 1} of ${todo.length}…`);
      const design = info.designs.find((d) => d.designLetter === line.letter && d.product === line.product);
      const row = { key: keyOf(line), line, design, problem: "" };
      if (!design) row.problem = "The Studio couldn't draw this one. Enter it by hand.";
      else {
        row.product = matchProduct(design.productType || design.product, products, design.designName).match || "";
        try { row.d = await batchDetails(info.studio, design, isFull(row.product) || !row.product); }
        catch (e) { row.problem = e?.message || "This design couldn't be read. Enter it by hand."; }
      }
      out.push(row);
      await new Promise((r) => setTimeout(r, 0));
    }
    if (live.current) { setRows(out); setBusy(""); }
  };
  const begin = () => check().catch((e) => { if (live.current) { setBusy(""); setErr(e?.message || "The designs couldn't be checked."); } });

  // everything worked out for each order, with what's still missing
  const lines = rows.filter((r) => !readDone(approval.alertId)[r.key]).map((r) => {
    if (r.problem || !r.d) return { ...r, blocked: true, missing: [] };
    const { d, design, line } = r, missing = [];
    const product = r.product || A.product[design.product] || "";
    if (!product || !products.includes(product)) missing.push("product");
    const skipM = noMaterials(product || design.product);
    const nameFor = (m) => {   // the inventory's name for a leather the design uses
      const label = labelOf(m), listed = (design.materials || []).find((x) => x.category === m.category && x.colorName === m.colorName);
      const hit = matchInventory([m.name, listed && listed.name, label, `${m.colorName || ""} ${m.category || ""}`].filter(Boolean), materialsInv);
      return { label, name: A.alias[label] || (good(hit) ? hit : "") };
    };
    const printedKey = d.kind === "stockcamo" || d.kind === "painted" ? `Printed leather for ${d.name || "printed designs"}` : "";
    let front = [], back = "", fur = "";
    if (!skipM) {
      front = d.front.map((m) => ({ ...nameFor(m), pct: m.pct }));
      if (printedKey) {
        const both = !isFull(product) && front.length;   // the print and the plain leather share a one-piece cover
        front = [{ label: printedKey, name: A.alias[printedKey] || "", pct: both ? null : 100 }, ...(isFull(product) ? [] : front.map((m) => ({ ...m, pct: null })))];
      }
      const own = A.front[r.key];
      if (own) front = own.map((m) => ({ ...m, label: m.name }));
      front = front.slice(0, 5);
      if (!front.some((m) => m.name)) missing.push("materials");
      front.forEach((m) => { if (!good(m.name)) missing.push("materials"); if (!(num(m.pct) > 0)) missing.push("percent"); });
      if (isFull(product)) {
        back = A.back[r.key] || (d.back ? nameFor(d.back).name : printedKey ? A.alias[printedKey] || "" : "");
        if (!good(back)) missing.push("back");
      }
      if (!noFur(product)) {
        fur = A.fur[r.key] || (design.furColorName ? A.alias[design.furColorName] || (() => { const f = matchInventory([design.furColorName], materialsInv); return good(f) ? f : ""; })() : "");
        if (!good(fur)) missing.push("fur");
      }
    }
    const guess = guessPrice({ kind: d.kind, name: d.name, product: product || design.product, lines: d.lines, customShape: d.customShape });
    const groupPrice = A.prices[guess.key] ?? remembered[guess.key] ?? guess.price;
    const addOns = skipM ? 0 : (order.names ? 5 : 0) + (order.fur && !noFur(product) ? 5 : 0);
    const typed = A.linePrice[r.key];
    const price = typed !== undefined && typed !== "" ? num(typed) : num(groupPrice) + addOns;
    if (!(price > 0)) missing.push("price");
    const sizes = isBelt(product) && !/key ?fob/i.test(product) ? parseSizes(A.sizes[r.key]) : null;
    const sizeTotal = sizes ? Object.values(sizes).reduce((a, b) => a + b, 0) : 0;
    if (isBelt(product) && !/key ?fob/i.test(product) && sizeTotal !== Number(line.qty)) missing.push("sizes");
    if (d.artStatus !== "final" && !A.useArt[r.key]) missing.push("art");
    if (!(Number(line.qty) > 0)) missing.push("quantity");
    const print = A.print[r.key] !== undefined ? A.print[r.key] : ["stockcamo", "painted", "towel"].includes(d.kind);
    return { ...r, product, skipM, front, back, fur, guess, groupPrice, price, sizes, print, printedKey, missing: [...new Set(missing)] };
  });
  const active = lines.filter((x) => !x.blocked && !A.skip[x.key] && !unsure[x.key]);
  const blocked = lines.filter((x) => x.blocked), held = lines.filter((x) => unsure[x.key]);

  // the grouped questions
  const groups = new Map();
  active.forEach((x) => { const g = groups.get(x.guess.key) || { ...x.guess, price: x.groupPrice, n: 0 }; g.n++; groups.set(x.guess.key, g); });
  const nameGaps = new Map();
  active.forEach((x) => {
    const add = (label) => { if (label) nameGaps.set(label, (nameGaps.get(label) || 0) + 1); };
    if (x.skipM) return;
    const asked = new Set();
    if (!A.front[x.key]) x.front.forEach((m) => { if (m.label && (!good(m.name) || A.alias[m.label] !== undefined)) asked.add(m.label); });
    if (isFull(x.product) && !A.back[x.key] && x.d.back) { const l = labelOf(x.d.back); if (!good(x.back) || A.alias[l] !== undefined) asked.add(l); }
    if (!noFur(x.product) && !A.fur[x.key] && x.design.furColorName && (!good(x.fur) || A.alias[x.design.furColorName] !== undefined)) asked.add(x.design.furColorName);
    asked.forEach(add);
  });
  const productGaps = [...new Set(active.filter((x) => !x.product || (!rows.find((r) => r.key === x.key).product && A.product[x.design.product] !== undefined)).map((x) => x.design.product))];
  const isOwn = (x) => !x.skipM && (x.d.kind === "custom" || !!A.front[x.key] || x.missing.includes("percent") || (!x.front.length) || (x.missing.includes("fur") && !x.design.furColorName) || (x.missing.includes("back") && !x.d.back && !x.printedKey));
  const own = active.filter((x) => isOwn(x) || x.missing.includes("sizes") || (isBelt(x.product) && !/key ?fob/i.test(x.product)) || x.d.artStatus !== "final");
  const orderGaps = [!order.company && "customer", !isDate(order.dueDate) && "due date", !rep && "sales rep"].filter(Boolean);
  const left = orderGaps.length + active.filter((x) => x.missing.length).length;
  const total = active.reduce((s, x) => s + (x.price > 0 ? x.price * Number(x.line.qty) : 0), 0);

  const editFront = (x, i, field, value) => {
    const list = (A.front[x.key] || (x.front.length ? x.front : [{ name: "", pct: 100 }])).map((m) => ({ name: m.name, pct: m.pct }));
    list[i] = { ...(list[i] || { name: "", pct: "" }), [field]: value };
    put("front", x.key, list);
  };
  const dropFront = (x, i) => put("front", x.key, x.front.filter((_, k) => k !== i).map((m) => ({ name: m.name, pct: m.pct })));

  const go = () => {
    if (left || !active.length) return;
    if (batchRunning()) { setErr("Another set of orders is still going in. Wait for it to finish."); return; }
    const prices = {};
    groups.forEach((g, k) => { if (num(g.price) > 0 && !/^custom-shape/.test(k)) prices[k] = num(g.price); });
    rememberPrices(order.company, prices);
    const orders = active.map((x) => ({
      key: x.key, label: `${x.line.letter} ${x.design.designName}, ${x.line.product}`, design: x.design,
      company: order.company, designName: x.design.designName, quantity: x.line.qty, product: x.product, price: x.price,
      dueDate: order.dueDate, dateType: order.dateType, shippingType: order.shippingType, salesRep: rep, poNumber: order.poNumber,
      materials: x.skipM ? [] : x.front.map((m) => ({ name: m.name, pct: num(m.pct) })), backMaterial: x.back, furColor: x.fur, embBacking: x.skipM ? "" : order.embBacking,
      needlepointSizes: isBelt(x.product) && x.sizes ? x.sizes : null, print: x.print,
      notes: [["addon", "custom"].includes(x.d.customShape) ? "CUSTOM SHAPE." : "", x.line.note ? `${x.line.product}: ${x.line.note}` : "", approval.note ? `Customer note: ${approval.note}` : "",
        approval.reason ? `For ${approval.reason}.` : "", order.names ? "Individual names." : "", order.fur && !noFur(x.product) ? "Custom printed fur lining." : "", order.notes].filter(Boolean).join(" "),
    }));
    startBatch({ approvalId: approval.alertId, designNo: approval.designNo, company: order.company, studio: info.studio, allKeys: approval.lines.map(keyOf), orders })
      .catch((e) => { if (live.current) setErr(e?.message || "The orders couldn't be started."); });
    setOpen(false); setRows([]);
  };

  const remaining = approval.lines.filter((l) => !readDone(approval.alertId)[keyOf(l)]).length;
  if (!open) {
    return remaining ? (
      <div style={{ marginTop: 10 }}>
        <button type="button" disabled={!info || !products.length || !materialsInv.length || batchRunning()} onClick={begin}
          style={{ ...btn, fontSize: "1rem", opacity: !info || !products.length || !materialsInv.length || batchRunning() ? 0.55 : 1 }}>
          Enter all {remaining} order{remaining === 1 ? "" : "s"}
        </button>
        <span style={{ ...small, marginLeft: 10 }}>Asks only for what's missing, then sets them all up for you.</span>
        {err ? <div style={{ color: "#a13a2a", marginTop: 6 }}>{err}</div> : null}
      </div>
    ) : null;
  }
  const set = (k) => (e) => put("order", k, e.target.type === "checkbox" ? e.target.checked : e.target.value);
  const F = ({ label, children }) => <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: "0.85rem" }}>{label}{children}</label>;
  const pic = (x, w = 120) => (x.line.picUrl ? <img src={x.line.picUrl} alt="" loading="lazy" style={{ width: w, height: w * 0.66, objectFit: "contain", background: "#fff" }} /> : <div style={{ width: w }} />);

  return (
    <div style={{ marginTop: 12 }}>
      <datalist id="batch-materials">{materialsInv.map((m) => <option key={m} value={m} />)}</datalist>
      <datalist id="batch-products">{products.map((m) => <option key={m} value={m} />)}</datalist>
      {busy ? <div style={box}>{busy}</div> : null}
      {err ? <div style={{ ...box, color: "#a13a2a" }}>{err}</div> : null}
      {!busy && rows.length ? (
        <>
          <div style={box}>
            <div style={h}>1. The whole order</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10 }}>
              {F({ label: "Customer", children: <select value={order.company} onChange={set("company")} style={order.company ? inp : bad}><option value="">Pick the customer</option>{companies.map((c) => <option key={c}>{c}</option>)}</select> })}
              {F({ label: "Due date", children: <input type="date" value={order.dueDate} onChange={set("dueDate")} style={isDate(order.dueDate) ? inp : bad} /> })}
              {F({ label: "Date type", children: <select value={order.dateType} onChange={set("dateType")} style={inp}><option>Hard Date</option><option>Soft Date</option></select> })}
              {F({ label: "Sales rep", children: <select value={rep} onChange={set("salesRep")} style={rep ? inp : bad}><option value="">Pick a rep</option>{[...new Set([...salesReps, rep].filter(Boolean))].map((c) => <option key={c}>{c}</option>)}</select> })}
              {F({ label: "PO number (if any)", children: <input value={order.poNumber} onChange={set("poNumber")} style={inp} /> })}
              {F({ label: "Shipping", children: <select value={order.shippingType} onChange={set("shippingType")} style={inp}><option value="UPS">UPS</option><option value="Local Delivery">Local Delivery</option></select> })}
              {F({ label: "EMB backing", children: <select value={order.embBacking} onChange={set("embBacking")} style={inp}><option value="Cut Away">Cut Away</option><option value="Tear Away">Tear Away</option></select> })}
              {F({ label: "Note for every order", children: <input value={order.notes} onChange={set("notes")} style={inp} /> })}
            </div>
            <div style={{ display: "flex", gap: 18, flexWrap: "wrap", marginTop: 10, fontSize: "0.9rem" }}>
              <label><input type="checkbox" checked={!!order.names} onChange={set("names")} /> Individual names (+$5 each)</label>
              <label><input type="checkbox" checked={!!order.fur} onChange={set("fur")} /> Custom printed fur lining (+$5 each)</label>
            </div>
          </div>

          <div style={box}>
            <div style={h}>2. Prices</div>
            <div style={small}>Filled in from the wholesale price list. Change one here and it changes for every design like it.</div>
            {[...groups.entries()].map(([k, g]) => (
              <div key={k} style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
                <span>$</span>
                <input type="number" min="0" step="0.01" aria-label={`Price for ${g.label}`} value={g.price ?? ""} onChange={(e) => put("prices", k, e.target.value)} style={{ ...(num(g.price) > 0 ? inp : bad), width: 90 }} />
                <span><b>{g.label}</b> ({g.n} order{g.n === 1 ? "" : "s"})</span>
                {g.check ? <span style={{ fontSize: "0.85rem", color: "#7a4a1f" }}>{g.check}</span> : null}
                {remembered[k] !== undefined && A.prices[k] === undefined ? <span style={small}>Last price for this customer</span> : null}
              </div>
            ))}
          </div>

          {nameGaps.size || productGaps.length ? (
            <div style={box}>
              <div style={h}>3. Names that didn't match</div>
              {productGaps.map((p) => (
                <div key={p} style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
                  <span style={{ minWidth: 240 }}>Product for <b>{p}</b></span>
                  <input list="batch-products" value={A.product[p] || ""} onChange={(e) => put("product", p, e.target.value)} placeholder="Pick the product" style={{ ...(products.includes(A.product[p]) ? inp : bad), width: 260 }} />
                </div>
              ))}
              {[...nameGaps.entries()].map(([label, n]) => (
                <div key={label} style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
                  <span style={{ minWidth: 240 }}><b>{label}</b> ({n} order{n === 1 ? "" : "s"})</span>
                  <input list="batch-materials" value={A.alias[label] || ""} onChange={(e) => put("alias", label, e.target.value)} placeholder="Pick it from inventory" style={{ ...(good(A.alias[label]) ? inp : bad), width: 260 }} />
                </div>
              ))}
              {nameGaps.size ? <div style={{ ...small, marginTop: 8 }}>Not in inventory yet, or its inventory line isn't finished? Type it as Material 1 in the order form below to add it, then pick it here.</div> : null}
            </div>
          ) : null}

          {own.length ? (
            <div style={box}>
              <div style={h}>{nameGaps.size || productGaps.length ? 4 : 3}. Designs that need you</div>
              {own.map((x) => (
                <div key={x.key} style={{ display: "flex", gap: 12, borderTop: "1px solid #e5ebe6", padding: "10px 0", flexWrap: "wrap" }}>
                  {pic(x, 170)}
                  <div style={{ flex: 1, minWidth: 260 }}>
                    <b>{x.line.letter} {x.design.designName}</b>, {x.line.product}, {x.line.qty}
                    {x.d.artStatus !== "final" ? (
                      <div style={{ marginTop: 6 }}><label style={{ color: A.useArt[x.key] ? undefined : "#a13a2a" }}><input type="checkbox" checked={!!A.useArt[x.key]} onChange={(e) => put("useArt", x.key, e.target.checked)} /> The art is still marked "{x.d.artStatus === "progress" ? "Art in progress" : "Sketch"}". Use it as it is.</label></div>
                    ) : null}
                    {isBelt(x.product) && !/key ?fob/i.test(x.product) ? (
                      <div style={{ marginTop: 6 }}>Belt sizes, adding up to {x.line.qty}:{" "}
                        <input value={A.sizes[x.key] || ""} onChange={(e) => put("sizes", x.key, e.target.value)} placeholder="34x4, 36x6, 38x2" style={{ ...(x.missing.includes("sizes") ? bad : inp), width: 260 }} /></div>
                    ) : null}
                    {isOwn(x) ? (
                      <>
                        {(x.front.length ? x.front : [{ name: "", pct: 100 }]).map((m, i) => (
                          <div key={i} style={{ display: "flex", gap: 6, marginTop: 6 }}>
                            <input list="batch-materials" value={m.name} placeholder={m.label ? `${m.label}: pick from inventory` : `Material ${i + 1}`} onChange={(e) => editFront(x, i, "name", e.target.value)} style={{ ...(good(m.name) ? inp : bad), width: 260 }} />
                            <input type="number" min="1" max="100" placeholder="%" aria-label={`Material ${i + 1} percent`} value={m.pct ?? ""} onChange={(e) => editFront(x, i, "pct", e.target.value)} style={{ ...(num(m.pct) > 0 ? inp : bad), width: 70 }} />
                            {x.front.length > 1 ? <button type="button" onClick={() => dropFront(x, i)} style={plain} aria-label={`Remove material ${i + 1}`}>Remove</button> : null}
                          </div>
                        ))}
                        <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                          {x.front.length && x.front.length < 5 ? <button type="button" onClick={() => editFront(x, x.front.length, "name", "")} style={plain}>Add a material</button> : null}
                          {isFull(x.product) ? <input list="batch-materials" value={A.back[x.key] ?? x.back} placeholder="Back material" onChange={(e) => put("back", x.key, e.target.value)} style={{ ...(good(x.back) ? inp : bad), width: 220 }} /> : null}
                          {!noFur(x.product) ? <input list="batch-materials" value={A.fur[x.key] ?? x.fur} placeholder="Fur" onChange={(e) => put("fur", x.key, e.target.value)} style={{ ...(good(x.fur) ? inp : bad), width: 220 }} /> : null}
                        </div>
                      </>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          <div style={box}>
            <div style={h}>Look it over</div>
            <div style={small}>Material percentages are measured from each design's pattern. Uncheck an order to leave it out for now.</div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ borderCollapse: "collapse", width: "100%", fontSize: "0.85rem", marginTop: 8 }}>
                <thead><tr style={{ textAlign: "left" }}>{["", "", "Design", "Product", "Qty", "Price each", "Materials", "Back", "Fur", "Print", ""].map((t, i) => <th key={i} style={{ padding: "4px 6px" }}>{t}</th>)}</tr></thead>
                <tbody>
                  {lines.filter((x) => !x.blocked && !unsure[x.key]).map((x) => (
                    <tr key={x.key} style={{ borderTop: "1px solid #e5ebe6", opacity: A.skip[x.key] ? 0.45 : 1 }}>
                      <td style={{ padding: 6 }}><input type="checkbox" aria-label={`Include ${x.line.letter} ${x.line.product}`} checked={!A.skip[x.key]} onChange={(e) => put("skip", x.key, !e.target.checked)} /></td>
                      <td>{pic(x, 72)}</td>
                      <td style={{ padding: 6 }}>{x.line.letter} {x.design.designName}</td>
                      <td style={{ padding: 6 }}>{x.product || x.design.product}</td>
                      <td style={{ padding: 6 }}>{x.line.qty}</td>
                      <td style={{ padding: 6 }}><input type="number" min="0" step="0.01" aria-label={`Price for ${x.line.letter} ${x.line.product}`} value={A.linePrice[x.key] ?? (x.price > 0 ? x.price : "")} onChange={(e) => put("linePrice", x.key, e.target.value)} style={{ ...(x.price > 0 ? inp : bad), width: 78 }} /></td>
                      <td style={{ padding: 6 }}>{x.front.map((m, i) => <div key={i}>{m.name || "?"} {num(m.pct) > 0 ? `${m.pct}%` : "?%"}</div>)}
                        {!x.skipM && !isOwn(x) ? <button type="button" onClick={() => put("front", x.key, x.front.map((m) => ({ name: m.name, pct: m.pct })))} style={{ ...plain, padding: "2px 8px", fontSize: "0.8rem" }}>Change</button> : null}</td>
                      <td style={{ padding: 6 }}>{x.back}</td>
                      <td style={{ padding: 6 }}>{x.fur}</td>
                      <td style={{ padding: 6 }}><input type="checkbox" aria-label={`Print for ${x.line.letter} ${x.line.product}`} checked={!!x.print} onChange={(e) => put("print", x.key, e.target.checked)} /></td>
                      <td style={{ padding: 6, color: "#a13a2a" }}>{A.skip[x.key] ? "" : x.missing.length ? `Needs ${x.missing.join(", ")}` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {blocked.map((x) => <div key={x.key} style={{ marginTop: 6, color: "#a13a2a" }}>{x.line.letter} {x.line.design}, {x.line.product}: {x.problem}</div>)}
            {held.map((x) => (
              <div key={x.key} style={{ marginTop: 8, padding: 8, background: "#fff6e8", borderRadius: 6 }}>
                <b>{x.line.letter} {x.line.design}, {x.line.product}</b> was sent, but the answer never came back. Look for it in the orders sheet before entering it again.{" "}
                <button type="button" style={plain} onClick={() => { setPending(approval.alertId, x.key, null); setUnsure(readPending(approval.alertId)); }}>It's not there, enter it</button>
              </div>
            ))}
          </div>

          <div style={{ ...box, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" onClick={go} disabled={!!left || !active.length} style={{ ...btn, opacity: left || !active.length ? 0.55 : 1 }}>OK, enter {active.length} order{active.length === 1 ? "" : "s"}</button>
            <button type="button" onClick={() => setOpen(false)} style={plain}>Not now</button>
            <span>{active.reduce((s, x) => s + Number(x.line.qty || 0), 0)} pieces, {money(total)}</span>
            {left ? <span style={{ color: "#a13a2a" }}>Still needed: {[...orderGaps, ...(active.some((x) => x.missing.length) ? [`${active.filter((x) => x.missing.length).length} order${active.filter((x) => x.missing.length).length === 1 ? "" : "s"} marked in red`] : [])].join(", ")}</span>
              : <span style={small}>Keep this browser tab open while they go in. You can use other parts of the app.</span>}
          </div>
        </>
      ) : null}
    </div>
  );
}
