// Auto-digitizing queue: what Claude is doing on the office computer,
// and the Approve / Redo buttons for the first piece of each set.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { API_ROOT } from "./apiRoot";

const STATUS = {
  new: { label: "Waiting for rest of set", bg: "#f3f4f6", fg: "#374151" },
  queued: { label: "Up next", bg: "#eef2ff", fg: "#3730a3" },
  working: { label: "Claude is digitizing", bg: "#fef9c3", fg: "#854d0e" },
  awaiting_ok: { label: "Needs your OK", bg: "#fee2e2", fg: "#991b1b" },
  waiting: { label: "Waiting on first piece", bg: "#f3f4f6", fg: "#6b7280" },
  approved: { label: "Approved", bg: "#dcfce7", fg: "#166534" },
  draft_ready: { label: "Draft ready", bg: "#dcfce7", fg: "#166534" },
  not_needed: { label: "Nothing to stitch", bg: "#f3f4f6", fg: "#6b7280" },
  failed: { label: "Claude got stuck", bg: "#fee2e2", fg: "#991b1b" },
  cancelled: { label: "Removed", bg: "#f3f4f6", fg: "#9ca3af" },
};

function Pill({ status }) {
  const s = STATUS[status] || { label: status, bg: "#eee", fg: "#333" };
  return (
    <span style={{ background: s.bg, color: s.fg, padding: "2px 8px", borderRadius: 999, fontWeight: 700, whiteSpace: "nowrap" }}>
      {s.label}
    </span>
  );
}

