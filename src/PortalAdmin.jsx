import React, { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { API_ROOT } from "./apiRoot";

/* Justin's side of the wholesale portal: what needs a tap, and every club with its people. */

const KIND = {
  new_club: { title: "New club wants in", yes: "Approve club", no: "Decline" },
  outside_invite: { title: "Outside email invited", yes: "Let them in", no: "Decline" },
  join_request: { title: "Asked to join a club", yes: "Let them in", no: "Decline" },
  new_member: { title: "New person joined", yes: "OK", yesAction: "dismiss", no: "Remove them", noAction: "remove" },
  moved: { title: "Pro moved clubs", yes: "Got it", yesAction: "dismiss" },
  inactive: { title: "No sign in for 6 months", yes: "Keep", yesAction: "dismiss", no: "Remove", noAction: "remove" },
  club_updated: { title: "Club changed their details", yes: "Got it", yesAction: "dismiss" },
  design_approved: { title: "Design approved", yes: "Got it", yesAction: "dismiss" },
  design_changes: { title: "Changes requested", yes: "Done, I updated it", yesAction: "dismiss" },
};

const S = {
  page: { maxWidth: 900, margin: "0 auto", padding: "20px 16px 60px", fontFamily: "system-ui, sans-serif", color: "#17211b" },
  h1: { fontSize: 26, margin: "0 0 4px" },
  sub: { color: "#56645a", margin: "0 0 20px" },
  tabs: { display: "flex", gap: 8, marginBottom: 16 },
  tab: (on) => ({ padding: "8px 14px", borderRadius: 8, border: "1.5px solid #1f3a2e", background: on ? "#1f3a2e" : "#fff", color: on ? "#fff" : "#1f3a2e", fontWeight: 600, cursor: "pointer" }),
  card: { background: "#fff", border: "1px solid #d7ddd3", borderRadius: 10, padding: 16, marginBottom: 12 },
  kind: { fontSize: 13, fontWeight: 700, color: "#9c6b3f", margin: 0 },
  name: { fontSize: 18, fontWeight: 700, margin: "4px 0" },
  meta: { color: "#56645a", fontSize: 14, margin: "2px 0" },
  row: { display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" },
  yes: { padding: "10px 16px", borderRadius: 8, border: 0, background: "#1f3a2e", color: "#fff", fontWeight: 700, cursor: "pointer" },
  no: { padding: "10px 16px", borderRadius: 8, border: "1.5px solid #a13a2a", background: "#fff", color: "#a13a2a", fontWeight: 700, cursor: "pointer" },
  empty: { color: "#56645a", padding: "24px 0" },
  status: (s) => ({ fontSize: 12, fontWeight: 700, padding: "2px 8px", borderRadius: 999, background: s === "approved" ? "#e3eee6" : s === "pending" ? "#f3e7da" : "#f1e1de", color: "#17211b", marginLeft: 8 }),
};

function personName(m) {
  if (!m) return "";
  const n = `${m.first_name || ""} ${m.last_name || ""}`.trim();
  return n || m.email;
}

function when(v) {
  if (!v) return "";
  try {
    return new Date(v).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  } catch (_) {
    return "";
  }
}

function Alert({ a, onDecide, busy }) {
  const k = KIND[a.kind] || { title: a.kind, yes: "Done", yesAction: "dismiss" };
  const m = a.member;
  const c = a.club;
  const ship = (c && c.ship_to) || {};
  let detail = "";
  const claim = a.payload.claim || {};
  const extra = [];
  if (a.kind === "new_club") {
    detail = `${personName(m)}, ${(m && m.role) || "role not set"}, ${m && m.email}. ${ship.city || ""}, ${ship.state || ""}`;
    const d = a.payload.directoryMatch;
    extra.push(d ? `In your Directory as ${d.company}${d.city ? ` (${d.city}, ${d.state})` : ""}` : "Not found in your Directory");
    extra.push(a.payload.accountSubmitted ? "Account details sent to your Directory" : claim.hasAccount ? "Says the club already has an account" : "No account details");
  } else if (a.kind === "outside_invite") detail = `${m && m.email}, invited by ${a.payload.invitedBy || "a coworker"}`;
  else if (a.kind === "join_request") {
    detail = `${personName(m)}, ${(m && m.role) || ""}, ${m && m.email}`;
    if (claim.name) extra.push(`They typed "${claim.name}" in ${claim.city}, ${claim.state}`);
  } else if (a.kind === "design_approved") detail = `${personName(m)} approved ${a.payload.designNo}.`;
  else if (a.kind === "design_changes") {
    detail = `${personName(m)} wants changes to ${a.payload.designNo}:`;
    extra.push(`"${a.payload.note}"`);
    extra.push("Open it in the Headcover Studio by its number and save. The new version shows up in their portal.");
  } else if (a.kind === "club_updated") detail = `${personName(m)} changed ${(a.payload.changes || []).join(", ")}. ${a.payload.synced && a.payload.synced.indexOf("Directory") === 0 ? `Updated in ${a.payload.synced}.` : "Update the Directory by hand."}`;
  else if (a.kind === "moved") detail = `${personName(m)} moved from ${a.payload.fromClub || "another club"}. ${a.payload.fromClub || "Their old club"} has someone new to win over.`;
  else if (a.kind === "new_member") detail = `${personName(m)}, ${m && m.email} (${a.payload.how || "joined"})`;
  else if (a.kind === "inactive") detail = `${personName(m)}, last seen ${when(a.payload.lastSeen)}`;
  return (
    <div style={S.card}>
      <p style={S.kind}>{k.title}, {when(a.createdAt)}</p>
      <p style={S.name}>{c ? c.name : personName(m)}</p>
      <p style={S.meta}>{detail}</p>
      {extra.map((x) => (
        <p key={x} style={S.meta}>{x}</p>
      ))}
      <div style={S.row}>
        <button style={S.yes} disabled={busy} onClick={() => onDecide(a.id, k.yesAction || "approve")}>
          {k.yes}
        </button>
        {k.no ? (
          <button style={S.no} disabled={busy} onClick={() => onDecide(a.id, k.noAction || "decline")}>
            {k.no}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function StudioName({ club, onSaved }) {
  const [v, setV] = useState(club.studio_name || club.name);
  const [state, setState] = useState("");
  async function save() {
    setState("Saving");
    try {
      await axios.post(`${API_ROOT}/portal/admin/club/studio-name`, { clubId: club.id, name: v });
      setState("Saved");
      onSaved();
    } catch (e) {
      setState("Didn't save. Try again.");
    }
  }
  return (
    <p style={{ ...S.meta, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      Name in the Headcover Studio:
      <input value={v} onChange={(e) => { setV(e.target.value); setState(""); }} style={{ padding: "6px 8px", border: "1px solid #999", minWidth: 220, font: "inherit" }} />
      <button style={{ ...S.yes, padding: "6px 12px" }} onClick={save}>Save</button>
      <span>{state}</span>
    </p>
  );
}

function Clubs({ clubs, onRemove, onSaved }) {
  if (!clubs.length) return <p style={S.empty}>No clubs yet. They'll show here as soon as someone signs up.</p>;
  return clubs.map((c) => (
    <div style={S.card} key={c.id}>
      <p style={S.name}>
        {c.name}
        <span style={S.status(c.status)}>{c.status}</span>
      </p>
      <p style={S.meta}>
        {[c.club_type, c.holes && `${c.holes} holes`, c.ship_to && c.ship_to.city && `${c.ship_to.city}, ${c.ship_to.state}`, c.email_domain && `@${c.email_domain}`]
          .filter(Boolean)
          .join(", ")}
      </p>
      {c.status === "approved" ? <StudioName club={c} onSaved={onSaved} /> : null}
      {(c.interests || []).length ? <p style={S.meta}>Interested in: {c.interests.join(", ")}</p> : null}
      {(c.buy_seasons || []).length ? <p style={S.meta}>Buys: {c.buy_seasons.join(", ")}</p> : null}
      {c.heard_from ? <p style={S.meta}>Heard about us: {c.heard_from}</p> : null}
      <ul style={{ listStyle: "none", padding: 0, margin: "10px 0 0" }}>
        {c.people.map((p) => (
          <li key={p.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderTop: "1px solid #eef0ec" }}>
            <span>
              <b>{personName(p)}</b> <span style={S.meta}>{[p.role, p.email, p.phone || "no phone", p.status].filter(Boolean).join(", ")}</span>
            </span>
            <button style={{ ...S.no, padding: "4px 10px" }} onClick={() => onRemove(p)}>
              Remove
            </button>
          </li>
        ))}
      </ul>
    </div>
  ));
}

export default function PortalAdmin() {
  const [tab, setTab] = useState("inbox");
  const [alerts, setAlerts] = useState(null);
  const [clubs, setClubs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [a, c] = await Promise.all([
        axios.get(`${API_ROOT}/portal/admin/inbox`),
        axios.get(`${API_ROOT}/portal/admin/clubs`),
      ]);
      setAlerts(a.data.alerts || []);
      setClubs(c.data.clubs || []);
      setError("");
    } catch (e) {
      setError((e.response && e.response.data && e.response.data.error) || "Couldn't load the portal inbox.");
      setAlerts([]);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);

  async function decide(alertId, action) {
    setBusy(true);
    try {
      await axios.post(`${API_ROOT}/portal/admin/decide`, { alertId, action });
      await load();
    } catch (e) {
      setError((e.response && e.response.data && e.response.data.error) || "That didn't go through. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function removePerson(p) {
    if (!window.confirm(`Remove ${personName(p)}? They lose portal access right away; their club keeps its history.`)) return;
    await axios.post(`${API_ROOT}/portal/admin/member/remove`, { memberId: p.id });
    load();
  }

  return (
    <div style={S.page}>
      <h1 style={S.h1}>Client Portal</h1>
      <p style={S.sub}>
        Customers sign in at <a href="https://jrclientportal.com">jrclientportal.com</a>. Approvals also arrive by email with one tap buttons.
      </p>
      <div style={S.tabs}>
        <button style={S.tab(tab === "inbox")} onClick={() => setTab("inbox")}>
          Inbox{alerts && alerts.length ? ` (${alerts.length})` : ""}
        </button>
        <button style={S.tab(tab === "clubs")} onClick={() => setTab("clubs")}>
          Clubs ({clubs.length})
        </button>
      </div>
      {error ? <p style={{ color: "#a13a2a", fontWeight: 600 }}>{error}</p> : null}
      {tab === "inbox" ? (
        alerts === null ? (
          <p style={S.empty}>Loading…</p>
        ) : alerts.length ? (
          alerts.map((a) => <Alert key={a.id} a={a} onDecide={decide} busy={busy} />)
        ) : (
          <p style={S.empty}>Nothing needs you right now.</p>
        )
      ) : (
        <Clubs clubs={clubs} onRemove={removePerson} onSaved={load} />
      )}
    </div>
  );
}
