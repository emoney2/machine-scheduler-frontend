import React, { useEffect, useState } from "react";
import { subscribeBatch, stopBatch, dismissBatch } from "./batchRunner";

/** Progress of "Enter all orders", on every page of the app. */
export default function BatchOrdersBanner() {
  const [s, setS] = useState(null);
  useEffect(() => subscribeBatch(setS), []);
  if (!s) return null;
  const n = (k) => s.items.filter((x) => x.status === k).length;
  const done = n("done"), total = s.items.length, now = s.items.find((x) => x.status === "running"), over = s.status === "done";
  const issues = s.items.filter((x) => x.error && x.status !== "running" && x.status !== "queued");
  const nums = s.items.map((x) => Number(x.order)).filter(Boolean);
  const btn = { background: "#fff", color: "#1e3a5f", border: "none", borderRadius: 6, padding: "0.35rem 0.7rem", fontWeight: 700, cursor: "pointer", flexShrink: 0 };
  return (
    <div role="status" style={{ position: "fixed", left: 12, right: 12, bottom: 12, zIndex: 11001, background: over && issues.length ? "#7a4a1f" : "#1e3a5f", color: "#fff", borderRadius: 10,
      padding: "0.75rem 1rem", boxShadow: "0 8px 24px rgba(0,0,0,0.18)", display: "flex", gap: 12, alignItems: "flex-start", justifyContent: "space-between" }}>
      <div style={{ minWidth: 0, maxHeight: "40vh", overflowY: "auto" }}>
        <div style={{ fontWeight: 700 }}>{s.company}: {over ? `${done} of ${total} orders are in` : `entering order ${Math.min(done + issues.length + 1, total)} of ${total}`}
          {over && nums.length ? ` (#${Math.min(...nums)}${nums.length > 1 ? ` to #${Math.max(...nums)}` : ""})` : ""}</div>
        <div style={{ fontSize: 13, opacity: 0.9, marginTop: 2 }}>
          {over ? (issues.length ? "Open the approval again to finish the ones below." : "The folders, artwork and material log are set up.")
            : `${now ? `${now.label}. ` : ""}${s.status === "stopping" ? "Stopping after this one." : "Keep this browser tab open. You can use the rest of the app."}`}</div>
        {issues.map((x) => <div key={x.key} style={{ fontSize: 12, marginTop: 4 }}>{x.label}{x.order ? ` (#${x.order})` : ""}: {x.status === "unsure" ? "sent, but no answer came back. Check the orders sheet for it. " : ""}{x.error}</div>)}
      </div>
      {over ? <button type="button" style={btn} onClick={dismissBatch}>Dismiss</button> : s.status === "running" ? <button type="button" style={btn} onClick={stopBatch}>Stop</button> : null}
    </div>
  );
}