export default function AutoDigitizingPanel() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(true);
  const [redoFor, setRedoFor] = useState(null); // order id
  const [redoNote, setRedoNote] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await axios.get(`${API_ROOT}/digitizing/queue`, { withCredentials: true, timeout: 30000 });
      setData(res.data);
    } catch (err) {
      console.warn("Auto-digitizing queue failed to load", err);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  const act = async (order, action, body = {}) => {
    setBusy(`${order}:${action}`);
    setError("");
    try {
      await axios.post(`${API_ROOT}/digitizing/queue/${order}/${action}`, body, { withCredentials: true, timeout: 30000 });
      await load();
    } catch (err) {
      setError(err?.response?.data?.error || "That didn't go through. Try again.");
    } finally {
      setBusy("");
    }
  };

  // Group jobs into sets, with sets that need Justin first.
  const sets = useMemo(() => {
    const groups = new Map();
    for (const job of data?.jobs || []) {
      if (job.status === "cancelled") continue;
      if (!groups.has(job.groupId)) groups.set(job.groupId, []);
      groups.get(job.groupId).push(job);
    }
    const rank = (jobs) =>
      jobs.some((j) => j.status === "awaiting_ok") ? 0
        : jobs.some((j) => j.status === "failed") ? 1
        : jobs.some((j) => ["working", "queued", "new", "waiting"].includes(j.status)) ? 2 : 3;
    return [...groups.values()]
      .map((jobs) => jobs.sort((a, b) => (a.role === "lead" ? -1 : b.role === "lead" ? 1 : 0)))
      .sort((a, b) => rank(a) - rank(b));
  }, [data]);

  if (!data) return null;
  const agent = data.agent || {};
  const needsOk = sets.filter((s) => s.some((j) => j.status === "awaiting_ok")).length;

  return (
    <div style={{ border: "1px solid #ddd", borderRadius: 10, padding: 10, marginBottom: 10, background: "#fff" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <button className="btn" onClick={() => setOpen(!open)} style={{ background: "#fff" }}>
          {open ? "▾" : "▸"} Auto-digitizing
        </button>
        {needsOk > 0 && (
          <span style={{ color: "#991b1b", fontWeight: 700 }}>
            {needsOk} {needsOk === 1 ? "set needs" : "sets need"} your OK
          </span>
        )}
        <div style={{ flex: 1 }} />
        <span style={{ color: agent.online ? "#166534" : "#991b1b", fontWeight: 700 }}>
          ● Office computer {agent.online ? "online" : "offline"}
          {agent.online && agent.workingOrder && agent.workingOrder !== "drive-not-ready" ? `, on ${agent.workingOrder}` : ""}
          {agent.online && agent.workingOrder === "drive-not-ready" ? ", waiting for Google Drive" : ""}
        </span>
      </div>

      {!data.configured && (
        <div style={{ marginTop: 6, color: "#6b7280" }}>
          Not connected yet: orders are being queued and will start once the office computer is set up.
        </div>
      )}
      {error && <div style={{ marginTop: 6, color: "#991b1b", fontWeight: 700 }}>{error}</div>}

      {open && (
        <div style={{ marginTop: 8, display: "grid", gap: 8 }}>
          {sets.length === 0 && <div style={{ color: "#777" }}>No orders in the queue.</div>}
          {sets.map((jobs) => {
            const lead = jobs.find((j) => j.role === "lead") || jobs[0];
            return (
              <div key={lead.groupId} style={{ border: "1px solid #eee", borderRadius: 8, padding: 8 }}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>
                  {lead.company || "—"} · {lead.design || "no design name"}
                  {jobs.length > 1 && <span style={{ color: "#6b7280", fontWeight: 400 }}> · {jobs.length} pieces</span>}
                </div>
                {jobs.map((job) => (
                  <div key={job.order} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "3px 0" }}>
                    <span style={{ fontWeight: 700, minWidth: 44 }}>{job.order}</span>
                    <span style={{ minWidth: 110 }}>
                      {job.product}
                      {job.role === "lead" && jobs.length > 1 && <span style={{ color: "#6b7280" }}> (first)</span>}
                    </span>
                    <Pill status={job.status} />
                    <span style={{ color: "#6b7280", flex: 1, minWidth: 160 }}>{job.message}</span>
                    {job.status === "awaiting_ok" && (
                      <>
                        <button
                          className="btn"
                          disabled={!!busy}
                          onClick={() => act(job.order, "approve")}
                          style={{ background: "#16a34a", color: "#fff", borderColor: "#16a34a" }}
                        >
                          {busy === `${job.order}:approve` ? "…" : "Approve"}
                        </button>
                        <button className="btn" disabled={!!busy} onClick={() => { setRedoFor(job.order); setRedoNote(""); }}>
                          Redo
                        </button>
                      </>
                    )}
                    {["draft_ready", "approved"].includes(job.status) && (
                      <button className="btn" disabled={!!busy} onClick={() => { setRedoFor(job.order); setRedoNote(""); }}>
                        Redo
                      </button>
                    )}
                    {job.status === "failed" && (
                      <button className="btn" disabled={!!busy} onClick={() => act(job.order, "retry")}>
                        Try again
                      </button>
                    )}
                    {["new", "queued", "waiting", "failed"].includes(job.status) && (
                      <button className="btn" disabled={!!busy} onClick={() => act(job.order, "cancel")} style={{ background: "#fff", color: "#6b7280" }}>
                        Skip
                      </button>
                    )}
                    {redoFor === job.order && (
                      <div style={{ display: "flex", gap: 6, width: "100%", marginTop: 4 }}>
                        <input
                          autoFocus
                          value={redoNote}
                          onChange={(e) => setRedoNote(e.target.value)}
                          placeholder="What should Claude change?"
                          style={{ flex: 1, padding: "6px 8px", borderRadius: 8, border: "1px solid #bbb" }}
                        />
                        <button
                          className="btn"
                          disabled={!redoNote.trim() || !!busy}
                          onClick={async () => { await act(job.order, "redo", { note: redoNote }); setRedoFor(null); }}
                        >
                          Send back
                        </button>
                        <button className="btn" onClick={() => setRedoFor(null)} style={{ background: "#fff" }}>
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
