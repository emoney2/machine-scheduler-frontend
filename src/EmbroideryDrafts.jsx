// /src/EmbroideryDrafts.jsx
// Orders with Claude's ####_draft.EMB and no final from Justin yet.
// Drive is checked only when this tab opens or Refresh is pressed (no polling).
import React, { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { API_ROOT } from "./apiRoot";

const BACKEND_ROOT = API_ROOT.replace(/\/api$/, "");
const INSTALLER_URL = "/jrco-wilcom-link-setup.cmd";

function extractFileId(input) {
  if (!input) return null;
  const s = String(input);
  let m = s.match(/IMAGE\("([^"]+)"/i);
  if (m) return extractFileId(m[1]);
  m = s.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  m = s.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{20,}$/.test(s)) return s;
  return null;
}

function thumbFor(card, size = 640) {
  const id = card.mockupFileId || extractFileId(card.previewRaw);
  if (!id) return { thumb: null, full: null };
  const params = new URLSearchParams({ fileId: id, sz: `w${size}` }).toString();
  return {
    thumb: `${BACKEND_ROOT}/api/drive/thumbnail?${params}`,
    full: `https://drive.google.com/file/d/${id}/view`,
  };
}

function useIsPhone() {
  const q = "(max-width: 700px)";
  const get = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(q).matches : false);
  const [phone, setPhone] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia(q);
    const on = () => setPhone(mq.matches);
    mq.addEventListener ? mq.addEventListener("change", on) : mq.addListener(on);
    return () => (mq.removeEventListener ? mq.removeEventListener("change", on) : mq.removeListener(on));
  }, []);
  return phone;
}

function fmtWhen(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleString([], { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function dueInfo(iso) {
  if (!iso) return null;
  const [y, m, d] = String(iso).split("-").map(Number);
  if (!y || !m || !d) return null;
  const due = new Date(y, m - 1, d);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((due - today) / 86400000);
  const label = due.toLocaleDateString([], { month: "short", day: "numeric" });
  if (days < 0) return { text: `Overdue · was due ${label}`, color: "#b91c1c", bg: "#fee2e2" };
  if (days === 0) return { text: "Due today", color: "#b91c1c", bg: "#fee2e2" };
  if (days <= 3) return { text: `Due ${label}`, color: "#92400e", bg: "#fef3c7" };
  return { text: `Due ${label}`, color: "#374151", bg: "#f3f4f6" };
}

export default function EmbroideryDrafts() {
  const [cards, setCards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [checkedAt, setCheckedAt] = useState("");
  const isPhone = useIsPhone();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await axios.get(`${API_ROOT}/embroidery-drafts`, { withCredentials: true });
      if (!res.data?.ok) throw new Error(res.data?.error || "Drive check failed");
      setCards(Array.isArray(res.data.cards) ? res.data.cards : []);
      setCheckedAt(res.data.checkedAt || new Date().toISOString());
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || "Couldn't reach Drive");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="emb-drafts" style={{ padding: isPhone ? 10 : 16, maxWidth: 1280, margin: "0 auto" }}>
      <style>{`
        .emb-drafts .btn { padding: 8px 12px; border-radius: 10px; border: 1px solid #bbb; font-weight: 700; cursor: pointer; background: #fff; font-size: 13px; }
        .emb-drafts .btn-dark { background: #111827; color: #fff; border-color: #111827; }
        .emb-drafts .btn:disabled { opacity: .5; cursor: default; }
        .emb-drafts .grid { display: grid; gap: 14px; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); }
        @media (max-width: 700px) { .emb-drafts .grid { grid-template-columns: 1fr; } }
        @keyframes embspin { to { transform: rotate(360deg); } }
      `}</style>

      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: isPhone ? 4 : 12 }}>
        <div style={{ fontSize: 20, fontWeight: 800 }}>Drafts</div>
        <span
          style={{
            fontSize: 12, fontWeight: 700, padding: "3px 9px", borderRadius: 999,
            background: cards.length ? "#fef3c7" : "#f3f4f6", color: cards.length ? "#92400e" : "#6b7280",
            border: `1px solid ${cards.length ? "#f59e0b" : "#e5e7eb"}`,
          }}
        >
          {loading ? "…" : `${cards.length} waiting on you`}
        </span>
        <div style={{ flex: 1 }} />
        {!isPhone && (
          <span style={{ fontSize: 11, color: "#6b7280" }}>
            {checkedAt ? `Checked ${fmtWhen(checkedAt)}` : ""}
          </span>
        )}
        <button type="button" className="btn btn-dark" onClick={load} disabled={loading}>
          {loading ? "Checking Drive…" : "Refresh"}
        </button>
      </div>

      {isPhone && checkedAt && (
        <div style={{ fontSize: 11, color: "#6b7280", marginBottom: 10 }}>Checked {fmtWhen(checkedAt)}</div>
      )}

      {error && (
        <div style={{ padding: 10, borderRadius: 10, background: "#fee2e2", border: "1px solid #fca5a5", color: "#991b1b", marginBottom: 12, fontSize: 13 }}>
          {error}
        </div>
      )}

      {loading && cards.length === 0 ? (
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "30px 4px", color: "#6b7280" }}>
          <span style={{ width: 16, height: 16, border: "2px solid #d1d5db", borderTopColor: "#111827", borderRadius: "50%", animation: "embspin 0.8s linear infinite" }} />
          Checking the Orders folder…
        </div>
      ) : !error && cards.length === 0 ? (
        <div style={{ padding: "30px 4px", color: "#6b7280" }}>Nothing waiting. Every draft has a final.</div>
      ) : (
        <div className="grid">
          {cards.map((c) => (
            <DraftCard key={c.order} card={c} isPhone={isPhone} />
          ))}
        </div>
      )}

      {!isPhone && (
        <div style={{ marginTop: 18, fontSize: 11, color: "#6b7280" }}>
          Open in Wilcom not working on this computer?{" "}
          <a href={INSTALLER_URL} download style={{ color: "#111827", fontWeight: 700 }}>
            Download the one-time setup
          </a>{" "}
          and double-click it.
        </div>
      )}
    </div>
  );
}

function DraftCard({ card, isPhone }) {
  const { thumb, full } = thumbFor(card, isPhone ? 800 : 640);
  const [imgFailed, setImgFailed] = useState(false);
  const [notes, setNotes] = useState(Array.isArray(card.notes) ? card.notes : []);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [noteError, setNoteError] = useState("");
  const [open, setOpen] = useState(false);
  const pending = notes.filter((n) => n.status !== "done").length;

  const sendNote = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setNoteError("");
    try {
      const res = await axios.post(
        `${API_ROOT}/embroidery-drafts/${encodeURIComponent(card.order)}/notes`,
        { text },
        { withCredentials: true }
      );
      if (!res.data?.ok) throw new Error(res.data?.error || "Couldn't save the note");
      setNotes(res.data.notes || []);
      setDraft("");
      setOpen(false);
    } catch (e) {
      setNoteError(e?.response?.data?.error || e?.message || "Couldn't save the note");
    } finally {
      setSending(false);
    }
  };
  const folderUrl = `https://drive.google.com/drive/folders/${card.folderId}`;
  const wilcomUrl = `jrco://open/${card.order}`;
  const sub = [card.product, card.design].filter(Boolean).join(" · ");
  const due = dueInfo(card.dueDate);

  return (
    <div
      style={{
        border: "1px solid #ddd", borderRadius: 12, background: "#fff", overflow: "hidden",
        display: "flex", flexDirection: "column", boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
      }}
    >
      <a
        href={full || folderUrl}
        target="_blank"
        rel="noreferrer"
        title="Open the full mockup"
        style={{ display: "block", background: "#f6f6f4", aspectRatio: "4 / 3", position: "relative", overflow: "hidden" }}
      >
        {thumb && !imgFailed ? (
          <img
            src={thumb}
            alt={`${card.order} mockup`}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", display: "block", padding: 8, boxSizing: "border-box" }}
          />
        ) : (
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "#9ca3af", fontSize: 13 }}>
            No mockup in folder
          </div>
        )}
      </a>

      <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 6, flex: 1 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
          <span style={{ fontSize: 22, fontWeight: 800 }}>{card.order}</span>
          <span style={{ fontSize: 15, fontWeight: 700, color: "#111827", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {card.company || "Not in order data"}
          </span>
        </div>
        {(sub || due) && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {sub && <div style={{ fontSize: 13, color: "#4b5563", flex: "1 1 auto", minWidth: 0 }}>{sub}</div>}
            {due && (
              <span style={{ fontSize: 12, fontWeight: 700, padding: "2px 8px", borderRadius: 999, color: due.color, background: due.bg, whiteSpace: "nowrap" }}>
                {due.text}
              </span>
            )}
          </div>
        )}

        {card.waiting?.length > 0 && (
          <div
            style={{
              fontSize: 12, padding: "6px 9px", borderRadius: 8, background: "#fffbeb",
              border: "1px solid #fde68a", color: "#78350f",
            }}
          >
            <b>Waiting on this one:</b>{" "}
            {card.waiting.map((w) => (w.product ? `${w.order} ${w.product}` : w.order)).join(", ")}
          </div>
        )}

        {notes.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {notes.map((n) => (
              <div
                key={n.id}
                style={{
                  fontSize: 12, padding: "7px 9px", borderRadius: 8,
                  background: n.status === "done" ? "#f0fdf4" : "#f9fafb",
                  border: `1px solid ${n.status === "done" ? "#bbf7d0" : "#e5e7eb"}`,
                }}
              >
                <div style={{ color: "#111827", whiteSpace: "pre-wrap" }}>{n.text}</div>
                <div style={{ marginTop: 4, fontSize: 11, fontWeight: 700, color: n.status === "done" ? "#15803d" : "#b45309" }}>
                  {n.status === "done"
                    ? `Redrafted ${fmtWhen(n.doneAt)}${n.summary ? ": " + n.summary : ""}`
                    : `Waiting for Claude · sent ${fmtWhen(n.createdAt)}`}
                </div>
              </div>
            ))}
          </div>
        )}

        {open ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="What should Claude change? e.g. make the number outlines satin, logo 10% smaller"
              rows={3}
              autoFocus
              style={{
                width: "100%", boxSizing: "border-box", fontSize: isPhone ? 16 : 13, padding: 8,
                borderRadius: 8, border: "1px solid #d1d5db", resize: "vertical", fontFamily: "inherit",
              }}
            />
            {noteError && <div style={{ fontSize: 12, color: "#b91c1c" }}>{noteError}</div>}
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="btn btn-dark" style={{ flex: 1 }} onClick={sendNote} disabled={sending || !draft.trim()}>
                {sending ? "Saving…" : "Send to Claude"}
              </button>
              <button type="button" className="btn" onClick={() => { setOpen(false); setDraft(""); setNoteError(""); }} disabled={sending}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="btn"
            onClick={() => setOpen(true)}
            style={{ textAlign: "left", fontWeight: 600, color: "#374151", background: "#fafafa" }}
          >
            {pending ? `+ Add another note (${pending} waiting)` : "+ Add a note for Claude"}
          </button>
        )}

        <div style={{ flex: 1 }} />
        <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
          {!isPhone && (
            <a href={wilcomUrl} className="btn btn-dark" style={{ flex: 1, textAlign: "center", textDecoration: "none" }}>
              Open in Wilcom
            </a>
          )}
          <a
            href={folderUrl}
            target="_blank"
            rel="noreferrer"
            className="btn"
            style={{ flex: 1, textAlign: "center", textDecoration: "none", color: "#111827" }}
          >
            Open folder
          </a>
        </div>
      </div>
    </div>
  );
}
